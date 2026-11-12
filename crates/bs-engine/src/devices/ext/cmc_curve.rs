//! `cmc` characterised from datasheet curves: impedance against frequency in common mode (`zcm`) and, where the datasheet
//! has it, in differential mode (`zdm`), each as rows `[f, |Z|]` or `[f, |Z|, R, X]` in Hz and ohm, and the inductance
//! against DC current (`lidc`, rows `[I, L]`). The curves are fitted to a passive RLC network that the live engine and the
//! ngspice export both run in the time domain. Formulas and limits: docs/COMMON_MODE_CHOKE.md.
//!
//! # The network
//!
//! Per winding: its DC resistance, then the differential-mode network `Zo`, then an ideal turns ratio 1 onto a common
//! node `M`, where the common-mode network `Zm` hangs to ground:
//!
//! ```text
//!   a_k --[Rdc]--[Zo]-- x_k --E(vM)-- b_k          i_k enters a_k (dots at a), F feeds i_k into M
//!   M --[Zm]-- ground
//! ```
//!
//! Differential current (`i1 = -i2`) leaves M alone: each winding sees `Rdc + Zo`, the pair `2 (Rdc + Zo)`. Common-mode
//! current (`i1 = i2 = i`) puts `2 i` through `Zm`: each winding sees `Rdc + Zo + 2 Zm` (the measured `zcm`). Both `Zo`
//! and `Zm` are Foster networks, a series of cells each made of a resistor, an inductor and a capacitor in parallel, so
//! every element is positive: the network is passive and its poles are in the left half plane, whatever the data.
//!
//! # The fit
//!
//! Magnitudes only (a datasheet plot) leave the phase open: it is rebuilt from the magnitude with Bode's gain-phase
//! relation (a minimum-phase impedance, which a passive network without delay is), and the UI says so. Rows with R and X
//! give the phase directly. The cells are fitted by Levenberg-Marquardt on log |Z| and the phase, in the log of each
//! element, one cell at a time until the error is small (at most four).

use crate::math::CrMath as _;
use std::f64::consts::PI;

use serde_json::Value;

use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::devices::ext::common::Coil;
use crate::diag::{codes, Diag};
use crate::engine::{LoadCtx, Setup, States};
use crate::params::parse_value;

/// Is a curve entered on this part (the part then runs as the fitted network)?
pub fn has_curve(p: &Part) -> bool {
    p.p.get("zcm").is_some_and(|v| v.as_array().is_some_and(|a| !a.is_empty()))
}

// ---------------------------------------------------------------- complex helper

#[derive(Clone, Copy, Debug)]
struct Cx(f64, f64);
impl Cx {
    fn add(self, o: Cx) -> Cx {
        Cx(self.0 + o.0, self.1 + o.1)
    }
    fn inv(self) -> Cx {
        let d = self.0 * self.0 + self.1 * self.1;
        Cx(self.0 / d, -self.1 / d)
    }
    fn abs(self) -> f64 {
        self.0.cr_hypot(self.1)
    }
    fn arg(self) -> f64 {
        self.1.cr_atan2(self.0)
    }
}

// ---------------------------------------------------------------- curves

/// A table as entered: `f` rising (Hz), `z` = |Z| (ohm), and R and X where given (NaN where not).
#[derive(Clone, Debug)]
pub struct Curve {
    pub f: Vec<f64>,
    pub z: Vec<f64>,
    pub r: Vec<f64>,
    pub x: Vec<f64>,
}

impl Curve {
    pub fn has_phase(&self) -> bool {
        self.r.iter().zip(&self.x).all(|(r, x)| r.is_finite() && x.is_finite())
    }
}

fn num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => parse_value(s),
        _ => None,
    }
}

/// Parse and validate `rows` (a JSON list of `[f, z]` or `[f, z, r, x]`); every refusal says what to change.
pub fn parse_curve(rows: &Value, name: &str) -> Result<Curve, String> {
    let Some(a) = rows.as_array() else { return Err(format!("{name} must be a list of rows [frequency Hz, |Z| ohm] or [f, |Z|, R, X]")) };
    if a.len() < 5 {
        return Err(format!("{name} has {} points; at least 5 are needed (a datasheet curve read at 8 to 20 frequencies fits well)", a.len()));
    }
    let (mut f, mut z, mut r, mut x) = (vec![], vec![], vec![], vec![]);
    for (k, row) in a.iter().enumerate() {
        let Some(c) = row.as_array().filter(|c| c.len() == 2 || c.len() == 4) else { return Err(format!("{name} row {}: expected [f, |Z|] or [f, |Z|, R, X]", k + 1)) };
        let vals: Vec<Option<f64>> = c.iter().map(|v| if v.is_null() { Some(f64::NAN) } else { num(v) }).collect();
        if vals.iter().any(|v| v.is_none()) {
            return Err(format!("{name} row {} holds something that is not a number", k + 1));
        }
        let vals: Vec<f64> = vals.into_iter().map(|v| v.unwrap()).collect();
        let (fk, zk) = (vals[0], vals[1]);
        if !(fk.is_finite() && fk > 0.0) {
            return Err(format!("{name} row {}: frequency {fk} must be above 0 Hz", k + 1));
        }
        if !(zk.is_finite() && zk > 0.0) {
            return Err(format!("{name} row {}: |Z| = {zk} must be above 0 ohm (a log scale cannot hold 0 or a negative value)", k + 1));
        }
        if let Some(&pf) = f.last() {
            if fk <= pf {
                return Err(format!("{name} row {}: frequency {fk} Hz does not rise above the row before ({pf} Hz); sort the table and remove duplicates", k + 1));
            }
        }
        f.push(fk);
        z.push(zk);
        if vals.len() == 4 {
            let (rk, xk) = (vals[2], vals[3]);
            if rk.is_finite() && xk.is_finite() {
                let h = rk.cr_hypot(xk);
                if rk < 0.0 {
                    return Err(format!("{name} row {}: R = {rk} is negative; a passive choke has R >= 0", k + 1));
                }
                if h < 0.5 * zk || h > 2.0 * zk {
                    return Err(format!("{name} row {}: R and X (|Z| = {h:.4e}) do not match |Z| = {zk:.4e}", k + 1));
                }
            }
            r.push(rk);
            x.push(xk);
        } else {
            r.push(f64::NAN);
            x.push(f64::NAN);
        }
    }
    if f[f.len() - 1] < 10.0 * f[0] {
        return Err(format!("{name} spans {:.3e} Hz to {:.3e} Hz; it needs at least one decade", f[0], f[f.len() - 1]));
    }
    Ok(Curve { f, z, r, x })
}

