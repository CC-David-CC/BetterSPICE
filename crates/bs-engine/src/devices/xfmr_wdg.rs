//! `xfmr_wdg`: a transformer with any number of windings, each with any number of taps, for switching power
//! supplies. Physics in docs/TRANSFORMER.md; the numbers of every formula are cited there with their units.
//!
//! # Structure (why it never needs an inductance matrix)
//!
//! Every section of every winding (the stretch of wire between two neighbouring taps) is one branch
//!
//! ```text
//!   V(a) - V(b) = ratio_k * vm + (R_k + L_k d/dt) i_k          ratio_k = s_k n_k / N_ref
//! ```
//!
//! with `s_k = +-1` its polarity (dot), `n_k` its turns and `N_ref` the turns of the reference winding
//! (winding 1). `vm` is the voltage across the reference winding's ideal part, the same volts-per-turn on
//! every section: one core, one flux. The core is one more pair of unknowns:
//!
//! ```text
//!   im + vm / Rc - sum_k ratio_k i_k = 0          (ampere-turn balance, referred to winding 1)
//!   vm - d/dt lambda(im) = 0                       (magnetising branch, lambda = N_ref * flux)
//! ```
//!
//! `lambda(im)` is linear (`Lm im`) or saturating (see [`Model::lambda`]). Because no `L` matrix is
//! inverted, a coupling of exactly 1, a floating or open winding, a capacitor-only secondary and
//! hard-switched loads all stay well posed: the leakage inductance sits in series with each section and may
//! be zero, the magnetising inductance only has to be positive.

use crate::math::CrMath as _;
use std::f64::consts::PI;

use serde_json::Value;

use crate::circuit::Part;
use crate::device::{Cap2, Device};
use crate::diag::{codes, Diag};
use crate::engine::{LoadCtx, Setup, States};
use crate::params::parse_value;

pub const KIND: &str = "xfmr_wdg";
/// Vacuum permeability (H/m).
pub const MU0: f64 = 4e-7 * PI;
/// Smallest winding resistance (ohm): keeps an ideal winding well posed at DC (the `xfmr` carries 1 uOhm too).
pub const R_MIN: f64 = 1e-6;
/// Resistivity of copper at 20 degC (ohm m) and its temperature coefficient (1/K).
pub const RHO_CU: f64 = 1.724e-8;
pub const ALPHA_CU: f64 = 0.00393;

// ---------------------------------------------------------------- definition

/// One winding as the user wrote it.
#[derive(Clone, Debug)]
pub struct WdgDef {
    pub name: String,
    /// Pin (terminal) names from the start of the winding to its end: sections + 1 of them.
    pub pins: Vec<String>,
    /// Turns of each section.
    pub turns: Vec<f64>,
    /// Section wound the other way round (its dot is at the section's end).
    pub rev: Vec<bool>,
    /// Dot at the last terminal instead of the first.
    pub flip: bool,
    pub side: Option<char>,
    /// Winding resistance (ohm), whole winding; `None` = from wire or the floor.
    pub r: Option<f64>,
    pub awg: Option<f64>,
    pub dwire: Option<f64>,
    pub mlt: Option<f64>,
    pub par: f64,
    /// Leakage inductance (H), referred to this winding's own turns; `None` = from the coupling `k`.
    pub llk: Option<f64>,
    pub cw: f64,
    pub cint: f64,
}

fn jnum(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) if !s.trim().is_empty() => parse_value(s),
        Value::Bool(b) => Some(*b as u8 as f64),
        _ => None,
    }
}

fn jbool(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
        Value::String(s) => matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"),
        _ => false,
    }
}

/// A numeric winding key: absent (or null) is `None` and keeps the default; present but not a number is an error
/// sentence naming the winding and the key (it must not become a default silently).
fn num_key(o: &serde_json::Map<String, Value>, name: &str, key: &str, ok: impl Fn(f64) -> bool, errs: &mut Vec<String>) -> Option<f64> {
    let v = o.get(key).filter(|v| !v.is_null())?;
    match jnum(v) {
        Some(x) => {
            if !x.is_finite() || !ok(x) {
                errs.push(format!("winding {name}: {key} = {x} is out of range"));
            }
            Some(x)
        }
        None => {
            errs.push(format!("winding {name}: {key} = {v} is not a number"));
            None
        }
    }
}

/// Today's `xfmr` as a definition: a primary and a secondary of 20 turns.
pub fn default_windings() -> Vec<WdgDef> {
    let mk = |name: &str, p1: &str, p2: &str, side: char| WdgDef {
        name: name.into(),
        pins: vec![p1.into(), p2.into()],
        turns: vec![20.0],
        rev: vec![false],
        flip: false,
        side: Some(side),
        r: None,
        awg: None,
        dwire: None,
        mlt: None,
        par: 1.0,
        llk: None,
        cw: 0.0,
        cint: 0.0,
    };
    vec![mk("Pri", "P1", "P2", 'l'), mk("Sec", "S1", "S2", 'r')]
}

