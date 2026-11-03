//! Digital ICs on the shared logic building blocks (DEVICES_EXT 0.3, 0.5):
//! `gate` (single gates, optional supply pins) and `logic` (74xx / 4000
//! packages in package pin order).
//!
//! - din: level from the pin voltage against the family threshold (mid
//!   snap, or Schmitt with 0.15 Vcc hysteresis) relative to the chip's own
//!   GND pin; 3.5 pF to GND; ESD clamps to VCC / GND unless the family is
//!   tolerant. Level changes are located as events.
//! - dout: push-pull from the chip's own VCC / GND pins (rout_h / rout_l,
//!   edge tr, after tpd), so output current is drawn from the supply pins
//!   and KCL holds; open drain has no high side; tri-state = both off.
//! - supply: icc between VCC and GND; below the family minimum every
//!   output is released and W_SUPPLY is reported.

use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, Edge, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

// ------------------------------------------------------------- pin tables

struct Pkg {
    pins: &'static [&'static str],
    ins: &'static [&'static str],
    outs: &'static [&'static str],
}

const Q2: &[&str] = &["1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3A", "3B", "4Y", "4A", "4B", "VCC"];
const Q2_IN: &[&str] = &["1A", "1B", "2A", "2B", "3A", "3B", "4A", "4B"];
const Q_OUT: &[&str] = &["1Y", "2Y", "3Y", "4Y"];
const Q02: &[&str] = &["1Y", "1A", "1B", "2Y", "2A", "2B", "GND", "3A", "3B", "3Y", "4A", "4B", "4Y", "VCC"];
const HEX: &[&str] = &["1A", "1Y", "2A", "2Y", "3A", "3Y", "GND", "4Y", "4A", "5Y", "5A", "6Y", "6A", "VCC"];
const HEX_IN: &[&str] = &["1A", "2A", "3A", "4A", "5A", "6A"];
const HEX_OUT: &[&str] = &["1Y", "2Y", "3Y", "4Y", "5Y", "6Y"];
const P125: &[&str] = &["1nOE", "1A", "1Y", "2nOE", "2A", "2Y", "GND", "3Y", "3A", "3nOE", "4Y", "4A", "4nOE", "VCC"];
const P125_IN: &[&str] = &["1nOE", "1A", "2nOE", "2A", "3nOE", "3A", "4nOE", "4A"];
const P74: &[&str] = &["1nCLR", "1D", "1CLK", "1nPRE", "1Q", "1nQ", "GND", "2nQ", "2Q", "2nPRE", "2CLK", "2D", "2nCLR", "VCC"];
const P74_IN: &[&str] = &["1nCLR", "1D", "1CLK", "1nPRE", "2nCLR", "2D", "2CLK", "2nPRE"];
const P74_OUT: &[&str] = &["1Q", "1nQ", "2Q", "2nQ"];
const P138: &[&str] = &["A", "B", "C", "nG2A", "nG2B", "G1", "nY7", "GND", "nY6", "nY5", "nY4", "nY3", "nY2", "nY1", "nY0", "VCC"];
const P138_IN: &[&str] = &["A", "B", "C", "nG2A", "nG2B", "G1"];
const P138_OUT: &[&str] = &["nY0", "nY1", "nY2", "nY3", "nY4", "nY5", "nY6", "nY7"];
const P151: &[&str] = &["D3", "D2", "D1", "D0", "Y", "nW", "nG", "GND", "C", "B", "A", "D7", "D6", "D5", "D4", "VCC"];
const P151_IN: &[&str] = &["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "A", "B", "C", "nG"];
const P151_OUT: &[&str] = &["Y", "nW"];
const P157: &[&str] = &["S", "1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3B", "3A", "4Y", "4B", "4A", "nG", "VCC"];
const P157_IN: &[&str] = &["S", "1A", "1B", "2A", "2B", "3A", "3B", "4A", "4B", "nG"];
const P161: &[&str] = &["nCLR", "CLK", "A", "B", "C", "D", "ENP", "GND", "nLOAD", "ENT", "QD", "QC", "QB", "QA", "RCO", "VCC"];
const P161_IN: &[&str] = &["nCLR", "CLK", "A", "B", "C", "D", "ENP", "nLOAD", "ENT"];
const P161_OUT: &[&str] = &["QA", "QB", "QC", "QD", "RCO"];
const P164: &[&str] = &["A", "B", "QA", "QB", "QC", "QD", "GND", "CLK", "nCLR", "QE", "QF", "QG", "QH", "VCC"];
const P164_IN: &[&str] = &["A", "B", "CLK", "nCLR"];
const QAH: &[&str] = &["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH"];
const P165: &[&str] = &["SH_nLD", "CLK", "E", "F", "G", "H", "nQH", "GND", "QH", "SER", "A", "B", "C", "D", "CLK_INH", "VCC"];
const P165_IN: &[&str] = &["SH_nLD", "CLK", "A", "B", "C", "D", "E", "F", "G", "H", "SER", "CLK_INH"];
const P165_OUT: &[&str] = &["QH", "nQH"];
const P244: &[&str] = &["1nOE", "1A1", "2Y4", "1A2", "2Y3", "1A3", "2Y2", "1A4", "2Y1", "GND", "2A1", "1Y4", "2A2", "1Y3", "2A3", "1Y2", "2A4", "1Y1", "2nOE", "VCC"];
const P244_IN: &[&str] = &["1nOE", "1A1", "1A2", "1A3", "1A4", "2nOE", "2A1", "2A2", "2A3", "2A4"];
const P244_OUT: &[&str] = &["1Y1", "1Y2", "1Y3", "1Y4", "2Y1", "2Y2", "2Y3", "2Y4"];
const P245: &[&str] = &["DIR", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "GND", "B8", "B7", "B6", "B5", "B4", "B3", "B2", "B1", "nOE", "VCC"];
const P245_IN: &[&str] = &["DIR", "nOE", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"];
const P245_OUT: &[&str] = &["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"];
const P573: &[&str] = &["nOE", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "GND", "LE", "Q8", "Q7", "Q6", "Q5", "Q4", "Q3", "Q2", "Q1", "VCC"];
const P573_IN: &[&str] = &["nOE", "LE", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"];
const P574: &[&str] = &["nOE", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "GND", "CLK", "Q8", "Q7", "Q6", "Q5", "Q4", "Q3", "Q2", "Q1", "VCC"];
const P574_IN: &[&str] = &["nOE", "CLK", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"];
const Q18: &[&str] = &["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"];
const P595: &[&str] = &["QB", "QC", "QD", "QE", "QF", "QG", "QH", "GND", "QH'", "nSRCLR", "SRCLK", "RCLK", "nOE", "SER", "QA", "VCC"];
const P595_IN: &[&str] = &["SER", "SRCLK", "RCLK", "nSRCLR", "nOE"];
const P595_OUT: &[&str] = &["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH", "QH'"];
const P4017: &[&str] = &["Q5", "Q1", "Q0", "Q2", "Q6", "Q7", "Q3", "VSS", "Q8", "Q4", "Q9", "CO", "CLK_INH", "CLK", "RST", "VDD"];
const P4017_IN: &[&str] = &["CLK", "CLK_INH", "RST"];
const P4017_OUT: &[&str] = &["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "CO"];
const P4040: &[&str] = &["Q12", "Q6", "Q5", "Q7", "Q4", "Q3", "Q2", "VSS", "Q1", "CLK", "RST", "Q9", "Q8", "Q10", "Q11", "VDD"];
const P4040_IN: &[&str] = &["CLK", "RST"];
const P4040_OUT: &[&str] = &["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10", "Q11", "Q12"];
const P4060: &[&str] = &["Q12", "Q13", "Q14", "Q6", "Q5", "Q7", "Q4", "VSS", "PHO", "PHOB", "PHI", "RST", "Q9", "Q8", "Q10", "VDD"];
const P4060_IN: &[&str] = &["PHI", "RST"];
const P4060_OUT: &[&str] = &["PHOB", "PHO", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10", "Q12", "Q13", "Q14"];
const P4511: &[&str] = &["B", "C", "nLT", "nBL", "LE", "D", "A", "VSS", "e", "d", "c", "b", "a", "g", "f", "VDD"];
const P4511_IN: &[&str] = &["A", "B", "C", "D", "nLT", "nBL", "LE"];
const P4511_OUT: &[&str] = &["a", "b", "c", "d", "e", "f", "g"];
const P123: &[&str] = &["1nA", "1B", "1nCLR", "1nQ", "2Q", "2CEXT", "2REXT", "GND", "2nA", "2B", "2nCLR", "2nQ", "1Q", "1CEXT", "1REXT", "VCC"];
const P123_IN: &[&str] = &["1nA", "1B", "1nCLR", "2nA", "2B", "2nCLR"];
const P123_OUT: &[&str] = &["1Q", "1nQ", "2Q", "2nQ"];
const P1G2: &[&str] = &["A", "B", "GND", "Y", "VCC"];
const P1G1: &[&str] = &["NC", "A", "GND", "Y", "VCC"];
const P1G125: &[&str] = &["nOE", "A", "GND", "Y", "VCC"];

pub const LOGIC_VARIANTS: &[&str] = &[
    "00", "02", "04", "08", "14", "32", "86", "125", "74", "138", "151", "157", "161", "164", "165", "244", "245", "573", "574", "595", "4017", "4040",
    "4060", "4511", "123", "1g00", "1g04", "1g08", "1g14", "1g32", "1g86", "1g125", "u04",
];

fn pkg(v: &str) -> Option<Pkg> {
    let p = |pins, ins, outs| Some(Pkg { pins, ins, outs });
    match v {
        "00" | "08" | "32" | "86" => p(Q2, Q2_IN, Q_OUT),
        "02" => p(Q02, Q2_IN, Q_OUT),
        "04" | "14" | "u04" => p(HEX, HEX_IN, HEX_OUT),
        "125" => p(P125, P125_IN, Q_OUT),
        "74" => p(P74, P74_IN, P74_OUT),
        "138" => p(P138, P138_IN, P138_OUT),
        "151" => p(P151, P151_IN, P151_OUT),
        "157" => p(P157, P157_IN, Q_OUT),
        "161" => p(P161, P161_IN, P161_OUT),
        "164" => p(P164, P164_IN, QAH),
        "165" => p(P165, P165_IN, P165_OUT),
        "244" => p(P244, P244_IN, P244_OUT),
        "245" => p(P245, P245_IN, P245_OUT),
        "573" => p(P573, P573_IN, Q18),
        "574" => p(P574, P574_IN, Q18),
        "595" => p(P595, P595_IN, P595_OUT),
        "4017" => p(P4017, P4017_IN, P4017_OUT),
        "4040" => p(P4040, P4040_IN, P4040_OUT),
        "4060" => p(P4060, P4060_IN, P4060_OUT),
        "4511" => p(P4511, P4511_IN, P4511_OUT),
        "123" => p(P123, P123_IN, P123_OUT),
        "1g00" | "1g08" | "1g32" | "1g86" => p(P1G2, &["A", "B"], &["Y"]),
        "1g04" | "1g14" => p(P1G1, &["A"], &["Y"]),
        "1g125" => p(P1G125, &["nOE", "A"], &["Y"]),
        _ => None,
    }
}

// gate type: variants and pins
pub const GATE_BASE: &[&str] = &[
    "and2", "and3", "and4", "and8", "nand2", "nand3", "nand4", "nand8", "or2", "or3", "or4", "or8", "nor2", "nor3", "nor4", "nor8", "xor2", "xnor2", "buf",
    "inv", "buf_st", "inv_st", "tri_buf", "tri_inv",
];
const G_IN: &[&str] = &["in1", "in2", "in3", "in4", "in5", "in6", "in7", "in8"];

fn gate_split(v: &str) -> Option<(&str, bool)> {
    let (b, p) = match v.strip_suffix("_p") {
        Some(b) => (b, true),
        None => (v, false),
    };
    GATE_BASE.contains(&b).then_some((b, p))
}

// ------------------------------------------------------- sequential units
//
// Single flip-flops and latches for the live view of vendor subcircuits (`bspice models equiv`); they are `gate`
// variants but not in `GATE_BASE` (no library symbol): the equivalent record names them.
//
// Variant grammar: `<base>[_s][_r][_oe][_nq][_p]`.
//   base: `ff_d` (pins d clk), `ff_jk` (j k clk), `latch_d` (d en)
//   `_s` / `_r`: asynchronous set / reset pin (`set`, `rst`, active high unless `slow` = 1)
//   `_oe`: active-low output enable pin `oe` (outputs released while it is high)
//   `_nq`: no complementary output (pins q only, else q qn)
//   `_p`: VCC / GND pins last (the outputs are powered from them)
// Parameters: `neg` = 1 clocks on the falling edge (latch: transparent while en is low), `slow` = 1 set / reset are
// active low, `jinv` / `kinv` = 1 invert J / K (JBAR / KBAR pins), plus the usual `vcc`, `tpd`, `family`.
// When set and reset are both active both outputs are high (7474, 7476, CD4027) and the stored bit is kept.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeqKind {
    D,
    Jk,
    Latch,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SeqSpec {
    pub kind: SeqKind,
    pub set: bool,
    pub rst: bool,
    pub oe: bool,
    pub nq: bool,
}

/// Parse a sequential variant: (spec, has supply pins).
pub fn seq_parse(v: &str) -> Option<(SeqSpec, bool)> {
    let (v, p) = match v.strip_suffix("_p") {
        Some(b) => (b, true),
        None => (v, false),
    };
    let (v, nq) = match v.strip_suffix("_nq") {
        Some(b) => (b, true),
        None => (v, false),
    };
    let (v, oe) = match v.strip_suffix("_oe") {
        Some(b) => (b, true),
        None => (v, false),
    };
    let (v, rst) = match v.strip_suffix("_r") {
        Some(b) => (b, true),
        None => (v, false),
    };
    let (v, set) = match v.strip_suffix("_s") {
        Some(b) => (b, true),
        None => (v, false),
    };
    let kind = match v {
        "ff_d" => SeqKind::D,
        "ff_jk" => SeqKind::Jk,
        "latch_d" => SeqKind::Latch,
        _ => return None,
    };
    Some((SeqSpec { kind, set, rst, oe, nq }, p))
}

/// Pin names of a sequential variant (leaked once per variant string: there are few).
fn seq_pins(v: &str) -> Option<&'static [&'static str]> {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<String, &'static [&'static str]>>> = OnceLock::new();
    let (s, sup) = seq_parse(v)?;
    let mut c = CACHE.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap();
    if let Some(p) = c.get(v) {
        return Some(p);
    }
    let mut names: Vec<&'static str> = match s.kind {
        SeqKind::D => vec!["d", "clk"],
        SeqKind::Jk => vec!["j", "k", "clk"],
        SeqKind::Latch => vec!["d", "en"],
    };
    if s.set {
        names.push("set");
    }
    if s.rst {
        names.push("rst");
    }
    if s.oe {
        names.push("oe");
    }
    names.push("q");
    if !s.nq {
        names.push("qn");
    }
    if sup {
        names.extend(["VCC", "GND"]);
    }
    let leaked: &'static [&'static str] = Box::leak(names.into_boxed_slice());
    c.insert(v.to_string(), leaked);
    Some(leaked)
}

/// Gate pin names (static tables for every variant).
fn gate_pins(v: &str) -> Option<&'static [&'static str]> {
    if let Some(p) = seq_pins(v) {
        return Some(p);
    }
    let (b, p) = gate_split(v)?;
    macro_rules! t {
        ($($s:expr),*) => {
            if p { &[$($s,)* "VCC", "GND"] } else { &[$($s),*] }
        };
    }
    Some(match b {
        "buf" | "inv" | "buf_st" | "inv_st" => t!("in", "out"),
        "tri_buf" | "tri_inv" => t!("in", "oe", "out"),
        "xor2" | "xnor2" | "and2" | "nand2" | "or2" | "nor2" => t!("in1", "in2", "out"),
        "and3" | "nand3" | "or3" | "nor3" => t!("in1", "in2", "in3", "out"),
        "and4" | "nand4" | "or4" | "nor4" => t!("in1", "in2", "in3", "in4", "out"),
        _ => t!("in1", "in2", "in3", "in4", "in5", "in6", "in7", "in8", "out"),
    })
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    match kind {
        "logic" => Some(pkg(variant.unwrap_or("00")).map_or(Q2, |p| p.pins)),
        "gate" => Some(gate_pins(variant.unwrap_or("nand2")).unwrap_or(&["in1", "in2", "out"])),
        _ => None,
    }
}

const COUNTS: [[usize; 1]; 21] = [[0], [1], [2], [3], [4], [5], [6], [7], [8], [9], [10], [11], [12], [13], [14], [15], [16], [17], [18], [19], [20]];

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    let n = pin_names(kind, variant)?.len();
    Some(&COUNTS[n.min(20)])
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    matches!(kind, "logic" | "gate").then(|| vec![ge0("tpd"), gt0("vcc"), range("od", 0.0, 1.0), range("schmitt", 0.0, 1.0), range("neg", 0.0, 1.0), range("slow", 0.0, 1.0), range("jinv", 0.0, 1.0), range("kinv", 0.0, 1.0)])
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    match p.kind.as_str() {
        "logic" => {
            let v = p.variant.as_deref().unwrap_or("00");
            if pkg(v).is_none() {
                out.push(variant_err(p, LOGIC_VARIANTS));
            }
        }
        _ => {
            let v = p.variant.as_deref().unwrap_or("nand2");
            if gate_split(v).is_none() && seq_parse(v).is_none() {
                let mut all: Vec<&str> = GATE_BASE.to_vec();
                all.push("…_p");
                out.push(variant_err(p, &all));
            }
        }
    }
    check_family(p, out);
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    let names = pin_names(&p.kind, p.variant.as_deref())?;
    // inputs and outputs see the supply pins (clamps, output stages)
    let n = p.pins.len().min(names.len());
    let has_sup = names.iter().any(|x| matches!(*x, "VCC" | "VDD"));
    let groups = if has_sup { vec![(0..n).filter(|&k| names[k] != "NC").collect()] } else { vec![(0..n).chain(std::iter::once(crate::checks::GND)).collect()] };
    let optional = (0..n).filter(|&k| names[k] == "NC").collect();
    Some(DcInfo { groups, vbranches: vec![], ibranches: vec![], optional })
}