/// Phase (radians) of the minimum-phase impedance with magnitude `z` at `f`, by Bode's gain-phase relation
/// `phi(w0) = (1/pi) integral dM/du ln coth(|u - u0| / 2) du`, `M = ln |Z|`, `u = ln w`. `|Z|` is taken piecewise linear in
/// log-log between points and continued with the end slopes (clamped to +-1: a lumped passive impedance never falls or
/// rises faster than one decade per decade over a long stretch).
pub fn min_phase(f: &[f64], z: &[f64]) -> Vec<f64> {
    let u: Vec<f64> = f.iter().map(|x| (2.0 * PI * x).cr_ln()).collect();
    let m: Vec<f64> = z.iter().map(|x| x.cr_ln()).collect();
    let n = u.len();
    let mut seg: Vec<(f64, f64, f64)> = (0..n - 1).map(|j| (u[j], u[j + 1], ((m[j + 1] - m[j]) / (u[j + 1] - u[j])).clamp(-1.5, 1.5))).collect();
    // continuation: 14 e-folds (6 decades) each side with the end slope
    let lo = seg[0].2.clamp(-1.0, 1.0);
    let hi = seg[n - 2].2.clamp(-1.0, 1.0);
    seg.insert(0, (u[0] - 14.0, u[0], lo));
    seg.push((u[n - 1], u[n - 1] + 14.0, hi));
    // integral of ln coth(|v|/2) from a to b, midpoint rule on a graded grid (integrable log singularity at 0)
    let lncoth = |v: f64| {
        let a = (v.abs() / 2.0).cr_tanh().max(1e-300);
        -a.cr_ln()
    };
    let integ = |a: f64, b: f64| -> f64 {
        // split at 0 if it lies inside, then subdivide each part geometrically towards 0
        let part = |lo: f64, hi: f64| -> f64 {
            // lo, hi same sign (or touching 0): integrate on |v| from p to q with a geometric grid starting at 0
            let (p, q) = (lo.abs().min(hi.abs()), lo.abs().max(hi.abs()));
            if q - p < 1e-14 {
                return 0.0;
            }
            let mut acc = 0.0;
            let steps = 200usize;
            let mut prev = p;
            for k in 1..=steps {
                // grid dense near 0 when p == 0
                let nxt = if p == 0.0 { q * (k as f64 / steps as f64).cr_powi(3) } else { p + (q - p) * k as f64 / steps as f64 };
                let mid = 0.5 * (prev + nxt);
                acc += lncoth(mid) * (nxt - prev);
                prev = nxt;
            }
            acc
        };
        if a < 0.0 && b > 0.0 {
            part(a, 0.0) + part(0.0, b)
        } else {
            part(a, b)
        }
    };
    (0..n)
        .map(|i| {
            let u0 = u[i];
            // the kernel 1/(pi) ln coth(|v|/2) integrates to 1 over the line: slope times it is the phase in radians
            seg.iter().map(|&(a, b, s)| if s == 0.0 { 0.0 } else { s * integ(a - u0, b - u0) / PI }).sum::<f64>()
        })
        .collect()
}

// ---------------------------------------------------------------- Foster network

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cell {
    pub r: f64,
    pub l: f64,
    pub c: f64,
}

fn cell_z(c: &Cell, w: f64) -> Cx {
    // Y = 1/R + 1/(jwL) + jwC
    Cx(1.0 / c.r, w * c.c - 1.0 / (w * c.l)).inv()
}

/// Impedance of a Foster network `rs + factor * sum(cells)` at `w` (rad/s), plus a fixed series `base`.
fn net_z(base: &dyn Fn(f64) -> Cx, factor: f64, cells: &[Cell], w: f64) -> Cx {
    let mut z = base(w);
    for c in cells {
        let zc = cell_z(c, w);
        z = z.add(Cx(zc.0 * factor, zc.1 * factor));
    }
    z
}

#[derive(Clone, Debug)]
pub struct Fit {
    pub cells: Vec<Cell>,
    /// rms and largest error of |Z| in dB at the entered points
    pub rms_db: f64,
    pub max_db: f64,
    /// rms phase error in degrees against the given (or rebuilt) phase
    pub phase_rms_deg: f64,
    /// the phase was rebuilt from the magnitude (minimum phase)
    pub min_phase: bool,
    /// largest distance (dB) of the fitted |Z| from the straight line (log-log) between neighbouring entered points, and where
    /// (Hz): a fit that is good at the points can still swing between them, so a table this sparse should get more points there
    pub between_db: f64,
    pub between_f: f64,
}

fn clampv(x: f64, lo: f64, hi: f64) -> f64 {
    x.max(lo).min(hi)
}
/// A cell from `(ln L, ln R, ln C)`.
fn cells_from(p: &[f64]) -> Vec<Cell> {
    p.chunks(3)
        .map(|q| {
            let (l, c) = (clampv(q[0], -34.0, 7.0).cr_exp(), clampv(q[2], -42.0, -6.0).cr_exp());
            Cell { l, c, r: clampv(q[1], -7.0, 21.0).cr_exp() }
        })
        .collect()
}

/// Levenberg-Marquardt on the log of every element; returns the cost at the end (`p` is updated in place).
fn lm(p: &mut Vec<f64>, resid: &dyn Fn(&[f64]) -> Vec<f64>, iters: usize) -> f64 {
    let cost = |r: &[f64]| r.iter().map(|x| x * x).sum::<f64>();
    let mut lambda = 1e-2;
    let mut r = resid(p);
    let mut c = cost(&r);
    for _ in 0..iters {
        let n = p.len();
        let m = r.len();
        let mut jac = vec![0.0; m * n];
        for j in 0..n {
            let h = 1e-6;
            let mut q = p.clone();
            q[j] += h;
            let rq = resid(&q);
            for i in 0..m {
                jac[i * n + j] = (rq[i] - r[i]) / h;
            }
        }
        // normal equations (J^T J + lambda diag) d = -J^T r
        let mut a = vec![0.0; n * n];
        let mut g = vec![0.0; n];
        for i in 0..m {
            for j in 0..n {
                g[j] -= jac[i * n + j] * r[i];
                for l in 0..n {
                    a[j * n + l] += jac[i * n + j] * jac[i * n + l];
                }
            }
        }
        let mut improved = false;
        for _ in 0..14 {
            let mut aa = a.clone();
            for j in 0..n {
                aa[j * n + j] += lambda * (a[j * n + j].max(1e-12));
            }
            let Some(d) = solve(&mut aa, &g, n) else {
                lambda *= 10.0;
                continue;
            };
            let q: Vec<f64> = p.iter().zip(&d).map(|(x, dx)| x + dx.clamp(-2.0, 2.0)).collect();
            let rq = resid(&q);
            let cq = cost(&rq);
            if cq < c {
                let gain = c - cq;
                *p = q;
                r = rq;
                c = cq;
                lambda = (lambda * 0.3).max(1e-9);
                improved = true;
                if gain < 1e-10 * (1.0 + c) {
                    return c;
                }
                break;
            }
            lambda *= 10.0;
        }
        if !improved {
            break;
        }
    }
    c
}

