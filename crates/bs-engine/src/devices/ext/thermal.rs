//! Thermal parts: `fuse` (A8, refines the core fuse), `pptc` (A9), `ntc`
//! (A10), `ptc` (A11), `rtd` (A12) and `tcouple` (A13).
//!
//! Self-heating parts carry a thermal node (common::Thermal: internal
//! unknown T in degC, `cth dT/dt = P - (T - t_amb)/rth`) solved together
//! with the circuit, so inrush limiting, polyfuse tripping and PTC
//! self-regulation emerge from the coupled equations. `t_amb` is live.
//!
//! Fuse melting: energy state W (A^2 s) with `dW/dt = i^2 - W/tau`,
//! `tau = i2t / itrip^2`: it never blows below itrip in steady state and
//! blows after ~ i2t / i^2 on a large overload (the hot resistance only
//! changes the electrical resistance; see DEVICES_EXT A8). W is integrated
//! between accepted points (trapezoidal, exact exponential decay) and the
//! crossing W = i2t is located as an event.

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue, Edge, G2};
use crate::diag::{eng, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

const P_AB: &[&str] = &["a", "b"];
const P_PM: &[&str] = &["+", "-"];
pub const FUSE_VARIANTS: &[&str] = &["fast", "slow", "breaker", "thermal", "thermostat"];
pub const NTC_VARIANTS: &[&str] = &["sensor", "icl"];
pub const PTC_VARIANTS: &[&str] = &["switching", "linear"];
pub const RTD_VARIANTS: &[&str] = &["pt100", "pt1000", "ni1000"];
pub const TC_VARIANTS: &[&str] = &["K", "J", "T", "E", "N"];

pub fn pin_names(kind: &str, _variant: Option<&str>) -> Option<&'static [&'static str]> {
    match kind {
        "fuse" | "pptc" | "ntc" | "ptc" | "rtd" => Some(P_AB),
        "tcouple" => Some(P_PM),
        _ => None,
    }
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    pin_names(kind, variant).map(|_| &[2usize][..])
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "fuse" => vec![
            gt0("irated"),
            gt0("r"),
            gt0("itrip"),
            gt0("i2t"),
            gt0("vrated"),
            range("r_hot", 1.0, 1e3),
            gt0("roff"),
            gt0("imag"),
            any("t_open"),
            range("blown", 0.0, 1.0),
            any("t_amb"),
            any("t_close"),
            ge0("rth"),
            gt0("tau_th"),
        ],
        "pptc" => vec![gt0("ihold"), gt0("itrip"), gt0("r_min"), gt0("r1max"), gt0("t_trip"), gt0("i_ttrip"), gt0("vmax"), any("t_sw"), any("t_amb")],
        "ntc" => vec![gt0("r25"), gt0("beta"), range("t_amb", -273.0, 1e4), gt0("dissipation"), gt0("tau"), range("t_ref", -273.0, 1e4), any("sh_a"), any("sh_b"), any("sh_c"), gt0("pmax")],
        "ptc" => vec![gt0("r25"), range("t_amb", -273.0, 1e4), any("t_c"), gt0("slope"), gt0("r_max_ratio"), any("alpha"), any("beta2"), gt0("dissipation"), gt0("tau")],
        "rtd" => vec![gt0("r0"), range("t_amb", -273.0, 1e4), any("cvd_a"), any("cvd_b"), any("cvd_c"), gt0("dissipation"), gt0("tau")],
        "tcouple" => vec![range("t_hot", -273.0, 2000.0), range("t_cold", -273.0, 2000.0), gt0("r")],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed = match p.kind.as_str() {
        "fuse" => FUSE_VARIANTS,
        "ntc" => NTC_VARIANTS,
        "ptc" => PTC_VARIANTS,
        "rtd" => RTD_VARIANTS,
        "tcouple" => TC_VARIANTS,
        _ => &[],
    };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
            return;
        }
    }
    if p.kind == "pptc" {
        order_check(p, "ihold", p.num("ihold", 0.5), "itrip", p.num("itrip", 1.0), out);
        let t_amb = p.num("t_amb", 25.0);
        order_check(p, "t_amb", t_amb + 6.0, "t_sw", p.num("t_sw", 125.0), out);
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    pin_names(&p.kind, None)?;
    Some(DcInfo { groups: vec![vec![0, 1]], vbranches: vec![], ibranches: vec![], optional: vec![] })
}

