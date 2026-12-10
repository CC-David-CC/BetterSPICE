//! Building the engine's `Circuit` from the document in memory or on disk, and the native-engine check.
//!
//! `Circuit.load` reads the file, runs the app's document checks (`bs_doc::doc::normalize`, the same ones the editor
//! and `bspice app apply` make) and then the engine's load with the sheet files resolved next to the file, exactly as
//! `bspice op <file>` does. `Circuit.from_json` is the same without a path.
//!
//! This API runs the native engine only. A part that needs a vendor model (`subckt`, `lib`, `modelId`) exists only in
//! the ngspice (accurate) path, so every analysis refuses it with `E_MODEL` and points at the CLI or the app.

use std::path::{Path, PathBuf};

use bs_engine::{Circuit, Diag};
use serde_json::Value;

use crate::diag::EngineError;

/// Read a `.bsc` file as UTF-8 text (a BOM is dropped), with the CLI's sentences when it cannot be read.
pub(crate) fn read_text(path: &Path) -> Result<String, EngineError> {
    let shown = path.display();
    let meta = std::fs::metadata(path).map_err(|e| {
        EngineError::file(match e.kind() {
            std::io::ErrorKind::NotFound => {
                format!("Cannot read {shown}: the file does not exist. Check the path. It may have been moved or deleted.")
            }
            std::io::ErrorKind::PermissionDenied => format!("Cannot read {shown}: access denied. Check that you may read the file."),
            _ => format!("Cannot read {shown}: {e}. Check the path is correct and the file is not locked."),
        })
    })?;
    if meta.is_dir() {
        return Err(EngineError::file(format!("Cannot read {shown}: it is a folder, not a file. Pick a file inside it.")));
    }
    let bytes = std::fs::read(path).map_err(|e| {
        EngineError::file(format!("Cannot read {shown}: {e}. Check the file is not locked by another program."))
    })?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    match std::str::from_utf8(bytes) {
        Ok(t) => Ok(t.to_string()),
        Err(e) => Err(EngineError::file(format!(
            "Cannot read {shown}: it is not UTF-8 text (invalid byte at offset {}). BetterSPICE files are UTF-8 JSON.",
            e.valid_up_to()
        ))),
    }
}

/// The folder a file's sheet references resolve against: its parent, `.` for a bare file name (the CLI's `base_of`).
fn base_of(path: &Path) -> PathBuf {
    match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

/// The engine circuit of a document. `path` is where the document came from (its sheets resolve next to it); `None`
/// is an in-memory document that cannot read sheet files.
pub(crate) fn load_circuit(doc: &Value, path: Option<&Path>) -> Result<Circuit, EngineError> {
    let text = serde_json::to_string(doc).map_err(|e| EngineError::internal(format!("The circuit could not be written as JSON: {e}.")))?;
    let mut f = bs_engine::circuit::parse_file(&text).map_err(EngineError::from_diags)?;
    if let Some(p) = path {
        let d = bs_engine::hier::resolve_sheet_files(&mut f, &base_of(p), 0);
        if bs_engine::diag::has_errors(&d) {
            return Err(EngineError::from_diags(d));
        }
    }
    bs_engine::from_file(f).map_err(EngineError::from_diags)
}

/// Does this part ask for a vendor model (`bs_models::accurate::needs_accurate`'s rule, kept here because the accurate
/// crate is not part of the wheel): an accurate-only `subckt`, or a `model`/`modelId` that names a vendor model.
fn vendor_part(c: &Circuit) -> Option<&bs_engine::Part> {
    c.parts.iter().find(|p| {
        if p.kind == "subckt" {
            return true;
        }
        let model = p.p.get("model").and_then(|v| v.as_str()).is_some_and(|s| !s.trim().is_empty());
        let model_id = p.p.get("modelId").and_then(|v| v.as_str()).is_some_and(|s| !s.trim().is_empty());
        model_id || (model && p.p.contains_key("lib"))
    })
}

/// The one refusal of the native-engine scope: the error names the part, says what this API runs and how to run the
/// circuit where vendor models work.
pub(crate) fn ensure_native(c: &Circuit) -> Result<(), EngineError> {
    let Some(p) = vendor_part(c) else { return Ok(()) };
    let kind = p.kind.clone();
    let id = p.id.clone();
    let message = format!("{id} ({kind}) uses a vendor model, which the Python API does not run: it runs the native engine only.");
    let fix = "Run the circuit with bspice or the app's Simulate, which run vendor models in ngspice, or replace the part with a behavioural model.";
    let d = Diag::error("E_MODEL", message.clone(), fix).with_parts([id]);
    Err(EngineError { code: "E_MODEL".to_string(), message, fix: fix.to_string(), diags: vec![d] })
}
