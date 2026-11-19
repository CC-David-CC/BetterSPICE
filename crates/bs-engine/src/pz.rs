//! Pole-zero analysis (ngspice `.pz`): the poles of the circuit and the zeros of the transfer function from an input
//! source to an output node, at the operating point.
//!
//! The small-signal circuit is the pencil G + sC of the AC analysis. Its poles are the s where G + sC is singular; the
//! zeros of H(s) = cᵀ (G + sC)⁻¹ b are the s where the bordered matrix [[G + sC, b], [cᵀ, 0]] is singular. Both are
//! generalized eigenvalue problems A + sB, solved by shift and invert: with a real shift s0 where A + s0·B is regular,
//! the eigenvalues μ of (A + s0·B)⁻¹·B give s = s0 - 1/μ (μ = 0 are the infinite ones: nodes without capacitance).
//! The dense eigenvalues come from balancing, Hessenberg reduction and the shifted QR algorithm (EISPACK balanc /
//! elmhes / hqr). Each finite root is then polished by Rayleigh-quotient iteration on the sparse complex system and
//! kept only if it is a true root (small residual), so round-off from the infinite ones never shows as a root.
//! Unlike ngspice's Muller search (pzan.c), which needs a good start and can stop early, this finds every finite root;
//! the result checks itself: the response rebuilt from poles, zeros and gain is compared with a direct AC solve.

use crate::math::CrMath as _;
use crate::analysis::SimOptions;
use crate::circuit::Circuit;
use crate::diag::{codes, Diag};
use crate::matrix::{Lu, Pattern};
use crate::num::C64;
use serde::{Deserialize, Serialize};

/// Largest number of unknowns the dense eigenvalue step takes (O(n³) time, n² memory).
pub const MAX_PZ_UNKNOWNS: usize = 600;

/// One pole or zero.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PzRoot {
    /// Real part, rad/s.
    pub re: f64,
    /// Imaginary part, rad/s.
    pub im: f64,
    /// |s| / 2π: the natural frequency, Hz.
    pub f: f64,
    /// Quality factor |s| / (2 |Re s|) of a complex pair; absent for a real root.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub q: Option<f64>,
}

