//! Light and field sensors: `photodiode`, `phototr`, `ldr`, `solar`
//! (DEVICES_EXT B6) and `hall` (B7).
//!
//! Illuminance `lux` (solar: irradiance `g`, hall: field `b` in mT) is a
//! live parameter. Changes apply at the next accepted point and the
//! response follows an exact first-order lag in time (phototransistor `tr`,
//! LDR `t_rise` / `t_fall` on log R), so the stamps stay pure functions of
//! time. Optical `link` (photodiode, phototr): the engine appends the nets
//! of the linked `led` / `diode` part (anode, cathode) to the sensor part and
//! copies its junction model (`with_link`); the sensor computes the emitter
//! current from those node voltages and adds link_gain * I to its lux
//! (DEVICES_EXT 0.3), with the Jacobian on the emitter nodes.

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, G2, Vccs};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use crate::num::VT;

pub const PD_VARIANTS: &[&str] = &["pin", "ir", "uv"];

/// Sensor part with the nets and junction model of its `link` emitter appended (None when the
/// part has no link, or the link names no `led` / `diode` part).
pub fn with_link(c: &crate::circuit::Circuit, p: &Part) -> Option<Part> {
    if !matches!(p.kind.as_str(), "photodiode" | "phototr" | "irrx") {
        return None;
    }
    let id = p.str("link")?;
    let q = c.parts.iter().find(|q| q.id == id && matches!(q.kind.as_str(), "led" | "diode") && q.nets.len() >= 2)?;
    let md = crate::devices::semi::DiodeModel::from_part(q, q.kind == "led");
    let mut p2 = p.clone();
    p2.nets.push(q.nets[0]);
    p2.nets.push(q.nets[1]);
    p2.p.insert("link_nets".into(), 2.into());
    p2.p.insert("link_is".into(), serde_json::json!(md.is));
    p2.p.insert("link_n".into(), serde_json::json!(md.n));
    p2.p.insert("link_rs".into(), serde_json::json!(md.rs));
    Some(p2)
}

/// Linked emitter: diode current from its terminal voltage (series rs solved inline).
#[derive(Clone, Copy, Debug, Default)]
struct OptLink {
    a: usize,
    k: usize,
    is: f64,
    vte: f64,
    rs: f64,
    gain: f64,
    vm: Vccs,
}

impl OptLink {
    fn from(p: &Part) -> Option<OptLink> {
        if p.num("link_nets", 0.0) < 1.5 {
            return None;
        }
        let n = p.nets.len();
        Some(OptLink {
            a: p.nets[n - 2],
            k: p.nets[n - 1],
            is: p.num("link_is", 1e-18),
            vte: p.num("link_n", 2.0) * VT,
            rs: p.num("link_rs", 0.0),
            gain: p.num("link_gain", 1e5),
            vm: Vccs::default(),
        })
    }
    /// (I, dI/dV) of the emitter at terminal voltage v.
    fn iv(&self, v: f64) -> (f64, f64) {
        if v <= 0.0 {
            return (0.0, 0.0);
        }
        // I = is (exp((v - I rs) / vte) - 1): Newton on vj from the diode-only guess
        let mut vj = v.min(self.vte * (1.0 / self.is).cr_ln());
        for _ in 0..30 {
            let e = (vj / self.vte).min(80.0).cr_exp();
            let i = self.is * (e - 1.0);
            let f = vj + i * self.rs - v;
            let df = 1.0 + self.rs * self.is * e / self.vte;
            let dv = f / df;
            vj -= dv;
            if dv.abs() < 1e-12 {
                break;
            }
        }
        let e = (vj / self.vte).min(80.0).cr_exp();
        let i = self.is * (e - 1.0);
        let gj = self.is * e / self.vte;
        (i.max(0.0), gj / (1.0 + self.rs * gj))
    }
    fn v(&self, x: &[f64]) -> f64 {
        x[self.a] - x[self.k]
    }
}
pub const PT_VARIANTS: &[&str] = &["2pin", "3pin"];
pub const HALL_VARIANTS: &[&str] = &["switch", "latch", "omni", "linear"];

