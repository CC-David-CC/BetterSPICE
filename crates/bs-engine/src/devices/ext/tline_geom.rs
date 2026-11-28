//! Transmission-line geometry calculator: characteristic impedance, effective
//! permittivity, delay and per-length R, L, C, G from the physical cross
//! section (DEVICES_EXT.md "B16 Transmission lines").
//!
//! Every formula is a published closed form (quasi-TEM, frequency-independent
//! Z0 and eps_eff; conductor and dielectric losses frequency dependent):
//!
//! | geometry | Z0 / eps_eff | source |
//! |---|---|---|
//! | `microstrip` | Hammerstad-Jensen with the strip-thickness correction | E. Hammerstad, O. Jensen, "Accurate models for microstrip computer-aided design", IEEE MTT-S Digest 1980, pp. 407-409 (eqs. 2-6) |
//! | `stripline` (symmetric) | Wheeler with thickness; Cohn's exact elliptic form for t = 0 is the unit-test cross-check | H. A. Wheeler, "Transmission-line properties of a strip line between parallel planes", IEEE MTT-26, Nov. 1978; S. B. Cohn, "Characteristic impedance of the shielded-strip transmission line", IRE MTT-2, 1954 |
//! | `cpwg` (coplanar waveguide with ground) | conformal mapping, zero thickness | B. C. Wadell, "Transmission Line Design Handbook", Artech 1991, sec. 3.4.3 (Ghione-Naldi) |
//! | `wire` (round wire over a ground plane) | Z0 = eta0 / (2 pi sqrt(eps_eff)) acosh(2h / d) (image method) | Ramo, Whinnery, Van Duzer, "Fields and Waves", table 5.11 |
//! | `pair` (two parallel round wires) | Z0 = eta0 / (pi sqrt(eps_eff)) acosh(s / d) | same |
//! | `coax` | Z0 = eta0 / (2 pi sqrt(er)) ln(D / d) | same |
//! | `twisted` | `pair` with touching insulated wires; the helix makes the wires 1 / cos(theta) longer than the cable, tan(theta) = pi s T | P. Lefferson, "Twisted magnet wire transmission line", IEEE Trans. PHP-7, 1971 |
//! | coupled `microstrip` (diff) | Kirschning-Jansen static even / odd mode Z0 and eps_eff | M. Kirschning, R. H. Jansen, "Accurate wide-range design equations for the frequency-dependent characteristic of parallel coupled microstrip lines", IEEE MTT-32, Jan. 1984 (static part, eqs. 3-6); Garg-Bahl capacitances are the unit-test cross-check |
//! | coupled `stripline` (diff) | Cohn's exact even / odd elliptic forms, thickness by the single-line Wheeler / Cohn ratio | S. B. Cohn, "Shielded coupled-strip transmission line", IRE MTT-3, Oct. 1955 |
//! | `wires` / `twisted` (diff, over a ground plane) | image method: L11 = mu0/2pi acosh(2h/d), L12 = mu0/4pi ln(1 + (2h/s)^2), Zodd/even = v (L11 -/+ L12) | Paul, "Analysis of Multiconductor Transmission Lines", ch. 3 |
//!
//! Insulated wires (`wire`, `pair`, `twisted`) get eps_eff from a sleeve
//! approximation: inside the insulation (diameter d + 2 ins) the field of the
//! wire's own charge is radial, so the log term ln((d + 2 ins)/d) of the
//! geometry factor sees `er`, the rest air: eps_eff = X / (X - Xin + Xin/er).
//! `ereff` overrides it.
//!
//! Losses: conductor R(f) = sqrt(Rdc^2 + Rac(f)^2) with Rac = ks sqrt(f) (skin
//! effect, Rs = sqrt(pi f mu0 rho)); microstrip ground-plane term after Pucel,
//! Masse, Hartwig, "Losses in microstrip", IEEE MTT-16, 1968; wire pairs with
//! the exact proximity factor (s/d)/sqrt((s/d)^2 - 1). The internal reactance
//! Xint = Rac^2 / R(f) tends to Rac at high frequency (skin-effect impedance
//! (1 + j) Rac) and to the DC internal inductance of a round wire,
//! omega mu0 / (8 pi), at low frequency. Dielectric G(f) = omega C tan_eff with
//! the filling-factor loss tangent tan_eff = tand (er / eps_eff) (eps_eff - 1) / (er - 1)
//! (Pucel et al.; equals tand for homogeneous lines).

use crate::math::CrMath as _;
use crate::num::C64;
use serde::Serialize;
use serde_json::{Map, Value};

pub const C0: f64 = 299_792_458.0;
pub const MU0: f64 = 1.256_637_062_12e-6;
pub const EPS0: f64 = 8.854_187_812_8e-12;
pub const ETA0: f64 = MU0 * C0;
/// Annealed copper resistivity at 20 °C (Ω·m).
pub const RHO_CU: f64 = 1.72e-8;
/// Copper thickness of 1 oz/ft² (m).
pub const OZ_CU: f64 = 34.79e-6;
const PI: f64 = std::f64::consts::PI;

/// Geometries of the single line `tline` (variant names).
pub const SINGLE: &[&str] = &["ideal", "microstrip", "stripline", "cpwg", "wire", "pair", "coax", "twisted"];
/// Geometries of the coupled pair `tline_diff`.
pub const DIFF: &[&str] = &["ideal", "microstrip", "stripline", "twisted", "wires"];

/// Wire diameter of an AWG gauge (m).
pub fn awg_d(n: f64) -> f64 {
    0.127e-3 * 92f64.cr_powf((36.0 - n) / 39.0)
}

/// Arithmetic-geometric mean.
fn agm(mut a: f64, mut b: f64) -> f64 {
    // agm(a, 0) = 0 exactly; the loop below would stop after 60 halvings at a * 2^-60 and turn a
    // degenerate modulus (k' = 0) into a finite, wrong K ratio
    if b == 0.0 {
        return 0.0;
    }
    for _ in 0..60 {
        let an = 0.5 * (a + b);
        let bn = (a * b).sqrt();
        if (an - bn).abs() <= 1e-16 * an {
            return an;
        }
        a = an;
        b = bn;
    }
    a
}

/// K(k) / K(k') with the complementary modulus given explicitly (precision near k = 1).
pub fn k_ratio(k: f64, kp: f64) -> f64 {
    // K(k) = pi / (2 agm(1, k'))
    agm(1.0, k) / agm(1.0, kp)
}

fn kr(k: f64) -> f64 {
    let kp = (1.0 - k * k).max(0.0).sqrt();
    k_ratio(k, kp)
}

// ---------------------------------------------------------------- microstrip

