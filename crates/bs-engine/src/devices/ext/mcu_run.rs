//! `mcu` running a program in the MCU language (mcu_lang.rs, docs/MCU_PERIPHERALS.md).
//!
//! Pins are electrical: push-pull outputs are Norton drives (`rout`, edge time
//! `tr`) from the VDD and GND pins, open-drain lines only pull low, inputs
//! read the pin voltage against 0.3 / 0.7 VDD with hysteresis (a pin between
//! them reads a random bit and, after 1 ms, warns that it floats), internal
//! pull-ups are `r_pull` resistors, every digital pin without one has a
//! 1 GOhm keeper to VDD (so with the 1 GOhm leak a floating pin sits at
//! VDD / 2). The ADC quantizes the pin voltage against the actual VDD, the DAC
//! drives code / (2^bits - 1) of VDD behind `rdac`, PWM edges sit on breakpoints
//! (a new duty applies at the next period, as with a timer's preload).
//! UART, I2C, SPI and CAN move their lines bit by bit at the configured rate:
//! a transfer is a list of timed pin actions; the receivers (UART RX, CAN RX)
//! sample at mid-bit from the start edge (located as an event).
//!
//! The program: each thread (main, every, when) has its own program counter;
//! `wait` and bus transfers park the thread until a breakpoint, so the
//! simulator never blocks. The chip is held in reset during the DC operating
//! point (pins released) and below `vbor`; the program starts when it runs.

use crate::math::CrMath as _;
use std::collections::VecDeque;
use std::sync::Arc;

#[path = "mcu_debug.rs"]
mod debug;

