//! Vendor-model check.
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct VendorResult {
    pub pass: bool,
}

pub fn default_library() -> Option<PathBuf> {
    None
}
pub fn run_all(_dir: &Path) -> Vec<VendorResult> {
    vec![]
}
pub fn text_table(_r: &[VendorResult]) -> String {
    String::new()
}
pub fn html(_r: &[VendorResult]) -> String {
    String::new()
}
