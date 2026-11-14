//! Datasheet figures that set model parameters (BetterSPICE 0.6.1): a part gives what its datasheet states and the model
//! parameters that are not given are solved from it. A part that gives none of the figures is untouched (nothing in
//! `Pr::new` changes for it), and a parameter the part gives itself always wins over a solved one.
//!
//! * `led`: `vf` (V) at `if_test` (A, 20 mA) sets IS (with N and RS, given or the colour defaults) so the diode passes that
//!   point; an `iv` curve ([[V, I]] in SI units, at least two points above 0 A) sets IS and N by a least-squares line
//!   through ln I against V - I RS (N is kept when it is given).
//! * `diode` (every variant but `tvs_bi`): `vf` at `if_test` (10 mA) sets IS like the LED; `ir` (the reverse leakage) sets the
//!   recombination current ISR. The model freezes that term at -3 N Vt in reverse, so the leakage is flat for any reverse
//!   voltage above a few Vt: Ir = IS + ISR (1 - exp(-3 N / NR)) g, g = ((1 + 3 N Vt / VJ)^2 + 0.005)^(M/2) (ngspice dioload.c).
//!   NR is 30 unless given: a small NR would put ISR exp(Vf / (NR Vt)) into the forward current (about 26 Ir at 0.7 V with 30,
//!   against a few thousand with the default 2). ISR given wins.
//! * `nmos`, `pmos`: `rdson` (ohm) at `vgs_rds` (V, 10) sets KP so the channel plus RD and RS gives that resistance at a
//!   small drain voltage; `rdson2` at `vgs_rds2` (V, 4.5) as well sets VTO when it is not given.

use super::{Pr, KOQ, REFTEMP};
use crate::circuit::Part;
use crate::math::CrMath as _;

/// The model temperature's thermal voltage kT/q (tnom, else 27 C).
fn vt_of(pr: &Pr) -> f64 {
    KOQ * pr.get(&["tnom", "tref"]).map(|t| t + super::CTOK).unwrap_or(REFTEMP)
}

pub(super) fn solve(p: &Part, pr: &mut Pr) {
    match p.kind.as_str() {
        "led" => led(p, pr),
        "diode" if p.variant.as_deref() != Some("tvs_bi") => diode(p, pr),
        "nmos" | "pmos" => mosfet(p, pr),
        _ => {}
    }
}

fn led(p: &Part, pr: &mut Pr) {
    if pr.get(&["is", "js"]).is_some() {
        return;
    }
    // colour defaults of DiodeModel::from_part
    let d = match p.str("color").unwrap_or("red").to_ascii_lowercase().as_str() {
        "orange" | "yellow" | "amber" => (1.9, 2.0),
        "green" => (2.0, 2.0),
        "blue" | "white" | "uv" | "violet" | "pink" => (2.6, 2.0),
        "ir" | "infrared" => (1.6, 1.0),
        _ => (1.9, 2.0),
    };
    let rs = pr.or(&["rs"], d.1);
    let vt = vt_of(pr);
    let pts: Vec<(f64, f64)> = crate::devices::curve::points(p, "iv").into_iter().filter(|q| q.1 > 0.0).map(|q| (q.0 - q.1 * rs, q.1.cr_ln())).collect();
    if pts.len() >= 2 {
        let nn = pts.len() as f64;
        let (mx, my) = (pts.iter().map(|q| q.0).sum::<f64>() / nn, pts.iter().map(|q| q.1).sum::<f64>() / nn);
        if let Some(n) = pr.get(&["n"]) {
            // N given: only IS, the mean offset of ln I from the ideal slope
            let a = pts.iter().map(|q| q.1 - q.0 / (n * vt)).sum::<f64>() / nn;
            pr.kv.push(("is".into(), a.cr_exp()));
            return;
        }
        let sxx: f64 = pts.iter().map(|q| (q.0 - mx) * (q.0 - mx)).sum();
        let sxy: f64 = pts.iter().map(|q| (q.0 - mx) * (q.1 - my)).sum();
        if sxx > 0.0 && sxy > 0.0 {
            let b = sxy / sxx;
            pr.kv.push(("n".into(), 1.0 / (b * vt)));
            pr.kv.push(("is".into(), (my - b * mx).cr_exp()));
            return;
        }
    }
    if let Some(vf) = pr.get(&["vf"]) {
        let it = pr.or(&["if_test"], 0.02);
        let n = pr.or(&["n"], d.0);
        let vj = vf - it * rs;
        if vf > 0.0 && it > 0.0 && vj > 0.0 && n > 0.0 {
            pr.kv.push(("is".into(), it / ((vj / (n * vt)).cr_exp() - 1.0)));
        }
    }
}

