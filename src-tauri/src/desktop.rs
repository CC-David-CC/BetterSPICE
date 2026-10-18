//! Desktop polish: recent files, files opened from the command line / Explorer (file associations, single
//! instance), window size and position across runs, the unsaved-changes prompt on close, About versions.
//!
//! Commands:
//! - `recent_files() -> [{path, name, time}]`, `add_recent({ path })`, `clear_recent()`; open_file / save_file add
//!   to the list themselves. Emits `app://recent` with the list whenever it changes.
//! - `take_open_requests() -> path[]`: files passed on the command line (double-clicked .bsc / .bspart) that the
//!   window has not opened yet. Later launches forward their files to the running window as `app://open-files`
//!   `{ paths }` (single instance).
//! - `set_dirty({ dirty, titles })`: the UI reports unsaved tabs; closing the window then asks Save / Don't save /
//!   Cancel. Save emits `app://save-and-close`; the UI saves and calls `close_now()`.
//! - `app_info() -> {app, version, engine, ngspice, webview, os, configDir, controlApi}`.
use crate::commands::config_dir;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

const MAX_RECENT: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Recent {
    pub path: String,
    pub name: String,
    /// Unix seconds of the last open / save.
    pub time: u64,
}

#[derive(Default)]
pub struct DesktopState {
    recent: Mutex<Option<Vec<Recent>>>,
    pending: Mutex<Vec<String>>,
    dirty: Mutex<(bool, Vec<String>)>,
    /// Set once the user confirmed closing (or there was nothing to save): the next close goes through.
    closing: Mutex<bool>,
}

fn recent_path() -> PathBuf {
    config_dir().join("recent.json")
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn load_recent(st: &DesktopState) -> Vec<Recent> {
    let mut g = st.recent.lock().unwrap();
    if g.is_none() {
        let list: Vec<Recent> = std::fs::read_to_string(recent_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        *g = Some(list);
    }
    g.clone().unwrap_or_default()
}

fn store_recent(app: &tauri::AppHandle, st: &DesktopState, list: Vec<Recent>) {
    let _ = std::fs::create_dir_all(config_dir());
    if let Err(e) = std::fs::write(recent_path(), serde_json::to_string_pretty(&list).unwrap_or_default()) {
        eprintln!("BetterSPICE: cannot write the recent files list {}: {e}", recent_path().display());
    }
    *st.recent.lock().unwrap() = Some(list.clone());
    let _ = app.emit("app://recent", list);
}

/// Put `path` at the top of the recent list (open_file / save_file call this).
pub fn note_recent(app: &tauri::AppHandle, path: &Path) {
    let Some(st) = app.try_state::<DesktopState>() else { return };
    let p = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut s = p.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        s = rest.to_string();
    }
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| s.clone());
    let mut list = load_recent(&st);
    list.retain(|r| !r.path.eq_ignore_ascii_case(&s));
    list.insert(0, Recent { path: s, name, time: now() });
    list.truncate(MAX_RECENT);
    store_recent(app, &st, list);
}

/// The recent list, files that no longer exist left out.
#[tauri::command]
pub fn recent_files(state: tauri::State<'_, DesktopState>) -> Vec<Recent> {
    load_recent(&state).into_iter().filter(|r| Path::new(&r.path).is_file()).collect()
}

#[tauri::command]
pub fn add_recent(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if !Path::new(&path).is_file() {
        return Err(format!("{path} is not a file; only existing files go on the recent list."));
    }
    note_recent(&app, Path::new(&path));
    Ok(())
}

#[tauri::command]
pub fn clear_recent(app: tauri::AppHandle, state: tauri::State<'_, DesktopState>) {
    store_recent(&app, &state, vec![]);
}

/* ------------------------------------------------------------ files from the command line */

