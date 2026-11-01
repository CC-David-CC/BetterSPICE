//! Live-view equivalents of multi-pin vendor subcircuits (`bspice models equiv --family multi`), tier 2 of the plan that
//! `equiv.rs` started with the two-terminal parts. Three families, tried in this order for every subcircuit that has no
//! live-view fit:
//!
//! 1. **Power MOSFETs** (`mos`): pins named drain / gate / source (+ Kelvin source, sense, bulk, thermal pins Tj / Tcase,
//!    tied off in the rig). The vendor model is measured in ngspice (Id(Vgs) at Vds = 0.1 V, Id(Vds) at three gate
//!    voltages, Ciss / Crss / Coss from a small-signal AC run at a drain bias of 0.4 BV, the body diode from the reverse
//!    I-V) and an engine `nmos` / `pmos` (`power` variant: VTO, KP, LAMBDA, RD, CGS, CGD, CBD and the bulk junction IS as
//!    the body diode) is fitted to it by Levenberg-Marquardt on the level-1 equations. The error is the RMS of
//!    (Imodel - Ivendor) / (Ivendor + 3 % of the curve maximum) over all three Id curves; a fit above `MAX_MOS_RMS` is rejected.
//! 2. **Logic gates** (`logic`): a 1- or 2-input gate or buffer whose function the part name gives (74xx00 NAND, 02 NOR,
//!    04 inverter, 08 AND, 32 OR, 86 XOR, ...) and whose pins name A / B / Y (+ supply). It maps onto the engine's `not`,
//!    `and`, `or`, `nand`, `nor`, `xor` and only keeps the record when the vendor model's own truth table (measured in
//!    ngspice at the family's supply) agrees. The engine block has its own `vdd` and default timing.
//! 3. **Generic N-port** (`nport`): everything else. A passive loading model measured at the part's operating point: the
//!    supply current as a conductance from each supply pin to the ground pin, and the input conductance of every signal pin
//!    that is high-impedance (outputs are left open: a resistor on an output would load the circuit). No function: it
//!    keeps pins from being left open and rails from being unloaded, and says so (`W_LIVE_GENERIC`).
//!
//! Simulate keeps running the vendor model in every case. The record format is the one of `equiv.rs`:
//! `{equiv: {type, variant?, p, pins?}, err, max, band, how}`.

use crate::deck::Deck;
use crate::equiv::{EquivJob, EquivOut};
use crate::ng::{self, Mode, NgFail, Plot};
use crate::validate::assemble;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::Duration;

/// Highest RMS relative current error of a MOSFET fit (floor: 3 % of the curve maximum) for the fit to be kept.
pub const MAX_MOS_RMS: f64 = 0.35;
/// Highest relative error of the on-resistance (Id at Vgs = the highest gate level, Vds = 0.1 V).
pub const MAX_RDS_ERR: f64 = 0.35;
/// Thermal voltage at ngspice's 300.15 K.
const VT: f64 = 0.025864186;
/// Nodes of a thermal pin are tied to 25 (the models count temperature in volts = degrees Celsius).
const T_AMB: f64 = 25.0;
/// Series resistance (ohms) between a signal pin's bias source and the pin in the N-port bench.
const SERIES_R: f64 = 100.0;
/// Highest input conductance of a signal pin that still counts as an input (below it: more than 10 kOhm).
const INPUT_G_MAX: f64 = 1e-4;

// ------------------------------------------------------------------------------------------------------ pin roles

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Drain,
    Gate,
    Source,
    /// Kelvin source, source sense: tied to the source.
    SourceAlias,
    Bulk,
    /// Tj, Tcase, Ttop ...: a temperature node, held at 25 (degrees as volts).
    Thermal,
    Ground,
    Supply,
    Other,
}

/// Role of a pin from its name (case-insensitive).
pub fn role(name: &str) -> Role {
    let u = name.trim().to_ascii_uppercase();
    let u = u.as_str();
    match u {
        "D" | "DRAIN" | "DRN" | "D1" => Role::Drain,
        "G" | "GATE" | "GT" | "G1" => Role::Gate,
        "S" | "SOURCE" | "SRC" | "S1" | "SOURCE1" => Role::Source,
        "SOURCE_K" | "SOURCE_SENSE" | "S2" | "KS" | "SK" | "SENSE" | "KELVIN" | "SOURCE_KELVIN" | "S_K" | "SS" | "SOURCE2" | "KSOURCE" | "SOURCEK" | "SRC2" => Role::SourceAlias,
        "B" | "BULK" | "SUB" | "BODY" => Role::Bulk,
        "TJ" | "TCASE" | "TC" | "TTOP" | "TBOTTOM" | "TAMB" | "TEMP" | "TH" | "TJ1" | "TJUNC" | "TCASE1" | "TB" => Role::Thermal,
        "GND" | "VSS" | "AGND" | "DGND" | "PGND" | "COM" | "GROUND" | "VGND" | "0" | "V-" | "VEE" | "GND1" | "GNDA" | "GNDD" | "SGND" | "LGND" => Role::Ground,
        "VCC" | "VDD" | "V+" | "VIN" | "VS" | "AVDD" | "DVDD" | "VCCA" | "VCCB" | "VPOS" | "VBAT" | "VP" | "+V" | "VDDA" | "VSUP" | "VCC1" | "VCC2" | "VDDIO" | "VPLUS" | "VPP" | "AVCC" | "DVCC" | "VBUS" | "V+IN" | "VCCIO" | "VDD1" | "VDD2" => Role::Supply,
        _ => Role::Other,
    }
}

// ------------------------------------------------------------------------------------------------------ rig

/// A multi-pin bench: the vendor deck, one node per subcircuit pin, and the mode it runs in.
pub struct PinRig<'a> {
    pub deck: &'a Deck,
    pub mode: Mode,
    pub model: String,
    /// node name of each subcircuit pin ("0" for a pin tied to ground)
    pub nodes: Vec<String>,
    pub timeout: Duration,
    pub dead: bool,
    /// global `.param`s some libraries expect the test bench to define (`vcc`, `speed` ...), found from "Undefined parameter"
    pub params: Vec<(String, f64)>,
}

/// A guess for a global parameter a vendor library leaves to the bench: supplies at 5 V, `speed` 1, `pi`.
fn param_guess(name: &str) -> Option<f64> {
    let n = name.to_ascii_lowercase();
    if n == "pi" {
        return Some(std::f64::consts::PI);
    }
    if n == "speed" {
        return Some(1.0);
    }
    let supply = ["vcc", "vdd", "vsup", "supply", "vs", "vpwr"];
    supply.iter().any(|s| n == *s || (n.starts_with(s) && n[s.len()..].chars().all(|c| c.is_ascii_digit() || c == '_'))).then_some(5.0)
}

/// Names in ngspice's "Undefined parameter [x]" lines.
fn undefined_params(msg: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut rest = msg;
    while let Some(i) = rest.find("Undefined parameter [") {
        rest = &rest[i + "Undefined parameter [".len()..];
        if let Some(j) = rest.find(']') {
            let n = rest[..j].trim().to_ascii_lowercase();
            if !n.is_empty() && !out.contains(&n) {
                out.push(n);
            }
        }
    }
    out
}

impl PinRig<'_> {
    /// Run `ana` with the bench lines `src` around `XDUT <nodes> <model>`.
    pub fn run(&mut self, title: &str, src: &[String], ana: &str) -> Result<Plot, NgFail> {
        let mut last: Option<NgFail> = None;
        for _round in 0..3 {
            for opts in [".options reltol=1e-3 itl1=500 itl2=200".to_string(), ".options reltol=1e-3 abstol=1e-10 vntol=1e-5 gmin=1e-10 rshunt=1e12 itl1=1000 itl2=500 method=gear".to_string()] {
                let mut lines = vec![opts];
                lines.extend(self.params.iter().map(|(n, v)| format!(".param {n}={v}")));
                lines.extend(src.iter().cloned());
                lines.push(format!("XDUT {} {}", self.nodes.join(" "), self.model));
                lines.push(ana.to_string());
                let a = assemble(self.deck, title, &lines);
                match ng::run(&a.lines, self.mode, self.timeout) {
                    Ok(p) => return Ok(p),
                    Err(mut f) => {
                        if f.fatal {
                            self.dead = true;
                        }
                        let retry = f.kind == "run" && !f.fatal;
                        f.message = format!("{title}: {}", f.message);
                        last = Some(f);
                        if !retry {
                            break;
                        }
                    }
                }
            }
            // a library that expects the bench to define `vcc` and the like: define what can be guessed, and go again
            let fresh: Vec<(String, f64)> = last
                .as_ref()
                .filter(|f| f.kind == "load")
                .map(|f| undefined_params(&f.message))
                .unwrap_or_default()
                .into_iter()
                .filter(|n| !self.params.iter().any(|p| &p.0 == n))
                .filter_map(|n| param_guess(&n).map(|v| (n, v)))
                .collect();
            if fresh.is_empty() {
                break;
            }
            self.params.extend(fresh);
        }
        Err(last.unwrap())
    }
}

