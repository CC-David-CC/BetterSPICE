//! Draw a netlist as a schematic: BetterSPICE parts on their own symbols, connected by wires (never label ties),
//! ground symbols under the grounded pins, a label on every named net.
//!
//! Used by the SPICE netlist reader (no drawing in the source: the parts are placed in signal-flow columns, sources on
//! the left, and the placement is improved by a deterministic annealing on wire length) and by the Multisim reader
//! (the source positions are kept, scaled to our grid, with each part turned to match the source pins).
//!
//! Wires come from a maze router on the grid: a wire leaves a pin along the pin's direction, never enters a part body,
//! never runs along or bends on another net's wire, never touches another net's pin, and crosses other wires only
//! straight through. A net that finds no path at the chosen spacing makes the whole sheet spread out and route again,
//! while a wider sheet leaves fewer nets unrouted; the attempt with the fewest unrouted nets is kept.
//! The output is the neutral schematic ([`Ir`]) the KiCad and EasyEDA readers produce, so the rest of the pipeline
//! (matching by the `BS.*` fields, emission, the import check, the report) is shared.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap, HashMap, HashSet};
use std::sync::OnceLock;

use serde_json::{Map, Value};

use crate::diag::{codes, Diag};
use crate::ir::*;
use crate::symbols;

/// Placement from the source drawing (Multisim): the part centre and where each of our pins sat, in source units.
#[derive(Clone, Debug, Default)]
pub struct Hint {
    pub at: (f64, f64),
    pub pins: Vec<Option<(f64, f64)>>,
}

/// One BetterSPICE part from a netlist.
#[derive(Clone, Debug, Default)]
pub struct NPart {
    pub id: String,
    pub ty: String,
    pub variant: Option<String>,
    /// Our pin names, DEVICES.md order.
    pub pins: Vec<String>,
    /// Net key of each pin ("0" ground; "" left open).
    pub nets: Vec<String>,
    pub p: Map<String, Value>,
    /// 1.0 exact, below 0.75 approximated (the report says so with `rule`).
    pub confidence: f32,
    pub rule: String,
    /// What it was in the source, for the report ("SPICE R", "Multisim RESISTOR_VIRTUAL").
    pub symbol: String,
    pub value: String,
    pub line: usize,
    pub warnings: Vec<String>,
    /// Move pin `k` of part `id` to net `n` (an F/H sense port put in series with a source that stays).
    pub relink: Option<(String, usize, String)>,
    pub hint: Option<Hint>,
    /// Placed as a box with no physics, for this reason.
    pub unmatched: Option<String>,
}

/// A source element that is not imported (with why): listed in the report, never dropped silently.
#[derive(Clone, Debug, Default)]
pub struct Skipped {
    pub id: String,
    pub symbol: String,
    pub reason: String,
}

/// A voltage probe to add on a net (Multisim oscilloscope channels, voltmeters).
#[derive(Clone, Debug, Default)]
pub struct Probe {
    pub net: String,
    pub label: String,
}

#[derive(Debug, Default)]
pub struct Circuit {
    pub title: String,
    pub file: String,
    /// "spice", "multisim"
    pub format: String,
    pub parts: Vec<NPart>,
    pub skipped: Vec<Skipped>,
    pub notes: Vec<Diag>,
    pub sim: Option<Value>,
    pub grounds: BTreeSet<String>,
    pub probes: Vec<Probe>,
    /// Net key -> display name (Multisim net names keep their case); default: the key.
    pub net_names: BTreeMap<String, String>,
    /// Nets the source draws with supply symbols (Multisim VCC / VDD ...): drawn with power flags.
    pub flag_nets: BTreeSet<String>,
    /// Readings the source saved with the file (Multisim probes): (probe label, net key, text as shown).
    pub readings: Vec<(String, String, String)>,
}

/// The drawn schematic plus where each net can be probed (grid units).
pub struct Drawn {
    pub ir: Ir,
    pub net_point: HashMap<String, (i32, i32)>,
    /// Power flags drawn below their pin (turned upside down: `rot` 2 in the document).
    pub flags_down: Vec<(i32, i32)>,
}

/// How the sheet-spreading retry loop of [`draw`] went: the failed-net count of every routing attempt it made, and the
/// attempt whose drawing is kept.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Attempts {
    /// Failed nets per attempt, in attempt order: the nets with a pin that found no free path. A placement overlap also
    /// ranks an attempt down, but it is not a failed net and is not counted here.
    pub failed: Vec<usize>,
    /// The attempt whose drawing is emitted: the earliest attempt with the fewest failed nets (a placement overlap ranks
    /// with the failed nets). It is attempt 0 on every measured netlist deck that leaves nets unrouted.
    pub emitted: usize,
}

/// IR units per grid unit (a multiple of 10 keeps emit's grid choice exact).
const U: i64 = 10;

type Gp = (i32, i32);

// ------------------------------------------------------------------------------------------------ symbol bodies

#[derive(Clone)]
struct Row {
    ty: String,
    variants: Vec<String>,
    pins: Vec<Gp>,
    centred: Option<(f64, f64)>,
    boxed: Option<[f64; 4]>,
}

fn rows() -> &'static Vec<Row> {
    static R: OnceLock<Vec<Row>> = OnceLock::new();
    R.get_or_init(|| {
        let doc = include_str!("../../../docs/SYMBOLS.md");
        let mut out = Vec::new();
        let mut on = false;
        let pnum = |s: &str| -> Vec<(f64, f64)> {
            let mut v = Vec::new();
            let mut rest = s;
            while let Some(a) = rest.find('(') {
                let Some(b) = rest[a..].find(')') else { break };
                let inner = &rest[a + 1..a + b];
                let xy: Vec<f64> = inner.split(',').filter_map(|t| t.trim().parse().ok()).collect();
                if xy.len() == 2 {
                    v.push((xy[0], xy[1]));
                }
                rest = &rest[a + b + 1..];
            }
            v
        };
        for line in doc.lines() {
            if line.starts_with("## Fixed and two-pin layouts") {
                on = true;
                continue;
            }
            if on && line.starts_with("## ") {
                break;
            }
            if !on || !line.starts_with("| `") {
                continue;
            }
            let cells: Vec<&str> = line.trim().trim_matches('|').split('|').map(|c| c.trim()).collect();
            if cells.len() < 4 {
                continue;
            }
            let ty = cells[0].trim_matches('`').to_string();
            let variants = cells[1].split(',').map(|v| v.trim().trim_matches('`').to_string()).filter(|v| !v.is_empty() && v != "–").collect();
            let pins = pnum(cells[2]).iter().map(|&(x, y)| (x as i32, y as i32)).collect();
            let ext = cells[3];
            let mut centred = None;
            let mut boxed = None;
            if let Some(r) = ext.strip_prefix("centred, ") {
                // "1.6 long × 1 wide"
                let n: Vec<f64> = r.split(|c: char| !(c.is_ascii_digit() || c == '.')).filter_map(|t| t.parse().ok()).collect();
                if n.len() >= 2 {
                    centred = Some((n[0], n[1]));
                }
            } else {
                let b = pnum(ext);
                if b.len() == 2 {
                    boxed = Some([b[0].0, b[0].1, b[1].0, b[1].1]);
                }
            }
            out.push(Row { ty, variants, pins, centred, boxed });
        }
        out
    })
}

/// Body box at rotation 0 relative to the origin, for the layout's base offsets.
fn body_local(ty: &str, variant: Option<&str>, offs: &[Gp], two: bool, vertical: bool) -> [f64; 4] {
    let rs: Vec<&Row> = rows().iter().filter(|r| r.ty == ty).collect();
    let pick = variant.and_then(|v| rs.iter().find(|r| r.variants.iter().any(|x| x == v)).copied()).or_else(|| rs.first().copied());
    if two {
        let (l, w) = pick.and_then(|r| r.centred).unwrap_or((1.6, 1.0));
        return if vertical { [-w / 2.0, -l / 2.0, w / 2.0, l / 2.0] } else { [-l / 2.0, -w / 2.0, l / 2.0, w / 2.0] };
    }
    if let Some(b) = rs.iter().find(|r| r.boxed.is_some() && r.pins.len() == offs.len() && r.pins.iter().zip(offs).all(|(a, b)| a == b) && variant.is_none_or(|v| r.variants.is_empty() || r.variants.iter().any(|x| x == v) || true)).and_then(|r| r.boxed) {
        return b;
    }
    // a generic IC box: inside the pins, a unit above and below the outer rows
    let (x0, x1) = (offs.iter().map(|p| p.0).min().unwrap_or(-2), offs.iter().map(|p| p.0).max().unwrap_or(2));
    let (y0, y1) = (offs.iter().map(|p| p.1).min().unwrap_or(-2), offs.iter().map(|p| p.1).max().unwrap_or(2));
    let side_pins = offs.iter().any(|p| p.0 == x0 || p.0 == x1);
    let tb_pins = offs.iter().any(|p| (p.1 == y0 || p.1 == y1) && p.0 != x0 && p.0 != x1);
    let (bx0, bx1) = if side_pins { (x0 as f64 + 1.0, x1 as f64 - 1.0) } else { (x0 as f64 - 1.0, x1 as f64 + 1.0) };
    let (by0, by1) = if tb_pins { (y0 as f64 + 1.0, y1 as f64 - 1.0) } else { (y0 as f64 - 1.0, y1 as f64 + 1.0) };
    [bx0.min(bx1), by0.min(by1), bx0.max(bx1), by0.max(by1)]
}

