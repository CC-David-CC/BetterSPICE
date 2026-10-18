//! Shared building blocks for the extended devices: smooth contacts with a
//! fixed-size transition schedule (bounce, break-before-make), R+L coils,
//! LED junctions, parameter specs and exact diagnostics.

use crate::circuit::Part;
use crate::device::{Edge, G2};
use crate::diag::{codes, eng, Diag};
use crate::engine::{LoadCtx, Setup};
use crate::num::{exp_lim, pnjlim, VT};
pub use crate::params::Spec;

pub const INF: f64 = f64::INFINITY;

pub const fn gt0(key: &'static str) -> Spec {
    Spec { key, min: 0.0, max: INF, open_min: true }
}
pub const fn ge0(key: &'static str) -> Spec {
    Spec { key, min: 0.0, max: INF, open_min: false }
}
pub const fn any(key: &'static str) -> Spec {
    Spec { key, min: -INF, max: INF, open_min: false }
}
pub const fn range(key: &'static str, min: f64, max: f64) -> Spec {
    Spec { key, min, max, open_min: false }
}

/// `E_PARAM` naming part, type, key, value and the allowed range.
pub fn param_err(p: &Part, key: &str, msg: impl Into<String>, fix: impl Into<String>) -> Diag {
    let _ = key;
    Diag::error(codes::E_PARAM, msg, fix).with_parts([p.id.clone()]).with_at(p.pins.first().copied())
}

/// `E_PARAM` for an unknown variant.
pub fn variant_err(p: &Part, allowed: &[&str]) -> Diag {
    let v = p.variant.as_deref().unwrap_or("");
    param_err(
        p,
        "variant",
        format!("{} ({}) variant {} is unknown; allowed {}.", p.id, p.kind, v, allowed.join(", ")),
        format!("Set {} variant to one of {}.", p.id, allowed.join(", ")),
    )
}

/// Checks `lo < hi` for two parameters (e.g. vdrop below vpick).
pub fn order_check(p: &Part, lo_key: &str, lo: f64, hi_key: &str, hi: f64, out: &mut Vec<Diag>) {
    if lo >= hi {
        out.push(param_err(
            p,
            lo_key,
            format!("{} ({}) parameter {} = {} must be below {} = {}.", p.id, p.kind, lo_key, fmt(lo), hi_key, fmt(hi)),
            format!("Set {} {} below {}.", p.id, lo_key, fmt(hi)),
        ));
    }
}

pub fn fmt(x: f64) -> String {
    if x == 0.0 || (x.abs() >= 1e-3 && x.abs() < 1e6) {
        format!("{}", (x * 1e9).round() / 1e9)
    } else {
        format!("{x:e}")
    }
}

pub fn eng_s(t: f64) -> String {
    eng(t, "s")
}

// ------------------------------------------------------------------ contact

/// Maximum queued transitions per contact (bounce train + a make).
const QN: usize = 8;

/// A contact between two nodes. The conductance moves exponentially (linear
/// in log g, C1 smoothstep) between `goff` and `gon` over `tsw`, so the
/// stamp depends only on time: linear for Newton, exact start and end times
/// are breakpoints. Future transitions (bounce, delayed make) sit in a
/// fixed-size queue: no allocation while running.
#[derive(Clone, Debug)]
pub struct Contact {
    pub a: usize,
    pub b: usize,
    g2: G2,
    lon: f64,
    loff: f64,
    pub edge: Edge,
    q: [(f64, f64); QN],
    nq: usize,
    /// Last accepted time (for pin currents).
    t_acc: f64,
}

impl Contact {
    pub fn new(a: usize, b: usize, ron: f64, roff: f64, tsw: f64, closed: bool) -> Contact {
        let v = if closed { 1.0 } else { 0.0 };
        Contact { a, b, g2: G2::default(), lon: -ron.ln(), loff: -roff.ln(), edge: Edge::new(v, tsw), q: [(0.0, 0.0); QN], nq: 0, t_acc: 0.0 }
    }
    pub fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.b);
    }
    pub fn set_r(&mut self, ron: f64, roff: f64) {
        self.lon = -ron.ln();
        self.loff = -roff.ln();
    }
    #[inline]
    pub fn g_at(&self, t: f64) -> f64 {
        let s = self.edge.value(t);
        (self.loff + s * (self.lon - self.loff)).exp()
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        self.g2.conductance(cx, self.g_at(cx.t));
    }
    /// Current a -> b at the last accepted point.
    #[inline]
    pub fn current(&self, x: &[f64]) -> f64 {
        self.g2.v(x) * self.g_at(self.t_acc)
    }
    /// Target state (true = closed or closing).
    pub fn closed(&self) -> bool {
        self.final_target() > 0.5
    }
    fn final_target(&self) -> f64 {
        if self.nq > 0 {
            self.q[self.nq - 1].1
        } else {
            self.edge.target
        }
    }
    /// Jump to a state instantly (DC operating point, restore).
    pub fn set_now(&mut self, closed: bool) {
        let v = if closed { 1.0 } else { 0.0 };
        self.nq = 0;
        self.edge = Edge { from: v, target: v, t0: -1.0, tr: self.edge.tr };
    }
    /// Drop queued transitions.
    pub fn cancel(&mut self) {
        self.nq = 0;
    }
    fn push(&mut self, t: f64, v: f64) {
        if self.nq < QN {
            self.q[self.nq] = (t, v);
            self.nq += 1;
        }
    }
    /// Schedule a move to `closed` starting at `t` (>= now). A closing move
    /// with `bounce` > 0 chatters open/closed for `bounce` seconds and then
    /// stays closed. Previously queued moves are replaced.
    pub fn go(&mut self, t: f64, closed: bool, bounce: f64) {
        self.nq = 0;
        let v = if closed { 1.0 } else { 0.0 };
        if !closed || bounce <= 0.0 {
            self.push(t, v);
            return;
        }
        // decaying bounce train: closed, open, closed, open, closed
        const F: [(f64, f64); 5] = [(0.0, 1.0), (0.35, 0.0), (0.55, 1.0), (0.8, 0.0), (0.9, 1.0)];
        for (f, x) in F {
            self.push(t + f * bounce, x);
        }
    }
    /// Apply due transitions at the accepted time `t`. True = state changed.
    pub fn accept(&mut self, t: f64) -> bool {
        self.t_acc = t;
        let mut ch = false;
        let eps = 1e-15 + t.abs() * 1e-13;
        let mut k = 0;
        while k < self.nq && self.q[k].0 <= t + eps {
            let v = self.q[k].1;
            if v != self.edge.target {
                self.edge.go(t, v);
                ch = true;
            }
            k += 1;
        }
        if k > 0 {
            self.q.copy_within(k..self.nq, 0);
            self.nq -= k;
        }
        ch
    }
    pub fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = self.edge.next_breakpoint(t);
        if self.nq > 0 && self.q[0].0 > t && self.q[0].0 < b {
            b = self.q[0].0;
        }
        b
    }
    /// Fraction 0..1 of closure at the last accepted time (UI).
    pub fn closure(&self) -> f64 {
        self.edge.value(self.t_acc)
    }
}

