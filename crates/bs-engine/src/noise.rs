//! Small-signal noise analysis (ngspice `.noise`): the output noise density at a node, the input-referred noise for a
//! source and every part's share, over a frequency sweep, with the noise integrated over the sweep (rms).
//!
//! At the operating point each device lists its noise generators ([`NoiseSrc`], `Device::noise`): resistor thermal
//! noise 4kT/R, junction shot noise 2qI, flicker noise KF·|I|^AF/f, MOSFET / JFET channel noise 4kT·(2/3)gm, the same
//! generators and constants ngspice uses (src/spicelib/devices/*/\*noi.c, NevalSrc). One adjoint solve per frequency
//! ((G + jωC)ᵀ y = e_out) gives the transfer from every generator to the output at once: |y[a] - y[b]|². The
//! integration over the sweep follows ngspice noisean.c Nintegrate (a power law between two points, per generator),
//! so the totals compare one to one with ngspice's onoise_total / inoise_total.

use crate::math::CrMath as _;
use crate::analysis::SimOptions;
use crate::circuit::{Circuit, Part};
use crate::diag::{codes, Diag};
use crate::matrix::{Lu, Pattern};
use crate::num::C64;
use serde::{Deserialize, Serialize};

/// ngspice const.h values (CONSTboltz, CHARGE) and the default circuit temperature (27 °C).
pub const K_BOLTZ: f64 = 1.38064852e-23;
pub const Q_E: f64 = 1.6021766208e-19;
pub const T_NOM: f64 = 300.15;
/// ngspice N_MINLOG: the smallest current a flicker term takes the power of.
const N_MINLOG: f64 = 1e-38;

/// One noise generator of a device at the operating point: a unit injection into the right-hand side, +1 at unknown
/// `a` and -1 at unknown `b` (0 = ground), with the one-sided density `white + flicker / f^fexp`. A generator between
/// two nodes is a current (A²/Hz); one on a branch row (`b` = 0) is a series voltage (V²/Hz).
#[derive(Clone, Debug, PartialEq)]
pub struct NoiseSrc {
    /// What it is, as ngspice names it: "thermal", "rb", "ic", "ib", "id", "shot", "flicker" ...
    pub name: &'static str,
    pub a: usize,
    pub b: usize,
    pub white: f64,
    pub flicker: f64,
    pub fexp: f64,
}

thread_local! {
    /// The temperature (K) of the resistive part whose generators are being collected (`noise`): its own `temp`, else
    /// the circuit temperature (temperature.rs). Its generators made at the default 27 degC take it instead.
    static PART_K: std::cell::Cell<Option<f64>> = const { std::cell::Cell::new(None) };
}

