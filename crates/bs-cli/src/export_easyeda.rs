//! EasyEDA Pro V3 export: `bspice export-easyeda <file.bsc> -o x.epro2`.
//!
//! The archive holds `project2.json` and one append-only log `doc/all.epru`, the container
//! `crates/bs-import/src/easyeda_v3.rs` reads: one `DOCHEAD` record per document (`SCH`, `SCH_PAGE`, `SYMBOL`,
//! `DEVICE`), `META` rows for its title and attributes, then the document's rows. Every record is one line
//! `{"type","id","ticket"}||{fields}|`; the reader keeps, per id, the record with the highest ticket, so a row
//! with an empty field object deletes it.
//!
//! ## What becomes what
//!
//! - **A part** becomes one placed component: a `SYMBOL` document with one unit (`PART`) and one `PIN` per pin of
//!   the `.bsc` part, local to the part's first pin; a `DEVICE` document with the fields; and a `COMPONENT` plus
//!   its `ATTR` rows (`Designator`, `Value`, `Device`, `Symbol`) on the page. The designator is the part id (the
//!   sheet prefix stays: `S1/R3`), the value is the BOM's value text (`10 kΩ`, `100 nF`; a part with no single
//!   value shows its model, title, variant or type), and the manufacturer part number, manufacturer, package and
//!   LCSC number are written when the part, its `src` block or the shipped part library has them.
//! - The part's own data travels in `BS.*` attributes (`BS.Device`, `BS.Variant`, `BS.Pins`, `BS.Params`), the
//!   fields the importer's matcher reads for a part whose owning tool already decided it (`bs_import::matcher`,
//!   the SPICE netlist path). That keeps the type, variant, parameters and pin order exact through a re-import,
//!   which is what the round-trip proof compares.
//! - **A net** is the .bsc geometry, translated 1 grid point = 5 EasyEDA units (10 mil) and y down. Every wire is
//!   a `WIRE` row with one `LINE` row (the .bsc wires are axis-aligned segments); the net's name is the `NET`
//!   attribute of the wire, so EasyEDA shows it and the importer joins the wires by name. A net label becomes a
//!   visible `NET` attribute on the wire it sits on; a label that sits on a pin with no wire becomes a net port
//!   symbol (type 19), so the name still reaches the pin.
//! - **Ground symbols and power flags** stay what they are: a `gnd` part is an ordinary component (its domain
//!   parameter travels in `BS.Params`); a `.bsc` power flag becomes a power port (type 18) with its net name.
//! - **Sheet instances** are flattened the way the engine and the BOM flatten them (`S1/R3` ids, one coordinate
//!   block per instance) and each block becomes its own `SCH_PAGE`, rebased to x = 0. Names join across pages, as
//!   EasyEDA joins nets across the pages of a schematic.
//! - **Text** graphics become `TEXT` rows. Probes are measurement markers with no EasyEDA counterpart and are
//!   not written (counted in the result); rectangles are not written either (the reader itself ignores them).
//!
//! ## Limits
//!
//! The format was written from the reader, not from a real `.epro2`: `project2.json` is an empty object, since
//! everything the reader needs is in the documents' own `META` rows. A part type or variant the importer has no
//! symbol layout for cannot be placed by a re-import and is listed in the result's notes (the export itself
//! keeps it).

use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use bs_engine::circuit::{self, point_key, PartDef};
use serde_json::{json, Map, Value};

use crate::diag::DiagJson;

/// EasyEDA units per `.bsc` grid point: an EasyEDA unit is 10 mil, a BetterSPICE grid point 50 mil.
pub const UNITS_PER_GRID: i64 = 5;

/// One export: the archive and what went into it.
#[derive(Clone, Debug, Default)]
pub struct Exported {
    /// The `.epro2` archive.
    pub bytes: Vec<u8>,
    pub pages: usize,
    pub components: usize,
    pub wires: usize,
    pub labels: usize,
    pub texts: usize,
    pub probes: usize,
    /// Named facts about what was left out or drawn differently, one sentence each.
    pub notes: Vec<String>,
    /// The notes that name something of the drawing not written (labels, parts, graphics): the export's left-out list.
    pub left_out: Vec<String>,
}

impl Exported {
    /// A note that names something not written: in the notes and in the left-out list.
    fn leave_out(&mut self, note: String) {
        self.left_out.push(note.clone());
        self.notes.push(note);
    }

    /// The CLI result: counts and names, no bytes.
    pub fn to_json(&self, file: &str, out: &str) -> Value {
        json!({
            "file": file,
            "out": out,
            "format": "easyeda-v3",
            "pages": self.pages,
            "components": self.components,
            "wires": self.wires,
            "labels": self.labels,
            "texts": self.texts,
            "probes": self.probes,
            "bytes": self.bytes.len(),
            "notes": self.notes,
        })
    }
}

