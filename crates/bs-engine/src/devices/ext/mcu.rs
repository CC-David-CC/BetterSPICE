//! `mcu` (DEVICES_EXT B9): a pin-level microcontroller that runs a `ctrl`
//! Rhai program. Pins named in `pinmap` ({"PA0": "ain0", "PB1": "out0"})
//! become the ctrl block's inputs / outputs (same API: step, pwm, dout,
//! dac, timers, on_edge ...); every other pin is a GPIO of the `models_b`
//! GPIO block (supply pins draw idd, ESD clamps and a 1 GOhm leak on every
//! IO, modes from `gpio`: inputs, pull-ups, outputs, PWM; brown-out and
//! reset). Without `code` / `pinmap` the part is that GPIO block alone.
//! Code in the MCU language (mcu_lang.rs: `pin LED out`, `loop` ... `end`)
//! runs on `mcu_run::McuRun` instead; its declarations name the pins.

use super::models_b;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::{codes, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub struct Mcu {
    ctrl: crate::devices::mixed::Ctrl,
    /// ctrl pin k -> MCU pin index.
    map: Vec<usize>,
    rest: Box<dyn Device>,
}

const MAXCH: usize = 160;

/// (pin name, channel kind 'a' / 'o', channel number) from the pinmap.
fn parse_pinmap(p: &Part) -> Result<Vec<(String, char, usize)>, Diag> {
    let Some(m) = p.p.get("pinmap").and_then(|v| v.as_object()) else { return Ok(Vec::new()) };
    let mut v = Vec::new();
    for (pin, ch) in m {
        let s = ch.as_str().unwrap_or("");
        let (kind, num) = if let Some(n) = s.strip_prefix("ain") {
            ('a', n)
        } else if let Some(n) = s.strip_prefix("out") {
            ('o', n)
        } else {
            ('?', "")
        };
        let Ok(k) = num.parse::<usize>() else {
            return Err(Diag::error(
                codes::E_PARAM,
                format!("{} (mcu) pinmap entry {pin} = {ch} is not ainN or outN.", p.id),
                format!("Map {pin} of {} to a channel like \"ain0\" or \"out1\".", p.id),
            )
            .with_parts([p.id.clone()]));
        };
        // checked before any Vec is sized from it: "ain4000000000" must not allocate 32 GB
        if k >= MAXCH {
            return Err(Diag::error(
                codes::E_PARAM,
                format!("{} (mcu) pinmap entry {pin} = {ch}: the channel number must be below {}.", p.id, MAXCH - 1),
                format!("Use channel numbers from 0 to {} for {}.", MAXCH - 2, p.id),
            )
            .with_parts([p.id.clone()]));
        }
        v.push((pin.clone(), kind, k));
    }
    Ok(v)
}

impl Mcu {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        // a program in the MCU language (no `fn name(...)`): its declarations are the pins
        if let Some(code) = p.str("code") {
            if !code.trim().is_empty() && super::mcu_lang::detect(code, p.str("lang")) == super::mcu_lang::Lang::Mcu {
                return super::mcu_run::McuRun::build(p, models_b::names_of(p));
            }
        }
        let pm = parse_pinmap(p)?;
        if pm.is_empty() || !p.has("code") {
            return models_b::Gpio::build(p);
        }
        let names = models_b::names_of(p);
        let pos = |n: &str| names.iter().position(|x| x == n);
        let gnd = (0..names.len()).find(|&k| {
            let u = names[k].to_ascii_uppercase();
            u.starts_with("GND") || u.starts_with("VSS")
        });
        let Some(gnd) = gnd else {
            return Err(Diag::error(codes::E_PARAM, format!("{} (mcu) has no GND / VSS pin for its program.", p.id), format!("Give {} a pinout with a GND pin.", p.id)).with_parts([p.id.clone()]));
        };
        let mut ains: Vec<(usize, usize)> = Vec::new();
        let mut outs: Vec<(usize, usize)> = Vec::new();
        for (pin, kind, k) in &pm {
            let Some(i) = pos(pin) else {
                return Err(Diag::error(
                    codes::E_PARAM,
                    format!("{} (mcu) pinmap names pin {pin}, which the part does not have.", p.id),
                    format!("Use pin names of {} (e.g. {}).", p.id, names.iter().take(4).cloned().collect::<Vec<_>>().join(", ")),
                )
                .with_parts([p.id.clone()]));
            };
            if *kind == 'a' {
                ains.push((*k, i));
            } else {
                outs.push((*k, i));
            }
        }
        ains.sort();
        outs.sort();
        let ni = ains.last().map_or(0, |a| a.0 + 1);
        let no = outs.last().map_or(0, |a| a.0 + 1);
        // channels without a pin sit on the ground pin
        let mut map = vec![gnd; ni + no + 1];
        for (k, i) in &ains {
            map[*k] = *i;
        }
        for (k, i) in &outs {
            map[ni + *k] = *i;
        }
        let mut q = p.clone();
        q.kind = "ctrl".into();
        q.variant = None;
        q.nets = map.iter().map(|&k| p.nets[k]).collect();
        q.pins = map.iter().map(|&k| p.pins[k]).collect();
        let vdd = p.num("vdd", 3.3);
        q.p.insert("inputs".into(), serde_json::json!(ni));
        q.p.insert("outputs".into(), serde_json::json!(no));
        if !p.has("vref") {
            q.p.insert("vref".into(), serde_json::json!(vdd));
        }
        if !p.has("vhi") {
            q.p.insert("vhi".into(), serde_json::json!(vdd));
        }
        if !p.has("rout") {
            q.p.insert("rout".into(), serde_json::json!(25.0));
        }
        let ctrl = crate::devices::mixed::Ctrl::new(&q)?;
        // supply current, ESD clamps and leaks on every pin (mapped ones too, as on a real MCU);
        // the unmapped pins follow their `gpio` modes
        let mapped: Vec<usize> = ains.iter().chain(&outs).map(|x| x.1).collect();
        let rest: Box<dyn Device> = Box::new(models_b::Gpio::new(p, names, &mapped)?);
        if map.len() > MAXCH {
            return Err(Diag::error(codes::E_PARAM, format!("{} (mcu) maps more than {} channels.", p.id, MAXCH - 1), format!("Map fewer pins of {}.", p.id)).with_parts([p.id.clone()]));
        }
        Ok(Box::new(Mcu { ctrl, map, rest }))
    }
}

