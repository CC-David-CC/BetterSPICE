//! Direct mapping of discrete `.model` cards onto the exact-class engine devices (docs/DEVICES.md):
//! D -> `diode` / `led`, NPN/PNP -> Gummel-Poon subset, NMOS/PMOS LEVEL 1 -> `nmos`/`pmos`,
//! NJF/PJF -> `njf`/`pjf`, VDMOS -> power MOSFET with body diode.
//!
//! `class`:
//! - `exact`: every parameter that changes the result is one the live model implements with
//!   ngspice's equations. Diode and BJT cards pass through whole under their ngspice names (aliases
//!   folded, TNOM in °C, no temperature pre-scaling: the engine does DIOtemp / BJTtemp itself), so
//!   the live view matches ngspice; the harness measures the deviation to prove it.
//! - `approx`: the live model drops parameters that matter (listed in `note`): diode LEVEL 3
//!   geometry, RSW, VP, RTH0, PSpice IBVL/NBVL; BJT PTF, Kull quasi-saturation, RTH0; MOS/JFET
//!   terms. The harness records the measured deviation. Simulate still runs the vendor card in ngspice.
//! - `accurate-only`: the model is not representable (MOS LEVEL 2/3/BSIM, BJT LEVEL != 1, LTspice
//!   ideal diode, expression-valued parameters); only ngspice runs it.

use crate::expr::eval_const;
use crate::parse::Param;
use crate::text::spice_num;
use std::collections::{BTreeMap, HashMap};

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
    Ok(numeric_list(params, env)?.into_iter().collect())
}