impl PzRoot {
    fn of(s: C64) -> PzRoot {
        let mag = s.norm();
        let im = if s.im.abs() <= 1e-9 * mag { 0.0 } else { s.im };
        let re = s.re;
        PzRoot { re, im, f: mag / (2.0 * std::f64::consts::PI), q: if im != 0.0 { Some(if re != 0.0 { mag / (2.0 * re.abs()) } else { f64::INFINITY }) } else { None } }
    }
    pub fn s(&self) -> C64 {
        C64::new(self.re, self.im)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PzResult {
    /// "V(OUT)" or "V(OUT,REF)".
    pub output: String,
    pub source: String,
    /// "V(OUT)/V(V1)" (voltage gain) or "V(OUT)/I(I1)" (transimpedance).
    pub transfer: String,
    pub poles: Vec<PzRoot>,
    pub zeros: Vec<PzRoot>,
    /// k in H(s) = k · Π(s - zᵢ) / Π(s - pᵢ).
    pub gain: f64,
    /// H(0), when the circuit has a DC solution.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub dc_gain: Option<f64>,
    /// Largest relative difference between the response rebuilt from the roots and a direct AC solve (over the
    /// roots' frequency range): small (< 1e-6) when every root is found and right.
    pub check: f64,
    #[serde(default)]
    pub diags: Vec<Diag>,
}

// ------------------------------------------------------------------ dense helpers

/// LU with partial pivoting of a dense row-major n×n matrix; None when singular.
fn lu_dense(a: &mut [f64], n: usize) -> Option<Vec<usize>> {
    let mut piv: Vec<usize> = (0..n).collect();
    let scale = a.iter().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-300);
    for k in 0..n {
        let (mut p, mut big) = (k, 0.0);
        for i in k..n {
            let v = a[i * n + k].abs();
            if v > big {
                big = v;
                p = i;
            }
        }
        if big <= 1e-15 * scale {
            return None;
        }
        if p != k {
            for j in 0..n {
                a.swap(k * n + j, p * n + j);
            }
            piv.swap(k, p);
        }
        let d = a[k * n + k];
        for i in k + 1..n {
            let l = a[i * n + k] / d;
            if l != 0.0 {
                a[i * n + k] = l;
                for j in k + 1..n {
                    a[i * n + j] -= l * a[k * n + j];
                }
            } else {
                a[i * n + k] = 0.0;
            }
        }
    }
    Some(piv)
}

fn lu_solve(a: &[f64], piv: &[usize], n: usize, b: &mut [f64]) {
    let mut x: Vec<f64> = piv.iter().map(|&p| b[p]).collect();
    for i in 0..n {
        let mut s = x[i];
        for j in 0..i {
            s -= a[i * n + j] * x[j];
        }
        x[i] = s;
    }
    for i in (0..n).rev() {
        let mut s = x[i];
        for j in i + 1..n {
            s -= a[i * n + j] * x[j];
        }
        x[i] = s / a[i * n + i];
    }
    b.copy_from_slice(&x);
}

/// Eigenvalues of a dense real n×n matrix (row-major): balance, Hessenberg, shifted QR (Numerical Recipes balanc,
/// elmhes, hqr, after EISPACK). None when the QR iteration does not converge.
pub fn eigenvalues(m: &[f64], n: usize) -> Option<Vec<C64>> {
    if n == 0 {
        return Some(vec![]);
    }
    // 1-based copy, as the algorithms are written
    let mut a = vec![vec![0.0f64; n + 1]; n + 1];
    for i in 0..n {
        for j in 0..n {
            a[i + 1][j + 1] = m[i * n + j];
        }
    }
    balance(&mut a, n);
    elmhes(&mut a, n);
    for i in 1..=n {
        for j in 1..i.saturating_sub(1) {
            a[i][j] = 0.0;
        }
    }
    hqr(&mut a, n)
}

fn balance(a: &mut [Vec<f64>], n: usize) {
    const RADIX: f64 = 2.0;
    let sqrdx = RADIX * RADIX;
    let mut last = false;
    let mut guard = 0;
    while !last && guard < 200 {
        guard += 1;
        last = true;
        for i in 1..=n {
            let (mut r, mut c) = (0.0, 0.0);
            for j in 1..=n {
                if j != i {
                    c += a[j][i].abs();
                    r += a[i][j].abs();
                }
            }
            if c != 0.0 && r != 0.0 {
                let mut g = r / RADIX;
                let mut f = 1.0;
                let s = c + r;
                while c < g {
                    f *= RADIX;
                    c *= sqrdx;
                }
                g = r * RADIX;
                while c > g {
                    f /= RADIX;
                    c /= sqrdx;
                }
                if (c + r) / f < 0.95 * s {
                    last = false;
                    let g = 1.0 / f;
                    for j in 1..=n {
                        a[i][j] *= g;
                    }
                    for j in 1..=n {
                        a[j][i] *= f;
                    }
                }
            }
        }
    }
}

fn elmhes(a: &mut [Vec<f64>], n: usize) {
    for m in 2..n {
        let mut x = 0.0f64;
        let mut i = m;
        for j in m..=n {
            if a[j][m - 1].abs() > x.abs() {
                x = a[j][m - 1];
                i = j;
            }
        }
        if i != m {
            for j in (m - 1)..=n {
                let t = a[i][j];
                a[i][j] = a[m][j];
                a[m][j] = t;
            }
            for j in 1..=n {
                let t = a[j][i];
                a[j][i] = a[j][m];
                a[j][m] = t;
            }
        }
        if x != 0.0 {
            for i in (m + 1)..=n {
                let mut y = a[i][m - 1];
                if y != 0.0 {
                    y /= x;
                    a[i][m - 1] = y;
                    for j in m..=n {
                        a[i][j] -= y * a[m][j];
                    }
                    for j in 1..=n {
                        a[j][m] += y * a[j][i];
                    }
                }
            }
        }
    }
}

fn sign(a: f64, b: f64) -> f64 {
    if b >= 0.0 {
        a.abs()
    } else {
        -a.abs()
    }
}

#[allow(clippy::many_single_char_names)]
fn hqr(a: &mut [Vec<f64>], n: usize) -> Option<Vec<C64>> {
    let mut wr = vec![0.0; n + 1];
    let mut wi = vec![0.0; n + 1];
    let mut anorm = 0.0;
    for i in 1..=n {
        for j in i.saturating_sub(1).max(1)..=n {
            anorm += a[i][j].abs();
        }
    }
    let mut nn = n as isize;
    let mut t = 0.0;
    let (mut p, mut q, mut r): (f64, f64, f64);
    let (mut x, mut y, mut z, mut w): (f64, f64, f64, f64);
    while nn >= 1 {
        let mut its = 0;
        loop {
            let nu = nn as usize;
            let mut l = nu;
            while l >= 2 {
                let mut s = a[l - 1][l - 1].abs() + a[l][l].abs();
                if s == 0.0 {
                    s = anorm;
                }
                if a[l][l - 1].abs() + s == s {
                    a[l][l - 1] = 0.0;
                    break;
                }
                l -= 1;
            }
            x = a[nu][nu];
            if l == nu {
                wr[nu] = x + t;
                wi[nu] = 0.0;
                nn -= 1;
            } else {
                y = a[nu - 1][nu - 1];
                w = a[nu][nu - 1] * a[nu - 1][nu];
                if l == nu - 1 {
                    p = 0.5 * (y - x);
                    q = p * p + w;
                    z = q.abs().sqrt();
                    x += t;
                    if q >= 0.0 {
                        z = p + sign(z, p);
                        wr[nu - 1] = x + z;
                        wr[nu] = x + z;
                        if z != 0.0 {
                            wr[nu] = x - w / z;
                        }
                        wi[nu - 1] = 0.0;
                        wi[nu] = 0.0;
                    } else {
                        wr[nu - 1] = x + p;
                        wr[nu] = x + p;
                        wi[nu - 1] = -z;
                        wi[nu] = z;
                    }
                    nn -= 2;
                } else {
                    if its >= 60 {
                        return None;
                    }
                    if its == 10 || its == 20 || its == 40 {
                        t += x;
                        for i in 1..=nu {
                            a[i][i] -= x;
                        }
                        let s = a[nu][nu - 1].abs() + a[nu - 1][nu - 2].abs();
                        x = 0.75 * s;
                        y = x;
                        w = -0.4375 * s * s;
                    }
                    its += 1;
                    let mut m = nu - 2;
                    loop {
                        z = a[m][m];
                        r = x - z;
                        let s0 = y - z;
                        p = (r * s0 - w) / a[m + 1][m] + a[m][m + 1];
                        q = a[m + 1][m + 1] - z - r - s0;
                        r = a[m + 2][m + 1];
                        let s = p.abs() + q.abs() + r.abs();
                        p /= s;
                        q /= s;
                        r /= s;
                        if m == l {
                            break;
                        }
                        let u = a[m][m - 1].abs() * (q.abs() + r.abs());
                        let v = p.abs() * (a[m - 1][m - 1].abs() + z.abs() + a[m + 1][m + 1].abs());
                        if u + v == v {
                            break;
                        }
                        m -= 1;
                    }
                    for i in (m + 2)..=nu {
                        a[i][i - 2] = 0.0;
                        if i != m + 2 {
                            a[i][i - 3] = 0.0;
                        }
                    }
                    let mut k = m;
                    while k < nu {
                        if k != m {
                            p = a[k][k - 1];
                            q = a[k + 1][k - 1];
                            r = 0.0;
                            if k != nu - 1 {
                                r = a[k + 2][k - 1];
                            }
                            x = p.abs() + q.abs() + r.abs();
                            if x != 0.0 {
                                p /= x;
                                q /= x;
                                r /= x;
                            }
                        }
                        let s = sign((p * p + q * q + r * r).sqrt(), p);
                        if s != 0.0 {
                            if k == m {
                                if l != m {
                                    a[k][k - 1] = -a[k][k - 1];
                                }
                            } else {
                                a[k][k - 1] = -s * x;
                            }
                            p += s;
                            x = p / s;
                            y = q / s;
                            z = r / s;
                            q /= p;
                            r /= p;
                            for j in k..=nu {
                                p = a[k][j] + q * a[k + 1][j];
                                if k != nu - 1 {
                                    p += r * a[k + 2][j];
                                    a[k + 2][j] -= p * z;
                                }
                                a[k + 1][j] -= p * y;
                                a[k][j] -= p * x;
                            }
                            let mmin = if nu < k + 3 { nu } else { k + 3 };
                            for i in l..=mmin {
                                p = x * a[i][k] + y * a[i][k + 1];
                                if k != nu - 1 {
                                    p += z * a[i][k + 2];
                                    a[i][k + 2] -= p * r;
                                }
                                a[i][k + 1] -= p * q;
                                a[i][k] -= p;
                            }
                        }
                        k += 1;
                    }
                }
            }
            if nn < 1 || l + 1 >= nn as usize {
                break;
            }
        }
    }
    Some((1..=n).map(|i| C64::new(wr[i], wi[i])).collect())
}

// ------------------------------------------------------------------ the pencil

/// A sparse pencil A + sB on a pattern (handle values, as the engine's matrices).
struct Pencil {
    n: usize,
    pat: Pattern,
    a: Vec<f64>,
    b: Vec<f64>,
}

impl Pencil {
    fn dense(&self, s0: f64) -> (Vec<f64>, Vec<f64>) {
        let n = self.n;
        let (mut ad, mut bd) = (vec![0.0; n * n], vec![0.0; n * n]);
        for (h, &(r, c)) in self.pat.pos.iter().enumerate().skip(1) {
            ad[(r - 1) * n + c - 1] += self.a[h] + s0 * self.b[h];
            bd[(r - 1) * n + c - 1] += self.b[h];
        }
        (ad, bd)
    }
    fn norms(&self) -> (f64, f64) {
        (self.a.iter().map(|v| v * v).sum::<f64>().sqrt(), self.b.iter().map(|v| v * v).sum::<f64>().sqrt())
    }
    /// Candidate finite eigenvalues and the shift used: shift and invert at s0 (the first of `shifts` where A + s0 B is
    /// regular).
    /// `Err("singular")`: the pencil is singular at every shift (its determinant is zero for all s); `Err("qr")`: the
    /// eigenvalue iteration did not converge.
    fn candidates(&self, shifts: &[f64]) -> Result<(Vec<C64>, f64), &'static str> {
        let n = self.n;
        for &s0 in shifts {
            let (mut ad, bd) = self.dense(s0);
            let Some(piv) = lu_dense(&mut ad, n) else { continue };
            // M = (A + s0 B)^-1 B, column by column
            let mut m = vec![0.0; n * n];
            let mut col = vec![0.0; n];
            for j in 0..n {
                for i in 0..n {
                    col[i] = bd[i * n + j];
                }
                if col.iter().all(|v| *v == 0.0) {
                    continue;
                }
                lu_solve(&ad, &piv, n, &mut col);
                for i in 0..n {
                    m[i * n + j] = col[i];
                }
            }
            let mu = eigenvalues(&m, n).ok_or("qr")?;
            let big = mu.iter().fold(0.0f64, |a, v| a.max(v.norm()));
            if big == 0.0 {
                return Ok((vec![], s0));
            }
            return Ok((mu.into_iter().filter(|u| u.norm() > 1e-13 * big).map(|u| C64::new(s0, 0.0) - C64::new(1.0, 0.0) / u).collect(), s0));
        }
        Err("singular")
    }
    fn vals(&self, s: C64) -> Vec<C64> {
        let mut v: Vec<C64> = self.a.iter().zip(&self.b).map(|(a, b)| C64::new(*a, 0.0) + s * C64::new(*b, 0.0)).collect();
        v[0] = C64::default();
        v
    }
    fn mul(&self, m: &[f64], x: &[C64]) -> Vec<C64> {
        let mut y = vec![C64::default(); self.n + 1];
        for (h, &(r, c)) in self.pat.pos.iter().enumerate().skip(1) {
            if m[h] != 0.0 {
                y[r] += C64::new(m[h], 0.0) * x[c];
            }
        }
        y
    }
    /// Rayleigh-quotient iteration from `s`: (root, relative residual). None when the iteration leaves the candidate.
    fn polish(&self, lu: &mut Lu<C64>, s: C64) -> Option<(C64, f64)> {
        let n = self.n;
        let mut x: Vec<C64> = (0..=n).map(|i| if i == 0 { C64::default() } else { C64::new(1.0 + 0.37 * ((i * 7919) % 13) as f64, 0.11 * ((i * 104729) % 7) as f64) }).collect();
        let mut sig = s;
        let mut best = s;
        for it in 0..12 {
            let mut v = self.vals(sig);
            if lu.factor(&v).is_err() {
                // exactly on a root: the matrix is singular there
                if it == 0 {
                    return Some((sig, 0.0));
                }
                sig = sig * C64::new(1.0 + 1e-10, 1e-12);
                v = self.vals(sig);
                if lu.factor(&v).is_err() {
                    return Some((sig, 0.0));
                }
            }
            let mut z = self.mul(&self.b, &x);
            z[0] = C64::default();
            lu.solve(&mut z);
            z[0] = C64::default();
            let (mut num, mut den) = (C64::default(), 0.0);
            for i in 1..=n {
                num += conj(x[i]) * z[i];
                den += x[i].re * x[i].re + x[i].im * x[i].im;
            }
            if den == 0.0 || num.norm() == 0.0 {
                return None;
            }
            let mu = num / C64::new(den, 0.0);
            let p = sig - C64::new(1.0, 0.0) / mu;
            let zn = z.iter().map(|v| v.norm()).fold(0.0, f64::max).max(1e-300);
            x = z.iter().map(|v| *v / C64::new(zn, 0.0)).collect();
            let step = (p - sig).norm();
            best = p;
            if it > 0 && step <= 1e-13 * p.norm().max(1e-300) {
                break;
            }
            sig = p;
        }
        // residual of (A + pB) x against the size of its two parts: a spurious root (from the infinite eigenvalues, Bx ~ 0)
        // leaves Ax whole; the size has a floor of 1e-6 of the matrix's own (a root at s = 0 makes Ax itself tiny)
        let ax = self.mul(&self.a, &x);
        let bx = self.mul(&self.b, &x);
        let (mut res, mut sz) = (0.0f64, 0.0f64);
        for i in 1..=n {
            res = res.max((ax[i] + best * bx[i]).norm());
            sz = sz.max(ax[i].norm()).max((best * bx[i]).norm());
        }
        let (na, nb) = self.norms();
        let xm = x.iter().map(|v| v.norm()).fold(0.0, f64::max);
        sz = sz.max(1e-6 * (na + best.norm() * nb) * xm);
        Some((best, if sz > 0.0 { res / sz } else { 1.0 }))
    }
    /// Every finite eigenvalue: candidates from the dense step, each polished and checked.
    fn roots(&self, shifts: &[f64]) -> Result<Vec<C64>, &'static str> {
        let (cand, s0) = self.candidates(shifts)?;
        let mut lu: Lu<C64> = Lu::new(self.n, &self.pat);
        let mut out = Vec::new();
        // a root at the origin (a coupling capacitor's zero) comes out of the shift as a tiny number: absolute
        // tolerance on the shift's scale
        let near = 1e-9 * s0.abs().max(cand.iter().map(|c| c.norm()).fold(f64::INFINITY, f64::min).min(1e300));
        for c in cand {
            if !(c.re.is_finite() && c.im.is_finite()) {
                continue;
            }
            match self.polish(&mut lu, c) {
                Some((p, res)) if res < 1e-6 && (p - c).norm() <= 1e-3 * c.norm() + near => out.push(p),
                _ => {}
            }
        }
        // conjugate pairs exactly conjugate, real roots exactly real, roots at the origin exactly 0
        let mut fixed: Vec<C64> = Vec::with_capacity(out.len());
        for p in out {
            if p.norm() <= near {
                fixed.push(C64::default());
            } else if p.im.abs() <= 1e-9 * p.norm() {
                fixed.push(C64::new(p.re, 0.0));
            } else {
                fixed.push(p);
            }
        }
        // pair each complex root with its conjugate (averaged); an unpaired one gets its mirror
        let mut res: Vec<C64> = Vec::new();
        let mut used = vec![false; fixed.len()];
        for i in 0..fixed.len() {
            if used[i] {
                continue;
            }
            used[i] = true;
            let p = fixed[i];
            if p.im == 0.0 {
                res.push(p);
                continue;
            }
            let mut best: Option<(usize, f64)> = None;
            for j in 0..fixed.len() {
                if !used[j] {
                    let d = (fixed[j] - conj(p)).norm();
                    if d <= 1e-6 * p.norm() && best.is_none_or(|(_, bd)| d < bd) {
                        best = Some((j, d));
                    }
                }
            }
            let (re, im) = match best {
                Some((j, _)) => {
                    used[j] = true;
                    (0.5 * (p.re + fixed[j].re), 0.5 * (p.im.abs() + fixed[j].im.abs()))
                }
                None => (p.re, p.im.abs()),
            };
            res.push(C64::new(re, im));
            res.push(C64::new(re, -im));
        }
        res.sort_by(|a, b| a.norm().partial_cmp(&b.norm()).unwrap_or(std::cmp::Ordering::Equal).then(b.im.partial_cmp(&a.im).unwrap_or(std::cmp::Ordering::Equal)));
        Ok(res)
    }
}

