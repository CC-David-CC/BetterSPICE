//! File > Export EasyEDA Pro project / KiCad schematic: `bs_cli::export_easyeda` and `bs_cli::kicad_export` (the same
//! code as `bspice export-easyeda` and `bspice export-kicad`) for the open circuit.
//!
//! `sch_export_preview({ json, path?, target })` builds the export without writing and returns what it holds
//! (`{ parts, leftOut: [{ part, type, reason }], notes }`), so the dialog shows the backend's own counts.
//! `sch_export_save({ json, path?, target, name })` shows the Save dialog and writes the file (KiCad: the `.kicad_sch`,
//! and a `.kicad_pro` of the same name next to it when there is none: an existing project file is the user's KiCad
//! project and is kept). Returns the written path, `null` on cancel.
use crate::cmd_error::CmdError;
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
            // the export's own left-out list (EasyEDA names kinds, not parts)
            let out: Vec<Value> = x.left_out.iter().map(|n| json!({ "part": "", "type": "", "reason": n })).collect();
            Ok(json!({ "parts": x.components, "leftOut": out, "notes": x.notes }))
        }
        "kicad" => {
            let x = bs_cli::kicad_export::build(json, &base, &shown, "schematic").map_err(diags)?;
            // a ground symbol, a label part and a net tie are drawn (as ground symbols and labels): not left out
            let drawn = |t: &str| matches!(t, "gnd" | "label" | "net_tie");
            let out: Vec<Value> = x.skipped.iter().filter(|k| !drawn(&k.part_type)).map(|k| json!({ "part": k.part, "type": k.part_type, "reason": k.reason })).collect();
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
            // the project file first and only when there is none: a KiCad project there keeps its settings, and a project
            // that cannot be written stops the export before the schematic is replaced
            let pro = out.with_extension("kicad_pro");
            if !pro.is_file() {
                bs_cli::fsx::write_text(&pro, &x.pro).map_err(Value::String)?;
            }
            bs_cli::fsx::write_text(out, &x.sch).map_err(Value::String)?;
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

/// The file to write for the name the Save dialog returned: that name when it ends in `.ext`, else that name with
/// `.ext` added (never a changed name: `board rev 2.1` is `board rev 2.1.kicad_sch`). A name made that way that is
/// already a file is refused: the dialog asked about the other name.
pub fn out_path(picked: PathBuf, ext: &str) -> Result<PathBuf, CmdError> {
    if picked.extension().is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(ext)) {
        return Ok(picked);
    }
    let mut name = picked.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(format!(".{ext}"));
    let out = picked.with_file_name(name);
    if out.exists() {
        let n = out.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        return Err(format!("{n} already exists. Pick it in the Save dialog to replace it.").into());
    }
    Ok(out)
}

