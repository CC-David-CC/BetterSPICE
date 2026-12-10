//! KiCad schematic export: `bspice export-kicad <file.bsc> -o x.kicad_sch` writes the circuit as a KiCad schematic and
//! its `.kicad_pro` project next to it.
//!
//! ## What the schematic holds
//!
//! Every part of the circuit's netlist (the engine's geometric netlist, the same one the simulation and the SPICE
//! export use) becomes one symbol instance with its designator as the reference and its value in the `Value` field.
//! The nets are drawn as net labels, one per pin: each pin gets a short stub wire and a local label with the net's
//! engine name. A label joins every other label of the same name, so the KiCad netlist has exactly the circuit's
//! pins on exactly the circuit's nets, without routing wires between parts. Ground (net 0) is drawn with KiCad's
//! `power:GND` symbols instead of labels: a power symbol joins every other ground symbol of the sheet, which is
//! what net 0 is. One `power:PWR_FLAG` on that ground net gives ERC the power source it wants (a power input pin
//! with no power output pin is an ERC error), so the exported file passes ERC without a warning about the net.
//!
//! ## Symbols
//!
//! A part whose type and pin count have a mapping to a KiCad standard library symbol is drawn with that symbol's
//! name, pin numbers and pin positions: `Device:R`, `Device:C`, `Device:L`, `Device:D` (and the Schottky and zener
//! variants), `Device:LED`, `Device:Fuse`, `Device:Battery`, `Device:Crystal`, `Device:Speaker`, `Device:Lamp`,
//! `Device:Thermistor_NTC`, `Device:R_Potentiometer`, `Device:Transformer_1P_1S`,
//! `Transistor_BJT:Q_NPN_BEC`, `Transistor_BJT:Q_PNP_BEC`, `Transistor_FET:Q_NMOS_GDS`,
//! `Transistor_FET:Q_PMOS_GDS`, `Switch:SW_SPST`, `Switch:SW_Push`, `Connector:TestPoint`,
//! `Simulation_SPICE:VDC`, `VSIN`, `VPULSE`, `VPWL`, `IDC`, `ISIN`, `ESOURCE`, `GSOURCE`, `TLINE`.
//! The pin numbers are the library symbol's own: a diode's pin 1 is its cathode (our pin order is anode, cathode),
//! a BJT is drawn as BEC (B = 1, E = 2, C = 3) and a MOSFET as GDS (G = 1, D = 2, S = 3), so a footprint's pads
//! land where the standard symbol expects them. Every other part gets a generated symbol: a rectangle with one pin
//! per part pin, numbered in the part's pin order (1 .. n) and named with the pin's name from docs/DEVICES.md.
//! The drawing of the mapped symbols is this module's own (a simple, correct-looking body with the library's pins),
//! not a copy of the library file; the schematic embeds every symbol it uses, so KiCad draws it without the
//! library. KiCad's ERC reports an embedded symbol that differs from the installed library as `lib_symbol_mismatch`
//! (a warning), so the exported `.kicad_pro` sets that check to ignore; "Update Symbols from Library" replaces the
//! bodies with the library's own.
//!
//! All symbol pins are electrical type `passive` except the two power symbols, so ERC's "pin not driven" checks do
//! not report a netlist whose pins' roles are not known; every geometric check (a label on nothing, a dangling wire,
//! a duplicated reference, a power net without a source) still runs.
//!
//! ## What is not drawn
//!
//! A part that is not a component is left out, and named in the result: a `gnd` symbol (the net is drawn with
//! ground symbols), a `label` placed as a part, an ideal `probe` meter, a `net_tie` drawing aid, and the ideal DC
//! source the netlister adds for a power flag with a voltage (the flag joins a net, it is not a part). The nets
//! they sat on are still drawn by the labels of the other pins. A net with no pin of an exported part is not drawn
//! (it holds no connection).
//!
//! ## Designators
//!
//! A sheet instance's designator (`S1/R3`) contains `/`, which a KiCad reference cannot, so every character other
//! than a letter, a digit or `_` becomes `_` (`S1_R3`); a designator starting with a digit gets an `X` in front.
//! KiCad calls a reference annotated only when it ends in a digit and its netlist exporter warns that the schematic
//! has annotation errors for one that does not, so a name that does not end in a digit gets `1` appended: `RIN` ->
//! `RIN1`, `RF` -> `RF1`, `VIN` -> `VIN1`, `S1_GA` -> `S1_GA1`; `R1` is unchanged. A name already taken gets `_2`,
//! `_3` in circuit order (`RIN1`, then a second `RIN`-like name as `RIN1_2`). The `Reference` field of the symbol is
//! that name; the result keeps the mapping from every reference back to its circuit designator
//! (`Exported::references`), and [`Exported::compare`] uses it to name the designator in a difference.
//!
//! ## Determinism
//!
//! The file has no timestamp, and every id comes from the circuit (a part's reference and pin number, a label, the
//! sheet), so exporting the same circuit with the same input path text and output name twice gives byte-identical
//! files. The root UUID and every instance path also seed on the input path as given and the output base name, so the
//! same circuit exported from another path spelling or under another output name gets a different root UUID and
//! different instance paths (the parts and the connectivity are unchanged).
//!
//! ## Layout
//!
//! Parts sit in cells on a 2.54 mm grid on the smallest landscape paper that holds them. A cell is 60.96 x 45.72 mm;
//! a row grows taller when its tallest part's symbol, with room for its reference and value, is higher than that, so
//! a generated symbol with many pins cannot overlap the row above it.
//!
//! ## The project file
//!
//! `x.kicad_sch` is written next to `x.kicad_pro` (same base name, the one KiCad expects). The project is the small
//! JSON KiCad needs: its file name and version, empty pinned libraries, the root sheet and the ERC severity above.
//! KiCad adds every other setting when it opens the project.
//!
//! ## Reading it back
//!
//! [`Exported::compare`] reads the netlist `kicad-cli sch export netlist --format kicadsexpr` writes for the
//! exported file and compares it with the circuit's own netlist: every exported part (reference, value), every pin
//! of it (the net it is on, by the KiCad net name) and the net count. The tests run it on the reviewed examples,
//! and on every example with `BSPICE_KICAD_ALL=1`.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::path::Path;

use bs_engine::circuit::Circuit;
use bs_engine::Part;

use crate::diag::DiagJson;

/// Which file version the schematic is written in: KiCad 9 (20250114). KiCad 10 opens it and writes the newer
/// version itself on the first save.
const FILE_VERSION: i64 = 20250114;
/// The project file's `meta.version`: KiCad 9's project format.
const PROJECT_VERSION: i64 = 3;
/// Font size of every text in the file, as KiCad writes it.
const FONT: f64 = 1.27;
/// Length of the stub wire from a pin to its label.
const STUB: f64 = 2.54;
/// Free border of the drawing area.
const MARGIN: f64 = 25.4;
/// One part's cell on the sheet; a row grows taller when its tallest symbol does not fit in this height.
const CELL_W: f64 = 60.96;
const CELL_H: f64 = 45.72;
/// Room above and below a symbol's drawing for its reference and value texts (2.54 mm offset, 1.27 mm font).
const SYMBOL_PAD: f64 = 7.62;

/// One part the export does not draw, with the reason (the rule in the module docs).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Skipped {
    pub part: String,
    pub part_type: String,
    pub reason: &'static str,
}

/// What one export holds, for the command's answer and the documentation.
#[derive(Clone, Debug, Default)]
pub struct Stats {
    /// Symbols drawn for parts.
    pub parts: usize,
    /// Of those, drawn with a KiCad standard library symbol.
    pub mapped: usize,
    /// Of those, drawn with a generated symbol.
    pub generated: usize,
    /// `power:GND` symbols (one per pin on net 0).
    pub ground_symbols: usize,
    /// `power:PWR_FLAG` symbols (one for the ground net, when there is one).
    pub power_flags: usize,
    pub labels: usize,
    pub wires: usize,
    /// Nets with at least one pin of an exported part.
    pub nets: usize,
}

/// The schematic, the project and the data the comparison needs.
#[derive(Clone, Debug)]
pub struct Exported {
    pub sch: String,
    pub pro: String,
    pub stats: Stats,
    pub skipped: Vec<Skipped>,
    /// Our net name by net id (empty name for an id no exported pin uses).
    net_names: Vec<String>,
    /// The reference written for each part and the circuit designator it stands for, in circuit order: the mapping
    /// the netlist comparison uses and the designators rule above describes.
    pub references: Vec<(String, String)>,
    parts: Vec<ExportedPart>,
}

#[derive(Clone, Debug)]
struct ExportedPart {
    reference: String,
    value: String,
    /// KiCad pin number of each of our pins, in the part's pin order.
    kicad_pins: Vec<String>,
    /// The net id of each of our pins.
    nets: Vec<usize>,
}

impl Exported {
    /// The JSON the command prints: what was written and what is in it. `skipped` names every part that is not
    /// drawn and why, so nothing is left out silently.
    pub fn summary(&self, file: &str, schematic: &str, project: &str) -> serde_json::Value {
        let s = &self.stats;
        serde_json::json!({
            "file": file,
            "schematic": schematic,
            "project": project,
            "counts": {
                "parts": s.parts,
                "mapped": s.mapped,
                "generated": s.generated,
                "groundSymbols": s.ground_symbols,
                "powerFlags": s.power_flags,
                "labels": s.labels,
                "wires": s.wires,
                "nets": s.nets,
                "skipped": self.skipped.len(),
            },
            "skipped": self.skipped.iter().map(|k| serde_json::json!({"part": k.part, "type": k.part_type, "reason": k.reason})).collect::<Vec<_>>(),
        })
    }
}

/// Read a `.bsc` file and export it; its sheet files are read from its folder, as every other command reads them.
/// `project` is the name the project and the symbol instances take (the output file's base name); empty means the
/// circuit file's own name.
pub fn from_path(path: &Path, project: &str) -> Result<Exported, Vec<DiagJson>> {
    let text = crate::fsx::read_text(path).map_err(|m| {
        vec![DiagJson::error("E_FILE", m, "Pass an existing .bsc circuit file (paths are relative to the current directory).")]
    })?;
    let base = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."));
    let shown = path.to_string_lossy().replace('\\', "/");
    let stem = if project.trim().is_empty() {
        path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "schematic".into())
    } else {
        project.trim().to_string()
    };
    build(&text, base, &shown, &stem)
}

/// Export a `.bsc` text. `base` is the folder its sheet `file`s resolve against, `shown` the name the result
/// reports, `stem` the output file's base name (the project name in the file and the `.kicad_pro` name).
/// A sheet that cannot be read is an error and nothing is written: an incomplete schematic is never exported.
pub fn build(text: &str, base: &Path, shown: &str, stem: &str) -> Result<Exported, Vec<DiagJson>> {
    let file = bs_engine::circuit::parse_file(text).map_err(crate::bom::conv)?;
    let flat = crate::bom::flatten(file, base)?;
    let circuit = bs_engine::circuit::netlist(flat);
    if bs_engine::diag::has_errors(&circuit.load_diags) {
        return Err(crate::bom::conv(circuit.load_diags.clone()));
    }
    Ok(export(&circuit, shown, stem))
}