// ------------------------------------------------------------ io blocks

pub struct DIn {
    pub net: usize,
    pub pin: usize,
    cin: Cap2,
    up: Option<Led>,
    dn: Option<Led>,
}

pub struct DOut {
    pub net: usize,
    pub pin: usize,
    hi: G2,
    lo: G2,
    pub lvl: Edge,
    pub oe: Edge,
    pub od: bool,
}

impl DOut {
    /// (high-side g, low-side g) at time t.
    fn g(&self, t: f64, rh: f64, rl: f64) -> (f64, f64) {
        let s = self.lvl.value(t);
        let e = self.oe.value(t);
        let gh = if self.od { 0.0 } else { e * s / rh } + 1e-9;
        let gl = e * (1.0 - s) / rl + 1e-9;
        (gh, gl)
    }
}

#[derive(Clone, Copy, Debug)]
enum Func {
    Nand4x,
    And4x,
    Or4x,
    Nor4x,
    Xor4x,
    Inv6x,
    Buf125,
    Dff74,
    Dec138,
    Mux151,
    Mux157,
    Cnt161,
    Sr164,
    Sr165,
    Buf244,
    Xcvr245,
    Latch573,
    Ff574,
    Sr595,
    Cnt4017,
    Cnt4040,
    Cnt4060,
    Dec4511,
    Mono123,
    // single gates (gate type and 1gxx)
    And { n: u8, inv: bool },
    Or { n: u8, inv: bool },
    Xor { inv: bool },
    Buf { inv: bool },
    Tri { inv: bool },
    /// flip-flop or latch unit (`seq_parse`): spec, falling edge / active-low enable, active-low set / reset, J / K inverted
    Seq { s: SeqSpec, neg: bool, slow: bool, jinv: bool, kinv: bool },
}

