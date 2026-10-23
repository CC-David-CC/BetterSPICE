//! Subcircuit benches (op-amp, comparator, regulator, reference, generic), pin-role inference and
//! the behavioural fit of our macromodels (bs-parts quick_model) with its measured error.

use crate::bench::{put, x_at, y_at, Ana, Bench, Class, El, Src};
use crate::convert::Converted;
use crate::deck::Deck;
use crate::ng::Plot;
use crate::parse::Library;
use crate::validate::{Job, Outcome, Worker};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// Behavioural equivalent for the live view.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Fit {
    /// Engine type: opamp, comparator, reg, vref.
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    pub params: BTreeMap<String, f64>,
    /// Our pin index -> subcircuit pin index (engine pin order of `ty`).
    pub pinmap: Vec<usize>,
    /// Bench conditions (supply etc.).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub at: BTreeMap<String, f64>,
    /// Relative error of each measurement, our engine vs ngspice on the same bench.
    pub err: BTreeMap<String, f64>,
    /// Largest of `err`.
    pub max_err: f64,
}

// ---------------------------------------------------------------- pin roles

fn norm(s: &str) -> String {
    s.to_ascii_lowercase().chars().filter(|c| !matches!(c, '_' | ' ' | '/' | '.')).collect()
}

/// Role of a pin from its name (None for numbers / unknown).
pub fn name_role(name: &str, class: Class) -> Option<&'static str> {
    let n = norm(name);
    let r = match class {
        Class::Opamp | Class::Comparator => match n.as_str() {
            "in+" | "+in" | "inp" | "inplus" | "vin+" | "vinp" | "vip" | "ip" | "noninv" | "noninverting" | "ni" | "+" | "pos" | "in1+" | "inpos" | "v+in" | "nin" | "plus" | "ninv" => "inp",
            "in-" | "-in" | "inn" | "inm" | "inminus" | "vin-" | "vinn" | "vim" | "im" | "inv" | "inverting" | "-" | "neg" | "in1-" | "inneg" | "v-in" | "minus" | "iin" => "inn",
            "v+" | "vcc" | "vdd" | "vs+" | "vpos" | "vp" | "+v" | "+vs" | "vsp" | "avdd" | "vcc+" | "vplus" | "+vcc" | "vc+" | "v++" | "vsupply" | "vs" => "vp",
            "v-" | "vee" | "vss" | "vs-" | "vneg" | "vn" | "-v" | "-vs" | "vsn" | "gnd" | "agnd" | "vminus" | "vee-" | "vc-" | "-vee" | "com" | "0" => "vn",
            "out" | "vout" | "vo" | "output" | "o" | "op" | "out+" | "q" => "out",
            "en" | "enable" | "shdn" | "sd" | "shutdown" | "pd" | "ena" | "on" | "onoff" | "ce" | "shdnb" | "enb" => "en",
            _ => return None,
        },
        Class::Regulator => match n.as_str() {
            "in" | "vin" | "input" | "vi" | "ip" | "vcc" | "vdd" | "pvin" => "in",
            "out" | "vout" | "output" | "vo" | "op" => "out",
            "gnd" | "com" | "common" | "ground" | "vgnd" | "agnd" | "pgnd" | "0" | "vss" => "gnd",
            "adj" | "adjust" | "fb" | "vfb" | "feedback" | "sense" | "iadj" => "adj",
            "en" | "enable" | "shdn" | "on" | "onoff" | "ce" | "inh" | "sd" | "shutdown" => "en",
            _ => return None,
        },
        Class::Reference => match n.as_str() {
            "k" | "cathode" | "kat" | "cath" | "c" => "k",
            "a" | "anode" | "an" => "a",
            "ref" | "r" | "fb" | "fdbk" | "refin" | "adj" => "ref",
            "in" | "vin" | "input" | "vi" | "vcc" => "in",
            "out" | "vout" | "output" | "vo" => "out",
            "gnd" | "com" | "ground" | "vss" => "gnd",
            _ => return None,
        },
        _ => return None,
    };
    Some(r)
}

/// Roles from the classic vendor comment "ladder" above a `.subckt` (TI / National / ADI):
/// `* non-inverting input` / `* | inverting input` / ... in pin order.
pub fn ladder_roles(comments: &[String], npins: usize) -> Option<Vec<&'static str>> {
    let mut roles = vec![];
    for c in comments {
        let l = c.to_ascii_lowercase();
        let r = if l.contains("non-inverting") || l.contains("noninverting") || l.contains("non inverting") || l.contains("+input") || l.contains("positive input") {
            "inp"
        } else if l.contains("inverting") || l.contains("-input") || l.contains("negative input") {
            "inn"
        } else if (l.contains("positive") && (l.contains("supply") || l.contains("power") || l.contains("rail"))) || l.contains("vcc") && l.contains("supply") {
            "vp"
        } else if (l.contains("negative") && (l.contains("supply") || l.contains("power") || l.contains("rail"))) || l.contains("vee") && l.contains("supply") {
            "vn"
        } else if l.contains("output") && !l.contains("output stage") {
            "out"
        } else if l.contains("shutdown") || l.contains("enable") {
            "en"
        } else {
            continue;
        };
        if !roles.contains(&r) || r == "en" {
            roles.push(r);
        }
    }
    if roles.len() >= 5 && roles.len() <= npins && ["inp", "inn", "vp", "vn", "out"].iter().all(|r| roles.contains(r)) {
        Some(roles)
    } else {
        None
    }
}

/// Comment lines just above a subcircuit header (up to 25, nearest last).
pub fn header_comments(lib: &Library, file: usize, line: usize) -> Vec<String> {
    let Ok(raw) = std::fs::read(&lib.files[file].path) else { return vec![] };
    let (text, _) = crate::text::decode(&raw);
    let lines: Vec<&str> = text.lines().collect();
    let mut out = vec![];
    let mut i = line.saturating_sub(1);
    while i > 0 && out.len() < 25 {
        i -= 1;
        let t = lines.get(i).map(|s| s.trim()).unwrap_or("");
        if t.starts_with('*') || t.is_empty() {
            if !t.is_empty() {
                out.push(t.to_string());
            }
        } else {
            break;
        }
    }
    out.reverse();
    out
}