/// Fit `factor * Foster(cells)` in series with `base` to `target` (the table; a phase from R / X, or the rebuilt one). Cells
/// are added one at a time, each started from several places on the curve and the best kept, then all polished together.
fn fit_cells(target: &Curve, phase: &[f64], base: &dyn Fn(f64) -> Cx, factor: f64, beta: f64, max_cells: usize, eval: (&Curve, &[f64])) -> Fit {
    let w: Vec<f64> = target.f.iter().map(|f| 2.0 * PI * f).collect();
    let tz: Vec<f64> = (0..w.len()).map(|i| if target.r[i].is_finite() && target.x[i].is_finite() { target.r[i].cr_hypot(target.x[i]) } else { target.z[i] }).collect();
    let resid = |p: &[f64]| -> Vec<f64> {
        let cells = cells_from(p);
        let mut out = Vec::with_capacity(2 * w.len());
        for i in 0..w.len() {
            let z = net_z(base, factor, &cells, w[i]);
            let mut dp = z.arg() - phase[i];
            while dp > PI {
                dp -= 2.0 * PI;
            }
            while dp < -PI {
                dp += 2.0 * PI;
            }
            out.push(z.abs().cr_ln() - tz[i].cr_ln());
            out.push(beta * dp);
        }
        out
    };
    let db_rms = |r: &[f64]| ((0..w.len()).map(|i| 8.685889638 * r[2 * i]).map(|x| x * x).sum::<f64>() / w.len() as f64).sqrt();
    let mut p: Vec<f64> = vec![];
    let mut best_cost = f64::INFINITY;
    for k in 0..max_cells {
        // places to start the new cell: the peaks of |Z| (first cell), else the worst-fitted frequencies
        let mut spots: Vec<usize> = if k == 0 {
            let mut idx: Vec<usize> = (1..w.len() - 1).filter(|&i| tz[i] >= tz[i - 1] && tz[i] >= tz[i + 1]).collect();
            idx.sort_by(|&a, &b| tz[b].partial_cmp(&tz[a]).unwrap());
            idx.truncate(3);
            if idx.is_empty() {
                idx.push((0..w.len()).max_by(|&a, &b| tz[a].partial_cmp(&tz[b]).unwrap()).unwrap());
            }
            idx
        } else {
            let r = resid(&p);
            let mut idx: Vec<usize> = (0..w.len()).collect();
            idx.sort_by(|&a, &b| r[2 * b].abs().partial_cmp(&r[2 * a].abs()).unwrap());
            idx.truncate(5);
            idx
        };
        spots.dedup();
        let mut round_best: Option<(Vec<f64>, f64)> = None;
        for &i in &spots {
            for (lk, rk) in [(1.0, 1.0), (0.3, 1.0), (1.0, 0.4)] {
                let l0 = if k == 0 { (tz[0] / w[0]).max(1e-12) * lk } else { (0.5 * tz[i] / w[i]).max(1e-12) * lk };
                let r0 = (tz[i] * rk).max(1.0);
                let c0 = (1.0 / (w[i] * w[i] * l0)).max(1e-18);
                let mut q = p.clone();
                q.extend([l0.cr_ln(), r0.cr_ln(), c0.cr_ln()]);
                let c = lm(&mut q, &resid, 40);
                if round_best.as_ref().is_none_or(|(_, bc)| c < *bc) {
                    round_best = Some((q, c));
                }
            }
        }
        let (mut q, _) = round_best.unwrap();
        let c = lm(&mut q, &resid, 150);
        if c < best_cost * 0.97 || k == 0 {
            best_cost = c;
            p = q;
        } else {
            break;
        }
        if db_rms(&resid(&p)) < 0.6 {
            break;
        }
    }
    // polish: shake the solution (a deterministic generator) and let LM settle each; keep the best
    let mut seed = 0x9E3779B97F4A7C15u64;
    let mut rnd = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 11) as f64 / (1u64 << 53) as f64 - 0.5
    };
    let mut cur = lm(&mut p.clone(), &resid, 1);
    for t in 0..24 {
        let amp = if t < 12 { 0.35 } else { 0.9 };
        let mut q: Vec<f64> = p.iter().map(|x| x + amp * rnd() * 2.0).collect();
        let c = lm(&mut q, &resid, 80);
        if c < cur * 0.98 {
            cur = c;
            p = q;
        }
    }
    let cells = cells_from(&p);
    // the error is reported at the points the user entered, not at the denser ones the fit used
    let (oc, oph) = eval;
    let (mut db, mut ph) = (vec![], vec![]);
    for i in 0..oc.f.len() {
        let wi = 2.0 * PI * oc.f[i];
        let z = net_z(base, factor, &cells, wi);
        let tzi = if oc.r[i].is_finite() && oc.x[i].is_finite() { oc.r[i].cr_hypot(oc.x[i]) } else { oc.z[i] };
        let mut dp = z.arg() - oph[i];
        while dp > PI {
            dp -= 2.0 * PI;
        }
        while dp < -PI {
            dp += 2.0 * PI;
        }
        db.push(8.685889638 * (z.abs().cr_ln() - tzi.cr_ln()));
        ph.push(dp * 180.0 / PI);
    }
    Fit {
        cells,
        rms_db: (db.iter().map(|x| x * x).sum::<f64>() / db.len() as f64).sqrt(),
        max_db: db.iter().fold(0.0f64, |a, x| a.max(x.abs())),
        phase_rms_deg: (ph.iter().map(|x| x * x).sum::<f64>() / ph.len() as f64).sqrt(),
        min_phase: false,
        between_db: 0.0,
        between_f: 0.0,
    }
}


/// Impedance of one winding in differential mode: `Rdc + Zo + 2 Zd`.
fn dm_z(rdc: f64, zo: &[Cell], zd: &[Cell], w: f64) -> Cx {
    let mut z = Cx(rdc, 0.0);
    for c in zo {
        z = z.add(cell_z(c, w));
    }
    for c in zd {
        let zc = cell_z(c, w);
        z = z.add(Cx(2.0 * zc.0, 2.0 * zc.1));
    }
    z
}

/// rms and largest |Z| error (dB) and rms phase error (degrees) of the differential model at the entered points.
fn dm_stats(oc: &Curve, oph: &[f64], rdc: f64, zo: &[Cell], zd: &[Cell]) -> (f64, f64, f64) {
    let (mut db, mut ph) = (vec![], vec![]);
    for i in 0..oc.f.len() {
        let z = dm_z(rdc, zo, zd, 2.0 * PI * oc.f[i]);
        let tzi = if oc.r[i].is_finite() && oc.x[i].is_finite() { oc.r[i].cr_hypot(oc.x[i]) } else { oc.z[i] };
        let mut dp = z.arg() - oph[i];
        while dp > PI {
            dp -= 2.0 * PI;
        }
        while dp < -PI {
            dp += 2.0 * PI;
        }
        db.push(8.685889638 * (z.abs().cr_ln() - tzi.cr_ln()));
        ph.push(dp * 180.0 / PI);
    }
    let n = db.len() as f64;
    ((db.iter().map(|x| x * x).sum::<f64>() / n).sqrt(), db.iter().fold(0.0f64, |a, x| a.max(x.abs())), (ph.iter().map(|x| x * x).sum::<f64>() / n).sqrt())
}