// --------------------------------------------------------------------- fuse

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum FuseKind {
    Legacy,
    Fast,
    Slow,
    Breaker,
    Thermal,
    /// bimetal thermostat: opens above t_open, recloses below t_close (self-heating rth, tau_th)
    Thermostat,
}

pub struct Fuse {
    id: String,
    kind: FuseKind,
    a: usize,
    b: usize,
    g2: G2,
    r: f64,
    r_hot: f64,
    roff: f64,
    itrip: f64,
    i2t: f64,
    tau: f64,
    imag: f64,
    vrated: f64,
    t_open: f64,
    t_amb: f64,
    /// thermostat: reclose temperature, self-heating (K/W) and thermal time constant
    t_close: f64,
    rth: f64,
    tau_th: f64,
    rise: f64,
    /// Melting energy at the last accepted point and the i^2 there.
    w: f64,
    i2_acc: f64,
    t_acc: f64,
    edge: Edge,
    blown: bool,
    want_reset: bool,
    warned: bool,
    diags: Vec<Diag>,
}

impl Fuse {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let kind = match p.variant.as_deref() {
            None => FuseKind::Legacy,
            Some("fast") => FuseKind::Fast,
            Some("slow") => FuseKind::Slow,
            Some("breaker") => FuseKind::Breaker,
            Some("thermal") => FuseKind::Thermal,
            Some("thermostat") => FuseKind::Thermostat,
            Some(_) => return Err(variant_err(p, FUSE_VARIANTS)),
        };
        let irated = p.num("irated", 1.0);
        let legacy = kind == FuseKind::Legacy;
        let r = p.num("r", if legacy { 0.01 } else { 0.1 / irated.cr_powf(1.3) });
        let itrip = p.num("itrip", if legacy { 1.0 } else { 1.5 * irated });
        let i2t = p.num("i2t", if kind == FuseKind::Fast { 0.7 } else { 20.0 } * irated * irated);
        let t_open = p.num("t_open", if kind == FuseKind::Thermostat { 70.0 } else { 98.0 });
        let blown = p.num("blown", 0.0) >= 0.5 || (matches!(kind, FuseKind::Thermal | FuseKind::Thermostat) && p.num("t_amb", 25.0) >= t_open);
        let v0 = if blown { 0.0 } else { 1.0 };
        Ok(Box::new(Fuse {
            id: p.id.clone(),
            kind,
            a: p.nets[0],
            b: p.nets[1],
            g2: G2::default(),
            r,
            r_hot: if legacy { 1.0 } else { p.num("r_hot", 4.0) },
            roff: p.num("roff", 1e9),
            itrip,
            i2t,
            tau: i2t / (itrip * itrip),
            imag: p.num("imag", 10.0 * irated),
            vrated: p.num("vrated", 250.0),
            t_open,
            t_amb: p.num("t_amb", 25.0),
            t_close: p.num("t_close", t_open - 15.0),
            rth: p.num("rth", 50.0),
            tau_th: p.num("tau_th", 10.0),
            rise: 0.0,
            w: 0.0,
            i2_acc: 0.0,
            t_acc: 0.0,
            edge: Edge { from: v0, target: v0, t0: -1.0, tr: T_EDGE },
            blown,
            want_reset: false,
            warned: false,
            diags: Vec::new(),
        }))
    }
    fn r_now(&self) -> f64 {
        self.r * (1.0 + (self.r_hot - 1.0) * (self.w / self.i2t).min(1.0))
    }
    fn g_at(&self, t: f64) -> f64 {
        let s = self.edge.value(t);
        let (lon, loff) = (-self.r_now().cr_ln(), -self.roff.cr_ln());
        (loff + s * (lon - loff)).cr_exp()
    }
    fn i_at(&self, x: &[f64], t: f64) -> f64 {
        self.g2.v(x) * self.g_at(t)
    }
    /// W at time t given i^2 there (trapezoidal source, exact decay).
    fn w_at(&self, t: f64, i2: f64) -> f64 {
        let h = (t - self.t_acc).max(0.0);
        let d = (-h / self.tau).cr_exp();
        self.w * d + 0.5 * (self.i2_acc + i2) * self.tau * (1.0 - d)
    }
    fn blow(&mut self, t: f64, i: f64, dc: bool) {
        self.blown = true;
        if dc {
            self.edge = Edge { from: 0.0, target: 0.0, t0: -1.0, tr: T_EDGE };
        } else {
            self.edge.go(t, 0.0);
        }
        let what = if self.kind == FuseKind::Breaker { "tripped" } else { "blew" };
        self.diags.push(
            Diag::warning(
                wcodes::W_FUSE_BLOWN,
                if self.kind == FuseKind::Legacy {
                    format!("{} {} at t = {} (I = {}): current exceeded itrip = {}.", self.id, what, eng_s(t), eng(i.abs(), "A"), eng(self.itrip, "A"))
                } else {
                    format!("{} {} at t = {} (I = {}, I²t = {}).", self.id, what, eng_s(t), eng(i.abs(), "A"), eng(self.w, "A²s"))
                },
                format!("Click {} to replace it, or raise irated.", self.id),
            )
            .with_parts([self.id.clone()])
            .at_time(t),
        );
    }
}

