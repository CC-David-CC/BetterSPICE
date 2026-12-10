//! `bspice models ...`: the vendor model pipeline (crates/bs-models, docs/MODELS.md).
//! Owned by AG11; the only bs-cli wiring is the `"models"` arm in main.rs and `pub mod models_cmd`.
use std::process::ExitCode;

pub fn run(pos: &[String], opts: &[(String, String)], flags: &[String]) -> ExitCode {
    // `models import` builds a part from a maker's file: it needs bs-import + bs-parts + bs-models together, which only
    // bs-cli has (crates/bs-cli/src/model_import.rs)
    if pos.first().map(|s| s == "import").unwrap_or(false) {
        return crate::model_import::run(pos, opts, flags);
    }
    let code = bs_models::cli::run(pos, opts, flags);
    ExitCode::from(code.clamp(0, 255) as u8)
}

/// The model pipeline for the desktop app (src-tauri/src/models.rs) without another dependency line.
pub use bs_models;
