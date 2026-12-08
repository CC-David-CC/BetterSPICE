//! Mixed-signal building blocks (DEVICES.md "Mixed-signal building blocks"):
//! adc, dac, sh, vco, pfd, divider, pid, filter, lut, deadtime, softstart,
//! uvlo, ocp. (`fsm` lives in fsm.rs.)
//!
//! Pin orders (ui/src/editor/symbols/pins.ts):
//!
//! | type | pins |
//! |---|---|
//! | adc | ain, clk, d0..d(bits-1), gnd |
//! | dac | d0..d(bits-1), out, gnd |
//! | sh | in, ctrl, out, gnd |
//! | vco | ctrl, out, gnd |
//! | pfd | ref, fb, up, dn, gnd |
//! | divider, filter, lut, uvlo | in, out, gnd |
//! | pid | in, sp, out, gnd |
//! | deadtime | in, outA, outB, gnd |
//! | softstart | en, out, gnd |
//! | ocp | cs, out, gnd |
//!
//! All voltages are relative to the block's gnd pin. Digital inputs switch
//! at `vth` (default vhi/2) with `hyst`; inputs load their net with 1 GΩ to
//! gnd. Outputs are `vhi` (5 V) behind `rout` with edges of `tr`, powered
//! internally (the current returns through the gnd pin, so pins balance).
//! Sample instants, conversion ends and edges are exact breakpoints.

use crate::math::CrMath as _;
use crate::num::ClampF;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, Edge, FdBlock, Vccs};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

use super::msig::*;

/// Common digital-I/O settings of a block.
#[derive(Clone, Copy, Debug)]
struct Io {
    vhi: f64,
    vth: f64,
    hyst: f64,
    rout: f64,
    tr: f64,
}

impl Io {
    fn new(p: &Part) -> Io {
        let vhi = p.num("vhi", 5.0);
        Io { vhi, vth: p.num("vth", 0.5 * vhi), hyst: p.num("hyst", 0.02 * vhi.abs()).max(0.0), rout: p.num("rout", 50.0).max(1e-6), tr: p.num("tr", 1e-8).max(1e-12) }
    }
    fn thresh(&self) -> Thresh {
        Thresh::new(self.vth, self.hyst)
    }
}

#[inline]
fn vrel(x: &[f64], n: usize, g: usize) -> f64 {
    x[n] - x[g]
}

/// Input leak resistors to gnd for a list of input nodes.
fn leaks(s: &mut Setup, ins: &[usize], gnd: usize) -> Vec<Leak> {
    ins.iter().map(|&n| Leak::new(s, n, gnd, 1e9)).collect()
}

// ================================================================ adc

/// Static errors of a converter (`ofs_lsb`, `gain_err`, `inl`, `inl_curve`, `dnl`), all off until the part sets one: the
/// transfer in LSB becomes code (1 + gain) + offset + INL(code / full scale) + DNL(code). INL is a sine bow of `inl` LSB peak
/// plus the stored curve ([code / full scale, LSB] points); DNL is a fixed pseudo-random code error of at most `dnl` / 2
/// LSB either way (so a step between two codes is off by at most `dnl`). Deterministic: the same codes give the same errors.
#[derive(Clone, Debug)]
pub struct StaticErr {
    off: f64,
    gain: f64,
    inl: f64,
    curve: Option<crate::devices::curve::Curve>,
    dnl: f64,
}

impl StaticErr {
    pub fn read(p: &Part) -> Option<StaticErr> {
        if !["ofs_lsb", "gain_err", "inl", "inl_curve", "dnl"].iter().any(|k| p.has(k)) {
            return None;
        }
        Some(StaticErr {
            off: p.num("ofs_lsb", 0.0),
            gain: p.num("gain_err", 0.0) * 0.01,
            inl: p.num("inl", 0.0),
            curve: crate::devices::curve::Curve::read(p, "inl_curve"),
            dnl: p.num("dnl", 0.0).abs(),
        })
    }
    /// INL plus the DNL error at a code and its fraction of full scale, in LSB
    fn shape(&self, code: f64, frac: f64) -> f64 {
        let mut e = 0.0;
        if self.inl != 0.0 {
            e += self.inl * (std::f64::consts::PI * frac.clamp(0.0, 1.0)).cr_sin();
        }
        if let Some(c) = &self.curve {
            e += c.at(frac.clamp(0.0, 1.0));
        }
        if self.dnl != 0.0 {
            // a fixed hash of the code, in -1 .. 1
            let h = (code * 12.9898 + 78.233).cr_sin() * 43758.5453;
            e += 0.5 * self.dnl * (2.0 * (h - h.floor()) - 1.0);
        }
        e
    }
    /// ADC: the input in LSB (`x`, ideal v / LSB) as the converter sees it, before rounding
    fn adc(&self, x: f64, n_codes: f64) -> f64 {
        let y = x * (1.0 + self.gain) + self.off;
        y + self.shape(y.round(), x / n_codes)
    }
    /// DAC: the output in LSB for a code
    fn dac(&self, code: f64, n_codes: f64) -> f64 {
        code * (1.0 + self.gain) + self.off + self.shape(code, code / n_codes)
    }
}

pub struct Adc {
    err: Option<StaticErr>,
    ain: usize,
    clk: usize,
    gnd: usize,
    bits: u32,
    fs: f64,
    vref: f64,
    tconv: f64,
    sd: bool,
    osr: u32,
    io: Io,
    outs: Vec<LvlOut>,
    lk: Vec<Leak>,
    clk_in: Thresh,
    code: u64,
    next_sample: f64,
    /// conversion result waiting for its ready time
    pending: Option<(f64, u64)>,
    vin: f64,
    // sigma-delta modulator
    integ: f64,
    bit: bool,
    ones: u32,
    ticks: u32,
    t: f64,
}

