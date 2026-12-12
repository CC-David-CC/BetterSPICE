//! Build the `.bsc` document: source geometry kept (wires, labels, power symbols, sheets), each matched device
//! placed so its pins land on the source pins where the drawing allows, short stub wires (or a pair of local
//! labels) where our symbol's pins sit elsewhere, hierarchical sheets as embedded child documents.
//!
//! After building, [`crate::check`] flattens the result exactly like the editor (ui/src/editor/flatten.ts) and
//! compares every device pin's net with the source netlist; nets that came apart are re-joined with global labels
//! named `~<net>`, and any net that merged is reported as an error.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{json, Map, Value};

use crate::diag::{codes, Diag};
use crate::ir::*;
use crate::matcher::{Dev, Matched, Outcome};
use crate::netlist::{self, Netlist};
use crate::symbols::{self, Gp};

pub const NO_NET: usize = usize::MAX;
/// Net of parts the importer adds on ground.
pub const GND_NET: usize = usize::MAX / 2;

#[derive(Clone, Debug, Default)]
pub struct EPart {
    pub id: String,
    pub ty: String,
    pub variant: Option<String>,
    pub pins: Vec<Gp>,
    /// IR net of each pin (NO_NET = left open).
    pub nets: Vec<usize>,
    pub p: Map<String, Value>,
    pub src: Map<String, Value>,
}

#[derive(Clone, Debug, Default)]
pub struct ESheet {
    pub id: String,
    pub name: String,
    pub file: String,
    pub at: Gp,
    pub size: Gp,
    pub pins: Vec<(String, char, i32)>,
    pub child: usize,
}

#[derive(Clone, Debug, Default)]
pub struct EDoc {
    pub name: String,
    pub parts: Vec<EPart>,
    pub wires: Vec<[i32; 4]>,
    pub labels: Vec<(String, Gp)>,
    pub globals: Vec<(String, Gp)>,
    pub power: Vec<(String, Gp, String)>,
    pub ports: Vec<(String, Gp)>,
    pub graphics: Vec<Value>,
    pub sheets: Vec<ESheet>,
    /// grid point -> IR net of the source geometry (for placement and checks)
    pub occ: HashMap<Gp, usize>,
}

pub struct Options {
    /// Add DC sources for power nets named like a voltage (+5V, 3V3) that nothing drives.
    pub add_supplies: bool,
    /// Write one flat document (instance prefixes, labels only) instead of embedded sheets.
    pub flat: bool,
    /// EasyEDA projects with several schematics: the one to import (name or uuid); default the largest.
    pub schematic: Option<String>,
}

impl Default for Options {
    fn default() -> Self {
        Options { add_supplies: true, flat: false, schematic: None }
    }
}

pub struct Built {
    pub docs: Vec<EDoc>,
    /// source units per grid unit used
    pub grid: i64,
    pub diags: Vec<Diag>,
    /// (sheet, part index) of every emitted device part, with its source reference
    pub added_supplies: Vec<String>,
}

fn gp(p: Pt, g: i64) -> Gp {
    // clamped to +-2^24 grid units (21 km): a corrupt coordinate must not saturate to i32::MAX,
    // where the differences and sums of the placement code overflow
    const LIM: f64 = (1 << 24) as f64;
    (((p.0 as f64) / g as f64).round().clamp(-LIM, LIM) as i32, ((p.1 as f64) / g as f64).round().clamp(-LIM, LIM) as i32)
}

/// Pick the grid: the coarsest of 1.27 / 0.635 / 0.254 / 0.127 mm that keeps every connection point exactly on
/// the grid (KiCad's 50 mil grid lands on ours 1:1); otherwise the one with the fewest net collisions.
fn choose_grid(ir: &Ir, nl: &Netlist) -> (i64, usize) {
    let base = ir.iu_per_grid.max(1);
    let mut best = (base, usize::MAX);
    for div in [1i64, 2, 5, 10] {
        let g = base / div;
        let off = nl.point_net.keys().filter(|(_, p)| p.0 % g != 0 || p.1 % g != 0).count();
        let mut seen: HashMap<(usize, Gp), usize> = HashMap::new();
        let mut conflicts = 0;
        for (&(s, p), &n) in &nl.point_net {
            match seen.insert((s, gp(p, g)), n) {
                Some(m) if m != n => conflicts += 1,
                _ => {}
            }
        }
        // exact, or nearly so: a few off-grid points round onto neighbours of the same net (the import check
        // re-joins anything that comes apart); a finer grid would shrink our symbols against the drawing
        if std::env::var("BSI_GRID").is_ok() {
            eprintln!("try grid {g}: off {off} conflicts {conflicts} of {}", nl.point_net.len());
        }
        if conflicts == 0 && (off == 0 || (off as f64) <= 0.1 * nl.point_net.len() as f64) {
            if std::env::var("BSI_GRID").is_ok() {
                eprintln!("grid {g}: {off} of {} points off-grid", nl.point_net.len());
            }
            return (g, 0);
        }
        if conflicts < best.1 {
            best = (g, conflicts);
        }
    }
    if best.1 == 0 {
        // nothing exact: the finest grid keeps the drawing closest to the source
        return (base / 10, 0);
    }
    best
}

fn orient_of(s: &Sym) -> (i32, bool) {
    // KiCad: CCW degrees; ours: clockwise quarter turns, mirror x first
    let r = ((360 - s.rot.rem_euclid(360)) / 90) % 4;
    (r, s.mirror_x ^ s.mirror_y)
}

fn manh(a: Gp, b: Gp) -> i32 {
    (a.0 - b.0).abs() + (a.1 - b.1).abs()
}

struct Placer<'a> {
    occ: &'a mut HashMap<Gp, usize>,
    /// interior points of source wires -> IR net
    wire_in: &'a HashMap<Gp, usize>,
    /// points taken by already placed part pins -> net (or a unique pseudo net for open pins)
    pins_taken: &'a mut HashMap<Gp, usize>,
}

