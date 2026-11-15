//! Interface ICs (DEVICES_EXT B8 `lvlshift`, B9 `rs485`, `can`, `rs232`,
//! `isolator`). Every output is a common::Drive referenced to the part's
//! own supply pins (KCL holds: output current comes from VCC / GND, or from
//! V+ / V- for RS-232 drivers); logic inputs are read against the family
//! threshold of their own side and located as events.

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::{DcInfo, GND};
use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, FdBlock, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const LS_VARIANTS: &[&str] = &["1t45", "2t45", "txs2", "txs8"];
pub const CAN_VARIANTS: &[&str] = &["5v", "3v3"];
pub const RS232_VARIANTS: &[&str] = &["max232", "max3232"];
pub const ISO_VARIANTS: &[&str] = &["2ch", "4ch", "i2c"];

const P_1T45: &[&str] = &["VCCA", "GND", "A", "B", "DIR", "VCCB"];
const P_2T45: &[&str] = &["VCCA", "A1", "A2", "GND", "DIR", "B2", "B1", "VCCB"];
const P_TXS2: &[&str] = &["VCCA", "VCCB", "OE", "GND", "A1", "A2", "B1", "B2"];
const P_TXS8: &[&str] = &[
    "VCCA", "VCCB", "OE", "GND", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8",
];
const P_485: &[&str] = &["RO", "nRE", "DE", "DI", "GND", "A", "B", "VCC"];
const P_CAN5: &[&str] = &["TXD", "GND", "VCC", "RXD", "VREF", "CANL", "CANH", "S"];
const P_CAN3: &[&str] = &["D", "GND", "VCC", "R", "VREF", "CANL", "CANH", "RS"];
const P_232: &[&str] = &["C1+", "V+", "C1-", "C2+", "C2-", "V-", "T2OUT", "R2IN", "R2OUT", "T2IN", "T1IN", "R1OUT", "R1IN", "T1OUT", "GND", "VCC"];
const P_ISO2: &[&str] = &["VCC1", "INA", "INB", "GND1", "GND2", "OUTB", "OUTA", "VCC2"];
const P_ISO4: &[&str] = &["VCC1", "GND1", "INA", "INB", "INC", "IND", "EN2", "GND2", "OUTD", "OUTC", "OUTB", "OUTA", "VCC2"];
const P_ISOI2C: &[&str] = &["VCC1", "SDA1", "SCL1", "GND1", "GND2", "SCL2", "SDA2", "VCC2"];

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match (kind, variant) {
        ("lvlshift", Some("1t45")) => P_1T45,
        ("lvlshift", Some("2t45")) => P_2T45,
        ("lvlshift", Some("txs8")) => P_TXS8,
        ("lvlshift", _) => P_TXS2,
        ("rs485", _) => P_485,
        ("can", Some("3v3")) => P_CAN3,
        ("can", _) => P_CAN5,
        ("rs232", _) => P_232,
        ("isolator", Some("4ch")) => P_ISO4,
        ("isolator", Some("i2c")) => P_ISOI2C,
        ("isolator", _) => P_ISO2,
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match pin_names(kind, variant)?.len() {
        6 => &[6],
        8 => &[8],
        13 => &[13],
        16 => &[16],
        _ => &[20],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "lvlshift" => vec![ge0("tpd"), gt0("r_pu")],
        "rs485" => vec![gt0("vod"), gt0("rout"), gt0("vth"), gt0("rin"), ge0("tpd"), range("failsafe", 0.0, 1.0)],
        "can" => vec![gt0("v_dom"), gt0("rin"), gt0("vth"), ge0("tpd")],
        "rs232" => vec![gt0("v_pump"), gt0("rout_pump"), gt0("rin"), gt0("vth")],
        "isolator" => vec![ge0("tpd"), range("fail_high", 0.0, 1.0), ge0("icc")],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed: &[&str] = match p.kind.as_str() {
        "lvlshift" => LS_VARIANTS,
        "can" => CAN_VARIANTS,
        "rs232" => RS232_VARIANTS,
        "isolator" => ISO_VARIANTS,
        _ => &[],
    };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
        }
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    let names = pin_names(&p.kind, p.variant.as_deref())?;
    let n = p.pins.len().min(names.len());
    let idx = |s: &str| names.iter().position(|x| *x == s);
    let groups = if p.kind == "isolator" {
        // two galvanically separate sides
        let side = |k: usize| {
            let nm = names[k];
            nm.ends_with('1') || nm.starts_with("IN")
        };
        vec![(0..n).filter(|&k| side(k)).collect(), (0..n).filter(|&k| !side(k)).collect()]
    } else if p.kind == "rs232" {
        // charge-pump capacitor pins are not modelled: no DC path through them
        vec![(0..n).filter(|&k| !names[k].starts_with("C")).collect()]
    } else {
        vec![(0..n).collect()]
    };
    let mut optional = Vec::new();
    if p.kind == "rs232" {
        for s in ["C1+", "C1-", "C2+", "C2-"] {
            optional.extend(idx(s));
        }
    }
    if p.kind == "can" {
        optional.extend(idx("VREF"));
    }
    let _ = GND;
    Some(DcInfo { groups, vbranches: vec![], ibranches: vec![], optional })
}

