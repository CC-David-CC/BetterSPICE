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

/// `export_accurate_deck({ json, path? })`: the netlist with the vendor definitions spliced in, for File > Export SPICE
/// netlist; null when the circuit has no vendor-model part. `path` is the circuit's file, for models next to it.
#[tauri::command]
pub async fn export_accurate_deck(json: String, path: Option<String>) -> Result<Option<String>, Value> {
    let base = path.as_deref().and_then(|p| std::path::Path::new(p).parent()).filter(|p| p.is_absolute()).map(|p| p.to_path_buf()).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let res = tauri::async_runtime::spawn_blocking(move || bs_models::accurate::export_deck_json(&json, &base)).await;
    match res {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(diags)) => Err(serde_json::to_value(diags).unwrap_or(Value::Null)),
        Err(e) => Err(Value::String(format!("The netlist export thread crashed: {e}. Save the circuit and report it with the file attached."))),
    }
}

#[tauri::command]
pub async fn needs_accurate(json: String) -> Result<bool, Value> {
    match bs_models::accurate::needs_accurate_json(&json) {
        Ok(b) => Ok(b),
        Err(d) => Err(serde_json::to_value(d).unwrap_or(Value::Null)),
    }
}

/// `model_text({ json, partId, path? }) -> { model, text }`: the vendor definition of a part's model with what it needs, the
/// text "Edit a copy of this model" starts from (the vendor's own text, nothing converted). `path` is the circuit's file.
#[tauri::command]
pub async fn model_text(json: String, part_id: String, path: Option<String>) -> Result<Value, Value> {
    let base = path.as_deref().and_then(|p| std::path::Path::new(p).parent()).filter(|p| p.is_absolute()).map(|p| p.to_path_buf()).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let res = tauri::async_runtime::spawn_blocking(move || bs_models::accurate::model_text_json(&json, &part_id, &base)).await;
    match res {
        Ok(Ok((model, text))) => Ok(serde_json::json!({ "model": model, "text": text })),
        Ok(Err(diags)) => Err(serde_json::to_value(diags).unwrap_or(Value::Null)),
        Err(e) => Err(Value::String(format!("The model text thread crashed: {e}."))),
    }
}
