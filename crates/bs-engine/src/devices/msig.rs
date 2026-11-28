//! Shared pieces for the mixed-signal blocks and controller ICs: digital
//! inputs with hysteresis, push-pull outputs tied to supply pins or to an
//! internal level, smooth diodes, timers and parameter helpers.
//!
//! Every output is linear in the node voltages (time-varying conductances
//! driven by an [`Edge`]), so a switching block adds no Newton iterations.
//! Pin currents always sum to zero at the part's own pins.

use serde_json::Value;

use crate::circuit::Part;
use crate::device::{Edge, G2};
use crate::diag::{codes, Diag};
use crate::engine::{LoadCtx, Setup};
use crate::num::pos;

/// Tolerance for "the step landed on this instant".
#[inline]
pub fn at_instant(t: f64, inst: f64) -> bool {
    inst.is_finite() && (t - inst).abs() <= 1e-12 + 1e-9 * inst.abs()
}

/// `t` reached `inst` (or passed it).
#[inline]
pub fn reached(t: f64, inst: f64) -> bool {
    t >= inst || at_instant(t, inst)
}

/// Smallest future time of a list (INFINITY for none); times <= t are skipped.
#[inline]
pub fn next_after(t: f64, cands: &[f64]) -> f64 {
    let mut b = f64::INFINITY;
    for &c in cands {
        if c > t && c < b {
            b = c;
        }
    }
    b
}

/// Digital input with hysteresis: high above `hi`, low below `lo`.
#[derive(Clone, Copy, Debug)]
pub struct Thresh {
    pub hi: f64,
    pub lo: f64,
    pub state: bool,
}

impl Thresh {
    pub fn new(vth: f64, hyst: f64) -> Thresh {
        let h = hyst.max(0.0);
        Thresh { hi: vth + 0.5 * h, lo: vth - 0.5 * h, state: false }
    }
    pub fn with(lo: f64, hi: f64) -> Thresh {
        Thresh { hi: hi.max(lo), lo: lo.min(hi), state: false }
    }
    /// The level the input wants at voltage v.
    #[inline]
    pub fn want(&self, v: f64) -> bool {
        if self.state {
            v > self.lo
        } else {
            v >= self.hi
        }
    }
    /// Update; returns Some(rising) on a change.
    #[inline]
    pub fn update(&mut self, v: f64) -> Option<bool> {
        let w = self.want(v);
        if w != self.state {
            self.state = w;
            Some(w)
        } else {
            None
        }
    }
    /// Initialise from a DC point (no hysteresis memory).
    pub fn init(&mut self, v: f64) {
        self.state = v >= 0.5 * (self.hi + self.lo);
    }
}

/// Push-pull output between a high rail node and a low rail node: high side
/// conductance s/rh, low side (1-s)/rl, s = edge value 0..1. With `hz`
/// (0..1) both sides open (tri-state / unpowered).
#[derive(Clone, Copy, Debug)]
pub struct SupOut {
    pub hi: usize,
    pub out: usize,
    pub lo: usize,
    gh: G2,
    gl: G2,
    pub edge: Edge,
    pub rh: f64,
    pub rl: f64,
}

pub const ROFF: f64 = 1e9;

impl SupOut {
    pub fn new(hi: usize, out: usize, lo: usize, rh: f64, rl: f64, tr: f64) -> SupOut {
        SupOut { hi, out, lo, gh: G2::default(), gl: G2::default(), edge: Edge::new(0.0, tr), rh: rh.max(1e-6), rl: rl.max(1e-6) }
    }
    pub fn setup(&mut self, s: &mut Setup) {
        self.gh = G2::new(s, self.hi, self.out);
        self.gl = G2::new(s, self.out, self.lo);
    }
    #[inline]
    fn g(&self, t: f64) -> (f64, f64) {
        let s = self.edge.value(t);
        (s / self.rh + (1.0 - s) / ROFF, (1.0 - s) / self.rl + s / ROFF)
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        let (gh, gl) = self.g(cx.t);
        self.gh.conductance(cx, gh);
        self.gl.conductance(cx, gl);
    }
    /// Currents into (hi, out, lo) at solution x.
    #[inline]
    pub fn currents(&self, x: &[f64], t: f64) -> (f64, f64, f64) {
        let (gh, gl) = self.g(t);
        let ih = gh * (x[self.hi] - x[self.out]); // hi -> out
        let il = gl * (x[self.out] - x[self.lo]); // out -> lo
        (ih, il - ih, -il)
    }
    pub fn set(&mut self, t: f64, high: bool, dc: bool) {
        let v = high as u8 as f64;
        if dc {
            self.edge = Edge::new(v, self.edge.tr);
        } else {
            self.edge.go(t, v);
        }
    }
    pub fn set_delayed(&mut self, t: f64, delay: f64, high: bool) {
        self.edge.go_delayed(t, delay, high as u8 as f64);
    }
    pub fn high(&self) -> bool {
        self.edge.target > 0.5
    }
}

/// Output of `level(t)` volts relative to the block's gnd pin behind `rout`
/// (internal supply). The current is taken from the gnd pin, so the part's
/// pins balance.
#[derive(Clone, Copy, Debug)]
pub struct LvlOut {
    pub out: usize,
    pub gnd: usize,
    g: G2,
    pub edge: Edge,
    pub rout: f64,
}