impl<'a> Placer<'a> {
    /// Can a pin with `net` sit at `p`? (same net or free; never on another net's point or wire)
    fn ok(&self, p: Gp, net: usize) -> bool {
        if let Some(&n) = self.occ.get(&p) {
            if n != net || net == NO_NET {
                return false;
            }
        }
        if let Some(&n) = self.wire_in.get(&p) {
            if n != net || net == NO_NET {
                return false;
            }
        }
        if let Some(&n) = self.pins_taken.get(&p) {
            if n != net || net == NO_NET {
                return false;
            }
        }
        true
    }
    /// Free for a stub's interior / corner point carrying `net`.
    fn free_for(&self, p: Gp, net: usize) -> bool {
        self.ok(p, net)
    }
}

/// Emit everything. `ms` from the matcher.
pub fn build(ir: &Ir, nl: &Netlist, ms: &[Matched], opts: &Options) -> Built {
    let (g, conflicts) = choose_grid(ir, nl);
    let mut diags = Vec::new();
    if conflicts > 0 {
        diags.push(Diag::warning(
            codes::W_NET,
            format!("{}: {conflicts} connection points of different nets fall on the same grid point even at {:.3} mm per grid unit. The import check below names any net that merged.", ir.file, g as f64 / ir.iu_per_mm),
            "Move the off-grid items onto the 50 mil grid in the source schematic and import again.",
        ));
    }
    let n_sheets = ir.sheets.len();
    let mut docs: Vec<EDoc> = (0..n_sheets).map(|i| EDoc { name: ir.sheets[i].name.clone(), ..Default::default() }).collect();

    // ---------------------------------------------------------------- source geometry: occupancy and wire interiors
    let mut wire_in: Vec<HashMap<Gp, usize>> = vec![HashMap::new(); n_sheets];
    for (&(s, p), &n) in &nl.point_net {
        docs[s].occ.insert(gp(p, g), n);
    }
    for w in &ir.wires {
        let (a, b) = (gp(w.a, g), gp(w.b, g));
        let n = nl.point_net[&(w.sheet, w.a)];
        for q in raster(a, b) {
            if q != a && q != b {
                wire_in[w.sheet].entry(q).or_insert(n);
            }
        }
    }
    let ground_net: HashSet<usize> = (0..nl.nets.len()).filter(|&i| nl.nets[i].ground).collect();

    // ---------------------------------------------------------------- devices
    let mut pins_taken: Vec<HashMap<Gp, usize>> = vec![HashMap::new(); n_sheets];
    let mut extra_split: Vec<HashSet<Gp>> = vec![HashSet::new(); n_sheets];
    let mut used_ids: Vec<HashSet<String>> = vec![HashSet::new(); n_sheets];
    let mut pseudo = NO_NET - 1;
    let mut stub_labels = 0usize;
    for m in ms {
        let devs: Vec<(&Dev, bool, Option<&String>)> = match &m.outcome {
            Outcome::Devices(d) => d.iter().map(|x| (x, true, None)).collect(),
            Outcome::Unmatched(d, why) => vec![(d, false, Some(why))],
            Outcome::UnmatchedUnits(ds, why) => ds.iter().map(|d| (d, false, Some(why))).collect(),
            Outcome::Skip(_) => vec![],
        };
        for (d, matched, why) in devs {
            let anchor = &ir.syms[d.anchor];
            let sheet = anchor.sheet;
            // a part a BetterSPICE export wrote (`BS.Device`, every pin in its own order) whose type the symbol table
            // has no layout for at this pin count keeps the pin points the export drew it with
            let as_drawn_ok = anchor.fields.contains_key("BS.Device") && d.names.len() == d.map.len() && d.map.iter().all(|v| v.len() == 1);
            let (layout, as_drawn) = match symbols::layout(&d.ty, d.variant.as_deref(), &d.p) {
                Some(l) if l.names.len() == d.map.len() => (l, false),
                _ if as_drawn_ok => (symbols::Layout { names: d.names.clone(), pins: Vec::new(), two: false, vertical: false }, true),
                Some(l) => {
                    diags.push(Diag::warning(codes::W_PIN, format!("{} ({}): matched {} pins but '{}' has {} pins. The part was not placed.", d.id, anchor.lib_id, d.map.len(), d.ty, l.names.len()), "Report this to the importer maintainers."));
                    continue;
                }
                None => {
                    diags.push(Diag::warning(codes::W_UNMATCHED, format!("{} ({}): our symbol table has no layout for type '{}' variant '{}'. The part was not placed.", d.id, anchor.lib_id, d.ty, d.variant.clone().unwrap_or_default()), "Report this to the importer maintainers. Assign a model by hand meanwhile."));
                    continue;
                }
            };
            // source point and net per our pin (only source pins on the anchor's sheet are drawn to)
            let mut src_pt: Vec<Option<Gp>> = Vec::new();
            let mut nets: Vec<usize> = Vec::new();
            let mut remote = false;
            for (k, srcs) in d.map.iter().enumerate() {
                let _ = k;
                let mut best: Option<(Gp, usize)> = None;
                let mut net = NO_NET;
                for &ci in srcs {
                    let cp = &m.comp.pins[ci];
                    let s = &ir.syms[cp.sym];
                    let n = nl.pin_net[cp.sym][cp.pin];
                    if net == NO_NET {
                        net = n;
                    } else if n != net && !(ground_net.contains(&n) && ground_net.contains(&net)) {
                        diags.push(Diag::warning(codes::W_PIN, format!("{}: source pins {} are on different nets ({} and {}) but are one pin ({}) of our {}. They are joined in the simulation.", d.id, srcs.iter().map(|&i| m.comp.pins[i].number.clone()).collect::<Vec<_>>().join(", "), nl.nets[net].name, nl.nets[n].name, layout.names[k], d.ty), "Check the schematic: these pins are usually tied together on the board.").part(&d.id));
                    }
                    if s.sheet == sheet {
                        let q = gp(s.pins[cp.pin].at, g);
                        if best.is_none() {
                            best = Some((q, n));
                        }
                    } else {
                        remote = true;
                    }
                }
                src_pt.push(best.map(|b| b.0));
                nets.push(net);
            }
            let _ = remote;
            // a pin left open gets a unique pseudo net so nothing else lands on it
            let place_nets: Vec<usize> = nets
                .iter()
                .map(|&n| {
                    if n == NO_NET {
                        pseudo -= 1;
                        pseudo
                    } else {
                        n
                    }
                })
                .collect();
            let mut placer = Placer { occ: &mut docs[sheet].occ, wire_in: &wire_in[sheet], pins_taken: &mut pins_taken[sheet] };
            // LTspice: the part takes its LTspice drawing as its own symbol, with the pins exactly on the source points
            // (no stubs); our symbol layout stays for two-pin parts, which stretch to any pin distance
            let lt_sym: Option<Value> = if ir.format == "ltspice" && !layout.two && g == 16 { anchor.fields.get("BS.SymbolDoc").and_then(|t| serde_json::from_str(t).ok()) } else { None };
            let exact = lt_sym.is_some() && d.map.iter().all(|v| !v.is_empty()) && src_pt.iter().all(|q| q.is_some()) && {
                let set: HashSet<Gp> = src_pt.iter().flatten().copied().collect();
                set.len() == src_pt.len()
            };
            let drawn: Option<Vec<Gp>> = if as_drawn && src_pt.iter().all(|q| q.is_some()) && src_pt.iter().flatten().collect::<HashSet<_>>().len() == src_pt.len() { Some(src_pt.iter().flatten().copied().collect()) } else { None };
            if as_drawn && drawn.is_none() {
                diags.push(Diag::warning(codes::W_PIN, format!("{} ({}): pins overlap or span sheets. Place it by hand.", d.id, anchor.lib_id), "Check the pins in the source."));
                continue;
            }
            let pins: Vec<Gp> = if let Some(v) = drawn {
                v
            } else if exact {
                src_pt.iter().map(|q| q.unwrap()).collect()
            } else if layout.two {
                place_two(&mut placer, &src_pt, &place_nets, gp(anchor.at, g), layout.vertical)
            } else {
                place_fixed(&mut placer, &layout.pins, &src_pt, &place_nets, gp(anchor.at, g), orient_of(anchor))
            };
            if std::env::var("BSI_PLACE").map(|v| v == d.id).unwrap_or(false) {
                for (k, sp) in src_pt.iter().enumerate() {
                    if let Some(q) = sp {
                        eprintln!("{} pin {k}: src {:?} net {} occ {:?} wire_in {:?} taken {:?} -> placed {:?}", d.id, q, place_nets[k], placer.occ.get(q), placer.wire_in.get(q), placer.pins_taken.get(q), pins[k]);
                    }
                }
            }
            for (k, &p) in pins.iter().enumerate() {
                placer.pins_taken.insert(p, place_nets[k]);
                if nets[k] != NO_NET {
                    extra_split[sheet].insert(p);
                }
            }
            // stubs from source pins to our pins
            let mut new_wires: Vec<[i32; 4]> = Vec::new();
            let mut new_labels: Vec<(String, Gp)> = Vec::new();
            for (k, &p) in pins.iter().enumerate() {
                let Some(s) = src_pt[k] else { continue };
                if s == p {
                    continue;
                }
                let net = place_nets[k];
                match route(&placer, s, p, net) {
                    Some(path) => {
                        for w in path.windows(2) {
                            new_wires.push([w[0].0, w[0].1, w[1].0, w[1].1]);
                            for q in raster(w[0], w[1]) {
                                placer.pins_taken.entry(q).or_insert(net);
                            }
                        }
                        extra_split[sheet].insert(s);
                    }
                    None => {
                        stub_labels += 1;
                        let name = format!("~{}.{}", d.id, layout.names[k]);
                        new_labels.push((name.clone(), s));
                        new_labels.push((name, p));
                        extra_split[sheet].insert(s);
                    }
                }
            }
            let doc = &mut docs[sheet];
            doc.wires.extend(new_wires);
            doc.labels.extend(new_labels);
            // unique id within the sheet document
            let mut id = d.id.clone();
            let mut k = 2;
            while used_ids[sheet].contains(&id) {
                id = format!("{}_{k}", d.id);
                k += 1;
            }
            used_ids[sheet].insert(id.clone());
            let mut src = Map::new();
            src.insert("ref".into(), json!(m.comp.reference));
            src.insert("symbol".into(), json!(anchor.lib_id));
            if !anchor.value.is_empty() {
                src.insert("value".into(), json!(anchor.value));
            }
            if !anchor.footprint.is_empty() {
                src.insert("footprint".into(), json!(anchor.footprint));
            }
            for (k, keys) in [("lcsc", &["LCSC", "LCSC Part", "Supplier Part", "LCSC Part #", "JLCPCB Part"][..]), ("mpn", &["MPN", "Manufacturer Part", "Manufacturer_Part_Number", "MFR Part"][..]), ("manufacturer", &["Manufacturer", "MANUFACTURER", "MF"][..]), ("datasheet", &["Datasheet"][..])] {
                if let Some(v) = keys.iter().find_map(|kk| anchor.fields.get(*kk)).filter(|v| !v.trim().is_empty() && v.trim() != "~") {
                    src.insert(k.into(), json!(v));
                }
            }
            let pinmap: Map<String, Value> = layout.names.iter().zip(d.map.iter()).map(|(n, v)| (n.clone(), json!(v.iter().map(|&i| m.comp.pins[i].number.clone()).collect::<Vec<_>>().join(",")))).collect();
            src.insert("pins".into(), Value::Object(pinmap));
            src.insert("confidence".into(), json!((d.confidence * 100.0).round() / 100.0));
            src.insert("rule".into(), json!(d.rule));
            if !matched {
                src.insert("unmatched".into(), json!(why.cloned().unwrap_or_default()));
            }
            if exact {
                // lifted out of `src` by lift_symbols: part.symbol / part.symPins and the document's symbols
                if let Some(sd) = &lt_sym {
                    src.insert("_symbol".into(), sd["id"].clone());
                    src.insert("_symPins".into(), json!(d.map.iter().map(|v| m.comp.pins[v[0]].number.clone()).collect::<Vec<_>>()));
                    src.insert("_symdoc".into(), sd.clone());
                }
            }
            doc.parts.push(EPart { id, ty: d.ty.clone(), variant: d.variant.clone(), pins, nets, p: d.p.clone(), src });
        }
    }
    if stub_labels > 0 {
        diags.push(Diag::warning(codes::W_PIN, format!("{stub_labels} pin connections had no free route for a short wire and use a pair of local labels named '~<part>.<pin>' instead."), "Nothing to do. Drag the parts apart and wire them if you prefer wires."));
    }

    // ---------------------------------------------------------------- power symbols, labels, sheets
    let mut gnd_k = 0;
    for (si, s) in ir.syms.iter().enumerate() {
        let Some(_) = &s.power else { continue };
        // PWR_FLAG and friends (no power-input pin) are ERC markers, not nets
        if !s.pins.iter().any(|p| p.etype == "power_in") {
            continue;
        }
        let name = netlist::power_net_name(s);
        for (pi, p) in s.pins.iter().enumerate() {
            let q = gp(p.at, g);
            extra_split[s.sheet].insert(q);
            let net = nl.pin_net[si][pi];
            let other = netlist::is_other_ground_name(&name);
            if netlist::is_ground_name(&name) || other {
                gnd_k += 1;
                let id = if s.reference.is_empty() || s.reference.ends_with('?') { format!("#GND{gnd_k}") } else { s.reference.clone() };
                let mut src = Map::new();
                src.insert("ref".into(), json!(s.reference));
                src.insert("symbol".into(), json!(s.lib_id));
                src.insert("net".into(), json!(name));
                // another ground name (SGND, AGND) off the main ground net is an isolated ground domain of that name
                let (variant, params) = if other && !(net < nl.nets.len() && nl.nets[net].ground) { (Some("iso".to_string()), [("net".to_string(), json!(clean_name(&name)))].into_iter().collect()) } else { (None, Map::new()) };
                docs[s.sheet].parts.push(EPart { id, ty: "gnd".into(), variant, pins: vec![q], nets: vec![net], p: params, src });
            } else {
                let style = if name.starts_with('-') { "arrow" } else { "bar" };
                docs[s.sheet].power.push((clean_name(&name), q, style.into()));
            }
            break;
        }
    }
    for l in &ir.labels {
        let q = gp(l.at, g);
        let bus = netlist::expand_bus_with(&l.name, &ir.bus_aliases).is_some();
        let doc = &mut docs[l.sheet];
        if bus {
            doc.graphics.push(json!({ "kind": "text", "at": [l.at.0 as f64 / g as f64, l.at.1 as f64 / g as f64], "text": l.name, "size": 0.8, "bus": true }));
            continue;
        }
        extra_split[l.sheet].insert(q);
        let root = ir.sheets[l.sheet].parent.is_none();
        match &l.kind {
            LabelKind::Local => doc.labels.push((clean_name(&l.name), q)),
            LabelKind::Global => doc.globals.push((clean_name(&l.name), q)),
            LabelKind::Hier if root => doc.globals.push((clean_name(&l.name), q)),
            LabelKind::Hier => {
                // KiCad joins hierarchical and local labels of the same name on one sheet: emit both
                doc.ports.push((clean_name(&l.name), q));
                doc.labels.push((clean_name(&l.name), q));
            }
            LabelKind::SheetPin { .. } => {} // with the sheet box below
        }
    }
    for (bi, b) in ir.sheet_boxes.iter().enumerate() {
        let at = gp(b.at, g);
        let br = gp((b.at.0 + b.size.0, b.at.1 + b.size.1), g);
        let mut pins = Vec::new();
        for l in ir.labels.iter().filter(|l| l.sheet == b.sheet && l.kind == (LabelKind::SheetPin { child: b.child })) {
            if netlist::expand_bus_with(&l.name, &ir.bus_aliases).is_some() {
                continue;
            }
            let q = gp(l.at, g);
            let (side, off) = if q.0 == at.0 {
                ('l', q.1 - at.1)
            } else if q.0 == br.0 {
                ('r', q.1 - at.1)
            } else if q.1 == at.1 {
                ('t', q.0 - at.0)
            } else {
                ('b', q.0 - at.0)
            };
            pins.push((clean_name(&l.name), side, off));
        }
        docs[b.sheet].sheets.push(ESheet { id: format!("S{}", bi + 1), name: b.name.clone(), file: ir.sheets[b.child].file.clone(), at, size: (br.0 - at.0, br.1 - at.1), pins, child: b.child });
    }

    // ---------------------------------------------------------------- drawing (no electrical meaning)
    let gf = |q: (f64, f64)| -> Value { json!([(q.0 / g as f64 * 100.0).round() / 100.0, (q.1 / g as f64 * 100.0).round() / 100.0]) };
    for (sheet, gr) in &ir.graphics {
        let Some(doc) = docs.get_mut(*sheet) else { continue };
        let v = match gr.kind.as_str() {
            "text" => {
                if gr.text.trim().is_empty() {
                    continue;
                }
                json!({ "kind": "text", "at": gf(gr.pts[0]), "text": gr.text, "size": ((gr.size / g as f64) * 100.0).round() / 100.0 })
            }
            "rect" => {
                let mut o = json!({ "kind": "rect", "at": gf(gr.pts[0]), "to": gf(gr.pts[1]) });
                if !gr.text.is_empty() {
                    o["text"] = json!(gr.text);
                }
                o
            }
            "circle" => json!({ "kind": "circle", "at": gf(gr.pts[0]), "size": ((gr.size / g as f64) * 100.0).round() / 100.0 }),
            "arc" => json!({ "kind": "arc", "at": gf(gr.pts[0]), "pts": gr.pts.iter().map(|q| gf(*q)).collect::<Vec<_>>(), "to": gf(gr.pts[2]) }),
            "line" if gr.pts.len() == 2 => json!({ "kind": "line", "at": gf(gr.pts[0]), "to": gf(gr.pts[1]) }),
            _ => {
                if gr.pts.len() < 2 {
                    continue;
                }
                let mut o = json!({ "kind": "polyline", "at": gf(gr.pts[0]), "pts": gr.pts.iter().map(|q| gf(*q)).collect::<Vec<_>>() });
                if !gr.text.is_empty() {
                    o["text"] = json!(gr.text);
                }
                o
            }
        };
        doc.graphics.push(v);
    }

    // ---------------------------------------------------------------- wires, split where anything connects
    for w in &ir.wires {
        let (a, b) = (gp(w.a, g), gp(w.b, g));
        if a == b {
            continue;
        }
        let sheet = w.sheet;
        let mut cuts: Vec<Gp> = raster(a, b).into_iter().filter(|q| *q != a && *q != b && (extra_split[sheet].contains(q) || docs[sheet].occ.contains_key(q))).collect();
        cuts.insert(0, a);
        cuts.push(b);
        for s2 in cuts.windows(2) {
            if s2[0] != s2[1] {
                docs[sheet].wires.push([s2[0].0, s2[0].1, s2[1].0, s2[1].1]);
            }
        }
    }
    // dedupe wires
    for d in docs.iter_mut() {
        let mut seen = HashSet::new();
        d.wires.retain(|w| {
            let k = if (w[0], w[1]) <= (w[2], w[3]) { *w } else { [w[2], w[3], w[0], w[1]] };
            seen.insert(k)
        });
    }

    // ---------------------------------------------------------------- supplies for named rails nothing drives
    let mut added = Vec::new();
    if opts.add_supplies {
        added = add_supplies(ir, nl, &mut docs, &mut diags);
    }
    // part ids are unique per document or the circuit does not open at all ("Part id X is used twice"): EasyEDA power
    // symbols carry a short id that repeats across a big project, and a reference can be used twice by mistake
    for d in docs.iter_mut() {
        let mut taken: HashSet<String> = d.parts.iter().map(|p| p.id.clone()).collect();
        let mut seen: HashSet<String> = HashSet::new();
        for p in d.parts.iter_mut() {
            if seen.insert(p.id.clone()) {
                continue;
            }
            let mut k = 2;
            while taken.contains(&format!("{}_{k}", p.id)) {
                k += 1;
            }
            let new = format!("{}_{k}", p.id);
            if !p.id.starts_with('#') {
                diags.push(Diag::warning(codes::W_APPROX, format!("{} is used by two parts on one sheet. The second is named {new} here.", p.id), "Give the parts their own references in the source design.").part(&new));
            }
            taken.insert(new.clone());
            seen.insert(new.clone());
            p.id = new;
        }
    }
    Built { docs, grid: g, diags, added_supplies: added }
}

