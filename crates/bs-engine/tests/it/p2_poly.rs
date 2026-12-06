//! P2 (0.7.0): POLY controlled sources (devices/poly.rs) against closed forms; the ngspice comparison is in
//! crates/bs-cli/tests/p2_ngspice.rs.
use crate::common;
use bs_engine::analysis;
use common::*;

fn op(parts: &[(&str, &str, &[&str], &str)]) -> bs_engine::OpResult {
    analysis::op(&net(parts)).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
fn one_control_polynomial_vcvs() {
    // 0 + 2 x + 0.5 x^2 at x = 3 V: 10.5 V
    let o = op(&[("V1", "vdc", &["c", "0"], r#"{"v":3}"#), ("E1", "vcvs", &["o", "0", "c", "0"], r#"{"poly":"0 2 0.5"}"#), ("RL", "res", &["o", "0"], r#"{"r":1000}"#)]);
    assert!((v(&o, "o") - 10.5).abs() < 1e-9, "{}", v(&o, "o"));
    // a JSON list and a constant term
    let o = op(&[("V1", "vdc", &["c", "0"], r#"{"v":-2}"#), ("E1", "vcvs", &["o", "0", "c", "0"], r#"{"poly":[1,0,0,1]}"#), ("RL", "res", &["o", "0"], r#"{"r":1000}"#)]);
    assert!((v(&o, "o") - (1.0 - 8.0)).abs() < 1e-9);
}

#[test]
fn two_control_terms_in_ngspice_order() {
    // p0 .. p9 = 1..10: 1 + 2 x1 + 3 x2 + 4 x1^2 + 5 x1 x2 + 6 x2^2 + 7 x1^3 + 8 x1^2 x2 + 9 x1 x2^2 + 10 x2^3
    let (x1, x2) = (1.5f64, -0.5f64);
    let want = 1.0 + 2.0 * x1 + 3.0 * x2 + 4.0 * x1 * x1 + 5.0 * x1 * x2 + 6.0 * x2 * x2 + 7.0 * x1.powi(3) + 8.0 * x1 * x1 * x2 + 9.0 * x1 * x2 * x2 + 10.0 * x2.powi(3);
    let o = op(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":1.5}"#),
        ("V2", "vdc", &["b", "0"], r#"{"v":-0.5}"#),
        ("E1", "vcvs:poly2", &["o", "0", "a", "0", "b", "0"], r#"{"poly":"1 2 3 4 5 6 7 8 9 10"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    assert!((v(&o, "o") - want).abs() < 1e-9, "{} vs {want}", v(&o, "o"));
    // three controls: the degree-2 terms are x1^2, x1 x2, x1 x3, x2^2, x2 x3, x3^2
    let (a, b, c) = (2.0f64, 3.0f64, 5.0f64);
    let want = 1.0 * a * a + 2.0 * a * b + 3.0 * a * c + 4.0 * b * b + 5.0 * b * c + 6.0 * c * c;
    let o = op(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":2}"#),
        ("V2", "vdc", &["b", "0"], r#"{"v":3}"#),
        ("V3", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("G1", "vccs:poly3", &["0", "o", "a", "0", "b", "0", "c", "0"], r#"{"poly":"0 0 0 0 1 2 3 4 5 6"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1}"#),
    ]);
    // the VCCS pushes its current from "+" (0) through the part into "-" (o): into the load
    assert!((v(&o, "o") - want).abs() < 1e-9, "{} vs {want}", v(&o, "o"));
}

#[test]
fn multiplier_and_current_controlled() {
    let o = op(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":3}"#),
        ("V2", "vdc", &["b", "0"], r#"{"v":4}"#),
        ("E1", "vcvs:poly2", &["o", "0", "a", "0", "b", "0"], r#"{"poly":"0 0 0 0 1"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    assert!((v(&o, "o") - 12.0).abs() < 1e-9);
    // H: output V = rt-poly of the current through the sense port: 2 mA through it, poly 0 1000 50000 -> 2 + 0.2 = 2.2 V
    let o = op(&[
        ("V1", "vdc", &["s", "0"], r#"{"v":2}"#),
        ("R1", "res", &["s", "m"], r#"{"r":1000}"#),
        ("H1", "ccvs", &["o", "0", "m", "0"], r#"{"poly":"0 1000 50000"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    assert!((v(&o, "o") - 2.2).abs() < 1e-9, "{}", v(&o, "o"));
    // F: current into "+" = poly of the sense current: 2 mA -> 0 + 3 * 2e-3 + 1000 * 4e-6 = 0.01 A through RL
    let o = op(&[
        ("V1", "vdc", &["s", "0"], r#"{"v":2}"#),
        ("R1", "res", &["s", "m"], r#"{"r":1000}"#),
        ("F1", "cccs", &["0", "o", "m", "0"], r#"{"poly":"0 3 1000"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1}"#),
    ]);
    assert!((v(&o, "o") - 0.01).abs() < 1e-9, "{}", v(&o, "o"));
}

#[test]
fn nonlinear_circuit_converges_and_ac_uses_the_slope() {
    // a squarer in feedback: out = x^2 / 10 from a 5 V control: 2.5 V
    let o = op(&[("V1", "vdc", &["c", "0"], r#"{"v":5}"#), ("E1", "vcvs", &["o", "0", "c", "0"], r#"{"poly":"0 0 0.1"}"#), ("RL", "res", &["o", "0"], r#"{"r":1000}"#)]);
    assert!((v(&o, "o") - 2.5).abs() < 1e-9);
    // AC gain at that operating point is d out / d x = 2 * 0.1 * 5 = 1
    let c = net(&[("V1", "vsin", &["c", "0"], r#"{"offset":5,"amp":0.1,"freq":1000,"ac_mag":1}"#), ("E1", "vcvs", &["o", "0", "c", "0"], r#"{"poly":"0 0 0.1"}"#), ("RL", "res", &["o", "0"], r#"{"r":1000}"#)]);
    let a = analysis::ac(&c, "V1", 1e3, 1e3, 1).unwrap_or_else(|d| panic!("{d:#?}"));
    let k = a.series.iter().position(|s| s.name.eq_ignore_ascii_case("V(o)")).expect("V(o)");
    // 1 V/V at the slope 1: 0 dB, 0 degrees
    assert!(a.series[k].mag_db[0].abs() < 1e-6 && a.series[k].phase_deg[0].abs() < 1e-6, "{} {}", a.series[k].mag_db[0], a.series[k].phase_deg[0]);
}

#[test]
fn four_current_controls_and_floating_sense_ports() {
    // F with four sense ports: currents 1, 2, 3, 4 mA, poly 0 + 1000 x1 + 1000 x2 + 1000 x3 + 1000 x4: 10 mA out of the load node's perspective
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![];
    let srcs: [(&str, &str, &str, &str, f64); 4] = [("V1", "s1", "m1", "R1", 1e3), ("V2", "s2", "m2", "R2", 500.0), ("V3", "s3", "m3", "R3", 1e3 / 3.0), ("V4", "s4", "m4", "R4", 250.0)];
    let _ = srcs;
    parts.push(("V1", "vdc", &["s1", "0"], r#"{"v":1}"#));
    parts.push(("V2", "vdc", &["s2", "0"], r#"{"v":1}"#));
    parts.push(("V3", "vdc", &["s3", "0"], r#"{"v":1}"#));
    parts.push(("V4", "vdc", &["s4", "0"], r#"{"v":1}"#));
    parts.push(("R1", "res", &["s1", "m1"], r#"{"r":1000,"tol":0}"#));
    parts.push(("R2", "res", &["s2", "m2"], r#"{"r":500,"tol":0}"#));
    parts.push(("R3", "res", &["s3", "m3"], r#"{"r":333.3333333333333,"tol":0}"#));
    parts.push(("R4", "res", &["s4", "m4"], r#"{"r":250,"tol":0}"#));
    parts.push(("F1", "cccs:poly4", &["0", "o", "m1", "0", "m2", "0", "m3", "0", "m4", "0"], r#"{"poly":"0 1000 1000 1000 1000"}"#));
    parts.push(("RL", "res", &["o", "0"], r#"{"r":1,"tol":0}"#));
    let o = op(&parts);
    // sense currents 1, 2, 3, 4 mA: 1000 * 10 mA = 10 A into 1 ohm
    assert!((v(&o, "o") - 10.0).abs() < 1e-6, "{}", v(&o, "o"));
    // a part with its sense ports left open still builds (the model check is the netlist's, not the engine's)
    let c = net_unchecked(&[("F1", "cccs:poly4", &["0", "o", "a", "b", "c", "d", "e", "f", "g", "h"], r#"{"poly":"0 1 1 1 1"}"#), ("RL", "res", &["o", "0"], r#"{"r":1}"#)]);
    let _ = c;
}