fn nofail(msg: &str) -> NgFail {
    NgFail { kind: "run", message: msg.into(), deck_line: None, lines: vec![], fatal: false }
}

fn sig(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    format!("{x:.3e}").parse().unwrap_or(x)
}

/// "4.7 µ" style number (3 significant digits, SI prefix).
fn eng(x: f64) -> String {
    if x == 0.0 || !x.is_finite() {
        return format!("{x} ");
    }
    let pre = ["f", "p", "n", "µ", "m", "", "k", "M", "G", "T"];
    let mut e = ((x.abs().log10() / 3.0).floor() as i32).clamp(-5, 4);
    let mut v = x / 10f64.powi(3 * e);
    if v.abs() >= 999.5 && e < 4 {
        e += 1;
        v = x / 10f64.powi(3 * e);
    }
    let s = if v.abs() >= 100.0 { format!("{v:.0}") } else if v.abs() >= 10.0 { format!("{v:.1}") } else { format!("{v:.2}") };
    let s = if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s };
    format!("{s} {}", pre[(e + 5) as usize])
}

// ------------------------------------------------------------------------------------------------------ MOSFET: model

/// Level-1 (Shichman-Hodges, as ngspice and the live engine) drain current of the intrinsic device.
pub fn mos1_id(vgs: f64, vds: f64, vto: f64, kp: f64, lambda: f64) -> f64 {
    let vgst = vgs - vto;
    if vgst <= 0.0 || vds <= 0.0 {
        return 0.0;
    }
    if vds < vgst {
        kp * (vgst * vds - 0.5 * vds * vds) * (1.0 + lambda * vds)
    } else {
        0.5 * kp * vgst * vgst * (1.0 + lambda * vds)
    }
}

/// Drain current with a series drain resistance `rd` (the engine's RD): the current at which the internal Vds is
/// `vds - Id rd`. Bisection: the intrinsic current falls as Id rises.
pub fn mos1_id_rd(vgs: f64, vds: f64, vto: f64, kp: f64, lambda: f64, rd: f64) -> f64 {
    let hi = mos1_id(vgs, vds, vto, kp, lambda);
    if rd <= 0.0 || hi <= 0.0 {
        return hi;
    }
    let (mut a, mut b) = (0.0, hi);
    for _ in 0..50 {
        let m = 0.5 * (a + b);
        // current the intrinsic part would carry with this much voltage left over
        let f = mos1_id(vgs, (vds - m * rd).max(0.0), vto, kp, lambda) - m;
        if f > 0.0 {
            a = m;
        } else {
            b = m;
        }
    }
    0.5 * (a + b)
}

/// One measured curve: x/y points and a weight.
#[derive(Clone, Debug)]
pub struct Curve {
    /// fixed gate voltage (output curves) or fixed drain voltage (the transfer curve)
    pub fixed: f64,
    /// true: Id(Vgs) at Vds = `fixed`; false: Id(Vds) at Vgs = `fixed`
    pub transfer: bool,
    pub pts: Vec<(f64, f64)>,
    pub weight: f64,
}

#[derive(Clone, Debug)]
pub struct MosFit {
    pub vto: f64,
    pub kp: f64,
    pub lambda: f64,
    pub rd: f64,
    /// RMS of the normalised current error over all curves
    pub rms: f64,
    /// worst single normalised error
    pub worst: f64,
    /// error of the on-resistance (highest-gate point of the transfer curve), relative
    pub rds_err: f64,
    /// vendor and model resistance at that point
    pub rds_vendor: f64,
    pub rds_model: f64,
    pub vgs_on: f64,
}

fn curve_scale(c: &Curve) -> f64 {
    c.pts.iter().fold(0.0_f64, |m, p| m.max(p.1.abs()))
}

fn mos_residuals(curves: &[Curve], vto: f64, kp: f64, lambda: f64, rd: f64) -> Vec<f64> {
    let mut r = vec![];
    for c in curves {
        let floor = 0.03 * curve_scale(c);
        let w = c.weight.sqrt();
        for &(x, y) in &c.pts {
            let (vgs, vds) = if c.transfer { (x, c.fixed) } else { (c.fixed, x) };
            let m = mos1_id_rd(vgs, vds, vto, kp, lambda, rd);
            r.push(w * (m - y) / (y.abs() + floor));
        }
    }
    r
}

/// Initial threshold and gain from the low-Vds transfer curve: Id = KP Vds (Vgs - VTO) in the triode region, so the steepest
/// part of Id(Vgs) is a line with slope KP Vds and intercept VTO.
fn mos_start(transfer: &Curve) -> Option<(f64, f64, f64)> {
    let p = &transfer.pts;
    if p.len() < 5 {
        return None;
    }
    let vds = transfer.fixed.max(1e-3);
    let (mut best, mut bk) = (0.0, 0usize);
    for k in 1..p.len() {
        let s = (p[k].1 - p[k - 1].1) / (p[k].0 - p[k - 1].0).max(1e-12);
        if s > best {
            best = s;
            bk = k;
        }
    }
    if best <= 0.0 {
        return None;
    }
    let (x, y) = (0.5 * (p[bk].0 + p[bk - 1].0), 0.5 * (p[bk].1 + p[bk - 1].1));
    let vto = x - y / best;
    let kp = best / vds;
    // series resistance guess: a quarter of the on-resistance at the end of the curve
    let last = p[p.len() - 1];
    let rds = if last.1 > 0.0 { vds / last.1 } else { 1.0 };
    Some((vto, kp, 0.25 * rds))
}

/// Fit VTO, KP, LAMBDA and RD to the curves (`curves[0]` is the transfer curve).
pub fn fit_mos(curves: &[Curve]) -> Option<MosFit> {
    let t = curves.first().filter(|c| c.transfer)?;
    let (vto0, kp0, rd0) = mos_start(t)?;
    // x = ln(vto + 6), ln kp, ln lambda, ln rd
    let lo = [(0.02f64).ln(), (1e-5f64).ln(), (1e-4f64).ln(), (1e-6f64).ln()];
    let hi = [(30.0f64).ln(), (1e6f64).ln(), (2.0f64).ln(), (100.0f64).ln()];
    let resid = |x: &[f64]| mos_residuals(curves, x[0].exp() - 6.0, x[1].exp(), x[2].exp(), x[3].exp());
    let mut best: Option<(Vec<f64>, f64)> = None;
    for (dv, kf, lam, rf) in [(0.0_f64, 1.0_f64, 0.02_f64, 1.0_f64), (0.0, 1.0, 0.02, 0.2), (0.5, 0.5, 0.05, 2.0), (-0.5, 2.0, 0.01, 0.5)] {
        let x0 = [((vto0 + dv).max(-5.9) + 6.0).ln(), (kp0 * kf).max(1e-5).ln(), lam.ln(), (rd0 * rf).max(1e-6).ln()];
        let (x, cost) = crate::equiv::lm(&x0, &lo, &hi, &resid, 60);
        if cost.is_finite() && best.as_ref().is_none_or(|b| cost < b.1) {
            best = Some((x, cost));
        }
    }
    let (x, _) = best?;
    let (vto, kp, lambda, rd) = (x[0].exp() - 6.0, x[1].exp(), x[2].exp(), x[3].exp());
    let r = mos_residuals(curves, vto, kp, lambda, rd);
    // the weights are inside the residuals; report the plain RMS and worst
    let wsum: f64 = curves.iter().map(|c| c.weight * c.pts.len() as f64).sum();
    let rms = (r.iter().map(|v| v * v).sum::<f64>() / wsum.max(1e-30)).sqrt();
    let worst = r.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
    let last = t.pts[t.pts.len() - 1];
    let (rv, rm) = (t.fixed / last.1.max(1e-30), t.fixed / mos1_id_rd(last.0, t.fixed, vto, kp, lambda, rd).max(1e-30));
    Some(MosFit { vto, kp, lambda, rd, rms, worst, rds_err: (rm / rv - 1.0).abs(), rds_vendor: rv, rds_model: rm, vgs_on: last.0 })
}

