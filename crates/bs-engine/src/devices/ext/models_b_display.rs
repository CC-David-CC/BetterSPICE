//! `display` modules (DEVICES_EXT B13), behavioural controllers on real pins.
//!
//! Every variant: supply current from VDD / VCC (state dependent), ESD clamps
//! and 1 GOhm leaks on the logic pins, Schmitt inputs sampled at their edges
//! (`event` locates every crossing), outputs behind a resistance with C1
//! edges, a backlight LED where the module has one. Below the power-on level
//! the controller sits in reset; it powers up in its datasheet reset state.
//!
//! - `hd44780` (16x2 character LCD): RS / RW / E / D0-D7 bus with the
//!   datasheet's pull-ups (40 k), 8- or 4-bit writes latched on E falling,
//!   the instruction set (clear, home, entry mode, on/off, shift, function
//!   set, CGRAM / DDRAM address) with execution times (busy flag: 37 us,
//!   clear / home 1.52 ms; writes while busy are lost and warned once),
//!   busy-flag / address and data reads (RW high: the LCD drives D7-D0, or
//!   D7-D4 per nibble), DDRAM with the 2-line address map and display shift.
//!   V0 loads 10 k to VDD; contrast follows VDD - V0. Backlight A-K: exact LED.
//!   Readouts: on, contrast, backlight, busy, cursor, c0..c31 (the 32 visible
//!   character codes, row 1 then row 2).
//! - `oled_i2c` / `oled_spi` (SSD1306 128x64): I2C target at `addr` (0x3C,
//!   ACK on SDA, Co / D/C control bytes, 4.7 k module pull-ups) or 4-wire
//!   SPI (mode 0, DC sampled with the 8th bit, RES); commands with their
//!   argument counts, page / horizontal / vertical addressing into the
//!   1 KB GDDRAM; the panel lights with display on (0xAF) and the charge pump
//!   on (0x8D 0x14); supply = idd + 0.5 mA + 22 mA x lit fraction x contrast.
//!   Readouts: on, lit, contrast, bytes.
//! - `tft_spi` (ILI9341 240x320): SPI, sleep out / display on, CASET /
//!   PASET / RAMWR with RGB565 pixels into a frame buffer; LED pin: backlight
//!   LEDs behind 10 ohm. Readouts: on, r, g, b (mean screen colour), pixels.
//! - `epaper` (SSD1680 class): SPI, BUSY output high during hardware / software
//!   reset (2 ms / 10 ms) and a refresh (0x20, `t_refresh`); RAM written with
//!   0x24 is shown at each refresh; deep sleep (0x10). Readouts: busy, black
//!   (fraction of black pixels shown), refreshes, sleep.

use super::common::*;
use super::models_b::{names_of, Base};
use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

const CH: [&str; 32] = [
    "c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11", "c12", "c13", "c14", "c15", "c16", "c17", "c18", "c19", "c20", "c21", "c22", "c23", "c24", "c25", "c26",
    "c27", "c28", "c29", "c30", "c31",
];

/// Logic input with hysteresis (rising / falling thresholds as fractions of the logic supply).
#[derive(Clone, Copy, Debug)]
struct In {
    pin: usize,
    lv: bool,
}

/// Output pin: Norton drive between the supply and ground pins; `en` ramps the
/// drive strength, `od` drives low only.
struct Out {
    pin: usize,
    drv: Drive,
    en: Edge,
    val: bool,
    od: bool,
    rout: f64,
}

impl Out {
    fn new(p: &Part, pin: usize, h: usize, l: usize, od: bool, rout: f64) -> Out {
        Out { pin, drv: Drive::new(p.nets[pin], p.nets[h], p.nets[l]), en: Edge::new(0.0, 50e-9), val: false, od, rout }
    }
    fn gw(&self, t: f64) -> (f64, f64) {
        (self.en.value(t) / self.rout, if self.od { 0.0 } else { self.val as u8 as f64 })
    }
    /// Drive (en) at value val from time t; true = changed.
    fn set(&mut self, t: f64, dc: bool, en: bool, val: bool) -> bool {
        let e = en as u8 as f64;
        let ch = e != self.en.target || (en && val != self.val);
        if !ch {
            return false;
        }
        self.val = val;
        if dc {
            self.en = Edge { from: e, target: e, t0: -1.0, tr: self.en.tr };
        } else {
            self.en.go(t, e);
        }
        true
    }
}

// ---------------------------------------------------------------- HD44780

struct Lcd {
    dd: [u8; 80],
    ac: u8,
    cg: bool,
    inc: bool,
    shift_w: bool,
    on: bool,
    cursor: bool,
    dl8: bool,
    lines2: bool,
    dshift: i32,
    nib: Option<u8>,
    rd_lo: bool,
    busy_until: f64,
    lost: bool,
}

