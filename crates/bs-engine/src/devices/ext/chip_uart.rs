//! `chip:usb_uart` (CH340C / CP2102-class USB-to-UART bridge, DEVICES_EXT B9).
//!
//! The UART side is real: TXD idles high and sends 8N1 frames at `baud`
//! (push-pull from VCC, 50 Ohm, 20 ns edges); RXD (internal 50 k pull-up,
//! thresholds 0.3 / 0.4 VCC) is sampled at the middle of every bit after a
//! start edge, and the bytes received go to the Console as text lines (a line
//! ends at LF, CR is dropped; a partial line is shown after 5 idle byte
//! times or at 120 characters; other control bytes show as \xNN).
//!
//! The USB side is the Console: `send` text (escapes \n \r \t \\ \xNN) goes
//! out on TXD once the bridge is powered and `send_at` has passed, again
//! whenever `send` changes while running; text typed in the Console input for
//! this part (`Live::send_text`) is sent with the `eol` ending.
//!
//! DTR# / RTS# are outputs, high while not asserted (`dtr` / `rts` = 1 drives
//! the pin low, as a terminal opening the port does: DTR through 100 nF resets
//! an Arduino). CTS# / DSR# / RI# / DCD# are inputs with 50 k pull-ups; with
//! `flow` = 1 TXD waits while CTS# is high. V3 is the internal 3.3 V regulator
//! output while VCC is above it (5 V operation: decouple it to GND); tie it to
//! VCC at 3.3 V. Below 2.5 V VCC nothing is sent or received.

use super::common::Drive;
use super::models_b::Base;
use crate::circuit::Part;
use crate::device::{Device, Edge, FdBlock};
use crate::devices::msig::reached;
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use std::collections::VecDeque;

pub const W_UART: &str = "W_UART";

/// Most bytes waiting to be sent (older ones are kept, newer dropped with a warning).
const QMAX: usize = 4096;

/// Decode the `send` escapes: \n \r \t \0 \\ \xNN.
pub fn unescape(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut k = 0;
    while k < b.len() {
        if b[k] == b'\\' && k + 1 < b.len() {
            let c = b[k + 1];
            let r = match c {
                b'n' => Some(b'\n'),
                b'r' => Some(b'\r'),
                b't' => Some(b'\t'),
                b'0' => Some(0),
                b'\\' => Some(b'\\'),
                b'x' if k + 3 < b.len() => {
                    let h = std::str::from_utf8(&b[k + 2..k + 4]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                    if let Some(v) = h {
                        out.push(v);
                        k += 4;
                        continue;
                    }
                    None
                }
                _ => None,
            };
            if let Some(v) = r {
                out.push(v);
                k += 2;
                continue;
            }
        }
        out.push(b[k]);
        k += 1;
    }
    out
}

fn eol_bytes(e: &str) -> &'static [u8] {
    match e {
        "cr" => b"\r",
        "crlf" => b"\r\n",
        "none" => b"",
        _ => b"\n",
    }
}

#[derive(Clone, Default)]
struct St {
    /// bytes waiting for TXD
    queue: VecDeque<u8>,
    /// frame on TXD: start time, byte, next bit index (0 start .. 9 stop, 10 done)
    tx: Option<(f64, u8, u8)>,
    /// earliest start of the next frame
    tx_free: f64,
    /// receiver: start edge time, bits taken, shift register
    rx: Option<(f64, u8, u8)>,
    line: Vec<u8>,
    line_t: f64,
    /// `send` text already queued (so a rebuild does not send it twice)
    sent: Option<String>,
    n_rx: u64,
    n_tx: u64,
    warned_frame: bool,
    warned_q: bool,
}

pub struct UsbUart {
    id: String,
    base: Base,
    idd: f64,
    /// part pin indices
    txd: usize,
    dtr: usize,
    rts: usize,
    rxd: usize,
    cts: usize,
    v3: usize,
    vcc: usize,
    gnd: usize,
    drv: [Drive; 3],
    edge: [Edge; 3],
    reg: FdBlock,
    nets: Vec<usize>,
    baud: f64,
    send: String,
    send_at: f64,
    eol: String,
    flow: bool,
    dtr_on: bool,
    rts_on: bool,
    /// levels of RXD, CTS#
    lv: [bool; 2],
    powered: bool,
    t: f64,
    st: St,
    logs: Vec<String>,
    diags: Vec<Diag>,
}