/// Hammerstad-Jensen Z0 of an air microstrip, u = w/h (eq. 2, f(u) of eq. 3).
fn hj_z01(u: f64) -> f64 {
    let f = 6.0 + (2.0 * PI - 6.0) * (-(30.666 / u).cr_powf(0.7528)).cr_exp();
    ETA0 / (2.0 * PI) * (f / u + (1.0 + 4.0 / (u * u)).sqrt()).cr_ln()
}

/// Hammerstad-Jensen eps_eff (eq. 4-6).
fn hj_eeff(u: f64, er: f64) -> f64 {
    let a = 1.0 + ((u.cr_powi(4) + (u / 52.0).cr_powi(2)) / (u.cr_powi(4) + 0.432)).cr_ln() / 49.0 + (1.0 + (u / 18.1).cr_powi(3)).cr_ln() / 18.7;
    let b = 0.564 * ((er - 0.9) / (er + 3.0)).cr_powf(0.053);
    0.5 * (er + 1.0) + 0.5 * (er - 1.0) * (1.0 + 10.0 / u).cr_powf(-a * b)
}

/// Strip-thickness width corrections (du1 in air, dur in the dielectric), H&J eq. 7-8.
fn hj_dw(u: f64, t_h: f64, er: f64) -> (f64, f64) {
    if t_h <= 0.0 {
        return (0.0, 0.0);
    }
    let coth = 1.0 / (6.517 * u).sqrt().cr_tanh();
    let du1 = t_h / PI * (1.0 + 4.0 * std::f64::consts::E / (t_h * coth * coth)).cr_ln();
    let dur = 0.5 * (1.0 + 1.0 / (er - 1.0).max(0.0).sqrt().cr_cosh()) * du1;
    (du1, dur)
}

/// Microstrip (w, h, t, er) -> (Z0, eps_eff).
pub fn microstrip(w: f64, h: f64, t: f64, er: f64) -> (f64, f64) {
    let u = w / h;
    let (du1, dur) = hj_dw(u, t / h, er);
    let (u1, ur) = (u + du1, u + dur);
    let z0 = hj_z01(ur) / hj_eeff(ur, er).sqrt();
    let ee = hj_eeff(ur, er) * (hj_z01(u1) / hj_z01(ur)).cr_powi(2);
    (z0, ee)
}

// ---------------------------------------------------------------- stripline

/// Cohn's exact zero-thickness stripline, plane spacing b.
pub fn stripline_cohn(w: f64, b: f64, er: f64) -> f64 {
    let x = PI * w / (2.0 * b);
    // k = sech x, k' = tanh x
    ETA0 / (4.0 * er.sqrt()) * k_ratio(1.0 / x.cr_cosh(), x.cr_tanh())
}

/// Wheeler's stripline with thickness: trace w, t centred between planes `b` apart.
pub fn stripline(w: f64, b: f64, t: f64, er: f64) -> f64 {
    let bt = b - t;
    let mut wp = w / bt;
    if t > 0.0 {
        let x = t / b;
        let m = 2.0 / (1.0 + 2.0 / 3.0 * x / (1.0 - x));
        let dw = x / (PI * (1.0 - x)) * (1.0 - 0.5 * ((x / (2.0 - x)).cr_powi(2) + (0.0796 * x / (w / b + 1.1 * x)).cr_powf(m)).cr_ln());
        wp += dw;
    }
    let a = 8.0 / (PI * wp);
    30.0 / er.sqrt() * (1.0 + 4.0 / (PI * wp) * (a + (a * a + 6.27).sqrt())).cr_ln()
}

// ---------------------------------------------------------------- CPWG

/// Conductor-backed coplanar waveguide: strip w, gaps s, substrate h -> (Z0, eps_eff).
pub fn cpwg(w: f64, s: f64, h: f64, er: f64) -> (f64, f64) {
    let k = w / (w + 2.0 * s);
    let (a, b) = (PI * w / (4.0 * h), PI * (w + 2.0 * s) / (4.0 * h));
    let k3 = a.cr_tanh() / b.cr_tanh();
    // complementary moduli from the geometry, not sqrt(1 - k^2): once w/h is above about 24 (or s << w)
    // tanh rounds to 1, k3 to exactly 1 and 1 - k3^2 to 0, which gave Z0 ~ 1e-16 ohm
    // k' = 2 sqrt(s (w + s)) / (w + 2 s); k3' = sqrt(sech^2 a - sech^2 b) / tanh b
    let kp = 2.0 * (s * (w + s)).sqrt() / (w + 2.0 * s);
    let (sa, sb) = (1.0 / a.cr_cosh(), 1.0 / b.cr_cosh());
    let k3p = ((sa - sb) * (sa + sb)).max(0.0).sqrt() / b.cr_tanh();
    let k1 = k_ratio(k, kp);
    let k3r = k_ratio(k3, k3p);
    let q = k3r / k1;
    let ee = (1.0 + er * q) / (1.0 + q);
    let z0 = 60.0 * PI / ee.sqrt() / (k1 + k3r);
    (z0, ee)
}

// ---------------------------------------------------------------- wires

/// eps_eff of an insulated conductor whose geometry factor is `x` (sleeve approximation).
fn sleeve(x: f64, d: f64, ins: f64, er: f64) -> f64 {
    if ins <= 0.0 || er <= 1.0 {
        return 1.0;
    }
    let xin = ((d + 2.0 * ins) / d).cr_ln().min(x);
    x / (x - xin + xin / er)
}

// ---------------------------------------------------------------- coupled microstrip