fn tf_box(b: [f64; 4], rot: i32, mirror: bool) -> [f64; 4] {
    let f = |x: f64, y: f64| -> (f64, f64) {
        let x = if mirror { -x } else { x };
        match rot.rem_euclid(4) {
            1 => (-y, x),
            2 => (-x, -y),
            3 => (y, -x),
            _ => (x, y),
        }
    };
    let (a, c) = (f(b[0], b[1]), f(b[2], b[3]));
    [a.0.min(c.0), a.1.min(c.1), a.0.max(c.0), a.1.max(c.1)]
}

// ------------------------------------------------------------------------------------------------ placed parts

#[derive(Clone)]
struct Pl {
    offs: Vec<Gp>,
    two: bool,
    vertical_base: bool,
    body0: [f64; 4],
    at: Gp,
    rot: i32,
    mirror: bool,
}

impl Pl {
    fn pins(&self) -> Vec<Gp> {
        self.offs.iter().map(|&o| {
            let q = symbols::orient(o, self.rot, self.mirror);
            (self.at.0 + q.0, self.at.1 + q.1)
        }).collect()
    }
    fn body(&self) -> [f64; 4] {
        let b = tf_box(self.body0, self.rot, self.mirror);
        [b[0] + self.at.0 as f64, b[1] + self.at.1 as f64, b[2] + self.at.0 as f64, b[3] + self.at.1 as f64]
    }
    /// Outward direction of each pin: the side of the body it sits on.
    fn exits(&self) -> Vec<Gp> {
        let b = self.body();
        self.pins()
            .iter()
            .map(|&(x, y)| {
                let (x, y) = (x as f64, y as f64);
                let d = [x - b[0], b[2] - x, y - b[1], b[3] - y];
                let k = (0..4).min_by(|&i, &j| d[i].total_cmp(&d[j])).unwrap_or(0);
                [(-1, 0), (1, 0), (0, -1), (0, 1)][k]
            })
            .collect()
    }
    /// Extent including the pins.
    fn extent(&self) -> [f64; 4] {
        let mut b = self.body();
        for (x, y) in self.pins() {
            b[0] = b[0].min(x as f64);
            b[1] = b[1].min(y as f64);
            b[2] = b[2].max(x as f64);
            b[3] = b[3].max(y as f64);
        }
        b
    }
}

fn new_pl(np: &NPart) -> Option<Pl> {
    let l = symbols::layout(&np.ty, np.variant.as_deref(), &np.p)?;
    if l.names.len() != np.pins.len() {
        return None;
    }
    let vertical = l.two && l.vertical;
    let offs: Vec<Gp> = if l.two { if vertical { vec![(0, -2), (0, 2)] } else { vec![(-2, 0), (2, 0)] } } else { l.pins.clone() };
    let body0 = body_local(&np.ty, np.variant.as_deref(), &offs, l.two, vertical);
    Some(Pl { offs, two: l.two, vertical_base: vertical, body0, at: (0, 0), rot: 0, mirror: false })
}

// ------------------------------------------------------------------------------------------------ the drawing

/// Routing attempts at most. Each retry spreads the sheet wider (1.35x, then 1.25x), which only pays while the wider
/// sheet leaves fewer nets unrouted; the measured netlist decks leave more on every retry, so one non-improving retry
/// ends the loop and the attempt with the fewest unrouted nets is kept.
const MAX_ATTEMPTS: usize = 6;

/// Failed-net counts in a row that may fail to improve on the best attempt before the retry loop stops. One: on the
/// measured netlist decks a retry never left fewer nets unrouted, and a wider sheet only made the capped routes slower.
const STOP_AFTER_NON_IMPROVEMENTS: usize = 1;

/// Draw the circuit as a schematic. [`draw_with_attempts`] also reports how the retry loop went.
pub fn draw(c: &Circuit) -> (Drawn, Vec<Diag>) {
    let (drawn, diags, _) = draw_with_attempts(c);
    (drawn, diags)
}

