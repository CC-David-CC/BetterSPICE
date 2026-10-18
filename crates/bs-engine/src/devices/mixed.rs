//! Mixed-signal control: `pwmgen` (analog PWM modulator) and `ctrl`
//! (programmable controller running Rhai code).



use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

// ---------------------------------------------------------------- pwmgen

pub struct PwmGen {
    n: [usize; 3], // ctrl, out, gnd
    freq: f64,
    lo: f64,
    hi: f64,
    vhi: f64,
    rout: f64,
    tr: f64,
    high: bool,
    edge: Edge,
    g: G2,
    t: f64,
}

impl PwmGen {
    pub fn new(p: &Part) -> PwmGen {
        let tr = p.num("tr", 1e-8).max(1e-12);
        PwmGen {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            freq: p.num("freq", 1e5).max(1e-3),
            lo: p.num("vramp_lo", 0.0),
            hi: p.num("vramp_hi", 1.0),
            vhi: p.num("vhi", 5.0),
            rout: p.num("rout", 10.0).max(1e-6),
            tr,
            high: false,
            edge: Edge::new(0.0, tr),
            g: G2::default(),
            t: 0.0,
        }
    }
    fn duty(&self, x: &[f64]) -> f64 {
        let span = self.hi - self.lo;
        let v = x[self.n[0]] - x[self.n[2]];
        if span.abs() < 1e-12 {
            return if v > self.lo { 1.0 } else { 0.0 };
        }
        ((v - self.lo) / span).clamp(0.0, 1.0)
    }
    fn phase(&self, t: f64) -> f64 {
        let p = t * self.freq;
        let f = p - p.floor();
        if f > 1.0 - 1e-9 {
            0.0
        } else {
            f
        }
    }
}

impl Device for PwmGen {
    fn setup(&mut self, s: &mut Setup) {
        self.g = G2::new(s, self.n[1], self.n[2]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let g = 1.0 / self.rout;
        self.g.conductance(cx, g);
        self.g.current(cx, -g * self.vhi * self.edge.value(cx.t));
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        // the sawtooth crossed the control level while high
        self.high && self.phase(a.t) >= self.duty(a.x) && self.phase(a.t) > 1e-9
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let ph = self.phase(a.t);
        let d = self.duty(a.x);
        let want = if ph < 1e-9 { d > 1e-9 } else { self.high && ph < d };
        if want != self.high {
            self.high = want;
            if a.dc {
                self.edge = Edge::new(want as u8 as f64, self.tr);
            } else {
                self.edge.go(a.t, want as u8 as f64);
            }
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let k = (t * self.freq).floor() + 1.0;
        let mut nb = k / self.freq;
        if nb <= t {
            nb += 1.0 / self.freq;
        }
        nb.min(self.edge.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = (self.g.v(x) - self.vhi * self.edge.value(self.t)) / self.rout;
        out[0] = 0.0;
        out[1] = i;
        out[2] = -i;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("out", self.high));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.high as u8 as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.high as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        // mid-period a rebuilt generator would read "not high" and drop its output until the next period
        if let [h] = s {
            self.high = *h != 0.0;
            self.edge = Edge::new(self.high as u8 as f64, self.tr);
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = PwmGen::new(p);
        *self = PwmGen { high: self.high, edge: Edge { tr: n.tr, ..self.edge }, g: self.g, t: self.t, ..n };
        Ok(true)
    }
}

#[cfg(feature = "script")]
pub use super::ctrl::{Ctrl, MAX_OPS};