impl Lcd {
    fn new() -> Lcd {
        // power-on reset: clear, 8-bit, 1 line, display off, increment, no shift
        Lcd { dd: [0x20; 80], ac: 0, cg: false, inc: true, shift_w: false, on: false, cursor: false, dl8: true, lines2: false, dshift: 0, nib: None, rd_lo: false, busy_until: -1.0, lost: false }
    }
    fn idx(&self, a: u8) -> usize {
        if self.lines2 {
            let a = a & 0x7F;
            if a >= 0x40 {
                40 + ((a - 0x40) as usize % 40)
            } else {
                a as usize % 40
            }
        } else {
            (a & 0x7F) as usize % 80
        }
    }
    fn step_ac(&mut self, up: bool) {
        let a = self.ac;
        self.ac = if self.lines2 {
            match (up, a) {
                (true, 0x27) => 0x40,
                (true, 0x67) => 0x00,
                (false, 0x40) => 0x27,
                (false, 0x00) => 0x67,
                (true, _) => a + 1,
                (false, _) => a - 1,
            }
        } else {
            match (up, a) {
                (true, 0x4F) => 0,
                (false, 0) => 0x4F,
                (true, _) => a + 1,
                (false, _) => a - 1,
            }
        };
    }
    fn span(&self) -> i32 {
        if self.lines2 {
            40
        } else {
            80
        }
    }
    /// Instruction (rs false) or data byte at t; returns the execution time.
    fn exec(&mut self, rs: bool, b: u8) -> f64 {
        if rs {
            if self.cg {
                self.ac = (self.ac + 1) & 0x3F;
            } else {
                let i = self.idx(self.ac);
                self.dd[i] = b;
                self.step_ac(self.inc);
                if self.shift_w {
                    self.dshift = (self.dshift + if self.inc { 1 } else { -1 }).rem_euclid(self.span());
                }
            }
            return 41e-6;
        }
        if b & 0x80 != 0 {
            self.ac = b & 0x7F;
            self.cg = false;
        } else if b & 0x40 != 0 {
            self.ac = b & 0x3F;
            self.cg = true;
        } else if b & 0x20 != 0 {
            let dl8 = b & 0x10 != 0;
            if self.dl8 != dl8 {
                self.nib = None;
            }
            self.dl8 = dl8;
            self.lines2 = b & 0x08 != 0;
        } else if b & 0x10 != 0 {
            let right = b & 0x04 != 0;
            if b & 0x08 != 0 {
                self.dshift = (self.dshift + if right { -1 } else { 1 }).rem_euclid(self.span());
            } else {
                self.step_ac(right);
            }
        } else if b & 0x08 != 0 {
            self.on = b & 0x04 != 0;
            self.cursor = b & 0x03 != 0;
        } else if b & 0x04 != 0 {
            self.inc = b & 0x02 != 0;
            self.shift_w = b & 0x01 != 0;
        } else if b & 0x02 != 0 {
            self.ac = 0;
            self.cg = false;
            self.dshift = 0;
            return 1.52e-3;
        } else if b & 0x01 != 0 {
            self.dd = [0x20; 80];
            self.ac = 0;
            self.cg = false;
            self.inc = true;
            self.dshift = 0;
            return 1.52e-3;
        }
        37e-6
    }
    /// Visible character k (0..31: row 1 then row 2).
    fn visible(&self, k: usize) -> u8 {
        let (r, c) = (k / 16, (k % 16) as i32);
        if self.lines2 {
            self.dd[r * 40 + (c + self.dshift).rem_euclid(40) as usize]
        } else if r == 0 {
            self.dd[(c + self.dshift).rem_euclid(80) as usize]
        } else {
            0x20
        }
    }
    /// Cursor position on the glass (0..31) or -1 when it is off screen / hidden.
    fn cursor_at(&self) -> f64 {
        if !self.cursor || self.cg {
            return -1.0;
        }
        let i = self.idx(self.ac) as i32;
        let (row, col) = if self.lines2 { (i / 40, (i % 40 - self.dshift).rem_euclid(40)) } else { (0, (i - self.dshift).rem_euclid(80)) };
        if col < 16 {
            (row * 16 + col) as f64
        } else {
            -1.0
        }
    }
}

// ---------------------------------------------------------------- SSD1306

struct Oled {
    ram: Box<[u8; 1024]>,
    on: bool,
    cp: bool,
    contrast: u8,
    all_on: bool,
    invert: bool,
    mode: u8,
    col: u8,
    page: u8,
    c0: u8,
    c1: u8,
    p0: u8,
    p1: u8,
    cmd: u8,
    need: u8,
    args: [u8; 6],
    got: u8,
    bytes: u32,
}

