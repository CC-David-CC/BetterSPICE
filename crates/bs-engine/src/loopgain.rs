//! Loop gain and stability margins of a feedback loop (Tian / Middlebrook double injection): the loop gain T(f), its
//! phase, the crossover frequency, the phase margin and the gain margin.
//!
//! The loop is broken at one point by a series voltage source (one the circuit already has, such as a 0 V `VINJ`, or
//! one added at a pin or a wire). At each frequency two small-signal solves share one factorisation:
//!
//! * voltage injection: 1 V across the break source (v+ - v- = 1), giving v+ ;
//! * current injection: the break source shorted, 1 A into its + node, giving the source's branch current i_b.
//!
//! With + on the side the loop's signal enters (the "forward" side) Middlebrook's voltage and current loop gains are
//! Tv = -v-/v+ and Ti = i_b / (1 - i_b), and the loop gain of the double-injection method (Middlebrook 1975, Tian et al.
//! 2001), 1 / (1 + T) = 1 / (1 + Tv) + 1 / (1 + Ti), becomes
//!
//! ```text
//!     1 / (1 + T) = v+ + 1 - i_b
//! ```
//!
//! exact for bilateral loops (a feedback network that loads the amplifier, an amplifier with finite input impedance)
//! and independent of the impedances at the break. Seen the other way round (+ on the return side) the same two solves
//! give 1 / (1 + T') = 2 - 1 / (1 + T); the analysis takes the orientation in which the loop has gain (the reversed one
//! sits near T' = -1/2 wherever |T| is large), so the user need not know which way the source points.
//!
//! The crossover (|T| = 1) and the phase crossover (T real and negative) are found between sweep points by bisection
//! with further solves, so they do not depend on the points per decade.

use crate::math::CrMath as _;
use crate::analysis::SimOptions;
use crate::circuit::{Circuit, PartDef};
use crate::diag::{codes, Diag};
use crate::engine::Engine;
use crate::matrix::Lu;
use crate::num::C64;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Part types that can serve as the break source: two-pin ideal voltage sources (in series with the loop).
const VSRC: &[&str] = &["vdc", "vsin", "vpulse", "vpwl", "vfunc", "vsquare"];

/// The loop broken at one point: the circuit with the break source in it.
#[derive(Clone, Debug)]
pub struct BreakPoint {
    pub circuit: Circuit,
    /// Id of the series voltage source at the break: the circuit's own, or one added (`VLOOP`).
    pub source: String,
    /// The source was added for the analysis (at a pin or a wire).
    pub added: bool,
    /// In words: "the source VINJ", "U1 pin in- (off net FB)", "the wire from 8,39 to 8,43".
    pub desc: String,
}

fn bad(msg: String, fix: &str) -> Vec<Diag> {
    vec![Diag::error(codes::E_PARAM, msg, fix.to_string())]
}

const FIX_AT: &str = "Name a 0 V voltage source in series with the loop (for example VINJ), a pin (U1.in- or R2.1), a net that joins two pins, or a wire (wire:x,y).";

/// Where a point lies on an axis-aligned or diagonal wire segment (end points included).
fn on_wire(w: &[i32; 4], p: [i32; 2]) -> bool {
    let (x1, y1, x2, y2) = (w[0] as i64, w[1] as i64, w[2] as i64, w[3] as i64);
    let (px, py) = (p[0] as i64, p[1] as i64);
    let cross = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
    cross == 0 && px >= x1.min(x2) && px <= x1.max(x2) && py >= y1.min(y2) && py <= y1.max(y2)
}

fn unique_id(c: &Circuit, base: &str) -> String {
    let taken = |s: &str| c.parts.iter().any(|p| p.id.eq_ignore_ascii_case(s)) || c.file.parts.iter().any(|p| p.id.eq_ignore_ascii_case(s));
    if !taken(base) {
        return base.to_string();
    }
    (2..).map(|k| format!("{base}{k}")).find(|s| !taken(s)).unwrap_or_else(|| base.to_string())
}

fn vsource(id: &str, plus: [i32; 2], minus: [i32; 2]) -> PartDef {
    let mut p = Map::new();
    p.insert("v".into(), Value::from(0.0));
    PartDef { id: id.to_string(), kind: "vdc".into(), variant: None, pins: vec![plus, minus], p, extra: Map::new() }
}

