//! Semiconductor models: diode, LED, BJT (Gummel-Poon), MOSFET (levels 1, 2
//! and 3), JFET, IGBT (behavioural).
//!
//! The diode, BJT, MOSFET and JFET equations, default values, temperature
//! scaling, limiting and convergence tests are ported from ngspice
//! (BSD-3-Clause, src/spicelib/devices/{dio,bjt,mos1,mos2,mos3,jfet};
//! Copyright 1990 Regents of the University of California, authors
//! T. Quarles, K. Kundert, A. Vladimirescu et al.; later modifications by
//! P. Nenzi, D. Warning, A. Buermen and the ngspice team) so a vendor `.model`
//! card gives the same result here as in ngspice. Each function names the
//! ngspice file and function it follows.
//!
//! Parameters are read with their ngspice (lower case) names and aliases;
//! `temp` / `dtemp` are the instance temperature in °C (default 27 °C, the
//! ngspice default circuit temperature) and `tnom` the model's measurement
//! temperature.

use crate::math::CrMath as _;
use crate::circuit::Part;

mod bjt;
mod diode;
mod jfet;
mod mos;
mod vdmos;

pub use bjt::{Bjt, BjtModel, PreBias};
pub use diode::{Diode, DiodeModel};
pub use jfet::{Jfet, JfetModel};
pub use mos::{Mos, MosModel};
pub use vdmos::{Vdmos, VdmosModel};

/// `nmos` / `pmos` parts: the VDMOS power model when the part is a VDMOS
/// (`variant: "vdmos"` or `vdmos: 1`), else the level 1/2/3 MOSFET.
pub fn is_vdmos(p: &Part) -> bool {
    p.variant.as_deref() == Some("vdmos") || p.num("vdmos", 0.0) != 0.0
}

pub fn mosfet(p: &Part) -> Box<dyn Device> {
    if is_vdmos(p) {
        Box::new(Vdmos::new(p))
    } else {
        Box::new(Mos::new(p))
    }
}

use crate::device::Device;
use crate::engine::{LoadCtx, Setup, States};
use crate::num::VT;

pub(crate) const E: f64 = std::f64::consts::E;
pub(crate) const ROOT2: f64 = std::f64::consts::SQRT_2;
const MAX_EXP_ARG: f64 = 709.0;

/// ngspice const.h
pub(crate) const CHARGE: f64 = 1.6021766208e-19;
pub(crate) const BOLTZ: f64 = 1.38064852e-23;
pub(crate) const KOQ: f64 = BOLTZ / CHARGE;
pub(crate) const CTOK: f64 = 273.15;
pub(crate) const REFTEMP: f64 = 27.0 + CTOK;
/// ngspice cktinit.c CKTepsmin
pub(crate) const EPSMIN: f64 = 1e-28;

#[inline]
pub(crate) fn exp_c(x: f64) -> f64 {
    x.min(MAX_EXP_ARG).cr_exp()
}

/// Model / instance parameters of a part by ngspice name (case-insensitive),
/// with "given" semantics: `get` is `None` when the parameter is absent.
pub(crate) struct Pr {
    kv: Vec<(String, f64)>,
}

impl Pr {
    pub fn new(p: &Part) -> Pr {
        let mut kv = Vec::with_capacity(p.p.len());
        for k in p.p.keys() {
            if !p.has(k) {
                continue;
            }
            let v = p.num(k, f64::NAN);
            if v.is_nan() {
                continue;
            }
            kv.push((k.to_ascii_lowercase(), v));
        }
        Pr { kv }
    }
    /// First of `keys` that is given (ngspice aliases share one parameter).
    pub fn get(&self, keys: &[&str]) -> Option<f64> {
        for k in keys {
            if let Some((_, v)) = self.kv.iter().find(|(n, _)| n == k) {
                return Some(*v);
            }
        }
        None
    }
    pub fn or(&self, keys: &[&str], d: f64) -> f64 {
        self.get(keys).unwrap_or(d)
    }
}

// ---------------------------------------------------------------- IGBT (behavioural)

/// IGBT: an n-MOSFET (vth, kp) in series with a collector diode that sets
/// the saturation knee (about vce_sat at rated current).
pub struct Igbt {
    mos: Mos,
    dio: Diode,
    mid: usize,
    n: [usize; 3],
}

/// The IGBT as the engine builds it (Igbt::new) and the ngspice export writes it: a diode from the collector to an inner
/// node, then a level-1 NMOS from that node (gate, emitter, bulk on the emitter) with the IGBT's vth, kp and gate caps.
pub fn igbt_mos_part(p: &Part) -> Part {
    let mut q = p.clone();
    q.kind = "nmos".into();
    q.variant = None;
    // only the IGBT's own MOS parameters (its other keys are not MOSFET parameters)
    q.p = serde_json::Map::new();
    for k in ["cgs", "cgd"] {
        if let Some(v) = p.p.get(k) {
            q.p.insert(k.into(), v.clone());
        }
    }
    q.p.insert("vto".into(), serde_json::json!(p.num("vth", 5.0)));
    q.p.insert("kp".into(), serde_json::json!(p.num("kp", 1.0)));
    q.p.insert("lambda".into(), serde_json::json!(0.001));
    q
}
/// The collector diode of the IGBT (see igbt_mos_part): IS 1 pA, n from vce_sat (about 0.7 V at 1 A).
pub fn igbt_diode(p: &Part) -> DiodeModel {
    let vce = p.num("vce_sat", 1.5).max(0.3);
    let n = (vce * 0.6 / (VT * (1.0f64 / 1e-12).cr_ln())).max(0.5);
    DiodeModel::simple(1e-12, n)
}

impl Igbt {
    pub fn new(p: &Part) -> Igbt {
        let q = igbt_mos_part(p);
        let mos = Mos::new(&q);
        let dio = Diode::with_model(p.nets[0], p.nets[0], igbt_diode(p), false);
        Igbt { mos, dio, mid: 0, n: [p.nets[0], p.nets[1], p.nets[2]] }
    }
}
impl Device for Igbt {
    fn setup(&mut self, s: &mut Setup) {
        self.mid = s.internal("collector'");
        self.dio.set_nodes(self.n[0], self.mid);
        self.dio.setup(s);
        self.mos.set_nodes([self.mid, self.n[1], self.n[2], self.n[2]]);
        self.mos.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.dio.load(cx);
        self.mos.load(cx);
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.dio.converged(x) && self.mos.converged(x)
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let mut o = [0.0; 4];
        self.mos.pin_currents(x, st, &mut o[..3]);
        let mut od = [0.0; 2];
        self.dio.pin_currents(x, st, &mut od);
        out[0] = od[0];
        out[1] = o[1];
        out[2] = o[2];
    }
}