impl Adc {
    pub fn new(p: &Part) -> Result<Adc, Diag> {
        let bits = p.num("bits", 8.0).round().clamp(1.0, 32.0) as u32;
        if p.nets.len() != bits as usize + 3 {
            return Err(perr(
                p,
                format!("{} (adc) has {} pins. With bits = {} it needs {} (ain, clk, d0..d{}, gnd).", p.id, p.nets.len(), bits, bits + 3, bits - 1),
                format!("Set bits of {} to {} or re-place it from the library.", p.id, p.nets.len().saturating_sub(3)),
            ));
        }
        let io = Io::new(p);
        let fs = p.num("fs", 1e5).max(0.0);
        let sd = matches!(p.str("arch"), Some("sigma_delta") | Some("sd"));
        let gnd = p.nets[bits as usize + 2];
        let outs = (0..bits as usize).map(|k| LvlOut::new(p.nets[2 + k], gnd, io.rout, io.tr)).collect();
        Ok(Adc {
            err: StaticErr::read(p),
            ain: p.nets[0],
            clk: p.nets[1],
            gnd,
            bits,
            fs,
            vref: p.num("vref", io.vhi).max(1e-9),
            tconv: p.num("tconv", if fs > 0.0 { 0.5 / fs } else { 0.0 }).max(0.0),
            sd,
            osr: p.num("osr", 64.0).clamp(2.0, 1e6) as u32,
            io,
            outs,
            lk: Vec::new(),
            clk_in: io.thresh(),
            code: 0,
            next_sample: 0.0,
            pending: None,
            vin: 0.0,
            integ: 0.0,
            bit: false,
            ones: 0,
            ticks: 0,
            t: 0.0,
        })
    }
    fn max_code(&self) -> u64 {
        if self.bits >= 64 {
            u64::MAX
        } else {
            (1u64 << self.bits) - 1
        }
    }
    /// Mid-tread quantizer: LSB = vref / 2^bits, code = floor(v / LSB + 1/2).
    fn quantize(&self, v: f64) -> u64 {
        let lsb = self.vref / (self.max_code() as f64 + 1.0);
        let c = match &self.err {
            Some(e) => (e.adc(v / lsb, self.max_code() as f64 + 1.0) + 0.5).floor(),
            None => (v / lsb + 0.5).floor(),
        };
        c.clampf(0.0, self.max_code() as f64) as u64
    }
    fn tick_period(&self) -> f64 {
        if self.sd {
            1.0 / (self.fs * self.osr as f64)
        } else {
            1.0 / self.fs
        }
    }
    fn publish(&mut self, t: f64, code: u64, dc: bool) -> bool {
        if code == self.code && !dc {
            return false;
        }
        self.code = code;
        let vhi = self.io.vhi;
        for (k, o) in self.outs.iter_mut().enumerate() {
            o.set(t, if code >> k & 1 == 1 { vhi } else { 0.0 }, dc);
        }
        true
    }
    fn sample(&mut self, x: &[f64], t: f64, dc: bool) -> bool {
        let v = vrel(x, self.ain, self.gnd);
        self.vin = v;
        if self.sd {
            // first-order modulator, sinc1 decimation over osr ticks
            let u = match &self.err {
                Some(e) => {
                    let n = self.max_code() as f64 + 1.0;
                    (e.adc(v / self.vref * n, n) / n).clamp(0.0, 1.0)
                }
                None => (v / self.vref).clamp(0.0, 1.0),
            };
            self.integ += u - self.bit as u8 as f64;
            self.bit = self.integ > 0.0;
            self.ones += self.bit as u32;
            self.ticks += 1;
            if self.ticks >= self.osr {
                let code = ((self.ones as f64 / self.osr as f64) * (self.max_code() as f64 + 1.0)).floor().min(self.max_code() as f64) as u64;
                self.ones = 0;
                self.ticks = 0;
                return self.publish(t, code, dc);
            }
            return false;
        }
        let code = self.quantize(v);
        if self.tconv <= 0.0 || dc {
            self.publish(t, code, dc)
        } else {
            self.pending = Some((t + self.tconv, code));
            false
        }
    }
}

impl Device for Adc {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.ain, self.clk], self.gnd);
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
        self.fs <= 0.0 && self.clk_in.want(vrel(a.x, self.clk, self.gnd)) != self.clk_in.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let mut ch = false;
        if let Some((tr, code)) = self.pending {
            if reached(a.t, tr) {
                self.pending = None;
                ch |= self.publish(a.t, code, a.dc);
            }
        }
        if self.fs > 0.0 {
            if reached(a.t, self.next_sample) {
                ch |= self.sample(a.x, a.t, a.dc);
                let tp = self.tick_period();
                let k = ((a.t + 1e-12) / tp).floor() + 1.0;
                self.next_sample = k * tp;
            }
        } else {
            let v = vrel(a.x, self.clk, self.gnd);
            if a.dc {
                self.clk_in.init(v);
                ch |= self.sample(a.x, a.t, true);
            } else if self.clk_in.update(v) == Some(true) {
                ch |= self.sample(a.x, a.t, false);
            }
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = if self.fs > 0.0 { next_after(t, &[self.next_sample, self.next_sample + self.tick_period()]) } else { f64::INFINITY };
        if let Some((tr, _)) = self.pending {
            if tr > t {
                b = b.min(tr);
            }
        }
        for o in &self.outs {
            b = b.min(o.edge.next_breakpoint(t));
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let n = out.len();
        let mut ig = 0.0;
        out[0] = self.lk[0].current(x);
        out[1] = self.lk[1].current(x);
        ig -= out[0] + out[1];
        for (k, o) in self.outs.iter().enumerate() {
            let i = o.current(x, self.t);
            out[2 + k] = i;
            ig -= i;
        }
        out[n - 1] = ig;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("d", self.bits.min(64) as u8, self.code));
        if self.sd {
            out.push(DigitalValue::bit("bs", self.bit));
        }
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("code", self.code as f64));
        out.push(("vin", self.vin));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.code as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.code as f64, self.next_sample, self.integ, self.bit as u8 as f64, self.ones as f64, self.ticks as f64, self.clk_in.state as u8 as f64, self.vin]
    }
    fn restore(&mut self, s: &[f64]) {
        if s.len() != 8 {
            return;
        }
        self.code = (s[0] as u64).min(self.max_code());
        self.next_sample = s[1];
        self.integ = s[2];
        self.bit = s[3] != 0.0;
        self.ones = s[4] as u32;
        self.ticks = s[5] as u32;
        self.clk_in.state = s[6] != 0.0;
        self.vin = s[7];
        let (code, vhi) = (self.code, self.io.vhi);
        for (k, o) in self.outs.iter_mut().enumerate() {
            o.hold(if code >> k & 1 == 1 { vhi } else { 0.0 });
        }
    }
}

// ================================================================ dac

pub struct Dac {
    err: Option<StaticErr>,
    ins: Vec<usize>,
    out: LvlOut,
    gnd: usize,
    bits: u32,
    vref: f64,
    th: Vec<Thresh>,
    lk: Vec<Leak>,
    code: u64,
    t: f64,
}

impl Dac {
    pub fn new(p: &Part) -> Result<Dac, Diag> {
        let bits = p.num("bits", 8.0).round().clamp(1.0, 32.0) as usize;
        if p.nets.len() != bits + 2 {
            return Err(perr(
                p,
                format!("{} (dac) has {} pins. With bits = {} it needs {} (d0..d{}, out, gnd).", p.id, p.nets.len(), bits, bits + 2, bits - 1),
                format!("Set bits of {} to {} or re-place it from the library.", p.id, p.nets.len().saturating_sub(2)),
            ));
        }
        let io = Io::new(p);
        let gnd = p.nets[bits + 1];
        let mut d = Dac {
            err: StaticErr::read(p),
            ins: p.nets[..bits].to_vec(),
            out: LvlOut::new(p.nets[bits], gnd, p.num("rout", 1.0), p.num("tsettle", 1e-6)),
            gnd,
            bits: bits as u32,
            vref: p.num("vref", io.vhi),
            th: vec![io.thresh(); bits],
            lk: Vec::new(),
            code: 0,
            t: 0.0,
        };
        if d.err.is_some() {
            // a converter with an offset starts at the level of code 0, not at 0 V
            let lv = d.level(0);
            d.out.hold(lv);
        }
        Ok(d)
    }
    fn level(&self, code: u64) -> f64 {
        match &self.err {
            None => code as f64 * self.vref / 2f64.cr_powi(self.bits as i32),
            Some(e) => {
                let n = 2f64.cr_powi(self.bits as i32);
                e.dac(code as f64, n) * self.vref / n
            }
        }
    }
}