impl UsbUart {
    pub fn build(p: &Part, names: Vec<String>) -> Result<Box<dyn Device>, Diag> {
        let idx = |n: &str| names.iter().position(|x| x.eq_ignore_ascii_case(n));
        let need = |n: &str| idx(n).unwrap_or(0);
        // V3 is the regulator output, not a supply the chip draws from (Base would pick it as VDD)
        let bnames: Vec<String> = names.iter().map(|n| if n == "V3" { "V3OUT".to_string() } else { n.clone() }).collect();
        let mut base = Base::new(p, &bnames);
        let (vcc, gnd) = (base.vdd.unwrap_or(0), base.gnd.unwrap_or(0));
        // internal 50 k pull-ups on the inputs
        for n in ["RXD", "CTS", "DSR", "RI", "DCD"] {
            if let Some(k) = idx(n) {
                base.pull(k, vcc, 50e3);
            }
        }
        let (txd, dtr, rts) = (need("TXD"), need("DTR"), need("RTS"));
        let mut u = UsbUart {
            id: p.id.clone(),
            base,
            idd: p.num("idd", 1e-3),
            txd,
            dtr,
            rts,
            rxd: need("RXD"),
            cts: need("CTS"),
            v3: need("V3"),
            vcc,
            gnd,
            drv: [Drive::new(p.nets[txd], p.nets[vcc], p.nets[gnd]), Drive::new(p.nets[dtr], p.nets[vcc], p.nets[gnd]), Drive::new(p.nets[rts], p.nets[vcc], p.nets[gnd])],
            edge: [Edge::new(1.0, 20e-9), Edge::new(1.0, 20e-9), Edge::new(1.0, 20e-9)],
            reg: FdBlock::default(),
            nets: p.nets.clone(),
            baud: 115200.0,
            send: String::new(),
            send_at: 1e-3,
            eol: "lf".into(),
            flow: false,
            dtr_on: false,
            rts_on: false,
            lv: [true, true],
            powered: false,
            t: 0.0,
            st: St { line_t: 0.0, ..St::default() },
            logs: Vec::new(),
            diags: Vec::new(),
        };
        u.read(p);
        for k in 1..3 {
            let on = if k == 1 { u.dtr_on } else { u.rts_on };
            u.edge[k] = Edge::new(if on { 0.0 } else { 1.0 }, 20e-9);
        }
        Ok(Box::new(u))
    }

    fn read(&mut self, p: &Part) {
        self.baud = p.num("baud", 115200.0).clamp(50.0, 12e6);
        self.send = p.str("send").unwrap_or("").to_string();
        self.send_at = p.num("send_at", 1e-3).max(0.0);
        self.eol = p.str("eol").unwrap_or("lf").to_string();
        self.flow = p.num("flow", 0.0) != 0.0;
        self.dtr_on = p.num("dtr", 0.0) != 0.0;
        self.rts_on = p.num("rts", 0.0) != 0.0;
        self.idd = p.num("idd", 1e-3);
    }

    fn tb(&self) -> f64 {
        1.0 / self.baud
    }

    fn vcc(&self, x: &[f64]) -> f64 {
        self.base.vdd(x)
    }

    fn level(&self, x: &[f64], pin: usize, was: bool) -> bool {
        let vcc = self.vcc(x).max(0.5);
        let v = self.base.v(x, pin);
        if was {
            v >= 0.3 * vcc
        } else {
            v > 0.4 * vcc
        }
    }

    /// Queue bytes for TXD.
    fn enqueue(&mut self, b: &[u8]) {
        for &c in b {
            if self.st.queue.len() >= QMAX {
                if !self.st.warned_q {
                    self.st.warned_q = true;
                    self.diags.push(
                        Diag::warning(W_UART, format!("{}: more than {QMAX} bytes are waiting to be sent. The rest were dropped.", self.id), format!("Send less text at a time, or raise {} baud.", self.id))
                            .with_parts([self.id.clone()])
                            .at_time(self.t),
                    );
                }
                return;
            }
            self.st.queue.push_back(c);
        }
    }

    /// Queue the `send` text when it is new (power-up after send_at, or changed while running).
    fn queue_send(&mut self, t: f64) {
        if self.send.is_empty() || !self.powered || !reached(t, self.send_at) {
            return;
        }
        if self.st.sent.as_deref() == Some(self.send.as_str()) {
            return;
        }
        self.st.sent = Some(self.send.clone());
        let b = unescape(&self.send);
        self.enqueue(&b);
    }

