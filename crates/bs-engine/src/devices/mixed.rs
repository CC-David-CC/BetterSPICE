//! Mixed-signal control: `pwmgen` (analog PWM modulator) and `ctrl`
//! (programmable controller running Rhai code).



use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

/// Tolerance for "the step landed on this instant".
#[cfg_attr(not(feature = "script"), allow(dead_code))]
fn at_instant(t: f64, inst: f64) -> bool {
    inst.is_finite() && (t - inst).abs() <= 1e-12 + 1e-9 * inst.abs()
}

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
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = PwmGen::new(p);
        *self = PwmGen { high: self.high, edge: self.edge, g: self.g, t: self.t, ..n };
        Ok(true)
    }
}

#[cfg(feature = "script")]
pub use script::*;

#[cfg(feature = "script")]
mod script {
use super::*;
use rhai::{Dynamic, Engine as Rhai, EvalAltResult, Map, Position, Scope, AST};
use std::cell::RefCell;
use std::rc::Rc;
use crate::diag::{codes, eng};
// ---------------------------------------------------------------- ctrl

#[derive(Clone, Debug)]
enum Cmd {
    Pwm(i64, f64, f64),
    Dout(i64, bool),
    Dac(i64, f64),
}

#[derive(Clone, Copy, Debug)]
enum OutMode {
    Level,
    Pwm { freq: f64, duty: f64, start: f64, high: bool },
}

struct OutCh {
    node: usize,
    g: G2,
    edge: Edge,
    mode: OutMode,
    /// PWM settings to apply at the next period start.
    pending: Option<(f64, f64)>,
}

pub const MAX_OPS: u64 = 100_000;

pub struct Ctrl {
    id: String,
    ins: Vec<usize>,
    gnd: usize,
    outs: Vec<OutCh>,
    gin: Vec<G2>,
    fs: f64,
    bits: u32,
    vref: f64,
    vhi: f64,
    rout: f64,
    rhai: Rhai,
    ast: AST,
    state: Dynamic,
    cmds: Rc<RefCell<Vec<Cmd>>>,
    logs: Rc<RefCell<Vec<String>>>,
    inited: bool,
    next_sample: f64,
    diags: Vec<Diag>,
    failed: bool,
    has_init: bool,
    t: f64,
    ain_last: Vec<f64>,
}

fn num_of(d: &Dynamic) -> f64 {
    if let Ok(f) = d.as_float() {
        f
    } else if let Ok(i) = d.as_int() {
        i as f64
    } else if let Ok(b) = d.as_bool() {
        b as u8 as f64
    } else {
        f64::NAN
    }
}

fn bool_of(d: &Dynamic) -> bool {
    if let Ok(b) = d.as_bool() {
        b
    } else {
        num_of(d) > 0.5
    }
}

/// Strip Rhai's "(line x, position y)" suffix.
fn clean_msg(s: &str) -> String {
    match s.rfind(" (line ") {
        Some(k) => s[..k].to_string(),
        None => s.to_string(),
    }
}

fn script_diag(id: &str, msg: &str, pos: Position, t: Option<f64>) -> Diag {
    let where_ = match (pos.line(), pos.position()) {
        (Some(l), Some(c)) => format!("{id} line {l} col {c}"),
        (Some(l), None) => format!("{id} line {l}"),
        _ => id.to_string(),
    };
    let mut d = Diag::error(codes::E_SCRIPT, format!("{where_}: {msg}"), format!("Fix the code of {id} at that position.")).with_parts([id.to_string()]);
    d.time = t;
    d
}

fn make_rhai(cmds: &Rc<RefCell<Vec<Cmd>>>, logs: &Rc<RefCell<Vec<String>>>) -> Rhai {
    let mut e = Rhai::new();
    e.set_max_operations(MAX_OPS);
    e.set_strict_variables(true);
    e.set_max_call_levels(32);
    e.set_max_expr_depths(64, 32);
    e.set_max_string_size(4096);
    e.set_max_array_size(65536);
    e.set_max_map_size(4096);
    {
        let c = cmds.clone();
        e.register_fn("pwm", move |ch: i64, f: Dynamic, d: Dynamic| c.borrow_mut().push(Cmd::Pwm(ch, num_of(&f), num_of(&d))));
    }
    {
        let c = cmds.clone();
        e.register_fn("dout", move |ch: i64, b: Dynamic| c.borrow_mut().push(Cmd::Dout(ch, bool_of(&b))));
    }
    {
        let c = cmds.clone();
        e.register_fn("dac", move |ch: i64, v: Dynamic| c.borrow_mut().push(Cmd::Dac(ch, num_of(&v))));
    }
    {
        let l = logs.clone();
        e.register_fn("log", move |m: Dynamic| {
            let mut l = l.borrow_mut();
            if l.len() < 20 {
                l.push(m.to_string());
            }
        });
        let l = logs.clone();
        e.on_print(move |s| {
            let mut l = l.borrow_mut();
            if l.len() < 20 {
                l.push(s.to_string());
            }
        });
    }
    e.register_fn("clamp", |x: Dynamic, lo: Dynamic, hi: Dynamic| {
        let (x, lo, hi) = (num_of(&x), num_of(&lo), num_of(&hi));
        if x < lo {
            lo
        } else if x > hi {
            hi
        } else {
            x
        }
    });
    e.register_fn("min", |a: f64, b: f64| a.min(b));
    e.register_fn("min", |a: i64, b: f64| (a as f64).min(b));
    e.register_fn("min", |a: f64, b: i64| a.min(b as f64));
    e.register_fn("max", |a: f64, b: f64| a.max(b));
    e.register_fn("max", |a: i64, b: f64| (a as f64).max(b));
    e.register_fn("max", |a: f64, b: i64| a.max(b as f64));
    e.register_fn("pi", || std::f64::consts::PI);
    for (name, f) in [("sqrt", f64::sqrt as fn(f64) -> f64), ("exp", f64::exp), ("ln", f64::ln), ("sin", f64::sin), ("cos", f64::cos)] {
        e.register_fn(name, move |x: i64| f(x as f64));
    }
    e
}

impl Ctrl {
    pub fn new(p: &Part) -> Result<Ctrl, Diag> {
        let ni = p.num("inputs", 2.0).max(0.0) as usize;
        let no = p.num("outputs", 2.0).max(0.0) as usize;
        let code = p.str("code").unwrap_or("fn step(s, t, ain) { }").to_string();
        let cmds = Rc::new(RefCell::new(Vec::new()));
        let logs = Rc::new(RefCell::new(Vec::new()));
        let rhai = make_rhai(&cmds, &logs);
        let ast = rhai.compile(&code).map_err(|e| script_diag(&p.id, &clean_msg(&e.0.to_string()), e.1, None))?;
        let has_step = ast.iter_functions().any(|f| f.name == "step" && f.params.len() == 3);
        if !has_step {
            return Err(Diag::error(
                codes::E_SCRIPT,
                format!("{}: the code has no step(s, t, ain) function.", p.id),
                format!("Add fn step(s, t, ain) {{ ... }} to {}.", p.id),
            )
            .with_parts([p.id.clone()]));
        }
        let has_init = ast.iter_functions().any(|f| f.name == "init" && f.params.len() == 1);
        let tr = p.num("tr", 1e-8).max(1e-12);
        let outs = (0..no)
            .map(|k| OutCh { node: p.nets[ni + k], g: G2::default(), edge: Edge::new(0.0, tr), mode: OutMode::Level, pending: None })
            .collect();
        Ok(Ctrl {
            id: p.id.clone(),
            ins: p.nets[..ni].to_vec(),
            gnd: p.nets[ni + no],
            outs,
            gin: vec![G2::default(); ni],
            fs: p.num("fs", 1e5).max(1e-3),
            bits: p.num("bits", 12.0).clamp(1.0, 32.0) as u32,
            vref: p.num("vref", 3.3).max(1e-9),
            vhi: p.num("vhi", 3.3),
            rout: p.num("rout", 50.0).max(1e-6),
            rhai,
            ast,
            state: Dynamic::from_map(Map::new()).into_shared(),
            cmds,
            logs,
            inited: false,
            next_sample: 0.0,
            diags: Vec::new(),
            failed: false,
            has_init,
            t: 0.0,
            ain_last: vec![0.0; ni],
        })
    }