const QN: usize = 8;

pub struct Chip {
    id: String,
    fam: Family,
    func: Func,
    nets: Vec<usize>,
    vcc: Option<usize>,
    gnd: Option<usize>,
    vfix: f64,
    ins: Vec<DIn>,
    outs: Vec<DOut>,
    sup: G2,
    rh: f64,
    rl: f64,
    tpd: f64,
    icc: f64,
    schmitt: bool,
    lv: u64,
    st: [u64; 4],
    out_now: u64,
    oe_now: u64,
    q: [(f64, u64, u64); QN],
    nq: usize,
    sup_ok: bool,
    warned: bool,
    diags: Vec<Diag>,
    t_acc: f64,
    /// 123: (REXT/CEXT pin, CEXT pin) per half, discharge switches and CEXT ties.
    mono: Vec<(usize, usize, G2, G2)>,
}

impl Chip {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.kind == "logic" && p.variant.as_deref() == Some("u04") {
            return Unbuf::build(p);
        }
        let (pins, ins, outs, func, fam_def): (&[&str], &[&str], &[&str], Func, Family) = if p.kind == "logic" {
            let v = p.variant.as_deref().unwrap_or("00");
            let Some(k) = pkg(v) else { return Err(variant_err(p, LOGIC_VARIANTS)) };
            let f = match v {
                "00" => Func::Nand4x,
                "08" => Func::And4x,
                "32" => Func::Or4x,
                "02" => Func::Nor4x,
                "86" => Func::Xor4x,
                "04" | "14" => Func::Inv6x,
                "125" => Func::Buf125,
                "74" => Func::Dff74,
                "138" => Func::Dec138,
                "151" => Func::Mux151,
                "157" => Func::Mux157,
                "161" => Func::Cnt161,
                "164" => Func::Sr164,
                "165" => Func::Sr165,
                "244" => Func::Buf244,
                "245" => Func::Xcvr245,
                "573" => Func::Latch573,
                "574" => Func::Ff574,
                "595" => Func::Sr595,
                "4017" => Func::Cnt4017,
                "4040" => Func::Cnt4040,
                "4060" => Func::Cnt4060,
                "4511" => Func::Dec4511,
                "123" => Func::Mono123,
                "1g00" => Func::And { n: 2, inv: true },
                "1g08" => Func::And { n: 2, inv: false },
                "1g32" => Func::Or { n: 2, inv: false },
                "1g86" => Func::Xor { inv: false },
                "1g04" | "1g14" => Func::Buf { inv: true },
                _ => Func::Tri { inv: false },
            };
            let fd = if v.starts_with('4') && v.len() == 4 { Family::Cd4000 } else { Family::Hc };
            (k.pins, k.ins, k.outs, f, fd)
        } else {
            let v = p.variant.as_deref().unwrap_or("nand2");
            if let Some((s, _)) = seq_parse(v) {
                let pins = gate_pins(v).unwrap();
                let nin = pins.iter().take_while(|n| !matches!(**n, "q")).count();
                let nout = if s.nq { 1 } else { 2 };
                let f = Func::Seq { s, neg: p.num("neg", 0.0) >= 0.5, slow: p.num("slow", 0.0) >= 0.5, jinv: p.num("jinv", 0.0) >= 0.5, kinv: p.num("kinv", 0.0) >= 0.5 };
                return Chip::finish(p, pins, &pins[..nin], &pins[nin..nin + nout], f, Family::Hc);
            }
            let Some((b, _)) = gate_split(v) else { return Err(variant_err(p, GATE_BASE)) };
            let n: u8 = b.trim_start_matches(|c: char| c.is_alphabetic() || c == '_').parse().unwrap_or(1);
            let f = match b.trim_end_matches(char::is_numeric) {
                "and" => Func::And { n, inv: false },
                "nand" => Func::And { n, inv: true },
                "or" => Func::Or { n, inv: false },
                "nor" => Func::Or { n, inv: true },
                "xor" => Func::Xor { inv: false },
                "xnor" => Func::Xor { inv: true },
                "buf" | "buf_st" => Func::Buf { inv: false },
                "inv" | "inv_st" => Func::Buf { inv: true },
                "tri_buf" => Func::Tri { inv: false },
                _ => Func::Tri { inv: true },
            };
            let pins = gate_pins(v).unwrap();
            let ins: &[&str] = match f {
                Func::Buf { .. } => &["in"],
                Func::Tri { .. } => &["oe", "in"],
                _ => &G_IN[..n as usize],
            };
            (pins, ins, &["out"], f, Family::Hc)
        };
        Chip::finish(p, pins, ins, outs, func, fam_def)
    }

    /// The chip for pin names, input / output names, function and default family.
    fn finish(p: &Part, pins: &[&str], ins: &[&str], outs: &[&str], func: Func, fam_def: Family) -> Result<Box<dyn Device>, Diag> {
        let fam = Family::of(p, fam_def);
        let idx = |name: &str| pins.iter().position(|x| *x == name);
        let vcc = idx("VCC").or_else(|| idx("VDD"));
        let gnd = idx("GND").or_else(|| idx("VSS"));
        let vfix = p.num("vcc", 5.0);
        let v_nom = if vcc.is_some() { 5.0 } else { vfix };
        let (rh, rl) = fam.rout(v_nom);
        let schmitt = p.num("schmitt", 0.0) >= 0.5 || p.variant.as_deref().is_some_and(|v| v == "14" || v == "1g14" || v.contains("_st"));
        let ins_v = ins.iter().map(|n| idx(n).expect("input pin")).map(|k| DIn { net: p.nets[k], pin: k, cin: Cap2::default(), up: None, dn: None }).collect();
        let od = p.num("od", 0.0) >= 0.5;
        let outs_v = outs
            .iter()
            .map(|n| idx(n).expect("output pin"))
            .map(|k| DOut { net: p.nets[k], pin: k, hi: G2::default(), lo: G2::default(), lvl: Edge::new(0.0, fam.tr(v_nom)), oe: Edge::new(1.0, fam.tr(v_nom)), od })
            .collect();
        Ok(Box::new(Chip {
            id: p.id.clone(),
            fam,
            func,
            nets: p.nets.clone(),
            vcc,
            gnd,
            vfix,
            ins: ins_v,
            outs: outs_v,
            sup: G2::default(),
            rh,
            rl,
            tpd: if p.has("tpd") { p.num("tpd", 9e-9) } else { fam.tpd(v_nom) },
            icc: fam.icc(),
            schmitt,
            lv: 0,
            st: [0; 4],
            out_now: 0,
            oe_now: u64::MAX,
            q: [(0.0, 0, 0); QN],
            nq: 0,
            sup_ok: true,
            warned: false,
            diags: Vec::new(),
            t_acc: 0.0,
            mono: if matches!(func, Func::Mono123) { vec![(14, 13, G2::default(), G2::default()), (6, 5, G2::default(), G2::default())] } else { Vec::new() },
        }))
    }

    fn vgnd(&self, x: &[f64]) -> f64 {
        self.gnd.map_or(0.0, |g| x[self.nets[g]])
    }
    fn vsup(&self, x: &[f64]) -> f64 {
        match self.vcc {
            Some(v) => x[self.nets[v]] - self.vgnd(x),
            None => self.vfix,
        }
    }
    /// Input levels at solution x (hysteretic for Schmitt inputs).
    fn read(&self, x: &[f64]) -> u64 {
        let vcc = self.vsup(x).max(0.0);
        let g = self.vgnd(x);
        let th = self.fam.vth(vcc);
        let h = if self.schmitt { 0.075 * vcc } else { 0.0 };
        let mut b = 0u64;
        for (k, i) in self.ins.iter().enumerate() {
            let v = x[i.net] - g;
            let was = self.lv >> k & 1 == 1;
            let hi = if was { v > th - h } else { v > th + h };
            if hi {
                b |= 1 << k;
            }
        }
        // 123: timing node discharged (< 0.5 % Vcc) -> bit 16 + h, charged past 0.362 Vcc -> bit 18 + h
        for (h, (r, _, _, _)) in self.mono.iter().enumerate() {
            let v = x[self.nets[*r]] - g;
            if v < 0.005 * vcc {
                b |= 1 << (16 + h);
            }
            if v > 0.362 * vcc {
                b |= 1 << (18 + h);
            }
        }
        b
    }

    /// Next outputs and output enables for inputs `i` (previous `p`).
    fn eval(&mut self, i: u64, p: u64) -> (u64, u64) {
        let b = |k: u32| i >> k & 1 == 1;
        let rise = |k: u32| (i >> k & 1 == 1) && (p >> k & 1 == 0);
        let fall = |k: u32| (i >> k & 1 == 0) && (p >> k & 1 == 1);
        let all = u64::MAX;
        match self.func {
            Func::Nand4x | Func::And4x | Func::Or4x | Func::Nor4x | Func::Xor4x => {
                let mut o = 0;
                for g in 0..4 {
                    let (a, c) = (b(2 * g), b(2 * g + 1));
                    let y = match self.func {
                        Func::Nand4x => !(a && c),
                        Func::And4x => a && c,
                        Func::Or4x => a || c,
                        Func::Nor4x => !(a || c),
                        _ => a != c,
                    };
                    o |= (y as u64) << g;
                }
                (o, all)
            }
            Func::Inv6x => (!i & 0x3f, all),
            Func::Buf125 => {
                let (mut o, mut e) = (0, 0);
                for g in 0..4 {
                    o |= (b(2 * g + 1) as u64) << g;
                    e |= (!b(2 * g) as u64) << g;
                }
                (o, e)
            }
            Func::Dff74 => {
                let mut o = 0;
                for f in 0..2u32 {
                    let base = 4 * f;
                    let (nclr, d, ck, npre) = (b(base), b(base + 1), rise(base + 2), b(base + 3));
                    let mut q = self.st[0] >> f & 1 == 1;
                    if ck {
                        q = d;
                    }
                    let (qo, qno) = match (npre, nclr) {
                        (false, false) => (true, true),
                        (false, true) => {
                            q = true;
                            (true, false)
                        }
                        (true, false) => {
                            q = false;
                            (false, true)
                        }
                        _ => (q, !q),
                    };
                    self.st[0] = (self.st[0] & !(1 << f)) | ((q as u64) << f);
                    o |= (qo as u64) << (2 * f) | (qno as u64) << (2 * f + 1);
                }
                (o, all)
            }
            Func::Dec138 => {
                let en = b(5) && !b(3) && !b(4);
                let code = (i & 7) as u32;
                let o = if en { 0xff & !(1 << code) } else { 0xff };
                (o, all)
            }
            Func::Mux151 => {
                let code = ((i >> 8) & 7) as u32;
                let y = !b(11) && b(code);
                (y as u64 | ((!y as u64) << 1), all)
            }
            Func::Mux157 => {
                let s = b(0);
                let ng = b(9);
                let mut o = 0;
                for g in 0..4 {
                    let y = !ng && if s { b(2 + 2 * g) } else { b(1 + 2 * g) };
                    o |= (y as u64) << g;
                }
                (o, all)
            }
            Func::Cnt161 => {
                // nCLR, CLK, A, B, C, D, ENP, nLOAD, ENT
                let mut q = self.st[0] & 15;
                if !b(0) {
                    q = 0;
                } else if rise(1) {
                    if !b(7) {
                        q = (i >> 2) & 15;
                    } else if b(6) && b(8) {
                        q = (q + 1) & 15;
                    }
                }
                self.st[0] = q;
                let rco = b(8) && q == 15;
                (q | (rco as u64) << 4, all)
            }
            Func::Sr164 => {
                // A, B, CLK, nCLR
                let mut s = self.st[0] & 0xff;
                if !b(3) {
                    s = 0;
                } else if rise(2) {
                    s = ((s << 1) | (b(0) && b(1)) as u64) & 0xff;
                }
                self.st[0] = s;
                (s, all)
            }
            Func::Sr165 => {
                // SH_nLD, CLK, A..H, SER, CLK_INH; stage 0 = A ... stage 7 = H = QH
                let mut s = self.st[0] & 0xff;
                if !b(0) {
                    s = (i >> 2) & 0xff;
                } else if rise(1) && !b(11) {
                    s = ((s << 1) | b(10) as u64) & 0xff;
                }
                self.st[0] = s;
                let qh = s >> 7 & 1;
                (qh | ((qh ^ 1) << 1), all)
            }
            Func::Buf244 => {
                let o = ((i >> 1) & 0xf) | (((i >> 6) & 0xf) << 4);
                let e = if b(0) { 0 } else { 0xf } | if b(5) { 0 } else { 0xf0 };
                (o, e)
            }
            Func::Xcvr245 => {
                // DIR, nOE, A1..A8, B1..B8 -> outs A1..A8 (0..7), B1..B8 (8..15)
                let a = (i >> 2) & 0xff;
                let bb = (i >> 10) & 0xff;
                if b(1) {
                    (0, 0)
                } else if b(0) {
                    (a << 8, 0xff00)
                } else {
                    (bb, 0x00ff)
                }
            }
            Func::Latch573 => {
                if b(1) {
                    self.st[0] = (i >> 2) & 0xff;
                }
                (self.st[0], if b(0) { 0 } else { all })
            }
            Func::Ff574 => {
                if rise(1) {
                    self.st[0] = (i >> 2) & 0xff;
                }
                (self.st[0], if b(0) { 0 } else { all })
            }
            Func::Sr595 => {
                // SER, SRCLK, RCLK, nSRCLR, nOE; st0 = shift stage (bit 0 = QA), st1 = latch
                let mut s = self.st[0] & 0xff;
                if rise(2) {
                    self.st[1] = s; // the latch takes the stage before a simultaneous shift
                }
                if !b(3) {
                    s = 0;
                } else if rise(1) {
                    s = ((s << 1) | b(0) as u64) & 0xff;
                }
                self.st[0] = s;
                let qh_p = s >> 7 & 1;
                (self.st[1] | qh_p << 8, if b(4) { 1 << 8 } else { all })
            }
            Func::Cnt4017 => {
                // CLK, CLK_INH, RST: decade Johnson counter, advances on CLK rising when CLK_INH low
                let mut c = self.st[0] % 10;
                if b(2) {
                    c = 0;
                } else if (rise(0) && !b(1)) || (fall(1) && b(0)) {
                    c = (c + 1) % 10;
                }
                self.st[0] = c;
                ((1u64 << c) | ((c < 5) as u64) << 10, all)
            }
            Func::Cnt4040 => {
                let mut c = self.st[0] & 0xfff;
                if b(1) {
                    c = 0;
                } else if fall(0) {
                    c = (c + 1) & 0xfff;
                }
                self.st[0] = c;
                (c, all)
            }
            Func::Cnt4060 => {
                // PHI, RST -> PHOB = !PHI, PHO = PHI; counter on PHI falling; outputs Q4..Q10, Q12..Q14
                let mut c = self.st[0] & 0x3fff;
                if b(1) {
                    c = 0;
                } else if fall(0) {
                    c = (c + 1) & 0x3fff;
                }
                self.st[0] = c;
                let phi = b(0) as u64;
                let mut o = (phi ^ 1) | (phi << 1);
                for (k, q) in [4u32, 5, 6, 7, 8, 9, 10, 12, 13, 14].iter().enumerate() {
                    o |= ((c >> (q - 1)) & 1) << (k + 2);
                }
                // PHO / PHOB are held while RST is high in the real part; keep them following PHI
                (o, all)
            }
            Func::Mono123 => {
                // st0 bit h: pulse active, st1 bit h: discharging the timing capacitor
                for h in 0..2u32 {
                    let (na, bb, nclr) = (3 * h, 3 * h + 1, 3 * h + 2);
                    let trig = b(nclr) && ((fall(na) && b(bb)) || (rise(bb) && !b(na)) || (rise(nclr) && !b(na) && b(bb)));
                    let mut act = self.st[0] >> h & 1 == 1;
                    let mut dis = self.st[1] >> h & 1 == 1;
                    if !b(nclr) {
                        act = false;
                        dis = false;
                    } else if trig {
                        act = true;
                        dis = true;
                    } else if dis && b(16 + h) {
                        dis = false;
                    } else if act && !dis && b(18 + h) {
                        act = false;
                    }
                    self.st[0] = (self.st[0] & !(1 << h)) | ((act as u64) << h);
                    self.st[1] = (self.st[1] & !(1 << h)) | ((dis as u64) << h);
                }
                let q = self.st[0];
                ((q & 1) | (((q & 1) ^ 1) << 1) | (((q >> 1) & 1) << 2) | ((((q >> 1) & 1) ^ 1) << 3), all)
            }
            Func::Dec4511 => {
                // A, B, C, D, nLT, nBL, LE
                if !b(6) {
                    self.st[0] = i & 15;
                }
                let code = self.st[0] as usize;
                const SEG: [u64; 10] = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7c, 0x07, 0x7f, 0x67];
                let o = if !b(4) {
                    0x7f
                } else if !b(5) || code > 9 {
                    0
                } else {
                    SEG[code]
                };
                (o, all)
            }
            Func::And { n, inv } => {
                let m = (1u64 << n) - 1;
                (((i & m == m) != inv) as u64, all)
            }
            Func::Or { n, inv } => {
                let m = (1u64 << n) - 1;
                (((i & m != 0) != inv) as u64, all)
            }
            Func::Xor { inv } => (((b(0) != b(1)) != inv) as u64, all),
            Func::Buf { inv } => ((b(0) != inv) as u64, all),
            Func::Seq { s, neg, slow, jinv, kinv } => {
                let nd = if s.kind == SeqKind::Jk { 2 } else { 1 };
                let ck = nd as u32;
                let mut nx = ck + 1;
                let mut take = |on: bool| {
                    on.then(|| {
                        nx += 1;
                        nx - 1
                    })
                };
                let (ps, pr, po) = (take(s.set), take(s.rst), take(s.oe));
                let mut q = self.st[0] & 1 == 1;
                let edge = if neg { fall(ck) } else { rise(ck) };
                match s.kind {
                    SeqKind::D => {
                        if edge {
                            q = b(0);
                        }
                    }
                    SeqKind::Jk => {
                        if edge {
                            q = match (b(0) != jinv, b(1) != kinv) {
                                (false, false) => q,
                                (true, false) => true,
                                (false, true) => false,
                                (true, true) => !q,
                            };
                        }
                    }
                    SeqKind::Latch => {
                        if b(ck) != neg {
                            q = b(0);
                        }
                    }
                }
                let sa = ps.is_some_and(|k| b(k) != slow);
                let ra = pr.is_some_and(|k| b(k) != slow);
                let (qo, qno) = match (sa, ra) {
                    (true, true) => (true, true),
                    (true, false) => {
                        q = true;
                        (true, false)
                    }
                    (false, true) => {
                        q = false;
                        (false, true)
                    }
                    _ => (q, !q),
                };
                self.st[0] = q as u64;
                let o = qo as u64 | (qno as u64) << 1;
                let en = if po.is_some_and(|k| b(k)) { 0 } else { all };
                (if s.nq { o & 1 } else { o }, en)
            }
            Func::Tri { inv } => {
                // ins: oe (or nOE for 1g125), in
                // oe / nOE is active low (DEVICES_EXT B8)
                let en = !b(0);
                (((b(1)) != inv) as u64, if en { all } else { 0 })
            }
        }
    }

    fn push(&mut self, t: f64, o: u64, e: u64) {
        if self.nq == QN {
            // collapse: keep the newest
            self.q.copy_within(1..QN, 0);
            self.nq -= 1;
        }
        self.q[self.nq] = (t, o, e);
        self.nq += 1;
    }

    fn apply(&mut self, t: f64, o: u64, e: u64, now: bool) -> bool {
        let mut ch = false;
        for (k, d) in self.outs.iter_mut().enumerate() {
            let v = if o >> k & 1 == 1 { 1.0 } else { 0.0 };
            let en = if e >> k & 1 == 1 && self.sup_ok { 1.0 } else { 0.0 };
            if now {
                if d.lvl.target != v || d.oe.target != en {
                    ch = true;
                }
                d.lvl = Edge { from: v, target: v, t0: -1.0, tr: d.lvl.tr };
                d.oe = Edge { from: en, target: en, t0: -1.0, tr: d.oe.tr };
            } else {
                if d.lvl.target != v {
                    d.lvl.go(t, v);
                    ch = true;
                }
                if d.oe.target != en {
                    d.oe.go(t, en);
                    ch = true;
                }
            }
        }
        self.out_now = o;
        self.oe_now = e;
        ch
    }
}

