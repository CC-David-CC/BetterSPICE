use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize, Default)]
pub struct Filter {
    pub name: String,
    pub extensions: Vec<String>,
}

fn default_filters() -> Vec<Filter> {
    vec![
        Filter { name: "BetterSPICE circuit".into(), extensions: vec!["bsc".into()] },
        Filter { name: "BetterSPICE part".into(), extensions: vec!["bspart".into()] },
        Filter { name: "All files".into(), extensions: vec!["*".into()] },
    ]
}

#[derive(Serialize)]
pub struct OpenedFile {
    pub path: String,
    pub text: String,
}

fn norm(p: &std::path::Path) -> String {
    p.to_string_lossy().to_string()
}

/// A canonical path in the form users, agents and `Path::is_file` know: `\\?\C:\x` -> `C:\x` and
/// `\\?\UNC\server\share\x` -> `\\server\share\x` (a plain strip of the `\\?\` prefix turned the latter into the
/// relative path `UNC\server\share\x`, so files opened from a network share vanished from the recent list).
pub fn plain_path(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.to_string()
    }
}

#[cfg(test)]
mod path_tests {
    use super::plain_path;
    use std::path::Path;

    #[test]
    fn verbatim_prefixes_are_removed_without_breaking_unc() {
        assert_eq!(plain_path(Path::new(r"\\?\C:\Users\me\a b.bsc")), r"C:\Users\me\a b.bsc");
        assert_eq!(plain_path(Path::new(r"\\?\UNC\srv\share\dir\a.bsc")), r"\\srv\share\dir\a.bsc");
        assert_eq!(plain_path(Path::new(r"C:\x\a.bsc")), r"C:\x\a.bsc");
        assert_eq!(plain_path(Path::new("rel/a.bsc")), "rel/a.bsc");
    }
}

/// Show the native Open dialog and read the chosen file. `null` when the user cancels.
#[tauri::command]
pub async fn open_file<R: tauri::Runtime>(app: tauri::AppHandle<R>, title: Option<String>, filters: Option<Vec<Filter>>) -> Result<Option<OpenedFile>, String> {
    let mut d = app.dialog().file().set_title(title.unwrap_or_else(|| "Open circuit".into()));
    for f in filters.unwrap_or_else(default_filters) {
        let ext: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
        d = d.add_filter(f.name, &ext);
    }
    let Some(fp) = d.blocking_pick_file() else { return Ok(None) };
    let path = fp
        .into_path()
        .map_err(|e| format!("The chosen file is not a local path ({e}); pick a file on a local or mapped drive."))?;
    let text = read_text_file(&path)?;
    crate::desktop::note_recent(&app, &path);
    Ok(Some(OpenedFile { path: norm(&path), text }))
}

/// Write `text` to `path`, or (no path) show the Save dialog first. Returns the written path, `null` on cancel.
#[tauri::command]
pub async fn save_file<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    text: String,
    path: Option<String>,
    suggested_name: Option<String>,
    filters: Option<Vec<Filter>>,
) -> Result<Option<String>, String> {
    let target = match path {
        Some(p) => std::path::PathBuf::from(p),
        None => {
            let mut d = app.dialog().file().set_title("Save circuit");
            if let Some(n) = suggested_name {
                d = d.set_file_name(n);
            }
            for f in filters.unwrap_or_else(default_filters) {
                let ext: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
                d = d.add_filter(f.name, &ext);
            }
            let Some(fp) = d.blocking_save_file() else { return Ok(None) };
            fp.into_path()
                .map_err(|e| format!("The chosen location is not a local path ({e}); save to a local or mapped drive."))?
        }
    };
    crate::watcher::note_own_write(&app, &target, &text);
    write_text_file(&target, &text)?;
    if target.extension().map(|e| e == "bsc").unwrap_or(false) {
        crate::desktop::note_recent(&app, &target);
    }
    Ok(Some(norm(&target)))
}

/// Largest text file the window reads (circuits, parts, symbols are kilobytes; a mistaken pick of a video or a
/// disk image must not freeze the webview while hundreds of megabytes cross the IPC bridge).
pub const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;