const P_AK: &[&str] = &["anode", "cathode"];
const P_CE: &[&str] = &["collector", "emitter"];
const P_CEB: &[&str] = &["collector", "emitter", "base"];
const P_AB: &[&str] = &["a", "b"];
const P_PM: &[&str] = &["+", "-"];
const P_HALL: &[&str] = &["VCC", "GND", "OUT"];

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match (kind, variant) {
        ("photodiode", _) => P_AK,
        ("phototr", Some("3pin")) => P_CEB,
        ("phototr", _) => P_CE,
        ("ldr", _) => P_AB,
        ("solar", _) => P_PM,
        ("hall", _) => P_HALL,
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match pin_names(kind, variant)?.len() {
        2 => &[2],
        _ => &[3],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "photodiode" => vec![gt0("s_lux"), ge0("lux"), gt0("i_dark"), ge0("cj0"), ge0("link_gain")],
        "phototr" => vec![gt0("s_lux"), ge0("lux"), gt0("bf"), ge0("i_dark"), gt0("tr"), ge0("link_gain")],
        "ldr" => vec![gt0("r10"), gt0("gamma"), gt0("r_dark"), ge0("lux"), gt0("t_rise"), gt0("t_fall")],
        "solar" => vec![gt0("isc"), gt0("voc"), range("cells", 1.0, 1000.0), ge0("g"), ge0("rs"), gt0("rsh"), gt0("n"), range("temp", -273.0, 1000.0), range("tnom", -273.0, 1000.0), any("tc_isc"), any("tc_voc")],
        "hall" => vec![any("b"), any("bop"), any("brp"), any("sens"), ge0("icc"), range("od", 0.0, 1.0)],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed: &[&str] = match p.kind.as_str() {
        "photodiode" => PD_VARIANTS,
        "phototr" => PT_VARIANTS,
        "hall" => HALL_VARIANTS,
        _ => &[],
    };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
            return;
        }
    }
    if p.kind == "hall" && matches!(p.variant.as_deref(), None | Some("switch") | Some("omni")) {
        order_check(p, "brp", p.num("brp", 7.0), "bop", p.num("bop", 10.0), out);
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    pin_names(&p.kind, p.variant.as_deref())?;
    let n = p.pins.len();
    Some(DcInfo { groups: vec![(0..n).collect()], vbranches: vec![], ibranches: vec![], optional: if n == 3 && p.kind == "phototr" { vec![2] } else { vec![] } })
}

/// First-order lag of a value that changes at discrete times.
#[derive(Clone, Copy, Debug)]
struct Lag {
    from: f64,
    to: f64,
    t0: f64,
    tau: f64,
}

impl Lag {
    fn new(v: f64) -> Lag {
        Lag { from: v, to: v, t0: 0.0, tau: 1.0 }
    }
    fn value(&self, t: f64) -> f64 {
        let dt = (t - self.t0).max(0.0);
        self.to + (self.from - self.to) * (-dt / self.tau).cr_exp()
    }
    fn set(&mut self, t: f64, v: f64, tau: f64) {
        self.from = self.value(t);
        self.to = v;
        self.t0 = t;
        self.tau = tau.max(1e-12);
    }
    fn settle(&mut self, v: f64) {
        self.from = v;
        self.to = v;
    }
}

// --------------------------------------------------------------- photodiode

pub struct Photodiode {
    link: Option<OptLink>,
    d: Led,
    cj: Cap2,
    cj0: f64,
    g2: G2,
    s_lux: f64,
    lux: f64,
}

impl Photodiode {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !PD_VARIANTS.contains(&v)) {
            return Err(variant_err(p, PD_VARIANTS));
        }
        Ok(Box::new(Photodiode {
            link: OptLink::from(p),
            d: Led::with_is(p.nets[0], p.nets[1], p.num("i_dark", 2e-9), 1.0),
            cj: Cap2::default(),
            cj0: p.num("cj0", 70e-12),
            g2: G2::default(),
            s_lux: p.num("s_lux", 5e-8),
            lux: p.num("lux", 100.0),
        }))
    }
    fn iph(&self) -> f64 {
        self.s_lux * self.lux
    }
    /// Linked photocurrent and its slope w.r.t. the emitter voltage.
    fn iph_link(&self, x: &[f64]) -> (f64, f64, f64) {
        match &self.link {
            Some(l) => {
                let v = l.v(x);
                let (i, g) = l.iv(v);
                (self.s_lux * l.gain * i, self.s_lux * l.gain * g, v)
            }
            None => (0.0, 0.0, 0.0),
        }
    }
}

