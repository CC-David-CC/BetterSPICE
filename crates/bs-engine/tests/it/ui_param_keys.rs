//! Item 3.7: every SPICE parameter the Inspector lists is a key the engine really reads, with the engine's defaults.
//!
//! The old test read `crates/bs-engine/src/devices/**/*.rs` (and `export.rs`) as text and looked for the key's quoted name:
//! a rename in a comment or a stale literal could keep it green while the model stopped reading the key, so a user tuned a
//! knob that changed nothing. This test runs the real code instead:
//!
//! - the semiconductor tables of `devparams-x.ts` (diode, BJT, MOSFET, VDMOS, JFET, the datasheet figures, IGBT, TVS):
//!   build the engine model from a part that carries the key (`BjtModel::from_part`, `DiodeModel::from_part`,
//!   `MosModel::from_part`, `VdmosModel::from_part`, `JfetModel::from_part`, the IGBT helpers) and check the model differs
//!   from the same part without the key - the value reached the engine's parameter path. The two flicker keys (`kf`, `af`)
//!   are read by `noise::kf_af` (the noise analysis' own path);
//! - the passives' extras (`passive-params.ts`) and the source keys the function generator offers: build the device and
//!   check the key is in what the build asked for (`circuit::track_reads`, the same hook the unknown-key warning uses),
//!   plus the export deck for the keys the old test checked reach ngspice;
//! - the IGBT tail and the TVS diode: a real transient / operating point where the key changes the result;
//! - `ac_mag` / `ac_phase`: a real AC sweep gives the set magnitude and phase.
//!
//! The UI tables are the **input data** (which keys the Inspector offers): they are read from `ui/src/panels/inspector/
//! devparams-x.ts` and `passive-params.ts`, and the engine is asked about each key. A shared data file would be the only
//! other way to keep the two sides in step, and moving a product table is outside a test-only item (the same note is in
//! `ui_readout_units.rs`).
use std::collections::BTreeSet;
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use bs_engine::circuit::{track_reads, Part};
use bs_engine::devices::semi::{igbt_caps, igbt_diode, igbt_fwd_diode, BjtModel, DiodeModel, JfetModel, MosModel, VdmosModel};
use bs_engine::devices::sources::{out_limits, Wave};
use bs_engine::{analysis, devices, export, noise};

fn ui_file(name: &str) -> String {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/panels/inspector").join(name);
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))
}

/// The text of one `export const NAME: ParamDef[] = [ ... ];` table.
fn table<'a>(text: &'a str, name: &str) -> &'a str {
    let marker = format!("export const {name}: ParamDef[] = [");
    let start = text.find(&marker).unwrap_or_else(|| panic!("no table {name}")) + marker.len();
    let rest = &text[start..];
    let end = rest.find("\n];").unwrap_or_else(|| panic!("no end of table {name}"));
    &rest[..end]
}

/// The keys of a table: `P('key', ...)` and `{ key: 'key', ... }` entries. The helper-generated keys (`kfaf`, `bjtTc`)
/// are added by [`keys`]), so a reformat of the table or a different way of writing one entry does not change the list.
fn keys_in(block: &str) -> Vec<String> {
    let mut out = Vec::new();
    for pat in ["P('", "key: '"] {
        let mut i = 0;
        while let Some(p) = block[i..].find(pat) {
            let s = i + p + pat.len();
            let e = block[s..].find('\'').map(|x| s + x).unwrap_or_else(|| panic!("unterminated key in {pat}"));
            out.push(block[s..e].to_string());
            i = e;
        }
    }
    out.sort();
    out.dedup();
    out
}

/// The temperature-coefficient keys `bjtTc()` generates: the `BJT_TC` stems with 1 and 2 appended.
fn bjt_tc_keys(text: &str) -> Vec<String> {
    let marker = "const BJT_TC: [string, string][] = [";
    let start = text.find(marker).unwrap_or_else(|| panic!("no BJT_TC stems")) + marker.len();
    let rest = &text[start..];
    let end = rest.find("\n];").unwrap_or_else(|| panic!("no end of BJT_TC"));
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(p) = rest[i..end].find("['") {
        let s = i + p + 2;
        let e = rest[s..end].find('\'').map(|x| s + x).unwrap();
        let stem = &rest[s..e];
        out.push(format!("{stem}1"));
        out.push(format!("{stem}2"));
        i = e;
    }
    out.sort();
    out.dedup();
    out
}