impl Device for Chip {
    fn setup(&mut self, s: &mut Setup) {
        let gnd = self.gnd.map_or(0, |g| self.nets[g]);
        let vcc = self.vcc.map(|v| self.nets[v]);
        let clamp = vcc.is_some() && !self.fam.tolerant();
        for i in self.ins.iter_mut() {
            i.cin = Cap2::new(s, i.net, gnd);
            if clamp {
                let mut up = Led::with_is(i.net, vcc.unwrap(), 1e-14, 1.0);
                let mut dn = Led::with_is(gnd, i.net, 1e-14, 1.0);
                up.setup(s);
                dn.setup(s);
                i.up = Some(up);
                i.dn = Some(dn);
            }
        }
        for o in self.outs.iter_mut() {
            o.hi = G2::new(s, o.net, vcc.unwrap_or(0));
            o.lo = G2::new(s, o.net, gnd);
        }
        if let Some(v) = vcc {
            self.sup = G2::new(s, v, gnd);
        }
        for (r, c, sw, tie) in self.mono.iter_mut() {
            *sw = G2::new(s, self.nets[*r], gnd);
            *tie = G2::new(s, self.nets[*c], gnd);
        }
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        for i in self.ins.iter_mut() {
            i.cin.load(cx, 3.5e-12);
            if let (Some(u), Some(d)) = (i.up.as_mut(), i.dn.as_mut()) {
                u.load(cx);
                d.load(cx);
            }
        }
        let (rh, rl) = (self.rh, self.rl);
        for o in &self.outs {
            let (gh, gl) = o.g(cx.t, rh, rl);
            o.hi.conductance(cx, gh);
            if self.vcc.is_none() {
                o.hi.current(cx, -gh * self.vfix);
            }
            o.lo.conductance(cx, gl);
        }
        if self.vcc.is_some() {
            let v = self.sup.v(cx.x);
            let th = (v / 0.2).tanh();
            let g = self.icc * (1.0 - th * th) / 0.2;
            self.sup.conductance(cx, g);
            self.sup.current(cx, self.icc * th - g * v);
        }
        for (h, (_, _, sw, tie)) in self.mono.iter().enumerate() {
            let dis = self.st[1] >> h & 1 == 1;
            sw.conductance(cx, if dis { 1.0 / 20.0 } else { 1e-12 });
            tie.conductance(cx, 1.0);
        }
    }