impl Device for Fuse {
    fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.b);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.g2.conductance(cx, self.g_at(cx.t));
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc || self.blown {
            return false;
        }
        let i = self.i_at(a.x, a.t);
        match self.kind {
            FuseKind::Legacy => i.abs() > self.itrip,
            FuseKind::Thermal | FuseKind::Thermostat => false,
            k => (k == FuseKind::Breaker && i.abs() >= self.imag) || self.w_at(a.t, i * i) >= self.i2t,
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        let mut ch = false;
        if self.want_reset {
            self.want_reset = false;
            self.blown = false;
            self.w = 0.0;
            self.warned = false;
            self.edge = Edge { from: 1.0, target: 1.0, t0: -1.0, tr: T_EDGE };
            // the solution at hand is the blown one: judge the current from the next point on
            self.i2_acc = 0.0;
            self.t_acc = t;
            return true;
        }
        let i = self.i_at(a.x, t);
        if self.kind == FuseKind::Thermostat {
            // contact temperature: ambient + rth I^2 R, first order with tau_th
            let p = i * i * self.r_now();
            let d = if a.dc { 0.0 } else { (-(t - self.t_acc).max(0.0) / self.tau_th).cr_exp() };
            self.rise = self.rise * d + self.rth * p * (1.0 - d);
            let temp = self.t_amb + self.rise;
            let open = if self.blown { temp > self.t_close } else { temp > self.t_open };
            if open != self.blown {
                self.blown = open;
                let v = if open { 0.0 } else { 1.0 };
                if a.dc {
                    self.edge = Edge { from: v, target: v, t0: -1.0, tr: T_EDGE };
                } else {
                    self.edge.go(t, v);
                }
                ch = true;
            }
            self.i2_acc = i * i;
            self.t_acc = t;
            return ch;
        }
        if !self.blown {
            match self.kind {
                FuseKind::Legacy => {
                    if !a.dc && i.abs() > self.itrip {
                        self.blow(t, i, false);
                        ch = true;
                    }
                }
                FuseKind::Thermal => {}
                k => {
                    if a.dc {
                        // steady state: W = tau i^2 (re-solve while the hot resistance moves)
                        let w = self.tau * i * i;
                        if (w - self.w).abs() > 1e-9 * self.i2t {
                            ch = true;
                        }
                        self.w = w;
                    } else {
                        self.w = self.w_at(t, i * i);
                    }
                    if self.w >= self.i2t * (1.0 - 1e-9) || (k == FuseKind::Breaker && i.abs() >= self.imag) {
                        self.blow(t, i, a.dc);
                        ch = true;
                    }
                }
            }
        } else {
            self.w = self.w_at(t, 0.0);
            let v = self.g2.v(a.x).abs();
            if !self.warned && self.kind != FuseKind::Legacy && v > self.vrated {
                self.warned = true;
                self.diags.push(rating(&self.id, "voltage across the open fuse", v, "V", "vrated", self.vrated, t));
            }
        }
        self.i2_acc = if self.blown { 0.0 } else { i * i };
        self.t_acc = t;
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.i_at(x, self.t_acc);
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let _ = x;
        out.push(("w", (self.w / self.i2t).min(1.0)));
        out.push(("blown", self.blown as u8 as f64));
        if self.kind == FuseKind::Thermostat {
            out.push(("temp", self.t_amb + self.rise));
        }
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.blown as u8 as f64
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("blown", self.blown));
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        // clicking a blown fuse / tripped breaker replaces / resets it
        if self.blown && p.num("blown", 1.0) < 0.5 {
            self.want_reset = true;
        }
        self.t_amb = p.num("t_amb", 25.0);
        if self.kind == FuseKind::Thermostat {
            // the contact follows the temperature in accept (both ways)
            return Ok(true);
        }
        if self.kind == FuseKind::Thermal && !self.blown && self.t_amb >= self.t_open {
            self.blown = true;
            self.edge = Edge { from: 0.0, target: 0.0, t0: -1.0, tr: T_EDGE };
        }
        Ok(true)
    }
    fn save(&self) -> Vec<f64> {
        vec![self.blown as u8 as f64, self.w, self.i2_acc, self.t_acc, self.rise, self.warned as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        if s.len() >= 2 {
            self.blown = s[0] != 0.0;
            self.w = s[1];
            let v = if self.blown { 0.0 } else { 1.0 };
            self.edge = Edge { from: v, target: v, t0: -1.0, tr: T_EDGE };
        }
        // `w_at` decays the melting energy from the last accepted point: keep that point
        if let [_, _, i2, t, rise, warned, ..] = *s {
            self.i2_acc = i2;
            self.t_acc = t;
            self.rise = rise;
            self.warned = warned != 0.0;
        }
    }
}