/// The windings of a part (`windings`, a list of objects); every problem comes back as a sentence that names the
/// winding and says what to change.
pub fn parse_windings(p: &Part) -> Result<Vec<WdgDef>, Vec<String>> {
    let Some(v) = p.p.get("windings").filter(|v| !v.is_null()) else { return Ok(default_windings()) };
    let Some(arr) = v.as_array() else { return Err(vec!["windings must be a list of winding objects".into()]) };
    if arr.is_empty() {
        return Err(vec!["windings is empty: a transformer needs at least one winding".into()]);
    }
    let mut errs = Vec::new();
    let mut out = Vec::new();
    for (j, w) in arr.iter().enumerate() {
        let Some(o) = w.as_object() else {
            errs.push(format!("winding {} is not an object", j + 1));
            continue;
        };
        let name = o.get("name").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()).map(|s| s.trim().to_string()).unwrap_or_else(|| format!("W{}", j + 1));
        let pins: Vec<String> = o.get("pins").and_then(|x| x.as_array()).map(|a| a.iter().map(|s| s.as_str().unwrap_or("").trim().to_string()).collect()).unwrap_or_default();
        let turns: Vec<f64> = o.get("turns").and_then(|x| x.as_array()).map(|a| a.iter().map(|t| jnum(t).unwrap_or(f64::NAN)).collect()).unwrap_or_default();
        if turns.is_empty() {
            errs.push(format!("winding {name} has no sections: give turns, e.g. [20] (one number per section between taps)"));
            continue;
        }
        if let Some(k) = turns.iter().position(|t| !(t.is_finite() && *t > 0.0)) {
            errs.push(format!("winding {name}: section {} has turns {} but needs a number above 0", k + 1, o["turns"][k]));
        }
        if pins.len() != turns.len() + 1 {
            errs.push(format!("winding {name} has {} sections so it needs {} pins, but lists {}", turns.len(), turns.len() + 1, pins.len()));
        }
        if let Some(k) = pins.iter().position(|s| s.is_empty() || s.chars().any(|c| c.is_whitespace() || c == ':' || c == '/')) {
            errs.push(format!("winding {name}: pin {} has no usable name (no spaces, ':' or '/')", k + 1));
        }
        // rev: one entry per section, absent = every section not reversed. A list of the wrong length or a value that
        // is not a list used to be read as "not reversed" for the sections it did not cover (the winding's polarity is
        // then wrong), so it is refused instead.
        let rev: Vec<bool> = match o.get("rev").filter(|v| !v.is_null()) {
            None => vec![false; turns.len()],
            Some(Value::Array(a)) => {
                if a.len() != turns.len() {
                    errs.push(format!("winding {name}: rev has {} entries but needs {} (one per section)", a.len(), turns.len()));
                }
                (0..turns.len()).map(|k| a.get(k).map(jbool).unwrap_or(false)).collect()
            }
            Some(v) => {
                errs.push(format!("winding {name}: rev = {v} must be a list of true/false, one per section"));
                vec![false; turns.len()]
            }
        };
        // every numeric key is read once: absent keeps the default (named where it is applied), a present value that
        // cannot be read or is out of range is an error sentence (nothing becomes a silent default)
        let r = num_key(o, &name, "r", |x| x >= 0.0, &mut errs);
        let awg = num_key(o, &name, "awg", |x| (-10.0..=60.0).contains(&x), &mut errs);
        let dwire = num_key(o, &name, "dwire", |x| x > 0.0, &mut errs);
        let mlt = num_key(o, &name, "mlt", |x| x > 0.0, &mut errs);
        let par = num_key(o, &name, "par", |x| x >= 1.0, &mut errs).unwrap_or(1.0);
        let llk = num_key(o, &name, "llk", |x| x >= 0.0, &mut errs);
        let cw = num_key(o, &name, "cw", |x| x >= 0.0, &mut errs).unwrap_or(0.0);
        let cint = num_key(o, &name, "cint", |x| x >= 0.0, &mut errs).unwrap_or(0.0);
        out.push(WdgDef {
            name,
            pins,
            turns,
            rev,
            flip: o.get("flip").map(jbool).unwrap_or(false),
            side: o.get("side").and_then(|s| s.as_str()).and_then(|s| s.chars().next()).filter(|c| matches!(c, 'l' | 'r')),
            r,
            awg,
            dwire,
            mlt,
            par,
            llk,
            cw,
            cint,
        });
    }
    // pin names unique over the whole part, case-insensitively (a netlist node and a UI label are by name)
    let mut seen: Vec<String> = Vec::new();
    for w in &out {
        for n in &w.pins {
            let low = n.to_ascii_lowercase();
            if !n.is_empty() && seen.contains(&low) {
                errs.push(format!("the pin name {n} is used twice (winding {}): every pin needs its own name", w.name));
            }
            seen.push(low);
        }
    }
    if errs.is_empty() {
        Ok(out)
    } else {
        Err(errs)
    }
}