/// Read a UTF-8 text file for the window, with errors that say what is wrong: a folder, a missing file, a binary
/// or non-UTF-8 file, a file too large to be a circuit. A UTF-8 byte-order mark (Notepad adds one) is dropped so
/// the JSON parses.
pub fn read_text_file(path: &std::path::Path) -> Result<String, String> {
    let shown = path.display();
    let meta = std::fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("Cannot read {shown}: the file does not exist. Check the path; it may have been moved or deleted."),
        std::io::ErrorKind::PermissionDenied => format!("Cannot read {shown}: access denied. Check that you may read the file."),
        _ => format!("Cannot read {shown}: {e}. Check the path is correct and the file is not locked."),
    })?;
    if meta.is_dir() {
        return Err(format!("Cannot read {shown}: it is a folder, not a file. Pick a file inside it."));
    }
    if meta.len() > MAX_TEXT_BYTES {
        return Err(format!(
            "Cannot read {shown}: it is {:.0} MB, too large for a circuit, part or symbol file (limit {} MB). Check that you picked the right file.",
            meta.len() as f64 / 1048576.0,
            MAX_TEXT_BYTES / 1048576
        ));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Cannot read {shown}: {e}. Check the file is not locked by another program."))?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    match std::str::from_utf8(bytes) {
        Ok(t) => Ok(t.to_string()),
        Err(e) => {
            let what = if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
                "it is saved as UTF-16; save it as UTF-8".to_string()
            } else if bytes.iter().take(8192).any(|&b| b == 0) {
                "it is a binary file, not text".to_string()
            } else {
                format!("it is not UTF-8 text (invalid byte at offset {}); save it as UTF-8", e.valid_up_to())
            };
            Err(format!("Cannot read {shown}: {what}. BetterSPICE files are UTF-8 JSON."))
        }
    }
}

/// Write `text` to `path` without ever leaving a half-written file: the text goes to a temporary file next to it
/// that then replaces the target (a crash, a full disk or a lost network share mid-save used to truncate the
/// circuit). When the replace is not possible (another program holds the file open without delete sharing) the
/// file is written in place as before.
pub fn write_text_file(path: &std::path::Path, text: &str) -> Result<(), String> {
    let shown = path.display();
    if path.is_dir() {
        return Err(format!("Cannot write {shown}: it is a folder. Choose a file name inside it."));
    }
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() && !dir.is_dir() {
            return Err(format!("Cannot write {shown}: folder {} does not exist. Create it first or choose another folder.", dir.display()));
        }
    }
    let link = std::fs::symlink_metadata(path).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    if std::fs::metadata(path).map(|m| m.permissions().readonly()).unwrap_or(false) {
        return Err(format!("Cannot write {shown}: the file is read-only. Clear its read-only attribute or save under another name."));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    let tmp = path.with_file_name(format!(".{name}.{}.tmp", std::process::id()));
    // a symbolic link is written through (replacing it would swap the link for a plain file)
    if !link {
        let staged = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, path));
        if staged.is_ok() {
            return Ok(());
        }
        let _ = std::fs::remove_file(&tmp); // best effort: the staging file may not exist when the first write failed
    }
    std::fs::write(path, text).map_err(|e| {
        let hint = match e.kind() {
            std::io::ErrorKind::PermissionDenied => "Check you have write permission, the file is not read-only and no other program has it open.",
            _ => "Check the disk has space and the folder is still reachable.",
        };
        format!("Cannot write {shown}: {e}. {hint}")
    })
}

#[tauri::command]
pub async fn read_text(path: String) -> Result<String, String> {
    read_text_file(std::path::Path::new(&path))
}

#[tauri::command]
pub async fn write_text<R: tauri::Runtime>(app: tauri::AppHandle<R>, path: String, text: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    crate::watcher::note_own_write(&app, &p, &text);
    write_text_file(&p, &text)
}

/// Run analysis `analysis` (`op` | `tran` | `ac` | `dc`) on a worker thread.
/// The circuit is `json` (text) or `doc` (the editor's engine-input document as an object: flattened, tied
/// package pins as labels). Circuits with vendor / accurate-only models (`p.model` + `p.lib` | `p.modelId`,
/// `subckt`) run in ngspice through the accurate deck (accurate.rs), other circuits in bs-engine; both return the
/// engine's result shape. `path` (the circuit file) resolves relative model files and sheet files.
/// Rejects with an array of Diags (JSON objects) so the Diagnostics panel can show them.
#[tauri::command]
pub async fn simulate(json: Option<String>, doc: Option<Value>, analysis: String, params: Option<Value>, path: Option<String>) -> Result<Value, Value> {
    let params = params.unwrap_or(Value::Null);
    let json = match (json, doc) {
        (Some(j), _) => j,
        (None, Some(d)) => d.to_string(),
        (None, None) => {
            return Err(serde_json::to_value(vec![bs_cli::diag::DiagJson::error(
                "E_PARAM",
                "simulate needs the circuit: pass json (the .bsc text) or doc (the document object).",
                "Call simulate({ json, analysis, params }).",
            )])
            .unwrap_or(Value::Null))
        }
    };
    let res = tauri::async_runtime::spawn_blocking(move || {
        let file = path.as_deref().map(std::path::Path::new);
        if crate::accurate::needed(&json) {
            let base = file.and_then(|p| p.parent()).map(|p| p.to_path_buf()).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
            return crate::accurate::simulate(&json, &analysis, &params, &base);
        }
        bs_cli::sim::simulate_in(&json, file, &analysis, &params).map_err(|d| serde_json::to_value(d).unwrap_or(Value::Null))
    })
    .await;
    match res {
        Ok(r) => r,
        Err(e) => Err(serde_json::to_value(vec![bs_cli::diag::DiagJson::error(
            "E_INTERNAL",
            format!("The simulation worker thread crashed: {e}."),
            "Save the circuit and report it with the file attached; try a smaller stop time meanwhile.",
        )])
        .unwrap_or(Value::Null)),
    }
}

