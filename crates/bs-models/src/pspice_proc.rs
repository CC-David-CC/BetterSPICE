//! Invisible `pspice.exe` runs (Windows): PSpice is a GUI program even in its batch mode (`pspice.exe -r file.cir`),
//! so it is started on a private desktop of its own (`CreateDesktopW` + `STARTUPINFO.lpDesktop`, `SW_HIDE`,
//! `CREATE_NO_WINDOW`): its windows and any dialog it opens exist only there and never appear on the user's screen.
//! The process runs in a job object (`KILL_ON_JOB_CLOSE`), so a finished, timed-out or cancelled run takes every
//! process it started with it; helper processes PSpice starts outside the job (its `simmgr` / `SimSrvr` servers,
//! found as descendants of our process in the process table) are terminated by PID at the end. Nothing is ever
//! killed by name. Every process of the run has below-normal priority (creation flag and job limit).

use std::path::Path;
use std::time::{Duration, Instant};

/// How a run ended.
#[derive(Debug, Clone, PartialEq)]
pub enum Ended {
    /// The process exited by itself (exit code).
    Exited(u32),
    /// `done` returned true (PSpice wrote "JOB CONCLUDED" / an error): the process was stopped.
    Done,
    /// Timeout: the process was killed.
    Timeout,
    /// The cancel flag was set: the process was killed.
    Cancelled,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PRIORITY_CLASS,
    };
    use windows_sys::Win32::System::StationsAndDesktops::{CreateDesktopW, EnumDesktopWindows, HDESK};
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, CreateProcessW, GetExitCodeProcess, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION, ResumeThread, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED, PROCESS_INFORMATION, PROCESS_TERMINATE, STARTF_USESHOWWINDOW, STARTUPINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible, SW_HIDE};

    /// Name of the private desktop (in the interactive window station, so PSpice's GUI initialises normally).
    pub const DESKTOP: &str = "BetterSPICE-PSpice";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// The private desktop, created once per process and kept open (a desktop disappears with its last handle).
    fn desktop() -> Option<isize> {
        static D: OnceLock<Option<isize>> = OnceLock::new();
        *D.get_or_init(|| {
            let name = wide(DESKTOP);
            // GENERIC_ALL: create windows, enumerate, switch (never switched to)
            let h: HDESK = unsafe { CreateDesktopW(name.as_ptr(), std::ptr::null(), std::ptr::null(), 0, 0x1000_0000, std::ptr::null()) };
            if h.is_null() { None } else { Some(h as isize) }
        })
    }

    /// PIDs of every process whose parent chain reaches `root` (the process table, not names).
    pub fn descendants(root: u32) -> Vec<u32> {
        let mut pairs: Vec<(u32, u32)> = vec![];
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap as isize == -1 {
                return vec![];
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut e) != 0 {
                loop {
                    pairs.push((e.th32ProcessID, e.th32ParentProcessID));
                    if Process32NextW(snap, &mut e) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        let mut out = vec![];
        let mut frontier = vec![root];
        while let Some(p) = frontier.pop() {
            for &(c, par) in &pairs {
                if par == p && c != root && !out.contains(&c) {
                    out.push(c);
                    frontier.push(c);
                }
            }
        }
        out
    }

    /// Every process: (pid, full image path, creation time as FILETIME ticks).
    fn processes() -> Vec<(u32, String, u64)> {
        let mut out = vec![];
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap as isize == -1 {
                return out;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut pids = vec![];
            if Process32FirstW(snap, &mut e) != 0 {
                loop {
                    pids.push(e.th32ProcessID);
                    if Process32NextW(snap, &mut e) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
            for pid in pids {
                let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if h.is_null() {
                    continue;
                }
                let mut buf = [0u16; 1024];
                let mut n = buf.len() as u32;
                let mut path = String::new();
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut n) != 0 {
                    path = String::from_utf16_lossy(&buf[..n as usize]);
                }
                let (mut c, mut x, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = (std::mem::zeroed(), std::mem::zeroed(), std::mem::zeroed(), std::mem::zeroed());
                let t = if GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u) != 0 { ((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64 } else { 0 };
                CloseHandle(h);
                out.push((pid, path, t));
            }
        }
        out
    }

    /// FILETIME ticks (100 ns since 1601) of now.
    pub fn now_ticks() -> u64 {
        let d = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
        (d.as_secs() + 11_644_473_600) * 10_000_000 + d.subsec_nanos() as u64 / 100
    }

    /// PSpice starts COM helper servers (`simmgr -Embedding`, `SimSrvr -Embedding`) through Windows' DCOM launcher, so
    /// they are not our children and outlive the run. Once no pspice.exe of that install runs any more (ours or the
    /// user's), the helpers of that install folder that were started after `since` (our first run) are ours: they are
    /// stopped by PID.
    pub fn cleanup_helpers(exe: &Path, since: u64) {
        let Some(dir) = exe.parent().map(|d| d.display().to_string().to_ascii_lowercase()) else { return };
        let exe_l = exe.display().to_string().to_ascii_lowercase();
        let ps = processes();
        let in_dir = |p: &str| {
            let l = p.to_ascii_lowercase();
            Path::new(&l).parent().map(|d| d.display().to_string() == dir).unwrap_or(false)
        };
        if ps.iter().any(|(_, p, _)| p.to_ascii_lowercase() == exe_l) {
            return;
        }
        for (pid, p, t) in ps {
            if in_dir(&p) && t >= since && since > 0 {
                kill_pid(pid);
            }
        }
    }

    fn kill_pid(pid: u32) {
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() {
                TerminateProcess(h, 1);
                CloseHandle(h);
            }
        }
    }

    /// Top-level windows of `pid` that are visible on the user's (current) desktop.
    pub fn visible_windows(pid: u32) -> usize {
        struct Acc {
            pid: u32,
            n: usize,
        }
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> windows_sys::core::BOOL {
            let a = &mut *(l as *mut Acc);
            let mut p = 0u32;
            GetWindowThreadProcessId(h, &mut p);
            if p == a.pid && IsWindowVisible(h) != 0 {
                a.n += 1;
            }
            1
        }
        let mut a = Acc { pid, n: 0 };
        unsafe {
            EnumWindows(Some(cb), &mut a as *mut Acc as LPARAM);
        }
        a.n
    }

    /// Windows of `pid` on the private desktop (to check that PSpice did open its GUI there).
    pub fn private_desktop_windows(pid: u32) -> usize {
        struct Acc {
            pid: u32,
            n: usize,
        }
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> windows_sys::core::BOOL {
            let a = &mut *(l as *mut Acc);
            let mut p = 0u32;
            GetWindowThreadProcessId(h, &mut p);
            if p == a.pid {
                a.n += 1;
            }
            1
        }
        let Some(d) = desktop() else { return 0 };
        let mut a = Acc { pid, n: 0 };
        unsafe {
            EnumDesktopWindows(d as HDESK, Some(cb), &mut a as *mut Acc as LPARAM);
        }
        a.n
    }

    /// Start time (FILETIME ticks) of this process's first PSpice run, a little earlier for clock granularity.
    fn first_start() -> u64 {
        static T: OnceLock<u64> = OnceLock::new();
        *T.get_or_init(|| now_ticks().saturating_sub(20_000_000))
    }

    pub fn run(exe: &Path, args: &[&str], cwd: &Path, timeout: Duration, cancel: &dyn Fn() -> bool, done: &mut dyn FnMut() -> bool, on_pid: &mut dyn FnMut(u32)) -> std::io::Result<Ended> {
        let _ = first_start();
        let mut cmd = format!("\"{}\"", exe.display());
        for a in args {
            cmd.push(' ');
            if a.contains(' ') {
                cmd.push('"');
                cmd.push_str(a);
                cmd.push('"');
            } else {
                cmd.push_str(a);
            }
        }
        let mut cmdw = wide(&cmd);
        let cwdw = wide(&cwd.display().to_string());
        let mut deskw = wide(&format!("WinSta0\\{DESKTOP}"));
        let have_desk = desktop().is_some();
        let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE as u16;
        if have_desk {
            si.lpDesktop = deskw.as_mut_ptr();
        }
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { CreateProcessW(std::ptr::null(), cmdw.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 0, CREATE_NO_WINDOW | CREATE_SUSPENDED | BELOW_NORMAL_PRIORITY_CLASS, std::ptr::null(), cwdw.as_ptr(), &si, &mut pi) };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        if !have_desk {
            // never show PSpice on the user's desktop: without the private desktop, refuse to run it
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
            return Err(std::io::Error::other("could not create the private desktop for PSpice; PSpice was not started (it would open windows on the screen)"));
        }
        let job: HANDLE = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if !job.is_null() {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
            // below-normal priority for every process of the run (the owner's PC must stay responsive)
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PRIORITY_CLASS;
            info.BasicLimitInformation.PriorityClass = BELOW_NORMAL_PRIORITY_CLASS;
            unsafe {
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
                AssignProcessToJobObject(job, pi.hProcess);
            }
        }
        unsafe {
            ResumeThread(pi.hThread);
            CloseHandle(pi.hThread);
        }
        let pid = pi.dwProcessId;
        on_pid(pid);
        let t0 = Instant::now();
        let mut kids: Vec<u32> = vec![];
        let mut last_scan = Instant::now() - Duration::from_secs(5);
        let ended = loop {
            if unsafe { WaitForSingleObject(pi.hProcess, 50) } == WAIT_OBJECT_0 {
                let mut code = 0u32;
                unsafe { GetExitCodeProcess(pi.hProcess, &mut code) };
                break Ended::Exited(code);
            }
            if last_scan.elapsed() > Duration::from_millis(500) {
                for k in descendants(pid) {
                    if !kids.contains(&k) {
                        kids.push(k);
                    }
                }
                last_scan = Instant::now();
            }
            if cancel() {
                break Ended::Cancelled;
            }
            if done() {
                // give PSpice a moment to flush and exit by itself
                let ex = unsafe { WaitForSingleObject(pi.hProcess, 1500) } == WAIT_OBJECT_0;
                if ex {
                    let mut code = 0u32;
                    unsafe { GetExitCodeProcess(pi.hProcess, &mut code) };
                    break Ended::Exited(code);
                }
                break Ended::Done;
            }
            if t0.elapsed() > timeout {
                break Ended::Timeout;
            }
        };
        for k in descendants(pid) {
            if !kids.contains(&k) {
                kids.push(k);
            }
        }
        unsafe {
            if !job.is_null() {
                TerminateJobObject(job, 1);
            }
            TerminateProcess(pi.hProcess, 1);
            WaitForSingleObject(pi.hProcess, 2000);
            CloseHandle(pi.hProcess);
            if !job.is_null() {
                CloseHandle(job);
            }
        }
        for k in kids {
            kill_pid(k);
        }
        cleanup_helpers(exe, first_start());
        Ok(ended)
    }
}

#[cfg(windows)]
pub use imp::{cleanup_helpers, descendants, now_ticks, private_desktop_windows, visible_windows, DESKTOP};

/// Run `exe args` in `cwd`, invisible, until it exits, `done()` says the job is finished, `cancel()` or `timeout`.
/// `on_pid` receives the process id once it runs (tests check its windows). Every process of the run is gone when
/// this returns.
#[cfg(windows)]
pub fn run_hidden(exe: &Path, args: &[&str], cwd: &Path, timeout: Duration, cancel: &dyn Fn() -> bool, done: &mut dyn FnMut() -> bool, on_pid: &mut dyn FnMut(u32)) -> std::io::Result<Ended> {
    imp::run(exe, args, cwd, timeout, cancel, done, on_pid)
}

#[cfg(not(windows))]
pub fn run_hidden(_exe: &Path, _args: &[&str], _cwd: &Path, _timeout: Duration, _cancel: &dyn Fn() -> bool, _done: &mut dyn FnMut() -> bool, _on_pid: &mut dyn FnMut(u32)) -> std::io::Result<Ended> {
    Err(std::io::Error::other("PSpice runs are supported on Windows only"))
}