// ------------------------------------------------------------------------------------------------------ MOSFET: measurement

/// Bench lines tying the pins of a MOSFET-like subcircuit: nodes `d`, `g`, source `0`, thermal pins `t` (25 V).
fn mos_nodes(names: &[String]) -> Option<(Vec<String>, usize, usize, usize, bool)> {
    let roles: Vec<Role> = names.iter().map(|n| role(n)).collect();
    let count = |r: Role| roles.iter().filter(|&&x| x == r).count();
    if count(Role::Drain) != 1 || count(Role::Gate) != 1 || count(Role::Source) < 1 {
        return None;
    }
    if roles.iter().any(|r| matches!(r, Role::Other | Role::Ground | Role::Supply)) {
        return None;
    }
    let mut nodes = vec![];
    let (mut d, mut g, mut s) = (0, 0, usize::MAX);
    let mut thermal = false;
    for (k, r) in roles.iter().enumerate() {
        nodes.push(match r {
            Role::Drain => {
                d = k;
                "d".to_string()
            }
            Role::Gate => {
                g = k;
                "g".to_string()
            }
            Role::Source => {
                if s == usize::MAX {
                    s = k;
                }
                "0".to_string()
            }
            Role::SourceAlias | Role::Bulk => "0".to_string(),
            Role::Thermal => {
                thermal = true;
                "t".to_string()
            }
            _ => unreachable!(),
        });
    }
    Some((nodes, d, g, s, thermal))
}

fn mos_src(vd: f64, vg: f64, thermal: bool, ac_g: bool, ac_d: bool) -> Vec<String> {
    let mut v = vec![
        format!("VD d 0 DC {vd}{}", if ac_d { " AC 1" } else { "" }),
        format!("VG g 0 DC {vg}{}", if ac_g { " AC 1" } else { "" }),
    ];
    if thermal {
        v.push(format!("VT t 0 DC {T_AMB}"));
    }
    v
}

/// Everything measured about one MOSFET-like subcircuit.
#[derive(Debug, Default)]
pub struct MosData {
    pub pchannel: bool,
    pub curves: Vec<Curve>,
    pub vds_cap: f64,
    pub ciss: f64,
    pub crss: f64,
    pub coss: f64,
    /// forward drop of the body diode at 1 A (or 0.1 A), volts, and the current it was read at
    pub vf: Option<(f64, f64)>,
    /// forward drop at 10 A when reached
    pub vf10: Option<f64>,
    pub bv: Option<f64>,
}

/// Smallest `x` at which `y` reaches `level` (rising curves), log-interpolated in y.
fn x_at_level(pts: &[(f64, f64)], level: f64) -> Option<f64> {
    for w in pts.windows(2) {
        let ((x0, y0), (x1, y1)) = (w[0], w[1]);
        if y0 < level && y1 >= level {
            let f = if y1 > y0 { (level.ln() - y0.max(1e-30).ln()) / (y1.max(1e-30).ln() - y0.max(1e-30).ln()) } else { 0.0 };
            return Some(x0 + (x1 - x0) * f.clamp(0.0, 1.0));
        }
    }
    None
}

fn sweep(rig: &mut PinRig, title: &str, src: &[String], var: &str, a: f64, b: f64, step: f64) -> Result<Plot, NgFail> {
    rig.run(title, src, &format!(".dc {var} {a} {b} {step}"))
}

pub fn measure_mos(rig: &mut PinRig, thermal: bool) -> Result<MosData, NgFail> {
    let mut data = MosData::default();
    let vg_max = 20.0;
    // polarity: n-channel conducts for positive Vgs
    let mut sgn = 1.0;
    let mut transfer = None;
    for s in [1.0, -1.0] {
        let p = sweep(rig, "mos transfer", &mos_src(0.1 * s, 0.0, thermal, false, false), "VG", 0.0, s * vg_max, s * 0.1)?;
        let id = p.get("i(vd)").ok_or_else(|| nofail("no i(vd) in the transfer sweep"))?;
        let pts: Vec<(f64, f64)> = p.x.iter().zip(id).map(|(&x, &i)| (s * x, -s * i)).collect();
        let imax = pts.iter().fold(0.0_f64, |m, p| m.max(p.1));
        if imax > 1e-3 && pts.iter().all(|p| p.1.is_finite()) {
            sgn = s;
            transfer = Some(pts);
            break;
        }
    }
    let Some(tr) = transfer else { return Err(nofail("no drain current (1 mA) for Vgs between -20 V and 20 V at Vds = 0.1 V")) };
    data.pchannel = sgn < 0.0;
    // gate levels for the output curves: just above the threshold, mid, and a hard drive
    let imax = tr.iter().fold(0.0_f64, |m, p| m.max(p.1));
    let vth = x_at_level(&tr, 1e-3 * imax).unwrap_or(2.0);
    let vhi = tr.iter().filter(|p| p.1 >= 0.97 * imax).map(|p| p.0).fold(vg_max, f64::min).clamp(vth + 2.0, vg_max);
    let gates = [vth + 0.25 * (vhi - vth), vth + 0.55 * (vhi - vth), vhi];
    data.curves.push(Curve { fixed: 0.1, transfer: true, pts: tr.iter().cloned().filter(|p| p.0 <= vhi + 1e-9).collect(), weight: 1.5 });
    for vg in gates {
        let p = sweep(rig, "mos output", &mos_src(0.0, sgn * vg, thermal, false, false), "VD", 0.0, sgn * 10.0, sgn * 0.1)?;
        let id = p.get("i(vd)").ok_or_else(|| nofail("no i(vd) in the output sweep"))?;
        let pts: Vec<(f64, f64)> = p.x.iter().zip(id).map(|(&x, &i)| (sgn * x, -sgn * i)).filter(|q| q.0 >= 0.0).collect();
        data.curves.push(Curve { fixed: vg, transfer: false, pts, weight: 0.7 });
    }
    // breakdown below 60 V: Vds at which the off device (Vgs = 0) passes 1 mA (a model that hangs or fails higher up is not
    // worth the wait, so the sweep stops at 60 V; a part with no breakdown there is a high-voltage part)
    let bvr = sweep(rig, "mos breakdown", &mos_src(0.0, 0.0, thermal, false, false), "VD", 0.0, sgn * 60.0, sgn * 1.0);
    match bvr {
        Ok(p) => {
            if let Some(id) = p.get("i(vd)") {
                let pts: Vec<(f64, f64)> = p.x.iter().zip(id).map(|(&x, &i)| (sgn * x, -sgn * i)).collect();
                data.bv = x_at_level(&pts, 1e-3);
            }
        }
        Err(f) if f.fatal => return Err(f),
        Err(_) => {}
    }
    // capacitances at 40 % of the breakdown voltage; 30 V for a part that does not break down below 60 V
    data.vds_cap = data.bv.map_or(30.0, |b| (0.4 * b).clamp(4.0, 30.0));
    // capacitances at Vds = vds_cap, Vgs = 0, 1 MHz
    let w = 2.0 * std::f64::consts::PI * 1e6;
    let ac = format!(".ac lin 1 1e6 1e6");
    let pa = rig.run("mos ciss", &mos_src(sgn * data.vds_cap, 0.0, thermal, true, false), &ac)?;
    let ig = pa.cget("i(vg)").ok_or_else(|| nofail("no i(vg) in the AC run"))?;
    data.ciss = ig.first().map(|c| c.1.abs() / w).unwrap_or(0.0);
    let pb = rig.run("mos crss", &mos_src(sgn * data.vds_cap, 0.0, thermal, false, true), &ac)?;
    let ig = pb.cget("i(vg)").ok_or_else(|| nofail("no i(vg) in the AC run"))?;
    data.crss = ig.first().map(|c| c.1.abs() / w).unwrap_or(0.0);
    let id = pb.cget("i(vd)").ok_or_else(|| nofail("no i(vd) in the AC run"))?;
    data.coss = id.first().map(|c| c.1.abs() / w).unwrap_or(0.0);
    // body diode: reverse conduction with the gate off, to 2 V
    let pr = sweep(rig, "mos body diode", &mos_src(0.0, 0.0, thermal, false, false), "VD", 0.0, -sgn * 2.0, -sgn * 0.01)?;
    if let Some(id) = pr.get("i(vd)") {
        // reverse current flows out of the drain: positive in i(vd) for an n-channel part
        let pts: Vec<(f64, f64)> = pr.x.iter().zip(id).map(|(&x, &i)| (-sgn * x, sgn * i)).collect();
        for (cur, slot) in [(1.0, 0), (0.1, 1)] {
            if let Some(v) = x_at_level(&pts, cur) {
                if slot == 0 || data.vf.is_none() {
                    data.vf = Some((v, cur));
                }
                if slot == 0 {
                    break;
                }
            }
        }
        data.vf10 = x_at_level(&pts, 10.0);
    }
    Ok(data)
}