/// Progress of the ngspice run in flight (accurate-mode Simulate): `{busy, queued, status, percent, elapsed_ms}`.
/// Polled by the UI's progress bar; cheap and safe while `simulate` runs on its worker thread.
#[tauri::command]
pub fn simulate_progress() -> Value {
    serde_json::to_value(bs_ngspice::progress()).unwrap_or(Value::Null)
}

/// Cancel the ngspice run in flight; its `simulate` call then rejects with "Simulation cancelled.".
/// Returns false when nothing was running.
#[tauri::command]
pub fn simulate_cancel() -> bool {
    bs_ngspice::cancel()
}

/// Validate a circuit: every Diag (errors and warnings) as JSON.
#[tauri::command]
pub async fn validate(json: String) -> Result<Value, String> {
    let d = tauri::async_runtime::spawn_blocking(move || bs_cli::sim::validate(&json))
        .await
        .map_err(|e| format!("The validation worker thread crashed: {e}."))?;
    Ok(serde_json::to_value(d).unwrap_or(Value::Null))
}

/// Example circuits from `../examples` (or `$BSPICE_EXAMPLES`).
#[tauri::command]
pub async fn list_examples() -> Result<Vec<bs_cli::examples::ExampleInfo>, String> {
    let dir = bs_cli::examples::find_examples_dir().ok_or_else(|| {
        "No examples folder found next to the app or in any parent of the working directory. Set BSPICE_EXAMPLES to the folder that holds the .bsc examples."
            .to_string()
    })?;
    Ok(bs_cli::examples::list_examples(&dir))
}

/// `%APPDATA%/BetterSPICE` (Windows) / `~/.config/BetterSPICE`: the folder that holds the agent token,
/// the user parts library, recent files and window state.
pub fn config_dir() -> std::path::PathBuf {
    bs_cli::hub::token_path().parent().map(|p| p.to_path_buf()).unwrap_or_else(std::env::temp_dir)
}

/// The user parts library folder (`%APPDATA%/BetterSPICE/parts`), created on first use.
#[tauri::command]
pub async fn user_parts_dir() -> Result<String, String> {
    let d = config_dir().join("parts");
    std::fs::create_dir_all(&d)
        .map_err(|e| format!("Cannot create the parts folder {}: {e}. Check that %APPDATA% is writable.", d.display()))?;
    Ok(norm(&d))
}

/// File names (not paths) of the regular files in `path`, sorted. Folders are skipped.
#[tauri::command]
pub async fn list_dir(path: String) -> Result<Vec<String>, String> {
    let rd = std::fs::read_dir(&path)
        .map_err(|e| format!("Cannot list {path}: {e}. Check the folder exists and you may read it."))?;
    let mut out: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    out.sort_by_key(|s| s.to_lowercase());
    Ok(out)
}

/// Delete one file. Missing files are not an error (the result is the same). Refuses folders.
#[tauri::command]
pub async fn remove_file(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if p.is_dir() {
        return Err(format!("{path} is a folder; remove_file only deletes single files."));
    }
    match std::fs::remove_file(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot delete {path}: {e}. Close any program that has the file open and try again.")),
    }
}

/// `verify_circuit({ json, path? })`: the circuit in bs-engine and in ngspice, compared per analysis and signal
/// (the `.verify.json` next to `path`, else automatic settings). Same result as the MCP tool.
#[tauri::command]
pub async fn verify_circuit(json: String, path: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || bs_cli::mcp::verify_doc(&json, path.as_deref().map(std::path::Path::new)))
        .await
        .map_err(|e| format!("The verification worker stopped unexpectedly: {e}."))
}
