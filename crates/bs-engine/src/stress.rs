//! Overstress warnings: a part that runs over a rating, and a diode straight across a voltage source. They are computed
//! from a finished solution (an operating point, or a recorded transient), never during one, so no result changes.
//!
//! A rating is a note on the part (`prated`, `vwork`, `iwork`, `ifmax`, `vrmax`, `vmax`, `imax`, `pmax`, the same fields
//! `ui/src/editor/rating.ts` writes). A part without a rating is never warned about, except for the one case that needs
//! none: a diode or LED across an ideal source with a forward current no diode of any size carries.
//!
//! Power is compared as its average over a window of 1 % of the run (a spike shorter than that is heat the part's mass
//! absorbs), voltage and current as their peaks.

use crate::analysis::current_names;
use crate::circuit::Circuit;
use crate::diag::{codes, eng, Diag};
use crate::types::{OpResult, Waves};
use serde_json::Value;

/// Forward current (A) through a diode, and through an LED, sitting straight across an ideal source that counts as the part
/// being destroyed or the source collapsing: far above anything such a part is rated for in steady state (a 5 V source
/// across an LED reads 1.5 A here, across a diode millions of amperes).
pub const ACROSS_SOURCE_A: f64 = 5.0;
pub const ACROSS_SOURCE_LED_A: f64 = 1.0;

/// Reverse voltage a polarised capacitor takes (V), as `rating.ts` REVERSE_MARGIN.
const REVERSE_MARGIN: f64 = 0.5;
const EPS: f64 = 1e-9;

/// A node voltage (V) or a part current (A) past these is no circuit anyone builds: it only comes out of a loop with no
/// resistance in it (a source across two diodes, a 1 nOhm short), where the solver returns whatever its last step gave.
pub const UNPHYSICAL_V: f64 = 1e6;
pub const UNPHYSICAL_I: f64 = 1e6;

/// The warning for the largest voltage and current found, or none (`worst_v` / `worst_i`: the size, the net or part, the time).
fn unphysical(c: &Circuit, worst_v: Option<(f64, usize, Option<f64>)>, worst_i: Option<(f64, usize, Option<f64>)>) -> Option<Diag> {
    let v = worst_v.filter(|w| w.0 > UNPHYSICAL_V);
    let i = worst_i.filter(|w| w.0 > UNPHYSICAL_I);
    if v.is_none() && i.is_none() {
        return None;
    }
    let mut what = vec![];
    let mut parts = vec![];
    if let Some((x, net, _)) = v {
        what.push(format!("the voltage on {} reaches {}", c.nets.get(net).map(|n| n.name.as_str()).unwrap_or("a net"), eng(x, "V")));
    }
    if let Some((x, pi, _)) = i {
        let id = c.parts.get(pi).map(|p| p.id.clone()).unwrap_or_default();
        what.push(format!("the current in {id} reaches {}", eng(x, "A")));
        parts.push(id);
    }
    let mut d = Diag::warning(
        codes::W_UNPHYSICAL,
        format!("The result is not physical: {}. This happens when a loop has no resistance in it (a voltage source across diodes only, or a near-zero ohm short), so nothing limits the current.", what.join(" and ")),
        "Put the resistance a real source and wire have into the loop (a series resistor), or remove the short, and run again.",
    )
    .with_parts(parts);
    d.time = v.and_then(|w| w.2).or(i.and_then(|w| w.2));
    Some(d)
}

pub fn rating(c: &Circuit, i: usize, key: &str) -> Option<f64> {
    let fp = c.file.parts.get(i).filter(|fp| fp.id == c.parts[i].id)?;
    // (never `p`: a level-2 MOSFET has a vmax of its own there, a Darlington array an imax)
    let v = fp.extra.get(key)?;
    let x = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => crate::params::parse_value(s)?,
        _ => return None,
    };
    (x.is_finite() && x > 0.0).then_some(x)
}

