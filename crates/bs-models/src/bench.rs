//! Device-class test benches. One description per bench produces both the ngspice deck (vendor
//! model as DUT) and the equivalent `.bsc` circuit for our engine (mapped / fitted part as DUT),
//! so both simulators see exactly the same circuit and sweep.

use serde_json::{json, Value};
use std::collections::BTreeMap;

use crate::text::fmt_num;

#[derive(Clone, Debug)]
pub enum Src {
    Dc(f64),
    /// DC value with `AC 1`.
    Ac(f64),
    Pulse { v1: f64, v2: f64, td: f64, tr: f64, pw: f64, per: f64 },
}

#[derive(Clone, Debug)]
pub enum El {
    V { name: String, p: String, n: String, src: Src },
    /// ngspice convention: current flows from `p` through the source to `n` (it enters node `n`).
    I { name: String, p: String, n: String, dc: f64, ac: bool },
    R { name: String, a: String, b: String, r: f64 },
    L { name: String, a: String, b: String, l: f64 },
    C { name: String, a: String, b: String, c: f64 },
    /// The device under test on these nodes (order: the SPICE instance order of the class).
    Dut { nodes: Vec<String> },
}

#[derive(Clone, Debug)]
pub enum Ana {
    Op,
    Dc { src: String, start: f64, stop: f64, step: f64 },
    Ac { f1: f64, f2: f64, ppd: u32 },
    Tran { step: f64, stop: f64 },
    /// Transient from zero initial conditions (`uic`): oscillators without a DC operating point.
    TranUic { step: f64, stop: f64 },
}

