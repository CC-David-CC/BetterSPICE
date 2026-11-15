//! Quick models: fit device parameters (docs/DEVICES.md) from a few datasheet numbers, and typical defaults for
//! every basic variant. Shared by the UI (bs-wasm), the CLI (`bspice parts quick`) and the MCP tools, so a user and
//! an AI get identical models (docs/ARCHITECTURE.md, "Draft parts and model assignment").
//!
//! All inputs and outputs are SI. Diode / BJT / MOSFET fits use the ngspice level-1 equations the engine uses, and
//! are exact at the given test point (the tests re-evaluate those equations and require < 1 % error).

use serde::Serialize;
use serde_json::{Map, Value};

/// Thermal voltage at 27 °C.
pub const VT: f64 = 0.025852;

/// Result of a fit: the `.bsc` device type, optional variant, parameters, and notes about assumptions made.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QuickModel {
    #[serde(rename = "type")]
    pub device: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    pub p: Map<String, Value>,
    /// One sentence per assumption ("n = 1.8 assumed: give vf2 at if2 to fit it").
    pub notes: Vec<String>,
}

/// A fit problem, worded like engine Diags: code, the field, a direct message and one fix.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QuickDiag {
    pub code: &'static str,
    pub field: String,
    pub message: String,
    pub fix: String,
}

impl std::fmt::Display for QuickDiag {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} {}: {} {}", self.code, self.field, self.message, self.fix)
    }
}

/// Kinds accepted by [`quick_model`] with their input fields (SI units). Used for help text and UI forms.
pub const QUICK_KINDS: &[(&str, &str)] = &[
    ("diode", "vf, if (test current) [, vf2, if2 | rs], vbr [, ibr], ir [, vr], trr, cj"),
    ("schottky", "vf, if [, vf2, if2 | rs], vbr, cj"),
    ("zener", "vz, iz, zz [, vf, if]"),
    ("tvs", "vbr [, ibr], vc, ipp [, cj]"),
    ("varactor", "cj (at 0 V) [, vbr]"),
    ("led", "vf, if [, color] [, vf2, if2 | rs]"),
    ("npn", "hfe, ic [, vce], vbe [, vbe_ic], vaf, cob, cib [, ft]"),
    ("pnp", "hfe, ic [, vce], vbe [, vbe_ic], vaf, cob, cib [, ft]"),
    ("nmos", "vth, rds_on, vgs [, lambda], ciss, crss | qg, id_max"),
    ("pmos", "vth, rds_on, vgs [, lambda], ciss, crss | qg, id_max (magnitudes)"),
    ("jfet", "vgs_off, idss [, polarity p]"),
    ("opamp", "gbw, slew [, vos, rail (headroom V), iq, avol_db, rout]"),
    ("comparator", "tpd [, hyst, opendrain]"),
    ("relay", "v_coil, r_coil | p_coil, v_pick, v_drop [, r_contact, t_op, t_rel, i_max, form]"),
    ("ind", "l [, dcr, isat]"),
    ("cap", "c [, esr, esl]"),
    ("switch", "ron [, roff]"),
    ("res", "r"),
];

fn num(f: &Map<String, Value>, k: &str) -> Option<f64> {
    f.get(k).and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))).filter(|x| x.is_finite())
}

fn need(f: &Map<String, Value>, kind: &str, k: &str, what: &str) -> Result<f64, QuickDiag> {
    num(f, k).ok_or_else(|| QuickDiag {
        code: "E_PARAM",
        field: k.to_string(),
        message: format!("{kind} quick model needs {k} ({what})."),
        fix: format!("Enter {k} from the datasheet."),
    })
}

fn positive(v: f64, k: &str, kind: &str, unit: &str) -> Result<f64, QuickDiag> {
    if v > 0.0 { Ok(v) } else {
        Err(QuickDiag { code: "E_PARAM", field: k.into(), message: format!("{kind}: {k} = {v} {unit} must be greater than 0."), fix: format!("Use the magnitude of {k}.") })
    }
}

fn put(p: &mut Map<String, Value>, k: &str, v: f64) {
    if v.is_finite() {
        p.insert(k.to_string(), Value::from(v));
    }
}

/// Diode forward voltage (level 1 with series resistance) at current i: solves V = n·Vt·ln(1 + (i)/is) + i·rs.
pub fn diode_vf(is: f64, n: f64, rs: f64, i: f64) -> f64 {
    n * VT * (i / is + 1.0).ln() + i * rs
}