#[derive(Clone, Copy, PartialEq)]
enum Sense {
    Abs,
    Pos,
    Neg,
}

struct Limit {
    key: &'static str,
    /// 0 volts across the first and last pin, 1 current into the first pin, 2 power
    fig: u8,
    sense: Sense,
}

fn limits(kind: &str, variant: Option<&str>) -> Vec<Limit> {
    let l = |key, fig, sense| Limit { key, fig, sense };
    match kind {
        "res" | "pot" => vec![l("prated", 2, Sense::Abs)],
        "ind" => vec![l("iwork", 1, Sense::Abs)],
        "diode" => match variant {
            Some("zener") => vec![l("prated", 2, Sense::Abs), l("ifmax", 1, Sense::Pos)],
            Some("tvs") | Some("varactor") => vec![],
            _ => vec![l("ifmax", 1, Sense::Pos), l("vrmax", 0, Sense::Neg)],
        },
        "led" => vec![l("ifmax", 1, Sense::Pos)],
        "cap" => vec![l("vwork", 0, Sense::Abs)],
        "npn" | "pnp" | "nmos" | "pmos" | "njf" | "pjf" | "igbt" => vec![l("vmax", 0, Sense::Abs), l("imax", 1, Sense::Abs), l("pmax", 2, Sense::Abs)],
        _ => vec![],
    }
}

fn polarised(variant: Option<&str>) -> bool {
    matches!(variant, Some("polarized") | Some("tantalum") | Some("polymer") | Some("supercap"))
}

struct Sampler<'a> {
    c: &'a Circuit,
    n: usize,
    t: Vec<f64>,
    volt: Box<dyn Fn(usize, usize) -> f64 + 'a>,
    cur: Box<dyn Fn(usize, usize, usize) -> f64 + 'a>,
}

/// (V across first and last pin, I into the first pin, power taken in) of part `pi` at sample `j`.
fn figures(s: &Sampler, pi: usize, j: usize) -> Option<(f64, f64, f64)> {
    let p = &s.c.parts[pi];
    let np = p.nets.len();
    if np < 2 {
        return None;
    }
    let v = (s.volt)(p.nets[0], j) - (s.volt)(p.nets[np - 1], j);
    let i = (s.cur)(pi, 0, j);
    let pw = if np == 2 { v * i } else { (0..np).map(|k| (s.cur)(pi, k, j) * (s.volt)(p.nets[k], j)).sum() };
    (v.is_finite() && i.is_finite() && pw.is_finite()).then_some((v, i, pw))
}

