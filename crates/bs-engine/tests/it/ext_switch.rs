//! sw: every variant routes the right contacts; live clicks and momentary push.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

/// 5 V at com through the switch into 1 k loads on the given nets.
fn op_sw(variant: &str, pins: &[&str], params: &str, loads: &[&str], coms: &[&str]) -> OpResult {
    let mut parts: Vec<(String, String, Vec<String>, String)> = Vec::new();
    for (k, c) in coms.iter().enumerate() {
        parts.push((format!("V{k}"), "vdc".into(), vec![c.to_string(), "0".into()], r#"{"v":5}"#.into()));
    }
    parts.push(("S1".into(), "sw".into(), pins.iter().map(|s| s.to_string()).collect(), params.into()));
    for (k, l) in loads.iter().enumerate() {
        parts.push((format!("R{k}"), "res".into(), vec![l.to_string(), "0".into()], r#"{"r":1000}"#.into()));
    }
    let pv: Vec<Vec<&str>> = parts.iter().map(|p| p.2.iter().map(|s| s.as_str()).collect()).collect();
    let list: Vec<(&str, &str, &[&str], &str)> = parts.iter().zip(&pv).map(|(p, v)| (p.0.as_str(), p.1.as_str(), v.as_slice(), p.3.as_str())).collect();
    let c = net_var(&list, &[("S1", variant)]);
    analysis::op(&c).unwrap()
}

const ON: f64 = 5.0 * 1000.0 / 1000.02;

fn on(op: &OpResult, n: &str) -> bool {
    let x = v(op, n);
    assert!(close(x, ON, 1e-6) || x.abs() < 1e-5, "{n} = {x}");
    x > 2.5
}

#[test]
fn spst_and_dpst() {
    assert!(!on(&op_sw("spst", &["c", "a"], "{}", &["a"], &["c"]), "a"));
    assert!(on(&op_sw("spst", &["c", "a"], r#"{"state":1}"#, &["a"], &["c"]), "a"));
    let op = op_sw("dpst", &["c1", "a1", "c2", "a2"], r#"{"state":1}"#, &["a1", "a2"], &["c1", "c2"]);
    assert!(on(&op, "a1") && on(&op, "a2"));
}

#[test]
fn spdt_dpdt_toggle_slide() {
    let op = op_sw("spdt", &["c", "a", "b"], "{}", &["a", "b"], &["c"]);
    assert!(on(&op, "a") && !on(&op, "b"));
    let op = op_sw("spdt", &["c", "a", "b"], r#"{"state":1}"#, &["a", "b"], &["c"]);
    assert!(!on(&op, "a") && on(&op, "b"));
    let op = op_sw("dpdt", &["c1", "a1", "b1", "c2", "a2", "b2"], r#"{"state":1}"#, &["a1", "b1", "a2", "b2"], &["c1", "c2"]);
    assert!(!on(&op, "a1") && on(&op, "b1") && !on(&op, "a2") && on(&op, "b2"));
    let op = op_sw("toggle", &["c", "a", "b"], r#"{"state":1}"#, &["a", "b"], &["c"]);
    assert!(!on(&op, "a") && on(&op, "b"));
    let op = op_sw("slide", &["c", "a", "b"], r#"{"state":1}"#, &["a", "b"], &["c"]);
    assert!(!on(&op, "a") && on(&op, "b"));
}

#[test]
fn push_buttons_are_momentary() {
    assert!(!on(&op_sw("push_no", &["c", "a"], "{}", &["a"], &["c"]), "a"));
    assert!(on(&op_sw("push_no", &["c", "a"], r#"{"pressed":1}"#, &["a"], &["c"]), "a"));
    assert!(on(&op_sw("push_nc", &["c", "a"], "{}", &["a"], &["c"]), "a"));
    assert!(!on(&op_sw("push_nc", &["c", "a"], r#"{"pressed":1}"#, &["a"], &["c"]), "a"));
}

#[test]
fn dip_bank_bits() {
    let pins = ["c1", "a1", "c2", "a2", "c3", "a3", "c4", "a4"];
    let op = op_sw("dip4", &pins, r#"{"state":5}"#, &["a1", "a2", "a3", "a4"], &["c1", "c2", "c3", "c4"]);
    assert_eq!([on(&op, "a1"), on(&op, "a2"), on(&op, "a3"), on(&op, "a4")], [true, false, true, false]);
    let pins: Vec<String> = (1..=8).flat_map(|k| [format!("c{k}"), format!("a{k}")]).collect();
    let pr: Vec<&str> = pins.iter().map(|s| s.as_str()).collect();
    let loads: Vec<String> = (1..=8).map(|k| format!("a{k}")).collect();
    let coms: Vec<String> = (1..=8).map(|k| format!("c{k}")).collect();
    let l: Vec<&str> = loads.iter().map(|s| s.as_str()).collect();
    let cm: Vec<&str> = coms.iter().map(|s| s.as_str()).collect();
    let op = op_sw("dip8", &pr, r#"{"state":129}"#, &l, &cm);
    let got: Vec<bool> = l.iter().map(|n| on(&op, n)).collect();
    assert_eq!(got, vec![true, false, false, false, false, false, false, true]);
}

#[test]
fn rotary_positions() {
    let pins = ["c", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    for pos in 0..5 {
        let op = op_sw("rotary", &pins, &format!(r#"{{"state":{pos},"positions":5}}"#), &pins[1..], &["c"]);
        for k in 0..8 {
            assert_eq!(on(&op, pins[k + 1]), k == pos, "pos {pos} pin {k}");
        }
    }
}

#[test]
fn tact4_micro_reed() {
    // tact4: a1-a2 and b1-b2 always joined, pressed joins a to b
    let op = op_sw("tact4", &["c", "a2", "b1", "b2"], "{}", &["a2", "b1", "b2"], &["c"]);
    assert!(close(v(&op, "a2"), 5.0 * 1000.0 / 1000.02, 1e-6));
    assert!(v(&op, "b1").abs() < 1e-5 && v(&op, "b2").abs() < 1e-5);
    let op = op_sw("tact4", &["c", "a2", "b1", "b2"], r#"{"state":1}"#, &["a2", "b1", "b2"], &["c"]);
    assert!(v(&op, "b1") > 4.9 && v(&op, "b2") > 4.9);
    // micro: released com-nc, pressed com-no
    let op = op_sw("micro", &["c", "nc", "no"], "{}", &["nc", "no"], &["c"]);
    assert!(on(&op, "nc") && !on(&op, "no"));
    let op = op_sw("micro", &["c", "nc", "no"], r#"{"state":1}"#, &["nc", "no"], &["c"]);
    assert!(!on(&op, "nc") && on(&op, "no"));
    // reed: closed by a field above b_close
    assert!(!on(&op_sw("reed", &["c", "a"], r#"{"b_field":0.5e-3}"#, &["a"], &["c"]), "a"));
    assert!(on(&op_sw("reed", &["c", "a"], r#"{"b_field":2e-3}"#, &["a"], &["c"]), "a"));
}

#[test]
fn reed_field_hysteresis_live() {
    let c = net_var(
        &[("V1", "vdc", &["c", "0"], r#"{"v":5}"#), ("S1", "sw", &["c", "a"], "{}"), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)],
        &[("S1", "reed")],
    );
    let mut l = Live::new(&c).unwrap();
    for (b, want) in [(0.8e-3, false), (1.1e-3, true), (0.7e-3, true), (0.5e-3, false)] {
        l.set_param("S1", "b_field", b).unwrap();
        l.advance(1e-3, 1000.0);
        assert_eq!(node(&l, "a") > 2.5, want, "b = {b}");
    }
}

fn node(l: &Live, name: &str) -> f64 {
    let f = l.frame();
    let i = f.net_names.iter().position(|n| n == name).unwrap();
    f.node_v[i]
}

#[test]
fn live_click_toggles_with_break_before_make() {
    let c = net_var(
        &[
            ("V1", "vdc", &["c", "0"], r#"{"v":5}"#),
            ("S1", "sw", &["c", "a", "b"], "{}"),
            ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
            ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
        ],
        &[("S1", "spdt")],
    );
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1000.0);
    assert!(node(&l, "a") > 4.9 && node(&l, "b") < 0.01);
    l.set_param("S1", "state", 1.0).unwrap();
    // break before make: a opens at once, b closes t_break = 1 ms later
    l.advance(0.5e-3, 1000.0);
    assert!(node(&l, "a") < 0.01 && node(&l, "b") < 0.01, "a {} b {}", node(&l, "a"), node(&l, "b"));
    l.advance(1e-3, 1000.0);
    assert!(node(&l, "a") < 0.01 && node(&l, "b") > 4.9);
    assert_eq!(l.frame().state[2], 1.0);
}

#[test]
fn live_momentary_push() {
    let c = net_var(
        &[
            ("V1", "vdc", &["c", "0"], r#"{"v":5}"#),
            ("S1", "sw", &["c", "a"], "{}"),
            ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ],
        &[("S1", "push_no")],
    );
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1000.0);
    assert!(node(&l, "a") < 0.01);
    l.set_param("S1", "pressed", 1.0).unwrap();
    l.advance(1e-3, 1000.0);
    assert!(node(&l, "a") > 4.9);
    l.set_param("S1", "pressed", 0.0).unwrap();
    l.advance(1e-3, 1000.0);
    assert!(node(&l, "a") < 0.01);
}

#[test]
fn sw_diags() {
    let r = net_unchecked(&[
        ("V1", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("S1", "sw", &["c", "a"], r#"{"state":3}"#),
        ("R1", "res", &["a", "0"], "{}"),
    ]);
    let d = match r {
        Ok(c) => c.diags,
        Err(d) => d,
    };
    let e = d.iter().find(|d| d.code == codes::E_PARAM).expect("state diag");
    assert_eq!(e.message, "S1 (sw spst) parameter state = 3 is out of range. Allowed values: 0 to 1 (whole numbers).");
    assert_eq!(e.parts, vec!["S1".to_string()]);
}
