//! `bspice report` / Tauri `report`: schematic picture from `render` + `bs_verify::report`.
use serde_json::Value;
pub use bs_verify::report::ReportOptions;

/// Build the self-contained HTML report of a circuit (JSON text). `file` names it in messages.
pub fn generate(json: &str, file: &str, opts: &bs_verify::report::ReportOptions) -> Result<String, String> {
    let mut o = opts.clone();
    if o.schematic_png.is_none() && o.schematic_svg.is_none() {
        if let Ok(doc) = serde_json::from_str::<Value>(json) {
            o.schematic_png = crate::render::render_png(&doc, &crate::render::RenderOptions { light: true, ..Default::default() }).ok();
        }
    }
    bs_verify::report::build(json, file, &o)
}

/// Report of a `.bsc` file on disk: child sheet files are resolved (`bs_engine::load_path`).
pub fn generate_path(json: &str, path: &std::path::Path, opts: &ReportOptions) -> Result<String, String> {
    let mut o = opts.clone();
    if o.schematic_png.is_none() && o.schematic_svg.is_none() {
        if let Ok(doc) = serde_json::from_str::<Value>(json) {
            o.schematic_png = crate::render::render_png(&doc, &crate::render::RenderOptions { light: true, ..Default::default() }).ok();
        }
    }
    let file = path.to_string_lossy().replace('\\', "/");
    match bs_engine::load_path(path) {
        Ok(c) => bs_verify::report::build_circuit(c, &file, &o),
        Err(_) => bs_verify::report::build(json, &file, &o),
    }
}

/// Per-device verification status (verification/status.json, or the copy built into the binary).
pub fn verification_status() -> Vec<bs_verify::report::DeviceStatus> {
    bs_verify::report::load_status(&ReportOptions::default())
}