impl Device for Dac {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &self.ins, self.gnd);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for l in &self.lk {
            l.load(cx);
        }
        self.out.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.ins.iter().zip(&self.th).any(|(&n, th)| th.want(vrel(a.x, n, self.gnd)) != th.state)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let mut code = 0u64;
        for (k, (&n, th)) in self.ins.iter().zip(self.th.iter_mut()).enumerate() {
            let v = vrel(a.x, n, self.gnd);
            if a.dc {
                th.init(v);
            } else {
                th.update(v);
            }
            if th.state {
                code |= 1 << k;
            }
        }
        if code != self.code || a.dc {
            let changed = code != self.code;
            self.code = code;
            let lv = self.level(code);
            self.out.set(a.t, lv, a.dc);
            return changed || a.dc && self.out.edge.target != lv;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.out.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let n = self.ins.len();
        let mut ig = 0.0;
        for k in 0..n {
            out[k] = self.lk[k].current(x);
            ig -= out[k];
        }
        let io = self.out.current(x, self.t);
        out[n] = io;
        out[n + 1] = ig - io;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("d", self.bits as u8, self.code));
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("code", self.code as f64));
        out.push(("vout", self.level(self.code)));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.code as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.code as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [c] = s {
            self.code = (*c as u64) & ((1u64 << self.bits.min(63)) - 1);
            let lv = self.level(self.code);
            self.out.hold(lv);
            for (k, th) in self.th.iter_mut().enumerate() {
                th.state = self.code >> k & 1 == 1;
            }
        }
    }
}

// ================================================================ sample and hold

const CH: f64 = 1e-9;

pub struct Sh {
    n: [usize; 4], // in, ctrl, out, gnd
    nh: usize,
    gt: f64,
    droop: f64,
    rout: f64,
    ctrl: Thresh,
    track: Edge,
    cap: Cap2,
    vin: Vccs,
    vbuf: Vccs,
    lk: Vec<Leak>,
    fd: FdBlock,
    t: f64,
}

impl Sh {
    pub fn new(p: &Part) -> Sh {
        let io = Io::new(p);
        let tacq = p.num("tacq", 1e-6).max(1e-12);
        Sh {
            n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]],
            nh: 0,
            gt: 7.0 * CH / tacq,
            droop: p.num("droop", 0.0).max(0.0),
            rout: p.num("rout", 1.0).max(1e-6),
            ctrl: io.thresh(),
            track: Edge::new(1.0, (0.05 * tacq).max(1e-10)),
            cap: Cap2::default(),
            vin: Vccs::default(),
            vbuf: Vccs::default(),
            lk: Vec::new(),
            fd: FdBlock::default(),
            t: 0.0,
        }
    }
}

impl Device for Sh {
    fn setup(&mut self, s: &mut Setup) {
        let [inp, ctrl, out, gnd] = self.n;
        self.nh = s.internal("hold");
        self.cap = Cap2::new(s, self.nh, gnd);
        // track: current gt*s*(v(in) - v(nh)) from gnd into the hold node
        self.vin = Vccs::new(s, gnd, self.nh, inp, self.nh);
        // buffer: current (v(out) - v(nh))/rout into out, back out of gnd
        self.vbuf = Vccs::new(s, out, gnd, out, self.nh);
        self.lk = leaks(s, &[inp, ctrl], gnd);
        if self.droop > 0.0 {
            self.fd = FdBlock::new(s, &[self.nh, gnd]);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let s = self.track.value(cx.t);
        self.vin.stamp(cx, self.gt * s + 1e-15);
        self.vbuf.stamp(cx, 1.0 / self.rout);
        self.cap.load(cx, CH);
        for l in &self.lk {
            l.load(cx);
        }
        if self.droop > 0.0 {
            let k = self.droop * CH * (1.0 - s);
            let mut fd = std::mem::take(&mut self.fd);
            fd.load(cx, |v, i| {
                let d = k * ((v[0] - v[1]) / 0.01).cr_tanh();
                i[0] = d;
                i[1] = -d;
            });
            self.fd = fd;
        }
        // DC: the hold node follows the input when tracking, else keeps a tiny tie to it
        if cx.dc() {
            self.vin.stamp(cx, 1e-9 * CH);
        }
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.ctrl.want(vrel(a.x, self.n[1], self.n[3])) != self.ctrl.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let v = vrel(a.x, self.n[1], self.n[3]);
        if a.dc {
            self.ctrl.init(v);
            // DC: hold node equals the input (tracked before t = 0)
            let tgt = 1.0;
            if self.track.target != tgt {
                self.track = Edge::new(tgt, self.track.tr);
                return true;
            }
            return false;
        }
        if self.ctrl.update(v).is_some() {
            self.track.go(a.t, self.ctrl.state as u8 as f64);
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.track.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i0 = self.lk[0].current(x);
        let i1 = self.lk[1].current(x);
        let ib = (x[self.n[2]] - x[self.nh]) / self.rout;
        out[0] = i0;
        out[1] = i1;
        out[2] = ib;
        // gnd: leak returns and the buffer return; the hold node (cap, track, droop) nets to zero inside
        out[3] = -(i0 + i1 + ib);
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("held", x[self.nh] - x[self.n[3]]));
        out.push(("track", self.ctrl.state as u8 as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("track", self.ctrl.state));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.ctrl.state as u8 as f64, self.track.target]
    }
    fn restore(&mut self, s: &[f64]) {
        // a rebuilt block would otherwise start tracking (its DC default) while it should hold
        if let [c, tr] = s {
            self.ctrl.state = *c != 0.0;
            self.track = Edge::new(*tr, self.track.tr);
        }
    }
}

// ================================================================ vco

pub struct Vco {
    n: [usize; 3],
    f0: f64,
    kvco: f64,
    fmin: f64,
    fmax: f64,
    duty: f64,
    io: Io,
    out: LvlOut,
    lk: Vec<Leak>,
    phase: f64,
    f_last: f64,
    high: bool,
    t: f64,
}

impl Vco {
    pub fn new(p: &Part) -> Vco {
        let io = Io::new(p);
        let f0 = p.num("f0", 1e3);
        Vco {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            f0,
            kvco: p.num("kvco", 1e3),
            fmin: p.num("fmin", 1e-3 * f0.abs().max(1.0)).max(1e-9),
            fmax: p.num("fmax", f64::INFINITY),
            duty: p.num("duty", 0.5).clamp(0.01, 0.99),
            io,
            out: LvlOut::new(p.nets[1], p.nets[2], io.rout, io.tr),
            lk: Vec::new(),
            phase: 0.0,
            f_last: f0,
            high: true,
            t: 0.0,
        }
    }
    fn freq(&self, x: &[f64]) -> f64 {
        (self.f0 + self.kvco * vrel(x, self.n[0], self.n[2])).clampf(self.fmin, self.fmax.max(self.fmin))
    }
    fn target(&self) -> f64 {
        if self.high {
            self.duty
        } else {
            1.0
        }
    }
}

impl Device for Vco {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let f = self.freq(a.x);
        if a.dc {
            self.f_last = f;
            self.t = a.t;
            if !self.out.edge.target.eq(&self.io.vhi) && self.high {
                self.out.set(a.t, self.io.vhi, true);
                return true;
            }
            return false;
        }
        // a.t_prev, not self.t: a block rebuilt by Live::edit has seen no earlier time point
        self.phase += 0.5 * (f + self.f_last) * (a.t - a.t_prev).max(0.0);
        self.f_last = f;
        self.t = a.t;
        let tg = self.target();
        if self.phase >= tg - 1e-6 {
            if self.high {
                self.high = false;
                self.phase = self.phase.max(tg);
                self.out.set(a.t, 0.0, false);
            } else {
                self.high = true;
                self.phase = (self.phase - 1.0).max(0.0);
                self.out.set(a.t, self.io.vhi, false);
            }
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let dt = (self.target() - self.phase).max(0.0) / self.f_last.max(1e-12);
        let mut b = self.t + dt;
        if b <= t {
            b = f64::INFINITY;
        }
        b.min(self.out.edge.next_breakpoint(t))
    }
    fn max_step(&self) -> f64 {
        // the phase integral needs a few points per cycle
        0.25 / self.fmax.min(self.f0.abs().max(self.fmin) * 4.0).max(self.fmin)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i0 = self.lk[0].current(x);
        let io = self.out.current(x, self.t);
        out[0] = i0;
        out[1] = io;
        out[2] = -(i0 + io);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("out", self.high));
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("f", self.f_last));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.phase, self.high as u8 as f64, self.f_last, self.t]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [ph, hi, f, t] = s {
            self.phase = *ph;
            self.high = *hi != 0.0;
            self.f_last = *f;
            self.t = *t;
            let v = if self.high { self.io.vhi } else { 0.0 };
            self.out.hold(v);
        }
    }
}