fn diode(_p: &Part, pr: &mut Pr) {
    let vt = vt_of(pr);
    let (n, rs) = (pr.or(&["n"], 1.0), pr.or(&["rs"], 0.0));
    if pr.get(&["is", "js"]).is_none() {
        if let Some(vf) = pr.get(&["vf"]) {
            let it = pr.or(&["if_test"], 0.01);
            let vj = vf - it * rs;
            if vf > 0.0 && it > 0.0 && vj > 0.0 && n > 0.0 {
                pr.kv.push(("is".into(), it / ((vj / (n * vt)).cr_exp() - 1.0)));
            }
        }
    }
    if let Some(ir) = pr.get(&["ir"]).filter(|x| *x > 0.0) {
        if pr.get(&["isr"]).is_some() {
            return;
        }
        let nr = pr.or(&["nr"], 30.0);
        let is = pr.get(&["is", "js"]).unwrap_or(1e-14);
        let vj = pr.or(&["vj", "pb"], 1.0);
        let m = pr.or(&["m", "mj"], 0.5);
        let gen = ((1.0 + 3.0 * n * vt / vj).cr_powi(2) + 0.005).cr_powf(m / 2.0);
        let isr = (ir - is) / ((1.0 - (-3.0 * n / nr).cr_exp()) * gen);
        if isr > 0.0 && isr.is_finite() {
            pr.kv.push(("isr".into(), isr));
            if pr.get(&["nr"]).is_none() {
                pr.kv.push(("nr".into(), nr));
            }
        }
    }
}

fn mosfet(p: &Part, pr: &mut Pr) {
    let Some(r1) = pr.get(&["rdson"]).filter(|r| *r > 0.0) else { return };
    if pr.get(&["kp"]).is_some() {
        return;
    }
    let vdmos = super::is_vdmos(p);
    let (rd, rs) = (pr.or(&["rd"], 0.0), pr.or(&["rs"], 0.0));
    let pmos = p.kind == "pmos";
    let (v1, v2) = (pr.or(&["vgs_rds"], 10.0).abs(), pr.or(&["vgs_rds2"], 4.5).abs());
    let (c1, c2) = ((r1 - rd - rs).max(1e-9), pr.get(&["rdson2"]).map(|r| (r - rd - rs).max(1e-9)));
    // the threshold: given, else solved from the two figures, else the model default
    let mut vto = pr.get(&["vto", "vt0", "vth0"]).map(f64::abs);
    if vto.is_none() {
        if let Some(c2) = c2 {
            if c2 > c1 && v1 > v2 {
                let v = (c1 * v1 - c2 * v2) / (c1 - c2);
                if v > 0.0 && v < v2 {
                    vto = Some(v);
                    pr.kv.push(("vto".into(), if pmos { -v } else { v }));
                }
            }
        }
    }
    let vth = vto.unwrap_or(if vdmos { 3.0 } else { 2.0 });
    let vgst = v1 - vth;
    if vgst <= 0.0 {
        return;
    }
    let m = pr.or(&["mult", "m"], 1.0);
    // small-signal triode conductance beta vgst / (1 + theta vgst) (theta: VDMOS and level 3), beta = kp m W / L (levels 1 to 3)
    let theta = if vdmos || pr.or(&["level"], 1.0) == 3.0 { pr.or(&["theta"], 0.0) } else { 0.0 };
    let wl = if vdmos { 1.0 } else { pr.or(&["w"], 1e-4) / pr.or(&["l"], 1e-4) };
    let kp = (1.0 + theta * vgst) / (c1 * vgst * m * wl);
    if kp.is_finite() && kp > 0.0 {
        pr.kv.push(("kp".into(), kp));
    }
}