fn conj(z: C64) -> C64 {
    C64::new(z.re, -z.im)
}

/// H(s) = cᵀ (G + sC)⁻¹ b by a sparse solve; None when singular there.
fn transfer(p: &Pencil, lu: &mut Lu<C64>, s: C64, b: &[(usize, f64)], c: &[(usize, f64)]) -> Option<C64> {
    transfer_x(p, lu, s, b, c, 0).map(|(h, _)| h)
}

/// `transfer`, and the largest magnitude among the first `nodes` unknowns of the solution (the scale of the circuit's own
/// response to the same input: the round-off floor of H is a small fraction of it).
fn transfer_x(p: &Pencil, lu: &mut Lu<C64>, s: C64, b: &[(usize, f64)], c: &[(usize, f64)], nodes: usize) -> Option<(C64, f64)> {
    lu.factor(&p.vals(s)).ok()?;
    let mut x = vec![C64::default(); p.n + 1];
    for &(k, v) in b {
        x[k] += C64::new(v, 0.0);
    }
    x[0] = C64::default();
    lu.solve(&mut x);
    let mut h = C64::default();
    for &(k, v) in c {
        if k != 0 {
            h += C64::new(v, 0.0) * x[k];
        }
    }
    let scale = (1..=nodes.min(p.n)).map(|k| x[k].norm()).fold(0.0, f64::max);
    Some((h, scale))
}

