//! `wireseg`: a plain length of round wire (pins a, b), no ground plane or return conductor. It is the series
//! resistance and self-inductance the wire really has:
//!
//! - size: `mm2` (cross-section, mm²) wins, else `awg`, else `d` (diameter, m); default 0.5 mm²
//! - `len` (m, default 1), `material` cu | al (default cu), `temp` (°C, default 20)
//! - R = ρ(T) · len / A with ρ(T) = ρ20 · (1 + α (T − 20)); copper ρ20 1.724e-8 Ω·m (IACS annealed), α 0.00393;
//!   aluminium 2.82e-8 Ω·m, α 0.00403
//! - L = μ0 len / (2π) · (ln(2 len / r) − 3/4): self-inductance of a straight round wire with uniform current
//!   (Rosa / Grover, valid for len ≫ r; external −1 plus internal +1/4)
//!
//! The model is the inductor with series resistance (`ind` + `dcr`), so it simulates, exports and verifies exactly
//! like one. Skin effect is not included (DC resistance at all frequencies).

use crate::math::CrMath as _;
use crate::circuit::Part;
use crate::device::Device;
use crate::devices::passive::Ind;
use crate::diag::{codes, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use serde_json::Value;

const MU0_2PI: f64 = 2e-7;

/// Diameter (m) of an AWG gauge (-3 = 0000 .. 60).
pub fn awg_d(n: f64) -> f64 {
    0.127e-3 * 92f64.cr_powf((36.0 - n) / 39.0)
}

/// Wire geometry and electrical values.
#[derive(Clone, Copy, Debug)]
pub struct WireGeom {
    pub len: f64,
    pub d: f64,
    pub area: f64,
    pub r: f64,
    pub l: f64,
}

pub fn geometry(p: &Part) -> Result<WireGeom, Diag> {
    let bad = |what: String| Diag::error(codes::E_PARAM, format!("{} (wire): {what}.", p.id), format!("Fix the wire's {}.", "size or length")).with_parts([p.id.clone()]);
    let len = p.num("len", 1.0);
    if !(len > 0.0 && len.is_finite()) {
        return Err(bad(format!("length {len} m must be greater than 0")));
    }
    let d = if p.has("mm2") {
        let a = p.num("mm2", 0.5);
        if !(a > 0.0 && a.is_finite()) {
            return Err(bad(format!("cross-section {a} mm² must be greater than 0")));
        }
        2.0 * (a * 1e-6 / std::f64::consts::PI).sqrt()
    } else if p.has("awg") {
        let n = p.num("awg", 20.0);
        if !(-3.0..=60.0).contains(&n) {
            return Err(bad(format!("AWG {n} is out of range (-3 = 0000 to 60)")));
        }
        awg_d(n)
    } else if p.has("d") {
        let d = p.num("d", 0.8e-3);
        if !(d > 0.0 && d.is_finite()) {
            return Err(bad(format!("diameter {d} m must be greater than 0")));
        }
        d
    } else {
        2.0 * (0.5e-6 / std::f64::consts::PI).sqrt()
    };
    let al = matches!(p.p.get("material").and_then(Value::as_str), Some("al") | Some("aluminium") | Some("aluminum"));
    let (rho20, alpha) = if al { (2.82e-8, 0.00403) } else { (1.724e-8, 0.00393) };
    let t = p.num("temp", 20.0);
    let rho = rho20 * (1.0 + alpha * (t - 20.0)).max(0.05);
    let area = std::f64::consts::PI * d * d / 4.0;
    let rad = d / 2.0;
    let r = rho * len / area;
    // straight-wire formula; for a very short, fat piece keep a small positive inductance
    let l = (MU0_2PI * len * ((2.0 * len / rad).cr_ln() - 0.75)).max(MU0_2PI * len * 0.1);
    Ok(WireGeom { len, d, area, r, l })
}

/// The inductor-with-resistance part the wire behaves as (for the device and the SPICE export).
pub fn as_ind(p: &Part) -> Result<Part, Diag> {
    let g = geometry(p)?;
    let mut q = p.clone();
    q.kind = "ind".into();
    q.p.insert("l".into(), Value::from(g.l));
    q.p.insert("dcr".into(), Value::from(g.r));
    q.p.remove("ic");
    Ok(q)
}

pub struct WireSeg(Ind);

impl WireSeg {
    pub fn new(p: &Part) -> Result<WireSeg, Diag> {
        Ok(WireSeg(Ind::new(&as_ind(p)?)))
    }
}

impl Device for WireSeg {
    fn setup(&mut self, s: &mut Setup) {
        self.0.setup(s)
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.0.load(cx)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.0.accept(a)
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        self.0.pin_currents(x, st, out)
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        // geometry parameters, not l / dcr: recompute in place
        let q = as_ind(p)?;
        self.0.update(&q)
    }
    fn branch(&self) -> Option<usize> {
        self.0.branch()
    }
    fn readouts(&self, _x: &[f64], _out: &mut Vec<(&'static str, f64)>) {}
}