/// .bsc / .bspart / .bssym paths among process arguments, made absolute against `cwd`.
pub fn file_args(args: &[String], cwd: &Path) -> Vec<String> {
    args.iter()
        .filter(|a| !a.starts_with('-'))
        .map(|a| if Path::new(a).is_absolute() { PathBuf::from(a) } else { cwd.join(a) })
        .filter(|p| p.is_file() && p.extension().map(|e| matches!(e.to_string_lossy().to_ascii_lowercase().as_str(), "bsc" | "bspart" | "bssym" | "json")).unwrap_or(false))
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

pub fn queue_startup_files(app: &tauri::AppHandle) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    let files = file_args(&args, &cwd);
    if let Some(st) = app.try_state::<DesktopState>() {
        st.pending.lock().unwrap().extend(files);
    }
}

/// Second launch (Explorer double-click while the app runs): forward its files and bring the window up.
pub fn on_second_instance(app: &tauri::AppHandle, argv: Vec<String>, cwd: String) {
    let files = file_args(&argv.into_iter().skip(1).collect::<Vec<_>>(), Path::new(&cwd));
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if !files.is_empty() {
        let _ = app.emit("app://open-files", json!({ "paths": files }));
    }
}

#[tauri::command]
pub fn take_open_requests(state: tauri::State<'_, DesktopState>) -> Vec<String> {
    std::mem::take(&mut *state.pending.lock().unwrap())
}

/* ------------------------------------------------------------ window state */

#[derive(Serialize, Deserialize, Default, Debug, Clone, Copy, PartialEq)]
pub struct WinState {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub maximized: bool,
}

fn win_path() -> PathBuf {
    config_dir().join("window.json")
}

/// Is the saved rectangle still (mostly) on one of the monitors? `monitors`: (x, y, w, h).
pub fn on_screen(s: &WinState, monitors: &[(i32, i32, u32, u32)]) -> bool {
    s.w >= 400 && s.h >= 300 && monitors.iter().any(|&(mx, my, mw, mh)| {
        // the title bar area (top 40 px, middle half) must be visible
        let cx = s.x + s.w as i32 / 2;
        cx >= mx && cx < mx + mw as i32 && s.y >= my - 8 && s.y + 40 <= my + mh as i32
    })
}

pub fn restore_window(app: &tauri::AppHandle) {
    let Some(w) = app.get_webview_window("main") else { return };
    let Some(s) = std::fs::read_to_string(win_path()).ok().and_then(|t| serde_json::from_str::<WinState>(&t).ok()) else { return };
    let mons: Vec<(i32, i32, u32, u32)> = w.available_monitors().unwrap_or_default().iter().map(|m| (m.position().x, m.position().y, m.size().width, m.size().height)).collect();
    if !on_screen(&s, &mons) {
        return; // monitor unplugged or resolution changed: keep the centred default
    }
    let _ = w.set_size(tauri::PhysicalSize::new(s.w, s.h));
    let _ = w.set_position(tauri::PhysicalPosition::new(s.x, s.y));
    if s.maximized {
        let _ = w.maximize();
    }
}

pub fn save_window(w: &tauri::Window) {
    let maximized = w.is_maximized().unwrap_or(false);
    let mut s: WinState = std::fs::read_to_string(win_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    s.maximized = maximized;
    if !maximized && !w.is_minimized().unwrap_or(false) {
        if let (Ok(p), Ok(z)) = (w.outer_position(), w.inner_size()) {
            s.x = p.x;
            s.y = p.y;
            s.w = z.width;
            s.h = z.height;
        }
    }
    let _ = std::fs::create_dir_all(config_dir());
    let _ = std::fs::write(win_path(), serde_json::to_string(&s).unwrap_or_default());
}

/* ------------------------------------------------------------ close with unsaved changes */

#[tauri::command]
pub fn set_dirty(state: tauri::State<'_, DesktopState>, dirty: bool, titles: Option<Vec<String>>) {
    *state.dirty.lock().unwrap() = (dirty, titles.unwrap_or_default());
}

/// Close the window without asking again (after the UI saved).
#[tauri::command]
pub fn close_now(app: tauri::AppHandle, state: tauri::State<'_, DesktopState>) {
    *state.closing.lock().unwrap() = true;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.close();
    }
}