/// A transfer below this fraction of the circuit's own node voltages is round-off, not a response.
const ROUND_OFF_FLOOR: f64 = 1e-8;

fn out_label(c: &Circuit, out_n: usize, ref_n: usize) -> String {
    if ref_n == 0 { c.nets[out_n].name.clone() } else { format!("{},{}", c.nets[out_n].name, c.nets[ref_n].name) }
}

/// The bordered pencil is singular at every shift: H(s) = 0 for all s. Say so, with the usual causes.
fn zero_transfer(c: &Circuit, source: &str, out_n: usize, ref_n: usize) -> Vec<Diag> {
    vec![Diag::error(
        codes::E_NUMERIC,
        format!("The transfer from {source} to {} is zero at the operating point, so it has no zeros to find.", out_label(c, out_n, ref_n)),
        "Likely reasons: a switch that is off at the DC point (a gate at 0 V at t=0 cuts the path), a symmetric rectifier whose two halves cancel, an output node that another ideal source holds, or a node held only by leakage. Pick another output or source, or change the circuit so a signal path conducts.",
    )
    .with_parts([source.to_string()])]
}

/// H is a few round-off units: the roots found would be noise.
fn round_off_transfer(c: &Circuit, source: &str, out_n: usize, ref_n: usize, peak: f64, scale: f64) -> Vec<Diag> {
    let db = -20.0 * (peak / scale).max(1e-300).cr_log10();
    vec![Diag::error(
        codes::E_NUMERIC,
        format!("The transfer from {source} to {} is at round-off level ({db:.0} dB below the circuit's own response), so its poles and zeros would be noise and are not shown.", out_label(c, out_n, ref_n)),
        "Likely reasons: a switch that is off at the DC point, a symmetric rectifier whose halves cancel, an output node that another ideal source holds, or a node held only by leakage. Pick another output or source.",
    )
    .with_parts([source.to_string()])]
}