/// The format version of the exported project's `project2.json` (the reader takes everything from the logs).
const PROJECT_JSON: &str = "{}";

/// Export the `.bsc` text; `base` is the folder its sheet `file`s resolve against.
pub fn build(text: &str, base: &Path, shown: &str) -> Result<Exported, Vec<DiagJson>> {
    let mut file = circuit::parse_file(text).map_err(conv)?;
    let diags = bs_engine::hier::resolve_sheet_files(&mut file, base, 0);
    if diags.iter().any(|d| matches!(d.severity, bs_engine::Severity::Error)) {
        return Err(conv(diags));
    }
    // The pages are the sheet-instance coordinate blocks; the netlist of the document as it stands names every net
    // (the root's label wins over a child's `S1/` copy, which is the name the circuit shows).
    let (blocks, flat_diags) = if bs_engine::hier::is_hier(&file) {
        let (_, d, b) = bs_engine::hier::flatten(&file);
        (b, d)
    } else {
        (vec![String::new()], Vec::new())
    };
    if flat_diags.iter().any(|d| matches!(d.severity, bs_engine::Severity::Error)) {
        return Err(conv(flat_diags));
    }
    let circuit = circuit::netlist(file);
    let src = &circuit.file;
    let mut ex = Exported::default();

    // ---------------------------------------------------------------- page per sheet-instance coordinate block
    let block_of_part = |id: &str| -> usize {
        let mut best = 0usize;
        for (k, p) in blocks.iter().enumerate().skip(1) {
            if !p.is_empty() && id.starts_with(p) && p.len() > blocks[best].len() {
                best = k;
            }
        }
        best
    };
    let page_of_point = |p: [i32; 2]| -> usize {
        if blocks.len() > 1 && p[0] >= bs_engine::hier::SHEET_BLOCK {
            ((p[0] / bs_engine::hier::SHEET_BLOCK) as usize).min(blocks.len() - 1)
        } else {
            0
        }
    };
    let page_count = blocks.len().max(1);
    let page_name = |k: usize| -> String {
        if k == 0 {
            if !src.name.trim().is_empty() {
                src.name.trim().to_string()
            } else {
                Path::new(shown).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "root".into())
            }
        } else {
            blocks[k].trim_end_matches('/').to_string()
        }
    };

    // ---------------------------------------------------------------- net of every point, and each net's name
    let net_at = |p: [i32; 2]| -> Option<usize> { circuit.net_of_point.get(&point_key(p)).copied() };
    let net_name = |n: usize| -> String { circuit.nets.get(n).map(|x| x.name.clone()).unwrap_or_default() };

    // ---------------------------------------------------------------- symbols and devices, one per placed part
    let library = crate::bom::Library::find_default();
    let mut symbol_docs: Vec<String> = Vec::new();
    let mut device_docs: Vec<String> = Vec::new();
    let mut page_components: Vec<Vec<String>> = vec![Vec::new(); page_count];
    let mut next_uuid = 0usize;
    let mut no_layout: Vec<String> = Vec::new();
    let mut no_pins = 0usize;
    // ---------------------------------------------------------------- wires and labels
    // Every wire carries its net's name in a NET attribute; every label point becomes a net port (type 19) with the
    // same name. Ports are global labels in the reader's model, and so is a wire's NET name, so a net named both on a
    // wire and on a pin stays one net (a local label and a global label of one name would not join).
    let mut wire_rows: Vec<Vec<WireRow>> = vec![Vec::new(); page_count];
    for w in &src.wires {
        let a = [w[0], w[1]];
        let b = [w[2], w[3]];
        let Some(net) = net_at(a).or_else(|| net_at(b)) else { continue };
        let page = page_of_point(a);
        wire_rows[page].push(WireRow { a, b, name: net_name(net) });
    }
    ex.wires = wire_rows.iter().map(|v| v.len()).sum();
    let mut label_ports: Vec<Vec<Port>> = vec![Vec::new(); page_count];
    let mut labels_seen: HashSet<[i32; 2]> = HashSet::new();
    let mut labels_dropped = 0usize;
    let mut all_labels: Vec<&bs_engine::LabelDef> = src.labels.iter().collect();
    all_labels.extend(src.globals.iter());
    for l in all_labels {
        // an isolated ground domain's synthetic label: its gnd part becomes a power port with the same name below
        if l.extra.get("iso").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let at = l.at;
        let Some(net) = net_at(at) else {
            labels_dropped += 1;
            continue;
        };
        let name = net_name(net);
        if name.is_empty() || !labels_seen.insert(at) {
            labels_dropped += 1;
            continue;
        }
        label_ports[page_of_point(at)].push(Port { at, name });
        ex.labels += 1;
    }
    if labels_dropped > 0 {
        ex.leave_out(format!("{labels_dropped} net labels share a point with another label or name a net with no connection point. One label per point is drawn."));
    }

    // ---------------------------------------------------------------- one symbol + device per part
    // Ground symbols become EasyEDA power ports. A main ground is GND (the importer emits it as a gnd part again); an
    // isolated ground domain keeps its own net name, which the reader joins by name across the drawing. The gnd part
    // itself is not a component in EasyEDA, and the importer's check reads every gnd part as the main ground, so a
    // domain exported as a part would merge with ground.
    let mut ground_ports: Vec<Vec<Port>> = vec![Vec::new(); page_count];
    for (i, p) in src.parts.iter().enumerate() {
        if p.kind == "gnd" {
            if let Some(at) = p.pins.first() {
                let name = bs_engine::circuit::gnd_domain(&p.p).unwrap_or_else(|| "GND".to_string());
                ground_ports[page_of_point(*at)].push(Port { at: *at, name });
            } else {
                no_pins += 1;
            }
            continue;
        }
        if p.pins.is_empty() {
            no_pins += 1;
            continue;
        }
        let page = block_of_part(&p.id);
        let origin = p.pins[0];
        let num = pin_names_of(&circuit, i);
        // the importer places every matched device from its own symbol table: a type it has none for will not come back
        if !importer_can_place(p) {
            no_layout.push(format!("{id} ({kind}{pins})", id = p.id, kind = if p.variant.as_deref().is_some_and(|v| !v.is_empty()) { format!("{} {}", p.kind, p.variant.clone().unwrap_or_default()) } else { p.kind.clone() }, pins = if p.pins.len() == 1 { " 1 pin".to_string() } else { format!(" {} pins", p.pins.len()) }));
        }
        let (sym_uuid, dev_uuid) = (uuid(&mut next_uuid), uuid(&mut next_uuid));
        let title = if p.variant.as_deref().is_some_and(|v| !v.is_empty()) { format!("{} ({})", p.kind, p.variant.clone().unwrap_or_default()) } else { p.kind.clone() };
        symbol_docs.push(symbol_doc(&sym_uuid, &title, p, origin, &num));
        let cols = crate::bom::columns_of(p, library.as_ref());
        let value = display_value(p, &cols);
        let mut attrs: BTreeMap<String, String> = BTreeMap::new();
        attrs.insert("Value".into(), value.clone());
        attrs.insert("BS.Device".into(), p.kind.clone());
        if let Some(v) = p.variant.clone().filter(|v| !v.is_empty()) {
            attrs.insert("BS.Variant".into(), v);
        }
        attrs.insert("BS.Pins".into(), num.join("\u{1f}"));
        attrs.insert("BS.Params".into(), params_json(&p.p));
        attrs.insert("BS.Confidence".into(), "1".into());
        attrs.insert("BS.Rule".into(), "BetterSPICE .bsc export".into());
        let mpn = extra_text(p, &["mpn", "partNumber", "part_number", "MPN", "Manufacturer Part"]).unwrap_or_else(|| cols.part_number.clone());
        let manufacturer = extra_text(p, &["manufacturer", "mfr", "Manufacturer"]).unwrap_or_else(|| cols.manufacturer.clone());
        let package = extra_text(p, &["package", "footprint", "Package", "Footprint"]).unwrap_or_else(|| cols.package.clone());
        let lcsc = extra_text(p, &["lcsc", "LCSC", "LCSC Part", "Supplier Part", "lcsc_part"]);
        for (key, v) in [("Manufacturer Part", &mpn), ("Manufacturer", &manufacturer), ("Supplier Footprint", &package)] {
            if !v.is_empty() {
                attrs.insert(key.into(), v.clone());
            }
        }
        if let Some(l) = lcsc.filter(|l| !l.is_empty()) {
            attrs.insert("LCSC Part".into(), l);
        }
        let dev_title = if !mpn.is_empty() {
            mpn.clone()
        } else if !value.is_empty() {
            value.clone()
        } else {
            title.clone()
        };
        device_docs.push(device_doc(&dev_uuid, &dev_title, &attrs, &format!("{} from BetterSPICE", cols.part_type)));
        let cid = format!("c{}", i + 1);
        let mut rows = String::new();
        rows.push_str(&rec("COMPONENT", &cid, 1, json!({"partId": "p1", "x": rebase(origin[0], page, &blocks), "y": (origin[1] as i64) * UNITS_PER_GRID, "rotation": 0, "isMirror": false})));
        rows.push_str(&page_attr(&format!("ca{}", i + 1), &cid, "Designator", &p.id, true, 0, 0));
        rows.push_str(&page_attr(&format!("ca{}v", i + 1), &cid, "Value", &value, true, 0, 0));
        rows.push_str(&page_attr(&format!("ca{}d", i + 1), &cid, "Device", &dev_uuid, false, 0, 0));
        rows.push_str(&page_attr(&format!("ca{}s", i + 1), &cid, "Symbol", &sym_uuid, false, 0, 0));
        page_components[page].push(rows);
        ex.components += 1;
    }
    if no_pins > 0 {
        ex.leave_out(format!("{no_pins} parts have no pins and are not written (a symbol without pins cannot be imported)."));
    }
    if !no_layout.is_empty() {
        ex.notes.push(format!(
            "{} parts of types without an importer symbol layout will not come back through a re-import: {}.",
            no_layout.len(),
            no_layout.join("; ")
        ));
    }

    // ---------------------------------------------------------------- power flags and ground symbols
    let mut ports: Vec<Vec<Port>> = ground_ports;
    for pw in &src.power {
        let page = page_of_point(pw.at);
        ports[page].push(Port { at: pw.at, name: pw.net.trim().to_string() });
    }
    // power ports are type-18 symbols; net ports type 19
    let power_sym = if ports.iter().any(|v| !v.is_empty()) {
        let pu = uuid(&mut next_uuid);
        symbol_docs.push(port_symbol_doc(&pu, "POWER", 18, "PWR"));
        Some(pu)
    } else {
        None
    };
    let net_sym = if label_ports.iter().any(|v| !v.is_empty()) {
        let nu = uuid(&mut next_uuid);
        symbol_docs.push(port_symbol_doc(&nu, "NET", 19, "NET"));
        Some(nu)
    } else {
        None
    };

    // ---------------------------------------------------------------- pages
    let sch_uuid = uuid(&mut next_uuid);
    let mut page_docs: Vec<String> = Vec::new();
    ex.pages = page_count;
    for k in 0..page_count {
        let mut log = String::new();
        log.push_str(&doc_head("SCH_PAGE", &uuid(&mut next_uuid)));
        log.push_str(&rec("META", "m", 1, json!({"title": page_name(k), "schematic": sch_uuid, "zIndex": k})));
        for row in page_components[k].drain(..) {
            log.push_str(&row);
        }
        let mut n = 0usize;
        for w in &wire_rows[k] {
            n += 1;
            log.push_str(&wire_doc(w, k, n, &blocks));
        }
        for p in label_ports[k].iter() {
            if let Some(sym) = &net_sym {
                log.push_str(&port_component(p, k, &blocks, "Name", sym, &mut n));
            }
        }
        for p in ports[k].iter() {
            if let Some(sym) = &power_sym {
                log.push_str(&port_component(p, k, &blocks, "Global Net Name", sym, &mut n));
            }
        }
        // text graphics: on the page whose coordinate block the text starts in, when that page exists
        for g in &src.graphics {
            let kind = g.get("kind").and_then(Value::as_str).unwrap_or("");
            let text = g.get("text").and_then(Value::as_str).unwrap_or("").to_string();
            if kind != "text" || text.trim().is_empty() {
                continue;
            }
            let at = g.get("at").and_then(Value::as_array).cloned().unwrap_or_default();
            let x = at.first().and_then(Value::as_i64).unwrap_or(0) as i32;
            let y = at.get(1).and_then(Value::as_i64).unwrap_or(0) as i32;
            let page = page_of_point([x, y]).min(page_count.saturating_sub(1));
            if page != k {
                continue;
            }
            n += 1;
            log.push_str(&rec("TEXT", &format!("t{n}"), 1, json!({"x": rebase(x, k, &blocks), "y": (y as i64) * UNITS_PER_GRID, "rotation": 0, "content": text})));
            ex.texts += 1;
        }
        page_docs.push(log);
    }
    ex.probes = src.probes.len();
    if ex.probes > 0 {
        // a probe is a measurement marker, not a part of the board: a note, not in the left-out list (as in KiCad)
        ex.notes.push(format!("{} probes are measurement markers with no EasyEDA counterpart. They are not written, but the nets they measure are.", ex.probes));
    }
    let rects = src.graphics.iter().filter(|g| g.get("kind").and_then(Value::as_str) != Some("text")).count();
    if rects > 0 {
        ex.leave_out(format!("{rects} non-text graphics (rectangles) are not written: the reader takes no drawing rows from a page."));
    }
    let named = circuit.nets.iter().filter(|n| !n.name.is_empty() && !n.name.starts_with('N')).count();
    ex.notes.push(format!("{} nets are named in the circuit, {} labels drawn. The other nets keep an automatic name.", named, ex.labels));

    // ---------------------------------------------------------------- archive
    let mut sch_log = String::new();
    sch_log.push_str(&doc_head("SCH", &sch_uuid));
    sch_log.push_str(&rec("META", "m", 1, json!({"title": src.name, "docType": 1})));
    let mut entries: Vec<(String, Vec<u8>)> = vec![("project2.json".into(), PROJECT_JSON.as_bytes().to_vec())];
    entries.push(("doc/all.epru".into(), log_join(std::iter::once(sch_log).chain(page_docs).chain(symbol_docs).chain(device_docs)).into_bytes()));
    ex.bytes = zip_store(&entries);
    Ok(ex)
}

