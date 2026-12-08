//! `fsm`: state machine block (like LTspice `.machine`).
//!
//! Pins: in0..in(N-1), out0..out(M-1), gnd with N = `inputs` (2), M = `outputs` (2).
//!
//! ```json
//! "p": {
//!   "inputs": 1, "outputs": 3, "clk": 0,
//!   "initial": "red",
//!   "states": [ { "name": "red", "out": [1, 0, 0] }, { "name": "green", "out": "001" }, { "name": "yellow", "out": 2 } ],
//!   "transitions": [
//!     { "from": "red", "to": "green", "after": 5e-3 },
//!     { "from": "green", "to": "yellow", "after": 4e-3, "when": "!in0" },
//!     { "from": "*", "to": "red", "when": "in0 && !(in1 || false)" }
//!   ]
//! }
//! ```
//!
//! `out` is a list of 0/1 per output, a bit string (out0 first) or a number
//! (bit k = out k). A transition fires when the machine has been in `from`
//! (`*` = any state) for at least `after` seconds and `when` (operators `!`,
//! `&&` / `&`, `||` / `|`, parentheses, `in0`..`inN`, `true`, `false`) holds.
//! The first matching transition in list order wins. `clk` = 0: evaluated at
//! every input edge and timer instant (both exact); `clk` > 0: only at the
//! ticks of an internal clock of that frequency. Inputs switch at `vth`.
//! States can be given as a JSON string too (the editor's text box).

use serde_json::Value;

use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

use super::msig::*;

/// Compiled boolean expression in postfix form.
#[derive(Clone, Debug, PartialEq)]
enum Op {
    In(usize),
    Const(bool),
    Not,
    And,
    Or,
}

fn compile(expr: &str, n_in: usize) -> Result<Vec<Op>, String> {
    #[derive(Debug, Clone, PartialEq)]
    enum Tok {
        Id(String),
        Not,
        And,
        Or,
        L,
        R,
    }
    let mut toks = Vec::new();
    let cs: Vec<char> = expr.chars().collect();
    let mut i = 0;
    while i < cs.len() {
        let c = cs[i];
        match c {
            ' ' | '\t' => i += 1,
            '!' | '~' => {
                toks.push(Tok::Not);
                i += 1
            }
            '&' => {
                toks.push(Tok::And);
                i += if cs.get(i + 1) == Some(&'&') { 2 } else { 1 }
            }
            '|' => {
                toks.push(Tok::Or);
                i += if cs.get(i + 1) == Some(&'|') { 2 } else { 1 }
            }
            '(' => {
                toks.push(Tok::L);
                i += 1
            }
            ')' => {
                toks.push(Tok::R);
                i += 1
            }
            c if c.is_ascii_alphanumeric() || c == '_' => {
                let s = i;
                while i < cs.len() && (cs[i].is_ascii_alphanumeric() || cs[i] == '_') {
                    i += 1;
                }
                toks.push(Tok::Id(cs[s..i].iter().collect()));
            }
            c => return Err(format!("unexpected character '{c}' at column {}", i + 1)),
        }
    }
    // recursive descent
    struct P<'a> {
        t: &'a [Tok],
        k: usize,
        out: Vec<Op>,
        n_in: usize,
    }
    impl P<'_> {
        fn or(&mut self) -> Result<(), String> {
            self.and()?;
            while self.t.get(self.k) == Some(&Tok::Or) {
                self.k += 1;
                self.and()?;
                self.out.push(Op::Or);
            }
            Ok(())
        }
        fn and(&mut self) -> Result<(), String> {
            self.un()?;
            while self.t.get(self.k) == Some(&Tok::And) {
                self.k += 1;
                self.un()?;
                self.out.push(Op::And);
            }
            Ok(())
        }
        fn un(&mut self) -> Result<(), String> {
            match self.t.get(self.k).cloned() {
                Some(Tok::Not) => {
                    self.k += 1;
                    self.un()?;
                    self.out.push(Op::Not);
                    Ok(())
                }
                Some(Tok::L) => {
                    self.k += 1;
                    self.or()?;
                    if self.t.get(self.k) != Some(&Tok::R) {
                        return Err("missing ')'".into());
                    }
                    self.k += 1;
                    Ok(())
                }
                Some(Tok::Id(s)) => {
                    self.k += 1;
                    let op = match s.as_str() {
                        "true" | "1" => Op::Const(true),
                        "false" | "0" => Op::Const(false),
                        _ => match s.strip_prefix("in").and_then(|n| n.parse::<usize>().ok()) {
                            Some(n) if n < self.n_in => Op::In(n),
                            Some(n) => return Err(format!("input in{n} does not exist (the block has {} inputs)", self.n_in)),
                            None => return Err(format!("unknown name '{s}' (use in0..in{}, true, false)", self.n_in.saturating_sub(1))),
                        },
                    };
                    self.out.push(op);
                    Ok(())
                }
                Some(t) => Err(format!("unexpected {t:?}")),
                None => Err("expression ends early".into()),
            }
        }
    }
    let mut p = P { t: &toks, k: 0, out: Vec::new(), n_in };
    p.or()?;
    if p.k != toks.len() {
        return Err("extra text after the expression".into());
    }
    Ok(p.out)
}

