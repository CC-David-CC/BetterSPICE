//! File > Export EasyEDA Pro project / KiCad schematic: `bs_cli::export_easyeda` and `bs_cli::kicad_export` (the same
//! code as `bspice export-easyeda` and `bspice export-kicad`) for the open circuit.
//!
//! `sch_export_preview({ json, path?, target })` builds the export without writing and returns what it holds
//! (`{ parts, leftOut: [{ part, type, reason }], notes }`), so the dialog shows the backend's own counts.
//! `sch_export_save({ json, path?, target, name })` shows the Save dialog and writes the file (KiCad: the `.kicad_sch`
//! and its `.kicad_pro` next to it, named after the chosen file). Returns the written path, `null` on cancel.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri_plugin_dialog::DialogExt;

fn base_of(path: Option<&str>) -> (PathBuf, String) {
    let base = path.map(Path::new).and_then(Path::parent).filter(|p| p.is_absolute()).map(Path::to_path_buf).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    (base, path.unwrap_or("").replace('\\', "/"))
}

fn diags(d: Vec<bs_cli::diag::DiagJson>) -> Value {
    serde_json::to_value(d).unwrap_or(Value::Null)
}

/// What the export of `json` holds, without writing it.
pub fn preview(json: &str, path: Option<&str>, target: &str) -> Result<Value, Value> {
    let (base, shown) = base_of(path);
    match target {
        "easyeda" => {
            let x = bs_cli::export_easyeda::build(json, &base, &shown).map_err(diags)?;
            // the notes that name something not written are the left-out list (EasyEDA names kinds, not parts)
            let out: Vec<Value> = x.notes.iter().filter(|n| n.contains("not written")).map(|n| json!({ "part": "", "type": "", "reason": n })).collect();
            Ok(json!({ "parts": x.components, "leftOut": out, "notes": x.notes }))
        }
        "kicad" => {
            let x = bs_cli::kicad_export::build(json, &base, &shown, "schematic").map_err(diags)?;
            let out: Vec<Value> = x.skipped.iter().map(|k| json!({ "part": k.part, "type": k.part_type, "reason": k.reason })).collect();
            Ok(json!({ "parts": x.stats.parts, "leftOut": out, "notes": [] }))
        }
        t => Err(Value::String(format!("Unknown export target `{t}`: use easyeda or kicad."))),
    }
}

/// Build the export for the chosen file and write it; returns the written path.
pub fn write(json: &str, path: Option<&str>, target: &str, out: &Path) -> Result<String, Value> {
    let (base, shown) = base_of(path);
    match target {
        "easyeda" => {
            let x = bs_cli::export_easyeda::build(json, &base, &shown).map_err(diags)?;
            bs_cli::fsx::write_bytes(out, &x.bytes).map_err(Value::String)?;
        }
        "kicad" => {
            let stem = out.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "schematic".into());
            let x = bs_cli::kicad_export::build(json, &base, &shown, &stem).map_err(diags)?;
            bs_cli::fsx::write_text(out, &x.sch).map_err(Value::String)?;
            bs_cli::fsx::write_text(&out.with_extension("kicad_pro"), &x.pro).map_err(Value::String)?;
        }
        t => return Err(Value::String(format!("Unknown export target `{t}`: use easyeda or kicad."))),
    }
    Ok(out.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub async fn sch_export_preview(json: String, path: Option<String>, target: String) -> Result<Value, Value> {
    match tauri::async_runtime::spawn_blocking(move || preview(&json, path.as_deref(), &target)).await {
        Ok(r) => r,
        Err(e) => Err(Value::String(format!("The export thread crashed: {e}. Save the circuit and report it with the file attached."))),
    }
}

#[tauri::command]
pub async fn sch_export_save<R: tauri::Runtime>(app: tauri::AppHandle<R>, json: String, path: Option<String>, target: String, name: String) -> Result<Option<String>, Value> {
    let (title, filter, ext) = match target.as_str() {
        "easyeda" => ("Export EasyEDA Pro project", "EasyEDA Pro project", "epro2"),
        "kicad" => ("Export KiCad schematic", "KiCad schematic", "kicad_sch"),
        t => return Err(Value::String(format!("Unknown export target `{t}`: use easyeda or kicad."))),
    };
    let mut d = app.dialog().file().set_title(title).set_file_name(&name).add_filter(filter, &[ext]);
    if let Some(dir) = path.as_deref().map(Path::new).and_then(Path::parent).filter(|p| p.is_absolute()) {
        d = d.set_directory(dir);
    }
    let picked = d.blocking_save_file();
    let Some(fp) = picked else { return Ok(None) };
    let mut out = fp.into_path().map_err(|e| Value::String(format!("The chosen location is not a local path ({e}). Save to a local or mapped drive.")))?;
    if out.extension().map(|e| e.to_string_lossy().to_ascii_lowercase() != ext).unwrap_or(true) {
        out.set_extension(ext);
    }
    match tauri::async_runtime::spawn_blocking(move || write(&json, path.as_deref(), &target, &out)).await {
        Ok(r) => r.map(Some),
        Err(e) => Err(Value::String(format!("The export thread crashed: {e}. Save the circuit and report it with the file attached."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FLAT: &str = r#"{"bsc":1,"name":"t","parts":[
      {"id":"R1","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}},
      {"id":"R2","type":"res","pins":[[2,0],[4,0]],"p":{"r":1000}},
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
      {"id":"G1","type":"gnd","pins":[[0,4]],"p":{}}],"wires":[],"labels":[]}"#;

    #[test]
    fn previews_count_parts_for_both_targets() {
        let e = preview(FLAT, None, "easyeda").unwrap();
        assert!(e["parts"].as_u64().unwrap() >= 2, "{e}");
        let k = preview(FLAT, None, "kicad").unwrap();
        assert!(k["parts"].as_u64().unwrap() >= 2, "{k}");
        assert!(k["leftOut"].is_array(), "{k}");
        assert!(preview(FLAT, None, "spice").is_err());
    }

    #[test]
    fn kicad_writes_the_schematic_and_its_project() {
        let dir = std::env::temp_dir().join(format!("bs-schexport-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("t_board.kicad_sch");
        write(FLAT, None, "kicad", &out).unwrap();
        assert!(std::fs::read_to_string(&out).unwrap().starts_with("(kicad_sch"));
        assert!(dir.join("t_board.kicad_pro").exists());
        let e = dir.join("t_board.epro2");
        write(FLAT, None, "easyeda", &e).unwrap();
        assert!(std::fs::metadata(&e).unwrap().len() > 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