use super::common::Drive;
use super::mcu_lang::{self as lang, Bin, BusKind, Expr, Field, Func, Ins, Item, PinKind, Program, Trig};
use super::models_b::{intern, Base};
use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge};
use crate::devices::msig::reached;
use crate::diag::{codes, eng, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const W_MCU_PIN: &str = "W_MCU_PIN";
pub const W_MCU_BUS: &str = "W_MCU_BUS";

const VIL: f64 = 0.3;
const VIH: f64 = 0.7;
const STEP_BUDGET: usize = 200_000;
const SPIN: u32 = 10_000;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Drv {
    None,
    Push,
    Od,
    Dac,
}

#[derive(Clone, Copy, Debug)]
struct Pwm {
    freq: f64,
    duty: f64,
    pend: Option<f64>,
    start: f64,
    /// dead time before each turn-on when the pin has a complement (0 without one)
    dead: f64,
}

impl Pwm {
    /// (pin, complement) levels at t inside the period that starts at `start`: duty 0 / 1 are steady (no dead time,
    /// as a timer with CCR = 0 or ARR); otherwise the pin is high from start + dead to start + duty T and the
    /// complement from start + duty T + dead to the end of the period.
    fn levels(&self, t: f64) -> (bool, bool) {
        if self.duty <= 0.0 {
            return (false, true);
        }
        if self.duty >= 1.0 {
            return (true, false);
        }
        let per = 1.0 / self.freq;
        let off = self.start + self.duty * per;
        let main = reached(t, self.start + self.dead) && !reached(t, off) && self.dead < self.duty * per;
        let comp = reached(t, off + self.dead) && off + self.dead < self.start + per;
        (main, comp)
    }
}

struct Pin {
    k: usize,
    name: String,
    kind: PinKind,
    drv: Drv,
    d: Drive,
    /// drive level 0..1 (Push: fraction of VDD, Od: 1 = released, Dac: code fraction)
    edge: Edge,
    init: f64,
    /// Schmitt level (inputs, open-drain lines)
    lv: bool,
    /// written value: level 0 / 1, duty, volts
    val: f64,
    pwm: Option<Pwm>,
    /// edges matter (event location)
    track: bool,
    /// floating check (digital inputs without a pull)
    float_chk: bool,
    mid_since: f64,
    /// over-current since (NaN: not over)
    oc_since: f64,
    warned: bool,
    duty_key: &'static str,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum St {
    Idle,
    Ready,
    Sleep(f64),
    Bus,
    Rx(usize, usize),
    Dead,
}

struct Th {
    pc: usize,
    st: St,
    slots: Vec<f64>,
    /// time base: waits count from here (the wake instant, no drift)
    tb: f64,
    pass_t: f64,
    spin: u32,
    next: f64,
}

#[derive(Clone, Copy, Debug)]
enum Act {
    Set(u8, bool),
    Sample(u8),
    I2cAck,
    CheckHigh(u8),
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum XKind {
    Plain,
    I2cWrite,
    I2cRead,
    Spi,
    Can,
}

struct Xfer {
    th: usize,
    t0: f64,
    acts: Vec<(f64, Act)>,
    k: usize,
    samples: Vec<bool>,
    ok: bool,
    kind: XKind,
    into: Option<usize>,
    line: usize,
}

#[derive(Clone, Debug)]
struct Frame {
    id: u32,
    data: Vec<u8>,
}

#[derive(Clone, Debug)]
enum Rx {
    Idle,
    Uart { t0: f64, k: u8, sr: u8 },
    Can { t0: f64, n: usize, bits: Vec<bool>, run: u8, last: bool, need: usize, tail: u8, skip: bool, ok: bool },
    Cool(f64),
}

struct BusRt {
    name: String,
    kind: BusKind,
    rate: f64,
    pins: Vec<usize>,
    xf: Option<Xfer>,
    queue: VecDeque<Xfer>,
    byte: Vec<u8>,
    id: f64,
    ack: f64,
    rxq: VecDeque<Frame>,
    rx: Rx,
    ack_drive: Option<(f64, f64)>,
    /// CAN: RX recessive since (INFINITY while dominant); a node starts a frame or takes a SOF only
    /// after 11 recessive bits (bus integration, as the CAN controller does)
    idle_since: f64,
    warned: Vec<String>,
}

pub struct McuRun {
    id: String,
    prog: Arc<Program>,
    base: Base,
    pins: Vec<Pin>,
    buses: Vec<BusRt>,
    th: Vec<Th>,
    vars: Vec<f64>,
    vdd_nom: f64,
    rout: f64,
    rdac: f64,
    imax: f64,
    vbor: f64,
    idd: f64,
    tick: f64,
    run: bool,
    dc_checked: bool,
    t: f64,
    logs: Vec<String>,
    log_drop: bool,
    /// text of Serial.print calls that no Serial.println has closed yet, and when it was written
    pend: String,
    pend_t: f64,
    diags: Vec<Diag>,
    rng: u64,
    failed: bool,
    /// the program debugger (mcu_debug.rs); None while no breakpoint, pause or step is set
    dbg: Option<Box<debug::Dbg>>,
}

fn bits_of(bytes: &[u8]) -> Vec<bool> {
    bytes.iter().flat_map(|b| (0..8).rev().map(move |i| b >> i & 1 == 1)).collect()
}

fn bytes_of(bits: &[bool]) -> Vec<u8> {
    bits.chunks(8).map(|c| c.iter().fold(0u8, |a, &b| (a << 1) | b as u8)).collect()
}

fn combine(bytes: &[u8]) -> f64 {
    bytes.iter().take(6).fold(0u64, |a, &b| (a << 8) | b as u64) as f64
}

pub(crate) fn crc15(bits: &[bool]) -> u16 {
    let mut crc: u16 = 0;
    for &b in bits {
        let nxt = b ^ ((crc >> 14) & 1 == 1);
        crc = (crc << 1) & 0x7FFF;
        if nxt {
            crc ^= 0x4599;
        }
    }
    crc
}

/// Bits on the wire of a standard data frame (stuffed), and the index of the ACK slot.
pub(crate) fn can_bits(id: u32, data: &[u8]) -> (Vec<bool>, usize) {
    let mut raw = vec![false];
    raw.extend((0..11).rev().map(|i| id >> i & 1 == 1));
    raw.extend([false, false, false]);
    raw.extend((0..4).rev().map(|i| data.len() >> i & 1 == 1));
    raw.extend(bits_of(data));
    let crc = crc15(&raw);
    raw.extend((0..15).rev().map(|i| crc >> i & 1 == 1));
    let mut out = Vec::with_capacity(raw.len() + 30);
    let (mut last, mut run) = (None, 0);
    for b in raw {
        out.push(b);
        if Some(b) == last {
            run += 1;
        } else {
            last = Some(b);
            run = 1;
        }
        if run == 5 {
            out.push(!b);
            last = Some(!b);
            run = 1;
        }
    }
    out.push(true);
    let ack = out.len();
    out.push(true);
    out.push(true);
    out.extend([true; 10]);
    (out, ack)
}

fn fmt_num(v: f64) -> String {
    if v.is_finite() && v == v.round() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else if v.is_finite() {
        let a = v.abs();
        if (1e-3..1e6).contains(&a) {
            let s = format!("{:.4}", v);
            let s = s.trim_end_matches('0').trim_end_matches('.');
            // 4 significant digits
            let digits = if a >= 1000.0 { 0 } else if a >= 100.0 { 1 } else if a >= 10.0 { 2 } else if a >= 1.0 { 3 } else { 4 + (-a.cr_log10()).floor() as usize };
            let s2 = format!("{:.*}", digits.min(9), v);
            let s2 = if s2.contains('.') { s2.trim_end_matches('0').trim_end_matches('.').to_string() } else { s2 };
            if s2.len() <= s.len() {
                s2
            } else {
                s.to_string()
            }
        } else {
            format!("{:.3e}", v)
        }
    } else {
        format!("{v}")
    }
}

/// The chip pin a declaration names: `pin A = PA0 ...` names it, else the declared name (a chip pin, a board name such as
/// D13, or on the generic MCU the pin itself).
fn chip_pin(p: &Part, names: &[String], d: &lang::PinDecl) -> Option<usize> {
    let variant = p.variant.as_deref().unwrap_or("");
    let by_name = |n: &str| names.iter().position(|x| x == n).or_else(|| lang::board_alias(variant, n).and_then(|a| names.iter().position(|x| *x == a)));
    match &d.phys {
        Some(ph) => by_name(ph).or_else(|| if variant.is_empty() || variant == "generic" { by_name(&d.name) } else { None }),
        None => by_name(&d.name),
    }
}

/// Pins of an MCU running a program in the MCU language, by chip pin index: (inputs nothing inside the chip sets, pins
/// the chip drives open drain only). Inputs: a digital input without a pull, an analog input, a receive line (uart and
/// can RX, spi MISO), the i2c lines (also open drain). Empty for a program that does not compile.
pub fn pin_roles(p: &Part, names: &[String]) -> (Vec<usize>, Vec<usize>) {
    let Ok(prog) = lang::compile(p.str("code").unwrap_or("")) else { return (Vec::new(), Vec::new()) };
    let (mut ins, mut od) = (Vec::new(), Vec::new());
    for d in &prog.pins {
        let Some(k) = chip_pin(p, names, d) else { continue };
        let (i, o) = match d.kind {
            PinKind::In { pull } => (pull == 0, false),
            PinKind::Analog { .. } => (true, false),
            PinKind::Out { od, .. } => (false, od),
            PinKind::Bus { bus, line } => match (prog.buses.get(bus).map(|b| b.kind), line) {
                (Some(BusKind::I2c), _) => (true, true),
                (Some(BusKind::Uart) | Some(BusKind::Can), l) => (l != 0, false),
                (Some(BusKind::Spi), 2) => (true, false),
                _ => (false, false),
            },
            _ => (false, false),
        };
        if i && !ins.contains(&k) {
            ins.push(k);
        }
        if o && !od.contains(&k) {
            od.push(k);
        }
    }
    (ins, od)
}

impl McuRun {
    pub fn build(p: &Part, names: Vec<String>) -> Result<Box<dyn Device>, Diag> {
        let code = p.str("code").unwrap_or("");
        let prog = lang::compile(code).map_err(|e| {
            Diag::error(codes::E_SCRIPT, lang::format_err(&p.id, &e), format!("Fix line {} of the program of {}.", e.line, p.id)).with_parts([p.id.clone()])
        })?;
        let mut base = Base::new(p, &names);
        let (Some(vdd), Some(gnd)) = (base.vdd, base.gnd) else {
            return Err(Diag::error(codes::E_PARAM, format!("{} (mcu) has no VDD / GND pin for its program.", p.id), format!("Give {} supply pins named VDD and GND.", p.id)).with_parts([p.id.clone()]));
        };
        let rout = p.num("rout", 25.0).max(1e-3);
        let tr = p.num("tr", 10e-9).max(1e-12);
        let rp = p.num("r_pull", 40e3).max(1.0);
        let mut pins = Vec::new();
        for d in &prog.pins {
            let Some(k) = chip_pin(p, &names, d) else {
                let wanted = d.phys.as_deref().unwrap_or(&d.name);
                return Err(Diag::error(
                    codes::E_SCRIPT,
                    format!("{} line {} col 1: {} is not a pin of this chip ({}).{}", p.id, d.line, wanted, names.iter().filter(|n| !super::models_b::is_supply(n) && !super::models_b::is_ground(n)).take(6).cloned().collect::<Vec<_>>().join(", "), lang::did_you_mean(wanted, &names.iter().map(|x| x.as_str()).collect::<Vec<_>>())),
                    format!("Use the generic MCU, or a pin name of {}.", p.id),
                )
                .with_parts([p.id.clone()]));
            };
            if k == vdd || k == gnd {
                return Err(Diag::error(codes::E_SCRIPT, format!("{} line {} col 1: {} is a supply pin.", p.id, d.line, d.name), format!("Declare I/O pins only in {}.", p.id)).with_parts([p.id.clone()]));
            }
            let line_kind = |bus: usize, line: u8| (prog.buses[bus].kind, line);
            let (drv, init, track, float_chk, pull) = match d.kind {
                PinKind::Out { od, high } => (if od { Drv::Od } else { Drv::Push }, high as u8 as f64, od, false, 0),
                PinKind::In { pull } => (Drv::None, 0.0, true, pull == 0, pull),
                PinKind::Analog { .. } => (Drv::None, 0.0, false, false, 2),
                PinKind::Dac { .. } => (Drv::Dac, 0.0, false, false, 2),
                PinKind::Pwm { .. } | PinKind::Comp { .. } => (Drv::Push, 0.0, false, false, 0),
                PinKind::Bus { bus, line } => match line_kind(bus, line) {
                    (BusKind::Uart, 0) | (BusKind::Can, 0) => (Drv::Push, 1.0, false, false, 0),
                    (BusKind::Uart, _) | (BusKind::Can, _) => (Drv::None, 0.0, true, true, 0),
                    (BusKind::I2c, _) => (Drv::Od, 1.0, true, false, 0),
                    (BusKind::Spi, 2) => (Drv::None, 0.0, false, false, 0),
                    (BusKind::Spi, 3) => (Drv::Push, 1.0, false, false, 0),
                    (BusKind::Spi, _) => (Drv::Push, 0.0, false, false, 0),
                },
            };
            match pull {
                1 => base.pull(k, vdd, rp),
                -1 => base.pull(k, gnd, rp),
                0 => base.pull(k, vdd, 1e9),
                _ => {}
            }
            let dead = prog.pins.iter().find_map(|q| match q.kind {
                PinKind::Comp { of, dead } if prog.pins[of].name == d.name => Some(dead),
                _ => None,
            });
            let pwm = if let PinKind::Pwm { freq } = d.kind { Some(Pwm { freq, duty: 0.0, pend: None, start: 0.0, dead: dead.unwrap_or(0.0) }) } else { None };
            pins.push(Pin {
                k,
                name: d.name.clone(),
                kind: d.kind,
                drv,
                d: Drive::new(p.nets[k], p.nets[vdd], p.nets[gnd]),
                edge: Edge::new(init, tr),
                init,
                lv: init > 0.5,
                val: init,
                pwm,
                track,
                float_chk,
                mid_since: f64::NAN,
                oc_since: f64::NAN,
                warned: false,
                duty_key: if pwm.is_some() { intern(&format!("{}_duty", d.name)) } else { "" },
            });
        }
        let buses = prog
            .buses
            .iter()
            .map(|b| BusRt {
                name: b.name.clone(),
                kind: b.kind,
                rate: b.rate,
                pins: b.pins.clone(),
                xf: None,
                queue: VecDeque::new(),
                byte: Vec::new(),
                id: 0.0,
                ack: 0.0,
                rxq: VecDeque::new(),
                rx: Rx::Idle,
                ack_drive: None,
                idle_since: f64::INFINITY,
                warned: Vec::new(),
            })
            .collect();
        let th = prog.threads.iter().map(|_| Th { pc: 0, st: St::Idle, slots: vec![0.0; prog.nslots], tb: 0.0, pass_t: 0.0, spin: 0, next: f64::INFINITY }).collect();
        let nvars = prog.vars.len();
        let seed = p.id.bytes().fold(0x9E37_79B9_7F4A_7C15u64, |a, b| a.rotate_left(5) ^ b as u64);
        Ok(Box::new(McuRun {
            id: p.id.clone(),
            prog: Arc::new(prog),
            base,
            pins,
            buses,
            th,
            vars: vec![0.0; nvars],
            vdd_nom: p.num("vdd", 3.3).max(0.1),
            rout,
            rdac: p.num("rdac", 100.0).max(1e-3),
            imax: p.num("imax", 25e-3).max(1e-6),
            vbor: p.num("vbor", 1.8),
            idd: p.num("idd", 10e-3),
            tick: p.num("tick", 1e-3).max(1e-7),
            run: false,
            dc_checked: false,
            t: 0.0,
            logs: Vec::new(),
            log_drop: false,
            pend: String::new(),
            pend_t: 0.0,
            diags: Vec::new(),
            rng: seed | 1,
            failed: false,
            dbg: None,
        }))
    }

    fn rand_bit(&mut self) -> bool {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        self.rng & 1 == 1
    }

    fn v(&self, x: &[f64], i: usize) -> f64 {
        self.base.v(x, self.pins[i].k)
    }

    fn warn_once(&mut self, code: &str, key: String, msg: String, fix: String, t: f64) {
        if self.diags.iter().any(|d| d.message == msg) {
            return;
        }
        let _ = key;
        self.diags.push(Diag::warning(code, msg, fix).with_parts([self.id.clone()]).at_time(t));
    }

    fn script_err(&mut self, th: usize, pc: usize, msg: String, t: f64) {
        let line = self.prog.threads[th].lines.get(pc).copied().unwrap_or(1);
        self.diags.push(
            Diag::error(codes::E_SCRIPT, format!("{} line {} col 1: {}", self.id, line, msg), format!("Fix line {} of the program of {}.", line, self.id))
                .with_parts([self.id.clone()])
                .at_time(t),
        );
        self.failed = true;
    }

    // -------------------------------------------------------------- pins

    fn drive(&mut self, i: usize, level: f64, t: f64) {
        let p = &mut self.pins[i];
        if p.edge.target != level {
            p.edge.go(t, level);
        }
    }

    fn set_line(&mut self, bus: usize, line: u8, high: bool, t: f64) {
        let i = self.buses[bus].pins[line as usize];
        self.drive(i, high as u8 as f64, t);
    }

    fn line_high(&self, x: &[f64], bus: usize, line: u8) -> bool {
        let i = self.buses[bus].pins[line as usize];
        self.v(x, i) > VIH * self.base.vdd(x)
    }

    /// Digital read of pin i (random between the thresholds).
    fn read_digital(&mut self, x: &[f64], i: usize) -> f64 {
        let vdd = self.base.vdd(x);
        let v = self.v(x, i);
        if v >= VIH * vdd {
            1.0
        } else if v <= VIL * vdd {
            0.0
        } else {
            self.rand_bit() as u8 as f64
        }
    }

    fn adc(&self, x: &[f64], i: usize) -> (f64, f64) {
        let bits = if let PinKind::Analog { bits } = self.pins[i].kind { bits } else { 12 };
        let vref = self.base.vdd(x).max(1e-9);
        let levels = (2f64.cr_powi(bits as i32) - 1.0).max(1.0);
        let code = (self.v(x, i).clamp(0.0, vref) / vref * levels).round();
        (code * vref / levels, code)
    }

    fn write_pin(&mut self, i: usize, v: f64, t: f64, th: usize, pc: usize) {
        let v = if v.is_finite() { v } else { 0.0 };
        match self.pins[i].kind {
            PinKind::Out { od, .. } => {
                let hi = v != 0.0;
                self.pins[i].val = hi as u8 as f64;
                let _ = od;
                self.drive(i, hi as u8 as f64, t);
            }
            PinKind::Pwm { .. } => {
                let d = v.clamp(0.0, 1.0);
                if v > 1.0 + 1e-9 && v <= 100.0 && !self.pins[i].warned {
                    self.pins[i].warned = true;
                    let n = self.pins[i].name.clone();
                    let line = self.prog.threads[th].lines.get(pc).copied().unwrap_or(1);
                    self.warn_once(codes::E_SCRIPT, n.clone(), format!("{} line {line}: {n} = {} is above 1. A pwm duty is 0 to 1: write {n} = 0.5 or {n} = 50%.", self.id, fmt_num(v)), format!("Scale the duty of {n} to a value from 0 to 1."), t);
                }
                self.pins[i].val = d;
                if let Some(pw) = self.pins[i].pwm.as_mut() {
                    pw.pend = Some(d);
                }
            }
            PinKind::Dac { bits } => {
                let levels = (2f64.cr_powi(bits as i32) - 1.0).max(1.0);
                let code = (v / self.vdd_nom).clamp(0.0, 1.0) * levels;
                let code = code.round();
                self.pins[i].val = code / levels * self.vdd_nom;
                self.drive(i, code / levels, t);
            }
            _ => {}
        }
    }

    fn pwm_tick(&mut self, t: f64) {
        for i in 0..self.pins.len() {
            let Some(mut pw) = self.pins[i].pwm else { continue };
            let per = 1.0 / pw.freq;
            if reached(t, pw.start + per) {
                let n = (((t - pw.start) / per) + 1e-9).floor().max(1.0);
                pw.start += n * per;
                if let Some(d) = pw.pend.take() {
                    pw.duty = d;
                }
            }
            let want = pw.levels(t).0;
            self.pins[i].pwm = Some(pw);
            self.drive(i, want as u8 as f64, t);
        }
        // complementary pins follow their pwm pin's period and duty
        for i in 0..self.pins.len() {
            if let PinKind::Comp { of, .. } = self.pins[i].kind {
                if let Some(pw) = self.pins[of].pwm {
                    let want = pw.levels(t).1;
                    self.drive(i, want as u8 as f64, t);
                }
            }
        }
    }

    // -------------------------------------------------------------- start / reset

    fn start(&mut self, t: f64) {
        for p in self.pins.iter_mut() {
            p.edge = Edge::new(p.init, p.edge.tr);
            p.val = p.init;
            p.mid_since = f64::NAN;
            p.oc_since = f64::NAN;
            if let Some(pw) = p.pwm.as_mut() {
                *pw = Pwm { freq: pw.freq, duty: 0.0, pend: None, start: t, dead: pw.dead };
            }
        }
        for b in self.buses.iter_mut() {
            b.xf = None;
            b.queue.clear();
            b.rxq.clear();
            b.rx = Rx::Idle;
            b.ack_drive = None;
        }
        for v in self.vars.iter_mut() {
            *v = 0.0;
        }
        self.pend.clear();
        let prog = self.prog.clone();
        for (k, th) in self.th.iter_mut().enumerate() {
            th.pc = 0;
            th.spin = 0;
            th.tb = t;
            th.pass_t = t;
            th.slots.iter_mut().for_each(|s| *s = 0.0);
            th.st = St::Idle;
            th.next = f64::INFINITY;
            match prog.threads[k].trig {
                Trig::Main => th.st = St::Ready,
                Trig::Every(p) => th.next = t + p,
                _ => {}
            }
        }
    }

    // -------------------------------------------------------------- expressions

    fn eval(&mut self, e: &Expr, x: &[f64], t: f64) -> f64 {
        match e {
            Expr::Num(v) => *v,
            Expr::Var(k) => self.vars[*k],
            Expr::Time => t,
            Expr::Pin(i) => {
                let i = *i;
                match self.pins[i].kind {
                    PinKind::In { .. } => self.read_digital(x, i),
                    PinKind::Out { od: true, .. } => self.read_digital(x, i),
                    PinKind::Analog { .. } => self.adc(x, i).0,
                    _ => self.pins[i].val,
                }
            }
            Expr::Field(i, is_bus, f, arg) => {
                if *is_bus {
                    let k = match arg {
                        Some(a) => self.eval(a, x, t).max(0.0) as usize,
                        None => 0,
                    };
                    let b = &self.buses[*i];
                    match f {
                        Field::Byte => b.byte.get(k).copied().unwrap_or(0) as f64,
                        Field::Id => b.id,
                        Field::Len => b.byte.len() as f64,
                        Field::Ack => b.ack,
                        Field::Counts => 0.0,
                    }
                } else {
                    self.adc(x, *i).1
                }
            }
            Expr::Neg(a) => -self.eval(a, x, t),
            Expr::Not(a) => (self.eval(a, x, t) == 0.0) as u8 as f64,
            Expr::Bin(op, a, b) => {
                let av = self.eval(a, x, t);
                if *op == Bin::And && av == 0.0 {
                    return 0.0;
                }
                if *op == Bin::Or && av != 0.0 {
                    return 1.0;
                }
                let bv = self.eval(b, x, t);
                let bo = |c: bool| c as u8 as f64;
                let iv = |v: f64| v.round() as i64;
                match op {
                    Bin::Add => av + bv,
                    Bin::Sub => av - bv,
                    Bin::Mul => av * bv,
                    Bin::Div => {
                        if bv == 0.0 {
                            0.0
                        } else {
                            av / bv
                        }
                    }
                    Bin::Rem => {
                        if bv == 0.0 {
                            0.0
                        } else {
                            av % bv
                        }
                    }
                    Bin::Lt => bo(av < bv),
                    Bin::Gt => bo(av > bv),
                    Bin::Le => bo(av <= bv),
                    Bin::Ge => bo(av >= bv),
                    Bin::Eq => bo((av - bv).abs() <= 1e-12 * av.abs().max(bv.abs())),
                    Bin::Ne => bo((av - bv).abs() > 1e-12 * av.abs().max(bv.abs())),
                    Bin::And | Bin::Or => bo(bv != 0.0),
                    Bin::BitAnd => (iv(av) & iv(bv)) as f64,
                    Bin::BitOr => (iv(av) | iv(bv)) as f64,
                    Bin::Shl => (iv(av).wrapping_shl(iv(bv).clamp(0, 63) as u32)) as f64,
                    Bin::Shr => (iv(av).wrapping_shr(iv(bv).clamp(0, 63) as u32)) as f64,
                }
            }
            Expr::Call(f, args) => {
                let mut v = [0.0; 5];
                for (k, a) in args.iter().enumerate().take(5) {
                    v[k] = self.eval(a, x, t);
                }
                match f {
                    Func::Min => v[0].min(v[1]),
                    Func::Max => v[0].max(v[1]),
                    Func::Abs => v[0].abs(),
                    Func::Clamp => v[0].max(v[1]).min(v[2]),
                    Func::Round => v[0].round(),
                    Func::Floor => v[0].floor(),
                    Func::Map => {
                        if v[2] == v[1] {
                            v[3]
                        } else {
                            v[3] + (v[0] - v[1]) * (v[4] - v[3]) / (v[2] - v[1])
                        }
                    }
                }
            }
        }
    }

    fn item_bytes(&mut self, items: &[Item], x: &[f64], t: f64) -> Vec<u8> {
        let mut out = Vec::new();
        for it in items {
            match it {
                Item::Str(s) => out.extend_from_slice(s.as_bytes()),
                Item::Font(s) => lang::font_bytes(s, &mut out),
                Item::Expr(e) => {
                    let v = self.eval(e, x, t);
                    out.push(((if v.is_finite() { v.round() } else { 0.0 }) as i64 & 0xFF) as u8);
                }
            }
        }
        out
    }

    // -------------------------------------------------------------- bus transfers

    fn queue(&mut self, b: usize, mut xf: Xfer, t: f64) {
        if self.buses[b].xf.is_none() {
            xf.t0 = t;
            self.buses[b].xf = Some(xf);
        } else if self.buses[b].queue.len() < 64 {
            self.buses[b].queue.push_back(xf);
        }
    }

    fn i2c_acts(&self, b: usize, addr: u8, data: &[u8], nread: usize) -> Vec<(f64, Act)> {
        const SDA: u8 = 0;
        const SCL: u8 = 1;
        let q = 0.25 / self.buses[b].rate;
        let mut a = Vec::new();
        let mut tc = 0.0;
        a.push((0.0, Act::CheckHigh(SDA)));
        a.push((0.0, Act::CheckHigh(SCL)));
        a.push((q, Act::Set(SDA, false)));
        a.push((3.0 * q, Act::Set(SCL, false)));
        tc += 4.0 * q;
        let bit = |a: &mut Vec<(f64, Act)>, tc: &mut f64, v: bool, mid: Option<Act>| {
            a.push((*tc, Act::Set(SDA, v)));
            a.push((*tc + q, Act::Set(SCL, true)));
            a.push((*tc + 2.0 * q, Act::CheckHigh(SCL)));
            if let Some(m) = mid {
                a.push((*tc + 2.0 * q, m));
            }
            a.push((*tc + 3.0 * q, Act::Set(SCL, false)));
            *tc += 4.0 * q;
        };
        let first = (addr << 1) | (nread > 0) as u8;
        for bb in bits_of(&[first]) {
            bit(&mut a, &mut tc, bb, None);
        }
        bit(&mut a, &mut tc, true, Some(Act::I2cAck));
        if nread == 0 {
            for bb in bits_of(data).chunks(8) {
                for &v in bb {
                    bit(&mut a, &mut tc, v, None);
                }
                bit(&mut a, &mut tc, true, Some(Act::I2cAck));
            }
        } else {
            for k in 0..nread {
                for _ in 0..8 {
                    bit(&mut a, &mut tc, true, Some(Act::Sample(SDA)));
                }
                bit(&mut a, &mut tc, k + 1 == nread, None);
            }
        }
        a.extend(Self::i2c_stop(q, tc));
        a
    }

    fn i2c_stop(q: f64, tc: f64) -> [(f64, Act); 4] {
        [(tc, Act::Set(0, false)), (tc + q, Act::Set(1, true)), (tc + 2.0 * q, Act::Set(0, true)), (tc + 3.0 * q, Act::Done)]
    }

    fn spi_acts(&self, b: usize, data: &[u8]) -> Vec<(f64, Act)> {
        const SCK: u8 = 0;
        const MOSI: u8 = 1;
        const MISO: u8 = 2;
        const CS: u8 = 3;
        let h = 0.5 / self.buses[b].rate;
        let mut a = vec![(0.0, Act::Set(CS, false))];
        let mut tc = h;
        for v in bits_of(data) {
            a.push((tc, Act::Set(SCK, false)));
            a.push((tc, Act::Set(MOSI, v)));
            a.push((tc + h, Act::Set(SCK, true)));
            a.push((tc + h, Act::Sample(MISO)));
            tc += 2.0 * h;
        }
        a.push((tc, Act::Set(SCK, false)));
        a.push((tc + h, Act::Set(CS, true)));
        a.push((tc + h, Act::Set(MOSI, false)));
        a.push((tc + 2.0 * h, Act::Done));
        a
    }

    fn uart_acts(&self, b: usize, data: &[u8]) -> Vec<(f64, Act)> {
        let tb = 1.0 / self.buses[b].rate;
        let mut a = Vec::with_capacity(data.len() * 10 + 1);
        for (n, &byte) in data.iter().enumerate() {
            let t0 = n as f64 * 10.0 * tb;
            a.push((t0, Act::Set(0, false)));
            for i in 0..8 {
                a.push((t0 + (1 + i) as f64 * tb, Act::Set(0, byte >> i & 1 == 1)));
            }
            a.push((t0 + 9.0 * tb, Act::Set(0, true)));
        }
        a.push((data.len() as f64 * 10.0 * tb, Act::Done));
        a
    }

    fn can_acts(&self, b: usize, id: u32, data: &[u8]) -> Vec<(f64, Act)> {
        let tb = 1.0 / self.buses[b].rate;
        let (bits, ack) = can_bits(id, data);
        let mut a = Vec::with_capacity(bits.len() + 2);
        for (k, &v) in bits.iter().enumerate() {
            a.push((k as f64 * tb, Act::Set(0, v)));
            if k == ack {
                a.push(((k as f64 + 0.5) * tb, Act::Sample(1)));
            }
        }
        a.push((bits.len() as f64 * tb, Act::Done));
        a
    }

    /// Execute due bus actions; finished transfers wake their threads.
    fn bus_step(&mut self, x: &[f64], t: f64) {
        for b in 0..self.buses.len() {
            loop {
                if self.buses[b].kind == BusKind::Can && self.buses[b].xf.as_ref().is_some_and(|x| x.k == 0) {
                    // wait for an idle bus (11 recessive bits) and for no frame being received
                    let start = self.can_start(b);
                    if !reached(t, start) || !matches!(self.buses[b].rx, Rx::Idle) {
                        break;
                    }
                    self.buses[b].xf.as_mut().unwrap().t0 = t;
                }
                let Some(xf) = self.buses[b].xf.as_mut() else { break };
                let Some(&(at, act)) = xf.acts.get(xf.k) else {
                    self.finish(b, t);
                    continue;
                };
                if !reached(t, xf.t0 + at) {
                    break;
                }
                xf.k += 1;
                match act {
                    Act::Set(line, v) => self.set_line(b, line, v, t),
                    Act::Sample(line) => {
                        let s = self.line_high(x, b, line);
                        if let Some(xf) = self.buses[b].xf.as_mut() {
                            xf.samples.push(s);
                        }
                    }
                    Act::CheckHigh(line) => {
                        if !self.line_high(x, b, line) {
                            self.line_fail(x, b, line, t);
                        }
                    }
                    Act::I2cAck => {
                        if self.line_high(x, b, 0) {
                            // NACK: stop now
                            let q = 0.25 / self.buses[b].rate;
                            let xf = self.buses[b].xf.as_mut().unwrap();
                            let now = t - xf.t0;
                            let keep = xf.k;
                            xf.acts.truncate(keep);
                            xf.acts.push((now + q, Act::Set(1, false)));
                            xf.acts.extend(Self::i2c_stop(q, now + 2.0 * q));
                            xf.ok = false;
                        }
                    }
                    Act::Done => self.finish(b, t),
                }
            }
        }
    }

    /// A line did not rise when released: missing / weak pull-up (I2C), or held low.
    fn line_fail(&mut self, x: &[f64], b: usize, line: u8, t: f64) {
        let name = self.pins[self.buses[b].pins[line as usize]].name.clone();
        let v = self.v(x, self.buses[b].pins[line as usize]);
        let vdd = self.base.vdd(x);
        let bus = self.buses[b].name.clone();
        let (msg, fix) = if v > VIL * vdd {
            (
                format!("{} bus {bus}: {name} sits at {} when released (a high needs {}): the I2C line has no pull-up resistor, so the transfer fails.", self.id, eng(v, "V"), eng(VIH * vdd, "V")),
                format!("Add a pull-up resistor (2.2 kΩ to 10 kΩ) from {name} to VDD. I2C lines are open-drain."),
            )
        } else {
            (
                format!("{} bus {bus}: {name} stays low ({}) when released: the line is held low (a target holding it, a short to ground, or a pull-up far too weak for the bus capacitance).", self.id, eng(v, "V")),
                format!("Check what pulls {name} low. Use a stronger pull-up (2.2 kΩ to 4.7 kΩ) for a fast bus."),
            )
        };
        if !self.buses[b].warned.contains(&name) {
            self.buses[b].warned.push(name.clone());
            self.diags.push(Diag::warning(W_MCU_BUS, msg, fix).with_parts([self.id.clone()]).at_time(t));
        }
        // abort: release both lines, report failure
        let xf = self.buses[b].xf.as_mut().unwrap();
        let now = t - xf.t0;
        let keep = xf.k;
        xf.acts.truncate(keep);
        xf.acts.push((now, Act::Set(0, true)));
        xf.acts.push((now, Act::Set(1, true)));
        xf.acts.push((now, Act::Done));
        xf.ok = false;
    }

    fn finish(&mut self, b: usize, t: f64) {
        let Some(xf) = self.buses[b].xf.take() else { return };
        let bus = &mut self.buses[b];
        let mut result: Option<f64> = None;
        match xf.kind {
            XKind::Plain => {}
            XKind::I2cWrite => bus.ack = xf.ok as u8 as f64,
            XKind::I2cRead => {
                bus.ack = xf.ok as u8 as f64;
                bus.byte = if xf.ok { bytes_of(&xf.samples) } else { Vec::new() };
                result = Some(if xf.ok { combine(&bus.byte) } else { 0.0 });
            }
            XKind::Spi => {
                bus.byte = bytes_of(&xf.samples);
                result = Some(combine(&bus.byte));
            }
            XKind::Can => bus.ack = xf.samples.first().is_some_and(|s| !*s) as u8 as f64,
        }
        if xf.kind == XKind::I2cWrite && !xf.ok && !bus.warned.iter().any(|w| w == "nack") && bus.warned.is_empty() {
            bus.warned.push("nack".into());
            let msg = format!("{} bus {}: no target answered (NACK) on line {}. {}.ack = 0.", self.id, bus.name, xf.line, bus.name);
            self.diags.push(Diag::warning(W_MCU_BUS, msg, "Check the target address, its supply and its wiring.".to_string()).with_parts([self.id.clone()]).at_time(t));
        }
        if xf.kind == XKind::Can && self.buses[b].ack == 0.0 && !self.buses[b].warned.iter().any(|w| w == "canack") {
            self.buses[b].warned.push("canack".into());
            let msg = format!("{} bus {}: nobody acknowledged the CAN frame sent on line {} ({}.ack = 0).", self.id, self.buses[b].name, xf.line, self.buses[b].name);
            self.diags.push(Diag::warning(W_MCU_BUS, msg, "Connect a second node on the same bus, at the same bit rate, with 120 Ω terminations on CANH-CANL.".to_string()).with_parts([self.id.clone()]).at_time(t));
        }
        if let (Some(v), Some(r)) = (xf.into, result) {
            self.vars[v] = r;
        }
        if xf.th != usize::MAX {
            if let Some(th) = self.th.get_mut(xf.th) {
                if th.st == St::Bus {
                    th.st = St::Ready;
                    th.tb = t;
                    th.spin = 0;
                }
            }
        }
        if let Some(mut n) = self.buses[b].queue.pop_front() {
            n.t0 = t;
            self.buses[b].xf = Some(n);
        }
    }

    // -------------------------------------------------------------- receivers

    /// Earliest start of a pending CAN frame: requested time and 11 recessive bits.
    fn can_start(&self, b: usize) -> f64 {
        let bus = &self.buses[b];
        let req = bus.xf.as_ref().map_or(f64::INFINITY, |x| x.t0);
        req.max(bus.idle_since + 11.0 / bus.rate)
    }

    fn rx_pin(&self, b: usize) -> usize {
        self.buses[b].pins[1]
    }

    /// Start edges (RX fell) for UART / CAN receivers.
    fn rx_edge(&mut self, b: usize, t: f64) {
        let bus = &mut self.buses[b];
        match (bus.kind, &bus.rx) {
            (BusKind::Uart, Rx::Idle) => bus.rx = Rx::Uart { t0: t, k: 0, sr: 0 },
            (BusKind::Can, Rx::Idle) if bus.xf.as_ref().is_none_or(|x| x.k == 0) && t - bus.idle_since >= 10.0 / bus.rate => bus.rx = Rx::Can { t0: t, n: 0, bits: Vec::with_capacity(128), run: 0, last: true, need: usize::MAX, tail: 0, skip: false, ok: false },
            _ => {}
        }
    }

    fn rx_next(&self, b: usize) -> f64 {
        let bus = &self.buses[b];
        let tb = 1.0 / bus.rate;
        match &bus.rx {
            Rx::Idle => f64::INFINITY,
            Rx::Uart { t0, k, .. } => t0 + (1.5 + *k as f64) * tb,
            Rx::Can { t0, n, .. } => t0 + (*n as f64 + 0.5) * tb,
            Rx::Cool(u) => *u,
        }
    }

    fn rx_step(&mut self, t: f64) {
        for b in 0..self.buses.len() {
            if let Some((a, e)) = self.buses[b].ack_drive {
                if reached(t, e) {
                    self.set_line(b, 0, true, t);
                    self.buses[b].ack_drive = None;
                } else if reached(t, a) {
                    self.set_line(b, 0, false, t);
                }
            }
            for _ in 0..4 {
                let due = self.rx_next(b);
                if !reached(t, due) {
                    break;
                }
                let lv = self.pins[self.rx_pin(b)].lv;
                let tb = 1.0 / self.buses[b].rate;
                let has_tx = true;
                let mut deliver: Option<Frame> = None;
                let mut warn: Option<(String, String)> = None;
                let bus = &mut self.buses[b];
                let rx = std::mem::replace(&mut bus.rx, Rx::Idle);
                bus.rx = match rx {
                    Rx::Idle => Rx::Idle,
                    Rx::Cool(_) => Rx::Idle,
                    Rx::Uart { t0, k, sr } => {
                        if k < 8 {
                            Rx::Uart { t0, k: k + 1, sr: sr | ((lv as u8) << k) }
                        } else {
                            if lv {
                                deliver = Some(Frame { id: 0, data: vec![sr] });
                            } else {
                                warn = Some((
                                    format!("{} bus {}: framing error (the stop bit is low): the sender's baud rate differs from {} baud, or RX is not a UART signal.", self.id, bus.name, fmt_num(bus.rate)),
                                    format!("Use the same baud rate on both sides of {}. RX idles high.", bus.name),
                                ));
                            }
                            Rx::Idle
                        }
                    }
                    Rx::Can { t0, n, mut bits, mut run, mut last, mut need, mut tail, mut skip, mut ok } => {
                        let mut next = None;
                        if bits.len() < need {
                            if run == 5 {
                                if lv == last {
                                    next = Some(Rx::Cool(t + 11.0 * tb));
                                } else {
                                    last = lv;
                                    run = 1;
                                }
                            } else {
                                if lv == last {
                                    run += 1;
                                } else {
                                    last = lv;
                                    run = 1;
                                }
                                bits.push(lv);
                                if bits.len() == 19 {
                                    let dlc = bits[15..19].iter().fold(0usize, |a, &v| (a << 1) | v as usize).min(8);
                                    need = 19 + 8 * dlc + 15;
                                }
                                if bits.len() == need {
                                    let crc = bits[need - 15..].iter().fold(0u16, |a, &v| (a << 1) | v as u16);
                                    ok = crc == crc15(&bits[..need - 15]);
                                    skip = run == 5;
                                }
                            }
                        } else if skip {
                            skip = false;
                        } else {
                            tail += 1;
                            if tail == 1 {
                                // CRC delimiter: acknowledge in the next bit
                                if ok {
                                    let id = bits[1..12].iter().fold(0u32, |a, &v| (a << 1) | v as u32);
                                    let dlc = (need - 34) / 8;
                                    deliver = Some(Frame { id, data: bytes_of(&bits[19..19 + 8 * dlc]) });
                                    if has_tx {
                                        bus.ack_drive = Some((t + 0.5 * tb, t + 1.5 * tb));
                                    }
                                }
                            } else {
                                next = Some(Rx::Cool(t + 10.0 * tb));
                            }
                        }
                        next.unwrap_or(Rx::Can { t0, n: n + 1, bits, run, last, need, tail, skip, ok })
                    }
                };
                if let Some(f) = deliver {
                    if bus.rxq.len() < 256 {
                        bus.rxq.push_back(f);
                    }
                }
                if let Some((m, f)) = warn {
                    self.warn_once(W_MCU_BUS, String::new(), m, f, t);
                }
            }
        }
    }

    /// Hand received data to waiting `read` / `when ... gets` threads.
    fn deliver(&mut self, t: f64) {
        let prog = self.prog.clone();
        for k in 0..self.th.len() {
            match (self.th[k].st, prog.threads[k].trig) {
                (St::Rx(b, v), _) => {
                    if let Some(f) = self.buses[b].rxq.pop_front() {
                        self.vars[v] = f.data.first().copied().unwrap_or(0) as f64;
                        self.buses[b].byte = f.data;
                        self.th[k].st = St::Ready;
                        self.th[k].tb = t;
                    }
                }
                (St::Idle, Trig::Gets(b)) => {
                    if let Some(f) = self.buses[b].rxq.pop_front() {
                        self.buses[b].id = f.id as f64;
                        self.buses[b].byte = f.data;
                        self.th[k].st = St::Ready;
                        self.th[k].pc = 0;
                        self.th[k].tb = t;
                    }
                }
                _ => {}
            }
        }
    }

    // -------------------------------------------------------------- interpreter

    fn run_thread(&mut self, k: usize, x: &[f64], t: f64) {
        let prog = self.prog.clone();
        let code = &prog.threads[k].code;
        let mut steps = 0usize;
        loop {
            steps += 1;
            if steps > STEP_BUDGET {
                let pc = self.th[k].pc;
                self.script_err(k, pc, "the program ran 200 000 steps without letting time pass. Put a wait in the loop".into(), t);
                self.th[k].st = St::Dead;
                return;
            }
            let pc = self.th[k].pc;
            let Some(ins) = code.get(pc) else {
                self.th[k].st = St::Idle;
                return;
            };
            if self.dbg.is_some() && self.dbg_check(k, pc, steps == 1, t) {
                return;
            }
            self.th[k].pc = pc + 1;
            match ins {
                Ins::Set(i, e) => {
                    let v = self.eval(e, x, t);
                    self.write_pin(*i, v, t, k, pc);
                }
                Ins::Level(i, op) => {
                    let v = match op {
                        0 => 0.0,
                        1 => 1.0,
                        _ => (self.pins[*i].val == 0.0) as u8 as f64,
                    };
                    self.write_pin(*i, v, t, k, pc);
                }
                Ins::Var(v, e) => {
                    let r = self.eval(e, x, t);
                    self.vars[*v] = r;
                }
                Ins::Wait(e) => {
                    let d = self.eval(e, x, t);
                    if d > 0.0 && d.is_finite() {
                        let th = &mut self.th[k];
                        let until = th.tb + d;
                        if until > t {
                            th.st = St::Sleep(until);
                            th.spin = 0;
                            return;
                        }
                        th.tb = until;
                    }
                }
                Ins::Jmp(to) => self.th[k].pc = *to,
                Ins::Jz(e, to) => {
                    if self.eval(e, x, t) == 0.0 {
                        self.th[k].pc = *to;
                    }
                }
                Ins::RepInit(s, e) => {
                    let n = self.eval(e, x, t);
                    self.th[k].slots[*s] = if n.is_finite() { n.round().max(0.0) } else { 0.0 };
                }
                Ins::RepTest(s, to) => {
                    let th = &mut self.th[k];
                    if th.slots[*s] <= 0.0 {
                        th.pc = *to;
                    } else {
                        th.slots[*s] -= 1.0;
                    }
                }
                Ins::Back(to) => {
                    let tick = self.tick;
                    let th = &mut self.th[k];
                    th.pc = *to;
                    th.spin += 1;
                    if th.spin > SPIN {
                        th.spin = 0;
                        let until = th.tb + tick;
                        th.st = St::Sleep(if until > t { until } else { t + tick });
                        return;
                    }
                }
                Ins::LoopBack(to) => {
                    let tick = self.tick;
                    let th = &mut self.th[k];
                    th.pc = *to;
                    if reached(th.pass_t, th.tb) {
                        // a pass that let no time go by lasts one tick
                        let until = th.tb + tick;
                        let until = if until > t { until } else { t + tick };
                        th.pass_t = until;
                        th.st = St::Sleep(until);
                        th.spin = 0;
                        return;
                    }
                    th.pass_t = th.tb;
                }
                Ins::Print(items, nonl) => {
                    let mut s = String::new();
                    for it in items {
                        if !s.is_empty() {
                            s.push(' ');
                        }
                        match it {
                            Item::Str(v) => s.push_str(v),
                            Item::Font(v) => s.push_str(v),
                            Item::Expr(e) => {
                                let v = self.eval(e, x, t);
                                s.push_str(&fmt_num(v));
                            }
                        }
                    }
                    // an open line from an earlier instant is closed first; one from this instant takes this text on
                    if !self.pend.is_empty() && t > self.pend_t + 1e-12 {
                        let p = std::mem::take(&mut self.pend);
                        if self.logs.len() < 2000 {
                            self.logs.push(p);
                        }
                    }
                    if *nonl {
                        self.pend.push_str(&s);
                        self.pend_t = t;
                        continue;
                    }
                    let s = if self.pend.is_empty() {
                        s
                    } else {
                        let mut line = std::mem::take(&mut self.pend);
                        line.push_str(&s);
                        line
                    };
                    if self.logs.len() < 2000 {
                        self.logs.push(s);
                    } else if !self.log_drop {
                        self.log_drop = true;
                        self.logs.push("printing faster than the Console shows. Some lines were dropped".to_string());
                    }
                }
                Ins::Send(b, items, into) => {
                    let b = *b;
                    let line = prog.threads[k].lines[pc];
                    let kind = self.buses[b].kind;
                    let bytes;
                    let (acts, xk) = match kind {
                        BusKind::Uart => {
                            bytes = self.item_bytes(items, x, t);
                            (self.uart_acts(b, &bytes), XKind::Plain)
                        }
                        BusKind::Spi => {
                            bytes = self.item_bytes(items, x, t);
                            (self.spi_acts(b, &bytes), XKind::Spi)
                        }
                        BusKind::I2c => {
                            let Item::Expr(a) = &items[0] else { unreachable!() };
                            let addr = self.eval(a, x, t).round() as i64;
                            if !(0..=127).contains(&addr) {
                                self.script_err(k, pc, format!("I2C address {addr} is not 7-bit (0 to 0x7F). Write the 7-bit address, e.g. 0x3C, not 0x78"), t);
                                self.th[k].st = St::Dead;
                                return;
                            }
                            bytes = self.item_bytes(&items[1..], x, t);
                            (self.i2c_acts(b, addr as u8, &bytes, 0), XKind::I2cWrite)
                        }
                        BusKind::Can => {
                            let Item::Expr(a) = &items[0] else { unreachable!() };
                            let id = self.eval(a, x, t).round() as i64;
                            bytes = self.item_bytes(&items[1..], x, t);
                            if !(0..=0x7FF).contains(&id) || bytes.len() > 8 {
                                let m = if bytes.len() > 8 { format!("a CAN frame carries at most 8 data bytes, this one has {}", bytes.len()) } else { format!("CAN id {id} is not an 11-bit id (0 to 0x7FF)") };
                                self.script_err(k, pc, m, t);
                                self.th[k].st = St::Dead;
                                return;
                            }
                            (self.can_acts(b, id as u32, &bytes), XKind::Can)
                        }
                    };
                    let xf = Xfer { th: k, t0: t, acts, k: 0, samples: Vec::new(), ok: true, kind: xk, into: *into, line };
                    self.queue(b, xf, t);
                    self.th[k].st = St::Bus;
                    self.bus_step(x, t);
                    if self.th[k].st == St::Bus {
                        return;
                    }
                }
                Ins::Read(b, addr, n, v) => {
                    let b = *b;
                    let line = prog.threads[k].lines[pc];
                    match self.buses[b].kind {
                        BusKind::Uart => {
                            if let Some(f) = self.buses[b].rxq.pop_front() {
                                self.vars[*v] = f.data.first().copied().unwrap_or(0) as f64;
                                self.buses[b].byte = f.data;
                            } else {
                                self.th[k].st = St::Rx(b, *v);
                                return;
                            }
                        }
                        kind => {
                            let cnt = n.as_ref().map_or(1.0, |e| self.eval(e, x, t)).round();
                            if !(1.0..=32.0).contains(&cnt) {
                                self.script_err(k, pc, format!("read takes 1 to 32 bytes, not {}", fmt_num(cnt)), t);
                                self.th[k].st = St::Dead;
                                return;
                            }
                            let (acts, xk) = if kind == BusKind::I2c {
                                let a = addr.as_ref().map_or(0.0, |e| self.eval(e, x, t)).round() as i64;
                                if !(0..=127).contains(&a) {
                                    self.script_err(k, pc, format!("I2C address {a} is not 7-bit (0 to 0x7F)"), t);
                                    self.th[k].st = St::Dead;
                                    return;
                                }
                                (self.i2c_acts(b, a as u8, &[], cnt as usize), XKind::I2cRead)
                            } else {
                                (self.spi_acts(b, &vec![0u8; cnt as usize]), XKind::Spi)
                            };
                            let xf = Xfer { th: k, t0: t, acts, k: 0, samples: Vec::new(), ok: true, kind: xk, into: Some(*v), line };
                            self.queue(b, xf, t);
                            self.th[k].st = St::Bus;
                            self.bus_step(x, t);
                            if self.th[k].st == St::Bus {
                                return;
                            }
                        }
                    }
                }
                Ins::End => {
                    let th = &mut self.th[k];
                    th.st = St::Idle;
                    th.pc = 0;
                    return;
                }
            }
        }
    }

    /// Run the ready threads until none is left at this instant (a program at a debugger stop leaves the rest).
    fn run_ready(&mut self, x: &[f64], t: f64) {
        for _round in 0..64 {
            let mut any = false;
            // every / when blocks first (like interrupts), then the main program
            let n = self.th.len();
            for k in (1..n).chain(0..1) {
                if self.th[k].st == St::Ready && !self.failed {
                    any = true;
                    self.run_thread(k, x, t);
                    if self.dbg.is_some() && self.is_halted() {
                        return;
                    }
                }
            }
            self.bus_step(x, t);
            self.deliver(t);
            if !any {
                break;
            }
        }
    }

    fn checks(&mut self, x: &[f64], t: f64) {
        let vdd = self.base.vdd(x);
        for i in 0..self.pins.len() {
            let v = self.v(x, i);
            let (float_chk, warned, mid_since, kind) = (self.pins[i].float_chk, self.pins[i].warned, self.pins[i].mid_since, self.pins[i].kind);
            if float_chk && !warned {
                let mid = v > VIL * vdd && v < VIH * vdd;
                if !mid {
                    self.pins[i].mid_since = f64::NAN;
                } else if mid_since.is_nan() {
                    self.pins[i].mid_since = t;
                } else if t - mid_since >= 1e-3 {
                    self.pins[i].warned = true;
                    let n = self.pins[i].name.clone();
                    let hint = if matches!(kind, PinKind::In { .. }) { format!("write pin {n} in pullup (or pulldown), or add a 10 kΩ resistor to VDD or GND") } else { format!("connect {n} to the other side's TX (a UART line idles high)") };
                    let m = format!("{} pin {n} floats: it sits at {}, between the logic levels {} and {}, so it reads random values.", self.id, eng(v, "V"), eng(VIL * vdd, "V"), eng(VIH * vdd, "V"));
                    self.diags.push(Diag::warning(W_MCU_PIN, m, format!("Give {n} a defined level: {hint}.")).with_parts([self.id.clone()]).at_time(t));
                }
            }
            let p = &self.pins[i];
            if p.drv != Drv::None && !p.edge.moving(t) && !p.warned {
                let (g, w) = self.drive_gw(i, t);
                if g > 0.0 {
                    let i_in = p.d.currents(x, g, w, 0.0).0;
                    // over the rating for 10 us (a capacitive load's charging spike is fine)
                    let over = i_in.abs() > self.imax;
                    if !over {
                        self.pins[i].oc_since = f64::NAN;
                    } else if self.pins[i].oc_since.is_nan() {
                        self.pins[i].oc_since = t;
                    }
                    if over && t - self.pins[i].oc_since >= 10e-6 {
                        self.pins[i].warned = true;
                        let n = self.pins[i].name.clone();
                        let high = w > 0.5;
                        let short = (high && v < VIL * vdd) || (!high && v > VIH * vdd);
                        let m = if short {
                            format!("{} pin {n} drives {} but sits at {} ({} through the pin): it is shorted to {} or fights another output.", self.id, if high { "high" } else { "low" }, eng(v, "V"), eng(i_in.abs(), "A"), if high { "ground" } else { "a supply" })
                        } else {
                            format!("{} pin {n} {} {} (an MCU pin is rated about {}).", self.id, if i_in < 0.0 { "sources" } else { "sinks" }, eng(i_in.abs(), "A"), eng(self.imax, "A"))
                        };
                        self.diags.push(Diag::warning(W_MCU_PIN, m, format!("Add a series resistor on {n} or drive the load through a transistor. Never tie two outputs together.")).with_parts([self.id.clone()]).at_time(t));
                    }
                }
            }
        }
    }

    fn drive_gw(&self, i: usize, t: f64) -> (f64, f64) {
        if !self.run {
            return (0.0, 0.0);
        }
        let p = &self.pins[i];
        let s = p.edge.value(t);
        match p.drv {
            Drv::Push => (1.0 / self.rout, s),
            Drv::Od => (((1.0 - s) / self.rout).max(0.0), 0.0),
            Drv::Dac => (1.0 / self.rdac, s),
            Drv::None => (0.0, 0.0),
        }
    }

    fn schmitt(&self, x: &[f64], i: usize) -> bool {
        let vdd = self.base.vdd(x);
        let v = self.v(x, i);
        if self.pins[i].lv {
            v >= VIL * vdd
        } else {
            v > VIH * vdd
        }
    }

    fn dc_check(&mut self, x: &[f64]) {
        let vdd = self.base.vdd(x);
        for b in 0..self.buses.len() {
            if self.buses[b].kind != BusKind::Spi {
                continue;
            }
            let i = self.buses[b].pins[3];
            let v = self.v(x, i);
            if v > VIL * vdd && v < VIH * vdd {
                let n = self.pins[i].name.clone();
                let m = format!("{} bus {}: chip select {n} floats ({}) while the MCU is in reset: the SPI target may be selected at power-up.", self.id, self.buses[b].name, eng(v, "V"));
                self.diags.push(Diag::warning(W_MCU_BUS, m, format!("Pull {n} up to VDD with a 10 kΩ resistor to keep the target deselected.")).with_parts([self.id.clone()]).at_time(0.0));
            }
        }
    }
}

impl Device for McuRun {
    fn setup(&mut self, s: &mut Setup) {
        self.base.setup(s);
        for p in self.pins.iter_mut().filter(|p| p.drv != Drv::None) {
            p.d.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.base.load(cx, self.idd);
        if !self.run {
            return;
        }
        for i in 0..self.pins.len() {
            let (g, w) = self.drive_gw(i, cx.t);
            if g > 0.0 {
                self.pins[i].d.load(cx, g, w, 0.0);
            }
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.base.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        let up = self.base.vdd(a.x) > self.vbor;
        if up != self.run {
            return true;
        }
        self.run && self.pins.iter().enumerate().any(|(i, p)| p.track && self.schmitt(a.x, i) != p.lv)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t = t;
        let x = a.x;
        if a.dc {
            if !self.dc_checked {
                self.dc_checked = true;
                self.dc_check(x);
            }
            return false;
        }
        if self.dbg.is_some() {
            self.dbg_release();
        }
        let up = self.base.vdd(x) > self.vbor;
        if !up {
            let was = self.run;
            self.run = false;
            return was;
        }
        let mut changed = false;
        if !self.run {
            self.run = true;
            changed = true;
            self.start(a.t_prev.min(t));
            for i in 0..self.pins.len() {
                self.pins[i].lv = self.schmitt(x, i);
            }
            for b in 0..self.buses.len() {
                if self.buses[b].kind == BusKind::Can {
                    let lv = self.pins[self.rx_pin(b)].lv;
                    self.buses[b].idle_since = if lv { t } else { f64::INFINITY };
                }
            }
        }
        if self.failed {
            return changed;
        }
        // inputs: edges
        let prog = self.prog.clone();
        for i in 0..self.pins.len() {
            if !self.pins[i].track {
                continue;
            }
            let lv = self.schmitt(x, i);
            if lv == self.pins[i].lv {
                continue;
            }
            self.pins[i].lv = lv;
            if let PinKind::Bus { bus, line: 1 } = self.pins[i].kind {
                if !lv && matches!(self.buses[bus].kind, BusKind::Uart | BusKind::Can) {
                    self.rx_edge(bus, t);
                }
                if self.buses[bus].kind == BusKind::Can {
                    self.buses[bus].idle_since = if lv { t } else { f64::INFINITY };
                }
            }
            for (k, td) in prog.threads.iter().enumerate() {
                let hit = match td.trig {
                    Trig::Rise(p) => p == i && lv,
                    Trig::Fall(p) => p == i && !lv,
                    Trig::Change(p) => p == i,
                    _ => false,
                };
                if hit && self.th[k].st == St::Idle {
                    self.th[k].st = St::Ready;
                    self.th[k].pc = 0;
                    self.th[k].tb = t;
                }
            }
        }
        // a line only a bus peripheral reads (SPI MISO) is sampled by its transfer and raises no events, but its
        // logic-analyzer channel is the level the pin sees: follow it on every accepted step (it stayed at its power-up
        // value, so a decoder on U1.MISO read zeros while the net toggled)
        for i in 0..self.pins.len() {
            if !self.pins[i].track && matches!(self.pins[i].drv, Drv::None) && !matches!(self.pins[i].kind, PinKind::Analog { .. }) {
                self.pins[i].lv = self.schmitt(x, i);
            }
        }
        let before: Vec<f64> = self.pins.iter().map(|p| p.edge.target).collect();
        self.rx_step(t);
        self.pwm_tick(t);
        self.bus_step(x, t);
        for k in 0..self.th.len() {
            match self.th[k].st {
                St::Sleep(u) if reached(t, u) => {
                    self.th[k].st = St::Ready;
                    self.th[k].tb = u;
                }
                _ => {}
            }
            if let Trig::Every(per) = prog.threads[k].trig {
                if reached(t, self.th[k].next) {
                    let due = self.th[k].next;
                    let n = (((t - due) / per) + 1e-9).floor().max(0.0) + 1.0;
                    self.th[k].next = due + n * per;
                    if self.th[k].st == St::Idle {
                        self.th[k].st = St::Ready;
                        self.th[k].pc = 0;
                        self.th[k].tb = due;
                    }
                }
            }
        }
        self.deliver(t);
        self.run_ready(x, t);
        self.pwm_tick(t);
        self.checks(x, t);
        changed | self.pins.iter().zip(before).any(|(p, b)| p.edge.target != b)
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        if !self.run {
            return f64::INFINITY;
        }
        let mut b = f64::INFINITY;
        let mut take = |v: f64| {
            if v > t && v < b && !reached(t, v) {
                b = v;
            }
        };
        for th in &self.th {
            if let St::Sleep(u) = th.st {
                take(u);
            }
            take(th.next);
        }
        for p in &self.pins {
            take(p.edge.next_breakpoint(t));
            if let Some(pw) = p.pwm {
                let per = 1.0 / pw.freq;
                if pw.pend.is_some() || (pw.duty > 0.0 && pw.duty < 1.0) {
                    let k = ((t - pw.start) / per + 1e-9).floor().max(0.0);
                    let s = pw.start + k * per;
                    take(s + pw.duty * per);
                    take(s + per);
                    take(s + per + pw.duty * per);
                    if pw.dead > 0.0 {
                        take(s + pw.dead);
                        take(s + pw.duty * per + pw.dead);
                        take(s + per + pw.dead);
                        take(s + per + pw.duty * per + pw.dead);
                    }
                }
            }
        }
        for (k, bus) in self.buses.iter().enumerate() {
            if let Some(xf) = &bus.xf {
                if bus.kind == BusKind::Can && xf.k == 0 {
                    take(self.can_start(k));
                } else if let Some(&(at, _)) = xf.acts.get(xf.k) {
                    take(xf.t0 + at);
                }
            }
            take(self.rx_next(k));
            if let Some((a, e)) = bus.ack_drive {
                take(a);
                take(e);
            }
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        self.base.pin_currents(x, self.idd, out);
        let (s, g) = (self.base.vdd.unwrap_or(0), self.base.gnd.unwrap_or(0));
        for i in 0..self.pins.len() {
            let (gg, w) = self.drive_gw(i, self.t);
            if gg > 0.0 {
                let (ii, ih, il) = self.pins[i].d.currents(x, gg, w, 0.0);
                out[self.pins[i].k] += ii;
                out[s] += ih;
                out[g] += il;
            }
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("idd", self.base.isup(x, self.idd)));
        out.push(("vdd", self.base.vdd(x)));
        out.push(("run", self.run as u8 as f64));
        for p in &self.pins {
            if let Some(pw) = p.pwm {
                out.push((p.duty_key, if self.run { pw.duty } else { 0.0 }));
            }
        }
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        for p in &self.pins {
            if matches!(p.kind, PinKind::Analog { .. } | PinKind::Dac { .. }) {
                continue;
            }
            let v = match p.drv {
                Drv::Push if self.run => p.edge.target > 0.5,
                Drv::Od if self.run && p.edge.target < 0.5 => false,
                _ => p.lv,
            };
            out.push(DigitalValue::bit(&p.name, v));
        }
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn take_log(&mut self) -> Vec<String> {
        std::mem::take(&mut self.logs)
    }
    fn debug(&mut self, cmd: &serde_json::Value, x: &[f64]) -> Option<(serde_json::Value, bool)> {
        Some(self.dbg_command(cmd, x))
    }
    fn debug_halted(&self) -> bool {
        self.is_halted()
    }
}