/// Pin names of a part in pin order (winding by winding, start to end); numbered when the definition is unusable.
pub fn pin_names(p: &Part) -> Vec<String> {
    match parse_windings(p) {
        Ok(w) => w.iter().flat_map(|w| w.pins.iter().cloned()).collect(),
        Err(_) => (1..=p.pins.len()).map(|i| i.to_string()).collect(),
    }
}

/// Diameter (m) of a round wire of American wire gauge `awg`.
pub fn awg_diameter(awg: f64) -> f64 {
    0.127e-3 * 92f64.cr_powf((36.0 - awg) / 39.0)
}

/// Resistance (ohm) of `turns` turns of mean length `mlt` (m) of round copper wire of diameter `d` (m) (`par` strands
/// in parallel) at `temp` degC.
pub fn wire_resistance(d: f64, turns: f64, mlt: f64, par: f64, temp: f64) -> f64 {
    let rho = RHO_CU * (1.0 + ALPHA_CU * (temp - 20.0));
    rho * turns * mlt / (PI * d * d / 4.0 * par.max(1.0))
}

// --------------------------------------------------------------------- model

#[derive(Clone, Debug)]
pub struct Sec {
    pub a: usize,
    pub b: usize,
    /// s * n / N_ref.
    pub ratio: f64,
    pub r: f64,
    pub l: f64,
    /// Skin / proximity effect: a resistance `rs` in parallel with an inductance `ls`, in series with `r`. It is shorted at
    /// low frequency and adds `rs` above the corner `rs / (2 pi ls)`, so the AC resistance rises from `r` to `r + rs`. 0 = none.
    pub rs: f64,
    pub ls: f64,
}

#[derive(Clone, Debug)]
pub struct WModel {
    pub name: String,
    pub first_pin: usize,
    pub npins: usize,
    pub turns: f64,
    /// N_j / N_ref.
    pub n_ratio: f64,
    /// Whole winding resistance (ohm), floor applied.
    pub r: f64,
    /// Leakage inductance referred to this winding (H).
    pub llk: f64,
    /// Magnetising inductance seen from this winding (H) = Lm (N_j/N_ref)^2.
    pub lm: f64,
    pub cw: f64,
    pub cint: f64,
}

#[derive(Clone, Debug)]
pub struct Model {
    pub secs: Vec<Sec>,
    pub w: Vec<WModel>,
    pub npins: usize,
    pub n_ref: f64,
    /// Small-signal magnetising inductance referred to winding 1 (H).
    pub lm: f64,
    /// Incremental inductance when saturated (H, winding 1); 0 = no saturation.
    pub l_sat: f64,
    /// Core flux linkage limit N_ref * Bsat * Ae (Wb turn); 0 = linear core.
    pub lam_c: f64,
    /// Current scale of the knee, lam_c / (Lm - L_sat) (A) = Bsat Ae N / L.
    pub i0: f64,
    pub knee: f64,
    /// Core-loss conductance across winding 1 (S).
    pub g_core: f64,
    pub caps: Vec<(usize, usize, f64)>,
    pub ae: f64,
    pub bsat: f64,
    /// Eddy-current loss branch across winding 1: `re` in series with `le` (ohm, H), 0 = none. Its loss conductance
    /// `1/re / (1 + (f/fe)^2)` falls above the corner `fe = re / (2 pi le)`, so with `Rc` it makes the core loss follow
    /// the frequency (`P ~ f^2` below the corner, flat in `B^2` above it).
    pub re: f64,
    pub le: f64,
}

fn pnum(p: &Part, key: &str, d: f64) -> f64 {
    p.num(key, d)
}

/// Magnetising inductance of winding 1 from the core (H): `N^2 / (R_fe + R_gap)`; reluctances in 1/H.
/// `R_fe = le / (mu0 mur Ae)`, `R_gap = lg / (mu0 Ae fringe)`.
pub fn reluctance(ae: f64, le: f64, mur: f64, lg: f64, fringe: f64) -> f64 {
    le / (MU0 * mur * ae) + lg / (MU0 * ae * fringe.max(1e-3))
}

/// Parallel core-loss resistance across the reference winding (ohm) that burns `pv` W/m^3 in the core volume
/// `Ae le` when a sine of frequency `f` (Hz) drives it to the peak flux density `b` (T): `V = 2 pi f N Ae b / sqrt 2`,
/// `Rc = V^2 / (pv Ae le)`.
pub fn core_loss_resistance(n_ref: f64, ae: f64, le: f64, pv: f64, f: f64, b: f64) -> f64 {
    let vrms = 2.0 * PI * f * n_ref * ae * b / 2f64.sqrt();
    vrms * vrms / (pv * ae * le)
}