/// Kirschning-Jansen static even / odd mode (Z0e, Z0o, eps_e, eps_o) of edge-coupled
/// microstrip (zero thickness), u = w/h, g = s/h.
pub fn kj_coupled(u: f64, g: f64, er: f64) -> (f64, f64, f64, f64) {
    let z0 = hj_z01(u) / hj_eeff(u, er).sqrt();
    let ee0 = hj_eeff(u, er);
    // eps_eff even (eq. 3)
    let v = u * (20.0 + g * g) / (10.0 + g * g) + g * (-g).cr_exp();
    let ae = 1.0 + ((v.cr_powi(4) + (v / 52.0).cr_powi(2)) / (v.cr_powi(4) + 0.432)).cr_ln() / 49.0 + (1.0 + (v / 18.1).cr_powi(3)).cr_ln() / 18.7;
    let be = 0.564 * ((er - 0.9) / (er + 3.0)).cr_powf(0.053);
    let eee = 0.5 * (er + 1.0) + 0.5 * (er - 1.0) * (1.0 + 10.0 / v).cr_powf(-ae * be);
    // eps_eff odd (eq. 4)
    let ao = 0.7287 * (ee0 - 0.5 * (er + 1.0)) * (1.0 - (-0.179 * u).cr_exp());
    let bo = 0.747 * er / (0.15 + er);
    let co = bo - (bo - 0.207) * (-0.414 * u).cr_exp();
    let dd = 0.593 + 0.694 * (-0.562 * u).cr_exp();
    let eeo = (0.5 * (er + 1.0) + ao - ee0) * (-co * g.cr_powf(dd)).cr_exp() + ee0;
    // impedances (eq. 5-6)
    let q1 = 0.8695 * u.cr_powf(0.194);
    let q2 = 1.0 + 0.7519 * g + 0.189 * g.cr_powf(2.31);
    let q3 = 0.1975 + (16.6 + (8.4 / g).cr_powi(6)).cr_powf(-0.387) + (g.cr_powi(10) / (1.0 + (g / 3.4).cr_powi(10))).cr_ln() / 241.0;
    let q4 = 2.0 * q1 / q2 / ((-g).cr_exp() * u.cr_powf(q3) + (2.0 - (-g).cr_exp()) * u.cr_powf(-q3));
    let q5 = 1.794 + 1.14 * (1.0 + 0.638 / (g + 0.517 * g.cr_powf(2.43))).cr_ln();
    let q6 = 0.2305 + (g.cr_powi(10) / (1.0 + (g / 5.8).cr_powi(10))).cr_ln() / 281.3 + (1.0 + 0.598 * g.cr_powf(1.154)).cr_ln() / 5.1;
    let q7 = (10.0 + 190.0 * g * g) / (1.0 + 82.3 * g.cr_powi(3));
    let q8 = (-6.5 - 0.95 * g.cr_ln() - (g / 0.15).cr_powi(5)).cr_exp();
    let q9 = q7.cr_ln() * (q8 + 1.0 / 16.5);
    let q10 = (q2 * q4 - q5 * (u.cr_ln() * q6 * u.cr_powf(-q9)).cr_exp()) / q2;
    let s = ee0.sqrt() * z0 / ETA0;
    let z0e = z0 * (ee0 / eee).sqrt() / (1.0 - s * q4);
    let z0o = z0 * (ee0 / eeo).sqrt() / (1.0 - s * q10);
    (z0e, z0o, eee, eeo)
}

/// Garg-Bahl coupled-microstrip mode capacitances (per m) for a given er; used as the
/// cross-check of `kj_coupled` (R. Garg, I. J. Bahl, IEEE MTT-27, July 1979).
pub fn garg_bahl(u: f64, g: f64, er: f64) -> (f64, f64) {
    let z0 = hj_z01(u) / hj_eeff(u, er).sqrt();
    let ee = hj_eeff(u, er);
    let cp = EPS0 * er * u;
    let cf = 0.5 * (ee.sqrt() / (C0 * z0) - cp);
    let a = (-0.1 * (2.33 - 2.53 * u).cr_exp()).cr_exp();
    let cf2 = cf / (1.0 + a / g * (8.0 * g).cr_tanh()) * (er / ee).cr_powf(0.25);
    let k = g / (g + 2.0 * u);
    let cga = EPS0 * kr((1.0 - k * k).sqrt());
    let cgd = EPS0 * er / PI * (1.0 / (PI * g / 4.0).cr_tanh()).cr_ln() + 0.65 * cf * (0.02 * er.sqrt() / g + 1.0 - 1.0 / (er * er));
    (cp + cf + cf2, cp + cf + cga + cgd)
}

// ---------------------------------------------------------------- line model

/// One propagating mode with its per-length parameters.
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Mode {
    /// Characteristic impedance of the lossless line (Ω).
    pub z0: f64,
    /// Propagation velocity along the cable (m/s).
    pub v: f64,
    /// DC resistance per length (Ω/m): loop resistance for a single line, per conductor for a pair mode.
    pub rdc: f64,
    /// Skin-effect coefficient: Rac = ks sqrt(f) (Ω/(m sqrt(Hz))).
    pub ks: f64,
    /// Constant series resistance per length (electrical mode `r`), Ω/m.
    pub r0: f64,
    /// Constant shunt conductance per length (electrical mode `g`), S/m.
    pub g0: f64,
    /// Effective dielectric loss tangent.
    pub tan: f64,
}

impl Mode {
    pub fn l(&self) -> f64 {
        self.z0 / self.v
    }
    pub fn c(&self) -> f64 {
        1.0 / (self.z0 * self.v)
    }
    /// Conductor resistance and internal reactance per length at f.
    pub fn r_x(&self, f: f64) -> (f64, f64) {
        let rac2 = self.ks * self.ks * f.max(0.0);
        if rac2 <= 0.0 {
            return (self.rdc + self.r0, 0.0);
        }
        let r = (self.rdc * self.rdc + rac2).sqrt();
        (r + self.r0, rac2 / r)
    }
    pub fn g_at(&self, f: f64) -> f64 {
        self.g0 + 2.0 * PI * f * self.c() * self.tan
    }
    /// Series impedance and shunt admittance per length at angular frequency w.
    pub fn zy(&self, w: f64) -> (C64, C64) {
        let f = w / (2.0 * PI);
        let (r, x) = self.r_x(f);
        (C64::new(r, w * self.l() + x), C64::new(self.g_at(f), w * self.c()))
    }
    /// (gamma, Zc) at angular frequency w (Re gamma >= 0).
    pub fn gamma_zc(&self, w: f64) -> (C64, C64) {
        let (z, y) = self.zy(w);
        if z.norm() == 0.0 || y.norm() == 0.0 {
            return (C64::default(), C64::new(self.z0, 0.0));
        }
        let mut g = csqrt(z * y);
        if g.re < 0.0 {
            g = -g;
        }
        // Zc = Z / gamma (same branch)
        (g, z / g)
    }
    pub fn lossless(&self) -> bool {
        self.rdc == 0.0 && self.ks == 0.0 && self.r0 == 0.0 && self.g0 == 0.0 && self.tan == 0.0
    }
    /// Attenuation in nepers per metre at f.
    pub fn alpha(&self, f: f64) -> f64 {
        if f <= 0.0 {
            let (r, _) = self.r_x(0.0);
            // DC: alpha = sqrt(R G)
            return (r * self.g0).max(0.0).sqrt();
        }
        self.gamma_zc(2.0 * PI * f).0.re
    }
}

pub fn csqrt(z: C64) -> C64 {
    let r = z.norm();
    if r == 0.0 {
        return C64::default();
    }
    let re = (0.5 * (r + z.re)).max(0.0).sqrt();
    let im = (0.5 * (r - z.re)).max(0.0).sqrt();
    C64::new(re, if z.im < 0.0 { -im } else { im })
}

