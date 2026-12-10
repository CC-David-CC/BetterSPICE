use bs_parts::*;
use std::{fs, path::PathBuf};

fn lib_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../parts/library")
}

fn library() -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = fs::read_dir(lib_dir())
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().map_or(false, |x| x == "bspart"))
        .map(|e| (e.file_name().to_string_lossy().into_owned(), fs::read_to_string(e.path()).unwrap()))
        .collect();
    v.sort();
    v
}

const LDO: &str = r#"{
  "bspart": "1.0", "kind": "regulator.ldo",
  "identity": { "mpn": "TEST-LDO" },
  "package": { "pins": [ {"number":"1","name":"IN","function":"in"}, {"number":"2","name":"GND","function":"gnd"}, {"number":"3","name":"OUT","function":"out"} ] },
  "electrical": {
    "vout": { "min": 3.25, "typ": 3.3, "max": 3.35, "unit": "V" },
    "vdo": { "typ": 0.25, "unit": "V" },
    "iout_max": { "max": 0.6, "unit": "A" },
    "iq": { "typ": 55e-6, "unit": "A" },
    "vin": { "min": 2.5, "max": 6, "unit": "V" },
    "cout_min": { "min": 1e-6, "unit": "F" }
  },
  "noise": { "psrr": 65 }
}"#;

fn with(src: &str, from: &str, to: &str) -> String {
    assert!(src.contains(from), "test fixture lacks {from}");
    src.replacen(from, to, 1)
}

fn errors(src: &str) -> Vec<String> {
    match load(src) {
        Ok(_) => vec![],
        Err(v) => v.into_iter().filter(|i| i.is_error()).map(|i| i.message).collect(),
    }
}

#[test]
fn all_templates_parse_and_have_hints() {
    let t = templates();
    assert!(t.len() >= 120, "expected at least 120 templates (top level + ext), got {}", t.len());
    for tpl in t {
        // generic.device keeps its parameters in model.live.p (the device type is the user's choice);
        // generic.subckt is a vendor subcircuit box with no datasheet fields (Simulate runs its text)
        assert!(!tpl.fields.is_empty() || matches!(tpl.kind.as_str(), "generic.device" | "generic.subckt"), "{} has no fields", tpl.name);
        for f in &tpl.fields {
            assert!(f.datasheet_hint.len() > 10, "{}.{} hint too short", tpl.name, f.key);
            assert!(f.range[0] <= f.range[1], "{}.{} range inverted", tpl.name, f.key);
            assert!(["Electrical", "Noise and ripple", "Stability", "Thermal", "Package", "Mechanical", "Optical"].contains(&f.group.as_str()),
                "{}.{} group {}", tpl.name, f.key, f.group);
        }
    }
}

#[test]
fn every_library_part_validates_and_maps() {
    let lib = library();
    assert!(lib.len() >= 18, "library has {} parts", lib.len());
    for (name, src) in lib {
        let (part, warnings) = load_with_warnings(&src).unwrap_or_else(|e| {
            panic!("{name}: {}", e.iter().map(|i| i.message.clone()).collect::<Vec<_>>().join("\n"))
        });
        assert!(warnings.is_empty(), "{name}: warnings {:?}", warnings);
        match to_bsc_part(&part) {
            Ok(b) => {
                assert!(!b.device.is_empty());
                for (k, v) in b.p.iter() {
                    if let Some(x) = v.as_f64() {
                        assert!(x.is_finite(), "{name}: p.{k} not finite");
                    }
                }
                for dev_pin in b.pin_map.keys() {
                    assert!(b.pin_names.contains(dev_pin), "{name}: pin_map key {dev_pin} not in {:?}", b.pin_names);
                }
            }
            Err(MapError::NoLiveDevice { .. }) => {}
            Err(e) => panic!("{name}: {e}"),
        }
    }
}

#[test]
fn ldo_maps_to_reg() {
    let p = load(LDO).unwrap();
    let b = to_bsc_part(&p).unwrap();
    assert_eq!(b.device, "reg");
    assert_eq!(b.p["kind"], "ldo");
    assert_eq!(b.p["vset"], 3.3);
    assert_eq!(b.p["vdo"], 0.25);
    assert_eq!(b.p["psrr_db"], 65.0);
    assert_eq!(b.pin_names, vec!["in", "out", "gnd"]);
    assert_eq!(b.pin_map["out"], "3");
}