// ================================================================ pfd

pub struct Pfd {
    n: [usize; 5], // ref, fb, up, dn, gnd
    io: Io,
    r: Thresh,
    f: Thresh,
    up: LvlOut,
    dn: LvlOut,
    lk: Vec<Leak>,
    t: f64,
}

impl Pfd {
    pub fn new(p: &Part) -> Pfd {
        let io = Io::new(p);
        let g = p.nets[4];
        Pfd {
            n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3], g],
            io,
            r: io.thresh(),
            f: io.thresh(),
            up: LvlOut::new(p.nets[2], g, io.rout, io.tr),
            dn: LvlOut::new(p.nets[3], g, io.rout, io.tr),
            lk: Vec::new(),
            t: 0.0,
        }
    }
}

impl Device for Pfd {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0], self.n[1]], self.n[4]);
        self.up.setup(s);
        self.dn.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for l in &self.lk {
            l.load(cx);
        }
        self.up.load(cx);
        self.dn.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        let g = self.n[4];
        self.r.want(vrel(a.x, self.n[0], g)) != self.r.state || self.f.want(vrel(a.x, self.n[1], g)) != self.f.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let g = self.n[4];
        let (vr, vf) = (vrel(a.x, self.n[0], g), vrel(a.x, self.n[1], g));
        if a.dc {
            self.r.init(vr);
            self.f.init(vf);
            return false;
        }
        let mut ch = false;
        let vhi = self.io.vhi;
        if self.r.update(vr) == Some(true) {
            self.up.set(a.t, vhi, false);
            ch = true;
        }
        if self.f.update(vf) == Some(true) {
            self.dn.set(a.t, vhi, false);
            ch = true;
        }
        if self.up.edge.target > 0.0 && self.dn.edge.target > 0.0 {
            // both set: AND gate resets the flip-flops (reset delay = one edge time)
            self.up.edge.go_delayed(a.t, self.io.tr, 0.0);
            self.dn.edge.go_delayed(a.t, self.io.tr, 0.0);
            ch = true;
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.up.edge.next_breakpoint(t).min(self.dn.edge.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let (a, b) = (self.lk[0].current(x), self.lk[1].current(x));
        let (u, d) = (self.up.current(x, self.t), self.dn.current(x, self.t));
        out[0] = a;
        out[1] = b;
        out[2] = u;
        out[3] = d;
        out[4] = -(a + b + u + d);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("up", self.up.edge.target > 0.0));
        out.push(DigitalValue::bit("dn", self.dn.edge.target > 0.0));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.r.state as u8 as f64, self.f.state as u8 as f64, self.up.edge.target, self.dn.edge.target]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [r, f, up, dn] = s {
            self.r.state = *r != 0.0;
            self.f.state = *f != 0.0;
            self.up.hold(*up);
            self.dn.hold(*dn);
        }
    }
}

// ================================================================ divider

pub struct Divider {
    n: [usize; 3],
    div: u64,
    io: Io,
    th: Thresh,
    out: LvlOut,
    lk: Vec<Leak>,
    count: u64,
    t: f64,
}

impl Divider {
    pub fn new(p: &Part) -> Divider {
        let io = Io::new(p);
        Divider {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            div: p.num("n", 2.0).round().max(1.0) as u64,
            io,
            th: io.thresh(),
            out: LvlOut::new(p.nets[1], p.nets[2], io.rout, io.tr),
            lk: Vec::new(),
            count: 0,
            t: 0.0,
        }
    }
    fn high(&self) -> bool {
        self.count < self.div.div_ceil(2)
    }
}

impl Device for Divider {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.th.want(vrel(a.x, self.n[0], self.n[2])) != self.th.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let v = vrel(a.x, self.n[0], self.n[2]);
        if a.dc {
            self.th.init(v);
            let lv = if self.high() { self.io.vhi } else { 0.0 };
            if self.out.edge.target != lv {
                self.out.set(a.t, lv, true);
                return true;
            }
            return false;
        }
        if self.th.update(v) == Some(true) {
            let was = self.high();
            self.count = (self.count + 1) % self.div;
            if self.high() != was {
                self.out.set(a.t, if self.high() { self.io.vhi } else { 0.0 }, false);
                return true;
            }
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.out.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let a = self.lk[0].current(x);
        let o = self.out.current(x, self.t);
        out[0] = a;
        out[1] = o;
        out[2] = -(a + o);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("out", self.high()));
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("count", self.count as f64));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.count as f64, self.th.state as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [c, th] = s {
            self.count = (*c as u64) % self.div;
            self.th.state = *th != 0.0;
            let lv = if self.high() { self.io.vhi } else { 0.0 };
            self.out.hold(lv);
        }
    }
}

// ================================================================ sampled blocks: pid, filter

/// Fixed-rate sample clock with exact breakpoints.
#[derive(Clone, Copy, Debug)]
struct SampleClock {
    fs: f64,
    next: f64,
}

impl SampleClock {
    fn new(fs: f64) -> SampleClock {
        SampleClock { fs: fs.max(1e-9), next: 0.0 }
    }
    /// True when `t` is a sample instant (advances the clock).
    fn due(&mut self, t: f64) -> bool {
        if reached(t, self.next) {
            let k = (t * self.fs + 1e-6).floor() + 1.0;
            self.next = k / self.fs;
            true
        } else {
            false
        }
    }
    fn next_bp(&self, t: f64) -> f64 {
        next_after(t, &[self.next, self.next + 1.0 / self.fs])
    }
}

pub struct Pid {
    n: [usize; 4], // in, sp, out, gnd
    kp: f64,
    ki: f64,
    kd: f64,
    lo: f64,
    hi: f64,
    clk: SampleClock,
    out: LvlOut,
    lk: Vec<Leak>,
    /// the DC solve's proportional path: out - gnd driven by kp (V(sp) - V(in)) through rout
    dc_kp: Vccs,
    integ: f64,
    e_prev: f64,
    u: f64,
    e: f64,
    t: f64,
}

