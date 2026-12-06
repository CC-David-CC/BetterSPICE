use crate::common;
use bs_engine::*;
use common::*;

fn rc() -> Circuit {
    net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":10}"#),
        ("S1", "switch", &["in", "a"], r#"{"closed":1}"#),
        ("R1", "res", &["a", "out"], r#"{"r":1000}"#),
        ("C1", "cap", &["out", "0"], r#"{"c":1e-6}"#),
    ])
}

fn vout(l: &Live) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|n| n.name == "out").unwrap();
    l.frame().node_v[n]
}

#[test]
fn set_param_in_place_changes_physics() {
    let mut l = Live::new(&rc()).unwrap();
    // OP: cap charged to 10 V
    assert!((vout(&l) - 10.0).abs() < 1e-6);
    l.set_param("V1", "v", 5.0).unwrap();
    l.advance(5e-3, 1e4);
    // tau = 1 ms: after 5 tau within 1 %
    assert!((vout(&l) - 5.0).abs() < 0.05, "{}", vout(&l));
    // open the switch: the cap holds its charge
    l.set_param("S1", "closed", 0.0).unwrap();
    l.set_param("V1", "v", 0.0).unwrap();
    l.advance(1e-3, 1e4);
    assert!((vout(&l) - 5.0).abs() < 0.05, "{}", vout(&l));
    assert_eq!(l.frame().state[l.circuit().part_index("S1").unwrap()], 0.0);
}

#[test]
fn set_param_rejects_bad_value() {
    let mut l = Live::new(&rc()).unwrap();
    let d = l.set_param("R1", "r", -1.0).unwrap_err();
    assert_eq!(d.code, codes::E_PARAM);
    assert!(d.message.contains("R1"));
    let d = l.set_param("R9", "r", 1.0).unwrap_err();
    assert!(d.message.contains("R9"));
}

#[test]
fn edit_keeps_capacitor_voltage() {
    let mut l = Live::new(&rc()).unwrap();
    l.set_param("S1", "closed", 0.0).unwrap();
    l.advance(1e-4, 1e4);
    let v0 = vout(&l);
    assert!((v0 - 10.0).abs() < 1e-3);
    // add a 1 Mohm bleeder across C1: topology edit
    let mut c2 = l.circuit().clone();
    let pins = c2.part("C1").unwrap().pins.clone();
    c2.file.parts.push(PartDef {
        id: "R9".into(),
        kind: "res".into(),
        pins: vec![[pins[0][0], pins[0][1]], [pins[1][0], pins[1][1]]],
        p: serde_json::from_str(r#"{"r":1e6}"#).unwrap(),
        ..PartDef::default()
    });
    let c2 = from_file(c2.file).unwrap();
    let t_before = l.frame().t;
    l.edit(&c2).unwrap();
    assert!((l.frame().t - t_before).abs() < 1e-12, "time continues");
    assert!((vout(&l) - v0).abs() < 1e-3, "voltage kept: {}", vout(&l));
    // the bleeder discharges it with tau = 1 s
    l.advance(0.1, 1e5);
    let exp = v0 * (-0.1f64).exp();
    assert!((vout(&l) - exp).abs() < 0.02, "{} vs {exp}", vout(&l));
}

#[test]
fn edit_with_error_reports_and_keeps_running() {
    let mut l = Live::new(&rc()).unwrap();
    let bad = net_unchecked(&[("V1", "vdc", &["in", "in"], "{}"), ("R1", "res", &["in", "0"], "{}")]).err().unwrap();
    assert!(bad.iter().any(|d| d.code == codes::E_VSRC_SHORT));
    // a circuit that loads but has errors cannot be applied
    let mut c = rc();
    c.parts.retain(|p| p.kind != "gnd");
    c.has_ground = false;
    let d = l.edit(&c).unwrap_err();
    assert!(d.iter().any(|x| x.code == codes::E_NO_GROUND));
    let r = l.advance(1e-4, 1e4);
    assert!(r.diags.is_empty() && !r.stopped);
}

#[test]
fn advance_respects_step_budget_and_reset() {
    let c = load_file("bridge_rectifier.bsc");
    let mut l = Live::new(&c).unwrap();
    l.set_steps_per_ms(1.0);
    l.set_clock(Box::new(|| 0.0)); // frozen clock: the explicit step budget still applies
    let r = l.advance(1.0, 5.0);
    assert!(r.budget_hit);
    assert_eq!(r.steps, 5);
    assert!(l.frame().t < 1.0);
    l.reset().unwrap();
    assert_eq!(l.frame().t, 0.0);
}

#[test]
fn digital_trace_log() {
    let c = net(&[
        ("CK", "vpulse", &["clk", "0"], r#"{"v1":0,"v2":5,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":10e-6}"#),
        ("U1", "not", &["clk", "out"], "{}"),
        ("RL", "res", &["out", "0"], r#"{"r":1e5}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(50e-6, 1e4);
    let names = l.digital_names();
    assert_eq!(names[0].0, "U1.out");
    let log = l.take_digital();
    // initial value + 2 changes per period
    assert!(log.len() >= 9, "{log:?}");
    assert!(l.take_digital().is_empty());
}