/// Part types whose thermal noise is that of a plain resistance at the part's temperature (ngspice: `R` elements at
/// the instance or circuit temperature). The semiconductors take their own device temperature; the datasheet noise of
/// op-amps, references and regulators does not follow the circuit temperature.
fn resistive(kind: &str) -> bool {
    matches!(kind, "res" | "pot" | "cap" | "ind" | "wireseg" | "xfmr" | "xfmr_wdg" | "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "battery")
}

/// `temp` as given, or the resistive part's own temperature when it is the default 27 degC (see `PART_K`).
fn at_part(temp: f64) -> f64 {
    if temp == T_NOM {
        PART_K.with(|k| k.get()).unwrap_or(temp)
    } else {
        temp
    }
}

impl NoiseSrc {
    /// Thermal noise of a conductance `g` (S) at `temp` (K): 4kTg.
    pub fn thermal(name: &'static str, a: usize, b: usize, g: f64, temp: f64) -> NoiseSrc {
        NoiseSrc { name, a, b, white: 4.0 * K_BOLTZ * at_part(temp) * g.abs(), flicker: 0.0, fexp: 1.0 }
    }
    /// Series voltage noise of a resistance `r` on a branch row: 4kTR (V²/Hz).
    pub fn thermal_v(name: &'static str, branch: usize, r: f64, temp: f64) -> NoiseSrc {
        NoiseSrc { name, a: branch, b: 0, white: 4.0 * K_BOLTZ * at_part(temp) * r.abs(), flicker: 0.0, fexp: 1.0 }
    }
    /// Shot noise of a current `i` (A): 2q|i|.
    pub fn shot(name: &'static str, a: usize, b: usize, i: f64) -> NoiseSrc {
        NoiseSrc { name, a, b, white: 2.0 * Q_E * i.abs(), flicker: 0.0, fexp: 1.0 }
    }
    /// Flicker noise KF·|i|^AF / f (ngspice: exp(AF·ln(max(|i|, 1e-38)))).
    pub fn flicker(name: &'static str, a: usize, b: usize, kf: f64, af: f64, i: f64) -> NoiseSrc {
        NoiseSrc { name, a, b, white: 0.0, flicker: flicker_coef(kf, af, i), fexp: 1.0 }
    }
    /// Density at `f` Hz.
    #[inline]
    pub fn density(&self, f: f64) -> f64 {
        self.white + if self.flicker != 0.0 { self.flicker / f.cr_powf(self.fexp) } else { 0.0 }
    }
}

/// KF · |i|^AF (0 when KF is 0).
pub fn flicker_coef(kf: f64, af: f64, i: f64) -> f64 {
    if kf == 0.0 {
        0.0
    } else {
        kf * (af * i.abs().max(N_MINLOG).cr_ln()).cr_exp()
    }
}

/// The flicker-noise parameters of a part: (KF, AF), ngspice defaults 0 and 1.
pub fn kf_af(p: &Part) -> (f64, f64) {
    let get = |k: &str, d: f64| {
        let v = p.num(k, f64::NAN);
        if v.is_finite() {
            v
        } else {
            let up = p.num(&k.to_ascii_uppercase(), d);
            if up.is_finite() {
                up
            } else {
                d
            }
        }
    };
    (get("kf", 0.0), get("af", 1.0))
}

/// MOSFET (level 1/2/3) noise parameters [KF, AF, NLEV, GDSNOI], ngspice-47 defaults [0, 1, 2, 1].
pub fn mos_noise_params(p: &Part) -> [f64; 4] {
    let (kf, af) = kf_af(p);
    let g = |k: &str, d: f64| {
        let v = p.num(k, f64::NAN);
        if v.is_finite() {
            v
        } else {
            p.num(&k.to_ascii_uppercase(), d)
        }
    };
    [kf, af, g("nlev", 2.0).round(), g("gdsnoi", 1.0)]
}

/// One generator's share of the output noise.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct NoiseGen {
    /// "thermal", "rb", "ic", "ib", "flicker" ...
    pub name: String,
    /// Output noise density from this generator, V/√Hz, per frequency.
    pub density: Vec<f64>,
    /// Integrated over the sweep, V rms at the output.
    pub total: f64,
}

/// One part's share of the output noise (the sum of its generators).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct NoiseContrib {
    pub part: String,
    #[serde(rename = "type")]
    pub kind: String,
    /// Output noise density from this part, V/√Hz, per frequency.
    pub density: Vec<f64>,
    /// Integrated over the sweep, V rms at the output.
    pub total: f64,
    /// Integrated input-referred share, rms in the input unit.
    pub total_in: f64,
    pub sources: Vec<NoiseGen>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct NoiseResult {
    pub f: Vec<f64>,
    /// "V(OUT)" or "V(OUT,REF)".
    pub output: String,
    /// The input source id.
    pub source: String,
    /// "V" for a voltage source (input noise in V/√Hz), "A" for a current source (A/√Hz).
    pub input_unit: String,
    /// Output noise density, V/√Hz.
    pub onoise: Vec<f64>,
    /// Input-referred noise density (onoise / |gain|), V/√Hz or A/√Hz.
    pub inoise: Vec<f64>,
    /// |V(out) / source| per frequency.
    pub gain: Vec<f64>,
    /// Output noise integrated over the sweep, V rms (ngspice onoise_total).
    pub onoise_total: f64,
    /// Input-referred noise integrated over the sweep, rms (ngspice inoise_total).
    pub inoise_total: f64,
    /// Every part with noise, largest integrated share first.
    pub contribs: Vec<NoiseContrib>,
    /// Parts whose model has no noise generators although they are not ideal (behavioural blocks).
    #[serde(default)]
    pub noiseless: Vec<String>,
    #[serde(default)]
    pub diags: Vec<Diag>,
}

