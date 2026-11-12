//! `ctrl`: programmable controller running Rhai code, with MCU-style
//! peripherals (DEVICES.md "ctrl peripherals").
//!
//! Script API (besides `init(s)` and `step(s, t, ain)` every 1/fs):
//!
//! | call | effect |
//! |---|---|
//! | `pwm(ch, freq, duty)` | edge-aligned PWM on output `ch`; a running channel takes new values at its next period |
//! | `timer_pwm(ch, freq, duty, #{ complementary: ch2, deadtime: 100e-9, center_aligned: false, phase: 0.0 })` | full timer: `ch2` gets the inverted signal, every rising edge (of both) is delayed by `deadtime`; center-aligned puts the pulse in the middle of the period; `phase` (0..1 of a period) delays the first period |
//! | `pwm_off(ch)` | cycle-by-cycle limit: the output goes low now and stays low until the next period |
//! | `timer_every(period, "name")` | calls `fn name(s, t)` every `period` seconds (exact instants) |
//! | `adc_config(ch, #{ bits: 12, fs: 1e6, trigger: "pwm0_mid" })` | input `ch` converts at its own rate (`fs`) or on a PWM event (`pwmN_start`, `pwmN_mid`, `pwmN_end`) and calls `fn on_adc(s, ch, v)` |
//! | `comp_config(ch, #{ ain: 1, threshold: 1.0, hyst: 0.05 })` | comparator `ch` on input `ain`; calls `fn on_comp(s, ch, high)` at the exact crossing |
//! | `fn on_edge(s, pin, rising)` | if defined, every input is also a digital input (threshold vref/2): called at each edge |
//! | `dout(ch, b)`, `dac(ch, volts)`, `print(msg)` / `log(msg)` | as before |
//! | `q15(x)`, `q15_to_f(q)`, `q15_mul(a, b)`, `q15_add(a, b)`, `q15_sub(a, b)`, `sat(x, lo, hi)` | Q15 fixed-point helpers that saturate like firmware |
//!
//! Every PWM edge, timer, trigger and sample instant is an engine
//! breakpoint; comparator and edge crossings are located as events.

use crate::math::CrMath as _;
use crate::num::ClampF;
use std::sync::Arc;

use rhai::{Dynamic, Engine as Rhai, EvalAltResult, FuncArgs, Map, Position, Scope, AST};