// --------------------------------------------------------- R(T) resistors

#[derive(Clone, Copy, Debug)]
enum Law {
    /// R = r25 exp(beta (1/T - 1/Tref)), or Steinhart-Hart when b != 0.
    Ntc { r25: f64, beta: f64, tref: f64, sh: [f64; 3] },
    /// Ceramic switching PTC.
    PtcSw { r25: f64, tc: f64, slope: f64, rmax: f64 },
    /// KTY: R = r25 (1 + a dT + b dT^2).
    PtcLin { r25: f64, a: f64, b: f64 },
    /// Callendar-Van Dusen.
    Rtd { r0: f64, a: f64, b: f64, c: f64 },
    /// Polyfuse: log R = log r_ref + 5 log 10 sigma((T - t_sw)/3).
    Pptc { rref: f64, tsw: f64 },
}

const K0: f64 = 273.15;

impl Law {
    /// (R, dR/dT) at T (degC).
    fn r(&self, t: f64) -> (f64, f64) {
        match *self {
            Law::Ntc { r25, beta, tref, sh } => {
                let tk = (t + K0).max(1.0);
                if sh[1] != 0.0 {
                    // solve c y^3 + b y + a - 1/T = 0 for y = ln R (Newton from the beta guess)
                    let mut y = (r25 * (beta * (1.0 / tk - 1.0 / (tref + K0))).cr_exp()).cr_ln();
                    for _ in 0..30 {
                        let f = sh[2] * y * y * y + sh[1] * y + sh[0] - 1.0 / tk;
                        let d = 3.0 * sh[2] * y * y + sh[1];
                        let dy = f / d;
                        y -= dy;
                        if dy.abs() < 1e-12 {
                            break;
                        }
                    }
                    let r = y.cr_exp();
                    // d(1/T) = (3 c y^2 + b) dy  =>  dy/dT = -(1/T^2) / (3 c y^2 + b)
                    let dydt = -(1.0 / (tk * tk)) / (3.0 * sh[2] * y * y + sh[1]);
                    (r, r * dydt)
                } else {
                    let r = r25 * (beta * (1.0 / tk - 1.0 / (tref + K0))).cr_exp();
                    (r, -r * beta / (tk * tk))
                }
            }
            Law::PtcSw { r25, tc, slope, rmax } => {
                // below tc: slight NTC; above: 2 r_min e^(slope (T - tc)); smooth max, capped
                let rmin = r25 * (-0.01 * (tc - 25.0)).cr_exp();
                let lo = r25 * (-0.01 * (t - 25.0)).cr_exp();
                let hi = 2.0 * rmin * (slope * (t - tc)).cr_exp();
                let (l1, l2) = (lo.cr_ln(), hi.cr_ln());
                // log-domain smooth max (softplus with 0.2 width) then smooth min with the ceiling
                let w = 0.2;
                let s = crate::num::sigmoid((l2 - l1) / w);
                let lm = l1.max(l2) + w * crate::num::softplus(-(l2 - l1).abs() / w);
                let dlm = (1.0 - s) * (-0.01) + s * slope;
                let lc = rmax.cr_ln();
                let s2 = crate::num::sigmoid((lm - lc) / w);
                let l = lm.min(lc) - w * crate::num::softplus(-(lm - lc).abs() / w);
                let dl = (1.0 - s2) * dlm;
                let r = l.cr_exp();
                (r, r * dl)
            }
            Law::PtcLin { r25, a, b } => {
                let d = t - 25.0;
                (r25 * (1.0 + a * d + b * d * d), r25 * (a + 2.0 * b * d))
            }
            Law::Rtd { r0, a, b, c } => {
                let cc = if t < 0.0 { c } else { 0.0 };
                let r = r0 * (1.0 + a * t + b * t * t + cc * (t - 100.0) * t * t * t);
                let dr = r0 * (a + 2.0 * b * t + cc * (4.0 * t * t * t - 300.0 * t * t));
                (r.max(1e-6), dr)
            }
            Law::Pptc { rref, tsw } => {
                let u = (t - tsw) / 3.0;
                let s = crate::num::sigmoid(u);
                let k = 5.0 * std::f64::consts::LN_10;
                let r = rref * (k * s).cr_exp();
                (r, r * k * s * (1.0 - s) / 3.0)
            }
        }
    }
}