/// The keys a semiconductor table holds: its literal entries, the helper constants/expansions it uses (`kfaf`, `dtemp`,
/// `bjtTc`) and the BJT coefficients.
fn keys(text: &str, name: &str) -> Vec<String> {
    let mut out = keys_in(table(text, name));
    if matches!(name, "DIODE_X" | "BJT_X" | "MOS_X" | "JFET_X") {
        out.extend(["kf".to_string(), "af".to_string(), "dtemp".to_string()]);
    }
    if name == "BJT_X" {
        out.extend(bjt_tc_keys(text));
    }
    out.sort();
    out.dedup();
    out
}

/// The keys a passive table holds: its literal entries plus the `tempco(...)` expansion (tc1, tc2, temp, tnom).
fn passive_keys(text: &str, name: &str) -> Vec<String> {
    let mut out = keys_in(table(text, name));
    out.extend(["tc1", "tc2", "temp", "tnom"].iter().map(|s| s.to_string()));
    out.sort();
    out.dedup();
    out
}

fn devparams_x() -> String {
    ui_file("devparams-x.ts")
}

fn passive_params() -> String {
    ui_file("passive-params.ts")
}

fn part(kind: &str, variant: Option<&str>, p: Value) -> Part {
    Part { id: "X1".into(), kind: kind.into(), variant: variant.map(str::to_string), pins: vec![], nets: vec![], p: p.as_object().unwrap().clone() }
}

fn with(base: &Value, key: &str, v: Value) -> Value {
    let mut m: Map<String, Value> = base.as_object().unwrap().clone();
    m.insert(key.to_string(), v);
    Value::Object(m)
}

/// `base`, then the context keys, then the key under test.
fn merged(base: &Value, ctx: &Value, key: &str, v: Value) -> Value {
    let mut m: Map<String, Value> = base.as_object().unwrap().clone();
    for (k, val) in ctx.as_object().into_iter().flatten() {
        m.insert(k.clone(), val.clone());
    }
    m.insert(key.to_string(), v);
    Value::Object(m)
}

fn num(kind: &str, p: Value) -> Part {
    assert!(p.is_object(), "{kind}: no parameter object");
    part(kind, None, p)
}

/// The engine model a table's keys feed, as the part the engine would build for it.
fn model_debug(model: &str, p: &Part) -> String {
    match model {
        "diode" => format!("{:?}", DiodeModel::from_part(p, false)),
        "led" => format!("{:?}", DiodeModel::from_part(p, true)),
        "bjt" => format!("{:?}", BjtModel::from_part(p)),
        "mos" => format!("{:?}", MosModel::from_part(p)),
        "vdmos" => format!("{:?}", VdmosModel::from_part(p)),
        "jfet" => format!("{:?}", JfetModel::from_part(p)),
        _ => panic!("no model {model}"),
    }
}

/// The value a key is given to prove it is read: normally a number that differs from every default, a curve key its
/// points. The test tries the numbers in turn, so a key clamped at one candidate still lands on a different value.
fn values_for(key: &str) -> Vec<Value> {
    match key {
        "iv" => vec![json!([[1.8, 0.01], [2.0, 0.02], [2.1, 0.06]])],
        "rds_t" => vec![json!([[-50.0, 0.65], [25.0, 1.0], [100.0, 1.72]])],
        "qg" => vec![json!([[0.0, 0.0], [8e-9, 3.0], [14e-9, 5.2], [35e-9, 5.4], [71e-9, 10.0]])],
        "cbias" => vec![json!([[0.0, 100.0], [5.0, 80.0], [10.0, 55.0]])],
        "lisat" => vec![json!([[0.0, 100.0], [2.0, 90.0], [3.0, 50.0]])],
        "ocv" => vec![json!([[0.0, 3.0], [1.0, 4.0]])],
        _ => vec![json!(1.0), json!(-1.0), json!(2.5), json!(1e-9), json!(40.0)],
    }
}

