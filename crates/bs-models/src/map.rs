//! Direct mapping of discrete `.model` cards onto the exact-class engine devices (docs/DEVICES.md):
//! D -> `diode` / `led`, NPN/PNP -> Gummel-Poon subset, NMOS/PMOS LEVEL 1 -> `nmos`/`pmos`,
//! NJF/PJF -> `njf`/`pjf`, VDMOS -> power MOSFET with body diode.
//!
//! `class`:
//! - `exact`: every parameter that changes the result is one the live model implements with
//!   ngspice's equations (temperature-adjusted to 27 °C when TNOM differs), so the live view matches
//!   ngspice; the harness measures the deviation to prove it.
//! - `approx`: the live model drops parameters that matter (listed in `note`); the harness records
//!   the measured deviation. Simulate still runs the vendor card in ngspice.
//! - `accurate-only`: the model is not representable (MOS LEVEL 2/3/BSIM, LTspice ideal diode,
//!   expression-valued parameters); only ngspice runs it.

use crate::expr::eval_const;
use crate::parse::Param;
use crate::text::spice_num;
use std::collections::{BTreeMap, HashMap};

const KOQ: f64 = 1.38064852e-23 / 1.6021766208e-19;
const TNOM_DEFAULT: f64 = 27.0;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Mapped {
    /// Engine device type (`diode`, `led`, `npn`, `pnp`, `nmos`, `pmos`, `njf`, `pjf`), empty when
    /// accurate-only.
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    /// Engine parameter values (SI), only the ones that differ from ngspice defaults or are needed.
    pub params: BTreeMap<String, f64>,
    /// `exact` | `approx` | `accurate-only`.
    pub class: String,
    /// One sentence: what is not modelled live, or why it is accurate-only.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
}

impl Mapped {
    fn accurate_only(note: impl Into<String>) -> Mapped {
        Mapped { ty: String::new(), variant: None, params: BTreeMap::new(), class: "accurate-only".into(), note: note.into() }
    }
}

/// Numeric parameter values of a model card (expressions evaluated with `env`). Keys lower case;
/// the last assignment wins. Returns Err(key) for an expression that cannot be evaluated.
pub fn numeric(params: &[Param], env: &HashMap<String, f64>) -> Result<BTreeMap<String, f64>, String> {
    let mut m = BTreeMap::new();
    for p in params {
        let Some(v) = &p.value else { continue };
        let x = match spice_num(v) {
            Some(x) => x,
            None => match eval_const(v, env) {
                Ok(x) => x,
                Err(_) => {
                    // strings (mfg=Vishay) are metadata, not parameters
                    if v.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) && !v.contains('(') && !v.contains('{') {
                        continue;
                    }
                    return Err(p.key.clone());
                }
            },
        };
        m.insert(p.key.clone(), x);
    }
    Ok(m)
}

fn g(m: &BTreeMap<String, f64>, keys: &[&str]) -> Option<f64> {
    keys.iter().find_map(|k| m.get(*k).copied())
}

/// Keys that never change a 27 °C DC / transient result (noise, metadata, temperature
/// coefficients when TNOM = 27, safe-operating-area limits).
fn harmless(k: &str) -> bool {
    matches!(
        k,
        "kf" | "af" | "nlev" | "gdsnoi" | "mfg" | "type" | "vpk" | "iave" | "vceo" | "icrating" | "qg" | "vds" | "ron" | "level" | "tnom" | "tref" | "eg" | "xti" | "xtb" | "tlev" | "tlevc"
            | "fv_max" | "bv_max" | "id_max" | "te_max" | "pd_max" | "vbe_max" | "vbc_max" | "vce_max" | "ic_max" | "ib_max" | "vgs_max" | "vgd_max" | "vds_max" | "vgsr_max" | "vgdr_max"
            | "idr_max" | "rth0" | "cth0" | "rthjc" | "rthca" | "cthj" | "rth_ext" | "derating" | "gap1" | "gap2" | "cta" | "ctp" | "ctc" | "cte" | "cts" | "tpb" | "tphp" | "tcv" | "tbv1"
            | "trs" | "trs1" | "trs2" | "ttt1" | "ttt2" | "tm1" | "tm2" | "tvj" | "vtotc" | "tcvth" | "betatce" | "bex" | "keg" | "xtitun" | "manufacturer" | "dev" | "lot" | "vrrm" | "ifsm" | "tikf" | "tikr" | "tbv" | "tbv2" | "trb" | "diss"
    ) || k.starts_with("t_")
        || (k.starts_with('t') && k.len() <= 6 && k[1..].chars().all(|c| c.is_ascii_alphanumeric()) && (k.ends_with('1') || k.ends_with('2')) && !matches!(k, "tm1" | "tt"))
}

