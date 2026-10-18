//! Import diagnostics. Same JSON shape as `bs_engine::Diag` (severity, code, message, fix, parts, at, time),
//! plus `file` / `sheet` / `ref` / `pin` context so a message never leaves the user guessing.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Severity {
    Error,
    Warning,
}

pub mod codes {
    /// File could not be read or is not the claimed format.
    pub const E_IMPORT_FORMAT: &str = "E_IMPORT_FORMAT";
    /// Syntax error in the source file.
    pub const E_IMPORT_PARSE: &str = "E_IMPORT_PARSE";
    /// A referenced file (sub-sheet, symbol) is missing.
    pub const E_IMPORT_MISSING: &str = "E_IMPORT_MISSING";
    /// Symbol not recognised: placed as a generic box.
    pub const W_UNMATCHED: &str = "W_IMPORT_UNMATCHED";
    /// Matched with low confidence or with approximations.
    pub const W_APPROX: &str = "W_IMPORT_APPROX";
    /// Pin could not be mapped.
    pub const W_PIN: &str = "W_IMPORT_PIN";
    /// Something about nets (rail added, ground guess, ...).
    pub const W_NET: &str = "W_IMPORT_NET";
    /// Value could not be parsed.
    pub const W_VALUE: &str = "W_IMPORT_VALUE";
    /// Model referenced by the project.
    pub const W_MODEL: &str = "W_IMPORT_MODEL";
    /// Output check: the .bsc connectivity differs from the source netlist.
    pub const E_IMPORT_CHECK: &str = "E_IMPORT_CHECK";
}

#[derive(Clone, Debug, Serialize)]
pub struct Diag {
    pub severity: Severity,
    pub code: String,
    pub message: String,
    pub fix: String,
    #[serde(default)]
    pub parts: Vec<String>,
    #[serde(default)]
    pub at: Vec<[i32; 2]>,
    pub time: Option<f64>,
}

impl Diag {
    pub fn error(code: &str, message: impl Into<String>, fix: impl Into<String>) -> Diag {
        Diag { severity: Severity::Error, code: code.into(), message: message.into(), fix: fix.into(), parts: vec![], at: vec![], time: None }
    }
    pub fn warning(code: &str, message: impl Into<String>, fix: impl Into<String>) -> Diag {
        Diag { severity: Severity::Warning, code: code.into(), message: message.into(), fix: fix.into(), parts: vec![], at: vec![], time: None }
    }
    pub fn part(mut self, id: &str) -> Diag {
        self.parts.push(id.to_string());
        self
    }
    pub fn is_error(&self) -> bool {
        self.severity == Severity::Error
    }
}
