//! Watches the open circuit file. External writes (an AI agent, a text editor, git) emit
//! `file://changed` `{ path, text }` so the UI reloads in place. Writes made through our own
//! `save_file` / `write_text` commands are recognised by content and not echoed back.
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, Runtime};

#[derive(Default)]
pub struct WatchState {
    inner: Arc<Mutex<Option<Active>>>,
    /// Texts we wrote ourselves (path, text), newest last, so their change notifications are suppressed. One per path:
    /// a save writes the circuit and then its sheet files, and a single slot forgot the circuit before its event came.
    own: Arc<Mutex<Vec<(PathBuf, String)>>>,
}

struct Active {
    path: PathBuf,
    _w: RecommendedWatcher,
}

#[derive(Serialize, Clone)]
struct Changed {
    path: String,
    text: String,
}

pub fn note_own_write<R: Runtime>(app: &tauri::AppHandle<R>, path: &Path, text: &str) {
    if let Some(st) = app.try_state::<WatchState>() {
        let p = canon(path);
        let mut own = st.own.lock().unwrap_or_else(|e| e.into_inner());
        own.retain(|(q, _)| q != &p);
        own.push((p, text.to_string()));
        let n = own.len();
        if n > OWN_MAX {
            own.drain(..n - OWN_MAX);
        }
    }
}

/// Own writes remembered (a circuit and its sheet files, parts saved to the library meanwhile).
const OWN_MAX: usize = 32;

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

#[tauri::command]
pub fn watch_file<R: Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, WatchState>, path: String) -> Result<(), String> {
    let target = canon(Path::new(&path));
    if !target.is_file() {
        return Err(format!("Cannot watch {path}: the file does not exist. Save the circuit first."));
    }
    let dir = target
        .parent()
        .map(|d| d.to_path_buf())
        .ok_or_else(|| format!("Cannot watch {path}: it has no parent folder."))?;
    let own = state.own.clone();
    let current = state.inner.clone();
    let tgt = target.clone();
    let app2 = app.clone();
    let last = Mutex::new((Instant::now(), String::new()));
    let gone = std::sync::atomic::AtomicBool::new(false);
    // Watch the folder, not the file: editors and agents often write via rename, which drops file watches.
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let ev = match res {
            Ok(ev) => ev,
            Err(e) => {
                log!("BetterSPICE: file watcher error for {}: {e}", tgt.display());
                return;
            }
        };
        // a deleted (or renamed-away) file no longer canonicalises: compare its folder's canonical path and its name
        let is_tgt = |p: &Path| canon(p) == tgt || p.parent().zip(p.file_name()).is_some_and(|(d, n)| canon(d).join(n) == tgt);
        if !ev.paths.iter().any(|p| is_tgt(p)) {
            return;
        }
        // HX4-15: the open file deleted or moved away said nothing; the window kept the circuit as if it were saved. An
        // editor that saves by delete-and-rename writes it back at once, so look again after a moment
        if matches!(ev.kind, notify::EventKind::Remove(_) | notify::EventKind::Modify(notify::event::ModifyKind::Name(notify::event::RenameMode::From))) {
            std::thread::sleep(Duration::from_millis(700));
            if tgt.exists() || current.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|a| a.path != tgt).unwrap_or(true) {
                return;
            }
            if !gone.swap(true, std::sync::atomic::Ordering::SeqCst) {
                let _ = app2.emit("file://removed", serde_json::json!({ "path": crate::commands::plain_path(&tgt) }));
            }
            return;
        }
        if !matches!(ev.kind, notify::EventKind::Modify(_) | notify::EventKind::Create(_)) {
            return;
        }
        // back on disk (written again by Save or another program): a later delete is told again
        gone.store(false, std::sync::atomic::Ordering::SeqCst);
        // Writers may truncate then write: give them a moment, then read the final text. A writer that still holds
        // the file locked (an editor saving a large file) gets a few more tries before the change is given up on.
        std::thread::sleep(Duration::from_millis(60));
        // read through the plain path: the canonical one (with the verbatim prefix) ended up in the "Cannot read ..." message the window shows
        let shown = PathBuf::from(crate::commands::plain_path(&tgt));
        let mut read = crate::commands::read_text_file(&shown);
        for _ in 0..8 {
            if read.is_ok() || !tgt.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
            read = crate::commands::read_text_file(&shown);
        }
        let text = match read {
            Ok(t) => t,
            Err(e) => {
                if tgt.exists() {
                    log!("BetterSPICE: the open file changed on disk but cannot be reloaded: {e}");
                    // the window says so: otherwise it keeps showing the old circuit as if nothing happened
                    let _ = app2.emit("file://error", serde_json::json!({ "path": crate::commands::plain_path(&tgt), "message": e }));
                }
                return;
            }
        };
        if text.trim().is_empty() {
            return; // mid-write
        }
        if is_own_echo(&mut own.lock().unwrap_or_else(|e| e.into_inner()), &tgt, &text) {
            return;
        }
        {
            let mut l = last.lock().unwrap_or_else(|e| e.into_inner());
            if l.1 == text && l.0.elapsed() < Duration::from_millis(1500) {
                return; // duplicate event for the same write
            }
            *l = (Instant::now(), text.clone());
        }
        // this watch was replaced (another file opened) while the read waited: its text is not the open file's
        if current.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|a| a.path != tgt).unwrap_or(true) {
            return;
        }
        // the path as the user and agents know it (`C:\x`, not the canonical `\\?\C:\x`)
        let path = crate::commands::plain_path(&tgt);
        if let Some(h) = crate::agent_api::hub() {
            h.emit("file.changed", serde_json::json!({ "path": path }));
        }
        if let Err(e) = app2.emit("file://changed", Changed { path, text }) {
            log!("BetterSPICE: cannot tell the window that {} changed: {e}", tgt.display());
        }
    })
    .map_err(|e| format!("Cannot start the file watcher for {path}: {e}."))?;
    w.watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| format!("Cannot watch folder {}: {e}.", dir.display()))?;
    *state.inner.lock().unwrap_or_else(|e| e.into_inner()) = Some(Active { path: target, _w: w });
    Ok(())
}