impl LvlOut {
    pub fn new(out: usize, gnd: usize, rout: f64, tr: f64) -> LvlOut {
        LvlOut { out, gnd, g: G2::default(), edge: Edge::new(0.0, tr), rout: rout.max(1e-6) }
    }
    pub fn setup(&mut self, s: &mut Setup) {
        self.g = G2::new(s, self.out, self.gnd);
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        let g = 1.0 / self.rout;
        self.g.conductance(cx, g);
        self.g.current(cx, -g * self.edge.value(cx.t));
    }
    /// The output at a given level instead of the edge's (a block whose DC output is solved with the circuit).
    #[inline]
    pub fn load_level(&self, cx: &mut LoadCtx, level: f64) {
        let g = 1.0 / self.rout;
        self.g.conductance(cx, g);
        self.g.current(cx, -g * level);
    }
    /// Current into the out pin (the gnd pin carries the negative).
    #[inline]
    pub fn current(&self, x: &[f64], t: f64) -> f64 {
        (x[self.out] - x[self.gnd] - self.edge.value(t)) / self.rout
    }
    pub fn set(&mut self, t: f64, v: f64, dc: bool) {
        if dc {
            self.edge = Edge::new(v, self.edge.tr);
        } else {
            self.edge.go(t, v);
        }
    }
    /// The output sits at `v` already (state restored by `Live::edit`: no edge in progress).
    pub fn hold(&mut self, v: f64) {
        self.edge = Edge::new(v, self.edge.tr);
    }
}

/// Smooth one-way conductor a -> b: i = pos(v - vf, w) / ron (C1, exactly 0
/// below vf). Body diodes, bootstrap diodes.
#[derive(Clone, Copy, Debug, Default)]
pub struct SoftDiode {
    pub g: G2,
    pub vf: f64,
    pub ron: f64,
}

impl SoftDiode {
    pub fn new(s: &mut Setup, a: usize, b: usize, vf: f64, ron: f64) -> SoftDiode {
        SoftDiode { g: G2::new(s, a, b), vf, ron: ron.max(1e-6) }
    }
    const W: f64 = 0.05;
    #[inline]
    pub fn current(&self, x: &[f64]) -> f64 {
        pos(self.g.v(x) - self.vf, Self::W) / self.ron + 1e-12 * self.g.v(x)
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        let v = self.g.v(cx.x);
        let d = v - self.vf;
        let w = Self::W;
        let (i, gd) = if d <= 0.0 {
            (0.0, 0.0)
        } else if d < w {
            (d * d / (2.0 * w), d / w)
        } else {
            (d - 0.5 * w, 1.0)
        };
        let g = gd / self.ron + 1e-12;
        let i = i / self.ron + 1e-12 * v;
        self.g.conductance(cx, g);
        self.g.current(cx, i - g * v);
    }
}

/// Weak resistor (input leakage, pull-ups) with handles.
#[derive(Clone, Copy, Debug, Default)]
pub struct Leak {
    pub g2: G2,
    pub g: f64,
}

impl Leak {
    pub fn new(s: &mut Setup, a: usize, b: usize, r: f64) -> Leak {
        Leak { g2: G2::new(s, a, b), g: 1.0 / r.max(1e-6) }
    }
    #[inline]
    pub fn load(&self, cx: &mut LoadCtx) {
        self.g2.conductance(cx, self.g);
    }
    #[inline]
    pub fn current(&self, x: &[f64]) -> f64 {
        self.g * self.g2.v(x)
    }
}

// ------------------------------------------------------------ parameters

/// Exact `E_PARAM` for a part.
pub fn perr(p: &Part, msg: impl Into<String>, fix: impl Into<String>) -> Diag {
    Diag::error(codes::E_PARAM, msg, fix).with_parts([p.id.clone()]).with_at(p.pins.first().copied())
}

/// Numeric list parameter (`[1, 2, 3]`), or None.
pub fn num_list(p: &Part, key: &str) -> Option<Vec<f64>> {
    let a = p.p.get(key)?.as_array()?;
    a.iter().map(|v| v.as_f64()).collect()
}

/// Parameter as JSON (string values holding JSON are parsed).
pub fn json_param(p: &Part, key: &str) -> Option<Value> {
    match p.p.get(key)? {
        Value::String(s) => serde_json::from_str(s).ok(),
        v => Some(v.clone()),
    }
}

/// Clamp a parameter into a range and record an exact diag when outside.
pub fn check_range(p: &Part, key: &str, v: f64, lo: f64, hi: f64, out: &mut Vec<Diag>) {
    if !(v >= lo && v <= hi) {
        out.push(perr(
            p,
            format!("{} {}: {} {} out of range {} to {}.", p.id, p.kind, key, fmt(v), fmt(lo), fmt(hi)),
            format!("Set {} {} between {} and {}.", p.id, key, fmt(lo), fmt(hi)),
        ));
    }
}

/// Short number text for messages ("0.8", "1.2e-7").
pub fn fmt(x: f64) -> String {
    if x == 0.0 || (x.abs() >= 1e-3 && x.abs() < 1e6) {
        format!("{}", (x * 1e9).round() / 1e9)
    } else {
        format!("{x:e}")
    }
}
