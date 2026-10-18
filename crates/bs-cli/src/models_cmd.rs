//! `bspice models ...`: the vendor model pipeline (crates/bs-models, docs/MODELS.md).
//! Owned by AG11; the only bs-cli wiring is the `"models"` arm in main.rs and `pub mod models_cmd`.
use std::process::ExitCode;

pub fn run(pos: &[String], opts: &[(String, String)], flags: &[String]) -> ExitCode {
    let code = bs_models::cli::run(pos, opts, flags);
    ExitCode::from(code.clamp(0, 255) as u8)
}
