//! Passives with the parameters a datasheet gives beyond the plain value (BetterSPICE 0.6.1). Each of `Res`, `Cap` and
//! `Ind` in passive.rs stays exactly what it was; `devices::build` hands a part to the models here only when it sets at
//! least one of these keys, so a part that sets none of them has the very same stamps and results as before.
//!
//! | part | key | meaning | SPICE |
//! |---|---|---|---|
//! | res, cap, ind | `tc1`, `tc2` (1/K, 1/K^2), `temp`, `tnom` (deg C, 27) | value x (1 + tc1 dT + tc2 dT^2), dT = temp - tnom | R/C/L `tc1 tc2 temp` |
//! | res | `vc1` (1/V), `vc2` (1/V^2) | R(v) = r (1 + vc1 v + vc2 v^2), v across the resistive element | `R='r*(1+vc1*v(a,b)+vc2*v(a,b)**2)'` |
//! | res | `esl` (H), `cp` (F) | series inductance, capacitance across the whole part | `L`, `C` cards |
//! | cap | `rleak` (ohm) | insulation / leakage resistance across the capacitor proper | `R` card |
//! | cap | `cbias` [[V, ratio]] | DC-bias derating: small-signal capacitance c ratio(abs v); charge = integral | `Q=` expression |
//! | cap | `dc_bias`, `vrated` (50) | ceramic DC bias without a curve: ratio 1 - dc_bias (v / vrated)^2, held beyond vrated | `q=` expression |
//! | cap | variant `trimmer`: `cmin`, `cmax`, `pos` | C = cmin + pos (cmax - cmin) in place of `c` (plain capacitor model too) | C card |
//! | ind | `lisat` [[A, ratio]] | saturation: small-signal inductance l ratio(abs i); flux = integral | `flux=` expression |
//! | ind | `isat` (A) | saturation without a curve: ratio 1 / (1 + (i / isat)^2), flux l isat atan(i / isat) | `L=` expression |
//! | ind | `srf` (Hz) | self-resonant frequency: sets `cp` = 1 / (l (2 pi srf)^2) when `cp` is not given | `C` card |
//!
//! Capacitor and inductor curves are the differential values an LCR meter reads at a DC bias, so the charge of the
//! capacitor is q(v) = c sgn(v) integral(0..abs v) of ratio, and the flux of the inductor is the same in the current.

use crate::circuit::Part;
use crate::device::{Cap2, Device, Keep, G2};
use crate::devices::curve::Curve;
use crate::devices::ext::common::Coil;
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};
use crate::math::CrMath as _;

/// 1 + tc1 dT + tc2 dT^2 when the part sets a temperature coefficient (`None`: the value is used as it is).
pub fn tempco(p: &Part) -> Option<f64> {
    let (t1, t2) = (p.num("tc1", 0.0), p.num("tc2", 0.0));
    if t1 == 0.0 && t2 == 0.0 {
        return None;
    }
    let dt = p.num("temp", 27.0) - p.num("tnom", 27.0);
    Some(1.0 + t1 * dt + t2 * dt * dt)
}

/// new / old when both are positive and finite and differ (a stored charge or flux that scales with the value).
fn ratio_of(o: f64, n: f64) -> Option<f64> {
    (o > 0.0 && n > 0.0 && o.is_finite() && n.is_finite() && o != n).then(|| n / o)
}

