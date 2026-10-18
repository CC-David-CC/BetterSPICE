//! bs-import: open KiCad and EasyEDA Pro schematics as BetterSPICE `.bsc` circuits.
//!
//! Pipeline: reader (KiCad S-expressions / EasyEDA JSON lines / EasyEDA V3 log) -> neutral [`ir::Ir`]
//! -> geometric netlist ([`netlist`]) -> device matching ([`matcher`]) -> `.bsc` with the source geometry
//! and an import report ([`emit`]). See docs/IMPORT.md.

pub mod check;
pub mod diag;
pub mod emit;
pub mod report;
pub mod zip;
pub mod ir;
pub mod kicad;
pub mod matcher;
pub mod netlist;
pub mod pinouts;
pub mod oracle;
pub mod sexpr;
pub mod sqlite;
pub mod symbols;
pub mod values;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

pub use diag::Diag;

/// Source of sibling files (sub-sheets) for multi-file projects.
pub trait Files {
    /// Read a file by the name the root schematic uses for it (relative path, forward or back slashes).
    fn read(&self, name: &str) -> Option<Vec<u8>>;
}

/// Files from a directory on disk.
pub struct DirFiles {
    pub root: PathBuf,
}
impl Files for DirFiles {
    fn read(&self, name: &str) -> Option<Vec<u8>> {
        let rel = name.replace('\\', "/");
        let p = self.root.join(&rel);
        std::fs::read(p).ok().or_else(|| {
            let base = Path::new(&rel).file_name()?;
            std::fs::read(self.root.join(base)).ok()
        })
    }
}

/// Files held in memory (WASM, zip archives, tests). Lookup by full relative path, then by base name.
#[derive(Default)]
pub struct MemFiles {
    pub files: HashMap<String, Vec<u8>>,
}
impl MemFiles {
    pub fn insert(&mut self, name: &str, bytes: Vec<u8>) {
        self.files.insert(name.replace('\\', "/"), bytes);
    }
}
impl Files for MemFiles {
    fn read(&self, name: &str) -> Option<Vec<u8>> {
        let n = name.replace('\\', "/");
        if let Some(b) = self.files.get(&n) {
            return Some(b.clone());
        }
        let base = n.rsplit('/').next().unwrap_or(&n).to_ascii_lowercase();
        self.files.iter().find(|(k, _)| k.rsplit('/').next().unwrap_or(k).to_ascii_lowercase() == base).map(|(_, v)| v.clone())
    }
}

pub use emit::Options;

/// Result of an import: the `.bsc` document, the report (JSON) and all diagnostics.
pub struct ImportResult {
    pub doc: serde_json::Value,
    pub report: serde_json::Value,
    pub diags: Vec<Diag>,
}

fn ext_of(name: &str) -> String {
    name.rsplit('.').next().unwrap_or("").to_ascii_lowercase()
}

/// Root schematic among several KiCad files: the one named like the .kicad_pro, else the one no other sheet uses.
fn kicad_root(files: &MemFiles) -> Option<String> {
    let schs: Vec<&String> = files.files.keys().filter(|k| k.to_ascii_lowercase().ends_with(".kicad_sch")).collect();
    for k in files.files.keys() {
        if k.to_ascii_lowercase().ends_with(".kicad_pro") {
            let stem = &k[..k.len() - ".kicad_pro".len()];
            let want = format!("{stem}.kicad_sch");
            if let Some(s) = schs.iter().find(|s| s.eq_ignore_ascii_case(&want)) {
                return Some((*s).clone());
            }
        }
    }
    let mut used: HashSet<String> = HashSet::new();
    for s in &schs {
        let t = String::from_utf8_lossy(&files.files[*s]);
        for (i, _) in t.match_indices("\"Sheetfile\"").chain(t.match_indices("\"Sheet file\"")) {
            let rest = &t[i..];
            if let Some(a) = rest.find(" \"") {
                let r2 = &rest[a + 2..];
                if let Some(b) = r2.find('"') {
                    used.insert(r2[..b].rsplit('/').next().unwrap_or("").to_ascii_lowercase());
                }
            }
        }
    }
    schs.iter().find(|s| !used.contains(&s.rsplit('/').next().unwrap_or("").to_ascii_lowercase())).map(|s| (*s).clone()).or_else(|| schs.first().map(|s| (*s).clone()))
}