/// Draw the circuit as a schematic, and report the sheet-spreading retry loop: how many routing attempts were made, the
/// failed nets of each, and which attempt's drawing is returned (see [`Attempts`]).
pub fn draw_with_attempts(c: &Circuit) -> (Drawn, Vec<Diag>, Attempts) {
    let mut diags = Vec::new();
    // parts we can draw
    let mut parts: Vec<(usize, Pl)> = Vec::new();
    for (i, np) in c.parts.iter().enumerate() {
        match new_pl(np) {
            Some(pl) => parts.push((i, pl)),
            None => diags.push(Diag::warning(codes::W_UNMATCHED, format!("{}: no symbol layout for type '{}' with {} pins: the part is left out of the drawing.", np.id, np.ty, np.pins.len()), "Report this to the importer maintainers.").part(&np.id)),
        }
    }
    // nets: key -> members (index into parts, pin)
    let mut nets: BTreeMap<String, Vec<(usize, usize)>> = BTreeMap::new();
    let mut open_k = 0;
    let mut keys: Vec<Vec<String>> = Vec::new();
    for (pi, (i, _)) in parts.iter().enumerate() {
        let mut ks = Vec::new();
        for (k, n) in c.parts[*i].nets.iter().enumerate() {
            let key = if n.is_empty() {
                open_k += 1;
                format!("~open{open_k}")
            } else {
                n.clone()
            };
            nets.entry(key.clone()).or_default().push((pi, k));
            ks.push(key);
        }
        keys.push(ks);
    }
    // supply rails with a name (VCC, vdd, vee ...) and three or more pins: a power flag at each pin instead of long wires
    let mut flag_nets: BTreeSet<String> = rail_nets(c, &parts).into_iter().filter(|k| nets.get(k).is_some_and(|m| m.len() >= 3) && !display(c, k).chars().all(|ch| ch.is_ascii_digit())).collect();
    flag_nets.extend(c.flag_nets.iter().filter(|k| nets.get(*k).is_some_and(|m| m.len() >= 2) && k.as_str() != "0").cloned());
    let hinted = parts.iter().filter(|(i, _)| c.parts[*i].hint.is_some()).count();
    let use_hints = hinted * 2 >= parts.len().max(1) && hinted > 0;
    let mut spread = 1.0f64;
    let mut best: Option<(usize, Routed, Vec<(usize, Pl)>)> = None;
    let mut attempt_state = Attempts::default();
    let mut non_improvements = 0usize;
    for attempt in 0..MAX_ATTEMPTS {
        let mut placed = parts.clone();
        // parts still overlapping after the pull-apart count as a failure: the sheet spreads out
        let mut overlap = false;
        if use_hints {
            overlap = !place_hinted(c, &mut placed, &keys, spread);
        } else {
            place_flow(c, &mut placed, &keys, &nets, spread);
        }
        let r = route_all(&placed, &keys, &nets, &flag_nets);
        let fails = r.failed.len() + if overlap { 1000 } else { 0 };
        attempt_state.failed.push(r.failed.len());
        let better = best.as_ref().is_none_or(|b| fails < b.0);
        if better {
            best = Some((fails, r, placed));
            attempt_state.emitted = attempt;
            non_improvements = 0;
        } else {
            non_improvements += 1;
        }
        if fails == 0 || non_improvements >= STOP_AFTER_NON_IMPROVEMENTS {
            break;
        }
        spread *= if attempt == 0 { 1.35 } else { 1.25 };
    }
    let (_, routed, placed) = best.expect("at least one attempt");
    // the IR
    let stem = c.file.rsplit(['/', '\\']).next().unwrap_or(&c.file);
    let mut ir = Ir {
        format: c.format.clone(),
        file: c.file.clone(),
        title: if c.title.is_empty() { stem.rsplit_once('.').map(|x| x.0).unwrap_or(stem).to_string() } else { c.title.clone() },
        iu_per_mm: U as f64 / 1.27,
        iu_per_grid: U,
        sheets: vec![SheetInst { path: "/".into(), file: c.file.clone(), name: "root".into(), parent: None, bbox: None }],
        ..Default::default()
    };
    let up = |p: Gp| -> Pt { (p.0 as i64 * U, p.1 as i64 * U) };
    for (pi, (i, pl)) in placed.iter().enumerate() {
        let np = &c.parts[*i];
        let pins = pl.pins();
        let ex = pl.exits();
        let mut fields: BTreeMap<String, String> = BTreeMap::new();
        fields.insert("BS.Device".into(), np.ty.clone());
        if let Some(v) = &np.variant {
            fields.insert("BS.Variant".into(), v.clone());
        }
        fields.insert("BS.Pins".into(), np.pins.join("\u{1f}"));
        fields.insert("BS.Params".into(), Value::Object(np.p.clone()).to_string());
        fields.insert("BS.Confidence".into(), np.confidence.to_string());
        fields.insert("BS.Rule".into(), np.rule.clone());
        if !np.warnings.is_empty() {
            fields.insert("BS.Warnings".into(), np.warnings.join("\u{1f}"));
        }
        if let Some(u) = &np.unmatched {
            fields.insert("BS.Unmatched".into(), u.clone());
        }
        let _ = pi;
        let spins: Vec<SymPin> = pins
            .iter()
            .enumerate()
            .map(|(k, &q)| SymPin {
                number: (k + 1).to_string(),
                name: np.pins[k].clone(),
                etype: "passive".into(),
                at: up(q),
                hidden: false,
                side: match ex[k] {
                    (-1, 0) => 'l',
                    (1, 0) => 'r',
                    (0, -1) => 't',
                    _ => 'b',
                },
            })
            .collect();
        let lib_pins = spins.iter().map(|p| LibPin { number: p.number.clone(), name: p.name.clone(), unit: 1, etype: p.etype.clone() }).collect();
        // KiCad's rotation convention (CCW degrees) for emit's orientation preference
        let rot = ((4 - pl.rot.rem_euclid(4)) % 4) * 90;
        ir.syms.push(Sym {
            sheet: 0,
            reference: np.id.clone(),
            unit: 1,
            unit_count: 1,
            lib_id: np.symbol.clone(),
            value: np.value.clone(),
            fields,
            at: up(pl.at),
            rot,
            mirror_x: false,
            mirror_y: pl.mirror,
            pins: spins,
            lib_pins,
            in_sim: true,
            src_id: if np.line > 0 { format!("line {}", np.line) } else { np.id.clone() },
            ..Default::default()
        });
    }
    // not imported: listed by the matcher as skipped (no pins, so nothing is drawn)
    for s in &c.skipped {
        let mut fields = BTreeMap::new();
        fields.insert("BS.Skip".into(), s.reason.clone());
        ir.syms.push(Sym { sheet: 0, reference: s.id.clone(), unit: 1, unit_count: 1, lib_id: s.symbol.clone(), fields, in_sim: false, src_id: s.id.clone(), ..Default::default() });
    }
    for (k, g) in routed.grounds.iter().enumerate() {
        let at = up(*g);
        let pin = SymPin { number: "1".into(), name: "0".into(), etype: "power_in".into(), at, hidden: false, side: 't' };
        ir.syms.push(Sym {
            sheet: 0,
            reference: format!("#GND{}", k + 1),
            unit: 1,
            unit_count: 1,
            lib_id: "ground".into(),
            value: "0".into(),
            at,
            pins: vec![pin],
            lib_pins: vec![LibPin { number: "1".into(), name: "0".into(), unit: 1, etype: "power_in".into() }],
            power: Some(PowerKind::Global),
            in_sim: true,
            src_id: "ground".into(),
            ..Default::default()
        });
    }
    for (k, (q, key, _)) in routed.flags.iter().enumerate() {
        let at = up(*q);
        let name = display(c, key);
        let pin = SymPin { number: "1".into(), name: name.clone(), etype: "power_in".into(), at, hidden: false, side: 'b' };
        ir.syms.push(Sym {
            sheet: 0,
            reference: format!("#PWR{}", k + 1),
            unit: 1,
            unit_count: 1,
            lib_id: "power".into(),
            value: name.clone(),
            at,
            pins: vec![pin],
            lib_pins: vec![LibPin { number: "1".into(), name, unit: 1, etype: "power_in".into() }],
            power: Some(PowerKind::Global),
            in_sim: true,
            src_id: "power".into(),
            ..Default::default()
        });
    }
    for (a, b, _) in &routed.wires {
        ir.wires.push(Wire { sheet: 0, a: up(*a), b: up(*b), net: None });
    }
    // labels: every net with a name (not a bare node number, not ground); and the label-pair fallback
    let mut net_point: HashMap<String, Gp> = HashMap::new();
    for (key, members) in &nets {
        if let Some(&(pi, k)) = members.first() {
            net_point.insert(key.clone(), placed[pi].1.pins()[k]);
        }
    }
    for (key, pts) in &routed.label_pairs {
        for q in pts {
            ir.labels.push(Label { sheet: 0, name: display(c, key), kind: LabelKind::Local, at: up(*q) });
        }
    }
    for (key, members) in &nets {
        if key == "0" || key.starts_with("~open") || routed.label_pairs.contains_key(key) || routed.flags.iter().any(|f| &f.1 == key) {
            continue;
        }
        let name = display(c, key);
        let numeric = name.chars().all(|ch| ch.is_ascii_digit());
        if numeric || name.contains('~') {
            continue;
        }
        // a point of the net away from the pins if there is one (a wire corner), else the first pin
        let spot = routed.label_spot.get(key).copied().unwrap_or_else(|| {
            let (pi, k) = members[0];
            placed[pi].1.pins()[k]
        });
        ir.labels.push(Label { sheet: 0, name, kind: LabelKind::Local, at: up(spot) });
        net_point.insert(key.clone(), spot);
    }
    if !routed.failed.is_empty() {
        diags.push(Diag::warning(
            codes::W_PIN,
            format!("{} connection(s) found no free path for a wire and use a pair of net labels instead: {}.", routed.failed.len(), routed.failed.iter().map(|k| display(c, k)).collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>().join(", ")),
            "Drag the parts apart and draw the wire, then delete the labels.",
        ));
    }
    let flags_down = routed.flags.iter().filter(|f| f.2).map(|f| f.0).collect();
    (Drawn { ir, net_point, flags_down }, diags, attempt_state)
}

fn display(c: &Circuit, key: &str) -> String {
    c.net_names.get(key).cloned().unwrap_or_else(|| key.to_string())
}

// ------------------------------------------------------------------------------------------------ placement

/// Orientation for a part with no source drawing: sources + up, grounded pins down, supply pins up.
fn default_orient(np: &NPart, pl: &mut Pl, rails: &BTreeSet<String>) {
    let ground = |k: usize| np.nets.get(k).is_some_and(|n| n == "0");
    let rail = |k: usize| np.nets.get(k).is_some_and(|n| rails.contains(n));
    pl.mirror = false;
    pl.rot = 0;
    if pl.two {
        if pl.vertical_base {
            // sources: + up, unless + is the ground
            if ground(0) && !ground(1) {
                pl.rot = 2;
            }
            return;
        }
        // a horizontal part: vertical when one end is ground or a supply rail
        if ground(1) || rail(0) {
            pl.rot = 1; // a up, b down
        } else if ground(0) || rail(1) {
            pl.rot = 3; // b up, a down
        }
        return;
    }
    match np.ty.as_str() {
        "pnp" | "pmos" | "pjf" => {
            // emitter / source up
            pl.rot = 2;
            pl.mirror = true;
        }
        _ => {}
    }
}

/// The nets a DC supply holds (its non-ground pin, when the other is ground).
fn rail_nets(c: &Circuit, parts: &[(usize, Pl)]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for (i, _) in parts {
        let np = &c.parts[*i];
        if matches!(np.ty.as_str(), "vdc" | "battery" | "idc") && np.nets.len() == 2 {
            if np.nets[1] == "0" && np.nets[0] != "0" {
                out.insert(np.nets[0].clone());
            } else if np.nets[0] == "0" && np.nets[1] != "0" {
                out.insert(np.nets[1].clone());
            }
        }
    }
    out
}