/// Netlist the edited file and check the break source really splits a net in two.
fn finish_break(c: &Circuit, file: crate::circuit::BscFile, id: &str, desc: String, what: &str) -> Result<BreakPoint, Vec<Diag>> {
    let c2 = crate::from_file(file)?;
    let si = c2.part_index(id).ok_or_else(|| bad(format!("The break source for {what} could not be placed."), FIX_AT))?;
    let (np, nm) = (c2.parts[si].nets[0], c2.parts[si].nets[1]);
    if np == nm {
        return Err(bad(
            format!("Breaking {what} does not open the loop: the two sides stay joined (another wire or a label of the same name connects them)."),
            "Break the loop where its signal has only one path, for example at an amplifier input pin (U1.in-).",
        ));
    }
    for n in [np, nm] {
        if c2.nets[n].pins.len() < 2 {
            return Err(bad(format!("Breaking {what} leaves one side with nothing connected."), "Pick a wire between two parts of the loop, or a pin."));
        }
    }
    let _ = c;
    Ok(BreakPoint { circuit: c2, source: id.to_string(), added: true, desc })
}

/// Pin index of `part` by its name ("in-", "b", case-insensitive) or its number from 1.
fn pin_of(p: &crate::circuit::Part, name: &str) -> Option<usize> {
    let n = name.trim();
    let byname = (0..p.pins.len()).find(|&k| crate::params::pin_name_of(p, k).eq_ignore_ascii_case(n));
    byname.or_else(|| n.parse::<usize>().ok().filter(|&k| k >= 1 && k <= p.pins.len()).map(|k| k - 1))
}

/// Break the loop at pin `k` of part `pi`: the pin moves to a point of its own and a 0 V source joins it to its net.
fn break_at_pin(c: &Circuit, pi: usize, k: usize) -> Result<BreakPoint, Vec<Diag>> {
    let part = &c.parts[pi];
    let what = format!("{} pin {}", part.id, crate::params::pin_name_of(part, k));
    let Some(fi) = c.file.parts.iter().position(|p| p.id == part.id) else {
        return Err(bad(format!("{} is inside a sheet: the loop can only be broken on the top sheet.", part.id), FIX_AT));
    };
    if c.file.parts[fi].pins.get(k) != Some(&part.pins[k]) {
        return Err(bad(format!("{what} could not be found in the file."), FIX_AT));
    }
    let net = part.nets[k];
    if net == 0 {
        return Err(bad(format!("{what} is on ground: a loop is not broken at ground."), FIX_AT));
    }
    let q = part.pins[k];
    // a free point far from the drawing
    let mut fresh = [-10_000_000, -10_000_000 - k as i32];
    while c.net_at(fresh).is_some() {
        fresh[0] -= 1;
    }
    let id = unique_id(c, "VLOOP");
    let mut file = c.file.clone();
    file.parts[fi].pins[k] = fresh;
    file.parts.push(vsource(&id, fresh, q));
    let desc = format!("{what} (off net {})", c.net_name(net));
    finish_break(c, file, &id, desc, &what)
}

