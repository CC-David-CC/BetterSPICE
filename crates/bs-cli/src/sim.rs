//! Engine adapter: one JSON-in / JSON-out surface over `bs-engine` used by the CLI, MCP server
//! and the desktop app's `simulate` command.
use crate::diag::DiagJson;
use serde_json::Value;

/// Validate a `.bsc` document. Returns every Diag (errors and warnings).
pub fn validate(json: &str) -> Vec<DiagJson> {
    if let Err(e) = serde_json::from_str::<Value>(json) {
        return vec![DiagJson::error(
            "E_JSON",
            format!("The circuit is not valid JSON: {e} (line {}, column {}).", e.line(), e.column()),
            "Fix the JSON syntax at that line, or re-save the file from BetterSPICE.",
        )];
    }
    imp::validate(json)
}

/// Run an analysis. `analysis` is one of `op`, `tran`, `ac`, `dc` (alias `dc_sweep`).
/// `params`: tran `{stop, maxStep}`, ac `{source, fStart, fStop, ptsPerDec}`,
/// dc `{source, start, stop, step}`. Missing tran params fall back to `sim.simulate` in the file.
pub fn simulate(json: &str, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
    imp::simulate(json, analysis, params)
}

pub fn engine_available() -> bool {
    cfg!(feature = "engine")
}

#[cfg(not(feature = "engine"))]
mod imp {
    use super::*;
    fn missing() -> DiagJson {
        DiagJson::error(
            "E_ENGINE_MISSING",
            "This build of bspice was compiled without the simulation engine (cargo feature `engine` of crate bs-cli is off).",
            "Rebuild with `cargo build -p bs-cli --features engine` once crates/bs-engine is merged.",
        )
    }
    pub fn validate(_json: &str) -> Vec<DiagJson> {
        vec![missing()]
    }
    pub fn simulate(_json: &str, _analysis: &str, _params: &Value) -> Result<Value, Vec<DiagJson>> {
        Err(vec![missing()])
    }
}