impl Pid {
    pub fn new(p: &Part) -> Pid {
        let fs = p.num("fs", 1e4);
        Pid {
            n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]],
            kp: p.num("kp", 1.0),
            ki: p.num("ki", 0.0),
            kd: p.num("kd", 0.0),
            lo: p.num("out_min", 0.0),
            hi: p.num("out_max", 5.0),
            clk: SampleClock::new(fs),
            out: LvlOut::new(p.nets[2], p.nets[3], p.num("rout", 1.0), p.num("tr", (0.01 / fs.max(1e-9)).min(1e-7))),
            lk: Vec::new(),
            dc_kp: Vccs::default(),
            integ: 0.0,
            e_prev: 0.0,
            u: 0.0,
            e: 0.0,
            t: 0.0,
        }
    }
}

impl Pid {
    /// e = V(sp) - V(in)
    fn err(&self, x: &[f64]) -> f64 {
        let g = self.n[3];
        vrel(x, self.n[1], g) - vrel(x, self.n[0], g)
    }
    /// The DC output and its slope in kp e: clamp(kp e + integ) (no derivative at DC).
    fn dc_u(&self, x: &[f64]) -> (f64, f64) {
        let raw = self.kp * self.err(x) + self.integ;
        if raw > self.hi {
            (self.hi, 0.0)
        } else if raw < self.lo {
            (self.lo, 0.0)
        } else {
            (raw, 1.0)
        }
    }
}

impl Device for Pid {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0], self.n[1]], self.n[3]);
        self.out.setup(s);
        self.dc_kp = Vccs::new(s, self.n[2], self.n[3], self.n[1], self.n[0]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for l in &self.lk {
            l.load(cx);
        }
        if cx.mode == crate::engine::Mode::Dc {
            // the operating point is the steady state of the loop: the output is u = clamp(kp e + integ) of the solution
            // itself (the integrator holds its state, no derivative), solved by Newton with the circuit. It was the sample
            // of the first guess, held: a closed loop's operating point gave out = kp sp with the plant charged to it, and
            // the first transient sample moved it at once (kp 2, sp 1 V, unity plant: 2 V, then 0, settling at 0.667 V).
            let (u, du) = self.dc_u(cx.x);
            let e = self.err(cx.x);
            let g = 1.0 / self.out.rout;
            self.out.load_level(cx, u - du * self.kp * e);
            self.dc_kp.stamp(cx, -g * du * self.kp);
        } else {
            self.out.load(cx);
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        if a.dc {
            // the operating point: the output Newton solved (see `load`); the sample grid starts here as before
            let _ = self.clk.due(a.t);
            let e = self.err(a.x);
            let (u, _) = self.dc_u(a.x);
            self.e_prev = e;
            self.e = e;
            self.u = u;
            self.out.set(a.t, u, true);
            return false;
        } else if !self.clk.due(a.t) {
            return false;
        }
        let g = self.n[3];
        let e = vrel(a.x, self.n[1], g) - vrel(a.x, self.n[0], g);
        let ts = 1.0 / self.clk.fs;
        let d = if a.dc { 0.0 } else { self.kd * (e - self.e_prev) / ts };
        let integ = self.integ + self.ki * e * ts;
        let u_raw = self.kp * e + integ + d;
        let u = u_raw.clampf(self.lo, self.hi);
        // anti-windup: only integrate when not pushing further into a limit
        if u == u_raw || (u_raw > self.hi && e < 0.0) || (u_raw < self.lo && e > 0.0) {
            self.integ = integ;
        }
        self.e_prev = e;
        self.e = e;
        self.u = u;
        self.out.set(a.t, u, a.dc);
        true
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.clk.next_bp(t).min(self.out.edge.next_breakpoint(t))
    }
    fn max_step(&self) -> f64 {
        // a sample every 1/fs already ends a step; saying so lets a transient refuse an absurd fs at once ("needs at least N steps")
        // instead of stepping for a minute until the progress watch gives up
        1.0 / self.clk.fs
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let (a, b) = (self.lk[0].current(x), self.lk[1].current(x));
        let o = self.out.current(x, self.t);
        out[0] = a;
        out[1] = b;
        out[2] = o;
        out[3] = -(a + b + o);
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("e", self.e));
        out.push(("u", self.u));
        out.push(("integ", self.integ));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.integ, self.e_prev, self.u, self.e, self.clk.next]
    }
    fn restore(&mut self, s: &[f64]) {
        // the integrator and the output level survive a topology edit (and the sample grid stays)
        if let [integ, e_prev, u, e, next] = s {
            self.integ = *integ;
            self.e_prev = *e_prev;
            self.u = *u;
            self.e = *e;
            self.clk.next = *next;
            self.out.hold(*u);
        }
    }
}

/// One IIR section, direct form II transposed, a[0] = 1.
#[derive(Clone, Debug)]
struct Section {
    b: Vec<f64>,
    a: Vec<f64>,
    z: Vec<f64>,
}

impl Section {
    fn new(b: Vec<f64>, a: Vec<f64>) -> Section {
        let a0 = a.first().copied().unwrap_or(1.0);
        let b: Vec<f64> = b.iter().map(|x| x / a0).collect();
        let a: Vec<f64> = a.iter().map(|x| x / a0).collect();
        let n = b.len().max(a.len()).max(1);
        Section { z: vec![0.0; n], b, a }
    }
    fn step(&mut self, x: f64) -> f64 {
        let n = self.z.len();
        let bk = |k: usize| self.b.get(k).copied().unwrap_or(0.0);
        let ak = |k: usize| self.a.get(k).copied().unwrap_or(0.0);
        let y = bk(0) * x + if n > 1 { self.z[0] } else { 0.0 };
        for k in 0..n.saturating_sub(1) {
            let next = if k + 1 < n - 1 { self.z[k + 1] } else { 0.0 };
            self.z[k] = bk(k + 1) * x - ak(k + 1) * y + next;
        }
        y
    }
    /// Steady-state input x (DC): state for y = H(1) x.
    fn settle(&mut self, x: f64) {
        let n = self.z.len();
        let (sb, sa): (f64, f64) = (self.b.iter().sum(), self.a.iter().sum());
        if sa.abs() > 1e-9 * self.a.iter().map(|v| v.abs()).sum::<f64>().max(1e-300) {
            // closed form: y = H(1) x and z[k] = sum over j > k of (b_j x - a_j y); iterating a
            // slow pole (0.999 per sample) for 200 n samples would stop far from the steady state
            let y = sb / sa * x;
            let (bk, ak) = (|k: usize| self.b.get(k).copied().unwrap_or(0.0), |k: usize| self.a.get(k).copied().unwrap_or(0.0));
            let mut acc = 0.0;
            for k in (0..n.saturating_sub(1)).rev() {
                acc += bk(k + 1) * x - ak(k + 1) * y;
                self.z[k] = acc;
            }
        } else {
            // an integrator has no steady state: run it (as before)
            for _ in 0..(n * 200).max(200) {
                self.step(x);
            }
        }
    }
}

pub struct Filter {
    n: [usize; 3],
    secs: Vec<Section>,
    clk: SampleClock,
    out: LvlOut,
    lk: Vec<Leak>,
    y: f64,
    t: f64,
}