impl Device for Mcu {
    fn setup(&mut self, s: &mut Setup) {
        self.ctrl.setup(s);
        self.rest.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.ctrl.load(cx);
        self.rest.load(cx);
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.ctrl.converged(x) && self.rest.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.ctrl.event(a) || self.rest.event(a)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let c = self.ctrl.accept(a);
        self.rest.accept(a) | c
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.ctrl.next_breakpoint(t).min(self.rest.next_breakpoint(t))
    }
    fn max_step(&self) -> f64 {
        self.ctrl.max_step().min(self.rest.max_step())
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        self.rest.pin_currents(x, st, out);
        let mut buf = [0.0; MAXCH];
        let buf = &mut buf[..self.map.len()];
        self.ctrl.pin_currents(x, st, buf);
        for (k, &pin) in self.map.iter().enumerate() {
            out[pin] += buf[k];
        }
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        self.ctrl.digital(out);
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        let mut d = self.ctrl.take_diags();
        d.extend(self.rest.take_diags().into_iter().filter(|x| x.code != super::common::wcodes::W_NO_MODEL));
        d
    }
    fn take_log(&mut self) -> Vec<String> {
        self.ctrl.take_log()
    }
    fn save(&self) -> Vec<f64> {
        self.ctrl.save()
    }
    fn restore(&mut self, s: &[f64]) {
        self.ctrl.restore(s)
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        self.ctrl.readouts(x, out)
    }
}