fn eval(ops: &[Op], ins: &[bool], stack: &mut Vec<bool>) -> bool {
    stack.clear();
    for op in ops {
        match op {
            Op::In(k) => stack.push(ins[*k]),
            Op::Const(b) => stack.push(*b),
            Op::Not => {
                let a = stack.pop().unwrap_or(false);
                stack.push(!a)
            }
            Op::And | Op::Or => {
                let b = stack.pop().unwrap_or(false);
                let a = stack.pop().unwrap_or(false);
                stack.push(if *op == Op::And { a && b } else { a || b })
            }
        }
    }
    stack.pop().unwrap_or(true)
}

/// A parameter written as JSON, or as JSON text in the editor's box: absent (or null) keeps the default; present but
/// not JSON is an error (`json_param` cannot tell the two apart, so it would read the text as an empty machine).
fn json_checked(p: &Part, key: &str, err: &dyn Fn(String) -> Diag) -> Result<Option<Value>, Diag> {
    match p.p.get(key).filter(|v| !v.is_null()) {
        None => Ok(None),
        Some(Value::String(s)) => serde_json::from_str::<Value>(s).map(Some).map_err(|_| err(format!("{key} is not valid JSON ({s})"))),
        Some(v) => Ok(Some(v.clone())),
    }
}

struct Trans {
    from: Option<usize>,
    to: usize,
    after: f64,
    when: Vec<Op>,
}

pub struct Fsm {
    ins: Vec<usize>,
    gnd: usize,
    outs: Vec<LvlOut>,
    lk: Vec<Leak>,
    th: Vec<Thresh>,
    names: Vec<String>,
    outv: Vec<u64>,
    trans: Vec<Trans>,
    clk: f64,
    next_tick: f64,
    vhi: f64,
    state: usize,
    t_enter: f64,
    bits: Vec<bool>,
    stack: Vec<bool>,
    t: f64,
}

