//! Functional `chip` variants talking real buses (DEVICES_EXT.md B "chip"):
//! - `eeprom` (24C02): I2C target at 0x50 | A2 A1 A0, 256 bytes, page write
//!   (8-byte pages wrap), 5 ms write cycle during which it NACKs its address
//!   (ACK polling), sequential read from the address pointer; WP high ignores
//!   writes (the bytes are still acknowledged).
//! - `spi_flash` (W25Q16-like, mode 0): 0x9F JEDEC ID (EF 40 15), 0x03 read,
//!   0x06 / 0x04 write enable / disable, 0x05 status (BUSY, WEL), 0x02 page
//!   program (bits only go 1 -> 0, 256-byte page wrap, 0.7 ms), 0x20 4 kB
//!   sector erase (45 ms); DO is driven only while it outputs.
//! - `rtc` (DS1307 / DS3231 time registers): I2C target at 0x68, registers
//!   0..6 BCD seconds, minutes, hours (24 h), day, date, month, year counting
//!   sim time; bit 7 of the seconds register (CH) halts the clock and is set at
//!   power-up, as on a DS1307: write the seconds to start it; 0x08..0x3F RAM.
//!
//! Inputs use 0.3 / 0.7 VCC thresholds (edges located as events); SDA is
//! open drain (pulls low through 50 Ohm), DO is push-pull from VCC.

use super::common::Drive;
use super::models_b::{intern, Base};
use crate::circuit::Part;
use crate::device::{Device, Edge};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Ph {
    Idle,
    Addr,
    Wr,
    Rd,
    Ign,
}

/// Bit-level I2C target with a register pointer (also used by `chip_reg.rs`).
#[derive(Clone, Debug)]
pub(super) struct I2cT {
    pub(super) addr: u8,
    ph: Ph,
    bit: u8,
    sh: u8,
    out: u8,
    mack: bool,
    pub(super) low: bool,
    first: bool,
    pub(super) scl: bool,
    pub(super) sda: bool,
}

pub(super) enum Ev {
    Start,
    Stop,
    /// a data byte written (first = the first after the address)
    Wrote(u8, bool),
    /// the master wants the next byte
    Read,
}

