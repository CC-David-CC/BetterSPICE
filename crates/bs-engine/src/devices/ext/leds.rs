//! LED assemblies and lamps (DEVICES_EXT B6): `led_rgb`, `led_bar`, `seg7`,
//! `seg7x4`, `ledmatrix` (exact LED junctions, n 2, `is` fitted to vf at
//! if_test) and `lamp` (incandescent filament with a radiative thermal node,
//! or neon glow lamp).

use crate::math::CrMath as _;
use crate::num::ClampF;
use super::common::*;
use super::ssr::Triac;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use std::sync::OnceLock;

pub const RGB_VARIANTS: &[&str] = &["cc", "ca"];
pub const BAR_VARIANTS: &[&str] = &["4", "8", "10"];
pub const MATRIX_VARIANTS: &[&str] = &["row_anode", "row_cathode"];
pub const LAMP_VARIANTS: &[&str] = &["lamp", "neon"];

const P_RGB: &[&str] = &["r", "g", "b", "com"];
const P_SEG7: &[&str] = &["a", "b", "c", "d", "e", "f", "g", "dp", "com"];
const P_SEG7X4: &[&str] = &["a", "b", "c", "d", "e", "f", "g", "dp", "d1", "d2", "d3", "d4"];
const P_AB: &[&str] = &["a", "b"];

fn bar_pins() -> &'static [&'static str] {
    static N: OnceLock<Vec<&'static str>> = OnceLock::new();
    N.get_or_init(|| (1..=10).flat_map(|k| [format!("a{k}"), format!("k{k}")]).map(|s| &*Box::leak(s.into_boxed_str())).collect())
}

fn matrix_pins() -> &'static [&'static str] {
    static N: OnceLock<Vec<&'static str>> = OnceLock::new();
    N.get_or_init(|| (1..=8).map(|k| format!("r{k}")).chain((1..=8).map(|k| format!("c{k}"))).map(|s| &*Box::leak(s.into_boxed_str())).collect())
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match kind {
        "led_rgb" => P_RGB,
        "seg7" => P_SEG7,
        "seg7x4" => P_SEG7X4,
        "led_bar" => {
            let n: usize = variant.and_then(|v| v.parse().ok()).unwrap_or(10).clamp(1, 10);
            &bar_pins()[..2 * n]
        }
        "ledmatrix" => matrix_pins(),
        "lamp" => P_AB,
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    static C: [[usize; 1]; 21] = [[0], [1], [2], [3], [4], [5], [6], [7], [8], [9], [10], [11], [12], [13], [14], [15], [16], [17], [18], [19], [20]];
    Some(&C[pin_names(kind, variant)?.len()])
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "led_rgb" => vec![gt0("vf_r"), gt0("vf_g"), gt0("vf_b"), gt0("if_test")],
        "led_bar" | "seg7" | "seg7x4" | "ledmatrix" => vec![gt0("vf"), gt0("if_test")],
        "lamp" => vec![gt0("v_rated"), gt0("p_rated"), gt0("tau"), gt0("v_strike"), gt0("v_maint"), gt0("i_rated")],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed: &[&str] = match p.kind.as_str() {
        "led_rgb" | "seg7" | "seg7x4" => RGB_VARIANTS,
        "led_bar" => BAR_VARIANTS,
        "ledmatrix" => MATRIX_VARIANTS,
        "lamp" => LAMP_VARIANTS,
        _ => return,
    };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
        }
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    let n = p.pins.len();
    Some(DcInfo { groups: vec![(0..n).collect()], vbranches: vec![], ibranches: vec![], optional: vec![] })
}

/// Fixed set of LEDs between pins.
pub struct LedArray {
    nets: Vec<usize>,
    leds: Vec<(Led, usize, usize)>,
    if_ref: f64,
}