pub fn cexp(z: C64) -> C64 {
    let m = z.re.cr_exp();
    C64::new(m * z.im.cr_cos(), m * z.im.cr_sin())
}

/// A line resolved from parameters: one mode (`tline`) or even + odd (`tline_diff`).
#[derive(Clone, Debug)]
pub struct Line {
    pub geometry: String,
    pub len: f64,
    /// Single line, or the odd mode of a pair.
    pub m: Mode,
    /// Even mode of a pair.
    pub even: Option<Mode>,
    /// Frequency the transient loss cells are fitted at (Hz).
    pub floss: f64,
    pub warnings: Vec<String>,
}

/// Parameter reader over a part's `p` map (numbers or strings with SI suffixes).
pub struct P<'a>(pub &'a Map<String, Value>);

impl P<'_> {
    pub fn get(&self, k: &str) -> Option<f64> {
        match self.0.get(k)? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => crate::params::parse_value(s),
            Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
            _ => None,
        }
    }
    pub fn num(&self, k: &str, d: f64) -> f64 {
        self.get(k).unwrap_or(d)
    }
}

/// Default parameters per (diff, geometry): what the catalog places.
pub fn defaults(diff: bool, geom: &str) -> &'static [(&'static str, f64)] {
    match (diff, geom) {
        (false, "ideal") => &[("z0", 50.0), ("len", 1.0), ("vf", 0.66)],
        (false, "microstrip") => &[("len", 0.1), ("w", 3.0e-3), ("h", 1.6e-3), ("t", 35e-6), ("er", 4.5), ("tand", 0.02)],
        (false, "stripline") => &[("len", 0.1), ("w", 0.24e-3), ("h", 0.3e-3), ("t", 35e-6), ("er", 4.2), ("tand", 0.02)],
        (false, "cpwg") => &[("len", 0.05), ("w", 1.0e-3), ("s", 0.2e-3), ("h", 0.8e-3), ("t", 35e-6), ("er", 4.5), ("tand", 0.02)],
        (false, "wire") => &[("len", 1.0), ("d", 1.0e-3), ("h", 5.0e-3), ("ins", 0.0), ("er", 1.0), ("tand", 0.0)],
        (false, "pair") => &[("len", 1.0), ("d", 1.0e-3), ("s", 6.0e-3), ("ins", 0.0), ("er", 1.0), ("tand", 0.0)],
        (false, "coax") => &[("len", 1.0), ("d", 0.81e-3), ("dout", 2.95e-3), ("er", 2.25), ("tand", 2e-4), ("tsh", 0.15e-3)],
        (false, "twisted") => &[("len", 1.0), ("d", 0.511e-3), ("ins", 0.2e-3), ("er", 2.3), ("ereff", 2.0), ("tand", 2e-4), ("twist", 30.0)],
        (true, "ideal") => &[("z0o", 50.0), ("z0e", 70.0), ("len", 0.2), ("vf", 0.5)],
        (true, "microstrip") => &[("len", 0.1), ("w", 0.15e-3), ("s", 0.2e-3), ("h", 0.1e-3), ("t", 35e-6), ("er", 4.2), ("tand", 0.02)],
        (true, "stripline") => &[("len", 0.1), ("w", 0.135e-3), ("s", 0.2e-3), ("h", 0.2e-3), ("t", 18e-6), ("er", 4.2), ("tand", 0.02)],
        (true, "twisted") => &[("len", 1.0), ("d", 0.511e-3), ("ins", 0.2e-3), ("er", 2.3), ("ereff", 2.0), ("tand", 2e-4), ("twist", 30.0), ("h", 10e-3)],
        (true, "wires") => &[("len", 1.0), ("d", 0.5e-3), ("s", 2.0e-3), ("h", 5.0e-3), ("ins", 0.0), ("er", 1.0), ("tand", 0.0)],
        _ => &[],
    }
}

fn need(p: &P, diff: bool, geom: &str, k: &str) -> Result<f64, String> {
    let d = defaults(diff, geom).iter().find(|e| e.0 == k).map(|e| e.1);
    let v = p.get(k).or(d).ok_or_else(|| format!("parameter {k} is missing"))?;
    if !(v > 0.0) || !v.is_finite() {
        return Err(format!("parameter {k} = {v} must be > 0"));
    }
    Ok(v)
}

fn opt(p: &P, diff: bool, geom: &str, k: &str, dflt: f64) -> f64 {
    let d = defaults(diff, geom).iter().find(|e| e.0 == k).map(|e| e.1).unwrap_or(dflt);
    p.num(k, d)
}

