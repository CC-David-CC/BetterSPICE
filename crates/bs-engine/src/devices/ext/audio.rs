//! Transducers: `buzzer` (A22) and `speaker` (A23) as electrical
//! equivalent networks (exact R, L, C) plus behavioural active buzzers.
//!
//! - speaker (Thiele-Small): re + le in series with Res || Lces || Cmes,
//!   Res = re qms / qes, Lces = Res / (2 pi fs qms), Cmes = qms / (2 pi fs Res).
//! - magnetic buzzer: r + l in series with a parallel RLC at f0 with quality q
//!   (Rm = r, Lm = Rm / (2 pi f0 q), Cm = q / (2 pi f0 Rm)).
//! - piezo buzzer: BVD with C0 = c and a motional series RLC at f0 (Cm = c / 5,
//!   Rm = 2 pi f0 Lm / q).
//! - active / active_piezo: polarised, above v_min draws i_rated V / v_rated
//!   with a 2 % ripple at f0; reverse is open.
//! Readouts: `spl` 0..1 (from the motional power, averaged over 20 ms).

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use std::f64::consts::PI;

pub const BUZ_VARIANTS: &[&str] = &["magnetic", "piezo", "active", "active_piezo"];
const P_PM: &[&str] = &["+", "-"];

pub fn pin_names(kind: &str, _variant: Option<&str>) -> Option<&'static [&'static str]> {
    matches!(kind, "buzzer" | "speaker").then_some(P_PM)
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    pin_names(kind, variant).map(|_| &[2usize][..])
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "buzzer" => vec![gt0("f0"), gt0("v_rated"), gt0("i_rated"), gt0("r"), gt0("l"), gt0("c"), gt0("q"), ge0("v_min")],
        "speaker" => vec![gt0("z"), gt0("re"), ge0("le"), gt0("fs"), gt0("qms"), gt0("qes"), gt0("p_rated")],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    if p.kind == "buzzer" {
        if let Some(v) = p.variant.as_deref() {
            if !BUZ_VARIANTS.contains(&v) {
                out.push(variant_err(p, BUZ_VARIANTS));
            }
        }
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    pin_names(&p.kind, None)?;
    let piezo = p.kind == "buzzer" && p.variant.as_deref() == Some("piezo");
    Some(DcInfo { groups: if piezo { vec![] } else { vec![vec![0, 1]] }, vbranches: vec![], ibranches: vec![], optional: vec![] })
}

/// Exponential average of the motional power (tau 20 ms).
#[derive(Clone, Copy, Debug, Default)]
struct Meter {
    p: f64,
    t: f64,
}

impl Meter {
    fn add(&mut self, t: f64, p: f64) {
        let h = (t - self.t).max(0.0);
        let a = 1.0 - (-h / 20e-3).cr_exp();
        self.p += a * (p - self.p);
        self.t = t;
    }
}

enum Net {
    /// series coil (a -> m), then between m and b: R, L (branch), C.
    Parallel { coil: Coil, rm: f64, gm: G2, lm: Coil, cm: Cap2, cmv: f64, m: usize },
    /// piezo: c0 a-b, motional series R+L (coil a -> m) + C (m -> b).
    Bvd { c0: Cap2, c0v: f64, mot: Coil, cm: Cap2, cmv: f64 },
    Active { g2: G2, req: f64, v_min: f64, f0: f64 },
}

pub struct Transducer {
    id: String,
    a: usize,
    b: usize,
    net: Net,
    p_ref: f64,
    p_rated: f64,
    meter: Meter,
    warned: bool,
    diags: Vec<Diag>,
    t_acc: f64,
    f0: f64,
}

impl Transducer {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let (a, b) = (p.nets[0], p.nets[1]);
        if p.kind == "speaker" {
            let z = p.num("z", 8.0);
            let re = p.num("re", 0.8 * z);
            let fs = p.num("fs", 150.0);
            let (qms, qes) = (p.num("qms", 3.0), p.num("qes", 0.8));
            let res = re * qms / qes;
            let lces = res / (2.0 * PI * fs * qms);
            let cmes = qms / (2.0 * PI * fs * res);
            let p_rated = p.num("p_rated", 1.0);
            return Ok(Box::new(Transducer {
                id: p.id.clone(),
                a,
                b,
                net: Net::Parallel { coil: Coil::new(a, 0, re, p.num("le", 0.1e-3)), rm: res, gm: G2::default(), lm: Coil::new(0, b, 0.0, lces), cm: Cap2::default(), cmv: cmes, m: 0 },
                p_ref: p_rated,
                p_rated,
                meter: Meter::default(),
                warned: false,
                diags: Vec::new(),
                t_acc: 0.0,
                f0: fs,
            }));
        }
        let var = p.variant.as_deref();
        if var.is_some_and(|v| !BUZ_VARIANTS.contains(&v)) {
            return Err(variant_err(p, BUZ_VARIANTS));
        }
        let piezo_like = matches!(var, Some("piezo") | Some("active_piezo"));
        let f0 = p.num("f0", if piezo_like { 4000.0 } else { 2700.0 });
        let q = p.num("q", 8.0);
        let w0 = 2.0 * PI * f0;
        let (v_rated, i_rated) = (p.num("v_rated", 5.0), p.num("i_rated", 30e-3));
        let (net, p_ref) = match var {
            Some("piezo") => {
                let c = p.num("c", 20e-9);
                let cm = c / 5.0;
                let lm = 1.0 / (w0 * w0 * cm);
                let rm = w0 * lm / q;
                (Net::Bvd { c0: Cap2::default(), c0v: c, mot: Coil::new(a, 0, rm, lm), cm: Cap2::default(), cmv: cm }, v_rated * v_rated / (2.0 * rm))
            }
            Some("active") | Some("active_piezo") => (Net::Active { g2: G2::default(), req: v_rated / i_rated, v_min: p.num("v_min", 3.0), f0 }, v_rated * i_rated),
            _ => {
                let r = p.num("r", 16.0);
                let rm = r;
                let lm = rm / (w0 * q);
                let cm = q / (w0 * rm);
                (
                    Net::Parallel { coil: Coil::new(a, 0, r, p.num("l", 1.5e-3)), rm, gm: G2::default(), lm: Coil::new(0, b, 0.0, lm), cm: Cap2::default(), cmv: cm, m: 0 },
                    0.5 * i_rated * i_rated * rm,
                )
            }
        };
        Ok(Box::new(Transducer { id: p.id.clone(), a, b, net, p_ref, p_rated: f64::INFINITY, meter: Meter::default(), warned: false, diags: Vec::new(), t_acc: 0.0, f0 }))
    }

    /// (power into the motional part, total current a -> b) at solution x.
    fn powers(&self, x: &[f64], st: &States) -> (f64, f64) {
        match &self.net {
            Net::Parallel { coil, m, .. } => {
                let i = coil.i(x);
                // speaker: real input power; magnetic buzzer: motional power
                let v = if self.p_rated.is_finite() { x[self.a] - x[self.b] } else { x[*m] - x[self.b] };
                (v * i, i)
            }
            Net::Bvd { c0, mot, .. } => {
                let im = mot.i(x);
                (im * im * mot.r, im + c0.current(st))
            }
            Net::Active { req, v_min, f0, .. } => {
                let v = x[self.a] - x[self.b];
                let (i, _) = active_iv(v, *req, *v_min, *f0, self.t_acc);
                (v * i, i)
            }
        }
    }
}