#[test]
fn out_of_range_names_field_and_range() {
    let e = errors(&with(LDO, r#""vdo": { "typ": 0.25"#, r#""vdo": { "typ": 25"#));
    assert_eq!(e, vec!["electrical.vdo.typ: 25 V is outside the allowed range 0 V to 10 V"]);
}

#[test]
fn min_greater_than_typ() {
    let e = errors(&with(LDO, r#""min": 3.25, "typ": 3.3"#, r#""min": 3.35, "typ": 3.3"#));
    assert_eq!(e, vec!["electrical.vout: min 3.35 V is greater than typ 3.3 V. Expected min ≤ typ ≤ max"]);
}

#[test]
fn wrong_unit() {
    let e = errors(&with(LDO, r#""vdo": { "typ": 0.25, "unit": "V" }"#, r#""vdo": { "typ": 0.25, "unit": "mV" }"#));
    assert_eq!(e, vec![r#"electrical.vdo.unit: "mV" does not match the template unit "V". Store values in SI base units"#]);
}

#[test]
fn missing_required() {
    let e = errors(&with(LDO, r#""vdo": { "typ": 0.25, "unit": "V" },"#, ""));
    assert_eq!(e, vec!["electrical.vdo: missing. Required by regulator.ldo for simulation (Dropout voltage, V_DO)"]);
}

#[test]
fn unknown_kind_and_version() {
    let e = errors(&with(LDO, "regulator.ldo", "regulator.ld0"));
    assert!(e[0].starts_with(r#"kind: "regulator.ld0" is not a known kind. Expected one of "#), "{:?}", e);
    let e = errors(&with(LDO, r#""bspart": "1.0""#, r#""bspart": "2.0""#));
    assert_eq!(e, vec![r#"bspart: version "2.0" is not supported. This reader handles 1.x"#]);
}

#[test]
fn duplicate_pin_and_bad_live_pin() {
    let e = errors(&with(LDO, r#"{"number":"3","name":"OUT""#, r#"{"number":"2","name":"OUT""#));
    assert_eq!(e, vec![r#"package.pins[2].number: "2" is used twice"#]);
    let src = with(LDO, r#""noise": { "psrr": 65 }"#, r#""noise": { "psrr": 65 }, "model": { "live": { "device": "reg", "pins": { "out": "6" } } }"#);
    assert_eq!(errors(&src), vec![r#"model.live.pins.out: package pin "6" does not exist. Package pins are 1, 2, 3"#]);
}

#[test]
fn unsorted_curve() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "points": [[100, 70], [1000, 65], [1000, 60]] } }"#);
    assert_eq!(errors(&src), vec!["curves.psrr.points[2]: x 1000 Hz is not greater than the previous x 1000 Hz. Points must be sorted by strictly increasing x"]);
}

#[test]
fn unknown_key_is_warning_and_preserved() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#, r#""noise": { "psrr": 65 }, "x_custom": 1"#);
    let (p, w) = load_with_warnings(&src).unwrap();
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].message, "x_custom: unknown top-level key. Kept but ignored");
    let back = serde_json::to_string(&p).unwrap();
    assert!(back.contains("x_custom"));
}

#[test]
fn bad_json_reports_position() {
    let e = errors("{ \"bspart\": \"1.0\", ");
    assert!(e[0].starts_with("(file): not valid JSON at line 1 column"), "{:?}", e);
}

#[test]
fn crystal_maps_to_xtal() {
    // crystal.json is the extended timing.xtal template: fields carry the device parameter they fill
    let src = r#"{ "bspart": "1.0", "kind": "timing.xtal", "identity": { "mpn": "X" },
      "electrical": { "freq": 16e6, "cl": 18e-12, "esr": 40 } }"#;
    let b = to_bsc_part(&load(src).unwrap()).unwrap();
    assert_eq!(b.device, "xtal");
    assert_eq!(b.p["freq"].as_f64(), Some(16e6));
    assert_eq!(b.p["cl"].as_f64(), Some(18e-12));
    assert_eq!(b.pin_names, vec!["x1", "x2"]);
}

#[test]
fn relay_maps_to_relay_device() {
    let src = r#"{ "bspart": "1.0", "kind": "electromech.relay", "identity": { "mpn": "SRD-05VDC-SL-C" },
      "electrical": { "v_coil": 5, "r_coil": 70, "v_pickup": 3.75, "r_contact": 0.1 } }"#;
    let b = to_bsc_part(&load(src).unwrap()).unwrap();
    assert_eq!(b.device, "relay");
    assert_eq!(b.p["vcoil"].as_f64(), Some(5.0));
    assert_eq!(b.p["vpick"].as_f64(), Some(3.75));
    assert_eq!(b.pin_names, vec!["coil+", "coil-", "com", "no", "nc"]);
}

#[test]
fn every_ext_template_is_embedded() {
    let kinds: Vec<&str> = templates().iter().map(|t| t.kind.as_str()).collect();
    for k in ["electromech.relay", "protection.fuse", "timing.xtal", "interface.amux", "protection.pptc", "logic.logic"] {
        assert!(kinds.contains(&k) || kinds.iter().any(|x| x.starts_with(k.split('.').next().unwrap())), "{k} missing");
    }
    let mut seen = std::collections::HashSet::new();
    for k in &kinds {
        assert!(seen.insert(*k), "kind {k} embedded twice");
    }
}

#[test]
fn mosfet_kp_from_rds_on() {
    let src = fs::read_to_string(lib_dir().join("irlz44n.bspart")).unwrap();
    let b = to_bsc_part(&load(&src).unwrap()).unwrap();
    assert_eq!(b.device, "nmos");
    assert_eq!(b.variant.as_deref(), Some("power"));
    let kp = b.p["kp"].as_f64().unwrap();
    // 1 / (0.025 * (5 - 1.5)) = 11.43
    assert!((kp - 11.428).abs() < 0.01, "kp {kp}");
    assert_eq!(b.p["bodyDiode"], 1);
}

// ------------------------------------------------------------------ symbol section (docs/SYMBOL_FORMAT.md)

const SYM: &str = r#""symbol": { "body": [-3, -2, 3, 2], "title": "TEST", "pins": [
    { "name": "IN", "number": "1", "at": [-5, -1], "side": "l", "role": "power_in" },
    { "name": "GND", "number": "2", "at": [0, 4], "side": "b", "role": "power_in" },
    { "name": "OUT", "number": "3", "at": [5, -1], "side": "r", "role": "power_out" } ] },
  "noise": { "psrr": 65 }"#;

fn ldo_sym(sym: &str) -> String {
    with(LDO, r#""noise": { "psrr": 65 }"#, sym)
}

#[test]
fn symbol_valid_and_maps() {
    let src = ldo_sym(SYM);
    let (p, w) = load_with_warnings(&src).unwrap();
    assert!(w.is_empty(), "{:?}", w);
    let s = p.symbol.as_ref().unwrap();
    assert_eq!(s.pins.len(), 3);
    assert_eq!(s.pins[2].at, vec![5.0, -1.0]);
    let b = to_bsc_part(&p).unwrap();
    assert_eq!(b.device, "reg");
    // round trip keeps the section
    let back = serde_json::to_string(&p).unwrap();
    assert!(back.contains("\"symbol\""));
}

#[test]
fn symbol_missing_pins() {
    let e = errors(&ldo_sym(r#""symbol": { "body": [-3, -2, 3, 2] }, "noise": { "psrr": 65 }"#));
    assert_eq!(e, vec!["symbol.pins: missing. A symbol needs at least one pin"]);
}

#[test]
fn symbol_duplicate_number_and_off_grid() {
    let src = ldo_sym(&SYM.replace(r#""number": "2", "at": [0, 4]"#, r#""number": "1", "at": [0.5, 4]"#));
    let e = errors(&src);
    assert!(e.contains(&"symbol.pins[1] \"GND\".number: duplicate pin number \"1\" (also pins[0])".to_string()), "{:?}", e);
    assert!(e.contains(&"symbol.pins[1] \"GND\".at: [0.5, 4] is off the 20 px grid. Pin positions must be whole grid units".to_string()), "{:?}", e);
}

#[test]
fn symbol_exact_messages() {
    let src = ldo_sym(&SYM
        .replace(r#""number": "3", "at": [5, -1], "side": "r""#, r#""number": "9", "at": [-5, -1], "side": "r""#)
        .replace(r#""body": [-3, -2, 3, 2]"#, r#""id": "LM 5116", "body": [-3, -2, 3, 2], "graphics": [{ "kind": "rect", "at": [0, 0], "to": [1, 1], "fill": "solid" }, { "kind": "ellipse" }]"#));
    let e = errors(&src);
    for want in [
        "symbol.id: \"LM 5116\" is not a valid symbol id. Use lowercase letters, digits, \".\", \"_\" and \"-\" (e.g. \"lm5116\")",
        "symbol.pins[2] \"OUT\".number: \"9\" is not a package pin. Package pins are 1, 2, 3",
        "symbol.pins[2] \"OUT\".at: [-5, -1] is already used by pins[0]. Two pins cannot share a point",
        "symbol.pins[2] \"OUT\".at: [-5, -1] is not on the right side of the body [-3,-2,3,2]. A right pin needs x ≥ 3 and -2 ≤ y ≤ 2",
        "symbol.graphics[0].fill: \"solid\" is not allowed. Symbols are outline only (fill \"none\")",
        "symbol.graphics[1].kind: \"ellipse\" is not a graphic kind. Use line, polyline, rect, circle, arc or text",
    ] {
        assert!(e.contains(&want.to_string()), "missing {want}\n got {:?}", e);
    }
    let e = errors(&ldo_sym(&SYM.replace(r#""body": [-3, -2, 3, 2]"#, r#""body": [2, 0, 1, 3]"#)));
    assert!(e.contains(&"symbol.body: expected [x0, y0, x1, y1] in grid units with x1 > x0 and y1 > y0, got [2, 0, 1, 3]".to_string()), "{:?}", e);
}

#[test]
fn symbol_device_pin_not_on_symbol() {
    // GND (package pin 2) missing from the symbol
    let src = ldo_sym(&SYM.replace(r#"
    { "name": "GND", "number": "2", "at": [0, 4], "side": "b", "role": "power_in" },"#, ""));
    let p = load(&src).unwrap();
    let e = to_bsc_part(&p).unwrap_err().to_string();
    assert!(e.starts_with("symbol: device pin \"gnd\" of reg"), "{e}");
    assert!(e.ends_with("is not on the symbol. Give a package pin the function \"gnd\" or map it in model.live.pins"), "{e}");
}

/// Quick models with absurd datasheet numbers (0, negative, huge, tiny, text) must answer with a
/// QuickDiag or a finite model, never panic and never emit a non-finite parameter.
#[test]
fn quick_models_survive_edge_values() {
    const KEYS: &[&str] = &[
        "avol_db", "c", "cib", "ciss", "cj", "cob", "crss", "dcr", "esl", "esr", "ft", "gbw", "hfe", "hyst", "ibr", "ic", "id_max", "idss", "if", "if2", "ipp", "iq", "isat", "iz", "l", "lambda",
        "n", "opendrain", "qg", "r", "r_coil", "r_contact", "rail", "rds_on", "roff", "ron", "rout", "rs", "slew", "tpd", "trr", "v_coil", "v_drop", "v_pick", "vaf", "vbe", "vbe_ic", "vbr", "vc",
        "vce", "vf", "vf2", "vgs", "vgs_off", "vos", "vth", "vz", "zz", "ir", "vr",
    ];
    let vals: [serde_json::Value; 9] = [0.0.into(), (-1.0).into(), 1e-300.into(), 1e300.into(), 1e-12.into(), 5.0.into(), 0.7.into(), "abc".into(), serde_json::Value::Null];
    let mut seed = 7u64;
    let mut next = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as usize
    };
    let mut bad = Vec::new();
    for (kind, _) in QUICK_KINDS {
        for round in 0..400 {
            let mut f = serde_json::Map::new();
            for k in KEYS {
                // rounds 0..8: every field the same value; later rounds: random mix
                if round >= 9 && next() % 3 == 0 {
                    continue;
                }
                let v = if round < 9 { vals[round].clone() } else { vals[next() % vals.len()].clone() };
                f.insert(k.to_string(), v);
            }
            let r = std::panic::catch_unwind(|| quick_model(kind, &f));
            match r {
                Err(_) => bad.push(format!("{kind} round {round}: panic with {}", serde_json::Value::Object(f))),
                Ok(Ok(m)) => {
                    for (k, v) in &m.p {
                        if let Some(x) = v.as_f64() {
                            if !x.is_finite() {
                                bad.push(format!("{kind} round {round}: {k} = {x}"));
                            }
                        }
                    }
                }
                Ok(Err(_)) => {}
            }
        }
    }
    assert!(bad.is_empty(), "{} problems, first: {:?}", bad.len(), &bad[..bad.len().min(3)]);
}

#[test]
fn generic_device_maps_live_device_and_params() {
    let src = r#"{
      "bspart": "1.0", "kind": "generic.device",
      "identity": { "mpn": "MY-BAT", "variant": "liion" },
      "package": { "pins": [ {"number":"1","name":"+","function":"+"}, {"number":"2","name":"-","function":"-"} ] },
      "model": { "live": { "device": "battery", "p": { "capacity_ah": 3.4, "cells": 2 } } }
    }"#;
    let part = load(src).expect("generic.device loads");
    let b = to_bsc_part(&part).expect("maps");
    assert_eq!(b.device, "battery");
    assert_eq!(b.variant.as_deref(), Some("liion"));
    assert_eq!(b.p.get("capacity_ah").and_then(|v| v.as_f64()), Some(3.4));
    // without model.live.device the part says what is missing
    let bad = with(src, r#""device": "battery", "#, "");
    let e = to_bsc_part(&load(&bad).unwrap()).unwrap_err().to_string();
    assert!(e.contains("model.live.device: missing"), "{e}");
    // a device the template does not list is refused by validate
    let bad = with(src, r#""device": "battery""#, r#""device": "warp_drive""#);
    assert!(errors(&bad).iter().any(|m| m.contains("model.live.device")), "{:?}", errors(&bad));
}

#[test]
fn percent_fields_become_fractions() {
    let src = r#"{
      "bspart": "1.0", "kind": "opto.opto",
      "identity": { "mpn": "PC817C" },
      "electrical": { "ctr": { "typ": 200, "unit": "%" } }
    }"#;
    let part = load(src).expect("loads");
    let b = to_bsc_part(&part).expect("maps");
    assert_eq!(b.p.get("ctr").and_then(|v| v.as_f64()), Some(2.0));
}

// ---- curves, bspart 1.1 (docs/BSPART.md section 8)

const PSRR_V11: &str = r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x": "f", "x_unit": "Hz", "y_unit": "dB", "points": [[100, 70], [1000, 65], [10000, 52]], "x_scale": "log", "digitized": true, "note": "Figure 8", "unverified": true, "source": { "page": 8 }, "later_key": 3 } }"#;

#[test]
fn curve_scales_digitized_and_note_load_and_survive_a_round_trip() {
    let src = with(&with(LDO, r#""bspart": "1.0""#, r#""bspart": "1.1""#), r#""noise": { "psrr": 65 }"#, PSRR_V11);
    assert!(errors(&src).is_empty(), "{:?}", errors(&src));
    let part = load(&src).expect("loads");
    let c = &part.curves["psrr"];
    assert_eq!(c.x_scale.as_deref(), Some("log"));
    assert!(c.digitized && c.unverified);
    assert_eq!(c.note.as_deref(), Some("Figure 8"));
    assert_eq!(c.extra.get("later_key").and_then(|v| v.as_i64()), Some(3));
    let text = serde_json::to_string(&part).unwrap();
    let again = load(&text).expect("reloads");
    assert_eq!(again.curves["psrr"], *c);
}

#[test]
fn an_old_curve_has_none_of_the_new_keys_and_serializes_without_them() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "points": [[100, 70], [1000, 65]] } }"#);
    let part = load(&src).expect("loads");
    let c = &part.curves["psrr"];
    assert!(c.x_scale.is_none() && c.y_scale.is_none() && !c.digitized && c.note.is_none() && c.extra.is_empty());
    let text = serde_json::to_string(&part.curves["psrr"]).unwrap();
    assert!(!text.contains("x_scale") && !text.contains("digitized") && !text.contains("note"), "{text}");
}

#[test]
fn bad_scale_and_log_axis_with_zero_are_errors() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "x_scale": "ln", "points": [[100, 70], [1000, 65]] } }"#);
    assert_eq!(errors(&src), vec![r#"curves.psrr.x_scale: "ln" is not a scale. Use "lin" or "log""#]);
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "x_scale": "log", "points": [[0, 70], [1000, 65]] } }"#);
    assert_eq!(errors(&src), vec!["curves.psrr.points[0]: x 0 Hz is not above zero, and the x axis is logarithmic"]);
}

#[test]
fn new_curve_keys_in_a_1_0_file_are_a_warning_not_an_error() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "digitized": true, "points": [[100, 70], [1000, 65]] } }"#);
    assert!(errors(&src).is_empty());
    let issues = validate(&load(&src).unwrap());
    assert!(issues.iter().any(|i| i.message.contains("new in bspart 1.1")), "{:?}", issues);
}

// ---- parts written by the Part Wizard (tools/qa/wizard-walk.mjs --dump <dir>, tools/qa/wizard-curves.mjs)

/// Validates every `.bspart` in the folder named by BS_WALK_DIR (skipped when it is not set): the part each of the 132
/// part types builds with every field and curve filled. A failure names the file and the exact message.
#[test]
fn every_part_the_wizard_builds_passes_the_reader() {
    let Ok(dir) = std::env::var("BS_WALK_DIR") else { return };
    let mut n = 0;
    let mut bad: Vec<String> = Vec::new();
    for e in fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()) {
        if e.path().extension().map_or(true, |x| x != "bspart") { continue; }
        let text = fs::read_to_string(e.path()).unwrap();
        let name = e.file_name().to_string_lossy().into_owned();
        n += 1;
        match load(&text) {
            Err(errs) => for i in errs { bad.push(format!("{name}: {}: {}", i.path, i.message)); },
            Ok(part) => {
                for i in validate(&part).into_iter().filter(|i| matches!(i.severity, Severity::Error)) { bad.push(format!("{name}: {}: {}", i.path, i.message)); }
                // the model mapping may fail for kinds with no live device or missing required fields, but never panic
                let _ = to_bsc_part(&part);
            }
        }
    }
    assert!(n > 0, "no .bspart files in {dir}");
    assert!(bad.is_empty(), "{} of {n} parts failed:\n{}", bad.len(), bad.join("\n"));
}

#[test]
fn a_part_written_by_the_wizard_with_curves_validates_and_maps() {
    let text = include_str!("fixtures/wizard-nmos-curves.bspart");
    let part = load(text).expect("loads");
    assert_eq!(part.bspart, "1.1");
    let errs: Vec<String> = validate(&part).into_iter().filter(|i| matches!(i.severity, Severity::Error)).map(|i| format!("{}: {}", i.path, i.message)).collect();
    assert!(errs.is_empty(), "{errs:?}");
    let c = &part.curves["coss_vs_vds"];
    assert_eq!((c.x_scale.as_deref(), c.y_scale.as_deref(), c.digitized, c.unverified, c.points.len()), (Some("log"), Some("log"), true, true, 15));
    assert_eq!(part.curves["rds_vs_tj"].points[2], [25.0, 0.022]);
    let b = to_bsc_part(&part).expect("maps");
    // the fitted junction in model.live.p overrides, the fields still give the threshold and kp
    assert!(b.p.get("cbd").and_then(|v| v.as_f64()).unwrap() > 2e-9);
    assert!((b.p.get("vto").and_then(|v| v.as_f64()).unwrap() - 3.0).abs() < 1e-9);
}