/// Pole-zero analysis of the transfer from `source` (its value) to `output` ("OUT", "V(OUT)" or "V(OUT,REF)").
pub fn pz(c: &Circuit, output: &str, source: &str, o: &SimOptions) -> Result<PzResult, Vec<Diag>> {
    let bad = |m: String, fix: &str| vec![Diag::error(codes::E_PARAM, m, fix.to_string())];
    let Some(si) = c.part_index(source) else {
        if let Some(why) = crate::circuit::bypass_reason(c, source) {
            return Err(bad(format!("Pole-zero input source {why}, so it is not in the simulated circuit."), "Put the source back in the circuit, or name another one."));
        }
        return Err(bad(format!("Pole-zero input source {source} is not in the circuit."), "Name the input source by its id, for example V1."));
    };
    let kind = c.parts[si].kind.as_str();
    if !matches!(kind, "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "idc" | "isin" | "ifunc" | "battery") {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            format!("Pole-zero input source {source} is a {kind}, not an independent source."),
            "Pick a vdc, vsin, idc or isin part as the input source.",
        )
        .with_parts([source.to_string()])]);
    }
    let (on, oref) = crate::noise::split_output_in(c, output);
    let Some(out_n) = crate::noise::net_index(c, &on) else {
        return Err(bad(format!("There is no net {on} in the circuit for the pole-zero output."), "Label the output net and name it, for example OUT."));
    };
    let ref_n = match &oref {
        Some(r) => crate::noise::net_index(c, r).ok_or_else(|| bad(format!("There is no net {r} in the circuit for the pole-zero reference."), "Name a labelled net, or leave it out for ground."))?,
        None => 0,
    };
    if out_n == ref_n {
        return Err(bad(format!("The pole-zero output {on} is the reference node itself."), "Pick an output net other than ground or the reference."));
    }
    let mut e = crate::analysis::engine_for(c, o)?;
    let n = e.n_unknowns();
    if n > MAX_PZ_UNKNOWNS {
        return Err(bad(
            format!("The circuit has {n} unknowns. The pole-zero analysis takes at most {MAX_PZ_UNKNOWNS}."),
            "Run it on the part of the circuit that sets the response (the filter or amplifier stage).",
        ));
    }
    e.op().map_err(|d| vec![d])?;
    let (g, cm) = e.linearize().map_err(|d| vec![d])?;
    // a device whose small-signal stamp is not G + sC (a transmission line) has no finite pole-zero form
    let mut probe = vec![C64::default(); g.len()];
    let mut irrational = Vec::new();
    for (k, d) in e.devs.iter().enumerate() {
        if d.ac_load_lag() {
            continue;
        }
        probe.iter_mut().for_each(|v| *v = C64::default());
        d.ac_load(1e3, &mut probe);
        if probe.iter().any(|v| v.re != 0.0 || v.im != 0.0) {
            irrational.push(c.parts[k].id.clone());
        }
    }
    if !irrational.is_empty() {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            format!("{} {} a delay (transmission line): its response has no finite set of poles and zeros.", irrational.join(", "), if irrational.len() == 1 { "is" } else { "are" }),
            "Replace the line with a lumped model (an LC ladder) for the pole-zero analysis, or use the AC analysis.",
        )
        .with_parts(irrational)]);
    }
    let pat = e.pattern().clone();
    let br = e.devs[si].branch();
    let (pa, pb) = (c.parts[si].nets[0], c.parts[si].nets[1]);
    let bvec: Vec<(usize, f64)> = match br {
        Some(b) => vec![(b, 1.0)],
        None => vec![(pa, 1.0), (pb, -1.0)],
    };
    let cvec: Vec<(usize, f64)> = vec![(out_n, 1.0), (ref_n, -1.0)];
    let poles_p = Pencil { n, pat: pat.clone(), a: g.clone(), b: cm.clone() };
    let (na, nb) = poles_p.norms();
    let typ = if nb > 0.0 { na / nb } else { 1.0 };
    let shifts = [0.0, 0.6180339887 * typ, 0.1 * typ, 7.389 * typ, 1.0];
    let mut diags = std::mem::take(&mut e.diags);
    let qr_fail = |what: &str| {
        vec![Diag::error(
            codes::E_NUMERIC,
            format!("The {what} could not be computed: the eigenvalue iteration did not converge."),
            "Check the circuit for parts with extreme values (a huge capacitance next to a tiny one) or run the AC analysis instead.",
        )]
    };
    let poles = poles_p.roots(&shifts).map_err(|why| {
        if why == "singular" {
            vec![Diag::error(
                codes::E_NUMERIC,
                "The poles could not be computed: the small-signal matrix is singular at every frequency.".to_string(),
                "Look for a node nothing sets (a floating node) or a loop of voltage sources.",
            )]
        } else {
            qr_fail("poles")
        }
    })?;
    // zeros: the bordered pencil [[G + sC, b], [c^T, 0]] (one more unknown, index n + 1)
    let mut zpat = pat.clone();
    let k1 = n + 1;
    let mut za = g.clone();
    let mut zb = cm.clone();
    let mut put = |pt: &mut Pattern, r: usize, cc: usize, v: f64| {
        let h = pt.entry(r, cc);
        if h == 0 {
            return;
        }
        if h >= za.len() {
            za.resize(h + 1, 0.0);
            zb.resize(h + 1, 0.0);
        }
        za[h] += v;
    };
    for &(k, v) in &bvec {
        put(&mut zpat, k, k1, v);
    }
    for &(k, v) in &cvec {
        put(&mut zpat, k1, k, v);
    }
    put(&mut zpat, k1, k1, 0.0);
    za.resize(zpat.len(), 0.0);
    zb.resize(zpat.len(), 0.0);
    let zeros_p = Pencil { n: n + 1, pat: zpat, a: za, b: zb };
    // shifts away from 0 first (a zero at DC makes the bordered matrix singular there), scaled to the poles
    let ps = poles.iter().map(|p| p.norm()).filter(|v| *v > 0.0).fold(f64::INFINITY, f64::min);
    let base = if ps.is_finite() { ps } else { typ };
    let zshift = [0.6180339887 * base, 2.718281828 * base, 0.1 * base, 0.0, 0.6180339887 * typ, 1.0];
    let zeros = zeros_p.roots(&zshift).map_err(|why| if why == "singular" { zero_transfer(c, source, out_n, ref_n) } else { qr_fail("zeros") })?;
    // gain constant at a frequency inside the roots' range where |H| is not tiny, and the self check
    let mut lu: Lu<C64> = Lu::new(n, &pat);
    let mags: Vec<f64> = poles.iter().chain(zeros.iter()).map(|v| v.norm()).filter(|v| *v > 0.0).collect();
    let (lo, hi) = if mags.is_empty() {
        (1.0, 1e6)
    } else {
        (mags.iter().cloned().fold(f64::INFINITY, f64::min), mags.iter().cloned().fold(0.0, f64::max))
    };
    let (wlo, whi) = (lo / 30.0, hi * 30.0);
    let rebuild = |s: C64, k: C64| {
        let mut h = k;
        for z in &zeros {
            h = h * (s - *z);
        }
        for p in &poles {
            h = h / (s - *p);
        }
        h
    };
    let unit = |s: C64| rebuild(s, C64::new(1.0, 0.0));
    let npts = 41;
    let ws: Vec<f64> = (0..npts).map(|i| wlo * (whi / wlo).cr_powf(i as f64 / (npts - 1) as f64)).collect();
    let nodes = c.nets.len().saturating_sub(1);
    let hx: Vec<Option<(C64, f64)>> = ws.iter().map(|&w| transfer_x(&poles_p, &mut lu, C64::new(0.0, w), &bvec, &cvec, nodes)).collect();
    let hs: Vec<Option<C64>> = hx.iter().map(|v| v.map(|(h, _)| h)).collect();
    let peak = hs.iter().flatten().map(|h| h.norm()).fold(0.0, f64::max);
    let xscale = hx.iter().flatten().map(|(_, sc)| *sc).fold(0.0, f64::max);
    // k from the point with the largest |H| (least round-off)
    let mut k = C64::default();
    let mut best = 0.0;
    for (i, h) in hs.iter().enumerate() {
        if let Some(h) = h {
            let u = unit(C64::new(0.0, ws[i]));
            if h.norm() > best && u.norm() > 0.0 && u.norm().is_finite() {
                best = h.norm();
                k = *h / u;
            }
        }
    }
    let gain = if k.im.abs() <= 1e-6 * k.norm() { k.re } else { k.re.signum() * k.norm() };
    let mut check = 0.0f64;
    if peak > 0.0 {
        for (i, h) in hs.iter().enumerate() {
            if let Some(h) = h {
                let r = rebuild(C64::new(0.0, ws[i]), C64::new(gain, 0.0));
                // relative to the response there, floored at 1e-9 of its peak (a deep notch is all round-off)
                let d = (r - *h).norm() / h.norm().max(1e-9 * peak);
                if d.is_finite() {
                    check = check.max(d);
                }
            }
        }
    }
    // the transfer is all round-off (it is below a hundred-millionth of the circuit's own response to the same input) and the
    // roots do not rebuild it: they are noise, so they are not shown
    if check > 1e-3 && peak <= ROUND_OFF_FLOOR * xscale {
        return Err(round_off_transfer(c, source, out_n, ref_n, peak, xscale));
    }
    if check > 1e-3 {
        diags.push(Diag::warning(
            codes::W_PZ,
            format!("The poles and zeros found rebuild the AC response only to {:.1} %: a root may be missing or a pole and zero cancel.", 100.0 * check),
            "Compare with the AC analysis. Poles and zeros far outside the circuit's frequency range are the least accurate.",
        ));
    }
    let dc_gain = transfer(&poles_p, &mut lu, C64::default(), &bvec, &cvec).filter(|h| h.re.is_finite()).map(|h| h.re);
    let oname = match ref_n {
        0 => format!("V({})", c.nets[out_n].name),
        r => format!("V({},{})", c.nets[out_n].name, c.nets[r].name),
    };
    Ok(PzResult {
        transfer: format!("{oname}/{}({source})", if br.is_some() { "V" } else { "I" }),
        output: oname,
        source: source.to_string(),
        poles: poles.into_iter().map(PzRoot::of).collect(),
        zeros: zeros.into_iter().map(PzRoot::of).collect(),
        gain,
        dc_gain,
        check,
        diags,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn circuit(parts: &str) -> Circuit {
        crate::load(&format!(r#"{{"bsc":1,"name":"t","parts":[{parts}],"wires":[],"labels":[{{"name":"IN","at":[0,0]}},{{"name":"OUT","at":[10,0]}}],"probes":[]}}"#)).unwrap()
    }

    #[test]
    fn a_coupling_capacitor_gives_a_zero_at_the_origin() {
        // C1 100 nF in series, R1 1 k to ground: H = sRC / (1 + sRC), zero at 0, pole at -1e4 rad/s
        let c = circuit(r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":0}},{"id":"G1","type":"gnd","pins":[[0,4]]},
            {"id":"C1","type":"cap","pins":[[0,0],[10,0]],"p":{"c":1e-7}},{"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000}},{"id":"G2","type":"gnd","pins":[[10,4]]}"#);
        let r = pz(&c, "OUT", "V1", &SimOptions::default()).unwrap();
        assert_eq!(r.zeros.len(), 1, "{:?}", r.zeros);
        assert_eq!((r.zeros[0].re, r.zeros[0].im), (0.0, 0.0));
        assert_eq!(r.poles.len(), 1);
        assert!((r.poles[0].re + 1e4).abs() < 1e-6, "{:?}", r.poles);
        assert!(r.check < 1e-9, "{}", r.check);
        assert!(r.dc_gain.unwrap().abs() < 1e-12);
    }

    fn message(e: &[Diag]) -> String {
        e.iter().map(|d| format!("{} {}", d.message, d.fix)).collect::<Vec<_>>().join(" | ")
    }

    #[test]
    fn a_zero_transfer_is_named_not_reported_as_a_convergence_failure() {
        // OUT hangs on its own resistor to ground: nothing couples V1 to it, so H(s) = 0 at every s
        let c = circuit(r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},{"id":"G1","type":"gnd","pins":[[0,4]]},
            {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},{"id":"G3","type":"gnd","pins":[[4,0]]},
            {"id":"R2","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000}},{"id":"G2","type":"gnd","pins":[[10,4]]}"#);
        let e = pz(&c, "OUT", "V1", &SimOptions::default()).unwrap_err();
        let m = message(&e);
        assert!(m.contains("The transfer from V1 to OUT is zero at the operating point"), "{m}");
        assert!(m.contains("switch") && m.contains("rectifier") && m.contains("leakage"), "the likely reasons are named: {m}");
        assert!(!m.contains("did not converge") && !m.contains("extreme values"), "{m}");
    }

    #[test]
    fn the_full_bridge_example_says_its_transfer_is_zero() {
        let f = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/transformers/full-bridge-center-tapped-secondary.bsc");
        let Ok(text) = std::fs::read_to_string(&f) else { return };
        let c = crate::load(&text).unwrap();
        let e = pz(&c, "OUT", "V1", &SimOptions::default()).unwrap_err();
        let m = message(&e);
        assert!(m.contains("is zero at the operating point"), "{m}");
        assert!(!m.contains("did not converge"), "{m}");
    }

    #[test]
    fn a_normal_circuit_still_gives_its_poles_and_no_zero_message() {
        // RC low-pass: one pole at -1/RC, no finite zero
        let c = circuit(r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":0}},{"id":"G1","type":"gnd","pins":[[0,4]]},
            {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},{"id":"C1","type":"cap","pins":[[10,0],[10,4]],"p":{"c":1e-6}},{"id":"G2","type":"gnd","pins":[[10,4]]}"#);
        let r = pz(&c, "OUT", "V1", &SimOptions::default()).unwrap();
        assert_eq!(r.poles.len(), 1);
        assert!((r.poles[0].re + 1e3).abs() < 1e-6, "{:?}", r.poles);
        assert!(r.zeros.is_empty(), "{:?}", r.zeros);
        assert!(r.check < 1e-9);
    }

    #[test]
    fn a_round_off_transfer_is_refused_in_words() {
        let c = circuit(r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},{"id":"G1","type":"gnd","pins":[[0,4]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000}},{"id":"G2","type":"gnd","pins":[[10,4]]}"#);
        let out = crate::noise::net_index(&c, "OUT").unwrap();
        let m = message(&round_off_transfer(&c, "V1", out, 0, 3e-12, 1.0));
        assert!(m.contains("The transfer from V1 to OUT is at round-off level (230 dB"), "{m}");
        assert!(m.contains("not shown") && !m.contains("did not converge"), "{m}");
        // the floor is far below any response worth analysing
        assert!(ROUND_OFF_FLOOR <= 1e-7);
    }

    #[test]
    fn a_singular_pencil_is_told_apart_from_a_failed_iteration() {
        // [[1, 0], [0, 0]] + s [[0, 0], [0, 0]] is singular at every shift: not a QR failure
        let mut pat = Pattern::new();
        let hs: Vec<usize> = (1..=2).map(|i| pat.entry(i, i)).collect();
        let mut a = vec![0.0; pat.len()];
        a[hs[0]] = 1.0;
        let b = vec![0.0; pat.len()];
        let p = Pencil { n: 2, pat, a, b };
        assert_eq!(p.roots(&[0.0, 1.0, 2.0]).unwrap_err(), "singular");
    }

    #[test]
    fn eigenvalues_of_a_companion_matrix() {
        // x^3 - 6x^2 + 11x - 6 = (x-1)(x-2)(x-3)
        let m = [6.0, -11.0, 6.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        let mut e: Vec<f64> = eigenvalues(&m, 3).unwrap().iter().map(|v| v.re).collect();
        e.sort_by(|a, b| a.partial_cmp(b).unwrap());
        for (a, b) in e.iter().zip([1.0, 2.0, 3.0]) {
            assert!((a - b).abs() < 1e-12, "{e:?}");
        }
        // rotation: +-i
        let e = eigenvalues(&[0.0, -1.0, 1.0, 0.0], 2).unwrap();
        assert!(e.iter().all(|v| v.re.abs() < 1e-15 && (v.im.abs() - 1.0).abs() < 1e-15), "{e:?}");
    }
}