impl Model {
    pub fn from_part(p: &Part) -> Result<Model, Vec<String>> {
        let defs = parse_windings(p)?;
        let mut errs = Vec::new();
        let n_ref: f64 = defs[0].turns.iter().sum();
        let core = p.str("core").map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default();
        let k = pnum(p, "k", 0.999);
        let lp = pnum(p, "lp", 1e-3);
        let (ae, le, mur, lg, fringe) = (pnum(p, "ae", 0.0), pnum(p, "le", 0.0), pnum(p, "mur", 0.0), pnum(p, "lg", 0.0), pnum(p, "fringe", 1.0));
        let llk1 = defs[0].llk;
        let lm = match core.as_str() {
            "al" => {
                let al = pnum(p, "al", 0.0);
                if !(al > 0.0) {
                    errs.push("core = al needs the inductance factor al (H per turn squared, e.g. 1u for 1000 nH)".to_string());
                }
                al * n_ref * n_ref
            }
            "geom" => {
                if !(ae > 0.0 && le > 0.0 && mur > 0.0) {
                    errs.push("core = geom needs ae (m^2), le (m) and mur".to_string());
                }
                n_ref * n_ref / reluctance(ae.max(1e-30), le.max(1e-30), mur.max(1e-30), lg, fringe)
            }
            _ => match llk1 {
                Some(l) => lp - l,
                None => k * lp,
            },
        };
        if !(lm.is_finite() && lm > 0.0) {
            errs.push(format!("the magnetising inductance of winding {} comes out as {lm:e} H: the leakage must be below Lp", defs[0].name));
        }
        if !errs.is_empty() {
            return Err(errs);
        }
        let temp = pnum(p, "temp", 20.0);
        // frequency-dependent loss: skin / proximity (rsk, fsk) and eddy currents in the core (rce, fce)
        let (rsk, fsk) = (pnum(p, "rsk", 0.0), pnum(p, "fsk", 0.0));
        if rsk > 0.0 && !(fsk > 0.0) {
            errs.push("rsk (the rise of the winding resistance at high frequency) needs fsk, the frequency (Hz) where it sets in".to_string());
        }
        let (rce, fce) = (pnum(p, "rce", 0.0), pnum(p, "fce", 0.0));
        if rce > 0.0 && !(fce > 0.0) {
            errs.push("rce (the eddy-current loss resistance) needs fce, the frequency (Hz) above which that loss stops growing".to_string());
        }
        if !errs.is_empty() {
            return Err(errs);
        }
        let mut secs = Vec::new();
        let mut w = Vec::new();
        let mut first = 0usize;
        for d in &defs {
            let nj: f64 = d.turns.iter().sum();
            let lm_j = lm * (nj / n_ref) * (nj / n_ref);
            let llk = d.llk.unwrap_or(lm_j * (1.0 - k) / k);
            let r_wire = match (d.r, d.awg.map(awg_diameter).or(d.dwire.map(|x| x * 1e-3)), d.mlt) {
                (Some(r), _, _) => r,
                (None, Some(dia), Some(mlt)) => wire_resistance(dia, nj, mlt, d.par, temp),
                _ => 0.0,
            };
            let r = r_wire.max(R_MIN);
            for (i, &n) in d.turns.iter().enumerate() {
                let s = if d.flip { -1.0 } else { 1.0 } * if d.rev[i] { -1.0 } else { 1.0 };
                let rk = r * n / nj;
                let rs = rk * rsk;
                let ls = if rs > 0.0 { rs / (2.0 * PI * fsk) } else { 0.0 };
                secs.push(Sec { a: first + i, b: first + i + 1, ratio: s * n / n_ref, r: rk, l: llk * n / nj, rs, ls });
            }
            w.push(WModel { name: d.name.clone(), first_pin: first, npins: d.pins.len(), turns: nj, n_ratio: nj / n_ref, r, llk, lm: lm_j, cw: d.cw, cint: d.cint });
            first += d.pins.len();
        }
        // saturation: the flux of the core cannot pass Bsat Ae
        let bsat = pnum(p, "bsat", 0.0);
        let sat_on = pnum(p, "sat", 1.0) != 0.0 && bsat > 0.0 && ae > 0.0;
        let (mut lam_c, mut l_sat, mut i0) = (0.0, 0.0, 0.0);
        if sat_on {
            lam_c = n_ref * bsat * ae;
            let frac = pnum(p, "lsat", 0.02).clamp(1e-4, 0.9);
            l_sat = frac * lm;
            i0 = lam_c / (lm - l_sat);
        }
        let knee = pnum(p, "knee", 4.0).clamp(1.0, 40.0);
        let rc = if p.has("rc") {
            pnum(p, "rc", 0.0)
        } else if p.has("pv") && ae > 0.0 && le > 0.0 && p.has("pv_f") && p.has("pv_b") {
            core_loss_resistance(n_ref, ae, le, pnum(p, "pv", 0.0), pnum(p, "pv_f", 0.0), pnum(p, "pv_b", 0.0))
        } else {
            0.0
        };
        let g_core = if rc > 0.0 && rc.is_finite() { 1.0 / rc } else { 0.0 };
        // capacitances: across each winding; to winding 1 split over its two ends
        let mut caps = Vec::new();
        for (j, wm) in w.iter().enumerate() {
            let (f, l) = (wm.first_pin, wm.first_pin + wm.npins - 1);
            if wm.cw > 0.0 {
                caps.push((f, l, wm.cw));
            }
            if j > 0 && wm.cint > 0.0 {
                caps.push((f, w[0].first_pin, wm.cint / 2.0));
                caps.push((l, w[0].first_pin + w[0].npins - 1, wm.cint / 2.0));
            }
        }
        let (re, le) = if rce > 0.0 { (rce, rce / (2.0 * PI * fce)) } else { (0.0, 0.0) };
        Ok(Model { secs, npins: first, n_ref, lm, l_sat, lam_c, i0, knee, g_core, caps, ae, bsat, w, re, le })
    }