fn run(s: &Sampler) -> Vec<Diag> {
    let c = s.c;
    let mut out: Vec<Diag> = Vec::new();
    let span = if s.n > 1 { s.t[s.n - 1] - s.t[0] } else { 0.0 };
    let win = span * 0.01;
    for (pi, p) in c.parts.iter().enumerate() {
        let lim = limits(&p.kind, p.variant.as_deref());
        let across = matches!(p.kind.as_str(), "diode" | "led");
        let rev_cap = p.kind == "cap" && polarised(p.variant.as_deref());
        let have: Vec<(&Limit, f64)> = lim.iter().filter_map(|l| rating(c, pi, l.key).map(|r| (l, r))).collect();
        if have.is_empty() && !across {
            continue;
        }
        let mut fig: Vec<(f64, f64, f64)> = Vec::with_capacity(s.n);
        for j in 0..s.n {
            match figures(s, pi, j) {
                Some(f) => fig.push(f),
                None => break,
            }
        }
        if fig.len() != s.n || s.n == 0 {
            continue;
        }
        // peaks of V and I as [abs, positive, negative], and the time of each voltage peak
        let (mut pv, mut pi_, mut tv) = ([0.0f64; 3], [0.0f64; 3], [None; 3]);
        let mut cum = Vec::with_capacity(s.n);
        let mut acc = 0.0;
        for (j, &(v, i, pw)) in fig.iter().enumerate() {
            if j > 0 {
                acc += 0.5 * (fig[j - 1].2.abs() + pw.abs()) * (s.t[j] - s.t[j - 1]);
            }
            cum.push(acc);
            for m in 0..3 {
                let (av, ai) = ([v.abs(), v, -v][m], [i.abs(), i, -i][m]);
                if av > pv[m] {
                    pv[m] = av;
                    tv[m] = Some(s.t[j]);
                }
                if ai > pi_[m] {
                    pi_[m] = ai;
                }
            }
        }
        let mut pp = 0.0f64;
        if span > 0.0 && win > 0.0 {
            let mut j0 = 0;
            for j in 0..s.n {
                while s.t[j] - s.t[j0] > win {
                    j0 += 1;
                }
                let dt = s.t[j] - s.t[j0];
                if dt >= 0.5 * win {
                    pp = pp.max((cum[j] - cum[j0]) / dt);
                }
            }
        } else {
            pp = fig.iter().fold(0.0f64, |m, f| m.max(f.2.abs()));
        }
        let pin_at: Vec<[i32; 2]> = p.pins.first().copied().into_iter().collect();
        let mk = |code: &str, msg: String, fix: String| Diag::warning(code, msg, fix).with_parts([p.id.clone()]).with_at(pin_at.clone());
        let mut done: Vec<&str> = vec![];
        for (l, r) in &have {
            let m = match l.sense {
                Sense::Abs => 0,
                Sense::Pos => 1,
                Sense::Neg => 2,
            };
            let (val, code, what, fix) = match l.fig {
                2 => (
                    pp,
                    codes::W_OVER_POWER,
                    format!("{} dissipates {}, over its {} power rating", p.id, eng(pp, "W"), eng(*r, "W")),
                    format!("Use a part rated for more than {} or lower the voltage or current of {}.", eng(pp, "W"), p.id),
                ),
                0 => (
                    pv[m],
                    codes::W_OVER_VOLTAGE,
                    format!(
                        "{} sees {}{}, over its {} {}",
                        p.id,
                        eng(pv[m], "V"),
                        if l.sense == Sense::Neg { " in reverse" } else { "" },
                        eng(*r, "V"),
                        if l.key == "vrmax" { "reverse voltage rating" } else { "voltage rating" }
                    ),
                    format!("Use a part rated above {} or lower the voltage across {}.", eng(pv[m], "V"), p.id),
                ),
                _ => (
                    pi_[m],
                    codes::W_OVER_CURRENT,
                    format!("{} carries {}, over its {} current rating", p.id, eng(pi_[m], "A"), eng(*r, "A")),
                    format!("Use a part rated above {} or add a series resistance to limit the current of {}.", eng(pi_[m], "A"), p.id),
                ),
            };
            if val > r * (1.0 + EPS) && !done.contains(&code) {
                done.push(code);
                let mut d = mk(code, format!("{what}."), fix);
                if l.fig == 0 {
                    d.time = tv[m];
                }
                out.push(d);
            }
        }
        // a polarised capacitor that has a voltage rating, driven backwards
        if rev_cap && rating(c, pi, "vwork").is_some() && pv[2] > REVERSE_MARGIN * (1.0 + EPS) && !done.contains(&codes::W_OVER_VOLTAGE) {
            let mut d = mk(
                codes::W_OVER_VOLTAGE,
                format!("{} is reverse-biased by {}, over the {} a polarised part takes.", p.id, eng(pv[2], "V"), eng(REVERSE_MARGIN, "V")),
                format!("Turn {} around or use a non-polarised capacitor.", p.id),
            );
            d.time = tv[2];
            out.push(d);
        }
        // a diode or LED straight across an ideal source
        if across && p.nets.len() == 2 && pi_[1] > if p.kind == "led" { ACROSS_SOURCE_LED_A } else { ACROSS_SOURCE_A } {
            let (a, b) = (p.nets[0], p.nets[1]);
            let src = c.parts.iter().find(|q| matches!(q.kind.as_str(), "vdc" | "battery") && q.nets.len() >= 2 && a != b && ((q.nets[0] == a && q.nets[1] == b) || (q.nets[0] == b && q.nets[1] == a)));
            if let Some(q) = src {
                out.push(
                    mk(
                        codes::W_DIODE_ACROSS_SOURCE,
                        if pi_[1] >= 1e6 {
                            format!("{} sits straight across {}: nothing limits its forward current, so the model lets it grow past {}.", p.id, q.id, eng(1e6, "A"))
                        } else {
                            format!("{} sits straight across {}: nothing limits its forward current, which reaches {}.", p.id, q.id, eng(pi_[1], "A"))
                        },
                        format!("Put a resistor in series with {}, or move it so it does not touch both pins of {}.", p.id, q.id),
                    )
                    .with_parts([q.id.clone()]),
                );
            }
        }
    }
    out
}