/// One driven output: Drive plus level / enable edges.
struct Out {
    d: Drive,
    pin: usize,
    lvl: Edge,
    en: Edge,
    r: f64,
}

impl Out {
    fn new(o: usize, h: usize, l: usize, pin: usize, r: f64, tr: f64) -> Out {
        Out { d: Drive::new(o, h, l), pin, lvl: Edge::new(0.0, tr), en: Edge::new(0.0, tr), r }
    }
    fn gw(&self, t: f64) -> (f64, f64) {
        (self.en.value(t) / self.r + 1e-12, self.lvl.value(t))
    }
    fn set(&mut self, t: f64, lvl: bool, en: bool, dc: bool, delay: f64) -> bool {
        let (l, e) = (lvl as u8 as f64, en as u8 as f64);
        if self.lvl.target == l && self.en.target == e {
            return false;
        }
        if dc {
            self.lvl = Edge { from: l, target: l, t0: -1.0, tr: self.lvl.tr };
            self.en = Edge { from: e, target: e, t0: -1.0, tr: self.en.tr };
        } else {
            self.lvl.go_delayed(t, delay, l);
            self.en.go_delayed(t, delay, e);
        }
        true
    }
    fn bp(&self, t: f64) -> f64 {
        self.lvl.next_breakpoint(t).min(self.en.next_breakpoint(t))
    }
}

fn supply_load(g: &G2, cx: &mut LoadCtx, icc: f64) {
    let v = g.v(cx.x);
    let th = (v / 0.2).cr_tanh();
    let gg = icc * (1.0 - th * th) / 0.2;
    g.conductance(cx, gg);
    g.current(cx, icc * th - gg * v);
}

fn supply_i(g: &G2, x: &[f64], icc: f64) -> f64 {
    icc * (g.v(x) / 0.2).cr_tanh()
}

// --------------------------------------------------------------- lvlshift

pub struct LvlShift {
    nets: Vec<usize>,
    /// (A pin, B pin) per channel.
    ch: Vec<(usize, usize)>,
    vcca: usize,
    vccb: usize,
    gnd: usize,
    dir: Option<usize>,
    oe: Option<usize>,
    txs: bool,
    outs: Vec<Out>,
    pass: Vec<FdBlock>,
    pulls: Vec<(G2, usize, usize)>,
    r_pu: f64,
    tpd: f64,
    bits: u64,
    en_pass: Edge,
    sa: G2,
    sb: G2,
    t_acc: f64,
}

impl LvlShift {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let v = p.variant.as_deref().unwrap_or("txs2");
        if !LS_VARIANTS.contains(&v) {
            return Err(variant_err(p, LS_VARIANTS));
        }
        let names = pin_names("lvlshift", Some(v)).unwrap();
        let idx = |s: &str| names.iter().position(|x| *x == s).unwrap();
        let nch = match v {
            "1t45" => 1,
            "2t45" | "txs2" => 2,
            _ => 8,
        };
        let ch: Vec<(usize, usize)> = if nch == 1 { vec![(idx("A"), idx("B"))] } else { (1..=nch).map(|k| (idx(&format!("A{k}")), idx(&format!("B{k}")))).collect() };
        let txs = v.starts_with("txs");
        let (vcca, vccb, gnd) = (idx("VCCA"), idx("VCCB"), idx("GND"));
        let n = &p.nets;
        let mut outs = Vec::new();
        if !txs {
            for &(a, b) in &ch {
                outs.push(Out::new(n[a], n[vcca], n[gnd], a, 15.0, 2e-9));
                outs.push(Out::new(n[b], n[vccb], n[gnd], b, 15.0, 2e-9));
            }
        }
        Ok(Box::new(LvlShift {
            nets: n.clone(),
            ch,
            vcca,
            vccb,
            gnd,
            dir: (!txs).then(|| idx("DIR")),
            oe: txs.then(|| idx("OE")),
            txs,
            outs,
            pass: Vec::new(),
            pulls: Vec::new(),
            r_pu: p.num("r_pu", 10e3),
            tpd: p.num("tpd", 5e-9),
            bits: 0,
            en_pass: Edge::new(1.0, 2e-9),
            sa: G2::default(),
            sb: G2::default(),
            t_acc: 0.0,
        }))
    }
    fn v(&self, x: &[f64], pin: usize) -> f64 {
        x[self.nets[pin]] - x[self.nets[self.gnd]]
    }
    /// Bits: 0 = DIR / OE, then per channel A level (2k+1) and B level (2k+2).
    fn read(&self, x: &[f64]) -> u64 {
        let va = self.v(x, self.vcca);
        let vb = self.v(x, self.vccb);
        let fa = Family::Lvc.vth(va.max(0.0));
        let fb = Family::Lvc.vth(vb.max(0.0));
        let mut bits = 0u64;
        let ctl = self.dir.or(self.oe).unwrap();
        if self.v(x, ctl) > fa {
            bits |= 1;
        }
        for (k, &(a, b)) in self.ch.iter().enumerate() {
            if self.v(x, a) > fa {
                bits |= 1 << (2 * k + 1);
            }
            if self.v(x, b) > fb {
                bits |= 1 << (2 * k + 2);
            }
        }
        bits
    }
}