impl Ana {
    pub fn card(&self) -> String {
        match self {
            Ana::Op => ".op".into(),
            Ana::Dc { src, start, stop, step } => format!(".dc {src} {} {} {}", fmt_num(*start), fmt_num(*stop), fmt_num(*step)),
            Ana::Ac { f1, f2, ppd } => format!(".ac dec {ppd} {} {}", fmt_num(*f1), fmt_num(*f2)),
            Ana::Tran { step, stop } => format!(".tran {} {}", fmt_num(*step), fmt_num(*stop)),
            Ana::TranUic { step, stop } => format!(".tran {} {} uic", fmt_num(*step), fmt_num(*stop)),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Bench {
    pub name: String,
    pub els: Vec<El>,
    pub ana: Ana,
    /// `.options` for ngspice (and the same reltol for our engine).
    pub reltol: f64,
}

fn v(name: &str, p: &str, n: &str, src: Src) -> El {
    El::V { name: name.into(), p: p.into(), n: n.into(), src }
}
fn r(name: &str, a: &str, b: &str, val: f64) -> El {
    El::R { name: name.into(), a: a.into(), b: b.into(), r: val }
}
fn dut(nodes: &[&str]) -> El {
    El::Dut { nodes: nodes.iter().map(|s| s.to_string()).collect() }
}

/// The SPICE instance line of the DUT: `prefix` D/Q/M/J/X, `model` its name.
pub fn dut_line(prefix: char, nodes: &[String], model: &str) -> String {
    format!("{}DUT {} {}", prefix, nodes.join(" "), model)
}

impl Bench {
    /// ngspice lines (without title, DUT definitions and `.end`).
    pub fn spice_lines(&self, dut_prefix: char, model: &str) -> Vec<String> {
        let mut out = vec![format!(".options reltol={} itl1=500 itl2=200", fmt_num(self.reltol))];
        for e in &self.els {
            out.push(match e {
                El::V { name, p, n, src } => format!("{name} {p} {n} {}", src_text(src)),
                El::I { name, p, n, dc, ac } => format!("{name} {p} {n} DC {}{}", fmt_num(*dc), if *ac { " AC 1" } else { "" }),
                El::R { name, a, b, r } => format!("{name} {a} {b} {}", fmt_num(*r)),
                El::L { name, a, b, l } => format!("{name} {a} {b} {}", fmt_num(*l)),
                El::C { name, a, b, c } => format!("{name} {a} {b} {}", fmt_num(*c)),
                El::Dut { nodes } => dut_line(dut_prefix, nodes, model),
            });
        }
        out.push(self.ana.card());
        out
    }

    /// `.bsc` JSON with our part `(type, variant, params)` as DUT; `pin_order` maps the DUT node list
    /// onto the engine pin order (indices into `nodes`).
    pub fn bsc(&self, ty: &str, variant: Option<&str>, params: &BTreeMap<String, f64>, pin_order: &[usize]) -> Value {
        let mut nets: Vec<String> = vec!["0".into()];
        let pt = |n: &str, nets: &mut Vec<String>| -> [i32; 2] {
            let k = match nets.iter().position(|x| x == n) {
                Some(k) => k,
                None => {
                    nets.push(n.to_string());
                    nets.len() - 1
                }
            };
            [(k as i32) * 4, 0]
        };
        let mut parts = vec![];
        for e in &self.els {
            match e {
                El::V { name, p, n, src } => {
                    let (t, pp) = match src {
                        Src::Dc(x) | Src::Ac(x) => ("vdc", json!({ "v": x })),
                        Src::Pulse { v1, v2, td, tr, pw, per } => ("vpulse", json!({ "v1": v1, "v2": v2, "delay": td, "rise": tr, "fall": tr, "width": pw, "period": per })),
                    };
                    parts.push(json!({ "id": name, "type": t, "pins": [pt(p, &mut nets), pt(n, &mut nets)], "p": pp }));
                }
                El::I { name, p, n, dc, .. } => {
                    // ours: current leaves + into the circuit -> + is the SPICE n node
                    parts.push(json!({ "id": name, "type": "idc", "pins": [pt(n, &mut nets), pt(p, &mut nets)], "p": { "i": dc } }));
                }
                El::R { name, a, b, r } => parts.push(json!({ "id": name, "type": "res", "pins": [pt(a, &mut nets), pt(b, &mut nets)], "p": { "r": r } })),
                El::L { name, a, b, l } => parts.push(json!({ "id": name, "type": "ind", "pins": [pt(a, &mut nets), pt(b, &mut nets)], "p": { "l": l } })),
                El::C { name, a, b, c } => parts.push(json!({ "id": name, "type": "cap", "pins": [pt(a, &mut nets), pt(b, &mut nets)], "p": { "c": c } })),
                El::Dut { nodes } => {
                    let pins: Vec<[i32; 2]> = pin_order.iter().map(|&i| pt(&nodes[i], &mut nets)).collect();
                    let mut d = json!({ "id": "DUT", "type": ty, "pins": pins, "p": params });
                    if let Some(vr) = variant {
                        d["variant"] = json!(vr);
                    }
                    parts.push(d);
                }
            }
        }
        parts.push(json!({ "id": "GND", "type": "gnd", "pins": [[0, 0]] }));
        let labels: Vec<Value> = nets.iter().enumerate().skip(1).map(|(k, n)| json!({ "name": n, "at": [(k as i32) * 4, 0] })).collect();
        json!({ "bsc": 1, "name": format!("model bench {}", self.name), "parts": parts, "wires": [], "labels": labels })
    }
}

fn src_text(s: &Src) -> String {
    match s {
        Src::Dc(x) => format!("DC {}", fmt_num(*x)),
        Src::Ac(x) => format!("DC {} AC 1", fmt_num(*x)),
        Src::Pulse { v1, v2, td, tr, pw, per } => {
            format!("DC {} PULSE({} {} {} {} {} {} {})", fmt_num(*v1), fmt_num(*v1), fmt_num(*v2), fmt_num(*td), fmt_num(*tr), fmt_num(*tr), fmt_num(*pw), fmt_num(*per))
        }
    }
}

// ---------------------------------------------------------------- discrete benches

/// Device class of a catalog entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    Diode,
    Bjt { pnp: bool },
    Mos { pch: bool, vdmos: bool },
    Jfet { pch: bool },
    Opamp,
    Comparator,
    Regulator,
    Reference,
    Generic,
}

impl Class {
    pub fn of(kind: &str, mtype: &str, model_params_pchan: bool) -> Class {
        match mtype {
            "D" => Class::Diode,
            "NPN" => Class::Bjt { pnp: false },
            "PNP" | "LPNP" => Class::Bjt { pnp: true },
            "NMOS" => Class::Mos { pch: false, vdmos: false },
            "PMOS" => Class::Mos { pch: true, vdmos: false },
            "VDMOS" => Class::Mos { pch: model_params_pchan, vdmos: true },
            "NJF" => Class::Jfet { pch: false },
            "PJF" => Class::Jfet { pch: true },
            "" => match kind {
                "opamp" => Class::Opamp,
                "comparator" => Class::Comparator,
                "regulator" => Class::Regulator,
                "reference" => Class::Reference,
                _ => Class::Generic,
            },
            _ => Class::Generic,
        }
    }
    pub fn prefix(&self) -> char {
        match self {
            Class::Diode => 'D',
            Class::Bjt { .. } => 'Q',
            Class::Mos { .. } => 'M',
            Class::Jfet { .. } => 'J',
            _ => 'X',
        }
    }
    pub fn is_discrete(&self) -> bool {
        matches!(self, Class::Diode | Class::Bjt { .. } | Class::Mos { .. } | Class::Jfet { .. })
    }
}

pub const RELTOL: f64 = 1e-6;

/// Benches of a discrete class. `bv`: breakdown voltage of a diode model when known.
pub fn discrete(class: Class, bv: Option<f64>) -> Vec<Bench> {
    match class {
        Class::Diode => {
            let vmax = match bv {
                Some(b) if b.is_finite() && b > 0.0 => (1.3 * b + 5.0).min(2000.0),
                _ => 100.0,
            };
            vec![
                Bench {
                    name: "fwd".into(),
                    els: vec![v("VBS", "bsa", "0", Src::Dc(0.0)), r("RBS", "bsa", "bsk", 1.0), dut(&["bsk", "0"])],
                    ana: Ana::Dc { src: "VBS".into(), start: 0.0, stop: 5.0, step: 0.02 },
                    reltol: RELTOL,
                },
                Bench {
                    name: "rev".into(),
                    els: vec![v("VBS", "bsa", "0", Src::Dc(0.0)), r("RBS", "bsa", "bsk", 100.0), dut(&["bsk", "0"])],
                    ana: Ana::Dc { src: "VBS".into(), start: 0.0, stop: -vmax, step: -vmax / 200.0 },
                    reltol: RELTOL,
                },
            ]
        }
        Class::Bjt { pnp } => {
            let s = if pnp { -1.0 } else { 1.0 };
            vec![
                Bench {
                    name: "gummel".into(),
                    els: vec![v("VCE", "bsc", "0", Src::Dc(2.0 * s)), v("VBE", "bsb", "0", Src::Dc(0.0)), dut(&["bsc", "bsb", "0"])],
                    ana: Ana::Dc { src: "VBE".into(), start: 0.2 * s, stop: 1.0 * s, step: 0.005 * s },
                    reltol: RELTOL,
                },
                Bench {
                    name: "out".into(),
                    els: vec![
                        v("VCE", "bsc", "0", Src::Dc(0.0)),
                        El::I { name: "IBS".into(), p: if pnp { "bsb".into() } else { "0".into() }, n: if pnp { "0".into() } else { "bsb".into() }, dc: 1e-4, ac: false },
                        dut(&["bsc", "bsb", "0"]),
                    ],
                    ana: Ana::Dc { src: "VCE".into(), start: 0.0, stop: 10.0 * s, step: 0.05 * s },
                    reltol: RELTOL,
                },
            ]
        }
        Class::Mos { pch, vdmos } => {
            let s = if pch { -1.0 } else { 1.0 };
            let (vd, vg) = if vdmos { (10.0, 10.0) } else { (5.0, 5.0) };
            let nodes: &[&str] = if vdmos { &["bsd", "bsg", "0"] } else { &["bsd", "bsg", "0", "0"] };
            vec![
                Bench {
                    name: "transfer".into(),
                    els: vec![v("VDS", "bsd", "0", Src::Dc(vd * s)), v("VGS", "bsg", "0", Src::Dc(0.0)), dut(nodes)],
                    ana: Ana::Dc { src: "VGS".into(), start: 0.0, stop: vg * s, step: 0.02 * s },
                    reltol: RELTOL,
                },
                Bench {
                    name: "output".into(),
                    els: vec![v("VDS", "bsd", "0", Src::Dc(0.0)), v("VGS", "bsg", "0", Src::Dc(vg * s)), dut(nodes)],
                    ana: Ana::Dc { src: "VDS".into(), start: 0.0, stop: vd * s, step: 0.02 * s },
                    reltol: RELTOL,
                },
            ]
        }
        Class::Jfet { pch } => {
            let s = if pch { -1.0 } else { 1.0 };
            vec![
                Bench {
                    name: "transfer".into(),
                    els: vec![v("VDS", "bsd", "0", Src::Dc(10.0 * s)), v("VGS", "bsg", "0", Src::Dc(0.0)), dut(&["bsd", "bsg", "0"])],
                    ana: Ana::Dc { src: "VGS".into(), start: -10.0 * s, stop: 0.0, step: 0.02 * s },
                    reltol: RELTOL,
                },
                Bench {
                    name: "output".into(),
                    els: vec![v("VDS", "bsd", "0", Src::Dc(0.0)), v("VGS", "bsg", "0", Src::Dc(0.0)), dut(&["bsd", "bsg", "0"])],
                    ana: Ana::Dc { src: "VDS".into(), start: 0.0, stop: 20.0 * s, step: 0.05 * s },
                    reltol: RELTOL,
                },
            ]
        }
        _ => vec![],
    }
}

/// Engine pin order for the DUT node list of a discrete class.
pub fn engine_pins(class: Class) -> Vec<usize> {
    match class {
        Class::Diode => vec![0, 1],
        Class::Bjt { .. } | Class::Jfet { .. } => vec![0, 1, 2],
        Class::Mos { .. } => vec![0, 1, 2],
        _ => vec![],
    }
}

/// Signals compared between ngspice and our engine for a bench: (ngspice name, engine name, unit).
pub fn compared(b: &Bench) -> Vec<(String, String, &'static str)> {
    let mut v = vec![];
    for e in &b.els {
        match e {
            El::V { name, .. } => v.push((format!("i({})", name.to_ascii_lowercase()), format!("I({name})"), "A")),
            El::I { n, p, .. } => {
                for node in [n, p] {
                    if node != "0" {
                        v.push((format!("v({node})"), format!("V({node})"), "V"));
                    }
                }
            }
            El::R { a, b: bb, .. } => {
                for node in [a, bb] {
                    if node != "0" && !v.iter().any(|x: &(String, String, &str)| x.0 == format!("v({node})")) {
                        v.push((format!("v({node})"), format!("V({node})"), "V"));
                    }
                }
            }
            _ => {}
        }
    }
    v
}

// ---------------------------------------------------------------- measurements

/// y at x (linear interpolation, x ascending or descending).
pub fn y_at(x: &[f64], y: &[f64], xq: f64) -> Option<f64> {
    if x.len() < 2 || x.len() != y.len() {
        return None;
    }
    for i in 1..x.len() {
        let (a, b) = (x[i - 1], x[i]);
        if (a <= xq && xq <= b) || (b <= xq && xq <= a) {
            if a == b {
                return Some(y[i]);
            }
            return Some(y[i - 1] + (y[i] - y[i - 1]) * (xq - a) / (b - a));
        }
    }
    None
}

/// First x where y crosses `yq` (linear interpolation).
pub fn x_at(x: &[f64], y: &[f64], yq: f64) -> Option<f64> {
    if x.len() < 2 || x.len() != y.len() {
        return None;
    }
    for i in 1..x.len() {
        let (a, b) = (y[i - 1], y[i]);
        if (a <= yq && yq <= b) || (b <= yq && yq <= a) {
            if a == b {
                return Some(x[i]);
            }
            return Some(x[i - 1] + (x[i] - x[i - 1]) * (yq - a) / (b - a));
        }
    }
    None
}

/// Insert a measurement only when it is finite.
pub fn put(m: &mut BTreeMap<String, f64>, k: &str, v: Option<f64>) {
    if let Some(x) = v {
        if x.is_finite() {
            m.insert(k.to_string(), x);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diode_bench_lines_and_bsc() {
        let b = &discrete(Class::Diode, Some(5.1))[1];
        let l = b.spice_lines('D', "DZ");
        assert!(l.iter().any(|s| s == "DDUT bsk 0 DZ"), "{l:?}");
        assert!(l.last().unwrap().starts_with(".dc VBS 0 -11.63"), "{l:?}");
        let mut p = BTreeMap::new();
        p.insert("is".to_string(), 1e-14);
        let j = b.bsc("diode", Some("zener"), &p, &engine_pins(Class::Diode));
        let c = bs_engine::load(&j.to_string()).unwrap_or_else(|d| panic!("{d:?}"));
        assert!(c.nets.iter().any(|n| n.name == "bsk"));
        assert_eq!(compared(b).len(), 3);
        assert_eq!(x_at(&[0.0, 1.0, 2.0], &[0.0, 10.0, 20.0], 15.0), Some(1.5));
        assert_eq!(y_at(&[0.0, -1.0, -2.0], &[0.0, 10.0, 20.0], -1.5), Some(15.0));
    }
}
