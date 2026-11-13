//! Live-edit guard for the ext devices whose `update` applies only some parameters in place.
//!
//! `Device::update` answers `Ok(true)` when it took the new parameters in place and `Ok(false)` when the
//! engine must rebuild the device. Several ext devices implement `update` for their live sliders only
//! (`lux`, `pos`, `t_load`, `t_amb`, `x`, ...) but answer `Ok(true)` for *any* edit, so changing another
//! parameter while the circuit runs (an NTC's `r25`, a motor's `v_rated`) was silently ignored. The guard
//! remembers every other parameter (and the variant) at build time and answers `Ok(false)` when one of
//! them changes; the engine then rebuilds the device and keeps its state through `save` / `restore`.

use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

/// Keys the `update` of an ext type applies in place (None = the type has no partial `update`).
/// Keep in step with the `update` methods in devices/ext.
pub fn live_keys(kind: &str) -> Option<&'static [&'static str]> {
    Some(match kind {
        "pot_dual" => &["pos"],
        "bridge_sensor" => &["r_bridge", "sens", "x", "zero"],
        "asensor" => &["x"],
        "digipot" => &["code"],
        "battery" => &["soc"],
        "strain" => &["r0", "gf", "strain"],
        "jumper" => &["state"],
        "encoder" => &["pos", "rpm", "bounce", "push"],
        "pir" => &["motion"],
        "ultrasonic" => &["dist"],
        "touch" => &["touch"],
        "irrx" => &["carrier"],
        "gas" => &["r0", "ppm", "ppm0", "k"],
        "dcmotor" | "stepper" | "bldc" => &["t_load"],
        "opto" => &["blocked", "reflect"],
        "relay_latch" => &["state"],
        "photodiode" | "phototr" | "ldr" => &["lux"],
        "solar" => &["g"],
        "hall" => &["b"],
        "sw" => &["state", "pressed", "b_field", "b_close", "bounce", "ron", "roff"],
        "fuse" => &["blown", "t_amb", "replaced"],
        "ntc" | "ptc" | "rtd" | "pptc" => &["t_amb"],
        "tcouple" => &["t_hot", "t_cold", "r"],
        _ => return None,
    })
}

/// Keys the engine adds to a photodiode / phototr part when it links an emitter (`sensors::with_link`);
/// the part handed to `update` does not carry them.
const INJECTED: &[&str] = &["link_nets", "link_is", "link_n", "link_rs"];

fn signature(p: &Part, live: &[&str]) -> String {
    let mut s = p.variant.clone().unwrap_or_default();
    let mut keys: Vec<&String> = p.p.keys().filter(|k| !live.contains(&k.as_str()) && !INJECTED.contains(&k.as_str())).collect();
    keys.sort();
    for k in keys {
        s.push('|');
        s.push_str(k);
        s.push('=');
        s.push_str(&p.p[k].to_string());
    }
    s
}

/// Wrap the device of `p` when its type only applies some parameters in `update`.
pub fn guard(d: Box<dyn Device>, p: &Part) -> Box<dyn Device> {
    match live_keys(&p.kind) {
        Some(live) => Box::new(LiveGuard { inner: d, live, sig: signature(p, live) }),
        None => d,
    }
}

struct LiveGuard {
    inner: Box<dyn Device>,
    live: &'static [&'static str],
    sig: String,
}

impl Device for LiveGuard {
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
        self.inner.pin_currents(x, st, out)
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        self.inner.ui_state(x)
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        if signature(p, self.live) != self.sig {
            return Ok(false);
        }
        self.inner.update(p)
    }
    fn branch(&self) -> Option<usize> {
        self.inner.branch()
    }
    fn noise(&self, x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        self.inner.noise(x, out)
    }
    fn set_dc(&mut self, v: f64) -> bool {
        self.inner.set_dc(v)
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
    fn take_state(&mut self) -> Option<Box<dyn std::any::Any>> {
        self.inner.take_state()
    }
    fn give_state(&mut self, s: Box<dyn std::any::Any>) {
        self.inner.give_state(s)
    }
}
