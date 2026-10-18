//! `import_file` Tauri command (AG8): KiCad / EasyEDA Pro schematic -> `.bsc` document + import report.
//!
//! `invoke('import_file', { path })` reads the file from disk (sub-sheets next to it are found automatically);
//! `invoke('import_file', { name, bytes })` imports in-memory bytes (a single file or a .zip of a project).
//! Optional `options: { flat?: boolean, addSupplies?: boolean }`.
//! Resolves `{ doc, report, diags }`; rejects with a Diag[] when the file cannot be read.

use serde_json::{json, Value};

#[tauri::command]
pub async fn import_file(path: Option<String>, name: Option<String>, bytes: Option<Vec<u8>>, options: Option<Value>) -> Result<Value, Value> {
    tauri::async_runtime::spawn_blocking(move || run(path, name, bytes, options)).await.map_err(|e| json!([{ "severity": "Error", "code": "E_IMPORT_FORMAT", "message": format!("The import worker stopped unexpectedly: {e}."), "fix": "Try again; if it repeats, import from the command line with bspice import.", "parts": [], "at": [], "time": null }]))?
}

fn run(path: Option<String>, name: Option<String>, bytes: Option<Vec<u8>>, options: Option<Value>) -> Result<Value, Value> {
    let o = options.unwrap_or(Value::Null);
    let opts = bs_import::Options {
        add_supplies: o.get("addSupplies").and_then(|v| v.as_bool()).unwrap_or(true),
        flat: o.get("flat").and_then(|v| v.as_bool()).unwrap_or(false),
        schematic: o.get("schematic").and_then(|v| v.as_str()).map(|s| s.to_string()),
    };
    let err = |m: String, fix: &str| json!([{ "severity": "Error", "code": "E_IMPORT_FORMAT", "message": m, "fix": fix, "parts": [], "at": [], "time": null }]);
    let res = if let Some(p) = path {
        let pb = std::path::PathBuf::from(&p);
        let data = std::fs::read(&pb).map_err(|e| err(format!("Cannot read {p}: {e}."), "Check that the file exists and is not open exclusively in another program."))?;
        let files = bs_import::DirFiles { root: pb.parent().map(|x| x.to_path_buf()).unwrap_or_default() };
        let nm = pb.file_name().map(|x| x.to_string_lossy().into_owned()).unwrap_or(p.clone());
        bs_import::import(&nm, &data, &files, &opts)
    } else if let Some(b) = bytes {
        let files = bs_import::MemFiles::default();
        bs_import::import(name.as_deref().unwrap_or("import"), &b, &files, &opts)
    } else {
        return Err(err("import_file needs either a path or name + bytes.".into(), "Pass { path } or { name, bytes }."));
    };
    match res {
        Ok(r) => Ok(json!({ "doc": r.doc, "report": r.report, "diags": r.diags })),
        Err(d) => Err(serde_json::to_value(d).unwrap_or(Value::Null)),
    }
}
