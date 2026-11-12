//! `opto`: optocouplers and opto-interrupters (DEVICES_EXT A7).
//!
//! Input: LED (n 2, `is` fitted to vf at if_test) anode -> cathode with
//! 30 pF. The LED current is low-pass filtered (tau = tr / 2.2) on an
//! internal node holding `if_f` in mA (1 V = 1 mA).
//! - transistor / transistor_b / slot / reflective: NPN (is 1e-14, bf, br 1)
//!   whose collector-base photodiode delivers
//!   i_ph = ctr(if_f) if_f / bf * k + iceo / bf (k = 1, 1 - blocked,
//!   reflect). Saturation and the base-resistor speed-up emerge.
//! - darlington: two NPNs; i_ph scaled by 1 / (bf (bf + 1)).
//! - triac / triac_zc: common triac output (ssr::Triac) fired while the LED
//!   current >= ift (zc: only while |v| < vinh), held until |i| < ih.
//! - logic (6N137): open-collector output (vce_sat 0.4 V) on while
//!   if_f >= if_th and en is high (internal 10 k pull-up to vcc), after tp;
//!   vcc -> gnd draws 7 mA.

use crate::math::CrMath as _;
use super::common::*;
use super::ssr::{LedCmd, Triac};
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const VARIANTS: &[&str] = &["transistor", "transistor_b", "darlington", "triac", "triac_zc", "logic", "slot", "reflective"];
const P_CE: &[&str] = &["anode", "cathode", "collector", "emitter"];
const P_CEB: &[&str] = &["anode", "cathode", "collector", "emitter", "base"];
const P_TRIAC: &[&str] = &["anode", "cathode", "mt1", "mt2"];
const P_LOGIC: &[&str] = &["anode", "cathode", "vcc", "out", "gnd", "en"];

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    if kind != "opto" {
        return None;
    }
    Some(match variant {
        Some("transistor_b") => P_CEB,
        Some("triac") | Some("triac_zc") => P_TRIAC,
        Some("logic") => P_LOGIC,
        _ => P_CE,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match pin_names(kind, variant)?.len() {
        4 => &[4],
        5 => &[5],
        _ => &[6],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    (kind == "opto").then(|| {
        vec![
            gt0("ctr"),
            gt0("vf"),
            gt0("if_test"),
            gt0("bf"),
            gt0("tr"),
            ge0("iceo"),
            gt0("bvceo"),
            range("ctr_exp", -1.0, 2.0),
            range("blocked", 0.0, 1.0),
            range("reflect", 0.0, 1.0),
            gt0("ift"),
            gt0("ih"),
            gt0("vtm"),
            gt0("vinh"),
            gt0("if_th"),
            ge0("tp"),
        ]
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    if let Some(v) = p.variant.as_deref() {
        if !VARIANTS.contains(&v) {
            out.push(variant_err(p, VARIANTS));
        }
    }
}

pub fn dc_info(p: &Part) -> DcInfo {
    let n = p.pins.len();
    let groups = vec![vec![0, 1], (2..n).collect()];
    DcInfo { groups, vbranches: vec![], ibranches: vec![], optional: if p.variant.as_deref() == Some("logic") { vec![5] } else { vec![] } }
}

/// Filtered LED current node: tau d(vf)/dt + vf = 1000 * i_led.
#[derive(Clone, Debug, Default)]
struct Filter {
    n: usize,
    tau: f64,
    st: usize,
    h: [usize; 3],
}

impl Filter {
    fn setup(&mut self, s: &mut Setup, a: usize, k: usize) {
        self.n = s.internal("if_f");
        self.h = [s.entry(self.n, self.n), s.entry(self.n, a), s.entry(self.n, k)];
        self.st = s.state_charge();
    }
    /// Stamp with the LED linearization (vd, id, gd).
    fn load(&self, cx: &mut LoadCtx, vd: f64, id: f64, gd: f64) {
        let v = cx.x[self.n];
        cx.m[self.h[0]] += 1.0;
        // row: v + tau dv/dt - 1000 (id + gd (vak - vd)) = 0
        cx.m[self.h[1]] -= 1000.0 * gd;
        cx.m[self.h[2]] += 1000.0 * gd;
        cx.rhs[self.n] += 1000.0 * (id - gd * vd);
        let (cq, ag0) = cx.integrate(self.st, self.tau * v);
        if ag0 != 0.0 {
            cx.m[self.h[0]] += ag0 * self.tau;
            cx.rhs[self.n] -= cq - ag0 * self.tau * v;
        }
    }
    /// Filtered LED current (A).
    fn i(&self, x: &[f64]) -> f64 {
        x[self.n] * 1e-3
    }
}

enum Out {
    /// NPN(s) with photocurrent; q2 = Some for darlington (q1 emitter = q2 base).
    Bjt { q1: Npn, q2: Option<Npn>, k: f64, scale: f64, h: [usize; 2], c: usize, b: usize },
    Triac { tr: Triac, cmd: LedCmd },
    Logic { sw: Triac, pull: G2, supply: G2, vcc: usize, gnd: usize, en: usize, on: bool, pend: Option<(f64, bool)>, tp: f64, if_th: f64 },
}

pub struct Opto {
    id: String,
    led: Led,
    cj: Cap2,
    filt: Filter,
    ctr: f64,
    ctr_exp: f64,
    if_test: f64,
    iceo: f64,
    bvceo: f64,
    out: Out,
    warned: bool,
    diags: Vec<Diag>,
}

impl Opto {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        if let Some(v) = var {
            if !VARIANTS.contains(&v) {
                return Err(variant_err(p, VARIANTS));
            }
        }
        let n = &p.nets;
        let if_test = p.num("if_test", 10e-3);
        let led = Led::new(n[0], n[1], p.num("vf", 1.2), if_test, 2.0);
        let darl = var == Some("darlington");
        let ctr_def = match var {
            Some("darlington") => 5.0,
            Some("slot") => 0.2,
            Some("reflective") => 0.05,
            _ => 1.0,
        };
        let tr = p.num("tr", if darl { 60e-6 } else { 4e-6 });
        let bf = p.num("bf", 300.0);
        let out = match var {
            Some("triac") | Some("triac_zc") => {
                let vtm = p.num("vtm", 1.8);
                let zc = (var == Some("triac_zc")).then(|| p.num("vinh", 20.0));
                let ift = p.num("ift", 10e-3);
                let cmd = LedCmd::new(Led::new(n[0], n[1], p.num("vf", 1.2), if_test, 2.0), ift, 0.5 * ift, 0.0, 0.0);
                // on-state: 0.85 vtm knee + resistance so that v(100 mA) = vtm
                Out::Triac { tr: Triac::new(n[3], n[2], 0.15 * vtm / 0.1, 1e9, 0.85 * vtm, p.num("ih", 1e-4), zc), cmd }
            }
            Some("logic") => {
                let mut sw = Triac::new(n[3], n[4], 10.0, 1e9, 0.4, f64::INFINITY, None);
                sw.unidirectional = true;
                Out::Logic {
                    sw,
                    pull: G2::default(),
                    supply: G2::default(),
                    vcc: n[2],
                    gnd: n[4],
                    en: n[5],
                    on: false,
                    pend: None,
                    tp: p.num("tp", 50e-9),
                    if_th: p.num("if_th", 5e-3),
                }
            }
            _ => {
                let (c, e) = (n[2], n[3]);
                let b = if var == Some("transistor_b") { n[4] } else { usize::MAX };
                let k = match var {
                    Some("slot") => 1.0 - p.num("blocked", 0.0),
                    Some("reflective") => p.num("reflect", 1.0),
                    _ => 1.0,
                };
                let mut q1 = Npn::new(c, b, e, 1e-14, bf, 1.0);
                q1.gbe = 1e-9;
                let q2 = darl.then(|| {
                    let mut q = Npn::new(c, usize::MAX, e, 1e-14, bf, 1.0);
                    q.gbe = 1e-9;
                    q
                });
                let scale = if darl { 1.0 / (bf * (bf + 1.0)) } else { 1.0 / bf };
                Out::Bjt { q1, q2, k, scale, h: [0; 2], c, b }
            }
        };
        Ok(Box::new(Opto {
            id: p.id.clone(),
            led,
            cj: Cap2::default(),
            filt: Filter { tau: tr / 2.2, ..Filter::default() },
            ctr: p.num("ctr", ctr_def),
            ctr_exp: p.num("ctr_exp", 0.0),
            if_test,
            iceo: p.num("iceo", 1e-8),
            bvceo: p.num("bvceo", 70.0),
            out,
            warned: false,
            diags: Vec::new(),
        }))
    }

    /// Photocurrent into the base and its derivative w.r.t. the filter node (per V).
    fn iph(&self, vf: f64, k: f64, scale: f64) -> (f64, f64) {
        iph(self.ctr, self.ctr_exp, self.if_test, self.iceo, vf, k, scale)
    }
}

/// Photocurrent into the base and its derivative w.r.t. the filter node (per V).
fn iph(ctr: f64, ctr_exp: f64, if_test: f64, iceo: f64, vf: f64, k: f64, scale: f64) -> (f64, f64) {
    {
        // linear through zero (no kink at the dark operating point)
        let i = vf * 1e-3;
        let (g, dg) = if ctr_exp == 0.0 {
            (ctr, 0.0)
        } else {
            let a = i.abs().max(1e-9 * if_test);
            let r = (a / if_test).cr_powf(ctr_exp);
            (ctr * r, ctr * ctr_exp * r / a * i.signum())
        };
        let ip = (g * i * k + iceo) * scale;
        let dip = (g + dg * i) * k * scale * 1e-3;
        (ip, dip)
    }
}

impl Device for Opto {
    fn setup(&mut self, s: &mut Setup) {
        self.led.setup(s);
        self.cj = Cap2::new(s, self.led.a, self.led.k);
        self.filt.setup(s, self.led.a, self.led.k);
        let f = self.filt.n;
        match &mut self.out {
            Out::Bjt { q1, q2, h, c, b, .. } => {
                if *b == usize::MAX {
                    *b = s.internal("base");
                }
                q1.b = *b;
                if let Some(q2) = q2.as_mut() {
                    let e1 = s.internal("darlington emitter");
                    q1.e = e1;
                    q2.b = e1;
                    q2.setup(s);
                }
                q1.setup(s);
                *h = [s.entry(*c, f), s.entry(*b, f)];
            }
            Out::Triac { tr, .. } => tr.setup(s),
            Out::Logic { sw, pull, supply, vcc, gnd, en, .. } => {
                sw.setup(s);
                *pull = G2::new(s, *en, *vcc);
                *supply = G2::new(s, *vcc, *gnd);
            }
        }
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        let (vd, id, gd) = self.led.load(cx);
        self.cj.load(cx, 30e-12);
        self.filt.load(cx, vd, id, gd);
        let vf = cx.x[self.filt.n];
        let (ctr, ctr_exp, if_test, iceo) = (self.ctr, self.ctr_exp, self.if_test, self.iceo);
        match &mut self.out {
            Out::Bjt { q1, q2, k, scale, h, c, b } => {
                q1.load(cx);
                if let Some(q2) = q2.as_mut() {
                    q2.load(cx);
                }
                // photocurrent c -> b inside the part
                let (k, scale) = (*k, *scale);
                let (ip, dip) = {
                    iph(ctr, ctr_exp, if_test, iceo, vf, k, scale)
                };
                cx.m[h[0]] += dip;
                cx.m[h[1]] -= dip;
                cx.rhs[*c] -= ip - dip * vf;
                cx.rhs[*b] += ip - dip * vf;
            }
            Out::Triac { tr, .. } => tr.load(cx),
            Out::Logic { sw, pull, supply, vcc, gnd, .. } => {
                sw.load(cx);
                pull.conductance(cx, 1e-4);
                // 7 mA supply current, smooth at low voltage
                let v = cx.x[*vcc] - cx.x[*gnd];
                let th = (v / 0.5).cr_tanh();
                let i = 7e-3 * th;
                let g = 7e-3 * (1.0 - th * th) / 0.5;
                supply.conductance(cx, g);
                supply.current(cx, i - g * v);
            }
        }
    }

    fn converged(&self, x: &[f64]) -> bool {
        self.led.converged(x)
            && match &self.out {
                Out::Bjt { q1, q2, .. } => q1.converged(x) && q2.as_ref().is_none_or(|q| q.converged(x)),
                _ => true,
            }
    }

    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        match &self.out {
            Out::Triac { tr, cmd } => cmd.event(a.x) || tr.event(a.x, a.t, cmd.cmd),
            Out::Logic { on, if_th, en, gnd, pend, .. } => {
                let want = self.filt.i(a.x) >= *if_th && a.x[*en] - a.x[*gnd] > 2.0;
                pend.map_or(want != *on, |p| want != p.1)
            }
            _ => false,
        }
    }

    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        let mut ch = false;
        let i_f = self.filt.i(a.x);
        let e_node = match &self.out {
            Out::Bjt { q2: Some(q2), .. } => q2.e,
            Out::Bjt { q1, .. } => q1.e,
            _ => 0,
        };
        match &mut self.out {
            Out::Bjt { c, .. } => {
                let vce = a.x[*c] - a.x[e_node];
                if !self.warned && vce > self.bvceo {
                    self.warned = true;
                    self.diags.push(rating(&self.id, "collector-emitter voltage", vce, "V", "bvceo", self.bvceo, t));
                }
            }
            Out::Triac { tr, cmd } => {
                ch |= cmd.accept(a.x, t, a.dc);
                ch |= tr.accept(a.x, t, cmd.cmd, a.dc);
            }
            Out::Logic { sw, on, pend, tp, if_th, en, gnd, .. } => {
                let want = i_f >= *if_th && a.x[*en] - a.x[*gnd] > 2.0;
                if a.dc {
                    if want != *on {
                        *on = want;
                        ch = true;
                    }
                    *pend = None;
                } else if pend.map_or(want != *on, |p| want != p.1) {
                    *pend = if want == *on { None } else { Some((t + *tp, want)) };
                    ch = true;
                }
                if let Some((tp_, v)) = *pend {
                    if t >= tp_ - 1e-15 - tp_ * 1e-13 {
                        *on = v;
                        *pend = None;
                        ch = true;
                    }
                }
                let o = *on;
                ch |= sw.accept(a.x, t, o, a.dc);
            }
        }
        ch
    }

    fn has_breakpoints(&self) -> bool {
        true
    }

    fn next_breakpoint(&self, t: f64) -> f64 {
        match &self.out {
            Out::Triac { tr, cmd } => tr.next_breakpoint(t).min(cmd.next_breakpoint(t)),
            Out::Logic { sw, pend, .. } => {
                let p = match pend {
                    Some((tp, _)) if *tp > t => *tp,
                    _ => f64::INFINITY,
                };
                p.min(sw.next_breakpoint(t))
            }
            _ => f64::INFINITY,
        }
    }

    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let il = self.led.current(x) + self.cj.current(st);
        out[0] = il;
        out[1] = -il;
        match &self.out {
            Out::Bjt { q1, q2, k, scale, .. } => {
                let (ip, _) = self.iph(x[self.filt.n], *k, *scale);
                let (ic1, ib1) = q1.currents(x);
                let (ic, ie) = match q2 {
                    Some(q2) => {
                        let (ic2, ib2) = q2.currents(x);
                        let _ = ib1;
                        (ic1 + ic2 + ip, -(ic2 + ib2))
                    }
                    None => (ic1 + ip, -(ic1 + ib1)),
                };
                out[2] = ic;
                out[3] = ie;
                if out.len() > 4 {
                    // base pin: external base current = ib1 - ip
                    out[4] = ib1 - ip;
                    out[3] = -(ic1 + ib1);
                }
            }
            Out::Triac { tr, .. } => {
                let i = tr.current(x);
                out[3] = i;
                out[2] = -i;
            }
            Out::Logic { sw, pull, supply, .. } => {
                let i = sw.current(x);
                let ip = pull.v(x) * 1e-4;
                let is = 7e-3 * (supply.v(x) / 0.5).cr_tanh();
                out[3] = i;
                out[4] = -i - is;
                out[5] = ip;
                out[2] = is - ip;
            }
        }
    }

    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("if", self.filt.i(x)));
        match &self.out {
            Out::Bjt { q1, q2, k, scale, .. } => {
                let (ip, _) = self.iph(x[self.filt.n], *k, *scale);
                let ic = q1.currents(x).0 + q2.as_ref().map_or(0.0, |q| q.currents(x).0) + ip;
                out.push(("ic", ic));
            }
            _ => out.push(("state", self.ui_state(x))),
        }
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        match &self.out {
            Out::Triac { tr, .. } => tr.on() as u8 as f64,
            Out::Logic { on, .. } => *on as u8 as f64,
            _ => self.filt.i(x),
        }
    }

    fn digital(&self, out: &mut Vec<DigitalValue>) {
        match &self.out {
            Out::Triac { tr, .. } => out.push(DigitalValue::bit("state", tr.on())),
            Out::Logic { on, .. } => out.push(DigitalValue::bit("out_low", *on)),
            _ => {}
        }
    }

    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }

    fn save(&self) -> Vec<f64> {
        // triac / logic outputs latch: keep them across a topology edit
        let mut v = vec![self.warned as u8 as f64];
        match &self.out {
            Out::Triac { tr, cmd } => {
                tr.save_into(&mut v);
                cmd.save_into(&mut v);
            }
            Out::Logic { sw, on, pend, .. } => {
                sw.save_into(&mut v);
                let (pt, pv) = pend.map_or((-1.0, 0.0), |(t, c)| (t, c as u8 as f64));
                v.extend([*on as u8 as f64, pt, pv]);
            }
            Out::Bjt { .. } => {}
        }
        v
    }

    fn restore(&mut self, s: &[f64]) {
        let Some(&w) = s.first() else { return };
        self.warned = w != 0.0;
        match &mut self.out {
            Out::Triac { tr, cmd } if s.len() >= 8 => {
                tr.restore_from(s, 1);
                cmd.restore_from(s, 4);
            }
            Out::Logic { sw, on, pend, .. } if s.len() >= 7 => {
                sw.restore_from(s, 1);
                *on = s[4] != 0.0;
                *pend = (s[5] >= 0.0).then_some((s[5], s[6] != 0.0));
            }
            _ => {}
        }
    }

    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        // live sliders: slot `blocked`, reflective `reflect`
        if let Out::Bjt { k, .. } = &mut self.out {
            match p.variant.as_deref() {
                Some("slot") => *k = 1.0 - p.num("blocked", 0.0),
                Some("reflective") => *k = p.num("reflect", 1.0),
                _ => return Ok(false),
            }
            return Ok(true);
        }
        Ok(false)
    }
}
