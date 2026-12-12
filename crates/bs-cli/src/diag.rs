//! Diagnostics as JSON, in the shape of `bs_engine::Diag` (docs/ARCHITECTURE.md, Diagnostics).
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct DiagJson {
    pub severity: String, // "Error" | "Warning" (as bs_engine::Severity serializes)
    pub code: String,
    pub message: String,
    pub fix: String,
    #[serde(default)]
    pub parts: Vec<String>,
    #[serde(default)]
    pub at: Vec<[i32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<f64>,
    /// The convergence doctor's setup change (`{"method":"gear","maxStep":2e-7}`), when the diagnostic carries one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apply: Option<Value>,
}

impl DiagJson {
    pub fn error(code: &str, message: impl Into<String>, fix: impl Into<String>) -> Self {
        DiagJson { severity: "Error".into(), code: code.into(), message: message.into(), fix: fix.into(), parts: vec![], at: vec![], time: None, apply: None }
    }
    pub fn warning(code: &str, message: impl Into<String>, fix: impl Into<String>) -> Self {
        DiagJson { severity: "Warning".into(), ..Self::error(code, message, fix) }
    }
    pub fn is_error(&self) -> bool {
        self.severity.eq_ignore_ascii_case("error")
    }
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

pub fn any_error(d: &[DiagJson]) -> bool {
    d.iter().any(|x| x.is_error())
}

/// Why a command or tool stopped (no diagnostic code of its own): one plain message for the person. A small type (not a bare `String`), as `FmeaError` in bs-cli: it shows
/// as the message itself, and reads as text (`e.contains(..)`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolError(String);

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ToolError {}

impl std::ops::Deref for ToolError {
    type Target = str;
    fn deref(&self) -> &str {
        &self.0
    }
}

impl From<String> for ToolError {
    fn from(message: String) -> ToolError {
        ToolError(message)
    }
}

impl From<&str> for ToolError {
    fn from(message: &str) -> ToolError {
        ToolError(message.to_string())
    }
}

impl From<ToolError> for String {
    fn from(e: ToolError) -> String {
        e.0
    }
}