impl LedArray {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        let n = &p.nets;
        let ift = p.num("if_test", if p.kind == "led_rgb" { 20e-3 } else { 10e-3 });
        let vf = p.num("vf", 2.0);
        let mut leds = Vec::new();
        let mut add = |a: usize, k: usize, vf: f64| leds.push((Led::new(n[a], n[k], vf, ift, 2.0), a, k));
        let ca = var == Some("ca");
        match p.kind.as_str() {
            "led_rgb" => {
                for (k, key, d) in [(0, "vf_r", 2.0), (1, "vf_g", 3.1), (2, "vf_b", 3.1)] {
                    let v = p.num(key, d);
                    if ca {
                        add(3, k, v);
                    } else {
                        add(k, 3, v);
                    }
                }
            }
            "seg7" => {
                for s in 0..8 {
                    if ca {
                        add(8, s, vf);
                    } else {
                        add(s, 8, vf);
                    }
                }
            }
            "seg7x4" => {
                for d in 8..12 {
                    for s in 0..8 {
                        if ca {
                            add(d, s, vf);
                        } else {
                            add(s, d, vf);
                        }
                    }
                }
            }
            "led_bar" => {
                for k in 0..p.nets.len() / 2 {
                    add(2 * k, 2 * k + 1, vf);
                }
            }
            _ => {
                // ledmatrix: LED (row k, col j)
                for r in 0..8 {
                    for c in 8..16 {
                        if var == Some("row_cathode") {
                            add(c, r, vf);
                        } else {
                            add(r, c, vf);
                        }
                    }
                }
            }
        }
        if let Some(v) = var {
            let allowed: &[&str] = match p.kind.as_str() {
                "led_bar" => BAR_VARIANTS,
                "ledmatrix" => MATRIX_VARIANTS,
                _ => RGB_VARIANTS,
            };
            if !allowed.contains(&v) {
                return Err(variant_err(p, allowed));
            }
        }
        Ok(Box::new(LedArray { nets: p.nets.clone(), leds, if_ref: ift }))
    }
}