impl Fsm {
    pub fn new(p: &Part) -> Result<Fsm, Diag> {
        let ni = p.num("inputs", 2.0).max(0.0) as usize;
        let no = p.num("outputs", 2.0).max(0.0) as usize;
        if p.nets.len() != ni + no + 1 {
            return Err(perr(
                p,
                format!("{} (fsm) has {} pins. With inputs = {} and outputs = {} it needs {}.", p.id, p.nets.len(), ni, no, ni + no + 1),
                format!("Set inputs/outputs of {} to match its pins.", p.id),
            ));
        }
        let err = |m: String| perr(p, format!("{} (fsm): {}.", p.id, m), format!("Fix the states / transitions of {}.", p.id));
        let states = match json_checked(p, "states", &err)? {
            Some(v) => v,
            None => Value::Array(vec![]),
        };
        let sa = states.as_array().ok_or_else(|| err("states must be a list of {name, out}".into()))?;
        // no states yet (a machine placed fresh from the library): one idle state s0 with every output low, so the part
        // simulates as validate says it does (beta D24)
        let idle = [serde_json::json!({"name": "s0", "out": 0})];
        let sa: &[Value] = if sa.is_empty() { &idle } else { sa };
        let mut names = Vec::new();
        let mut outv = Vec::new();
        for (k, st) in sa.iter().enumerate() {
            let name = st.get("name").and_then(|v| v.as_str()).map(str::to_string).unwrap_or_else(|| format!("s{k}"));
            if names.contains(&name) {
                return Err(err(format!("state {name} is defined twice")));
            }
            let o = st.get("out");
            let bits: u64 = match o {
                None | Some(Value::Null) => 0,
                Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0).max(0.0) as u64,
                Some(Value::String(s)) => {
                    let mut b = 0u64;
                    for (j, c) in s.chars().enumerate() {
                        match c {
                            '1' => {
                                if j < 64 {
                                    b |= 1u64 << j
                                }
                            }
                            '0' => {}
                            _ => return Err(err(format!("state {name} out \"{s}\" must be a string of 0 and 1"))),
                        }
                    }
                    b
                }
                Some(Value::Array(a)) => {
                    let mut b = 0u64;
                    for (j, v) in a.iter().enumerate() {
                        // an entry that is neither a number nor a bool used to mean 0 (output off) without a word
                        let on = match v {
                            Value::Bool(b) => *b,
                            Value::Number(_) => v.as_f64().is_some_and(|x| x != 0.0),
                            _ => return Err(err(format!("state {name} out entry {} = {v} is not 0 or 1", j + 1))),
                        };
                        if on && j < 64 {
                            b |= 1u64 << j;
                        }
                    }
                    b
                }
                Some(v) => return Err(err(format!("state {name} out {v} must be a list, bit string or number"))),
            };
            names.push(name);
            outv.push(bits);
        }
        let find = |n: &str| names.iter().position(|x| x == n);
        let mut trans = Vec::new();
        let tl = match json_checked(p, "transitions", &err)? {
            Some(v) => v,
            None => Value::Array(vec![]),
        };
        for (k, tr) in tl.as_array().ok_or_else(|| err("transitions must be a list".into()))?.iter().enumerate() {
            // from: absent = any state ("*"), present but not a state name is an error (it used to mean "*")
            let from_s = match tr.get("from").filter(|v| !v.is_null()) {
                None => "*",
                Some(Value::String(s)) => s.as_str(),
                Some(v) => return Err(err(format!("transition {} from = {v} must be a state name or \"*\"", k + 1))),
            };
            let from = if from_s == "*" { None } else { Some(find(from_s).ok_or_else(|| err(format!("transition {} goes from unknown state {from_s}", k + 1)))?) };
            let to_s = tr.get("to").and_then(|v| v.as_str()).ok_or_else(|| err(format!("transition {} has no \"to\"", k + 1)))?;
            let to = find(to_s).ok_or_else(|| err(format!("transition {} goes to unknown state {to_s}", k + 1)))?;
            // after: absent = 0 s (fires as soon as `when` holds), present but not a number is an error (it used to
            // mean 0 s, an immediate transition)
            let after = match tr.get("after").filter(|v| !v.is_null()) {
                None => 0.0,
                Some(v) => match v.as_f64().or_else(|| v.as_str().and_then(crate::params::parse_value)) {
                    Some(x) => x.max(0.0),
                    None => return Err(err(format!("transition {} after = {v} is not a number of seconds", k + 1))),
                },
            };
            let when = match tr.get("when").and_then(|v| v.as_str()) {
                Some(e) => compile(e, ni).map_err(|m| err(format!("transition {} when \"{e}\": {m}", k + 1)))?,
                None => vec![Op::Const(true)],
            };
            if after == 0.0 && when == vec![Op::Const(true)] && from == Some(to) {
                continue;
            }
            trans.push(Trans { from, to, after, when });
        }
        let initial = match p.str("initial") {
            Some(n) => find(n).ok_or_else(|| err(format!("initial state {n} is not in states")))?,
            None => 0,
        };
        let vhi = p.num("vhi", 5.0);
        let vth = p.num("vth", 0.5 * vhi);
        let gnd = p.nets[ni + no];
        let rout = p.num("rout", 50.0);
        let tr = p.num("tr", 1e-8);
        let mut f = Fsm {
            ins: p.nets[..ni].to_vec(),
            gnd,
            outs: (0..no).map(|k| LvlOut::new(p.nets[ni + k], gnd, rout, tr)).collect(),
            lk: Vec::new(),
            th: vec![Thresh::new(vth, p.num("hyst", 0.02 * vhi.abs())); ni],
            names,
            outv,
            trans,
            clk: p.num("clk", 0.0).max(0.0),
            next_tick: 0.0,
            vhi,
            state: initial,
            t_enter: 0.0,
            bits: vec![false; ni],
            stack: Vec::with_capacity(16),
            t: 0.0,
        };
        // the operating point is solved with the initial state's outputs: starting them at 0 V
        // stepped every high output at t = 0, and an LED on it failed the first time point
        f.drive(0.0, true);
        Ok(f)
    }

    fn drive(&mut self, t: f64, dc: bool) {
        let b = self.outv[self.state];
        let vhi = self.vhi;
        for (k, o) in self.outs.iter_mut().enumerate() {
            let v = if b >> k & 1 == 1 { vhi } else { 0.0 };
            if o.edge.target != v || dc {
                o.set(t, v, dc);
            }
        }
    }

    /// Fire transitions at time t (bounded chain for zero-dwell transitions).
    fn step_machine(&mut self, t: f64) -> bool {
        let mut changed = false;
        for _ in 0..8 {
            let mut fired = None;
            for tr in &self.trans {
                if tr.from.is_some_and(|f| f != self.state) {
                    continue;
                }
                if tr.from.is_none() && tr.to == self.state {
                    continue;
                }
                if !reached(t, self.t_enter + tr.after) {
                    continue;
                }
                if eval(&tr.when, &self.bits, &mut self.stack) {
                    fired = Some(tr.to);
                    break;
                }
            }
            match fired {
                Some(s) => {
                    self.state = s;
                    self.t_enter = t;
                    changed = true;
                }
                _ => break,
            }
        }
        changed
    }
}