// --------------------------------------------------------------------- coil

/// Coil: resistance `r` in series with inductance `l`, as a branch current
/// unknown (works with r = 0 and with l = 0).
#[derive(Clone, Debug, Default)]
pub struct Coil {
    pub a: usize,
    pub b: usize,
    pub br: usize,
    pub r: f64,
    pub l: f64,
    st: usize,
    h: [usize; 5],
}

impl Coil {
    pub fn new(a: usize, b: usize, r: f64, l: f64) -> Coil {
        Coil { a, b, r, l, ..Coil::default() }
    }
    pub fn setup(&mut self, s: &mut Setup, what: &str) {
        self.br = s.branch(what);
        let (a, b, br) = (self.a, self.b, self.br);
        self.h = [s.entry(a, br), s.entry(b, br), s.entry(br, a), s.entry(br, b), s.entry(br, br)];
        self.st = s.state_flux();
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        let h = &self.h;
        cx.m[h[0]] += 1.0;
        cx.m[h[1]] -= 1.0;
        cx.m[h[2]] += 1.0;
        cx.m[h[3]] -= 1.0;
        let i = cx.x[self.br];
        let f = self.l * i;
        let (c, ag0) = cx.integrate(self.st, f);
        // tiny series resistance keeps an ideal coil well posed at DC
        cx.m[h[4]] -= self.r.max(1e-6) + ag0 * self.l;
        cx.rhs[self.br] += c - ag0 * f;
    }
    /// Current into pin a.
    #[inline]
    pub fn i(&self, x: &[f64]) -> f64 {
        x[self.br]
    }
}

// ---------------------------------------------------------------------- LED

/// LED / IR emitter junction: i = is (exp(v / (n VT)) - 1), with `is` fitted
/// so that the forward voltage is `vf` at `iref`; series resistance `rs`
/// folded in through an internal node when > 0 (not used by default).
#[derive(Clone, Debug, Default)]
pub struct Led {
    pub a: usize,
    pub k: usize,
    pub is: f64,
    pub vte: f64,
    vcrit: f64,
    g2: G2,
    vd: f64,
    id: f64,
    gd: f64,
}

impl Led {
    pub fn new(a: usize, k: usize, vf: f64, iref: f64, n: f64) -> Led {
        let vte = n * VT;
        let is = iref / (vf / vte).exp();
        let vcrit = vte * (vte / (std::f64::consts::SQRT_2 * is)).ln();
        Led { a, k, is, vte, vcrit, ..Led::default() }
    }
    pub fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.k);
    }
    fn iv(&self, v: f64) -> (f64, f64) {
        if v < -5.0 * self.vte {
            // reverse: saturation current plus leakage
            (-self.is + 1e-12 * v, 1e-12)
        } else {
            let (e, de) = exp_lim(v / self.vte);
            (self.is * (e - 1.0) + 1e-12 * v, self.is * de / self.vte + 1e-12)
        }
    }
    /// Stamp at the guess; returns (vd used, id, gd) for coupled stamps.
    pub fn load(&mut self, cx: &mut LoadCtx) -> (f64, f64, f64) {
        let mut vd = cx.x[self.a] - cx.x[self.k];
        if cx.init {
            vd = self.vcrit.min(1.0);
        } else {
            let (v2, lim) = pnjlim(vd, self.vd, self.vte, self.vcrit);
            vd = v2;
            cx.noncon |= lim;
        }
        let (id, gd) = self.iv(vd);
        let (id, gd) = (id + cx.gmin * vd, gd + cx.gmin);
        self.vd = vd;
        self.id = id;
        self.gd = gd;
        self.g2.conductance(cx, gd);
        self.g2.current(cx, id - gd * vd);
        (vd, id, gd)
    }
    pub fn converged(&self, x: &[f64]) -> bool {
        let vd = x[self.a] - x[self.k];
        let ihat = self.id + self.gd * (vd - self.vd);
        let tol = 1e-3 * ihat.abs().max(self.id.abs()) + 1e-12;
        (ihat - self.id).abs() <= tol
    }
    /// Current a -> k at solution x.
    pub fn current(&self, x: &[f64]) -> f64 {
        self.iv(x[self.a] - x[self.k]).0
    }
}

/// Logic level of `v` against `vth` (true = high).
#[inline]
pub fn level(v: f64, vth: f64) -> bool {
    v > vth
}