/// Export the `.bsc` file at `path`; its sheet files are read from its folder.
pub fn from_path(path: &Path) -> Result<Exported, Vec<DiagJson>> {
    let text = crate::fsx::read_text(path).map_err(|m| vec![DiagJson::error("E_FILE", m, "Pass an existing .bsc circuit file.")])?;
    let base = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."));
    let shown = path.to_string_lossy().replace('\\', "/");
    build(&text, base, &shown)
}

fn conv(d: Vec<bs_engine::Diag>) -> Vec<DiagJson> {
    d.into_iter().map(crate::bom::diag_json).collect()
}

/// The pin names of a part in device order, padded with the pin number when the type table is shorter.
fn pin_names_of(circuit: &circuit::Circuit, i: usize) -> Vec<String> {
    let p = &circuit.parts[i];
    let mut names = bs_engine::params::pin_names_of(p).unwrap_or_default();
    names.truncate(p.pins.len());
    while names.len() < p.pins.len() {
        names.push((names.len() + 1).to_string());
    }
    names
}

/// Can the importer place this part type? (It draws matched devices from its own symbol table.)
fn importer_can_place(p: &PartDef) -> bool {
    match bs_import::symbols::layout(&p.kind, p.variant.as_deref(), &p.p) {
        Some(l) => l.names.len() == p.pins.len(),
        None => false,
    }
}