/// Grid points on a segment (axis-aligned or 45 degrees; other diagonals return the endpoints only).
pub fn raster(a: Gp, b: Gp) -> Vec<Gp> {
    // i64 so a corrupt coordinate (saturated grid point) cannot overflow the difference
    let (dx, dy) = (b.0 as i64 - a.0 as i64, b.1 as i64 - a.1 as i64);
    let n = dx.abs().max(dy.abs());
    if n == 0 {
        return vec![a];
    }
    // a wire longer than any real sheet (100 000 grid units = 127 m): endpoints only, instead of
    // allocating a point per grid unit for a corrupt coordinate
    if n > MAX_RASTER || (dx != 0 && dy != 0 && dx.abs() != dy.abs()) {
        return vec![a, b];
    }
    let (sx, sy) = (dx.signum() as i32, dy.signum() as i32);
    (0..=n as i32).map(|k| (a.0 + sx * k, a.1 + sy * k)).collect()
}

/// Longest segment [`raster`] expands point by point (grid units).
const MAX_RASTER: i64 = 100_000;

fn place_two(pl: &mut Placer, src: &[Option<Gp>], nets: &[usize], center: Gp, vertical: bool) -> Vec<Gp> {
    if let (Some(a), Some(b)) = (src[0], src[1]) {
        let d = (a.0 - b.0).abs().max((a.1 - b.1).abs());
        if d >= 2 && pl.ok(a, nets[0]) && pl.ok(b, nets[1]) {
            return vec![a, b];
        }
    }
    // one source pin known: extend 4 units away along the free axis
    let offs: [Gp; 2] = if vertical { [(0, -2), (0, 2)] } else { [(-2, 0), (2, 0)] };
    let lay: Vec<Gp> = offs.to_vec();
    place_fixed(pl, &lay, src, nets, center, (0, false))
}