/// Most frequency points one noise analysis may produce.
pub const MAX_NOISE_POINTS: usize = 20_000;

/// The net index of an output name: `OUT`, `V(OUT)` (case-insensitive), `0` / `gnd` for ground.
pub fn net_index(c: &Circuit, name: &str) -> Option<usize> {
    let s = name.trim();
    let s = s.strip_prefix("V(").or_else(|| s.strip_prefix("v(")).and_then(|x| x.strip_suffix(')')).unwrap_or(s).trim();
    if s == "0" || s.eq_ignore_ascii_case("gnd") {
        return Some(0);
    }
    c.nets.iter().position(|n| n.name == s).or_else(|| c.nets.iter().position(|n| n.name.eq_ignore_ascii_case(s)))
}

/// `split_output` for a circuit: a name that is itself a net of the circuit is that net, comma and all (the auto-named
/// nets `N@8,0` hold a comma, which read as "net N@8 against net 0").
pub fn split_output_in(c: &Circuit, spec: &str) -> (String, Option<String>) {
    let s = spec.trim();
    let inner = s.strip_prefix("V(").or_else(|| s.strip_prefix("v(")).and_then(|x| x.strip_suffix(')')).unwrap_or(s).trim();
    if inner.contains(',') && net_index(c, inner).is_some() {
        return (inner.to_string(), None);
    }
    split_output(spec)
}

/// "V(OUT)" or "V(OUT, REF)" into (out, ref): a comma inside V( ) names the reference node.
pub fn split_output(spec: &str) -> (String, Option<String>) {
    let s = spec.trim();
    let inner = s.strip_prefix("V(").or_else(|| s.strip_prefix("v(")).and_then(|x| x.strip_suffix(')')).unwrap_or(s);
    match inner.split_once(',') {
        Some((a, b)) => (a.trim().to_string(), Some(b.trim().to_string()).filter(|b| !b.is_empty())),
        None => (inner.trim().to_string(), None),
    }
}

/// The frequencies of a decade sweep, as the AC analysis makes them.
pub fn decade_points(f_start: f64, f_stop: f64, ppd: u32) -> Vec<f64> {
    let ppd = ppd.max(1) as f64;
    let dec = (f_stop / f_start).cr_log10();
    let npts = (dec * ppd + 1e-9).floor() as usize + 1;
    let mut v: Vec<f64> = (0..npts).map(|k| f_start * 10f64.cr_powf(k as f64 / ppd)).map(|f| f.min(f_stop)).collect();
    // ngspice ends a sweep at the last point at or below f_stop: a stop between two points is not added
    v.dedup();
    v
}

/// ngspice noisean.c Nintegrate: the integral of a density over one interval [f0, f1], the density taken as a power
/// law between its values n0 and n1 (both > 0).
pub fn integrate_step(n0: f64, n1: f64, f0: f64, f1: f64) -> f64 {
    const N_INTFTHRESH: f64 = 1e-10;
    const N_INTUSELOG: f64 = 1e-10;
    let (ln0, ln1) = (n0.max(N_MINLOG).cr_ln(), n1.max(N_MINLOG).cr_ln());
    let (lf0, lf1) = (f0.cr_ln(), f1.cr_ln());
    let del_ln = lf1 - lf0;
    if del_ln <= 0.0 {
        return 0.0;
    }
    let mut exponent = (ln1 - ln0) / del_ln;
    if exponent.abs() < N_INTFTHRESH {
        return n1 * (f1 - f0);
    }
    let a = (ln1 - exponent * lf1).cr_exp();
    exponent += 1.0;
    if exponent.abs() < N_INTUSELOG {
        a * (lf1 - lf0)
    } else {
        a * ((exponent * lf1).cr_exp() - (exponent * lf0).cr_exp()) / exponent
    }
}