    /// Flux linkage of winding 1 (Wb turn) and the incremental inductance (H) at the magnetising current `im`:
    /// `lambda = L_sat im + lam_c * x / (1 + |x|^n)^(1/n)`, `x = im / i0`. A linear core is `Lm im`.
    pub fn lambda(&self, im: f64) -> (f64, f64) {
        if self.lam_c == 0.0 {
            return (self.lm * im, self.lm);
        }
        let x = im / self.i0;
        let n = self.knee;
        let q = 1.0 + x.abs().cr_powf(n);
        // q^(1/n) and q^(-(n+1)/n) with one logarithm of q: the same bits as two `cr_powf` calls
        let (q_1n, dh) = crate::math::powf2(q, 1.0 / n, -(n + 1.0) / n);
        let h = x / q_1n;
        (self.l_sat * im + self.lam_c * h, self.l_sat + (self.lm - self.l_sat) * dh)
    }

    /// Magnetising current (A, winding 1) at which the core has reached the flux linkage `lam` (inverse of [`lambda`]),
    /// by bisection; used by readouts and tests.
    pub fn current_at_flux(&self, lam: f64) -> f64 {
        let (mut lo, mut hi) = (0.0f64, 1.0f64);
        let s = lam.signum();
        let t = lam.abs();
        while self.lambda(hi).0 < t && hi < 1e12 {
            hi *= 2.0;
        }
        for _ in 0..200 {
            let mid = 0.5 * (lo + hi);
            if self.lambda(mid).0 < t {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        s * 0.5 * (lo + hi)
    }

    /// Does the pin/section/capacitor structure match, so that `other`'s numbers can replace this model's in place?
    pub fn same_structure(&self, o: &Model) -> bool {
        self.secs.len() == o.secs.len()
            && self.secs.iter().zip(&o.secs).all(|(a, b)| a.a == b.a && a.b == b.b && (a.l > 0.0) == (b.l > 0.0))
            && self.caps.len() == o.caps.len()
            && self.caps.iter().zip(&o.caps).all(|(a, b)| a.0 == b.0 && a.1 == b.1)
            && (self.g_core > 0.0) == (o.g_core > 0.0)
            && (self.re > 0.0) == (o.re > 0.0)
            && self.secs.iter().zip(&o.secs).all(|(a, b)| (a.rs > 0.0) == (b.rs > 0.0))
    }
}

// ----------------------------------------------------------- checks / specs

pub fn specs() -> Vec<crate::params::Spec> {
    use crate::params::Spec;
    let gt0 = |key: &'static str| Spec { key, min: 0.0, max: f64::INFINITY, open_min: true };
    let ge0 = |key: &'static str| Spec { key, min: 0.0, max: f64::INFINITY, open_min: false };
    let any = |key: &'static str| Spec { key, min: f64::NEG_INFINITY, max: f64::INFINITY, open_min: false };
    let range = |key: &'static str, min: f64, max: f64, open_min: bool| Spec { key, min, max, open_min };
    vec![
        gt0("lp"),
        range("k", 0.0, 1.0, true),
        gt0("al"),
        gt0("ae"),
        gt0("le"),
        range("mur", 1.0, 1e7, false),
        ge0("lg"),
        gt0("fringe"),
        ge0("bsat"),
        // sat: the saturation switch (0 = linear core, any other number = saturating). It is read through Part::num,
        // so it must be in the specs or a text value would silently read as "on".
        any("sat"),
        range("lsat", 1e-4, 0.9, false),
        range("knee", 1.0, 40.0, false),
        gt0("rc"),
        gt0("pv"),
        gt0("pv_f"),
        gt0("pv_b"),
        ge0("rsk"),
        gt0("fsk"),
        gt0("rce"),
        gt0("fce"),
        range("temp", -273.0, 1000.0, false),
    ]
}

/// Problems with the windings and the core choice as diagnostics.
pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let at = p.pins.first().copied();
    let mk = |msg: String, fix: &str| Diag::error(codes::E_PARAM, format!("{} {}.", p.id, msg), fix.to_string()).with_parts([p.id.clone()]).with_at(at);
    if let Some(c) = p.str("core") {
        if !matches!(c.trim().to_ascii_lowercase().as_str(), "" | "lp" | "al" | "geom") {
            out.push(mk(format!("parameter core = {c} is unknown. Allowed values: lp, al, geom"), &format!("Set {} core to lp (enter Lp), al (inductance factor) or geom (core geometry and gap).", p.id)));
        }
    }
    match Model::from_part(p) {
        Ok(_) => {}
        Err(errs) => {
            for e in errs {
                out.push(mk(e, &format!("Fix the windings or the core settings of {} in the inspector.", p.id)));
            }
        }
    }
}

// -------------------------------------------------------------------- device

pub struct XfmrWdg {
    m: Model,
    nets: Vec<usize>,
    vm: usize,
    im: usize,
    br: Vec<usize>,
    /// per section: (a,br) (b,br) (br,a) (br,b) (br,br) (br,vm) (im,br)
    h: Vec<[usize; 7]>,
    st_sec: Vec<usize>,
    h_core: [usize; 4],
    st_core: usize,
    caps: Vec<Cap2>,
    /// per section with a skin branch: its current unknown, flux state and matrix entries (br,iL) (iL,br) (iL,iL); usize::MAX = none
    sk_br: Vec<usize>,
    sk_st: Vec<usize>,
    sk_h: Vec<[usize; 3]>,
    /// eddy branch: current unknown, flux state, entries (im,ie) (ie,vm) (ie,ie)
    ed_br: usize,
    ed_st: usize,
    ed_h: [usize; 3],
    /// flux linkage and integration coefficient of the last load: `converged` checks that the state it stored is the
    /// flux of the solution (a steep knee turns a tolerance-sized error in `im` into a visible error in the flux)
    last_lam: f64,
    last_ag0: f64,
}

impl XfmrWdg {
    pub fn new(p: &Part) -> Result<XfmrWdg, Diag> {
        let m = Model::from_part(p).map_err(|e| {
            Diag::error(codes::E_PARAM, format!("{} {}.", p.id, e.join(", ")), format!("Fix the windings or the core settings of {}.", p.id)).with_parts([p.id.clone()]).with_at(p.pins.first().copied())
        })?;
        if m.npins != p.nets.len() {
            return Err(Diag::error(
                codes::E_MODEL,
                format!("{} has {} pins but its windings define {}.", p.id, p.nets.len(), m.npins),
                format!("Change the windings of {} back, or re-place it from the library.", p.id),
            )
            .with_parts([p.id.clone()])
            .with_at(p.pins.first().copied()));
        }
        Ok(XfmrWdg { m, nets: p.nets.clone(), vm: 0, im: 0, br: vec![], h: vec![], st_sec: vec![], h_core: [0; 4], st_core: 0, caps: vec![], sk_br: vec![], sk_st: vec![], sk_h: vec![], ed_br: usize::MAX, ed_st: 0, ed_h: [0; 3], last_lam: 0.0, last_ag0: 0.0 })
    }
}

impl Device for XfmrWdg {
    fn setup(&mut self, s: &mut Setup) {
        self.vm = s.internal("magnetising voltage");
        self.im = s.branch("magnetising");
        let (vm, im) = (self.vm, self.im);
        self.h_core = [s.entry(vm, vm), s.entry(vm, im), s.entry(im, vm), s.entry(im, im)];
        self.st_core = s.state_flux();
        for k in 0..self.m.secs.len() {
            let br = s.branch("section");
            let (a, b) = (self.nets[self.m.secs[k].a], self.nets[self.m.secs[k].b]);
            self.br.push(br);
            self.h.push([s.entry(a, br), s.entry(b, br), s.entry(br, a), s.entry(br, b), s.entry(br, br), s.entry(br, vm), s.entry(im, br)]);
            if self.m.secs[k].l > 0.0 {
                self.st_sec.push(s.state_flux());
            } else {
                self.st_sec.push(usize::MAX);
            }
            if self.m.secs[k].rs > 0.0 {
                let ib = s.branch("skin effect");
                self.sk_br.push(ib);
                self.sk_st.push(s.state_flux());
                self.sk_h.push([s.entry(br, ib), s.entry(ib, br), s.entry(ib, ib)]);
            } else {
                self.sk_br.push(usize::MAX);
                self.sk_st.push(usize::MAX);
                self.sk_h.push([0; 3]);
            }
        }
        if self.m.re > 0.0 {
            self.ed_br = s.branch("eddy-current loss");
            self.ed_st = s.state_flux();
            self.ed_h = [s.entry(im, self.ed_br), s.entry(self.ed_br, vm), s.entry(self.ed_br, self.ed_br)];
        }
        for &(a, b, _) in &self.m.caps {
            self.caps.push(Cap2::new(s, self.nets[a], self.nets[b]));
        }
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        for (k, sec) in self.m.secs.iter().enumerate() {
            let h = &self.h[k];
            let br = self.br[k];
            cx.m[h[0]] += 1.0;
            cx.m[h[1]] -= 1.0;
            cx.m[h[2]] += 1.0;
            cx.m[h[3]] -= 1.0;
            cx.m[h[5]] -= sec.ratio;
            cx.m[h[6]] -= sec.ratio;
            if self.st_sec[k] != usize::MAX {
                let i = cx.x[br];
                let (c, ag0) = cx.integrate(self.st_sec[k], sec.l * i);
                cx.m[h[4]] -= sec.r + ag0 * sec.l;
                cx.rhs[br] += c - ag0 * sec.l * i;
            } else {
                cx.m[h[4]] -= sec.r;
            }
            if self.sk_br[k] != usize::MAX {
                // (rs || ls) in series: v = rs (i - iL), ls diL/dt = v
                let (ib, hs) = (self.sk_br[k], &self.sk_h[k]);
                let il = cx.x[ib];
                cx.m[h[4]] -= sec.rs;
                cx.m[hs[0]] += sec.rs;
                cx.m[hs[1]] += sec.rs;
                let (c, ag0) = cx.integrate(self.sk_st[k], sec.ls * il);
                cx.m[hs[2]] -= sec.rs + ag0 * sec.ls;
                cx.rhs[ib] += c - ag0 * sec.ls * il;
            }
        }
        if self.ed_br != usize::MAX {
            // vm = re ie + le die/dt; the loss current joins the ampere-turn balance
            let ie = cx.x[self.ed_br];
            cx.m[self.ed_h[0]] += 1.0;
            cx.m[self.ed_h[1]] += 1.0;
            let (c, ag0) = cx.integrate(self.ed_st, self.m.le * ie);
            cx.m[self.ed_h[2]] -= self.m.re + ag0 * self.m.le;
            cx.rhs[self.ed_br] += c - ag0 * self.m.le * ie;
        }
        let hc = &self.h_core;
        cx.m[hc[3]] += 1.0;
        cx.m[hc[2]] += self.m.g_core;
        cx.m[hc[0]] += 1.0;
        let im = cx.x[self.im];
        let (lam, dl) = self.m.lambda(im);
        let (c, ag0) = cx.integrate(self.st_core, lam);
        self.last_lam = lam;
        self.last_ag0 = ag0;
        cx.m[hc[1]] -= ag0 * dl;
        cx.rhs[self.vm] += c - ag0 * dl * im;
        for (cap, &(_, _, c)) in self.caps.iter().zip(&self.m.caps) {
            cap.load(cx, c);
        }
    }

    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        for o in out.iter_mut() {
            *o = 0.0;
        }
        for (k, sec) in self.m.secs.iter().enumerate() {
            let i = x[self.br[k]];
            out[sec.a] += i;
            out[sec.b] -= i;
        }
        for (cap, &(a, b, _)) in self.caps.iter().zip(&self.m.caps) {
            let i = cap.current(st);
            out[a] += i;
            out[b] -= i;
        }
    }