/// The part a key needs beside it to be read at all (the datasheet figures that only act with their chart, a VDMOS's
/// variant flag).
fn context(table_name: &str, key: &str) -> Value {
    match (table_name, key) {
        ("VDMOS_DS", "rds_t") => json!({ "vdmos": 1, "rdson": 0.05 }),
        ("VDMOS_DS", "qg_id") => json!({ "vdmos": 1, "rdson": 0.05, "qg": [[0.0, 0.0], [8e-9, 3.0], [14e-9, 5.2], [35e-9, 5.4], [71e-9, 10.0]] }),
        ("VDMOS_DS", "qg_vds") | ("VDMOS_DS", "crss") => {
            json!({ "vdmos": 1, "qg": [[0.0, 0.0], [8e-9, 3.0], [14e-9, 5.2], [35e-9, 5.4], [71e-9, 10.0]] })
        }
        ("VDMOS_X", _) | ("VDMOS_DS", _) => json!({ "vdmos": 1 }),
        ("DIODE_DS", "vr_cj") => json!({ "cjv": 5e-12 }),
        ("DIODE_DS", "if_test") => json!({ "vf": 0.7 }),
        ("RDSON_X", "vgs_rds") => json!({ "rdson": 0.05 }),
        ("RDSON_X", "rdson2") => json!({ "rdson": 0.04 }),
        ("RDSON_X", "vgs_rds2") => json!({ "rdson": 0.04, "rdson2": 0.2 }),
        _ => json!({}),
    }
}

/// Build the model for a table and one key value, and compare it with the model without the key: the key reached the
/// engine's parameter path when the model changed.
fn key_reaches_model(model: &str, kind: &str, variant: Option<&str>, base: &Value, key: &str) -> Result<(), String> {
    let want = model_debug(model, &part(kind, variant, base.clone()));
    let mut tried = Vec::new();
    for v in values_for(key) {
        let got = model_debug(model, &part(kind, variant, with(base, key, v.clone())));
        if got != want {
            return Ok(());
        }
        tried.push(v.to_string());
    }
    Err(format!("{key} = any of {tried:?} left the {model} model as it is: the engine does not read it"))
}

#[test]
fn every_semiconductor_key_in_the_inspector_reaches_the_engine_model() {
    let x = devparams_x();
    // table, model, part kind, variant
    let tables: [(&str, &str, &str, Option<&str>); 9] = [
        ("DIODE_X", "diode", "diode", None),
        ("BJT_X", "bjt", "npn", None),
        ("MOS_X", "mos", "nmos", None),
        ("JFET_X", "jfet", "njf", None),
        ("LED_X", "led", "led", None),
        ("RDSON_X", "mos", "nmos", None),
        ("DIODE_DS", "diode", "diode", None),
        ("VDMOS_X", "vdmos", "nmos", None),
        ("VDMOS_DS", "vdmos", "nmos", None),
    ];
    let mut bad = Vec::new();
    let mut count = 0i32;
    for (table_name, model, kind, variant) in tables {
        let ks = keys(&x, table_name);
        assert!(ks.len() >= 3, "{table_name} parsed to only {ks:?}");
        count += ks.len() as i32;
        for key in &ks {
            if key == "kf" || key == "af" {
                continue; // read by noise::kf_af below
            }
            let base = context(table_name, key);
            if let Err(e) = key_reaches_model(model, kind, variant, &base, key) {
                bad.push(format!("{table_name}: {e}"));
            }
        }
    }
    assert!(count > 120, "the semiconductor tables parsed to {count} keys");
    assert!(bad.is_empty(), "the Inspector lists keys the engine never reads:\n{}", bad.join("\n"));
}

#[test]
fn the_flicker_noise_keys_reach_the_noise_analysis() {
    let x = devparams_x();
    for (table_name, kind) in [("DIODE_X", "diode"), ("BJT_X", "npn"), ("MOS_X", "nmos"), ("JFET_X", "njf")] {
        let ks = keys(&x, table_name);
        for k in ["kf", "af"] {
            assert!(ks.contains(&k.to_string()), "{table_name} lost {k}");
        }
        let p = num(kind, json!({ "kf": 0.3, "af": 2.0 }));
        assert_eq!(noise::kf_af(&p), (0.3, 2.0), "{kind}: kf/af");
    }
}