/// Window event hook: remembers the window rectangle and asks before discarding unsaved work.
pub fn on_window_event(w: &tauri::Window, ev: &tauri::WindowEvent) {
    // pop-out windows (detached scopes) close on their own; when the main window goes, they go with it
    if w.label() != "main" {
        return;
    }
    if let tauri::WindowEvent::Destroyed = ev {
        for (label, pw) in w.app_handle().webview_windows() {
            if label != "main" {
                let _ = pw.destroy();
            }
        }
        return;
    }
    let tauri::WindowEvent::CloseRequested { api, .. } = ev else { return };
    save_window(w);
    let app = w.app_handle().clone();
    let Some(st) = app.try_state::<DesktopState>() else { return };
    if *st.closing.lock().unwrap() {
        return;
    }
    let (dirty, titles) = st.dirty.lock().unwrap().clone();
    if !dirty {
        return;
    }
    api.prevent_close();
    let what = match titles.len() {
        0 => "The circuit has unsaved changes.".to_string(),
        1 => format!("{} has unsaved changes.", titles[0]),
        n => format!("{n} circuits have unsaved changes: {}.", titles.join(", ")),
    };
    std::thread::spawn(move || {
        let r = app
            .dialog()
            .message(format!("{what}\n\nSave before closing BetterSPICE?"))
            .title("Unsaved changes")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::YesNoCancelCustom("Save".into(), "Don't save".into(), "Cancel".into()))
            .blocking_show_with_result();
        let st = app.state::<DesktopState>();
        match r {
            MessageDialogResult::Yes => {
                let _ = app.emit("app://save-and-close", ());
            }
            MessageDialogResult::Custom(ref s) if s == "Save" => {
                let _ = app.emit("app://save-and-close", ());
            }
            MessageDialogResult::No => close_now(app.clone(), st),
            MessageDialogResult::Custom(ref s) if s == "Don't save" => close_now(app.clone(), st),
            _ => {}
        }
    });
}

/* ------------------------------------------------------------ About */

#[tauri::command]
pub fn app_info(app: tauri::AppHandle) -> Value {
    let (engine, ngspice) = bs_verify::versions();
    json!({
        "app": "BetterSPICE",
        "version": app.package_info().version.to_string(),
        "engine": engine,
        "ngspice": ngspice,
        "webview": tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})")),
        "tauri": tauri::VERSION,
        "os": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        "configDir": config_dir().to_string_lossy(),
        "controlApi": crate::agent_api::agent_info(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_state_must_be_on_a_monitor() {
        let mons = [(0, 0, 1920, 1080), (1920, 0, 2560, 1440)];
        assert!(on_screen(&WinState { x: 100, y: 50, w: 1600, h: 1000, maximized: false }, &mons));
        assert!(on_screen(&WinState { x: 2000, y: 10, w: 1600, h: 1000, maximized: false }, &mons));
        assert!(!on_screen(&WinState { x: 5000, y: 10, w: 1600, h: 1000, maximized: false }, &mons));
        assert!(!on_screen(&WinState { x: 100, y: 1070, w: 1600, h: 1000, maximized: false }, &mons));
        assert!(!on_screen(&WinState { x: 0, y: 0, w: 100, h: 100, maximized: false }, &mons));
    }

    #[test]
    fn file_args_keep_circuit_files_only() {
        let dir = std::env::temp_dir().join(format!("bs-args-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.bsc"), "{}").unwrap();
        std::fs::write(dir.join("b.bspart"), "{}").unwrap();
        std::fs::write(dir.join("c.txt"), "").unwrap();
        let got = file_args(&["a.bsc".into(), "--flag".into(), "b.bspart".into(), "c.txt".into(), "missing.bsc".into()], &dir);
        assert_eq!(got.len(), 2, "{got:?}");
        assert!(got[0].ends_with("a.bsc") && got[1].ends_with("b.bspart"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
