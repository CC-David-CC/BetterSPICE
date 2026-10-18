//! `subckt`: generic subcircuit / IC (DEVICES.md "Generic subcircuit / IC").
//!
//! - no `model`: no physics, pins open (each pin sees 1e-12 S to ground so
//!   the matrix stays regular), warning `W_NO_MODEL` "X3 has no model: assign one."
//! - `model` (+ `lib`), no `equiv`: vendor model, runs only in accurate mode
//!   (ngspice); the live engine leaves the pins open and reports a warning
//!   `E_MODEL` naming the part, model and file ("accurate-only").
//! - `equiv` = `{ "type": "pwmctl", "variant": "cmode", "p": {...}, "pins": [0, 1, ...] }`:
//!   behavioural equivalent; `pins[k]` is the subckt pin that feeds pin k of
//!   the equivalent part. Its pin currents are reported on the subckt pins.

use serde_json::Value;

use crate::circuit::Part;
use crate::device::{Device, DigitalValue, G2};
use crate::diag::{codes, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const W_NO_MODEL: &str = "W_NO_MODEL";

/// The behavioural equivalent part of a subckt, if it declares one.
pub fn equiv_part(p: &Part) -> Option<Result<(Part, Vec<usize>), Diag>> {
    let e = match p.p.get("equiv")? {
        Value::String(s) => serde_json::from_str::<Value>(s).ok()?,
        v => v.clone(),
    };
    let bad = |m: &str| {
        Diag::error(codes::E_PARAM, format!("{} (subckt) equiv {m}.", p.id), format!("Fix equiv of {}: {{\"type\": ..., \"p\": {{...}}, \"pins\": [subckt pin per equivalent pin]}}.", p.id))
            .with_parts([p.id.clone()])
    };
    let Some(kind) = e.get("type").and_then(|v| v.as_str()) else { return Some(Err(bad("has no type"))) };
    let map: Vec<usize> = match e.get("pins").and_then(|v| v.as_array()) {
        Some(a) => match a.iter().map(|v| v.as_u64().map(|x| x as usize)).collect::<Option<Vec<_>>>() {
            Some(m) => m,
            None => return Some(Err(bad("pins must be a list of pin indices"))),
        },
        None => (0..p.nets.len()).collect(),
    };
    if let Some(&k) = map.iter().find(|&&k| k >= p.nets.len()) {
        return Some(Err(bad(&format!("pins refers to pin {k}, but the subckt has {} pins", p.nets.len()))));
    }
    let inner = Part {
        id: p.id.clone(),
        kind: kind.to_string(),
        variant: e.get("variant").and_then(|v| v.as_str()).map(str::to_string),
        pins: map.iter().map(|&k| p.pins[k]).collect(),
        nets: map.iter().map(|&k| p.nets[k]).collect(),
        p: e.get("p").and_then(|v| v.as_object()).cloned().unwrap_or_default(),
    };
    Some(Ok((inner, map)))
}

/// Load-time warnings for a subckt (no model / accurate-only).
pub fn diags(p: &Part, out: &mut Vec<Diag>) {
    if p.has("equiv") {
        return;
    }
    let model = p.str("model").filter(|s| !s.trim().is_empty());
    let d = match model {
        None => Diag::warning(W_NO_MODEL, format!("{} has no model: assign one.", p.id), format!("Double-click {} and pick a model; until then its pins are open.", p.id)),
        Some(m) => {
            let lib = p.str("lib").map(|l| format!(" from {l}")).unwrap_or_default();
            Diag::warning(
                codes::E_MODEL,
                format!("{} (vendor model {m}{lib}) is accurate-only: it runs in Simulate (ngspice); the live view leaves its pins open.", p.id),
                format!("Press Simulate to run {}, or give it a behavioural equivalent (equiv).", p.id),
            )
        }
    };
    out.push(d.with_parts([p.id.clone()]).with_at(p.pins.first().copied()));
}

/// No physics: every pin open (1e-12 S to ground for a regular matrix).
pub struct OpenPins {
    g: Vec<G2>,
    nets: Vec<usize>,
}

impl OpenPins {
    pub fn new(p: &Part) -> OpenPins {
        OpenPins { g: Vec::new(), nets: p.nets.clone() }
    }
}

impl Device for OpenPins {
    fn setup(&mut self, s: &mut Setup) {
        self.g = self.nets.iter().map(|&n| G2::new(s, n, 0)).collect();
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for g in &self.g {
            g.conductance(cx, 1e-12);
        }
    }
    fn pin_currents(&self, _x: &[f64], _st: &States, out: &mut [f64]) {
        out.iter_mut().for_each(|o| *o = 0.0);
    }
}

/// Behavioural equivalent behind a pin map.
pub struct Equiv {
    inner: Box<dyn Device>,
    map: Vec<usize>,
}

impl Equiv {
    pub fn new(inner: Box<dyn Device>, map: Vec<usize>) -> Equiv {
        Equiv { inner, map }
    }
}

impl Device for Equiv {
    fn setup(&mut self, s: &mut Setup) {
        self.inner.setup(s)
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.inner.load(cx)
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.inner.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.inner.event(a)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.inner.accept(a)
    }
    fn has_breakpoints(&self) -> bool {
        self.inner.has_breakpoints()
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.inner.next_breakpoint(t)
    }
    fn max_step(&self) -> f64 {
        self.inner.max_step()
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        // inner currents are summed onto the subckt pins they map to
        let mut buf = vec![0.0; self.map.len()];
        self.inner.pin_currents(x, st, &mut buf);
        out.iter_mut().for_each(|o| *o = 0.0);
        for (k, &pk) in self.map.iter().enumerate() {
            out[pk] += buf[k];
        }
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        self.inner.ui_state(x)
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        self.inner.digital(out)
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        self.inner.readouts(x, out)
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        self.inner.take_diags()
    }
    fn take_log(&mut self) -> Vec<String> {
        self.inner.take_log()
    }
    fn save(&self) -> Vec<f64> {
        self.inner.save()
    }
    fn restore(&mut self, s: &[f64]) {
        self.inner.restore(s)
    }
}