/// Export a netlisted circuit. Pure: the same circuit gives the same text (every id in the file comes from the
/// part's designator, not from a counter of the moment). The root UUID and the instance paths also carry the input
/// path as shown and the output base name, so the file is byte-identical only for the same path text and output name.
pub fn export(c: &Circuit, shown: &str, stem: &str) -> Exported {
    let title = if c.file.name.trim().is_empty() { stem.to_string() } else { c.file.name.trim().to_string() };
    let root_uuid = uuid4(&format!("sheet|{stem}|{shown}"));
    // A part the netlist added for a power flag with a voltage: its second pin sits on the private ground point
    // (-1e6 - k, -1e6) the netlister uses for those sources (circuit.rs `netlist`), so it is not a user's part.
    let is_flag_source = |p: &Part| p.kind == "vdc" && p.pins.iter().any(|q| q[0] <= -999_000);
    let mut skipped: Vec<Skipped> = Vec::new();
    let mut rows: Vec<Row> = Vec::new();
    let mut used_refs: BTreeSet<String> = BTreeSet::new();
    let mut names: BTreeMap<String, SymbolDef> = BTreeMap::new();
    for p in &c.parts {
        if let Some(reason) = not_drawn(&p.kind) {
            skipped.push(Skipped { part: p.id.clone(), part_type: p.kind.clone(), reason });
            continue;
        }
        if is_flag_source(p) {
            skipped.push(Skipped { part: p.id.clone(), part_type: p.kind.clone(), reason: "the ideal source the netlist adds for a power flag with a voltage" });
            continue;
        }
        let reference = reference_of(&p.id, &mut used_refs);
        let value = value_text(p);
        let footprint = footprint_of(p);
        let (def, mapped) = symbol_for(p, &mut names);
        rows.push(Row { reference, value, footprint, def, mapped, id: p.id.clone(), nets: p.nets.clone() });
    }
    let stats_parts = rows.len();
    let mapped_n = rows.iter().filter(|r| r.mapped).count();
    // pins on net 0 are drawn with ground symbols; they decide whether the sheet needs the power flag
    let ground_pins: usize = rows.iter().map(|r| r.nets.iter().filter(|&&n| n == 0).count()).sum();
    let has_ground = ground_pins > 0;
    // one slot height per part (the power flag's slot is a plain cell); a row takes its tallest slot
    let mut heights: Vec<f64> = rows.iter().map(|r| cell_height(&r.def)).collect();
    if has_ground {
        heights.push(CELL_H);
    }
    let layout = layout(&heights);
    let paper = layout.paper;
    let cols = layout.cols;
    let cell = |i: usize| -> (f64, f64) {
        (MARGIN + (i % cols) as f64 * CELL_W + CELL_W / 2.0, layout.row_y[i / cols])
    };
    // every symbol a row uses, in first-use order (KiCad embeds each once); the ground symbols and the flag too
    let mut defs: Vec<SymbolDef> = Vec::new();
    for r in &rows {
        if !defs.iter().any(|d| d.lib_id == r.def.lib_id) {
            defs.push(r.def.clone());
        }
    }
    if has_ground {
        defs.push(power_def("power:GND"));
        defs.push(power_def("power:PWR_FLAG"));
    }
    let mut out = String::new();
    out.push_str("(kicad_sch\n");
    out.push_str(&format!("\t(version {FILE_VERSION})\n"));
    out.push_str("\t(generator \"bspice\")\n");
    out.push_str(&format!("\t(generator_version \"{}\")\n", env!("CARGO_PKG_VERSION")));
    out.push_str(&format!("\t(uuid \"{root_uuid}\")\n"));
    out.push_str(&format!("\t(paper \"{paper}\")\n"));
    out.push_str("\t(title_block\n");
    out.push_str(&format!("\t\t(title \"{}\")\n", esc(&title)));
    out.push_str("\t\t(comment 1 \"Exported from BetterSPICE\")\n");
    // the source file's own name, not the machine path it was read from
    let source_name = shown.rsplit(['/', '\\']).next().unwrap_or(shown);
    out.push_str(&format!("\t\t(comment 2 \"{}\")\n", esc(source_name)));
    out.push_str("\t)\n");
    // The note explains the drawing to the person who opens the file.
    out.push_str(&format!(
        "\t(text \"Each pin carries a label with its net name. A pin on ground carries a ground symbol.\"\n\t\t(exclude_from_sim no)\n\t\t(at {} {} 0)\n\t\t(effects\n\t\t\t(font\n\t\t\t\t(size {} {})\n\t\t\t)\n\t\t\t(justify left bottom)\n\t\t)\n\t\t(uuid \"{}\")\n\t)\n",
        mm(MARGIN),
        mm(12.7),
        mm(FONT),
        mm(FONT),
        uuid4(&format!("note|{stem}"))
    ));
    // symbols: the library copies this schematic embeds
    out.push_str("\t(lib_symbols\n");
    for d in &defs {
        write_lib_symbol(&mut out, d);
    }
    out.push_str("\t)\n");
    // placed parts, their stub wires and their labels
    let mut wires: Vec<String> = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    let mut grounds: Vec<String> = Vec::new();
    let mut gnd_ref = 0usize;
    let mut stats = Stats { parts: stats_parts, mapped: mapped_n, generated: stats_parts - mapped_n, labels: 0, wires: 0, nets: 0, ..Default::default() };
    let mut shown_parts: Vec<ExportedPart> = Vec::new();
    let mut references: Vec<(String, String)> = Vec::with_capacity(rows.len());
    for (i, r) in rows.iter().enumerate() {
        let (x, y) = cell(i);
        write_placed(&mut out, r, x, y, &root_uuid, stem);
        let mut kicad_pins = Vec::with_capacity(r.def.pins.len());
        for (k, pin) in r.def.pins.iter().enumerate() {
            let (px, py) = (x + pin.x, y - pin.y);
            let (dx, dy) = outward(pin.angle);
            let (ex, ey) = (px + dx * STUB, py + dy * STUB);
            wires.push(wire(px, py, ex, ey, &format!("stub|{}|{}", r.reference, k)));
            let net = r.nets.get(k).copied().unwrap_or(0);
            if net == 0 {
                gnd_ref += 1;
                grounds.push(power_symbol(ex, ey, "power:GND", "GND", &format!("#PWR{:02}", gnd_ref), &root_uuid, stem, gnd_rotation(dx, dy)));
            } else {
                labels.push(label(&c.nets[net].name, ex, ey, dx, dy, &format!("label|{}|{}", r.reference, k)));
            }
            kicad_pins.push(pin.number.clone());
        }
        shown_parts.push(ExportedPart { reference: r.reference.clone(), value: r.value.clone(), kicad_pins, nets: r.nets.clone() });
        references.push((r.reference.clone(), r.id.clone()));
    }
    stats.wires = wires.len();
    stats.labels = labels.len();
    stats.ground_symbols = grounds.len();
    // the power flag: one cell after the last part, a small ground and flag pair that ERC reads as the source
    let mut flag_text = String::new();
    if has_ground {
        let (x, y) = cell(stats_parts);
        let (fy, gy) = (y - 6.35, y);
        gnd_ref += 1;
        wires.push(wire(x, fy, x, gy, "stub|PWR_FLAG"));
        grounds.push(power_symbol(x, gy, "power:GND", "GND", &format!("#PWR{:02}", gnd_ref), &root_uuid, stem, 0));
        flag_text = power_symbol(x, fy, "power:PWR_FLAG", "PWR_FLAG", "#FLG01", &root_uuid, stem, 0);
        stats.power_flags = 1;
        stats.ground_symbols += 1;
        stats.wires += 1;
    }
    for w in &wires {
        out.push_str(w);
    }
    for l in &labels {
        out.push_str(l);
    }
    for g in &grounds {
        out.push_str(g);
    }
    out.push_str(&flag_text);
    // our nets with at least one exported pin
    let used: BTreeSet<usize> = shown_parts.iter().flat_map(|p| p.nets.iter().copied()).collect();
    stats.nets = used.len();
    out.push_str("\t(sheet_instances\n\t\t(path \"/\"\n\t\t\t(page \"1\")\n\t\t)\n\t)\n");
    out.push_str("\t(embedded_fonts no)\n");
    out.push_str(")\n");
    let pro = project_json(stem, &root_uuid);
    let mut net_names = vec![String::new(); c.nets.len()];
    for n in &c.nets {
        if n.id < net_names.len() {
            net_names[n.id] = n.name.clone();
        }
    }
    Exported { sch: out, pro, stats, skipped, net_names, references, parts: shown_parts }
}

/// One exported part before it is written.
struct Row {
    id: String,
    reference: String,
    value: String,
    footprint: String,
    def: SymbolDef,
    mapped: bool,
    nets: Vec<usize>,
}

/// The part types that are not drawn: they are not components on a board.
fn not_drawn(kind: &str) -> Option<&'static str> {
    match kind {
        "gnd" => Some("a ground symbol: its net is drawn with ground symbols and labels"),
        "label" => Some("a net label placed as a part"),
        "probe" => Some("an ideal meter, not a fitted part"),
        "net_tie" => Some("a drawing aid that joins nets; the nets are drawn by their labels"),
        _ => None,
    }
}

/// The part's value for the `Value` field: the BOM value with its unit, else the part number or model the part
/// carries, else its type (`gate (and2)`). Never empty: KiCad wants a value on every symbol.
fn value_text(p: &Part) -> String {
    let v = crate::bom::value_of(&p.kind, p.variant.as_deref().unwrap_or(""), &p.p);
    if !v.trim().is_empty() {
        return v.trim().to_string();
    }
    for key in ["mpn", "partNumber", "part_number", "model", "title"] {
        if let Some(s) = p.p.get(key).and_then(|x| x.as_str()) {
            let s = s.trim();
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    match p.variant.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => format!("{} ({v})", p.kind),
        None => p.kind.clone(),
    }
}

/// A designator as a KiCad reference: letters, digits and `_`; a leading letter; a trailing digit (KiCad treats a
/// reference without one as unannotated); unique in the sheet.
fn reference_of(id: &str, used: &mut BTreeSet<String>) -> String {
    let mut s: String = id.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).collect();
    s = s.trim_matches('_').to_string();
    if s.is_empty() {
        s = "X".into();
    }
    if !s.starts_with(|c: char| c.is_ascii_alphabetic()) {
        s = format!("X{s}");
    }
    // KiCad warns that a reference without a trailing number is not annotated (`RIN`, `RF`, `S1_GA`); keep the
    // designator recognizable and annotated by appending 1, as KiCad's own annotator would.
    if !s.ends_with(|c: char| c.is_ascii_digit()) {
        s.push('1');
    }
    let mut cand = s.clone();
    let mut n = 1u32;
    while used.contains(&cand) {
        n += 1;
        cand = format!("{s}_{n}");
    }
    used.insert(cand.clone());
    cand
}

// ---------------------------------------------------------------------------------------------------------------
// Symbols
// ---------------------------------------------------------------------------------------------------------------

/// A pin of an embedded symbol in the symbol's own (library) coordinates: y grows up, the point is the connection
/// point, and `angle` points from it toward the body (KiCad's convention).
#[derive(Clone, Debug)]
struct SymPin {
    number: String,
    name: String,
    x: f64,
    y: f64,
    angle: i32,
    length: f64,
    etype: &'static str,
}

impl SymPin {
    fn new(number: &str, name: &str, x: f64, y: f64, angle: i32, length: f64) -> Self {
        SymPin { number: number.into(), name: name.into(), x, y, angle, length, etype: "passive" }
    }
    fn power(number: &str, x: f64, y: f64, angle: i32, etype: &'static str) -> Self {
        SymPin { number: number.into(), name: String::new(), x, y, angle, length: 0.0, etype }
    }
}

/// A drawing primitive in library coordinates.
#[derive(Clone, Debug)]
enum Prim {
    Rect(f64, f64, f64, f64),
    Line(Vec<(f64, f64)>),
    Circle(f64, f64, f64),
}

/// One symbol this file embeds in `lib_symbols`.
#[derive(Clone, Debug)]
struct SymbolDef {
    lib_id: String,
    /// The name part after the library nickname; KiCad names the unit drawings `<base>_0_1` and `<base>_1_1`.
    base: String,
    ref_prefix: String,
    value: String,
    description: String,
    pins: Vec<SymPin>,
    prims: Vec<Prim>,
    hide_names: bool,
    hide_numbers: bool,
    name_offset: f64,
    /// `power` symbols join a net by their value; `#PWR` / `#FLG` references.
    power: bool,
}