/// Resolve `tline` / `tline_diff` parameters. Err = message naming the bad key.
pub fn resolve(diff: bool, variant: Option<&str>, pm: &Map<String, Value>) -> Result<Line, String> {
    let geom = variant.unwrap_or("ideal");
    let allowed = if diff { DIFF } else { SINGLE };
    if !allowed.contains(&geom) {
        return Err(format!("variant {geom} is unknown. Allowed values: {}", allowed.join(", ")));
    }
    let p = P(pm);
    let len = need(&p, diff, geom, "len")?;
    let rho = p.num("rho", RHO_CU);
    if !(rho > 0.0) {
        return Err(format!("parameter rho = {rho} must be > 0"));
    }
    let floss = p.num("floss", 100e6);
    if !(floss > 0.0) {
        return Err(format!("parameter floss = {floss} must be > 0"));
    }
    let mut warn = Vec::new();
    let tand = opt(&p, diff, geom, "tand", 0.0).max(0.0);
    let ksk = (PI * MU0 * rho).sqrt(); // Rs = ksk sqrt(f)
    let thick = |p: &P| -> f64 {
        match p.get("oz") {
            Some(oz) if oz > 0.0 => oz * OZ_CU,
            _ => opt(p, diff, geom, "t", 35e-6).max(0.0),
        }
    };
    let dia = |p: &P| -> Result<f64, String> {
        // conductor size: mm2 (cross-section, mm²) wins, then awg, then d (diameter)
        if let Some(a) = p.get("mm2") {
            if a > 0.0 && a.is_finite() {
                return Ok(2.0 * (a * 1e-6 / PI).sqrt());
            }
            return Err(format!("parameter mm2 = {a} must be greater than 0"));
        }
        match p.get("awg") {
            Some(n) if n.is_finite() && (-3.0..=60.0).contains(&n) => Ok(awg_d(n)),
            Some(n) => Err(format!("parameter awg = {n} is out of range. Allowed values: -3 (0000) to 60")),
            None => need(p, diff, geom, "d"),
        }
    };
    let tan_eff = |er: f64, ee: f64| -> f64 {
        if tand == 0.0 {
            0.0
        } else if er - 1.0 < 1e-9 {
            0.0
        } else {
            (tand * er / ee * (ee - 1.0) / (er - 1.0)).max(0.0)
        }
    };
    // explicit ereff (twisted pairs default to 2.0: PE data cable, VF 0.71); else the sleeve estimate
    let ereff_override = p.get("ereff").or_else(|| defaults(diff, geom).iter().find(|e| e.0 == "ereff").map(|e| e.1)).filter(|&x| x >= 1.0);
    let er_of = |p: &P| -> Result<f64, String> {
        let er = opt(p, diff, geom, "er", 1.0);
        if !(er >= 1.0) {
            return Err(format!("parameter er = {er} must be >= 1"));
        }
        Ok(er)
    };
    let mode = |z0: f64, ee: f64, rdc: f64, ks: f64, tan: f64| Mode { z0, v: C0 / ee.sqrt(), rdc, ks, r0: 0.0, g0: 0.0, tan };
    let single = |m: Mode, warn: Vec<String>| Line { geometry: geom.to_string(), len, m, even: None, floss, warnings: warn };
    if !diff {
        let m = match geom {
            "ideal" => {
                let z0 = need(&p, diff, geom, "z0")?;
                let td = p.num("td", 0.0);
                let v = if td > 0.0 {
                    len / td
                } else {
                    let vf = opt(&p, diff, geom, "vf", 0.66);
                    if !(vf > 0.0 && vf <= 1.0) {
                        return Err(format!("parameter vf = {vf} must be in (0, 1]"));
                    }
                    vf * C0
                };
                let r0 = p.num("r", 0.0);
                let g0 = p.num("g", 0.0);
                if r0 < 0.0 || g0 < 0.0 {
                    return Err("parameters r and g must be >= 0".into());
                }
                Mode { z0, v, rdc: 0.0, ks: 0.0, r0, g0, tan: 0.0 }
            }
            "microstrip" | "stripline" | "cpwg" => {
                let w = need(&p, diff, geom, "w")?;
                let h = need(&p, diff, geom, "h")?;
                let t = thick(&p);
                let er = er_of(&p)?;
                let rdc = if t > 0.0 { rho / (w * t) } else { 0.0 };
                match geom {
                    "microstrip" => {
                        let u = w / h;
                        if !(0.01..=100.0).contains(&u) {
                            warn.push(format!("w/h = {:.3} is outside the Hammerstad-Jensen range 0.01 to 100", u));
                        }
                        let (z0, ee) = microstrip(w, h, t, er);
                        // strip (current on the side facing the plane) + ground plane (Pucel 1968)
                        let gpl = u / (u + 5.8 + 0.03 / u);
                        let ks = if t > 0.0 { ksk / w * (1.0 + gpl) } else { 0.0 };
                        mode(z0, ee, rdc, ks, tan_eff(er, ee))
                    }
                    "stripline" => {
                        let b = 2.0 * h + t;
                        if t / b > 0.25 {
                            warn.push(format!("t/b = {:.3} is above Wheeler's 0.25 limit", t / b));
                        }
                        let z0 = stripline(w, b, t, er);
                        // strip: both faces; planes: half the return each over about w + 2b
                        let ks = if t > 0.0 { ksk * (0.5 / w + 0.5 / (w + 2.0 * b)) } else { 0.0 };
                        mode(z0, er, rdc, ks, tand)
                    }
                    _ => {
                        let s = need(&p, diff, geom, "s")?;
                        let (z0, ee) = cpwg(w, s, h, er);
                        if t > 0.0 && t > 0.3 * s {
                            warn.push("t is comparable to the gap s: the zero-thickness CPWG formula overestimates Z0".into());
                        }
                        let ks = if t > 0.0 { ksk / w * 1.2 } else { 0.0 };
                        mode(z0, ee, rdc, ks, tan_eff(er, ee))
                    }
                }
            }
            "wire" | "pair" | "twisted" => {
                let d = dia(&p)?;
                let ins = opt(&p, diff, geom, "ins", 0.0).max(0.0);
                let er = er_of(&p)?;
                let rw = 4.0 * rho / (PI * d * d);
                let (x, prox, scale, nwire) = match geom {
                    "wire" => {
                        let h = need(&p, diff, geom, "h")?;
                        if 2.0 * h <= d {
                            return Err(format!("h = {h} m must be more than d/2 = {} m (wire centre above the plane)", d / 2.0));
                        }
                        let a = 2.0 * h / d;
                        (a.cr_acosh(), a / (a * a - 1.0).sqrt(), 2.0 * PI, 1.0)
                    }
                    _ => {
                        let s = match p.get("s") {
                            Some(s) => s,
                            None if geom == "twisted" => d + 2.0 * ins,
                            None => need(&p, diff, geom, "s")?,
                        };
                        if s <= d {
                            return Err(format!("s = {s} m must be more than the wire diameter d = {d} m"));
                        }
                        if s < d + 2.0 * ins - 1e-12 {
                            warn.push("s is smaller than d + 2 ins: the insulation overlaps".into());
                        }
                        let a = s / d;
                        (a.cr_acosh(), a / (a * a - 1.0).sqrt(), PI, 2.0)
                    }
                };
                let ee = ereff_override.unwrap_or_else(|| sleeve(x, d, ins, er));
                let z0 = ETA0 / (scale * ee.sqrt()) * x;
                let er_t = if ereff_override.is_some() { ee.max(er) } else { er };
                let mut m = mode(z0, ee, nwire * rw, nwire * ksk / (PI * d) * prox, tan_eff(er_t, ee));
                if geom == "twisted" {
                    let s = p.get("s").unwrap_or(d + 2.0 * ins);
                    let tw = opt(&p, diff, geom, "twist", 30.0).max(0.0);
                    let th = (PI * s * tw).cr_atan();
                    let k = 1.0 / th.cr_cos();
                    m.v /= k;
                    m.rdc *= k;
                    m.ks *= k;
                }
                m
            }
            "coax" => {
                let d = dia(&p)?;
                let dout = need(&p, diff, geom, "dout")?;
                if dout <= d {
                    return Err(format!("dout = {dout} m must be more than the inner diameter d = {d} m"));
                }
                let er = er_of(&p)?;
                let tsh = opt(&p, diff, geom, "tsh", 0.15e-3).max(0.0);
                let z0 = ETA0 / (2.0 * PI * er.sqrt()) * (dout / d).cr_ln();
                let rdc = 4.0 * rho / (PI * d * d) + if tsh > 0.0 { rho / (PI * (dout + tsh) * tsh) } else { 0.0 };
                let ks = ksk / PI * (1.0 / d + 1.0 / dout);
                mode(z0, er, rdc, ks, tand)
            }
            _ => unreachable!(),
        };
        if m.v > C0 * 1.001 {
            warn.push(format!("The delay is shorter than light needs for {len} m (velocity factor {:.2} > 1): the delay is simulated as set, but the length and per-metre values are not physical. Set the length to match.", m.v / C0));
        }
        return Ok(single(m, warn));
    }
    // ---- coupled pairs: (odd, even)
    let (odd, even) = match geom {
        "ideal" => {
            let z0o = need(&p, diff, geom, "z0o")?;
            let z0e = need(&p, diff, geom, "z0e")?;
            let vf = opt(&p, diff, geom, "vf", 0.5);
            let vfo = p.num("vfo", vf);
            let vfe = p.num("vfe", vf);
            for (k, x) in [("vf", vf), ("vfo", vfo), ("vfe", vfe)] {
                if !(x > 0.0 && x <= 1.0) {
                    return Err(format!("parameter {k} = {x} must be in (0, 1]"));
                }
            }
            let r0 = p.num("r", 0.0).max(0.0);
            let m = |z0: f64, vf: f64| Mode { z0, v: vf * C0, rdc: 0.0, ks: 0.0, r0, g0: 0.0, tan: 0.0 };
            (m(z0o, vfo), m(z0e, vfe))
        }
        "microstrip" | "stripline" => {
            let w = need(&p, diff, geom, "w")?;
            let s = need(&p, diff, geom, "s")?;
            let h = need(&p, diff, geom, "h")?;
            let t = thick(&p);
            let er = er_of(&p)?;
            let rdc = if t > 0.0 { rho / (w * t) } else { 0.0 };
            if geom == "microstrip" {
                // thickness: widen the strips by H&J's dur, narrow the gap by the same amount
                let (_, dur) = hj_dw(w / h, t / h, er);
                let we = w + dur * h;
                let se = (s - dur * h).max(0.05 * s);
                let (u, g) = (we / h, se / h);
                if !(0.1..=10.0).contains(&u) || !(0.1..=10.0).contains(&g) {
                    warn.push(format!("w/h = {:.3}, s/h = {:.3}: Kirschning-Jansen is fitted for 0.1 to 10", u, g));
                }
                let (z0e, z0o, eee, eeo) = kj_coupled(u, g, er);
                let gpl = u / (u + 5.8 + 0.03 / u);
                let ks = if t > 0.0 { ksk / w * (1.0 + gpl) } else { 0.0 };
                (mode(z0o, eeo, rdc, ks, tan_eff(er, eeo)), mode(z0e, eee, rdc, ks, tan_eff(er, eee)))
            } else {
                let b = 2.0 * h + t;
                let x1 = PI * w / (2.0 * b);
                let x2 = PI * (w + s) / (2.0 * b);
                let ke = x1.cr_tanh() * x2.cr_tanh();
                let ko = x1.cr_tanh() / x2.cr_tanh();
                let zz = ETA0 / (4.0 * er.sqrt());
                // Cohn: Z = eta0/(4 sqrt er) K(k')/K(k)
                let mut z0e = zz / kr(ke);
                let mut z0o = zz / kr(ko);
                if t > 0.0 {
                    let corr = stripline(w, b, t, er) / stripline_cohn(w, b, er);
                    z0e *= corr;
                    z0o *= corr;
                }
                let ks = if t > 0.0 { ksk * (0.5 / w + 0.5 / (w + 2.0 * b)) } else { 0.0 };
                (mode(z0o, er, rdc, ks, tand), mode(z0e, er, rdc, ks, tand))
            }
        }
        "twisted" | "wires" => {
            let d = dia(&p)?;
            let ins = opt(&p, diff, geom, "ins", 0.0).max(0.0);
            let er = er_of(&p)?;
            let h = need(&p, diff, geom, "h")?;
            let s = match p.get("s") {
                Some(s) => s,
                None if geom == "twisted" => d + 2.0 * ins,
                None => need(&p, diff, geom, "s")?,
            };
            if s <= d {
                return Err(format!("s = {s} m must be more than the wire diameter d = {d} m"));
            }
            if 2.0 * h <= d {
                return Err(format!("h = {h} m must be more than d/2 = {} m", d / 2.0));
            }
            // L11 -/+ L12 by images; the odd mode uses the exact pair term acosh(s/d) in place of
            // ln(2s/d) so it tends to the bare pair for h -> infinity even for close wires
            let x11 = (2.0 * h / d).cr_acosh();
            let x12 = 0.5 * (1.0 + (2.0 * h / s).cr_powi(2)).cr_ln();
            let xo = (s / d).cr_acosh() - 0.5 * (1.0 + (s / (2.0 * h)).cr_powi(2)).cr_ln();
            let xe = x11 + x12;
            let (eo, ee) = match ereff_override {
                Some(e) => (e, e),
                None => (sleeve(xo, d, ins, er), sleeve(xe, d, ins, er)),
            };
            let zp = ETA0 / (2.0 * PI);
            let rw = 4.0 * rho / (PI * d * d);
            let a = s / d;
            let ks = ksk / (PI * d) * a / (a * a - 1.0).sqrt();
            let mut o = mode(zp * xo / eo.sqrt(), eo, rw, ks, tan_eff(er, eo));
            let mut e = mode(zp * xe / ee.sqrt(), ee, rw, ksk / (PI * d), tan_eff(er, ee));
            if geom == "twisted" {
                let tw = opt(&p, diff, geom, "twist", 30.0).max(0.0);
                let k = 1.0 / (PI * s * tw).cr_atan().cr_cos();
                for m in [&mut o, &mut e] {
                    m.v /= k;
                    m.rdc *= k;
                    m.ks *= k;
                }
            }
            (o, e)
        }
        _ => unreachable!(),
    };
    if even.z0 <= odd.z0 {
        warn.push("the even-mode impedance is not above the odd-mode one (check the geometry)".into());
    }
    Ok(Line { geometry: geom.to_string(), len, m: odd, even: Some(even), floss, warnings: warn })
}