    fn quantize(&self, v: f64) -> f64 {
        let levels = (2f64.powi(self.bits as i32) - 1.0).max(1.0);
        let code = (v.clamp(0.0, self.vref) / self.vref * levels).round();
        code * self.vref / levels
    }

    fn run_err(&mut self, e: Box<EvalAltResult>, what: &str, t: f64) {
        self.failed = true;
        let d = if matches!(*e, EvalAltResult::ErrorTooManyOperations(_)) {
            Diag::error(
                codes::E_SCRIPT,
                format!("{}: {}() exceeded 100 000 operations at t = {}.", self.id, what, eng(t, "s")),
                format!("Simplify {}() in {} or remove an endless loop.", what, self.id),
            )
            .with_parts([self.id.clone()])
            .at_time(t)
        } else {
            script_diag(&self.id, &clean_msg(&e.to_string()), e.position(), Some(t))
        };
        self.diags.push(d);
    }

    fn sample(&mut self, x: &[f64], t: f64, dc: bool) -> bool {
        if self.failed {
            return false;
        }
        let mut scope = Scope::new();
        if !self.inited {
            self.inited = true;
            if self.has_init {
                if let Err(e) = self.rhai.call_fn::<Dynamic>(&mut scope, &self.ast, "init", (self.state.clone(),)) {
                    self.run_err(e, "init", t);
                    return false;
                }
            }
        }
        let vg = x[self.gnd];
        let ain: Vec<f64> = self.ins.iter().map(|&n| self.quantize(x[n] - vg)).collect();
        self.ain_last = ain.clone();
        let arr: rhai::Array = ain.into_iter().map(Dynamic::from_float).collect();
        if let Err(e) = self.rhai.call_fn::<Dynamic>(&mut scope, &self.ast, "step", (self.state.clone(), t, arr)) {
            self.run_err(e, "step", t);
            return false;
        }
        let cmds: Vec<Cmd> = std::mem::take(&mut *self.cmds.borrow_mut());
        let mut changed = false;
        let tr = self.outs.first().map(|o| o.edge.tr).unwrap_or(1e-8);
        let set = |e: &mut Edge, v: f64| {
            if dc {
                *e = Edge::new(v, tr);
            } else {
                e.go(t, v);
            }
        };
        for c in cmds {
            match c {
                Cmd::Pwm(ch, f, d) => {
                    let Some(o) = self.outs.get_mut(ch.max(0) as usize).filter(|_| ch >= 0) else {
                        self.bad_channel(ch, t);
                        continue;
                    };
                    let f = if f.is_finite() && f > 0.0 { f } else { 1.0 };
                    let d = if d.is_finite() { d.clamp(0.0, 1.0) } else { 0.0 };
                    match o.mode {
                        OutMode::Pwm { .. } => o.pending = Some((f, d)),
                        OutMode::Level => {
                            o.mode = OutMode::Pwm { freq: f, duty: d, start: t, high: d > 0.0 };
                            set(&mut o.edge, if d > 0.0 { self.vhi } else { 0.0 });
                            changed = true;
                        }
                    }
                }
                Cmd::Dout(ch, b) => {
                    let vhi = self.vhi;
                    let Some(o) = self.outs.get_mut(ch.max(0) as usize).filter(|_| ch >= 0) else {
                        self.bad_channel(ch, t);
                        continue;
                    };
                    o.mode = OutMode::Level;
                    o.pending = None;
                    let v = if b { vhi } else { 0.0 };
                    if o.edge.target != v {
                        set(&mut o.edge, v);
                        changed = true;
                    }
                }
                Cmd::Dac(ch, v) => {
                    let vhi = self.vhi;
                    let Some(o) = self.outs.get_mut(ch.max(0) as usize).filter(|_| ch >= 0) else {
                        self.bad_channel(ch, t);
                        continue;
                    };
                    o.mode = OutMode::Level;
                    o.pending = None;
                    let v = if v.is_finite() { v.clamp(0.0, vhi.max(0.0)) } else { 0.0 };
                    if o.edge.target != v {
                        set(&mut o.edge, v);
                        changed = true;
                    }
                }
            }
        }
        changed
    }