/// The record for a measured and fitted MOSFET, or the reason there is none.
pub fn mos_record(job: &EquivJob, d: &MosData, f: &MosFit, pins: [usize; 3]) -> Result<EquivOut, String> {
    if f.rms > MAX_MOS_RMS {
        return Err(format!("mos-no-fit: the best level-1 MOSFET is off by {:.0} % RMS in drain current (limit {:.0} %)", f.rms * 100.0, MAX_MOS_RMS * 100.0));
    }
    if f.rds_err > MAX_RDS_ERR {
        return Err(format!("mos-no-fit: the on-resistance of the best fit is off by {:.0} % (limit {:.0} %)", f.rds_err * 100.0, MAX_RDS_ERR * 100.0));
    }
    let cgd = d.crss.max(0.0);
    let cgs = (d.ciss - d.crss).max(0.0);
    let cbd = (d.coss - d.crss).max(0.0);
    let mut p: BTreeMap<String, f64> = BTreeMap::new();
    let sign = if d.pchannel { -1.0 } else { 1.0 };
    p.insert("vto".into(), sig(sign * f.vto));
    p.insert("kp".into(), sig(f.kp));
    p.insert("lambda".into(), sig(f.lambda));
    if f.rd > 1e-6 {
        p.insert("rd".into(), sig(f.rd));
    }
    if cgs > 0.0 {
        p.insert("cgs".into(), sig(cgs));
    }
    if cgd > 0.0 {
        p.insert("cgd".into(), sig(cgd));
    }
    if cbd > 0.0 {
        p.insert("cbd".into(), sig(cbd));
    }
    // body diode: the bulk-drain junction (b = s) with N = 1, IS from the drop at 1 A (or 0.1 A)
    p.insert("bodyDiode".into(), 0.0);
    let mut diode = "body diode: engine default".to_string();
    if let Some((vf, cur)) = d.vf {
        let is = (cur * (-vf / VT).exp()).clamp(1e-18, 1e-6);
        p.insert("is".into(), sig(is));
        let pred10 = VT * (10.0 / is).ln();
        diode = match d.vf10 {
            Some(v10) => format!("body diode {:.2} V at {} A (vendor {:.2} V at 10 A, model {:.2} V)", vf, cur, v10, pred10),
            None => format!("body diode {:.2} V at {} A", vf, cur),
        };
    }
    let rds = f.rds_vendor;
    let how = format!(
        "{}-channel power MOSFET: VTO {:.2} V, KP {} A/V², RD {}Ω, lambda {:.4}, Cgs {}F, Cgd {}F, Cds {}F at {:.0} V; {}; level-1 curves within {:.0} % of the vendor Id(Vgs) and Id(Vds) (RMS), Rds(on) {}Ω vs vendor {}Ω at Vgs {:.1} V",
        if d.pchannel { "p" } else { "n" },
        sign * f.vto,
        eng(f.kp).trim(),
        eng(f.rd),
        f.lambda,
        eng(cgs),
        eng(cgd),
        eng(cbd),
        d.vds_cap,
        diode,
        (f.rms * 100.0).ceil().max(1.0),
        eng(f.rds_model),
        eng(rds),
        f.vgs_on
    );
    let mut equiv = Map::new();
    equiv.insert("type".into(), json!(if d.pchannel { "pmos" } else { "nmos" }));
    equiv.insert("variant".into(), json!("power"));
    equiv.insert("p".into(), json!(p));
    equiv.insert("pins".into(), json!(pins));
    Ok(EquivOut {
        id: job.id.clone(),
        mpn: job.mpn.clone(),
        kind: job.kind.clone(),
        status: "fit".into(),
        family: "mos".into(),
        equiv: Some(Value::Object(equiv)),
        err: sig(f.rms),
        max: sig(f.worst),
        band: (0.0, 0.0),
        how,
        ..Default::default()
    })
}

// ------------------------------------------------------------------------------------------------------ logic

/// What a gate part number is: engine block kind, number of inputs, and the supply it is run at.
#[derive(Clone, Debug, PartialEq)]
pub struct Gate {
    pub kind: &'static str,
    pub inputs: usize,
    pub vdd: f64,
    /// a buffer maps onto an `and` with both inputs on the one pin
    pub buffer: bool,
}

/// Function code from a part number: `SN74AC08` -> 8, `5400` -> 0, `74HC00A` -> 0, `CD74HCT86` -> 86, `SN74LVC1G04` -> 4
/// (single-gate packages `1G`), None when the name has no 54/74 function code.
fn function_code(mpn: &str) -> Option<(u32, f64)> {
    let u: String = mpn.trim().to_ascii_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let b = u.as_bytes();
    let mut i = 0;
    while i + 1 < b.len() {
        if (&b[i..i + 2] == b"74" || &b[i..i + 2] == b"54") && (i == 0 || !b[i - 1].is_ascii_digit()) {
            let mut j = i + 2;
            let fam_start = j;
            while j < b.len() && b[j].is_ascii_alphabetic() {
                j += 1;
            }
            let fam = &u[fam_start..j];
            // single-gate packages: 74LVC1G04
            let mut k = j;
            if k + 1 < b.len() && matches!(b[k], b'1' | b'2' | b'3') && b[k + 1] == b'G' {
                k += 2;
            }
            let d: String = u[k..].chars().take_while(|c| c.is_ascii_digit()).collect();
            if d.is_empty() || d.len() > 3 {
                return None;
            }
            let vdd = if fam.starts_with("LV") || fam.starts_with("ALVC") || fam.starts_with("LCX") || fam == "VHC" && false { 3.3 } else if fam.starts_with("AUC") { 1.8 } else { 5.0 };
            // the digits must end the function field: a letter suffix (A, N, D...) is fine, more digits are not
            return d.parse().ok().map(|c| (c, vdd));
        }
        i += 1;
    }
    None
}

/// The gate a part is, from its name and its pin list (the pins tell the number of inputs).
pub fn gate_of(mpn: &str, names: &[String]) -> Option<Gate> {
    let up = mpn.trim().to_ascii_uppercase();
    let (kind, buffer, vdd) = if let Some((code, vdd)) = function_code(mpn) {
        let (k, buf) = match code {
            0 | 3 | 37 | 38 | 132 => ("nand", false),
            2 | 28 | 33 => ("nor", false),
            4 | 5 | 6 | 14 | 16 | 19 | 1004 => ("not", false),
            7 | 17 | 34 | 35 => ("and", true),
            8 | 9 => ("and", false),
            32 => ("or", false),
            86 => ("xor", false),
            _ => return None,
        };
        (k, buf, vdd)
    } else {
        // generic library names: AND2, NAND2, OR2, NOR2, XOR2, INV, NOT, BUF
        let n = up.trim_end_matches(|c: char| c.is_ascii_digit() || c == '_');
        let (k, buf) = match n {
            "AND" => ("and", false),
            "NAND" => ("nand", false),
            "OR" => ("or", false),
            "NOR" => ("nor", false),
            "XOR" => ("xor", false),
            "INV" | "NOT" | "INVERTER" => ("not", false),
            "BUF" | "BUFFER" => ("and", true),
            _ => return None,
        };
        (k, buf, 5.0)
    };
    let inputs = if kind == "not" || buffer { 1 } else { 2 };
    gate_pins(names, inputs).map(|_| Gate { kind, inputs, vdd, buffer })
}

