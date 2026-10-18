//! Vendor-model commands (AG11, crates/bs-models, docs/MODELS.md).
//!
//! - `simulate_accurate({ json, analysis, params?, baseDir? }) -> { engine: "ngspice", analysis, netlist, waves, diags }`
//!   Exports the circuit with every vendor-model part (`p.model` + `p.lib` | `p.modelId`, optional
//!   `p.pinmap`) replaced by the extracted vendor definition and runs it in ngspice. Rejects with Diag[].
//! - `needs_accurate({ json }) -> bool`: true when the circuit has vendor-model or `subckt` parts, i.e.
//!   Simulate should call `simulate_accurate` instead of the engine.
use serde_json::Value;

use bs_cli::models_cmd::bs_models;

#[tauri::command]
pub async fn simulate_accurate(json: String, analysis: String, params: Option<Value>, base_dir: Option<String>) -> Result<Value, Value> {
    let params = params.unwrap_or(Value::Null);
    let base = std::path::PathBuf::from(base_dir.unwrap_or_else(|| ".".into()));
    let res = tauri::async_runtime::spawn_blocking(move || bs_models::accurate::simulate_accurate(&json, &analysis, &params, &base)).await;
    match res {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(diags)) => Err(serde_json::to_value(diags).unwrap_or(Value::Null)),
        Err(e) => Err(Value::String(format!("The accurate-mode simulation thread crashed: {e}. Save the circuit and report it with the file attached."))),
    }
}

#[tauri::command]
pub async fn needs_accurate(json: String) -> Result<bool, Value> {
    match bs_models::accurate::needs_accurate_json(&json) {
        Ok(b) => Ok(b),
        Err(d) => Err(serde_json::to_value(d).unwrap_or(Value::Null)),
    }
}
