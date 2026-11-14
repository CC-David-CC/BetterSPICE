//! The catalog's fuse and resettable-fuse parts (parts/library/*.bspart, protection.fuse / protection.pptc) against the
//! datasheet points they ship with: each part is read through bs-parts (the same mapping the editor uses), built into a
//! circuit, and its simulated opening time must reach the datasheet's points within the stated tolerance.
//!
//! - Curve points (the part's own `curves`): Littelfuse 0217 (fast) within a factor 1.6, Littelfuse 0218 (time-lag)
//!   within a factor 2.5 (the same tolerances as bs-engine/tests/ext_fuse_datasheet.rs), Bourns MF-R050 PPTC time to
//!   trip within a factor 1.3.
//! - IEC 60127-2 opening-time windows (min s, max s per multiple of the rated current, from the Bel 5HF and Schurter SA
//!   datasheets' tables): the simulated time must lie inside the window.
//! Run: cargo test -p bs-cli --test fuse_parts_datasheet -- --nocapture
use bs_engine::analysis;
use serde_json::Value;
use std::path::PathBuf;

fn lib(name: &str) -> (Value, bs_parts::BscPart) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../parts/library").join(format!("{name}.bspart"));
    let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let (part, warnings) = bs_parts::load_with_warnings(&src).unwrap_or_else(|e| panic!("{name}: {:?}", e.iter().map(|i| i.message.clone()).collect::<Vec<_>>()));
    assert!(warnings.is_empty(), "{name}: {warnings:?}");
    let b = bs_parts::to_bsc_part(&part).unwrap_or_else(|e| panic!("{name}: {e}"));
    (serde_json::from_str(&src).unwrap(), b)
}