pub struct ThermR {
    id: String,
    law: Law,
    a: usize,
    b: usize,
    g2: G2,
    th: Thermal,
    h: [usize; 4],
    pmax: f64,
    vmax: f64,
    t_last: f64,
    warned: bool,
    diags: Vec<Diag>,
    pptc: Option<f64>,
}

impl ThermR {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        let bad = |allowed: &[&str]| var.is_some_and(|v| !allowed.contains(&v));
        let t_amb = p.num("t_amb", 25.0);
        let (law, delta, tau, pmax, vmax, rref) = match p.kind.as_str() {
            "ntc" => {
                if bad(NTC_VARIANTS) {
                    return Err(variant_err(p, NTC_VARIANTS));
                }
                let icl = var == Some("icl");
                let law = Law::Ntc {
                    r25: p.num("r25", if icl { 5.0 } else { 10000.0 }),
                    beta: p.num("beta", if icl { 2800.0 } else { 3950.0 }),
                    tref: p.num("t_ref", 25.0),
                    sh: [p.num("sh_a", 0.0), p.num("sh_b", 0.0), p.num("sh_c", 0.0)],
                };
                (law, p.num("dissipation", if icl { 0.012 } else { 2e-3 }), p.num("tau", if icl { 60.0 } else { 10.0 }), p.num("pmax", if icl { 2.5 } else { 0.2 }), f64::INFINITY, None)
            }
            "ptc" => {
                if bad(PTC_VARIANTS) {
                    return Err(variant_err(p, PTC_VARIANTS));
                }
                let law = if var == Some("linear") {
                    Law::PtcLin { r25: p.num("r25", 1000.0), a: p.num("alpha", 7.88e-3), b: p.num("beta2", 1.937e-5) }
                } else {
                    let r25 = p.num("r25", 100.0);
                    Law::PtcSw { r25, tc: p.num("t_c", 80.0), slope: p.num("slope", 0.15), rmax: p.num("r_max_ratio", 1e4) * r25 }
                };
                (law, p.num("dissipation", 5e-3), p.num("tau", 20.0), f64::INFINITY, f64::INFINITY, None)
            }
            "rtd" => {
                if bad(RTD_VARIANTS) {
                    return Err(variant_err(p, RTD_VARIANTS));
                }
                let ni = var == Some("ni1000");
                let law = Law::Rtd {
                    r0: p.num("r0", if var == Some("pt1000") || ni { 1000.0 } else { 100.0 }),
                    a: p.num("cvd_a", if ni { 5.485e-3 } else { 3.9083e-3 }),
                    b: p.num("cvd_b", if ni { 6.65e-6 } else { -5.775e-7 }),
                    c: p.num("cvd_c", if ni { 0.0 } else { -4.183e-12 }),
                };
                (law, p.num("dissipation", 2e-3), p.num("tau", 3.0), f64::INFINITY, f64::INFINITY, None)
            }
            _ => {
                // pptc
                let (ihold, itrip) = (p.num("ihold", 0.5), p.num("itrip", 1.0));
                let (rmin, r1) = (p.num("r_min", 0.15), p.num("r1max", 0.6));
                let rref = 0.5 * (rmin + r1);
                let tsw = p.num("t_sw", 125.0);
                let t_trip = p.num("t_trip", 0.1);
                let iht = p.num("i_ttrip", 8.0 * itrip);
                let ih = 0.5 * (ihold + itrip);
                let rth = (tsw - 6.0 - t_amb) / (ih * ih * rref);
                let cth = iht * iht * rref * t_trip / (tsw - t_amb);
                (Law::Pptc { rref, tsw }, 1.0 / rth, cth * rth, f64::INFINITY, p.num("vmax", 15.0), Some(rref))
            }
        };
        let rth = 1.0 / delta;
        Ok(Box::new(ThermR {
            id: p.id.clone(),
            law,
            a: p.nets[0],
            b: p.nets[1],
            g2: G2::default(),
            th: Thermal::new(rth, tau / rth, t_amb),
            h: [0; 4],
            pmax,
            vmax,
            t_last: t_amb,
            warned: false,
            diags: Vec::new(),
            pptc: rref,
        }))
    }
    fn tclamp(t: f64) -> f64 {
        t.clamp(-270.0, 2000.0)
    }
}