/// The value a part shows in EasyEDA: the BOM value text, else its model, title, variant or type.
fn display_value(p: &PartDef, cols: &crate::bom::PartColumns) -> String {
    if !cols.value.is_empty() {
        return cols.value.clone();
    }
    if let Some(v) = extra_text(p, &["model"]) {
        return v;
    }
    if let Some(v) = extra_text(p, &["title"]) {
        return v;
    }
    if let Some(v) = p.variant.clone().filter(|v| !v.is_empty()) {
        return v;
    }
    p.kind.clone()
}

/// A non-empty string of the part's parameters or top-level keys, then its `src` block (the data an imported part
/// carries: LCSC, MPN, manufacturer, footprint).
fn extra_text(p: &PartDef, keys: &[&str]) -> Option<String> {
    let pick = |m: &Map<String, Value>| -> Option<String> {
        keys.iter().find_map(|k| m.get(*k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
    };
    pick(&p.p).or_else(|| pick(&p.extra)).or_else(|| p.extra.get("src").and_then(Value::as_object).and_then(pick))
}

// --------------------------------------------------------------------------------------------- JSON with stable numbers

/// The part's parameters as JSON for `BS.Params`. Numbers are written with a spelling the importer's JSON parser
/// reads back to the same `f64`: the parser rounds a 16-digit decimal to a neighbouring bit pattern for a few
/// values, which a re-import would otherwise show as a changed value, so candidates are tried and the first one that
/// round-trips exactly is written.
fn params_json(p: &Map<String, Value>) -> String {
    value_json(&Value::Object(p.clone()))
}

fn value_json(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => number_json(n),
        Value::String(s) => serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into()),
        Value::Array(a) => format!("[{}]", a.iter().map(value_json).collect::<Vec<_>>().join(",")),
        Value::Object(m) => format!(
            "{{{}}}",
            m.iter()
                .map(|(k, v)| format!("{}:{}", serde_json::to_string(k).unwrap_or_else(|_| "\"\"".into()), value_json(v)))
                .collect::<Vec<_>>()
                .join(",")
        ),
    }
}