impl Filter {
    pub fn new(p: &Part) -> Result<Filter, Diag> {
        let kind = p.str("kind").unwrap_or("fir");
        let bad = |what: &str| {
            perr(
                p,
                format!("{} (filter, kind {}) coeffs {}.", p.id, kind, what),
                match kind {
                    "fir" => format!("Set {} coeffs to a list of taps, e.g. [0.25, 0.5, 0.25].", p.id),
                    "iir" => format!("Set {} coeffs to {{\"b\": [...], \"a\": [1, ...]}}.", p.id),
                    _ => format!("Set {} coeffs to [b0, b1, b2, a1, a2] or a list of such sections.", p.id),
                },
            )
        };
        let c = json_param(p, "coeffs");
        let nums = |v: &serde_json::Value| -> Option<Vec<f64>> { v.as_array()?.iter().map(|x| x.as_f64()).collect() };
        let secs = match (kind, &c) {
            (_, None) => vec![Section::new(vec![1.0], vec![1.0])],
            ("fir", Some(v)) => vec![Section::new(nums(v).ok_or_else(|| bad("must be a list of numbers"))?, vec![1.0])],
            ("iir", Some(v)) => {
                let (b, a) = if let Some(o) = v.as_object() {
                    (o.get("b").and_then(nums), o.get("a").and_then(nums))
                } else if let Some(arr) = v.as_array() {
                    (arr.first().and_then(nums), arr.get(1).and_then(nums))
                } else {
                    (None, None)
                };
                match (b, a) {
                    (Some(b), Some(a)) if !a.is_empty() && a[0] != 0.0 => vec![Section::new(b, a)],
                    _ => return Err(bad("need b and a lists with a[0] != 0")),
                }
            }
            ("biquad", Some(v)) => {
                let list: Vec<Vec<f64>> = if let Some(single) = nums(v) {
                    vec![single]
                } else {
                    // every entry must be a number list: an entry that is not used to be dropped, so the filter ran
                    // with fewer sections and no word
                    let a = v.as_array().ok_or_else(|| bad("must be [b0, b1, b2, a1, a2] (or a list of them)"))?;
                    a.iter().map(|x| nums(x).ok_or_else(|| bad("must be [b0, b1, b2, a1, a2] (or a list of them)"))).collect::<Result<Vec<_>, _>>()?
                };
                if list.is_empty() || list.iter().any(|s| s.len() != 5) {
                    return Err(bad("must be [b0, b1, b2, a1, a2] (or a list of them)"));
                }
                list.into_iter().map(|s| Section::new(vec![s[0], s[1], s[2]], vec![1.0, s[3], s[4]])).collect()
            }
            (k, _) => {
                return Err(perr(p, format!("{} (filter) kind {} is unknown. Allowed values: fir, iir, biquad.", p.id, k), format!("Set {} kind to fir, iir or biquad.", p.id)))
            }
        };
        let fs = p.num("fs", 1e4);
        Ok(Filter {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            secs,
            clk: SampleClock::new(fs),
            out: LvlOut::new(p.nets[1], p.nets[2], p.num("rout", 1.0), p.num("tr", (0.01 / fs.max(1e-9)).min(1e-7))),
            lk: Vec::new(),
            y: 0.0,
            t: 0.0,
        })
    }
}

impl Device for Filter {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        if !self.clk.due(a.t) {
            return false;
        }
        let mut v = vrel(a.x, self.n[0], self.n[2]);
        for s in self.secs.iter_mut() {
            if a.dc {
                s.settle(v);
            }
            v = s.step(v);
        }
        self.y = v;
        self.out.set(a.t, v, a.dc);
        true
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.clk.next_bp(t).min(self.out.edge.next_breakpoint(t))
    }
    fn max_step(&self) -> f64 {
        // a sample every 1/fs already ends a step; saying so lets a transient refuse an absurd fs at once ("needs at least N steps")
        // instead of stepping for a minute until the progress watch gives up
        1.0 / self.clk.fs
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let a = self.lk[0].current(x);
        let o = self.out.current(x, self.t);
        out[0] = a;
        out[1] = o;
        out[2] = -(a + o);
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("y", self.y));
    }
    fn save(&self) -> Vec<f64> {
        let mut v = vec![self.y, self.clk.next];
        for s in &self.secs {
            v.extend_from_slice(&s.z);
        }
        v
    }
    fn restore(&mut self, s: &[f64]) {
        // same filter order: keep the delay line, the output level and the sample grid
        let n: usize = self.secs.iter().map(|x| x.z.len()).sum();
        if s.len() != 2 + n {
            return;
        }
        self.y = s[0];
        self.clk.next = s[1];
        let mut k = 2;
        for sec in self.secs.iter_mut() {
            let m = sec.z.len();
            sec.z.copy_from_slice(&s[k..k + m]);
            k += m;
        }
        self.out.hold(self.y);
    }
}

// ================================================================ lut

#[derive(Clone, Copy, Debug, PartialEq)]
enum Interp {
    Linear,
    Cubic,
    Step,
}

pub struct Lut {
    n: [usize; 3],
    xs: Vec<f64>,
    ys: Vec<f64>,
    ms: Vec<f64>,
    interp: Interp,
    rout: f64,
    fd: FdBlock,
    lk: Vec<Leak>,
}

impl Lut {
    pub fn new(p: &Part) -> Result<Lut, Diag> {
        let tbl = json_param(p, "table");
        let pts: Option<Vec<(f64, f64)>> = tbl.as_ref().and_then(|v| v.as_array()).map(|a| {
            a.iter()
                .filter_map(|q| {
                    let q = q.as_array()?;
                    Some((q.first()?.as_f64()?, q.get(1)?.as_f64()?))
                })
                .collect()
        });
        let pts = match pts {
            None => vec![(0.0, 0.0), (1.0, 1.0)],
            Some(v) => v,
        };
        if pts.len() < 2 || pts.windows(2).any(|w| w[1].0 <= w[0].0) {
            return Err(perr(
                p,
                format!("{} (lut) table must be at least two [x, y] pairs with x strictly rising.", p.id),
                format!("Set {} table, e.g. [[0, 0], [1, 2], [2, 3]].", p.id),
            ));
        }
        let interp = match p.str("interp").unwrap_or("linear") {
            "linear" => Interp::Linear,
            "cubic" | "spline" => Interp::Cubic,
            "step" => Interp::Step,
            other => {
                return Err(perr(p, format!("{} (lut) interp {} is unknown. Allowed values: linear, cubic, step.", p.id, other), format!("Set {} interp to linear, cubic or step.", p.id)))
            }
        };
        let xs: Vec<f64> = pts.iter().map(|q| q.0).collect();
        let ys: Vec<f64> = pts.iter().map(|q| q.1).collect();
        // Fritsch-Carlson monotone slopes
        let n = xs.len();
        let d: Vec<f64> = (0..n - 1).map(|k| (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k])).collect();
        let mut ms = vec![0.0; n];
        ms[0] = d[0];
        ms[n - 1] = d[n - 2];
        for k in 1..n - 1 {
            ms[k] = if d[k - 1] * d[k] > 0.0 { 2.0 / (1.0 / d[k - 1] + 1.0 / d[k]) } else { 0.0 };
        }
        Ok(Lut { n: [p.nets[0], p.nets[1], p.nets[2]], xs, ys, ms, interp, rout: p.num("rout", 1.0).max(1e-6), fd: FdBlock::default(), lk: Vec::new() })
    }
    fn eval(&self, x: f64) -> f64 {
        let (xs, ys) = (&self.xs, &self.ys);
        let n = xs.len();
        if x <= xs[0] {
            return ys[0];
        }
        if x >= xs[n - 1] {
            return ys[n - 1];
        }
        let k = xs.partition_point(|&v| v <= x) - 1;
        let h = xs[k + 1] - xs[k];
        let u = (x - xs[k]) / h;
        match self.interp {
            Interp::Linear => ys[k] + (ys[k + 1] - ys[k]) * u,
            Interp::Step => {
                // nearest-lower value, with a smooth 1 % wide transition before each knot
                let w = 0.01;
                let s = crate::num::smoothstep((u - (1.0 - w)) / w);
                ys[k] + (ys[k + 1] - ys[k]) * s
            }
            Interp::Cubic => {
                let (h00, h10, h01, h11) = (2.0 * u * u * u - 3.0 * u * u + 1.0, u * u * u - 2.0 * u * u + u, -2.0 * u * u * u + 3.0 * u * u, u * u * u - u * u);
                h00 * ys[k] + h10 * h * self.ms[k] + h01 * ys[k + 1] + h11 * h * self.ms[k + 1]
            }
        }
    }
}