/// Fits is (and n, rs when two points are given) so that the diode passes exactly through (vf, i).
fn fit_diode(f: &Map<String, Value>, kind: &str, n_default: f64, notes: &mut Vec<String>) -> Result<(f64, f64, f64), QuickDiag> {
    let vf = positive(need(f, kind, "vf", "forward voltage")?, "vf", kind, "V")?;
    let i1 = positive(num(f, "if").unwrap_or(if kind == "led" { 0.02 } else { 0.01 }), "if", kind, "A")?;
    if num(f, "if").is_none() {
        notes.push(format!("if = {} A assumed as the vf test current.", i1));
    }
    let mut rs = num(f, "rs").unwrap_or(if kind == "led" { 2.0 } else { 0.0 });
    let mut n = num(f, "n").unwrap_or(n_default);
    if let (Some(v2), Some(i2)) = (num(f, "vf2"), num(f, "if2")) {
        if i2 > 0.0 && (i2 - i1).abs() > 1e-15 && num(f, "n").is_none() {
            // two points: with the given (or zero) rs, n from the slope of the junction voltage
            let dv = (v2 - i2 * rs) - (vf - i1 * rs);
            let nn = dv / (VT * (i2 / i1).ln());
            if nn > 0.3 && nn < 10.0 {
                n = nn;
            } else {
                // too steep or shallow for n alone: keep n, explain the slope with rs
                let r = ((v2 - vf) - n * VT * (i2 / i1).ln()) / (i2 - i1);
                if r > 0.0 {
                    rs = r;
                }
                notes.push(format!("vf2/if2 fitted as series resistance rs = {:.4} Ω with n = {}.", rs, n));
            }
        }
    } else if num(f, "n").is_none() {
        notes.push(format!("n = {} assumed. Give vf2 at if2 to fit it.", n));
    }
    let vj = vf - i1 * rs;
    if vj <= 0.0 {
        return Err(QuickDiag { code: "E_PARAM", field: "rs".into(), message: format!("{kind}: rs = {rs} Ω drops more than vf = {vf} V at if = {i1} A."), fix: "Lower rs or check vf / if.".into() });
    }
    let is = i1 / ((vj / (n * VT)).exp() - 1.0);
    Ok((is, n, rs))
}