/// Place the break named by `at`: a voltage source id, `PART.PIN`, a net joining exactly two pins, or `wire:x,y`
/// (the wire through that grid point) / `wire:x1,y1,x2,y2`.
pub fn place_break(c: &Circuit, at: &str) -> Result<BreakPoint, Vec<Diag>> {
    let s = at.trim();
    if s.is_empty() {
        return Err(bad("The loop-gain analysis needs a break point in the loop.".into(), FIX_AT));
    }
    // a wire
    let low = s.to_ascii_lowercase();
    if let Some(rest) = low.strip_prefix("wire:").or_else(|| low.strip_prefix("wire ")) {
        let nums: Vec<i32> = rest.split(|ch: char| ch == ',' || ch.is_whitespace()).filter(|x| !x.is_empty()).filter_map(|x| x.parse().ok()).collect();
        let wi = match nums.len() {
            2 => {
                let p = [nums[0], nums[1]];
                let hits: Vec<usize> = (0..c.file.wires.len()).filter(|&i| on_wire(&c.file.wires[i], p)).collect();
                match hits.len() {
                    0 => return Err(bad(format!("There is no wire through {},{} on the top sheet.", p[0], p[1]), FIX_AT)),
                    1 => hits[0],
                    _ => return Err(bad(format!("{},{} is a junction of {} wires.", p[0], p[1], hits.len()), "Pick a point in the middle of one wire.")),
                }
            }
            4 => {
                let w = [nums[0], nums[1], nums[2], nums[3]];
                let r = [w[2], w[3], w[0], w[1]];
                c.file.wires.iter().position(|x| *x == w || *x == r).ok_or_else(|| bad(format!("There is no wire from {},{} to {},{}.", w[0], w[1], w[2], w[3]), FIX_AT))?
            }
            _ => return Err(bad(format!("Cannot read the wire `{s}`."), "Write wire:x,y (a point on the wire) or wire:x1,y1,x2,y2.")),
        };
        let w = c.file.wires[wi];
        let id = unique_id(c, "VLOOP");
        let mut file = c.file.clone();
        file.wires.remove(wi);
        file.parts.push(vsource(&id, [w[0], w[1]], [w[2], w[3]]));
        let net = c.net_at([w[0], w[1]]).map(|n| format!(" on net {}", c.net_name(n))).unwrap_or_default();
        let what = format!("the wire from {},{} to {},{}{net}", w[0], w[1], w[2], w[3]);
        return finish_break(c, file, &id, what.clone(), &what);
    }
    let find = |id: &str| c.part_index(id).or_else(|| c.parts.iter().position(|p| p.id.eq_ignore_ascii_case(id)));
    // a voltage source of the circuit
    if let Some(pi) = find(s) {
        let p = &c.parts[pi];
        if VSRC.contains(&p.kind.as_str()) && p.nets.len() == 2 {
            if p.nets[0] == p.nets[1] {
                return Err(bad(format!("{} is shorted: both its pins are on one net.", p.id), FIX_AT));
            }
            return Ok(BreakPoint { circuit: c.clone(), source: p.id.clone(), added: false, desc: format!("the source {}", p.id) });
        }
        if p.pins.len() == 2 {
            return Err(bad(
                format!("{} is a {}, not a voltage source in series with the loop.", p.id, p.kind),
                "Name one of its pins to break the loop there, for example R2.1, or a 0 V voltage source.",
            ));
        }
        return Err(bad(format!("{} is a {}: name the pin where the loop is broken, for example {}.{}.", p.id, p.kind, p.id, crate::params::pin_name_of(p, 1)), FIX_AT));
    }
    // PART.PIN
    if let Some((pid, pin)) = s.rsplit_once('.') {
        if let Some(pi) = find(pid) {
            let Some(k) = pin_of(&c.parts[pi], pin) else {
                let names: Vec<String> = (0..c.parts[pi].pins.len()).map(|k| crate::params::pin_name_of(&c.parts[pi], k)).collect();
                return Err(bad(format!("{} has no pin {pin}. Its pins are {}.", c.parts[pi].id, names.join(", ")), FIX_AT));
            };
            return break_at_pin(c, pi, k);
        }
    }
    // a net with exactly two pins: break at the pin of the part with more pins (an amplifier input), else the second
    if let Some(n) = crate::noise::net_index(c, s) {
        let pins = &c.nets[n].pins;
        if n == 0 {
            return Err(bad("A loop is not broken at ground.".into(), FIX_AT));
        }
        if pins.len() != 2 {
            let list: Vec<String> = pins.iter().take(6).map(|r| format!("{}.{}", c.parts[r.part].id, crate::params::pin_name_of(&c.parts[r.part], r.pin))).collect();
            return Err(bad(
                format!("Net {} joins {} pins, so it is not clear which side is which.", c.net_name(n), pins.len()),
                &format!("Name the pin to break off the net, one of {}{}.", list.join(", "), if pins.len() > 6 { ", ..." } else { "" }),
            ));
        }
        let pick = if c.parts[pins[0].part].pins.len() > c.parts[pins[1].part].pins.len() { &pins[0] } else { &pins[1] };
        return break_at_pin(c, pick.part, pick.pin);
    }
    Err(bad(format!("`{s}` is not a part, pin, net or wire of this circuit."), FIX_AT))
}