impl Device for Fsm {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = self.ins.iter().map(|&n| Leak::new(s, n, self.gnd, 1e9)).collect();
        for o in self.outs.iter_mut() {
            o.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for l in &self.lk {
            l.load(cx);
        }
        for o in &self.outs {
            o.load(cx);
        }
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.clk == 0.0 && self.ins.iter().zip(&self.th).any(|(&n, th)| th.want(a.x[n] - a.x[self.gnd]) != th.state)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        for k in 0..self.ins.len() {
            let v = a.x[self.ins[k]] - a.x[self.gnd];
            if a.dc {
                self.th[k].init(v);
            } else {
                self.th[k].update(v);
            }
            self.bits[k] = self.th[k].state;
        }
        if a.dc {
            let before: Vec<f64> = self.outs.iter().map(|o| o.edge.target).collect();
            self.drive(a.t, true);
            // an output that changed here needs the operating point re-solved
            return self.outs.iter().zip(&before).any(|(o, &v)| o.edge.target != v);
        }
        let tick = if self.clk > 0.0 {
            if reached(a.t, self.next_tick) {
                let k = (a.t * self.clk + 1e-6).floor() + 1.0;
                self.next_tick = k / self.clk;
                true
            } else {
                false
            }
        } else {
            true
        };
        if tick && self.step_machine(a.t) {
            self.drive(a.t, false);
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = f64::INFINITY;
        if self.clk > 0.0 {
            b = next_after(t, &[self.next_tick, self.next_tick + 1.0 / self.clk]);
        } else {
            for tr in &self.trans {
                if tr.from.is_none_or(|f| f == self.state) && tr.after > 0.0 {
                    let x = self.t_enter + tr.after;
                    if x > t && x < b {
                        b = x;
                    }
                }
            }
        }
        for o in &self.outs {
            b = b.min(o.edge.next_breakpoint(t));
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let ni = self.ins.len();
        let mut ig = 0.0;
        for k in 0..ni {
            out[k] = self.lk[k].current(x);
            ig -= out[k];
        }
        for (k, o) in self.outs.iter().enumerate() {
            let i = o.current(x, self.t);
            out[ni + k] = i;
            ig -= i;
        }
        out[ni + self.outs.len()] = ig;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        let w = (usize::BITS - self.names.len().max(2).saturating_sub(1).leading_zeros()).max(1) as u8;
        out.push(DigitalValue::bus("state", w, self.state as u64));
        for k in 0..self.outs.len() {
            out.push(DigitalValue::bit(OUT_NAMES.get(k).copied().unwrap_or("outN"), self.outv[self.state] >> k & 1 == 1));
        }
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("state", self.state as f64));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.state as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.state as f64, self.t_enter, self.next_tick]
    }
    fn restore(&mut self, s: &[f64]) {
        if s.len() == 3 && (s[0] as usize) < self.names.len() {
            self.state = s[0] as usize;
            self.t_enter = s[1];
            self.next_tick = s[2];
            // the outputs of the restored state (a rebuilt block would sit at 0 V until its next transition)
            self.drive(0.0, true);
        }
    }
}