fn number_json(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        return i.to_string();
    }
    if let Some(u) = n.as_u64() {
        return u.to_string();
    }
    let f = n.as_f64().unwrap_or(0.0);
    if !f.is_finite() {
        return "null".into();
    }
    let mut candidates = vec![format!("{f:?}"), format!("{f}")];
    for digits in 10..=17 {
        candidates.push(format!("{f:.prec$e}", prec = digits));
    }
    candidates.push(format!("{f:.30e}"));
    for c in &candidates {
        if let Ok(x) = serde_json::from_str::<f64>(c) {
            if x.to_bits() == f.to_bits() {
                return c.clone();
            }
        }
    }
    format!("{f:.30e}")
}

// --------------------------------------------------------------------------------------------- documents

fn rec(ty: &str, id: &str, ticket: i64, inner: Value) -> String {
    format!("{}||{}|\n", json!({"type": ty, "id": id, "ticket": ticket}), inner)
}

fn doc_head(doc_type: &str, uuid: &str) -> String {
    format!("{}||{}|\n", json!({"type": "DOCHEAD"}), json!({"docType": doc_type, "uuid": uuid}))
}

fn log_join(parts: impl Iterator<Item = String>) -> String {
    let mut out = String::new();
    for p in parts {
        out.push_str(&p);
    }
    out
}