impl Device for Lut {
    fn setup(&mut self, s: &mut Setup) {
        self.fd = FdBlock::new(s, &[self.n[0], self.n[1], self.n[2]]);
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        let mut fd = std::mem::take(&mut self.fd);
        let me = &*self;
        fd.load(cx, |v, i| {
            let y = me.eval(v[0] - v[2]);
            let io = (v[1] - v[2] - y) / me.rout;
            i[0] = 0.0;
            i[1] = io;
            i[2] = -io;
        });
        self.fd = fd;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let a = self.lk[0].current(x);
        let y = self.eval(vrel(x, self.n[0], self.n[2]));
        let o = (vrel(x, self.n[1], self.n[2]) - y) / self.rout;
        out[0] = a;
        out[1] = o;
        out[2] = -(a + o);
    }
}

// ================================================================ deadtime

pub struct Deadtime {
    n: [usize; 4], // in, outA, outB, gnd
    td: f64,
    io: Io,
    th: Thresh,
    a: LvlOut,
    b: LvlOut,
    lk: Vec<Leak>,
    t: f64,
}

impl Deadtime {
    pub fn new(p: &Part) -> Deadtime {
        let io = Io::new(p);
        let g = p.nets[3];
        Deadtime {
            n: [p.nets[0], p.nets[1], p.nets[2], g],
            td: p.num("td", 1e-7).max(0.0),
            io,
            th: io.thresh(),
            a: LvlOut::new(p.nets[1], g, io.rout, io.tr),
            b: LvlOut::new(p.nets[2], g, io.rout, io.tr),
            lk: Vec::new(),
            t: 0.0,
        }
    }
}

impl Device for Deadtime {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[3]);
        self.a.setup(s);
        self.b.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.a.load(cx);
        self.b.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.th.want(vrel(a.x, self.n[0], self.n[3])) != self.th.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let v = vrel(a.x, self.n[0], self.n[3]);
        let vhi = self.io.vhi;
        if a.dc {
            self.th.init(v);
            let h = self.th.state;
            let (la, lb) = (if h { vhi } else { 0.0 }, if h { 0.0 } else { vhi });
            // a level that moved changes the solution: the operating point is solved again (with the input low outB
            // starts high, the complement, not at the 0 V both outputs are built with)
            let ch = self.a.edge.target != la || self.b.edge.target != lb;
            self.a.set(a.t, la, true);
            self.b.set(a.t, lb, true);
            return ch;
        }
        // the edges start at the input's crossing, interpolated between the last two accepted points: the engine resolves
        // an event only to EVENT_TOL (1 ns), so starting them at the accepted time put them up to 1 ns late (0.4 ns on
        // average at a 1 ns step against the exact crossing; the logic gates do the same, logic.rs `crossing`)
        let cross = |lvl: f64| -> f64 {
            let p = a.x_prev.get(self.n[0]).copied().unwrap_or(f64::NAN) - a.x_prev.get(self.n[3]).copied().unwrap_or(0.0);
            if !(p.is_finite()) || p == v || (p >= lvl) == (v >= lvl) {
                return a.t;
            }
            (a.t_prev + (a.t - a.t_prev) * ((lvl - p) / (v - p)).clamp(0.0, 1.0)).min(a.t)
        };
        match self.th.update(v) {
            Some(true) => {
                let tc = cross(self.th.hi);
                self.b.edge.go(tc, 0.0);
                self.a.edge.go_delayed(a.t, self.td - (a.t - tc), vhi);
                true
            }
            Some(false) => {
                let tc = cross(self.th.lo);
                self.a.edge.go(tc, 0.0);
                self.b.edge.go_delayed(a.t, self.td - (a.t - tc), vhi);
                true
            }
            None => false,
        }
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.a.edge.next_breakpoint(t).min(self.b.edge.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.lk[0].current(x);
        let (ia, ib) = (self.a.current(x, self.t), self.b.current(x, self.t));
        out[0] = i;
        out[1] = ia;
        out[2] = ib;
        out[3] = -(i + ia + ib);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("outA", self.a.edge.target > 0.0));
        out.push(DigitalValue::bit("outB", self.b.edge.target > 0.0));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.th.state as u8 as f64, self.a.edge.target, self.b.edge.target]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [th, a, b] = s {
            self.th.state = *th != 0.0;
            self.a.hold(*a);
            self.b.hold(*b);
        }
    }
}

// ================================================================ softstart

pub struct SoftStart {
    n: [usize; 3], // en, out, gnd
    vset: f64,
    tss: f64,
    tdis: f64,
    th: Thresh,
    out: LvlOut,
    lk: Vec<Leak>,
    t: f64,
}

impl SoftStart {
    pub fn new(p: &Part) -> SoftStart {
        let io = Io::new(p);
        SoftStart {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            vset: p.num("vset", 1.0),
            tss: p.num("tss", 1e-3).max(1e-12),
            tdis: p.num("tdis", 1e-5).max(1e-12),
            th: io.thresh(),
            out: LvlOut::new(p.nets[1], p.nets[2], io.rout, io.tr),
            lk: Vec::new(),
            t: 0.0,
        }
    }
    fn ramp(&mut self, t: f64, v: f64, tr: f64) {
        let now = self.out.edge.value(t);
        self.out.edge = Edge { from: now, target: v, t0: t, tr };
    }
}

impl Device for SoftStart {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.th.want(vrel(a.x, self.n[0], self.n[2])) != self.th.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let v = vrel(a.x, self.n[0], self.n[2]);
        if a.dc {
            // starts from 0 V at t = 0 (the ramp begins with the transient)
            self.th.init(v);
            self.out.edge = if self.th.state { Edge { from: 0.0, target: self.vset, t0: 0.0, tr: self.tss } } else { Edge::new(0.0, self.tss) };
            return false;
        }
        match self.th.update(v) {
            Some(true) => {
                self.ramp(a.t, self.vset, self.tss);
                true
            }
            Some(false) => {
                self.ramp(a.t, 0.0, self.tdis);
                true
            }
            None => false,
        }
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.out.edge.next_breakpoint(t)
    }
    // the ramp is resolved with 20 steps while it runs; afterwards the output is flat and the
    // step is free (a fixed tss / 20 limit made a 1 ps soft start cost 4e7 steps per 2 us)
    fn has_step_limit(&self) -> bool {
        true
    }
    fn step_limit(&self, t: f64) -> f64 {
        let e = &self.out.edge;
        if t < e.t0 + e.tr && e.from != e.target {
            e.tr / 20.0
        } else {
            f64::INFINITY
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.lk[0].current(x);
        let o = self.out.current(x, self.t);
        out[0] = i;
        out[1] = o;
        out[2] = -(i + o);
    }
    fn save(&self) -> Vec<f64> {
        let e = &self.out.edge;
        vec![self.th.state as u8 as f64, e.from, e.target, e.t0, e.tr]
    }
    fn restore(&mut self, s: &[f64]) {
        // a ramp in progress continues (its start time is absolute)
        if let [th, from, target, t0, tr] = s {
            self.th.state = *th != 0.0;
            self.out.edge = Edge { from: *from, target: *target, t0: *t0, tr: *tr };
        }
    }
}