impl Oled {
    fn new() -> Oled {
        Oled { ram: Box::new([0; 1024]), on: false, cp: false, contrast: 0x7F, all_on: false, invert: false, mode: 2, col: 0, page: 0, c0: 0, c1: 127, p0: 0, p1: 7, cmd: 0, need: 0, args: [0; 6], got: 0, bytes: 0 }
    }
    fn reset(&mut self) {
        let ram = std::mem::replace(&mut self.ram, Box::new([0; 1024]));
        *self = Oled::new();
        self.ram = ram;
    }
    fn nargs(c: u8) -> u8 {
        match c {
            0x81 | 0x8D | 0x20 | 0xA8 | 0xD3 | 0xDA | 0xD5 | 0xD9 | 0xDB => 1,
            0x21 | 0x22 | 0xA3 => 2,
            0x29 | 0x2A => 5,
            0x26 | 0x27 => 6,
            _ => 0,
        }
    }
    fn command(&mut self, b: u8) {
        if self.need > 0 {
            self.args[self.got as usize] = b;
            self.got += 1;
            self.need -= 1;
            if self.need == 0 {
                let a = self.args;
                match self.cmd {
                    0x81 => self.contrast = a[0],
                    0x8D => self.cp = a[0] & 0x04 != 0,
                    0x20 => self.mode = a[0] & 3,
                    0x21 => {
                        (self.c0, self.c1) = (a[0] & 0x7F, a[1] & 0x7F);
                        self.col = self.c0;
                    }
                    0x22 => {
                        (self.p0, self.p1) = (a[0] & 7, a[1] & 7);
                        self.page = self.p0;
                    }
                    _ => {}
                }
            }
            return;
        }
        let n = Self::nargs(b);
        if n > 0 {
            (self.cmd, self.need, self.got) = (b, n, 0);
            return;
        }
        match b {
            0xAE => self.on = false,
            0xAF => self.on = true,
            0xA4 => self.all_on = false,
            0xA5 => self.all_on = true,
            0xA6 => self.invert = false,
            0xA7 => self.invert = true,
            0x00..=0x0F => self.col = (self.col & 0xF0) | b,
            0x10..=0x1F => self.col = ((b & 0x07) << 4) | (self.col & 0x0F),
            0xB0..=0xB7 => self.page = b & 7,
            _ => {}
        }
    }
    fn data(&mut self, b: u8) {
        self.bytes += 1;
        self.ram[(self.page as usize & 7) * 128 + (self.col as usize & 127)] = b;
        match self.mode {
            0 => {
                if self.col >= self.c1 {
                    self.col = self.c0;
                    self.page = if self.page >= self.p1 { self.p0 } else { self.page + 1 };
                } else {
                    self.col += 1;
                }
            }
            1 => {
                if self.page >= self.p1 {
                    self.page = self.p0;
                    self.col = if self.col >= self.c1 { self.c0 } else { self.col + 1 };
                } else {
                    self.page += 1;
                }
            }
            _ => self.col = if self.col >= 127 { 0 } else { self.col + 1 },
        }
    }
    fn lit(&self) -> f64 {
        if !(self.on && self.cp) {
            return 0.0;
        }
        if self.all_on {
            return 1.0;
        }
        let ones: u32 = self.ram.iter().map(|b| b.count_ones()).sum();
        let f = ones as f64 / 8192.0;
        if self.invert {
            1.0 - f
        } else {
            f
        }
    }
    fn isup(&self) -> f64 {
        if self.on && self.cp {
            0.5e-3 + 22e-3 * self.lit() * self.contrast as f64 / 255.0
        } else {
            0.0
        }
    }
}

// ---------------------------------------------------------------- ILI9341

struct Tft {
    fb: Vec<u16>,
    sum: [u64; 3],
    sleep: bool,
    on: bool,
    cmd: u8,
    args: [u8; 4],
    got: u8,
    ramwr: bool,
    mv: bool,
    xs: u16,
    xe: u16,
    ys: u16,
    ye: u16,
    x: u16,
    y: u16,
    hi: Option<u8>,
    pixels: u64,
}

