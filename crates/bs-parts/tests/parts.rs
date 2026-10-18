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
        assert!(!tpl.fields.is_empty(), "{} has no fields", tpl.name);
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
    assert_eq!(e, vec!["electrical.vout: min 3.35 V is greater than typ 3.3 V; expected min ≤ typ ≤ max"]);
}

#[test]
fn wrong_unit() {
    let e = errors(&with(LDO, r#""vdo": { "typ": 0.25, "unit": "V" }"#, r#""vdo": { "typ": 0.25, "unit": "mV" }"#));
    assert_eq!(e, vec![r#"electrical.vdo.unit: "mV" does not match the template unit "V"; store values in SI base units"#]);
}

#[test]
fn missing_required() {
    let e = errors(&with(LDO, r#""vdo": { "typ": 0.25, "unit": "V" },"#, ""));
    assert_eq!(e, vec!["electrical.vdo: missing; required by regulator.ldo for simulation (Dropout voltage, V_DO)"]);
}

#[test]
fn unknown_kind_and_version() {
    let e = errors(&with(LDO, "regulator.ldo", "regulator.ld0"));
    assert!(e[0].starts_with(r#"kind: "regulator.ld0" is not a known kind; expected one of "#), "{:?}", e);
    let e = errors(&with(LDO, r#""bspart": "1.0""#, r#""bspart": "2.0""#));
    assert_eq!(e, vec![r#"bspart: version "2.0" is not supported; this reader handles 1.x"#]);
}

#[test]
fn duplicate_pin_and_bad_live_pin() {
    let e = errors(&with(LDO, r#"{"number":"3","name":"OUT""#, r#"{"number":"2","name":"OUT""#));
    assert_eq!(e, vec![r#"package.pins[2].number: "2" is used twice"#]);
    let src = with(LDO, r#""noise": { "psrr": 65 }"#, r#""noise": { "psrr": 65 }, "model": { "live": { "device": "reg", "pins": { "out": "6" } } }"#);
    assert_eq!(errors(&src), vec![r#"model.live.pins.out: package pin "6" does not exist; package pins are 1, 2, 3"#]);
}

#[test]
fn unsorted_curve() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#,
        r#""noise": { "psrr": 65 }, "curves": { "psrr": { "x_unit": "Hz", "y_unit": "dB", "points": [[100, 70], [1000, 65], [1000, 60]] } }"#);
    assert_eq!(errors(&src), vec!["curves.psrr.points[2]: x 1000 Hz is not greater than the previous x 1000 Hz; points must be sorted by strictly increasing x"]);
}

#[test]
fn unknown_key_is_warning_and_preserved() {
    let src = with(LDO, r#""noise": { "psrr": 65 }"#, r#""noise": { "psrr": 65 }, "x_custom": 1"#);
    let (p, w) = load_with_warnings(&src).unwrap();
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].message, "x_custom: unknown top-level key; kept but ignored");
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