    fn flush_line(&mut self) {
        if self.st.line.is_empty() {
            return;
        }
        let mut s = String::with_capacity(self.st.line.len());
        for &c in &self.st.line {
            if c == b'\t' || (0x20..0x7F).contains(&c) {
                s.push(c as char);
            } else {
                s.push_str(&format!("\\x{c:02X}"));
            }
        }
        self.st.line.clear();
        if self.logs.len() < 2000 {
            self.logs.push(s);
        }
    }

    fn got_byte(&mut self, b: u8, t: f64) {
        self.st.n_rx += 1;
        self.st.line_t = t;
        match b {
            b'\n' => {
                if self.st.line.is_empty() {
                    // an empty line still shows (a terminal prints it)
                    if self.logs.len() < 2000 {
                        self.logs.push(String::new());
                    }
                } else {
                    self.flush_line();
                }
            }
            b'\r' => {}
            _ => {
                self.st.line.push(b);
                if self.st.line.len() >= 120 {
                    self.flush_line();
                }
            }
        }
    }

    /// Time a partial line is shown when nothing more arrives.
    fn line_due(&self) -> f64 {
        if self.st.line.is_empty() {
            f64::INFINITY
        } else {
            self.st.line_t + 50.0 * self.tb()
        }
    }

    fn rx_due(&self) -> f64 {
        match self.st.rx {
            // sample k at the middle of bit k: 0 = start bit, 1..8 data, 9 stop
            Some((t0, k, _)) => t0 + (0.5 + k as f64) * self.tb(),
            None => f64::INFINITY,
        }
    }

    fn tx_due(&self) -> f64 {
        match self.st.tx {
            Some((t0, _, k)) => t0 + k as f64 * self.tb(),
            None if !self.st.queue.is_empty() && self.powered && !(self.flow && self.lv[1]) => self.st.tx_free,
            None => f64::INFINITY,
        }
    }

    /// Run the transmitter up to t; returns true when TXD changed.
    fn tx_step(&mut self, t: f64) -> bool {
        let mut changed = false;
        for _ in 0..24 {
            match self.st.tx {
                None => {
                    if self.st.queue.is_empty() || !self.powered || (self.flow && self.lv[1]) || !reached(t, self.st.tx_free) {
                        break;
                    }
                    let b = self.st.queue.pop_front().unwrap();
                    // back to back after the last stop bit, or now when the line was idle
                    let t0 = if t > self.st.tx_free { t } else { self.st.tx_free };
                    self.st.tx = Some((t0, b, 0));
                }
                Some((t0, b, k)) => {
                    let due = t0 + k as f64 * self.tb();
                    if !reached(t, due) {
                        break;
                    }
                    let v = match k {
                        0 => 0.0,
                        1..=8 => ((b >> (k - 1)) & 1) as f64,
                        _ => 1.0,
                    };
                    if k <= 9 {
                        if v != self.edge[0].target {
                            self.edge[0].go(t, v);
                            changed = true;
                        }
                        self.st.tx = Some((t0, b, k + 1));
                    } else {
                        self.st.tx = None;
                        self.st.tx_free = due;
                        self.st.n_tx += 1;
                    }
                }
            }
        }
        changed
    }

    fn rx_step(&mut self, t: f64) {
        for _ in 0..4 {
            let Some((t0, k, sr)) = self.st.rx else { return };
            if !reached(t, self.rx_due()) {
                return;
            }
            let lv = self.lv[0];
            if k == 0 && lv {
                // a glitch, not a start bit
                self.st.rx = None;
                return;
            }
            if k == 0 {
                self.st.rx = Some((t0, 1, 0));
            } else if k <= 8 {
                self.st.rx = Some((t0, k + 1, sr | ((lv as u8) << (k - 1))));
            } else {
                self.st.rx = None;
                if lv {
                    self.got_byte(sr, t);
                } else if !self.st.warned_frame {
                    self.st.warned_frame = true;
                    self.diags.push(
                        Diag::warning(
                            W_UART,
                            format!("{}: framing error on RXD (the stop bit is low): the sender's baud rate differs from {} baud, or RXD is not a UART signal.", self.id, super::common::fmt(self.baud)),
                            format!("Set {} baud to the sender's rate. RXD idles high.", self.id),
                        )
                        .with_parts([self.id.clone()])
                        .at_time(t),
                    );
                }
            }
        }
    }
}

impl UsbUart {
    /// A falling edge on RXD while idle: a start bit (checked again at half a bit).
    fn start_rx(&mut self, t: f64) {
        if self.st.rx.is_none() && self.powered {
            self.st.rx = Some((t, 0, 0));
        }
    }
}