impl Device for Photodiode {
    fn setup(&mut self, s: &mut Setup) {
        self.d.setup(s);
        self.cj = Cap2::new(s, self.d.a, self.d.k);
        self.g2 = G2::new(s, self.d.a, self.d.k);
        if let Some(l) = self.link.as_mut() {
            l.vm = Vccs::new(s, self.d.a, self.d.k, l.a, l.k);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.d.load(cx);
        self.cj.load(cx, self.cj0);
        // photocurrent flows cathode -> anode inside the part
        self.g2.current(cx, -self.iph());
        if let Some(l) = &self.link {
            let (i, g, v) = self.iph_link(cx.x);
            // i(v) ~ i0 + g (v - v0), cathode -> anode: -(...) from anode to cathode
            l.vm.stamp(cx, -g);
            self.g2.current(cx, -(i - g * v));
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.d.converged(x)
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let i = self.d.current(x) + self.cj.current(st) - self.iph() - self.iph_link(x).0;
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let li = self.link.as_ref().map_or(0.0, |l| l.gain * l.iv(l.v(_x)).0);
        out.push(("lux", self.lux + li));
        out.push(("i_ph", self.iph() + self.iph_link(_x).0));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.lux = p.num("lux", 100.0);
        Ok(true)
    }
}

// ----------------------------------------------------------------- phototr

pub struct Phototr {
    link: Option<OptLink>,
    q: Npn,
    c: usize,
    b: usize,
    g2: G2,
    s_lux: f64,
    bf: f64,
    i_dark: f64,
    tr: f64,
    lux: Lag,
    want: Option<f64>,
    t_acc: f64,
}

impl Phototr {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !PT_VARIANTS.contains(&v)) {
            return Err(variant_err(p, PT_VARIANTS));
        }
        let bf = p.num("bf", 500.0);
        let own = p.nets.len() - p.num("link_nets", 0.0) as usize;
        let b = if own > 2 { p.nets[2] } else { usize::MAX };
        let mut q = Npn::new(p.nets[0], b, p.nets[1], 1e-14, bf, 1.0);
        q.gbe = 1e-9;
        Ok(Box::new(Phototr {
            link: OptLink::from(p),
            q,
            c: p.nets[0],
            b,
            g2: G2::default(),
            s_lux: p.num("s_lux", 1e-6),
            bf,
            i_dark: p.num("i_dark", 1e-7),
            tr: p.num("tr", 15e-6),
            lux: Lag::new(p.num("lux", 100.0)),
            want: None,
            t_acc: 0.0,
        }))
    }
    fn ib(&self, t: f64) -> f64 {
        (self.s_lux * self.lux.value(t) + self.i_dark) / self.bf
    }
    /// Linked base photocurrent (c -> b), its slope and the emitter voltage.
    fn ib_link(&self, x: &[f64]) -> (f64, f64, f64) {
        match &self.link {
            Some(l) => {
                let v = l.v(x);
                let (i, g) = l.iv(v);
                let k = self.s_lux * l.gain / self.bf;
                (k * i, k * g, v)
            }
            None => (0.0, 0.0, 0.0),
        }
    }
}