impl Device for ThermR {
    fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.b);
        self.th.setup(s);
        let n = self.th.n;
        self.h = [s.entry(self.a, n), s.entry(self.b, n), s.entry(n, self.a), s.entry(n, self.b)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.th.load(cx);
        let mut t = self.th.t(cx.x);
        if cx.init {
            t = self.th.t_amb;
        }
        // limit the temperature step per Newton iteration (R(T) is steep)
        let dt = t - self.t_last;
        if dt.abs() > 20.0 {
            t = self.t_last + 20.0 * dt.signum();
            cx.noncon = true;
        }
        let t = Self::tclamp(t);
        self.t_last = t;
        let (r, dr) = self.law.r(t);
        let g = 1.0 / r;
        let dg = -dr / (r * r);
        let v = self.g2.v(cx.x);
        // i = v g(T): conductance + dependency on T
        self.g2.conductance(cx, g);
        let jt = v * dg;
        cx.m[self.h[0]] += jt;
        cx.m[self.h[1]] -= jt;
        // the unknown is the rise over ambient: linearise against it
        let rise = t - self.th.t_amb;
        self.g2.current(cx, -jt * rise);
        // P = v^2 g(T) into the thermal row
        let p = v * v * g;
        let dpv = 2.0 * v * g;
        let dpt = v * v * dg;
        let n = self.th.n;
        cx.m[self.h[2]] -= dpv;
        cx.m[self.h[3]] += dpv;
        cx.m[self.th_nn()] -= dpt;
        cx.rhs[n] += p - dpv * v - dpt * rise;
    }
    fn converged(&self, x: &[f64]) -> bool {
        (self.th.t(x) - self.t_last).abs() < 1e-3
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = self.th.t(a.x);
        let v = self.g2.v(a.x);
        let (r, _) = self.law.r(Self::tclamp(t));
        let p = v * v / r;
        if !self.warned && p > self.pmax {
            self.warned = true;
            self.diags.push(rating(&self.id, "power", p, "W", "pmax", self.pmax, a.t));
        }
        if !self.warned && v.abs() > self.vmax {
            self.warned = true;
            self.diags.push(rating(&self.id, "voltage", v.abs(), "V", "vmax", self.vmax, a.t));
        }
        false
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let (r, _) = self.law.r(Self::tclamp(self.th.t(x)));
        let i = self.g2.v(x) / r;
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let t = self.th.t(x);
        out.push(("T", t));
        let r = self.law.r(Self::tclamp(t)).0;
        out.push(("r", r));
        if let Some(rref) = self.pptc {
            out.push(("tripped", (r > 100.0 * rref) as u8 as f64));
        }
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        self.th.t(x)
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        if let Some(rref) = self.pptc {
            // tripped when R > 100 r_ref
            let t = self.t_last;
            out.push(DigitalValue::bit("tripped", self.law.r(t).0 > 100.0 * rref));
        }
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        // live ambient temperature slider
        self.th.t_amb = p.num("t_amb", 25.0);
        Ok(true)
    }
}