/// Subcircuit pin per engine pin: inputs first, then the output, for a gate with `inputs` inputs; the other pins must be
/// supply / ground names. None when the pin names are not a plain gate.
pub fn gate_pins(names: &[String], inputs: usize) -> Option<Vec<usize>> {
    let u: Vec<String> = names.iter().map(|n| n.trim().to_ascii_uppercase()).collect();
    let find = |cands: &[&str]| -> Option<usize> {
        let hits: Vec<usize> = u.iter().enumerate().filter(|(_, n)| cands.contains(&n.as_str())).map(|(i, _)| i).collect();
        (hits.len() == 1).then(|| hits[0])
    };
    let out = find(&["Y", "OUT", "1Y", "Y1", "O", "OUTPUT", "Q", "X"])?;
    let mut pins = vec![];
    if inputs == 1 {
        pins.push(find(&["A", "IN", "1A", "A1", "IN1", "INPUT", "I"])?);
    } else {
        // the two-input name sets: A B | IN1 IN2 | 1A 1B | A1 B1 | I0 I1
        let sets: [[&str; 2]; 5] = [["A", "B"], ["IN1", "IN2"], ["1A", "1B"], ["A1", "B1"], ["I0", "I1"]];
        let (a, b) = sets.iter().find_map(|s| Some((find(&[s[0]])?, find(&[s[1]])?)))?;
        pins.push(a);
        pins.push(b);
    }
    pins.push(out);
    // every other pin is a supply or ground
    for (k, n) in u.iter().enumerate() {
        if !pins.contains(&k) && !matches!(role(n), Role::Supply | Role::Ground) {
            return None;
        }
    }
    Some(pins)
}

/// Truth table of the gate kind for inputs (a, b).
pub fn gate_out(kind: &str, a: bool, b: bool) -> bool {
    match kind {
        "not" => !a,
        "and" => a && b,
        "or" => a || b,
        "nand" => !(a && b),
        "nor" => !(a || b),
        "xor" => a != b,
        _ => false,
    }
}

/// Measure the vendor truth table at the family's supply; the number of rows that agree with the gate and the rows.
pub fn measure_gate(rig: &mut PinRig, names: &[String], g: &Gate, pins: &[usize]) -> Result<(usize, usize), NgFail> {
    let vdd = g.vdd;
    let mut src = vec![];
    // nodes: inputs a/b, output y, supply s, ground 0
    for (k, n) in names.iter().enumerate() {
        rig.nodes[k] = match role(n) {
            Role::Ground => "0".into(),
            Role::Supply => "vs".into(),
            _ => {
                if k == pins[pins.len() - 1] {
                    "y".into()
                } else if k == pins[0] {
                    "a".into()
                } else {
                    "b".into()
                }
            }
        };
    }
    src.push(format!("VS vs 0 DC {vdd}"));
    src.push("RL y 0 1Meg".to_string());
    let combos: Vec<(bool, bool)> = if g.inputs == 1 { vec![(false, false), (true, false)] } else { vec![(false, false), (true, false), (false, true), (true, true)] };
    let (mut ok, mut rows) = (0, 0);
    for (a, b) in combos {
        let mut s = src.clone();
        s.push(format!("VA a 0 DC {}", if a { vdd } else { 0.0 }));
        if g.inputs == 2 {
            s.push(format!("VB b 0 DC {}", if b { vdd } else { 0.0 }));
        }
        let p = rig.run("gate truth table", &s, ".op")?;
        let y = p.get("v(y)").and_then(|v| v.first().copied()).ok_or_else(|| nofail("no v(y) in the operating point"))?;
        rows += 1;
        let want = gate_out(g.kind, a, if g.buffer { a } else { b });
        if (want && y > 0.7 * vdd) || (!want && y < 0.3 * vdd) {
            ok += 1;
        }
    }
    Ok((ok, rows))
}

/// Propagation delay (s) from a rising 50 % edge on input A to the next 50 % edge of the output, with the other input held
/// so that the output follows A; None when it cannot be read or is not between 0 and 200 ns.
pub fn measure_tpd(rig: &mut PinRig, names: &[String], g: &Gate, pins: &[usize]) -> Option<f64> {
    let vdd = g.vdd;
    for (k, n) in names.iter().enumerate() {
        rig.nodes[k] = match role(n) {
            Role::Ground => "0".into(),
            Role::Supply => "vs".into(),
            _ => {
                if k == pins[pins.len() - 1] {
                    "y".into()
                } else if k == pins[0] {
                    "a".into()
                } else {
                    "b".into()
                }
            }
        };
    }
    let mut src = vec![format!("VS vs 0 DC {vdd}"), "RL y 0 1Meg".to_string(), "CL y 0 1p".to_string()];
    src.push(format!("VA a 0 PULSE(0 {vdd} 10n 0.5n 0.5n 200n 400n)"));
    if g.inputs == 2 {
        // the level of B that lets the output follow A
        src.push(format!("VB b 0 DC {}", if matches!(g.kind, "and" | "nand") { vdd } else { 0.0 }));
    }
    let p = rig.run("gate delay", &src, ".tran 0.2n 120n").ok()?;
    let (a, y) = (p.get("v(a)")?, p.get("v(y)")?);
    let cross = |v: &Vec<f64>, from: usize| -> Option<f64> {
        let h = 0.5 * vdd;
        (from.max(1)..v.len()).find(|&k| (v[k - 1] - h) * (v[k] - h) <= 0.0 && v[k] != v[k - 1]).map(|k| p.x[k - 1] + (p.x[k] - p.x[k - 1]) * (h - v[k - 1]) / (v[k] - v[k - 1]))
    };
    let ta = cross(a, 1)?;
    let ia = p.x.iter().position(|&x| x >= ta)?;
    let tb = cross(y, ia.saturating_sub(1))?;
    let d = tb - ta;
    (d > 0.0 && d <= 200e-9).then_some(d)
}

/// The record of a verified gate.
pub fn gate_record(job: &EquivJob, g: &Gate, pins: &[usize], tpd: Option<f64>) -> EquivOut {
    // engine pin order: not: in, out; two-input: in1, in2, out. A buffer (and) takes its one input on both pins.
    let map: Vec<usize> = if g.buffer { vec![pins[0], pins[0], pins[1]] } else { pins.to_vec() };
    let mut p: BTreeMap<String, f64> = BTreeMap::new();
    p.insert("vdd".into(), g.vdd);
    if let Some(d) = tpd {
        p.insert("tpd".into(), sig(d));
    }
    let how = format!(
        "{}{} gate from the part name, truth table checked against the vendor model at {} V; the live block has its own supply value and a threshold at half of it, delay {}",
        if g.buffer { "buffer as " } else { "" },
        g.kind.to_ascii_uppercase(),
        g.vdd,
        match tpd {
            Some(d) => format!("{}s measured at 1 pF", eng(d).trim()),
            None => "10 ns (default)".to_string(),
        }
    );
    EquivOut {
        id: job.id.clone(),
        mpn: job.mpn.clone(),
        kind: job.kind.clone(),
        status: "fit".into(),
        family: "logic".into(),
        equiv: Some(json!({ "type": g.kind, "p": p, "pins": map })),
        err: 0.0,
        max: 0.0,
        band: (0.0, 0.0),
        how,
        ..Default::default()
    }
}

// ------------------------------------------------------------------------------------------------------ generic N-port

/// Supply voltage to bias a part with, from its name or its pin names (5 V unless it says 3.3 / 12 ...).
fn test_supply(mpn: &str, names: &[String]) -> f64 {
    let m = mpn.to_ascii_uppercase();
    if m.contains("3V3") || m.contains("3.3") || m.contains("-33") || m.contains("LV") {
        return 3.3;
    }
    if names.iter().any(|n| n.to_ascii_uppercase().contains("3V3")) {
        return 3.3;
    }
    5.0
}

