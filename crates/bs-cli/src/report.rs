//! `bspice report` / Tauri `report`: schematic picture from `render` + `bs_verify::report`.
use serde_json::Value;
pub use bs_verify::report::ReportOptions;

/// Build the self-contained HTML report of a circuit (JSON text). `file` names it in messages.
pub fn generate(json: &str, file: &str, opts: &bs_verify::report::ReportOptions) -> Result<String, String> {
    let mut o = opts.clone();
    if o.schematic_png.is_none() && o.schematic_svg.is_none() {
        if let Ok(doc) = serde_json::from_str::<Value>(json) {
            o.schematic_png = crate::render::render_png(&doc, &crate::render::RenderOptions::default()).ok();
        }
    }
    bs_verify::report::build(json, file, &o)
}