impl ThermR {
    fn th_nn(&self) -> usize {
        self.th.hnn()
    }
}

// --------------------------------------------------------------- tcouple

/// NIST ITS-90 reference functions (mV, t in degC).
fn tc_emf(kind: &str, t: f64) -> f64 {
    const K_POS: [f64; 10] = [
        -0.176004136860e-01,
        0.389212049750e-01,
        0.185587700320e-04,
        -0.994575928740e-07,
        0.318409457190e-09,
        -0.560728448890e-12,
        0.560750590590e-15,
        -0.320207200030e-18,
        0.971511471520e-22,
        -0.121047212750e-25,
    ];
    const K_NEG: [f64; 11] = [
        0.0,
        0.394501280250e-01,
        0.236223735980e-04,
        -0.328589067840e-06,
        -0.499048287770e-08,
        -0.675090591730e-10,
        -0.574103274280e-12,
        -0.310888728940e-14,
        -0.104516093650e-16,
        -0.198892668780e-19,
        -0.163226974860e-22,
    ];
    const J: [f64; 9] = [
        0.0,
        0.503811878150e-01,
        0.304758369300e-04,
        -0.856810657200e-07,
        0.132281952950e-09,
        -0.170529583370e-12,
        0.209480906970e-15,
        -0.125383953360e-18,
        0.156317256970e-22,
    ];
    const T_POS: [f64; 9] = [
        0.0,
        0.387481063640e-01,
        0.332922278800e-04,
        0.206182434040e-06,
        -0.218822568460e-08,
        0.109968809280e-10,
        -0.308157587720e-13,
        0.454791352900e-16,
        -0.275129016730e-19,
    ];
    const T_NEG: [f64; 15] = [
        0.0,
        0.387481063640e-01,
        0.441944343470e-04,
        0.118443231050e-06,
        0.200329735540e-07,
        0.901380195590e-09,
        0.226511565930e-10,
        0.360711542050e-12,
        0.384939398830e-14,
        0.282135219250e-16,
        0.142515947790e-18,
        0.487686622860e-21,
        0.107955392700e-23,
        0.139450270620e-26,
        0.797951539270e-30,
    ];
    const E: [f64; 11] = [
        0.0,
        0.586655087100e-01,
        0.450322755820e-04,
        0.289084072120e-07,
        -0.330568966520e-09,
        0.650244032700e-12,
        -0.191974955040e-15,
        -0.125366004970e-17,
        0.214892175690e-20,
        -0.143880417820e-23,
        0.359608994810e-27,
    ];
    const N: [f64; 11] = [
        0.0,
        0.259294201250e-01,
        0.157101418800e-04,
        0.438256272370e-07,
        -0.252611697940e-09,
        0.643118193390e-12,
        -0.100634715190e-14,
        0.997453389920e-18,
        -0.608632456070e-21,
        0.208492293390e-24,
        -0.306821961510e-28,
    ];
    // ITS-90 ranges below 0 degC (E, N) and above 760 degC (J) use their own coefficient sets
    const J_HI: [f64; 6] = [0.296456256810e+03, -0.149761277860e+01, 0.317871039240e-02, -0.318476867010e-05, 0.157208190040e-08, -0.306913690560e-12];
    const E_NEG: [f64; 14] = [
        0.0,
        0.58665508708e-01,
        0.45410977124e-04,
        -0.77998048686e-06,
        -0.25800160843e-07,
        -0.59452583057e-09,
        -0.93214058667e-11,
        -0.10287605534e-12,
        -0.80370123621e-15,
        -0.43979497391e-17,
        -0.16414776355e-19,
        -0.39673619516e-22,
        -0.55827328721e-25,
        -0.34657842013e-28,
    ];
    const N_NEG: [f64; 9] = [
        0.0,
        0.26159105962e-01,
        0.10957484228e-04,
        -0.93841111554e-07,
        -0.46412039759e-10,
        -0.26303357716e-11,
        -0.22653438003e-13,
        -0.76089300791e-16,
        -0.93419667835e-19,
    ];
    let poly = |c: &[f64]| c.iter().rev().fold(0.0, |acc, &k| acc * t + k);
    match kind {
        "J" => {
            if t > 760.0 {
                poly(&J_HI)
            } else {
                poly(&J)
            }
        }
        "T" => {
            if t < 0.0 {
                poly(&T_NEG)
            } else {
                poly(&T_POS)
            }
        }
        "E" => poly(if t < 0.0 { &E_NEG[..] } else { &E[..] }),
        "N" => poly(if t < 0.0 { &N_NEG[..] } else { &N[..] }),
        _ => {
            if t < 0.0 {
                poly(&K_NEG)
            } else {
                poly(&K_POS) + 0.118597600000 * (-0.118343200000e-03 * (t - 126.9686) * (t - 126.9686)).cr_exp()
            }
        }
    }
}