impl Device for Phototr {
    fn setup(&mut self, s: &mut Setup) {
        if self.b == usize::MAX {
            self.b = s.internal("base");
        }
        self.q.b = self.b;
        self.q.setup(s);
        self.g2 = G2::new(s, self.c, self.b);
        if let Some(l) = self.link.as_mut() {
            l.vm = Vccs::new(s, self.c, self.b, l.a, l.k);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.q.load(cx);
        // photocurrent c -> b
        self.g2.current(cx, self.ib(cx.t));
        if let Some(l) = &self.link {
            let (i, g, v) = self.ib_link(cx.x);
            l.vm.stamp(cx, g);
            self.g2.current(cx, i - g * v);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.q.converged(x)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        if let Some(l) = self.want.take() {
            if a.dc {
                self.lux.settle(l);
            } else {
                self.lux.set(a.t, l, self.tr / 2.2);
            }
            return true;
        }
        false
    }
    fn max_step(&self) -> f64 {
        f64::INFINITY
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let (ic, ib) = self.q.currents(x);
        let ip = self.ib(self.t_acc) + self.ib_link(x).0;
        out[0] = ic + ip;
        out[1] = -(ic + ib);
        if out.len() > 2 {
            out[2] = ib - ip;
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("lux", self.lux.to));
        out.push(("ic", self.q.currents(x).0));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.want = Some(p.num("lux", 100.0));
        Ok(true)
    }
}

// --------------------------------------------------------------------- ldr

pub struct Ldr {
    a: usize,
    b: usize,
    g2: G2,
    r10: f64,
    gamma: f64,
    r_dark: f64,
    t_rise: f64,
    t_fall: f64,
    lnr: Lag,
    lux: f64,
    want: Option<f64>,
    t_acc: f64,
}

impl Ldr {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let mut l = Ldr {
            a: p.nets[0],
            b: p.nets[1],
            g2: G2::default(),
            r10: p.num("r10", 15e3),
            gamma: p.num("gamma", 0.7),
            r_dark: p.num("r_dark", 1e6),
            t_rise: p.num("t_rise", 20e-3),
            t_fall: p.num("t_fall", 30e-3),
            lnr: Lag::new(0.0),
            lux: p.num("lux", 100.0),
            want: None,
            t_acc: 0.0,
        };
        let r = l.r_of(l.lux);
        l.lnr = Lag::new(r.cr_ln());
        Ok(Box::new(l))
    }
    /// R(lux) = min(r_dark, r10 (lux/10)^-gamma) (DEVICES_EXT B7: the dark resistance is the ceiling of the power law,
    /// not a resistor in parallel with it; beta W1-13).
    pub fn r_of(&self, lux: f64) -> f64 {
        let rl = self.r10 * (lux.max(1e-6) / 10.0).cr_powf(-self.gamma);
        rl.min(self.r_dark)
    }
}

impl Device for Ldr {
    fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.b);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.g2.conductance(cx, (-self.lnr.value(cx.t)).cr_exp());
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        if let Some(l) = self.want.take() {
            self.lux = l;
            let target = self.r_of(l).cr_ln();
            if a.dc {
                self.lnr.settle(target);
            } else {
                let darker = target > self.lnr.value(a.t);
                self.lnr.set(a.t, target, if darker { self.t_fall } else { self.t_rise });
            }
            return true;
        }
        false
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.g2.v(x) * (-self.lnr.value(self.t_acc)).cr_exp();
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("lux", self.lux));
        out.push(("r", self.lnr.value(self.t_acc).cr_exp()));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.lnr.value(self.t_acc).cr_exp()
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.want = Some(p.num("lux", 100.0));
        Ok(true)
    }
}

// ------------------------------------------------------------------- solar

pub struct Solar {
    p: usize,
    m: usize,
    j: usize,
    d: Led,
    grs: G2,
    gsh: G2,
    rs: f64,
    rsh: f64,
    isc: f64,
    g: f64,
    /// what the temperature model was built from (cell temperature, reference, tc_isc, tc_voc), to see a change
    tkey: [f64; 4],
}