/// The small-signal value of a capacitor (against |v|) or an inductor (against |i|) over its nominal value: a datasheet
/// curve, or the closed forms of DEVICES_EXT B1 (0.7.1, beta W1-02 / W1-04).
#[derive(Clone, Debug, PartialEq)]
pub enum Ratio {
    Curve(Curve),
    /// ceramic DC bias: 1 - k (a / vr)^2 up to a = vr, held at 1 - k beyond the rating
    DcBias { k: f64, vr: f64 },
    /// inductor saturation: 1 / (1 + (a / isat)^2)
    Isat(f64),
}
impl Ratio {
    #[inline]
    pub fn at(&self, a: f64) -> f64 {
        match self {
            Ratio::Curve(k) => k.at(a),
            Ratio::DcBias { k, vr } => {
                let u = a.min(*vr) / vr;
                1.0 - k * u * u
            }
            Ratio::Isat(s) => 1.0 / (1.0 + (a / s) * (a / s)),
        }
    }
    /// The integral of the ratio from 0 to a (a >= 0): charge over c, flux over l.
    #[inline]
    pub fn integral(&self, a: f64) -> f64 {
        match self {
            Ratio::Curve(k) => k.integral(a),
            Ratio::DcBias { k, vr } => {
                let u = a.min(*vr);
                u - k * u * u * u / (3.0 * vr * vr) + (1.0 - k) * (a - u)
            }
            Ratio::Isat(s) => s * (a / s).cr_atan(),
        }
    }
}
/// Largest `dc_bias` the model takes: the derated capacitance stays at least 5 % of `c`.
pub const DC_BIAS_MAX: f64 = 0.95;
/// The capacitor's bias law: the `cbias` curve, else `dc_bias` (> 0) with `vrated` (50 V): C(v) = c (1 - dc_bias (v / vrated)^2).
pub fn cap_ratio(p: &Part) -> Option<Ratio> {
    if let Some(k) = Curve::read(p, "cbias") {
        return Some(Ratio::Curve(k));
    }
    let (k, vr) = (p.num("dc_bias", 0.0), p.num("vrated", 50.0));
    (k > 0.0 && k.is_finite() && vr > 0.0 && vr.is_finite()).then(|| Ratio::DcBias { k: k.min(DC_BIAS_MAX), vr })
}
/// The inductor's saturation law: the `lisat` curve, else `isat` (> 0, finite): L(i) = l / (1 + (i / isat)^2).
pub fn ind_ratio(p: &Part) -> Option<Ratio> {
    if let Some(k) = Curve::read(p, "lisat") {
        return Some(Ratio::Curve(k));
    }
    let s = p.num("isat", f64::INFINITY);
    (s > 0.0 && s.is_finite()).then_some(Ratio::Isat(s))
}
/// The capacitance of a capacitor part before its tempco: `c`, or for the `trimmer` variant with `cmax` set
/// cmin + pos (cmax - cmin) (DEVICES_EXT B1; `cmin` 0, `pos` 0.5, clamped to 0..1).
pub fn cap_value(p: &Part) -> f64 {
    if p.variant.as_deref() == Some("trimmer") && p.has("cmax") {
        let (lo, hi) = (p.num("cmin", 0.0), p.num("cmax", 0.0));
        let pos = p.num("pos", 0.5).clamp(0.0, 1.0);
        let c = lo + pos * (hi - lo);
        if c > 0.0 && c.is_finite() {
            return c;
        }
    }
    p.num("c", 1e-6)
}
/// Charge of a capacitor part at voltage v: c (with its tempco) times the integral of its bias law.
fn cap_charge(p: &Part, v: f64) -> f64 {
    let c = cap_value(p) * tempco(p).unwrap_or(1.0);
    match cap_ratio(p) {
        None => c * v,
        Some(k) => c * v.signum() * k.integral(v.abs()),
    }
}
/// Flux of an inductor part at current i.
fn ind_flux(p: &Part, i: f64) -> f64 {
    let l = p.num("l", 1e-3) * tempco(p).unwrap_or(1.0);
    match ind_ratio(p) {
        None => l * i,
        Some(k) => l * i.signum() * k.integral(i.abs()),
    }
}

fn pos(p: &Part, key: &str) -> f64 {
    let v = p.num(key, 0.0);
    if v.is_finite() && v > 0.0 {
        v
    } else {
        0.0
    }
}

