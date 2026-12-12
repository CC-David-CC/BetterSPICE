//! `.bsc` file model and the geometric netlister.
//!
//! Connectivity comes from geometry: pins and wire endpoints on the same grid
//! point are one net, labels with the same name join nets, `gnd` parts join
//! net 0. Wires join only at their endpoints.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::diag::{codes, Diag};

/// Raw `.bsc` file (version 1). Unknown keys are kept in `extra`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct BscFile {
    #[serde(default = "one", deserialize_with = "format_version")]
    pub bsc: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub category: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default)]
    pub sim: SimSettings,
    #[serde(default)]
    pub parts: Vec<PartDef>,
    #[serde(default)]
    pub wires: Vec<[i32; 4]>,
    #[serde(default)]
    pub labels: Vec<LabelDef>,
    #[serde(default)]
    pub probes: Vec<ProbeDef>,
    /// Power flags: same net name = same net, globally; style `gnd` or net GND / 0 is ground.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub power: Vec<PowerDef>,
    /// Global labels (join across sheets).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub globals: Vec<LabelDef>,
    /// Decorations, no electrical meaning.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub graphics: Vec<Value>,
    /// Hierarchical sheet instances.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sheets: Vec<SheetDef>,
    /// Ports of a child sheet (join the parent's sheet pin of the same name).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ports: Vec<LabelDef>,
    /// Bus wire segments: drawing aids, never connect (rule 8).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub buses: Vec<[i32; 4]>,
    /// Bus entries: drawing aids, never connect (rule 8).
    #[serde(default, rename = "busEntries", skip_serializing_if = "Vec::is_empty")]
    pub bus_entries: Vec<Value>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PowerDef {
    pub net: String,
    pub at: [i32; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl PowerDef {
    /// Rule 3 of SYMBOLS.md "Connectivity rules".
    pub fn is_ground(&self) -> bool {
        self.style.as_deref() == Some("gnd") || self.net.eq_ignore_ascii_case("gnd") || self.net == "0"
    }
}

/// Isolation resistance of a ground domain whose symbols set no `r_iso`.
pub const ISO_R_DEFAULT: f64 = 1e9;
/// Isolation capacitance of a ground domain whose symbols set no `c_iso`: a typical optocoupler or small
/// transformer barrier. It also keeps a domain's common-mode voltage solvable at tiny time steps, where 1 GΩ
/// alone vanishes next to the domain's own capacitors.
pub const ISO_C_DEFAULT: f64 = 1e-11;

/// Isolated ground domain of a `gnd` part: its `net` parameter ("ISO1", "PGND_SEC"), trimmed. `None` is the
/// main ground (no name, `GND` or `0`, any case). Rule 3a of SYMBOLS.md "Connectivity rules".
pub fn gnd_domain(p: &Map<String, Value>) -> Option<String> {
    let n = p.get("net")?.as_str()?.trim();
    if n.is_empty() || n == "0" || n.eq_ignore_ascii_case("gnd") {
        None
    } else {
        Some(n.to_string())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SheetPinDef {
    pub name: String,
    #[serde(default)]
    pub side: String,
    #[serde(default)]
    pub offset: i32,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SheetDef {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<Box<BscFile>>,
    #[serde(default)]
    pub at: [i32; 2],
    #[serde(default)]
    pub size: [i32; 2],
    #[serde(default)]
    pub pins: Vec<SheetPinDef>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl SheetDef {
    /// Grid point of a sheet pin (rule 4).
    pub fn pin_at(&self, p: &SheetPinDef) -> [i32; 2] {
        let ([x, y], [w, h]) = (self.at, self.size);
        match p.side.as_str() {
            "r" => [x + w, y + p.offset],
            "t" => [x + p.offset, y],
            "b" => [x + p.offset, y + h],
            _ => [x, y + p.offset],
        }
    }
}

fn one() -> u32 {
    1
}

/// Start of the error `format_version` raises, so `parse_file` can tell it from a JSON syntax error.
const VERSION_ERR: &str = "Unsupported .bsc version: ";

/// The format version as the app reads it (ui/src/editor/docops.ts `normalizeDoc`: `raw.bsc !== 1`): any JSON number
/// equal to 1, so `1.0` (Python's json writes a float) opens as in the app (HO8). Anything else (1.5, 2, "1", true,
/// null) is refused with the value and the one version there is.
fn format_version<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    let v = Value::deserialize(d)?;
    if v.as_f64() == Some(1.0) {
        return Ok(1);
    }
    let mut shown = v.to_string();
    if shown.chars().count() > 40 {
        shown = shown.chars().take(40).collect::<String>() + "...";
    }
    Err(serde::de::Error::custom(format!("{VERSION_ERR}\"bsc\" is {shown}, expected 1.")))
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimSettings {
    /// Live max time step (s).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dt: Option<f64>,
    /// Simulated seconds per wall second in the live view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_range: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simulate: Option<SimulateSettings>,
    /// Default AC analysis: `{ "source": "V1", "fStart": 10, "fStop": 1e6, "ppd": 20 }`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ac: Option<AcSettings>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcSettings {
    /// Id of the source used as the 1 V (or 1 A) AC stimulus.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub f_start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub f_stop: Option<f64>,
    /// Points per decade.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ppd: Option<u32>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_step: Option<f64>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PartDef {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    #[serde(default)]
    pub pins: Vec<[i32; 2]>,
    #[serde(default)]
    pub p: Map<String, Value>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl PartDef {
    /// The part's `"bypass"` setting as written: `None` when the key is absent or null (the part is in the circuit).
    pub fn bypass_raw(&self) -> Option<&Value> {
        self.extra.get("bypass").filter(|v| !v.is_null())
    }
}

/// How a bypassed part is left out of the simulation (`"bypass"` on a part, docs/ARCHITECTURE.md).
pub const BYPASS_OPEN: &str = "open";
pub const BYPASS_SHORT: &str = "short";

/// A part the file keeps but the simulation leaves out (`"bypass": "open"` or `"short"`). An open part is not in the
/// netlist at all (the nets only it held float, as if it were deleted); a shorted two-pin part is replaced by a wire
/// from its first pin to its second, so the circuit is exactly the one with that wire drawn instead of the part.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bypassed {
    pub id: String,
    pub kind: String,
    /// `open` or `short`.
    pub mode: String,
    pub pins: Vec<[i32; 2]>,
}

/// Why a part id names no part of the netlisted circuit, when the cause is a bypass: "R5 is bypassed (open)".
pub fn bypass_reason(c: &Circuit, id: &str) -> Option<String> {
    c.bypassed(id).map(|b| format!("{} is bypassed ({})", b.id, b.mode))
}

/// Take the bypassed parts out of `file`: open ones are removed, shorted ones are removed and a wire joins their two
/// pins. A value other than "open" or "short", a short on a part without exactly two pins, and a bypassed ground are
/// errors (E_PARAM) and leave the part in the circuit.
fn take_bypassed(file: &mut BscFile) -> (Vec<Bypassed>, Vec<Diag>) {
    if !file.parts.iter().any(|p| p.bypass_raw().is_some()) {
        return (Vec::new(), Vec::new());
    }
    let mut out = Vec::new();
    let mut diags = Vec::new();
    let mut keep = Vec::with_capacity(file.parts.len());
    for p in std::mem::take(&mut file.parts) {
        let Some(v) = p.bypass_raw() else {
            keep.push(p);
            continue;
        };
        let (shown, mode) = (v.to_string(), v.as_str().unwrap_or("").to_string());
        let mode = mode.as_str();
        let bad = |msg: String, fix: String| Diag::error(codes::E_PARAM, msg, fix).with_parts([p.id.clone()]).with_at(p.pins.clone());
        if mode != BYPASS_OPEN && mode != BYPASS_SHORT {
            diags.push(bad(
                format!("{} has \"bypass\": {shown}, which is not a bypass setting.", p.id),
                format!("Set \"bypass\" on {} to \"open\" or \"short\", or remove it to keep the part in the circuit.", p.id),
            ));
            keep.push(p);
            continue;
        }
        if p.kind == "gnd" {
            diags.push(bad(format!("{} is a ground symbol, which cannot be bypassed.", p.id), format!("Remove \"bypass\" from {}, or delete the ground symbol.", p.id)));
            keep.push(p);
            continue;
        }
        if mode == BYPASS_SHORT && p.pins.len() != 2 {
            diags.push(bad(
                format!("{} has {} pins, so it cannot be bypassed as a short: only a two-pin part can be.", p.id, p.pins.len()),
                format!("Bypass {} as open, or remove \"bypass\" from it.", p.id),
            ));
            keep.push(p);
            continue;
        }
        if mode == BYPASS_SHORT {
            let (a, b) = (p.pins[0], p.pins[1]);
            file.wires.push([a[0], a[1], b[0], b[1]]);
        }
        out.push(Bypassed { id: p.id, kind: p.kind, mode: mode.to_string(), pins: p.pins });
    }
    file.parts = keep;
    (out, diags)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct LabelDef {
    pub name: String,
    pub at: [i32; 2],
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ProbeDef {
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<[i32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// A part after netlisting.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Part {
    pub id: String,
    /// Device type (`res`, `npn`, ...), the `.bsc` `type` field.
    pub kind: String,
    pub variant: Option<String>,
    /// Grid point of each pin, in DEVICES.md order.
    pub pins: Vec<[i32; 2]>,
    /// Net id of each pin (0 = ground).
    pub nets: Vec<usize>,
    /// Parameters as given in the file.
    pub p: Map<String, Value>,
}

thread_local! {
    /// While a device is built only to learn which parameter keys it reads (`track_reads`), the keys it asked for.
    static READS: std::cell::RefCell<Option<std::collections::HashSet<String>>> = const { std::cell::RefCell::new(None) };
}

/// Run `f` and return the parameter keys read through `Part::num`, `has` and `str` meanwhile.
pub fn track_reads(f: impl FnOnce()) -> std::collections::HashSet<String> {
    READS.with(|r| *r.borrow_mut() = Some(Default::default()));
    f();
    READS.with(|r| r.borrow_mut().take()).unwrap_or_default()
}

/// Records that a model read `key` (for the unknown-key check, params::unknown_key_notes).
pub(crate) fn note_read(key: &str) {
    READS.with(|r| {
        if let Some(set) = r.borrow_mut().as_mut() {
            set.insert(key.to_string());
        }
    });
}

impl Part {
    /// Numeric parameter or default.
    pub fn num(&self, key: &str, default: f64) -> f64 {
        note_read(key);
        match self.p.get(key) {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(default),
            Some(Value::Bool(b)) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            // "nan" / "inf" text never reaches a model (check_part reports it as E_PARAM)
            Some(Value::String(s)) => crate::params::part_value(&self.kind, key, s).filter(|v| v.is_finite()).unwrap_or(default),
            _ => default,
        }
    }
    /// Is the parameter set? An emptied text field ("") is not: the model uses its default, as `num` does.
    pub fn has(&self, key: &str) -> bool {
        note_read(key);
        matches!(self.p.get(key), Some(v) if !v.is_null() && v.as_str().is_none_or(|s| !s.trim().is_empty()))
    }
    pub fn str(&self, key: &str) -> Option<&str> {
        note_read(key);
        self.p.get(key).and_then(|v| v.as_str())
    }
    /// Human name of pin `i`: "R1 pin 1", "Q1 pin b".
    pub fn pin_label(&self, i: usize) -> String {
        format!("{} pin {}", self.id, crate::params::pin_name_of(self, i))
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinRef {
    /// Part index in `Circuit::parts`.
    pub part: usize,
    pub pin: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Net {
    pub id: usize,
    /// Label name, "0"/"GND" for ground, else N1, N2, ...
    pub name: String,
    /// Every grid point that belongs to this net (sorted).
    pub points: Vec<[i32; 2]>,
    pub pins: Vec<PinRef>,
}

/// Parsed and netlisted circuit.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Circuit {
    pub file: BscFile,
    pub parts: Vec<Part>,
    /// Net 0 is ground.
    pub nets: Vec<Net>,
    /// "x,y" -> net id for every connected grid point.
    pub net_of_point: BTreeMap<String, usize>,
    /// Warnings found while loading.
    pub diags: Vec<Diag>,
    /// The pre-solve checks ran on this circuit when it was loaded (`from_file`) and found no errors: the analyses can
    /// trust that verdict instead of running the same checks again ([`crate::analysis::engine_for`]). A circuit built by
    /// `netlist` alone is unchecked, and a caller that changes its parts in place has to load it again or leave this false.
    #[serde(default)]
    pub checked: bool,
    /// True if at least one ground part exists.
    pub has_ground: bool,
    /// Problems found while flattening sheets (missing child documents).
    #[serde(default)]
    pub load_diags: Vec<Diag>,
    /// Parts the file keeps but the simulation leaves out (`"bypass"`): not in `parts` nor in `file.parts`.
    #[serde(default)]
    pub bypassed: Vec<Bypassed>,
}

pub fn point_key(p: [i32; 2]) -> String {
    format!("{},{}", p[0], p[1])
}

impl Circuit {
    /// Each net no label names (`N@x,y`, also in a sheet or a second one: `sub/N@x,y`, `N@x,y#2`) by its parts' pins:
    /// `N@8,0` -> `R1.2/C1.1`, at most four pins, then `+n`. The agent summaries name such nets this way.
    pub fn unlabelled_net_pins(&self) -> std::collections::BTreeMap<String, String> {
        let mut out = std::collections::BTreeMap::new();
        for n in &self.nets {
            if !n.name.rsplit('/').next().is_some_and(|b| b.starts_with("N@")) {
                continue;
            }
            let all: Vec<String> = n.pins.iter().filter_map(|p| self.parts.get(p.part).map(|q| format!("{}.{}", q.id, crate::params::pin_name_of(q, p.pin)))).collect();
            let mut s = all.iter().take(4).cloned().collect::<Vec<_>>().join("/");
            if all.len() > 4 {
                s.push_str(&format!("/+{}", all.len() - 4));
            }
            out.insert(n.name.clone(), s);
        }
        out
    }

    pub fn part(&self, id: &str) -> Option<&Part> {
        self.parts.iter().find(|p| p.id == id)
    }
    pub fn part_index(&self, id: &str) -> Option<usize> {
        self.parts.iter().position(|p| p.id == id)
    }
    /// The bypassed part of this id (left out of the simulation), if it is one.
    pub fn bypassed(&self, id: &str) -> Option<&Bypassed> {
        self.bypassed.iter().find(|b| b.id == id)
    }
    pub fn net_at(&self, p: [i32; 2]) -> Option<usize> {
        self.net_of_point.get(&point_key(p)).copied()
    }
    pub fn net_name(&self, n: usize) -> &str {
        &self.nets[n].name
    }
    /// "Net N4 (C1 pin 2, R3 pin 1)".
    pub fn net_desc(&self, n: usize) -> String {
        let net = &self.nets[n];
        let mut pins: Vec<String> = net
            .pins
            .iter()
            .take(4)
            .map(|r| self.parts[r.part].pin_label(r.pin))
            .collect();
        if net.pins.len() > 4 {
            pins.push(format!("+{} more", net.pins.len() - 4));
        }
        if pins.is_empty() {
            format!("Net {}", net.name)
        } else {
            format!("Net {} ({})", net.name, pins.join(", "))
        }
    }
    /// Part ids touching a net.
    pub fn net_parts(&self, n: usize) -> Vec<String> {
        let mut v: Vec<String> = Vec::new();
        for r in &self.nets[n].pins {
            let id = &self.parts[r.part].id;
            if !v.contains(id) {
                v.push(id.clone());
            }
        }
        v
    }
    /// Highlight point for a net: its first pin, else its first point.
    pub fn net_points(&self, n: usize) -> Vec<[i32; 2]> {
        let net = &self.nets[n];
        if let Some(r) = net.pins.first() {
            vec![self.parts[r.part].pins[r.pin]]
        } else {
            net.points.iter().take(1).copied().collect()
        }
    }
}

/// Union-find over grid points.
struct Dsu {
    parent: Vec<usize>,
}
impl Dsu {
    fn find(&mut self, mut k: usize) -> usize {
        while self.parent[k] != k {
            self.parent[k] = self.parent[self.parent[k]];
            k = self.parent[k];
        }
        k
    }
    fn union(&mut self, a: usize, b: usize) {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra != rb {
            // keep the smaller root for determinism
            let (lo, hi) = if ra < rb { (ra, rb) } else { (rb, ra) };
            self.parent[hi] = lo;
        }
    }
}

/// Parse `.bsc` JSON into the raw file model.
pub fn parse_file(json: &str) -> Result<BscFile, Vec<Diag>> {
    let file = parse_json(json)?;
    // a graphics entry is an object with a "kind" and an [x, y] "at" (docs/ARCHITECTURE.md), as the editor reads it
    // (ui/src/editor/docops.ts): the app refused `"graphics": [1, 2]` and the CLI loaded it without a word, so an agent
    // could write a file the app cannot open (edge suite FZ1-differential, D31; T1)
    let num_pt = |v: Option<&Value>| v.and_then(Value::as_array).is_some_and(|a| a.len() == 2 && a.iter().all(|x| x.as_f64().is_some_and(f64::is_finite)));
    if let Some(i) = file.graphics.iter().position(|g| !(g.get("kind").is_some_and(Value::is_string) && num_pt(g.get("at")))) {
        return Err(vec![Diag::error(
            codes::E_PARSE,
            format!("graphics[{i}] needs \"kind\" and an [x, y] \"at\"."),
            "Give each graphics entry a \"kind\" and an [x, y] \"at\", or remove it.",
        )]);
    }
    Ok(file)
}

fn parse_json(json: &str) -> Result<BscFile, Vec<Diag>> {
    serde_json::from_str::<BscFile>(json).map_err(|e| {
        let text = e.to_string();
        if let Some(i) = text.find(VERSION_ERR) {
            // the message without serde's " at line 1 column 12"
            let msg = &text[i..text.rfind(" at line ").filter(|&j| j > i).unwrap_or(text.len())];
            return vec![Diag::error(codes::E_PARSE, msg.to_string(), "Set \"bsc\": 1 at the top of the file, or re-save the file from BetterSPICE.")];
        }
        vec![Diag::error(
            codes::E_PARSE,
            format!("The circuit file is not valid .bsc JSON at line {}, column {}: {}.", e.line(), e.column(), e),
            "Fix the JSON syntax at that position.",
        )]
    })
}

/// Net names for analysis results, matching the editor's naming so
/// cross-probing works: the net's name in the shallowest sheet instance where
/// it is named (power flag > port > global label > local label, the last one
/// of a kind wins, as in ui/src/engine/topology.ts); power and global names
/// are unprefixed, local labels and ports carry the sheet path ("S1/VOUT").
/// Ground without a name is "0"; any other unnamed net is "<prefix>N@x,y" with
/// the smallest (x, y) grid point of the net in that instance, in the
/// instance's own coordinates. Duplicate names get "#2", "#3"...
fn net_names(file: &BscFile, blocks: &[String], nets: &[Net], label_pts: &[usize], net_of_pt: &[usize]) -> Vec<String> {
    let nb = blocks.len().max(1);
    let block_of = |p: [i32; 2]| -> usize {
        if nb == 1 {
            return 0;
        }
        let b = (p[0] as f64 / crate::hier::SHEET_BLOCK as f64).round();
        if b >= 0.0 && (b as usize) < nb {
            b as usize
        } else {
            0
        }
    };
    let depth = |b: usize| blocks.get(b).map(|s| s.matches('/').count()).unwrap_or(0);
    let prefix = |b: usize| blocks.get(b).cloned().unwrap_or_default();
    // best label per net: (depth, block, -rank, -index)
    let mut best: Vec<Option<((usize, usize, i64, i64), usize)>> = vec![None; nets.len()];
    for (i, (l, &q)) in file.labels.iter().zip(label_pts).enumerate() {
        let rank = l.extra.get("rank").and_then(|v| v.as_i64()).unwrap_or(0);
        if rank < 0 || q == usize::MAX {
            continue;
        }
        let b = block_of(l.at);
        let key = (depth(b), b, -rank, -(i as i64));
        let id = net_of_pt[q];
        if best[id].as_ref().is_none_or(|(k, _)| key < *k) {
            best[id] = Some((key, i));
        }
    }
    let mut used: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    let mut taken: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut out = Vec::with_capacity(nets.len());
    for (id, net) in nets.iter().enumerate() {
        let base = if let Some((_, i)) = best[id] {
            file.labels[i].name.trim().to_string()
        } else if id == 0 {
            "0".to_string()
        } else {
            let pick = net.points.iter().map(|&p| {
                let b = block_of(p);
                (depth(b), b, [p[0] - b as i32 * crate::hier::SHEET_BLOCK, p[1]])
            }).min();
            match pick {
                Some((_, b, q)) => format!("{}N@{},{}", prefix(b), q[0], q[1]),
                None => format!("N{id}"),
            }
        };
        // two nets never share a name, even when a label is itself called "X#2"
        let mut c = *used.get(&base).unwrap_or(&0);
        let mut name = base.clone();
        loop {
            c += 1;
            if c > 1 {
                name = format!("{base}#{c}");
            }
            if !taken.contains(&name) {
                break;
            }
        }
        used.insert(base, c);
        taken.insert(name.clone());
        out.push(name);
    }
    out
}

/// The first symbol of each isolated ground domain carries the domain's isolation barrier from the domain's
/// net to the main ground: `_iso` (the domain), `r_iso` and `c_iso` (from the first symbol of the domain that
/// sets each, else 1 GΩ and 10 pF). A domain wired to the main ground gets none (checks warn).
/// `r_iso` / `c_iso` belong to the domain (the editor writes them to every symbol of it); the "first symbol that
/// sets it" rule only settles symbols that disagree (an old file), the same in the SPICE export and the JS engine.
fn mark_iso_barriers(parts: &mut [Part]) {
    let mut doms: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, p) in parts.iter().enumerate() {
        if p.kind == "gnd" && !p.nets.is_empty() {
            if let Some(d) = gnd_domain(&p.p) {
                doms.entry(d).or_default().push(i);
            }
        }
    }
    for (d, idx) in doms {
        let a = idx[0];
        if parts[a].nets[0] == 0 {
            continue;
        }
        let pick = |k: &str, dflt: f64| idx.iter().find(|&&i| parts[i].has(k)).map(|&i| parts[i].num(k, dflt)).unwrap_or(dflt);
        let (r, c) = (pick("r_iso", ISO_R_DEFAULT), pick("c_iso", ISO_C_DEFAULT));
        let p = &mut parts[a].p;
        p.insert("_iso".into(), Value::String(d));
        p.insert("r_iso".into(), Value::from(r));
        p.insert("c_iso".into(), Value::from(c));
    }
}

/// The barriers again after an isolated ground's `r_iso` / `c_iso` changed in `c.file` (a live edit): the ground
/// parts' parameters back from the file (its parts are `c.parts`, in order), then [`mark_iso_barriers`].
pub fn remark_iso_barriers(c: &mut Circuit) {
    for (p, fp) in c.parts.iter_mut().zip(&c.file.parts) {
        if p.kind == "gnd" {
            p.p = fp.p.clone();
        }
    }
    mark_iso_barriers(&mut c.parts);
}

/// A power flag's own voltage (`v`, a number or "5V" text): the net it names is then an ideal DC source from the net to the
/// main ground. `None` for a plain flag (a pure net name) and for ground flags.
pub fn power_flag_voltage(pw: &PowerDef) -> Option<f64> {
    if pw.is_ground() {
        return None;
    }
    let v = match pw.extra.get("v")? {
        Value::Number(n) => n.as_f64()?,
        Value::String(t) => flag_volts_text(t)?,
        _ => return None,
    };
    v.is_finite().then_some(v)
}

/// Voltage text of a power flag, the editor's rule (ui/src/engine/powerSource.ts parseVoltageText): "5V", "+3.3V",
/// "-12 V", "3V3" (3.3 V, the RKM style of IEC 60062) or a bare number; anything else ("5m", "VCC5V") is no voltage.
/// The SI-prefix parser read "3V3" as 3 V and "5m" as 5 mV where the editor and the JS engine saw 3.3 V and no source.
fn flag_volts_text(text: &str) -> Option<f64> {
    let t: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let (sign, body) = match t.strip_prefix(['+', '-']) {
        Some(rest) => (if t.starts_with('-') { "-" } else { "" }, rest),
        None => ("", t.as_str()),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let dec = |s: &str| match s.split_once('.') {
        Some((a, b)) => digits(a) && digits(b),
        None => digits(s),
    };
    let num = if let Some(n) = body.strip_suffix(['V', 'v']).filter(|n| dec(n)) {
        n.to_string()
    } else if let Some((a, b)) = body.split_once(['V', 'v']).filter(|(a, b)| digits(a) && digits(b)) {
        format!("{a}.{b}")
    } else if dec(body) {
        body.to_string()
    } else {
        return None;
    };
    format!("{sign}{num}").parse().ok()
}

/// The part id of a net's implicit source: `PWR_` and the net name with a sign spelled as a letter (`+` P, `-` N) and any other
/// character but letters, digits and `_` as `_`. The sign is in it, so +5V (PWR_P5V) and -5V (PWR_N5V) are two sources
/// (W1-01: both were PWR__5V and the file was refused); the id depends only on the net name. ui/src/engine/powerSource.ts
/// powerSourceId is the same rule.
pub fn power_source_id(net: &str) -> String {
    let body: String = net.trim().chars().map(|c| match c {
        '+' => 'P',
        '-' => 'N',
        c if c.is_ascii_alphanumeric() || c == '_' => c,
        _ => '_',
    }).collect();
    format!("PWR_{body}")
}

/// One implicit source per net named by power flags that carry a voltage: (net, where its source plugs in, volts, how many
/// flags). Flags of one net share the source; two flags of one net with different voltages are an error naming both.
fn power_sources(file: &BscFile) -> (Vec<(String, [i32; 2], f64)>, Vec<Diag>) {
    let mut out: Vec<(String, [i32; 2], f64)> = Vec::new();
    let mut diags = Vec::new();
    for pw in &file.power {
        let Some(v) = power_flag_voltage(pw) else { continue };
        let net = pw.net.trim().to_string();
        match out.iter().find(|o| o.0 == net) {
            None => out.push((net, pw.at, v)),
            Some(o) if (o.2 - v).abs() > 1e-12 * o.2.abs().max(v.abs()).max(1.0) => {
                let (f1, f2) = (crate::diag::eng(o.2, "V"), crate::diag::eng(v, "V"));
                diags.push(
                    Diag::error(
                        codes::E_PARAM,
                        format!("The power flags of net {net} give it two voltages: {f1} at ({}, {}) and {f2} at ({}, {}).", o.1[0], o.1[1], pw.at[0], pw.at[1]),
                        format!("Give every flag of {net} the same voltage, or rename one of them."),
                    )
                    .with_at([o.1, pw.at]),
                );
            }
            Some(_) => {}
        }
    }
    (out, diags)
}

/// Build nets from geometry. Never fails; problems become diags later.
pub fn netlist(file: BscFile) -> Circuit {
    let hier = crate::hier::is_hier(&file);
    let (mut file, mut flat_diags, blocks) = if hier { crate::hier::flatten(&file) } else { (file, Vec::new(), vec![String::new()]) };
    // bypassed parts leave the netlist here (a shorted one leaves a wire across its pins), before anything reads parts
    let (bypassed, by_diags) = take_bypassed(&mut file);
    flat_diags.extend(by_diags);
    // flags with voltages of every sheet (the flattened file carries them in `power`; their names are labels by now)
    let (pw_src, pw_diags) = power_sources(&file);
    if hier {
        file.power.clear();
    }
    flat_diags.extend(pw_diags);
    // a power flag with a voltage is an ideal DC source from its net to the main ground: a `vdc` part whose second pin
    // sits on a private point joined to ground by a label (nothing changes for a file without voltages on its flags)
    for (k, (net, at, v)) in pw_src.iter().enumerate() {
        let gp = [-1_000_000 - k as i32, -1_000_000];
        let mut pp = Map::new();
        pp.insert("v".into(), Value::from(*v));
        file.parts.push(PartDef { id: power_source_id(net), kind: "vdc".into(), variant: None, pins: vec![*at, gp], p: pp, extra: Map::new() });
        let mut extra = Map::new();
        extra.insert("keys".into(), serde_json::json!(["GROUND"]));
        extra.insert("rank".into(), Value::from(-1));
        file.labels.push(LabelDef { name: "0".into(), at: gp, extra });
    }
    // isolated grounds (rule 3a): a gnd part with a domain name is a named point of that global net, like a
    // power flag, so its symbols, power flags and the sheet's labels of the same name join; it names the net
    let iso_labels: Vec<LabelDef> = file
        .parts
        .iter()
        .filter(|p| p.kind == "gnd" && !p.pins.is_empty())
        .filter_map(|p| {
            let d = gnd_domain(&p.p)?;
            let prefix = p.id.rfind('/').map(|i| &p.id[..=i]).unwrap_or("");
            let mut extra = Map::new();
            extra.insert("keys".into(), serde_json::json!([format!("G|{d}"), crate::hier::local_key(prefix, &d)]));
            extra.insert("rank".into(), Value::from(3));
            extra.insert("iso".into(), Value::Bool(true));
            Some(LabelDef { name: d, at: p.pins[0], extra })
        })
        .collect();
    file.labels.extend(iso_labels);
    // Collect points.
    let mut idx: BTreeMap<[i32; 2], usize> = BTreeMap::new();
    let mut pts: Vec<[i32; 2]> = Vec::new();
    let mut id_of = |p: [i32; 2], pts: &mut Vec<[i32; 2]>| -> usize {
        *idx.entry(p).or_insert_with(|| {
            pts.push(p);
            pts.len() - 1
        })
    };
    let mut wire_ends = Vec::new();
    for w in &file.wires {
        let a = id_of([w[0], w[1]], &mut pts);
        let b = id_of([w[2], w[3]], &mut pts);
        wire_ends.push((a, b));
    }
    let mut part_pts: Vec<Vec<usize>> = Vec::new();
    // extra package pins of custom symbols tied to their device pin (symPins lists)
    let mut aux_ties: Vec<(usize, usize)> = Vec::new();
    for p in &file.parts {
        let ids: Vec<usize> = p.pins.iter().map(|&q| id_of(q, &mut pts)).collect();
        for (q, k) in crate::hier::aux_pin_points(&file, p) {
            let a = id_of(q, &mut pts);
            aux_ties.push((a, ids[k]));
        }
        part_pts.push(ids);
    }
    // bus labels (D[0..7]) are not connection points (rule 8): usize::MAX
    let mut label_pts = Vec::new();
    for l in &file.labels {
        label_pts.push(if crate::hier::is_bus_name(&l.name) { usize::MAX } else { id_of(l.at, &mut pts) });
    }
    let n = pts.len();
    // virtual node for ground
    let gnd_v = n;
    let mut dsu = Dsu { parent: (0..=n).collect() };
    for &(a, b) in &wire_ends {
        dsu.union(a, b);
    }
    for &(a, b) in &aux_ties {
        dsu.union(a, b);
    }
    let mut has_ground = false;
    for (p, pp) in file.parts.iter().zip(&part_pts) {
        if p.kind == "gnd" && gnd_domain(&p.p).is_none() {
            has_ground = true;
            for &q in pp {
                dsu.union(q, gnd_v);
            }
        }
    }
    // pass-through joins (DEVICES_EXT.md): net_tie merges its pins; mated connectors join pin by pin
    for (p, pp) in file.parts.iter().zip(&part_pts) {
        if p.kind == "net_tie" {
            for w in pp.windows(2) {
                dsu.union(w[0], w[1]);
            }
        }
    }
    let mut mates: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, p) in file.parts.iter().enumerate() {
        if p.kind == "conn" {
            let m = p.p.get("mate").and_then(|v| v.as_str()).unwrap_or("").trim();
            let rc = p.p.get("r_contact").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if !m.is_empty() && rc == 0.0 {
                mates.entry(m.to_string()).or_default().push(i);
            }
        }
    }
    let parse_map = |p: &PartDef| -> Option<Vec<(usize, usize)>> {
        let s = p.p.get("mate_map")?.as_str()?;
        s.split_whitespace()
            .map(|t| {
                let (a, b) = t.split_once(':')?;
                Some((a.trim().parse::<usize>().ok()?.checked_sub(1)?, b.trim().parse::<usize>().ok()?.checked_sub(1)?))
            })
            .collect()
    };
    for group in mates.values() {
        let c0 = group[0];
        for &ci in &group[1..] {
            let pairs: Vec<(usize, usize)> = if let Some(m) = parse_map(&file.parts[ci]) {
                m.into_iter().map(|(a, b)| (b, a)).collect()
            } else if let Some(m) = parse_map(&file.parts[c0]) {
                m
            } else {
                (0..part_pts[c0].len().min(part_pts[ci].len())).map(|k| (k, k)).collect()
            };
            for (k0, k1) in pairs {
                if let (Some(&a), Some(&b)) = (part_pts[c0].get(k0), part_pts[ci].get(k1)) {
                    dsu.union(a, b);
                }
            }
        }
    }
    // labels: equal join keys join; "GROUND" (gnd power flag, label 0 / GND) joins ground
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    for (l, &q) in file.labels.iter().zip(&label_pts) {
        if q == usize::MAX {
            continue;
        }
        for k in crate::hier::label_keys(l) {
            if k == "GROUND" {
                dsu.union(q, gnd_v);
                has_ground = true;
                continue;
            }
            if let Some(&o) = by_key.get(&k) {
                dsu.union(q, o);
            } else {
                by_key.insert(k, q);
            }
        }
    }
    // Assign net ids. Ground root = net 0. Others ordered by the smallest
    // grid point (x, then y) of the net: deterministic and stable.
    let gnd_root = dsu.find(gnd_v);
    let mut root_net: BTreeMap<usize, usize> = BTreeMap::new();
    root_net.insert(gnd_root, 0);
    // pts are not sorted; order roots by min point.
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by_key(|&i| (pts[i][0], pts[i][1]));
    let mut nets: Vec<Net> = vec![Net { id: 0, name: "GND".into(), points: vec![], pins: vec![] }];
    let mut net_of_pt = vec![0usize; n];
    for &i in &order {
        let r = dsu.find(i);
        let id = *root_net.entry(r).or_insert_with(|| {
            let id = nets.len();
            nets.push(Net { id, name: String::new(), points: vec![], pins: vec![] });
            id
        });
        net_of_pt[i] = id;
        nets[id].points.push(pts[i]);
    }
    // names, like the editor's flat netlist naming (see `net_names`)
    let names = net_names(&file, &blocks, &nets, &label_pts, &net_of_pt);
    for (net, nm) in nets.iter_mut().zip(names) {
        net.name = nm;
    }
    let mut parts = Vec::new();
    for (pi, (p, pp)) in file.parts.iter().zip(&part_pts).enumerate() {
        let pnets: Vec<usize> = pp.iter().map(|&q| net_of_pt[q]).collect();
        for (k, &nid) in pnets.iter().enumerate() {
            nets[nid].pins.push(PinRef { part: pi, pin: k });
        }
        parts.push(Part {
            id: p.id.clone(),
            kind: p.kind.clone(),
            variant: p.variant.clone(),
            pins: p.pins.clone(),
            nets: pnets,
            // ngspice's source parameter names (`pw`, `per`, `td`, `vo`, ...) read as BetterSPICE's (HX4-14)
            p: crate::params::with_spice_names(&p.kind, &p.p).unwrap_or_else(|| p.p.clone()),
        });
    }
    mark_iso_barriers(&mut parts);
    let mut net_of_point = BTreeMap::new();
    for (i, &p) in pts.iter().enumerate() {
        net_of_point.insert(point_key(p), net_of_pt[i]);
    }
    Circuit { file, parts, nets, net_of_point, diags: Vec::new(), checked: false, has_ground, load_diags: flat_diags, bypassed }
}