    fn converged(&self, x: &[f64]) -> bool {
        self.ins.iter().all(|i| i.up.as_ref().is_none_or(|u| u.converged(x)) && i.dn.as_ref().is_none_or(|d| d.converged(x)))
    }

    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        let ok = self.vcc.is_none() || self.vsup(a.x) >= self.fam.vrange().0;
        self.read(a.x) != self.lv || ok != self.sup_ok
    }

    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t_acc = t;
        let mut ch = false;
        let vs = self.vsup(a.x);
        let (lo, hi) = self.fam.vrange();
        let ok = self.vcc.is_none() || vs >= lo;
        if self.vcc.is_some() && !self.warned && vs > 0.3 && (vs < lo || vs > hi * 1.2) {
            self.warned = true;
            self.diags.push(supply_warn(&self.id, vs, lo, hi, t));
        }
        let lv = self.read(a.x);
        if lv != self.lv || ok != self.sup_ok || a.dc {
            let prev = self.lv;
            self.lv = lv;
            self.sup_ok = ok;
            // DC: settle without edges (no clock events at the operating point)
            let (o, e) = self.eval(lv, if a.dc { lv } else { prev });
            if a.dc {
                self.nq = 0;
                ch |= self.apply(t, o, e, true);
            } else {
                // compare with the output state that is already scheduled, not just the present one: an input
                // glitch shorter than tpd (one input falls, another rises a few ns later) must not leave the stale
                // first event in the queue, or the output settles to the wrong value
                let now = (self.out_now, self.oe_now);
                let last = if self.nq > 0 { (self.q[self.nq - 1].1, self.q[self.nq - 1].2) } else { now };
                if (o, e) == now && self.nq > 0 && ok {
                    self.nq = 0; // inertial delay: the pulse never reaches the output
                    ch = true;
                } else if (o, e) != last || !ok {
                    self.push(t + self.tpd, o, e);
                    ch = true;
                }
            }
        }
        // due output changes
        let eps = 1e-15 + t * 1e-13;
        let mut k = 0;
        while k < self.nq && self.q[k].0 <= t + eps {
            let (_, o, e) = self.q[k];
            ch |= self.apply(t, o, e, false);
            k += 1;
        }
        if k > 0 {
            self.q.copy_within(k..self.nq, 0);
            self.nq -= k;
        }
        ch
    }

    fn has_breakpoints(&self) -> bool {
        true
    }

    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = if self.nq > 0 && self.q[0].0 > t { self.q[0].0 } else { f64::INFINITY };
        for o in &self.outs {
            b = b.min(o.lvl.next_breakpoint(t)).min(o.oe.next_breakpoint(t));
        }
        b
    }

    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let gpin = self.gnd;
        let vpin = self.vcc;
        let vg = self.vgnd(x);
        for i in &self.ins {
            let ic = i.cin.current(st);
            out[i.pin] += ic;
            if let Some(g) = gpin {
                out[g] -= ic;
            }
            if let (Some(u), Some(d)) = (&i.up, &i.dn) {
                let iu = u.current(x);
                let id = d.current(x);
                out[i.pin] += iu - id;
                if let Some(v) = vpin {
                    out[v] -= iu;
                }
                if let Some(g) = gpin {
                    out[g] += id;
                }
            }
        }
        let vh = vpin.map_or(self.vfix, |v| x[self.nets[v]]);
        for o in &self.outs {
            let (gh, gl) = o.g(self.t_acc, self.rh, self.rl);
            let vo = x[o.net];
            let ih = gh * (vo - vh);
            let il = gl * (vo - vg);
            out[o.pin] += ih + il;
            if let Some(v) = vpin {
                out[v] -= ih;
            }
            if let Some(g) = gpin {
                out[g] -= il;
            }
        }
        if let (Some(v), Some(g)) = (vpin, gpin) {
            let is = self.icc * (self.sup.v(x) / 0.2).tanh();
            out[v] += is;
            out[g] -= is;
        }
        for (h, (r, c, sw, tie)) in self.mono.iter().enumerate() {
            let dis = self.st[1] >> h & 1 == 1;
            let ir = sw.v(x) * if dis { 1.0 / 20.0 } else { 1e-12 };
            let ic = tie.v(x);
            out[*r] += ir;
            out[*c] += ic;
            if let Some(g) = gpin {
                out[g] -= ir + ic;
            }
        }
    }

    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("in", self.ins.len().min(64) as u8, self.lv));
        out.push(DigitalValue::bus("out", self.outs.len().min(64) as u8, self.out_now));
    }

    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("out", self.out_now as f64));
    }

    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }

    fn save(&self) -> Vec<f64> {
        // registers, the input levels last seen (a rebuilt chip must not see a fresh edge on
        // every high input), the outputs and the output changes still in flight (tpd)
        let mut v = vec![self.st[0] as f64, self.st[1] as f64, self.st[2] as f64, self.st[3] as f64];
        v.extend([self.lv as f64, self.out_now as f64, self.oe_now as f64, self.sup_ok as u8 as f64, self.warned as u8 as f64]);
        for &(t, o, e) in &self.q[..self.nq] {
            v.extend([t, o as f64, e as f64]);
        }
        v
    }

    fn restore(&mut self, s: &[f64]) {
        if s.len() >= 2 {
            self.st[0] = s[0] as u64;
            self.st[1] = s[1] as u64;
        }
        if s.len() >= 9 {
            self.st[2] = s[2] as u64;
            self.st[3] = s[3] as u64;
            self.lv = s[4] as u64;
            self.sup_ok = s[7] != 0.0;
            self.warned = s[8] != 0.0;
            self.apply(0.0, s[5] as u64, s[6] as u64, true);
            self.nq = 0;
            for c in s[9..].chunks_exact(3).take(QN) {
                self.q[self.nq] = (c[0], c[1] as u64, c[2] as u64);
                self.nq += 1;
            }
        }
    }
}