impl SymbolDef {
    fn base_of(lib_id: &str) -> String {
        lib_id.rsplit(':').next().unwrap_or(lib_id).to_string()
    }
    /// The symbol's drawing box in library coordinates: (min x, min y, max x, max y).
    fn bbox(&self) -> (f64, f64, f64, f64) {
        let mut b = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let mut first = true;
        let add = |x: f64, y: f64, b: &mut (f64, f64, f64, f64), first: &mut bool| {
            if *first {
                *b = (x, y, x, y);
                *first = false;
            } else {
                b.0 = b.0.min(x);
                b.1 = b.1.min(y);
                b.2 = b.2.max(x);
                b.3 = b.3.max(y);
            }
        };
        for p in &self.pins {
            add(p.x, p.y, &mut b, &mut first);
        }
        for pr in &self.prims {
            match pr {
                Prim::Rect(x1, y1, x2, y2) => {
                    add(*x1, *y1, &mut b, &mut first);
                    add(*x2, *y2, &mut b, &mut first);
                }
                Prim::Line(pts) => {
                    for &(x, y) in pts {
                        add(x, y, &mut b, &mut first);
                    }
                }
                Prim::Circle(x, y, r) => {
                    add(x - r, y - r, &mut b, &mut first);
                    add(x + r, y + r, &mut b, &mut first);
                }
            }
        }
        b
    }
}

/// A pin of a KiCad standard library symbol, as the installed libraries define it (`C:\Program Files\KiCad\10.0\
/// share\kicad\symbols`, read once here as data: the numbers and positions a footprint and the netlist agree on).
struct StdPin {
    num: u8,
    name: &'static str,
    x: f64,
    y: f64,
    angle: i32,
    len: f64,
    etype: &'static str,
}

struct StdSym {
    lib: &'static str,
    ref_prefix: &'static str,
    description: &'static str,
    offset: f64,
    hide_names: bool,
    hide_numbers: bool,
    pins: &'static [StdPin],
}

const fn sp(num: u8, name: &'static str, x: f64, y: f64, angle: i32, len: f64) -> StdPin {
    StdPin { num, name, x, y, angle, len, etype: "passive" }
}

