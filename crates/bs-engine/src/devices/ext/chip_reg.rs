//! Configurable register-map targets on the `chip` part (DEVICES_EXT.md B "chip"):
//! - `i2c_dev`: I2C target at `addr` (7 bit, 0x48; ADDR high adds 1). It ACKs its
//!   address and NACKs every other one. A write sets the register pointer with its
//!   first data byte, the next bytes go to the registers from the pointer on; a read
//!   returns the registers from the pointer on (auto-increment, wraps at `size`).
//!   SDA is open drain (pulls low through 50 Ohm): the bus needs pull-ups.
//! - `spi_dev`: SPI target, CS active low, mode `cpol` / `cpha` (0 / 0 = mode 0). The
//!   first byte after CS falls is the command: bit 7 = 1 reads, 0 writes, bits 6..0 the
//!   first register; then data in (write) or out (read) with auto-increment. MISO is
//!   push-pull from VDD (50 Ohm) while CS is low and high impedance while CS is high;
//!   during the command byte it sends 0x00.
//!
//! Both: `regs` gives initial values ("0x00=0x12 0x01=0x34", unlisted registers are 0),
//! `ro` lists read-only registers ("0x00 0x10-0x13": writes are acknowledged and
//! ignored), and a live reading: `value` x `scale` rounded to an integer (two's
//! complement when negative) appears big-endian in `value_bytes` (1 or 2) registers
//! from `value_reg` (read-only). INT is open drain, low while `value` >= `int_above`.
//! Inputs use 0.3 / 0.7 VDD thresholds (edges located as events). Readouts: idd, vdd,
//! ptr and reg_XX for registers 0x00..0x0F and every listed one.

use crate::math::CrMath as _;
use super::chip_mem::{Ev, I2cT};
use super::common::{param_err, Drive};
use super::models_b::{intern, Base};
use crate::circuit::Part;
use crate::device::{Device, Edge};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

/// "0x1F", "0b101", "31" -> 31.
fn parse_int(s: &str) -> Option<i64> {
    let t = s.trim();
    let (neg, t) = t.strip_prefix('-').map_or((false, t), |r| (true, r));
    let v = if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        i64::from_str_radix(h, 16).ok()?
    } else if let Some(b) = t.strip_prefix("0b").or_else(|| t.strip_prefix("0B")) {
        i64::from_str_radix(b, 2).ok()?
    } else {
        t.parse().ok()?
    };
    Some(if neg { -v } else { v })
}

fn tokens(s: &str) -> impl Iterator<Item = &str> {
    s.split([' ', ',', ';', '\n', '\t']).filter(|t| !t.is_empty())
}

