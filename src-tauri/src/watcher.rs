//! Watches the open circuit file. External writes (an AI agent, a text editor, git) emit
//! `file://changed` `{ path, text }` so the UI reloads in place. Writes made through our own
//! `save_file` / `write_text` commands are recognised by content and not echoed back.
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct WatchState {
    inner: Mutex<Option<Active>>,
    /// Last text we wrote ourselves (path, text) so the change notification is suppressed.
    own: Arc<Mutex<Option<(PathBuf, String)>>>,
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

pub fn note_own_write(app: &tauri::AppHandle, path: &Path, text: &str) {
    if let Some(st) = app.try_state::<WatchState>() {
        *st.own.lock().unwrap() = Some((canon(path), text.to_string()));
    }
}

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

#[tauri::command]
pub fn watch_file(app: tauri::AppHandle, state: tauri::State<'_, WatchState>, path: String) -> Result<(), String> {
    let target = canon(Path::new(&path));
    if !target.is_file() {
        return Err(format!("Cannot watch {path}: the file does not exist. Save the circuit first."));
    }
    let dir = target
        .parent()
        .map(|d| d.to_path_buf())
        .ok_or_else(|| format!("Cannot watch {path}: it has no parent folder."))?;
    let own = state.own.clone();
    let tgt = target.clone();
    let app2 = app.clone();
    let last = Mutex::new((Instant::now(), String::new()));
    // Watch the folder, not the file: editors and agents often write via rename, which drops file watches.
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, notify::EventKind::Modify(_) | notify::EventKind::Create(_)) {
            return;
        }
        if !ev.paths.iter().any(|p| canon(p) == tgt) {
            return;
        }
        // Writers may truncate then write: give them a moment, then read the final text.
        std::thread::sleep(Duration::from_millis(60));
        let Ok(text) = std::fs::read_to_string(&tgt) else { return };
        if text.trim().is_empty() {
            return; // mid-write
        }
        if is_own_echo(&mut own.lock().unwrap(), &tgt, &text) {
            return;
        }
        {
            let mut l = last.lock().unwrap();
            if l.1 == text && l.0.elapsed() < Duration::from_millis(1500) {
                return; // duplicate event for the same write
            }
            *l = (Instant::now(), text.clone());
        }
        // the path as the user and agents know it (`C:\x`, not the canonical `\\?\C:\x`)
        let path = crate::commands::plain_path(&tgt);
        if let Some(h) = crate::agent_api::hub() {
            h.emit("file.changed", serde_json::json!({ "path": path }));
        }
        let _ = app2.emit("file://changed", Changed { path, text });
    })
    .map_err(|e| format!("Cannot start the file watcher for {path}: {e}."))?;
    w.watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| format!("Cannot watch folder {}: {e}.", dir.display()))?;
    *state.inner.lock().unwrap() = Some(Active { path: target, _w: w });
    Ok(())
}

#[tauri::command]
pub fn unwatch_file(state: tauri::State<'_, WatchState>) -> Option<String> {
    state.inner.lock().unwrap().take().map(|a| crate::commands::plain_path(&a.path))
}

/// Is `text` what our own last write (`note_own_write`) put into `target`? Then the change notification is just
/// the echo of our save. Different content clears the record: when someone else later writes the very text we
/// saved earlier (an agent undoing its edit, git checkout), that is a real change and must reach the window.
fn is_own_echo(own: &mut Option<(PathBuf, String)>, target: &Path, text: &str) -> bool {
    match own {
        Some((p, t)) if p == target => {
            if t == text {
                true
            } else {
                *own = None;
                false
            }
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_write_is_forgotten_once_someone_else_writes_something_else() {
        let f = PathBuf::from("c.bsc");
        let mut own = Some((f.clone(), "A".to_string()));
        assert!(is_own_echo(&mut own, &f, "A"), "the echo of our save");
        assert!(is_own_echo(&mut own, &f, "A"), "several notifications per write");
        assert!(!is_own_echo(&mut own, &f, "B"), "an agent wrote B");
        assert!(!is_own_echo(&mut own, &f, "A"), "the agent wrote our old text A back: that is a change to show");
        assert!(!is_own_echo(&mut Some((PathBuf::from("other.bsc"), "A".into())), &f, "A"), "another file");
    }
}