/// Map a model card. `mtype` upper case (D, NPN, ...), `kind` the catalog kind (diode, zener, led,
/// schottky, npn, nmos, ...), `params` after AKO expansion.
pub fn map_model(mtype: &str, kind: &str, params: &[Param], env: &HashMap<String, f64>) -> Mapped {
    let m = match numeric(params, env) {
        Ok(m) => m,
        Err(k) => return Mapped::accurate_only(format!("Parameter {} is an expression that depends on circuit parameters.", k.to_ascii_uppercase())),
    };
    let tnom = m.get("tnom").copied().unwrap_or(TNOM_DEFAULT);
    match mtype {
        "D" => map_diode(&m, kind, tnom),
        "NPN" | "PNP" | "LPNP" => map_bjt(&m, mtype, tnom),
        "NMOS" | "PMOS" => map_mos(&m, mtype),
        "NJF" | "PJF" => map_jfet(&m, mtype),
        "VDMOS" => map_vdmos(&m, params),
        other => Mapped::accurate_only(format!("{other} models have no live-engine device.")),
    }
}

fn finish(ty: &str, variant: Option<&str>, params: BTreeMap<String, f64>, unsupported: Vec<String>, extra_note: &str) -> Mapped {
    let mut note = String::new();
    let class = if unsupported.is_empty() { "exact" } else { "approx" };
    if !unsupported.is_empty() {
        note = format!("Not in the live model: {}.", unsupported.join(", "));
    }
    if !extra_note.is_empty() {
        if !note.is_empty() {
            note.push(' ');
        }
        note.push_str(extra_note);
    }
    Mapped { ty: ty.into(), variant: variant.map(|s| s.to_string()), params, class: class.into(), note }
}