use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, G2};
use crate::diag::{codes, eng, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

use super::msig::{at_instant, reached, Thresh};

#[derive(Clone, Debug)]
enum Cmd {
    Pwm(i64, f64, f64),
    TimerPwm { ch: i64, cfg: PwmCfg, comp: Option<i64>, phase: f64 },
    PwmOff(i64),
    Dout(i64, bool),
    Dac(i64, f64),
    Every(f64, String),
    AdcCfg { ch: i64, bits: Option<f64>, fs: Option<f64>, trigger: Option<String> },
    CompCfg { ch: i64, ain: i64, th: f64, hyst: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PwmCfg {
    freq: f64,
    duty: f64,
    center: bool,
    dt: f64,
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum OutMode {
    Level,
    Pwm { cfg: PwmCfg, start: f64, high: bool, killed: bool, comp: Option<usize> },
    /// Driven by the complementary output of channel `master`.
    #[allow(dead_code)]
    Comp { master: usize },
}

pub(crate) struct OutCh {
    node: usize,
    g: G2,
    edge: Edge,
    mode: OutMode,
    /// PWM settings to apply at the next period start.
    pending: Option<PwmCfg>,
}

#[derive(Clone, Debug)]
enum AdcMode {
    /// sampled with step() at the block's fs
    Sync,
    Rate { fs: f64, next: f64 },
    /// on a PWM event of channel `ch`: 0 start, 1 mid, 2 end
    Trigger { ch: usize, at: u8, next: f64, fired: f64 },
}

#[derive(Clone, Debug)]
struct AdcCh {
    bits: u32,
    mode: AdcMode,
}

#[derive(Clone, Debug)]
struct Comp {
    ain: usize,
    th: Thresh,
}

#[derive(Clone, Debug)]
struct Timer {
    period: f64,
    next: f64,
    name: String,
}

pub const MAX_OPS: u64 = 100_000;

/// The command and log queues a script's registered functions fill. A mutex (not `Rc<RefCell>`) so the part is `Send`
/// and can be evaluated on a worker thread of the parallel load (crate::par); never contended.
struct Shared<T>(std::sync::Mutex<T>);

impl<T> Shared<T> {
    fn new(v: T) -> Shared<T> {
        Shared(std::sync::Mutex::new(v))
    }
    fn borrow_mut(&self) -> std::sync::MutexGuard<'_, T> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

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
    cmds: Arc<Shared<Vec<Cmd>>>,
    logs: Arc<Shared<Vec<String>>>,
    inited: bool,
    next_sample: f64,
    diags: Vec<Diag>,
    failed: bool,
    has_init: bool,
    has_on_adc: bool,
    has_on_comp: bool,
    t: f64,
    ain_last: Vec<f64>,
    adcs: Vec<AdcCh>,
    comps: Vec<Comp>,
    edges: Vec<Thresh>,
    timers: Vec<Timer>,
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

fn map_num(m: &Map, k: &str) -> Option<f64> {
    m.get(k).map(num_of).filter(|x| x.is_finite())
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

const Q15_ONE: f64 = 32768.0;

fn q15_sat(x: i64) -> i64 {
    x.clamp(-32768, 32767)
}

fn make_rhai(cmds: &Arc<Shared<Vec<Cmd>>>, logs: &Arc<Shared<Vec<String>>>) -> Rhai {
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
        e.register_fn("timer_pwm", move |ch: i64, f: Dynamic, d: Dynamic, o: Map| {
            let cfg = PwmCfg {
                freq: num_of(&f),
                duty: num_of(&d),
                center: o.get("center_aligned").map(bool_of).unwrap_or(false),
                dt: map_num(&o, "deadtime").unwrap_or(0.0).max(0.0),
            };
            let comp = o.get("complementary").and_then(|v| v.as_int().ok());
            let phase = map_num(&o, "phase").unwrap_or(0.0);
            c.borrow_mut().push(Cmd::TimerPwm { ch, cfg, comp, phase });
        });
        let c = cmds.clone();
        e.register_fn("timer_pwm", move |ch: i64, f: Dynamic, d: Dynamic| {
            c.borrow_mut().push(Cmd::TimerPwm { ch, cfg: PwmCfg { freq: num_of(&f), duty: num_of(&d), center: false, dt: 0.0 }, comp: None, phase: 0.0 })
        });
    }
    {
        let c = cmds.clone();
        e.register_fn("pwm_off", move |ch: i64| c.borrow_mut().push(Cmd::PwmOff(ch)));
    }
    {
        let c = cmds.clone();
        e.register_fn("timer_every", move |p: Dynamic, name: &str| c.borrow_mut().push(Cmd::Every(num_of(&p), name.to_string())));
    }
    {
        let c = cmds.clone();
        e.register_fn("adc_config", move |ch: i64, o: Map| {
            let trigger = o.get("trigger").and_then(|v| v.clone().into_string().ok());
            c.borrow_mut().push(Cmd::AdcCfg { ch, bits: map_num(&o, "bits"), fs: map_num(&o, "fs"), trigger });
        });
    }
    {
        let c = cmds.clone();
        e.register_fn("comp_config", move |ch: i64, o: Map| {
            c.borrow_mut().push(Cmd::CompCfg {
                ch,
                ain: o.get("ain").and_then(|v| v.as_int().ok()).unwrap_or(ch),
                th: map_num(&o, "threshold").unwrap_or(1.0),
                hyst: map_num(&o, "hyst").unwrap_or(0.0).max(0.0),
            });
        });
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
    e.register_fn("sat", |x: Dynamic, lo: Dynamic, hi: Dynamic| {
        let (x, lo, hi) = (num_of(&x), num_of(&lo), num_of(&hi));
        x.max(lo).min(hi)
    });
    // Q15: integers in -32768..32767 meaning -1..1-2^-15, saturating like DSP firmware
    e.register_fn("q15", |x: Dynamic| q15_sat((num_of(&x) * Q15_ONE).round() as i64));
    e.register_fn("q15_to_f", |q: i64| q as f64 / Q15_ONE);
    e.register_fn("q15_mul", |a: i64, b: i64| q15_sat(a.saturating_mul(b) >> 15));
    e.register_fn("q15_add", |a: i64, b: i64| q15_sat(a.saturating_add(b)));
    e.register_fn("q15_sub", |a: i64, b: i64| q15_sat(a.saturating_sub(b)));
    e.register_fn("min", |a: f64, b: f64| a.min(b));
    e.register_fn("min", |a: i64, b: f64| (a as f64).min(b));
    e.register_fn("min", |a: f64, b: i64| a.min(b as f64));
    e.register_fn("max", |a: f64, b: f64| a.max(b));
    e.register_fn("max", |a: i64, b: f64| (a as f64).max(b));
    e.register_fn("max", |a: f64, b: i64| a.max(b as f64));
    e.register_fn("pi", || std::f64::consts::PI);
    for (name, f) in [("sqrt", f64::sqrt as fn(f64) -> f64), ("exp", crate::math::exp), ("ln", crate::math::ln), ("sin", crate::math::sin), ("cos", crate::math::cos)] {
        e.register_fn(name, move |x: i64| f(x as f64));
    }
    script_math(&mut e);
    e
}

/// Whether a script may evaluate the `**` operator (the one operator `script_math` registers, which needs fast
/// operators off): its text has `**` (also `**=`) or `eval` (code built at run time). Conservative: a `**` in a comment
/// counts too.
fn reaches_pow_operator(code: &str) -> bool {
    code.contains("**") || code.contains("eval")
}

/// Rhai's own float functions and its float `**` call the platform's C library. Functions registered on the engine are
/// searched before its packages, so these give scripts the engine's correctly rounded math (crate::math): the same
/// bits on every platform. `**` is a built-in operator; with fast operators off the registered versions run first.
fn script_math(e: &mut Rhai) {
    use crate::math as m;
    type F1 = fn(f64) -> f64;
    let one: [(&str, F1); 16] = [
        ("exp", m::exp),
        ("ln", m::ln),
        ("log", m::log10),
        ("sin", m::sin),
        ("cos", m::cos),
        ("tan", m::tan),
        ("sinh", m::sinh),
        ("cosh", m::cosh),
        ("tanh", m::tanh),
        ("asin", m::asin),
        ("acos", m::acos),
        ("atan", m::atan),
        ("asinh", m::asinh),
        ("acosh", m::acosh),
        ("atanh", m::atanh),
        ("sqrt", f64::sqrt),
    ];
    for (name, f) in one {
        e.register_fn(name, f);
    }
    // Rhai's atan(x, y) is x.atan2(y), log(x, base) is x.log(base)
    e.register_fn("atan", |x: f64, y: f64| m::atan2(x, y));
    e.register_fn("hypot", |x: f64, y: f64| m::hypot(x, y));
    e.register_fn("log", |x: f64, b: f64| m::log(x, b));
    // the built-in float `**` (fast operators) is powf for every float / integer mix
    e.set_fast_operators(false);
    e.register_fn("**", |x: f64, y: f64| m::powf(x, y));
    e.register_fn("**", |x: f64, y: i64| m::powf(x, y as f64));
    e.register_fn("**", |x: i64, y: f64| m::powf(x as f64, y));
}

impl PwmCfg {
    fn sane(self) -> PwmCfg {
        PwmCfg {
            freq: if self.freq.is_finite() && self.freq > 0.0 { self.freq } else { 1.0 },
            duty: if self.duty.is_finite() { self.duty.clamp(0.0, 1.0) } else { 0.0 },
            center: self.center,
            dt: if self.dt.is_finite() { self.dt.max(0.0) } else { 0.0 },
        }
    }
    /// (rise, fall) of the period starting at `start` (fall = INFINITY for 100 %).
    fn window(&self, start: f64) -> (f64, f64) {
        let per = 1.0 / self.freq;
        if self.duty <= 0.0 {
            return (f64::INFINITY, f64::INFINITY);
        }
        if self.duty >= 1.0 {
            return (start, f64::INFINITY);
        }
        if self.center {
            (start + 0.5 * (1.0 - self.duty) * per, start + 0.5 * (1.0 + self.duty) * per)
        } else {
            (start, start + self.duty * per)
        }
    }
}

impl Ctrl {
    pub fn new(p: &Part) -> Result<Ctrl, Diag> {
        let ni = p.num("inputs", 2.0).max(0.0) as usize;
        let no = p.num("outputs", 2.0).max(0.0) as usize;
        let code = p.str("code").unwrap_or("fn step(s, t, ain) { }").to_string();
        let cmds = Arc::new(Shared::new(Vec::new()));
        let logs = Arc::new(Shared::new(Vec::new()));
        let mut rhai = make_rhai(&cmds, &logs);
        if !reaches_pow_operator(&code) {
            // `**` is the only operator `script_math` registers: a script that cannot reach it gets the same results
            // with fast operators on (built-in operators evaluated directly), and runs faster
            rhai.set_fast_operators(true);
        }
        let ast = rhai.compile(&code).map_err(|e| script_diag(&p.id, &clean_msg(&e.0.to_string()), e.1, None))?;
        let has = |n: &str, k: usize| ast.iter_functions().any(|f| f.name == n && f.params.len() == k);
        if !has("step", 3) {
            return Err(Diag::error(
                codes::E_SCRIPT,
                format!("{}: the code has no step(s, t, ain) function.", p.id),
                format!("Add fn step(s, t, ain) {{ ... }} to {}.", p.id),
            )
            .with_parts([p.id.clone()]));
        }
        let (has_init, has_on_adc, has_on_comp, has_on_edge) = (has("init", 1), has("on_adc", 3), has("on_comp", 3), has("on_edge", 3));
        let tr = p.num("tr", 1e-8).max(1e-12);
        let outs = (0..no)
            .map(|k| OutCh { node: p.nets[ni + k], g: G2::default(), edge: Edge::new(0.0, tr), mode: OutMode::Level, pending: None })
            .collect();
        let bits = p.num("bits", 12.0).clamp(1.0, 32.0) as u32;
        let vref = p.num("vref", 3.3).max(1e-9);
        Ok(Ctrl {
            id: p.id.clone(),
            ins: p.nets[..ni].to_vec(),
            gnd: p.nets[ni + no],
            outs,
            gin: vec![G2::default(); ni],
            fs: p.num("fs", 1e5).max(1e-3),
            bits,
            vref,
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
            has_on_adc,
            has_on_comp,
            t: 0.0,
            ain_last: vec![0.0; ni],
            adcs: vec![AdcCh { bits, mode: AdcMode::Sync }; ni],
            comps: Vec::new(),
            edges: vec![Thresh::new(0.5 * vref, 0.02 * vref); if has_on_edge { ni } else { 0 }],
            timers: Vec::new(),
        })
    }

    fn quantize_bits(&self, v: f64, bits: u32) -> f64 {
        let levels = (2f64.cr_powi(bits as i32) - 1.0).max(1.0);
        let code = (v.clampf(0.0, self.vref) / self.vref * levels).round();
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

    /// Call a script function; false after a script error.
    fn call(&mut self, name: &str, args: impl FuncArgs, t: f64) -> bool {
        if self.failed {
            return false;
        }
        let mut scope = Scope::new();
        if let Err(e) = self.rhai.call_fn::<Dynamic>(&mut scope, &self.ast, name, args) {
            self.run_err(e, name, t);
            return false;
        }
        true
    }

    fn ensure_init(&mut self, t: f64) -> bool {
        if !self.inited {
            self.inited = true;
            if self.has_init && !self.call("init", (self.state.clone(),), t) {
                return false;
            }
        }
        !self.failed
    }

    fn bad(&mut self, what: &str, ch: i64, n: usize, t: f64) {
        if self.diags.iter().any(|d| d.message.contains(what)) {
            return;
        }
        self.diags.push(
            Diag::warning(
                codes::E_SCRIPT,
                format!("{}: {} {} does not exist; the block has {}.", self.id, what, ch, n),
                format!("Use {} 0 to {} or raise the count of {}.", what, n.saturating_sub(1), self.id),
            )
            .with_parts([self.id.clone()])
            .at_time(t),
        );
    }

    fn out_idx(&mut self, ch: i64, t: f64) -> Option<usize> {
        if ch >= 0 && (ch as usize) < self.outs.len() {
            Some(ch as usize)
        } else {
            let n = self.outs.len();
            self.bad("output channel", ch, n, t);
            None
        }
    }

    fn set_level(&mut self, k: usize, v: f64, t: f64, dc: bool) -> bool {
        let o = &mut self.outs[k];
        if o.edge.target == v {
            return false;
        }
        if dc {
            o.edge = Edge::new(v, o.edge.tr);
        } else {
            o.edge.go(t, v);
        }
        true
    }

    /// Execute the commands queued by the script at time t.
    fn apply_cmds(&mut self, t: f64, dc: bool) -> bool {
        let cmds: Vec<Cmd> = std::mem::take(&mut *self.cmds.borrow_mut());
        let mut changed = false;
        let vhi = self.vhi;
        for c in cmds {
            match c {
                Cmd::Pwm(ch, f, d) => {
                    let Some(k) = self.out_idx(ch, t) else { continue };
                    changed |= self.start_pwm(k, PwmCfg { freq: f, duty: d, center: false, dt: 0.0 }.sane(), None, 0.0, t, dc);
                }
                Cmd::TimerPwm { ch, cfg, comp, phase } => {
                    let Some(k) = self.out_idx(ch, t) else { continue };
                    let comp = match comp {
                        Some(c2) => self.out_idx(c2, t).filter(|&c2| c2 != k),
                        None => None,
                    };
                    changed |= self.start_pwm(k, cfg.sane(), comp, phase, t, dc);
                }
                Cmd::PwmOff(ch) => {
                    let Some(k) = self.out_idx(ch, t) else { continue };
                    if let OutMode::Pwm { cfg, start, high, comp, .. } = self.outs[k].mode {
                        self.outs[k].mode = OutMode::Pwm { cfg, start, high: false, killed: true, comp };
                        if high {
                            changed |= self.drive(k, false, t);
                        }
                    }
                }
                Cmd::Dout(ch, b) => {
                    let Some(k) = self.out_idx(ch, t) else { continue };
                    self.release(k);
                    changed |= self.set_level(k, if b { vhi } else { 0.0 }, t, dc);
                }
                Cmd::Dac(ch, v) => {
                    let Some(k) = self.out_idx(ch, t) else { continue };
                    self.release(k);
                    let v = if v.is_finite() { v.clampf(0.0, vhi.max(0.0)) } else { 0.0 };
                    changed |= self.set_level(k, v, t, dc);
                }
                Cmd::Every(p, name) => {
                    if p.is_finite() && p > 0.0 {
                        if let Some(tm) = self.timers.iter_mut().find(|x| x.name == name) {
                            tm.period = p;
                        } else if self.timers.len() < 16 {
                            self.timers.push(Timer { period: p, next: t + p, name });
                        }
                    }
                }
                Cmd::AdcCfg { ch, bits, fs, trigger } => {
                    if ch < 0 || ch as usize >= self.adcs.len() {
                        let n = self.adcs.len();
                        self.bad("input channel", ch, n, t);
                        continue;
                    }
                    let a = &mut self.adcs[ch as usize];
                    if let Some(b) = bits {
                        a.bits = b.clamp(1.0, 32.0) as u32;
                    }
                    a.mode = match (trigger.as_deref(), fs) {
                        (Some(tr), _) => match parse_trigger(tr) {
                            Some((pch, at)) => AdcMode::Trigger { ch: pch, at, next: f64::INFINITY, fired: f64::NEG_INFINITY },
                            None => {
                                self.diags.push(
                                    Diag::warning(
                                        codes::E_SCRIPT,
                                        format!("{}: adc_config trigger \"{tr}\" is unknown; use \"pwmN_start\", \"pwmN_mid\" or \"pwmN_end\".", self.id),
                                        format!("Fix the trigger of adc_config in {}.", self.id),
                                    )
                                    .with_parts([self.id.clone()])
                                    .at_time(t),
                                );
                                AdcMode::Sync
                            }
                        },
                        (None, Some(f)) if f > 0.0 => AdcMode::Rate { fs: f, next: t + 1.0 / f },
                        _ => AdcMode::Sync,
                    };
                    self.update_triggers(t);
                }
                Cmd::CompCfg { ch, ain, th, hyst } => {
                    if ain < 0 || ain as usize >= self.ins.len() {
                        let n = self.ins.len();
                        self.bad("input channel", ain, n, t);
                        continue;
                    }
                    let k = ch.max(0) as usize;
                    let c = Comp { ain: ain as usize, th: Thresh::new(th, hyst) };
                    if k < self.comps.len() {
                        self.comps[k] = c;
                    } else if k < 16 {
                        while self.comps.len() < k {
                            self.comps.push(Comp { ain: 0, th: Thresh::new(f64::INFINITY, 0.0) });
                        }
                        self.comps.push(c);
                    }
                }
            }
        }
        changed
    }

    /// Stop PWM on channel k (and free its complementary slave).
    fn release(&mut self, k: usize) {
        if let OutMode::Pwm { comp: Some(c2), .. } = self.outs[k].mode {
            self.outs[c2].mode = OutMode::Level;
        }
        self.outs[k].mode = OutMode::Level;
        self.outs[k].pending = None;
    }

    fn start_pwm(&mut self, k: usize, cfg: PwmCfg, comp: Option<usize>, phase: f64, t: f64, dc: bool) -> bool {
        if let OutMode::Pwm { comp: c0, .. } = self.outs[k].mode {
            if c0 == comp {
                // running: new values at the next period
                self.outs[k].pending = Some(cfg);
                return false;
            }
        }
        self.release(k);
        if let Some(c2) = comp {
            self.release(c2);
            self.outs[c2].mode = OutMode::Comp { master: k };
        }
        let start = t + phase.clamp(0.0, 1.0) / cfg.freq;
        self.outs[k].mode = OutMode::Pwm { cfg, start, high: false, killed: false, comp };
        if dc {
            self.outs[k].edge = Edge::new(0.0, self.outs[k].edge.tr);
            if let Some(c2) = comp {
                self.outs[c2].edge = Edge::new(self.vhi, self.outs[c2].edge.tr);
            }
        }
        self.pwm_tick(t);
        self.update_triggers(t);
        true
    }

    /// Drive a PWM master (and its complementary output) high or low at t with dead time.
    fn drive(&mut self, k: usize, high: bool, t: f64) -> bool {
        let vhi = self.vhi;
        let (dt, comp) = match self.outs[k].mode {
            OutMode::Pwm { cfg, comp, .. } => (cfg.dt, comp),
            _ => (0.0, None),
        };
        let delay = if comp.is_some() { dt } else { 0.0 };
        if high {
            self.outs[k].edge.go_delayed(t, delay, vhi);
            if let Some(c2) = comp {
                self.outs[c2].edge.go(t, 0.0);
            }
        } else {
            self.outs[k].edge.go(t, 0.0);
            if let Some(c2) = comp {
                self.outs[c2].edge.go_delayed(t, delay, vhi);
            }
        }
        true
    }

    /// Advance every PWM channel to time t (period starts, edges, kills).
    fn pwm_tick(&mut self, t: f64) -> bool {
        let mut changed = false;
        let mut new_period = false;
        for k in 0..self.outs.len() {
            let OutMode::Pwm { mut cfg, mut start, high, mut killed, comp } = self.outs[k].mode else { continue };
            let per = 1.0 / cfg.freq;
            if reached(t, start + per) {
                // whole periods passed: next period start (exact instant when the step landed on it)
                let n = (((t - start) / per) + 1e-9).floor().max(1.0);
                start += n * per;
                if let Some(p) = self.outs[k].pending.take() {
                    cfg = p;
                }
                killed = false;
                new_period = true;
            }
            let (rise, fall) = cfg.window(start);
            let want = !killed && reached(t, rise) && !(reached(t, fall) && fall.is_finite());
            self.outs[k].mode = OutMode::Pwm { cfg, start, high: want, killed, comp };
            if want != high || (new_period && want && !self.outs[k].edge.moving(t) && self.outs[k].edge.target == 0.0) {
                changed |= self.drive(k, want, t);
            }
        }
        if new_period {
            self.update_triggers(t);
        }
        changed
    }

    /// Next trigger instant of every PWM-triggered ADC channel (after t).
    fn update_triggers(&mut self, t: f64) {
        for k in 0..self.adcs.len() {
            if let AdcMode::Trigger { ch, at, fired, .. } = self.adcs[k].mode {
                let next = match self.outs.get(ch).map(|o| o.mode) {
                    Some(OutMode::Pwm { cfg, start, .. }) => {
                        let per = 1.0 / cfg.freq;
                        let pick = |s: f64| {
                            let (r, f) = cfg.window(s);
                            let f = if f.is_finite() { f } else { s + per };
                            match at {
                                0 => r.min(s + per),
                                1 => {
                                    if r.is_finite() {
                                        0.5 * (r + f)
                                    } else {
                                        s + 0.5 * per
                                    }
                                }
                                _ => f.min(s + per),
                            }
                        };
                        let a = pick(start);
                        if a > fired + 1e-15 && (a > t || at_instant(t, a)) {
                            a
                        } else {
                            pick(start + per)
                        }
                    }
                    _ => f64::INFINITY,
                };
                self.adcs[k].mode = AdcMode::Trigger { ch, at, next, fired };
            }
        }
    }

    fn ain(&self, x: &[f64], k: usize) -> f64 {
        x[self.ins[k]] - x[self.gnd]
    }

    /// Convert input k now and call on_adc.
    fn convert(&mut self, x: &[f64], k: usize, t: f64, dc: bool) -> bool {
        let v = self.quantize_bits(self.ain(x, k), self.adcs[k].bits);
        self.ain_last[k] = v;
        if self.has_on_adc && self.ensure_init(t) && self.call("on_adc", (self.state.clone(), k as i64, v), t) {
            return self.apply_cmds(t, dc);
        }
        false
    }

    fn sample(&mut self, x: &[f64], t: f64, dc: bool) -> bool {
        if !self.ensure_init(t) {
            return false;
        }
        let mut arr = rhai::Array::with_capacity(self.ins.len());
        for k in 0..self.ins.len() {
            let v = if matches!(self.adcs[k].mode, AdcMode::Sync) {
                let v = self.quantize_bits(self.ain(x, k), self.adcs[k].bits);
                self.ain_last[k] = v;
                v
            } else {
                self.ain_last[k]
            };
            arr.push(Dynamic::from_float(v));
        }
        if !self.call("step", (self.state.clone(), t, arr), t) {
            return false;
        }
        self.apply_cmds(t, dc)
    }
}

/// "pwm0_mid" -> (0, 1)
fn parse_trigger(s: &str) -> Option<(usize, u8)> {
    let r = s.strip_prefix("pwm")?;
    let (n, kind) = r.split_once('_')?;
    let at = match kind {
        "start" | "rise" => 0,
        "mid" | "center" => 1,
        "end" | "fall" => 2,
        _ => return None,
    };
    Some((n.parse().ok()?, at))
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
    fn event(&self, a: &AcceptCtx) -> bool {
        self.comps.iter().any(|c| c.th.want(self.ain(a.x, c.ain)) != c.th.state)
            || self.edges.iter().enumerate().any(|(k, th)| th.want(self.ain(a.x, k)) != th.state)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let t = a.t;
        let mut changed = self.pwm_tick(t);
        // comparators (cycle-by-cycle limits act within this time point)
        for k in 0..self.comps.len() {
            let v = self.ain(a.x, self.comps[k].ain);
            let ch = if a.dc {
                self.comps[k].th.init(v);
                None
            } else {
                self.comps[k].th.update(v)
            };
            if let Some(high) = ch {
                if self.has_on_comp && self.ensure_init(t) && self.call("on_comp", (self.state.clone(), k as i64, high), t) {
                    changed |= self.apply_cmds(t, a.dc);
                }
            }
        }
        // GPIO edges
        for k in 0..self.edges.len() {
            let v = self.ain(a.x, k);
            if a.dc {
                self.edges[k].init(v);
                continue;
            }
            if let Some(rising) = self.edges[k].update(v) {
                if self.ensure_init(t) && self.call("on_edge", (self.state.clone(), k as i64, rising), t) {
                    changed |= self.apply_cmds(t, a.dc);
                }
            }
        }
        // periodic timers
        for k in 0..self.timers.len() {
            if k < self.timers.len() && reached(t, self.timers[k].next) {
                let (name, per) = (self.timers[k].name.clone(), self.timers[k].period);
                let n = (((t - self.timers[k].next) / per) + 1e-9).floor().max(0.0) + 1.0;
                self.timers[k].next += n * per;
                if self.ensure_init(t) && self.call(&name, (self.state.clone(), t), t) {
                    changed |= self.apply_cmds(t, a.dc);
                }
            }
        }
        // ADC channels with their own clock or a PWM trigger
        for k in 0..self.adcs.len() {
            match self.adcs[k].mode {
                AdcMode::Rate { fs, next } if reached(t, next) => {
                    let n = (((t - next) * fs) + 1e-9).floor().max(0.0) + 1.0;
                    self.adcs[k].mode = AdcMode::Rate { fs, next: next + n / fs };
                    changed |= self.convert(a.x, k, t, a.dc);
                }
                AdcMode::Trigger { ch, at, next, .. } if reached(t, next) => {
                    self.adcs[k].mode = AdcMode::Trigger { ch, at, next: f64::INFINITY, fired: next };
                    changed |= self.convert(a.x, k, t, a.dc);
                    self.update_triggers(t);
                }
                _ => {}
            }
        }
        // the main step at fs
        if reached(t, self.next_sample) {
            changed |= self.sample(a.x, t, a.dc);
            let k = (t * self.fs + 1e-6).floor() + 1.0;
            self.next_sample = k / self.fs;
        }
        changed |= self.pwm_tick(t);
        changed
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = if self.next_sample > t { self.next_sample } else { self.next_sample + 1.0 / self.fs };
        let mut take = |x: f64| {
            if x > t && x < b {
                b = x;
            }
        };
        for o in &self.outs {
            take(o.edge.next_breakpoint(t));
            if let OutMode::Pwm { cfg, start, .. } = o.mode {
                let per = 1.0 / cfg.freq;
                let (r, f) = cfg.window(start);
                take(r);
                take(f);
                take(start + per);
            }
        }
        for tm in &self.timers {
            take(tm.next);
        }
        for a in &self.adcs {
            match a.mode {
                AdcMode::Rate { next, .. } | AdcMode::Trigger { next, .. } => take(next),
                AdcMode::Sync => {}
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
            out.push(DigitalValue::bit(OUT_NAMES.get(k).copied().unwrap_or("outN"), o.edge.target > 0.5 * self.vhi));
        }
        let levels = (1u64 << self.bits.min(32)) - 1;
        for (k, v) in self.ain_last.iter().enumerate() {
            let code = (v / self.vref * levels as f64).round() as u64;
            out.push(DigitalValue::bus(ADC_NAMES.get(k).copied().unwrap_or("adcN"), self.bits.min(32) as u8, code));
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
            adcs: self.adcs.clone(),
            comps: self.comps.clone(),
            timers: self.timers.clone(),
        }))
    }
    fn give_state(&mut self, s: Box<dyn std::any::Any>) {
        let Ok(s) = s.downcast::<CtrlState>() else { return };
        // the script state `s` survives a code edit (init() does not run again)
        self.state = s.state;
        self.inited = s.inited;
        self.next_sample = s.next_sample;
        self.t = s.t;
        self.timers = s.timers;
        self.comps = s.comps;
        if s.outs.len() == self.outs.len() {
            for (o, (e, m, p)) in self.outs.iter_mut().zip(s.outs) {
                o.edge = Edge { tr: o.edge.tr, ..e };
                o.mode = m;
                o.pending = p;
            }
        }
        if s.ain_last.len() == self.ain_last.len() {
            self.ain_last = s.ain_last;
            self.adcs = s.adcs;
        }
    }
}

const OUT_NAMES: [&str; 16] = ["out0", "out1", "out2", "out3", "out4", "out5", "out6", "out7", "out8", "out9", "out10", "out11", "out12", "out13", "out14", "out15"];
const ADC_NAMES: [&str; 16] = ["adc0", "adc1", "adc2", "adc3", "adc4", "adc5", "adc6", "adc7", "adc8", "adc9", "adc10", "adc11", "adc12", "adc13", "adc14", "adc15"];

/// Ctrl state carried across `Live::edit` (script state, clocks, timers, PWM channels).
struct CtrlState {
    state: Dynamic,
    inited: bool,
    next_sample: f64,
    outs: Vec<(Edge, OutMode, Option<PwmCfg>)>,
    ain_last: Vec<f64>,
    t: f64,
    adcs: Vec<AdcCh>,
    comps: Vec<Comp>,
    timers: Vec<Timer>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scripts get the engine's correctly rounded math, not the platform's (crate::math), for functions and `**`.
    #[test]
    fn script_math_is_the_engine_math() {
        use crate::math as m;
        let e = make_rhai(&Arc::new(Shared::new(vec![])), &Arc::new(Shared::new(vec![])));
        let mut s = 0x9E3779B97F4A7C15u64;
        for _ in 0..300 {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            let x = (s >> 11) as f64 / (1u64 << 53) as f64 * 20.0 - 10.0;
            let y = ((s >> 3) & 0xffff) as f64 / 65536.0 * 4.0 + 0.01;
            let ax = x.abs() + 0.5;
            let ev = |src: &str| -> f64 {
                let mut sc = Scope::new();
                sc.push("x", x);
                sc.push("y", y);
                sc.push("ax", ax);
                e.eval_with_scope::<f64>(&mut sc, src).unwrap()
            };
            let cases: [(&str, f64); 14] = [
                ("exp(x)", m::exp(x)),
                ("ln(ax)", m::ln(ax)),
                ("log(ax)", m::log10(ax)),
                ("log(ax, y + 1.0)", m::log(ax, y + 1.0)),
                ("sin(x)", m::sin(x)),
                ("cos(x)", m::cos(x)),
                ("tan(x)", m::tan(x)),
                ("tanh(x / 4.0)", m::tanh(x / 4.0)),
                ("atan(x)", m::atan(x)),
                ("atan(x, y)", m::atan2(x, y)),
                ("hypot(x, y)", m::hypot(x, y)),
                ("ax ** y", m::powf(ax, y)),
                ("let z = ax; z **= y; z", m::powf(ax, y)),
                ("ax ** 3", m::powf(ax, 3.0)),
            ];
            for (src, want) in cases {
                assert_eq!(ev(src).to_bits(), want.to_bits(), "{src} at x={x} y={y}");
            }
            assert_eq!(e.eval::<i64>("2 ** 10").unwrap(), 1024);
            assert_eq!(e.eval::<f64>("1.5 + 2.25 * 2.0").unwrap(), 6.0);
        }
    }

    /// Fast operators are on only for scripts that cannot reach the registered `**`, and give the same bits there.
    #[test]
    fn fast_operators_keep_the_bits_without_pow() {
        assert!(reaches_pow_operator("y = x ** 2;") && reaches_pow_operator("z **= 2;") && reaches_pow_operator("eval(s)"));
        assert!(!reaches_pow_operator("let y = x * x; // square"));
        let off = make_rhai(&Arc::new(Shared::new(vec![])), &Arc::new(Shared::new(vec![])));
        let mut on = make_rhai(&Arc::new(Shared::new(vec![])), &Arc::new(Shared::new(vec![])));
        on.set_fast_operators(true);
        let srcs = [
            "x * 1.1 + y / 3.0 - x % y",
            "-x * y + 2",
            "let z = x; z += y; z *= 1.7; z /= 3.0; z -= 0.1; z",
            "clamp(x + y, 0.0, 3.3) + min(x, 2) + max(1, y)",
            "if x < y { x - y } else { y - x }",
            "sqrt(ax) + exp(x / 10.0) + ln(ax) * 2 + sin(x) * cos(y)",
            "let n = 0; n += 3; n * 7 / 2 + x",
        ];
        let mut s = 0x2545F4914F6CDD1Du64;
        for _ in 0..200 {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            let x = (s >> 11) as f64 / (1u64 << 53) as f64 * 20.0 - 10.0;
            let y = ((s >> 3) & 0xffff) as f64 / 65536.0 * 4.0 + 0.01;
            for src in srcs {
                let ev = |e: &Rhai| -> f64 {
                    let mut sc = Scope::new();
                    sc.push("x", x);
                    sc.push("y", y);
                    sc.push("ax", x.abs() + 0.5);
                    e.eval_with_scope::<Dynamic>(&mut sc, src).unwrap().as_float().unwrap()
                };
                assert_eq!(ev(&on).to_bits(), ev(&off).to_bits(), "{src} at x={x} y={y}");
            }
        }
    }
}