impl Tft {
    fn new() -> Tft {
        Tft { fb: vec![0; 240 * 320], sum: [0; 3], sleep: true, on: false, cmd: 0, args: [0; 4], got: 0, ramwr: false, mv: false, xs: 0, xe: 239, ys: 0, ye: 319, x: 0, y: 0, hi: None, pixels: 0 }
    }
    fn w(&self) -> u16 {
        if self.mv {
            320
        } else {
            240
        }
    }
    /// Software / hardware reset: registers to defaults, frame memory kept.
    fn reset(&mut self) {
        (self.sleep, self.on, self.cmd, self.got, self.ramwr, self.mv, self.hi) = (true, false, 0, 0, false, false, None);
        (self.xs, self.xe, self.ys, self.ye, self.x, self.y) = (0, 239, 0, 319, 0, 0);
    }
    fn command(&mut self, b: u8) {
        self.cmd = b;
        self.got = 0;
        self.ramwr = false;
        self.hi = None;
        match b {
            0x01 => self.reset(),
            0x10 => self.sleep = true,
            0x11 => self.sleep = false,
            0x28 => self.on = false,
            0x29 => self.on = true,
            0x2C => {
                self.ramwr = true;
                (self.x, self.y) = (self.xs, self.ys);
            }
            _ => {}
        }
    }
    fn put(&mut self, c: u16) {
        let (w, h) = (self.w() as usize, if self.mv { 240 } else { 320 });
        let (x, y) = (self.x as usize, self.y as usize);
        if x < w && y < h {
            let k = y * w + x;
            let old = self.fb[k];
            let rgb = |c: u16| [(c >> 11) as u64 & 31, (c >> 5) as u64 & 63, c as u64 & 31];
            let (o, n) = (rgb(old), rgb(c));
            for j in 0..3 {
                self.sum[j] = self.sum[j] + n[j] - o[j];
            }
            self.fb[k] = c;
        }
        self.pixels += 1;
        if self.x >= self.xe {
            self.x = self.xs;
            self.y = if self.y >= self.ye { self.ys } else { self.y + 1 };
        } else {
            self.x += 1;
        }
    }
    fn data(&mut self, b: u8) {
        if self.ramwr {
            match self.hi.take() {
                None => self.hi = Some(b),
                Some(h) => self.put((h as u16) << 8 | b as u16),
            }
            return;
        }
        if (self.got as usize) < 4 {
            self.args[self.got as usize] = b;
        }
        self.got = self.got.saturating_add(1);
        let a = self.args;
        match (self.cmd, self.got) {
            (0x2A, 4) => (self.xs, self.xe) = ((a[0] as u16) << 8 | a[1] as u16, (a[2] as u16) << 8 | a[3] as u16),
            (0x2B, 4) => (self.ys, self.ye) = ((a[0] as u16) << 8 | a[1] as u16, (a[2] as u16) << 8 | a[3] as u16),
            (0x36, 1) => self.mv = a[0] & 0x20 != 0,
            _ => {}
        }
    }
    fn mean(&self, j: usize) -> f64 {
        let full = [31.0, 63.0, 31.0][j];
        self.sum[j] as f64 / (full * (240.0 * 320.0))
    }
}

// ---------------------------------------------------------------- e-paper

struct Epd {
    ram: Vec<u8>,
    black: f64,
    busy_until: f64,
    sleep: bool,
    cmd: u8,
    ptr: usize,
    refreshes: u32,
    t_refresh: f64,
}

const EPD_BYTES: usize = 16 * 250; // 122 (128) x 250 pixels, 1 bit each

impl Epd {
    fn new(t_refresh: f64) -> Epd {
        Epd { ram: vec![0xFF; EPD_BYTES], black: 0.0, busy_until: -1.0, sleep: false, cmd: 0, ptr: 0, refreshes: 0, t_refresh }
    }
    fn command(&mut self, b: u8, t: f64) {
        self.cmd = b;
        self.ptr = 0;
        match b {
            0x12 => {
                self.sleep = false;
                self.busy_until = t + 10e-3;
            }
            0x20 => {
                let zeros: u32 = self.ram.iter().map(|b| b.count_zeros()).sum();
                self.black = zeros as f64 / (EPD_BYTES * 8) as f64;
                self.refreshes += 1;
                self.busy_until = t + self.t_refresh;
            }
            _ => {}
        }
    }
    fn data(&mut self, b: u8) {
        match self.cmd {
            0x24 => {
                if self.ptr < EPD_BYTES {
                    self.ram[self.ptr] = b;
                }
                self.ptr += 1;
            }
            0x10 => self.sleep = b & 0x03 != 0,
            _ => {}
        }
    }
}

// ----------------------------------------------------------------- buses

#[derive(Default)]
struct I2c {
    started: bool,
    nbits: u8,
    sr: u8,
    first: bool,
    addressed: bool,
    ack_next: bool,
    in_ack: bool,
    expect_ctrl: bool,
    single: bool,
    dc: bool,
}

#[derive(Default)]
struct Spi {
    nbits: u8,
    sr: u8,
}

enum Ctl {
    Lcd(Box<Lcd>),
    Oled(Box<Oled>),
    Tft(Box<Tft>),
    Epd(Box<Epd>),
}

/// Pin indices of the bus roles (usize::MAX = not present).
#[derive(Clone, Copy)]
struct Roles {
    rs: usize,
    rw: usize,
    e: usize,
    d: [usize; 8],
    v0: usize,
    scl: usize,
    sda: usize,
    sck: usize,
    mosi: usize,
    cs: usize,
    dc: usize,
    res: usize,
    busy: usize,
}

const NONE: usize = usize::MAX;

/// A write the part ignores because it came faster than its datasheet timing (DEVICES_EXT 0.4).
pub const W_TIMING: &str = "W_TIMING";

pub struct Display {
    id: String,
    var: u8, // 0 lcd, 1 oled i2c, 2 oled spi, 3 tft, 4 epaper
    base: Base,
    ins: Vec<In>,
    outs: Vec<Out>,
    r: Roles,
    ctl: Ctl,
    i2c: I2c,
    spi: Spi,
    bl: Option<(Led, usize, usize)>,
    bl_r: Option<(G2, usize, usize, f64)>,
    bl_node: usize,
    idd: f64,
    isup: f64,
    run: bool,
    addr: u8,
    t_acc: f64,
    diags: Vec<Diag>,
}

pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
    let v = p.variant.as_deref().unwrap_or("hd44780");
    let var = match v {
        "hd44780" => 0,
        "oled_i2c" => 1,
        "oled_spi" => 2,
        "tft_spi" => 3,
        "epaper" => 4,
        _ => return Err(variant_err(p, &["hd44780", "oled_i2c", "oled_spi", "tft_spi", "epaper"])),
    };
    let names = names_of(p);
    let pos = |n: &str| names.iter().position(|x| x == n).unwrap_or(NONE);
    let mut r = Roles { rs: NONE, rw: NONE, e: NONE, d: [NONE; 8], v0: NONE, scl: NONE, sda: NONE, sck: NONE, mosi: NONE, cs: NONE, dc: NONE, res: NONE, busy: NONE };
    match var {
        0 => {
            (r.rs, r.rw, r.e, r.v0) = (pos("RS"), pos("RW"), pos("E"), pos("V0"));
            for k in 0..8 {
                r.d[k] = pos(&format!("D{k}"));
            }
        }
        1 => (r.scl, r.sda) = (pos("SCL"), pos("SDA")),
        2 => (r.sck, r.mosi, r.res, r.dc, r.cs) = (pos("D0"), pos("D1"), pos("RES"), pos("DC"), pos("CS")),
        3 => (r.cs, r.res, r.dc, r.mosi, r.sck) = (pos("CS"), pos("RESET"), pos("DC"), pos("SDI"), pos("SCK")),
        _ => (r.mosi, r.sck, r.cs, r.dc, r.res, r.busy) = (pos("DIN"), pos("CLK"), pos("CS"), pos("DC"), pos("RST"), pos("BUSY")),
    }
    let bl_pins: Vec<usize> = ["A", "K", "LED"].iter().map(|n| pos(n)).filter(|&k| k != NONE).collect();
    let mut noclamp = bl_pins.clone();
    if r.v0 != NONE {
        noclamp.push(r.v0);
    }
    let mut base = Base::new_ex(p, &names, &noclamp);
    let (vdd, gnd) = (base.vdd.unwrap_or(0), base.gnd.unwrap_or(0));
    let mut ins = Vec::new();
    let mut outs = Vec::new();
    match var {
        0 => {
            for k in [r.rs, r.rw, r.e].into_iter().chain(r.d) {
                ins.push(In { pin: k, lv: false });
            }
            // datasheet pull-up MOS on DB0-DB7, RS, R/W (125 uA at 5 V)
            for k in [r.rs, r.rw].into_iter().chain(r.d) {
                base.pull(k, vdd, 40e3);
            }
            base.pull(r.v0, vdd, 10e3);
            for k in r.d {
                outs.push(Out::new(p, k, vdd, gnd, false, 300.0));
            }
        }
        1 => {
            ins.push(In { pin: r.scl, lv: true });
            ins.push(In { pin: r.sda, lv: true });
            let rp = p.num("r_pull", 4.7e3);
            base.pull(r.scl, vdd, rp);
            base.pull(r.sda, vdd, rp);
            outs.push(Out::new(p, r.sda, vdd, gnd, true, 50.0));
        }
        _ => {
            for k in [r.sck, r.mosi, r.cs, r.dc, r.res] {
                ins.push(In { pin: k, lv: false });
            }
            if r.busy != NONE {
                outs.push(Out::new(p, r.busy, vdd, gnd, false, 100.0));
            }
        }
    }
    let vf = p.num("vf_bl", 3.1);
    let n = &p.nets;
    let (bl, bl_r) = match (pos("A"), pos("K"), pos("LED")) {
        (a, k, _) if a != NONE && k != NONE => (Some((Led::new(n[a], n[k], vf, 20e-3, 2.0), a, k)), None),
        (_, _, l) if l != NONE => (Some((Led::new(0, n[gnd], vf, 20e-3, 2.0), l, gnd)), Some((G2::default(), l, gnd, 10.0))),
        _ => (None, None),
    };
    let ctl = match var {
        0 => Ctl::Lcd(Box::new(Lcd::new())),
        1 | 2 => Ctl::Oled(Box::new(Oled::new())),
        3 => Ctl::Tft(Box::new(Tft::new())),
        _ => Ctl::Epd(Box::new(Epd::new(p.num("t_refresh", 2.0)))),
    };
    let idd_def = [1.5e-3, 0.4e-3, 0.4e-3, 6e-3, 0.1e-3][var as usize];
    let mut d = Display {
        id: p.id.clone(),
        var,
        base,
        ins,
        outs,
        r,
        ctl,
        i2c: I2c::default(),
        spi: Spi::default(),
        bl,
        bl_r,
        bl_node: 0,
        idd: p.num("idd", idd_def),
        isup: 0.0,
        run: true,
        addr: p.num("addr", 0x3C as f64) as u8,
        t_acc: 0.0,
        diags: Vec::new(),
    };
    d.isup = d.supply();
    Ok(Box::new(d))
}

