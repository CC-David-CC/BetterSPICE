//! Generic subcircuit / IC: no model, vendor model, behavioural equivalent.
use crate::common;
use bs_engine::*;
use common::*;

#[test]
fn subckt_without_model_loads_with_a_warning() {
    // an imported unknown IC with 6 pins and no pinout: pins open, the rest simulates
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
        ("X3", "subckt", &["b", "n1", "n2", "0", "a", "n3"], "{}"),
    ]);
    let w: Vec<&Diag> = c.diags.iter().filter(|d| d.code == "W_NO_MODEL").collect();
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].message, "X3 has no model: assign one.");
    assert!(!c.diags.iter().any(|d| d.code == codes::E_UNCONNECTED_PIN || d.code == codes::E_FLOATING_NET), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "b") - 2.5).abs() < 1e-5); // open pins leak 1 GΩ
    let mut l = Live::new(&c).unwrap();
    assert!(!l.advance(1e-3, 1e9).stopped);
}

#[test]
fn vendor_model_is_accurate_only_in_live() {
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("X1", "subckt", &["a", "0", "o"], r#"{"model":"LM5116","lib":"lm5116.lib","pinout":"VIN:l GND:b OUT:r"}"#),
    ]);
    let d = c.diags.iter().find(|d| d.code == codes::E_MODEL).unwrap();
    assert_eq!(d.severity, Severity::Warning);
    assert!(d.message.starts_with("X1 (vendor model LM5116 from lm5116.lib) is accurate-only"), "{}", d.message);
    assert_eq!(d.parts, vec!["X1".to_string()]);
    Live::new(&c).unwrap();
}

#[test]
fn behavioural_equivalent() {
    // pinout OUT, GND, IN; equivalent reg (in, out, gnd) = subckt pins [2, 0, 1]
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":12}"#),
        ("X1", "subckt", &["out", "0", "in"], r#"{"pinout":"OUT:r GND:b IN:l","model":"LM7805","equiv":{"type":"reg","p":{"kind":"ldo","vset":5},"pins":[2,0,1]}}"#),
        ("RL", "res", &["out", "0"], r#"{"r":100}"#),
    ]);
    assert!(!c.diags.iter().any(|d| d.code == codes::E_MODEL), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "out") - 5.0).abs() < 0.01, "{}", v(&op, "out"));
    let k = c.part_index("X1").unwrap();
    // 50 mA out of OUT, into IN
    assert!((op.pin_i[k][0] + 0.05).abs() < 1e-3 && op.pin_i[k][2] > 0.05, "{:?}", op.pin_i[k]);
    // pin count must match the pinout
    let e = net_unchecked(&[("X1", "subckt", &["a", "b"], r#"{"pinout":"A:l B:r C:r"}"#), ("R", "res", &["a", "b"], "{}")]).unwrap_err();
    assert!(e.iter().any(|d| d.message == "X1 (subckt) has 2 pins, but its pinout lists 3."), "{e:#?}");
}

#[test]
fn diagnostics_use_the_variant_pin_names() {
    let c = net_var(
        &[
            ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
            ("R1", "res", &["a", "k"], r#"{"r":1000}"#),
            ("U1", "vref", &["k", "0", "k"], "{}"),
        ],
        &[("U1", "shunt")],
    );
    let e = bs_engine::engine::Engine::new(&c).unwrap();
    let k = c.part_index("U1").unwrap();
    let names: Vec<String> = (0..3).map(|i| e.parts[k].pin_names.name(i).into_owned()).collect();
    assert_eq!(names, vec!["cathode", "anode", "ref"]);
}

#[test]
fn isolated_ground_island_is_a_warning() {
    // shield ground tied to a connector and a cap only: no DC path, but the rest simulates
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("C1", "cap", &["GND2", "a"], r#"{"c":1e-9}"#),
        ("J1", "conn", &["GND2", "x"], r#"{"n":2}"#),
    ]);
    let w = c.diags.iter().find(|d| d.code == "W_FLOATING_NET").unwrap_or_else(|| panic!("{:#?}", c.diags));
    assert_eq!(w.severity, Severity::Warning);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "GND2").abs() < 1e-6);
}

#[test]
fn probe_and_label_parts_are_inert() {
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("PR1", "probe", &["a"], r#"{"kind":"v"}"#),
        ("LA1", "label", &["a"], r#"{"name":"OUT"}"#),
    ]);
    assert!(!c.diags.iter().any(|d| d.is_error()), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - 5.0).abs() < 1e-9);
}

#[test]
fn capabilities_list_core_and_ext_types() {
    let caps = bs_engine::devices::capabilities();
    let has = |t: &str| caps.iter().any(|(k, _)| *k == t);
    assert!(has("res") && has("adc") && has("fsm") && has("subckt"));
    assert!(has("relay") && has("sw"), "ext types are listed");
    assert!(!has("probe"));
}

#[test]
fn island_behind_a_model_less_box_is_determined() {
    // OUT of a model-less IC feeds a cap through a 1 mΩ link: only the box's 1 GΩ leak defines it
    let c = net(&[
        ("V1", "vdc", &["vin", "0"], r#"{"v":5}"#),
        ("X1", "subckt", &["vin", "out", "0"], r#"{"pinout":"IN:l OUT:r GND:b"}"#),
        ("R1", "res", &["out", "n"], r#"{"r":0.001}"#),
        ("C1", "cap", &["n", "0"], r#"{"c":1e-6}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "n").abs() < 1e-9);
    let k = c.part_index("X1").unwrap();
    // 5 V across the IN leak: 5 nA into IN, back out of GND
    assert!((op.pin_i[k][0] - 5e-9).abs() < 1e-12 && (op.pin_i[k][2] + 5e-9).abs() < 1e-12, "{:?}", op.pin_i[k]);
}