fn place_fixed(pl: &mut Placer, offs: &[Gp], src: &[Option<Gp>], nets: &[usize], center: Gp, expect: (i32, bool)) -> Vec<Gp> {
    let mut best: Option<((i32, i32, i32, i32), Vec<Gp>)> = None;
    let consider = |pins: Vec<Gp>, o: (i32, bool), best: &mut Option<((i32, i32, i32, i32), Vec<Gp>)>, pl: &Placer| {
        // distinct points
        let mut seen = HashSet::new();
        if !pins.iter().all(|p| seen.insert(*p)) {
            return;
        }
        if !pins.iter().enumerate().all(|(k, &p)| pl.ok(p, nets[k])) {
            return;
        }
        let exact = pins.iter().enumerate().filter(|(k, p)| src[*k] == Some(**p)).count() as i32;
        let dist: i32 = pins.iter().enumerate().filter_map(|(k, p)| src[k].map(|s| manh(s, *p))).sum();
        let ori = if o == expect { 0 } else { 1 };
        let far = manh(pins[0], center);
        let key = (exact, -dist, -ori, -far);
        if best.as_ref().map(|b| key > b.0).unwrap_or(true) {
            *best = Some((key, pins));
        }
    };
    let orients: Vec<(i32, bool)> = (0..8).map(|o| (o % 4, o >= 4)).collect();
    for &o in &orients {
        let t: Vec<Gp> = offs.iter().map(|&p| symbols::orient(p, o.0, o.1)).collect();
        let mut origins: Vec<Gp> = Vec::new();
        for (k, s) in src.iter().enumerate() {
            if let Some(s) = s {
                origins.push((s.0 - t[k].0, s.1 - t[k].1));
            }
        }
        if origins.is_empty() {
            origins.push(center);
        }
        origins.sort();
        origins.dedup();
        for org in origins {
            let pins: Vec<Gp> = t.iter().map(|p| (org.0 + p.0, org.1 + p.1)).collect();
            consider(pins, o, &mut best, pl);
        }
    }
    if let Some((_, pins)) = best {
        return pins;
    }
    // nothing fits at a source-aligned origin: search outward from the symbol position
    let t: Vec<Gp> = offs.iter().map(|&p| symbols::orient(p, expect.0, expect.1)).collect();
    for r in 1..60 {
        for dx in -r..=r {
            for dy in [-r, r] {
                for (x, y) in [(dx, dy), (dy, dx)] {
                    let org = (center.0 + x, center.1 + y);
                    let pins: Vec<Gp> = t.iter().map(|p| (org.0 + p.0, org.1 + p.1)).collect();
                    let mut seen = HashSet::new();
                    if pins.iter().all(|p| seen.insert(*p)) && pins.iter().enumerate().all(|(k, &p)| pl.ok(p, nets[k])) {
                        return pins;
                    }
                }
            }
        }
    }
    t.iter().map(|p| (center.0 + p.0 + 200, center.1 + p.1)).collect()
}