pub struct Tcouple {
    kind: &'static str,
    g2: G2,
    a: usize,
    b: usize,
    r: f64,
    e: f64,
}

impl Tcouple {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let kind = match p.variant.as_deref() {
            None | Some("K") => "K",
            Some("J") => "J",
            Some("T") => "T",
            Some("E") => "E",
            Some("N") => "N",
            Some(_) => return Err(variant_err(p, TC_VARIANTS)),
        };
        let mut t = Tcouple { kind, g2: G2::default(), a: p.nets[0], b: p.nets[1], r: p.num("r", 10.0), e: 0.0 };
        t.set(p);
        Ok(Box::new(t))
    }
    fn set(&mut self, p: &Part) {
        self.e = 1e-3 * (tc_emf(self.kind, p.num("t_hot", 100.0)) - tc_emf(self.kind, p.num("t_cold", 25.0)));
        self.r = p.num("r", 10.0);
    }
}

/// Seebeck EMF for tests and readouts (V).
pub fn thermocouple_emf(kind: &str, t_hot: f64, t_cold: f64) -> f64 {
    1e-3 * (tc_emf(kind, t_hot) - tc_emf(kind, t_cold))
}

impl Device for Tcouple {
    fn setup(&mut self, s: &mut Setup) {
        self.g2 = G2::new(s, self.a, self.b);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        // Norton: source e (+ pin positive) behind r
        let g = 1.0 / self.r;
        self.g2.conductance(cx, g);
        self.g2.current(cx, -g * self.e);
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = (self.g2.v(x) - self.e) / self.r;
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let _ = x;
        out.push(("emf", self.e));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.e
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.set(p);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// dR/dT returned by every R(T) law must match a central difference of R(T).
    #[test]
    fn law_derivatives_match_finite_differences() {
        let laws = [
            ("ntc beta", Law::Ntc { r25: 10e3, beta: 3950.0, tref: 25.0, sh: [0.0; 3] }),
            ("ntc steinhart-hart", Law::Ntc { r25: 10e3, beta: 3950.0, tref: 25.0, sh: [1.129148e-3, 2.34125e-4, 8.76741e-8] }),
            ("ptc switching", Law::PtcSw { r25: 100.0, tc: 80.0, slope: 0.15, rmax: 1e6 }),
            ("ptc linear", Law::PtcLin { r25: 1000.0, a: 7.88e-3, b: 1.937e-5 }),
            ("rtd pt100", Law::Rtd { r0: 100.0, a: 3.9083e-3, b: -5.775e-7, c: -4.183e-12 }),
            ("pptc", Law::Pptc { rref: 0.375, tsw: 125.0 }),
        ];
        for (name, law) in laws {
            for t in [-40.0, -5.0, 10.0, 25.0, 60.0, 79.0, 85.0, 120.0, 126.0] {
                let (r, dr) = law.r(t);
                let h = 1e-4;
                let fd = (law.r(t + h).0 - law.r(t - h).0) / (2.0 * h);
                assert!((dr - fd).abs() <= 1e-4 * fd.abs().max(r * 1e-6) + 1e-9, "{name} at {t} degC: dR/dT {dr} but finite difference {fd}");
            }
        }
    }
}