/// Active buzzer current: polarised, on above v_min (smooth), 2 % ripple at f0.
fn active_iv(v: f64, req: f64, v_min: f64, f0: f64, t: f64) -> (f64, f64) {
    let s = crate::num::sigmoid((v - v_min) / 0.05);
    let ds = s * (1.0 - s) / 0.05;
    let rip = 1.0 + 0.02 * (2.0 * PI * f0 * t).cr_sin();
    let vp = v.max(0.0);
    let i = vp / req * s * rip + 1e-9 * v;
    let di = if v > 0.0 { (s + vp * ds) / req * rip } else { 0.0 } + 1e-9;
    (i, di)
}

impl Device for Transducer {
    fn setup(&mut self, s: &mut Setup) {
        let (a, b) = (self.a, self.b);
        match &mut self.net {
            Net::Parallel { coil, gm, lm, cm, m, .. } => {
                *m = s.internal("motional");
                coil.b = *m;
                coil.setup(s, "voice coil");
                *gm = G2::new(s, *m, b);
                lm.a = *m;
                lm.setup(s, "motional");
                *cm = Cap2::new(s, *m, b);
            }
            Net::Bvd { c0, mot, cm, .. } => {
                let m = s.internal("motional");
                *c0 = Cap2::new(s, a, b);
                mot.b = m;
                mot.setup(s, "motional");
                *cm = Cap2::new(s, m, b);
            }
            Net::Active { g2, .. } => *g2 = G2::new(s, a, b),
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        match &self.net {
            Net::Parallel { coil, rm, gm, lm, cm, cmv, .. } => {
                coil.load(cx);
                gm.conductance(cx, 1.0 / rm);
                lm.load(cx);
                cm.load(cx, *cmv);
            }
            Net::Bvd { c0, c0v, mot, cm, cmv } => {
                c0.load(cx, *c0v);
                mot.load(cx);
                cm.load(cx, *cmv);
            }
            Net::Active { g2, req, v_min, f0 } => {
                let v = g2.v(cx.x);
                let (i, g) = active_iv(v, *req, *v_min, *f0, cx.t);
                g2.conductance(cx, g);
                g2.current(cx, i - g * v);
            }
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t_acc = a.t;
        if a.dc {
            return false;
        }
        let (p, _) = self.powers(a.x, a.st);
        self.meter.add(a.t, p);
        if !self.warned && self.meter.p > self.p_rated {
            self.warned = true;
            self.diags.push(rating(&self.id, "power", self.meter.p, "W", "p_rated", self.p_rated, a.t));
        }
        false
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let (_, i) = self.powers(x, st);
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let _ = x;
        if self.p_rated.is_finite() {
            out.push(("p", self.meter.p));
            out.push(("spl", (self.meter.p.max(0.0) / self.p_ref).sqrt().min(1.0)));
        } else {
            out.push(("spl", (self.meter.p.max(0.0) / self.p_ref).sqrt().min(1.0)));
            out.push(("f", self.f0));
        }
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        (self.meter.p.max(0.0) / self.p_ref).sqrt().min(1.0)
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn save(&self) -> Vec<f64> {
        vec![self.meter.p, self.meter.t, self.warned as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [p, t, w, ..] = *s {
            // the power meter averages from its last point, not from t = 0
            self.meter = Meter { p, t };
            self.t_acc = t;
            self.warned = w != 0.0;
        }
    }
}