/// L-shaped route from the source pin `s` to our pin `p` through points free for `net`.
fn route(pl: &Placer, s: Gp, p: Gp, net: usize) -> Option<Vec<Gp>> {
    let mut cands: Vec<Vec<Gp>> = Vec::new();
    if s.0 == p.0 || s.1 == p.1 {
        cands.push(vec![s, p]);
    }
    cands.push(vec![s, (p.0, s.1), p]);
    cands.push(vec![s, (s.0, p.1), p]);
    for path in cands {
        let mut ok = true;
        for w in path.windows(2) {
            if w[0] == w[1] {
                continue;
            }
            for q in raster(w[0], w[1]) {
                if q == s || q == p {
                    continue;
                }
                if !pl.free_for(q, net) || pl.occ.contains_key(&q) {
                    ok = false;
                    break;
                }
            }
            if !ok {
                break;
            }
        }
        if ok {
            let mut v: Vec<Gp> = Vec::new();
            for q in path {
                if v.last() != Some(&q) {
                    v.push(q);
                }
            }
            return Some(v);
        }
    }
    None
}

fn add_supplies(ir: &Ir, nl: &Netlist, docs: &mut [EDoc], diags: &mut Vec<Diag>) -> Vec<String> {
    // power nets with a voltage in the name and no source part on them
    // nets something in the circuit already drives: sources, regulator outputs, switcher outputs behind an inductor
    let mut driven: HashSet<usize> = HashSet::new();
    let mut sw_nets: HashSet<usize> = HashSet::new();
    for d in docs.iter() {
        for p in &d.parts {
            let names = symbols::layout(&p.ty, p.variant.as_deref(), &p.p).map(|l| l.names).unwrap_or_default();
            for (k, &n) in p.nets.iter().enumerate() {
                let nm = names.get(k).map(|s| s.to_ascii_uppercase()).unwrap_or_default();
                match p.ty.as_str() {
                    // either pin of a two-pin source sets a rail: a source drawn with its + pin on ground and its - pin on
                    // the -5V rail drives that rail (KiCad's generic_opamp_bip demo got a second -5 V source: a source loop)
                    "vdc" | "vsin" | "vpulse" | "vpwl" | "battery" => {
                        driven.insert(n);
                    }
                    "psu_module" if k == 0 => {
                        driven.insert(n);
                    }
                    "ldo" | "reg" | "loadsw" | "boostic" | "chgctl" | "charger" if nm == "OUT" || nm == "VOUT" || nm == "BAT" => {
                        driven.insert(n);
                    }
                    "buckic" | "boostic" if nm == "SW" => {
                        sw_nets.insert(n);
                    }
                    _ => {}
                }
            }
        }
    }
    for d in docs.iter() {
        for p in d.parts.iter().filter(|p| p.ty == "ind" || p.ty == "diode") {
            if p.nets.len() == 2 {
                if sw_nets.contains(&p.nets[0]) {
                    driven.insert(p.nets[1]);
                }
                if sw_nets.contains(&p.nets[1]) {
                    driven.insert(p.nets[0]);
                }
            }
        }
    }
    // nets joined at DC by inductors, ferrites, fuses, links and net ties are one rail for this purpose:
    // two sources on such a pair would form a source-inductor loop
    let mut adj: HashMap<usize, Vec<usize>> = HashMap::new();
    for d in docs.iter() {
        for p in &d.parts {
            let low_z = matches!(p.ty.as_str(), "ind" | "ferrite" | "fuse" | "pptc" | "jumper" | "net_tie" | "cmc") || (p.ty == "res" && p.p.get("r").and_then(|v| v.as_f64()).map(|r| r < 1.0).unwrap_or(false));
            if !low_z {
                continue;
            }
            let pairs: Vec<(usize, usize)> = if p.ty == "cmc" && p.nets.len() == 4 { vec![(p.nets[0], p.nets[1]), (p.nets[2], p.nets[3])] } else { p.nets.windows(2).map(|w| (w[0], w[1])).collect() };
            for (a, b) in pairs {
                if a != NO_NET && b != NO_NET {
                    adj.entry(a).or_default().push(b);
                    adj.entry(b).or_default().push(a);
                }
            }
        }
    }
    let spread = |driven: &mut HashSet<usize>, start: usize| {
        let mut stack = vec![start];
        while let Some(n) = stack.pop() {
            if driven.insert(n) || n == start {
                for &m in adj.get(&n).map(|v| v.as_slice()).unwrap_or(&[]) {
                    if !driven.contains(&m) {
                        stack.push(m);
                    }
                }
            }
        }
    };
    for n in driven.clone() {
        spread(&mut driven, n);
    }
    let mut names: BTreeMap<String, usize> = BTreeMap::new();
    for s in &ir.syms {
        if s.power.is_none() {
            continue;
        }
        let nm = clean_name(&netlist::power_net_name(s));
        if netlist::is_ground_name(&nm) || netlist::is_other_ground_name(&nm) {
            continue;
        }
        if let Some(p) = s.pins.first() {
            let n = nl.point_net.get(&(s.sheet, p.at)).copied().unwrap_or(NO_NET);
            names.entry(nm).or_insert(n);
        }
    }
    // the root drawing extent, to put the sources beside it
    let root = &mut docs[0];
    let mut xs: Vec<i32> = Vec::new();
    let mut ys: Vec<i32> = Vec::new();
    for w in &root.wires {
        xs.extend([w[0], w[2]]);
        ys.extend([w[1], w[3]]);
    }
    for q in root.parts.iter().flat_map(|p| p.pins.iter()).chain(root.labels.iter().map(|l| &l.1)).chain(root.globals.iter().map(|l| &l.1)).chain(root.power.iter().map(|l| &l.1)).chain(root.occ.keys()) {
        xs.push(q.0);
        ys.push(q.1);
    }
    for sh in &root.sheets {
        xs.push(sh.at.0 + sh.size.0);
        ys.push(sh.at.1);
    }
    let maxx = xs.iter().copied().max().unwrap_or(0);
    let miny = ys.iter().copied().min().unwrap_or(0);
    let mut out = Vec::new();
    let mut k = 0;
    for (nm, net) in names {
        if driven.contains(&net) {
            continue;
        }
        let up = nm.to_ascii_uppercase();
        let known = if matches!(up.as_str(), "VBUS" | "VUSB" | "USB_VBUS" | "VBUS_IN" | "USB_5V") { Some(5.0) } else { None };
        let Some(v) = crate::values::voltage_in(&nm).or(known) else { continue };
        if v.abs() < 0.3 || v.abs() > 1000.0 {
            continue;
        }
        let x = maxx + 12 + 6 * (k % 8);
        let y = miny + 10 * (k / 8);
        k += 1;
        let id = format!("V_{}", nm.trim_start_matches('+').replace(['.', ' ', '/'], "_"));
        let (top, bot) = ((x, y), (x, y + 4));
        root.parts.push(EPart { id: id.clone(), ty: "vdc".into(), variant: None, pins: vec![top, bot], nets: vec![net, GND_NET], p: [("v".to_string(), json!(v))].into_iter().collect(), src: [("added".to_string(), json!(format!("rail {nm} has no source in the schematic")))].into_iter().collect() });
        root.power.push((nm.clone(), top, "bar".into()));
        spread(&mut driven, net);
        root.parts.push(EPart { id: format!("#GND_{id}"), ty: "gnd".into(), variant: None, pins: vec![bot], nets: vec![GND_NET], p: Map::new(), src: Map::new() });
        out.push(format!("{id} = {v} V on {nm}"));
        diags.push(Diag::warning(codes::W_NET, format!("Added {id}: {v} V on rail {nm}, because nothing in the schematic drives it."), "Delete it, or replace it with your real supply.").part(&id));
    }
    out
}