/// Calculator output (bs-wasm `tlineCalc`, `bspice tline-calc`). SI units.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Calc {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub geometry: String,
    pub diff: bool,
    pub len: f64,
    /// Single line: Z0. Pair: odd-mode Z0.
    pub z0: f64,
    pub eps_eff: f64,
    /// Velocity factor v / c.
    pub vf: f64,
    pub delay_per_m: f64,
    /// Total delay (single line; pair: odd mode).
    pub td: f64,
    /// Per length (single line; pair: odd mode).
    pub l: f64,
    pub c: f64,
    pub r_dc: f64,
    pub r_f: f64,
    pub g_f: f64,
    pub f_loss: f64,
    /// Total conductor resistance at DC (Ω): loop for a single line, per conductor for a pair.
    pub r_total: f64,
    /// Attenuation over the whole length at f_loss (dB).
    pub loss_db: f64,
    /// Pair only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub z0e: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub z0o: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zdiff: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zcm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eps_e: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eps_o: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub td_e: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub td_o: Option<f64>,
    pub warnings: Vec<String>,
}

/// Calculator for a type (`tline` / `tline_diff`), variant and parameter map.
pub fn calc(kind: &str, variant: Option<&str>, pm: &Map<String, Value>) -> Calc {
    let diff = kind == "tline_diff";
    match resolve(diff, variant, pm) {
        Err(e) => Calc { ok: false, error: Some(e), geometry: variant.unwrap_or("ideal").into(), diff, ..Calc::default() },
        Ok(ln) => {
            let c = calc_of(&ln);
            // a geometry far outside any real line (w = 1e300, h = 1e-300) comes out as NaN / inf: say so, not "ok" with null fields
            let finite = [c.z0, c.eps_eff, c.vf, c.delay_per_m, c.td, c.l, c.c].iter().all(|x| x.is_finite());
            if finite {
                c
            } else {
                Calc { ok: false, error: Some("the geometry gives a result that is not a finite number: check w, h, er and len for values far outside a real line".into()), geometry: c.geometry, diff: c.diff, ..Calc::default() }
            }
        }
    }
}