// ------------------------------------------------------------- unbuffered

/// 74HCU04-style unbuffered hex inverter (`logic` variant `u04`): each gate is one CMOS
/// stage, a continuous high-gain inverting amplifier. The output sits at
/// VGND + w (VCC - VGND) behind `rout` (default 300 ohm), w = 1 - sigmoid(4 A (V(A) - VCC/2) / VCC)
/// with small-signal gain A (`gain`, default 20 V/V at mid supply), so a resistor from Y to A
/// biases it in its linear region and a crystal Pierce oscillator starts and runs sinusoidally.
pub struct Unbuf {
    nets: Vec<usize>,
    ch: Vec<(usize, usize, crate::device::FdBlock)>,
    vcc: usize,
    gnd: usize,
    gain: f64,
    rout: f64,
    sup: G2,
    icc: f64,
}

fn unbuf_i(gain: f64, rout: f64, v: &[f64], i: &mut [f64]) {
    // nodes: A, Y, VCC, GND
    let (va, vy, vc, vg) = (v[0], v[1], v[2], v[3]);
    let span = (vc - vg).max(0.5);
    let w = 1.0 - crate::num::sigmoid(4.0 * gain * (va - vg - 0.5 * span) / span);
    let iy = (vy - vg - w * (vc - vg)) / rout;
    i[0] = 1e-9 * (va - vg);
    i[1] = iy;
    i[2] = -w * iy;
    i[3] = -(1.0 - w) * iy - i[0];
}