#[test]
fn the_igbt_and_tvs_keys_reach_the_engine() {
    use crate::common::net;
    let x = devparams_x();
    let mut bad = Vec::new();
    let mut covered = BTreeSet::new();
    let base = num("igbt", json!({}));
    assert!(igbt_fwd_diode(&base).is_none(), "no co-packed diode without fwd");
    for key in keys(&x, "IGBT_X") {
        let before = format!("{:?}", igbt_caps(&base));
        let dio = format!("{:?}", igbt_diode(&base));
        let ok = match key.as_str() {
            "cies" | "coes" | "cres" => values_for(&key).iter().any(|v| format!("{:?}", igbt_caps(&num("igbt", with(&json!({}), &key, v.clone())))) != before),
            "ic_vce" | "rce" => values_for(&key).iter().any(|v| format!("{:?}", igbt_diode(&num("igbt", with(&json!({}), &key, v.clone())))) != dio),
            "fwd" => {
                let p = num("igbt", with(&json!({}), "fwd", json!(1)));
                igbt_fwd_diode(&p).is_some()
            }
            "fwd_vf" | "fwd_if" | "fwd_rs" | "fwd_n" | "fwd_tt" => {
                let with_fwd = json!({ "fwd": 1 });
                let want = igbt_fwd_diode(&num("igbt", with_fwd.clone())).map(|m| format!("{m:?}")).unwrap();
                values_for(&key).iter().any(|v| igbt_fwd_diode(&num("igbt", with(&with_fwd, &key, v.clone()))).map(|m| format!("{m:?}")) != Some(want.clone()))
            }
            "tf" | "tail_frac" => true, // the transient below
            other => {
                bad.push(format!("IGBT_X: no engine check for {other}"));
                continue;
            }
        };
        if !ok {
            bad.push(format!("IGBT_X: the engine never reads {key}"));
        } else {
            covered.insert(key.clone());
        }
    }
    // the tail: tf turns it on and tail_frac scales it (a real transient, 10 V through 10 ohm, gate off at 10 us)
    let tail = |p: &str| {
        let c = net(&[
            ("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#),
            ("R1", "res", &["vcc", "c"], r#"{"r":10}"#),
            ("VG", "vpulse", &["g", "0"], r#"{"v1":15,"v2":0,"delay":10e-6,"rise":1e-9,"fall":1e-9,"width":1,"period":2}"#),
            ("Q1", "igbt", &["c", "g", "0"], p),
        ]);
        let w = analysis::tran(&c, 25e-6, 5e-8).unwrap_or_else(|e| panic!("{e:?}"));
        let s = &w.get("I(R1)").unwrap().values;
        let at = |t: f64| {
            let k = w.t.partition_point(|&x| x < t);
            s[k.min(s.len() - 1)]
        };
        (at(9.5e-6), at(13e-6))
    };
    let (i0, i13) = tail(r#"{"vth":5,"kp":1,"vce_sat":1.5,"tf":5e-6,"tail_frac":0.3}"#);
    let (_, i13b) = tail(r#"{"vth":5,"kp":1,"vce_sat":1.5,"tf":5e-6,"tail_frac":0.6}"#);
    let (_, none) = tail(r#"{"vth":5,"kp":1,"vce_sat":1.5}"#);
    assert!(i0 > 0.5, "the IGBT carried {i0} A before the gate went off");
    assert!(i13 > 0.02 * i0, "tf = 5 us leaves a tail 3 us after turn-off: {i13} A of {i0}");
    assert!((i13b / i13 - 2.0).abs() < 0.2, "tail_frac 0.6 gives twice the tail of 0.3: {i13b} vs {i13}");
    assert!(none.abs() < 1e-3, "no tf, no tail: {none}");
    assert!(covered.contains("tf") && covered.contains("tail_frac"));
    let ks = keys(&x, "IGBT_X");
    let missing: Vec<&String> = ks.iter().filter(|k| !covered.contains(*k)).collect();
    assert!(missing.is_empty(), "IGBT_X keys not covered: {missing:?}");

    // TVS: the dynamic resistance sets the clamping voltage of a bidirectional diode (a real operating point)
    let clamp = |rdyn: &str| {
        let c = net(&[("I1", "idc", &["0", "a"], r#"{"i":1.0}"#), ("D1", "diode:tvs_bi", &["a", "0"], &format!(r#"{{"bv":6.8,"rdyn":{rdyn}}}"#))]);
        let op = analysis::op(&c).unwrap_or_else(|e| panic!("{e:?}"));
        let i = op.net_names.iter().position(|n| n == "a").unwrap();
        op.node_v[i]
    };
    let (lo, hi) = (clamp("0.5"), clamp("2.0"));
    assert!(hi.abs() - lo.abs() > 1.0, "rdyn 0.5 -> 2.0 ohm at 1 A must add about 1.5 V: {lo} -> {hi}");
    assert!((lo.abs() - (6.8 + 0.5)).abs() < 0.25 && (hi.abs() - (6.8 + 2.0)).abs() < 0.25, "clamping: {lo} {hi}");
    let tvs = keys(&x, "TVS_X");
    assert_eq!(tvs, vec!["rdyn".to_string()], "TVS_X: {tvs:?}");
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// Build a passive/source part and return the parameter keys its build asked for (and the build error, if it failed).
fn build_reads(kind: &str, variant: Option<&str>, p: Value, nets: usize) -> (BTreeSet<String>, Option<String>) {
    let mut q = part(kind, variant, p);
    q.nets = (1..=nets).collect();
    let mut err = None;
    let reads = track_reads(|| {
        if let Err(e) = devices::build(&q) {
            err = Some(format!("{e:?}"));
        }
    });
    (reads.into_iter().collect(), err)
}

/// A one-part circuit's exported deck: a passive part in series with a source and a load; a source part across a load
/// (never across another voltage source: the loader refuses a loop of voltage sources).
fn deck(kind: &str, variant: Option<&str>, p: Value) -> String {
    let ty = match variant {
        Some(v) => format!("{kind}:{v}"),
        None => kind.to_string(),
    };
    let c = match kind {
        "vsin" | "isin" => crate::common::net(&[("X1", &ty, &["s", "0"], &p.to_string()), ("R1", "res", &["s", "0"], r#"{"r":1000}"#)]),
        _ => crate::common::net(&[("V1", "vdc", &["s", "0"], r#"{"v":1}"#), ("X1", &ty, &["s", "m"], &p.to_string()), ("R1", "res", &["m", "0"], r#"{"r":1000}"#)]),
    };
    export::to_spice_deck(&c, &[".op"])
}

#[test]
fn every_passive_extra_key_in_the_inspector_is_read_by_the_engine_and_exported() {
    let y = passive_params();
    let mut bad = Vec::new();
    let mut count = 0i32;
    // table, part kind, base parameters
    let cases: [(&str, &str, Value); 3] = [
        ("RES_EXTRA", "res", json!({ "r": 1000.0 })),
        ("CAP_EXTRA", "cap", json!({ "c": 1e-6 })),
        ("IND_EXTRA", "ind", json!({ "l": 1e-3 })),
    ];
    let mut runs: Vec<(&str, &str, Option<&str>, Value, Vec<String>)> = Vec::new();
    for (table_name, kind, base) in cases {
        // the supercapacitor's slow branch keys exist only on that variant (the table's `when`)
        let keys: Vec<String> = passive_keys(&y, table_name).into_iter().filter(|k| !(kind == "cap" && matches!(k.as_str(), "r2" | "c2"))).collect();
        runs.push((table_name, kind, None, base.clone(), keys));
        if kind == "cap" {
            runs.push((table_name, kind, Some("supercap"), json!({ "c": 1e-3 }), vec!["r2".into(), "c2".into()]));
        }
    }
    for (table_name, kind, variant, base, keys) in runs {
        for key in keys {
            count += 1;
            // temp/tnom act through the TC formulas: a coefficient must be given too, or the model has no temperature law
            let ctx = if matches!(key.as_str(), "temp" | "tnom") { json!({ "tc1": 1e-3 }) } else { json!({}) };
            let mut found = false;
            let mut errs = Vec::new();
            for v in values_for(&key) {
                let p = merged(&base, &ctx, &key, v.clone());
                let (reads, err) = build_reads(kind, variant, p, 2);
                if reads.contains(&key) {
                    found = true;
                    break;
                }
                if let Some(e) = err {
                    errs.push(e);
                }
            }
            if !found {
                bad.push(format!("{table_name}/{key}: the engine's build never asks for it {}", errs.first().cloned().unwrap_or_default()));
            }
        }
    }
    assert!(count > 15, "the passive tables parsed to {count} keys");
    assert!(bad.is_empty(), "the Inspector lists passive keys the engine never reads:\n{}", bad.join("\n"));

    // the export carries the keys the old test named (a part that sets one exports different elements)
    let carries: [(&str, &str, Value); 6] = [
        ("cap", "rleak", json!(1e6)),
        ("cap", "cbias", json!([[0.0, 100.0], [5.0, 80.0], [10.0, 55.0]])),
        ("ind", "lisat", json!([[0.0, 100.0], [2.0, 90.0], [3.0, 50.0]])),
        ("ind", "srf", json!(1e6)),
        ("res", "vc1", json!(1e-3)),
        ("res", "vc2", json!(1e-4)),
    ];
    for (kind, key, v) in carries {
        let base = match kind {
            "res" => json!({ "r": 1000.0 }),
            "cap" => json!({ "c": 1e-6 }),
            _ => json!({ "l": 1e-3 }),
        };
        let plain = deck(kind, None, base.clone());
        let with_key = deck(kind, None, with(&base, key, v));
        assert_ne!(plain, with_key, "{kind} {key}: the exported deck does not change");
    }
    let tc = deck("res", None, json!({ "r": 1000.0, "tc1": 1e-3, "temp": 40.0, "tnom": 20.0 }));
    assert_ne!(deck("res", None, json!({ "r": 1000.0 })), tc, "res tc1: the exported deck does not change");
}

#[test]
fn every_source_key_in_the_inspector_is_read_by_the_engine() {
    let mut bad = Vec::new();
    let mut covered = BTreeSet::new();
    // key, part kind, parameters beside the key, pins
    let cases: [(&str, &str, Value, usize); 16] = [
        ("theta", "vsin", json!({}), 2),
        ("rs", "vsin", json!({}), 2),
        ("rp", "isin", json!({}), 2),
        ("td1", "vsin", json!({ "wave": "exp" }), 2),
        ("tau1", "vsin", json!({ "wave": "exp" }), 2),
        ("td2", "vsin", json!({ "wave": "exp" }), 2),
        ("tau2", "vsin", json!({ "wave": "exp" }), 2),
        ("mdi", "vsin", json!({ "wave": "sffm" }), 2),
        ("fs", "vsin", json!({ "wave": "sffm" }), 2),
        ("fm", "vsin", json!({ "wave": "am" }), 2),
        ("oc", "vsin", json!({ "wave": "am" }), 2),
        ("vmin", "vcvs", json!({}), 4),
        ("vmax", "vcvs", json!({}), 4),
        ("imin", "vccs", json!({}), 4),
        ("imax", "vccs", json!({}), 4),
        ("ocv", "battery", json!({ "soc": 0.5 }), 2),
    ];
    for (key, kind, ctx, nets) in cases {
        let variant = if kind == "battery" { Some("liion") } else { None };
        let mut found = false;
        for v in values_for(key) {
            let (reads, err) = build_reads(kind, variant, with(&ctx, key, v.clone()), nets);
            if reads.contains(key) {
                found = true;
                break;
            }
            if let Some(e) = err {
                bad.push(format!("{kind} {key}: build failed: {e}"));
            }
        }
        if found {
            covered.insert(key.to_string());
        } else {
            bad.push(format!("{kind}: the engine's build never asks for {key}"));
        }
    }
    // ac_mag / ac_phase: a real AC sweep (the AC analysis reads them, analysis.rs)
    let ac = |p: &str| {
        let c = crate::common::net(&[("V1", "vsin", &["A", "0"], p), ("R1", "res", &["A", "0"], r#"{"r":1000}"#)]);
        let r = analysis::ac(&c, "V1", 1e3, 1e3, 1).unwrap_or_else(|e| panic!("{e:?}"));
        let s = r.series.iter().find(|s| s.name == "V(A)").unwrap_or_else(|| panic!("no V(A): {:?}", r.series.iter().map(|s| &s.name).collect::<Vec<_>>()));
        (s.mag_db[0], s.phase_deg[0])
    };
    let (m0, p0) = ac(r#"{"amp":1}"#);
    assert!(m0.abs() < 1e-9 && p0.abs() < 1e-9, "a source with no ac keys drives 1 V at 0 deg: {m0} dB {p0} deg");
    let (m, p) = ac(r#"{"amp":1,"ac_mag":2,"ac_phase":90}"#);
    assert!((m - 20.0 * 2f64.log10()).abs() < 1e-6, "ac_mag 2 gives +6.02 dB: {m}");
    assert!((p - 90.0).abs() < 1e-6, "ac_phase 90 gives 90 deg: {p}");
    covered.insert("ac_mag".into());
    covered.insert("ac_phase".into());

    let all: BTreeSet<String> = ["theta", "rs", "rp", "td1", "tau1", "td2", "tau2", "mdi", "fs", "fm", "oc", "ac_mag", "ac_phase", "vmin", "vmax", "imin", "imax", "ocv"].iter().map(|s| s.to_string()).collect();
    assert_eq!(all, covered, "source keys not covered: {:?}", all.difference(&covered).collect::<Vec<_>>());
    assert!(bad.is_empty(), "the Inspector lists source keys the engine never reads:\n{}", bad.join("\n"));

    // the values reach the wave / limits, and the export carries rs, rp and theta (the old test's export check)
    let wave = |kind: &str, p: Value| Wave::from_part(&num(kind, p));
    match wave("vsin", json!({ "theta": 2.0 })) {
        Wave::Sin { theta, .. } => assert_eq!(theta, 2.0),
        w => panic!("{w:?}"),
    }
    match wave("vsin", json!({ "wave": "exp", "td1": 1e-3, "tau1": 2e-3, "td2": 3e-3, "tau2": 4e-3 })) {
        Wave::Exp { td1, tau1, td2, tau2, .. } => assert_eq!((td1, tau1, td2, tau2), (1e-3, 2e-3, 3e-3, 4e-3)),
        w => panic!("{w:?}"),
    }
    match wave("vsin", json!({ "wave": "sffm", "mdi": 2.0, "fs": 50.0 })) {
        Wave::Sffm { mdi, fs, .. } => assert_eq!((mdi, fs), (2.0, 50.0)),
        w => panic!("{w:?}"),
    }
    match wave("vsin", json!({ "wave": "am", "oc": 0.5, "fm": 30.0 })) {
        Wave::Am { oc, fm, .. } => assert_eq!((oc, fm), (0.5, 30.0)),
        w => panic!("{w:?}"),
    }
    let lim = num("vcvs", json!({ "vmin": -1.0, "vmax": 2.0 }));
    assert_eq!(out_limits(&lim, "vmin", "vmax"), Some((-1.0, 2.0)));
    let lim = num("vccs", json!({ "imin": -1e-3, "imax": 2e-3 }));
    assert_eq!(out_limits(&lim, "imin", "imax"), Some((-1e-3, 2e-3)));
    for (kind, key, p) in [
        ("vsin", "rs", json!({ "rs": 100.0 })),
        ("isin", "rp", json!({ "rp": 1000.0 })),
        ("vsin", "theta", json!({ "theta": 2.0 })),
    ] {
        let plain = deck(kind, None, json!({}));
        let with_key = deck(kind, None, p);
        assert_ne!(plain, with_key, "{kind} {key}: the exported deck does not change");
    }
}

