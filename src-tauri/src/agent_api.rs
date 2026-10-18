//! Control API placeholder (filled in by the agent hub task).
use serde_json::Value;

pub fn start(_app: tauri::AppHandle) {}

#[tauri::command]
pub fn agent_reply(_rid: u64, _result: Option<Value>, _error: Option<Value>) {}

#[tauri::command]
pub fn agent_emit(_event: String, _data: Value) {}

#[tauri::command]
pub fn agent_info() -> Value {
    Value::Null
}