/// Does this resistor need [`ResX`]?
pub fn res_wants(p: &Part) -> bool {
    tempco(p).is_some() || p.num("vc1", 0.0) != 0.0 || p.num("vc2", 0.0) != 0.0 || pos(p, "esl") > 0.0 || pos(p, "cp") > 0.0
}
pub fn res_nonlinear(p: &Part) -> bool {
    p.num("vc1", 0.0) != 0.0 || p.num("vc2", 0.0) != 0.0
}
/// Does this capacitor need [`CapX`]?
pub fn cap_wants(p: &Part) -> bool {
    tempco(p).is_some() || pos(p, "rleak") > 0.0 || cap_ratio(p).is_some()
}
pub fn cap_nonlinear(p: &Part) -> bool {
    cap_ratio(p).is_some()
}
/// Does this inductor need [`IndX`]?
pub fn ind_wants(p: &Part) -> bool {
    tempco(p).is_some() || ind_ratio(p).is_some() || pos(p, "srf") > 0.0 || p.has("dcr_tc")
}
/// The winding resistance: `dcr`, times 1 + dcr_tc dT when the part sets the coefficient (copper: 0.0039 per kelvin), dT = temp - tnom.
pub fn dcr_of(p: &Part) -> f64 {
    let dcr = p.num("dcr", 0.0);
    if p.has("dcr_tc") {
        dcr * (1.0 + p.num("dcr_tc", 0.0) * (p.num("temp", 27.0) - p.num("tnom", 27.0)))
    } else {
        dcr
    }
}
pub fn ind_nonlinear(p: &Part) -> bool {
    ind_ratio(p).is_some()
}
/// The parallel capacitance of an inductor: `cp`, else the one that puts the self-resonance at `srf`.
pub fn ind_cp(p: &Part) -> f64 {
    if p.has("cp") {
        return p.num("cp", 0.0);
    }
    let (l, f) = (p.num("l", 1e-3), pos(p, "srf"));
    if f > 0.0 && l > 0.0 {
        1.0 / (l * (std::f64::consts::TAU * f).cr_powi(2))
    } else {
        0.0
    }
}

// ----------------------------------------------------------------------------------------------- resistor