// ================================================================ uvlo

pub struct Uvlo {
    n: [usize; 3], // in, out, gnd
    io: Io,
    th: Thresh,
    tpd: f64,
    out: LvlOut,
    lk: Vec<Leak>,
    t: f64,
}

impl Uvlo {
    pub fn new(p: &Part) -> Uvlo {
        let io = Io::new(p);
        let von = p.num("von", 4.5);
        let voff = p.num("voff", von - 0.5);
        Uvlo {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            io,
            th: Thresh::with(voff, von),
            tpd: p.num("tpd", 1e-7).max(0.0),
            out: LvlOut::new(p.nets[1], p.nets[2], io.rout, io.tr),
            lk: Vec::new(),
            t: 0.0,
        }
    }
}

impl Device for Uvlo {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.th.want(vrel(a.x, self.n[0], self.n[2])) != self.th.state
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let v = vrel(a.x, self.n[0], self.n[2]);
        let vhi = self.io.vhi;
        if a.dc {
            self.th.state = v >= self.th.hi;
            let lv = if self.th.state { vhi } else { 0.0 };
            let ch = self.out.edge.target != lv;
            self.out.set(a.t, lv, true);
            return ch;
        }
        if let Some(h) = self.th.update(v) {
            self.out.edge.go_delayed(a.t, self.tpd, if h { vhi } else { 0.0 });
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.out.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.lk[0].current(x);
        let o = self.out.current(x, self.t);
        out[0] = i;
        out[1] = o;
        out[2] = -(i + o);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("ok", self.th.state));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.th.state as u8 as f64, self.out.edge.target]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [th, o] = s {
            self.th.state = *th != 0.0;
            self.out.hold(*o);
        }
    }
}

// ================================================================ ocp

pub struct Ocp {
    n: [usize; 3], // cs, out, gnd
    io: Io,
    vth: f64,
    tdelay: f64,
    latch: bool,
    tretry: f64,
    invert: bool,
    out: LvlOut,
    lk: Vec<Leak>,
    over_since: Option<f64>,
    fault: bool,
    retry_at: f64,
    t: f64,
}

impl Ocp {
    pub fn new(p: &Part) -> Ocp {
        let io = Io::new(p);
        Ocp {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            io,
            vth: p.num("vth", 0.1),
            tdelay: p.num("tdelay", 1e-6).max(0.0),
            latch: p.num("latch", 1.0) != 0.0,
            tretry: p.num("tretry", 1e-3).max(1e-9),
            invert: p.num("invert", 0.0) != 0.0,
            out: LvlOut::new(p.nets[1], p.nets[2], io.rout, io.tr),
            lk: Vec::new(),
            over_since: None,
            fault: false,
            retry_at: f64::INFINITY,
            t: 0.0,
        }
    }
    fn level(&self) -> f64 {
        if self.fault != self.invert {
            self.io.vhi
        } else {
            0.0
        }
    }
    fn over(&self, x: &[f64]) -> bool {
        vrel(x, self.n[0], self.n[2]) >= self.vth
    }
}

impl Device for Ocp {
    fn setup(&mut self, s: &mut Setup) {
        self.lk = leaks(s, &[self.n[0]], self.n[2]);
        self.out.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.lk[0].load(cx);
        self.out.load(cx);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.over(a.x) != self.over_since.is_some()
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let over = self.over(a.x);
        let mut ch = false;
        if a.dc {
            self.out.set(a.t, self.level(), true);
            return false;
        }
        match (over, self.over_since) {
            (true, None) => self.over_since = Some(a.t),
            (false, Some(_)) => self.over_since = None,
            _ => {}
        }
        if let Some(t0) = self.over_since {
            if !self.fault && reached(a.t, t0 + self.tdelay) {
                self.fault = true;
                self.retry_at = if self.latch { f64::INFINITY } else { a.t + self.tretry };
                ch = true;
            }
        }
        if self.fault && reached(a.t, self.retry_at) {
            self.fault = false;
            self.retry_at = f64::INFINITY;
            self.over_since = if over { Some(a.t) } else { None };
            ch = true;
        }
        if ch {
            self.out.set(a.t, self.level(), false);
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut c = [f64::INFINITY; 2];
        if let Some(t0) = self.over_since {
            if !self.fault {
                c[0] = t0 + self.tdelay;
            }
        }
        if self.fault {
            c[1] = self.retry_at;
        }
        next_after(t, &c).min(self.out.edge.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.lk[0].current(x);
        let o = self.out.current(x, self.t);
        out[0] = i;
        out[1] = o;
        out[2] = -(i + o);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("fault", self.fault));
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("fault", self.fault as u8 as f64));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.over_since.unwrap_or(f64::NAN), self.fault as u8 as f64, self.retry_at]
    }
    fn restore(&mut self, s: &[f64]) {
        // a topology edit keeps a latched fault (only a parameter change clears it, see update)
        if let [over, fault, retry] = s {
            self.over_since = if over.is_nan() { None } else { Some(*over) };
            self.fault = *fault != 0.0;
            self.retry_at = *retry;
            let lv = self.level();
            self.out.hold(lv);
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        // a parameter change (e.g. the UI's reset) clears a latched fault
        let n = Ocp::new(p);
        *self = Ocp { out: self.out, lk: std::mem::take(&mut self.lk), t: self.t, ..n };
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A filter part on the nets in, out and ground.
    fn part(p: serde_json::Value) -> Part {
        Part { id: "U1".into(), kind: "filter".into(), variant: None, pins: vec![[0, 0], [4, 0], [0, 4]], nets: vec![1, 2, 0], p: p.as_object().cloned().unwrap_or_default() }
    }

    #[test]
    fn biquad_coeff_entries_are_not_dropped() {
        // absent coeffs: the default all-pass section (class a)
        assert!(Filter::new(&part(serde_json::json!({"kind": "biquad"}))).is_ok());
        assert!(Filter::new(&part(serde_json::json!({"kind": "biquad", "coeffs": [[1.0, 0.0, 0.0, 0.0, 0.0]]}))).is_ok());
        // a section that is not a number list used to be dropped, so the filter ran with fewer sections
        let bad = serde_json::json!({"kind": "biquad", "coeffs": [[1.0, 0.0, 0.0, 0.0, 0.0], ["1", 0.0, 0.0, 0.0, 0.0]]});
        match Filter::new(&part(bad)) {
            Ok(_) => panic!("a section that is not a number list must be refused"),
            Err(d) => {
                assert_eq!(d.code, crate::diag::codes::E_PARAM);
                assert!(d.message.contains("U1") && d.message.contains("coeffs"), "{}", d.message);
            }
        }
    }
}