/// Short-circuit current, open-circuit voltage (per cell) and diode emission coefficient at the cell temperature: the datasheet
/// values hold at `tnom`; Isc and Voc move by `tc_isc` and `tc_voc` (percent per kelvin) and the junction's thermal voltage
/// follows the absolute temperature, so the dark current (and with it the whole I-V, the fill factor and Pmax) shifts with it.
/// Nothing set: the values as given, at the model's fixed thermal voltage.
fn solar_at_temp(p: &Part) -> (f64, f64, f64) {
    let (isc, voc, n) = (p.num("isc", 0.1), p.num("voc", 0.6), p.num("n", 1.3));
    if !["temp", "tnom", "tc_isc", "tc_voc"].iter().any(|k| p.has(k)) {
        return (isc, voc, n);
    }
    let (t, tn) = (p.num("temp", 25.0), p.num("tnom", 25.0));
    let dt = t - tn;
    (isc * (1.0 + 0.01 * p.num("tc_isc", 0.0) * dt), voc * (1.0 + 0.01 * p.num("tc_voc", 0.0) * dt), n * (t + 273.15) / (tn + 273.15))
}

impl Solar {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let cells = p.num("cells", 1.0);
        let (isc_t, voc_t, n) = solar_at_temp(p);
        let i0 = isc_t / ((voc_t / (n * VT)).cr_exp() - 1.0);
        Ok(Box::new(Solar {
            tkey: [p.num("temp", 25.0), p.num("tnom", 25.0), p.num("tc_isc", 0.0), p.num("tc_voc", 0.0)],
            p: p.nets[0],
            m: p.nets[1],
            j: 0,
            d: Led::with_is(0, p.nets[1], i0, n * cells),
            grs: G2::default(),
            gsh: G2::default(),
            rs: p.num("rs", 0.1),
            rsh: p.num("rsh", 1e3),
            isc: isc_t,
            g: p.num("g", 1000.0),
        }))
    }
    fn iph(&self) -> f64 {
        self.isc * self.g / 1000.0
    }
}

impl Device for Solar {
    fn setup(&mut self, s: &mut Setup) {
        self.j = s.internal("junction");
        self.d.a = self.j;
        self.d.setup(s);
        self.grs = G2::new(s, self.p, self.j);
        self.gsh = G2::new(s, self.j, self.m);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.d.load(cx);
        self.grs.conductance(cx, 1.0 / self.rs.max(1e-6));
        self.gsh.conductance(cx, 1.0 / self.rsh);
        // photocurrent - -> j inside the cell (delivers current out of +)
        self.gsh.current(cx, -self.iph());
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.d.converged(x)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.grs.v(x) / self.rs.max(1e-6);
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let i = self.grs.v(x) / self.rs.max(1e-6);
        out.push(("g", self.g));
        out.push(("p", -(x[self.p] - x[self.m]) * i));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.g = p.num("g", 1000.0);
        let key = [p.num("temp", 25.0), p.num("tnom", 25.0), p.num("tc_isc", 0.0), p.num("tc_voc", 0.0)];
        // a new cell temperature changes the diode: build again
        Ok(key == self.tkey && solar_at_temp(p).0 == self.isc)
    }
}

// -------------------------------------------------------------------- hall

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum HallKind {
    Switch,
    Latch,
    Omni,
    Linear,
}

pub struct Hall {
    kind: HallKind,
    n: [usize; 3],
    sup: G2,
    lo: G2,
    hi: G2,
    out_edge: crate::device::Edge,
    b: f64,
    bop: f64,
    brp: f64,
    sens: f64,
    icc: f64,
    od: bool,
    on: bool,
    /// linear: output target as a fraction of VCC (quasi-static).
    k: f64,
    want: bool,
}

impl Hall {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let kind = match p.variant.as_deref() {
            None | Some("switch") => HallKind::Switch,
            Some("latch") => HallKind::Latch,
            Some("omni") => HallKind::Omni,
            Some("linear") => HallKind::Linear,
            Some(_) => return Err(variant_err(p, HALL_VARIANTS)),
        };
        let bop = p.num("bop", 10.0);
        let mut h = Hall {
            kind,
            n: [p.nets[0], p.nets[1], p.nets[2]],
            sup: G2::default(),
            lo: G2::default(),
            hi: G2::default(),
            out_edge: crate::device::Edge::new(0.0, 1e-7),
            b: p.num("b", 0.0),
            bop,
            brp: p.num("brp", if kind == HallKind::Latch { -bop } else { 7.0 }),
            sens: p.num("sens", 14.0),
            icc: p.num("icc", 4e-3),
            od: p.num("od", if kind == HallKind::Omni { 0.0 } else { 1.0 }) >= 0.5,
            on: false,
            k: 0.5,
            want: false,
        };
        h.on = h.next_state(false);
        let v = if h.on { 1.0 } else { 0.0 };
        h.out_edge = crate::device::Edge { from: v, target: v, t0: -1.0, tr: 1e-7 };
        Ok(Box::new(h))
    }
    fn next_state(&self, on: bool) -> bool {
        let b = if self.kind == HallKind::Omni { self.b.abs() } else { self.b };
        if b >= self.bop {
            true
        } else if b <= self.brp {
            false
        } else {
            on
        }
    }
}