/// Warnings for an operating point.
pub fn check_op(c: &Circuit, r: &OpResult) -> Vec<Diag> {
    let s = Sampler {
        c,
        n: 1,
        t: vec![0.0],
        volt: Box::new(|n, _| if n == 0 { 0.0 } else { r.node_v.get(n).copied().unwrap_or(f64::NAN) }),
        cur: Box::new(|p, k, _| r.pin_i.get(p).and_then(|v| v.get(k)).copied().unwrap_or(f64::NAN)),
    };
    let mut out = run(&s);
    let wv = r.node_v.iter().enumerate().filter(|(_, v)| v.is_finite()).map(|(n, v)| (v.abs(), n, None)).fold(None, |m: Option<(f64, usize, Option<f64>)>, x| if m.is_none_or(|y| x.0 > y.0) { Some(x) } else { m });
    let wi = r.pin_i.iter().enumerate().flat_map(|(p, v)| v.iter().filter(|x| x.is_finite()).map(move |x| (x.abs(), p, None))).fold(None, |m: Option<(f64, usize, Option<f64>)>, x| if m.is_none_or(|y| x.0 > y.0) { Some(x) } else { m });
    out.extend(unphysical(c, wv, wi));
    out
}

/// One rated quantity of a part at the operating point (for the report): the figure, the rating, both in `unit`.
#[derive(Clone, Debug, PartialEq)]
pub struct RatingLine {
    pub part: String,
    pub what: &'static str,
    pub value: f64,
    pub rating: f64,
    pub unit: &'static str,
}

fn what_of(key: &str) -> &'static str {
    match key {
        "prated" => "power",
        "pmax" => "power",
        "vwork" => "working voltage",
        "vmax" => "maximum voltage",
        "vrmax" => "reverse voltage",
        "iwork" => "rated current",
        "ifmax" => "forward current",
        "imax" => "maximum current",
        _ => "rating",
    }
}

/// Every rating a part has, with its figure at the operating point: the same figures and signs the warnings use, so a
/// margin of zero or less here is exactly a warning there (power at the operating point is the steady value).
pub fn rating_lines_op(c: &Circuit, r: &OpResult) -> Vec<RatingLine> {
    let s = Sampler {
        c,
        n: 1,
        t: vec![0.0],
        volt: Box::new(|n, _| if n == 0 { 0.0 } else { r.node_v.get(n).copied().unwrap_or(f64::NAN) }),
        cur: Box::new(|p, k, _| r.pin_i.get(p).and_then(|v| v.get(k)).copied().unwrap_or(f64::NAN)),
    };
    let mut out = vec![];
    for (pi, p) in c.parts.iter().enumerate() {
        for l in limits(&p.kind, p.variant.as_deref()) {
            let Some(rt) = rating(c, pi, l.key) else { continue };
            let Some((v, i, pw)) = figures(&s, pi, 0) else { continue };
            let sign = |x: f64| match l.sense {
                Sense::Abs => x.abs(),
                Sense::Pos => x,
                Sense::Neg => -x,
            };
            let (value, unit) = match l.fig {
                0 => (sign(v), "V"),
                1 => (sign(i), "A"),
                _ => (pw.abs(), "W"),
            };
            out.push(RatingLine { part: p.id.clone(), what: what_of(l.key), value, rating: rt, unit });
        }
    }
    out
}