fn uuid(n: &mut usize) -> String {
    *n += 1;
    format!("{:032x}", 0x9e37_79b9_7f4a_7c15u128.wrapping_mul(*n as u128) ^ ((*n as u128) << 64))
}

fn page_attr(id: &str, parent: &str, key: &str, value: &str, visible: bool, x: i64, y: i64) -> String {
    rec("ATTR", id, 1, json!({"parentId": parent, "key": key, "value": value, "keyVisible": visible, "valueVisible": visible, "x": x, "y": y, "rotation": 0}))
}

fn rebase(x: i32, page: usize, blocks: &[String]) -> i64 {
    let off = if blocks.len() > 1 { page.min(blocks.len() - 1) as i32 * bs_engine::hier::SHEET_BLOCK } else { 0 };
    (x - off) as i64 * UNITS_PER_GRID
}

/// A symbol document: one unit and one pin per part pin, local to the part's first pin.
fn symbol_doc(sym_uuid: &str, title: &str, p: &PartDef, origin: [i32; 2], names: &[String]) -> String {
    let mut log = doc_head("SYMBOL", sym_uuid);
    log.push_str(&rec("META", "m", 1, json!({"title": title, "docType": 2})));
    log.push_str(&rec("PART", "p1", 1, json!({"title": ""})));
    for (k, pin) in p.pins.iter().enumerate() {
        let pid = format!("pin{}", k + 1);
        log.push_str(&rec("PIN", &pid, 1, json!({
            "x": (pin[0] - origin[0]) as i64 * UNITS_PER_GRID,
            "y": (pin[1] - origin[1]) as i64 * UNITS_PER_GRID,
            "rotation": 0,
            "length": 2.5,
            "partId": "p1",
        })));
        log.push_str(&rec("ATTR", &format!("pn{}", k + 1), 1, json!({"parentId": pid, "key": "NUMBER", "value": (k + 1).to_string()})));
        if let Some(n) = names.get(k).filter(|n| !n.is_empty()) {
            log.push_str(&rec("ATTR", &format!("pm{}", k + 1), 1, json!({"parentId": pid, "key": "NAME", "value": n})));
        }
    }
    log
}

/// A power (18) or net (19) port symbol: one pin at its origin.
fn port_symbol_doc(sym_uuid: &str, title: &str, stype: i64, name: &str) -> String {
    let mut log = doc_head("SYMBOL", sym_uuid);
    log.push_str(&rec("META", "m", 1, json!({"title": title, "docType": stype})));
    log.push_str(&rec("PART", "p1", 1, json!({"title": ""})));
    log.push_str(&rec("PIN", "pin1", 1, json!({"x": 0, "y": 0, "rotation": 0, "length": 0, "partId": "p1"})));
    log.push_str(&rec("ATTR", "pn1", 1, json!({"parentId": "pin1", "key": "NUMBER", "value": "1"})));
    log.push_str(&rec("ATTR", "pm1", 1, json!({"parentId": "pin1", "key": "NAME", "value": name})));
    log
}

fn device_doc(dev_uuid: &str, title: &str, attrs: &BTreeMap<String, String>, description: &str) -> String {
    let mut log = doc_head("DEVICE", dev_uuid);
    let map: Map<String, Value> = attrs.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
    log.push_str(&rec("META", "m", 1, json!({"title": title, "attributes": Value::Object(map), "description": description})));
    log
}

#[derive(Clone, Debug)]
struct WireRow {
    a: [i32; 2],
    b: [i32; 2],
    name: String,
}