fn map_diode(m: &BTreeMap<String, f64>, kind: &str, tnom: f64) -> Mapped {
    const IDEAL: &[&str] = &["ron", "roff", "vfwd", "vrev", "rrev", "ilimit", "revilimit", "epsilon", "revepsilon"];
    if m.keys().any(|k| IDEAL.contains(&k.as_str()) && k != "ron") || (m.contains_key("ron") && m.contains_key("roff")) {
        return Mapped::accurate_only("LTspice ideal (piecewise-linear) diode: runs as XSPICE sidiode in ngspice only.");
    }
    if let Some(l) = m.get("level") {
        if *l != 1.0 {
            return Mapped::accurate_only(format!("Diode LEVEL={l} (geometry model) is not in the live engine."));
        }
    }
    let n = g(m, &["n"]).unwrap_or(1.0);
    let mut is = g(m, &["is", "js"]).unwrap_or(1e-14).max(1e-30);
    let mut rs = g(m, &["rs"]).unwrap_or(0.0);
    let mut bv = g(m, &["bv", "vb", "vrb", "var"]);
    let ibv = g(m, &["ibv", "ib"]).unwrap_or(1e-3);
    let mut extra = String::new();
    let mut unsupported = vec![];
    if (tnom - 27.0).abs() > 1e-9 {
        // ngspice DIOtemp (tlev 0/1) at 27 °C
        let t = 300.15;
        let tn = tnom + 273.15;
        let eg = g(m, &["eg"]).unwrap_or(1.11);
        let xti = g(m, &["xti"]).unwrap_or(3.0);
        let vte = n * KOQ * t;
        let tlev = g(m, &["tlev"]).unwrap_or(0.0);
        if tlev > 1.0 {
            unsupported.push("TLEV=2 temperature scaling".to_string());
        }
        is *= ((t / tn - 1.0) * eg / vte + xti / n * (t / tn).ln()).exp();
        let dt = t - tn;
        if let Some(b) = bv {
            let tcv = g(m, &["tcv"]).unwrap_or(0.0);
            bv = Some(if tlev == 0.0 { b - tcv * dt } else { b * (1.0 - tcv * dt) });
        }
        if rs > 0.0 {
            let f = 1.0 + g(m, &["trs", "trs1"]).unwrap_or(0.0) * dt + g(m, &["trs2"]).unwrap_or(0.0) * dt * dt;
            rs *= f;
        }
        extra = format!("IS/BV/RS scaled from TNOM={tnom} °C to 27 °C.");
        if g(m, &["cjo", "cj0", "cj"]).unwrap_or(0.0) > 0.0 {
            unsupported.push("junction-capacitance temperature scaling (TNOM≠27)".into());
        }
    }
    let mut p = BTreeMap::new();
    p.insert("is".into(), is);
    p.insert("n".into(), n);
    if rs > 0.0 {
        p.insert("rs".into(), rs);
    }
    if let Some(b) = bv {
        if b.is_finite() && b > 0.0 && b < 1e30 {
            p.insert("bv".into(), b);
            p.insert("ibv".into(), ibv);
        }
    }
    if let Some(c) = g(m, &["cjo", "cj0", "cj"]) {
        if c > 0.0 {
            p.insert("cj0".into(), c);
            p.insert("vj".into(), g(m, &["vj", "pb"]).unwrap_or(1.0));
            p.insert("m".into(), g(m, &["m", "mj"]).unwrap_or(0.5));
            p.insert("fc".into(), g(m, &["fc"]).unwrap_or(0.5));
        }
    }
    if let Some(t) = g(m, &["tt"]) {
        if t > 0.0 {
            p.insert("tt".into(), t);
        }
    }
    // parameters that change the result but are not in the live diode
    let checks: &[(&str, f64)] = &[("isr", f64::NAN), ("ikf", f64::NAN), ("ik", f64::NAN), ("ikr", f64::NAN), ("jsw", 0.0), ("isw", 0.0), ("rsw", 0.0), ("ibvl", 0.0), ("jtun", 0.0), ("jtunsw", 0.0), ("area", 1.0), ("pj", 0.0), ("cjp", 0.0), ("cjsw", 0.0), ("vp", 0.0)];
    for (k, def) in checks {
        if let Some(v) = m.get(*k) {
            let matters = if def.is_nan() { *v > 0.0 } else { (*v - def).abs() > 0.0 };
            if matters {
                unsupported.push(k.to_ascii_uppercase());
            }
        }
    }
    if let Some(nbv) = m.get("nbv") {
        if (nbv - n).abs() > 1e-12 && bv.is_some() {
            unsupported.push("NBV".into());
        }
    }
    for k in m.keys() {
        let known = matches!(k.as_str(), "is" | "js" | "n" | "rs" | "bv" | "vb" | "vrb" | "var" | "ibv" | "ib" | "cjo" | "cj0" | "cj" | "vj" | "pb" | "m" | "mj" | "fc" | "tt" | "nbv" | "fcs" | "mjsw" | "php" | "vjsw" | "ns" | "nr" | "nz" | "ntun" | "lm" | "lp" | "wm" | "wp" | "xom" | "xoi" | "xm" | "xp" | "xw" | "qpscale" | "isr" | "ikf" | "ik" | "ikr" | "ikp" | "jsw" | "isw" | "rsw" | "ibvl" | "nbvl" | "jtun" | "jtunsw" | "area" | "pj" | "cjp" | "cjsw" | "vp");
        if !known && !harmless(k) && !unsupported.iter().any(|u| u.eq_ignore_ascii_case(k)) {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    let (ty, variant) = match kind {
        "led" => ("led", None),
        "zener" => ("diode", Some("zener")),
        "schottky" => ("diode", Some("schottky")),
        _ => ("diode", None),
    };
    finish(ty, variant, p, unsupported, &extra)
}

fn map_bjt(m: &BTreeMap<String, f64>, mtype: &str, tnom: f64) -> Mapped {
    let ty = if mtype == "NPN" { "npn" } else { "pnp" };
    let mut is = g(m, &["is"]).unwrap_or(1e-16);
    let mut bf = g(m, &["bf"]).unwrap_or(100.0);
    let mut br = g(m, &["br"]).unwrap_or(1.0);
    let mut unsupported = vec![];
    let mut extra = String::new();
    if (tnom - 27.0).abs() > 1e-9 {
        // ngspice BJTtemp (tlev 0): IS, BF, BR at 27 °C
        let t = 300.15;
        let tn = tnom + 273.15;
        let eg = g(m, &["eg"]).unwrap_or(1.11);
        let xti = g(m, &["xti"]).unwrap_or(3.0);
        let xtb = g(m, &["xtb"]).unwrap_or(0.0);
        let vt = KOQ * t;
        let ratio = t / tn;
        let factlog = (ratio - 1.0) * eg / vt + xti * ratio.ln();
        is *= factlog.exp();
        let bfactor = ratio.powf(xtb);
        bf *= bfactor;
        br *= bfactor;
        extra = format!("IS/BF/BR scaled from TNOM={tnom} °C to 27 °C.");
        if g(m, &["tlev"]).unwrap_or(0.0) != 0.0 {
            unsupported.push("TLEV≠0 temperature scaling".into());
        }
    }
    let mut p = BTreeMap::new();
    p.insert("is".into(), is);
    p.insert("bf".into(), bf);
    p.insert("br".into(), br);
    for (ours, theirs) in [("vaf", &["vaf", "va"][..]), ("var", &["var", "vb"][..])] {
        if let Some(v) = g(m, theirs) {
            if v > 0.0 && v.is_finite() && v < 1e30 {
                p.insert(ours.into(), v);
            }
        }
    }
    if let Some(v) = g(m, &["rb"]) {
        if v > 0.0 {
            p.insert("rb".into(), v);
        }
    }
    for (ours, theirs, def) in [("cje", &["cje"][..], 0.0), ("cjc", &["cjc"][..], 0.0), ("vje", &["vje", "pe"][..], 0.75), ("mje", &["mje", "me"][..], 0.33), ("vjc", &["vjc", "pc"][..], 0.75), ("mjc", &["mjc", "mc"][..], 0.33), ("fc", &["fc"][..], 0.5)] {
        p.insert(ours.into(), g(m, theirs).unwrap_or(def));
    }
    // GP terms the live BJT does not have (value that changes the result)
    let defaults: &[(&str, f64)] = &[
        ("nf", 1.0), ("nr", 1.0), ("ise", 0.0), ("c2", 0.0), ("isc", 0.0), ("c4", 0.0), ("ikf", 0.0), ("ik", 0.0), ("ikr", 0.0), ("re", 0.0), ("rc", 0.0), ("tf", 0.0), ("tr", 0.0),
        ("cjs", 0.0), ("csub", 0.0), ("ccs", 0.0), ("iss", 0.0), ("rco", 0.0), ("qco", 0.0), ("irb", 0.0),
    ];
    for (k, d) in defaults {
        if let Some(v) = m.get(*k) {
            if (v - d).abs() > 0.0 {
                unsupported.push(k.to_ascii_uppercase());
            }
        }
    }
    if let (Some(rbm), Some(rb)) = (m.get("rbm"), m.get("rb")) {
        if m.contains_key("irb") && (rbm - rb).abs() > 0.0 {
            unsupported.push("RBM".into());
        }
    }
    if let Some(x) = m.get("xcjc") {
        if (*x - 1.0).abs() > 0.0 && m.get("rb").copied().unwrap_or(0.0) > 0.0 && m.get("cjc").copied().unwrap_or(0.0) > 0.0 {
            unsupported.push("XCJC".into());
        }
    }
    let known = [
        "is", "bf", "br", "vaf", "va", "var", "vb", "rb", "rbm", "cje", "cjc", "vje", "pe", "mje", "me", "vjc", "pc", "mjc", "mc", "fc", "nf", "nr", "ise", "ne", "c2", "isc", "nc", "c4", "ikf", "ik",
        "ikr", "re", "rc", "tf", "tr", "xtf", "vtf", "itf", "ptf", "cjs", "csub", "ccs", "vjs", "ps", "mjs", "ms", "iss", "ns", "rco", "qco", "vo", "gamma", "irb", "xcjc", "nkf", "nk", "subs",
        "quasimod", "vg", "cn", "d", "ibe", "ibc",
    ];
    for k in m.keys() {
        if !known.contains(&k.as_str()) && !harmless(k) {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    if m.contains_key("ibe") || m.contains_key("ibc") {
        unsupported.push("IBE/IBC".into());
    }
    finish(ty, None, p, unsupported, &extra)
}

fn map_mos(m: &BTreeMap<String, f64>, mtype: &str) -> Mapped {
    let level = m.get("level").copied().unwrap_or(1.0);
    if level != 1.0 {
        return Mapped::accurate_only(format!("MOSFET LEVEL={} is not in the live engine (level 1 only); Simulate runs it in ngspice.", level));
    }
    let pm = mtype == "PMOS";
    let ty = if pm { "pmos" } else { "nmos" };
    let mut unsupported = vec![];
    if (m.get("tnom").copied().unwrap_or(TNOM_DEFAULT) - 27.0).abs() > 1e-9 {
        unsupported.push("TNOM≠27 temperature scaling".to_string());
    }
    let tox = m.get("tox").copied().unwrap_or(0.0);
    let kp = match g(m, &["kp"]) {
        Some(k) => k,
        None if tox > 0.0 => {
            let uo = g(m, &["uo", "u0"]).unwrap_or(600.0);
            uo * 1e-4 * 3.9 * 8.854214871e-12 / tox
        }
        None => 2e-5,
    };
    if m.contains_key("nsub") && !(m.contains_key("vto") && m.contains_key("gamma") && m.contains_key("phi")) {
        unsupported.push("NSUB-derived VTO/GAMMA/PHI".into());
    }
    let ld = m.get("ld").copied().unwrap_or(0.0);
    let leff = 100e-6 - 2.0 * ld;
    if leff <= 0.0 {
        return Mapped::accurate_only(format!("LD={ld} leaves no effective channel length at the default L=100u."));
    }
    let beta = if ld > 0.0 { kp * 100e-6 / leff } else { kp };
    let mut p = BTreeMap::new();
    let vto = g(m, &["vto", "vt0"]).unwrap_or(0.0);
    p.insert("vto".into(), vto);
    p.insert("kp".into(), beta);
    p.insert("lambda".into(), g(m, &["lambda"]).unwrap_or(0.0));
    p.insert("gamma".into(), g(m, &["gamma"]).unwrap_or(0.0));
    p.insert("phi".into(), g(m, &["phi"]).unwrap_or(0.6));
    for k in ["rd", "rs", "rsh"] {
        if m.get(k).copied().unwrap_or(0.0) > 0.0 {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    if let Some(is) = m.get("is") {
        if (*is - 1e-14).abs() > 1e-20 {
            unsupported.push("IS".into());
        }
    }
    if m.get("js").copied().unwrap_or(0.0) > 0.0 {
        // JS applies only with AD/AS given (default 0): no effect in the bench
    }
    let mut caps = vec![];
    for k in ["cbd", "cbs", "cgso", "cgdo", "cgbo", "cj", "cjsw"] {
        if m.get(k).copied().unwrap_or(0.0) > 0.0 {
            caps.push(k.to_ascii_uppercase());
        }
    }
    let known = [
        "vto", "vt0", "kp", "gamma", "phi", "lambda", "rd", "rs", "cbd", "cbs", "is", "pb", "cgso", "cgdo", "cgbo", "rsh", "cj", "mj", "cjsw", "mjsw", "js", "tox", "ld", "u0", "uo", "fc", "nsub",
        "tpg", "nss", "level",
    ];
    for k in m.keys() {
        if !known.contains(&k.as_str()) && !harmless(k) {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    let mut note = String::new();
    if !caps.is_empty() {
        unsupported.push(format!("Meyer/junction capacitances {} (DC exact)", caps.join("/")));
    }
    if ld > 0.0 {
        note = format!("KP scaled by L/(L-2·LD) for the default L=W=100u (LD={ld}).");
    }
    let dep = if pm { vto > 0.0 } else { vto < 0.0 };
    finish(ty, if dep { Some("dep") } else { Some("4pin") }, p, unsupported, &note)
}

fn map_jfet(m: &BTreeMap<String, f64>, mtype: &str) -> Mapped {
    let pj = mtype == "PJF";
    let mut p = BTreeMap::new();
    let vto = g(m, &["vto", "vt0"]).unwrap_or(-2.0);
    // engine pjf vto is the p-channel value (export writes -vto)
    p.insert("vto".into(), if pj { -vto } else { vto });
    p.insert("beta".into(), g(m, &["beta"]).unwrap_or(1e-4));
    p.insert("lambda".into(), g(m, &["lambda"]).unwrap_or(0.0));
    p.insert("is".into(), g(m, &["is"]).unwrap_or(1e-14));
    let mut unsupported = vec![];
    for (k, d) in [("rd", 0.0), ("rs", 0.0), ("b", 1.0), ("n", 1.0), ("isr", 0.0)] {
        if let Some(v) = m.get(k) {
            if (*v - d).abs() > 0.0 {
                unsupported.push(k.to_ascii_uppercase());
            }
        }
    }
    let mut caps = vec![];
    for k in ["cgs", "cgd"] {
        if m.get(k).copied().unwrap_or(0.0) > 0.0 {
            caps.push(k.to_ascii_uppercase());
        }
    }
    if !caps.is_empty() {
        unsupported.push(format!("gate capacitances {} (DC exact)", caps.join("/")));
    }
    let known = ["vto", "vt0", "beta", "lambda", "is", "rd", "rs", "cgs", "cgd", "pb", "fc", "b", "n", "isr", "nr", "alpha", "vk", "m", "xti", "vtotc", "betatce", "bex"];
    let mut ignored = vec![];
    for k in m.keys() {
        if matches!(k.as_str(), "alpha" | "vk" | "nr" | "m") {
            ignored.push(k.to_ascii_uppercase());
        }
        if !known.contains(&k.as_str()) && !harmless(k) {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    let note = if ignored.is_empty() { String::new() } else { format!("PSpice-only {} ignored (ngspice ignores them too).", ignored.join("/")) };
    finish(if pj { "pjf" } else { "njf" }, None, p, unsupported, &note)
}

fn map_vdmos(m: &BTreeMap<String, f64>, params: &[Param]) -> Mapped {
    let pch = params.iter().any(|p| p.key == "pchan");
    let ty = if pch { "pmos" } else { "nmos" };
    let vto = g(m, &["vto", "vth0"]).unwrap_or(0.0);
    let mut p = BTreeMap::new();
    p.insert("vto".into(), if pch { -vto.abs() } else { vto });
    p.insert("kp".into(), g(m, &["kp"]).unwrap_or(1.0));
    p.insert("lambda".into(), g(m, &["lambda"]).unwrap_or(0.0));
    p.insert("bodyDiode".into(), 1.0);
    if let Some(c) = g(m, &["cgs"]) {
        p.insert("cgs".into(), c);
    }
    if let Some(c) = g(m, &["cgdmax"]) {
        p.insert("cgd".into(), c);
    }
    let mut unsupported = vec!["subthreshold KSUBTHRES".to_string(), "body diode IS/N/RB/CJO".to_string()];
    for k in ["rd", "rs", "rg", "theta", "rq", "rds"] {
        if m.get(k).copied().unwrap_or(0.0) > 0.0 {
            unsupported.push(k.to_ascii_uppercase());
        }
    }
    if m.get("mtriode").map(|x| (*x - 1.0).abs() > 0.0).unwrap_or(false) {
        unsupported.push("MTRIODE".into());
    }
    finish(ty, Some("power"), p, unsupported, "VDMOS mapped onto the level-1 power MOSFET with body diode.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse::parse_model_card;

    fn mapc(card: &str, kind: &str) -> Mapped {
        let (_, t, _, p) = parse_model_card(card).unwrap();
        map_model(&t, kind, &p, &HashMap::new())
    }

    #[test]
    fn diode_exact_and_approx() {
        let m = mapc(".model D1N4148 D(IS=2.52n RS=.568 N=1.752 CJO=4p M=.4 TT=20n BV=100 IBV=100u)", "diode");
        assert_eq!(m.class, "exact", "{m:?}");
        assert_eq!(m.params["is"], 2.52e-9);
        assert_eq!(m.params["cj0"], 4e-12);
        assert_eq!(m.params["bv"], 100.0);
        let m = mapc(".model BAT D(IS=1u N=1 ISR=1n IKF=0.1 mfg=Vishay type=schottky)", "schottky");
        assert_eq!(m.class, "approx");
        assert!(m.note.contains("ISR") && m.note.contains("IKF"), "{}", m.note);
        assert_eq!(m.variant.as_deref(), Some("schottky"));
        let m = mapc(".model I D(Ron=1 Roff=1meg Vfwd=.6)", "diode");
        assert_eq!(m.class, "accurate-only");
        // TNOM = 25: IS rises at 27 °C
        let m = mapc(".model T D(IS=1e-14 N=1 TNOM=25)", "diode");
        assert!(m.params["is"] > 1.2e-14 && m.params["is"] < 1.4e-14, "{m:?}");
    }

    #[test]
    fn bjt_mos_jfet() {
        let m = mapc(".model Q2N2222 NPN(IS=14.34f BF=255.9 VAF=74.03 NE=1.307 ISE=14.34f IKF=.2847 RC=1 CJC=7.306p TF=411.1p mfg=Philips)", "npn");
        assert_eq!(m.class, "approx");
        assert!(m.note.contains("ISE") && m.note.contains("IKF") && m.note.contains("RC") && m.note.contains("TF"), "{}", m.note);
        let m = mapc(".model QS NPN(IS=1e-15 BF=150 VAF=80 CJE=1p CJC=1p)", "npn");
        assert_eq!(m.class, "exact", "{m:?}");
        let m = mapc(".model M1 NMOS(LEVEL=1 VTO=2 KP=50u LAMBDA=0.02)", "nmos");
        assert_eq!(m.class, "exact", "{m:?}");
        assert_eq!(m.params["kp"], 50e-6);
        let m = mapc(".model M3 NMOS(LEVEL=3 VTO=2)", "nmos");
        assert_eq!(m.class, "accurate-only");
        let m = mapc(".model J1 PJF(VTO=-2 BETA=1m)", "jfet");
        assert_eq!(m.ty, "pjf");
        assert_eq!(m.params["vto"], 2.0);
        let m = mapc(".model V1 VDMOS(Vto=3 Kp=10 Rd=10m pchan)", "pmos");
        assert_eq!((m.ty.as_str(), m.class.as_str()), ("pmos", "approx"));
        assert_eq!(m.params["vto"], -3.0);
    }
}
