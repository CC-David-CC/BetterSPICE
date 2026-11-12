//! `amux`: analog switches and multiplexers (DEVICES_EXT A6).
//!
//! Select / enable / control inputs are read against the family threshold
//! (mid-band snap, relative to VSS with the VDD supply). Level changes are
//! located as events; at the accepted point the decoded channels move: the
//! ones that open start at once, the ones that close `t_bbm` later, each
//! over `tsw` (log-linear in R). On resistance: ron (ron_vdd / (VDD -
//! VEE))^0.8 (1 + ron_flat (2 (v - vmid) / (VDD - VEE))^2), v = the common
//! pin voltage. Each switch event injects `qinj` into the common pin
//! (spread over tsw). Channel pins have `cs`, common pins `cd` to VSS; ESD
//! diodes clamp every analog pin to VDD and VEE; VDD -> VSS draws `icc`.
//! Below the family minimum supply every channel opens and W_SUPPLY is
//! reported.

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const VARIANTS: &[&str] = &["1x8", "1x4", "1x16", "2x4", "3x2", "spst_quad", "spst", "spdt", "dual_spdt"];

const P_1X4: &[&str] = &["Y0", "Y1", "Y2", "Y3", "Z", "S0", "S1", "EN", "VDD", "VSS"];
const P_1X8: &[&str] = &["Y0", "Y1", "Y2", "Y3", "Y4", "Y5", "Y6", "Y7", "Z", "S0", "S1", "S2", "EN", "VDD", "VSS", "VEE"];
const P_1X16: &[&str] = &[
    "Y0", "Y1", "Y2", "Y3", "Y4", "Y5", "Y6", "Y7", "Y8", "Y9", "Y10", "Y11", "Y12", "Y13", "Y14", "Y15", "Z", "S0", "S1", "S2", "S3", "EN", "VDD",
    "VSS",
];
const P_2X4: &[&str] = &["X0", "X1", "X2", "X3", "Y0", "Y1", "Y2", "Y3", "X", "Y", "S0", "S1", "EN", "VDD", "VSS", "VEE"];
const P_3X2: &[&str] = &["X0", "X1", "Y0", "Y1", "Z0", "Z1", "X", "Y", "Z", "S0", "S1", "S2", "EN", "VDD", "VSS", "VEE"];
const P_QUAD: &[&str] = &["Y0", "Z0", "C0", "Y1", "Z1", "C1", "Y2", "Z2", "C2", "Y3", "Z3", "C3", "VDD", "VSS"];
const P_SPST: &[&str] = &["NO", "COM", "IN", "VDD", "GND"];
const P_SPDT: &[&str] = &["NO", "NC", "COM", "IN", "VDD", "GND"];
const P_DSPDT: &[&str] = &["NO1", "NC1", "COM1", "IN1", "NO2", "NC2", "COM2", "IN2", "VDD", "GND"];