impl Display {
    /// Logic supply and (rising, falling) input thresholds.
    fn vl(&self, x: &[f64]) -> f64 {
        let v = self.base.vdd(x);
        if self.var == 0 {
            v
        } else {
            v.min(3.3)
        }
    }
    fn th(&self) -> (f64, f64) {
        if self.var == 0 {
            (0.42, 0.2)
        } else {
            (0.6, 0.4)
        }
    }
    fn run_now(&self, x: &[f64]) -> bool {
        self.vl(x) > if self.var == 0 { 2.7 } else { 2.0 }
    }
    fn level(&self, x: &[f64], i: &In) -> bool {
        let vl = self.vl(x);
        let (up, dn) = self.th();
        let v = self.base.v(x, i.pin);
        if i.lv {
            v > dn * vl
        } else {
            v > up * vl
        }
    }
    fn lv(&self, pin: usize) -> bool {
        self.ins.iter().find(|i| i.pin == pin).is_some_and(|i| i.lv)
    }
    fn supply(&self) -> f64 {
        if !self.run {
            return 0.0;
        }
        self.idd
            + match &self.ctl {
                Ctl::Lcd(_) => 0.0,
                Ctl::Oled(o) => o.isup(),
                Ctl::Tft(t) => {
                    if t.sleep {
                        -0.98 * self.idd
                    } else {
                        0.0
                    }
                }
                Ctl::Epd(e) => {
                    if e.sleep {
                        -0.99 * self.idd
                    } else if self.t_acc < e.busy_until {
                        8e-3
                    } else {
                        0.0
                    }
                }
            }
    }
    fn power_reset(&mut self) {
        self.i2c = I2c::default();
        self.spi = Spi::default();
        match &mut self.ctl {
            Ctl::Lcd(l) => **l = Lcd::new(),
            Ctl::Oled(o) => o.reset(),
            Ctl::Tft(t) => t.reset(),
            Ctl::Epd(e) => {
                let tr = e.t_refresh;
                **e = Epd::new(tr);
            }
        }
    }
    fn byte(&mut self, dc: bool, b: u8, t: f64) {
        match &mut self.ctl {
            Ctl::Oled(o) => {
                if dc {
                    o.data(b)
                } else {
                    o.command(b)
                }
            }
            Ctl::Tft(tf) => {
                if dc {
                    tf.data(b)
                } else {
                    tf.command(b)
                }
            }
            Ctl::Epd(e) => {
                if dc {
                    e.data(b)
                } else {
                    e.command(b, t)
                }
            }
            Ctl::Lcd(_) => {}
        }
    }
    /// HD44780 bus: E edges (data from the previous point, before the edge).
    /// Level of an input pin at the previous point (just before the edge), with its hysteresis.
    fn prev_bit(&self, a: &AcceptCtx, pin: usize) -> bool {
        let (up, dn) = self.th();
        let vl = self.vl(a.x_prev);
        let v = self.base.v(a.x_prev, pin);
        if self.lv(pin) {
            v > dn * vl
        } else {
            v > up * vl
        }
    }
    fn lcd_edge(&mut self, a: &AcceptCtx, rise: bool) -> bool {
        let t = a.t;
        let rs = self.prev_bit(a, self.r.rs);
        let rw = self.prev_bit(a, self.r.rw);
        let mut v = 0u8;
        for k in 0..8 {
            if self.prev_bit(a, self.r.d[k]) {
                v |= 1 << k;
            }
        }
        let Ctl::Lcd(l) = &mut self.ctl else { return false };
        let busy = t < l.busy_until;
        if rw {
            if rise {
                let full = if rs { l.dd[l.idx(l.ac)] } else { ((busy as u8) << 7) | (l.ac & 0x7F) };
                let v = if l.dl8 {
                    full
                } else if l.rd_lo {
                    (full & 0x0F) << 4
                } else {
                    full & 0xF0
                };
                let mut ch = false;
                for k in 0..8 {
                    let drive = l.dl8 || k >= 4;
                    ch |= self.outs[k].set(t, a.dc, drive, v >> k & 1 == 1);
                }
                return ch;
            }
            // E falling: release; a completed data read advances the address counter
            let done = l.dl8 || l.rd_lo;
            if !l.dl8 {
                l.rd_lo = !l.rd_lo;
            }
            if done && rs && !busy {
                let up = l.inc;
                l.step_ac(up);
            }
            let mut ch = false;
            for o in self.outs.iter_mut() {
                ch |= o.set(t, a.dc, false, false);
            }
            return ch;
        }
        if rise {
            return false;
        }
        // write: latch on E falling
        let b = if l.dl8 {
            Some(v)
        } else {
            match l.nib.take() {
                None => {
                    l.nib = Some(v & 0xF0);
                    None
                }
                Some(h) => Some(h | (v >> 4)),
            }
        };
        l.rd_lo = false;
        if let Some(b) = b {
            if busy {
                if !l.lost {
                    l.lost = true;
                    self.diags.push(
                        Diag::warning(
                            W_TIMING,
                            format!("{} (HD44780) received a {} while busy. The LCD ignores it. Instructions take 37 µs, clear or home 1.52 ms.", self.id, if rs { "data write" } else { "command" }),
                            format!("Wait for the busy flag or delay longer between writes to {}.", self.id),
                        )
                        .with_parts([self.id.clone()])
                        .at_time(t),
                    );
                }
            } else {
                let dt = l.exec(rs, b);
                l.busy_until = t + dt;
            }
        }
        true
    }
    fn i2c_edge(&mut self, a: &AcceptCtx, scl_ch: bool, sda_ch: bool) -> bool {
        let (scl, sda) = (self.lv(self.r.scl), self.lv(self.r.sda));
        let t = a.t;
        let mut ch = false;
        if !scl_ch && sda_ch && scl {
            // START (SDA falls) / STOP (SDA rises) while SCL is high
            let s = &mut self.i2c;
            if !sda {
                *s = I2c { started: true, first: true, ..I2c::default() };
            } else {
                *s = I2c::default();
                ch |= self.outs[0].set(t, a.dc, false, false);
                let isup = self.supply();
                if (isup - self.isup).abs() > 1e-6 {
                    self.isup = isup;
                    ch = true;
                }
            }
            return ch;
        }
        if !scl_ch || !self.i2c.started {
            return false;
        }
        if scl {
            // rising: sample SDA
            if self.i2c.in_ack {
                return false;
            }
            let s = &mut self.i2c;
            s.sr = (s.sr << 1) | sda as u8;
            s.nbits += 1;
            if s.nbits == 8 {
                let b = s.sr;
                if s.first {
                    s.first = false;
                    s.addressed = b >> 1 == self.addr && b & 1 == 0;
                    s.expect_ctrl = true;
                    s.ack_next = s.addressed;
                } else if s.addressed {
                    s.ack_next = true;
                    if s.expect_ctrl {
                        s.single = b & 0x80 != 0;
                        s.dc = b & 0x40 != 0;
                        s.expect_ctrl = false;
                    } else {
                        let dc = s.dc;
                        if s.single {
                            s.expect_ctrl = true;
                        }
                        self.byte(dc, b, t);
                    }
                }
            }
            return false;
        }
        // falling
        let s = &mut self.i2c;
        if s.in_ack {
            s.in_ack = false;
            s.nbits = 0;
            s.sr = 0;
            return self.outs[0].set(t, a.dc, false, false);
        }
        if s.nbits == 8 {
            s.in_ack = true;
            let ack = s.ack_next;
            s.ack_next = false;
            return self.outs[0].set(t, a.dc, ack, false);
        }
        false
    }
    fn spi_edge(&mut self, a: &AcceptCtx, changed: &[bool]) -> bool {
        // roles in self.ins: sck, mosi, cs, dc, res
        let t = a.t;
        let (sck, mosi, cs, dc, res) = (self.ins[0].lv, self.ins[1].lv, self.ins[2].lv, self.ins[3].lv, self.ins[4].lv);
        let mut ch = false;
        let has_res = self.r.res != NONE;
        if has_res && changed[4] {
            if !res {
                self.power_reset();
            } else if let Ctl::Epd(e) = &mut self.ctl {
                e.busy_until = t + 2e-3;
            }
            ch = true;
        }
        if has_res && !res {
            return ch;
        }
        if changed[2] && cs {
            self.spi = Spi::default();
            let isup = self.supply();
            if (isup - self.isup).abs() > 1e-6 {
                self.isup = isup;
                ch = true;
            }
        }
        if changed[0] && sck && !cs {
            let s = &mut self.spi;
            s.sr = (s.sr << 1) | mosi as u8;
            s.nbits += 1;
            if s.nbits == 8 {
                let b = s.sr;
                s.nbits = 0;
                s.sr = 0;
                self.byte(dc, b, t);
            }
        }
        ch
    }
}

