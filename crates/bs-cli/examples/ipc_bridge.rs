//! QA bridge for tools/qa (headless Chrome with a mocked Tauri IPC): runs the desktop app's `simulate` and `model_text`
//! commands through the same library functions, without a window. One request on stdin, the reply on stdout:
//!   {"cmd":"simulate","json":"...","analysis":"op","params":{},"path":"C:/x/y.bsc"}  ->  {"ok": <result>} | {"err": <diags>}
//!   {"cmd":"model_text","json":"...","partId":"M1","path":null}                         ->  {"ok": {"model","text"}} | {"err": ...}
//! cargo run -p bs-cli --example ipc_bridge < request.json
use serde_json::{json, Value};
use std::io::Read;

fn main() {
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).unwrap();
    let req: Value = serde_json::from_str(&s).expect("request json");
    let text = |k: &str| req.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let path = req.get("path").and_then(|v| v.as_str()).map(|p| p.to_string());
    let base = path.as_deref().and_then(|p| std::path::Path::new(p).parent()).filter(|p| p.is_absolute()).map(|p| p.to_path_buf()).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let out = match text("cmd").as_str() {
        "simulate" => {
            let json_text = text("json");
            let analysis = text("analysis");
            let params = req.get("params").cloned().unwrap_or(Value::Null);
            if bs_cli::mcp::accurate_needed(&json_text) {
                bs_cli::mcp::accurate_simulate(&json_text, &analysis, &params, &base)
            } else {
                bs_cli::sim::simulate_in(&json_text, path.as_deref().map(std::path::Path::new), &analysis, &params).map_err(|d| serde_json::to_value(d).unwrap_or(Value::Null))
            }
        }
        "model_text" => bs_cli::models_cmd::bs_models::accurate::model_text_json(&text("json"), &text("partId"), &base)
            .map(|(model, text)| json!({ "model": model, "text": text }))
            .map_err(|d| serde_json::to_value(d).unwrap_or(Value::Null)),
        other => Err(json!(format!("unknown cmd {other}"))),
    };
    println!("{}", match out { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "err": e }) });
}