/// Refit the cells of `Zo` and `Zd` together to the whole differential target (`Rdc + Zo + 2 Zd`). `None` when it does not lower the
/// cost or when `Zo` would pass the magnitude it had (the common-mode fit has `Zo` in series and was built on it).
fn joint_polish(target: &Curve, phase: &[f64], beta: f64, rdc: f64, zo: &[Cell], zd: &[Cell]) -> Option<(Vec<Cell>, Vec<Cell>)> {
    let nz = zo.len();
    let w: Vec<f64> = target.f.iter().map(|f| 2.0 * PI * f).collect();
    let tz: Vec<f64> = (0..w.len()).map(|i| if target.r[i].is_finite() && target.x[i].is_finite() { target.r[i].cr_hypot(target.x[i]) } else { target.z[i] }).collect();
    // |Rdc + Zo| may not pass what it was: the common-mode fit was built on that Zo and has no room for more
    let lim: Vec<f64> = w.iter().map(|&wi| dm_z(rdc, zo, &[], wi).abs()).collect();
    // the cells of Zo lose their capacitor (R || L: no resonance of their own, so the common-mode network can follow them); Zd
    // carries the resonance. Unknowns: (ln L, ln R) per Zo cell, then (ln L, ln R, ln C) per Zd cell
    let unpack = |p: &[f64]| -> (Vec<Cell>, Vec<Cell>) {
        let a: Vec<Cell> = p[..2 * nz].chunks(2).map(|q| Cell { l: clampv(q[0], -34.0, 7.0).cr_exp(), r: clampv(q[1], -7.0, 21.0).cr_exp(), c: 1e-19 }).collect();
        (a, cells_from(&p[2 * nz..]))
    };
    let resid = |p: &[f64]| -> Vec<f64> {
        let (a, d) = unpack(p);
        let mut out = Vec::with_capacity(3 * w.len());
        for i in 0..w.len() {
            out.push(4.0 * (dm_z(rdc, &a, &[], w[i]).abs() / lim[i]).cr_ln().max(0.0));
            let z = dm_z(rdc, &a, &d, w[i]);
            let mut dp = z.arg() - phase[i];
            while dp > PI {
                dp -= 2.0 * PI;
            }
            while dp < -PI {
                dp += 2.0 * PI;
            }
            out.push(z.abs().cr_ln() - tz[i].cr_ln());
            out.push(beta * dp);
        }
        out
    };
    let cost = |r: &[f64]| r.iter().map(|x| x * x).sum::<f64>();
    let mut p: Vec<f64> = zo.iter().flat_map(|c| [c.l.cr_ln(), c.r.cr_ln()]).chain(zd.iter().flat_map(|c| [c.l.cr_ln(), c.r.cr_ln(), c.c.cr_ln()])).collect();
    let c0 = cost(&resid(&p));
    let c1 = lm(&mut p, &resid, 250);
    if !(c1 < 0.97 * c0) {
        return None;
    }
    let (a, d) = unpack(&p);
    if (0..w.len()).any(|i| dm_z(rdc, &a, &[], w[i]).abs() > 1.05 * lim[i]) {
        return None;
    }
    Some((a, d))
}

/// Largest deviation (dB) of `model` from the log-log line between neighbouring points of `c`, and the frequency of it.
fn between(c: &Curve, model: &dyn Fn(f64) -> f64) -> (f64, f64) {
    let (mut worst, mut at) = (0.0f64, c.f[0]);
    for j in 1..c.f.len() {
        for k in 1..12 {
            let t = k as f64 / 12.0;
            let f = c.f[j - 1] * (c.f[j] / c.f[j - 1]).cr_powf(t);
            let target = (c.z[j - 1].cr_ln() * (1.0 - t) + c.z[j].cr_ln() * t).cr_exp();
            let d = (20.0 * (model(f) / target).cr_log10()).abs();
            if d > worst {
                worst = d;
                at = f;
            }
        }
    }
    (worst, at)
}

