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
    use std::sync::{Mutex, OnceLock};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PRIORITY_CLASS,
    };
    use windows_sys::Win32::System::StationsAndDesktops::{CreateDesktopW, EnumDesktopWindows, HDESK};
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, CreateProcessW, GetExitCodeProcess, GetProcessTimes, OpenProcess, SetPriorityClass, PROCESS_SET_INFORMATION, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION, ResumeThread, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED, PROCESS_INFORMATION, PROCESS_TERMINATE, STARTF_USESHOWWINDOW, STARTUPINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumChildWindows, EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, SendMessageW, BM_CLICK, SW_HIDE};

    /// Name of the private desktop (in the interactive window station, so PSpice's GUI initialises normally).
    pub const DESKTOP: &str = "BetterSPICE-PSpice";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Private desktops, one per concurrent run ("slot"): PSpice is a single-instance program per desktop (a second
    /// pspice.exe on the same desktop hands its file to the first and exits), so parallel runs need their own.
    /// Created on first use and kept open (a desktop disappears with its last handle).
    fn desktop(slot: usize) -> Option<isize> {
        static D: Mutex<Vec<Option<isize>>> = Mutex::new(Vec::new());
        let mut v = D.lock().unwrap_or_else(|e| e.into_inner());
        if v.len() <= slot {
            v.resize(slot + 1, None);
        }
        if v[slot].is_none() {
            let name = wide(&format!("{DESKTOP}-{slot}"));
            // GENERIC_ALL: create windows, enumerate (never switched to)
            // SAFETY: `name` is a NUL-terminated UTF-16 buffer that lives through the call; the other arguments are null or plain flags, so the call makes a new desktop and borrows nothing.
            let h: HDESK = unsafe { CreateDesktopW(name.as_ptr(), std::ptr::null(), std::ptr::null(), 0, 0x1000_0000, std::ptr::null()) };
            if !h.is_null() {
                v[slot] = Some(h as isize);
            }
        }
        v[slot]
    }

    static SLOTS: Mutex<Vec<bool>> = Mutex::new(Vec::new());
    static PID_SLOT: Mutex<Vec<(u32, usize)>> = Mutex::new(Vec::new());

    fn take_slot() -> usize {
        let mut v = SLOTS.lock().unwrap_or_else(|e| e.into_inner());
        match v.iter().position(|b| !*b) {
            Some(i) => {
                v[i] = true;
                i
            }
            None => {
                v.push(true);
                v.len() - 1
            }
        }
    }

    fn free_slot(i: usize) {
        if let Some(b) = SLOTS.lock().unwrap_or_else(|e| e.into_inner()).get_mut(i) {
            *b = false;
        }
    }

    /// PIDs of every process whose parent chain reaches `root` (the process table, not names).
    pub fn descendants(root: u32) -> Vec<u32> {
        let mut pairs: Vec<(u32, u32)> = vec![];
        // SAFETY: Toolhelp snapshot calls on a handle we just created and close below; `e` is zeroed with `dwSize` set as the API requires, so the *First/*Next calls only write inside it.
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
        // SAFETY: Toolhelp snapshot calls on a handle we just created and close below; `e` is zeroed with `dwSize` set as the API requires, so the *First/*Next calls only write inside it. Handles opened below are checked for null and closed.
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

    /// Is a pspice.exe of this install running (the user's PSpice, or another program's run)?
    pub fn pspice_running(exe: &Path) -> bool {
        let e = exe.display().to_string().to_ascii_lowercase();
        processes().iter().any(|(_, p, _)| p.to_ascii_lowercase() == e)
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

    /// The helper servers simulate on PSpice's behalf (SimSrvr does the solving): below-normal priority for the
    /// ones of this install started since `since`, like the pspice.exe process itself.
    pub fn demote_helpers(exe: &Path, since: u64) {
        let Some(dir) = exe.parent().map(|d| d.display().to_string().to_ascii_lowercase()) else { return };
        for (pid, p, t) in processes() {
            let l = p.to_ascii_lowercase();
            if t >= since && since > 0 && Path::new(&l).parent().map(|d| d.display().to_string() == dir).unwrap_or(false) {
                // SAFETY: the handle comes from OpenProcess and is null-checked; it is used only for SetPriorityClass and closed here.
                unsafe {
                    let h = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
                    if !h.is_null() {
                        SetPriorityClass(h, BELOW_NORMAL_PRIORITY_CLASS);
                        CloseHandle(h);
                    }
                }
            }
        }
    }

    fn kill_pid(pid: u32) {
        // SAFETY: OpenProcess/TerminateProcess/CloseHandle on a handle that is null-checked and closed in the same block; the PID came from the process table, and a stale PID only makes OpenProcess fail.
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
        // SAFETY: Win32 enumeration callback. `l` is the `&mut Acc` passed by the caller, which stays alive and unaliased for the whole synchronous Enum* call, and `h` is a window handle supplied by Windows for this call.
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
        // SAFETY: `a` outlives the synchronous EnumWindows call and `cb` casts the LPARAM back to the same `&mut Acc`.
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
        // SAFETY: Win32 enumeration callback. `l` is the `&mut Acc` passed by the caller, which stays alive and unaliased for the whole synchronous Enum* call, and `h` is a window handle supplied by Windows for this call.
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> windows_sys::core::BOOL {
            let a = &mut *(l as *mut Acc);
            let mut p = 0u32;
            GetWindowThreadProcessId(h, &mut p);
            if p == a.pid {
                a.n += 1;
            }
            1
        }
        let slot = PID_SLOT.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|x| x.0 == pid).map(|x| x.1);
        let Some(d) = slot.and_then(desktop) else { return 0 };
        let mut a = Acc { pid, n: 0 };
        // SAFETY: `d` is a desktop handle kept open in `desktop()` for the life of the process, and `a` outlives the synchronous EnumDesktopWindows call.
        unsafe {
            EnumDesktopWindows(d as HDESK, Some(cb), &mut a as *mut Acc as LPARAM);
        }
        a.n
    }

    /// Set while a series of runs is in progress (validation): the helpers stay up between runs (restarting them costs
    /// seconds per run) and are stopped by [`finish_series`].
    pub static KEEP_HELPERS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    /// A run was stopped in the middle of a simulation: PSpice's simulation manager still lists it as running and the
    /// next run would wait for it forever ("Waiting for the simulation to terminate"), so the helpers are restarted.
    pub fn reset_helpers(exe: &Path) {
        cleanup_helpers(exe, first_start());
    }

    /// End of a series of runs: stop the helper servers (as after a single run).
    pub fn finish_series(exe: &Path) {
        KEEP_HELPERS.store(false, std::sync::atomic::Ordering::SeqCst);
        cleanup_helpers(exe, first_start());
    }

    /// Start time (FILETIME ticks) of this process's first PSpice run, a little earlier for clock granularity.
    fn first_start() -> u64 {
        static T: OnceLock<u64> = OnceLock::new();
        *T.get_or_init(|| now_ticks().saturating_sub(20_000_000))
    }

    fn text_of(h: HWND) -> (String, String) {
        let mut c = [0u16; 128];
        let mut t = [0u16; 512];
        // SAFETY: both buffers are live and their lengths in u16 are passed, so Windows writes at most that many; the returned counts are clamped to >= 0 and index only the written part.
        let nc = unsafe { GetClassNameW(h, c.as_mut_ptr(), c.len() as i32) }.max(0) as usize;
        let nt = unsafe { GetWindowTextW(h, t.as_mut_ptr(), t.len() as i32) }.max(0) as usize;
        (String::from_utf16_lossy(&c[..nc]), String::from_utf16_lossy(&t[..nt]))
    }

    /// Dialog boxes (`#32770`) of `pid` on its private desktop: (handle, title, texts of its controls).
    pub fn dialogs(pid: u32) -> Vec<(isize, String, Vec<(isize, String, String)>)> {
        struct Acc {
            pid: u32,
            v: Vec<isize>,
        }
        // SAFETY: Win32 enumeration callback. `l` is the `&mut Acc` passed by the caller, which stays alive and unaliased for the whole synchronous Enum* call, and `h` is a window handle supplied by Windows for this call.
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> windows_sys::core::BOOL {
            let a = &mut *(l as *mut Acc);
            let mut p = 0u32;
            GetWindowThreadProcessId(h, &mut p);
            if p == a.pid && IsWindowVisible(h) != 0 && text_of(h).0 == "#32770" {
                a.v.push(h as isize);
            }
            1
        }
        // SAFETY: Win32 enumeration callback; `l` is the `&mut Vec<isize>` passed by `dialogs` for this synchronous EnumChildWindows call.
        unsafe extern "system" fn kids(h: HWND, l: LPARAM) -> windows_sys::core::BOOL {
            let v = &mut *(l as *mut Vec<isize>);
            v.push(h as isize);
            1
        }
        let slot = PID_SLOT.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|x| x.0 == pid).map(|x| x.1);
        let Some(d) = slot.and_then(desktop) else { return vec![] };
        let mut a = Acc { pid, v: vec![] };
        // SAFETY: `a` outlives the synchronous EnumDesktopWindows call and `cb` casts the LPARAM back to the same `&mut Acc`; `d` is a desktop handle kept open by `desktop()`.
        unsafe {
            EnumDesktopWindows(d as HDESK, Some(cb), &mut a as *mut Acc as LPARAM);
        }
        a.v.into_iter()
            .map(|h| {
                let mut ks: Vec<isize> = vec![];
                // SAFETY: `ks` outlives the synchronous EnumChildWindows call and `kids` casts the LPARAM back to the same `&mut Vec<isize>`.
                unsafe {
                    EnumChildWindows(h as HWND, Some(kids), &mut ks as *mut Vec<isize> as LPARAM);
                }
                let texts = ks.into_iter().map(|k| {
                    let (c, t) = text_of(k as HWND);
                    (k, c, t)
                }).collect();
                (h, text_of(h as HWND).1, texts)
            })
            .collect()
    }

    /// Press the button labelled `label` (case-insensitive, `&` ignored) of dialog `dlg`; false when there is none.
    pub fn press(dlg: &(isize, String, Vec<(isize, String, String)>), labels: &[&str]) -> bool {
        for l in labels {
            let norm = |t: &str| t.replace('&', "").trim().trim_end_matches('.').to_ascii_lowercase();
            if let Some((h, _, _)) = dlg.2.iter().find(|(_, c, t)| c == "Button" && norm(t) == norm(l)) {
                // SAFETY: `h` is a button handle read from a dialog of our own run a moment ago; if the window has gone, SendMessageW just fails. No pointers are passed (BM_CLICK, 0, 0).
                unsafe {
                    SendMessageW(*h as HWND, BM_CLICK, 0, 0);
                }
                return true;
            }
        }
        let _ = PostMessageW;
        false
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
        let slot = take_slot();
        let mut deskw = wide(&format!("WinSta0\\{DESKTOP}-{slot}"));
        let have_desk = desktop(slot).is_some();
        // SAFETY: STARTUPINFOW is a plain C struct of integers and pointers, and all-zero is its documented initial state.
        let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE as u16;
        if have_desk {
            si.lpDesktop = deskw.as_mut_ptr();
        }
        // SAFETY: PROCESS_INFORMATION is plain C data; all-zero is valid and CreateProcessW fills it.
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: `cmdw` is a mutable NUL-terminated UTF-16 buffer (CreateProcessW may edit it), `cwdw` is NUL-terminated, `si.lpDesktop` points into `deskw` which outlives the call, and `si`/`pi` are live structs. The process starts suspended.
        let ok = unsafe { CreateProcessW(std::ptr::null(), cmdw.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 0, CREATE_NO_WINDOW | CREATE_SUSPENDED | BELOW_NORMAL_PRIORITY_CLASS, std::ptr::null(), cwdw.as_ptr(), &si, &mut pi) };
        if ok == 0 {
            free_slot(slot);
            return Err(std::io::Error::last_os_error());
        }
        if !have_desk {
            // never show PSpice on the user's desktop: without the private desktop, refuse to run it
            // SAFETY: `pi` was filled by the successful CreateProcessW above; each handle is used and closed once.
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
            free_slot(slot);
            return Err(std::io::Error::other("could not create the private desktop for PSpice. PSpice was not started (it would open windows on the screen)"));
        }
        // SAFETY: unnamed job object with null attributes; the returned handle is null-checked and closed at the end of `run`.
        let job: HANDLE = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if !job.is_null() {
            // SAFETY: JOBOBJECT_EXTENDED_LIMIT_INFORMATION is plain C data; all-zero is a valid empty limit set.
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
            // below-normal priority for every process of the run (the owner's PC must stay responsive)
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PRIORITY_CLASS;
            info.BasicLimitInformation.PriorityClass = BELOW_NORMAL_PRIORITY_CLASS;
            // SAFETY: `job` is non-null; `info` is a live, fully initialised struct whose exact size is passed; `pi.hProcess` is the process created above and still open.
            unsafe {
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
                AssignProcessToJobObject(job, pi.hProcess);
            }
        }
        // SAFETY: `pi.hThread` is the suspended main thread from CreateProcessW; it is resumed and its handle closed once, and not used again.
        unsafe {
            ResumeThread(pi.hThread);
            CloseHandle(pi.hThread);
        }
        let pid = pi.dwProcessId;
        PID_SLOT.lock().unwrap_or_else(|e| e.into_inner()).push((pid, slot));
        on_pid(pid);
        let t0 = Instant::now();
        let mut kids: Vec<u32> = vec![];
        let mut last_scan = Instant::now() - Duration::from_secs(5);
        let mut demoted = false;
        let ended = loop {
            // SAFETY: `pi.hProcess` stays open until the cleanup block after the loop.
            if unsafe { WaitForSingleObject(pi.hProcess, 50) } == WAIT_OBJECT_0 {
                let mut code = 0u32;
                // SAFETY: `pi.hProcess` is open and `code` is a live u32 for the out parameter.
                unsafe { GetExitCodeProcess(pi.hProcess, &mut code) };
                break Ended::Exited(code);
            }
            if last_scan.elapsed() > Duration::from_millis(500) {
                for k in descendants(pid) {
                    if !kids.contains(&k) {
                        kids.push(k);
                    }
                }
                // once, when PSpice has started its helpers (enumerating every process is not free)
                if !demoted && t0.elapsed() > Duration::from_secs(3) {
                    demote_helpers(exe, first_start());
                    demoted = true;
                }
                last_scan = Instant::now();
            }
            if cancel() {
                break Ended::Cancelled;
            }
            if done() {
                // give PSpice a moment to flush and exit by itself
                // SAFETY: `pi.hProcess` stays open until the cleanup block after the loop.
                let ex = unsafe { WaitForSingleObject(pi.hProcess, 1500) } == WAIT_OBJECT_0;
                if ex {
                    let mut code = 0u32;
                    // SAFETY: `pi.hProcess` is open and `code` is a live u32 for the out parameter.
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
        // SAFETY: `job` (checked non-null) and `pi.hProcess` are open handles owned by this function; each is closed exactly once here and never used afterwards.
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
        if !KEEP_HELPERS.load(std::sync::atomic::Ordering::SeqCst) {
            cleanup_helpers(exe, first_start());
        }
        PID_SLOT.lock().unwrap_or_else(|e| e.into_inner()).retain(|x| x.0 != pid);
        free_slot(slot);
        Ok(ended)
    }
}

#[cfg(windows)]
pub use imp::{cleanup_helpers, descendants, dialogs, finish_series, pspice_running, reset_helpers, KEEP_HELPERS, now_ticks, press, private_desktop_windows, visible_windows, DESKTOP};

/// Run `exe args` in `cwd`, invisible, until it exits, `done()` says the job is finished, `cancel()` or `timeout`.
/// `on_pid` receives the process id once it runs (tests check its windows). Every process of the run is gone when
/// this returns.
#[cfg(windows)]
pub fn run_hidden(exe: &Path, args: &[&str], cwd: &Path, timeout: Duration, cancel: &dyn Fn() -> bool, done: &mut dyn FnMut() -> bool, on_pid: &mut dyn FnMut(u32)) -> std::io::Result<Ended> {
    imp::run(exe, args, cwd, timeout, cancel, done, on_pid)
}

/// Linux / macOS: `wine <exe> args` in `cwd` (Wine runs pspice.exe only; BetterSPICE itself is native), in its own
/// process group so that stopping the run stops every Wine process it started. `WINEPREFIX` is the prefix the exe lies
/// in; Wine's own debug output is off.
#[cfg(not(windows))]
pub fn run_hidden(exe: &Path, args: &[&str], cwd: &Path, timeout: Duration, cancel: &dyn Fn() -> bool, done: &mut dyn FnMut() -> bool, on_pid: &mut dyn FnMut(u32)) -> std::io::Result<Ended> {
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    let wine = crate::pspice::find_wine().ok_or_else(|| std::io::Error::other("Wine is not installed (PSpice runs under Wine on this system)"))?;
    let mut cmd = std::process::Command::new(&wine);
    cmd.arg(exe).args(args).current_dir(cwd).env("WINEDEBUG", "-all").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0);
    if let Some(p) = crate::pspice::wine_prefix_of(exe) {
        cmd.env("WINEPREFIX", p);
    }
    let mut child = cmd.spawn()?;
    let pid = child.id();
    on_pid(pid);
    let t0 = Instant::now();
    let ended = loop {
        if let Some(st) = child.try_wait()? {
            break Ended::Exited(st.code().unwrap_or(0) as u32);
        }
        if done() {
            break Ended::Done;
        }
        if cancel() {
            break Ended::Cancelled;
        }
        if t0.elapsed() > timeout {
            break Ended::Timeout;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    if !matches!(ended, Ended::Exited(_)) {
        let _ = std::process::Command::new("kill").args(["-KILL", &format!("-{pid}")]).stdout(Stdio::null()).stderr(Stdio::null()).status();
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(ended)
}