/// Serialise the document tree rooted at sheet 0.
/// Parts placed with a symbol of their own (LTspice drawings): `src._symbol`, `_symPins`, `_symdoc` become the part's
/// `symbol` / `symPins` and the document's `symbols` entry.
fn lift_symbols(parts: &mut [Value]) -> Map<String, Value> {
    let mut symbols = Map::new();
    for p in parts.iter_mut() {
        let Some(o) = p.as_object_mut() else { continue };
        let Some(src) = o.get_mut("src").and_then(|s| s.as_object_mut()) else { continue };
        let (Some(id), Some(pins), Some(doc)) = (src.remove("_symbol"), src.remove("_symPins"), src.remove("_symdoc")) else { continue };
        if let Some(k) = id.as_str() {
            symbols.insert(k.to_string(), doc);
        }
        o.insert("symbol".into(), id);
        o.insert("symPins".into(), pins);
    }
    symbols
}

pub fn to_json(b: &Built, name: &str, meta: &Map<String, Value>) -> Value {
    fn doc(b: &Built, i: usize, name: &str) -> Value {
        let d = &b.docs[i];
        let parts: Vec<Value> = d
            .parts
            .iter()
            .map(|p| {
                let mut o = Map::new();
                o.insert("id".into(), json!(p.id));
                o.insert("type".into(), json!(p.ty));
                if let Some(v) = &p.variant {
                    o.insert("variant".into(), json!(v));
                }
                o.insert("pins".into(), json!(p.pins.iter().map(|q| [q.0, q.1]).collect::<Vec<_>>()));
                o.insert("p".into(), Value::Object(p.p.clone()));
                if !p.src.is_empty() {
                    o.insert("src".into(), Value::Object(p.src.clone()));
                }
                Value::Object(o)
            })
            .collect();
        let mut parts = parts;
        let symbols = lift_symbols(&mut parts);
        let mut o = Map::new();
        o.insert("bsc".into(), json!(1));
        o.insert("name".into(), json!(if i == 0 { name.to_string() } else { d.name.clone() }));
        o.insert("parts".into(), Value::Array(parts));
        if !symbols.is_empty() {
            o.insert("symbols".into(), Value::Object(symbols));
        }
        o.insert("wires".into(), json!(d.wires));
        o.insert("labels".into(), json!(d.labels.iter().map(|(n, q)| json!({"name": n, "at": [q.0, q.1]})).collect::<Vec<_>>()));
        o.insert("probes".into(), json!([]));
        if !d.globals.is_empty() {
            o.insert("globals".into(), json!(d.globals.iter().map(|(n, q)| json!({"name": n, "at": [q.0, q.1]})).collect::<Vec<_>>()));
        }
        if !d.power.is_empty() {
            o.insert("power".into(), json!(d.power.iter().map(|(n, q, s)| json!({"net": n, "at": [q.0, q.1], "style": s})).collect::<Vec<_>>()));
        }
        if !d.ports.is_empty() {
            o.insert("ports".into(), json!(d.ports.iter().map(|(n, q)| json!({"name": n, "at": [q.0, q.1]})).collect::<Vec<_>>()));
        }
        if !d.graphics.is_empty() {
            o.insert("graphics".into(), Value::Array(d.graphics.clone()));
        }
        if !d.sheets.is_empty() {
            let sh: Vec<Value> = d
                .sheets
                .iter()
                .map(|s| {
                    // the child is embedded: its source schematic is `source`, never `file` (a .bsc sheet file the
                    // editor would write the child to on save, over the KiCad file)
                    json!({
                        "id": s.id, "name": s.name, "source": s.file,
                        "at": [s.at.0, s.at.1], "size": [s.size.0, s.size.1],
                        "pins": s.pins.iter().map(|(n, side, off)| json!({"name": n, "side": side.to_string(), "offset": off})).collect::<Vec<_>>(),
                        "doc": doc(b, s.child, &s.name),
                    })
                })
                .collect();
            o.insert("sheets".into(), Value::Array(sh));
        }
        Value::Object(o)
    }
    let mut root = doc(b, 0, name);
    if let Value::Object(o) = &mut root {
        o.insert("import".into(), Value::Object(meta.clone()));
    }
    root
}