fn is_source(ty: &str) -> bool {
    matches!(ty, "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "idc" | "isin" | "ifunc" | "battery")
}

/// Signal-flow placement: sources in the first column, every other part one column right of the parts that feed it,
/// rows by barycentre, then annealing on wire length.
/// Annealing steps for `n` parts. Each step prices every net and every pair of two-pin nets (n squared), so big netlists
/// get fewer: the drawing time stays in seconds (1000 parts took 24 s, 2000 took 85 s, 50,000 never finished).
pub(crate) fn anneal_steps(n: usize) -> usize {
    (500 * n).min(15000).min(300_000_000 / (n * n).max(1))
}

fn place_flow(c: &Circuit, parts: &mut [(usize, Pl)], keys: &[Vec<String>], nets: &BTreeMap<String, Vec<(usize, usize)>>, spread: f64) {
    let n = parts.len();
    if n == 0 {
        return;
    }
    let rails = rail_nets(c, parts);
    for (i, pl) in parts.iter_mut() {
        default_orient(&c.parts[*i], pl, &rails);
    }
    // adjacency over signal nets (not ground, not supply rails, not huge nets)
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (key, m) in nets {
        if key == "0" || rails.contains(key) || m.len() > 12 {
            continue;
        }
        let ps: BTreeSet<usize> = m.iter().map(|x| x.0).collect();
        for &a in &ps {
            for &b in &ps {
                if a != b && !adj[a].contains(&b) {
                    adj[a].push(b);
                }
            }
        }
    }
    let supply = |pi: usize| -> bool {
        let np = &c.parts[parts[pi].0];
        matches!(np.ty.as_str(), "vdc" | "battery") && np.nets.iter().any(|x| rails.contains(x))
    };
    // columns
    let mut col: Vec<i32> = vec![i32::MIN; n];
    let mut queue: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
    for pi in 0..n {
        let np = &c.parts[parts[pi].0];
        if is_source(&np.ty) && !supply(pi) {
            col[pi] = 0;
            queue.push_back(pi);
        }
    }
    loop {
        while let Some(a) = queue.pop_front() {
            for &b in &adj[a] {
                if col[b] == i32::MIN && !supply(b) {
                    col[b] = col[a] + 1;
                    queue.push_back(b);
                }
            }
        }
        // next unplaced part (not a supply): a new start in column 0 (or after the sources)
        match (0..n).find(|&pi| col[pi] == i32::MIN && !supply(pi)) {
            Some(s) => {
                col[s] = if (0..n).any(|pi| col[pi] == 0) { 1 } else { 0 };
                queue.push_back(s);
            }
            None => break,
        }
    }
    for pi in 0..n {
        if col[pi] == i32::MIN {
            col[pi] = -1; // supplies: left of everything
        }
    }
    let cmin = *col.iter().min().unwrap();
    for x in col.iter_mut() {
        *x -= cmin;
    }
    let ncol = (*col.iter().max().unwrap() + 1) as usize;
    // rows: barycentre sweeps
    let mut row: Vec<f64> = vec![0.0; n];
    let mut by_col: Vec<Vec<usize>> = vec![Vec::new(); ncol];
    for pi in 0..n {
        by_col[col[pi] as usize].push(pi);
    }
    for list in by_col.iter() {
        for (k, &pi) in list.iter().enumerate() {
            row[pi] = k as f64;
        }
    }
    for sweep in 0..6 {
        let order: Vec<usize> = if sweep % 2 == 0 { (0..ncol).collect() } else { (0..ncol).rev().collect() };
        for cc in order {
            let mut list = by_col[cc].clone();
            let bary = |pi: usize| -> f64 {
                let nb: Vec<f64> = adj[pi].iter().filter(|&&q| col[q] != col[pi]).map(|&q| row[q]).collect();
                if nb.is_empty() {
                    row[pi]
                } else {
                    nb.iter().sum::<f64>() / nb.len() as f64
                }
            };
            let mut keyed: Vec<(f64, usize)> = list.iter().map(|&pi| (bary(pi), pi)).collect();
            keyed.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
            list = keyed.into_iter().map(|x| x.1).collect();
            for (k, &pi) in list.iter().enumerate() {
                row[pi] = k as f64;
            }
            by_col[cc] = list;
        }
    }
    // slots
    let mut slot: Vec<(i32, i32)> = (0..n).map(|pi| (col[pi], row[pi] as i32)).collect();
    // annealing: wire length (half perimeter), crossings of two-pin nets, series parts lying down, supplies up and
    // grounds down; moves swap parts, step a part to a free neighbouring slot, or turn a series part
    let mut rng = 0x2545F4914F6CDD1Du64;
    let mut rnd = move || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        rng
    };
    let pitch = |pls: &[(usize, Pl)]| -> (f64, f64) {
        let w = pls.iter().map(|(_, p)| { let e = p.extent(); e[2] - e[0] }).fold(4.0f64, f64::max);
        let h = pls.iter().map(|(_, p)| { let e = p.extent(); e[3] - e[1] }).fold(4.0f64, f64::max);
        (w + 6.0, h + 5.0)
    };
    let (px, py) = pitch(parts);
    let series = |pi: usize, pls: &[(usize, Pl)]| -> bool {
        let np = &c.parts[pls[pi].0];
        pls[pi].1.two && !pls[pi].1.vertical_base && !np.nets.iter().any(|x| x == "0" || rails.contains(x))
    };
    let cost = |slot: &[(i32, i32)], pls: &[(usize, Pl)]| -> f64 {
        let mut total = 0.0;
        let pos = |pi: usize, k: usize| -> (f64, f64) {
            let o = symbols::orient(pls[pi].1.offs[k], pls[pi].1.rot, pls[pi].1.mirror);
            (slot[pi].0 as f64 * px + o.0 as f64, slot[pi].1 as f64 * py + o.1 as f64)
        };
        let mut segs: Vec<((f64, f64), (f64, f64))> = Vec::new();
        for (key, m) in nets {
            if key == "0" {
                for &(pi, k) in m {
                    total -= 0.4 * pos(pi, k).1;
                }
                continue;
            }
            if m.len() < 2 {
                continue;
            }
            let pts: Vec<(f64, f64)> = m.iter().map(|&(pi, k)| pos(pi, k)).collect();
            let (x0, x1) = (pts.iter().map(|p| p.0).fold(f64::MAX, f64::min), pts.iter().map(|p| p.0).fold(f64::MIN, f64::max));
            let (y0, y1) = (pts.iter().map(|p| p.1).fold(f64::MAX, f64::min), pts.iter().map(|p| p.1).fold(f64::MIN, f64::max));
            let rail = rails.contains(key);
            total += if rail { 0.3 } else { 1.0 } * ((x1 - x0) + (y1 - y0));
            if rail {
                for p in &pts {
                    total += 0.4 * p.1;
                }
            } else if pts.len() == 2 {
                segs.push((pts[0], pts[1]));
            }
        }
        for i in 0..segs.len() {
            for j in i + 1..segs.len() {
                if crosses(segs[i], segs[j]) {
                    total += 0.8 * py;
                }
            }
        }
        for pi in 0..pls.len() {
            if series(pi, pls) && pls[pi].1.rot % 2 == 1 {
                total += 0.3 * py;
            }
            // sources on the left: the signal flows from them to the right
            if is_source(&c.parts[pls[pi].0].ty) {
                total += 0.6 * px * slot[pi].0 as f64;
            }
        }
        total
    };
    // each step prices every net and every pair of two-pin nets (n squared): big netlists get fewer steps, so the
    // drawing time stays in seconds (1000 parts took 24 s, 2000 took 85 s); with no step the first price is not needed
    let iters = anneal_steps(n);
    let mut cur = if iters > 0 { cost(&slot, parts) } else { 0.0 };
    let (cmin, cmax) = (slot.iter().map(|s| s.0).min().unwrap_or(0) - 1, slot.iter().map(|s| s.0).max().unwrap_or(0) + 1);
    let (rmin, rmax) = (-1, slot.iter().map(|s| s.1).max().unwrap_or(0) + 2);
    let mut temp = px.max(py);
    for it in 0..iters {
        let a = (rnd() % n as u64) as usize;
        let mv = rnd() % 4;
        let old_slot = slot.clone();
        let old_pl = parts[a].1.clone();
        match mv {
            0 => {
                let b = (rnd() % n as u64) as usize;
                if b == a {
                    continue;
                }
                slot.swap(a, b);
            }
            1 => {
                let d = [(1, 0), (-1, 0), (0, 1), (0, -1)][(rnd() % 4) as usize];
                let target = ((slot[a].0 + d.0).clamp(cmin, cmax), (slot[a].1 + d.1).clamp(rmin, rmax));
                if slot.contains(&target) {
                    continue;
                }
                slot[a] = target;
            }
            2 => {
                if series(a, parts) {
                    parts[a].1.rot = (parts[a].1.rot + 2) % 4;
                } else {
                    continue;
                }
            }
            _ => {
                if series(a, parts) {
                    parts[a].1.rot = (parts[a].1.rot + 1) % 4;
                } else {
                    continue;
                }
            }
        }
        let new = cost(&slot, parts);
        let accept = new <= cur || ((cur - new) / temp).exp() > (rnd() % 10000) as f64 / 10000.0;
        if accept {
            cur = new;
        } else {
            slot = old_slot;
            parts[a].1 = old_pl;
        }
        if it % 100 == 99 {
            temp *= 0.92;
        }
    }
    // a netlist too big for one band (a chain of 9 000 parts made one row past the 100 000-unit drawing limit): the
    // columns are wrapped into bands stacked downwards, and a column taller than the limit is cut into several
    fold_big(&mut slot, parts, spread);
    // pack rows: drop empty rows and columns
    let used_rows: BTreeSet<i32> = slot.iter().map(|s| s.1).collect();
    let row_map: HashMap<i32, i32> = used_rows.iter().enumerate().map(|(k, &r)| (r, k as i32)).collect();
    let used_cols: BTreeSet<i32> = slot.iter().map(|s| s.0).collect();
    let col_map: HashMap<i32, i32> = used_cols.iter().enumerate().map(|(k, &cc)| (cc, k as i32)).collect();
    let nrow = used_rows.len();
    let ncol = used_cols.len();
    // column widths and row heights from the parts in them
    let mut cw = vec![4.0f64; ncol];
    let mut rh = vec![4.0f64; nrow];
    for (pi, (_, pl)) in parts.iter().enumerate() {
        let e = pl.extent();
        let (cc, rr) = (col_map[&slot[pi].0] as usize, row_map[&slot[pi].1] as usize);
        cw[cc] = cw[cc].max(e[2] - e[0]);
        rh[rr] = rh[rr].max(e[3] - e[1]);
    }
    let gapx = 7.0 * spread;
    let gapy = 6.0 * spread;
    let mut xs = vec![0.0f64; ncol];
    let mut acc = 0.0;
    for k in 0..ncol {
        xs[k] = acc + cw[k] / 2.0;
        acc += cw[k] + gapx;
    }
    let mut ys = vec![0.0f64; nrow];
    let mut acc = 0.0;
    for k in 0..nrow {
        ys[k] = acc + rh[k] / 2.0;
        acc += rh[k] + gapy;
    }
    for (pi, (_, pl)) in parts.iter_mut().enumerate() {
        let (cc, rr) = (col_map[&slot[pi].0] as usize, row_map[&slot[pi].1] as usize);
        // centre the extent on the slot
        pl.at = (0, 0);
        let e = pl.extent();
        let (mx, my) = ((e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0);
        pl.at = ((xs[cc] - mx).round() as i32, (ys[rr] - my).round() as i32);
    }
    let _ = keys;
}

/// Width or height (grid units) above which [`fold_big`] wraps a flow layout. Layouts below it are not touched.
const FOLD_AT: f64 = 30_000.0;

/// Wraps a flow layout whose packed size would pass [`FOLD_AT`] (the engine refuses coordinates past +/-100 000): a
/// column with too many rows is cut into side-by-side columns, then the columns are wrapped into bands stacked
/// downwards, about as wide as tall. Neighbouring columns stay neighbours except where a band wraps.
fn fold_big(slot: &mut [(i32, i32)], parts: &[(usize, Pl)], spread: f64) {
    if slot.is_empty() {
        return;
    }
    let cols: BTreeSet<i32> = slot.iter().map(|s| s.0).collect();
    let rows: BTreeSet<i32> = slot.iter().map(|s| s.1).collect();
    let cell_w = parts.iter().map(|(_, p)| { let e = p.extent(); e[2] - e[0] }).fold(4.0f64, f64::max) + 7.0 * spread;
    let cell_h = parts.iter().map(|(_, p)| { let e = p.extent(); e[3] - e[1] }).fold(4.0f64, f64::max) + 6.0 * spread;
    if cols.len() as f64 * cell_w <= FOLD_AT && rows.len() as f64 * cell_h <= FOLD_AT {
        return;
    }
    // dense indices
    let cix: HashMap<i32, i64> = cols.iter().enumerate().map(|(k, &c)| (c, k as i64)).collect();
    let rix: HashMap<i32, i64> = rows.iter().enumerate().map(|(k, &r)| (r, k as i64)).collect();
    let mut cells: Vec<(i64, i64)> = slot.iter().map(|s| (cix[&s.0], rix[&s.1])).collect();
    // 1. tall columns: rows past hmax go into extra columns beside it
    let hmax = ((FOLD_AT / cell_h).floor() as i64).max(1);
    let nrow = rows.len() as i64;
    if nrow > hmax {
        let sub = (nrow + hmax - 1) / hmax;
        for c in cells.iter_mut() {
            *c = (c.0 * sub + c.1 / hmax, c.1 % hmax);
        }
    }
    // 2. wide: wrap the columns into bands, about square, as a snake (every other band right to left), so the columns
    //    on either side of a wrap sit one above the other and their wires stay short
    let ncol = cells.iter().map(|c| c.0).max().unwrap_or(0) + 1;
    let band_rows = cells.iter().map(|c| c.1).max().unwrap_or(0) + 1;
    let w = (((ncol as f64) * (band_rows as f64) * cell_h / cell_w).sqrt().ceil() as i64).clamp(1, ncol.max(1)).min(((FOLD_AT / cell_w).floor() as i64).max(1));
    for c in cells.iter_mut() {
        let band = c.0 / w;
        let x = if band % 2 == 0 { c.0 % w } else { w - 1 - c.0 % w };
        *c = (x, c.1 + band * (band_rows + 1));
    }
    for (s, c) in slot.iter_mut().zip(cells) {
        *s = (c.0 as i32, c.1 as i32);
    }
}

/// Source placement (Multisim): centres scaled to our grid, each part turned to match its source pins.
/// Returns false when bodies still overlap after the pull-apart.
fn place_hinted(c: &Circuit, parts: &mut [(usize, Pl)], keys: &[Vec<String>], spread: f64) -> bool {
    let rails = BTreeSet::new();
    // scale: the median source distance between the two pins of two-pin parts maps to 4 grid units, plus room
    let mut d2: Vec<f64> = Vec::new();
    for (i, pl) in parts.iter() {
        if let Some(h) = &c.parts[*i].hint {
            if pl.two && h.pins.len() == 2 {
                if let (Some(a), Some(b)) = (h.pins[0], h.pins[1]) {
                    let d = ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt();
                    if d > 0.0 {
                        d2.push(d);
                    }
                }
            }
        }
    }
    d2.sort_by(f64::total_cmp);
    let unit = d2.get(d2.len() / 2).copied().unwrap_or(40.0);
    let scale = 4.0 / unit * 1.15 * spread;
    for (i, pl) in parts.iter_mut() {
        let np = &c.parts[*i];
        let Some(h) = &np.hint else {
            default_orient(np, pl, &rails);
            continue;
        };
        // orientation: the one whose pin directions best match the source pins
        let mut best = (f64::MAX, 0, false);
        for o in 0..8 {
            let (r, m) = (o % 4, o >= 4);
            if pl.two && m {
                continue;
            }
            let mut err = 0.0;
            let mut any = false;
            for (k, off) in pl.offs.iter().enumerate() {
                let Some(Some(sp)) = h.pins.get(k) else { continue };
                let q = symbols::orient(*off, r, m);
                let (vx, vy) = (sp.0 - h.at.0, sp.1 - h.at.1);
                let ln = (vx * vx + vy * vy).sqrt().max(1e-9);
                let lq = ((q.0 * q.0 + q.1 * q.1) as f64).sqrt().max(1e-9);
                err += (vx / ln - q.0 as f64 / lq).powi(2) + (vy / ln - q.1 as f64 / lq).powi(2);
                any = true;
            }
            if any && err < best.0 - 1e-9 {
                best = (err, r, m);
            }
        }
        // one known pin (a supply symbol) says nothing about the turn: sources + up, grounds down
        let known = h.pins.iter().filter(|p| p.is_some()).count();
        if best.0 < f64::MAX && known >= 2 {
            pl.rot = best.1;
            pl.mirror = best.2;
        } else {
            default_orient(np, pl, &rails);
        }
        pl.at = ((h.at.0 * scale).round() as i32, (h.at.1 * scale).round() as i32);
    }
    // parts without a hint: to the right of everything
    let maxx = parts.iter().filter(|(i, _)| c.parts[*i].hint.is_some()).map(|(_, p)| p.extent()[2]).fold(0.0f64, f64::max);
    let mut y = 0;
    for (i, pl) in parts.iter_mut() {
        if c.parts[*i].hint.is_none() {
            pl.at = (maxx as i32 + 10, y);
            y += 10;
        }
    }
    // pull apart bodies that overlap after scaling (our symbols differ in size from the source's)
    for _ in 0..2000 {
        let mut moved = false;
        for a in 0..parts.len() {
            for b in a + 1..parts.len() {
                let (ea, eb) = (grow(parts[a].1.extent(), 1.5), grow(parts[b].1.extent(), 1.5));
                if ea[0] < eb[2] && eb[0] < ea[2] && ea[1] < eb[3] && eb[1] < ea[3] {
                    let (ox, oy) = ((ea[2].min(eb[2]) - ea[0].max(eb[0])), (ea[3].min(eb[3]) - ea[1].max(eb[1])));
                    let (ca, cb) = (((ea[0] + ea[2]) / 2.0, (ea[1] + ea[3]) / 2.0), ((eb[0] + eb[2]) / 2.0, (eb[1] + eb[3]) / 2.0));
                    if ox < oy {
                        let s = if cb.0 >= ca.0 { 1 } else { -1 };
                        parts[b].1.at.0 += s * (ox.ceil() as i32).max(1);
                    } else {
                        let s = if cb.1 >= ca.1 { 1 } else { -1 };
                        parts[b].1.at.1 += s * (oy.ceil() as i32).max(1);
                    }
                    moved = true;
                }
            }
        }
        if !moved {
            let _ = keys;
            return true;
        }
    }
    false
}

/// Do two segments cross (properly, not at a shared end)?
fn crosses(a: ((f64, f64), (f64, f64)), b: ((f64, f64), (f64, f64))) -> bool {
    let o = |p: (f64, f64), q: (f64, f64), r: (f64, f64)| (q.0 - p.0) * (r.1 - p.1) - (q.1 - p.1) * (r.0 - p.0);
    let (d1, d2, d3, d4) = (o(b.0, b.1, a.0), o(b.0, b.1, a.1), o(a.0, a.1, b.0), o(a.0, a.1, b.1));
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

fn grow(b: [f64; 4], d: f64) -> [f64; 4] {
    [b[0] - d, b[1] - d, b[2] + d, b[3] + d]
}

// ------------------------------------------------------------------------------------------------ routing

#[derive(Default, Clone)]
struct Cell {
    body: bool,
    pin: Option<usize>,
    /// (net, horizontal) of wires through the point
    wires: Vec<(usize, bool)>,
    /// a wire end, bend or junction of this net
    node: Option<usize>,
    /// keep-out for ground symbols and similar
    keep: bool,
    /// the first step out of a pin of this net: kept free for that pin
    exit: Option<usize>,
}

struct Grid {
    cells: HashMap<Gp, Cell>,
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
}

impl Grid {
    fn get(&self, p: Gp) -> Option<&Cell> {
        self.cells.get(&p)
    }
    fn at(&mut self, p: Gp) -> &mut Cell {
        self.cells.entry(p).or_default()
    }
    fn inside(&self, p: Gp) -> bool {
        p.0 >= self.x0 && p.0 <= self.x1 && p.1 >= self.y0 && p.1 <= self.y1
    }
    /// Can a wire of `net` moving along `horiz` pass through `p` (not ending or bending there)?
    fn pass(&self, p: Gp, net: usize, horiz: bool) -> bool {
        match self.get(p) {
            None => true,
            Some(c) => {
                !c.body && !c.keep && c.pin.is_none() && c.exit.is_none_or(|n| n == net) && c.node.is_none_or(|n| n == net) && c.wires.iter().all(|&(n, h)| n == net || h != horiz) && c.wires.iter().filter(|w| w.0 != net).count() <= 1
            }
        }
    }
    /// Can a wire of `net` bend or end at `p`?
    fn stop(&self, p: Gp, net: usize) -> bool {
        match self.get(p) {
            None => true,
            Some(c) => !c.body && !c.keep && c.pin.is_none_or(|n| n == net) && c.exit.is_none_or(|n| n == net) && c.node.is_none_or(|n| n == net) && c.wires.iter().all(|&(n, _)| n == net),
        }
    }
    /// A point of the drawn tree of `net` that a new wire may end on: a pin already in the tree, or a wire / node of
    /// the net, with no other net's wire through it (an end on that wire would join it).
    fn is_target(&self, p: Gp, net: usize, tree: &HashSet<Gp>) -> bool {
        self.get(p).is_some_and(|c| (tree.contains(&p) && c.pin == Some(net) || c.node == Some(net) || c.wires.iter().any(|w| w.0 == net)) && c.wires.iter().all(|w| w.0 == net) && !c.body)
    }
    fn crosses(&self, p: Gp, net: usize) -> bool {
        self.get(p).is_some_and(|c| c.wires.iter().any(|w| w.0 != net))
    }
}

struct Routed {
    wires: Vec<(Gp, Gp, usize)>,
    grounds: Vec<Gp>,
    /// power flags: point, net key, drawn below the pin
    flags: Vec<(Gp, String, bool)>,
    failed: Vec<String>,
    label_pairs: BTreeMap<String, Vec<Gp>>,
    label_spot: HashMap<String, Gp>,
}

const DIRS: [Gp; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

/// Pins above which a net is routed in a spatial snake rather than nearest pin first (see route_all).
const BIG_NET: usize = 400;

/// One state of the maze router's Dijkstra is a grid point and the direction the wire leaves it in. The grid is a
/// rectangle, so the state can be numbered `((x - x0) * h + (y - y0)) * 4 + dir`; dense arrays over that number are
/// cheaper to read than a hash map on every popped state. The number orders exactly like the `((x, y), dir)` tuple
/// the hash map version uses in its queue, so the search, the found path and the drawing do not change.
#[derive(Default)]
struct Scratch {
    /// Generation of the current route: a state is unvisited while its stamp is older, so the arrays are not cleared.
    gen: u32,
    x0: i32,
    y0: i32,
    h: usize,
    stamp: Vec<u32>,
    dist: Vec<i32>,
    prev: Vec<u32>,
}

/// State count above which the per-route hash maps are kept instead of the dense arrays. The three arrays are
/// 12 bytes per state, so 4 M states is 48 MB; a folded layout of thousands of parts can be tens of thousands of
/// points on a side, and its rectangle does not fit (the hash map path runs the same search with the same result).
const DENSE_MAX_STATES: usize = 4_000_000;

impl Scratch {
    /// Prepare the arrays for one route over `g`; false when the grid rectangle is too large for them.
    fn begin(&mut self, g: &Grid) -> bool {
        let w = (g.x1 as i64 - g.x0 as i64 + 1).max(1) as usize;
        let h = (g.y1 as i64 - g.y0 as i64 + 1).max(1) as usize;
        let Some(n) = w.checked_mul(h).and_then(|points| points.checked_mul(4)) else {
            return false;
        };
        if n > DENSE_MAX_STATES {
            return false;
        }
        if self.stamp.len() < n {
            self.stamp = vec![0; n];
            self.dist = vec![i32::MAX; n];
            self.prev = vec![u32::MAX; n];
        }
        self.x0 = g.x0;
        self.y0 = g.y0;
        self.h = h;
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            self.stamp.fill(0);
            self.gen = 1;
        }
        true
    }

    #[inline]
    fn key(&self, p: Gp, dir: usize) -> u32 {
        ((((p.0 - self.x0) as usize) * self.h + (p.1 - self.y0) as usize) * 4 + dir) as u32
    }

    #[inline]
    fn point(&self, key: u32) -> (Gp, usize) {
        let (key, dir) = (key as usize, key as usize % 4);
        let idx = key / 4;
        let x = idx / self.h;
        ((self.x0 + x as i32, self.y0 + (idx - x * self.h) as i32), dir)
    }

    #[inline]
    fn dist(&self, key: u32) -> i32 {
        let i = key as usize;
        if self.stamp[i] == self.gen {
            self.dist[i]
        } else {
            i32::MAX
        }
    }

    #[inline]
    fn prev(&self, key: u32) -> u32 {
        let i = key as usize;
        if self.stamp[i] == self.gen {
            self.prev[i]
        } else {
            u32::MAX
        }
    }

    #[inline]
    fn set(&mut self, key: u32, dist: i32, prev: u32) {
        let i = key as usize;
        self.stamp[i] = self.gen;
        self.dist[i] = dist;
        self.prev[i] = prev;
    }
}

fn route_all(parts: &[(usize, Pl)], keys: &[Vec<String>], nets: &BTreeMap<String, Vec<(usize, usize)>>, flag_nets: &BTreeSet<String>) -> Routed {
    let net_ids: BTreeMap<&String, usize> = nets.keys().enumerate().map(|(i, k)| (k, i)).collect();
    let gnd = net_ids.get(&"0".to_string()).copied();
    let mut g = Grid { cells: HashMap::new(), x0: i32::MAX, y0: i32::MAX, x1: i32::MIN, y1: i32::MIN };
    // bodies with a clearance of one unit; pins
    let mut pin_exit: HashMap<Gp, Gp> = HashMap::new();
    for (pi, (_, pl)) in parts.iter().enumerate() {
        let b = pl.body();
        let e = grow(b, 1.0);
        for x in e[0].ceil() as i32..=e[2].floor() as i32 {
            for y in e[1].ceil() as i32..=e[3].floor() as i32 {
                if (x as f64) > e[0] && (x as f64) < e[2] && (y as f64) > e[1] && (y as f64) < e[3] {
                    g.at((x, y)).body = true;
                }
            }
        }
        let ex = pl.exits();
        for (k, q) in pl.pins().into_iter().enumerate() {
            let c = g.at(q);
            c.body = false;
            c.pin = Some(net_ids[&keys[pi][k]]);
            pin_exit.insert(q, ex[k]);
        }
        let ext = pl.extent();
        g.x0 = g.x0.min(ext[0].floor() as i32);
        g.y0 = g.y0.min(ext[1].floor() as i32);
        g.x1 = g.x1.max(ext[2].ceil() as i32);
        g.y1 = g.y1.max(ext[3].ceil() as i32);
    }
    // a pin's exit point stays clear of other bodies' clearance (a pin may sit next to another part)
    for (&q, &d) in &pin_exit {
        let e = (q.0 + d.0, q.1 + d.1);
        let net = g.get(q).and_then(|c| c.pin);
        let c = g.at(e);
        if c.pin.is_none() {
            c.body = false;
            if c.exit.is_none() {
                c.exit = net;
            }
        }
    }
    if g.x0 > g.x1 {
        g.x0 = 0;
        g.y0 = 0;
        g.x1 = 10;
        g.y1 = 10;
    }
    g.x0 -= 12;
    g.y0 -= 12;
    g.x1 += 12;
    g.y1 += 12;
    // the Dijkstra state arrays are reused by every route of this attempt; the grid rectangle is fixed from here on
    let mut scratch = Scratch::default();
    let mut out = Routed { wires: vec![], grounds: vec![], flags: vec![], failed: vec![], label_pairs: BTreeMap::new(), label_spot: HashMap::new() };
    // pins per net
    let mut net_pins: BTreeMap<usize, Vec<(Gp, Gp)>> = BTreeMap::new();
    for (key, m) in nets {
        let id = net_ids[key];
        for &(pi, k) in m {
            let pl = &parts[pi].1;
            net_pins.entry(id).or_default().push((pl.pins()[k], pl.exits()[k]));
        }
    }
    // ground first: a ground symbol for every grounded pin, as near as possible below it
    if let Some(gid) = gnd {
        let mut pins = net_pins.get(&gid).cloned().unwrap_or_default();
        pins.sort_by_key(|(q, _)| (q.1, q.0));
        for (q, d) in pins {
            let none = HashSet::new();
            match route_to(&g, q, d, gid, Goal::Ground, &none, &mut scratch) {
                Some(path) => {
                    let end = *path.last().unwrap();
                    // the wire may end on a ground wire already drawn: that ground symbol serves this pin too
                    let joined = g.get(end).is_some_and(|c| c.wires.iter().any(|w| w.0 == gid) || c.node == Some(gid));
                    commit(&mut g, &path, gid, &mut out.wires);
                    if !joined {
                        // the symbol's own room
                        for (dx, dy) in [(0, 1), (-1, 1), (1, 1), (0, 2), (-1, 2), (1, 2)] {
                            g.at((end.0 + dx, end.1 + dy)).keep = true;
                        }
                        out.grounds.push(end);
                    }
                }
                None => {
                    // no room below: the pin gets the ground symbol on itself
                    out.grounds.push(q);
                }
            }
        }
    }
    // supply rails: a power flag at each pin, above it (below for a pin that points down); a pin with no room is wired
    // to the rail's other flags with the nets below
    for key in flag_nets {
        let Some(&id) = net_ids.get(key) else { continue };
        let mut pins = net_pins.get(&id).cloned().unwrap_or_default();
        pins.sort_by_key(|(q, _)| (q.1, q.0));
        for (q, d) in pins {
            let down = d == (0, 1);
            let none = HashSet::new();
            if let Some(path) = route_to(&g, q, d, id, Goal::Flag(down), &none, &mut scratch) {
                let end = *path.last().unwrap();
                let joined = g.get(end).is_some_and(|c| c.wires.iter().any(|w| w.0 == id) || c.node == Some(id));
                commit(&mut g, &path, id, &mut out.wires);
                if !joined {
                    let s = if down { 1 } else { -1 };
                    for (dx, dy) in [(0, 1), (-1, 1), (1, 1), (0, 2), (-1, 2), (1, 2)] {
                        g.at((end.0 + dx, end.1 + s * dy)).keep = true;
                    }
                    out.flags.push((end, key.clone(), down));
                }
            }
        }
    }
    // other nets: shortest first
    let mut order: Vec<(i32, usize, String)> = Vec::new();
    for (key, m) in nets {
        let id = net_ids[key];
        if Some(id) == gnd || m.len() < 2 {
            continue;
        }
        let pts = &net_pins[&id];
        let (x0, x1) = (pts.iter().map(|p| p.0 .0).min().unwrap(), pts.iter().map(|p| p.0 .0).max().unwrap());
        let (y0, y1) = (pts.iter().map(|p| p.0 .1).min().unwrap(), pts.iter().map(|p| p.0 .1).max().unwrap());
        order.push(((x1 - x0) + (y1 - y0) + 3 * pts.len() as i32, id, key.clone()));
    }
    order.sort();
    for (_, id, key) in order {
        let mut pins = net_pins[&id].clone();
        // start from the left-most pin; join the nearest remaining pin to what is drawn, one at a time
        pins.sort_by_key(|(q, _)| (q.0, q.1));
        let mut drawn: Vec<Gp> = vec![pins[0].0];
        let mut tree: HashSet<Gp> = HashSet::new();
        tree.insert(pins[0].0);
        let mut left: Vec<(Gp, Gp)> = pins[1..].to_vec();
        let mut ok = true;
        // a net with very many pins (a SPICE netlist with thousands of parts on one node): the nearest-pin order below
        // re-sorts every pin against every drawn point for each pin, n cubed (20 000 pins took over 7 minutes); its pins
        // are taken in a snake through the drawing instead (bands of 16 rows, left to right, then right to left), each
        // joined to the nearest point of what is drawn by route_to as before. Nets up to BIG_NET pins are unchanged.
        let big = left.len() > BIG_NET;
        if big {
            left.sort_by_key(|(q, _)| {
                let band = q.1.div_euclid(16);
                (band, if band % 2 == 0 { q.0 } else { -q.0 }, q.1)
            });
            left.reverse(); // popped from the end
        }
        while !left.is_empty() {
            let (q, d) = if big {
                left.pop().unwrap()
            } else {
                left.sort_by_key(|(q, _)| drawn.iter().map(|d| (d.0 - q.0).abs() + (d.1 - q.1).abs()).min().unwrap_or(0));
                left.remove(0)
            };
            if g.get(q).is_some_and(|c| c.node == Some(id) || c.wires.iter().any(|w| w.0 == id)) {
                // already reached by an earlier wire of this net
                drawn.push(q);
                continue;
            }
            match route_to(&g, q, d, id, Goal::Net, &tree, &mut scratch) {
                Some(path) => {
                    tree.insert(q);
                    if let Some(&e) = path.last() {
                        tree.insert(e);
                    }
                    if !big {
                        drawn.extend(path.iter().copied());
                    }
                    commit(&mut g, &path, id, &mut out.wires);
                    if !out.label_spot.contains_key(&key) && path.len() > 2 {
                        out.label_spot.insert(key.clone(), path[path.len() / 2]);
                    }
                }
                None => {
                    ok = false;
                    out.label_pairs.entry(key.clone()).or_default().push(q);
                    let first = pins[0].0;
                    let e = out.label_pairs.get_mut(&key).unwrap();
                    if !e.contains(&first) {
                        e.push(first);
                    }
                }
            }
        }
        if !ok {
            out.failed.push(key.clone());
        }
    }
    // label spots must be wire points that are not bends or ends of another net (they are: path interiors)
    out.label_spot.retain(|k, p| net_ids.get(k).is_some_and(|&id| g.get(*p).is_some_and(|c| c.wires.iter().all(|w| w.0 == id) && c.pin.is_none())));
    out
}

#[derive(Clone, Copy, PartialEq)]
enum Goal {
    Net,
    Ground,
    /// a power flag: true when it hangs below the pin
    Flag(bool),
}

/// Dijkstra from pin `s` leaving along `d` to the net (or to a free spot for a ground symbol, entered from above).
///
/// Runs over the dense [`Scratch`] state arrays when the grid rectangle fits them, and over per-route hash maps
/// otherwise (a folded layout of thousands of parts). Both run the same search and pop the same states in the same
/// order, so the path and the drawing are the same.
fn route_to(g: &Grid, s: Gp, d: Gp, net: usize, goal: Goal, tree: &HashSet<Gp>, sc: &mut Scratch) -> Option<Vec<Gp>> {
    if sc.begin(g) {
        route_to_dense(g, s, d, net, goal, tree, sc)
    } else {
        route_to_hash(g, s, d, net, goal, tree)
    }
}

/// [`route_to`] over the scratch arrays: the queue holds `(cost, packed state)`, which orders exactly like the
/// `(cost, point, direction)` the hash map version pushes.
fn route_to_dense(g: &Grid, s: Gp, d: Gp, net: usize, goal: Goal, tree: &HashSet<Gp>, sc: &mut Scratch) -> Option<Vec<Gp>> {
    // state: point, direction index; cost: length + bends + crossings
    let di = |v: Gp| DIRS.iter().position(|&x| x == v).unwrap_or(0);
    let mut heap: BinaryHeap<Reverse<(i32, u32)>> = BinaryHeap::new();
    let first = (s.0 + d.0, s.1 + d.1);
    let horiz = d.1 == 0;
    let start_ok = g.inside(first) && (g.is_target(first, net, tree) || g.pass(first, net, horiz) || g.stop(first, net) && g.get(first).is_none_or(|c| c.pin.is_none()));
    if !start_ok {
        return None;
    }
    let k0 = sc.key(first, di(d));
    sc.set(k0, 1, u32::MAX);
    heap.push(Reverse((1, k0)));
    let mut found: Option<u32> = None;
    let mut pops = 0;
    while let Some(Reverse((c, key))) = heap.pop() {
        pops += 1;
        if pops > 400_000 {
            break;
        }
        let (p, k) = sc.point(key);
        if sc.dist(key) < c {
            continue;
        }
        // reached?
        match goal {
            Goal::Net => {
                if g.is_target(p, net, tree) && p != s {
                    // arriving on a pin of the net from its outside, or on a wire / node of the net
                    found = Some(key);
                    break;
                }
            }
            Goal::Flag(down) => {
                let dir = if down { (0, 1) } else { (0, -1) };
                if p != s && (DIRS[k] == dir && flag_fits(g, p, net, down) || g.get(p).is_some_and(|c| c.wires.iter().any(|w| w.0 == net) && c.wires.iter().all(|w| w.0 == net))) {
                    found = Some(key);
                    break;
                }
            }
            Goal::Ground => {
                if p != s && (DIRS[k] == (0, 1) && ground_fits(g, p, net) || g.is_target(p, net, tree)) {
                    found = Some(key);
                    break;
                }
            }
        }
        for (nk, &v) in DIRS.iter().enumerate() {
            if v == (-DIRS[k].0, -DIRS[k].1) {
                continue;
            }
            let q = (p.0 + v.0, p.1 + v.1);
            if !g.inside(q) {
                continue;
            }
            let bend = nk != k;
            // the current point: passed straight or bent at
            if bend && !g.stop(p, net) {
                continue;
            }
            let h = v.1 == 0;
            // the next point: must be passable (or a target / a stop for the goal)
            let tgt = g.is_target(q, net, tree);
            if tgt {
                // arriving: allowed (the target test above ends the search there)
            } else if !g.pass(q, net, h) && !(matches!(goal, Goal::Ground | Goal::Flag(_)) && g.stop(q, net)) {
                continue;
            }
            let mut nc = c + 1 + if bend { 3 } else { 0 };
            if g.crosses(q, net) {
                nc += 6;
            }
            let qi = sc.key(q, nk);
            if sc.dist(qi) > nc {
                sc.set(qi, nc, key);
                heap.push(Reverse((nc, qi)));
            }
        }
    }
    let mut key = found?;
    let mut path = Vec::new();
    loop {
        path.push(sc.point(key).0);
        let back = sc.prev(key);
        if back == u32::MAX {
            break;
        }
        key = back;
    }
    path.push(s);
    path.reverse();
    Some(path)
}

/// [`route_to`] over a distance and a previous-state hash map, for a grid rectangle too large for [`Scratch`]; the
/// search is the same one [`route_to_dense`] runs, and the two must stay in step.
fn route_to_hash(g: &Grid, s: Gp, d: Gp, net: usize, goal: Goal, tree: &HashSet<Gp>) -> Option<Vec<Gp>> {
    // state: point, direction index; cost: length + bends + crossings
    let di = |v: Gp| DIRS.iter().position(|&x| x == v).unwrap_or(0);
    let mut dist: HashMap<(Gp, usize), i32> = HashMap::new();
    let mut prev: HashMap<(Gp, usize), (Gp, usize)> = HashMap::new();
    let mut heap = BinaryHeap::new();
    let first = (s.0 + d.0, s.1 + d.1);
    let horiz = d.1 == 0;
    let start_ok = g.inside(first) && (g.is_target(first, net, tree) || g.pass(first, net, horiz) || g.stop(first, net) && g.get(first).is_none_or(|c| c.pin.is_none()));
    if !start_ok {
        return None;
    }
    let k0 = (first, di(d));
    dist.insert(k0, 1);
    heap.push(Reverse((1, first, di(d))));
    let mut found: Option<(Gp, usize)> = None;
    let mut pops = 0;
    while let Some(Reverse((c, p, k))) = heap.pop() {
        pops += 1;
        if pops > 400_000 {
            break;
        }
        if dist.get(&(p, k)).is_some_and(|&x| x < c) {
            continue;
        }
        // reached?
        match goal {
            Goal::Net => {
                if g.is_target(p, net, tree) && p != s {
                    // arriving on a pin of the net from its outside, or on a wire / node of the net
                    found = Some((p, k));
                    break;
                }
            }
            Goal::Flag(down) => {
                let dir = if down { (0, 1) } else { (0, -1) };
                if p != s && (DIRS[k] == dir && flag_fits(g, p, net, down) || g.get(p).is_some_and(|c| c.wires.iter().any(|w| w.0 == net) && c.wires.iter().all(|w| w.0 == net))) {
                    found = Some((p, k));
                    break;
                }
            }
            Goal::Ground => {
                if p != s && (DIRS[k] == (0, 1) && ground_fits(g, p, net) || g.is_target(p, net, tree)) {
                    found = Some((p, k));
                    break;
                }
            }
        }
        for (nk, &v) in DIRS.iter().enumerate() {
            if v == (-DIRS[k].0, -DIRS[k].1) {
                continue;
            }
            let q = (p.0 + v.0, p.1 + v.1);
            if !g.inside(q) {
                continue;
            }
            let bend = nk != k;
            // the current point: passed straight or bent at
            if bend && !g.stop(p, net) {
                continue;
            }
            let h = v.1 == 0;
            // the next point: must be passable (or a target / a stop for the goal)
            let tgt = g.is_target(q, net, tree);
            if tgt {
                // arriving: allowed (the target test above ends the search there)
            } else if !g.pass(q, net, h) && !(matches!(goal, Goal::Ground | Goal::Flag(_)) && g.stop(q, net)) {
                continue;
            }
            let mut nc = c + 1 + if bend { 3 } else { 0 };
            if g.crosses(q, net) {
                nc += 6;
            }
            if dist.get(&(q, nk)).is_none_or(|&x| nc < x) {
                dist.insert((q, nk), nc);
                prev.insert((q, nk), (p, k));
                heap.push(Reverse((nc, q, nk)));
            }
        }
    }
    let (mut p, mut k) = found?;
    let mut path = vec![p];
    while let Some(&(pp, pk)) = prev.get(&(p, k)) {
        path.push(pp);
        p = pp;
        k = pk;
    }
    path.push(s);
    path.reverse();
    Some(path)
}

/// Room for a power flag with its pin at `p`, drawn above it (below when `down`).
fn flag_fits(g: &Grid, p: Gp, net: usize, down: bool) -> bool {
    let free = |q: Gp| g.get(q).is_none_or(|c| !c.body && !c.keep && c.pin.is_none() && c.exit.is_none() && c.wires.is_empty() && c.node.is_none());
    if !g.stop(p, net) || g.get(p).is_some_and(|c| c.pin.is_some() || !c.wires.is_empty()) {
        return false;
    }
    let s = if down { 1 } else { -1 };
    [(0, 1), (-1, 1), (1, 1), (0, 2), (-1, 2), (1, 2)].iter().all(|&(dx, dy)| free((p.0 + dx, p.1 + s * dy)))
}

/// Room for a ground symbol with its pin at `p`: the point is free and nothing sits in the symbol's box below it.
fn ground_fits(g: &Grid, p: Gp, net: usize) -> bool {
    let free = |q: Gp| g.get(q).is_none_or(|c| !c.body && !c.keep && c.pin.is_none() && c.exit.is_none() && c.wires.is_empty() && c.node.is_none());
    if !g.stop(p, net) || g.get(p).is_some_and(|c| c.pin.is_some() || !c.wires.is_empty()) {
        return false;
    }
    [(0, 1), (-1, 1), (1, 1), (0, 2), (-1, 2), (1, 2)].iter().all(|&(dx, dy)| free((p.0 + dx, p.1 + dy)))
}

/// Record a path: wire points, bends and ends as nodes, and the merged straight segments.
fn commit(g: &mut Grid, path: &[Gp], net: usize, wires: &mut Vec<(Gp, Gp, usize)>) {
    if path.len() < 2 {
        return;
    }
    let mut seg_start = path[0];
    for i in 1..path.len() {
        let a = path[i - 1];
        let b = path[i];
        let h = a.1 == b.1;
        for q in [a, b] {
            let c = g.at(q);
            if !c.wires.contains(&(net, h)) {
                c.wires.push((net, h));
            }
        }
        let next_bends = i + 1 < path.len() && {
            let c2 = path[i + 1];
            (c2.1 == b.1) != h
        };
        if next_bends || i + 1 == path.len() {
            wires.push((seg_start, b, net));
            g.at(b).node = Some(net);
            seg_start = b;
        }
    }
    g.at(path[0]).node = Some(net);
}

#[cfg(test)]
mod hu1_tests {
    /// The cost of a step grows with n squared: the work (steps times n squared) stays under a fixed budget.
    #[test]
    fn annealing_work_is_bounded_for_big_netlists() {
        assert_eq!(super::anneal_steps(10), 5000);
        assert_eq!(super::anneal_steps(30), 15000);
        for n in [300usize, 1000, 2000, 5000, 50_000] {
            let work = super::anneal_steps(n) as u128 * (n * n) as u128;
            assert!(work <= 300_000_000, "{n}: {work}");
        }
        assert!(super::anneal_steps(2000) <= 100);
    }
}
