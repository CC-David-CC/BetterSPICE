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

/// Pin-name aliases of a gate driver's pins (TI `HB / HS`, IR `VB / VS`, Microchip `BOOT / SW` ...), per `gatedrv` pin.
const GD_ALIASES: &[(&str, &[&str])] = &[
    ("HIN", &["HIN", "HI", "INH", "IN_H", "HIN+", "PWMH"]),
    ("LIN", &["LIN", "LI", "INL", "IN_L", "LIN+", "PWML"]),
    ("IN", &["IN", "IN+", "INA", "INPUT", "PWM"]),
    ("VDD", &["VDD", "VCC", "VDDA"]),
    ("GND", &["GND", "VSS", "COM", "PGND", "AGND", "0"]),
    ("HO", &["HO", "HG", "HDRV", "DH", "GH", "UG", "TG"]),
    ("HS", &["HS", "VS", "SW", "PH", "LX"]),
    ("LO", &["LO", "LG", "LDRV", "DL", "GL", "BG"]),
    ("VB", &["VB", "HB", "BST", "BOOT", "BOOST", "CB"]),
    ("OUT", &["OUT", "OUTA", "OUTPUT", "DRV", "GATE"]),
];

/// A live-view equivalent for a vendor gate-driver subcircuit that has none, from its pin names: a half-bridge driver
/// (HIN LIN VDD GND HO HS LO VB, the UCC27211 / IR2110 / LM5101 pin set) becomes `gatedrv` `half_bridge`, a
/// bootstrapped high-side one `high_boot`, a single low-side one (IN VDD GND OUT) `low`. Generic timing and UVLO
/// (gatedrv defaults); Simulate still runs the vendor model. None for anything else, or when a name is ambiguous.
pub fn auto_equiv(p: &Part) -> Option<Value> {
    if p.has("equiv") || !(p.str("model").is_some_and(|s| !s.trim().is_empty()) || p.str("modelId").is_some_and(|s| !s.trim().is_empty())) {
        return None;
    }
    let names: Vec<String> = crate::params::pin_names_of(p)?.iter().map(|n| n.trim().to_ascii_uppercase()).collect();
    let find = |role: &str| -> Option<usize> {
        let alias = GD_ALIASES.iter().find(|(r, _)| *r == role)?.1;
        let hits: Vec<usize> = names.iter().enumerate().filter(|(_, n)| alias.contains(&n.as_str())).map(|(i, _)| i).collect();
        (hits.len() == 1).then(|| hits[0])
    };
    let pick = |roles: &[&str]| -> Option<Vec<usize>> {
        let m: Vec<usize> = roles.iter().map(|r| find(r)).collect::<Option<_>>()?;
        // every gatedrv pin on a distinct subckt pin
        let mut s = m.clone();
        s.sort_unstable();
        s.dedup();
        (s.len() == m.len()).then_some(m)
    };
    let (variant, pins) = if let Some(m) = pick(&["HIN", "LIN", "VDD", "GND", "HO", "HS", "LO", "VB"]) {
        ("half_bridge", m)
    } else if let Some(m) = pick(&["IN", "VDD", "GND", "HO", "HS", "VB"]) {
        ("high_boot", m)
    } else if let Some(m) = pick(&["IN", "VDD", "GND", "OUT"]).filter(|_| find("HO").is_none() && find("LO").is_none()) {
        ("low", m)
    } else {
        return None;
    };
    Some(serde_json::json!({ "type": "gatedrv", "variant": variant, "p": {}, "pins": pins, "auto": true }))
}