/// Integral of a density (per Hz) over the frequencies `f` (ngspice's rule, see `integrate_step`).
pub fn integrate(f: &[f64], d: &[f64]) -> f64 {
    (1..f.len().min(d.len())).map(|k| integrate_step(d[k - 1], d[k], f[k - 1], f[k])).sum()
}

/// Noise analysis: output noise at `output` (a net name, "V(OUT)" or "V(OUT,REF)"), input-referred to `source`, over
/// a decade sweep from `f_start` to `f_stop` at `ppd` points per decade.
pub fn noise(c: &Circuit, output: &str, source: &str, f_start: f64, f_stop: f64, ppd: u32, o: &SimOptions) -> Result<NoiseResult, Vec<Diag>> {
    let bad = |m: String, fix: &str| vec![Diag::error(codes::E_PARAM, m, fix.to_string())];
    let Some(si) = c.part_index(source) else {
        if let Some(why) = crate::circuit::bypass_reason(c, source) {
            return Err(bad(format!("Noise input source {why}, so it is not in the simulated circuit."), "Put the source back in the circuit, or name another one."));
        }
        return Err(bad(format!("Noise input source {source} is not in the circuit."), "Name the input source by its id, for example V1."));
    };
    let kind = c.parts[si].kind.as_str();
    if !matches!(kind, "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "idc" | "isin" | "ifunc" | "battery") {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            format!("Noise input source {source} is a {kind}, not an independent source."),
            "Pick a vdc, vsin, idc or isin part as the input source.",
        )
        .with_parts([source.to_string()])]);
    }
    let (on, oref) = split_output_in(c, output);
    if on.is_empty() {
        return Err(bad("The noise analysis needs an output node.".into(), "Name the output net, for example OUT or V(OUT)."));
    }
    let Some(out_n) = net_index(c, &on) else {
        return Err(bad(format!("There is no net {on} in the circuit for the noise output."), "Label the output net and name it, for example OUT."));
    };
    let ref_n = match &oref {
        Some(r) => match net_index(c, r) {
            Some(k) => k,
            None => return Err(bad(format!("There is no net {r} in the circuit for the noise reference."), "Name a labelled net as the reference, or leave it out for ground.")),
        },
        None => 0,
    };
    if out_n == ref_n {
        return Err(bad(format!("The noise output {on} is the reference node itself."), "Pick an output net other than ground or the reference."));
    }
    if !(f_start > 0.0 && f_stop >= f_start && f_stop.is_finite()) {
        return Err(bad(
            format!("Noise needs 0 < f_start <= f_stop with finite values (got {} to {}).", crate::diag::eng(f_start, "Hz"), crate::diag::eng(f_stop, "Hz")),
            "Set a positive, finite frequency range.",
        ));
    }
    let want = (f_stop / f_start).cr_log10() * ppd.max(1) as f64;
    if !(want <= MAX_NOISE_POINTS as f64) {
        return Err(bad(
            format!("A noise sweep from {} to {} at {ppd} points per decade has about {want:.3e} points. The limit is {MAX_NOISE_POINTS}.", crate::diag::eng(f_start, "Hz"), crate::diag::eng(f_stop, "Hz")),
            "Narrow the frequency range or lower the points per decade.",
        ));
    }
    let mut e = crate::analysis::engine_for(c, o)?;
    e.op().map_err(|d| vec![d])?;
    let (g, cmat) = e.linearize().map_err(|d| vec![d])?;
    let n = e.n_unknowns();
    // the transposed pattern: the adjoint system (G + jwC)^T y = e_out
    let pos = e.pattern().pos.clone();
    let mut pt = Pattern::new();
    let tmap: Vec<usize> = pos.iter().map(|&(r, cc)| pt.entry(cc, r)).collect();
    let mut lu: Lu<C64> = Lu::new(n, &pt);
    // noise generators per device
    let mut gens: Vec<(usize, NoiseSrc)> = Vec::new();
    let mut buf = Vec::new();
    for (k, d) in e.devs.iter().enumerate() {
        buf.clear();
        // a resistive part's thermal noise at its temperature: its own `temp`, else the circuit temperature (sim.temp)
        let part_k = c.parts.get(k).filter(|p| resistive(&p.kind)).map(|p| crate::temperature::noise_kelvin(p, &c.file));
        PART_K.with(|t| t.set(part_k));
        d.noise(&e.x, &mut buf);
        PART_K.with(|t| t.set(None));
        for s in buf.drain(..) {
            if s.white != 0.0 || s.flicker != 0.0 {
                gens.push((k, s));
            }
        }
    }
    let br = e.devs[si].branch();
    let (pa, pb) = (c.parts[si].nets[0], c.parts[si].nets[1]);
    let freqs = decade_points(f_start, f_stop, ppd);
    let nf = freqs.len();
    let mut gen_d: Vec<Vec<f64>> = vec![Vec::with_capacity(nf); gens.len()]; // V^2/Hz at the output
    let mut gain = Vec::with_capacity(nf);
    let mut vals = vec![C64::default(); g.len()];
    let mut vt = vec![C64::default(); pt.len()];
    let mut y = vec![C64::default(); n + 1];
    for &f in &freqs {
        let w = 2.0 * std::f64::consts::PI * f;
        for k in 0..g.len() {
            vals[k] = C64::new(g[k], w * cmat[k]);
        }
        for d in &e.devs {
            d.ac_load(w, &mut vals);
        }
        vals[0] = C64::default();
        vt.iter_mut().for_each(|v| *v = C64::default());
        for (h, &th) in tmap.iter().enumerate().skip(1) {
            vt[th] += vals[h];
        }
        vt[0] = C64::default();
        lu.factor(&vt).map_err(|_| {
            vec![Diag::error(codes::E_SINGULAR, format!("The noise (AC) equations are singular at {}.", crate::diag::eng(f, "Hz")), "Check for floating nets or loops of sources.")]
        })?;
        y.iter_mut().for_each(|v| *v = C64::default());
        y[out_n] += C64::new(1.0, 0.0);
        y[ref_n] -= C64::new(1.0, 0.0);
        y[0] = C64::default();
        lu.solve(&mut y);
        y[0] = C64::default();
        let h = match br {
            Some(b) => y[b],
            None => y[pa] - y[pb],
        };
        gain.push(h.norm());
        for (j, (_, s)) in gens.iter().enumerate() {
            let t = y[s.a] - y[s.b];
            gen_d[j].push((t.re * t.re + t.im * t.im) * s.density(f));
        }
    }
    // per generator: integrate (output and input-referred, as ngspice does generator by generator)
    let gain2_inv: Vec<f64> = gain.iter().map(|g| if *g > 0.0 { 1.0 / (g * g) } else { f64::INFINITY }).collect();
    let mut onoise2 = vec![0.0; nf];
    let mut contribs: Vec<NoiseContrib> = Vec::new();
    let mut part_of: Vec<Option<usize>> = vec![None; e.devs.len()];
    let (mut on_tot, mut in_tot) = (0.0, 0.0);
    for (j, (k, s)) in gens.iter().enumerate() {
        let d = &gen_d[j];
        for i in 0..nf {
            onoise2[i] += d[i];
        }
        let o_int = integrate(&freqs, d);
        let din: Vec<f64> = d.iter().zip(&gain2_inv).map(|(a, b)| a * b).collect();
        let i_int = if din.iter().all(|v| v.is_finite()) { integrate(&freqs, &din) } else { f64::INFINITY };
        on_tot += o_int;
        in_tot += i_int;
        let ci = *part_of[*k].get_or_insert_with(|| {
            contribs.push(NoiseContrib { part: c.parts[*k].id.clone(), kind: c.parts[*k].kind.clone(), density: vec![0.0; nf], ..Default::default() });
            contribs.len() - 1
        });
        let cb = &mut contribs[ci];
        for i in 0..nf {
            cb.density[i] += d[i];
        }
        cb.total += o_int;
        cb.total_in += i_int;
        // two generators of one name in a part (several units of a package) add up
        match cb.sources.iter_mut().find(|g| g.name == s.name) {
            Some(gn) => {
                for i in 0..nf {
                    gn.density[i] += d[i];
                }
                gn.total += o_int;
            }
            None => cb.sources.push(NoiseGen { name: s.name.to_string(), density: d.clone(), total: o_int }),
        }
    }
    for cb in contribs.iter_mut() {
        cb.density.iter_mut().for_each(|v| *v = v.sqrt());
        cb.total = cb.total.sqrt();
        cb.total_in = cb.total_in.sqrt();
        for gn in cb.sources.iter_mut() {
            gn.density.iter_mut().for_each(|v| *v = v.sqrt());
            gn.total = gn.total.sqrt();
        }
    }
    contribs.sort_by(|a, b| b.total.partial_cmp(&a.total).unwrap_or(std::cmp::Ordering::Equal));
    let onoise: Vec<f64> = onoise2.iter().map(|v| v.sqrt()).collect();
    let inoise: Vec<f64> = onoise.iter().zip(&gain).map(|(o, g)| if *g > 0.0 { o / g } else { f64::INFINITY }).collect();
    let noiseless: Vec<String> = c
        .parts
        .iter()
        .enumerate()
        .filter(|(k, p)| part_of[*k].is_none() && behavioural_noiseless(&p.kind))
        .map(|(_, p)| p.id.clone())
        .collect();
    let mut diags = std::mem::take(&mut e.diags);
    if !noiseless.is_empty() {
        diags.push(Diag::warning(
            codes::W_NOISE_MODEL,
            format!(
                "{} {} no noise model: {} noise is left out.",
                noiseless.join(", "),
                if noiseless.len() == 1 { "has" } else { "have" },
                if noiseless.len() == 1 { "its" } else { "their" }
            ),
            "Model the part with resistors and transistors (or a vendor model in ngspice) when its noise matters.",
        ));
    }
    if gain.iter().any(|g| *g == 0.0) {
        diags.push(Diag::warning(
            codes::W_NOISE_MODEL,
            format!("{source} has no small-signal path to {on} at some frequencies: the input-referred noise is infinite there."),
            "Pick the source that drives the output as the noise input.",
        ));
    }
    Ok(NoiseResult {
        output: match ref_n {
            0 => format!("V({})", c.nets[out_n].name),
            r => format!("V({},{})", c.nets[out_n].name, c.nets[r].name),
        },
        source: source.to_string(),
        input_unit: if br.is_some() { "V".into() } else { "A".into() },
        f: freqs,
        onoise,
        inoise,
        gain,
        onoise_total: on_tot.sqrt(),
        inoise_total: in_tot.sqrt(),
        contribs,
        noiseless,
        diags,
    })
}