    fn converged(&self, x: &[f64]) -> bool {
        if self.last_ag0 == 0.0 || self.m.lam_c == 0.0 {
            return true;
        }
        // the voltage the flux error amounts to over this step must stay below a tenth of the engine's tolerance, or the round-off
        // of the flux itself (at a step of 1e-15 s the integration coefficient is 2e15 and the last digit of lambda is volts)
        let lam = self.m.lambda(x[self.im]).0;
        let dv = (lam - self.last_lam).abs() * self.last_ag0;
        let floor = 64.0 * f64::EPSILON * lam.abs().max(self.last_lam.abs()) * self.last_ag0;
        dv <= 1e-7 + 1e-4 * x[self.vm].abs() + floor
    }

    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let Ok(m) = Model::from_part(p) else { return Ok(false) };
        if !self.m.same_structure(&m) || m.npins != self.nets.len() {
            return Ok(false);
        }
        self.m = m;
        Ok(true)
    }

    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let im = x[self.im];
        let vm = x[self.vm];
        let (_, dl) = self.m.lambda(im);
        // core flux linkage without the air-core part -> flux density
        let lam_core = self.m.lambda(im).0 - self.m.l_sat * im;
        let b = if self.m.lam_c > 0.0 && self.m.ae > 0.0 { lam_core / (self.m.n_ref * self.m.ae) } else { 0.0 };
        let phi = self.m.lambda(im).0 / self.m.n_ref;
        out.push(("Im", im));
        out.push(("Vm", vm));
        out.push(("Flux", phi));
        out.push(("B", b));
        out.push(("Lm", dl));
        out.push(("Satur", if self.m.lam_c > 0.0 { 1.0 - ((dl - self.m.l_sat) / (self.m.lm - self.m.l_sat)).clamp(0.0, 1.0) } else { 0.0 }));
        let ie = if self.ed_br != usize::MAX { x[self.ed_br] } else { 0.0 };
        out.push(("Pcore", self.m.g_core * vm * vm + self.m.re * ie * ie));
    }
}