/// Fits a quick model for `kind` (see [`QUICK_KINDS`]) from datasheet basics in `fields` (SI numbers).
pub fn quick_model(kind: &str, fields: &Map<String, Value>) -> Result<QuickModel, QuickDiag> {
    let f = fields;
    let mut p = Map::new();
    let mut notes = Vec::new();
    let mut variant: Option<String> = None;
    let device: &str;
    match kind {
        "diode" | "rectifier" | "signal" | "schottky" => {
            device = "diode";
            let schottky = kind == "schottky";
            let n0 = if schottky { 1.05 } else if kind == "signal" { 1.75 } else { 1.8 };
            let (is, n, rs) = fit_diode(f, kind, n0, &mut notes)?;
            put(&mut p, "is", is);
            put(&mut p, "n", n);
            put(&mut p, "rs", rs);
            if let Some(bv) = num(f, "vbr") {
                put(&mut p, "bv", positive(bv.abs(), "vbr", kind, "V")?);
                put(&mut p, "ibv", num(f, "ibr").unwrap_or(1e-3));
            }
            if let Some(trr) = num(f, "trr") {
                put(&mut p, "tt", trr / 1.5);
                notes.push("tt = trr / 1.5 (typical for a soft-recovery measurement).".into());
            }
            if let Some(cj) = num(f, "cj") {
                put(&mut p, "cj0", cj);
            }
            variant = Some(if schottky { "schottky".into() } else if kind == "signal" { "signal".into() } else { "rectifier".into() });
        }
        "zener" => {
            device = "diode";
            variant = Some("zener".into());
            let vz = positive(need(f, kind, "vz", "zener voltage")?, "vz", kind, "V")?;
            let iz = positive(num(f, "iz").unwrap_or(5e-3), "iz", kind, "A")?;
            let zz = num(f, "zz").unwrap_or(5.0).max(0.0);
            // forward side
            let vf = num(f, "vf").unwrap_or(0.8);
            let iff = num(f, "if").unwrap_or(0.01);
            let n = 1.5;
            let is = iff / ((vf / (n * VT)).exp() - 1.0);
            // breakdown: ngspice level 1 reaches ibv at V = bv; series rs adds iz·rs
            let rs = zz;
            put(&mut p, "is", is);
            put(&mut p, "n", n);
            put(&mut p, "rs", rs);
            put(&mut p, "bv", vz - iz * rs);
            put(&mut p, "ibv", iz);
            notes.push(format!("bv = vz − iz·zz = {:.4} V so the voltage at iz equals vz with rs = zz.", vz - iz * rs));
        }
        "tvs" => {
            device = "diode";
            variant = Some("tvs".into());
            let vbr = positive(need(f, kind, "vbr", "breakdown voltage")?, "vbr", kind, "V")?;
            let ibr = num(f, "ibr").unwrap_or(1e-3);
            let vc = need(f, kind, "vc", "clamping voltage at ipp")?;
            let ipp = positive(need(f, kind, "ipp", "peak pulse current")?, "ipp", kind, "A")?;
            let rs = ((vc - vbr) / ipp).max(0.0);
            put(&mut p, "is", 1e-12);
            put(&mut p, "n", 1.5);
            put(&mut p, "rs", rs);
            put(&mut p, "bv", vbr - ibr * rs);
            put(&mut p, "ibv", ibr);
            if let Some(cj) = num(f, "cj") { put(&mut p, "cj0", cj); }
        }
        "varactor" => {
            device = "diode";
            variant = Some("varactor".into());
            put(&mut p, "cj0", positive(need(f, kind, "cj", "junction capacitance at 0 V")?, "cj", kind, "F")?);
            put(&mut p, "is", 1e-14);
            put(&mut p, "n", 1.0);
            put(&mut p, "bv", num(f, "vbr").unwrap_or(30.0));
        }
        "led" => {
            device = "led";
            let color = f.get("color").and_then(|v| v.as_str()).unwrap_or("red").to_string();
            let n0 = match color.as_str() { "blue" | "white" | "green" => 2.6, "ir" | "infrared" => 1.5, _ => 1.9 };
            let (is, n, rs) = fit_diode(f, "led", n0, &mut notes)?;
            put(&mut p, "is", is);
            put(&mut p, "n", n);
            put(&mut p, "rs", rs);
            p.insert("color".into(), Value::from(color));
        }
        "npn" | "pnp" | "darlington" => {
            device = if kind == "pnp" { "pnp" } else { "npn" };
            if kind == "darlington" { variant = Some("darlington".into()); }
            let hfe = positive(need(f, kind, "hfe", "DC current gain")?, "hfe", kind, "")?;
            let ic = num(f, "ic").map(f64::abs).unwrap_or(0.01);
            let vce = num(f, "vce").map(f64::abs).unwrap_or(5.0);
            let vaf = num(f, "vaf").unwrap_or(100.0);
            // ngspice GP (simplified, forward active): Ic = is·exp(Vbe/Vt)·(1 + Vce/Vaf); beta_eff = bf·(1 + Vce/Vaf)
            let early = 1.0 + vce / vaf;
            put(&mut p, "bf", hfe / early);
            put(&mut p, "vaf", vaf);
            if num(f, "vaf").is_none() { notes.push("vaf = 100 V assumed (typical small-signal BJT).".into()); }
            let vbe = num(f, "vbe").map(f64::abs).unwrap_or(if kind == "darlington" { 1.3 } else { 0.65 });
            let vbe_ic = num(f, "vbe_ic").map(f64::abs).unwrap_or(ic);
            let nvt = if kind == "darlington" { 2.0 * VT } else { VT };
            put(&mut p, "is", vbe_ic / ((vbe / nvt).exp() * early));
            if let Some(c) = num(f, "cob") { put(&mut p, "cjc", c); }
            if let Some(c) = num(f, "cib") { put(&mut p, "cje", c); }
            // transit time from the transition frequency (Gummel-Poon TF; fT ≈ 1 / (2π TF) at currents well above the junction-capacitance knee)
            if let Some(ft) = num(f, "ft").filter(|v| *v > 0.0) { put(&mut p, "tf", 1.0 / (2.0 * std::f64::consts::PI * ft)); }
            put(&mut p, "br", 1.0);
        }
        "nmos" | "pmos" => {
            device = kind;
            let vth = positive(need(f, kind, "vth", "gate threshold voltage")?.abs(), "vth", kind, "V")?;
            let rds = positive(need(f, kind, "rds_on", "on-resistance")?, "rds_on", kind, "Ω")?;
            let vgs = num(f, "vgs").map(f64::abs).unwrap_or(10.0);
            if vgs <= vth {
                return Err(QuickDiag { code: "E_PARAM", field: "vgs".into(), message: format!("{kind}: rds_on is quoted at |vgs| = {vgs} V, not above |vth| = {vth} V."), fix: "Use the R_DS(on) row measured at a gate voltage above threshold.".into() });
            }
            let lambda = num(f, "lambda").unwrap_or(0.01);
            // level 1 triode at small Vds: 1/Rds = kp·(Vgs − Vth)
            put(&mut p, "vto", if kind == "nmos" { vth } else { -vth });
            put(&mut p, "kp", 1.0 / (rds * (vgs - vth)));
            put(&mut p, "lambda", lambda);
            let ciss = num(f, "ciss").or_else(|| num(f, "qg").map(|q| q / vgs));
            let crss = num(f, "crss").or_else(|| ciss.map(|c| c * 0.1));
            if let (Some(ci), Some(cr)) = (ciss, crss) {
                put(&mut p, "cgs", (ci - cr).max(0.0));
                put(&mut p, "cgd", cr);
                if num(f, "ciss").is_none() { notes.push("ciss ≈ qg / vgs (charge-based estimate).".into()); }
            }
            let power = num(f, "id_max").map_or(false, |i| i.abs() >= 1.0);
            if power {
                variant = Some("power".into());
                p.insert("bodyDiode".into(), Value::from(1));
            } else {
                variant = Some("enh".into());
            }
        }
        "jfet" | "njf" | "pjf" => {
            let pch = kind == "pjf" || f.get("polarity").and_then(|v| v.as_str()) == Some("p");
            device = if pch { "pjf" } else { "njf" };
            let voff = need(f, kind, "vgs_off", "cut-off voltage")?;
            let idss = positive(need(f, kind, "idss", "zero-gate drain current")?.abs(), "idss", kind, "A")?;
            if voff == 0.0 {
                return Err(QuickDiag { code: "E_PARAM", field: "vgs_off".into(), message: format!("{kind}: vgs_off must not be 0 V."), fix: "Enter V_GS(off) with its sign (negative for N-channel).".into() });
            }
            let vto = if pch { voff.abs() } else { -voff.abs() };
            put(&mut p, "vto", vto);
            put(&mut p, "beta", idss / (vto * vto));
            put(&mut p, "lambda", num(f, "lambda").unwrap_or(0.0));
        }
        "opamp" => {
            device = "opamp";
            variant = Some(if num(f, "rail").is_some() || num(f, "iq").is_some() { "5pin".into() } else { "3pin".into() });
            put(&mut p, "gbw", positive(need(f, kind, "gbw", "gain-bandwidth product")?, "gbw", kind, "Hz")?);
            put(&mut p, "slew", positive(need(f, kind, "slew", "slew rate in V/s")?, "slew", kind, "V/s")?);
            put(&mut p, "gain", num(f, "avol_db").map(|db| 10f64.powf(db / 20.0)).unwrap_or(1e5));
            put(&mut p, "vos", num(f, "vos").unwrap_or(0.0));
            put(&mut p, "rail", num(f, "rail").unwrap_or(0.0).max(0.0));
            put(&mut p, "iq", num(f, "iq").unwrap_or(1e-3));
            put(&mut p, "rout", num(f, "rout").unwrap_or(50.0));
        }
        "comparator" => {
            device = "comparator";
            put(&mut p, "tpd", positive(need(f, kind, "tpd", "propagation delay")?, "tpd", kind, "s")?);
            put(&mut p, "hyst", num(f, "hyst").unwrap_or(0.0));
            put(&mut p, "opendrain", num(f, "opendrain").unwrap_or(0.0));
        }
        "relay" => {
            // the relay part (DEVICES_EXT A1): pick-up and drop-out are judged on the coil current with hysteresis, so the
            // contact makes at the must-operate voltage on the way up and holds until the coil falls below the much lower
            // must-release voltage. A voltage-controlled switch follows a smooth law between voff and von with no memory, so
            // it was half closed in between both ways and closed at the same coil voltage up and down.
            let vcoil = positive(need(f, kind, "v_coil", "nominal coil voltage")?, "v_coil", kind, "V")?;
            let vpick = num(f, "v_pick").unwrap_or(0.75 * vcoil);
            let vdrop = num(f, "v_drop").unwrap_or(0.1 * vcoil);
            if vdrop >= vpick {
                return Err(QuickDiag { code: "E_PARAM", field: "v_drop".into(), message: format!("relay: drop-out {vdrop} V is not below pick-up {vpick} V."), fix: "Check the Must Operate / Must Release columns.".into() });
            }
            let form = f.get("form").and_then(|v| v.as_str()).map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default();
            let (dev, var) = match form.as_str() {
                "" | "spdt" | "1c" | "form c" => ("relay", "spdt"),
                "spst" | "spst_no" | "1a" | "form a" => ("relay", "spst_no"),
                "spst_nc" | "1b" | "form b" => ("relay", "spst_nc"),
                "dpst" | "dpst_no" | "2a" => ("relay", "dpst_no"),
                "dpdt" | "2c" => ("relay", "dpdt"),
                "4pdt" | "4c" => ("relay", "4pdt"),
                "reed" => ("relay", "reed"),
                "latching" => ("relay_latch", "single_coil"),
                other => {
                    return Err(QuickDiag { code: "E_PARAM", field: "form".into(), message: format!("relay: contact form \"{other}\" is not known."), fix: "Use spst, spst_nc, spdt, dpst, dpdt, 4pdt, reed or latching (or 1A, 1B, 1C, 2A, 2C).".into() });
                }
            };
            device = dev;
            variant = Some(var.into());
            put(&mut p, "vcoil", vcoil);
            // coil resistance, or the nominal coil power P: R = vcoil^2 / P (DEVICES_EXT A1 quick fields)
            if let Some(r) = num(f, "r_coil") {
                put(&mut p, "rcoil", positive(r, "r_coil", kind, "Ω")?);
            } else if let Some(pw) = num(f, "p_coil") {
                put(&mut p, "rcoil", vcoil * vcoil / positive(pw, "p_coil", kind, "W")?);
            } else {
                notes.push(format!("r_coil not given: the coil keeps the part's default resistance ({} Ω). Pick-up and drop-out are judged on the coil current, so give the datasheet coil resistance.", if dev == "relay_latch" { 125 } else if var == "reed" { 500 } else { 70 }));
            }
            put(&mut p, "vpick", vpick);
            if dev == "relay" {
                put(&mut p, "vdrop", vdrop);
            } else {
                notes.push("A latching relay holds its contacts with the coil unpowered: v_drop does not apply, a reverse pulse of v_pick resets it.".into());
            }
            put(&mut p, "ron", num(f, "r_contact").unwrap_or(0.05));
            if let Some(i) = num(f, "i_max") { put(&mut p, "imax", positive(i, "i_max", kind, "A")?); }
            for (k, key) in [("t_op", "t_op"), ("t_rel", "t_rel")] {
                if let Some(t) = num(f, k) {
                    if dev == "relay" || key == "t_op" { put(&mut p, key, positive(t, k, kind, "s")?); }
                }
            }
        }
        "ind" | "inductor" => {
            device = "ind";
            put(&mut p, "l", positive(need(f, kind, "l", "inductance")?, "l", kind, "H")?);
            put(&mut p, "dcr", num(f, "dcr").unwrap_or(0.0));
            if let Some(i) = num(f, "isat") { put(&mut p, "isat", i); notes.push("isat is kept with the part. The live inductor is linear (saturation warning only).".into()); }
        }
        "cap" | "capacitor" => {
            device = "cap";
            put(&mut p, "c", positive(need(f, kind, "c", "capacitance")?, "c", kind, "F")?);
            put(&mut p, "esr", num(f, "esr").unwrap_or(0.0));
            if let Some(l) = num(f, "esl") { put(&mut p, "esl", l); notes.push("esl is kept with the part. Add a series inductor to simulate self-resonance.".into()); }
        }
        "switch" => {
            device = "switch";
            put(&mut p, "ron", positive(need(f, kind, "ron", "on resistance")?, "ron", kind, "Ω")?);
            put(&mut p, "roff", num(f, "roff").unwrap_or(1e9));
            put(&mut p, "closed", num(f, "closed").unwrap_or(1.0));
        }
        "res" | "resistor" => {
            device = "res";
            put(&mut p, "r", positive(need(f, kind, "r", "resistance")?, "r", kind, "Ω")?);
        }
        other => {
            return Err(QuickDiag {
                code: "E_PARAM",
                field: "kind".into(),
                message: format!("\"{other}\" has no quick model. Known kinds: {}.", QUICK_KINDS.iter().map(|k| k.0).collect::<Vec<_>>().join(", ")),
                fix: "Pick one of the listed kinds.".into(),
            })
        }
    }
    Ok(QuickModel { device: device.to_string(), variant, p, notes })
}