/// Part types modelled as behavioural blocks whose noise the engine does not know (an ideal source, capacitor or
/// controlled source is noiseless in SPICE too and is not listed).
fn behavioural_noiseless(kind: &str) -> bool {
    !matches!(
        kind,
        "gnd" | "cap" | "ind" | "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "idc" | "isin" | "ifunc" | "vcvs" | "vccs" | "ccvs" | "cccs" | "probe" | "label" | "net_tie" | "jumper" | "testpoint" | "tp" | "mount" | "conn"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn power_law_integration_is_exact() {
        // 1/f from 10 to 1000 Hz: ln(100); flat: n * df; f^2: (f1^3 - f0^3)/3
        let i = integrate_step(1.0 / 10.0, 1.0 / 1000.0, 10.0, 1000.0);
        assert!((i - 100f64.cr_ln()).abs() < 1e-12, "{i}");
        assert!((integrate_step(2.0, 2.0, 1.0, 11.0) - 20.0).abs() < 1e-12);
        let i = integrate_step(1.0, 100.0, 1.0, 10.0);
        assert!((i - (1000.0 - 1.0) / 3.0).abs() < 1e-9, "{i}");
    }

    #[test]
    fn decade_points_match_the_ac_sweep() {
        let f = decade_points(10.0, 100e3, 2);
        assert_eq!(f.len(), 9);
        assert!((f[8] - 100e3).abs() < 1e-6);
        assert_eq!(decade_points(1.0, 1.0, 10), vec![1.0]);
    }
}