/// Peak figures of one part over a recorded run: voltage peaks and current peaks as [abs, positive, negative], and the
/// largest power averaged over a window of 1 % of the run (the same figures `run` judges).
fn peaks(s: &Sampler, pi: usize) -> Option<([f64; 3], [f64; 3], f64)> {
    let mut fig: Vec<(f64, f64, f64)> = Vec::with_capacity(s.n);
    for j in 0..s.n {
        fig.push(figures(s, pi, j)?);
    }
    if s.n == 0 {
        return None;
    }
    let span = if s.n > 1 { s.t[s.n - 1] - s.t[0] } else { 0.0 };
    let win = span * 0.01;
    let (mut pv, mut pi_) = ([0.0f64; 3], [0.0f64; 3]);
    let mut cum = Vec::with_capacity(s.n);
    let mut acc = 0.0;
    for (j, &(v, i, pw)) in fig.iter().enumerate() {
        if j > 0 {
            acc += 0.5 * (fig[j - 1].2.abs() + pw.abs()) * (s.t[j] - s.t[j - 1]);
        }
        cum.push(acc);
        for m in 0..3 {
            pv[m] = pv[m].max([v.abs(), v, -v][m]);
            pi_[m] = pi_[m].max([i.abs(), i, -i][m]);
        }
    }
    let mut pp = 0.0f64;
    if span > 0.0 && win > 0.0 {
        let mut j0 = 0;
        for j in 0..s.n {
            while s.t[j] - s.t[j0] > win {
                j0 += 1;
            }
            let dt = s.t[j] - s.t[j0];
            if dt >= 0.5 * win {
                pp = pp.max((cum[j] - cum[j0]) / dt);
            }
        }
    } else {
        pp = fig.iter().fold(0.0f64, |m, f| m.max(f.2.abs()));
    }
    Some((pv, pi_, pp))
}

/// Every rating a part has with its worst figure over a recorded transient (the report's second column next to
/// `rating_lines_op`). A part whose currents were not recorded is left out.
pub fn rating_lines_waves(c: &Circuit, w: &Waves) -> Vec<RatingLine> {
    let n = w.t.len();
    if n == 0 {
        return vec![];
    }
    let nn = c.nets.len();
    let mut idx = std::collections::HashMap::new();
    for (k, (pi, pin, _)) in current_names(c).iter().enumerate() {
        idx.insert((*pi, *pin), nn - 1 + k);
    }
    let get = move |i: usize, j: usize| w.series.get(i).and_then(|s| s.values.get(j)).copied().unwrap_or(f64::NAN);
    let s = Sampler {
        c,
        n,
        t: w.t.clone(),
        volt: Box::new(move |net, j| if net == 0 { 0.0 } else { get(net - 1, j) }),
        cur: Box::new(move |p, k, j| {
            if c.parts[p].pins.len() == 2 && k == 1 {
                return idx.get(&(p, 0)).map(|&i| -get(i, j)).unwrap_or(f64::NAN);
            }
            idx.get(&(p, k)).map(|&i| get(i, j)).unwrap_or(f64::NAN)
        }),
    };
    let mut out = vec![];
    for (pi, p) in c.parts.iter().enumerate() {
        let have: Vec<(Limit, f64)> = limits(&p.kind, p.variant.as_deref()).into_iter().filter_map(|l| rating(c, pi, l.key).map(|r| (l, r))).collect();
        if have.is_empty() {
            continue;
        }
        let Some((pv, pi_, pp)) = peaks(&s, pi) else { continue };
        for (l, rt) in have {
            let m = match l.sense {
                Sense::Abs => 0,
                Sense::Pos => 1,
                Sense::Neg => 2,
            };
            let (value, unit) = match l.fig {
                0 => (pv[m], "V"),
                1 => (pi_[m], "A"),
                _ => (pp, "W"),
            };
            out.push(RatingLine { part: p.id.clone(), what: what_of(l.key), value, rating: rt, unit });
        }
    }
    out
}