fn wire_doc(w: &WireRow, page: usize, n: usize, blocks: &[String]) -> String {
    let wid = format!("w{n}");
    let mut log = rec("WIRE", &wid, 1, json!({}));
    log.push_str(&rec("LINE", &format!("l{n}"), 1, json!({
        "lineGroup": wid,
        "startX": rebase(w.a[0], page, blocks),
        "startY": (w.a[1] as i64) * UNITS_PER_GRID,
        "endX": rebase(w.b[0], page, blocks),
        "endY": (w.b[1] as i64) * UNITS_PER_GRID,
    })));
    log.push_str(&rec("ATTR", &format!("wa{n}"), 1, json!({
        "parentId": wid,
        "key": "NET",
        "value": w.name,
        "keyVisible": false,
        "valueVisible": false,
        "x": rebase(w.a[0], page, blocks),
        "y": (w.a[1] as i64) * UNITS_PER_GRID,
        "rotation": 0,
    })));
    log
}

#[derive(Clone, Debug)]
struct Port {
    at: [i32; 2],
    name: String,
}

fn port_component(p: &Port, page: usize, blocks: &[String], key: &str, sym_uuid: &str, n: &mut usize) -> String {
    *n += 1;
    let cid = format!("c{}", 1_000_000 + *n);
    let mut log = rec("COMPONENT", &cid, 1, json!({
        "partId": "p1",
        "x": rebase(p.at[0], page, blocks),
        "y": (p.at[1] as i64) * UNITS_PER_GRID,
        "rotation": 0,
        "isMirror": false,
    }));
    log.push_str(&page_attr(&format!("pa{}", 1_000_000 + *n), &cid, key, &p.name, true, 0, 0));
    log.push_str(&page_attr(&format!("ps{}", 1_000_000 + *n), &cid, "Symbol", sym_uuid, false, 0, 0));
    log
}

// --------------------------------------------------------------------------------------------- the archive