/// The standard library symbols the export maps part types to, with their own pin numbers and positions.
const STD: &[StdSym] = &[
    StdSym { lib: "Device:R", ref_prefix: "R", description: "Resistor", offset: 0.0, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 3.81, 270, 1.27), sp(2, "", 0.0, -3.81, 90, 1.27)] },
    StdSym { lib: "Device:C", ref_prefix: "C", description: "Unpolarized capacitor", offset: 0.254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 3.81, 270, 2.794), sp(2, "", 0.0, -3.81, 90, 2.794)] },
    StdSym { lib: "Device:L", ref_prefix: "L", description: "Inductor", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", 0.0, 3.81, 270, 1.27), sp(2, "2", 0.0, -3.81, 90, 1.27)] },
    StdSym { lib: "Device:Fuse", ref_prefix: "F", description: "Fuse", offset: 0.0, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 3.81, 270, 1.27), sp(2, "", 0.0, -3.81, 90, 1.27)] },
    StdSym { lib: "Device:Battery", ref_prefix: "BT", description: "Battery", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "+", 0.0, 5.08, 270, 2.54), sp(2, "-", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Device:D", ref_prefix: "D", description: "Diode", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "K", -3.81, 0.0, 0, 2.54), sp(2, "A", 3.81, 0.0, 180, 2.54)] },
    StdSym { lib: "Device:D_Schottky", ref_prefix: "D", description: "Schottky diode", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "K", -3.81, 0.0, 0, 2.54), sp(2, "A", 3.81, 0.0, 180, 2.54)] },
    StdSym { lib: "Device:D_Zener", ref_prefix: "D", description: "Zener diode", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "K", -3.81, 0.0, 0, 2.54), sp(2, "A", 3.81, 0.0, 180, 2.54)] },
    StdSym { lib: "Device:LED", ref_prefix: "D", description: "Light emitting diode", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "K", -3.81, 0.0, 0, 2.54), sp(2, "A", 3.81, 0.0, 180, 2.54)] },
    StdSym { lib: "Device:Crystal", ref_prefix: "Y", description: "Two pin crystal", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", -3.81, 0.0, 0, 1.27), sp(2, "2", 3.81, 0.0, 180, 1.27)] },
    StdSym { lib: "Device:Speaker", ref_prefix: "LS", description: "Speaker", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", -5.08, 0.0, 0, 2.54), sp(2, "2", -5.08, -2.54, 0, 2.54)] },
    StdSym { lib: "Device:Lamp", ref_prefix: "LA", description: "Lamp", offset: 0.0254, hide_names: true, hide_numbers: true, pins: &[sp(1, "-", 0.0, -5.08, 90, 2.54), sp(2, "+", 0.0, 5.08, 270, 2.54)] },
    StdSym { lib: "Device:Thermistor_NTC", ref_prefix: "TH", description: "Temperature dependent resistor, NTC", offset: 0.0, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 3.81, 270, 1.27), sp(2, "", 0.0, -3.81, 90, 1.27)] },
    StdSym { lib: "Device:R_Potentiometer", ref_prefix: "RV", description: "Potentiometer", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", 0.0, 3.81, 270, 1.27), sp(2, "2", 3.81, 0.0, 180, 1.27), sp(3, "3", 0.0, -3.81, 90, 1.27)] },
    StdSym { lib: "Device:Transformer_1P_1S", ref_prefix: "T", description: "Transformer, single primary, single secondary", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "AA", -10.16, 5.08, 0, 7.62), sp(2, "AB", -10.16, -5.08, 0, 7.62), sp(3, "SA", 10.16, -5.08, 180, 7.62), sp(4, "SB", 10.16, 5.08, 180, 7.62)] },
    StdSym { lib: "Transistor_BJT:Q_NPN_BEC", ref_prefix: "Q", description: "NPN transistor, base, emitter, collector", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "B", -5.08, 0.0, 0, 2.54), sp(2, "E", 2.54, -5.08, 90, 2.54), sp(3, "C", 2.54, 5.08, 270, 2.54)] },
    StdSym { lib: "Transistor_BJT:Q_PNP_BEC", ref_prefix: "Q", description: "PNP transistor, base, emitter, collector", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "B", -5.08, 0.0, 0, 2.54), sp(2, "E", 2.54, -5.08, 90, 2.54), sp(3, "C", 2.54, 5.08, 270, 2.54)] },
    StdSym { lib: "Transistor_FET:Q_NMOS_GDS", ref_prefix: "Q", description: "N-MOSFET, gate, drain, source", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "G", -5.08, 0.0, 0, 2.54), sp(2, "D", 2.54, 5.08, 270, 2.54), sp(3, "S", 2.54, -5.08, 90, 2.54)] },
    StdSym { lib: "Transistor_FET:Q_PMOS_GDS", ref_prefix: "Q", description: "P-MOSFET, gate, drain, source", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "G", -5.08, 0.0, 0, 2.54), sp(2, "D", 2.54, 5.08, 270, 2.54), sp(3, "S", 2.54, -5.08, 90, 2.54)] },
    StdSym { lib: "Switch:SW_SPST", ref_prefix: "SW", description: "Single pole, single throw switch", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "A", -5.08, 0.0, 0, 2.54), sp(2, "B", 5.08, 0.0, 180, 2.54)] },
    StdSym { lib: "Switch:SW_Push", ref_prefix: "SW", description: "Push button switch, generic", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", -5.08, 0.0, 0, 2.54), sp(2, "2", 5.08, 0.0, 180, 2.54)] },
    StdSym { lib: "Connector:TestPoint", ref_prefix: "TP", description: "Test point", offset: 0.762, hide_names: true, hide_numbers: true, pins: &[sp(1, "1", 0.0, 0.0, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:VDC", ref_prefix: "V", description: "DC voltage source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:VSIN", ref_prefix: "V", description: "Sinusoidal voltage source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:VPULSE", ref_prefix: "V", description: "Pulse voltage source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:VPWL", ref_prefix: "V", description: "Piecewise linear voltage source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:IDC", ref_prefix: "I", description: "DC current source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:ISIN", ref_prefix: "I", description: "Sinusoidal current source", offset: 0.0254, hide_names: false, hide_numbers: true, pins: &[sp(1, "", 0.0, 5.08, 270, 2.54), sp(2, "", 0.0, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:ESOURCE", ref_prefix: "E", description: "Voltage controlled voltage source", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "N+", 0.0, 5.08, 270, 2.54), sp(2, "N-", 0.0, -5.08, 90, 2.54), sp(3, "C+", -5.08, 5.08, 270, 2.54), sp(4, "C-", -5.08, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:GSOURCE", ref_prefix: "G", description: "Voltage controlled current source", offset: 1.016, hide_names: true, hide_numbers: true, pins: &[sp(1, "N+", 0.0, 5.08, 270, 2.54), sp(2, "N-", 0.0, -5.08, 90, 2.54), sp(3, "C+", -5.08, 5.08, 270, 2.54), sp(4, "C-", -5.08, -5.08, 90, 2.54)] },
    StdSym { lib: "Simulation_SPICE:TLINE", ref_prefix: "T", description: "Transmission line", offset: 0.0, hide_names: true, hide_numbers: true, pins: &[sp(1, "", -7.62, 0.0, 0, 2.54), sp(2, "", -5.08, -2.54, 90, 1.27), sp(3, "", 7.62, 0.0, 180, 2.54), sp(4, "", 5.08, -2.54, 90, 1.27)] },
];

/// A part type and pin count that maps to a standard symbol: `map[i]` is the KiCad pin number of our pin `i`.
struct MapEntry {
    kind: &'static str,
    variant: Option<&'static str>,
    pins: usize,
    lib: &'static str,
    map: &'static [u8],
}

const MAP: &[MapEntry] = &[
    MapEntry { kind: "res", variant: None, pins: 2, lib: "Device:R", map: &[1, 2] },
    MapEntry { kind: "cap", variant: None, pins: 2, lib: "Device:C", map: &[1, 2] },
    MapEntry { kind: "ind", variant: None, pins: 2, lib: "Device:L", map: &[1, 2] },
    MapEntry { kind: "fuse", variant: None, pins: 2, lib: "Device:Fuse", map: &[1, 2] },
    MapEntry { kind: "battery", variant: None, pins: 2, lib: "Device:Battery", map: &[1, 2] },
    MapEntry { kind: "pot", variant: None, pins: 3, lib: "Device:R_Potentiometer", map: &[1, 3, 2] },
    MapEntry { kind: "diode", variant: None, pins: 2, lib: "Device:D", map: &[2, 1] },
    MapEntry { kind: "diode", variant: Some("rectifier"), pins: 2, lib: "Device:D", map: &[2, 1] },
    MapEntry { kind: "diode", variant: Some("signal"), pins: 2, lib: "Device:D", map: &[2, 1] },
    MapEntry { kind: "diode", variant: Some("schottky"), pins: 2, lib: "Device:D_Schottky", map: &[2, 1] },
    MapEntry { kind: "diode", variant: Some("zener"), pins: 2, lib: "Device:D_Zener", map: &[2, 1] },
    MapEntry { kind: "led", variant: None, pins: 2, lib: "Device:LED", map: &[2, 1] },
    MapEntry { kind: "xtal", variant: None, pins: 2, lib: "Device:Crystal", map: &[1, 2] },
    MapEntry { kind: "speaker", variant: None, pins: 2, lib: "Device:Speaker", map: &[1, 2] },
    MapEntry { kind: "lamp", variant: None, pins: 2, lib: "Device:Lamp", map: &[1, 2] },
    MapEntry { kind: "ntc", variant: None, pins: 2, lib: "Device:Thermistor_NTC", map: &[1, 2] },
    MapEntry { kind: "xfmr", variant: None, pins: 4, lib: "Device:Transformer_1P_1S", map: &[1, 2, 3, 4] },
    MapEntry { kind: "npn", variant: None, pins: 3, lib: "Transistor_BJT:Q_NPN_BEC", map: &[3, 1, 2] },
    MapEntry { kind: "pnp", variant: None, pins: 3, lib: "Transistor_BJT:Q_PNP_BEC", map: &[3, 1, 2] },
    MapEntry { kind: "nmos", variant: None, pins: 3, lib: "Transistor_FET:Q_NMOS_GDS", map: &[2, 1, 3] },
    MapEntry { kind: "pmos", variant: None, pins: 3, lib: "Transistor_FET:Q_PMOS_GDS", map: &[2, 1, 3] },
    MapEntry { kind: "sw", variant: None, pins: 2, lib: "Switch:SW_SPST", map: &[1, 2] },
    MapEntry { kind: "sw", variant: Some("spst"), pins: 2, lib: "Switch:SW_SPST", map: &[1, 2] },
    MapEntry { kind: "sw", variant: Some("toggle"), pins: 2, lib: "Switch:SW_SPST", map: &[1, 2] },
    MapEntry { kind: "sw", variant: Some("slide"), pins: 2, lib: "Switch:SW_SPST", map: &[1, 2] },
    MapEntry { kind: "sw", variant: Some("push_no"), pins: 2, lib: "Switch:SW_Push", map: &[1, 2] },
    MapEntry { kind: "sw", variant: Some("push_nc"), pins: 2, lib: "Switch:SW_Push", map: &[1, 2] },
    MapEntry { kind: "switch", variant: None, pins: 2, lib: "Switch:SW_SPST", map: &[1, 2] },
    MapEntry { kind: "tp", variant: None, pins: 1, lib: "Connector:TestPoint", map: &[1] },
    MapEntry { kind: "tline", variant: None, pins: 4, lib: "Simulation_SPICE:TLINE", map: &[1, 2, 3, 4] },
    MapEntry { kind: "vdc", variant: None, pins: 2, lib: "Simulation_SPICE:VDC", map: &[1, 2] },
    MapEntry { kind: "vsin", variant: None, pins: 2, lib: "Simulation_SPICE:VSIN", map: &[1, 2] },
    MapEntry { kind: "vpulse", variant: None, pins: 2, lib: "Simulation_SPICE:VPULSE", map: &[1, 2] },
    MapEntry { kind: "vpwl", variant: None, pins: 2, lib: "Simulation_SPICE:VPWL", map: &[1, 2] },
    MapEntry { kind: "idc", variant: None, pins: 2, lib: "Simulation_SPICE:IDC", map: &[1, 2] },
    MapEntry { kind: "isin", variant: None, pins: 2, lib: "Simulation_SPICE:ISIN", map: &[1, 2] },
    MapEntry { kind: "vcvs", variant: None, pins: 4, lib: "Simulation_SPICE:ESOURCE", map: &[1, 2, 3, 4] },
    MapEntry { kind: "vccs", variant: None, pins: 4, lib: "Simulation_SPICE:GSOURCE", map: &[1, 2, 3, 4] },
];

/// The standard symbol a part maps to, if its type and pin count have a mapping. A variant without an entry of its
/// own uses the kind's plain entry (a Darlington NPN is still drawn as a BJT, a `cap` variant as a capacitor),
/// except a diode: its TVS and varactor variants are not the plain diode symbol's topology.
fn mapped(p: &Part) -> Option<(&'static StdSym, &'static [u8])> {
    let variant = p.variant.as_deref().map(str::trim).unwrap_or("");
    let exact = MAP
        .iter()
        .find(|m| m.kind == p.kind && m.pins == p.pins.len() && m.variant.map(str::trim).unwrap_or("").eq_ignore_ascii_case(variant));
    let entry = exact.or_else(|| {
        if variant.is_empty() || p.kind == "diode" {
            return None;
        }
        MAP.iter().find(|m| m.kind == p.kind && m.pins == p.pins.len() && m.variant.is_none())
    })?;
    STD.iter().find(|s| s.lib == entry.lib).map(|s| (s, entry.map))
}

/// The symbol of one part: the standard one when the type maps, else a generated rectangle symbol. Generated
/// symbols are shared by parts of one type, variant and pin names; a name already used for another pin set gets a
/// `_2`, `_3` suffix.
fn symbol_for(p: &Part, made: &mut BTreeMap<String, SymbolDef>) -> (SymbolDef, bool) {
    if let Some((std, map)) = mapped(p) {
        let mut pins = Vec::with_capacity(map.len());
        for &n in map {
            let sp = std.pins.iter().find(|q| q.num == n).expect("the mapping names a pin the standard symbol has");
            pins.push(SymPin { number: n.to_string(), name: sp.name.into(), x: sp.x, y: sp.y, angle: sp.angle, length: sp.len, etype: sp.etype });
        }
        if let Some(def) = made.get(std.lib) {
            return (def.clone(), true);
        }
        let def = SymbolDef {
            lib_id: std.lib.to_string(),
            base: SymbolDef::base_of(std.lib),
            ref_prefix: std.ref_prefix.into(),
            value: std.ref_prefix.into(),
            description: std.description.into(),
            pins,
            prims: std_prims(std.lib),
            hide_names: std.hide_names,
            hide_numbers: std.hide_numbers,
            name_offset: std.offset,
            power: false,
        };
        made.insert(std.lib.to_string(), def.clone());
        return (def, true);
    }
    let pin_list = generated_pins(p, p.pins.len());
    let key_pins: Vec<String> = pin_list.iter().map(|q| q.name.clone()).collect();
    let stem = sanitize_name(&format!("{}_{}pin", type_stem(p), p.pins.len()));
    let mut lib_id = format!("BetterSPICE:{stem}");
    let mut n = 1u32;
    loop {
        match made.get(&lib_id) {
            Some(def) if def.pins.iter().map(|q| q.name.clone()).collect::<Vec<_>>() == key_pins => return (def.clone(), false),
            Some(_) => {
                n += 1;
                lib_id = format!("BetterSPICE:{stem}_{n}");
            }
            None => break,
        }
    }
    let def = SymbolDef {
        lib_id: lib_id.clone(),
        base: SymbolDef::base_of(&lib_id),
        ref_prefix: "U".into(),
        value: "U".into(),
        description: format!("{} in BetterSPICE", type_stem(p)),
        pins: pin_list,
        prims: vec![Prim::Rect(-12.7, -gen_body_h(p.pins.len()) / 2.0, 12.7, gen_body_h(p.pins.len()) / 2.0)],
        hide_names: false,
        hide_numbers: false,
        name_offset: 0.508,
        power: false,
    };
    made.insert(lib_id, def.clone());
    (def, false)
}

/// A part type and variant as one name for a generated symbol (`gate_and2`, `mcu`).
fn type_stem(p: &Part) -> String {
    match p.variant.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => format!("{}_{v}", p.kind),
        None => p.kind.clone(),
    }
}

fn sanitize_name(s: &str) -> String {
    let out: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' }).collect();
    let out = out.trim_matches('_').to_string();
    if out.is_empty() { "Part".into() } else { out }
}

/// Body height of a generated symbol: one 2.54 pin pitch per pin of the longer side, plus one.
fn gen_body_h(pins: usize) -> f64 {
    let side = pins.div_ceil(2).max(1);
    (side as f64 + 1.0) * 2.54
}

/// The pins of a generated symbol: one column on each side of a rectangle, numbered in the part's pin order. A part
/// with no pin (a fiducial's anchor, a mounting hole) gets no pin at all.
fn generated_pins(p: &Part, count: usize) -> Vec<SymPin> {
    if count == 0 {
        return Vec::new();
    }
    let n = count;
    let h = gen_body_h(n);
    let left = n.div_ceil(2);
    let mut pins = Vec::with_capacity(n);
    for i in 0..n {
        let name = clean_pin_name(&bs_engine::params::pin_name_of(p, i));
        if i < left {
            let y = h / 2.0 - 1.27 - 2.54 * i as f64;
            pins.push(SymPin::new(&(i + 1).to_string(), &name, -15.24, y, 0, 2.54));
        } else {
            let k = i - left;
            let y = h / 2.0 - 1.27 - 2.54 * k as f64;
            pins.push(SymPin::new(&(i + 1).to_string(), &name, 15.24, y, 180, 2.54));
        }
    }
    pins
}

/// A pin name as KiCad takes it: one line, at most 40 characters, `~` for no name.
fn clean_pin_name(s: &str) -> String {
    let s: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let s = s.trim();
    if s.is_empty() {
        return "~".into();
    }
    let mut out: String = s.chars().take(40).collect();
    if s.chars().count() > 40 {
        out.push('~');
    }
    out
}

/// The drawing of a mapped standard symbol: simple bodies with the library symbol's own pins (a resistor is a
/// rectangle, a diode a triangle, a transistor a circle with its base bar and the emitter arrow).
fn std_prims(lib: &str) -> Vec<Prim> {
    let line = |p: &[(f64, f64)]| Prim::Line(p.to_vec());
    match lib {
        "Device:R" => vec![Prim::Rect(-1.016, -2.54, 1.016, 2.54)],
        "Device:C" => vec![line(&[(-2.032, 0.762), (2.032, 0.762)]), line(&[(-2.032, -0.762), (2.032, -0.762)])],
        "Device:L" => {
            // four half circles on the right side of the axis, from the top pin end to the bottom one
            let mut prims = Vec::new();
            for k in 0..4 {
                let center = 1.905 - 1.27 * k as f64;
                let mut pts = Vec::new();
                for step in 0..=8 {
                    let a = std::f64::consts::PI * step as f64 / 8.0;
                    pts.push((0.635 * a.sin(), center + 0.635 * a.cos()));
                }
                prims.push(Prim::Line(pts));
            }
            prims
        }
        "Device:Fuse" => vec![Prim::Rect(-1.016, -2.54, 1.016, 2.54), line(&[(0.0, -2.54), (0.0, 2.54)])],
        "Device:Battery" => vec![
            line(&[(-1.778, 1.27), (1.778, 1.27)]),
            line(&[(-0.889, 0.508), (0.889, 0.508)]),
            line(&[(-1.778, -0.508), (1.778, -0.508)]),
            line(&[(-0.889, -1.27), (0.889, -1.27)]),
        ],
        "Device:D" => vec![line(&[(-1.27, 1.27), (1.27, 0.0), (-1.27, -1.27), (-1.27, 1.27)]), line(&[(-1.27, 1.27), (-1.27, -1.27)])],
        "Device:D_Zener" => vec![
            line(&[(-1.27, 1.27), (1.27, 0.0), (-1.27, -1.27), (-1.27, 1.27)]),
            line(&[(-1.778, 1.778), (-1.27, 1.27), (-1.27, -1.27), (-0.762, -1.778)]),
        ],
        "Device:D_Schottky" => vec![
            line(&[(-1.27, 1.27), (1.27, 0.0), (-1.27, -1.27), (-1.27, 1.27)]),
            line(&[(-1.27, 1.27), (-1.27, -1.27)]),
            line(&[(-1.27, 1.27), (-0.762, 1.27), (-0.762, 0.762)]),
            line(&[(-1.27, -1.27), (-1.778, -1.27), (-1.778, -0.762)]),
        ],
        "Device:LED" => vec![
            line(&[(-1.27, 1.27), (1.27, 0.0), (-1.27, -1.27), (-1.27, 1.27)]),
            line(&[(-1.27, 1.27), (-1.27, -1.27)]),
            line(&[(0.254, 1.524), (1.524, 2.794)]),
            line(&[(1.016, 2.794), (1.524, 2.794), (1.524, 2.286)]),
            line(&[(1.016, 0.762), (2.286, 2.032)]),
            line(&[(1.778, 2.032), (2.286, 2.032), (2.286, 1.524)]),
        ],
        "Device:Crystal" => vec![line(&[(-2.54, 0.0), (-1.27, 0.0)]), line(&[(-1.27, -1.27), (-1.27, 1.27)]), Prim::Rect(-0.635, -1.905, 0.635, 1.905), line(&[(1.27, -1.27), (1.27, 1.27)]), line(&[(1.27, 0.0), (2.54, 0.0)])],
        "Device:Speaker" => vec![Prim::Rect(-2.54, -1.27, 0.0, 1.27), line(&[(0.0, 1.27), (2.54, 2.54), (2.54, -2.54), (0.0, -1.27)]), line(&[(-2.54, 0.0), (-2.54, -2.54)])],
        "Device:Lamp" => vec![
            Prim::Circle(0.0, 0.0, 2.54),
            line(&[(-1.795, 1.795), (1.795, -1.795)]),
            line(&[(-1.795, -1.795), (1.795, 1.795)]),
        ],
        "Device:Thermistor_NTC" => vec![Prim::Rect(-1.016, -2.54, 1.016, 2.54), line(&[(-1.778, -2.286), (1.778, 2.286)]), line(&[(-1.778, -2.286), (-0.762, -2.286)])],
        "Device:R_Potentiometer" => vec![Prim::Rect(-1.016, -2.54, 1.016, 2.54), line(&[(2.54, 0.0), (1.016, 0.0)]), line(&[(1.524, 0.381), (1.016, 0.0), (1.524, -0.381)])],
        "Device:Transformer_1P_1S" => {
            let mut prims = Vec::new();
            // primary winding bulging left, secondary bulging right, two core lines between them
            for (x, side) in [(-2.54, -1.0), (2.54, 1.0)] {
                for k in 0..4 {
                    let center = 3.81 - 2.54 * k as f64;
                    let mut pts = Vec::new();
                    for step in 0..=8 {
                        let a = std::f64::consts::PI * step as f64 / 8.0;
                        pts.push((x + side * 1.27 * a.sin(), center + 1.27 * a.cos()));
                    }
                    prims.push(Prim::Line(pts));
                }
            }
            prims.push(line(&[(-0.254, -5.08), (-0.254, 5.08)]));
            prims.push(line(&[(0.254, -5.08), (0.254, 5.08)]));
            prims
        }
        "Transistor_BJT:Q_NPN_BEC" | "Transistor_BJT:Q_PNP_BEC" => {
            let npn = lib.ends_with("Q_NPN_BEC");
            let mut prims = vec![
                line(&[(-2.54, 0.0), (0.635, 0.0)]),
                line(&[(0.635, 1.905), (0.635, -1.905)]),
                Prim::Circle(1.27, 0.0, 2.8194),
                line(&[(0.635, 0.635), (2.54, 2.54)]),
                line(&[(0.635, -0.635), (2.54, -2.54)]),
            ];
            // the emitter arrow: away from the base on an NPN, toward it on a PNP
            if npn {
                prims.push(line(&[(1.27, -1.778), (1.778, -1.27), (2.286, -2.286), (1.27, -1.778)]));
            } else {
                prims.push(line(&[(2.286, -2.286), (1.778, -2.794), (1.27, -1.778), (2.286, -2.286)]));
            }
            prims
        }
        "Transistor_FET:Q_NMOS_GDS" | "Transistor_FET:Q_PMOS_GDS" => vec![
            line(&[(-2.54, 0.0), (0.254, 0.0)]),
            line(&[(0.254, 1.905), (0.254, -1.905)]),
            line(&[(0.762, 2.286), (0.762, 1.27)]),
            line(&[(0.762, 0.508), (0.762, -0.508)]),
            line(&[(0.762, -1.27), (0.762, -2.286)]),
            line(&[(0.762, -1.778), (3.302, -1.778), (3.302, 1.778), (0.762, 1.778)]),
            line(&[(1.016, 0.0), (2.032, 0.381), (2.032, -0.381), (1.016, 0.0)]),
            Prim::Circle(1.651, 0.0, 2.794),
            line(&[(2.54, 2.54), (2.54, 1.778)]),
            line(&[(2.54, -2.54), (2.54, 0.0), (0.762, 0.0)]),
        ],
        "Switch:SW_SPST" => vec![line(&[(-2.54, 0.0), (-1.27, 0.0)]), Prim::Circle(-1.27, 0.0, 0.508), Prim::Circle(1.27, 0.0, 0.508), line(&[(1.27, 0.0), (2.54, 0.0)]), line(&[(-1.27, 0.254), (1.016, 1.016)])],
        "Switch:SW_Push" => vec![
            line(&[(-2.54, 0.0), (-1.27, 0.0)]),
            Prim::Circle(-1.27, 0.0, 0.508),
            Prim::Circle(1.27, 0.0, 0.508),
            line(&[(1.27, 0.0), (2.54, 0.0)]),
            line(&[(-1.524, 1.016), (1.524, 1.016)]),
            line(&[(0.0, 1.016), (0.0, 1.524)]),
        ],
        "Connector:TestPoint" => vec![Prim::Circle(0.0, 3.302, 0.762)],
        "Simulation_SPICE:TLINE" => vec![Prim::Rect(-5.08, -1.27, 5.08, 1.27)],
        "power:GND" => vec![line(&[(0.0, 0.0), (0.0, -1.27), (1.27, -1.27), (0.0, -2.54), (-1.27, -1.27), (0.0, -1.27)])],
        "power:PWR_FLAG" => vec![line(&[(0.0, 0.0), (0.0, 1.27), (-1.016, 1.905), (0.0, 2.54), (1.016, 1.905), (0.0, 1.27)])],
        _ => vec![Prim::Circle(0.0, 0.0, 2.54), line(&[(-0.762, 1.27), (0.762, 1.27)]), line(&[(0.0, 0.508), (0.0, 2.032)]), line(&[(-0.762, -1.27), (0.762, -1.27)])],
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Writing the file
// ---------------------------------------------------------------------------------------------------------------

fn mm(v: f64) -> String {
    let r = (v * 10000.0).round() / 10000.0;
    let mut s = format!("{r:.4}");
    while s.ends_with('0') {
        s.pop();
    }
    if s.ends_with('.') {
        s.pop();
    }
    if s == "-0" {
        s = "0".into();
    }
    s
}

/// A string as a KiCad S-expression string.
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            c => out.push(c),
        }
    }
    out
}

/// A UUID that is stable across runs (from the seed) and different for different seeds: two 64-bit FNV-1a hashes
/// with different offsets, formatted as a version 4 UUID.
fn uuid4(seed: &str) -> String {
    let fnv = |seed_bytes: &[u8], mut h: u64| -> u64 {
        for &b in seed_bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        h
    };
    let a = fnv(seed.as_bytes(), 0xcbf2_9ce4_8422_2325);
    let b = fnv(seed.as_bytes(), a ^ 0x9e37_79b9_7f4a_7c15);
    let hi = (a & 0xffff_ffff_ffff_0fff) | 0x4000;
    let lo = (b & 0x3fff_ffff_ffff_ffff) | 0x8000_0000_0000_0000;
    format!("{:08x}-{:04x}-{:04x}-{:04x}-{:012x}", (hi >> 32) as u32, ((hi >> 16) & 0xffff) as u16, (hi & 0xffff) as u16, (lo >> 48) as u16, lo & 0xffff_ffff_ffff)
}

/// The direction away from a pin's body on the schematic (x right, y down), from its library angle.
fn outward(angle: i32) -> (f64, f64) {
    match (angle + 180).rem_euclid(360) {
        0 => (1.0, 0.0),
        90 => (0.0, -1.0),
        180 => (-1.0, 0.0),
        _ => (0.0, 1.0),
    }
}

/// Rotation that puts a power symbol's drawing away from its pin in direction (dx, dy): the GND drawing points
/// down at 0, so a stub to the left needs 270, to the right 90 and up 180.
fn gnd_rotation(dx: f64, dy: f64) -> i32 {
    if dx > 0.5 {
        90
    } else if dx < -0.5 {
        270
    } else if dy < -0.5 {
        180
    } else {
        0
    }
}

/// Where the cells go: the paper, its column count, and the centre y of every row.
struct Layout {
    paper: &'static str,
    cols: usize,
    row_y: Vec<f64>,
}

/// The landscape KiCad papers the layout may use, smallest first.
const PAPERS: [(&str, f64, f64); 5] = [("A4", 297.0, 210.0), ("A3", 420.0, 297.0), ("A2", 594.0, 420.0), ("A1", 841.0, 594.0), ("A0", 1189.0, 841.0)];

/// A part's cell height: the fixed cell, or its symbol's drawing plus room for the reference above and the value
/// below, whichever is taller.
fn cell_height(def: &SymbolDef) -> f64 {
    let (_, min_y, _, max_y) = def.bbox();
    (max_y - min_y + SYMBOL_PAD).max(CELL_H)
}

/// The column count, the centre y of every row and the total row height on a `page_w` wide sheet: each row is at
/// least [`CELL_H`] tall and grows to its tallest cell.
fn rows_on(page_w: f64, heights: &[f64]) -> (usize, Vec<f64>, f64) {
    let cols = (((page_w - 2.0 * MARGIN) / CELL_W).floor() as usize).max(1);
    let rows = heights.len().div_ceil(cols).max(1);
    let mut row_h = vec![CELL_H; rows];
    for (i, height) in heights.iter().enumerate() {
        row_h[i / cols] = row_h[i / cols].max(*height);
    }
    let total: f64 = row_h.iter().sum();
    let mut row_y = Vec::with_capacity(rows);
    let mut y = MARGIN;
    for rh in row_h {
        row_y.push(y + rh / 2.0);
        y += rh;
    }
    (cols, row_y, total)
}

/// The smallest paper that holds `heights` (one per cell, in reading order): its width must hold the columns and its
/// height every row at its tallest cell. A circuit too large for A0 keeps A0; its rows then run past the page.
fn layout(heights: &[f64]) -> Layout {
    for (paper, w, h) in PAPERS {
        let (cols, row_y, total) = rows_on(w, heights);
        if 2.0 * MARGIN + total <= h {
            return Layout { paper, cols, row_y };
        }
    }
    let (paper, w, _h) = PAPERS[4];
    let (cols, row_y, _total) = rows_on(w, heights);
    Layout { paper, cols, row_y }
}

fn write_property(out: &mut String, depth: usize, name: &str, value: &str, x: f64, y: f64, angle: i32, justify: Option<&str>, hide: bool) {
    let pad = "\t".repeat(depth);
    let _ = writeln!(out, "{pad}(property \"{}\" \"{}\"", esc(name), esc(value));
    let _ = writeln!(out, "{pad}\t(at {} {} {angle})", mm(x), mm(y));
    let _ = writeln!(out, "{pad}\t(effects");
    let _ = writeln!(out, "{pad}\t\t(font");
    let _ = writeln!(out, "{pad}\t\t\t(size {} {})", mm(FONT), mm(FONT));
    let _ = writeln!(out, "{pad}\t\t)");
    if let Some(j) = justify {
        let _ = writeln!(out, "{pad}\t\t(justify {j})");
    }
    if hide {
        let _ = writeln!(out, "{pad}\t\t(hide yes)");
    }
    let _ = writeln!(out, "{pad}\t)");
    let _ = writeln!(out, "{pad})");
}

fn write_prim(out: &mut String, depth: usize, prim: &Prim) {
    let pad = "\t".repeat(depth);
    match prim {
        Prim::Rect(x1, y1, x2, y2) => {
            let _ = writeln!(out, "{pad}(rectangle");
            let _ = writeln!(out, "{pad}\t(start {} {})", mm(*x1), mm(*y1));
            let _ = writeln!(out, "{pad}\t(end {} {})", mm(*x2), mm(*y2));
            let _ = writeln!(out, "{pad}\t(stroke (width 0.254) (type default))");
            let _ = writeln!(out, "{pad}\t(fill (type none))");
            let _ = writeln!(out, "{pad})");
        }
        Prim::Line(pts) => {
            let _ = writeln!(out, "{pad}(polyline");
            let _ = writeln!(out, "{pad}\t(pts");
            let mut line = format!("{pad}\t\t");
            for (x, y) in pts {
                line.push_str(&format!("(xy {} {}) ", mm(*x), mm(*y)));
            }
            let _ = writeln!(out, "{}", line.trim_end());
            let _ = writeln!(out, "{pad}\t)");
            let _ = writeln!(out, "{pad}\t(stroke (width 0.254) (type default))");
            let _ = writeln!(out, "{pad}\t(fill (type none))");
            let _ = writeln!(out, "{pad})");
        }
        Prim::Circle(x, y, r) => {
            let _ = writeln!(out, "{pad}(circle");
            let _ = writeln!(out, "{pad}\t(center {} {})", mm(*x), mm(*y));
            let _ = writeln!(out, "{pad}\t(radius {})", mm(*r));
            let _ = writeln!(out, "{pad}\t(stroke (width 0.254) (type default))");
            let _ = writeln!(out, "{pad}\t(fill (type none))");
            let _ = writeln!(out, "{pad})");
        }
    }
}

fn write_pin(out: &mut String, depth: usize, p: &SymPin) {
    let pad = "\t".repeat(depth);
    let _ = writeln!(out, "{pad}(pin {} line", p.etype);
    let _ = writeln!(out, "{pad}\t(at {} {} {})", mm(p.x), mm(p.y), p.angle);
    let _ = writeln!(out, "{pad}\t(length {})", mm(p.length));
    let _ = writeln!(out, "{pad}\t(name \"{}\"", esc(&p.name));
    let _ = writeln!(out, "{pad}\t\t(effects (font (size {} {})))", mm(FONT), mm(FONT));
    let _ = writeln!(out, "{pad}\t)");
    let _ = writeln!(out, "{pad}\t(number \"{}\"", esc(&p.number));
    let _ = writeln!(out, "{pad}\t\t(effects (font (size {} {})))", mm(FONT), mm(FONT));
    let _ = writeln!(out, "{pad}\t)");
    let _ = writeln!(out, "{pad})");
}

fn write_lib_symbol(out: &mut String, d: &SymbolDef) {
    let _ = writeln!(out, "\t\t(symbol \"{}\"", esc(&d.lib_id));
    if d.power {
        // KiCad 9 writes the bare token; 10 writes `(power global)` and reads both
        let _ = writeln!(out, "\t\t\t(power)");
    }
    if d.hide_numbers {
        let _ = writeln!(out, "\t\t\t(pin_numbers");
        let _ = writeln!(out, "\t\t\t\t(hide yes)");
        let _ = writeln!(out, "\t\t\t)");
    }
    let _ = writeln!(out, "\t\t\t(pin_names");
    let _ = writeln!(out, "\t\t\t\t(offset {})", mm(d.name_offset));
    if d.hide_names {
        let _ = writeln!(out, "\t\t\t\t(hide yes)");
    }
    let _ = writeln!(out, "\t\t\t)");
    let _ = writeln!(out, "\t\t\t(exclude_from_sim no)");
    let _ = writeln!(out, "\t\t\t(in_bom yes)");
    let _ = writeln!(out, "\t\t\t(on_board yes)");
    write_property(out, 3, "Reference", &d.ref_prefix, 0.0, 0.0, 0, None, true);
    write_property(out, 3, "Value", &d.value, 2.54, 0.0, 0, Some("left"), false);
    write_property(out, 3, "Footprint", "", 0.0, 0.0, 0, None, true);
    write_property(out, 3, "Datasheet", "", 0.0, 0.0, 0, None, true);
    write_property(out, 3, "Description", &d.description, 0.0, 0.0, 0, None, true);
    if !d.prims.is_empty() {
        let _ = writeln!(out, "\t\t\t(symbol \"{}_0_1\"", esc(&d.base));
        for p in &d.prims {
            write_prim(out, 4, p);
        }
        let _ = writeln!(out, "\t\t\t)");
    }
    if !d.pins.is_empty() {
        let _ = writeln!(out, "\t\t\t(symbol \"{}_1_1\"", esc(&d.base));
        for p in &d.pins {
            write_pin(out, 4, p);
        }
        let _ = writeln!(out, "\t\t\t)");
    }
    let _ = writeln!(out, "\t\t\t(embedded_fonts no)");
    let _ = writeln!(out, "\t\t)");
}

/// The footprint + package text a part carries in its own parameters (the part library is not read, so an export
/// never depends on which parts are installed).
fn footprint_of(p: &bs_engine::Part) -> String {
    for key in ["footprint", "package", "footprint_name", "package_name"] {
        if let Some(s) = p.p.get(key).and_then(|v| v.as_str()) {
            let s = s.trim();
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    String::new()
}

fn write_placed(out: &mut String, r: &Row, x: f64, y: f64, root_uuid: &str, stem: &str) {
    let (min_x, min_y, _max_x, max_y) = r.def.bbox();
    let _ = writeln!(out, "\t(symbol");
    let _ = writeln!(out, "\t\t(lib_id \"{}\")", esc(&r.def.lib_id));
    let _ = writeln!(out, "\t\t(at {} {} 0)", mm(x), mm(y));
    let _ = writeln!(out, "\t\t(unit 1)");
    let _ = writeln!(out, "\t\t(exclude_from_sim no)");
    let _ = writeln!(out, "\t\t(in_bom yes)");
    let _ = writeln!(out, "\t\t(on_board yes)");
    let _ = writeln!(out, "\t\t(dnp no)");
    let _ = writeln!(out, "\t\t(uuid \"{}\")", uuid4(&format!("sym|{}", r.reference)));
    // The reference above the drawing, the value below it.
    let ref_x = x + min_x;
    let ref_y = y - max_y - 2.54;
    let val_y = y - min_y + 2.54;
    write_property(out, 2, "Reference", &r.reference, ref_x, ref_y, 0, Some("left"), false);
    write_property(out, 2, "Value", &r.value, ref_x, val_y, 0, Some("left"), false);
    // A footprint field is only useful when it names a KiCad footprint library entry (`Lib:Name`); a bare package
    // name ("0603") would make ERC warn about a footprint library that is not configured, so it goes to its own
    // field instead.
    if r.footprint.contains(':') {
        write_property(out, 2, "Footprint", &r.footprint, x, y, 0, None, true);
    } else {
        write_property(out, 2, "Footprint", "", x, y, 0, None, true);
        if !r.footprint.is_empty() {
            write_property(out, 2, "Package", &r.footprint, x, y, 0, None, true);
        }
    }
    write_property(out, 2, "Datasheet", "", x, y, 0, None, true);
    write_property(out, 2, "Description", &r.def.description, x, y, 0, None, true);
    for p in &r.def.pins {
        let _ = writeln!(out, "\t\t(pin \"{}\"", esc(&p.number));
        let _ = writeln!(out, "\t\t\t(uuid \"{}\")", uuid4(&format!("pin|{}|{}", r.reference, p.number)));
        let _ = writeln!(out, "\t\t)");
    }
    let _ = writeln!(out, "\t\t(instances");
    let _ = writeln!(out, "\t\t\t(project \"{}\"", esc(stem));
    let _ = writeln!(out, "\t\t\t\t(path \"/{root_uuid}\"");
    let _ = writeln!(out, "\t\t\t\t\t(reference \"{}\")", esc(&r.reference));
    let _ = writeln!(out, "\t\t\t\t\t(unit 1)");
    let _ = writeln!(out, "\t\t\t\t)");
    let _ = writeln!(out, "\t\t\t)");
    let _ = writeln!(out, "\t\t)");
    let _ = writeln!(out, "\t)");
}

fn wire(x1: f64, y1: f64, x2: f64, y2: f64, key: &str) -> String {
    let mut out = String::new();
    let _ = writeln!(out, "\t(wire");
    let _ = writeln!(out, "\t\t(pts");
    let _ = writeln!(out, "\t\t\t(xy {} {}) (xy {} {})", mm(x1), mm(y1), mm(x2), mm(y2));
    let _ = writeln!(out, "\t\t)");
    let _ = writeln!(out, "\t\t(stroke (width 0) (type solid))");
    let _ = writeln!(out, "\t\t(uuid \"{}\")", uuid4(key));
    let _ = writeln!(out, "\t)");
    out
}

fn label(name: &str, x: f64, y: f64, dx: f64, _dy: f64, key: &str) -> String {
    let (angle, justify) = if dx < -0.5 { (180, "right bottom") } else { (0, "left bottom") };
    let mut out = String::new();
    let _ = writeln!(out, "\t(label \"{}\"", esc(name));
    let _ = writeln!(out, "\t\t(at {} {} {})", mm(x), mm(y), angle);
    let _ = writeln!(out, "\t\t(effects");
    let _ = writeln!(out, "\t\t\t(font");
    let _ = writeln!(out, "\t\t\t\t(size {} {})", mm(FONT), mm(FONT));
    let _ = writeln!(out, "\t\t\t)");
    let _ = writeln!(out, "\t\t\t(justify {justify})");
    let _ = writeln!(out, "\t\t)");
    let _ = writeln!(out, "\t\t(uuid \"{}\")", uuid4(key));
    let _ = writeln!(out, "\t)");
    out
}

/// A power symbol instance (`power:GND`, `power:PWR_FLAG`): its pin lands on the net by its value.
fn power_symbol(x: f64, y: f64, lib_id: &str, value: &str, reference: &str, root_uuid: &str, stem: &str, rotation: i32) -> String {
    let def = power_def(lib_id);
    let mut out = String::new();
    let _ = writeln!(out, "\t(symbol");
    let _ = writeln!(out, "\t\t(lib_id \"{}\")", esc(lib_id));
    let _ = writeln!(out, "\t\t(at {} {} {})", mm(x), mm(y), rotation);
    let _ = writeln!(out, "\t\t(unit 1)");
    let _ = writeln!(out, "\t\t(exclude_from_sim no)");
    let _ = writeln!(out, "\t\t(in_bom yes)");
    let _ = writeln!(out, "\t\t(on_board yes)");
    let _ = writeln!(out, "\t\t(dnp no)");
    let _ = writeln!(out, "\t\t(uuid \"{}\")", uuid4(&format!("pwr|{reference}")));
    let dy = if value == "GND" { -3.81 } else { 2.54 };
    write_property(&mut out, 2, "Reference", reference, x, y + dy, 0, None, true);
    write_property(&mut out, 2, "Value", value, x, y + dy, 0, None, false);
    write_property(&mut out, 2, "Footprint", "", x, y, 0, None, true);
    write_property(&mut out, 2, "Datasheet", "", x, y, 0, None, true);
    write_property(&mut out, 2, "Description", &def.description, x, y, 0, None, true);
    for pin in &def.pins {
        let _ = writeln!(out, "\t\t(pin \"{}\"", esc(&pin.number));
        let _ = writeln!(out, "\t\t\t(uuid \"{}\")", uuid4(&format!("pwrpin|{reference}|{}", pin.number)));
        let _ = writeln!(out, "\t\t)");
    }
    let _ = writeln!(out, "\t\t(instances");
    let _ = writeln!(out, "\t\t\t(project \"{}\"", esc(stem));
    let _ = writeln!(out, "\t\t\t\t(path \"/{root_uuid}\"");
    let _ = writeln!(out, "\t\t\t\t\t(reference \"{}\")", esc(reference));
    let _ = writeln!(out, "\t\t\t\t\t(unit 1)");
    let _ = writeln!(out, "\t\t\t\t)");
    let _ = writeln!(out, "\t\t\t)");
    let _ = writeln!(out, "\t\t)");
    let _ = writeln!(out, "\t)");
    out
}

fn power_def(lib_id: &str) -> SymbolDef {
    match lib_id {
        "power:GND" => SymbolDef {
            lib_id: "power:GND".into(),
            base: "GND".into(),
            ref_prefix: "#PWR".into(),
            value: "GND".into(),
            description: "Power symbol creates a global label with name \"GND\", ground".into(),
            pins: vec![SymPin::power("1", 0.0, 0.0, 270, "power_in")],
            prims: std_prims("power:GND"),
            hide_names: true,
            hide_numbers: true,
            name_offset: 0.0,
            power: true,
        },
        _ => SymbolDef {
            lib_id: "power:PWR_FLAG".into(),
            base: "PWR_FLAG".into(),
            ref_prefix: "#FLG".into(),
            value: "PWR_FLAG".into(),
            description: "Special symbol for telling ERC where power comes from".into(),
            pins: vec![SymPin::power("1", 0.0, 0.0, 90, "power_out")],
            prims: std_prims("power:PWR_FLAG"),
            hide_names: true,
            hide_numbers: true,
            name_offset: 0.0,
            power: true,
        },
    }
}

/// The project file: only what KiCad needs to open the schematic with its symbols and to know that the embedded
/// symbol bodies are this export's own drawings (the `lib_symbol_mismatch` check; see the module docs).
fn project_json(stem: &str, root_uuid: &str) -> String {
    let v = serde_json::json!({
        "meta": {"filename": format!("{stem}.kicad_pro"), "version": PROJECT_VERSION},
        "libraries": {"pinned_footprint_libs": [], "pinned_symbol_libs": []},
        "schematic": {"legacy_lib_dir": "", "legacy_lib_list": []},
        "sheets": [[root_uuid, "Root"]],
        "erc": {"rule_severities": {"lib_symbol_mismatch": "ignore"}},
        "text_variables": {},
    });
    let mut s = serde_json::to_string_pretty(&v).unwrap_or_else(|_| "{}".into());
    s.push('\n');
    s
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the KiCad netlist back
// ---------------------------------------------------------------------------------------------------------------

/// What the comparison of one exported file with KiCad's netlist found.
#[derive(Clone, Debug, Default)]
pub struct Compare {
    /// Components in KiCad's netlist.
    pub components: usize,
    /// Of those, the ones attributed to a circuit designator through the reference mapping (equal to `components`
    /// when the netlists agree).
    pub designators: usize,
    /// Pin nodes in KiCad's netlist that belong to an exported part.
    pub pins: usize,
    /// Nets with at least one pin of an exported part.
    pub nets: usize,
    /// Every difference, each naming the part, the pin and both nets (empty when the netlists agree).
    pub diffs: Vec<String>,
    /// Nets whose name KiCad wrote differently from the circuit's net name, with an example each.
    pub renamed: Vec<String>,
}

impl Exported {
    /// Compare the circuit this was exported from with the netlist `kicad-cli sch export netlist --format
    /// kicadsexpr` writes for the exported schematic: every part (reference and value), every pin of every part (the
    /// net it is on, by the net name KiCad gives it) and the net count, and the part count. Every KiCad component is
    /// attributed to a circuit designator through [`Exported::references`] (the reference mapping), and a difference
    /// names the designator, not only the reference the suffix rule wrote. The net name itself is not a difference:
    /// KiCad prefixes a local label with the sheet path (`/OUT` for our `OUT`) and draws ground with a power symbol
    /// (`GND`); [`Compare::renamed`] lists those names for information.
    pub fn compare(&self, kicad_netlist: &str) -> Result<Compare, String> {
        let root = bs_import::sexpr::parse(kicad_netlist).map_err(|e| format!("line {} column {}: {}", e.line, e.col, e.message))?;
        if root.head() != Some("export") {
            return Err(format!("the KiCad netlist starts with '{}', not 'export'", root.head().unwrap_or("?")));
        }
        let mut comps: BTreeMap<String, String> = BTreeMap::new();
        if let Some(cs) = root.get("components") {
            for comp in cs.all("comp") {
                let Some(r) = comp.child_text("ref") else { continue };
                comps.insert(r.to_string(), comp.child_text("value").unwrap_or("").to_string());
            }
        }
        // KiCad's netlist entries, by index: two nets may carry the same name (a label text containing "/" is
        // written escaped in the net name, so a net named "A/B" and one named "A{slash}B" collide in the name), and
        // the connectivity is the entry, not the name.
        let mut node_net: BTreeMap<(String, String), usize> = BTreeMap::new();
        let mut net_names: Vec<String> = Vec::new();
        if let Some(ns) = root.get("nets") {
            for net in ns.all("net") {
                let idx = net_names.len();
                net_names.push(net.child_text("name").unwrap_or("").to_string());
                for node in net.all("node") {
                    let (Some(r), Some(p)) = (node.child_text("ref"), node.child_text("pin")) else { continue };
                    node_net.insert((r.to_string(), p.to_string()), idx);
                }
            }
        }
        let mut out = Compare { components: comps.len(), ..Default::default() };
        // the reference -> circuit designator table: every KiCad component is attributed through it, so a difference
        // is reported by the .bsc designator even when the reference has a suffix or a `_`
        let by_ref: BTreeMap<&str, &str> = self.references.iter().map(|(r, d)| (r.as_str(), d.as_str())).collect();
        debug_assert_eq!(by_ref.len(), self.parts.len(), "one reference per exported part");
        // every part this export drew, with its value and its pins
        let mut flat: Vec<(usize, usize)> = Vec::new(); // (exported part index, pin index)
        let mut expected: Vec<usize> = Vec::new();
        let mut actual: Vec<Option<usize>> = Vec::new();
        for (pi, part) in self.parts.iter().enumerate() {
            let designator = self.references[pi].1.as_str();
            let name = named(&part.reference, designator);
            let present = match comps.get(&part.reference) {
                Some(value) if *value == part.value => true,
                Some(value) => {
                    out.diffs.push(format!("{name} has value \"{}\" in BetterSPICE but \"{}\" in KiCad.", part.value, value));
                    true
                }
                None => {
                    out.diffs.push(format!("{name} is not in the KiCad netlist at all."));
                    false
                }
            };
            for (k, pin) in part.kicad_pins.iter().enumerate() {
                let net = part.nets.get(k).copied().unwrap_or(0);
                flat.push((pi, k));
                expected.push(net);
                let found = node_net.get(&(part.reference.clone(), pin.clone())).copied();
                if found.is_none() && present {
                    out.diffs.push(format!("{name} pin {} (KiCad pin {pin}) is on no net in the KiCad netlist.", k + 1));
                }
                actual.push(found);
            }
        }
        out.pins = flat.len();
        // every KiCad component attributed to a circuit designator through the reference table
        out.designators = comps.keys().filter(|r| by_ref.contains_key(r.as_str())).count();
        if out.components != self.parts.len() {
            // name the parts on the other side, so a difference is never only a number
            for r in comps.keys().filter(|r| !by_ref.contains_key(r.as_str())) {
                out.diffs.push(format!("{r} is a component in the KiCad netlist but not one of the exported references."));
            }
        }
        // same net in BetterSPICE -> same net in KiCad, and the other way round. Both directions are checked with
        // one grouping pass per side, so every pin that disagrees is named once.
        let mut by_expected: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (i, &net) in expected.iter().enumerate() {
            if actual[i].is_some() {
                by_expected.entry(net).or_default().push(i);
            }
        }
        for (net, pins) in &by_expected {
            let first = pins[0];
            let found = actual[first].unwrap_or_default();
            for &i in pins.iter().skip(1) {
                if actual[i] != Some(found) {
                    let (p1, k1) = flat[first];
                    let (p2, k2) = flat[i];
                    let (n1, n2) = (named(&self.parts[p1].reference, &self.references[p1].1), named(&self.parts[p2].reference, &self.references[p2].1));
                    out.diffs.push(format!(
                        "{n1} pin {} and {n2} pin {} are one net ({}) in BetterSPICE but two nets in KiCad ({}, {}).",
                        k1 + 1,
                        k2 + 1,
                        self.net_names.get(*net).map(String::as_str).unwrap_or("?"),
                        net_names.get(found).map(String::as_str).unwrap_or("?"),
                        net_names.get(actual[i].unwrap_or_default()).map(String::as_str).unwrap_or("?")
                    ));
                }
            }
        }
        let mut by_actual: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (i, net) in actual.iter().enumerate() {
            if let Some(n) = net {
                by_actual.entry(*n).or_default().push(i);
            }
        }
        for (net, pins) in &by_actual {
            let first = pins[0];
            let want = expected[first];
            for &i in pins.iter().skip(1) {
                if expected[i] != want {
                    let (p1, k1) = flat[first];
                    let (p2, k2) = flat[i];
                    let (n1, n2) = (named(&self.parts[p1].reference, &self.references[p1].1), named(&self.parts[p2].reference, &self.references[p2].1));
                    out.diffs.push(format!(
                        "{n1} pin {} and {n2} pin {} are on one net in KiCad ({}) but two nets in BetterSPICE ({}, {}).",
                        k1 + 1,
                        k2 + 1,
                        net_names.get(*net).map(String::as_str).unwrap_or("?"),
                        self.net_names.get(want).map(String::as_str).unwrap_or("?"),
                        self.net_names.get(expected[i]).map(String::as_str).unwrap_or("?")
                    ));
                }
            }
        }
        out.nets = by_actual.len();
        for (net, pins) in &by_actual {
            let want = expected[pins[0]];
            let ours = self.net_names.get(want).map(String::as_str).unwrap_or("");
            let name = net_names.get(*net).map(String::as_str).unwrap_or("");
            if !name_matches(ours, name, want == 0) {
                let (pi, _) = flat[pins[0]];
                out.renamed.push(format!("{ours} -> {name} ({})", named(&self.parts[pi].reference, &self.references[pi].1)));
            }
        }
        Ok(out)
    }
}

/// A part named for a difference: the reference the file writes, plus the circuit designator when the suffix or the
/// `_` rule changed it (`RIN1 (RIN)`), so a reader can find the part in the `.bsc`.
fn named(reference: &str, designator: &str) -> String {
    if reference == designator {
        reference.to_string()
    } else {
        format!("{reference} ({designator})")
    }
}

/// Does KiCad's net name match ours? A local label is written with the root sheet's path (`/OUT`), and net 0 is
/// written with the ground power symbol's name (`GND`).
fn name_matches(ours: &str, kicad: &str, ground: bool) -> bool {
    if ground {
        return kicad == "GND" || kicad == "/GND" || kicad == ours;
    }
    kicad == ours || kicad.strip_prefix('/') == Some(ours)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strings_are_escaped_as_kicad_reads_them() {
        assert_eq!(esc("plain"), "plain");
        assert_eq!(esc("a\"b"), "a\\\"b");
        assert_eq!(esc("a\\b"), "a\\\\b");
        assert_eq!(esc("a\nb"), "a\\nb");
        assert_eq!(esc("Ω 1 kΩ"), "Ω 1 kΩ");
        let back = bs_import::sexpr::parse(&format!("(label \"{}\")", esc("a\"b\\c\nd"))).ok().unwrap();
        assert_eq!(back.arg_text(0), Some("a\"b\\c\nd"));
    }

    #[test]
    fn numbers_are_millimetres_without_noise() {
        assert_eq!(mm(76.2), "76.2");
        assert_eq!(mm(0.254), "0.254");
        assert_eq!(mm(-0.0), "0");
        assert_eq!(mm(-3.81), "-3.81");
        assert_eq!(mm(1.0 / 3.0), "0.3333");
    }

    #[test]
    fn uuid_is_stable_and_shaped_like_a_v4() {
        let a = uuid4("x");
        assert_eq!(a, uuid4("x"));
        assert_ne!(a, uuid4("y"));
        assert_eq!(a.len(), 36);
        let parts: Vec<&str> = a.split('-').collect();
        assert_eq!(parts.iter().map(|p| p.len()).collect::<Vec<_>>(), vec![8, 4, 4, 4, 12]);
        assert_eq!(&parts[2][..1], "4");
        assert!(matches!(&parts[3][..1], "8" | "9" | "a" | "b"));
    }

    #[test]
    fn references_get_a_leading_letter_a_trailing_digit_and_stay_unique() {
        let mut used = BTreeSet::new();
        assert_eq!(reference_of("R1", &mut used), "R1");
        assert_eq!(reference_of("S1/R3", &mut used), "S1_R3");
        assert_eq!(reference_of("1R", &mut used), "X1R1");
        assert_eq!(reference_of("S1_R3", &mut used), "S1_R3_2");
        assert_eq!(reference_of("···", &mut used), "X1");
        // KiCad calls a reference annotated only when it ends in a digit
        assert_eq!(reference_of("RIN", &mut used), "RIN1");
        assert_eq!(reference_of("RF", &mut used), "RF1");
        assert_eq!(reference_of("VIN", &mut used), "VIN1");
        assert_eq!(reference_of("S1_GA", &mut used), "S1_GA1");
        // a designator whose own suffix is already taken keeps the map unique and annotated
        assert_eq!(reference_of("RIN1", &mut used), "RIN1_2");
        for id in ["RIN", "S1_GA", "A/B", "1R", "_", "R1"] {
            assert!(reference_of(id, &mut used).ends_with(|c: char| c.is_ascii_digit()), "{id}");
        }
    }

    #[test]
    fn the_reference_mapping_names_each_designator() {
        let text = r#"{"bsc":1,"name":"map","parts":[
            {"id":"RIN","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},
            {"id":"R1","type":"res","pins":[[0,4],[0,8]],"p":{"r":1000}},
            {"id":"RF","type":"res","pins":[[4,0],[4,4]],"p":{"r":2000}},
            {"id":"S1/GA","type":"res","pins":[[4,4],[4,8]],"p":{"r":1000}}],
            "wires":[[0,4,4,4]]}"#;
        let circuit = bs_engine::parse(text).unwrap();
        let x = export(&circuit, "map.bsc", "map");
        let map: BTreeMap<&str, &str> = x.references.iter().map(|(r, d)| (r.as_str(), d.as_str())).collect();
        assert_eq!(map.len(), 4, "every part has one reference: {:?}", x.references);
        assert_eq!(map.get("RIN1"), Some(&"RIN"));
        assert_eq!(map.get("R1"), Some(&"R1"));
        assert_eq!(map.get("RF1"), Some(&"RF"));
        assert_eq!(map.get("S1_GA1"), Some(&"S1/GA"));
        // the netlist KiCad writes for this file, built from the same mapping: no difference, every designator matched
        let mut comps = String::new();
        let mut nets: BTreeMap<usize, Vec<String>> = BTreeMap::new();
        for (pi, part) in x.parts.iter().enumerate() {
            comps.push_str(&format!("(comp (ref \"{}\") (value \"{}\"))", x.references[pi].0, part.value));
            for (k, pin) in part.kicad_pins.iter().enumerate() {
                let net = part.nets[k];
                nets.entry(net).or_default().push(format!("(node (ref \"{}\") (pin \"{pin}\"))", x.references[pi].0));
            }
        }
        let net_text: Vec<String> = nets.iter().map(|(i, nodes)| format!("(net (name \"/N{i}\") {})", nodes.join(" "))).collect();
        let netlist = format!("(export (components {comps}) (nets {}))", net_text.join(" "));
        let cmp = x.compare(&netlist).unwrap();
        assert!(cmp.diffs.is_empty(), "{:?}", cmp.diffs);
        assert_eq!((cmp.components, cmp.designators, cmp.pins), (4, 4, 8));
        assert_eq!(cmp.nets, 5);
        // a component under a designator-level reference is a difference, and its message names the .bsc designator
        let wrong = netlist.replace("(ref \"RIN1\")", "(ref \"RIN\")");
        let cmp = x.compare(&wrong).unwrap();
        assert!(!cmp.diffs.is_empty());
        assert!(cmp.diffs.iter().any(|d| d.contains("RIN1 (RIN)")), "{:?}", cmp.diffs);
        assert!(cmp.designators < 4, "the renamed component is not attributed to a designator: {:?}", cmp.diffs);
    }

    #[test]
    fn papers_grow_with_the_part_count() {
        let paper = |n: usize| layout(&vec![CELL_H; n]).paper;
        assert_eq!(paper(1), "A4");
        assert_eq!(paper(12), "A4");
        assert_eq!(paper(30), "A3");
        assert_eq!(paper(71), "A1");
    }

    #[test]
    fn a_tall_generated_symbol_grows_its_row() {
        // 48 pins make a generated symbol 63.5 mm tall: taller than the 45.72 mm cell, so its row must grow
        let pins: Vec<String> = (0..48).map(|i| format!("[{i},0]")).collect();
        let text = format!(
            r#"{{"bsc":1,"name":"tall","parts":[{{"id":"U1","type":"mcu","variant":"tall48","pins":[{}],"p":{{}}}}]}}"#,
            pins.join(",")
        );
        let circuit = bs_engine::parse(&text).unwrap();
        let (def, mapped) = symbol_for(&circuit.parts[0], &mut BTreeMap::new());
        assert!(!mapped);
        assert_eq!(def.pins.len(), 48);
        assert!(gen_body_h(48) > CELL_H, "the test needs a symbol taller than the cell");
        let h = cell_height(&def);
        assert!(h > CELL_H, "a 48-pin symbol's cell must grow, got {h}");
        // as if eight tall parts: two rows on A4, each exactly one grown cell high
        let l = layout(&vec![h; 8]);
        assert_eq!(l.paper, "A4");
        assert_eq!(l.row_y.len(), 2);
        assert!((l.row_y[0] - (MARGIN + h / 2.0)).abs() < 1e-9, "{:?}", l.row_y);
        assert!((l.row_y[1] - (MARGIN + h * 1.5)).abs() < 1e-9, "{:?}", l.row_y);
        assert!((l.row_y[1] - l.row_y[0] - h).abs() < 1e-9, "the next row starts at the grown cell's bottom");
        // the 20-pin generated symbols in the corpus still fit the plain cell
        assert!(gen_body_h(20) + SYMBOL_PAD <= CELL_H);
    }

    #[test]
    fn every_mapping_names_the_pins_of_its_standard_symbol() {
        for m in MAP {
            let std = STD.iter().find(|s| s.lib == m.lib).unwrap_or_else(|| panic!("{} has no standard symbol", m.lib));
            assert_eq!(std.pins.len(), m.pins, "{}", m.lib);
            let mut got: Vec<u8> = m.map.to_vec();
            got.sort_unstable();
            let want: Vec<u8> = (1..=m.pins as u8).collect();
            assert_eq!(got, want, "{} pin map", m.lib);
        }
    }

    #[test]
    fn the_standard_pins_are_the_ones_the_libraries_define() {
        // spot checks against the installed KiCad 10 libraries (Device.kicad_sym, Transistor_BJT/FET, Switch,
        // power, Simulation_SPICE): the numbers a footprint's pads follow
        let r = STD.iter().find(|s| s.lib == "Device:R").unwrap();
        assert_eq!((r.pins[0].num, r.pins[0].y), (1, 3.81));
        let d = STD.iter().find(|s| s.lib == "Device:D").unwrap();
        assert_eq!((d.pins[0].num, d.pins[0].name, d.pins[0].x), (1, "K", -3.81));
        let q = STD.iter().find(|s| s.lib == "Transistor_BJT:Q_NPN_BEC").unwrap();
        assert_eq!((q.pins[0].num, q.pins[0].name), (1, "B"));
        assert_eq!((q.pins[1].num, q.pins[1].name, q.pins[1].y), (2, "E", -5.08));
        assert_eq!((q.pins[2].num, q.pins[2].name, q.pins[2].y), (3, "C", 5.08));
        let mn = MAP.iter().find(|m| m.kind == "npn").unwrap();
        // our pin order is c, b, e: the collector is KiCad pin 3, the base 1, the emitter 2
        assert_eq!(mn.map, &[3, 1, 2]);
        let pm = MAP.iter().find(|m| m.kind == "pot").unwrap();
        assert_eq!(pm.map, &[1, 3, 2]);
        let g = power_def("power:GND");
        assert_eq!((g.pins[0].etype, g.power), ("power_in", true));
        assert_eq!(power_def("power:PWR_FLAG").pins[0].etype, "power_out");
    }

    #[test]
    fn outward_points_away_from_the_body() {
        // the angle points from the connection point toward the body, so the stub goes the other way
        assert_eq!(outward(90), (0.0, 1.0)); // a pin at the bottom of a body above it: the stub goes down
        assert_eq!(outward(270), (0.0, -1.0));
        assert_eq!(outward(0), (-1.0, 0.0));
        assert_eq!(outward(180), (1.0, 0.0));
    }

    #[test]
    fn ground_symbols_rotate_away_from_their_pin() {
        assert_eq!(gnd_rotation(1.0, 0.0), 90);
        assert_eq!(gnd_rotation(-1.0, 0.0), 270);
        assert_eq!(gnd_rotation(0.0, -1.0), 180);
        assert_eq!(gnd_rotation(0.0, 1.0), 0);
    }

    #[test]
    fn a_value_is_never_empty() {
        let c = bs_engine::parse(r#"{"bsc":1,"parts":[{"id":"U1","type":"opamp","variant":"5pin","pins":[[0,0],[0,2],[0,4],[4,0],[4,2]],"p":{}}]}"#).unwrap();
        assert_eq!(value_text(&c.parts[0]), "opamp (5pin)");
        let c = bs_engine::parse(r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}}]}"#).unwrap();
        assert_eq!(value_text(&c.parts[0]), "1 kΩ");
    }

    #[test]
    fn a_not_drawn_part_says_why() {
        assert!(not_drawn("gnd").unwrap().contains("ground"));
        assert!(not_drawn("probe").unwrap().contains("meter"));
        assert!(not_drawn("res").is_none());
    }

    #[test]
    fn compare_names_a_net_that_kicad_split() {
        // a circuit with two resistors across one net and another net
        let text = r#"{"bsc":1,"name":"t","parts":[
            {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},
            {"id":"R2","type":"res","pins":[[4,0],[4,4]],"p":{"r":2000}}],
            "wires":[[0,0,4,0]],"labels":[{"name":"A","at":[0,4]},{"name":"B","at":[4,4]}]}"#;
        let circuit = bs_engine::parse(text).unwrap();
        let x = export(&circuit, "t.bsc", "t");
        // a netlist that matches: R1.1 and R2.1 on /A, R1.2 on /A2, R2.2 on /B
        let good = r#"(export (components (comp (ref "R1") (value "1 kΩ")) (comp (ref "R2") (value "2 kΩ")))
            (nets (net (name "/A") (node (ref "R1") (pin "1")) (node (ref "R2") (pin "1")))
                  (net (name "/A2") (node (ref "R1") (pin "2")))
                  (net (name "/B") (node (ref "R2") (pin "2")))))"#;
        let cmp = x.compare(good).unwrap();
        assert!(cmp.diffs.is_empty(), "{:?}", cmp.diffs);
        assert_eq!((cmp.components, cmp.designators, cmp.pins, cmp.nets), (2, 2, 4, 3));
        // the same file with R2.2 moved onto R1.2's net and its own net gone: one difference, naming both pins
        let bad = r#"(export (components (comp (ref "R1") (value "1 kΩ")) (comp (ref "R2") (value "2 kΩ")))
            (nets (net (name "/A") (node (ref "R1") (pin "1")) (node (ref "R2") (pin "1")))
                  (net (name "/A2") (node (ref "R1") (pin "2")) (node (ref "R2") (pin "2")))))"#;
        let cmp = x.compare(bad).unwrap();
        assert_eq!(cmp.diffs.len(), 1, "{:?}", cmp.diffs);
        assert!(cmp.diffs.iter().any(|d| d.contains("R1 pin 2") && d.contains("R2 pin 2")), "{:?}", cmp.diffs);
        // a value that differs is named with both strings
        let wrong_value = good.replace("\"2 kΩ\"", "\"3 kΩ\"");
        let cmp = x.compare(&wrong_value).unwrap();
        assert!(cmp.diffs.iter().any(|d| d.contains("R2") && d.contains("2 kΩ") && d.contains("3 kΩ")), "{:?}", cmp.diffs);
        // a part missing on the KiCad side is named too
        let missing = good.replace("(comp (ref \"R2\") (value \"2 kΩ\"))", "");
        let cmp = x.compare(&missing).unwrap();
        assert!(cmp.diffs.iter().any(|d| d.contains("R2") && d.contains("not in the KiCad netlist")), "{:?}", cmp.diffs);
    }
}