impl Device for UsbUart {
    fn setup(&mut self, s: &mut Setup) {
        self.base.setup(s);
        for d in self.drv.iter_mut() {
            d.setup(s);
        }
        let n = &self.nets;
        self.reg = FdBlock::new(s, &[n[self.v3], n[self.vcc], n[self.gnd]]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.base.load(cx, self.idd);
        for k in 0..3 {
            let e = self.edge[k].value(cx.t);
            self.drv[k].load(cx, 1.0 / 50.0, e, 0.0);
        }
        // V3: 3.3 V regulator output that only sources (tied to a 3.3 V VCC it carries nothing)
        self.reg.load(cx, v3_reg);
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.base.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && (self.level(a.x, self.rxd, self.lv[0]) != self.lv[0] || (self.flow && self.level(a.x, self.cts, self.lv[1]) != self.lv[1]))
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t = t;
        let x = a.x;
        let rx = self.level(x, self.rxd, self.lv[0]);
        let cts = self.level(x, self.cts, self.lv[1]);
        self.powered = self.vcc(x) >= 2.5;
        if a.dc {
            self.lv = [rx, cts];
            return false;
        }
        let before = self.edge.map(|e| e.target);
        if !self.powered {
            self.st.rx = None;
        }
        if rx != self.lv[0] {
            self.lv[0] = rx;
            if !rx {
                self.start_rx(t);
            }
        }
        self.lv[1] = cts;
        self.rx_step(t);
        if reached(t, self.line_due()) {
            self.flush_line();
        }
        self.queue_send(t);
        self.tx_step(t);
        for (k, on) in [(1, self.dtr_on), (2, self.rts_on)] {
            let v = if on { 0.0 } else { 1.0 };
            if self.edge[k].target != v {
                self.edge[k].go(t, v);
            }
        }
        before != self.edge.map(|e| e.target)
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = f64::INFINITY;
        let mut take = |v: f64| {
            if v > t && v < b && !reached(t, v) {
                b = v;
            }
        };
        for e in &self.edge {
            take(e.next_breakpoint(t));
        }
        take(self.rx_due());
        take(self.tx_due());
        take(self.line_due());
        if !self.send.is_empty() && self.st.sent.as_deref() != Some(self.send.as_str()) {
            take(self.send_at);
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        self.base.pin_currents(x, self.idd, out);
        let pins = [self.txd, self.dtr, self.rts];
        for k in 0..3 {
            let (i, ih, il) = self.drv[k].currents(x, 1.0 / 50.0, self.edge[k].value(self.t), 0.0);
            out[pins[k]] += i;
            out[self.vcc] += ih;
            out[self.gnd] += il;
        }
        let n = &self.nets;
        let mut i = [0.0; 3];
        v3_reg(&[x[n[self.v3]], x[n[self.vcc]], x[n[self.gnd]]], &mut i);
        out[self.v3] += i[0];
        out[self.vcc] += i[1];
        out[self.gnd] += i[2];
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("idd", self.base.isup(x, self.idd)));
        out.push(("vdd", self.vcc(x)));
        out.push(("rx_bytes", self.st.n_rx as f64));
        out.push(("tx_bytes", self.st.n_tx as f64));
        out.push(("tx_queued", self.st.queue.len() as f64 + self.st.tx.is_some() as u8 as f64));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.read(p);
        Ok(true)
    }
    fn text_in(&mut self, s: &str) -> bool {
        let mut b = s.as_bytes().to_vec();
        b.extend_from_slice(eol_bytes(&self.eol));
        self.enqueue(&b);
        true
    }
    fn take_log(&mut self) -> Vec<String> {
        std::mem::take(&mut self.logs)
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn take_state(&mut self) -> Option<Box<dyn std::any::Any>> {
        Some(Box::new(std::mem::take(&mut self.st)))
    }
    fn give_state(&mut self, s: Box<dyn std::any::Any>) {
        if let Ok(st) = s.downcast::<St>() {
            self.st = *st;
        }
    }
}

/// V3 regulator: nodes V3, VCC, GND; sources up to min(VCC, 3.3 V) through 20 Ohm, never sinks.
fn v3_reg(v: &[f64], i: &mut [f64]) {
    let (v3, vcc, vg) = (v[0], v[1], v[2]);
    let target = vg + crate::num::smin(vcc - vg, 3.3, 0.02);
    let src = crate::num::smax(target - v3, 0.0, 1e-3) / 20.0;
    i[0] = -src;
    i[1] = src;
    i[2] = 0.0;
}