/// [`numeric`] in card order (aliases are folded later, the last one wins).
pub fn numeric_list(params: &[Param], env: &HashMap<String, f64>) -> Result<Vec<(String, f64)>, String> {
    let mut m = Vec::new();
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
        m.push((p.key.to_ascii_lowercase(), x));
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
    let list = match numeric_list(params, env) {
        Ok(l) => l,
        Err(k) => return Mapped::accurate_only(format!("Parameter {} is an expression that depends on circuit parameters.", k.to_ascii_uppercase())),
    };
    let m: BTreeMap<String, f64> = list.iter().cloned().collect();
    match mtype {
        "D" => map_diode(&list, &m, kind),
        "NPN" | "PNP" | "LPNP" => map_bjt(&list, &m, mtype),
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

/// LTspice / PSpice metadata, noise and limit keys: never passed on to the live device.
fn metadata(k: &str) -> bool {
    matches!(k, "mfg" | "type" | "vpk" | "iave" | "vceo" | "icrating" | "qg" | "vds" | "manufacturer" | "dev" | "lot" | "vrrm" | "ifsm" | "diss" | "kf" | "af" | "level") || k.ends_with("_max")
}

/// Pass-through of a diode / BJT card: every numeric parameter the live model implements goes on
/// under its canonical ngspice name (aliases folded; the last assignment wins, as in ngspice).
/// Keys ngspice itself does not know are ignored by ngspice as well; they are only listed.
struct Pass {
    p: BTreeMap<String, f64>,
    ignored: Vec<String>,
}

fn pass_through(list: &[(String, f64)], mtype: &str, canon: fn(&str) -> &str, live: &[&str]) -> Pass {
    let ng = crate::convert::known_params(mtype, None).unwrap_or(&[]);
    let mut out = Pass { p: BTreeMap::new(), ignored: vec![] };
    for (k, v) in list {
        if metadata(k) || !v.is_finite() {
            continue;
        }
        let c = canon(k);
        if live.contains(&c) {
            out.p.insert(c.to_string(), *v);
        } else if !ng.contains(&k.as_str()) && !ng.contains(&c) && !matches!(c, "ibvl" | "nbvl") && !out.ignored.iter().any(|x| x.eq_ignore_ascii_case(k)) {
            out.ignored.push(k.to_ascii_uppercase());
        }
        // other ngspice parameters the live model lacks are judged by the caller
    }
    out
}

fn ignored_note(ignored: &[String], dev: &str) -> String {
    if ignored.is_empty() {
        return String::new();
    }
    let mut s: Vec<String> = ignored.iter().take(8).cloned().collect();
    if ignored.len() > 8 {
        s.push(format!("+{} more", ignored.len() - 8));
    }
    format!("Not ngspice {dev} parameters (ngspice ignores them too): {}.", s.join(", "))
}

fn canon_diode(k: &str) -> &str {
    match k {
        "js" => "is",
        "isw" => "jsw",
        "vb" | "vrb" | "var" => "bv",
        "ib" => "ibv",
        "nz" => "nbv",
        "cj0" | "cj" => "cjo",
        "pb" => "vj",
        "mj" => "m",
        "cjsw" => "cjp",
        "vjsw" => "php",
        "ik" => "ikf",
        "ctc" => "cta",
        "tvj" => "tpb",
        "trs1" => "trs",
        "tbv1" => "tcv",
        "tref" => "tnom",
        o => o,
    }
}

/// Diode parameters the live engine implements with ngspice's equations (canonical names).
const DIODE_LIVE: &[&str] = &[
    "is", "jsw", "tnom", "rs", "trs", "trs2", "n", "ns", "tt", "ttt1", "ttt2", "cjo", "vj", "m", "tm1", "tm2", "cjp", "php", "mjsw", "ikf", "ikr", "ikp", "nbv", "area", "pj", "tlev", "tlevc", "eg",
    "gap1", "gap2", "xti", "cta", "ctp", "tpb", "tphp", "jtun", "jtunsw", "ntun", "xtitun", "keg", "fc", "fcs", "bv", "ibv", "tcv", "isr", "nr",
];

fn map_diode(list: &[(String, f64)], m: &BTreeMap<String, f64>, kind: &str) -> Mapped {
    const IDEAL: &[&str] = &["ron", "roff", "vfwd", "vrev", "rrev", "ilimit", "revilimit", "epsilon", "revepsilon"];
    if m.keys().any(|k| IDEAL.contains(&k.as_str()) && k != "ron") || (m.contains_key("ron") && m.contains_key("roff")) {
        return Mapped::accurate_only("LTspice ideal (piecewise-linear) diode: runs as XSPICE sidiode in ngspice only.");
    }
    let level = m.get("level").copied().unwrap_or(1.0);
    if level != 1.0 && level != 3.0 {
        return Mapped::accurate_only(format!("Diode LEVEL={level} is not an ngspice diode level."));
    }
    let mut pass = pass_through(list, "D", canon_diode, DIODE_LIVE);
    // ngspice defaults written out (the live LED otherwise starts from its colour defaults)
    for (k, d) in [("is", 1e-14), ("n", 1.0), ("rs", 0.0)] {
        pass.p.entry(k.into()).or_insert(d);
    }
    let mut unsupported = vec![];
    if level == 3.0 {
        unsupported.push("LEVEL 3 geometry (W/L, metal/poly capacitances)".to_string());
    }
    let nz = |k: &str| m.get(k).map(|v| *v != 0.0 && v.is_finite()).unwrap_or(false);
    if nz("rsw") {
        unsupported.push("RSW".into());
    }
    if nz("vp") {
        unsupported.push("VP soft reverse recovery".into());
    }
    if nz("rth0") {
        unsupported.push("RTH0 self-heating".into());
    }
    if nz("ibvl") {
        unsupported.push("PSpice IBVL/NBVL low-level breakdown (ngspice ignores it too)".into());
    }
    let (ty, variant) = match kind {
        "led" => ("led", None),
        "zener" => ("diode", Some("zener")),
        "schottky" => ("diode", Some("schottky")),
        _ => ("diode", None),
    };
    finish(ty, variant, pass.p, unsupported, &ignored_note(&pass.ignored, "diode"))
}

fn canon_bjt(k: &str) -> &str {
    match k {
        "va" => "vaf",
        "vb" => "var",
        "ik" => "ikf",
        "c2" => "ise",
        "c4" => "isc",
        "nk" => "nkf",
        "pe" => "vje",
        "me" => "mje",
        "pc" => "vjc",
        "mc" => "mjc",
        "csub" | "ccs" => "cjs",
        "ps" => "vjs",
        "ms" => "mjs",
        "trb" => "trb1",
        "trc" => "trc1",
        "tre" => "tre1",
        "tref" => "tnom",
        o => o,
    }
}

/// Gummel-Poon parameters the live engine implements with ngspice's equations (canonical names).
const BJT_LIVE: &[&str] = &[
    "subs", "tnom", "is", "ibe", "ibc", "bf", "nf", "vaf", "ikf", "nkf", "ise", "ne", "br", "nr", "var", "ikr", "isc", "nc", "rb", "irb", "rbm", "re", "rc", "cje", "vje", "mje", "tf", "xtf", "vtf",
    "itf", "ptf", "cjc", "vjc", "mjc", "xcjc", "tr", "cjs", "vjs", "mjs", "xtb", "eg", "xti", "fc", "iss", "ns", "tlev", "tlevc", "area", "areab", "areac", "tbf1", "tbf2", "tbr1", "tbr2",
    "tikf1", "tikf2", "tikr1", "tikr2", "tirb1", "tirb2", "tnc1", "tnc2", "tne1", "tne2", "tnf1", "tnf2", "tnr1", "tnr2", "trb1", "trb2", "trc1", "trc2", "tre1", "tre2", "trm1", "trm2",
    "tvaf1", "tvaf2", "tvar1", "tvar2", "ctc", "cte", "cts", "tvjc", "tvje", "tvjs", "titf1", "titf2", "ttf1", "ttf2", "ttr1", "ttr2", "tmje1", "tmje2", "tmjc1", "tmjc2", "tmjs1", "tmjs2",
    "tns1", "tns2", "tis1", "tis2", "tise1", "tise2", "tisc1", "tisc2", "tiss1", "tiss2",
];

fn map_bjt(list: &[(String, f64)], m: &BTreeMap<String, f64>, mtype: &str) -> Mapped {
    let ty = if mtype == "NPN" { "npn" } else { "pnp" };
    let level = m.get("level").copied().unwrap_or(1.0);
    if level != 1.0 {
        return Mapped::accurate_only(format!("BJT LEVEL={level} (not Gummel-Poon) is not in the live engine; Simulate runs it in ngspice."));
    }
    let mut pass = pass_through(list, "NPN", canon_bjt, BJT_LIVE);
    for (k, d) in [("is", 1e-16), ("bf", 100.0), ("br", 1.0)] {
        pass.p.entry(k.into()).or_insert(d);
    }
    let mut unsupported = vec![];
    let nz = |k: &str| m.get(k).map(|v| *v != 0.0 && v.is_finite()).unwrap_or(false);
    if pass.p.get("ptf").map(|v| *v != 0.0).unwrap_or(false) {
        unsupported.push("PTF excess phase".to_string());
    }
    if nz("rco") {
        unsupported.push("Kull quasi-saturation (RCO/VO/GAMMA/QCO)".into());
    }
    if nz("rth0") {
        unsupported.push("RTH0 self-heating".into());
    }
    if let Some(t) = pass.p.get("tlev") {
        if !matches!(*t as i32, 0 | 1 | 3) {
            unsupported.push(format!("TLEV={t}"));
        }
    }
    finish(ty, None, pass.p, unsupported, &ignored_note(&pass.ignored, "BJT"))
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
        assert_eq!(m.params["cjo"], 4e-12);
        assert_eq!(m.params["bv"], 100.0);
        let m = mapc(".model BAT D(IS=1u N=1 ISR=1n IKF=0.1 mfg=Vishay type=schottky)", "schottky");
        assert_eq!(m.class, "exact", "{m:?}");
        assert_eq!((m.params["isr"], m.params["ikf"]), (1e-9, 0.1));
        assert!(!m.params.contains_key("mfg"));
        assert_eq!(m.variant.as_deref(), Some("schottky"));
        // aliases fold onto the ngspice name, the last assignment wins
        let m = mapc(".model Z D(IS=1n VB=5.1 BV=5.6 CJ=1p MJ=.3 IBVL=1m NBVL=10 FOO=3)", "zener");
        assert_eq!((m.params["bv"], m.params["cjo"], m.params["m"]), (5.6, 1e-12, 0.3));
        assert_eq!(m.class, "approx");
        assert!(m.note.contains("IBVL") && m.note.contains("FOO"), "{}", m.note);
        let m = mapc(".model R D(IS=1n RSW=2 VP=1)", "diode");
        assert!(m.class == "approx" && m.note.contains("RSW") && m.note.contains("VP"), "{m:?}");
        let m = mapc(".model I D(Ron=1 Roff=1meg Vfwd=.6)", "diode");
        assert_eq!(m.class, "accurate-only");
        // TNOM passes through in °C (the engine scales like DIOtemp)
        let m = mapc(".model T D(IS=1e-14 N=1 TNOM=25 XTI=2 EG=0.69 TRS=1m)", "diode");
        assert_eq!((m.params["is"], m.params["tnom"], m.params["xti"], m.params["eg"]), (1e-14, 25.0, 2.0, 0.69));
        assert_eq!(m.class, "exact", "{m:?}");
        let m = mapc(".model L3 D(LEVEL=3 IS=1n)", "diode");
        assert_eq!(m.class, "approx");
    }

    #[test]
    fn bjt_mos_jfet() {
        let m = mapc(".model Q2N2222 NPN(IS=14.34f BF=255.9 VAF=74.03 NE=1.307 ISE=14.34f IKF=.2847 RC=1 CJC=7.306p TF=411.1p mfg=Philips)", "npn");
        assert_eq!(m.class, "exact", "{m:?}");
        assert_eq!((m.params["ise"], m.params["ikf"], m.params["rc"], m.params["tf"]), (14.34e-15, 0.2847, 1.0, 411.1e-12));
        let m = mapc(".model QK NPN(IS=1e-15 BF=100 VA=50 C2=1e-13 RCO=10 VO=2 GAMMA=1e-11 PTF=30 TNOM=25)", "npn");
        assert_eq!((m.params["vaf"], m.params["ise"], m.params["tnom"]), (50.0, 1e-13, 25.0));
        assert!(m.class == "approx" && m.note.contains("Kull") && m.note.contains("PTF"), "{m:?}");
        let m = mapc(".model Q1 NPN BF 20 RB 100 TF .1NS CJC 2PF", "npn");
        assert_eq!((m.params["bf"], m.params["rb"], m.params["cjc"]), (20.0, 100.0, 2e-12));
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