/// The register file shared by both variants.
#[derive(Clone, Debug)]
pub(super) struct RegMap {
    regs: Vec<u8>,
    ro: Vec<bool>,
    vreg: Option<usize>,
    vbytes: usize,
    value: f64,
    scale: f64,
    int_above: Option<f64>,
    /// registers shown as readouts (index, "reg_XX")
    shown: Vec<(usize, &'static str)>,
}

impl RegMap {
    /// Parse `size`, `regs`, `ro`, `value_reg`, `value_bytes` (max = 256 for I2C, 128 for SPI).
    pub(super) fn parse(p: &Part, max: usize) -> Result<RegMap, Diag> {
        let size = (p.num("size", max as f64).round() as usize).clamp(1, max);
        let bad = |what: &str, tok: &str, fix: String| param_err(p, what, format!("{} {}: \"{}\" is not valid.", p.id, what, tok), fix);
        let mut regs = vec![0u8; size];
        let mut listed = Vec::new();
        for t in tokens(p.str("regs").unwrap_or("")) {
            let fix = format!("Write {} regs as register=value pairs below {:#04x}, e.g. \"0x00=0x12 0x01=0x34\".", p.id, size);
            let (a, v) = t.split_once('=').ok_or_else(|| bad("regs", t, fix.clone()))?;
            let (a, v) = (parse_int(a).ok_or_else(|| bad("regs", t, fix.clone()))?, parse_int(v).ok_or_else(|| bad("regs", t, fix.clone()))?);
            if a < 0 || a as usize >= size || !(-128..=255).contains(&v) {
                return Err(bad("regs", t, fix));
            }
            regs[a as usize] = v as u8;
            listed.push(a as usize);
        }
        let mut ro = vec![false; size];
        for t in tokens(p.str("ro").unwrap_or("")) {
            let fix = format!("List {} read-only registers as numbers or ranges below {:#04x}, e.g. \"0x00 0x10-0x13\".", p.id, size);
            let (a, b) = match t.split_once('-').filter(|x| !x.0.is_empty()) {
                Some((a, b)) => (parse_int(a), parse_int(b)),
                None => (parse_int(t), parse_int(t)),
            };
            match (a, b) {
                (Some(a), Some(b)) if a >= 0 && a <= b && (b as usize) < size => (a as usize..=b as usize).for_each(|k| ro[k] = true),
                _ => return Err(bad("ro", t, fix)),
            }
        }
        let vbytes = (p.num("value_bytes", 2.0).round() as usize).clamp(1, 2);
        let vreg = if p.has("value_reg") { Some(p.num("value_reg", 0.0).round().max(0.0) as usize) } else { None };
        if let Some(r) = vreg {
            if r.saturating_add(vbytes) > size {
                return Err(param_err(
                    p,
                    "value_reg",
                    format!("{} value_reg {:#04x} with {} byte(s) does not fit in {} registers.", p.id, r, vbytes, size),
                    format!("Set {} value_reg below {:#04x}.", p.id, size + 1 - vbytes),
                ));
            }
            listed.extend(r..r + vbytes);
        }
        let mut idx: Vec<usize> = (0..size.min(16)).chain(listed).collect();
        idx.sort_unstable();
        idx.dedup();
        let shown = idx.into_iter().map(|k| (k, intern(&format!("reg_{:02x}", k)))).collect();
        let mut m = RegMap { regs, ro, vreg, vbytes, value: 0.0, scale: 1.0, int_above: None, shown };
        m.live(p);
        Ok(m)
    }
    /// Parameters that change in place while running (the dragged reading).
    fn live(&mut self, p: &Part) {
        self.value = p.num("value", 0.0);
        self.scale = p.num("scale", 1.0);
        self.int_above = p.has("int_above").then(|| p.num("int_above", 0.0));
    }
    fn size(&self) -> usize {
        self.regs.len()
    }
    /// Byte `j` (0 = most significant) of the reading.
    fn value_byte(&self, j: usize) -> u8 {
        let bits = 8 * self.vbytes as u32;
        let raw = (self.value * self.scale).round();
        let (lo, hi) = (-(2f64.cr_powi(bits as i32 - 1)), 2f64.cr_powi(bits as i32) - 1.0);
        let r = if raw.is_finite() { raw.clamp(lo, hi) as i64 } else { 0 };
        ((r >> (8 * (self.vbytes - 1 - j))) & 0xFF) as u8
    }
    fn in_value(&self, k: usize) -> Option<usize> {
        self.vreg.filter(|&r| k >= r && k < r + self.vbytes).map(|r| k - r)
    }
    pub(super) fn get(&self, k: usize) -> u8 {
        let k = k % self.size();
        match self.in_value(k) {
            Some(j) => self.value_byte(j),
            None => self.regs[k],
        }
    }
    pub(super) fn set(&mut self, k: usize, b: u8) {
        let k = k % self.size();
        if !self.ro[k] && self.in_value(k).is_none() {
            self.regs[k] = b;
        }
    }
    fn next(&self, k: usize) -> usize {
        (k + 1) % self.size()
    }
    fn int_active(&self) -> bool {
        self.int_above.is_some_and(|th| self.value >= th)
    }
}

/// Bit-level SPI target (any mode): bytes in on the sample edge, bits out on the shift edge.
#[derive(Clone, Debug)]
pub(super) struct SpiT {
    cpol: bool,
    cpha: bool,
    cs: bool,
    sck: bool,
    nbit: u8,
    sh: u8,
    obyte: u8,
    obit: u8,
    /// the bit MISO shows
    pub(super) out: bool,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum SpiEv {
    Select,
    Deselect,
    Byte(u8),
}

impl SpiT {
    pub(super) fn new(cpol: bool, cpha: bool) -> SpiT {
        SpiT { cpol, cpha, cs: true, sck: cpol, nbit: 0, sh: 0, obyte: 0, obit: 0, out: false }
    }
    pub(super) fn step(&mut self, cs: bool, sck: bool, mosi: bool, ev: &mut Vec<SpiEv>) {
        let (cs0, sck0) = (self.cs, self.sck);
        (self.cs, self.sck) = (cs, sck);
        if cs {
            if !cs0 {
                ev.push(SpiEv::Deselect);
            }
            return;
        }
        if cs0 {
            self.nbit = 0;
            self.sh = 0;
            ev.push(SpiEv::Select);
            return;
        }
        if sck == sck0 {
            return;
        }
        // leading edge = SCK leaves its idle level (CPOL); CPHA 0 samples on it, CPHA 1 on the trailing edge
        let leading = sck != self.cpol;
        if leading != self.cpha {
            self.sh = (self.sh << 1) | mosi as u8;
            self.nbit += 1;
            if self.nbit == 8 {
                self.nbit = 0;
                ev.push(SpiEv::Byte(self.sh));
                self.sh = 0;
            }
        } else {
            self.shift_out();
        }
    }
    /// First byte after CS falls: with CPHA 0 its MSB is on MISO at once.
    pub(super) fn start(&mut self, b: u8) {
        self.load(b);
        if !self.cpha {
            self.shift_out();
        }
    }
    /// The byte to send next (its MSB goes out on the next shift edge).
    pub(super) fn load(&mut self, b: u8) {
        self.obyte = b;
        self.obit = 0;
    }
    fn shift_out(&mut self) {
        if self.obit < 8 {
            self.out = self.obyte >> (7 - self.obit) & 1 == 1;
            self.obit += 1;
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Var {
    I2c,
    Spi,
}

pub struct RegChip {
    var: Var,
    base: Base,
    /// input pins: i2c SCL, SDA, ADDR; spi CS, SCK, MOSI
    ins: [usize; 3],
    lv: [bool; 3],
    /// SDA (open drain) or MISO (push-pull while selected)
    out: usize,
    drv: Drive,
    edge: Edge,
    driving: bool,
    int_drv: Drive,
    int_pin: usize,
    int_edge: Edge,
    idd: f64,
    t: f64,
    addr: u8,
    i2c: I2cT,
    spi: SpiT,
    first: bool,
    read: bool,
    ptr: usize,
    map: RegMap,
    /// text parameters the map was built from (a change rebuilds the part)
    src: [String; 5],
}

fn src_of(p: &Part) -> [String; 5] {
    let s = |k: &str| p.p.get(k).map_or(String::new(), |v| v.to_string());
    [s("regs"), s("ro"), s("size"), s("value_reg"), s("value_bytes")]
}

impl RegChip {
    pub fn build(p: &Part, names: Vec<String>) -> Result<Box<dyn Device>, Diag> {
        let var = if p.variant.as_deref() == Some("spi_dev") { Var::Spi } else { Var::I2c };
        let idx = |n: &str| names.iter().position(|x| x == n).unwrap_or(0);
        let base = Base::new(p, &names);
        let (vdd, gnd) = (base.vdd.unwrap_or(0), base.gnd.unwrap_or(0));
        let (ins, out) = match var {
            Var::I2c => ([idx("SCL"), idx("SDA"), idx("ADDR")], idx("SDA")),
            Var::Spi => ([idx("CS"), idx("SCK"), idx("MOSI")], idx("MISO")),
        };
        let map = RegMap::parse(p, if var == Var::Spi { 128 } else { 256 })?;
        let addr = (p.num("addr", 72.0).round().clamp(0.0, 127.0)) as u8;
        let spi = SpiT::new(p.num("cpol", 0.0) >= 0.5, p.num("cpha", 0.0) >= 0.5);
        let mut c = RegChip {
            var,
            drv: Drive::new(p.nets[out], p.nets[vdd], p.nets[gnd]),
            int_drv: Drive::new(p.nets[idx("INT")], p.nets[vdd], p.nets[gnd]),
            int_pin: idx("INT"),
            base,
            ins,
            lv: [true; 3],
            out,
            edge: Edge::new(0.0, 20e-9),
            driving: false,
            int_edge: Edge::new(0.0, 20e-9),
            idd: p.num("idd", 1e-3),
            t: 0.0,
            addr,
            i2c: I2cT::new(addr),
            spi,
            first: true,
            read: false,
            ptr: 0,
            map,
            src: src_of(p),
        };
        c.int_edge = Edge::new(c.map.int_active() as u8 as f64, 20e-9);
        Ok(Box::new(c))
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

    fn i2c_events(&mut self, ev: Vec<Ev>) {
        for e in ev {
            match e {
                Ev::Wrote(b, true) => self.ptr = b as usize % self.map.size(),
                Ev::Wrote(b, false) => {
                    self.map.set(self.ptr, b);
                    self.ptr = self.map.next(self.ptr);
                }
                Ev::Read => {
                    let b = self.map.get(self.ptr);
                    self.ptr = self.map.next(self.ptr);
                    self.i2c.load(b);
                }
                Ev::Start | Ev::Stop => {}
            }
        }
    }

    fn spi_events(&mut self, ev: Vec<SpiEv>) {
        for e in ev {
            match e {
                SpiEv::Select => {
                    self.first = true;
                    self.driving = true;
                    self.spi.start(0x00);
                }
                SpiEv::Deselect => self.driving = false,
                SpiEv::Byte(b) => {
                    if self.first {
                        self.first = false;
                        self.read = b & 0x80 != 0;
                        self.ptr = (b & 0x7F) as usize % self.map.size();
                    } else if !self.read {
                        self.map.set(self.ptr, b);
                        self.ptr = self.map.next(self.ptr);
                    }
                    if self.read {
                        let v = self.map.get(self.ptr);
                        self.ptr = self.map.next(self.ptr);
                        self.spi.load(v);
                    } else {
                        self.spi.load(0x00);
                    }
                }
            }
        }
    }

    fn i2c_addr(&self) -> u8 {
        (self.addr + self.lv[2] as u8) & 0x7F
    }
}

impl Device for RegChip {
    fn setup(&mut self, s: &mut Setup) {
        self.base.setup(s);
        self.drv.setup(s);
        self.int_drv.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.base.load(cx, self.idd);
        let e = self.edge.value(cx.t);
        match self.var {
            Var::Spi if self.driving => self.drv.load(cx, 1.0 / 50.0, e, 0.0),
            Var::I2c if e > 0.0 => self.drv.load(cx, e / 50.0, 0.0, 0.0),
            _ => {}
        }
        let ie = self.int_edge.value(cx.t);
        if ie > 0.0 {
            self.int_drv.load(cx, ie / 50.0, 0.0, 0.0);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.base.converged(x)
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && (0..3).any(|k| self.level(a.x, k, self.lv[k]) != self.lv[k])
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t = t;
        let new = [0, 1, 2].map(|k| self.level(a.x, k, self.lv[k]));
        if a.dc {
            self.lv = new;
            match self.var {
                Var::I2c => {
                    (self.i2c.scl, self.i2c.sda) = (new[0], new[1]);
                    self.i2c.addr = self.i2c_addr();
                }
                Var::Spi => {
                    // selected at the operating point: drive the command-phase byte (0x00)
                    self.spi.step(new[0], new[1], new[2], &mut Vec::new());
                    self.driving = !new[0];
                }
            }
            return false;
        }
        let before = (self.edge.target, self.driving);
        self.lv = new;
        let w = match self.var {
            Var::I2c => {
                self.i2c.addr = self.i2c_addr();
                let mut ev = Vec::new();
                let ready = self.base.vdd(a.x) >= 1.0;
                self.i2c.step(new[0], new[1], ready, &mut ev);
                self.i2c_events(ev);
                self.i2c.low as u8 as f64
            }
            Var::Spi => {
                let mut ev = Vec::new();
                self.spi.step(new[0], new[1], new[2], &mut ev);
                self.spi_events(ev);
                self.spi.out as u8 as f64
            }
        };
        if w != self.edge.target {
            self.edge.go(t, w);
        }
        before != (self.edge.target, self.driving)
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.edge.next_breakpoint(t).min(self.int_edge.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        self.base.pin_currents(x, self.idd, out);
        let e = self.edge.value(self.t);
        let (g, w) = match self.var {
            Var::Spi => (if self.driving { 1.0 / 50.0 } else { 0.0 }, e),
            Var::I2c => (e / 50.0, 0.0),
        };
        let mut put = |d: &Drive, pin: usize, g: f64, w: f64| {
            if g > 0.0 {
                let (i, ih, il) = d.currents(x, g, w, 0.0);
                out[pin] += i;
                if let Some(s) = self.base.vdd {
                    out[s] += ih;
                }
                if let Some(gp) = self.base.gnd {
                    out[gp] += il;
                }
            }
        };
        put(&self.drv, self.out, g, w);
        put(&self.int_drv, self.int_pin, self.int_edge.value(self.t) / 50.0, 0.0);
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("idd", self.base.isup(x, self.idd)));
        out.push(("vdd", self.base.vdd(x)));
        out.push(("ptr", self.ptr as f64));
        for &(k, name) in &self.map.shown {
            out.push((name, self.map.get(k) as f64));
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        if src_of(p) != self.src {
            return Ok(false);
        }
        self.map.live(p);
        self.idd = p.num("idd", 1e-3);
        self.addr = (p.num("addr", 72.0).round().clamp(0.0, 127.0)) as u8;
        let (cpol, cpha) = (p.num("cpol", 0.0) >= 0.5, p.num("cpha", 0.0) >= 0.5);
        if (cpol, cpha) != (self.spi.cpol, self.spi.cpha) {
            self.spi = SpiT::new(cpol, cpha);
            self.spi.cs = self.lv[0];
            self.spi.sck = self.lv[1];
        }
        let w = self.map.int_active() as u8 as f64;
        if w != self.int_edge.target {
            self.int_edge.go(self.t, w);
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bit-banged master in mode `m`: returns the bytes read back while sending `tx`.
    fn xfer(m: u8, tx: &[u8], dev: &mut dyn FnMut(bool, bool, bool) -> bool) -> Vec<u8> {
        let (cpol, cpha) = (m & 2 != 0, m & 1 != 0);
        let mut rx = Vec::new();
        dev(true, cpol, false);
        let mut miso = dev(false, cpol, false);
        for &b in tx {
            let mut r = 0u8;
            for k in (0..8).rev() {
                let bit = b >> k & 1 == 1;
                if cpha {
                    // leading edge shifts (the target puts its bit out), trailing samples
                    miso = dev(false, !cpol, bit);
                    r = (r << 1) | miso as u8;
                    miso = dev(false, cpol, bit);
                } else {
                    // MOSI and MISO are valid before the leading edge, sampled there
                    r = (r << 1) | miso as u8;
                    dev(false, !cpol, bit);
                    miso = dev(false, cpol, bit);
                }
            }
            rx.push(r);
        }
        dev(true, cpol, false);
        rx
    }

    #[test]
    fn spi_all_modes_write_then_read() {
        for m in 0..4u8 {
            let mut t = SpiT::new(m & 2 != 0, m & 1 != 0);
            let mut regs = [0u8; 128];
            regs[5] = 0x5A;
            let (mut first, mut read, mut ptr) = (true, false, 0usize);
            let mut dev = |cs: bool, sck: bool, mosi: bool| {
                let mut ev = Vec::new();
                t.step(cs, sck, mosi, &mut ev);
                for e in ev {
                    match e {
                        SpiEv::Select => {
                            first = true;
                            t.start(0);
                        }
                        SpiEv::Deselect => {}
                        SpiEv::Byte(b) => {
                            if first {
                                first = false;
                                read = b & 0x80 != 0;
                                ptr = (b & 0x7F) as usize;
                            } else if !read {
                                regs[ptr] = b;
                                ptr += 1;
                            }
                            if read {
                                t.load(regs[ptr]);
                                ptr += 1;
                            } else {
                                t.load(0);
                            }
                        }
                    }
                }
                t.out
            };
            xfer(m, &[0x10, 0xC3, 0x3C], &mut dev);
            let r = xfer(m, &[0x80 | 0x10, 0, 0], &mut dev);
            assert_eq!(r, [0x00, 0xC3, 0x3C], "mode {m}");
            let r = xfer(m, &[0x85, 0], &mut dev);
            assert_eq!(r, [0x00, 0x5A], "mode {m}");
        }
    }

    #[test]
    fn value_bytes_are_twos_complement_big_endian() {
        let mut m = RegMap { regs: vec![0; 16], ro: vec![false; 16], vreg: Some(2), vbytes: 2, value: -1.0, scale: 16.0, int_above: None, shown: vec![] };
        assert_eq!((m.get(2), m.get(3)), (0xFF, 0xF0));
        m.value = 25.0;
        assert_eq!((m.get(2), m.get(3)), (0x01, 0x90));
        m.set(2, 0);
        assert_eq!(m.get(2), 0x01);
        assert_eq!(parse_int("0x1f"), Some(31));
        assert_eq!(parse_int("0b101"), Some(5));
    }
}