/// TXS pass FET: i(A -> B) = g (va - vb), g = gon sigma((vcca - 0.6 - min(va, vb)) / 0.05).
fn txs_pass(v: &[f64], i: &mut [f64]) {
    let (va, vb, vcc, en) = (v[0], v[1], v[2], v[3]);
    let m = crate::num::smin(va, vb, 0.02);
    let g = en.clamp(0.0, 1.0) * (1.0 / 20.0) * crate::num::sigmoid((vcc - 0.6 - m) / 0.05) + 1e-9;
    let ia = g * (va - vb);
    i[0] = ia;
    i[1] = -ia;
}

impl Device for LvlShift {
    fn setup(&mut self, s: &mut Setup) {
        for o in self.outs.iter_mut() {
            o.d.setup(s);
        }
        let n = &self.nets;
        self.sa = G2::new(s, n[self.vcca], n[self.gnd]);
        self.sb = G2::new(s, n[self.vccb], n[self.gnd]);
        if self.txs {
            let en = s.internal("pass enable");
            for &(a, b) in &self.ch {
                self.pass.push(FdBlock::new(s, &[n[a], n[b], n[self.vcca], en]));
                self.pulls.push((G2::new(s, n[a], n[self.vcca]), a, self.vcca));
                self.pulls.push((G2::new(s, n[b], n[self.vccb]), b, self.vccb));
            }
            // the enable node holds the OE level (0..1) as a voltage
            self.pulls.push((G2::new(s, en, 0), usize::MAX, usize::MAX));
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        supply_load(&self.sa, cx, 1e-6);
        supply_load(&self.sb, cx, 1e-6);
        for o in &self.outs {
            let (g, w) = o.gw(cx.t);
            o.d.load(cx, g, w, 0.0);
        }
        if self.txs {
            let gpu = 1.0 / self.r_pu;
            let e = self.en_pass.value(cx.t);
            for (g, a, _) in &self.pulls {
                if *a == usize::MAX {
                    // en node = e (1 S to ground with source e)
                    g.conductance(cx, 1.0);
                    g.current(cx, -e);
                } else {
                    g.conductance(cx, gpu);
                }
            }
            for f in self.pass.iter_mut() {
                f.load(cx, txs_pass);
            }
        }
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.read(a.x) != self.bits
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.t_acc = t;
        let b = self.read(a.x);
        if b == self.bits && !a.dc {
            return false;
        }
        self.bits = b;
        let ctl = b & 1 == 1;
        let mut ch = false;
        if self.txs {
            let v = ctl as u8 as f64;
            if self.en_pass.target != v {
                if a.dc {
                    self.en_pass = Edge { from: v, target: v, t0: -1.0, tr: 2e-9 };
                } else {
                    self.en_pass.go(t, v);
                }
                ch = true;
            }
            return ch;
        }
        // DIR high: A -> B
        for k in 0..self.ch.len() {
            let la = b >> (2 * k + 1) & 1 == 1;
            let lb = b >> (2 * k + 2) & 1 == 1;
            let (oa, ob) = (2 * k, 2 * k + 1);
            let tpd = self.tpd;
            ch |= self.outs[ob].set(t, la, ctl, a.dc, tpd);
            ch |= self.outs[oa].set(t, lb, !ctl, a.dc, tpd);
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.outs.iter().map(|o| o.bp(t)).fold(self.en_pass.next_breakpoint(t), f64::min)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let (ia, ib) = (supply_i(&self.sa, x, 1e-6), supply_i(&self.sb, x, 1e-6));
        out[self.vcca] += ia;
        out[self.vccb] += ib;
        out[self.gnd] -= ia + ib;
        for o in &self.outs {
            let (g, w) = o.gw(self.t_acc);
            let (i, ih, il) = o.d.currents(x, g, w, 0.0);
            out[o.pin] += i;
            let hp = if o.d.h == self.nets[self.vcca] { self.vcca } else { self.vccb };
            out[hp] += ih;
            out[self.gnd] += il;
        }
        if self.txs {
            let gpu = 1.0 / self.r_pu;
            for (g, a, b) in &self.pulls {
                if *a != usize::MAX {
                    let i = g.v(x) * gpu;
                    out[*a] += i;
                    out[*b] -= i;
                }
            }
            let e = self.en_pass.value(self.t_acc);
            let mut iv = [0.0; 2];
            for &(a, b) in &self.ch {
                txs_pass(&[x[self.nets[a]], x[self.nets[b]], x[self.nets[self.vcca]], e], &mut iv);
                out[a] += iv[0];
                out[b] += iv[1];
            }
        }
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("dir_or_oe", (self.bits & 1) as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("io", (2 * self.ch.len() + 1) as u8, self.bits));
    }
}

// ------------------------------------------------------------------ rs485

pub struct Rs485 {
    n: Vec<usize>,
    a: Out,
    b: Out,
    ro: Out,
    bias: [G2; 4],
    sup: G2,
    vod: f64,
    vth: f64,
    rin: f64,
    tpd: f64,
    failsafe: bool,
    bits: u8,
    t_acc: f64,
}

impl Rs485 {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let n = p.nets.clone();
        let rout = p.num("rout", 25.0);
        Ok(Box::new(Rs485 {
            a: Out::new(n[5], n[7], n[4], 5, rout, 5e-9),
            b: Out::new(n[6], n[7], n[4], 6, rout, 5e-9),
            ro: Out::new(n[0], n[7], n[4], 0, 50.0, 5e-9),
            n,
            bias: [G2::default(); 4],
            sup: G2::default(),
            // `vod` is the differential output into the 54 ohm the standard loads it with (DEVICES_EXT B9, TIA-485): the
            // source behind the two rout is that much higher (beta W1-18)
            vod: p.num("vod", 2.0) * (RS485_LOAD + 2.0 * rout) / RS485_LOAD,
            vth: p.num("vth", 0.2),
            rin: p.num("rin", 12e3),
            tpd: p.num("tpd", 50e-9),
            failsafe: p.num("failsafe", 0.0) >= 0.5,
            bits: 0,
            t_acc: 0.0,
        }))
    }
    /// bits: 0 DI, 1 DE, 2 nRE, 3 receiver (A - B > vth)
    fn read(&self, x: &[f64]) -> u8 {
        let g = x[self.n[4]];
        let vcc = x[self.n[7]] - g;
        let th = 0.5 * vcc;
        let mut b = 0u8;
        for (k, pin) in [3usize, 2, 1].iter().enumerate() {
            if x[self.n[*pin]] - g > th {
                b |= 1 << k;
            }
        }
        let vd = x[self.n[5]] - x[self.n[6]];
        let was = self.bits >> 3 & 1 == 1;
        let th = if self.failsafe { -0.1 } else { 0.0 } + self.vth * if was { -0.5 } else { 0.5 };
        if vd > th {
            b |= 8;
        }
        b
    }
    fn c(&self, t: f64, sign: f64) -> f64 {
        // A = mid + vod/2 when DI high
        let s = self.a.lvl.value(t);
        sign * (s - 0.5) * self.vod
    }
}

impl Device for Rs485 {
    fn setup(&mut self, s: &mut Setup) {
        self.a.d.setup(s);
        self.b.d.setup(s);
        self.ro.d.setup(s);
        let n = &self.n;
        self.bias = [G2::new(s, n[5], n[7]), G2::new(s, n[5], n[4]), G2::new(s, n[6], n[7]), G2::new(s, n[6], n[4])];
        self.sup = G2::new(s, n[7], n[4]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let t = cx.t;
        let ga = self.a.en.value(t) / self.a.r + 1e-12;
        self.a.d.load(cx, ga, 0.5, self.c(t, 1.0));
        self.b.d.load(cx, ga, 0.5, self.c(t, -1.0));
        let (g, w) = self.ro.gw(t);
        self.ro.d.load(cx, g, w, 0.0);
        for b in &self.bias {
            b.conductance(cx, 0.5 / self.rin);
        }
        supply_load(&self.sup, cx, 0.3e-3);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.read(a.x) != self.bits
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        let b = self.read(a.x);
        if b == self.bits && !a.dc {
            return false;
        }
        self.bits = b;
        let (di, de, nre, rx) = (b & 1 == 1, b & 2 == 2, b & 4 == 4, b & 8 == 8);
        let mut ch = self.a.set(a.t, di, de, a.dc, self.tpd);
        ch |= self.b.set(a.t, di, de, a.dc, self.tpd);
        ch |= self.ro.set(a.t, rx, !nre, a.dc, self.tpd);
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.a.bp(t).min(self.b.bp(t)).min(self.ro.bp(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let t = self.t_acc;
        let ga = self.a.en.value(t) / self.a.r + 1e-12;
        for (o, c) in [(&self.a, self.c(t, 1.0)), (&self.b, self.c(t, -1.0))] {
            let (i, ih, il) = o.d.currents(x, ga, 0.5, c);
            out[o.pin] += i;
            out[7] += ih;
            out[4] += il;
        }
        let (g, w) = self.ro.gw(t);
        let (i, ih, il) = self.ro.d.currents(x, g, w, 0.0);
        out[0] += i;
        out[7] += ih;
        out[4] += il;
        for (k, b) in self.bias.iter().enumerate() {
            let i = b.v(x) * 0.5 / self.rin;
            let (p, q) = [(5, 7), (5, 4), (6, 7), (6, 4)][k];
            out[p] += i;
            out[q] -= i;
        }
        let is = supply_i(&self.sup, x, 0.3e-3);
        out[7] += is;
        out[4] -= is;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("vab", x[self.n[5]] - x[self.n[6]]));
        out.push(("ro", ((self.bits >> 3) & 1) as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("RO", self.bits & 8 == 8));
    }
}

// -------------------------------------------------------------------- can

/// Driver resistance of each CAN line, and the bus load `v_dom` is stated into (two 120 ohm terminations).
const CAN_ROUT: f64 = 25.0;
const CAN_LOAD: f64 = 60.0;
/// The load the RS-485 `vod` is stated into (TIA-485 test load, two 120 ohm terminations and 32 unit loads).
const RS485_LOAD: f64 = 54.0;

pub struct Can {
    n: Vec<usize>,
    h: Out,
    l: Out,
    rx: Out,
    vref: Out,
    sup: G2,
    v_dom: f64,
    rin: f64,
    vth: f64,
    tpd: f64,
    bits: u8,
    t_acc: f64,
}

impl Can {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !CAN_VARIANTS.contains(&v)) {
            return Err(variant_err(p, CAN_VARIANTS));
        }
        let n = p.nets.clone();
        let rin = p.num("rin", 25e3);
        Ok(Box::new(Can {
            h: Out::new(n[6], n[2], n[1], 6, CAN_ROUT, 20e-9),
            l: Out::new(n[5], n[2], n[1], 5, CAN_ROUT, 20e-9),
            rx: Out::new(n[3], n[2], n[1], 3, 50.0, 5e-9),
            vref: Out::new(n[4], n[2], n[1], 4, 10e3, 1e-9),
            n,
            sup: G2::default(),
            // `v_dom` is CANH - CANL into the 60 ohm of a terminated bus (DEVICES_EXT B9, ISO 11898-2): the source behind the
            // two 25 ohm lines is that much higher (beta W1-16)
            v_dom: p.num("v_dom", 2.0) * (CAN_LOAD + 2.0 * CAN_ROUT) / CAN_LOAD,
            rin,
            vth: p.num("vth", 0.7),
            tpd: p.num("tpd", 100e-9),
            bits: 0,
            t_acc: 0.0,
        }))
    }
    /// bits: 0 TXD, 1 S, 2 bus dominant (CANH - CANL > vth)
    fn read(&self, x: &[f64]) -> u8 {
        let g = x[self.n[1]];
        let th = 0.5 * (x[self.n[2]] - g);
        let mut b = 0;
        if x[self.n[0]] - g > th {
            b |= 1;
        }
        if x[self.n[7]] - g > th {
            b |= 2;
        }
        if x[self.n[6]] - x[self.n[5]] > self.vth {
            b |= 4;
        }
        b
    }
    /// Driver (g, c) for a line: dominant blend d in 0..1 moves g from 1/rin to 1/25 and the
    /// offset to +-v_dom/2 around VCC/2.
    fn line(&self, t: f64, sign: f64) -> (f64, f64) {
        let d = self.h.en.value(t);
        let g = (1.0 - d) / self.rin + d / CAN_ROUT;
        (g, sign * d * 0.5 * self.v_dom)
    }
}

impl Device for Can {
    fn setup(&mut self, s: &mut Setup) {
        self.h.d.setup(s);
        self.l.d.setup(s);
        self.rx.d.setup(s);
        self.vref.d.setup(s);
        self.sup = G2::new(s, self.n[2], self.n[1]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let t = cx.t;
        let (g, c) = self.line(t, 1.0);
        self.h.d.load(cx, g, 0.5, c);
        let (g, c) = self.line(t, -1.0);
        self.l.d.load(cx, g, 0.5, c);
        let (g, w) = self.rx.gw(t);
        self.rx.d.load(cx, g, w, 0.0);
        self.vref.d.load(cx, 1.0 / 10e3, 0.5, 0.0);
        supply_load(&self.sup, cx, 5e-3);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.read(a.x) != self.bits
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        let b = self.read(a.x);
        if b == self.bits && !a.dc {
            return false;
        }
        self.bits = b;
        let dominant = b & 1 == 0 && b & 2 == 0;
        // the h "en" edge carries the dominant blend for both lines
        let mut ch = self.h.set(a.t, true, dominant, a.dc, self.tpd);
        ch |= self.rx.set(a.t, b & 4 == 0, true, a.dc, self.tpd);
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.h.bp(t).min(self.rx.bp(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let t = self.t_acc;
        for (o, sgn) in [(&self.h, 1.0), (&self.l, -1.0)] {
            let (g, c) = self.line(t, sgn);
            let (i, ih, il) = o.d.currents(x, g, 0.5, c);
            out[o.pin] += i;
            out[2] += ih;
            out[1] += il;
        }
        let (g, w) = self.rx.gw(t);
        let (i, ih, il) = self.rx.d.currents(x, g, w, 0.0);
        out[3] += i;
        out[2] += ih;
        out[1] += il;
        let (i, ih, il) = self.vref.d.currents(x, 1.0 / 10e3, 0.5, 0.0);
        out[4] += i;
        out[2] += ih;
        out[1] += il;
        let is = supply_i(&self.sup, x, 5e-3);
        out[2] += is;
        out[1] -= is;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("vdiff", x[self.n[6]] - x[self.n[5]]));
        out.push(("dominant", ((self.bits >> 2) & 1) as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("dominant", self.bits & 4 == 4));
    }
}

// ------------------------------------------------------------------ rs232

pub struct Rs232 {
    n: Vec<usize>,
    vp: Out,
    vm: Out,
    tx: [Out; 2],
    rx: [Out; 2],
    rin: [G2; 2],
    sup: G2,
    v_pump: f64,
    rinv: f64,
    vth: f64,
    bits: u8,
    t_acc: f64,
}

// pin indices
const T1IN: usize = 10;
const T2IN: usize = 9;
const T1OUT: usize = 13;
const T2OUT: usize = 6;
const R1IN: usize = 12;
const R2IN: usize = 7;
const R1OUT: usize = 11;
const R2OUT: usize = 8;
const VP: usize = 1;
const VM: usize = 5;
const G232: usize = 14;
const VCC232: usize = 15;

impl Rs232 {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !RS232_VARIANTS.contains(&v)) {
            return Err(variant_err(p, RS232_VARIANTS));
        }
        let n = p.nets.clone();
        let rp = p.num("rout_pump", 200.0);
        Ok(Box::new(Rs232 {
            vp: Out::new(n[VP], n[VCC232], n[G232], VP, rp, 1e-6),
            vm: Out::new(n[VM], n[VCC232], n[G232], VM, rp, 1e-6),
            tx: [Out::new(n[T1OUT], n[VP], n[VM], T1OUT, 300.0, 1e-6), Out::new(n[T2OUT], n[VP], n[VM], T2OUT, 300.0, 1e-6)],
            rx: [Out::new(n[R1OUT], n[VCC232], n[G232], R1OUT, 50.0, 10e-9), Out::new(n[R2OUT], n[VCC232], n[G232], R2OUT, 50.0, 10e-9)],
            n,
            rin: [G2::default(); 2],
            sup: G2::default(),
            v_pump: p.num("v_pump", 0.0),
            rinv: p.num("rin", 5e3),
            vth: p.num("vth", 1.3),
            bits: 0,
            t_acc: 0.0,
        }))
    }
    /// bits: 0 T1IN, 1 T2IN, 2 R1IN high, 3 R2IN high
    fn read(&self, x: &[f64]) -> u8 {
        let g = x[self.n[G232]];
        let mut b = 0;
        if x[self.n[T1IN]] - g > 1.4 {
            b |= 1;
        }
        if x[self.n[T2IN]] - g > 1.4 {
            b |= 2;
        }
        for (k, pin) in [R1IN, R2IN].iter().enumerate() {
            let was = self.bits >> (2 + k) & 1 == 1;
            let th = self.vth + if was { -0.25 } else { 0.25 };
            if x[self.n[*pin]] - g > th {
                b |= 4 << k;
            }
        }
        b
    }
    /// Pump (w, c): V+ = 2 VCC - 1 (or v_pump), V- = -(V+).
    fn pump(&self, x_vcc: Option<f64>, plus: bool) -> (f64, f64) {
        let _ = x_vcc;
        if self.v_pump > 0.0 {
            // fixed magnitude: target = vgnd +- v_pump (w = 0)
            (0.0, if plus { self.v_pump } else { -self.v_pump })
        } else if plus {
            (2.0, -1.0)
        } else {
            (-2.0, 1.0)
        }
    }
    fn tx_wc(o: &Out, t: f64) -> (f64, f64) {
        // high (V+ - 1) when the level is 1, low (V- + 1) when 0
        let s = o.lvl.value(t);
        (s, 1.0 - 2.0 * s)
    }
}

impl Device for Rs232 {
    fn setup(&mut self, s: &mut Setup) {
        self.vp.d.setup(s);
        self.vm.d.setup(s);
        for o in self.tx.iter_mut().chain(self.rx.iter_mut()) {
            o.d.setup(s);
        }
        self.rin = [G2::new(s, self.n[R1IN], self.n[G232]), G2::new(s, self.n[R2IN], self.n[G232])];
        self.sup = G2::new(s, self.n[VCC232], self.n[G232]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let t = cx.t;
        let (w, c) = self.pump(None, true);
        self.vp.d.load(cx, 1.0 / self.vp.r, w, c);
        let (w, c) = self.pump(None, false);
        self.vm.d.load(cx, 1.0 / self.vm.r, w, c);
        for o in &self.tx {
            let (w, c) = Self::tx_wc(o, t);
            o.d.load(cx, 1.0 / o.r, w, c);
        }
        for o in &self.rx {
            let (g, w) = o.gw(t);
            o.d.load(cx, g, w, 0.0);
        }
        for r in &self.rin {
            r.conductance(cx, 1.0 / self.rinv);
        }
        supply_load(&self.sup, cx, 4e-3);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.read(a.x) != self.bits
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        let b = self.read(a.x);
        if b == self.bits && !a.dc {
            return false;
        }
        self.bits = b;
        let mut ch = false;
        // drivers and receivers invert
        ch |= self.tx[0].set(a.t, b & 1 == 0, true, a.dc, 0.0);
        ch |= self.tx[1].set(a.t, b & 2 == 0, true, a.dc, 0.0);
        ch |= self.rx[0].set(a.t, b & 4 == 0, true, a.dc, 100e-9);
        ch |= self.rx[1].set(a.t, b & 8 == 0, true, a.dc, 100e-9);
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.tx.iter().chain(self.rx.iter()).map(|o| o.bp(t)).fold(f64::INFINITY, f64::min)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let t = self.t_acc;
        for (o, plus) in [(&self.vp, true), (&self.vm, false)] {
            let (w, c) = self.pump(None, plus);
            let (i, ih, il) = o.d.currents(x, 1.0 / o.r, w, c);
            out[o.pin] += i;
            out[VCC232] += ih;
            out[G232] += il;
        }
        for o in &self.tx {
            let (w, c) = Self::tx_wc(o, t);
            let (i, ih, il) = o.d.currents(x, 1.0 / o.r, w, c);
            out[o.pin] += i;
            out[VP] += ih;
            out[VM] += il;
        }
        for o in &self.rx {
            let (g, w) = o.gw(t);
            let (i, ih, il) = o.d.currents(x, g, w, 0.0);
            out[o.pin] += i;
            out[VCC232] += ih;
            out[G232] += il;
        }
        for (r, pin) in self.rin.iter().zip([R1IN, R2IN]) {
            let i = r.v(x) / self.rinv;
            out[pin] += i;
            out[G232] -= i;
        }
        let is = supply_i(&self.sup, x, 4e-3);
        out[VCC232] += is;
        out[G232] -= is;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("v+", x[self.n[VP]] - x[self.n[G232]]));
        out.push(("v-", x[self.n[VM]] - x[self.n[G232]]));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("in", 4, self.bits as u64));
    }
}

// --------------------------------------------------------------- isolator

pub struct Isolator {
    n: Vec<usize>,
    /// (input pin, output pin, side of the output: 2 for INx -> OUTx)
    chans: Vec<(usize, usize)>,
    outs: Vec<Out>,
    side1: Vec<bool>,
    vcc1: usize,
    gnd1: usize,
    vcc2: usize,
    gnd2: usize,
    en2: Option<usize>,
    i2c: bool,
    s1: G2,
    s2: G2,
    icc: f64,
    tpd: f64,
    bits: u64,
    t_acc: f64,
}

impl Isolator {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let v = p.variant.as_deref().unwrap_or("2ch");
        if !ISO_VARIANTS.contains(&v) {
            return Err(variant_err(p, ISO_VARIANTS));
        }
        let names = pin_names("isolator", Some(v)).unwrap();
        let idx = |s: &str| names.iter().position(|x| *x == s).unwrap();
        let n = p.nets.clone();
        let (vcc1, gnd1, vcc2, gnd2) = (idx("VCC1"), idx("GND1"), idx("VCC2"), idx("GND2"));
        let i2c = v == "i2c";
        let chans: Vec<(usize, usize)> = match v {
            "4ch" => ["A", "B", "C", "D"].iter().map(|c| (idx(&format!("IN{c}")), idx(&format!("OUT{c}")))).collect(),
            "i2c" => vec![(idx("SDA1"), idx("SDA2")), (idx("SCL1"), idx("SCL2")), (idx("SDA2"), idx("SDA1")), (idx("SCL2"), idx("SCL1"))],
            _ => vec![(idx("INA"), idx("OUTA")), (idx("INB"), idx("OUTB"))],
        };
        let side1: Vec<bool> = chans.iter().map(|&(_, o)| names[o].ends_with('1')).collect();
        let outs = chans
            .iter()
            .zip(&side1)
            .map(|(&(_, o), &s1)| {
                let (h, l) = if s1 { (n[vcc1], n[gnd1]) } else { (n[vcc2], n[gnd2]) };
                // I2C side 1 sinks through 200 ohm so a hard external low wins
                let r = if i2c && s1 { 200.0 } else if i2c { 10.0 } else { 50.0 };
                Out::new(n[o], h, l, o, r, 2e-9)
            })
            .collect();
        Ok(Box::new(Isolator {
            n,
            chans,
            outs,
            side1,
            vcc1,
            gnd1,
            vcc2,
            gnd2,
            en2: (v == "4ch").then(|| idx("EN2")),
            i2c,
            s1: G2::default(),
            s2: G2::default(),
            icc: p.num("icc", 1.5e-3),
            tpd: p.num("tpd", 10e-9),
            bits: 0,
            t_acc: 0.0,
        }))
    }
    fn side_v(&self, x: &[f64], pin: usize) -> (f64, f64) {
        let names = if self.i2c { P_ISOI2C } else if self.en2.is_some() { P_ISO4 } else { P_ISO2 };
        let side1 = names[pin].ends_with('1') || names[pin].starts_with("IN");
        let (v, g) = if side1 { (self.vcc1, self.gnd1) } else { (self.vcc2, self.gnd2) };
        (x[self.n[pin]] - x[self.n[g]], x[self.n[v]] - x[self.n[g]])
    }
    fn read(&self, x: &[f64]) -> u64 {
        let mut b = 0;
        for (k, &(i, _)) in self.chans.iter().enumerate() {
            let (v, vcc) = self.side_v(x, i);
            // I2C side 1 low threshold sits below the 0.65 V offset the isolator drives (no latch-up)
            let th = if self.i2c && k >= 2 { 0.3 * vcc } else if self.i2c { 0.45 } else { 0.5 * vcc };
            if v > th {
                b |= 1 << k;
            }
        }
        if let Some(e) = self.en2 {
            let (v, vcc) = self.side_v(x, e);
            if v > 0.5 * vcc {
                b |= 1 << 8;
            }
        }
        b
    }
    fn ofs(&self, k: usize) -> f64 {
        // the I2C side-1 output pulls to 0.65 V (low-level offset), side 2 to 0 V
        if self.i2c && k >= 2 {
            0.65
        } else {
            0.0
        }
    }
}

impl Device for Isolator {
    fn setup(&mut self, s: &mut Setup) {
        for o in self.outs.iter_mut() {
            o.d.setup(s);
        }
        self.s1 = G2::new(s, self.n[self.vcc1], self.n[self.gnd1]);
        self.s2 = G2::new(s, self.n[self.vcc2], self.n[self.gnd2]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for (k, o) in self.outs.iter().enumerate() {
            let (g, w) = o.gw(cx.t);
            if self.i2c {
                // open drain: only the low side, enabled while the other side is low
                o.d.load(cx, g, 0.0, self.ofs(k));
            } else {
                o.d.load(cx, g, w, 0.0);
            }
        }
        supply_load(&self.s1, cx, self.icc);
        supply_load(&self.s2, cx, self.icc);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.read(a.x) != self.bits
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        let b = self.read(a.x);
        if b == self.bits && !a.dc {
            return false;
        }
        self.bits = b;
        let en = self.en2.is_none_or(|_| b >> 8 & 1 == 1);
        let mut ch = false;
        for k in 0..self.outs.len() {
            let lv = b >> k & 1 == 1;
            if self.i2c {
                // drive low when the opposite side is low
                ch |= self.outs[k].set(a.t, false, !lv, a.dc, self.tpd);
            } else {
                ch |= self.outs[k].set(a.t, lv, en, a.dc, self.tpd);
            }
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.outs.iter().map(|o| o.bp(t)).fold(f64::INFINITY, f64::min)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for (k, o) in self.outs.iter().enumerate() {
            let (g, w) = o.gw(self.t_acc);
            let (w, c) = if self.i2c { (0.0, self.ofs(k)) } else { (w, 0.0) };
            let (i, ih, il) = o.d.currents(x, g, w, c);
            out[o.pin] += i;
            let (vp, gp) = if self.side1[k] { (self.vcc1, self.gnd1) } else { (self.vcc2, self.gnd2) };
            out[vp] += ih;
            out[gp] += il;
        }
        let (i1, i2) = (supply_i(&self.s1, x, self.icc), supply_i(&self.s2, x, self.icc));
        out[self.vcc1] += i1;
        out[self.gnd1] -= i1;
        out[self.vcc2] += i2;
        out[self.gnd2] -= i2;
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("in", (self.bits & 0xff) as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bus("in", self.chans.len() as u8, self.bits & 0xff));
    }
}