/// A circuit text: the parts as (id, type, variant, pins as net names, params), net names placed on a grid.
fn circuit(parts: &[(&str, &str, Option<&str>, Vec<&str>, Value)]) -> bs_engine::Circuit {
    let mut x = 0;
    let (mut ps, mut ls, mut gnd) = (vec![], vec![], false);
    for (id, ty, var, pins, p) in parts {
        let mut pp = vec![];
        for n in pins {
            x += 1;
            pp.push(serde_json::json!([x * 2, 0]));
            ls.push(serde_json::json!({"name": n, "at": [x * 2, 0]}));
            if *n == "0" && !gnd {
                gnd = true;
                ps.push(serde_json::json!({"id": "GND", "type": "gnd", "pins": [[x * 2, 0]]}));
            }
        }
        let mut o = serde_json::json!({"id": id, "type": ty, "pins": pp, "p": p});
        if let Some(v) = var {
            o["variant"] = serde_json::json!(v);
        }
        ps.push(o);
    }
    let doc = serde_json::json!({"bsc": 1, "name": "t", "parts": ps, "wires": [], "labels": ls});
    bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn fuse_blow_time(b: &bs_parts::BscPart, i: f64, stop: f64) -> Option<f64> {
    let vp = serde_json::json!({"v1": 0, "v2": i, "delay": 1e-6, "rise": 1e-7, "width": 1e9, "period": 2e9});
    let c = circuit(&[
        ("VC", "vpulse", None, vec!["c", "0"], vp),
        ("G1", "vccs", None, vec!["0", "a", "c", "0"], serde_json::json!({"gm": 1})),
        ("X1", &b.device, b.variant.as_deref(), vec!["a", "0"], Value::Object(b.p.clone())),
    ]);
    let w = analysis::tran(&c, stop, stop / 400.0).unwrap();
    w.diags.iter().find(|d| d.code == "W_FUSE_BLOWN").map(|d| d.time.unwrap() - 1.05e-6)
}

/// Time (s) a PPTC takes to trip (its current under 10 % of the fault current) at `i` from a 30 V source.
fn pptc_trip_time(b: &bs_parts::BscPart, i: f64, stop: f64) -> Option<f64> {
    let rs = 30.0 / i - 0.59;
    let vp = serde_json::json!({"v1": 0, "v2": 30, "delay": 1e-3, "rise": 1e-6, "width": 1e9, "period": 2e9});
    let c = circuit(&[
        ("V1", "vpulse", None, vec!["v", "0"], vp),
        ("RL", "res", None, vec!["v", "a"], serde_json::json!({"r": rs})),
        ("X1", &b.device, b.variant.as_deref(), vec!["a", "0"], Value::Object(b.p.clone())),
    ]);
    let w = analysis::tran(&c, stop, stop / 4000.0).unwrap();
    let get = |n: &str| w.get(n).unwrap().values.clone();
    let (va, vv) = (get("V(a)"), get("V(v)"));
    va.iter().zip(&vv).zip(&w.t).position(|((a, v), &t)| t > 2e-3 && (v - a) / rs < 0.1 * i).map(|k| w.t[k] - 1e-3)
}

fn curve(src: &Value, key: &str) -> Vec<(f64, f64)> {
    src["curves"][key]["points"].as_array().unwrap_or_else(|| panic!("no curve {key}")).iter().map(|p| (p[0].as_f64().unwrap(), p[1].as_f64().unwrap())).collect()
}

fn curve_check(name: &str, factor: f64) {
    let (src, b) = lib(name);
    println!("{name}: I | datasheet | model");
    for (i, want) in curve(&src, "tcc") {
        let t = fuse_blow_time(&b, i, want * 5.0).unwrap_or_else(|| panic!("{name} at {i} A did not blow within {} s", want * 5.0));
        println!("  {i:6.2} A | {want:.4} s | {t:.4} s");
        assert!((t / want).ln().abs() < factor.ln(), "{name} at {i} A: {t} s against {want} s (factor {factor})");
    }
}

#[test]
fn littelfuse_0217_fast_follows_its_curve() {
    curve_check("littelfuse-0217001", 1.6);
}

#[test]
fn littelfuse_0218_time_lag_follows_its_curve() {
    curve_check("littelfuse-0218001", 2.5);
}

/// (multiple of In, min s, max s); max infinity = must hold for min s.
fn windows(name: &str, irated: f64, lim: &[(f64, f64, f64)]) {
    let (_, b) = lib(name);
    assert_eq!(b.p["irated"].as_f64(), Some(irated), "{name}: rated current");
    println!("{name}: multiple | datasheet min .. max | model");
    for &(x, lo, hi) in lim {
        let i = x * irated;
        if hi.is_infinite() {
            let t = fuse_blow_time(&b, i, lo);
            println!("  {x:5.2} In | holds >= {lo} s | {}", t.map_or("holds".into(), |t| format!("blew at {t:.4} s")));
            assert!(t.is_none(), "{name} at {x} In must hold {lo} s, blew at {t:?}");
        } else {
            let t = fuse_blow_time(&b, i, hi * 1.5 + 1e-3).unwrap_or_else(|| panic!("{name} at {x} In did not blow within {hi} s"));
            println!("  {x:5.2} In | {lo} .. {hi} s | {t:.4} s");
            assert!(t >= lo && t <= hi, "{name} at {x} In: blew at {t} s, window {lo} .. {hi} s");
        }
    }
}

#[test]
fn bel_5hf_meets_the_iec_fast_acting_windows() {
    windows("bel-5hf-1-r", 1.0, &[(1.5, 3600.0, f64::INFINITY), (2.1, 0.0, 1800.0), (2.75, 0.05, 2.0), (4.0, 0.01, 0.3), (10.0, 0.0, 0.02)]);
}

#[test]
fn schurter_sa_ff_meets_the_super_quick_windows() {
    windows("schurter-sa-5x20-ff-2a", 2.0, &[(1.2, 3600.0, f64::INFINITY), (2.0, 0.01, 2.0), (2.75, 0.004, 0.05), (4.0, 0.002, 0.015), (10.0, 0.0, 0.002)]);
}

#[test]
fn the_catalog_fuses_use_the_family_the_datasheet_names() {
    for (n, v) in [("littelfuse-0217001", "fast"), ("littelfuse-0218001", "slow"), ("bel-5hf-1-r", "fast"), ("schurter-sa-5x20-ff-2a", "veryfast")] {
        let (_, b) = lib(n);
        assert_eq!((b.device.as_str(), b.variant.as_deref()), ("fuse", Some(v)), "{n}");
    }
}

#[test]
fn bourns_mf_r050_time_to_trip_follows_its_graph() {
    let (src, b) = lib("bourns-mf-r050");
    assert_eq!(b.device, "pptc");
    println!("MF-R050: I | datasheet | model");
    for (i, want) in curve(&src, "ttt") {
        let t = pptc_trip_time(&b, i, want * 5.0).unwrap_or(f64::INFINITY);
        println!("  {i:5.2} A | {want:.3} s | {t:.3} s");
        assert!((t / want).ln().abs() < 1.3f64.ln(), "{i} A: {t} s against {want} s (factor 1.3)");
    }
}