fn obj(pairs: &[(&str, Value)]) -> Map<String, Value> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
}

/// Typical parameters for a basic variant of a device type (docs/DEVICES.md types and variants).
/// Returns None for an unknown type / variant pair. `variant` None = the type's default.
pub fn basic_defaults(device: &str, variant: Option<&str>) -> Option<Map<String, Value>> {
    use serde_json::json;
    let v = variant.unwrap_or("");
    Some(match (device, v) {
        ("res", _) => obj(&[("r", json!(1000))]),
        ("cap", "" | "ideal") => obj(&[("c", json!(1e-6))]),
        ("cap", "electrolytic") => obj(&[("c", json!(100e-6)), ("esr", json!(0.1))]),
        ("cap", "ceramic") => obj(&[("c", json!(100e-9)), ("esr", json!(0.005))]),
        ("ind", "" | "ideal") => obj(&[("l", json!(1e-3))]),
        ("ind", "dcr" | "power") => obj(&[("l", json!(10e-6)), ("dcr", json!(0.02)), ("isat", json!(3.0))]),
        ("pot", _) => obj(&[("r", json!(10000)), ("pos", json!(0.5))]),
        ("xfmr", _) => obj(&[("lp", json!(1e-3)), ("ratio", json!(1)), ("k", json!(0.999))]),
        ("switch", _) => obj(&[("closed", json!(1)), ("ron", json!(0.01)), ("roff", json!(1e9))]),
        ("vswitch", "" | "spst" | "spdt" | "dpdt" | "latching") => obj(&[("von", json!(9)), ("voff", json!(1.2)), ("ron", json!(0.05)), ("roff", json!(1e9))]),
        // the relay part's own keys and defaults (DEVICES_EXT A1): must-operate 0.75 vcoil, must-release 0.1 vcoil
        ("relay", "reed") => obj(&[("vcoil", json!(5)), ("rcoil", json!(500)), ("vpick", json!(3.75)), ("vdrop", json!(0.5)), ("ron", json!(0.15)), ("t_op", json!(0.5e-3)), ("t_rel", json!(0.1e-3))]),
        ("relay", "" | "spst" | "spst_no" | "spst_nc" | "spdt" | "dpst_no" | "dpdt" | "4pdt") => obj(&[("vcoil", json!(5)), ("rcoil", json!(70)), ("vpick", json!(3.75)), ("vdrop", json!(0.5)), ("ron", json!(0.05)), ("t_op", json!(5e-3)), ("t_rel", json!(3e-3))]),
        ("fuse", _) => obj(&[("r", json!(0.01)), ("itrip", json!(1))]),
        ("vdc", _) => obj(&[("v", json!(5))]),
        ("vsin", _) => obj(&[("amp", json!(5)), ("freq", json!(50)), ("offset", json!(0)), ("phase", json!(0))]),
        ("vpulse", _) => obj(&[("v1", json!(0)), ("v2", json!(5)), ("delay", json!(0)), ("rise", json!(1e-9)), ("fall", json!(1e-9)), ("width", json!(5e-6)), ("period", json!(1e-5))]),
        ("idc", _) => obj(&[("i", json!(1e-3))]),
        ("battery", _) => obj(&[("v", json!(3.7)), ("r", json!(0.05)), ("capacity_ah", json!(2))]),
        ("diode", "" | "rectifier") => obj(&[("is", json!(7e-9)), ("n", json!(1.98)), ("rs", json!(0.042)), ("bv", json!(1000)), ("cj0", json!(2.6e-11))]),
        ("diode", "signal") => obj(&[("is", json!(2.52e-9)), ("n", json!(1.752)), ("rs", json!(0.568)), ("bv", json!(100)), ("cj0", json!(4e-12)), ("tt", json!(2e-8))]),
        ("diode", "schottky") => obj(&[("is", json!(3e-5)), ("n", json!(1.05)), ("rs", json!(0.03)), ("bv", json!(40)), ("cj0", json!(1.1e-10))]),
        ("diode", "zener") => obj(&[("is", json!(1e-14)), ("n", json!(1.5)), ("rs", json!(5)), ("bv", json!(5.075)), ("ibv", json!(5e-3))]),
        ("diode", "tvs") => obj(&[("is", json!(1e-12)), ("n", json!(1.5)), ("rs", json!(0.04)), ("bv", json!(6.7)), ("ibv", json!(1e-3)), ("cj0", json!(1e-9))]),
        ("diode", "varactor") => obj(&[("is", json!(1e-14)), ("n", json!(1)), ("bv", json!(30)), ("cj0", json!(30e-12))]),
        ("led", "" | "red") => obj(&[("is", json!(1e-18)), ("n", json!(1.9)), ("rs", json!(2)), ("color", json!("red"))]),
        ("led", c @ ("green" | "blue" | "white" | "yellow")) => {
            let (is, n) = match c { "yellow" => (1e-18, 2.0), "green" => (1e-22, 2.4), _ => (1e-24, 2.6) };
            obj(&[("is", json!(is)), ("n", json!(n)), ("rs", json!(3)), ("color", json!(c))])
        }
        ("npn", "" | "default") => obj(&[("is", json!(6.734e-15)), ("bf", json!(200)), ("br", json!(0.74)), ("vaf", json!(74)), ("cje", json!(4.5e-12)), ("cjc", json!(3.6e-12))]),
        ("pnp", "" | "default") => obj(&[("is", json!(1.41e-15)), ("bf", json!(180)), ("br", json!(5)), ("vaf", json!(18.7)), ("cje", json!(8e-12)), ("cjc", json!(5e-12))]),
        ("npn" | "pnp", "darlington") => obj(&[("is", json!(1e-12)), ("bf", json!(1000)), ("vaf", json!(100))]),
        ("nmos", "" | "enh") => obj(&[("vto", json!(1.3)), ("kp", json!(0.2)), ("lambda", json!(0.02)), ("cgs", json!(2e-11)), ("cgd", json!(6e-12))]),
        // the power, GaN and SiC symbols place a VDMOS fitted to one datasheet each (ui/src/editor/symbols/catalog.ts
        // MOS_POWER_N IRLZ44N, MOS_GAN_N EPC2045, MOS_SIC_N C3M0060065D, MOS_POWER_P IRF5305): the same values here
        ("nmos", "power") => obj(&[
            ("vdmos", json!(1)), ("vto", json!(1.5)), ("kp", json!(20)), ("lambda", json!(0.01)), ("rd", json!(0.007)), ("rs", json!(0.003)), ("rg", json!(1.5)),
            ("cgs", json!(1.55e-9)), ("cgdmin", json!(4e-11)), ("cgdmax", json!(2.9e-9)), ("a", json!(0.4)), ("is", json!(1e-12)), ("cjo", json!(1.4e-9)), ("vj", json!(0.8)), ("m", json!(0.5)), ("tt", json!(8e-9)),
        ]),
        ("nmos", "gan") => obj(&[
            ("vdmos", json!(1)), ("vto", json!(1.4)), ("kp", json!(32)), ("mtriode", json!(2)), ("rd", json!(0.001)), ("rs", json!(0.0003)), ("rg", json!(0.6)),
            ("cgs", json!(7.6e-10)), ("cgdmin", json!(1e-12)), ("cgdmax", json!(2e-10)), ("a", json!(0.63)), ("is", json!(1e-28)), ("n", json!(2)), ("cjo", json!(8e-10)), ("vj", json!(5)), ("m", json!(0.38)),
        ]),
        ("nmos", "sic") => obj(&[
            ("vdmos", json!(1)), ("vto", json!(2.3)), ("kp", json!(0.5)), ("mtriode", json!(4)), ("rd", json!(0.012)), ("rs", json!(0.005)), ("rg", json!(3)),
            ("cgs", json!(1.01e-9)), ("cgdmin", json!(6e-12)), ("cgdmax", json!(1.2e-9)), ("a", json!(0.25)), ("is", json!(1e-25)), ("n", json!(3.2)), ("cjo", json!(6e-10)), ("vj", json!(3)), ("m", json!(0.4)), ("tt", json!(5e-9)),
        ]),
        ("nmos", "dep") => obj(&[("vto", json!(-2)), ("kp", json!(0.05)), ("lambda", json!(0.02))]),
        ("nmos", "4pin") => obj(&[("vto", json!(0.7)), ("kp", json!(2e-4)), ("lambda", json!(0.02))]),
        ("pmos", "" | "enh") => obj(&[("vto", json!(-1.0)), ("kp", json!(0.1)), ("lambda", json!(0.02)), ("cgs", json!(5e-11)), ("cgd", json!(1e-11))]),
        ("pmos", "power" | "gan" | "sic") => obj(&[
            ("vdmos", json!(1)), ("vto", json!(-3)), ("kp", json!(8)), ("lambda", json!(0.01)), ("rd", json!(0.025)), ("rs", json!(0.005)), ("rg", json!(1.5)),
            ("cgs", json!(9.5e-10)), ("cgdmin", json!(6e-11)), ("cgdmax", json!(2e-9)), ("a", json!(0.15)), ("is", json!(1e-12)), ("cjo", json!(1.5e-9)), ("vj", json!(0.8)), ("m", json!(0.5)), ("tt", json!(1e-8)),
        ]),
        ("pmos", "dep") => obj(&[("vto", json!(2)), ("kp", json!(0.05)), ("lambda", json!(0.02))]),
        ("pmos", "4pin") => obj(&[("vto", json!(-0.7)), ("kp", json!(1e-4)), ("lambda", json!(0.02))]),
        ("njf", _) => obj(&[("vto", json!(-2)), ("beta", json!(1.5e-3)), ("lambda", json!(0.005))]),
        ("pjf", _) => obj(&[("vto", json!(2)), ("beta", json!(1.5e-3)), ("lambda", json!(0.005))]),
        ("igbt", _) => obj(&[("vth", json!(5)), ("kp", json!(1)), ("vce_sat", json!(1.5))]),
        ("opamp", "" | "3pin" | "ideal") => obj(&[("gain", json!(1e6)), ("gbw", json!(1e7)), ("slew", json!(1e7)), ("vos", json!(0)), ("rail", json!(0)), ("rout", json!(1))]),
        ("opamp", "5pin" | "general" | "8pin" | "sd") => obj(&[("gain", json!(1e5)), ("gbw", json!(1e6)), ("slew", json!(5e5)), ("vos", json!(2e-3)), ("rail", json!(1.5)), ("iq", json!(5e-4)), ("rout", json!(50))]),
        ("opamp", "rail-to-rail" | "rrio") => obj(&[("gain", json!(1e5)), ("gbw", json!(5e6)), ("slew", json!(3e6)), ("vos", json!(5e-4)), ("rail", json!(0.02)), ("iq", json!(1e-3)), ("rout", json!(30))]),
        ("comparator", _) => obj(&[("hyst", json!(0)), ("tpd", json!(1e-7)), ("opendrain", json!(0))]),
        ("vref", "" | "series") => obj(&[("v", json!(2.5)), ("rout", json!(0.1))]),
        ("vref", "shunt") => obj(&[("v", json!(2.495)), ("rout", json!(0.2))]),
        ("timer555", _) => Map::new(),
        ("reg", "" | "ldo") => obj(&[("kind", json!("ldo")), ("vset", json!(3.3)), ("vdo", json!(0.25)), ("rout", json!(0.05)), ("iq", json!(5.5e-5)), ("ilim", json!(0.75)), ("psrr_db", json!(65))]),
        ("reg", k @ ("buck" | "boost" | "buckboost")) => obj(&[("kind", json!(k)), ("vset", json!(if k == "boost" { 12 } else { 5 })), ("eff", json!(0.9)), ("fsw", json!(5e5)), ("ripple", json!(0.01)), ("tau", json!(2e-5)), ("ilim", json!(2))]),
        ("reg", "chargepump") => obj(&[("kind", json!("chargepump")), ("mult", json!(-1)), ("rout", json!(50)), ("iq", json!(1e-4)), ("ilim", json!(0.1))]),
        ("not" | "and" | "or" | "nand" | "nor" | "xor" | "dff", _) => obj(&[("vdd", json!(5)), ("tpd", json!(1e-8))]),
        ("counter4", _) => obj(&[("vdd", json!(5))]),
        ("pwmgen", _) => obj(&[("freq", json!(1e5)), ("vramp_lo", json!(0)), ("vramp_hi", json!(1)), ("vhi", json!(5)), ("rout", json!(10)), ("tr", json!(1e-8))]),
        ("ctrl", _) => obj(&[("inputs", json!(2)), ("outputs", json!(2)), ("fs", json!(1e5)), ("bits", json!(12)), ("vref", json!(3.3)), ("vhi", json!(3.3)), ("rout", json!(50)), ("tr", json!(1e-8))]),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn m(v: serde_json::Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }
    fn g(q: &QuickModel, k: &str) -> f64 {
        q.p[k].as_f64().unwrap()
    }
    fn close(a: f64, b: f64, rel: f64) -> bool {
        (a - b).abs() <= rel * b.abs().max(1e-30)
    }

    #[test]
    fn diode_reproduces_vf_at_if() {
        let q = quick_model("diode", &m(json!({"vf": 1.0, "if": 1.0, "vbr": 1000, "trr": 3e-6}))).unwrap();
        let vf = diode_vf(g(&q, "is"), g(&q, "n"), g(&q, "rs"), 1.0);
        assert!(close(vf, 1.0, 0.01), "vf {vf}");
        assert_eq!(g(&q, "bv"), 1000.0);
        assert!(close(g(&q, "tt"), 2e-6, 1e-9));
    }

    #[test]
    fn diode_two_points_fit_n() {
        // generate data from a known diode, fit, compare
        let (is, n) = (2.52e-9, 1.752);
        let v1 = diode_vf(is, n, 0.0, 1e-3);
        let v2 = diode_vf(is, n, 0.0, 10e-3);
        let q = quick_model("signal", &m(json!({"vf": v1, "if": 1e-3, "vf2": v2, "if2": 10e-3}))).unwrap();
        assert!(close(g(&q, "n"), n, 0.01), "n {}", g(&q, "n"));
        assert!(close(diode_vf(g(&q, "is"), g(&q, "n"), g(&q, "rs"), 10e-3), v2, 0.01));
    }

    #[test]
    fn schottky_and_led() {
        let q = quick_model("schottky", &m(json!({"vf": 0.45, "if": 1.0, "rs": 0.03}))).unwrap();
        assert!(close(diode_vf(g(&q, "is"), g(&q, "n"), g(&q, "rs"), 1.0), 0.45, 0.01));
        assert_eq!(q.variant.as_deref(), Some("schottky"));
        let l = quick_model("led", &m(json!({"vf": 2.0, "if": 0.02, "color": "red"}))).unwrap();
        assert!(close(diode_vf(g(&l, "is"), g(&l, "n"), g(&l, "rs"), 0.02), 2.0, 0.01));
        assert_eq!(l.device, "led");
    }

    #[test]
    fn zener_voltage_at_iz() {
        let q = quick_model("zener", &m(json!({"vz": 5.1, "iz": 5e-3, "zz": 60}))).unwrap();
        // level 1: V(ibv) = bv, plus the rs drop
        let v = g(&q, "bv") + g(&q, "ibv") * g(&q, "rs");
        assert!(close(v, 5.1, 0.01), "v {v}");
    }

    #[test]
    fn bjt_reproduces_vbe_and_hfe() {
        let q = quick_model("npn", &m(json!({"hfe": 200, "ic": 0.01, "vce": 1.0, "vbe": 0.7, "vaf": 74}))).unwrap();
        let early = 1.0 + 1.0 / 74.0;
        let ic = g(&q, "is") * (0.7f64 / VT).exp() * early;
        assert!(close(ic, 0.01, 0.01), "ic {ic}");
        assert!(close(g(&q, "bf") * early, 200.0, 0.01));
        assert!(q.p.get("tf").is_none());
        let f = quick_model("npn", &m(json!({"hfe": 200, "ft": 300e6}))).unwrap();
        assert!(close(g(&f, "tf"), 1.0 / (2.0 * std::f64::consts::PI * 300e6), 1e-9));
    }

    #[test]
    fn mosfet_reproduces_rds_on() {
        let q = quick_model("nmos", &m(json!({"vth": 1.5, "rds_on": 0.025, "vgs": 5, "ciss": 1.7e-9, "crss": 1.5e-10, "id_max": 47}))).unwrap();
        // level 1 triode, small vds: Id = kp((vgs - vto) vds - vds^2/2)(1 + lambda vds)
        let (kp, vto, lam) = (g(&q, "kp"), g(&q, "vto"), g(&q, "lambda"));
        let vds = 1e-4;
        let id = kp * ((5.0 - vto) * vds - vds * vds / 2.0) * (1.0 + lam * vds);
        assert!(close(vds / id, 0.025, 0.01), "rds {}", vds / id);
        assert_eq!(q.variant.as_deref(), Some("power"));
        assert!(close(g(&q, "cgs"), 1.55e-9, 1e-6));
        let p = quick_model("pmos", &m(json!({"vth": -0.9, "rds_on": 0.05, "vgs": -4.5}))).unwrap();
        assert!(g(&p, "vto") < 0.0);
    }

    #[test]
    fn jfet_idss() {
        let q = quick_model("jfet", &m(json!({"vgs_off": -2.0, "idss": 3e-3}))).unwrap();
        // saturation at Vgs = 0: Id = beta * vto^2
        assert!(close(g(&q, "beta") * g(&q, "vto").powi(2), 3e-3, 0.01));
    }

    #[test]
    fn opamp_relay_passives() {
        let o = quick_model("opamp", &m(json!({"gbw": 3e6, "slew": 1.3e7, "rail": 1.5, "iq": 1.4e-3}))).unwrap();
        assert_eq!(o.variant.as_deref(), Some("5pin"));
        assert_eq!(g(&o, "gbw"), 3e6);
        // a relay is the relay part, whose coil-current hysteresis holds the contact between drop-out and pick-up
        let r = quick_model("relay", &m(json!({"v_coil": 12, "r_coil": 400, "v_pick": 9, "v_drop": 1.2}))).unwrap();
        assert_eq!((r.device.as_str(), r.variant.as_deref()), ("relay", Some("spdt")));
        assert_eq!((g(&r, "vcoil"), g(&r, "rcoil"), g(&r, "vpick"), g(&r, "vdrop")), (12.0, 400.0, 9.0, 1.2));
        let r = quick_model("relay", &m(json!({"v_coil": 5, "r_coil": 125, "form": "1A", "t_op": 0.01}))).unwrap();
        assert_eq!((r.variant.as_deref(), g(&r, "vpick"), g(&r, "vdrop"), g(&r, "t_op")), (Some("spst_no"), 3.75, 0.5, 0.01));
        let l = quick_model("relay", &m(json!({"v_coil": 5, "r_coil": 125, "form": "latching"}))).unwrap();
        assert_eq!((l.device.as_str(), l.p.get("vdrop")), ("relay_latch", None));
        assert_eq!(quick_model("relay", &m(json!({"v_coil": 5, "form": "3x"}))).unwrap_err().field, "form");
        assert_eq!(g(&quick_model("relay", &m(json!({"v_coil": 12, "p_coil": 0.36}))).unwrap(), "rcoil"), 400.0);
        assert_eq!(basic_defaults("relay", Some("spdt")).unwrap().get("vpick"), Some(&json!(3.75)));
        let bad = quick_model("relay", &m(json!({"v_coil": 12, "v_pick": 1, "v_drop": 2}))).unwrap_err();
        assert_eq!(bad.field, "v_drop");
        assert_eq!(g(&quick_model("ind", &m(json!({"l": 1e-5, "dcr": 0.02, "isat": 3}))).unwrap(), "dcr"), 0.02);
        assert_eq!(g(&quick_model("cap", &m(json!({"c": 1e-4, "esr": 0.1}))).unwrap(), "esr"), 0.1);
        assert_eq!(g(&quick_model("switch", &m(json!({"ron": 0.1}))).unwrap(), "ron"), 0.1);
    }

    #[test]
    fn errors_name_the_field() {
        let e = quick_model("diode", &m(json!({"if": 1}))).unwrap_err();
        assert_eq!(e.field, "vf");
        assert_eq!(e.message, "diode quick model needs vf (forward voltage).");
        let e = quick_model("nmos", &m(json!({"vth": 2, "rds_on": 0.1, "vgs": 1.5}))).unwrap_err();
        assert_eq!(e.field, "vgs");
        let e = quick_model("flux", &m(json!({}))).unwrap_err();
        assert!(e.message.starts_with("\"flux\" has no quick model"));
    }

    #[test]
    fn defaults_cover_basic_variants() {
        for (t, v) in [("diode", None), ("diode", Some("zener")), ("diode", Some("schottky")), ("diode", Some("tvs")), ("diode", Some("varactor")),
            ("led", Some("blue")), ("npn", None), ("pnp", None), ("npn", Some("darlington")), ("nmos", Some("enh")), ("nmos", Some("power")),
            ("nmos", Some("dep")), ("pmos", Some("enh")), ("pmos", Some("power")), ("opamp", Some("3pin")), ("opamp", Some("5pin")),
            ("opamp", Some("rail-to-rail")), ("comparator", None), ("cap", Some("electrolytic")), ("cap", Some("ceramic")),
            ("ind", Some("dcr")), ("relay", Some("spdt")), ("switch", None), ("reg", Some("buck")), ("ctrl", None)] {
            assert!(basic_defaults(t, v).is_some(), "{t} {v:?}");
        }
        assert!(basic_defaults("nmos", Some("nonsense")).is_none());
    }
}