/// A stored (uncompressed) zip archive: `project2.json` and the log. Deterministic bytes.
fn zip_store(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in entries {
        let off = out.len() as u32;
        let crc = crc32(data);
        let n = name.as_bytes().len() as u16;
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 names
        out.extend_from_slice(&0u16.to_le_bytes()); // stored
        out.extend_from_slice(&0u16.to_le_bytes()); // time
        out.extend_from_slice(&0x5C21u16.to_le_bytes()); // 2026-01-01
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&n.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes()); // made by
        central.extend_from_slice(&20u16.to_le_bytes()); // needed
        central.extend_from_slice(&0x0800u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0x5C21u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&(data.len() as u32).to_le_bytes());
        central.extend_from_slice(&(data.len() as u32).to_le_bytes());
        central.extend_from_slice(&n.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra
        central.extend_from_slice(&0u16.to_le_bytes()); // comment
        central.extend_from_slice(&0u16.to_le_bytes()); // disk
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&off.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let cd_off = out.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(central.len() as u32).to_le_bytes());
    out.extend_from_slice(&cd_off.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> &'static str {
        r#"{"bsc":1,"name":"divider","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":10}},
            {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
            {"id":"R2","type":"res","pins":[[4,0],[4,4]],"p":{"r":1000}},
            {"id":"G1","type":"gnd","pins":[[0,4]]}],
            "wires":[[0,4,0,0],[0,0,4,0],[4,0,4,4],[0,4,4,4]],
            "labels":[{"name":"MID","at":[4,0]}],
            "probes":[]}"#
    }

    #[test]
    fn export_writes_the_container_the_reader_reads() {
        let ex = build(doc(), Path::new("."), "divider.bsc").unwrap_or_else(|d| panic!("{d:?}"));
        assert!(ex.bytes.starts_with(b"PK\x03\x04"), "a zip");
        let entries = bs_import::zip::read(&ex.bytes).unwrap();
        let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["project2.json", "doc/all.epru"], "{names:?}");
        // the reader takes the exported archive as a V3 project
        let p = bs_import::easyeda_v3::project_from_zip(&entries).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(p.schematics.len(), 1);
        assert_eq!(p.schematics[0].2.len(), 1, "one page");
        assert_eq!(p.devices.len(), 3, "one device per part, no device for a ground port");
        assert_eq!(p.symbols.len(), 5, "three part symbols, the GND power port and the net port");
    }

    #[test]
    fn one_component_per_part_with_designator_value_and_device_fields() {
        let ex = build(doc(), Path::new("."), "divider.bsc").unwrap();
        let entries = bs_import::zip::read(&ex.bytes).unwrap();
        let p = bs_import::easyeda_v3::project_from_zip(&entries).unwrap();
        let (_, _, pages) = &p.schematics[0];
        let rows = bs_import::easyeda::lines(&pages[0].1);
        let comps: Vec<&Value> = rows.iter().filter(|r| r[0] == "COMPONENT").collect();
        assert_eq!(comps.len(), 5, "three parts, the GND power port and the MID net port");
        let attrs: Vec<&Value> = rows.iter().filter(|r| r[0] == "ATTR").collect();
        for key in ["Designator", "Value", "Device", "Symbol"] {
            assert!(attrs.iter().any(|a| a[3] == key), "no {key} attribute");
        }
        let r1 = comps.iter().find(|c| c[1] == "c2").unwrap();
        assert_eq!(r1[3], 0.0, "R1 at x=0");
        assert_eq!(r1[4], 0.0, "R1 at y=0");
        let dev = attrs.iter().find(|a| a[2] == "c2" && a[3] == "Designator").unwrap();
        assert_eq!(dev[4], "R1");
        let dev = attrs.iter().find(|a| a[2] == "c2" && a[3] == "Value").unwrap();
        assert_eq!(dev[4], "1 kΩ");
        assert!(ex.notes.iter().any(|n| n.contains("net labels") || n.contains("named")), "{:?}", ex.notes);
    }

    #[test]
    fn wires_carry_their_net_and_labels_become_net_ports() {
        let ex = build(doc(), Path::new("."), "divider.bsc").unwrap();
        let entries = bs_import::zip::read(&ex.bytes).unwrap();
        let p = bs_import::easyeda_v3::project_from_zip(&entries).unwrap();
        let rows = bs_import::easyeda::lines(&p.schematics[0].2[0].1);
        let wires: Vec<&Value> = rows.iter().filter(|r| r[0] == "WIRE").collect();
        assert_eq!(wires.len(), 4);
        for w in &wires {
            let segs = w[2].as_array().unwrap_or_else(|| panic!("no segments: {w}"));
            assert_eq!(segs.len(), 1, "one LINE row per wire");
            assert_eq!(segs[0].as_array().map(Vec::len), Some(4), "a segment: {w}");
        }
        let nets: Vec<&Value> = rows.iter().filter(|r| r[0] == "ATTR" && r[1].as_str().is_some_and(|s| s.starts_with("wa"))).collect();
        assert_eq!(nets.len(), 4, "one NET attribute per wire");
        assert!(nets.iter().any(|a| a[3] == "NET" && a[4] == "MID" && a[6] == false), "{nets:?}");
        let port = p.symbols.values().find(|s| s.stype == 19).expect("a net port symbol");
        assert_eq!(port.pins.len(), 1);
        assert_eq!(ex.labels, 1);
    }

    #[test]
    fn a_label_on_a_pin_without_a_wire_becomes_a_net_port() {
        let text = r#"{"bsc":1,"name":"ports","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
            {"id":"R1","type":"res","pins":[[4,0],[8,0]],"p":{"r":1000}}],
            "wires":[],"labels":[{"name":"A","at":[0,0]},{"name":"B","at":[8,0]}]}"#;
        let ex = build(text, Path::new("."), "ports.bsc").unwrap();
        assert_eq!(ex.labels, 2);
        let entries = bs_import::zip::read(&ex.bytes).unwrap();
        let p = bs_import::easyeda_v3::project_from_zip(&entries).unwrap();
        // symbols: two part symbols plus the net-port symbol
        assert_eq!(p.symbols.len(), 3);
        let port = p.symbols.values().find(|s| s.stype == 19).unwrap();
        assert_eq!(port.pins.len(), 1);
        let rows = bs_import::easyeda::lines(&p.schematics[0].2[0].1);
        assert_eq!(rows.iter().filter(|r| r[0] == "COMPONENT").count(), 4, "two parts, two ports");
    }

    #[test]
    fn the_archive_round_trips_through_our_own_importer() {
        let ex = build(doc(), Path::new("."), "divider.bsc").unwrap();
        let r = bs_import::import("divider.epro2", &ex.bytes, &bs_import::MemFiles::default(), &bs_import::Options { add_supplies: false, ..Default::default() })
            .unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        assert!(r.diags.iter().all(|d| !d.is_error()), "{:?}", r.diags);
        let parts = r.doc["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 4, "{}", r.report["summary"]);
        let r1 = parts.iter().find(|p| p["id"] == "R1").unwrap();
        assert_eq!(r1["type"], "res");
        assert_eq!(r1["p"]["r"], 1000);
        let mut labels: Vec<Value> = r.doc["labels"].as_array().cloned().unwrap_or_default();
        labels.extend(r.doc["globals"].as_array().cloned().unwrap_or_default());
        assert!(labels.iter().any(|l| l["name"] == "MID"), "{labels:?}");
    }
}
