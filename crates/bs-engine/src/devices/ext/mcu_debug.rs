//! The program debugger of the `mcu` part (a child module of mcu_run.rs, so it sees the interpreter's state):
//! breakpoints on source lines, pause at the next statement, step to the next statement, continue, and the state
//! the Code tab shows (variables, pins, buses, threads).
//!
//! A statement starts where a thread first runs an instruction of a line: the first instruction it runs after it
//! wakes, a jump target, or the next instruction when the line changes. The control instructions of `end` and `else`
//! (jumps, loop back edges, the end of a thread) are not statements. A thread that reaches a stop keeps its program
//! counter and stays ready; the rest of the instant (the other ready threads, bus and receive work) waits too, and the
//! live view stops advancing (`Live::debug_halted`). Resuming runs the rest of that instant at the same time, so a
//! paused program gives the same waveforms as one that never paused. With no breakpoint and no pause or step asked
//! for, `McuRun::dbg` is None and the interpreter pays one test of it per instruction.

use serde_json::{json, Value};

use super::{McuRun, St};
use crate::devices::ext::mcu_lang::{BusKind, Ins, PinKind, Trig};
use crate::diag::eng;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Mode {
    /// stop at breakpoints only
    Run,
    /// stop at the next statement of any thread (Pause, Step)
    Next,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Halt {
    pub th: usize,
    pub pc: usize,
    pub line: usize,
    pub t: f64,
    /// stopped by a breakpoint (else by Pause or Step)
    pub bp: bool,
}

pub(super) struct Dbg {
    /// breakpoint source lines, sorted
    pub bps: Vec<usize>,
    pub mode: Mode,
    pub halted: Option<Halt>,
    /// the instruction a resumed thread runs first, without stopping on it again
    pub skip: Option<(usize, usize)>,
    /// per thread: the instruction it ran last (None after it was armed)
    pub last: Vec<Option<usize>>,
    /// what asked for the last stop: "step" or "pause" (for the state's `mode`)
    pub asked: &'static str,
}

impl Dbg {
    fn new(nth: usize) -> Dbg {
        Dbg { bps: Vec::new(), mode: Mode::Run, halted: None, skip: None, last: vec![None; nth], asked: "run" }
    }
    fn needed(&self) -> bool {
        !self.bps.is_empty() || self.mode != Mode::Run || self.halted.is_some()
    }
}

/// Instructions that are not statements of their own (the `end` / `else` lines of a block).
fn is_control(ins: &Ins) -> bool {
    matches!(ins, Ins::Jmp(_) | Ins::Back(_) | Ins::LoopBack(_) | Ins::End)
}

impl McuRun {
    pub(super) fn is_halted(&self) -> bool {
        self.dbg.as_ref().is_some_and(|d| d.halted.is_some())
    }

    /// Before thread `k` runs the instruction at `pc` (`first`: the first one of this run): stop there? A stop keeps
    /// the program counter and the thread ready.
    pub(super) fn dbg_check(&mut self, k: usize, pc: usize, first: bool, t: f64) -> bool {
        let prog = self.prog.clone();
        let Some(d) = self.dbg.as_mut() else { return false };
        let th = &prog.threads[k];
        let line = th.lines.get(pc).copied().unwrap_or(1);
        let prev = d.last[k];
        d.last[k] = Some(pc);
        if d.skip == Some((k, pc)) {
            d.skip = None;
            return false;
        }
        let stmt = !is_control(&th.code[pc]) && (first || prev.is_none_or(|p| p + 1 != pc || th.lines.get(p) != Some(&line)));
        if !stmt {
            return false;
        }
        let bp = d.bps.binary_search(&line).is_ok();
        if bp || d.mode == Mode::Next {
            d.halted = Some(Halt { th: k, pc, line, t, bp });
            d.mode = Mode::Run;
            // on resume this thread runs from pc again: it is not a new statement then
            d.last[k] = None;
            return true;
        }
        false
    }

    /// Accept while halted (the engine stepped without resuming first): carry on from the stop.
    pub(super) fn dbg_release(&mut self) {
        if let Some(d) = self.dbg.as_mut() {
            if let Some(h) = d.halted.take() {
                d.skip = Some((h.th, h.pc));
            }
        }
    }

    /// Run the rest of the halted instant (other ready threads, bus and receive work). Returns true when a pin changed.
    fn dbg_resume(&mut self, x: &[f64]) -> bool {
        let Some(h) = self.dbg.as_mut().and_then(|d| d.halted.take()) else { return false };
        if let Some(d) = self.dbg.as_mut() {
            d.skip = Some((h.th, h.pc));
        }
        let t = self.t;
        let before: Vec<f64> = self.pins.iter().map(|p| p.edge.target).collect();
        self.run_ready(x, t);
        if !self.is_halted() {
            self.pwm_tick(t);
            self.checks(x, t);
        }
        self.pins.iter().zip(before).any(|(p, b)| p.edge.target != b)
    }

    fn thread_name(&self, k: usize) -> String {
        let p = &self.prog;
        match p.threads[k].trig {
            Trig::Main => "main".into(),
            Trig::Every(per) => format!("every {}", eng(per, "s")),
            Trig::Rise(i) => format!("when {} rises", p.pins[i].name),
            Trig::Fall(i) => format!("when {} falls", p.pins[i].name),
            Trig::Change(i) => format!("when {} changes", p.pins[i].name),
            Trig::Gets(b) => format!("when {} gets", p.buses[b].name),
        }
    }

    fn pin_kind_word(&self, i: usize) -> String {
        match self.pins[i].kind {
            PinKind::Out { od: true, .. } => "open drain".into(),
            PinKind::Out { .. } => "out".into(),
            PinKind::In { pull: 1 } => "in, pull-up".into(),
            PinKind::In { pull: -1 } => "in, pull-down".into(),
            PinKind::In { .. } => "in".into(),
            PinKind::Analog { bits } => format!("analog {bits} bit"),
            PinKind::Dac { bits } => format!("dac {bits} bit"),
            PinKind::Pwm { freq } => format!("pwm {}", eng(freq, "Hz")),
            PinKind::Comp { .. } => "complement".into(),
            PinKind::Bus { bus, line } => {
                let b = &self.prog.buses[bus];
                let names: &[&str] = match b.kind {
                    BusKind::Uart | BusKind::Can => &["TX", "RX"],
                    BusKind::I2c => &["SDA", "SCL"],
                    BusKind::Spi => &["SCK", "MOSI", "MISO", "CS"],
                };
                format!("{} {} {}", b.name, b.kind.word(), names.get(line as usize).copied().unwrap_or("line"))
            }
        }
    }

    /// The debugger state the Code tab shows.
    fn dbg_state(&self, x: &[f64]) -> Value {
        let p = &self.prog;
        let d = self.dbg.as_deref();
        let h = d.and_then(|d| d.halted);
        let mut lines: Vec<usize> = Vec::new();
        for th in &p.threads {
            for (pc, ins) in th.code.iter().enumerate() {
                if !is_control(ins) {
                    lines.push(th.lines[pc]);
                }
            }
        }
        lines.sort_unstable();
        lines.dedup();
        let vars: Vec<Value> = p.vars.iter().zip(&self.vars).map(|(n, v)| json!([n, v])).collect();
        let vdd = self.base.vdd(x);
        let pins: Vec<Value> = (0..self.pins.len())
            .map(|i| {
                let pn = &self.pins[i];
                let mut o = json!({ "name": pn.name, "kind": self.pin_kind_word(i), "volts": self.v(x, i), "level": pn.lv, "value": pn.val });
                match pn.kind {
                    PinKind::Analog { .. } => {
                        let (v, code) = self.adc(x, i);
                        o["value"] = json!(v);
                        o["code"] = json!(code);
                    }
                    PinKind::Pwm { .. } => {
                        o["duty"] = json!(pn.pwm.map_or(0.0, |w| w.duty));
                        if let Some(nx) = pn.pwm.and_then(|w| w.pend) {
                            o["next"] = json!(nx);
                        }
                    }
                    PinKind::In { .. } | PinKind::Bus { .. } => o["value"] = json!(pn.lv as u8),
                    PinKind::Out { od: true, .. } => o["read"] = json!(pn.lv as u8),
                    _ => {}
                }
                o
            })
            .collect();
        let buses: Vec<Value> = self
            .buses
            .iter()
            .map(|b| {
                let mut o = json!({ "name": b.name, "kind": b.kind.word(), "rate": b.rate, "busy": b.xf.is_some(), "queued": b.queue.len(), "bytes": b.byte, "rx": b.rxq.len() });
                match b.kind {
                    BusKind::I2c => o["ack"] = json!(b.ack),
                    BusKind::Can => o["id"] = json!(b.id),
                    _ => {}
                }
                o
            })
            .collect();
        let threads: Vec<Value> = (0..self.th.len())
            .map(|k| {
                let th = &self.th[k];
                let (st, until) = match th.st {
                    // the main program ran to its end (no loop); a block waits for its time, pin or byte
                    St::Idle if p.threads[k].trig == Trig::Main => ("done", None),
                    St::Idle => ("waiting", None),
                    St::Ready => ("ready", None),
                    St::Sleep(u) => ("in wait", Some(u)),
                    St::Bus => ("on the bus", None),
                    St::Rx(..) => ("reading", None),
                    St::Dead => ("stopped", None),
                };
                let st = if h.is_some_and(|h| h.th == k) { "paused" } else { st };
                let line = if th.st == St::Idle { None } else { p.threads[k].lines.get(th.pc).copied() };
                json!({ "name": self.thread_name(k), "state": st, "line": line, "until": until })
            })
            .collect();
        json!({
            "armed": d.is_some_and(|d| d.needed()),
            "halted": h.is_some(),
            "line": h.map(|h| h.line),
            "thread": h.map(|h| self.thread_name(h.th)),
            "why": h.map(|h| if h.bp { "breakpoint" } else { d.map_or("step", |d| d.asked) }),
            "t": h.map_or(self.t, |h| h.t),
            "running": self.run,
            "failed": self.failed,
            "bps": d.map_or(Vec::new(), |d| d.bps.clone()),
            "lines": lines,
            "vars": vars,
            "pins": pins,
            "vdd": vdd,
            "buses": buses,
            "threads": threads,
        })
    }

    /// `Device::debug`.
    pub(super) fn dbg_command(&mut self, cmd: &Value, x: &[f64]) -> (Value, bool) {
        let op = cmd.get("op").and_then(|v| v.as_str()).unwrap_or("state");
        let nth = self.th.len();
        let mut changed = false;
        match op {
            "bp" => {
                let mut lines: Vec<usize> = cmd.get("lines").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_f64()).filter(|v| *v >= 1.0).map(|v| v as usize).collect()).unwrap_or_default();
                lines.sort_unstable();
                lines.dedup();
                self.dbg.get_or_insert_with(|| Box::new(Dbg::new(nth))).bps = lines;
            }
            "pause" | "step" => {
                let d = self.dbg.get_or_insert_with(|| Box::new(Dbg::new(nth)));
                d.mode = Mode::Next;
                d.asked = if op == "step" { "step" } else { "pause" };
                if d.halted.is_some() {
                    changed = self.dbg_resume(x);
                }
            }
            "cont" => {
                if let Some(d) = self.dbg.as_mut() {
                    d.mode = Mode::Run;
                }
                changed = self.dbg_resume(x);
            }
            "off" => {
                if let Some(d) = self.dbg.as_mut() {
                    d.mode = Mode::Run;
                    d.bps.clear();
                }
                changed = self.dbg_resume(x);
            }
            _ => {}
        }
        // nothing left to watch for: the interpreter runs without the debugger
        if self.dbg.as_ref().is_some_and(|d| !d.needed()) {
            self.dbg = None;
        }
        (self.dbg_state(x), changed)
    }
}
