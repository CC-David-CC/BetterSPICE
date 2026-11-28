//! Help > Report a problem > Send (desktop app): the dialog's report, POSTed by bs_update::bugreport to the report Worker.
//! The request goes from this process, not from the page, so the page's content security policy stays closed to the
//! internet. Only that button calls it; the user has seen everything in the body before pressing it.
use serde_json::{json, Value};

/// `send_report({body}) -> {status, answer}`: the Worker's HTTP status and its answer text (JSON). Err when no answer came.
#[tauri::command]
pub async fn send_report<R: tauri::Runtime>(app: tauri::AppHandle<R>, body: String) -> Result<Value, String> {
    let version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let (status, answer) = bs_update::bugreport::send(&bs_update::bugreport::report_base(), &body, &version)?;
        Ok(json!({ "status": status, "answer": answer }))
    })
    .await
    .map_err(|e| format!("The report could not be sent ({e})."))?
}