#[tauri::command]
pub async fn sch_export_save<R: tauri::Runtime>(app: tauri::AppHandle<R>, json: String, path: Option<String>, target: String, name: String) -> Result<Option<String>, Value> {
    let (title, filter, ext) = match target.as_str() {
        "easyeda" => ("Export EasyEDA Pro project", "EasyEDA Pro project", "epro2"),
        "kicad" => ("Export KiCad schematic", "KiCad schematic", "kicad_sch"),
        t => return Err(Value::String(format!("Unknown export target `{t}`: use easyeda or kicad."))),
    };
    let picked = match crate::testdialog::take("save", title, Some(&name)) {
        Some(t) => t,
        None => {
            let mut d = app.dialog().file().set_title(title).set_file_name(&name).add_filter(filter, &[ext]);
            if let Some(dir) = path.as_deref().map(Path::new).and_then(Path::parent).filter(|p| p.is_absolute()) {
                d = d.set_directory(dir);
            }
            let Some(fp) = d.blocking_save_file() else { return Ok(None) };
            Some(fp.into_path().map_err(|e| Value::String(format!("The chosen location is not a local path ({e}). Save to a local or mapped drive.")))?)
        }
    };
    let Some(picked) = picked else { return Ok(None) };
    let out = out_path(picked, ext).map_err(|e| Value::String(e.into()))?;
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

    fn tmp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bs-schexport-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_dotted_name_gets_the_extension_added_never_changed() {
        let dir = tmp("ext");
        let old = dir.join("board rev 2.kicad_sch");
        std::fs::write(&old, "keep me").unwrap();
        assert_eq!(out_path(dir.join("board rev 2.1"), "kicad_sch").unwrap(), dir.join("board rev 2.1.kicad_sch"));
        assert_eq!(out_path(dir.join("sensor 3.3V"), "epro2").unwrap(), dir.join("sensor 3.3V.epro2"));
        assert_eq!(out_path(dir.join("a.KICAD_SCH"), "kicad_sch").unwrap(), dir.join("a.KICAD_SCH"));
        // the added name is a file the dialog never asked about: refused
        std::fs::write(dir.join("v1.2.kicad_sch"), "x").unwrap();
        let e = out_path(dir.join("v1.2"), "kicad_sch").unwrap_err().to_string();
        assert!(e.contains("v1.2.kicad_sch"), "{e}");
        assert_eq!(std::fs::read_to_string(&old).unwrap(), "keep me");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_existing_kicad_project_is_kept() {
        let dir = tmp("pro");
        let pro = dir.join("buck.kicad_pro");
        std::fs::write(&pro, r#"{"meta":{"filename":"buck.kicad_pro"},"erc":{"rule_severities":{"pin_not_driven":"error"}}}"#).unwrap();
        write(FLAT, None, "kicad", &dir.join("buck.kicad_sch")).unwrap();
        assert!(std::fs::read_to_string(&pro).unwrap().contains("pin_not_driven"), "the project was replaced");
        assert!(std::fs::read_to_string(dir.join("buck.kicad_sch")).unwrap().starts_with("(kicad_sch"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_project_that_cannot_be_written_leaves_the_schematic() {
        let dir = tmp("half");
        let sch = dir.join("half.kicad_sch");
        std::fs::write(&sch, "OLD SCHEMATIC").unwrap();
        std::fs::create_dir_all(dir.join("half.kicad_pro")).unwrap(); // a folder where the project file goes
        assert!(write(FLAT, None, "kicad", &sch).is_err());
        assert_eq!(std::fs::read_to_string(&sch).unwrap(), "OLD SCHEMATIC", "the schematic was replaced by a failed export");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn easyeda_left_out_lists_dropped_labels() {
        let two_labels = r#"{"bsc":1,"name":"t","parts":[
          {"id":"R1","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}},
          {"id":"V1","type":"vdc","pins":[[0,0],[0,2]],"p":{"v":5}}],
          "wires":[],"labels":[{"name":"A","at":[0,0]},{"name":"B","at":[0,0]}]}"#;
        let p = preview(two_labels, None, "easyeda").unwrap();
        assert!(p["leftOut"].as_array().unwrap().iter().any(|l| l["reason"].as_str().unwrap().contains("label")), "{p}");
    }

    #[test]
    fn left_out_names_only_what_the_file_lacks() {
        // a ground symbol is drawn (as ground symbols) and a probe marker is no part: neither is left out of the board
        let probed = r#"{"bsc":1,"name":"t","parts":[
          {"id":"R1","type":"res","pins":[[0,0],[2,0]],"p":{"r":"1k"}},
          {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
          {"id":"G1","type":"gnd","pins":[[0,4]],"p":{}}],"wires":[],"labels":[],
          "probes":[{"label":"V out","kind":"v","at":[2,0]}]}"#;
        for target in ["kicad", "easyeda"] {
            let p = preview(probed, None, target).unwrap();
            assert_eq!(p["leftOut"].as_array().unwrap().len(), 0, "{target}: {p}");
        }
        let e = preview(probed, None, "easyeda").unwrap();
        assert!(e["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("probe")), "{e}");
    }

    #[test]
    fn every_native_file_dialog_takes_the_test_hook() {
        // a real-exe test answers dialogs from a queue (testdialog.rs); a dialog outside it opens a system window and hangs
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut bad = vec![];
        for f in std::fs::read_dir(&src).unwrap().flatten() {
            let p = f.path();
            if p.extension().map_or(true, |e| e != "rs") {
                continue;
            }
            let all = std::fs::read_to_string(&p).unwrap();
            let text = all.split("#[cfg(test)]").next().unwrap_or_default(); // the code, not the tests that name the calls
            for (i, _) in text.match_indices(".blocking_") {
                let call = &text[i..(i + 40).min(text.len())];
                if !(call.starts_with(".blocking_save_file") || call.starts_with(".blocking_pick_file")) {
                    continue;
                }
                let start = text[..i].rfind("fn ").unwrap_or(0);
                if !text[start..i].contains("testdialog::take") {
                    bad.push(format!("{}: {}", p.file_name().unwrap().to_string_lossy(), &text[start..(start + 60).min(i)]));
                }
            }
        }
        assert!(bad.is_empty(), "dialogs outside the test hook: {bad:?}");
    }
}