/// One frequency where |T| = 1 ("gain") or T is real and negative ("phase").
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct LoopCrossing {
    pub kind: String,
    pub f: f64,
    pub mag_db: f64,
    pub phase_deg: f64,
    /// gain crossing: the phase margin there (180 + phase), degrees; phase crossing: the gain margin (-|T| in dB).
    pub margin: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct LoopGainResult {
    pub f: Vec<f64>,
    /// |T| in dB.
    pub mag_db: Vec<f64>,
    /// Phase of T in degrees, continuous over the sweep (the first point in -180 .. 180).
    pub phase_deg: Vec<f64>,
    pub re: Vec<f64>,
    pub im: Vec<f64>,
    /// The break point as asked.
    pub at: String,
    /// The series voltage source at the break (added for the analysis when `added_source`).
    pub source: String,
    pub added_source: bool,
    /// The break in words.
    pub break_desc: String,
    /// Net on the side where the loop's signal leaves the break into the loop (the input of the forward path).
    pub enters: String,
    /// Net on the side where the loop's signal comes back (an amplifier's output).
    pub returns: String,
    /// The crossover frequency: the highest frequency where |T| falls through 1 (Hz), if the sweep has one.
    pub crossover: Option<f64>,
    /// 180 + phase of T at the crossover, degrees.
    pub phase_margin: Option<f64>,
    /// -|T| in dB at the phase crossover (T real and negative) nearest 0 dB, as margin() of MATLAB / python-control.
    pub gain_margin: Option<f64>,
    /// The frequency of that phase crossover, Hz.
    pub gain_margin_f: Option<f64>,
    /// |T| at the first frequency of the sweep, dB.
    pub low_gain_db: f64,
    /// Every crossing in the sweep, by frequency.
    pub crossings: Vec<LoopCrossing>,
    /// "double injection" (Tian / Middlebrook).
    pub method: String,
    #[serde(default)]
    pub diags: Vec<Diag>,
}

/// |T| below this (dB) is taken as no loop gain at all (the solve's round-off).
const ZERO_DB: f64 = -250.0;

/// 1 / (1 + T) for the + side forward from the two injections: v+ (voltage injection), i_b (current injection).
#[inline]
pub fn inv_one_plus_t(v_plus: C64, i_b: C64) -> C64 {
    v_plus + C64::new(1.0, 0.0) - i_b
}

fn t_of(s: C64, flip: bool) -> C64 {
    let one = C64::new(1.0, 0.0);
    let s = if flip { C64::new(2.0, 0.0) - s } else { s };
    if s.norm() == 0.0 {
        return C64::new(f64::INFINITY, 0.0);
    }
    one / s - one
}

fn db(t: C64) -> f64 {
    (20.0 * t.norm().max(1e-300).cr_log10()).max(-300.0)
}

/// The phase of `t` (degrees) taken within 180 degrees of `near`.
fn phase_near(t: C64, near: f64) -> f64 {
    let p = t.arg().to_degrees();
    p + 360.0 * ((near - p) / 360.0).round()
}

/// Which way round the break source sits: true when the loop's signal enters on its - side. The orientation with gain
/// has the larger mean log|T| (the other one stays near -1/2 wherever |T| is large).
pub fn reversed(s: &[C64]) -> bool {
    let score = |flip: bool| s.iter().map(|&x| t_of(x, flip).norm().max(1e-300).cr_ln().min(700.0)).sum::<f64>();
    score(true) > score(false)
}

/// The loop-gain curve and its margins from 1 / (1 + T) per frequency (+ side forward); `eval` gives 1 / (1 + T) at
/// any frequency for the refinement of the crossings (None: interpolate between the sweep points).
pub fn from_samples(f: &[f64], s: &[C64], flip: bool, mut eval: Option<&mut dyn FnMut(f64) -> Option<C64>>) -> LoopGainResult {
    let t: Vec<C64> = s.iter().map(|&x| t_of(x, flip)).collect();
    let n = f.len().min(t.len());
    let mag: Vec<f64> = t.iter().map(|&x| db(x)).collect();
    let mut ph: Vec<f64> = Vec::with_capacity(n);
    for (i, &x) in t.iter().enumerate() {
        let p = if i == 0 { x.arg().to_degrees() } else { phase_near(x, ph[i - 1]) };
        ph.push(p);
    }
    let mut r = LoopGainResult {
        f: f[..n].to_vec(),
        mag_db: mag.clone(),
        phase_deg: ph.clone(),
        re: t.iter().map(|x| x.re).collect(),
        im: t.iter().map(|x| x.im).collect(),
        low_gain_db: mag.first().copied().unwrap_or(f64::NAN),
        method: "double injection (Tian / Middlebrook)".into(),
        ..Default::default()
    };
    // value at a frequency between points i-1 and i: (mag dB, phase deg), solved when `eval` is there
    let mut at = |i: usize, x: f64| -> (f64, f64) {
        let lt = ((x / f[i - 1]).cr_ln() / (f[i] / f[i - 1]).cr_ln()).clamp(0.0, 1.0);
        let pl = ph[i - 1] + lt * (ph[i] - ph[i - 1]);
        if let Some(ev) = eval.as_mut() {
            if let Some(sv) = ev(x) {
                let tv = t_of(sv, flip);
                return (db(tv), phase_near(tv, pl));
            }
        }
        // no solver (ngspice): a cubic through the four points around the interval, in log f (exact for the bracket's
        // ends, about 1e-5 of a decade off at 20 points per decade where a straight line is 1e-3 off)
        let lo = i.saturating_sub(2).min(n.saturating_sub(4));
        let hi = (lo + 4).min(n);
        if hi - lo < 3 {
            return (mag[i - 1] + lt * (mag[i] - mag[i - 1]), pl);
        }
        let lx = x.cr_ln();
        let lag = |y: &[f64]| -> f64 {
            let mut s = 0.0;
            for j in lo..hi {
                let mut w = 1.0;
                for k in lo..hi {
                    if k != j {
                        w *= (lx - f[k].cr_ln()) / (f[j].cr_ln() - f[k].cr_ln());
                    }
                }
                s += w * y[j];
            }
            s
        };
        (lag(&mag), lag(&ph))
    };
    // bisection on log f for g(x) = 0 between f[i-1] and f[i] (g changes sign there)
    let solve = |i: usize, g: &dyn Fn(f64, f64) -> f64, at: &mut dyn FnMut(usize, f64) -> (f64, f64)| -> (f64, f64, f64) {
        let (mut a, mut b) = (f[i - 1], f[i]);
        let (m0, p0) = (mag[i - 1], ph[i - 1]);
        let ga = g(m0, p0);
        let mut last = (b, mag[i], ph[i]);
        for _ in 0..60 {
            let x = (a * b).sqrt();
            let (m, p) = at(i, x);
            last = (x, m, p);
            if (g(m, p) < 0.0) == (ga < 0.0) {
                a = x;
            } else {
                b = x;
            }
            if b / a - 1.0 < 1e-12 {
                break;
            }
        }
        last
    };
    let mut cross: Vec<LoopCrossing> = vec![];
    let mut down: Vec<usize> = vec![]; // indices into cross of downward gain crossings
    for i in 1..n {
        if !(mag[i - 1].is_finite() && mag[i].is_finite()) {
            continue;
        }
        if (mag[i - 1] >= 0.0) != (mag[i] >= 0.0) {
            let (x, m, p) = solve(i, &|m, _| m, &mut at);
            if mag[i - 1] >= 0.0 {
                down.push(cross.len());
            }
            cross.push(LoopCrossing { kind: "gain".into(), f: x, mag_db: m, phase_deg: p, margin: 180.0 + p });
        }
        // the phase passes -180 + 360 k (where T is not zero: at the -300 dB floor the phase means nothing)
        if mag[i - 1] < ZERO_DB || mag[i] < ZERO_DB {
            continue;
        }
        let k0 = ((ph[i - 1] + 180.0) / 360.0).floor();
        let k1 = ((ph[i] + 180.0) / 360.0).floor();
        if k0 != k1 {
            let target = 360.0 * k0.max(k1) - 180.0;
            let (x, m, p) = solve(i, &|_, p| p - target, &mut at);
            cross.push(LoopCrossing { kind: "phase".into(), f: x, mag_db: m, phase_deg: p, margin: -m });
        }
    }
    let gains: Vec<usize> = (0..cross.len()).filter(|&k| cross[k].kind == "gain").collect();
    let main = down.last().copied().or(gains.last().copied());
    if let Some(k) = main {
        r.crossover = Some(cross[k].f);
        r.phase_margin = Some(cross[k].margin);
    }
    // the gain margin as MATLAB and python-control margin() give it: of every point where the phase passes -180 (mod 360),
    // the one whose margin is nearest 0 dB (the smallest |log gm|; on a tie the lowest frequency). Taken only above the
    // crossover, a loop whose phase reaches -180 below it (an unstable loop: T = 1000 / (1 + s / w0)^3 at 1.73 kHz,
    // -41.9 dB) read "none (the phase stays above -180)" beside its own crossings table (HX2-8)
    if let Some(pc) = cross.iter().filter(|x| x.kind == "phase").min_by(|a, b| a.margin.abs().partial_cmp(&b.margin.abs()).unwrap_or(std::cmp::Ordering::Equal)) {
        r.gain_margin = Some(pc.margin);
        r.gain_margin_f = Some(pc.f);
    }
    cross.sort_by(|a, b| a.f.partial_cmp(&b.f).unwrap_or(std::cmp::Ordering::Equal));
    r.crossings = cross;
    // what the numbers mean, said once
    let w = |m: String, fix: &str| Diag::warning(codes::W_LOOP, m, fix.to_string());
    if gains.len() > 1 {
        r.diags.push(w(
            format!("|T| crosses 1 at {} frequencies: the phase margin given is at the highest falling one. Every crossing is listed.", gains.len()),
            "Check the phase margin at each crossing (a conditionally stable loop).",
        ));
    }
    if n > 0 && mag.iter().all(|&m| m < ZERO_DB) {
        r.diags.push(w(
            "The loop gain is zero at every frequency: no signal comes back to the break.".into(),
            "Check that the break point is inside the feedback loop, and that every part of the loop has a model in this engine (a vendor model runs in ngspice in the desktop app).",
        ));
    } else if main.is_none() && n > 0 {
        if mag.iter().all(|&m| m >= 0.0) {
            r.diags.push(w(
                format!("|T| stays above 1 up to {}: the crossover is above the sweep.", crate::diag::eng(f[n - 1], "Hz")),
                "Raise the stop frequency.",
            ));
        } else {
            r.diags.push(w(
                "|T| stays below 1 over the whole sweep: there is no crossover, so no phase margin.".into(),
                "Lower the start frequency, or check that the break point is inside the feedback loop.",
            ));
        }
    }
    r
}

/// The small-signal system of the broken loop at its operating point.
struct LoopSolver {
    e: Engine,
    g: Vec<f64>,
    cmat: Vec<f64>,
    lu: Lu<C64>,
    vals: Vec<C64>,
    x1: Vec<C64>,
    x2: Vec<C64>,
    br: usize,
    p: usize,
}

impl LoopSolver {
    /// 1 / (1 + T) at `f` with + forward.
    fn at(&mut self, f: f64) -> Result<C64, Diag> {
        let w = 2.0 * std::f64::consts::PI * f;
        for k in 0..self.g.len() {
            self.vals[k] = C64::new(self.g[k], w * self.cmat[k]);
        }
        for d in &self.e.devs {
            d.ac_load(w, &mut self.vals);
        }
        self.vals[0] = C64::default();
        self.lu.factor(&self.vals).map_err(|_| {
            Diag::error(codes::E_SINGULAR, format!("The loop-gain (AC) equations are singular at {}.", crate::diag::eng(f, "Hz")), "Check for floating nets or loops of sources.")
        })?;
        self.x1.iter_mut().for_each(|v| *v = C64::default());
        self.x1[self.br] = C64::new(1.0, 0.0);
        self.lu.solve(&mut self.x1);
        self.x2.iter_mut().for_each(|v| *v = C64::default());
        self.x2[self.p] = C64::new(1.0, 0.0);
        self.lu.solve(&mut self.x2);
        Ok(inv_one_plus_t(self.x1[self.p], self.x2[self.br]))
    }
}

/// Short description of a net for the result: its name and up to three pins.
fn side(c: &Circuit, n: usize, skip: usize) -> String {
    let pins: Vec<String> = c.nets[n].pins.iter().filter(|r| r.part != skip).take(3).map(|r| c.parts[r.part].pin_label(r.pin)).collect();
    let name = &c.nets[n].name;
    // a net made for the break (a pin moved off its net) has no name worth showing
    if name.contains("-10000000") || pins.is_empty() {
        pins.join(", ")
    } else {
        format!("{name} ({})", pins.join(", "))
    }
}

/// Check the sweep settings shared with the ngspice path.
pub fn check_sweep(f_start: f64, f_stop: f64, ppd: u32) -> Result<(), Vec<Diag>> {
    if !(f_start > 0.0 && f_stop > f_start && f_stop.is_finite()) {
        return Err(bad(format!("The loop-gain sweep needs 0 < start < stop with finite values (got {} to {}).", crate::diag::eng(f_start, "Hz"), crate::diag::eng(f_stop, "Hz")), "Set a positive, finite frequency range, for example 10 Hz to 10 MHz."));
    }
    let want = (f_stop / f_start).cr_log10() * ppd.max(1) as f64;
    if !(want <= crate::analysis::MAX_AC_POINTS as f64) {
        return Err(bad(format!("A loop-gain sweep from {} to {} at {ppd} points per decade has about {want:.3e} points. The limit is {}.", crate::diag::eng(f_start, "Hz"), crate::diag::eng(f_stop, "Hz"), crate::analysis::MAX_AC_POINTS), "Narrow the frequency range or lower the points per decade."));
    }
    Ok(())
}

/// The break source's + and - nets in `bp`, refused at ground.
pub fn break_nets(bp: &BreakPoint) -> Result<(usize, usize, usize), Vec<Diag>> {
    let c2 = &bp.circuit;
    let si = c2.part_index(&bp.source).ok_or_else(|| bad(format!("The break source {} is not in the circuit.", bp.source), FIX_AT))?;
    let (p, m) = (c2.parts[si].nets[0], c2.parts[si].nets[1]);
    if p == 0 || m == 0 {
        return Err(bad(format!("{} has a pin on ground: the break must sit between two parts of the loop, not at ground.", bp.source), FIX_AT));
    }
    Ok((si, p, m))
}

/// Fill in the break's words (which side is which) once the orientation is known.
pub fn describe(r: &mut LoopGainResult, bp: &BreakPoint, at: &str, flip: bool) {
    let c2 = &bp.circuit;
    if let Ok((si, p, m)) = break_nets(bp) {
        let (fw, rt) = if flip { (m, p) } else { (p, m) };
        r.enters = side(c2, fw, si);
        r.returns = side(c2, rt, si);
    }
    r.at = at.to_string();
    r.source = bp.source.clone();
    r.added_source = bp.added;
    r.break_desc = bp.desc.clone();
}

/// Loop-gain analysis: the loop broken at `at` (see [`place_break`]), a decade sweep from `f_start` to `f_stop` at
/// `ppd` points per decade.
pub fn loopgain(c: &Circuit, at: &str, f_start: f64, f_stop: f64, ppd: u32, o: &SimOptions) -> Result<LoopGainResult, Vec<Diag>> {
    check_sweep(f_start, f_stop, ppd)?;
    let bp = place_break(c, at)?;
    let (si, p, _m) = break_nets(&bp)?;
    let c2 = &bp.circuit;
    let mut e = crate::analysis::engine_for(c2, o)?;
    e.op().map_err(|d| vec![d])?;
    let (g, cmat) = e.linearize().map_err(|d| vec![d])?;
    let n = e.n_unknowns();
    let br = e.devs[si].branch().ok_or_else(|| bad(format!("{} has no branch current.", bp.source), FIX_AT))?;
    let lu: Lu<C64> = Lu::new(n, e.pattern());
    let nv = g.len();
    let mut sv = LoopSolver { e, g, cmat, lu, vals: vec![C64::default(); nv], x1: vec![C64::default(); n + 1], x2: vec![C64::default(); n + 1], br, p };
    let freqs = crate::noise::decade_points(f_start, f_stop, ppd);
    let mut s = Vec::with_capacity(freqs.len());
    for &f in &freqs {
        s.push(sv.at(f).map_err(|d| vec![d])?);
    }
    let flip = reversed(&s);
    let mut ev = |f: f64| sv.at(f).ok();
    let mut r = from_samples(&freqs, &s, flip, Some(&mut ev));
    let mut diags = std::mem::take(&mut sv.e.diags);
    diags.append(&mut r.diags);
    r.diags = diags;
    describe(&mut r, &bp, at, flip);
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn double_injection_identity() {
        // a loop with forward voltage gain a, source / load impedance ratio z: T = a / (1 + z) (Tian's example)
        for (a, z) in [(10.0, 0.1), (1e3, 2.0), (0.5, 0.01)] {
            let vp = C64::new(1.0 / (1.0 + a + z), 0.0);
            let ib = C64::new((1.0 + a) / (1.0 + a + z), 0.0);
            let t = t_of(inv_one_plus_t(vp, ib), false);
            assert!((t.re - a / (1.0 + z)).abs() < 1e-12 * a, "{a} {z}: {t:?}");
        }
    }

    #[test]
    fn single_pole_margins() {
        // T = 1000 / (1 + j f / 100) * 1 / (1 + j f / 1e6): crossover near 100 kHz, phase margin about 84.3 degrees
        let f = crate::noise::decade_points(1.0, 1e8, 10);
        let tf = |x: f64| C64::new(1000.0, 0.0) / (C64::new(1.0, x / 100.0) * C64::new(1.0, x / 1e6));
        let s: Vec<C64> = f.iter().map(|&x| C64::new(1.0, 0.0) / (C64::new(1.0, 0.0) + tf(x))).collect();
        assert!(!reversed(&s));
        let mut ev = |x: f64| Some(C64::new(1.0, 0.0) / (C64::new(1.0, 0.0) + tf(x)));
        let r = from_samples(&f, &s, false, Some(&mut ev));
        let fc = r.crossover.unwrap();
        assert!((tf(fc).norm() - 1.0).abs() < 1e-9, "{fc}");
        let pm = 180.0 + tf(fc).arg().to_degrees();
        assert!((r.phase_margin.unwrap() - pm).abs() < 1e-9);
        assert!(r.gain_margin.is_none());
        // the same samples seen from the other side
        let s2: Vec<C64> = s.iter().map(|&x| C64::new(2.0, 0.0) - x).collect();
        assert!(reversed(&s2));
    }

    /// The gain margin matches margin() of MATLAB / python-control (the -180 crossing nearest 0 dB): the reference values
    /// are from D:/BetterSPICE-temp/agents/hx2/margin/ref.py (numpy + brentq on the same transfer functions) and by hand
    /// for the third-order loops (phase -180 where tan = sqrt 3: f = 1732.05 Hz, |T| = K / 8).
    #[test]
    fn gain_margin_as_margin_gives_it() {
        // T = K (1 + j f / z)... / (1 + j f / p)..., f in Hz; (name, K, zeros, poles, expected (Hz, dB) or none)
        let cases: [(&str, f64, &[f64], &[f64], Option<(f64, f64)>); 6] = [
            ("third order, unstable", 1000.0, &[], &[1e3, 1e3, 1e3], Some((1732.0508075688776, -41.938200260161125))),
            ("third order, stable (crossing above fc)", 4.0, &[], &[1e3, 1e3, 1e3], Some((1732.0508075688776, 6.020599913279627))),
            ("conditionally stable, the crossing below fc nearer 0 dB", 1e7, &[1e2, 1e2], &[1.0, 1.0, 1.0, 1e5, 1e5], Some((97.14738626787437, -26.52560348877612))),
            ("conditionally stable, the crossing above fc nearer 0 dB", 1e7, &[1e2, 1e2], &[1.0, 1.0, 1.0, 3e3, 3e3], Some((2795.810042565069, 14.348939635740736))),
            ("two crossings below fc", 1e7, &[1e2, 1e2], &[1.0, 1.0, 1.0, 1e6], Some((96.96242520512861, -26.55920710037616))),
            ("never reaches -180", 1000.0, &[], &[1e2, 1e6], None),
        ];
        for (name, k, zs, ps, want) in cases {
            let tf = |x: f64| {
                let mut t = C64::new(k, 0.0);
                for &z in zs {
                    t = t * C64::new(1.0, x / z);
                }
                for &p in ps {
                    t = t / C64::new(1.0, x / p);
                }
                t
            };
            let f = crate::noise::decade_points(1e-2, 1e9, 50);
            let s: Vec<C64> = f.iter().map(|&x| C64::new(1.0, 0.0) / (C64::new(1.0, 0.0) + tf(x))).collect();
            let mut ev = |x: f64| Some(C64::new(1.0, 0.0) / (C64::new(1.0, 0.0) + tf(x)));
            let r = from_samples(&f, &s, reversed(&s), Some(&mut ev));
            match want {
                Some((wf, wdb)) => {
                    let (gf, gdb) = (r.gain_margin_f.unwrap_or(f64::NAN), r.gain_margin.unwrap_or(f64::NAN));
                    assert!((gf / wf - 1.0).abs() < 1e-6 && (gdb - wdb).abs() < 1e-4, "{name}: {gdb} dB at {gf} Hz, margin() {wdb} dB at {wf} Hz");
                }
                None => assert!(r.gain_margin.is_none() && r.gain_margin_f.is_none(), "{name}: {:?}", r.gain_margin),
            }
        }
    }
}