/// The behavioural equivalent part of a subckt: the one it declares, else one built from its pin names
/// ([`auto_equiv`], vendor gate drivers).
pub fn equiv_part(p: &Part) -> Option<Result<(Part, Vec<usize>), Diag>> {
    let e = match p.p.get("equiv") {
        Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok()?,
        Some(v) => v.clone(),
        None => auto_equiv(p)?,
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

/// The `equiv` object of a subckt (stored as an object, or as its JSON text).
fn equiv_value(p: &Part) -> Option<Value> {
    match p.p.get("equiv") {
        Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok(),
        Some(v) => Some(v.clone()),
        None => None,
    }
}

/// Load-time warnings for a subckt (no model / accurate-only / approximate equivalent).
pub fn diags(p: &Part, out: &mut Vec<Diag>) {
    if p.has("equiv") {
        // an equivalent fitted from the vendor model (`approx`, bspice models equiv: a capacitor, inductor, resistor or diode
        // that matches its impedance or I-V curve) says so; one a person or the library wrote needs no notice
        if let Some(e) = equiv_value(p).filter(|e| e.get("approx").and_then(|v| v.as_bool()) == Some(true)) {
            let m = p.str("model").or(p.str("modelId")).unwrap_or_default();
            let how = e.get("how").and_then(|v| v.as_str()).unwrap_or("a fitted equivalent");
            let d = Diag::warning(
                "W_LIVE_GENERIC",
                format!("{} (vendor model {m}) runs in the live view as an approximation: {how}. Simulate runs the vendor model.", p.id),
                format!("Press Simulate for the vendor model itself; the live view's {} is a fit to it, not the model.", e.get("type").and_then(|v| v.as_str()).unwrap_or("equivalent")),
            );
            out.push(d.with_parts([p.id.clone()]).with_at(p.pins.first().copied()));
        }
        return;
    }
    if let Some(e) = auto_equiv(p) {
        let m = p.str("model").or(p.str("modelId")).unwrap_or_default();
        let v = e["variant"].as_str().unwrap_or("");
        let d = Diag::warning(
            "W_LIVE_GENERIC",
            format!("{} (vendor model {m}) runs in the live view as a generic {} gate driver (default thresholds, UVLO and delays); Simulate runs the vendor model.", p.id, v.replace('_', "-")),
            format!("Press Simulate for the vendor model's own timing, or set {}'s equiv parameters to match its datasheet.", p.id),
        );
        out.push(d.with_parts([p.id.clone()]).with_at(p.pins.first().copied()));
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

/// Leak of an open pin (1 GΩ): enough to define nets that hang off a
/// model-less IC through 0 Ω links and capacitors, small enough to look open.
pub const OPEN_PIN_G: f64 = 1e-9;

/// Index of the box's ground pin (GND / VSS / AGND ...), if it has one.
pub fn ground_pin(p: &Part) -> Option<usize> {
    let names = crate::params::pin_names_of(p)?;
    names.iter().position(|n| {
        let u = n.to_ascii_uppercase();
        u == "GND" || u == "VSS" || u == "0" || u.starts_with("GND") || u.ends_with("GND") || u == "EP" || u == "PAD"
    })
}

/// No physics: every pin open, with a 1 GΩ leak to the box's own GND pin
/// (else to circuit ground) so islands behind it stay determined.
pub struct OpenPins {
    g: Vec<G2>,
    nets: Vec<usize>,
    gnd: Option<usize>,
    hg: usize,
}

impl OpenPins {
    pub fn new(p: &Part) -> OpenPins {
        OpenPins { g: Vec::new(), nets: p.nets.clone(), gnd: ground_pin(p), hg: 0 }
    }
    fn reference(&self) -> usize {
        self.gnd.map(|k| self.nets[k]).unwrap_or(0)
    }
}

impl Device for OpenPins {
    fn setup(&mut self, s: &mut Setup) {
        let r = self.reference();
        self.g = self.nets.iter().map(|&n| G2::new(s, n, r)).collect();
        self.hg = s.entry(r, r);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let r = self.reference();
        for (k, g) in self.g.iter().enumerate() {
            if self.gnd != Some(k) {
                g.conductance(cx, OPEN_PIN_G);
            }
        }
        if let Some(k) = self.gnd {
            // the box's own ground pin: 1 GΩ to circuit ground too (the g of that pin is gnd->gnd)
            if r != 0 {
                cx.m[self.hg] += OPEN_PIN_G;
            }
            let _ = k;
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let mut ig = 0.0;
        for (k, g) in self.g.iter().enumerate() {
            out[k] = if self.gnd == Some(k) { 0.0 } else { OPEN_PIN_G * g.v(x) };
            ig += out[k];
        }
        // the ground pin returns the leaks (its own leak to circuit ground shows as Frame.internal_i)
        if let Some(k) = self.gnd {
            let r = self.nets[k];
            out[k] = -ig + if r != 0 { OPEN_PIN_G * x[r] } else { 0.0 };
        }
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
    fn take_state(&mut self) -> Option<Box<dyn std::any::Any>> {
        self.inner.take_state()
    }
    fn give_state(&mut self, s: Box<dyn std::any::Any>) {
        self.inner.give_state(s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ic(pinout: &str, model: &str) -> Part {
        let n = pinout.split_whitespace().count();
        let mut p = serde_json::Map::new();
        p.insert("pinout".into(), Value::from(pinout));
        p.insert("model".into(), Value::from(model));
        Part { id: "U1".into(), kind: "subckt".into(), variant: None, pins: (0..n as i32).map(|i| [0, 2 * i]).collect(), nets: (1..=n).collect(), p }
    }

    #[test]
    fn gate_drivers_get_a_live_equivalent_from_their_pin_names() {
        // TI UCC27211, subckt order HB HI HO HS LI LO VDD VSS -> gatedrv half_bridge HIN LIN VDD GND HO HS LO VB
        let e = auto_equiv(&ic("HB:t HI:l HO:r HS:r LI:l LO:r VDD:t VSS:b", "UCC27211")).unwrap();
        assert_eq!(e["variant"], "half_bridge");
        assert_eq!(e["pins"], serde_json::json!([1, 4, 6, 7, 2, 3, 5, 0]));
        let (inner, _) = equiv_part(&ic("HB:t HI:l HO:r HS:r LI:l LO:r VDD:t VSS:b", "UCC27211")).unwrap().unwrap();
        assert_eq!((inner.kind.as_str(), inner.variant.as_deref()), ("gatedrv", Some("half_bridge")));
        // IR2117-style high side (VB VS), and a single low-side driver
        assert_eq!(auto_equiv(&ic("VCC:l IN:l COM:b HO:r VS:r VB:t", "IR2117")).unwrap()["variant"], "high_boot");
        assert_eq!(auto_equiv(&ic("IN:l VDD:t GND:b OUT:r", "UCC27517")).unwrap()["variant"], "low");
        // not a gate driver, no model, or an explicit equiv: nothing is made up
        assert!(auto_equiv(&ic("IN+:l IN-:l OUT:r V+:t V-:b", "LM358")).is_none());
        assert!(auto_equiv(&ic("HB:t HI:l HO:r HS:r LI:l LO:r VDD:t VSS:b", "")).is_none());
        let mut x = ic("HB:t HI:l HO:r HS:r LI:l LO:r VDD:t VSS:b", "UCC27211");
        x.p.insert("equiv".into(), serde_json::json!({"type": "gatedrv", "variant": "low", "pins": [1, 6, 7, 2]}));
        assert!(auto_equiv(&x).is_none());
        // the live view reports the generic stand-in instead of "accurate-only"
        let mut d = vec![];
        diags(&ic("HB:t HI:l HO:r HS:r LI:l LO:r VDD:t VSS:b", "UCC27211"), &mut d);
        assert_eq!(d[0].code, "W_LIVE_GENERIC");
    }

    #[test]
    fn a_fitted_equivalent_says_it_is_an_approximation() {
        let mut x = ic("PORT1:l PORT2:r", "GRM188R71C104KA01");
        x.p.insert("equiv".into(), serde_json::json!({"type": "cap", "p": {"c": 1e-7, "esr": 0.03}, "approx": true, "how": "capacitor 100 nF, ESR 30 mOhm, impedance fit within 3 % (100 Hz to 5 MHz)"}));
        let mut d = vec![];
        diags(&x, &mut d);
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].code, "W_LIVE_GENERIC");
        assert!(d[0].message.contains("approximation: capacitor 100 nF") && d[0].message.contains("Simulate runs the vendor model"), "{}", d[0].message);
        // it runs as that capacitor
        let (inner, map) = equiv_part(&x).unwrap().unwrap();
        assert_eq!((inner.kind.as_str(), map), ("cap", vec![0, 1]));
        // an equivalent without `approx` stays silent, and so does the same one stored as JSON text
        x.p.insert("equiv".into(), serde_json::json!({"type": "cap", "p": {"c": 1e-7}}));
        let mut d = vec![];
        diags(&x, &mut d);
        assert!(d.is_empty());
        x.p.insert("equiv".into(), Value::from(r#"{"type":"cap","p":{"c":1e-7},"approx":true,"how":"x"}"#));
        diags(&x, &mut d);
        assert_eq!(d.len(), 1);
    }
}