/// The table on a denser grid (at least `per_decade` points per decade, the entered points kept), |Z| and the phase interpolated
/// linearly in log f: a Foster fit that sees only a dozen points can dip between them, and a dense target does not let it.
fn densify(c: &Curve, per_decade: f64) -> Curve {
    let (f0, f1) = (c.f[0], c.f[c.f.len() - 1]);
    let n = ((f1 / f0).cr_log10() * per_decade).ceil().max(1.0) as usize;
    let mut fs: Vec<f64> = c.f.clone();
    for k in 0..=n {
        let f = f0 * (f1 / f0).cr_powf(k as f64 / n as f64);
        if !c.f.iter().any(|x| (x / f - 1.0).abs() < 0.02) {
            fs.push(f);
        }
    }
    fs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let has = c.has_phase();
    let ph: Vec<f64> = if has { c.r.iter().zip(&c.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { vec![] };
    let at = |v: &[f64], f: f64, log: bool| -> f64 {
        let j = c.f.partition_point(|x| *x < f).clamp(1, c.f.len() - 1);
        let (a, b) = (c.f[j - 1], c.f[j]);
        let t = ((f / a).cr_ln() / (b / a).cr_ln()).clamp(0.0, 1.0);
        if log { (v[j - 1].cr_ln() * (1.0 - t) + v[j].cr_ln() * t).cr_exp() } else { v[j - 1] * (1.0 - t) + v[j] * t }
    };
    let (mut z, mut r, mut x) = (vec![], vec![], vec![]);
    for &f in &fs {
        let zi = at(&c.z, f, true);
        z.push(zi);
        if has {
            let p = at(&ph, f, false);
            r.push(zi * p.cr_cos());
            x.push(zi * p.cr_sin());
        } else {
            r.push(f64::NAN);
            x.push(f64::NAN);
        }
    }
    Curve { f: fs, z, r, x }
}

/// Gaussian elimination with partial pivoting (small systems).
fn solve(a: &mut [f64], b: &[f64], n: usize) -> Option<Vec<f64>> {
    let mut x = b.to_vec();
    for c in 0..n {
        let piv = (c..n).max_by(|&i, &j| a[i * n + c].abs().partial_cmp(&a[j * n + c].abs()).unwrap())?;
        if a[piv * n + c].abs() < 1e-300 {
            return None;
        }
        if piv != c {
            for k in 0..n {
                a.swap(c * n + k, piv * n + k);
            }
            x.swap(c, piv);
        }
        for r in c + 1..n {
            let f = a[r * n + c] / a[c * n + c];
            for k in c..n {
                a[r * n + k] -= f * a[c * n + k];
            }
            x[r] -= f * x[c];
        }
    }
    for c in (0..n).rev() {
        let mut s = x[c];
        for k in c + 1..n {
            s -= a[c * n + k] * x[k];
        }
        x[c] = s / a[c * n + c];
        if !x[c].is_finite() {
            return None;
        }
    }
    Some(x)
}

// ---------------------------------------------------------------- the whole choke

/// Inductance against DC current: `L(i) = Ls + (L0 - Ls) (1 + (i/I0)^n)^(-(n+1)/n)` (the knee law of the transformer core).
#[derive(Clone, Copy, Debug)]
pub struct LiCurve {
    pub l0: f64,
    pub ls: f64,
    pub i0: f64,
    pub n: f64,
    /// rms error of L in percent at the entered points
    pub rms_pct: f64,
}

impl LiCurve {
    pub fn l_of(&self, i: f64) -> f64 {
        let x = (i / self.i0).abs();
        self.ls + (self.l0 - self.ls) * (1.0 + x.cr_powf(self.n)).cr_powf(-(self.n + 1.0) / self.n)
    }
    /// Flux linkage (Wb turn) of a current `i` and the incremental inductance: `lam = Ls i + (L0 - Ls) I0 x / (1 + x^n)^(1/n)`.
    pub fn lambda(&self, i: f64) -> (f64, f64) {
        let x = i / self.i0;
        let q = 1.0 + x.abs().cr_powf(self.n);
        // q^(1/n) and q^(-(n+1)/n) with one logarithm of q: the same bits as two `cr_powf` calls
        let (q_1n, q_dl) = crate::math::powf2(q, 1.0 / self.n, -(self.n + 1.0) / self.n);
        (self.ls * i + (self.l0 - self.ls) * self.i0 * x / q_1n, self.ls + (self.l0 - self.ls) * q_dl)
    }
}

/// The curve as the common-mode branch sees it: the table's current is per winding, and the branch carries both (the
/// current scale doubles, the inductance at a given winding current stays the table's).
fn per_branch(l: LiCurve) -> LiCurve {
    LiCurve { i0: 2.0 * l.i0, ..l }
}

pub fn fit_li(rows: &Value) -> Result<LiCurve, String> {
    let Some(a) = rows.as_array() else { return Err("lidc must be a list of rows [current A, inductance H]".into()) };
    if a.len() < 4 {
        return Err(format!("lidc has {} points; at least 4 are needed", a.len()));
    }
    let mut pts = vec![];
    for (k, row) in a.iter().enumerate() {
        let Some(c) = row.as_array().filter(|c| c.len() == 2) else { return Err(format!("lidc row {}: expected [current, inductance]", k + 1)) };
        let (Some(i), Some(l)) = (num(&c[0]), num(&c[1])) else { return Err(format!("lidc row {} holds something that is not a number", k + 1)) };
        if !(i.is_finite() && i >= 0.0) || !(l.is_finite() && l > 0.0) {
            return Err(format!("lidc row {}: current must be >= 0 and inductance above 0", k + 1));
        }
        if let Some(&(pi, _)) = pts.last() {
            if i <= pi {
                return Err(format!("lidc row {}: current {i} A does not rise above the row before", k + 1));
            }
        }
        pts.push((i, l));
    }
    let l0 = pts[0].1;
    let lmin = pts.iter().fold(f64::INFINITY, |a, p| a.min(p.1));
    // grid over (I0, n, Ls fraction), refined by shrinking steps; the error is the rms of ln(L model / L data)
    let imax = pts[pts.len() - 1].0;
    let err = |c: &LiCurve| (pts.iter().map(|&(i, l)| (c.l_of(i) / l).cr_ln().cr_powi(2)).sum::<f64>() / pts.len() as f64).sqrt();
    let mut best = LiCurve { l0, ls: lmin * 0.5, i0: imax / 2.0, n: 4.0, rms_pct: 0.0 };
    let mut be = f64::INFINITY;
    for &n in &[1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0] {
        for k in 0..60 {
            let i0 = pts[0].0.max(imax * 1e-3).max(1e-6) * (imax * 20.0 / pts[0].0.max(imax * 1e-3).max(1e-6)).cr_powf(k as f64 / 59.0);
            for &lsf in &[0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 0.9] {
                let c = LiCurve { l0, ls: (l0 * lsf).min(lmin * 0.999), i0, n, rms_pct: 0.0 };
                let e = err(&c);
                if e < be {
                    be = e;
                    best = c;
                }
            }
        }
    }
    // refine (I0, n, Ls) by shrinking coordinate steps on the same error
    let mut step = 0.2;
    for _ in 0..80 {
        let mut moved = false;
        for which in 0..3 {
            for dir in [1.0f64, -1.0] {
                let mut c = best;
                match which {
                    0 => c.i0 *= (dir * step).cr_exp(),
                    1 => c.n = (c.n * (dir * step).cr_exp()).clamp(1.0, 20.0),
                    _ => c.ls = (c.ls * (dir * step).cr_exp()).min(lmin * 0.999).max(l0 * 1e-3),
                }
                let e = err(&c);
                if e < be {
                    be = e;
                    best = c;
                    moved = true;
                }
            }
        }
        if !moved {
            step *= 0.6;
            if step < 1e-4 {
                break;
            }
        }
    }
    best.rms_pct = 100.0 * (pts.iter().map(|&(i, l)| ((best.l_of(i) - l) / l).cr_powi(2)).sum::<f64>() / pts.len() as f64).sqrt();
    Ok(best)
}

#[derive(Clone, Debug)]
pub struct CmcModel {
    pub rdc: f64,
    /// differential-mode network per winding (series with Rdc)
    pub zo: Vec<Cell>,
    /// leakage inductance when no differential curve is given (H); 0 with a curve
    pub llk: f64,
    /// common-mode magnetising network (to ground, through the ideal 1:1)
    pub zm: Vec<Cell>,
    /// differential-only network: carries the difference of the two winding currents and puts `2 Zd` in series with each winding
    /// in differential mode and nothing in common mode, so a differential resonance far above the common-mode impedance (the
    /// leakage with the winding capacitance of the SRF1206A) can be built. Empty when `Zo` alone reaches the differential curve.
    pub zd: Vec<Cell>,
    pub li: Option<LiCurve>,
    pub cm_fit: Fit,
    pub dm_fit: Option<Fit>,
    pub cm: Curve,
    pub dm: Option<Curve>,
}

/// Fit everything from the part's parameters.
pub fn model_of(p: &Part) -> Result<CmcModel, String> {
    let rdc = p.num("dcr", 0.05).max(1e-6);
    let cm = parse_curve(&p.p["zcm"], "zcm")?;
    let dm = match p.p.get("zdm") {
        Some(v) if v.as_array().is_some_and(|a| !a.is_empty()) => Some(parse_curve(v, "zdm")?),
        _ => None,
    };
    // differential mode first: one winding sees Zdm / 2
    let (mut zo, mut llk, mut dm_fit, mut zd) = (vec![], 0.0, None, Vec::<Cell>::new());
    if let Some(d) = &dm {
        let half = Curve { f: d.f.clone(), z: d.z.iter().map(|z| z / 2.0).collect(), r: d.r.iter().map(|r| r / 2.0).collect(), x: d.x.iter().map(|x| x / 2.0).collect() };
        // The network puts Zo in series in both modes, so a differential impedance above the common-mode one (the resonance of the leakage
        // with the winding capacitance, as in the SRF1206A) cannot be built: limit the differential target to 0.8 of the common-mode
        // impedance there. The error reported is still measured against the table as entered.
        let clip = |h: &Curve| -> Curve {
            let mut c = h.clone();
            for i in 0..c.f.len() {
                let f = c.f[i];
                if f < cm.f[0] || f > cm.f[cm.f.len() - 1] {
                    continue;
                }
                let j = cm.f.partition_point(|x| *x < f).clamp(1, cm.f.len() - 1);
                let t = ((f / cm.f[j - 1]).cr_ln() / (cm.f[j] / cm.f[j - 1]).cr_ln()).clamp(0.0, 1.0);
                let zc = (cm.z[j - 1].cr_ln() * (1.0 - t) + cm.z[j].cr_ln() * t).cr_exp();
                let lim = 0.8 * zc;
                if c.z[i] > lim {
                    let s = lim / c.z[i];
                    c.z[i] = lim;
                    if c.r[i].is_finite() && c.x[i].is_finite() {
                        c.r[i] *= s;
                        c.x[i] *= s;
                    }
                }
            }
            c
        };
        let clipped = clip(&half);
        let was_clipped = clipped.z.iter().zip(&half.z).any(|(a, b)| a != b);
        let dense = densify(&clipped, 8.0);
        let ph = if dense.has_phase() { dense.r.iter().zip(&dense.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { min_phase(&dense.f, &dense.z) };
        let oph: Vec<f64> = if half.has_phase() { half.r.iter().zip(&half.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { min_phase(&half.f, &half.z) };
        let base = move |_w: f64| Cx(rdc, 0.0);
        let mut f = fit_cells(&dense, &ph, &base, 1.0, if half.has_phase() { 1.0 } else { 0.3 }, 3, (&half, &oph));
        f.min_phase = !half.has_phase();
        zo = f.cells.clone();
        if was_clipped {
            // The part of the differential curve above 0.8 of the common-mode impedance goes to a differential-only network `Zd` in series
            // with `Zo` in differential mode (and absent in common mode), fitted to the whole table with `Zo` as its base.
            let full = densify(&half, 8.0);
            let fph = if full.has_phase() { full.r.iter().zip(&full.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { min_phase(&full.f, &full.z) };
            let zo_c = zo.clone();
            let base_zo = move |w: f64| {
                let mut z = Cx(rdc, 0.0);
                for c in &zo_c {
                    z = z.add(cell_z(c, w));
                }
                z
            };
            let mut fd = fit_cells(&full, &fph, &base_zo, 2.0, if half.has_phase() { 1.0 } else { 0.3 }, 3, (&half, &oph));
            fd.min_phase = !half.has_phase();
            // keep it only when it beats the limited curve on the table as entered
            if fd.rms_db < f.rms_db {
                zd = fd.cells.clone();
                f = Fit { cells: f.cells.clone(), ..fd };
                // Zo was fitted to the limited curve before Zd existed: settle both together on the whole table, as long as Zo stays
                // below the common-mode impedance (the common-mode fit builds on it)
                let beta = if half.has_phase() { 1.0 } else { 0.3 };
                if let Some((zo2, zd2)) = joint_polish(&full, &fph, beta, rdc, &zo, &zd) {
                    let (rms, max, ph_rms) = dm_stats(&half, &oph, rdc, &zo2, &zd2);
                    if rms < f.rms_db {
                        zo = zo2.clone();
                        zd = zd2;
                        f = Fit { cells: zo2, rms_db: rms, max_db: max, phase_rms_deg: ph_rms, ..f };
                    }
                }
            }
        }
        dm_fit = Some(f);
    } else {
        // low-frequency common-mode inductance L = |Z| / w, coupling k of the part: leakage per winding (1 - k) L / (1 + k)
        let k = p.num("k", 0.995).clamp(0.0, 1.0);
        llk = (1.0 - k) / (1.0 + k) * cm.z[0] / (2.0 * PI * cm.f[0]);
    }
    let dense = densify(&cm, 8.0);
    let ph = if dense.has_phase() { dense.r.iter().zip(&dense.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { min_phase(&dense.f, &dense.z) };
    let oph: Vec<f64> = if cm.has_phase() { cm.r.iter().zip(&cm.x).map(|(r, x)| x.cr_atan2(*r)).collect() } else { min_phase(&cm.f, &cm.z) };
    let zo2 = zo.clone();
    let base = move |w: f64| {
        let mut z = Cx(rdc, w * llk);
        for c in &zo2 {
            z = z.add(cell_z(c, w));
        }
        z
    };
    let mut cm_fit = fit_cells(&dense, &ph, &base, 2.0, if cm.has_phase() { 1.0 } else { 0.3 }, 4, (&cm, &oph));
    cm_fit.min_phase = !cm.has_phase();
    {
        let (zo3, llk3) = (zo.clone(), llk);
        let (b, f) = between(&cm, &|f: f64| {
            let w = 2.0 * PI * f;
            let mut z = Cx(rdc, w * llk3);
            for c in &zo3 {
                z = z.add(cell_z(c, w));
            }
            for c in &cm_fit.cells {
                let zc = cell_z(c, w);
                z = z.add(Cx(2.0 * zc.0, 2.0 * zc.1));
            }
            z.abs()
        });
        cm_fit.between_db = b;
        cm_fit.between_f = f;
    }
    let li = match p.p.get("lidc") {
        Some(v) if v.as_array().is_some_and(|a| !a.is_empty()) => Some(fit_li(v)?),
        _ => None,
    };
    Ok(CmcModel { rdc, zm: cm_fit.cells.clone(), zd, zo, llk, li, cm_fit, dm_fit, cm, dm })
}

impl CmcModel {
    /// Common-mode impedance of one winding (both windings driven alike) at `f`.
    pub fn zcm_at(&self, f: f64) -> (f64, f64) {
        let w = 2.0 * PI * f;
        let mut z = Cx(self.rdc, w * self.llk);
        for c in &self.zo {
            z = z.add(cell_z(c, w));
        }
        for c in &self.zm {
            let zc = cell_z(c, w);
            z = z.add(Cx(2.0 * zc.0, 2.0 * zc.1));
        }
        (z.abs(), z.arg())
    }
    /// Differential impedance of the winding pair at `f`.
    pub fn zdm_at(&self, f: f64) -> (f64, f64) {
        let w = 2.0 * PI * f;
        let mut z = Cx(self.rdc, w * self.llk);
        for c in &self.zo {
            z = z.add(cell_z(c, w));
        }
        for c in &self.zd {
            let zc = cell_z(c, w);
            z = z.add(Cx(2.0 * zc.0, 2.0 * zc.1));
        }
        (2.0 * z.abs(), z.arg())
    }
}

/// The fit as the UI shows it: points, the fitted curves on a log grid, the cells and the errors.
pub fn fit_report(p: &Part) -> Value {
    use serde_json::json;
    match model_of(p) {
        Err(e) => json!({ "ok": false, "error": e }),
        Ok(m) => {
            let (f0, f1) = (m.cm.f[0] / 3.0, m.cm.f[m.cm.f.len() - 1] * 3.0);
            let grid: Vec<f64> = (0..240).map(|k| f0 * (f1 / f0).cr_powf(k as f64 / 239.0)).collect();
            let cells = |c: &[Cell]| c.iter().map(|c| json!({ "r": c.r, "l": c.l, "c": c.c })).collect::<Vec<_>>();
            let fit = |f: &Fit| json!({ "rmsDb": f.rms_db, "maxDb": f.max_db, "phaseRmsDeg": f.phase_rms_deg, "minPhase": f.min_phase, "betweenDb": f.between_db, "betweenF": f.between_f });
            json!({
                "ok": true,
                "freq": grid,
                "cm": grid.iter().map(|&f| m.zcm_at(f).0).collect::<Vec<_>>(),
                "cmPhaseDeg": grid.iter().map(|&f| m.zcm_at(f).1 * 180.0 / PI).collect::<Vec<_>>(),
                "dm": grid.iter().map(|&f| m.zdm_at(f).0).collect::<Vec<_>>(),
                "cmFit": fit(&m.cm_fit),
                "dmFit": m.dm_fit.as_ref().map(fit),
                "zm": cells(&m.zm), "zo": cells(&m.zo), "zd": cells(&m.zd), "rdc": m.rdc, "llk": m.llk,
                "li": m.li.map(|l| json!({ "l0": l.l0, "ls": l.ls, "i0": l.i0, "n": l.n, "rmsPct": l.rms_pct })),
                "elements": m.zm.len() * 3 + m.zo.len() * 3 + m.zd.len() * 3,
            })
        }
    }
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let has = |k: &str| p.p.get(k).is_some_and(|v| v.as_array().is_some_and(|a| !a.is_empty()));
    if !(has("zcm") || has("zdm") || has("lidc")) {
        return;
    }
    let mut err = |msg: String| {
        out.push(Diag::error(codes::E_PARAM, format!("{} {}.", p.id, msg), format!("Fix the impedance table of {} in the inspector (frequency in Hz rising, |Z| above 0, at least 5 points over a decade).", p.id)).with_parts([p.id.clone()]).with_at(p.pins.first().copied()));
    };
    if !has("zcm") {
        err("has a differential or DC-current curve but no common-mode impedance curve (zcm)".into());
        return;
    }
    if let Err(e) = model_of(p) {
        err(e);
    }
}

// ---------------------------------------------------------------- device

/// An inductor whose flux is a function of its own current (the choke's inductance against DC current): `lambda = scale *
/// curve.lambda(i)`, so that its small-signal inductance at 0 A is the cell's `l`.
struct NlCoil {
    br: usize,
    st: usize,
    h: [usize; 5],
    curve: LiCurve,
    scale: f64,
}
impl NlCoil {
    fn setup(&mut self, s: &mut Setup, a: usize, b: usize) {
        self.br = s.branch("saturating cell inductor");
        self.h = [s.entry(a, self.br), s.entry(b, self.br), s.entry(self.br, a), s.entry(self.br, b), s.entry(self.br, self.br)];
        self.st = s.state_flux();
    }
    fn load(&self, cx: &mut LoadCtx) {
        cx.m[self.h[0]] += 1.0;
        cx.m[self.h[1]] -= 1.0;
        cx.m[self.h[2]] += 1.0;
        cx.m[self.h[3]] -= 1.0;
        let i = cx.x[self.br];
        let (lam, dl) = self.curve.lambda(i);
        let (lam, dl) = (lam * self.scale, dl * self.scale);
        let (c, ag0) = cx.integrate(self.st, lam);
        cx.m[self.h[4]] -= 1e-6 + ag0 * dl;
        cx.rhs[self.br] += c - ag0 * dl * i;
    }
}

/// One parallel R-L-C cell between two nodes.
struct CellDev {
    r: f64,
    l: f64,
    c: f64,
    g: G2,
    cap: Cap2,
    ind: Coil,
    nl: Option<NlCoil>,
}
impl CellDev {
    fn new(cell: &Cell, p: usize, q: usize) -> CellDev {
        CellDev { r: cell.r, l: cell.l, c: cell.c, g: G2::default(), cap: Cap2::default(), ind: Coil::new(p, q, 0.0, cell.l), nl: None }
    }
    fn setup(&mut self, s: &mut Setup, p: usize, q: usize) {
        self.g = G2::new(s, p, q);
        self.cap = Cap2::new(s, p, q);
        match self.nl.as_mut() {
            Some(n) => n.setup(s, p, q),
            None => self.ind.setup(s, "cell inductor"),
        }
    }
    fn load(&self, cx: &mut LoadCtx) {
        self.g.conductance(cx, 1.0 / self.r);
        self.cap.load(cx, self.c);
        match self.nl.as_ref() {
            Some(n) => n.load(cx),
            None => self.ind.load(cx),
        }
    }
}

/// A chain of cells (and an optional leading resistor and leakage inductor) between two nodes, internal nodes between.
struct Chain {
    nodes: Vec<usize>,
    cells: Vec<CellDev>,
    rdc: Option<(f64, G2)>,
    llk: Option<Coil>,
}
impl Chain {
    fn new(p: usize, cells: &[Cell], rdc: Option<f64>, llk: f64, li: Option<LiCurve>) -> Chain {
        let mut ch = Chain { nodes: vec![p], cells: cells.iter().map(|c| CellDev::new(c, 0, 0)).collect(), rdc: rdc.map(|r| (r, G2::default())), llk: None };
        if let (Some(curve), Some(c0)) = (li, ch.cells.first_mut()) {
            c0.nl = Some(NlCoil { br: 0, st: 0, h: [0; 5], curve, scale: c0.l / curve.l0 });
        }
        if llk > 0.0 {
            ch.llk = Some(Coil::new(0, 0, 0.0, llk));
        }
        ch
    }
    /// Allocate the internal nodes; the chain ends on `q` (a node made by the caller, or ground).
    fn setup(&mut self, s: &mut Setup, q: usize) {
        let p = self.nodes[0];
        // elements in order: rdc, llk, cells; each needs a node after it, the last one is q
        let n_el = self.rdc.is_some() as usize + self.llk.is_some() as usize + self.cells.len();
        let mut cur = p;
        let mut k = 0;
        if let Some((_, g)) = self.rdc.as_mut() {
            let nx = if k + 1 == n_el { q } else { s.internal("chain node") };
            *g = G2::new(s, cur, nx);
            cur = nx;
            k += 1;
        }
        if let Some(c) = self.llk.take() {
            let nx = if k + 1 == n_el { q } else { s.internal("chain node") };
            let mut c2 = Coil::new(cur, nx, 0.0, c.l);
            c2.setup(s, "leakage");
            self.llk = Some(c2);
            cur = nx;
            k += 1;
        }
        for cell in self.cells.iter_mut() {
            let nx = if k + 1 == n_el { q } else { s.internal("chain node") };
            cell.ind = Coil::new(cur, nx, 0.0, cell.l);
            cell.setup(s, cur, nx);
            cur = nx;
            k += 1;
        }
        if n_el == 0 {
            // nothing in the chain: a zero-ohm link is the caller's business (never built)
        }
    }
    fn load(&self, cx: &mut LoadCtx) {
        if let Some((r, g)) = &self.rdc {
            g.conductance(cx, 1.0 / r);
        }
        if let Some(c) = &self.llk {
            c.load(cx);
        }
        for c in &self.cells {
            c.load(cx);
        }
    }
}

pub struct CmcCurve {
    nets: [usize; 4],
    zo: [Chain; 2],
    x: [usize; 2],
    ie: [usize; 2],
    h: [[usize; 4]; 2],
    h_vm: [usize; 2],
    h_m: [usize; 2],
    vm: usize,
    zm: Chain,
    /// differential-only network (node `vd` to ground) driven by the difference of the winding currents; absent when `None`
    zd: Option<Chain>,
    vd: usize,
    /// per winding: (winding row, vd) and (vd row, winding branch)
    h_wd: [usize; 2],
    h_dw: [usize; 2],
}

impl CmcCurve {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let m = model_of(p).map_err(|e| Diag::error(codes::E_PARAM, format!("{} {}.", p.id, e), format!("Fix the impedance table of {}.", p.id)).with_parts([p.id.clone()]).with_at(p.pins.first().copied()))?;
        let n = [p.nets[0], p.nets[1], p.nets[2], p.nets[3]];
        let ch = |a: usize| Chain::new(a, &m.zo, Some(m.rdc), m.llk, None);
        let zd = if m.zd.is_empty() { None } else { Some(Chain::new(0, &m.zd, None, 0.0, None)) };
        Ok(Box::new(CmcCurve { nets: n, zo: [ch(n[0]), ch(n[2])], x: [0; 2], ie: [0; 2], h: [[0; 4]; 2], h_vm: [0; 2], h_m: [0; 2], vm: 0, zm: Chain::new(0, &m.zm, None, 0.0, m.li.map(per_branch)), zd, vd: 0, h_wd: [0; 2], h_dw: [0; 2] }))
    }
}

impl Device for CmcCurve {
    fn setup(&mut self, s: &mut Setup) {
        self.vm = s.internal("common node");
        self.zm.nodes[0] = self.vm;
        self.zm.setup(s, 0);
        if let Some(zd) = self.zd.as_mut() {
            self.vd = s.internal("differential node");
            zd.nodes[0] = self.vd;
            zd.setup(s, 0);
        }
        for k in 0..2 {
            self.x[k] = s.internal("winding node");
            let q = self.x[k];
            self.zo[k].setup(s, q);
            self.ie[k] = s.branch("winding");
            let (x, b, ie, vm) = (self.x[k], self.nets[2 * k + 1], self.ie[k], self.vm);
            self.h[k] = [s.entry(x, ie), s.entry(b, ie), s.entry(ie, x), s.entry(ie, b)];
            self.h_vm[k] = s.entry(ie, vm);
            self.h_m[k] = s.entry(vm, ie);
            if self.zd.is_some() {
                self.h_wd[k] = s.entry(ie, self.vd);
                self.h_dw[k] = s.entry(self.vd, ie);
            }
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.zm.load(cx);
        if let Some(zd) = &self.zd {
            zd.load(cx);
        }
        for k in 0..2 {
            self.zo[k].load(cx);
            let h = &self.h[k];
            cx.m[h[0]] += 1.0;
            cx.m[h[1]] -= 1.0;
            cx.m[h[2]] += 1.0;
            cx.m[h[3]] -= 1.0;
            cx.m[self.h_vm[k]] -= 1.0;
            cx.m[self.h_m[k]] -= 1.0;
            if self.zd.is_some() {
                // winding 1 gets +V(vd), winding 2 -V(vd); the network carries i1 - i2
                let sgn = if k == 0 { 1.0 } else { -1.0 };
                cx.m[self.h_wd[k]] -= sgn;
                cx.m[self.h_dw[k]] -= sgn;
            }
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let (i1, i2) = (x[self.ie[0]], x[self.ie[1]]);
        out[0] = i1;
        out[1] = -i1;
        out[2] = i2;
        out[3] = -i2;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let (i1, i2) = (x[self.ie[0]], x[self.ie[1]]);
        out.push(("i_cm", 0.5 * (i1 + i2)));
        out.push(("i_dm", 0.5 * (i1 - i2)));
    }
}

// ---------------------------------------------------------------- SPICE export

fn sn(x: f64) -> String {
    if x == 0.0 {
        "0".into()
    } else {
        format!("{x:e}")
    }
}

/// The choke as ngspice cards (`cmc` has no card in the exporter's exact class otherwise): coupled inductors without a
/// curve, the fitted network with one. `base` is the part id as the deck names it; `node(k)` the net of pin `k`.
pub fn spice_lines(p: &Part, base: &str, node: &dyn Fn(usize) -> String, out: &mut String) {
    let b = base;
    if !has_curve(p) {
        let (l, dcr, k) = (p.num("l", 1e-3), p.num("dcr", 0.05), p.num("k", 0.995).clamp(0.0, 0.999999));
        for w in 0..2 {
            let (a, bb) = (node(2 * w), node(2 * w + 1));
            let mid = format!("{b}_m{w}");
            if dcr > 0.0 {
                out.push_str(&format!("R{b}_{w} {a} {mid} {}\n", sn(dcr)));
            } else {
                out.push_str(&format!("R{b}_{w} {a} {mid} 1e-6\n"));
            }
            out.push_str(&format!("L{b}_{w} {mid} {bb} {}\n", sn(l)));
        }
        out.push_str(&format!("K{b} L{b}_0 L{b}_1 {}\n", sn(k)));
        return;
    }
    let m = match model_of(p) {
        Ok(m) => m,
        Err(e) => {
            out.push_str(&format!("* {b} (cmc): {}\n", e.replace('\n', " ")));
            return;
        }
    };
    let mnode = format!("{b}_m");
    let mut idx = 0usize;
    let li = m.li.map(per_branch);
    let mut chain = |from: &str, to: &str, cells: &[Cell], rdc: Option<f64>, llk: f64, tag: &str, out: &mut String| {
        let n_el = rdc.is_some() as usize + (llk > 0.0) as usize + cells.len();
        let mut cur = from.to_string();
        let mut k = 0;
        let next = |k: usize| if k + 1 == n_el { to.to_string() } else { format!("{b}_{tag}{k}") };
        if let Some(r) = rdc {
            let nx = next(k);
            out.push_str(&format!("R{b}_{tag}R {cur} {nx} {}\n", sn(r)));
            cur = nx;
            k += 1;
        }
        if llk > 0.0 {
            let nx = next(k);
            out.push_str(&format!("L{b}_{tag}K {cur} {nx} {}\n", sn(llk)));
            cur = nx;
            k += 1;
        }
        for (ci, c) in cells.iter().enumerate() {
            let nx = next(k);
            out.push_str(&format!("R{b}_{tag}P{k} {cur} {nx} {}\nC{b}_{tag}C{k} {cur} {nx} {}\n", sn(c.r), sn(c.c)));
            match li.filter(|_| tag == "M" && ci == 0) {
                None => out.push_str(&format!("L{b}_{tag}L{k} {cur} {b}_{tag}r{k} {}\nR{b}_{tag}Z{k} {b}_{tag}r{k} {nx} 1e-6\n", sn(c.l))),
                Some(cv) => {
                    // the inductor as a gyrator: V(J) is its current, a capacitor with q = lambda(v) draws d lambda / dt, a CCVS
                    // puts that back as the voltage across the inductor
                    let (mid, j, jx) = (format!("{b}_{tag}s{k}"), format!("{b}_{tag}j{k}"), format!("{b}_{tag}x{k}"));
                    let scale = c.l / cv.l0;
                    let xv = format!("(v({jx})/{})", sn(cv.i0));
                    out.push_str(&format!("V{b}_{tag}S{k} {cur} {mid} 0\nH{b}_{tag}H{k} {mid} {b}_{tag}r{k} V{b}_{tag}C{k} 1\nR{b}_{tag}Z{k} {b}_{tag}r{k} {nx} 1e-6\nH{b}_{tag}J{k} {j} 0 V{b}_{tag}S{k} 1\nV{b}_{tag}C{k} {j} {jx} 0\n"));
                    out.push_str(&format!(
                        "C{b}_{tag}Q{k} {jx} 0 q={{{sc}*({ls}*v({jx})+{lc}*{xv}/pow(1+pow({xv}*{xv},{hn}),{inv}))}}\n",
                        sc = sn(scale),
                        ls = sn(cv.ls),
                        lc = sn((cv.l0 - cv.ls) * cv.i0),
                        hn = sn(cv.n / 2.0),
                        inv = sn(1.0 / cv.n)
                    ));
                }
            }
            cur = nx;
            k += 1;
        }
        idx += 1;
    };
    chain(&mnode, "0", &m.zm, None, 0.0, "M", out);
    let dnode = format!("{b}_d");
    if !m.zd.is_empty() {
        chain(&dnode, "0", &m.zd, None, 0.0, "N", out);
    }
    for w in 0..2 {
        let (a, bb) = (node(2 * w), node(2 * w + 1));
        let (xa, xb) = (format!("{b}_x{w}"), format!("{b}_y{w}"));
        out.push_str(&format!("V{b}_S{w} {a} {xa} 0\n"));
        chain(&xa, &xb, &m.zo, Some(m.rdc), m.llk, &format!("D{w}"), out);
        if m.zd.is_empty() {
            out.push_str(&format!("E{b}_E{w} {xb} {bb} {mnode} 0 1\n"));
        } else {
            // the winding's voltage gets the common node and, with the sign of the winding, the differential node
            let yb = format!("{b}_z{w}");
            out.push_str(&format!("E{b}_E{w} {yb} {bb} {mnode} 0 1\n"));
            out.push_str(&format!("E{b}_G{w} {xb} {yb} {dnode} 0 {}\n", if w == 0 { "1" } else { "-1" }));
            // the network carries i1 - i2
            if w == 0 {
                out.push_str(&format!("F{b}_H{w} 0 {dnode} V{b}_S{w} 1\n"));
            } else {
                out.push_str(&format!("F{b}_H{w} {dnode} 0 V{b}_S{w} 1\n"));
            }
        }
        out.push_str(&format!("F{b}_F{w} 0 {mnode} V{b}_S{w} 1\n"));
    }
    let _ = idx;
}