/// Measure the loading of a part at 5 V (or 3.3 V): supply current and input conductances.
pub fn measure_nport(job: &EquivJob, rig: &mut PinRig, names: &[String]) -> Result<EquivOut, NgFail> {
    let roles: Vec<Role> = names.iter().map(|n| role(n)).collect();
    let vs = test_supply(&job.mpn, names);
    let supplies: Vec<usize> = (0..names.len()).filter(|&k| roles[k] == Role::Supply).collect();
    let grounds: Vec<usize> = (0..names.len()).filter(|&k| roles[k] == Role::Ground).collect();
    let gnd_pin = grounds.first().copied();
    let mut src = vec![];
    for k in 0..names.len() {
        rig.nodes[k] = match roles[k] {
            Role::Ground => "0".into(),
            Role::Supply => {
                src.push(format!("VS{k} n{k} 0 DC {vs}"));
                format!("n{k}")
            }
            _ => {
                // through 100 Ohm: a pin that is an output (an ideal source in the model) must not meet a second ideal source
                src.push(format!("VN{k} s{k} 0 DC {}", vs / 2.0));
                src.push(format!("RN{k} s{k} n{k} {SERIES_R}"));
                format!("n{k}")
            }
        };
    }
    let p = rig.run("nport op", &src, ".op")?;
    let cur = |p: &Plot, name: &str| p.get(&format!("i({name})")).and_then(|v| v.first().copied());
    let mut branches: BTreeMap<String, f64> = BTreeMap::new();
    let mut iq_total = 0.0;
    for &k in &supplies {
        // a source delivering current has a negative branch current
        let iq = -cur(&p, &format!("vs{k}")).ok_or_else(|| nofail("no supply current in the operating point"))?;
        if iq.is_finite() && iq > 1e-9 {
            let g = (iq / vs).min(1.0);
            let key = match gnd_pin {
                Some(gp) => format!("g{k}_{gp}"),
                None => format!("g{k}_n"),
            };
            *branches.entry(key).or_insert(0.0) += g;
            iq_total += iq;
        }
    }
    // input conductances: slope of the pin current for +-0.1 V around the bias
    let mut inputs = 0;
    let mut others = 0;
    if names.len() <= 40 {
        for k in 0..names.len() {
            if matches!(roles[k], Role::Ground | Role::Supply) {
                continue;
            }
            let mid = vs / 2.0;
            let r = rig.run("nport input", &src, &format!(".dc VN{k} {} {} 0.1", mid - 0.1, mid + 0.1));
            let r = match r {
                Ok(r) => r,
                Err(f) if f.fatal => return Err(f),
                Err(_) => {
                    others += 1;
                    continue;
                }
            };
            let Some(i) = r.get(&format!("i(vn{k})")) else { continue };
            if i.len() < 3 {
                continue;
            }
            let gs = -(i[i.len() - 1] - i[0]) / 0.2;
            // conductance of the pin itself: the source sees it behind the series resistor
            let g = if gs < 0.0 { f64::NAN } else if gs * SERIES_R < 0.99 { gs / (1.0 - gs * SERIES_R) } else { f64::INFINITY };
            if g.is_finite() && g <= INPUT_G_MAX {
                let key = match gnd_pin {
                    Some(gp) => format!("g{k}_{gp}"),
                    None => format!("g{k}_n"),
                };
                // below 1 pS an input is open; a negative slope (an output sourcing into the bias) is not an input
                if g >= 1e-12 {
                    branches.insert(key, g);
                    inputs += 1;
                } else {
                    inputs += 1;
                }
            } else {
                others += 1;
            }
        }
    }
    let p: BTreeMap<String, f64> = branches.into_iter().map(|(k, v)| (k, sig(v))).collect();
    let how = format!(
        "generic loading model measured at {} V with the inputs at half supply: supply current {}A{}, {} high-impedance input{} loaded, {} pin{} left open; it does not compute the part's function",
        vs,
        eng(iq_total),
        if supplies.len() > 1 { format!(" over {} supply pins", supplies.len()) } else { String::new() },
        inputs,
        if inputs == 1 { "" } else { "s" },
        others,
        if others == 1 { "" } else { "s" }
    );
    Ok(EquivOut {
        id: job.id.clone(),
        mpn: job.mpn.clone(),
        kind: job.kind.clone(),
        status: "fit".into(),
        family: "nport".into(),
        equiv: Some(json!({ "type": "nport", "p": p })),
        err: 0.0,
        max: 0.0,
        band: (0.0, 0.0),
        how,
        ..Default::default()
    })
}

// ------------------------------------------------------------------------------------------------------ entry

/// True when the live engine already gives the part an equivalent from its pin names (`auto_equiv`: gate drivers,
/// phototransistor optocouplers, triacs, SCRs, fixed regulators): no stored record is needed.
pub fn engine_covers(mpn: &str, pins: &[String]) -> bool {
    if pins.iter().any(|n| n.contains(':') || n.contains(char::is_whitespace)) {
        return false;
    }
    let mut p = serde_json::Map::new();
    p.insert("pinout".into(), Value::from(pins.iter().map(|n| format!("{n}:l")).collect::<Vec<_>>().join(" ")));
    p.insert("model".into(), Value::from(mpn));
    let part = bs_engine::Part { id: "U1".into(), kind: "subckt".into(), variant: None, pins: vec![[0, 0]; pins.len()], nets: (1..=pins.len()).collect(), p };
    bs_engine::devices::subckt::auto_equiv(&part).is_some()
}

/// Which family a catalog entry goes to first, from its mpn and pin names.
pub fn classify(mpn: &str, pins: &[String]) -> &'static str {
    if mos_nodes(pins).is_some() {
        "mos"
    } else if gate_of(mpn, pins).is_some() {
        "logic"
    } else {
        "nport"
    }
}

