//! `bspice report` / Tauri `report`: schematic picture from `render` + `bs_verify::report`.
use serde_json::Value;
pub use bs_verify::report::ReportOptions;

/// The report's schematic picture. A large schematic is too big at the default scale (the renderer refuses it):
/// the report then silently had no schematic at all; now the scale steps down until it fits, and a picture that
/// still cannot be drawn is reported on stderr.
fn schematic_png(json: &str) -> Option<Vec<u8>> {
    let doc = serde_json::from_str::<Value>(json).ok()?;
    let mut last = String::new();
    for scale in [20.0, 10.0, 5.0, 2.5, 1.0] {
        match crate::render::render_png(&doc, &crate::render::RenderOptions { light: true, scale, ..Default::default() }) {
            Ok(png) => return Some(png),
            Err(e) => last = e,
        }
    }
    eprintln!("BetterSPICE report: the schematic picture is left out: {last}");
    None
}

/// Build the self-contained HTML report of a circuit (JSON text). `file` names it in messages.
pub fn generate(json: &str, file: &str, opts: &bs_verify::report::ReportOptions) -> Result<String, String> {
    let mut o = opts.clone();
    if o.schematic_png.is_none() && o.schematic_svg.is_none() {
        o.schematic_png = schematic_png(json);
    }
    bs_verify::report::build(json, file, &o)
}

/// Report of a `.bsc` file on disk: child sheet files are resolved (`bs_engine::load_path`).
pub fn generate_path(json: &str, path: &std::path::Path, opts: &ReportOptions) -> Result<String, String> {
    let mut o = opts.clone();
    if o.schematic_png.is_none() && o.schematic_svg.is_none() {
        o.schematic_png = schematic_png(json);
    }
    let file = path.to_string_lossy().replace('\\', "/");
    // the document as given (it may have unsaved edits), sheet files resolved next to `path`
    let base = path.parent().unwrap_or(std::path::Path::new("."));
    let loaded = bs_engine::circuit::parse_file(json).ok().and_then(|mut f| {
        let d = bs_engine::hier::resolve_sheet_files(&mut f, base, 0);
        if bs_engine::diag::has_errors(&d) {
            None
        } else {
            Some(bs_engine::circuit::netlist(f))
        }
    });
    match loaded {
        Some(c) => bs_verify::report::build_circuit(c, &file, &o),
        None => bs_verify::report::build(json, &file, &o),
    }
}

/// Per-device verification status (verification/status.json, or the copy built into the binary).
pub fn verification_status() -> Vec<bs_verify::report::DeviceStatus> {
    bs_verify::report::load_status(&ReportOptions::default())
}