/// Which DC groups a part has: the pins of each winding are joined (the windings carry at least `R_MIN`).
pub fn dc_groups(p: &Part) -> Vec<Vec<usize>> {
    match parse_windings(p) {
        Ok(w) => {
            let mut first = 0;
            let mut g = Vec::new();
            for d in &w {
                g.push((first..first + d.pins.len()).collect());
                first += d.pins.len();
            }
            g
        }
        Err(_) => vec![(0..p.pins.len()).collect()],
    }
}

// -------------------------------------------------------------- SPICE export

fn spice_num(x: f64) -> String {
    if x == 0.0 {
        "0".into()
    } else {
        format!("{x:e}")
    }
}

/// The part as ngspice cards. Same structure as the engine's: per section a 0 V sense source, the resistance, the
/// leakage inductance and a VCVS `ratio * V(M)` (M carries the volts across winding 1); a CCCS per section feeds
/// `ratio * i` into M; the core hangs on M as a gyrator (the magnetising current `im` is the voltage of node J, a
/// capacitor with `q = lambda(v)` draws `d lambda / dt`, a CCVS puts that back on M), so the saturating flux
/// linkage is a charge function ngspice integrates. `base` is the part id as the deck names it; `node(k)` the net
/// of pin `k`.
pub fn spice_lines(p: &Part, base: &str, node: &dyn Fn(usize) -> String, out: &mut String) {
    let m = match Model::from_part(p) {
        Ok(m) => m,
        Err(e) => {
            out.push_str(&format!("* {} (xfmr_wdg): {}\n", base, e.join("; ").replace('\n', " ")));
            return;
        }
    };
    let b = base;
    let mnode = format!("{b}_m");
    for (k, s) in m.secs.iter().enumerate() {
        let (na, nb) = (node(s.a), node(s.b));
        let x1 = format!("{b}_s{k}a");
        let x2 = format!("{b}_s{k}b");
        // skin effect: (rs || ls) in series after the resistance
        let x2s = if s.rs > 0.0 { format!("{b}_s{k}s") } else { x2.clone() };
        let x3 = if s.l > 0.0 { format!("{b}_s{k}c") } else { x2s.clone() };
        out.push_str(&format!("V{b}_S{k} {na} {x1} 0\n"));
        out.push_str(&format!("R{b}_R{k} {x1} {x2} {}\n", spice_num(s.r)));
        if s.rs > 0.0 {
            out.push_str(&format!("R{b}_RS{k} {x2} {x2s} {}\n", spice_num(s.rs)));
            out.push_str(&format!("L{b}_LS{k} {x2} {x2s} {}\n", spice_num(s.ls)));
        }
        if s.l > 0.0 {
            out.push_str(&format!("L{b}_L{k} {x2s} {x3} {}\n", spice_num(s.l)));
        }
        out.push_str(&format!("E{b}_E{k} {x3} {nb} {mnode} 0 {}\n", spice_num(s.ratio)));
        out.push_str(&format!("F{b}_F{k} 0 {mnode} V{b}_S{k} {}\n", spice_num(s.ratio)));
    }
    if m.g_core > 0.0 {
        out.push_str(&format!("R{b}_RC {mnode} 0 {}\n", spice_num(1.0 / m.g_core)));
    }
    if m.re > 0.0 {
        let e = format!("{b}_e");
        out.push_str(&format!("R{b}_RE {mnode} {e} {}\n", spice_num(m.re)));
        out.push_str(&format!("L{b}_LE {e} 0 {}\n", spice_num(m.le)));
    }
    let (mx, j, jx) = (format!("{b}_mx"), format!("{b}_j"), format!("{b}_jx"));
    out.push_str(&format!("V{b}_MS {mnode} {mx} 0\n"));
    out.push_str(&format!("H{b}_M {mx} 0 V{b}_CS 1\n"));
    out.push_str(&format!("H{b}_J {j} 0 V{b}_MS 1\n"));
    out.push_str(&format!("V{b}_CS {j} {jx} 0\n"));
    if m.lam_c == 0.0 {
        out.push_str(&format!("C{b}_M {jx} 0 {}\n", spice_num(m.lm)));
    } else {
        let v = format!("(v({jx})/{})", spice_num(m.i0));
        out.push_str(&format!(
            "C{b}_M {jx} 0 q={{{ls}*v({jx})+{lc}*{v}/pow(1+pow({v}*{v},{hn}),{inv})}}\n",
            ls = spice_num(m.l_sat),
            lc = spice_num(m.lam_c),
            hn = spice_num(m.knee / 2.0),
            inv = spice_num(1.0 / m.knee)
        ));
    }
    for (c, &(a, bb, val)) in m.caps.iter().enumerate() {
        out.push_str(&format!("C{b}_C{c} {} {} {}\n", node(a), node(bb), spice_num(val)));
    }
}

/// First pin of every winding with the index of the section it starts: the pins whose current into the part is one
/// section's current (the sense source `V<id>_S<k>` of the export). `(pin name, pin index, section index)`.
pub fn winding_start_sections(p: &Part) -> Vec<(String, usize, usize)> {
    let Ok(w) = parse_windings(p) else { return vec![] };
    let (mut pin, mut sec) = (0usize, 0usize);
    let mut out = Vec::new();
    for d in &w {
        out.push((d.pins[0].clone(), pin, sec));
        pin += d.pins.len();
        sec += d.turns.len();
    }
    out
}