/// Warnings for a recorded transient (series a keep mask left out make the part skipped).
pub fn check_waves(c: &Circuit, w: &Waves) -> Vec<Diag> {
    let n = w.t.len();
    if n == 0 {
        return vec![];
    }
    let nn = c.nets.len();
    let mut idx = std::collections::HashMap::new();
    for (k, (pi, pin, _)) in current_names(c).iter().enumerate() {
        idx.insert((*pi, *pin), nn - 1 + k);
    }
    let get = move |i: usize, j: usize| w.series.get(i).and_then(|s| s.values.get(j)).copied().unwrap_or(f64::NAN);
    let s = Sampler {
        c,
        n,
        t: w.t.clone(),
        volt: Box::new(move |net, j| if net == 0 { 0.0 } else { get(net - 1, j) }),
        cur: Box::new(move |p, k, j| {
            // a two-pin part has one current series (into pin 0): the other pin takes the negative
            if c.parts[p].pins.len() == 2 && k == 1 {
                return idx.get(&(p, 0)).map(|&i| -get(i, j)).unwrap_or(f64::NAN);
            }
            idx.get(&(p, k)).map(|&i| get(i, j)).unwrap_or(f64::NAN)
        }),
    };
    let mut out = run(&s);
    // the largest voltage and current of the whole run, with the first time each passes its limit
    let (mut wv, mut wi): (Option<(f64, usize, Option<f64>)>, Option<(f64, usize, Option<f64>)>) = (None, None);
    let cur_of: std::collections::HashMap<usize, usize> = current_names(c).iter().enumerate().map(|(k, (pi, _, _))| (nn - 1 + k, *pi)).collect();
    for (si, ser) in w.series.iter().enumerate() {
        let (lim, is_v) = if si + 1 < nn { (UNPHYSICAL_V, true) } else { (UNPHYSICAL_I, false) };
        let Some((j, m)) = ser.values.iter().enumerate().filter(|(_, v)| v.is_finite()).map(|(j, v)| (j, v.abs())).fold(None, |a: Option<(usize, f64)>, x| if a.is_none_or(|b| x.1 > b.1) { Some(x) } else { a }) else { continue };
        let who = if is_v { si + 1 } else { match cur_of.get(&si) { Some(&p) => p, None => continue } };
        let slot = if is_v { &mut wv } else { &mut wi };
        if m > lim && slot.is_none_or(|b| m > b.0) {
            let first = ser.values.iter().position(|v| v.is_finite() && v.abs() > lim).unwrap_or(j);
            *slot = Some((m, who, w.t.get(first).copied()));
        }
    }
    out.extend(unphysical(c, wv, wi));
    // a part's readout (a physical quantity, @M1[rpm]) that is not a finite number: said, never left silently in the
    // result (a parameter near 1e308 or 1e-308, as a gear ratio of 1e-308, overflows the quantity it scales)
    for ser in &w.series {
        let Some((id, key)) = crate::readouts::parse(&ser.name) else { continue };
        let Some(k) = ser.values.iter().position(|v| !v.is_finite()) else { continue };
        let t = w.t.get(k).copied().unwrap_or(0.0);
        out.push(
            Diag::warning(
                codes::W_UNPHYSICAL,
                format!("{id}'s {key} ({}) is not a finite number from t = {}: a parameter of {id} is near 1e308 or 1e-308.", ser.name, eng(t, "s")),
                format!("Check the parameters of {id}."),
            )
            .with_parts([id.to_string()])
            .at_time(t),
        );
    }
    out
}