impl Device for Display {
    fn setup(&mut self, s: &mut Setup) {
        self.base.setup(s);
        for o in self.outs.iter_mut() {
            o.drv.setup(s);
        }
        if let Some(l) = self.bl_r.as_ref().map(|b| b.1) {
            let (net, node) = (self.base.nets()[l], s.internal("backlight"));
            self.bl_node = node;
            if let Some(b) = self.bl_r.as_mut() {
                b.0 = G2::new(s, net, node);
            }
        }
        if let Some((led, _, _)) = self.bl.as_mut() {
            if self.bl_r.is_some() {
                led.a = self.bl_node;
            }
            led.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.base.load(cx, self.isup);
        for o in &self.outs {
            let (g, w) = o.gw(cx.t);
            if g > 0.0 {
                o.drv.load(cx, g, w, 0.0);
            }
        }
        if let Some((g, _, _, r)) = &self.bl_r {
            g.conductance(cx, 1.0 / r);
        }
        if let Some((l, _, _)) = self.bl.as_mut() {
            l.load(cx);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.base.converged(x) && self.bl.as_ref().is_none_or(|b| b.0.converged(x))
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        self.run_now(a.x) != self.run || (self.run && self.ins.iter().any(|i| i.pin != NONE && self.level(a.x, i) != i.lv))
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t_acc = t;
        let mut ch = false;
        let run = self.run_now(a.x);
        if run != self.run {
            self.run = run;
            if run {
                self.power_reset();
                if !a.dc {
                    if let Ctl::Lcd(l) = &mut self.ctl {
                        // internal reset after power-up: busy for 10 ms
                        l.busy_until = t + 10e-3;
                    }
                }
            } else {
                for o in self.outs.iter_mut() {
                    o.set(t, a.dc, false, false);
                }
            }
            ch = true;
        }
        let mut changed = [false; 11];
        for k in 0..self.ins.len() {
            if self.ins[k].pin == NONE {
                continue;
            }
            let l = self.level(a.x, &self.ins[k]);
            if l != self.ins[k].lv {
                changed[k] = true;
                self.ins[k].lv = l;
            }
        }
        if self.run && !a.dc {
            match self.var {
                0 => {
                    // ins: rs, rw, e, d0..d7
                    if changed[2] {
                        ch |= self.lcd_edge(a, self.ins[2].lv);
                    } else if changed[1] && !self.ins[1].lv {
                        // RW dropped while E is high: release the bus
                        for o in self.outs.iter_mut() {
                            ch |= o.set(t, false, false, false);
                        }
                    }
                }
                1 => ch |= self.i2c_edge(a, changed[0], changed[1]),
                _ => ch |= self.spi_edge(a, &changed),
            }
        }
        if let (Ctl::Epd(e), Some(o)) = (&self.ctl, self.outs.first_mut()) {
            let busy = self.run && t < e.busy_until - 1e-12;
            ch |= o.set(t, a.dc, self.run, busy);
        }
        let isup = self.supply();
        if matches!(self.ctl, Ctl::Epd(_) | Ctl::Tft(_) | Ctl::Lcd(_)) && (isup - self.isup).abs() > 1e-9 {
            self.isup = isup;
            ch = true;
        }
        if a.dc {
            self.isup = isup;
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = self.outs.iter().map(|o| o.en.next_breakpoint(t)).fold(f64::INFINITY, f64::min);
        if let Ctl::Epd(e) = &self.ctl {
            if e.busy_until > t {
                b = b.min(e.busy_until);
            }
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        self.base.pin_currents(x, self.isup, out);
        let (s, g) = (self.base.vdd, self.base.gnd);
        for o in &self.outs {
            let (gg, w) = o.gw(self.t_acc);
            if gg > 0.0 {
                let (i, ih, il) = o.drv.currents(x, gg, w, 0.0);
                out[o.pin] += i;
                if let Some(s) = s {
                    out[s] += ih;
                }
                if let Some(g) = g {
                    out[g] += il;
                }
            }
        }
        if let Some((l, a, k)) = &self.bl {
            let i = l.current(x);
            out[*a] += i;
            out[*k] -= i;
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let bl = self.bl.as_ref().map_or(0.0, |(l, _, _)| (l.current(x) / 20e-3).clamp(0.0, 1.0));
        match &self.ctl {
            Ctl::Lcd(l) => {
                let vlcd = self.base.vdd(x) - self.base.v(x, self.r.v0);
                out.push(("on", (self.run && l.on) as u8 as f64));
                out.push(("contrast", ((vlcd - 2.5) / 1.5).clamp(0.0, 1.0)));
                out.push(("backlight", bl));
                out.push(("busy", (self.t_acc < l.busy_until) as u8 as f64));
                out.push(("cursor", l.cursor_at()));
                for (k, name) in CH.iter().enumerate() {
                    out.push((name, l.visible(k) as f64));
                }
            }
            Ctl::Oled(o) => {
                out.push(("on", (self.run && o.on && o.cp) as u8 as f64));
                out.push(("lit", o.lit()));
                out.push(("contrast", o.contrast as f64 / 255.0));
                out.push(("bytes", o.bytes as f64));
            }
            Ctl::Tft(tf) => {
                out.push(("on", (self.run && tf.on && !tf.sleep) as u8 as f64));
                out.push(("r", tf.mean(0)));
                out.push(("g", tf.mean(1)));
                out.push(("b", tf.mean(2)));
                out.push(("pixels", tf.pixels as f64));
                out.push(("backlight", bl));
            }
            Ctl::Epd(e) => {
                out.push(("busy", (self.run && self.t_acc < e.busy_until) as u8 as f64));
                out.push(("black", e.black));
                out.push(("refreshes", e.refreshes as f64));
                out.push(("sleep", e.sleep as u8 as f64));
            }
        }
        out.push(("idd", self.base.isup(x, self.isup)));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        if let Ctl::Epd(_) = &self.ctl {
            if let Some(o) = self.outs.first() {
                out.push(DigitalValue::bit("BUSY", o.val));
            }
        }
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
}