/// One flat document (no `sheets` / `globals` / `power` / `ports`), the way ui/src/editor/flatten.ts flattens:
/// instance prefixes "S1/R3", one coordinate block per sheet instance, ports and sheet pins joined by the label
/// "S1:NAME", global labels and power flags as plain labels named after the net. For engines and tools that do
/// not read the hierarchical keys yet.
pub fn to_json_flat(b: &Built, name: &str, meta: &Map<String, Value>) -> Value {
    const BLOCK: i32 = 4000;
    let mut parts = Vec::new();
    let mut wires: Vec<[i32; 4]> = Vec::new();
    let mut labels: Vec<Value> = Vec::new();
    let mut graphics: Vec<Value> = Vec::new();
    let mut block = 0;
    fn walk(b: &Built, i: usize, prefix: &str, off: (i32, i32), block: &mut i32, parts: &mut Vec<Value>, wires: &mut Vec<[i32; 4]>, labels: &mut Vec<Value>, graphics: &mut Vec<Value>) {
        let d = &b.docs[i];
        let p = |q: Gp| [q.0 + off.0, q.1 + off.1];
        for pt in &d.parts {
            let mut o = Map::new();
            o.insert("id".into(), json!(format!("{prefix}{}", pt.id)));
            o.insert("type".into(), json!(pt.ty));
            if let Some(v) = &pt.variant {
                o.insert("variant".into(), json!(v));
            }
            o.insert("pins".into(), json!(pt.pins.iter().map(|q| p(*q)).collect::<Vec<_>>()));
            o.insert("p".into(), Value::Object(pt.p.clone()));
            if !pt.src.is_empty() {
                o.insert("src".into(), Value::Object(pt.src.clone()));
            }
            parts.push(Value::Object(o));
        }
        for w in &d.wires {
            wires.push([w[0] + off.0, w[1] + off.1, w[2] + off.0, w[3] + off.1]);
        }
        for (n, q) in &d.labels {
            labels.push(json!({"name": format!("{prefix}{n}"), "at": p(*q)}));
        }
        for (n, q) in &d.globals {
            labels.push(json!({"name": n, "at": p(*q)}));
        }
        for (n, q, _) in &d.power {
            labels.push(json!({"name": n, "at": p(*q)}));
        }
        if !prefix.is_empty() {
            for (n, q) in &d.ports {
                labels.push(json!({"name": format!("{}:{n}", &prefix[..prefix.len() - 1]), "at": p(*q)}));
            }
        }
        for g in &d.graphics {
            let mut g = g.clone();
            for k in ["at", "to"] {
                if let Some(a) = g.get(k).and_then(|x| x.as_array()).cloned() {
                    if a.len() == 2 {
                        g[k] = json!([a[0].as_f64().unwrap_or(0.0) + off.0 as f64, a[1].as_f64().unwrap_or(0.0) + off.1 as f64]);
                    }
                }
            }
            if let Some(pts) = g.get("pts").and_then(|x| x.as_array()).cloned() {
                g["pts"] = json!(pts.iter().map(|q| json!([q[0].as_f64().unwrap_or(0.0) + off.0 as f64, q[1].as_f64().unwrap_or(0.0) + off.1 as f64])).collect::<Vec<_>>());
            }
            graphics.push(g);
        }
        for s in &d.sheets {
            let cp = format!("{prefix}{}/", s.id);
            for (n, side, o) in &s.pins {
                let q = match side {
                    'r' => (s.at.0 + s.size.0, s.at.1 + o),
                    't' => (s.at.0 + o, s.at.1),
                    'b' => (s.at.0 + o, s.at.1 + s.size.1),
                    _ => (s.at.0, s.at.1 + o),
                };
                labels.push(json!({"name": format!("{}:{n}", &cp[..cp.len() - 1]), "at": p(q)}));
            }
            graphics.push(json!({"kind": "rect", "at": p(s.at), "to": p((s.at.0 + s.size.0, s.at.1 + s.size.1)), "text": s.name}));
            *block += 1;
            let child_off = (*block * BLOCK, 0);
            walk(b, s.child, &cp, child_off, block, parts, wires, labels, graphics);
        }
    }
    walk(b, 0, "", (0, 0), &mut block, &mut parts, &mut wires, &mut labels, &mut graphics);
    let symbols = lift_symbols(&mut parts);
    let mut o = Map::new();
    o.insert("bsc".into(), json!(1));
    o.insert("name".into(), json!(name));
    o.insert("parts".into(), Value::Array(parts));
    if !symbols.is_empty() {
        o.insert("symbols".into(), Value::Object(symbols));
    }
    o.insert("wires".into(), json!(wires));
    o.insert("labels".into(), Value::Array(labels));
    o.insert("probes".into(), json!([]));
    if !graphics.is_empty() {
        o.insert("graphics".into(), Value::Array(graphics));
    }
    o.insert("import".into(), Value::Object(meta.clone()));
    Value::Object(o)
}