pub fn calc_of(ln: &Line) -> Calc {
    let m = ln.m;
    let (rf, _) = m.r_x(ln.floss);
    let mut c = Calc {
        ok: true,
        error: None,
        geometry: ln.geometry.clone(),
        diff: ln.even.is_some(),
        len: ln.len,
        z0: m.z0,
        eps_eff: (C0 / m.v).cr_powi(2),
        vf: m.v / C0,
        delay_per_m: 1.0 / m.v,
        td: ln.len / m.v,
        l: m.l(),
        c: m.c(),
        r_dc: m.rdc + m.r0,
        r_f: rf,
        g_f: m.g_at(ln.floss),
        f_loss: ln.floss,
        r_total: (m.rdc + m.r0) * ln.len,
        loss_db: 20.0 / std::f64::consts::LN_10 * m.alpha(ln.floss) * ln.len,
        warnings: ln.warnings.clone(),
        ..Calc::default()
    };
    if let Some(e) = ln.even {
        c.z0e = Some(e.z0);
        c.z0o = Some(m.z0);
        c.zdiff = Some(2.0 * m.z0);
        c.zcm = Some(e.z0 / 2.0);
        c.eps_e = Some((C0 / e.v).cr_powi(2));
        c.eps_o = Some((C0 / m.v).cr_powi(2));
        c.td_e = Some(ln.len / e.v);
        c.td_o = Some(ln.len / m.v);
    }
    c
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn map(v: serde_json::Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    /// BF-03: a geometry outside any real line is an error of the calculator, not "ok" with null fields.
    #[test]
    fn calculator_refuses_a_geometry_with_no_finite_result() {
        let bad = calc("tline", Some("microstrip"), &map(json!({"w": 1e300, "h": 1e-300, "er": 1e300})));
        assert!(!bad.ok && bad.error.as_deref().is_some_and(|e| e.contains("finite")), "{bad:?}");
        let good = calc("tline", Some("microstrip"), &map(json!({"w": 3e-3, "h": 1.6e-3, "er": 4.5})));
        assert!(good.ok && (good.z0 - 50.0).abs() < 2.0, "{good:?}");
    }

    #[test]
    fn microstrip_50_ohm_on_fr4() {
        // w 3 mm, h 1.6 mm, er 4.5 -> about 50 Ohm (t = 0); 35 um copper lowers it ~1-2 Ohm
        let (z0, ee) = microstrip(3e-3, 1.6e-3, 0.0, 4.5);
        assert!((z0 - 50.0).abs() < 1.0, "{z0}");
        assert!((ee - 3.39).abs() < 0.03, "{ee}");
        let (z0t, _) = microstrip(3e-3, 1.6e-3, 35e-6, 4.5);
        assert!(z0t < z0 && z0t > 47.0, "{z0t}");
    }

    #[test]
    fn microstrip_wide_and_narrow_limits() {
        // narrow strips have the higher impedance
        let (zn, _) = microstrip(0.1, 1.0, 0.0, 9.8);
        let (zw, _) = microstrip(5.0, 1.0, 0.0, 9.8);
        assert!(zn > 90.0 && zw < 20.0, "{zn} {zw}");
        // air, w/h = 1: 126 Ohm
        let (z, ee) = microstrip(1.0, 1.0, 0.0, 1.0);
        assert!((z - 126.4).abs() < 1.0 && (ee - 1.0).abs() < 1e-9, "{z} {ee}");
    }

    #[test]
    fn stripline_wheeler_matches_cohn_at_zero_thickness() {
        for &(w, b) in &[(0.2, 1.0), (0.5, 1.0), (1.0, 1.0), (2.0, 1.0)] {
            let a = stripline(w, b, 0.0, 4.0);
            let c = stripline_cohn(w, b, 4.0);
            assert!((a / c - 1.0).abs() < 0.01, "w {w}: wheeler {a} cohn {c}");
        }
        // thicker strip: lower impedance
        assert!(stripline(0.5, 1.0, 0.1, 4.0) < stripline(0.5, 1.0, 0.0, 4.0));
    }

    #[test]
    fn coax_rg58_is_about_50_ohm() {
        let ln = resolve(false, Some("coax"), &map(json!({}))).unwrap();
        assert!((ln.m.z0 - 50.0).abs() < 2.5, "{}", ln.m.z0);
        assert!((ln.m.v / C0 - 0.667).abs() < 0.01);
        // RG58 attenuation ~ 4.9 dB / 100 m... at 100 MHz datasheets give ~ 15-17 dB / 100 m
        let c = calc_of(&Line { len: 100.0, ..ln.clone() });
        assert!(c.loss_db > 8.0 && c.loss_db < 25.0, "{}", c.loss_db);
    }

    #[test]
    fn wires_and_pairs() {
        // bare 1 mm wire 5 mm over a plane: 60 acosh(10) = 179.7 Ohm
        let ln = resolve(false, Some("wire"), &map(json!({}))).unwrap();
        assert!((ln.m.z0 - 60.0 * 10f64.cr_acosh() * ETA0 / (120.0 * PI)).abs() < 0.1, "{}", ln.m.z0);
        // 300 Ohm twin lead: s/d = 1/0.0... 120 acosh(s/d) = 300 -> s/d = 6.13
        let ln = resolve(false, Some("pair"), &map(json!({"d": 1e-3, "s": 6.13e-3}))).unwrap();
        assert!((ln.m.z0 - 300.0).abs() < 2.0, "{}", ln.m.z0);
        // Cat5-like twisted pair (AWG24, 0.2 mm PE, ereff 2.0): ~100 Ohm, vf ~0.7
        let ln = resolve(false, Some("twisted"), &map(json!({}))).unwrap();
        assert!((ln.m.z0 - 100.0).abs() < 5.0, "{}", ln.m.z0);
        assert!((ln.m.v / C0 - 0.705).abs() < 0.02, "{}", ln.m.v / C0);
        // ereff = 0: sleeve estimate, between air and er
        let ln = resolve(false, Some("twisted"), &map(json!({"ereff": 0}))).unwrap();
        let ee = (C0 / ln.m.v).cr_powi(2);
        assert!(ee > 1.2 && ee < 2.3, "{ee}");
        // insulation only lowers the velocity
        let a = resolve(false, Some("pair"), &map(json!({"ins": 0.5e-3, "er": 3.0}))).unwrap();
        let b = resolve(false, Some("pair"), &map(json!({}))).unwrap();
        assert!(a.m.v < b.m.v && a.m.z0 < b.m.z0);
        // AWG 24 = 0.511 mm
        assert!((awg_d(24.0) - 0.511e-3).abs() < 2e-6);
    }

    #[test]
    fn cpwg_limits() {
        // very thick substrate: CPW limit eps_eff = (er + 1)/2
        let (_, ee) = cpwg(1e-3, 0.2e-3, 1.0, 4.5);
        assert!((ee - 2.75).abs() < 0.01, "{ee}");
        let (z0, _) = cpwg(1e-3, 0.2e-3, 0.8e-3, 4.5);
        assert!(z0 > 35.0 && z0 < 65.0, "{z0}");
        // Ghione-Naldi with exact elliptic integrals (mpmath, 400 digits): thin substrates where tanh
        // rounds to 1 (w/h = 40 and 100) gave Z0 = 7.7e-17 ohm before
        for &(h, z_ref, ee_ref) in &[
            (0.8e-3, 48.50487309354293, 2.9409882821012188),
            (50e-6, 8.040587208381748, 4.191476229565131),
            (25e-6, 4.220374321847847, 4.335305839028106),
            (10e-6, 1.7403755733889417, 4.431336222783782),
        ] {
            let (z0, ee) = cpwg(1e-3, 0.2e-3, h, 4.5);
            assert!((z0 / z_ref - 1.0).abs() < 1e-9, "h {h}: Z0 {z0} vs {z_ref}");
            assert!((ee / ee_ref - 1.0).abs() < 1e-9, "h {h}: eps_eff {ee} vs {ee_ref}");
        }
        // h at the edge of double precision: no finite line (resolve turns this into E_PARAM)
        let (z0, ee) = cpwg(1e-3, 0.2e-3, 1e-308, 4.5);
        assert!(!(z0.is_finite() && z0 > 0.0 && ee.is_finite()), "{z0} {ee}");
    }

    #[test]
    fn coupled_microstrip_kj_vs_garg_bahl() {
        for &(u, g, er) in &[(1.0, 1.0, 4.5), (0.5, 0.5, 4.2), (2.0, 0.3, 9.8), (1.0, 3.0, 4.5)] {
            let (z0e, z0o, eee, eeo) = kj_coupled(u, g, er);
            let (ce, co) = garg_bahl(u, g, er);
            let (cea, coa) = garg_bahl(u, g, 1.0);
            let gb_e = 1.0 / (C0 * (ce * cea).sqrt());
            let gb_o = 1.0 / (C0 * (co * coa).sqrt());
            assert!((z0e / gb_e - 1.0).abs() < 0.06, "u {u} g {g}: even KJ {z0e} GB {gb_e}");
            assert!((z0o / gb_o - 1.0).abs() < 0.06, "u {u} g {g}: odd KJ {z0o} GB {gb_o}");
            assert!(eee > eeo, "even mode is the slower one");
            let (z0, _) = microstrip(u, 1.0, 0.0, er);
            assert!(z0e > z0 && z0o < z0);
        }
        // far apart: both modes -> the single line
        let (z0e, z0o, _, _) = kj_coupled(1.0, 10.0, 4.5);
        let (z0, _) = microstrip(1.0, 1.0, 0.0, 4.5);
        assert!((z0e / z0 - 1.0).abs() < 0.03 && (z0o / z0 - 1.0).abs() < 0.03, "{z0e} {z0o} {z0}");
    }

    #[test]
    fn coupled_stripline_cohn_limits() {
        let ln = resolve(true, Some("stripline"), &map(json!({"s": 50e-3, "t": 0, "w": 0.12e-3}))).unwrap();
        let single = stripline_cohn(0.12e-3, 0.4e-3, 4.2);
        assert!((ln.m.z0 / single - 1.0).abs() < 1e-3 && (ln.even.unwrap().z0 / single - 1.0).abs() < 1e-3);
    }

    #[test]
    fn default_diff_pairs_are_near_100_ohm() {
        for g in ["microstrip", "stripline", "twisted"] {
            let c = calc("tline_diff", Some(g), &map(json!({})));
            assert!(c.ok, "{g}: {:?}", c.error);
            let zd = c.zdiff.unwrap();
            assert!((zd - 100.0).abs() < 15.0, "{g}: Zdiff {zd}");
        }
    }

    #[test]
    fn skin_effect_impedance_limits() {
        // round wire: low-frequency internal reactance = omega mu0 / (8 pi) per m
        let ln = resolve(false, Some("wire"), &map(json!({"h": 1.0}))).unwrap();
        let f = 10.0;
        let (_, x) = ln.m.r_x(f);
        let want = 2.0 * PI * f * MU0 / (8.0 * PI);
        assert!((x / want - 1.0).abs() < 0.01, "{x} {want}");
        // high frequency: R ~ Rac
        let (r, x) = ln.m.r_x(1e9);
        assert!((x / r - 1.0).abs() < 1e-3);
    }

    #[test]
    fn errors_name_the_key() {
        let c = calc("tline", Some("coax"), &map(json!({"d": 3e-3, "dout": 2e-3})));
        assert!(!c.ok && c.error.as_deref().unwrap().contains("dout"));
        let c = calc("tline", Some("nope"), &map(json!({})));
        assert!(!c.ok && c.error.as_deref().unwrap().contains("variant"));
        let c = calc("tline", Some("ideal"), &map(json!({"len": 0})));
        assert!(!c.ok && c.error.as_deref().unwrap().contains("len"));
    }
}