/// Candidate role assignments (role per subckt pin) to try, best first.
pub fn candidates(class: Class, pins: &[String], ladder: Option<Vec<&'static str>>) -> Vec<Vec<&'static str>> {
    let n = pins.len();
    let mut v: Vec<Vec<&'static str>> = vec![];
    if let Some(l) = ladder {
        let mut r = l.clone();
        r.resize(n, "x");
        v.push(r);
    }
    let named: Vec<Option<&'static str>> = pins.iter().map(|p| name_role(p, class)).collect();
    let core: &[&str] = match class {
        Class::Opamp | Class::Comparator => &["inp", "inn", "vp", "vn", "out"],
        Class::Regulator => &["in", "out", "gnd"],
        _ => &[],
    };
    if !core.is_empty() && core.iter().all(|r| named.contains(&Some(*r))) {
        v.push(named.iter().map(|r| r.unwrap_or("x")).collect());
    }
    match class {
        Class::Opamp | Class::Comparator if n >= 5 => {
            let boyle = ["inp", "inn", "vp", "vn", "out"];
            let mut r: Vec<&'static str> = boyle.to_vec();
            r.resize(n, "x");
            v.push(r.clone());
            let mut s = r.clone();
            s.swap(0, 1);
            v.push(s);
            // LT / ADI 6-8 pin variants keep the first five in Boyle order; some TI put out third
            let mut t = vec!["inp", "inn", "out", "vp", "vn"];
            t.resize(n, "x");
            v.push(t);
        }
        Class::Opamp if n == 3 => v.push(vec!["inp", "inn", "out"]),
        Class::Regulator if n >= 3 => {
            for base in [["in", "gnd", "out"], ["in", "out", "gnd"], ["in", "adj", "out"], ["gnd", "in", "out"], ["out", "gnd", "in"], ["in", "out", "adj"]] {
                let mut r: Vec<&'static str> = base.to_vec();
                r.resize(n, "x");
                v.push(r);
            }
        }
        Class::Reference => {
            let named_k = named.contains(&Some("k"));
            if named_k {
                v.push(named.iter().map(|r| r.unwrap_or("x")).collect());
            }
            if n == 3 {
                v.push(vec!["ref", "a", "k"]);
                v.push(vec!["k", "a", "ref"]);
                v.push(vec!["in", "out", "gnd"]);
                v.push(vec!["in", "gnd", "out"]);
            } else if n == 2 {
                v.push(vec!["k", "a"]);
                v.push(vec!["a", "k"]);
            } else if n >= 4 {
                let mut r: Vec<&'static str> = vec!["in", "out", "gnd"];
                r.resize(n, "x");
                v.push(r);
            }
        }
        _ => {}
    }
    v.dedup();
    v
}

// ---------------------------------------------------------------- benches

fn vsrc(name: &str, p: &str, n: &str, src: Src) -> El {
    El::V { name: name.into(), p: p.into(), n: n.into(), src }
}
fn res(name: &str, a: &str, b: &str, r: f64) -> El {
    El::R { name: name.into(), a: a.into(), b: b.into(), r }
}

/// Nodes for every subckt pin given the roles, plus 1 MΩ terminations for unknown pins.
fn pin_nodes(roles: &[&str], map: &dyn Fn(&str) -> Option<String>) -> (Vec<String>, Vec<El>) {
    let mut nodes = vec![];
    let mut extra = vec![];
    for (i, r) in roles.iter().enumerate() {
        match map(r) {
            Some(n) => nodes.push(n),
            None => {
                let n = format!("bsx{i}");
                extra.push(res(&format!("RX{i}"), &n, "0", 1e6));
                nodes.push(n);
            }
        }
    }
    (nodes, extra)
}

/// Op-amp bench set at supply ±vs with the given role assignment.
pub fn opamp_benches(roles: &[&str], vs: f64, t_step: f64) -> Vec<Bench> {
    let buf = |r: &str| -> Option<String> {
        Some(match r {
            "inp" => "bsinp".into(),
            "inn" | "out" => "bsout".into(),
            "vp" | "en" => "bsvp".into(),
            "vn" => "bsvn".into(),
            _ => return None,
        })
    };
    let ol = |r: &str| -> Option<String> {
        Some(match r {
            "inp" => "bsinp".into(),
            "inn" => "bsinn".into(),
            "out" => "bsout".into(),
            "vp" | "en" => "bsvp".into(),
            "vn" => "bsvn".into(),
            _ => return None,
        })
    };
    let (bn, bx) = pin_nodes(roles, &buf);
    let (on, ox) = pin_nodes(roles, &ol);
    let sup = || vec![vsrc("VP", "bsvp", "0", Src::Dc(vs)), vsrc("VN", "bsvn", "0", Src::Dc(-vs))];
    let mut swing = sup();
    swing.push(vsrc("VIN", "bsinp", "0", Src::Dc(0.0)));
    swing.push(res("RL", "bsout", "0", 10e3));
    swing.push(El::Dut { nodes: bn.clone() });
    swing.extend(bx.clone());
    let mut olb = sup();
    olb.push(vsrc("VIN", "bsinp", "0", Src::Ac(0.0)));
    olb.push(El::L { name: "LFB".into(), a: "bsout".into(), b: "bsinn".into(), l: 1e9 });
    olb.push(El::C { name: "CFB".into(), a: "bsinn".into(), b: "0".into(), c: 1e3 });
    olb.push(res("RL", "bsout", "0", 10e3));
    olb.push(El::Dut { nodes: on.clone() });
    olb.extend(ox.clone());
    let mut zo = sup();
    zo.push(vsrc("VIN", "bsinp", "0", Src::Dc(0.0)));
    zo.push(El::L { name: "LFB".into(), a: "bsout".into(), b: "bsinn".into(), l: 1e9 });
    zo.push(El::C { name: "CFB".into(), a: "bsinn".into(), b: "0".into(), c: 1e3 });
    zo.push(El::I { name: "IZ".into(), p: "0".into(), n: "bsout".into(), dc: 0.0, ac: true });
    zo.push(El::Dut { nodes: on });
    zo.extend(ox);
    let mut st = sup();
    st.push(vsrc("VIN", "bsinp", "0", Src::Pulse { v1: -1.0, v2: 1.0, td: t_step * 0.1, tr: 1e-9, pw: 3.0 * t_step, per: 6.0 * t_step }));
    st.push(res("RL", "bsout", "0", 10e3));
    st.push(El::Dut { nodes: bn });
    st.extend(bx);
    vec![
        Bench { name: "swing".into(), els: swing, ana: Ana::Dc { src: "VIN".into(), start: -vs - 0.5, stop: vs + 0.5, step: (2.0 * vs + 1.0) / 100.0 }, reltol: 1e-4 },
        Bench { name: "openloop".into(), els: olb, ana: Ana::Ac { f1: 0.1, f2: 1e9, ppd: 20 }, reltol: 1e-4 },
        Bench { name: "zout".into(), els: zo, ana: Ana::Ac { f1: 10.0, f2: 1e3, ppd: 5 }, reltol: 1e-4 },
        Bench { name: "step".into(), els: st, ana: Ana::Tran { step: t_step / 1000.0, stop: t_step * 1.2 }, reltol: 1e-4 },
    ]
}

/// Does the swing plot behave like a unity-gain buffer? (|vout - vin| < 0.2 V at 0 and ±0.5 V)
fn buffer_ok(p: &Plot) -> bool {
    let Some(vo) = p.get("v(bsout)") else { return false };
    [-0.5, 0.0, 0.5].iter().all(|&x| y_at(&p.x, vo, x).map(|y| (y - x).abs() < 0.2).unwrap_or(false))
}

fn mag_db(c: (f64, f64)) -> f64 {
    20.0 * c.0.hypot(c.1).max(1e-300).log10()
}

/// Op-amp measurements: vos, iq, swing (vout_max/min), a0_db, gbw, pm, zout, slew.
pub fn opamp_measures(plots: &[Plot], vs: f64) -> BTreeMap<String, f64> {
    let mut m = BTreeMap::new();
    if let Some(p) = plots.first() {
        if let Some(vo) = p.get("v(bsout)") {
            put(&mut m, "vos", y_at(&p.x, vo, 0.0));
            let mx = vo.iter().cloned().fold(f64::MIN, f64::max);
            let mn = vo.iter().cloned().fold(f64::MAX, f64::min);
            put(&mut m, "vout_max", Some(mx));
            put(&mut m, "vout_min", Some(mn));
            put(&mut m, "headroom", Some(((vs - mx) + (mn + vs)) / 2.0));
            if let Some(ip) = p.get("i(vp)") {
                // supply current at vin = 0 minus the load current (vos / 10k)
                let i0 = y_at(&p.x, ip, 0.0).map(|i| -i);
                let il = y_at(&p.x, vo, 0.0).map(|v| v / 10e3).unwrap_or(0.0);
                put(&mut m, "iq", i0.map(|i| (i - il.max(0.0)).abs()));
            }
        }
    }
    if let Some(p) = plots.get(1) {
        if let Some(c) = p.cget("v(bsout)") {
            let db: Vec<f64> = c.iter().map(|x| mag_db(*x)).collect();
            put(&mut m, "a0_db", db.first().copied());
            let lf: Vec<f64> = p.x.iter().map(|f| f.log10()).collect();
            if let Some(lg) = x_at(&lf, &db, 0.0) {
                let gbw = 10f64.powf(lg);
                put(&mut m, "gbw", Some(gbw));
                let ph: Vec<f64> = unwrap_phase(c);
                put(&mut m, "pm", y_at(&lf, &ph, lg).map(|d| 180.0 + d));
            }
        }
    }
    if let Some(p) = plots.get(2) {
        if let Some(c) = p.cget("v(bsout)") {
            let lf: Vec<f64> = p.x.iter().map(|f| f.log10()).collect();
            let z: Vec<f64> = c.iter().map(|x| x.0.hypot(x.1)).collect();
            put(&mut m, "zout", y_at(&lf, &z, 2.0));
        }
    }
    if let Some(p) = plots.get(3) {
        if let Some(vo) = p.get("v(bsout)") {
            // rising edge after the input step: 20 % -> 80 % of the actual output change
            let tend = p.x.last().copied().unwrap_or(0.0);
            let td = tend / 12.0; // pulse delay = 0.1 t_step, stop = 1.2 t_step
            let k0 = p.x.iter().position(|t| *t >= td * 0.999).unwrap_or(0);
            let v0 = vo[k0.saturating_sub(1).min(vo.len() - 1)];
            let v1 = *vo.last().unwrap();
            if (v1 - v0).abs() > 0.5 && k0 < vo.len() {
                let xs = &p.x[k0..];
                let ys = &vo[k0..];
                let t20 = x_at(xs, ys, v0 + 0.2 * (v1 - v0));
                let t80 = x_at(xs, ys, v0 + 0.8 * (v1 - v0));
                if let (Some(a), Some(b)) = (t20, t80) {
                    if b > a {
                        put(&mut m, "slew", Some(0.6 * (v1 - v0).abs() / (b - a)));
                    }
                }
            }
        }
    }
    m
}

fn unwrap_phase(c: &[(f64, f64)]) -> Vec<f64> {
    let mut out = Vec::with_capacity(c.len());
    let mut prev = 0.0;
    let mut off = 0.0;
    for (i, x) in c.iter().enumerate() {
        let mut d = x.1.atan2(x.0).to_degrees();
        if i > 0 {
            while d + off - prev > 180.0 {
                off -= 360.0;
            }
            while d + off - prev < -180.0 {
                off += 360.0;
            }
        }
        d += off;
        prev = d;
        out.push(d);
    }
    out
}

/// Comparator benches (single supply 5 V, inverting input at 2.5 V, 10 kΩ pull-up).
pub fn comparator_benches(roles: &[&str]) -> Vec<Bench> {
    let map = |r: &str| -> Option<String> {
        Some(match r {
            "inp" => "bsinp".into(),
            "inn" => "bsinn".into(),
            "out" => "bsout".into(),
            "vp" | "en" => "bsvp".into(),
            "vn" => "0".into(),
            _ => return None,
        })
    };
    let (nodes, extra) = pin_nodes(roles, &map);
    let base = |vin: Src| {
        let mut e = vec![vsrc("VP", "bsvp", "0", Src::Dc(5.0)), vsrc("VREF", "bsinn", "0", Src::Dc(2.5)), vsrc("VIN", "bsinp", "0", vin), res("RPU", "bsvp", "bsout", 10e3), El::Dut { nodes: nodes.clone() }];
        e.extend(extra.clone());
        e
    };
    vec![
        Bench { name: "threshold".into(), els: base(Src::Dc(2.0)), ana: Ana::Dc { src: "VIN".into(), start: 2.0, stop: 3.0, step: 0.002 }, reltol: 1e-4 },
        Bench { name: "step".into(), els: base(Src::Pulse { v1: 2.4, v2: 2.6, td: 1e-6, tr: 1e-9, pw: 20e-6, per: 40e-6 }), ana: Ana::Tran { step: 2e-9, stop: 12e-6 }, reltol: 1e-4 },
    ]
}

pub fn comparator_measures(plots: &[Plot]) -> BTreeMap<String, f64> {
    let mut m = BTreeMap::new();
    if let Some(p) = plots.first() {
        if let Some(vo) = p.get("v(bsout)") {
            put(&mut m, "vth", x_at(&p.x, vo, 2.5));
            put(&mut m, "vol", vo.first().copied());
            put(&mut m, "voh", vo.last().copied());
        }
        if let Some(ip) = p.get("i(vp)") {
            put(&mut m, "iq", ip.first().map(|i| -i));
        }
    }
    if let Some(p) = plots.get(1) {
        if let Some(vo) = p.get("v(bsout)") {
            let tin = 1e-6 + 0.5e-9;
            let after: Vec<usize> = (0..p.x.len()).filter(|&k| p.x[k] >= tin).collect();
            if let Some(&k0) = after.first() {
                let xs = &p.x[k0..];
                let ys = &vo[k0..];
                put(&mut m, "tpd", x_at(xs, ys, 2.5).map(|t| t - tin));
            }
        }
    }
    m
}

fn comparator_ok(m: &BTreeMap<String, f64>) -> bool {
    match (m.get("vol"), m.get("voh"), m.get("vth")) {
        (Some(l), Some(h), Some(t)) => *h > 4.0 && *l < 1.0 && (*t - 2.5).abs() < 0.1,
        _ => false,
    }
}

/// Linear regulator benches: line sweep with a 500 Ω load, load sweep at `vin_load`.
pub fn regulator_benches(roles: &[&str], vmax: f64, vin_load: f64) -> Vec<Bench> {
    let map = |r: &str| -> Option<String> {
        Some(match r {
            "in" | "en" => "bsin".into(),
            "out" => "bsout".into(),
            "gnd" => "0".into(),
            "adj" => "bsadj".into(),
            _ => return None,
        })
    };
    let (nodes, extra) = pin_nodes(roles, &map);
    let has_adj = roles.contains(&"adj");
    let mut els = vec![vsrc("VIN", "bsin", "0", Src::Dc(0.0)), res("RL", "bsout", "0", 500.0), El::Dut { nodes: nodes.clone() }];
    if has_adj {
        // LM317-style divider: 240 Ω / 720 Ω (5 V for a 1.25 V reference)
        els.push(res("RA1", "bsout", "bsadj", 240.0));
        els.push(res("RA2", "bsadj", "0", 720.0));
    }
    els.extend(extra.clone());
    let mut load = vec![vsrc("VIN", "bsin", "0", Src::Dc(vin_load)), res("RL", "bsout", "0", 10e3), El::I { name: "ILOAD".into(), p: "bsout".into(), n: "0".into(), dc: 0.0, ac: false }, El::Dut { nodes }];
    if has_adj {
        load.push(res("RA1", "bsout", "bsadj", 240.0));
        load.push(res("RA2", "bsadj", "0", 720.0));
    }
    load.extend(extra);
    vec![
        Bench { name: "line".into(), els, ana: Ana::Dc { src: "VIN".into(), start: 0.0, stop: vmax, step: 0.05 }, reltol: 1e-4 },
        Bench { name: "load".into(), els: load, ana: Ana::Dc { src: "ILOAD".into(), start: 0.0, stop: 0.1, step: 0.002 }, reltol: 1e-4 },
    ]
}

pub fn regulator_measures(plots: &[Plot]) -> BTreeMap<String, f64> {
    let mut m = BTreeMap::new();
    if let Some(p) = plots.first() {
        if let Some(vo) = p.get("v(bsout)") {
            let n = p.x.len();
            if n > 10 {
                let mut top: Vec<f64> = vo[(n * 6 / 10)..].to_vec();
                top.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let vnom = top[top.len() / 2];
                put(&mut m, "vout", Some(vnom));
                if vnom > 0.3 {
                    if let Some(vin_reg) = x_at(&p.x, vo, 0.98 * vnom) {
                        put(&mut m, "vdo", Some(vin_reg - vnom));
                    }
                    let (a, b) = (p.x[n * 7 / 10], p.x[n - 1]);
                    if let (Some(ya), Some(yb)) = (y_at(&p.x, vo, a), y_at(&p.x, vo, b)) {
                        put(&mut m, "line_reg", Some(((yb - ya) / (b - a)).abs()));
                    }
                    if let Some(ii) = p.get("i(vin)") {
                        let vin_q = (vnom + 3.0).min(p.x[n - 1]);
                        let iin = y_at(&p.x, ii, vin_q).map(|i| -i);
                        let iout = y_at(&p.x, vo, vin_q).map(|v| v / 500.0);
                        if let (Some(a), Some(b)) = (iin, iout) {
                            put(&mut m, "iq", Some((a - b).max(0.0)));
                        }
                    }
                }
            }
        }
    }
    if let Some(p) = plots.get(1) {
        if let Some(vo) = p.get("v(bsout)") {
            if let (Some(a), Some(b)) = (y_at(&p.x, vo, 0.0), y_at(&p.x, vo, 0.1)) {
                put(&mut m, "rout", Some(((a - b) / 0.1).max(0.0)));
            }
        }
    }
    m
}

/// Shunt reference (cathode via 2.2 kΩ from a swept supply, ref tied to cathode) or series
/// reference (input swept, 10 kΩ load).
pub fn reference_benches(roles: &[&str]) -> Vec<Bench> {
    let shunt = roles.contains(&"k");
    let map = |r: &str| -> Option<String> {
        Some(match r {
            "k" | "ref" => "bsk".into(),
            "a" | "gnd" => "0".into(),
            "in" => "bsin".into(),
            "out" => "bsout".into(),
            _ => return None,
        })
    };
    let (nodes, extra) = pin_nodes(roles, &map);
    let mut e = if shunt {
        vec![vsrc("VIN", "bsin", "0", Src::Dc(0.0)), res("RS", "bsin", "bsk", 2.2e3), El::Dut { nodes }]
    } else {
        vec![vsrc("VIN", "bsin", "0", Src::Dc(0.0)), res("RL", "bsout", "0", 10e3), El::Dut { nodes }]
    };
    e.extend(extra);
    vec![Bench { name: "line".into(), els: e, ana: Ana::Dc { src: "VIN".into(), start: 0.0, stop: 15.0, step: 0.05 }, reltol: 1e-4 }]
}

pub fn reference_measures(plots: &[Plot], shunt: bool) -> BTreeMap<String, f64> {
    let mut m = BTreeMap::new();
    if let Some(p) = plots.first() {
        let node = if shunt { "v(bsk)" } else { "v(bsout)" };
        if let Some(vo) = p.get(node) {
            let n = p.x.len();
            let mut top: Vec<f64> = vo[(n * 6 / 10)..].to_vec();
            top.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let v = top[top.len() / 2];
            put(&mut m, "vref", Some(v));
            // dynamic resistance from 10 V -> 15 V
            if let (Some(a), Some(b)) = (y_at(&p.x, vo, 10.0), y_at(&p.x, vo, 15.0)) {
                if shunt {
                    let ia = (10.0 - a) / 2.2e3;
                    let ib = (15.0 - b) / 2.2e3;
                    if ib > ia {
                        put(&mut m, "rout", Some(((b - a) / (ib - ia)).max(0.0)));
                    }
                } else {
                    put(&mut m, "line_reg", Some(((b - a) / 5.0).abs()));
                }
            }
        }
    }
    m
}

/// Generic subcircuit: every pin to ground through 1 MΩ, operating point.
pub fn generic_bench(npins: usize) -> Vec<Bench> {
    let mut e = vec![];
    let nodes: Vec<String> = (0..npins).map(|i| format!("bsp{i}")).collect();
    for (i, n) in nodes.iter().enumerate() {
        e.push(res(&format!("RT{i}"), n, "0", 1e6));
    }
    if npins == 0 {
        e.push(res("RT0", "bsp0", "0", 1e6));
    }
    e.push(El::Dut { nodes });
    vec![Bench { name: "op".into(), els: e, ana: Ana::Op, reltol: 1e-3 }]
}

// ---------------------------------------------------------------- fit + engine check

fn qm(kind: &str, fields: Map<String, Value>) -> Option<(String, Option<String>, BTreeMap<String, f64>)> {
    let q = bs_parts::quick::quick_model(kind, &fields).ok()?;
    let p: BTreeMap<String, f64> = q.p.iter().filter_map(|(k, v)| v.as_f64().map(|x| (k.clone(), x))).collect();
    Some((q.device, q.variant, p))
}

fn rel_err(ours: f64, theirs: f64, floor: f64) -> f64 {
    (ours - theirs).abs() / theirs.abs().max(floor)
}

/// Run the fitted engine part on the benches; returns the engine's measurements.
fn engine_measures(benches: &[Bench], ty: &str, variant: Option<&str>, params: &BTreeMap<String, f64>, pinmap_nodes: &[usize], f: &dyn Fn(&[Plot]) -> BTreeMap<String, f64>) -> Result<BTreeMap<String, f64>, String> {
    let mut plots = vec![];
    for b in benches {
        let json = b.bsc(ty, variant, params, pinmap_nodes);
        let c = bs_engine::load(&json.to_string()).map_err(|d| format!("{}: {}", b.name, d.first().map(|x| x.message.clone()).unwrap_or_default()))?;
        let o = bs_engine::analysis::SimOptions { reltol: b.reltol, ..Default::default() };
        let mut p = Plot::default();
        match &b.ana {
            Ana::Dc { src, start, stop, step } => {
                let w = bs_engine::analysis::dc_sweep_with(&c, src, *start, *stop, *step, &o).map_err(|d| format!("{}: {}", b.name, d.first().map(|x| x.message.clone()).unwrap_or_default()))?;
                p.x = w.t.clone();
                for s in &w.series {
                    p.v.insert(s.name.to_ascii_lowercase(), s.values.clone());
                }
            }
            Ana::Tran { step, stop } => {
                let w = bs_engine::analysis::tran_with(&c, *stop, *step, &o).map_err(|d| format!("{}: {}", b.name, d.first().map(|x| x.message.clone()).unwrap_or_default()))?;
                p.x = w.t.clone();
                for s in &w.series {
                    p.v.insert(s.name.to_ascii_lowercase(), s.values.clone());
                }
            }
            Ana::Ac { f1, f2, ppd } => {
                let src = b.els.iter().find_map(|e| match e {
                    El::V { name, src: Src::Ac(_), .. } => Some(name.clone()),
                    El::I { name, ac: true, .. } => Some(name.clone()),
                    _ => None,
                });
                let Some(src) = src else { continue };
                let w = bs_engine::analysis::ac_with(&c, &src, *f1, *f2, *ppd, &o).map_err(|d| format!("{}: {}", b.name, d.first().map(|x| x.message.clone()).unwrap_or_default()))?;
                p.x = w.f.clone();
                for s in &w.series {
                    let v: Vec<(f64, f64)> = s.mag_db.iter().zip(s.phase_deg.iter()).map(|(db, ph)| {
                        let mag = 10f64.powf(db / 20.0);
                        (mag * ph.to_radians().cos(), mag * ph.to_radians().sin())
                    }).collect();
                    p.c.insert(s.name.to_ascii_lowercase(), v);
                }
            }
            Ana::Op | Ana::TranUic { .. } => {}
        }
        plots.push(p);
    }
    Ok(f(&plots))
}

fn finish_fit(ty: &str, variant: Option<String>, params: BTreeMap<String, f64>, pinmap: Vec<usize>, at: BTreeMap<String, f64>, theirs: &BTreeMap<String, f64>, ours: &BTreeMap<String, f64>, floors: &[(&str, f64)]) -> Fit {
    let mut err = BTreeMap::new();
    for (k, fl) in floors {
        if let (Some(a), Some(b)) = (ours.get(*k), theirs.get(*k)) {
            err.insert(k.to_string(), rel_err(*a, *b, *fl));
        }
    }
    let max_err = err.values().cloned().fold(0.0, f64::max);
    Fit { ty: ty.into(), variant, params, pinmap, at, err, max_err }
}

/// Validate a subcircuit model: try role assignments until the class bench behaves, then fit.
#[allow(clippy::too_many_arguments)]
pub fn validate_ic(w: &mut Worker, job: &Job, lib: &Library, deck: &Deck, conv: &Converted, class: Class, name: &str, pins: &[String], missing: Option<(String, usize, usize)>) -> Outcome {
    if class == Class::Generic && !pins.is_empty() {
        // digital benches (crate::dbench): logic truth table / levels / tpd, 555 astable
        match job.kind.as_str() {
            "logic" => return crate::dbench::validate_logic(w, job, lib, deck, conv, name, pins, missing),
            "timer" => {
                if let Some(o) = crate::dbench::validate_timer(w, job, lib, deck, conv, name, pins, missing.clone()) {
                    return o;
                }
            }
            _ => {}
        }
    }
    if class == Class::Generic || pins.is_empty() {
        let b = generic_bench(pins.len());
        let mut o = w.run_status(job, lib, deck, conv, &b, 'X', name, missing);
        let _ = w.take_plots();
        o.m.clear();
        return o;
    }
    let (sfile, sline) = deck.origin.iter().rev().flatten().next().copied().map(|_| ()).map(|_| (0usize, 0usize)).unwrap_or((0, 0));
    let _ = (sfile, sline);
    let def_line = lib.subckts.iter().find(|s| s.name.eq_ignore_ascii_case(name) && s.parent.is_none()).map(|s| (s.file, s.line));
    let ladder = def_line.and_then(|(f, l)| ladder_roles(&header_comments(lib, f, l), pins.len()));
    let cands = candidates(class, pins, ladder);
    if cands.is_empty() {
        let b = generic_bench(pins.len());
        let mut o = w.run_status(job, lib, deck, conv, &b, 'X', name, missing);
        let _ = w.take_plots();
        o.reason = if o.status == "works" || o.status == "converted" { format!("Runs (operating point); no pin roles for a {class:?} bench with {} pins.", pins.len()) } else { o.reason };
        return o;
    }
    match class {
        Class::Opamp => {
            let mut first: Option<Outcome> = None;
            for vs in [5.0, 15.0, 2.5] {
                for roles in &cands {
                    let benches = opamp_benches(roles, vs, 1e-3);
                    let o = w.run_status(job, lib, deck, conv, &benches[..1], 'X', name, missing.clone());
                    let plots = w.take_plots();
                    if o.status == "broken" || o.status == "encrypted" {
                        if first.is_none() {
                            first = Some(o);
                        }
                        if w.dead {
                            return first.unwrap();
                        }
                        // a load / syntax failure does not depend on pins or supply
                        return first.unwrap();
                    }
                    let ok = plots.as_ref().map(|p| buffer_ok(&p[0])).unwrap_or(false);
                    if first.is_none() {
                        first = Some(o.clone());
                    }
                    if !ok {
                        continue;
                    }
                    // full benches: open loop first for GBW, then the step sized from it
                    let mode_conv = o.status == "converted";
                    let use_deck = if mode_conv { &conv.deck } else { deck };
                    let mode = if mode_conv { crate::ng::Mode::Native } else { crate::ng::Mode::Ltpsa };
                    let pre = opamp_benches(roles, vs, 1e-3);
                    let mut plots_all = plots.unwrap();
                    let mut ok_all = true;
                    for b in &pre[1..3] {
                        match run_one(w, use_deck, b, name, mode) {
                            Some(p) => plots_all.push(p),
                            None => {
                                ok_all = false;
                                break;
                            }
                        }
                    }
                    let mut m = opamp_measures(&plots_all, vs);
                    let gbw = m.get("gbw").copied().unwrap_or(1e6);
                    let t_step = (20.0 / gbw).clamp(2e-6, 20e-3).max(4.0 / m.get("slew").copied().unwrap_or(1e9));
                    let st = opamp_benches(roles, vs, t_step);
                    if ok_all {
                        if let Some(p) = run_one(w, use_deck, &st[3], name, mode) {
                            plots_all.push(p);
                            m = opamp_measures(&plots_all, vs);
                        }
                    }
                    let mut o = o;
                    o.m = m.clone();
                    o.m.insert("vs".into(), vs);
                    o.fit = fit_opamp(&m, roles, vs, t_step);
                    if o.fit.is_none() {
                        o.reason = "Runs and buffers, but the open-loop measurements were incomplete; no behavioural fit.".into();
                    }
                    return o;
                }
            }
            let mut o = first.unwrap_or_else(|| Outcome::broken(job, "No bench ran.", ""));
            if o.status == "works" || o.status == "converted" {
                o.reason = format!("Runs, but no pin order tried makes a unity-gain buffer (tried {} orders at ±5/±15/±2.5 V; pins {}).", cands.len(), pins.join(" "));
            }
            o
        }
        Class::Comparator => {
            let mut first: Option<Outcome> = None;
            for roles in &cands {
                let benches = comparator_benches(roles);
                let o = w.run_status(job, lib, deck, conv, &benches, 'X', name, missing.clone());
                let plots = w.take_plots();
                if o.status == "broken" || o.status == "encrypted" {
                    return first.unwrap_or(o);
                }
                let m = plots.as_ref().map(|p| comparator_measures(p)).unwrap_or_default();
                if first.is_none() {
                    let mut f = o.clone();
                    f.m = m.clone();
                    first = Some(f);
                }
                if comparator_ok(&m) {
                    let mut o = o;
                    o.m = m.clone();
                    o.fit = fit_comparator(&m, roles);
                    return o;
                }
            }
            let mut o = first.unwrap();
            o.reason = format!("Runs, but no pin order tried switches at 2.5 V with a 10 kΩ pull-up (pins {}).", pins.join(" "));
            o
        }
        Class::Regulator => {
            let mut first: Option<Outcome> = None;
            for roles in &cands {
                let benches = regulator_benches(roles, 15.0, 8.0);
                let o = w.run_status(job, lib, deck, conv, &benches[..1], 'X', name, missing.clone());
                let plots = w.take_plots();
                if o.status == "broken" || o.status == "encrypted" {
                    return first.unwrap_or(o);
                }
                let mut m = plots.as_ref().map(|p| regulator_measures(p)).unwrap_or_default();
                if first.is_none() {
                    let mut f = o.clone();
                    f.m = m.clone();
                    first = Some(f);
                }
                let vout = m.get("vout").copied().unwrap_or(0.0);
                let reg_ok = vout > 0.5 && vout < 14.0 && m.get("line_reg").map(|l| *l < 0.05).unwrap_or(false);
                if !reg_ok {
                    continue;
                }
                let mode_conv = o.status == "converted";
                let use_deck = if mode_conv { &conv.deck } else { deck };
                let mode = if mode_conv { crate::ng::Mode::Native } else { crate::ng::Mode::Ltpsa };
                let lb = regulator_benches(roles, 15.0, (vout + 3.0).min(15.0));
                let mut all = plots.unwrap();
                if let Some(p) = run_one(w, use_deck, &lb[1], name, mode) {
                    all.push(p);
                    m = regulator_measures(&all);
                }
                let mut o = o;
                o.m = m.clone();
                o.fit = fit_regulator(&m, roles);
                return o;
            }
            let mut o = first.unwrap();
            o.reason = format!("Runs, but no pin order tried regulates (500 Ω load, 0-15 V input; pins {}). Switching regulators need their external parts.", pins.join(" "));
            o
        }
        Class::Reference => {
            let mut first: Option<Outcome> = None;
            for roles in &cands {
                let shunt = roles.contains(&"k");
                let benches = reference_benches(roles);
                let o = w.run_status(job, lib, deck, conv, &benches, 'X', name, missing.clone());
                let plots = w.take_plots();
                if o.status == "broken" || o.status == "encrypted" {
                    return first.unwrap_or(o);
                }
                let m = plots.as_ref().map(|p| reference_measures(p, shunt)).unwrap_or_default();
                if first.is_none() {
                    let mut f = o.clone();
                    f.m = m.clone();
                    first = Some(f);
                }
                let v = m.get("vref").copied().unwrap_or(0.0);
                if v > 0.5 && v < 12.0 {
                    let mut o = o;
                    o.m = m.clone();
                    o.fit = fit_reference(&m, roles);
                    return o;
                }
            }
            let mut o = first.unwrap();
            o.reason = format!("Runs, but no pin order tried gives a reference voltage (pins {}).", pins.join(" "));
            o
        }
        _ => unreachable!(),
    }
}

fn run_one(w: &mut Worker, deck: &Deck, b: &Bench, name: &str, mode: crate::ng::Mode) -> Option<Plot> {
    let a = crate::validate::assemble(deck, &format!("bspice model bench {} {}", name, b.name), &b.spice_lines('X', name));
    match crate::ng::run(&a.lines, mode, w.timeout) {
        Ok(p) => Some(p),
        Err(f) => {
            if f.fatal {
                w.dead = true;
            }
            None
        }
    }
}

/// Engine pin order of `ty` -> indices into the subckt role list.
fn pinmap_for(roles: &[&str], order: &[&str]) -> Option<Vec<usize>> {
    order.iter().map(|r| roles.iter().position(|x| x == r)).collect()
}

pub fn fit_opamp(m: &BTreeMap<String, f64>, roles: &[&str], vs: f64, t_step: f64) -> Option<Fit> {
    let gbw = *m.get("gbw")?;
    let slew = m.get("slew").copied().unwrap_or(gbw * 0.5);
    let mut f = Map::new();
    f.insert("gbw".into(), json!(gbw));
    f.insert("slew".into(), json!(slew));
    if let Some(a) = m.get("a0_db") {
        f.insert("avol_db".into(), json!(a));
    }
    f.insert("vos".into(), json!(m.get("vos").copied().unwrap_or(0.0)));
    f.insert("rail".into(), json!(m.get("headroom").copied().unwrap_or(0.0).max(0.0)));
    f.insert("iq".into(), json!(m.get("iq").copied().unwrap_or(1e-3).max(1e-9)));
    f.insert("rout".into(), json!(m.get("zout").copied().unwrap_or(50.0).clamp(0.01, 1e6)));
    let (ty, _variant, params) = qm("opamp", f)?;
    let pinmap = pinmap_for(roles, &["inp", "inn", "out", "vp", "vn"])?;
    // engine check on the same benches (our part pins: in+, in-, out, v+, v-)
    let benches = opamp_benches(&["inp", "inn", "out", "vp", "vn"], vs, t_step);
    let mut params = params;
    let mut ours = engine_measures(&benches, &ty, Some("5pin"), &params, &[0, 1, 2, 3, 4], &|p| opamp_measures(p, vs)).unwrap_or_default();
    // one correction pass: our macromodel's measured GBW / slew / swing differ from the parameter
    // values by its own pole and clamp shapes; rescale towards the vendor measurements
    let worst = |o: &BTreeMap<String, f64>| ["gbw", "slew"].iter().filter_map(|k| Some(rel_err(*o.get(*k)?, *m.get(*k)?, 1.0))).fold(0.0, f64::max);
    let mut p2 = params.clone();
    for k in ["gbw", "slew"] {
        if let (Some(a), Some(b), Some(v)) = (ours.get(k), m.get(k), params.get(k).copied()) {
            if *a > 0.0 && b.is_finite() && *b > 0.0 {
                p2.insert(k.to_string(), v * (b / a).clamp(0.2, 5.0));
            }
        }
    }
    if let (Some(h_ours), Some(h_vendor), Some(r)) = (ours.get("headroom"), m.get("headroom"), params.get("rail").copied()) {
        p2.insert("rail".to_string(), (r + (h_vendor - h_ours)).max(0.0));
    }
    if let Ok(o2) = engine_measures(&benches, &ty, Some("5pin"), &p2, &[0, 1, 2, 3, 4], &|p| opamp_measures(p, vs)) {
        if worst(&o2) < worst(&ours) {
            params = p2;
            ours = o2;
        }
    }
    let mut at = BTreeMap::new();
    at.insert("vs".into(), vs);
    let mut f = finish_fit(&ty, Some("5pin".into()), params, pinmap, at, m, &ours, &[("vos", 1e-3), ("gbw", 1.0), ("slew", 1.0), ("a0_db", 1.0), ("iq", 1e-6)]);
    // output swing: error as a fraction of the supply span (headroom near 0 makes relative errors meaningless)
    if let (Some(a), Some(b)) = (ours.get("headroom"), m.get("headroom")) {
        f.err.insert("headroom".into(), (a - b).abs() / (2.0 * vs));
        f.max_err = f.err.values().cloned().fold(0.0, f64::max);
    }
    Some(f)
}

pub fn fit_comparator(m: &BTreeMap<String, f64>, roles: &[&str]) -> Option<Fit> {
    let tpd = m.get("tpd").copied().unwrap_or(1e-7).max(1e-10);
    let mut f = Map::new();
    f.insert("tpd".into(), json!(tpd));
    f.insert("opendrain".into(), json!(0));
    let (ty, _v, params) = qm("comparator", f)?;
    // our comparator pins: in+, in-, out, v+, v-
    let mut r2: Vec<&str> = roles.to_vec();
    if !r2.contains(&"vn") {
        r2.push("vn");
    }
    let pinmap = pinmap_for(&r2, &["inp", "inn", "out", "vp", "vn"])?;
    let benches = comparator_benches(&["inp", "inn", "out", "vp", "vn"]);
    let mut params = params;
    let mut ours = engine_measures(&benches, &ty, None, &params, &[0, 1, 2, 3, 4], &|p| comparator_measures(p)).unwrap_or_default();
    // correction pass: our tpd parameter is not the 50 % -> 50 % delay the bench measures
    if let (Some(a), Some(b), Some(t)) = (ours.get("tpd"), m.get("tpd"), params.get("tpd").copied()) {
        if *a > 0.0 && *b > 0.0 {
            let mut p2 = params.clone();
            p2.insert("tpd".into(), (t * b / a).max(1e-10));
            if let Ok(o2) = engine_measures(&benches, &ty, None, &p2, &[0, 1, 2, 3, 4], &|p| comparator_measures(p)) {
                if o2.get("tpd").map(|x| rel_err(*x, *b, 1e-9)).unwrap_or(f64::MAX) < rel_err(*a, *b, 1e-9) {
                    params = p2;
                    ours = o2;
                }
            }
        }
    }
    // output levels as a fraction of the 5 V swing
    Some(finish_fit(&ty, None, params, pinmap, BTreeMap::new(), m, &ours, &[("vth", 0.01), ("tpd", 1e-9), ("voh", 5.0), ("vol", 5.0)]))
}

pub fn fit_regulator(m: &BTreeMap<String, f64>, roles: &[&str]) -> Option<Fit> {
    let vout = *m.get("vout")?;
    let mut params = BTreeMap::new();
    params.insert("vset".to_string(), vout);
    params.insert("vdo".to_string(), m.get("vdo").copied().unwrap_or(0.3).max(0.01));
    params.insert("rout".to_string(), m.get("rout").copied().unwrap_or(0.05).max(1e-4));
    params.insert("iq".to_string(), m.get("iq").copied().unwrap_or(1e-3));
    if let Some(l) = m.get("line_reg") {
        params.insert("psrr_db".to_string(), (-20.0 * l.max(1e-6).log10()).min(120.0));
    }
    // reg pins: in, out, gnd
    let pinmap = pinmap_for(roles, &["in", "out", "gnd"])?;
    let benches = regulator_benches(&["in", "out", "gnd"], 15.0, (vout + 3.0).min(15.0));
    let p2: BTreeMap<String, f64> = params.clone();
    let mut ours = engine_measures(&benches, "reg", Some("ldo"), &p2, &[0, 1, 2], &|p| regulator_measures(p)).unwrap_or_default();
    // correction pass on the output voltage (our soft min() between vset and vin - vdo)
    let mut params = params;
    if let (Some(a), Some(b)) = (ours.get("vout").copied(), m.get("vout").copied()) {
        let mut p3 = params.clone();
        p3.insert("vset".into(), params["vset"] + (b - a));
        if let Ok(o3) = engine_measures(&benches, "reg", Some("ldo"), &p3, &[0, 1, 2], &|p| regulator_measures(p)) {
            if o3.get("vout").map(|x| (x - b).abs()).unwrap_or(f64::MAX) < (a - b).abs() {
                params = p3;
                ours = o3;
            }
        }
    }
    Some(finish_fit("reg", Some("ldo".into()), params, pinmap, BTreeMap::new(), m, &ours, &[("vout", 0.1), ("vdo", 0.05), ("iq", 1e-6), ("rout", 1e-3)]))
}

pub fn fit_reference(m: &BTreeMap<String, f64>, roles: &[&str]) -> Option<Fit> {
    let v = *m.get("vref")?;
    let shunt = roles.contains(&"k");
    let mut params = BTreeMap::new();
    params.insert("v".to_string(), v);
    params.insert("rout".to_string(), m.get("rout").copied().unwrap_or(0.1).max(1e-4));
    // vref pins: out, gnd (shunt: cathode, anode, ref)
    let (pinmap, variant) = if shunt {
        (pinmap_for(roles, &["k", "a", "ref"]).or_else(|| pinmap_for(roles, &["k", "a"]))?, Some("shunt".to_string()))
    } else {
        (pinmap_for(roles, &["out", "gnd"])?, None)
    };
    let our_roles: Vec<&str> = if shunt { if pinmap.len() == 3 { vec!["k", "a", "ref"] } else { vec!["k", "a"] } } else { vec!["in", "out", "gnd"] };
    let benches = reference_benches(&our_roles);
    let ours = if shunt {
        let order: Vec<usize> = (0..our_roles.len()).collect();
        engine_measures(&benches, "vref", variant.as_deref(), &params, &order, &|p| reference_measures(p, true)).unwrap_or_default()
    } else {
        // series: our vref has no input pin; pins out, gnd -> nodes 1, 2 of the role list
        engine_measures(&benches, "vref", None, &params, &[1, 2], &|p| reference_measures(p, false)).unwrap_or_default()
    };
    Some(finish_fit("vref", variant, params, pinmap, BTreeMap::new(), m, &ours, &[("vref", 0.1)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opamp_bench_and_fit_on_a_one_pole_macromodel() {
        if bs_ngspice::find_library().is_none() {
            return;
        }
        // A0 = 1e5, pole 10 Hz -> GBW 1 MHz; output 50 Ω; supply current 1 mA
        let dir = std::env::temp_dir().join(format!("bs-models-op-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("op.lib");
        std::fs::write(
            &f,
            "* connections: non-inverting input
*  | inverting input
*  | | positive power supply
*  | | | negative power supply
*  | | | | output
             .subckt OP1 1 2 3 4 5
G1 0 10 1 2 1m
R1 10 0 1e8
C1 10 0 159.15p
E1 11 0 10 0 1
RO 11 5 50
IQ 3 4 1m
.ends
",
        )
        .unwrap();
        let job = Job { id: "t".into(), mpn: "OP1".into(), kind: "opamp".into(), ty: "subckt".into(), path: f, line: 6, pins: vec![], raw_failed: None };
        let mut w = Worker::new(vec![]);
        let o = w.validate(&job);
        assert_eq!(o.status, "works", "{o:?}");
        let gbw = o.m["gbw"];
        assert!((gbw / 1e6 - 1.0).abs() < 0.05, "gbw {gbw}");
        assert!((o.m["iq"] - 1e-3).abs() < 1e-5, "iq {:?}", o.m);
        let fit = o.fit.expect("fit");
        assert_eq!(fit.ty, "opamp");
        assert_eq!(fit.pinmap, vec![0, 1, 4, 2, 3]);
        assert!(fit.err["gbw"] < 0.05, "{:?}", fit.err);
    }


    #[test]
    fn roles() {
        let c = vec![
            "* connections:   non-inverting input".to_string(),
            "*                | inverting input".to_string(),
            "*                | | positive power supply".to_string(),
            "*                | | | negative power supply".to_string(),
            "*                | | | | output".to_string(),
        ];
        assert_eq!(ladder_roles(&c, 5), Some(vec!["inp", "inn", "vp", "vn", "out"]));
        let pins: Vec<String> = ["IN+", "IN-", "VCC", "VEE", "OUT"].iter().map(|s| s.to_string()).collect();
        let cands = candidates(Class::Opamp, &pins, None);
        assert_eq!(cands[0], vec!["inp", "inn", "vp", "vn", "out"]);
        assert_eq!(name_role("V-", Class::Opamp), Some("vn"));
        assert_eq!(pinmap_for(&["inp", "inn", "vp", "vn", "out"], &["inp", "inn", "out", "vp", "vn"]), Some(vec![0, 1, 4, 2, 3]));
    }
}

/// Live-view fit of a discrete part modelled as a subcircuit (quick_model from the bench
/// measurements), checked by running our engine on the same benches.
pub fn fit_discrete(class: Class, kind: &str, m: &BTreeMap<String, f64>, _benches: &[Bench], perm: &[Option<usize>]) -> Option<Fit> {
    let mut f = Map::new();
    let (qkind, keys): (&str, Vec<(&str, f64)>) = match class {
        Class::Diode => {
            f.insert("vf".into(), json!(*m.get("vf_10m")?));
            f.insert("if".into(), json!(0.01));
            if let Some(v2) = m.get("vf_100m") {
                f.insert("vf2".into(), json!(v2));
                f.insert("if2".into(), json!(0.1));
            }
            if let Some(b) = m.get("vbr_1m") {
                f.insert("vbr".into(), json!(b));
                f.insert("ibr".into(), json!(1e-3));
            }
            (if kind == "schottky" { "schottky" } else if kind == "led" { "led" } else { "diode" }, vec![("vf_10m", 0.05), ("vf_100m", 0.05), ("vbr_1m", 0.5)])
        }
        Class::Mos { pch, .. } => {
            f.insert("vth".into(), json!(m.get("vth_250u")?.abs()));
            f.insert("rds_on".into(), json!(*m.get("rds_on")?));
            f.insert("vgs".into(), json!(10.0));
            f.insert("id_max".into(), json!(10.0));
            (if pch { "pmos" } else { "nmos" }, vec![("vth_250u", 0.1), ("rds_on", 1e-3)])
        }
        Class::Bjt { pnp } => {
            f.insert("hfe".into(), json!(*m.get("hfe_1m").or(m.get("hfe_10m"))?));
            f.insert("ic".into(), json!(1e-3));
            f.insert("vce".into(), json!(2.0));
            if let Some(v) = m.get("vbe_1m") {
                f.insert("vbe".into(), json!(v));
                f.insert("vbe_ic".into(), json!(1e-3));
            }
            if let Some(v) = m.get("vaf_est") {
                if *v > 1.0 && *v < 1000.0 {
                    f.insert("vaf".into(), json!(v));
                }
            }
            (if pnp { "pnp" } else { "npn" }, vec![("hfe_1m", 1.0), ("vbe_1m", 0.05), ("ic_ib100u_5v", 1e-4)])
        }
        Class::Jfet { pch } => {
            let off = *m.get("vgs_off")?;
            f.insert("vgs_off".into(), json!(off));
            f.insert("idss".into(), json!(*m.get("idss")?));
            if pch {
                f.insert("polarity".into(), json!("p"));
            }
            ("jfet", vec![("idss", 1e-6), ("vgs_off", 0.1)])
        }
        _ => return None,
    };
    let (ty, variant, params) = qm(qkind, f)?;
    let bv = params.get("bv").copied();
    let benches: Vec<Bench> = crate::bench::discrete(class, bv.or(m.get("vbr_1m").copied())).into_iter().map(|mut b| {
        b.reltol = 1e-4;
        b
    }).collect();
    let pins = crate::bench::engine_pins(class);
    let var = variant.as_deref().filter(|v| *v != "4pin" && *v != "enh");
    let ours = engine_measures(&benches, &ty, var, &params, &pins, &|p| crate::validate::discrete_measures(class, p)).unwrap_or_default();
    let ncls = pins.len();
    let pinmap: Vec<usize> = (0..ncls).map(|k| perm.iter().position(|p| *p == Some(k))).collect::<Option<Vec<usize>>>()?;
    Some(finish_fit(&ty, variant, params, pinmap, BTreeMap::new(), m, &ours, &keys))
}

/// Largest relative measurement error of an engine part (type / params) on the discrete benches,
/// over the same keys `fit_discrete` uses. None when the engine cannot run the bench.
pub fn discrete_error(class: Class, m: &BTreeMap<String, f64>, ty: &str, variant: Option<&str>, params: &BTreeMap<String, f64>) -> Option<f64> {
    let keys: &[(&str, f64)] = match class {
        Class::Diode => &[("vf_10m", 0.05), ("vf_100m", 0.05), ("vbr_1m", 0.5)],
        Class::Mos { .. } => &[("vth_250u", 0.1), ("vth_10u", 0.1), ("rds_on", 1e-3)],
        Class::Bjt { .. } => &[("hfe_1m", 1.0), ("vbe_1m", 0.05), ("ic_ib100u_5v", 1e-4)],
        Class::Jfet { .. } => &[("idss", 1e-6), ("vgs_off", 0.1)],
        _ => return None,
    };
    let benches: Vec<Bench> = crate::bench::discrete(class, params.get("bv").copied().or(m.get("vbr_1m").copied())).into_iter().map(|mut b| {
        b.reltol = 1e-4;
        b
    }).collect();
    let pins = crate::bench::engine_pins(class);
    let ours = engine_measures(&benches, ty, variant, params, &pins, &|p| crate::validate::discrete_measures(class, p)).ok()?;
    let mut worst: f64 = 0.0;
    let mut any = false;
    for (k, fl) in keys {
        if let (Some(a), Some(b)) = (ours.get(*k), m.get(*k)) {
            worst = worst.max(rel_err(*a, *b, *fl));
            any = true;
        }
    }
    if any {
        Some(worst)
    } else {
        None
    }
}