#[tauri::command]
pub fn unwatch_file(state: tauri::State<'_, WatchState>) -> Option<String> {
    state.inner.lock().unwrap_or_else(|e| e.into_inner()).take().map(|a| crate::commands::plain_path(&a.path))
}

/// Is `text` what our own last write (`note_own_write`) put into `target`? Then the change notification is just
/// the echo of our save. Different content clears the record: when someone else later writes the very text we
/// saved earlier (an agent undoing its edit, git checkout), that is a real change and must reach the window.
fn is_own_echo(own: &mut Vec<(PathBuf, String)>, target: &Path, text: &str) -> bool {
    match own.iter().position(|(p, _)| p == target) {
        Some(i) if own[i].1 == text => true,
        Some(i) => {
            own.remove(i);
            false
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_write_is_forgotten_once_someone_else_writes_something_else() {
        let f = PathBuf::from("c.bsc");
        // the circuit, then a sheet file written after it (the save of a circuit with sheets)
        let mut own = vec![(f.clone(), "A".to_string()), (PathBuf::from("s1.bsc"), "S".to_string())];
        assert!(is_own_echo(&mut own, &f, "A"), "the echo of our save, though a sheet file was written after it");
        assert!(is_own_echo(&mut own, &f, "A"), "several notifications per write");
        assert!(!is_own_echo(&mut own, &f, "B"), "an agent wrote B");
        assert!(!is_own_echo(&mut own, &f, "A"), "the agent wrote our old text A back: that is a change to show");
        assert!(is_own_echo(&mut own, Path::new("s1.bsc"), "S"), "the sheet file's own echo is still known");
        assert!(!is_own_echo(&mut vec![(PathBuf::from("other.bsc"), "A".into())], &f, "A"), "another file");
    }
}