impl Device for Hall {
    fn setup(&mut self, s: &mut Setup) {
        let [v, g, o] = self.n;
        self.sup = G2::new(s, v, g);
        self.lo = G2::new(s, o, g);
        self.hi = G2::new(s, o, v);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let v = self.sup.v(cx.x);
        let th = (v / 0.2).cr_tanh();
        let gs = self.icc * (1.0 - th * th) / 0.2;
        self.sup.conductance(cx, gs);
        self.sup.current(cx, self.icc * th - gs * v);
        if self.kind == HallKind::Linear {
            // out = gnd + k (vcc - gnd) behind 100 ohm: split as conductances to VCC and GND
            let g = 1.0 / 100.0;
            self.hi.conductance(cx, g * self.k);
            self.lo.conductance(cx, g * (1.0 - self.k));
        } else {
            // output on = pulled low (25 ohm); push-pull drives high when off
            let s = self.out_edge.value(cx.t);
            self.lo.conductance(cx, s / 25.0 + 1e-9);
            if !self.od {
                self.hi.conductance(cx, (1.0 - s) / 50.0 + 1e-9);
            }
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let mut ch = false;
        if self.kind == HallKind::Linear {
            let vcc = self.sup.v(a.x).max(0.5);
            // ratiometric: out = VCC/2 + sens B (VCC / 5 V), clamped to 0.2 V from the rails
            let k = (0.5 + self.sens * 1e-3 * self.b / 5.0).clamp(0.2 / vcc, 1.0 - 0.2 / vcc).clamp(0.0, 1.0);
            if (k - self.k).abs() > 1e-9 {
                self.k = k;
                ch = true;
            }
            return ch;
        }
        if self.want {
            self.want = false;
            let on = self.next_state(self.on);
            if on != self.on {
                self.on = on;
                let v = if on { 1.0 } else { 0.0 };
                if a.dc {
                    self.out_edge = crate::device::Edge { from: v, target: v, t0: -1.0, tr: 1e-7 };
                } else {
                    self.out_edge.go(a.t, v);
                }
                ch = true;
            }
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.out_edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let is = self.icc * (self.sup.v(x) / 0.2).cr_tanh();
        let (glo, ghi) = if self.kind == HallKind::Linear {
            (0.01 * (1.0 - self.k), 0.01 * self.k)
        } else {
            let s = self.out_edge.target;
            (s / 25.0 + 1e-9, if self.od { 0.0 } else { (1.0 - s) / 50.0 + 1e-9 })
        };
        let il = self.lo.v(x) * glo;
        let ih = self.hi.v(x) * ghi;
        out[2] = il + ih;
        out[1] = -il - is;
        out[0] = -ih + is;
    }
    fn readouts(&self, _x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("b", self.b));
        out.push(("state", self.on as u8 as f64));
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        if self.kind != HallKind::Linear {
            out.push(DigitalValue::bit("out_low", self.on));
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.b = p.num("b", 0.0);
        self.want = true;
        Ok(true)
    }
    fn save(&self) -> Vec<f64> {
        // latch / switch output state (hysteresis): kept across a topology edit
        let mut v = vec![self.on as u8 as f64, self.k];
        self.out_edge.save_into(&mut v);
        v
    }
    fn restore(&mut self, s: &[f64]) {
        if s.len() >= 5 {
            self.on = s[0] != 0.0;
            self.k = s[1];
            self.out_edge = self.out_edge.restored(s, 2);
        }
    }
}