impl Unbuf {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let ix = |n: &str| HEX.iter().position(|x| *x == n).unwrap();
        let ch = (0..6).map(|k| (ix(HEX_IN[k]), ix(HEX_OUT[k]), crate::device::FdBlock::default())).collect();
        Ok(Box::new(Unbuf { nets: p.nets.clone(), ch, vcc: ix("VCC"), gnd: ix("GND"), gain: p.num("gain", 20.0), rout: p.num("rout", 300.0), sup: G2::default(), icc: p.num("icc", 2e-5) }))
    }
}

impl Device for Unbuf {
    fn setup(&mut self, s: &mut Setup) {
        let n = &self.nets;
        for (a, y, fd) in self.ch.iter_mut() {
            *fd = crate::device::FdBlock::new(s, &[n[*a], n[*y], n[self.vcc], n[self.gnd]]);
        }
        self.sup = G2::new(s, n[self.vcc], n[self.gnd]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let (g, r) = (self.gain, self.rout);
        for (_, _, fd) in self.ch.iter_mut() {
            fd.load(cx, |v, i| unbuf_i(g, r, v, i));
        }
        let v = self.sup.v(cx.x);
        let th = (v / 0.3).tanh();
        let gq = self.icc * (1.0 - th * th) / 0.3;
        self.sup.conductance(cx, gq + 1e-9);
        self.sup.current(cx, self.icc * th - gq * v);
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let n = &self.nets;
        for (a, y, _) in &self.ch {
            let v = [x[n[*a]], x[n[*y]], x[n[self.vcc]], x[n[self.gnd]]];
            let mut i = [0.0; 4];
            unbuf_i(self.gain, self.rout, &v, &mut i);
            out[*a] += i[0];
            out[*y] += i[1];
            out[self.vcc] += i[2];
            out[self.gnd] += i[3];
        }
        let iq = self.icc * (self.sup.v(x) / 0.3).tanh() + 1e-9 * self.sup.v(x);
        out[self.vcc] += iq;
        out[self.gnd] -= iq;
    }
}