    fn bad_channel(&mut self, ch: i64, t: f64) {
        if self.diags.iter().any(|d| d.message.contains("output channel")) {
            return;
        }
        self.diags.push(
            Diag::warning(
                codes::E_SCRIPT,
                format!("{}: output channel {} does not exist; the block has {} outputs.", self.id, ch, self.outs.len()),
                format!("Use channels 0 to {} or raise outputs of {}.", self.outs.len().saturating_sub(1), self.id),
            )
            .with_parts([self.id.clone()])
            .at_time(t),
        );
    }

    /// Advance PWM channels at an accepted time.
    fn pwm_tick(&mut self, t: f64) -> bool {
        let vhi = self.vhi;
        let mut changed = false;
        for o in self.outs.iter_mut() {
            if let OutMode::Pwm { freq, duty, start, high } = o.mode {
                let per = 1.0 / freq;
                let end = start + per;
                let fall = start + duty * per;
                if t >= end || at_instant(t, end) {
                    // new period
                    let (f2, d2) = o.pending.take().unwrap_or((freq, duty));
                    let h = d2 > 0.0;
                    o.mode = OutMode::Pwm { freq: f2, duty: d2, start: end, high: h };
                    if h != high || !h {
                        o.edge.go(t, if h { vhi } else { 0.0 });
                    }
                    changed = true;
                } else if high && duty < 1.0 && (t >= fall || at_instant(t, fall)) {
                    o.mode = OutMode::Pwm { freq, duty, start, high: false };
                    o.edge.go(t, 0.0);
                    changed = true;
                }
            }
        }
        changed
    }
}

impl Device for Ctrl {
    fn setup(&mut self, s: &mut Setup) {
        for (k, &n) in self.ins.iter().enumerate() {
            self.gin[k] = G2::new(s, n, self.gnd);
        }
        let gnd = self.gnd;
        for o in self.outs.iter_mut() {
            o.g = G2::new(s, o.node, gnd);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for g in &self.gin {
            g.conductance(cx, 1e-6);
        }
        let gout = 1.0 / self.rout;
        for o in &self.outs {
            o.g.conductance(cx, gout);
            o.g.current(cx, -gout * o.edge.value(cx.t));
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let mut changed = self.pwm_tick(a.t);
        if a.t >= self.next_sample || at_instant(a.t, self.next_sample) {
            changed |= self.sample(a.x, a.t, a.dc);
            let k = (a.t * self.fs + 1e-6).floor() + 1.0;
            self.next_sample = k / self.fs;
        }
        changed
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = if self.next_sample > t { self.next_sample } else { self.next_sample + 1.0 / self.fs };
        for o in &self.outs {
            b = b.min(o.edge.next_breakpoint(t));
            if let OutMode::Pwm { freq, duty, start, high } = o.mode {
                let per = 1.0 / freq;
                let fall = start + duty * per;
                if high && fall > t {
                    b = b.min(fall);
                }
                let end = start + per;
                if end > t {
                    b = b.min(end);
                }
            }
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let ni = self.ins.len();
        let mut ig = 0.0;
        for (k, g) in self.gin.iter().enumerate() {
            let i = g.v(x) * 1e-6;
            out[k] = i;
            ig -= i;
        }
        for (k, o) in self.outs.iter().enumerate() {
            let i = (o.g.v(x) - o.edge.value(self.t)) / self.rout;
            out[ni + k] = i;
            ig -= i;
        }
        out[ni + self.outs.len()] = ig;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        for (k, o) in self.outs.iter().enumerate() {
            out.push(DigitalValue::bit(&format!("out{k}"), o.edge.target > 0.5 * self.vhi));
        }
        let levels = (1u64 << self.bits.min(32)) - 1;
        for (k, v) in self.ain_last.iter().enumerate() {
            let code = (v / self.vref * levels as f64).round() as u64;
            out.push(DigitalValue::bus(&format!("adc{k}"), self.bits.min(32) as u8, code));
        }
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn take_log(&mut self) -> Vec<String> {
        std::mem::take(&mut *self.logs.borrow_mut())
    }
    fn update(&mut self, _p: &Part) -> Result<bool, Diag> {
        Ok(false)
    }
    fn take_state(&mut self) -> Option<Box<dyn std::any::Any>> {
        Some(Box::new(CtrlState {
            state: self.state.clone(),
            inited: self.inited,
            next_sample: self.next_sample,
            outs: self.outs.iter().map(|o| (o.edge, o.mode, o.pending)).collect(),
            ain_last: self.ain_last.clone(),
            t: self.t,
        }))
    }
    fn give_state(&mut self, s: Box<dyn std::any::Any>) {
        let Ok(s) = s.downcast::<CtrlState>() else { return };
        // the script state `s` survives a code edit (init() does not run again)
        self.state = s.state;
        self.inited = s.inited;
        self.next_sample = s.next_sample;
        self.t = s.t;
        if s.outs.len() == self.outs.len() {
            for (o, (e, m, p)) in self.outs.iter_mut().zip(s.outs) {
                o.edge = Edge { tr: o.edge.tr, ..e };
                o.mode = m;
                o.pending = p;
            }
        }
        if s.ain_last.len() == self.ain_last.len() {
            self.ain_last = s.ain_last;
        }
    }
}

/// Ctrl state carried across `Live::edit` (script state, sample clock, PWM channels).
struct CtrlState {
    state: Dynamic,
    inited: bool,
    next_sample: f64,
    outs: Vec<(Edge, OutMode, Option<(f64, f64)>)>,
    ain_last: Vec<f64>,
    t: f64,
}
}