/// Measure one multi-pin subcircuit in `rig` (the rig's nodes are one per pin; they are set here).
pub fn measure(job: &EquivJob, rig: &mut PinRig, names: &[String]) -> Result<EquivOut, NgFail> {
    let mode = if job.mode == "multi" { classify(&job.mpn, names) } else { job.mode.as_str() };
    let mut why: Option<String> = None;
    if mode == "mos" {
        if let Some((nodes, d, g, s, thermal)) = mos_nodes(names) {
            rig.nodes = nodes;
            match measure_mos(rig, thermal) {
                Ok(data) => match fit_mos(&data.curves) {
                    Some(f) => match mos_record(job, &data, &f, [d, g, s]) {
                        Ok(o) => return Ok(o),
                        Err(m) => why = Some(m),
                    },
                    None => why = Some("mos-no-fit: no level-1 fit could be started from the measured curves".into()),
                },
                Err(f) => {
                    if f.fatal || rig.dead {
                        return Err(f);
                    }
                    why = Some(format!("mos-run: {}", f.message.chars().take(160).collect::<String>()));
                }
            }
        } else {
            why = Some("mos-pins: the pins are not a drain, a gate and a source".into());
        }
    } else if mode == "logic" {
        if let Some(g) = gate_of(&job.mpn, names) {
            let pins = gate_pins(names, g.inputs).unwrap();
            rig.nodes = vec!["0".into(); names.len()];
            match measure_gate(rig, names, &g, &pins) {
                Ok((ok, rows)) if ok == rows => {
                    let tpd = measure_tpd(rig, names, &g, &pins);
                    return Ok(gate_record(job, &g, &pins, tpd));
                }
                Ok((ok, rows)) => why = Some(format!("logic-mismatch: the vendor model gives the {} truth table in {ok} of {rows} rows", g.kind)),
                Err(f) => {
                    if f.fatal || rig.dead {
                        return Err(f);
                    }
                    why = Some(format!("logic-run: {}", f.message.chars().take(160).collect::<String>()));
                }
            }
        }
    }
    // the generic N-port is the fallback of every family
    rig.nodes = vec!["0".into(); names.len()];
    let mut o = measure_nport(job, rig, names)?;
    if let Some(w) = why {
        o.how = format!("{}; no specific model ({w})", o.how);
    }
    Ok(o)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(s: &str) -> Vec<String> {
        s.split_whitespace().map(|x| x.to_string()).collect()
    }

    #[test]
    fn level_one_curves_give_back_their_parameters() {
        // vto 3 V, kp 20 A/V², lambda 0.02, rd 5 mohm: a 60 V part
        let (vto, kp, lam, rd) = (3.0, 20.0, 0.02, 0.005);
        let tr: Vec<(f64, f64)> = (0..=120).map(|k| k as f64 * 0.1).map(|v| (v, mos1_id_rd(v, 0.1, vto, kp, lam, rd))).collect();
        let mut curves = vec![Curve { fixed: 0.1, transfer: true, pts: tr, weight: 1.5 }];
        for vg in [3.5, 4.5, 8.0] {
            let pts: Vec<(f64, f64)> = (0..=100).map(|k| k as f64 * 0.1).map(|v| (v, mos1_id_rd(vg, v, vto, kp, lam, rd))).collect();
            curves.push(Curve { fixed: vg, transfer: false, pts, weight: 0.7 });
        }
        let f = fit_mos(&curves).expect("fit");
        assert!((f.vto - 3.0).abs() < 0.05, "vto {}", f.vto);
        assert!((f.kp / 20.0 - 1.0).abs() < 0.05, "kp {}", f.kp);
        assert!((f.lambda / 0.02 - 1.0).abs() < 0.25, "lambda {}", f.lambda);
        assert!((f.rd / 0.005 - 1.0).abs() < 0.15, "rd {}", f.rd);
        assert!(f.rms < 0.01 && f.rds_err < 0.01, "{f:?}");
    }

    #[test]
    fn a_velocity_saturated_curve_is_fitted_with_an_error_not_refused() {
        // Id linear in Vgs above threshold (short-channel power MOSFET): level 1 is a square law
        let vendor = |vgs: f64, vds: f64| -> f64 {
            let i = (30.0 * (vgs - 3.0)).max(0.0);
            i * (vds / (vds + 1.0)).min(1.0)
        };
        let tr: Vec<(f64, f64)> = (0..=100).map(|k| k as f64 * 0.1).map(|v| (v, vendor(v, 0.1))).collect();
        let mut curves = vec![Curve { fixed: 0.1, transfer: true, pts: tr, weight: 1.5 }];
        for vg in [4.0, 6.0, 10.0] {
            curves.push(Curve { fixed: vg, transfer: false, pts: (0..=100).map(|k| k as f64 * 0.1).map(|v| (v, vendor(vg, v))).collect(), weight: 0.7 });
        }
        let f = fit_mos(&curves).expect("fit");
        assert!(f.rms > 0.02 && f.rms < 0.9, "rms {}", f.rms);
    }

    #[test]
    fn pin_names_give_the_roles() {
        assert_eq!(role("DRAIN"), Role::Drain);
        assert_eq!(role("source_k"), Role::SourceAlias);
        assert_eq!(role("Tj"), Role::Thermal);
        assert_eq!(role("AGND"), Role::Ground);
        assert_eq!(role("VCC"), Role::Supply);
        assert_eq!(role("OEZ"), Role::Other);
        // drain gate source + Kelvin + two thermal pins: a MOSFET; a D G S S1 S2 TJ TC part too
        assert!(mos_nodes(&names("drain gate source source_k Tj Tcase")).is_some());
        let (nodes, d, g, s, th) = mos_nodes(&names("D G S1 S2 TJ TC")).unwrap();
        assert_eq!((d, g, s, th), (0, 1, 2, true));
        assert_eq!(nodes, ["d", "g", "0", "0", "t", "t"]);
        // an extra pin of unknown meaning keeps it out
        assert!(mos_nodes(&names("drain gate source EN")).is_none());
        assert_eq!(classify("IPB100N06", &names("drain gate source Tj Tcase")), "mos");
        assert_eq!(classify("SN74AC08", &names("Y A B VCC AGND")), "logic");
        assert_eq!(classify("LM358", &names("IN+ IN- OUT V+ V-")), "nport");
    }

    #[test]
    fn gate_functions_come_from_the_part_name_and_the_pins() {
        let g = |m: &str, p: &str| gate_of(m, &names(p));
        assert_eq!(g("SN74AC00", "Y A B VCC AGND").unwrap(), Gate { kind: "nand", inputs: 2, vdd: 5.0, buffer: false });
        assert_eq!(g("SN74AC04", "Y A VCC AGND").unwrap().kind, "not");
        assert_eq!(g("CD74HC86", "Y A B VCC AGND").unwrap().kind, "xor");
        assert_eq!(g("74LVC1G08", "A B Y VCC GND").unwrap().vdd, 3.3);
        assert_eq!(g("5402", "IN1 IN2 OUT").unwrap().kind, "nor");
        assert_eq!(g("54L00", "A B Y").unwrap().kind, "nand");
        assert_eq!(g("74HC00A", "A1 B1 Y1").unwrap().kind, "nand");
        assert_eq!(g("74AC244", "Y A OEZ VCC AGND"), None, "tri-state buffers are not plain gates");
        assert_eq!(g("74AC10", "Y A B C VCC AGND"), None, "three inputs: no engine block");
        assert_eq!(g("SN74AC07", "Y A VCC AGND").unwrap(), Gate { kind: "and", inputs: 1, vdd: 5.0, buffer: true });
        assert_eq!(g("AND2", "A B Y VDD VSS").unwrap().kind, "and");
        // the function field is the digits after the family letters
        assert_eq!(function_code("SN74ALVC08"), Some((8, 3.3)));
        assert_eq!(function_code("LM358"), None);
        // pins: two inputs then the output
        assert_eq!(gate_pins(&names("Y A B VCC AGND"), 2), Some(vec![1, 2, 0]));
        assert_eq!(gate_pins(&names("1A 1B 1Y"), 2), Some(vec![0, 1, 2]));
        assert!(gate_out("xor", true, false) && !gate_out("nand", true, true) && gate_out("nor", false, false));
        // a buffer takes its one input on both engine pins
        let job = EquivJob { id: "x".into(), mpn: "SN74AC07".into(), kind: "logic".into(), path: Default::default(), line: 0, native_only: false, mode: "multi".into() };
        let o = gate_record(&job, &g("SN74AC07", "Y A VCC AGND").unwrap(), &[1, 0], None);
        assert_eq!(o.equiv.unwrap()["pins"], json!([1, 1, 0]));
    }

    /// The record a MOSFET fit produces is accepted by the live engine, and the engine's drain current at Vgs = 10 V,
    /// Vds = 0.1 V and at 5 V / 4 V (saturation) is the one of the level-1 equations the fit used.
    #[test]
    fn a_mosfet_record_runs_in_the_engine_with_the_fitted_currents() {
        let (vto, kp, lam, rd) = (3.0, 20.0, 0.02, 0.005);
        let tr: Vec<(f64, f64)> = (0..=120).map(|k| k as f64 * 0.1).map(|v| (v, mos1_id_rd(v, 0.1, vto, kp, lam, rd))).collect();
        let mut curves = vec![Curve { fixed: 0.1, transfer: true, pts: tr, weight: 1.5 }];
        for vg in [3.5, 4.5, 8.0] {
            curves.push(Curve { fixed: vg, transfer: false, pts: (0..=100).map(|k| k as f64 * 0.1).map(|v| (v, mos1_id_rd(vg, v, vto, kp, lam, rd))).collect(), weight: 0.7 });
        }
        let f = fit_mos(&curves).unwrap();
        let data = MosData { vds_cap: 24.0, ciss: 2.1e-9, crss: 1e-10, coss: 5e-10, vf: Some((0.72, 1.0)), vf10: Some(0.8), ..Default::default() };
        let job = EquivJob { id: "x".into(), mpn: "MYFET".into(), kind: "other".into(), path: Default::default(), line: 0, native_only: false, mode: "multi".into() };
        let o = mos_record(&job, &data, &f, [0, 1, 2]).unwrap();
        let e = o.equiv.clone().unwrap();
        for (vgs, vds) in [(10.0, 0.1), (5.0, 4.0)] {
            let doc = json!({ "bsc": 1, "name": "t", "parts": [
                { "id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": { "v": vgs } },
                { "id": "V2", "type": "vdc", "pins": [[8, 0], [0, 4]], "p": { "v": vds } },
                { "id": "U1", "type": "subckt", "pins": [[8, 0], [0, 0], [0, 4]], "p": { "model": "MYFET", "modelId": "x", "pinout": "drain:t gate:l source:b",
                  "equiv": { "type": e["type"], "variant": e["variant"], "p": e["p"], "pins": e["pins"], "approx": true, "how": o.how } } },
                { "id": "G", "type": "gnd", "pins": [[0, 4]] }], "wires": [], "labels": [] });
            let c = bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|d| d.message.clone()).collect::<Vec<_>>()));
            assert!(!c.diags.iter().any(|d| d.severity == bs_engine::Severity::Error), "{:#?}", c.diags);
            let op = bs_engine::analysis::op(&c).unwrap();
            let k = op.part_ids.iter().position(|i| i == "U1").unwrap();
            let want = mos1_id_rd(vgs, vds, f.vto, f.kp, f.lambda, f.rd);
            let got = op.pin_i[k][0];
            assert!((got / want - 1.0).abs() < 0.03, "Vgs {vgs} Vds {vds}: engine {got} A, level-1 {want} A");
        }
    }

    /// Every multi-pin record of a finished run (`BSPICE_EQUIV_DIR=<model-equiv folder> cargo test -p bs-models --lib
    /// multi_records_load -- --ignored`) builds in the live engine with every pin on a 1 Mohm resistor to ground and the
    /// first pin at 1 V, and solves an operating point without errors.
    #[test]
    #[ignore]
    fn multi_records_load_in_the_engine() {
        let Some(dir) = std::env::var_os("BSPICE_EQUIV_DIR") else { return };
        let all = crate::equiv::load_previous(std::path::Path::new(&dir));
        let (mut n, mut bad) = (0, vec![]);
        for o in all.values().filter(|o| o.status == "fit" && matches!(o.family.as_str(), "nmos" | "pmos" | "not" | "and" | "or" | "nand" | "nor" | "xor" | "nport")) {
            let e = o.equiv.as_ref().unwrap();
            let mut npins = e.get("pins").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64()).max().map_or(0, |m| m as usize + 1)).unwrap_or(0);
            if let Some(pm) = e["p"].as_object() {
                for k in pm.keys() {
                    if let Some(r) = k.strip_prefix('g') {
                        for part in r.split('_') {
                            if let Ok(i) = part.parse::<usize>() {
                                npins = npins.max(i + 1);
                            }
                        }
                    }
                }
            }
            let npins = npins.max(3);
            let mut parts = vec![json!({ "id": "G", "type": "gnd", "pins": [[0, 4]] }), json!({ "id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": { "v": 1 } })];
            let pinout: Vec<String> = (0..npins).map(|i| format!("P{i}:l")).collect();
            let pins: Vec<Value> = (0..npins).map(|i| if i == 0 { json!([0, 0]) } else { json!([8 * i as i32, 0]) }).collect();
            for i in 1..npins {
                parts.push(json!({ "id": format!("R{i}"), "type": "res", "pins": [[8 * i as i32, 0], [0, 4]], "p": { "r": 1e6 } }));
            }
            parts.push(json!({ "id": "U1", "type": "subckt", "pins": pins, "p": { "model": "X", "modelId": "x", "pinout": pinout.join(" "), "equiv": { "type": e["type"], "variant": e.get("variant").cloned().unwrap_or(Value::Null), "p": e["p"], "pins": e.get("pins").cloned().unwrap_or(Value::Null), "approx": true, "how": o.how } } }));
            let mut part_obj = parts.pop().unwrap();
            if part_obj["p"]["equiv"]["variant"].is_null() {
                part_obj["p"]["equiv"].as_object_mut().unwrap().remove("variant");
            }
            if part_obj["p"]["equiv"]["pins"].is_null() {
                part_obj["p"]["equiv"].as_object_mut().unwrap().remove("pins");
            }
            parts.push(part_obj);
            let doc = json!({ "bsc": 1, "name": "t", "parts": parts, "wires": [], "labels": [] });
            n += 1;
            let r = bs_engine::load(&doc.to_string()).map_err(|d| format!("{:?}", d.first().map(|d| d.message.clone()))).and_then(|c| bs_engine::analysis::op(&c).map(|_| ()).map_err(|d| format!("{:?}", d.first().map(|d| d.message.clone()))));
            if let Err(m) = r {
                bad.push(format!("{} ({}): {m}", o.mpn, o.family));
            }
        }
        eprintln!("{n} multi-pin records, {} failed", bad.len());
        for b in bad.iter().take(30) {
            eprintln!("  {b}");
        }
        assert!(bad.is_empty(), "{} of {n} records do not load", bad.len());
    }

    /// End to end through ngspice: a power MOSFET subcircuit with Kelvin and thermal pins, a NAND gate and an amplifier.
    #[test]
    fn worker_fits_a_mosfet_a_gate_and_an_amplifier_through_ngspice() {
        if bs_ngspice::NgSpice::get(None).is_err() {
            eprintln!("ngspice.dll not found: skipped");
            return;
        }
        let dir = std::env::temp_dir().join(format!("bs-equiv-multi-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("m.lib");
        std::fs::write(
            &file,
            "* multi-pin test models
.SUBCKT MYFET drain gate source source_k Tj Tcase
M1 d1 g1 source source NM W=1 L=1
.MODEL NM NMOS(LEVEL=1 VTO=3 KP=20 LAMBDA=0.02)
Rd drain d1 5m
Rg gate g1 2
Cgs g1 source 2n
Cgd g1 d1 100p
Dbody source drain DB
.MODEL DB D(IS=1e-12 N=1 RS=4m)
Rk source_k source 1m
Rt Tj Tcase 1
.ENDS MYFET
.SUBCKT SN74AC00 Y A B VCC GND
BY Y GND V = {V(VCC,GND)} * ((V(A,GND) > V(VCC,GND)/2 && V(B,GND) > V(VCC,GND)/2) ? 0 : 1)
.ENDS SN74AC00
.SUBCKT MYAMP INP INN OUT VCC GND
Rin INP GND 10Meg
Rin2 INN GND 10Meg
Iq VCC GND 2m
E1 OUT GND VALUE = {1000*(V(INP,GND)-V(INN,GND))}
.ENDS MYAMP
",
        )
        .unwrap();
        let mut w = crate::equiv::EquivWorker::new(vec![]);
        let job = |name: &str, line: usize| EquivJob { id: name.into(), mpn: name.into(), kind: "other".into(), path: file.clone(), line, native_only: false, mode: "multi".into() };
        let o = w.run(&job("MYFET", 2));
        assert_eq!(o.status, "fit", "{}", o.reason);
        assert_eq!(o.family, "mos", "{}", o.how);
        let e = o.equiv.as_ref().unwrap();
        assert_eq!((e["type"].as_str(), e["variant"].as_str()), (Some("nmos"), Some("power")));
        assert_eq!(e["pins"], json!([0, 1, 2]));
        let p = &e["p"];
        assert!((p["vto"].as_f64().unwrap() - 3.0).abs() < 0.25, "{p}");
        assert!((p["kp"].as_f64().unwrap() / 20.0 - 1.0).abs() < 0.2, "{p}");
        assert!((p["rd"].as_f64().unwrap() / 0.005 - 1.0).abs() < 0.4, "{p}");
        assert!(p["cgd"].as_f64().unwrap() > 50e-12 && p["cgd"].as_f64().unwrap() < 200e-12, "{p}");
        assert!(p["cgs"].as_f64().unwrap() > 1e-9 && p["cgs"].as_f64().unwrap() < 3e-9, "{p}");
        assert!(o.err < 0.1, "rms {}", o.err);
        let o = w.run(&job("SN74AC00", 14));
        assert_eq!(o.status, "fit", "{}", o.reason);
        assert_eq!(o.family, "logic", "{}", o.how);
        let e = o.equiv.as_ref().unwrap();
        assert_eq!((e["type"].as_str(), &e["pins"]), (Some("nand"), &json!([1, 2, 0])));
        let o = w.run(&job("MYAMP", 17));
        assert_eq!(o.status, "fit", "{}", o.reason);
        assert_eq!(o.family, "nport");
        let p = &o.equiv.as_ref().unwrap()["p"];
        // 2 mA at 5 V on VCC (pin 3) to GND (pin 4): 0.4 mS; the 10 Mohm inputs: 100 nS to GND
        assert!((p["g3_4"].as_f64().unwrap() / 4e-4 - 1.0).abs() < 0.05, "{p}");
        assert!((p["g0_4"].as_f64().unwrap() / 1e-7 - 1.0).abs() < 0.2, "{p}");
        assert!(p.get("g2_4").is_none(), "the output is left open: {p}");
        std::fs::remove_dir_all(&dir).ok();
    }
}