fn pins(variant: Option<&str>) -> &'static [&'static str] {
    match variant {
        Some("1x4") => P_1X4,
        Some("1x16") => P_1X16,
        Some("2x4") => P_2X4,
        Some("3x2") => P_3X2,
        Some("spst_quad") => P_QUAD,
        Some("spst") => P_SPST,
        Some("spdt") => P_SPDT,
        Some("dual_spdt") => P_DSPDT,
        _ => P_1X8,
    }
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    (kind == "amux").then(|| pins(variant))
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    if kind != "amux" {
        return None;
    }
    Some(match pins(variant).len() {
        5 => &[5],
        6 => &[6],
        10 => &[10],
        14 => &[14],
        16 => &[16],
        _ => &[24],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    (kind == "amux").then(|| {
        vec![
            gt0("ron"),
            gt0("roff"),
            gt0("ron_vdd"),
            ge0("ron_flat"),
            gt0("tsw"),
            ge0("t_bbm"),
            ge0("cs"),
            ge0("cd"),
            any("qinj"),
            ge0("icc"),
            range("en_high", 0.0, 1.0),
            range("nc", 0.0, 1.0),
        ]
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    if let Some(v) = p.variant.as_deref() {
        if !VARIANTS.contains(&v) {
            out.push(variant_err(p, VARIANTS));
            return;
        }
    }
    check_family(p, out);
}

/// Pin layout of a variant.
struct Layout {
    /// (common pin, channel pins, select pins (LSB first), invert)
    sections: Vec<(usize, Vec<usize>, Vec<usize>)>,
    en: Option<usize>,
    vdd: usize,
    vss: usize,
    vee: Option<usize>,
    /// spst_quad / spst: single on/off channel per section driven by its pin.
    onoff: bool,
}

fn layout(variant: Option<&str>) -> Layout {
    let r = |a: usize, b: usize| (a..b).collect::<Vec<_>>();
    match variant {
        Some("1x4") => Layout { sections: vec![(4, r(0, 4), r(5, 7))], en: Some(7), vdd: 8, vss: 9, vee: None, onoff: false },
        Some("1x16") => Layout { sections: vec![(16, r(0, 16), r(17, 21))], en: Some(21), vdd: 22, vss: 23, vee: None, onoff: false },
        Some("2x4") => Layout { sections: vec![(8, r(0, 4), r(10, 12)), (9, r(4, 8), r(10, 12))], en: Some(12), vdd: 13, vss: 14, vee: Some(15), onoff: false },
        Some("3x2") => Layout {
            sections: vec![(6, vec![0, 1], vec![9]), (7, vec![2, 3], vec![10]), (8, vec![4, 5], vec![11])],
            en: Some(12),
            vdd: 13,
            vss: 14,
            vee: Some(15),
            onoff: false,
        },
        Some("spst_quad") => Layout { sections: (0..4).map(|k| (3 * k, vec![3 * k + 1], vec![3 * k + 2])).collect(), en: None, vdd: 12, vss: 13, vee: None, onoff: true },
        Some("spst") => Layout { sections: vec![(1, vec![0], vec![2])], en: None, vdd: 3, vss: 4, vee: None, onoff: true },
        // spdt: IN low = COM-NC (channel 0), high = COM-NO (channel 1)
        Some("spdt") => Layout { sections: vec![(2, vec![1, 0], vec![3])], en: None, vdd: 4, vss: 5, vee: None, onoff: false },
        Some("dual_spdt") => Layout { sections: vec![(2, vec![1, 0], vec![3]), (6, vec![5, 4], vec![7])], en: None, vdd: 8, vss: 9, vee: None, onoff: false },
        _ => Layout { sections: vec![(8, r(0, 8), r(9, 12))], en: Some(12), vdd: 13, vss: 14, vee: Some(15), onoff: false },
    }
}

pub fn dc_info(p: &Part) -> DcInfo {
    let l = layout(p.variant.as_deref());
    let mut groups = Vec::new();
    let mut sup = vec![l.vdd, l.vss];
    if let Some(e) = l.vee {
        sup.push(e);
    }
    for (c, ch, sel) in &l.sections {
        let mut g = vec![*c];
        g.extend(ch);
        groups.push(g);
        // inputs see the clamp diodes / leakage to the supplies
        sup.extend(sel);
    }
    if let Some(e) = l.en {
        sup.push(e);
    }
    groups.push(sup);
    DcInfo { groups, vbranches: vec![], ibranches: vec![], optional: l.en.into_iter().collect() }
}

struct Section {
    com: usize,
    sel: Vec<usize>,
    /// Contacts common -> channel.
    ch: Vec<Contact>,
    chpin: Vec<usize>,
    /// Selected channel (None = all open).
    cur: Option<usize>,
    inj_t0: f64,
}

pub struct Amux {
    id: String,
    fam: Family,
    sections: Vec<Section>,
    onoff: bool,
    nc: bool,
    en: Option<usize>,
    en_high: bool,
    vdd: usize,
    vss: usize,
    vee: usize,
    /// Pin index -> net.
    nets: Vec<usize>,
    ron: f64,
    roff: f64,
    ron_vdd: f64,
    tsw: f64,
    t_bbm: f64,
    qinj: f64,
    icc: f64,
    cs: f64,
    cd: f64,
    caps: Vec<(Cap2, f64, usize)>,
    clamps: Vec<(Led, Led, usize)>,
    supply: G2,
    /// Input levels at the last accepted point (bit k = input k), en, supply ok.
    levels: u32,
    en_on: bool,
    sup_ok: bool,
    ron_now: f64,
    warned: bool,
    diags: Vec<Diag>,
}

impl Amux {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        if let Some(v) = var {
            if !VARIANTS.contains(&v) {
                return Err(variant_err(p, VARIANTS));
            }
        }
        let l = layout(var);
        let n = &p.nets;
        let ron = p.num("ron", 100.0);
        let roff = p.num("roff", 1e9);
        let tsw = p.num("tsw", 1e-7);
        let flat = p.num("ron_flat", 0.3);
        let sections = l
            .sections
            .iter()
            .map(|(c, ch, sel)| {
                let contacts = ch
                    .iter()
                    .map(|&k| {
                        let mut ct = Contact::new(n[*c], n[k], ron, roff, tsw, false);
                        ct.flat = flat;
                        ct
                    })
                    .collect();
                Section { com: *c, sel: sel.clone(), ch: contacts, chpin: ch.clone(), cur: None, inj_t0: -1.0 }
            })
            .collect();
        let vee = l.vee.unwrap_or(l.vss);
        Ok(Box::new(Amux {
            id: p.id.clone(),
            fam: Family::of(p, Family::Hc),
            sections,
            onoff: l.onoff,
            nc: p.num("nc", 0.0) >= 0.5,
            en: l.en,
            en_high: p.num("en_high", 0.0) >= 0.5,
            vdd: l.vdd,
            vss: l.vss,
            vee,
            nets: n.clone(),
            ron,
            roff,
            ron_vdd: p.num("ron_vdd", 5.0),
            tsw,
            t_bbm: p.num("t_bbm", 1e-8),
            qinj: p.num("qinj", 2e-12),
            icc: p.num("icc", 1e-6),
            cs: p.num("cs", 5e-12),
            cd: p.num("cd", 25e-12),
            caps: Vec::new(),
            clamps: Vec::new(),
            supply: G2::default(),
            levels: 0,
            en_on: false,
            sup_ok: false,
            ron_now: ron,
            warned: false,
            diags: Vec::new(),
        }))
    }

    fn v(&self, x: &[f64], pin: usize) -> f64 {
        x[self.nets[pin]]
    }

    /// (input level bits, enabled, supply ok) at solution x.
    fn read(&self, x: &[f64]) -> (u32, bool, bool) {
        let vss = self.v(x, self.vss);
        let vcc = self.v(x, self.vdd) - vss;
        let th = self.fam.vth(vcc.max(0.0));
        let mut bits = 0u32;
        let mut k = 0;
        for s in &self.sections {
            for &p in &s.sel {
                if self.v(x, p) - vss > th {
                    bits |= 1 << k;
                }
                k += 1;
            }
        }
        let en = match self.en {
            Some(e) => (self.v(x, e) - vss > th) == self.en_high,
            None => true,
        };
        (bits, en, vcc >= self.fam.vrange().0)
    }

    /// Selected channel of each section for the given inputs.
    fn decode(&self, bits: u32, en: bool, ok: bool, out: &mut [Option<usize>]) {
        let mut k = 0;
        for (i, s) in self.sections.iter().enumerate() {
            let mut code = 0usize;
            for j in 0..s.sel.len() {
                if bits >> (k + j) & 1 == 1 {
                    code |= 1 << j;
                }
            }
            k += s.sel.len();
            out[i] = if !(en && ok) {
                None
            } else if self.onoff {
                let on = (code == 1) != self.nc;
                on.then_some(0)
            } else {
                Some(code.min(s.ch.len() - 1))
            };
        }
    }

    fn apply(&mut self, t: f64, dc: bool) -> bool {
        let (bits, en, ok) = (self.levels, self.en_on, self.sup_ok);
        let mut want = [None; 4];
        self.decode(bits, en, ok, &mut want[..self.sections.len()]);
        let (tsw, bbm) = (self.tsw, self.t_bbm);
        let mut ch = false;
        for (i, s) in self.sections.iter_mut().enumerate() {
            if s.cur == want[i] {
                continue;
            }
            s.cur = want[i];
            for (k, c) in s.ch.iter_mut().enumerate() {
                let on = want[i] == Some(k);
                if dc {
                    c.set_now(on);
                } else if on != c.closed() {
                    c.go(if on { t + bbm } else { t }, on, 0.0);
                }
            }
            if !dc {
                s.inj_t0 = t;
            }
            let _ = tsw;
            ch = true;
        }
        ch
    }

    /// Supply-dependent on resistance and the ron(v) centre.
    fn retune(&mut self, x: &[f64]) {
        let span = (self.v(x, self.vdd) - self.v(x, self.vee)).max(0.5);
        let vmid = 0.5 * (self.v(x, self.vdd) + self.v(x, self.vee));
        let ron = self.ron * (self.ron_vdd / span).cr_powf(0.8);
        let re = (ron / self.ron_now - 1.0).abs() > 1e-3;
        if re {
            self.ron_now = ron;
        }
        for s in self.sections.iter_mut() {
            for c in s.ch.iter_mut() {
                if re {
                    c.set_r(ron, self.roff);
                }
                c.vmid = vmid;
                c.span = span;
            }
        }
    }
}

impl Device for Amux {
    fn setup(&mut self, s: &mut Setup) {
        let vss = self.nets[self.vss];
        let (vdd, vee) = (self.nets[self.vdd], self.nets[self.vee]);
        let mut analog = Vec::new();
        for sec in self.sections.iter_mut() {
            for c in sec.ch.iter_mut() {
                c.setup(s);
            }
            analog.push((sec.com, true));
            for &p in &sec.chpin {
                analog.push((p, false));
            }
        }
        for (pin, common) in analog {
            let n = self.nets[pin];
            let c = if common { self.cd } else { self.cs };
            if c > 0.0 {
                self.caps.push((Cap2::new(s, n, vss), c, pin));
            }
            let mut up = Led::with_is(n, vdd, 1e-14, 1.0);
            let mut dn = Led::with_is(vee, n, 1e-14, 1.0);
            up.setup(s);
            dn.setup(s);
            self.clamps.push((up, dn, pin));
        }
        self.supply = G2::new(s, vdd, vss);
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        for s in &self.sections {
            for c in &s.ch {
                c.load(cx);
            }
            // charge injection into the common pin while the switches move
            if self.qinj != 0.0 && s.inj_t0 >= 0.0 && cx.t > s.inj_t0 && cx.t <= s.inj_t0 + self.tsw {
                cx.rhs[self.nets[s.com]] += self.qinj / self.tsw;
            }
        }
        for (c, cap, _) in &self.caps {
            c.load(cx, *cap);
        }
        for (up, dn, _) in self.clamps.iter_mut() {
            up.load(cx);
            dn.load(cx);
        }
        // icc, smooth at low supply
        let v = self.supply.v(cx.x);
        let th = (v / 0.2).cr_tanh();
        let g = self.icc * (1.0 - th * th) / 0.2;
        self.supply.conductance(cx, g);
        self.supply.current(cx, self.icc * th - g * v);
    }

    fn converged(&self, x: &[f64]) -> bool {
        self.clamps.iter().all(|(u, d, _)| u.converged(x) && d.converged(x))
    }

    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        let (b, e, ok) = self.read(a.x);
        b != self.levels || e != self.en_on || ok != self.sup_ok
    }

    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        self.retune(a.x);
        let (b, e, ok) = self.read(a.x);
        if !ok && !self.warned {
            self.warned = true;
            let (lo, hi) = self.fam.vrange();
            let v = self.v(a.x, self.vdd) - self.v(a.x, self.vss);
            self.diags.push(supply_warn(&self.id, v, lo, hi, t));
        }
        let mut ch = false;
        if b != self.levels || e != self.en_on || ok != self.sup_ok || a.dc {
            self.levels = b;
            self.en_on = e;
            self.sup_ok = ok;
            ch |= self.apply(t, a.dc);
        }
        for s in self.sections.iter_mut() {
            for c in s.ch.iter_mut() {
                ch |= c.accept(t);
            }
        }
        ch
    }

    fn has_breakpoints(&self) -> bool {
        true
    }

    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = f64::INFINITY;
        for s in &self.sections {
            for c in &s.ch {
                b = b.min(c.next_breakpoint(t));
            }
            if s.inj_t0 >= 0.0 && s.inj_t0 + self.tsw > t {
                b = b.min(s.inj_t0 + self.tsw);
            }
        }
        b
    }

    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for s in &self.sections {
            for (c, &p) in s.ch.iter().zip(&s.chpin) {
                let i = c.current(x);
                out[s.com] += i;
                out[p] -= i;
            }
        }
        for (c, _, pin) in &self.caps {
            let i = c.current(st);
            out[*pin] += i;
            out[self.vss] -= i;
        }
        for (up, dn, pin) in &self.clamps {
            let iu = up.current(x);
            let id = dn.current(x);
            out[*pin] += iu - id;
            out[self.vdd] -= iu;
            out[self.vee] += id;
        }
        let i = self.icc * (self.supply.v(x) / 0.2).cr_tanh();
        out[self.vdd] += i;
        out[self.vss] -= i;
    }

    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let _ = x;
        const NAMES: [&str; 4] = ["ch0", "ch1", "ch2", "ch3"];
        for (i, s) in self.sections.iter().enumerate() {
            let name = if self.sections.len() == 1 { "ch" } else { NAMES[i] };
            out.push((name, s.cur.map_or(-1.0, |c| c as f64)));
        }
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.sections[0].cur.map_or(-1.0, |c| c as f64)
    }

    fn digital(&self, out: &mut Vec<DigitalValue>) {
        for (i, s) in self.sections.iter().enumerate() {
            const NAMES: [&str; 4] = ["ch0", "ch1", "ch2", "ch3"];
            let name = if self.sections.len() == 1 { "ch" } else { NAMES[i] };
            out.push(DigitalValue::bus(name, 5, s.cur.map_or(31, |c| c as u64)));
        }
    }

    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
}