impl Device for LedArray {
    fn setup(&mut self, s: &mut Setup) {
        for (l, _, _) in self.leds.iter_mut() {
            l.setup(s);
        }
        let _ = &self.nets;
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for (l, _, _) in self.leds.iter_mut() {
            l.load(cx);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.leds.iter().all(|l| l.0.converged(x))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for (l, a, k) in &self.leds {
            let i = l.current(x);
            out[*a] += i;
            out[*k] -= i;
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        // glow 0..1 of the first eight LEDs (segments a..dp, colours r g b, bars)
        const N: [&str; 8] = ["glow0", "glow1", "glow2", "glow3", "glow4", "glow5", "glow6", "glow7"];
        for (k, (l, _, _)) in self.leds.iter().take(8).enumerate() {
            out.push((N[k], (l.current(x) / self.if_ref).clamp(0.0, 1.0)));
        }
    }
}

// -------------------------------------------------------------------- lamp

pub struct Lamp {
    a: usize,
    b: usize,
    g2: G2,
    // incandescent
    th: usize,
    st: usize,
    h: [usize; 5],
    r0: f64,
    k_rad: f64,
    cth: f64,
    t_last: f64,
    // neon
    neon: Option<Triac>,
    v_strike: f64,
}

const T_AMB: f64 = 300.0;
const T_HOT: f64 = 2700.0;

impl Lamp {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref().unwrap_or("lamp");
        if !LAMP_VARIANTS.contains(&var) {
            return Err(variant_err(p, LAMP_VARIANTS));
        }
        let (vr, pr) = (p.num("v_rated", 12.0), p.num("p_rated", 5.0));
        let r_hot = vr * vr / pr;
        let k_rad = pr / (T_HOT.cr_powi(4) - T_AMB.cr_powi(4));
        let tau = p.num("tau", 0.05);
        let neon = (var == "neon").then(|| {
            let vm = p.num("v_maint", 60.0);
            let ir = p.num("i_rated", 1e-3);
            // maintaining voltage plus a dynamic resistance giving i_rated at 10 % above it
            Triac::new(p.nets[0], p.nets[1], 0.1 * vm / ir, 1e10, vm, 10e-6, None)
        });
        Ok(Box::new(Lamp {
            a: p.nets[0],
            b: p.nets[1],
            g2: G2::default(),
            th: 0,
            st: 0,
            h: [0; 5],
            r0: r_hot / (T_HOT / T_AMB).cr_powf(1.215),
            k_rad,
            cth: tau * 4.0 * k_rad * T_HOT.cr_powi(3),
            t_last: T_AMB,
            neon,
            v_strike: p.num("v_strike", 90.0),
        }))
    }
    fn r(&self, t: f64) -> (f64, f64) {
        let t = t.clampf(T_AMB * 0.5, 4000.0);
        let r = self.r0 * (t / T_AMB).cr_powf(1.215);
        (r, r * 1.215 / t)
    }
}

impl Device for Lamp {
    fn setup(&mut self, s: &mut Setup) {
        if let Some(n) = self.neon.as_mut() {
            n.setup(s);
            return;
        }
        self.g2 = G2::new(s, self.a, self.b);
        self.th = s.internal("filament temperature");
        self.st = s.state_charge();
        self.h = [s.entry(self.th, self.th), s.entry(self.a, self.th), s.entry(self.b, self.th), s.entry(self.th, self.a), s.entry(self.th, self.b)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if let Some(n) = &self.neon {
            n.load(cx);
            return;
        }
        // the unknown is the filament's rise over T_AMB (a circuit started at rest begins at room temperature)
        let mut t = if cx.init { T_AMB } else { T_AMB + cx.x[self.th] };
        let dt = t - self.t_last;
        if dt.abs() > 300.0 {
            t = self.t_last + 300.0 * dt.signum();
            cx.noncon = true;
        }
        t = t.clampf(T_AMB * 0.5, 4000.0);
        self.t_last = t;
        let (r, dr) = self.r(t);
        let g = 1.0 / r;
        let dg = -dr / (r * r);
        let v = self.g2.v(cx.x);
        self.g2.conductance(cx, g);
        cx.m[self.h[1]] += v * dg;
        cx.m[self.h[2]] -= v * dg;
        let u = t - T_AMB;
        self.g2.current(cx, -v * dg * u);
        // heat balance: cth dT/dt + k (T^4 - Ta^4) = v^2 g(T)
        let n = self.th;
        let loss = self.k_rad * (t.cr_powi(4) - T_AMB.cr_powi(4));
        let dloss = 4.0 * self.k_rad * t.cr_powi(3);
        let p = v * v * g;
        let dpv = 2.0 * v * g;
        let dpt = v * v * dg;
        cx.m[self.h[0]] += dloss - dpt;
        cx.m[self.h[3]] -= dpv;
        cx.m[self.h[4]] += dpv;
        cx.rhs[n] += p - dpv * v - dpt * u - (loss - dloss * u);
        let (cq, ag0) = cx.integrate(self.st, self.cth * u);
        if ag0 != 0.0 {
            cx.m[self.h[0]] += ag0 * self.cth;
            cx.rhs[n] -= cq - ag0 * self.cth * u;
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.neon.is_some() || (T_AMB + x[self.th] - self.t_last).abs() < 0.1
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        match &self.neon {
            Some(n) => !a.dc && n.event(a.x, a.t, (a.x[self.a] - a.x[self.b]).abs() > self.v_strike),
            None => false,
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let cmd = (a.x[self.a] - a.x[self.b]).abs() > self.v_strike;
        match self.neon.as_mut() {
            Some(n) => n.accept(a.x, a.t, cmd, a.dc),
            None => false,
        }
    }
    fn has_breakpoints(&self) -> bool {
        self.neon.is_some()
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.neon.as_ref().map_or(f64::INFINITY, |n| n.next_breakpoint(t))
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = match &self.neon {
            Some(n) => n.current(x),
            None => self.g2.v(x) / self.r(T_AMB + x[self.th]).0,
        };
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        match &self.neon {
            Some(n) => out.push(("glow", n.on() as u8 as f64)),
            None => {
                out.push(("T", T_AMB + x[self.th]));
                let v = self.g2.v(x);
                out.push(("p", v * v / self.r(T_AMB + x[self.th]).0));
            }
        }
    }
}