/// Resistor with a temperature coefficient, a voltage coefficient, series inductance and parallel capacitance:
/// pin a - ESL - R(v) - pin b, with CP across the whole part.
pub struct ResX {
    a: usize,
    b: usize,
    r: f64,
    vc1: f64,
    vc2: f64,
    esl: f64,
    cp: f64,
    mid: usize,
    coil: Coil,
    g2: G2,
    cpar: Cap2,
}
/// Smallest factor R(v) / r may reach: a large voltage coefficient must not turn the resistance negative.
const RF_MIN: f64 = 1e-3;
impl ResX {
    pub fn new(p: &Part) -> ResX {
        let mut x = ResX { a: p.nets[0], b: p.nets[1], r: 1.0, vc1: 0.0, vc2: 0.0, esl: 0.0, cp: 0.0, mid: 0, coil: Coil::default(), g2: G2::default(), cpar: Cap2::default() };
        x.read(p);
        x
    }
    fn read(&mut self, p: &Part) {
        self.r = (p.num("r", 1000.0) * tempco(p).unwrap_or(1.0)).max(1e-9);
        self.vc1 = p.num("vc1", 0.0);
        self.vc2 = p.num("vc2", 0.0);
        self.esl = pos(p, "esl");
        self.cp = pos(p, "cp");
    }
    /// Current through the resistive element and its small-signal conductance at v.
    fn f(&self, v: f64) -> (f64, f64) {
        let mut s = 1.0 + self.vc1 * v + self.vc2 * v * v;
        let mut ds = self.vc1 + 2.0 * self.vc2 * v;
        if s < RF_MIN {
            s = RF_MIN;
            ds = 0.0;
        }
        (v / (self.r * s), (s - v * ds) / (self.r * s * s))
    }
}
impl Device for ResX {
    fn setup(&mut self, s: &mut Setup) {
        let top = if self.esl > 0.0 {
            let n = s.internal("esl");
            self.coil = Coil::new(self.a, n, 0.0, self.esl);
            self.coil.setup(s, "esl");
            n
        } else {
            self.a
        };
        self.mid = top;
        self.g2 = G2::new(s, top, self.b);
        if self.cp > 0.0 {
            self.cpar = Cap2::new(s, self.a, self.b);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if self.esl > 0.0 {
            self.coil.load_l(cx, self.esl);
        }
        let v = self.g2.v(cx.x);
        let (i, g) = self.f(v);
        self.g2.conductance(cx, g);
        self.g2.current(cx, i - g * v);
        if self.cp > 0.0 {
            self.cpar.load(cx, self.cp);
        }
    }
    fn noise(&self, x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        out.push(crate::noise::NoiseSrc::thermal("thermal", self.g2.a, self.g2.b, self.f(self.g2.v(x)).1, crate::noise::T_NOM));
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let mut i = if self.esl > 0.0 { self.coil.i(x) } else { self.f(self.g2.v(x)).0 };
        if self.cp > 0.0 {
            i += self.cpar.current(st);
        }
        out[0] = i;
        out[1] = -i;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        if !res_wants(p) || (pos(p, "esl") > 0.0) != (self.esl > 0.0) || (pos(p, "cp") > 0.0) != (self.cp > 0.0) {
            return Ok(false);
        }
        self.read(p);
        Ok(true)
    }
    fn keep_on_update(&self, old: &Part, new: &Part, _x: &[f64]) -> Vec<Keep> {
        if self.cp > 0.0 {
            ratio_of(pos(old, "cp"), pos(new, "cp")).map(|r| Keep::Scale(self.cpar.st, r)).into_iter().collect()
        } else {
            Vec::new()
        }
    }
}

// --------------------------------------------------------------------------------------------- capacitor

/// Capacitor with ESL, ESR, an initial voltage as `Cap`, plus a temperature coefficient, a leakage resistance and a
/// DC-bias derating curve: pin a - ESL - ESR - (C || Rleak) - pin b.
pub struct CapX {
    a: usize,
    b: usize,
    c: f64,
    esr: f64,
    esl: f64,
    rleak: f64,
    ic: Option<f64>,
    bias: Option<Ratio>,
    top: usize,
    coil: Coil,
    cap: Cap2,
    resr: G2,
    gleak: G2,
    br: usize,
    h_ab: usize,
    h_bb: usize,
    h_bra: usize,
    h_brb: usize,
    h_brbr: usize,
    st: usize,
}
impl CapX {
    pub fn new(p: &Part) -> CapX {
        let mut x = CapX {
            a: p.nets[0],
            b: p.nets[1],
            c: 0.0,
            esr: 0.0,
            esl: 0.0,
            rleak: 0.0,
            ic: if p.has("ic") { Some(p.num("ic", 0.0)) } else { None },
            bias: None,
            top: 0,
            coil: Coil::default(),
            cap: Cap2::default(),
            resr: G2::default(),
            gleak: G2::default(),
            br: 0,
            h_ab: 0,
            h_bb: 0,
            h_bra: 0,
            h_brb: 0,
            h_brbr: 0,
            st: 0,
        };
        x.read(p);
        x
    }
    fn read(&mut self, p: &Part) {
        self.c = cap_value(p) * tempco(p).unwrap_or(1.0);
        self.esr = p.num("esr", 0.0);
        self.esl = p.num("esl", 0.0);
        self.rleak = pos(p, "rleak");
        self.bias = cap_ratio(p);
        if self.ic.is_some() {
            self.ic = Some(p.num("ic", 0.0));
        }
    }
    /// Charge and small-signal capacitance at voltage v.
    #[inline]
    fn qc(&self, v: f64) -> (f64, f64) {
        match &self.bias {
            None => (self.c * v, self.c),
            Some(k) => (self.c * v.signum() * k.integral(v.abs()), self.c * k.at(v.abs())),
        }
    }
}
impl Device for CapX {
    fn setup(&mut self, s: &mut Setup) {
        let after_l = if self.esl > 0.0 {
            let n = s.internal("esl");
            self.coil = Coil::new(self.a, n, 0.0, self.esl);
            self.coil.setup(s, "esl");
            n
        } else {
            self.a
        };
        self.top = if self.esr > 0.0 {
            let mid = s.internal("esr");
            self.resr = G2::new(s, after_l, mid);
            mid
        } else {
            after_l
        };
        if self.rleak > 0.0 {
            self.gleak = G2::new(s, self.top, self.b);
        }
        if self.ic.is_some() {
            self.br = s.branch("");
            self.h_ab = s.entry(self.top, self.br);
            self.h_bb = s.entry(self.b, self.br);
            self.h_bra = s.entry(self.br, self.top);
            self.h_brb = s.entry(self.br, self.b);
            self.h_brbr = s.entry(self.br, self.br);
            self.st = s.state_charge();
        } else {
            self.cap = Cap2::new(s, self.top, self.b);
        }
    }
    fn noise(&self, _x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        if self.esr > 0.0 {
            out.push(crate::noise::NoiseSrc::thermal("esr", self.resr.a, self.resr.b, 1.0 / self.esr, crate::noise::T_NOM));
        }
        if self.rleak > 0.0 {
            out.push(crate::noise::NoiseSrc::thermal("rleak", self.gleak.a, self.gleak.b, 1.0 / self.rleak, crate::noise::T_NOM));
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if self.esl > 0.0 {
            self.coil.load_l(cx, self.esl);
        }
        if self.esr > 0.0 {
            self.resr.conductance(cx, 1.0 / self.esr);
        }
        if self.rleak > 0.0 {
            self.gleak.conductance(cx, 1.0 / self.rleak);
        }
        match self.ic {
            None => {
                let v = self.cap.g.v(cx.x);
                let (q, c) = self.qc(v);
                let (cq, ag0) = cx.integrate(self.cap.st, q);
                if ag0 != 0.0 {
                    let geq = ag0 * c;
                    self.cap.g.conductance(cx, geq);
                    self.cap.g.current(cx, cq - geq * v);
                }
            }
            Some(ic) => {
                cx.m[self.h_ab] += 1.0;
                cx.m[self.h_bb] -= 1.0;
                let v = cx.x[self.top] - cx.x[self.b];
                if cx.dc() {
                    // as Cap: IC= only matters with uic; the operating point sees an open capacitor
                    let q = if cx.uic { self.qc(ic).0 } else { self.qc(v).0 };
                    cx.integrate(self.st, q);
                    cx.m[self.h_brbr] += 1.0;
                } else {
                    let (q, c) = self.qc(v);
                    let (cq, ag0) = cx.integrate(self.st, q);
                    let geq = ag0 * c;
                    cx.m[self.h_brbr] += 1.0;
                    cx.m[self.h_bra] -= geq;
                    cx.m[self.h_brb] += geq;
                    cx.rhs[self.br] += cq - geq * v;
                }
            }
        }
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let i = if self.esl > 0.0 {
            self.coil.i(x)
        } else {
            let leak = if self.rleak > 0.0 { self.gleak.v(x) / self.rleak } else { 0.0 };
            match self.ic {
                None => self.cap.current(st) + leak,
                Some(_) => x[self.br] + leak,
            }
        };
        out[0] = i;
        out[1] = -i;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        if !cap_wants(p) || (p.num("esr", 0.0) > 0.0) != (self.esr > 0.0) || (p.num("esl", 0.0) > 0.0) != (self.esl > 0.0) || (pos(p, "rleak") > 0.0) != (self.rleak > 0.0) || p.has("ic") != self.ic.is_some() {
            return Ok(false);
        }
        self.read(p);
        Ok(true)
    }
    /// A live edit keeps the capacitor's voltage: its charge follows the value (scaled when only c or its tempco
    /// changed, moved to what the new curve holds at the present voltage when the bias curve changed).
    fn keep_on_update(&self, old: &Part, new: &Part, x: &[f64]) -> Vec<Keep> {
        let st = if self.ic.is_some() { self.st } else { self.cap.st };
        if cap_ratio(old) != cap_ratio(new) {
            let v = x[self.top] - x[self.b];
            let d = cap_charge(new, v) - cap_charge(old, v);
            return if d != 0.0 { vec![Keep::Shift(st, d)] } else { Vec::new() };
        }
        let f = |p: &Part| cap_value(p) * tempco(p).unwrap_or(1.0);
        ratio_of(f(old), f(new)).map(|r| Keep::Scale(st, r)).into_iter().collect()
    }
}

// ---------------------------------------------------------------------------------------------- inductor

/// Inductor as `Ind` (series DCR, parallel `cp` and `rp`, initial current) plus a temperature coefficient, a
/// saturation curve and the self-resonant frequency as a way to give `cp`.
pub struct IndX {
    a: usize,
    b: usize,
    l: f64,
    dcr: f64,
    cp: f64,
    rp: f64,
    cpar: Cap2,
    gpar: G2,
    ic: Option<f64>,
    sat: Option<Ratio>,
    br: usize,
    h: [usize; 5],
    st: usize,
}
impl IndX {
    pub fn new(p: &Part) -> IndX {
        let mut x = IndX { a: p.nets[0], b: p.nets[1], l: 0.0, dcr: 0.0, cp: 0.0, rp: f64::INFINITY, cpar: Cap2::default(), gpar: G2::default(), ic: if p.has("ic") { Some(p.num("ic", 0.0)) } else { None }, sat: None, br: 0, h: [0; 5], st: 0 };
        x.read(p);
        x
    }
    fn read(&mut self, p: &Part) {
        self.l = p.num("l", 1e-3) * tempco(p).unwrap_or(1.0);
        self.dcr = dcr_of(p);
        self.cp = ind_cp(p);
        self.rp = p.num("rp", f64::INFINITY);
        self.sat = ind_ratio(p);
        if self.ic.is_some() {
            self.ic = Some(p.num("ic", 0.0));
        }
    }
    /// Flux and small-signal inductance at current i.
    #[inline]
    fn fl(&self, i: f64) -> (f64, f64) {
        match &self.sat {
            None => (self.l * i, self.l),
            Some(k) => (self.l * i.signum() * k.integral(i.abs()), self.l * k.at(i.abs())),
        }
    }
}
impl Device for IndX {
    fn setup(&mut self, s: &mut Setup) {
        self.br = s.branch("");
        self.h = [s.entry(self.a, self.br), s.entry(self.b, self.br), s.entry(self.br, self.a), s.entry(self.br, self.b), s.entry(self.br, self.br)];
        self.st = s.state_flux();
        if self.cp > 0.0 {
            self.cpar = Cap2::new(s, self.a, self.b);
        }
        if self.rp.is_finite() {
            self.gpar = G2::new(s, self.a, self.b);
        }
    }
    fn noise(&self, _x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        if self.dcr > 0.0 {
            out.push(crate::noise::NoiseSrc::thermal_v("dcr", self.br, self.dcr, crate::noise::T_NOM));
        }
        if self.rp.is_finite() && self.rp > 0.0 {
            out.push(crate::noise::NoiseSrc::thermal("rp", self.a, self.b, 1.0 / self.rp, crate::noise::T_NOM));
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if self.cp > 0.0 {
            self.cpar.load(cx, self.cp);
        }
        if self.rp.is_finite() {
            self.gpar.conductance(cx, 1.0 / self.rp);
        }
        cx.m[self.h[0]] += 1.0;
        cx.m[self.h[1]] -= 1.0;
        let i = cx.x[self.br];
        if cx.dc() && cx.uic {
            if let Some(ic) = self.ic {
                cx.integrate(self.st, self.fl(ic).0);
                cx.m[self.h[2]] += 1.0;
                cx.m[self.h[3]] -= 1.0;
                cx.m[self.h[4]] -= self.dcr;
                return;
            }
        }
        cx.m[self.h[2]] += 1.0;
        cx.m[self.h[3]] -= 1.0;
        let (flux, ld) = self.fl(i);
        let (cq, ag0) = cx.integrate(self.st, flux);
        cx.m[self.h[4]] -= self.dcr + ag0 * ld;
        cx.rhs[self.br] += cq - ag0 * ld * i;
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let mut i = x[self.br];
        if self.cp > 0.0 {
            i += self.cpar.current(st);
        }
        if self.rp.is_finite() {
            i += self.gpar.v(x) / self.rp;
        }
        out[0] = i;
        out[1] = -i;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let (cp, rp) = (ind_cp(p), p.num("rp", f64::INFINITY));
        if !ind_wants(p) || (cp > 0.0) != (self.cp > 0.0) || rp.is_finite() != self.rp.is_finite() || p.has("ic") != self.ic.is_some() {
            return Ok(false);
        }
        self.read(p);
        Ok(true)
    }
    fn branch(&self) -> Option<usize> {
        Some(self.br)
    }
    /// A live edit keeps the inductor's current: the flux follows the value (see `CapX::keep_on_update`); the parallel
    /// capacitance keeps its voltage.
    fn keep_on_update(&self, old: &Part, new: &Part, x: &[f64]) -> Vec<Keep> {
        let mut v = Vec::new();
        if ind_ratio(old) != ind_ratio(new) {
            let d = ind_flux(new, x[self.br]) - ind_flux(old, x[self.br]);
            if d != 0.0 {
                v.push(Keep::Shift(self.st, d));
            }
        } else {
            let f = |p: &Part| p.num("l", 1e-3) * tempco(p).unwrap_or(1.0);
            v.extend(ratio_of(f(old), f(new)).map(|r| Keep::Scale(self.st, r)));
        }
        if self.cp > 0.0 {
            v.extend(ratio_of(ind_cp(old), ind_cp(new)).map(|r| Keep::Scale(self.cpar.st, r)));
        }
        v
    }
}