/// Read any supported source into the intermediate schematic.
pub fn read_ir(name: &str, bytes: &[u8], files: &dyn Files) -> Result<ir::Ir, Vec<Diag>> {
    let ext = ext_of(name);
    let head: Vec<u8> = bytes.iter().copied().skip_while(|b| b.is_ascii_whitespace() || *b == 0xEF || *b == 0xBB || *b == 0xBF).take(16).collect();
    if ext == "kicad_sch" || head.starts_with(b"(kicad_sch") {
        let text = String::from_utf8_lossy(bytes).into_owned();
        return kicad::read(name, &text, files);
    }
    if ext == "kicad_pro" {
        let sch = name[..name.len() - "kicad_pro".len()].to_string() + "kicad_sch";
        let b = files.read(&sch).ok_or_else(|| vec![Diag::error(diag::codes::E_IMPORT_MISSING, format!("{name}: the schematic {sch} next to the project file was not found."), "Import the .kicad_sch file, or the project folder as a .zip.")])?;
        return kicad::read(&sch, &String::from_utf8_lossy(&b), files);
    }
    if bytes.starts_with(b"PK") {
        let entries = zip::read(bytes).map_err(|e| vec![Diag::error(diag::codes::E_IMPORT_FORMAT, format!("{name}: {e}"), "Re-create the archive (zip, deflate or store) and import again.")])?;
        let mut mem = MemFiles::default();
        for (n, b) in entries {
            mem.insert(&n, b);
        }
        if let Some(root) = kicad_root(&mem) {
            let text = String::from_utf8_lossy(&mem.files[&root]).into_owned();
            return kicad::read(&root, &text, &mem);
        }
        return Err(vec![Diag::error(diag::codes::E_IMPORT_FORMAT, format!("{name}: the archive has no .kicad_sch file and no EasyEDA project.json."), "Zip the KiCad project folder (with every .kicad_sch), or export the EasyEDA Pro project as .epro.")]);
    }
    Err(vec![Diag::error(
        diag::codes::E_IMPORT_FORMAT,
        format!("{name} is not a schematic this importer reads (expected .kicad_sch, .kicad_pro, .zip, .epro, .epro2 or .eprj)."),
        "Export the schematic from KiCad 6+ or EasyEDA Pro and import that file.",
    )])
}

/// Import a schematic: returns the `.bsc` document, the report and diagnostics.
pub fn import(name: &str, bytes: &[u8], files: &dyn Files, opts: &Options) -> Result<ImportResult, Vec<Diag>> {
    let ir = read_ir(name, bytes, files)?;
    Ok(import_ir(&ir, opts))
}

/// Everything after reading: netlist, matching, emission, check, report.
pub fn import_ir(ir: &ir::Ir, opts: &Options) -> ImportResult {
    let nl = netlist::build(ir);
    let ms = matcher::match_all(ir, &nl);
    let mut built = emit::build(ir, &nl, &ms, opts);
    let (chk, cdiags) = check::check_and_repair(&mut built, &nl);
    let mut diags: Vec<Diag> = ir.notes.clone();
    diags.extend(built.diags.clone());
    diags.extend(cdiags);
    for m in &ms {
        let boxes: Vec<&matcher::Dev> = match &m.outcome {
            matcher::Outcome::Unmatched(d, _) => vec![d],
            matcher::Outcome::UnmatchedUnits(d, _) => d.iter().collect(),
            _ => vec![],
        };
        if let matcher::Outcome::Unmatched(_, why) | matcher::Outcome::UnmatchedUnits(_, why) = &m.outcome {
            let n: usize = boxes.iter().map(|d| d.names.len()).sum();
            let mut dg = Diag::warning(diag::codes::W_UNMATCHED, format!("{why}: placed as a box with its {n} pins; assign a model."), "Double-click the part and assign a model, or pick the matching BetterSPICE part.");
            for d in &boxes {
                dg = dg.part(&d.id);
            }
            diags.push(dg);
        }
        if let matcher::Outcome::Devices(ds) = &m.outcome {
            for d in ds {
                if d.confidence < 0.75 {
                    diags.push(Diag::warning(diag::codes::W_APPROX, format!("{} ({}): matched as {} with low confidence ({:.0} %): {}.", d.id, ir.syms[d.anchor].lib_id, d.ty, d.confidence * 100.0, d.rule), "Check its pins against the datasheet.").part(&d.id));
                }
            }
        }
    }
    if let Some(b) = ir.meta.get("has_bus") {
        let _ = b;
    }
    let report = report::build(ir, &ms, &built, &chk, &diags);
    let base = ir.file.rsplit(['/', '\\']).next().unwrap_or(&ir.file);
    let stem = base.rsplit_once('.').map(|x| x.0).unwrap_or(base).to_string();
    let title = if ir.title.is_empty() { stem } else { ir.title.clone() };
    let mut meta = serde_json::Map::new();
    meta.insert("source".into(), serde_json::json!(ir.file));
    meta.insert("format".into(), serde_json::json!(ir.format));
    meta.insert("gridMm".into(), serde_json::json!(built.grid as f64 / ir.iu_per_mm));
    meta.insert("summary".into(), report["summary"].clone());
    let mut doc = if opts.flat { emit::to_json_flat(&built, &title, &meta) } else { emit::to_json(&built, &title, &meta) };
    if let Some(d) = ir.meta.get("spice_directives") {
        if let Some(sim) = sim_from_directives(d) {
            doc["sim"] = sim;
        }
    }
    ImportResult { doc, report, diags }
}

/// ".tran 1u 10m" -> { simulate: { stop, maxStep } }
fn sim_from_directives(d: &str) -> Option<serde_json::Value> {
    for line in d.lines() {
        let t: Vec<&str> = line.split_whitespace().collect();
        if t.first().map(|x| x.eq_ignore_ascii_case(".tran")).unwrap_or(false) && t.len() >= 3 {
            let step = values::parse(t[1], values::Kind::Other)?;
            let stop = values::parse(t[2], values::Kind::Other)?;
            return Some(serde_json::json!({ "simulate": { "stop": stop, "maxStep": step } }));
        }
    }
    None
}