impl I2cT {
    pub(super) fn new(addr: u8) -> I2cT {
        I2cT { addr, ph: Ph::Idle, bit: 0, sh: 0, out: 0xFF, mack: false, low: false, first: true, scl: true, sda: true }
    }
    /// New levels; `ready` = the device answers its address; `next` gives a read byte.
    pub(super) fn step(&mut self, scl: bool, sda: bool, ready: bool, ev: &mut Vec<Ev>) {
        let (scl0, sda0) = (self.scl, self.sda);
        (self.scl, self.sda) = (scl, sda);
        if scl && scl0 && sda != sda0 {
            self.low = false;
            self.bit = 0;
            self.sh = 0;
            if sda {
                self.ph = Ph::Idle;
                ev.push(Ev::Stop);
            } else {
                self.ph = Ph::Addr;
                ev.push(Ev::Start);
            }
            return;
        }
        if scl && !scl0 {
            match self.ph {
                Ph::Addr | Ph::Wr if self.bit < 8 => self.sh = (self.sh << 1) | sda as u8,
                Ph::Rd if self.bit == 8 => self.mack = !sda,
                _ => {}
            }
            if !matches!(self.ph, Ph::Idle | Ph::Ign) {
                self.bit = (self.bit + 1).min(9);
            }
        } else if !scl && scl0 {
            match self.ph {
                Ph::Addr if self.bit == 8 => {
                    if self.sh >> 1 == self.addr && ready {
                        self.low = true;
                    } else {
                        self.ph = Ph::Ign;
                    }
                }
                Ph::Wr if self.bit == 8 => {
                    self.low = true;
                    ev.push(Ev::Wrote(self.sh, self.first));
                    self.first = false;
                }
                Ph::Addr | Ph::Wr if self.bit == 9 => {
                    self.low = false;
                    if self.ph == Ph::Addr {
                        self.first = true;
                        self.ph = if self.sh & 1 == 1 { Ph::Rd } else { Ph::Wr };
                    }
                    self.bit = 0;
                    self.sh = 0;
                    if self.ph == Ph::Rd {
                        ev.push(Ev::Read);
                    }
                }
                Ph::Rd if self.bit < 8 => self.low = self.out >> (7 - self.bit) & 1 == 0,
                Ph::Rd if self.bit == 8 => self.low = false,
                Ph::Rd => {
                    self.bit = 0;
                    if self.mack {
                        ev.push(Ev::Read);
                    } else {
                        self.low = false;
                        self.ph = Ph::Ign;
                    }
                }
                _ => {}
            }
        }
    }
    /// Load the byte to send and drive its first bit.
    pub(super) fn load(&mut self, b: u8) {
        self.out = b;
        self.low = b >> 7 & 1 == 0;
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Var {
    Eeprom,
    Flash,
    Rtc,
}

pub struct MemChip {
    var: Var,
    base: Base,
    /// input pins (part indices): eeprom / rtc: SCL, SDA, (WP, A0, A1, A2); flash: nCS, CLK, DI
    ins: Vec<usize>,
    lv: Vec<bool>,
    /// output pin: SDA (open drain) or DO (push-pull)
    out: usize,
    drv: Drive,
    edge: Edge,
    driving: bool,
    idd: f64,
    t: f64,
    i2c: I2cT,
    mem: Vec<u8>,
    flash: HashMap<u32, u8>,
    ptr: u32,
    busy_until: f64,
    wrote: bool,
    // flash command state
    cmd: Option<u8>,
    nin: u32,
    arg: u32,
    obit: u8,
    obit_in: u8,
    obyte: u8,
    wel: bool,
    pending: Option<(u8, u32)>,
    prog: Vec<(u32, u8)>,
    // rtc: time registers at `set_at`
    regs: [u8; 7],
    set_at: f64,
    keys: [&'static str; 1],
}

fn bcd(v: u32) -> u8 {
    (((v / 10) << 4) | (v % 10)) as u8
}
fn unbcd(b: u8) -> u32 {
    ((b >> 4) & 0xF) as u32 * 10 + (b & 0xF) as u32
}

impl MemChip {
    pub fn build(p: &Part, names: Vec<String>) -> Result<Box<dyn Device>, Diag> {
        let var = match p.variant.as_deref() {
            Some("eeprom") => Var::Eeprom,
            Some("spi_flash") => Var::Flash,
            _ => Var::Rtc,
        };
        let idx = |n: &str| names.iter().position(|x| x == n).unwrap_or(0);
        let base = Base::new(p, &names);
        let (vcc, gnd) = (base.vdd.unwrap_or(0), base.gnd.unwrap_or(0));
        let (ins, out) = match var {
            Var::Eeprom => (vec![idx("SCL"), idx("SDA"), idx("WP"), idx("A0"), idx("A1"), idx("A2")], idx("SDA")),
            Var::Rtc => (vec![idx("SCL"), idx("SDA")], idx("SDA")),
            Var::Flash => (vec![idx("nCS"), idx("CLK"), idx("DI")], idx("DO")),
        };
        let addr = if var == Var::Rtc { 0x68 } else { 0x50 };
        let n = ins.len();
        Ok(Box::new(MemChip {
            var,
            drv: Drive::new(p.nets[out], p.nets[vcc], p.nets[gnd]),
            base,
            ins,
            lv: vec![true; n],
            out,
            edge: Edge::new(0.0, 20e-9),
            driving: false,
            idd: p.num("idd", 1e-3),
            t: 0.0,
            i2c: I2cT::new(addr),
            mem: vec![0xFF; 256],
            flash: HashMap::new(),
            ptr: 0,
            busy_until: f64::NEG_INFINITY,
            wrote: false,
            cmd: None,
            nin: 0,
            arg: 0,
            obit: 0,
            obit_in: 0,
            obyte: 0,
            wel: false,
            pending: None,
            prog: Vec::new(),
            regs: [0x80, 0, 0, 1, 1, 1, 0],
            set_at: 0.0,
            keys: [intern("busy")],
        }))
    }

    fn level(&self, x: &[f64], k: usize, was: bool) -> bool {
        let vdd = self.base.vdd(x).max(0.5);
        let v = self.base.v(x, self.ins[k]);
        if was {
            v >= 0.3 * vdd
        } else {
            v > 0.7 * vdd
        }
    }

    /// Current RTC registers (seconds counted from `set_at` while CH is clear).
    fn rtc_now(&self, t: f64) -> [u8; 7] {
        let r = self.regs;
        if r[0] & 0x80 != 0 {
            return r;
        }
        let el = (t - self.set_at).max(0.0).floor() as u64;
        let mut s = unbcd(r[0] & 0x7F) as u64 + el;
        let mut m = unbcd(r[1]) as u64 + s / 60;
        s %= 60;
        let mut h = unbcd(r[2] & 0x3F) as u64 + m / 60;
        m %= 60;
        let mut days = h / 24;
        h %= 24;
        let (mut dow, mut date, mut mon, mut yr) = (unbcd(r[3]) as u64, unbcd(r[4]) as u64, unbcd(r[5]) as u64, unbcd(r[6]) as u64);
        while days > 0 {
            days -= 1;
            dow = dow % 7 + 1;
            let dim = match mon {
                2 => {
                    if yr % 4 == 0 {
                        29
                    } else {
                        28
                    }
                }
                4 | 6 | 9 | 11 => 30,
                _ => 31,
            };
            date += 1;
            if date > dim {
                date = 1;
                mon += 1;
                if mon > 12 {
                    mon = 1;
                    yr = (yr + 1) % 100;
                }
            }
        }
        [bcd(s as u32), bcd(m as u32), bcd(h as u32), bcd(dow as u32), bcd(date as u32), bcd(mon as u32), bcd(yr as u32)]
    }

    fn i2c_events(&mut self, ev: Vec<Ev>, t: f64) {
        for e in ev {
            match (self.var, e) {
                (_, Ev::Start) => {}
                (Var::Eeprom, Ev::Stop) => {
                    if self.wrote {
                        self.wrote = false;
                        self.busy_until = t + 5e-3;
                    }
                }
                (Var::Eeprom, Ev::Wrote(b, first)) => {
                    if first {
                        self.ptr = b as u32;
                    } else {
                        let wp = self.lv[2];
                        if !wp {
                            self.mem[self.ptr as usize & 0xFF] = b;
                            self.wrote = true;
                        }
                        self.ptr = (self.ptr & !7) | ((self.ptr + 1) & 7);
                    }
                }
                (Var::Eeprom, Ev::Read) => {
                    let b = self.mem[self.ptr as usize & 0xFF];
                    self.ptr = (self.ptr + 1) & 0xFF;
                    self.i2c.load(b);
                }
                (Var::Rtc, Ev::Wrote(b, first)) => {
                    if first {
                        self.ptr = b as u32 & 0x3F;
                    } else {
                        let k = self.ptr as usize;
                        if k < 7 {
                            self.regs = self.rtc_now(t);
                            self.regs[k] = b;
                            self.set_at = t;
                        } else if k >= 8 {
                            self.mem[k] = b;
                        }
                        self.ptr = (self.ptr + 1) & 0x3F;
                    }
                }
                (Var::Rtc, Ev::Read) => {
                    let k = self.ptr as usize;
                    let b = if k < 7 {
                        self.rtc_now(t)[k]
                    } else if k == 7 {
                        0x03
                    } else {
                        self.mem[k]
                    };
                    self.ptr = (self.ptr + 1) & 0x3F;
                    self.i2c.load(b);
                }
                _ => {}
            }
        }
    }

    fn flash_get(&self, a: u32) -> u8 {
        *self.flash.get(&(a & 0x1F_FFFF)).unwrap_or(&0xFF)
    }

    /// A complete byte on DI while nCS is low.
    fn flash_byte(&mut self, b: u8, t: f64) {
        let busy = t < self.busy_until;
        let Some(c) = self.cmd else {
            self.cmd = Some(b);
            self.nin = 0;
            self.arg = 0;
            match b {
                0x06 if !busy => self.wel = true,
                0x04 if !busy => self.wel = false,
                0x9F => self.obyte_load(0xEF),
                0x05 => {
                    let s = busy as u8 | (self.wel as u8) << 1;
                    self.obyte_load(s);
                }
                _ => {}
            }
            return;
        };
        self.nin += 1;
        match c {
            0x9F => {
                let ids = [0xEF, 0x40, 0x15, 0xFF];
                self.obyte_load(ids[(self.nin as usize).min(3)]);
            }
            0x05 => {
                let s = busy as u8 | (self.wel as u8) << 1;
                self.obyte_load(s);
            }
            0x03 | 0x02 | 0x20 if self.nin <= 3 => {
                self.arg = (self.arg << 8) | b as u32;
                if self.nin == 3 {
                    if c == 0x03 && !busy {
                        let v = self.flash_get(self.arg);
                        self.obyte_load(v);
                        self.arg += 1;
                    }
                    if c == 0x20 {
                        self.pending = Some((0x20, self.arg));
                    }
                }
            }
            0x03 if !busy => {
                let v = self.flash_get(self.arg);
                self.obyte_load(v);
                self.arg += 1;
            }
            0x02 => {
                self.prog.push((self.arg, b));
                self.arg = (self.arg & !0xFF) | ((self.arg + 1) & 0xFF);
            }
            _ => {}
        }
    }

    fn obyte_load(&mut self, b: u8) {
        self.obyte = b;
        self.obit = 0;
        self.driving = true;
    }

    fn flash_end(&mut self, t: f64) {
        let busy = t < self.busy_until;
        if !busy && self.wel {
            match self.cmd {
                Some(0x02) if !self.prog.is_empty() => {
                    for &(a, b) in &self.prog {
                        let old = *self.flash.get(&(a & 0x1F_FFFF)).unwrap_or(&0xFF);
                        self.flash.insert(a & 0x1F_FFFF, old & b);
                    }
                    self.busy_until = t + 0.7e-3;
                    self.wel = false;
                }
                Some(0x20) => {
                    if let Some((_, a)) = self.pending {
                        let s = a & !0xFFF;
                        self.flash.retain(|k, _| *k & !0xFFF != s);
                        self.busy_until = t + 45e-3;
                        self.wel = false;
                    }
                }
                _ => {}
            }
        }
        self.cmd = None;
        self.prog.clear();
        self.pending = None;
        self.driving = false;
    }
}

impl Device for MemChip {
    fn setup(&mut self, s: &mut Setup) {
        self.base.setup(s);
        self.drv.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.base.load(cx, self.idd);
        let e = self.edge.value(cx.t);
        if self.var == Var::Flash {
            if self.driving {
                self.drv.load(cx, 1.0 / 50.0, e, 0.0);
            }
        } else if e > 0.0 {
            self.drv.load(cx, e / 50.0, 0.0, 0.0);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.base.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && (0..self.ins.len().min(3)).any(|k| self.level(a.x, k, self.lv[k]) != self.lv[k])
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t = t;
        let new: Vec<bool> = (0..self.ins.len()).map(|k| self.level(a.x, k, self.lv[k])).collect();
        if a.dc {
            self.lv = new;
            self.i2c.scl = self.lv[0];
            if self.var != Var::Flash {
                self.i2c.sda = self.lv[1];
                if self.var == Var::Eeprom {
                    let ad = self.lv[3..].iter().enumerate().fold(0u8, |s, (k, &b)| s | (b as u8) << k);
                    self.i2c.addr = 0x50 | ad;
                }
            }
            return false;
        }
        let before = (self.edge.target, self.driving);
        let old = std::mem::replace(&mut self.lv, new);
        match self.var {
            Var::Eeprom | Var::Rtc => {
                if self.var == Var::Eeprom {
                    let ad = self.lv[3..].iter().enumerate().fold(0u8, |s, (k, &b)| s | (b as u8) << k);
                    self.i2c.addr = 0x50 | ad;
                }
                let mut ev = Vec::new();
                let ready = t >= self.busy_until;
                self.i2c.step(self.lv[0], self.lv[1], ready, &mut ev);
                self.i2c_events(ev, t);
                let w = self.i2c.low as u8 as f64;
                if w != self.edge.target {
                    self.edge.go(t, w);
                }
            }
            Var::Flash => {
                let (cs, clk, di) = (self.lv[0], self.lv[1], self.lv[2]);
                if !cs && old[0] {
                    self.cmd = None;
                    self.nin = 0;
                    self.obit = 0;
                    self.arg = 0;
                    self.driving = false;
                    self.ptr = 0;
                    self.obit_in = 0;
                }
                if cs && !old[0] {
                    self.flash_end(t);
                }
                if !cs {
                    if clk && !old[1] {
                        self.ptr = (self.ptr << 1) | di as u32;
                        self.nin_bits_add(t);
                    } else if !clk && old[1] && self.driving {
                        if self.obit < 8 {
                            let v = (self.obyte >> (7 - self.obit) & 1) as f64;
                            self.obit += 1;
                            if v != self.edge.target {
                                self.edge.go(t, v);
                            }
                        }
                    }
                }
            }
        }
        before != (self.edge.target, self.driving)
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let b = self.edge.next_breakpoint(t);
        if self.busy_until > t {
            b.min(self.busy_until)
        } else {
            b
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        self.base.pin_currents(x, self.idd, out);
        let e = self.edge.value(self.t);
        let (g, w) = if self.var == Var::Flash { (if self.driving { 1.0 / 50.0 } else { 0.0 }, e) } else { (e / 50.0, 0.0) };
        if g > 0.0 {
            let (i, ih, il) = self.drv.currents(x, g, w, 0.0);
            out[self.out] += i;
            if let Some(s) = self.base.vdd {
                out[s] += ih;
            }
            if let Some(gp) = self.base.gnd {
                out[gp] += il;
            }
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("idd", self.base.isup(x, self.idd)));
        out.push(("vdd", self.base.vdd(x)));
        out.push((self.keys[0], (self.t < self.busy_until) as u8 as f64));
        if self.var == Var::Rtc {
            let r = self.rtc_now(self.t);
            out.push(("seconds", unbcd(r[0] & 0x7F) as f64));
            out.push(("minutes", unbcd(r[1]) as f64));
            out.push(("hours", unbcd(r[2] & 0x3F) as f64));
        }
    }
}

impl MemChip {
    /// One more bit shifted in (flash): a byte every 8 bits.
    fn nin_bits_add(&mut self, t: f64) {
        self.obit_in += 1;
        if self.obit_in == 8 {
            self.obit_in = 0;
            let b = (self.ptr & 0xFF) as u8;
            self.flash_byte(b, t);
        }
    }
}