const OUT_NAMES: [&str; 16] = ["out0", "out1", "out2", "out3", "out4", "out5", "out6", "out7", "out8", "out9", "out10", "out11", "out12", "out13", "out14", "out15"];

impl Fsm {
    /// State name by index (for tests and the inspector).
    pub fn state_name(&self) -> &str {
        &self.names[self.state]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 1-in 1-out fsm part on the nets in, out and ground.
    fn part(p: serde_json::Value) -> Part {
        Part { id: "U1".into(), kind: "fsm".into(), variant: None, pins: vec![[0, 0], [4, 0], [0, 4]], nets: vec![1, 2, 0], p: p.as_object().cloned().unwrap_or_default() }
    }

    /// A bad `states` / `transitions` value is an E_PARAM naming the part and the key.
    fn refused(p: serde_json::Value, key: &str) {
        match Fsm::new(&part(p)) {
            Ok(_) => panic!("{key} was accepted"),
            Err(d) => {
                assert_eq!(d.code, crate::diag::codes::E_PARAM, "{key}: {}", d.message);
                assert!(d.message.contains("U1") && d.message.contains(key), "{key}: {}", d.message);
            }
        }
    }

    #[test]
    fn absent_states_and_transitions_keep_the_idle_machine() {
        // a machine placed fresh: one idle state s0 with every output low (beta D24)
        let f = Fsm::new(&part(serde_json::json!({"inputs": 1, "outputs": 1}))).expect("a machine without states must still build");
        assert_eq!(f.state_name(), "s0");
        // a well-formed machine with the optional keys absent
        let ok = serde_json::json!({"inputs": 1, "outputs": 1, "states": [{"name": "a", "out": 0}], "transitions": [{"to": "a"}]});
        assert!(Fsm::new(&part(ok)).is_ok());
    }

    #[test]
    fn a_present_but_unreadable_state_or_transition_is_refused() {
        let base = serde_json::json!({"inputs": 1, "outputs": 1, "states": [{"name": "a", "out": 0}]});
        let mut p = base.clone();
        p["states"] = serde_json::json!("this is not JSON");
        refused(p, "states");
        let mut p = base.clone();
        p["transitions"] = serde_json::json!("not JSON either");
        refused(p, "transitions");
        // from was silently read as "*" (a transition from every state)
        let mut p = base.clone();
        p["transitions"] = serde_json::json!([{"from": 5, "to": "a"}]);
        refused(p, "from");
        // after was silently read as 0 s (an immediate transition)
        let mut p = base.clone();
        p["transitions"] = serde_json::json!([{"from": "*", "to": "a", "after": "soon"}]);
        refused(p, "after");
        // an out entry that is neither a number nor a bool was silently read as 0 (output off)
        let mut p = base.clone();
        p["states"] = serde_json::json!([{"name": "a", "out": [1, "x"]}]);
        refused(p, "out");
    }
}
