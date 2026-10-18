mod common;
use bs_engine::analysis::{self, SimOptions};
use bs_engine::*;
use common::*;

fn err(r: Result<Circuit, Vec<Diag>>) -> Vec<Diag> {
    match r {
        Ok(c) => c.diags,
        Err(d) => d,
    }
}

fn find<'a>(d: &'a [Diag], code: &str) -> &'a Diag {
    d.iter().find(|x| x.code == code).unwrap_or_else(|| panic!("no {code} in {d:#?}"))
}

#[test]
fn no_ground() {
    let d = err(load(&read("no_ground.bsc")));
    let x = find(&d, codes::E_NO_GROUND);
    assert_eq!(x.message, "The circuit has no ground.");
    assert_eq!(x.parts, vec!["V1"]);
}

#[test]
fn floating_net_names_net_and_parts() {
    let d = err(load(&read("floating_cap.bsc")));
    let x = find(&d, codes::E_FLOATING_NET);
    assert!(x.is_error());
    assert!(x.message.contains("C1 pin 2") && x.message.contains("C2 pin 1"), "{}", x.message);
    assert!(x.message.ends_with("has no DC path to ground."), "{}", x.message);
    assert!(x.parts.contains(&"C1".to_string()) && x.parts.contains(&"C2".to_string()));
    assert!(x.fix.contains("C1") || x.fix.contains("C2"), "{}", x.fix);
}

#[test]
fn floating_mos_gate() {
    let d = err(net_unchecked(&[
        ("V1", "vdc", &["vdd", "0"], r#"{"v":5}"#),
        ("R1", "res", &["vdd", "d"], "{}"),
        ("M1", "nmos", &["d", "g", "0"], "{}"),
        ("C1", "cap", &["g", "0"], "{}"),
    ]));
    let x = find(&d, codes::E_FLOATING_NET);
    assert!(x.message.contains("M1 pin g"), "{}", x.message);
}

#[test]
fn unconnected_pin_warning() {
    let c = net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("R1", "res", &["a", ""], "{}")]).unwrap();
    let x = find(&c.diags, codes::E_UNCONNECTED_PIN);
    assert_eq!(x.severity, Severity::Warning);
    assert_eq!(x.message, "R1 pin 2 is not connected to anything.");
}

#[test]
fn vsrc_loop() {
    let d = err(net_unchecked(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("V2", "vdc", &["a", "0"], r#"{"v":3}"#),
        ("R1", "res", &["a", "0"], "{}"),
    ]));
    let x = find(&d, codes::E_VSRC_LOOP);
    assert!(x.message.starts_with("V1 and V2 form a loop"), "{}", x.message);
    assert_eq!(x.parts, vec!["V1", "V2"]);
}

#[test]
fn vsrc_inductor_loop() {
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("L1", "ind", &["a", "0"], "{}")]));
    let x = find(&d, codes::E_VSRC_LOOP);
    assert!(x.message.contains("V1") && x.message.contains("L1"));
}

#[test]
fn vsrc_short() {
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "a"], "{}"), ("R1", "res", &["a", "0"], "{}")]));
    let x = find(&d, codes::E_VSRC_SHORT);
    assert_eq!(x.message, "V1 is shorted: V1 pin + and V1 pin - are both on net a.");
}

#[test]
fn isrc_open() {
    let d = err(net_unchecked(&[("I1", "idc", &["a", "0"], "{}"), ("C1", "cap", &["a", "0"], "{}")]));
    let x = find(&d, codes::E_ISRC_OPEN);
    assert!(x.message.starts_with("I1 has no DC path for its current"), "{}", x.message);
    assert!(x.message.contains("C1 pin 1"), "{}", x.message);
    assert!(!d.iter().any(|y| y.code == codes::E_FLOATING_NET), "{d:#?}");
}

#[test]
fn param_out_of_range() {
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("R1", "res", &["a", "0"], r#"{"r":-5}"#)]));
    let x = find(&d, codes::E_PARAM);
    assert_eq!(x.message, "R1 parameter r = -5 is out of range; allowed > 0.");
    assert_eq!(x.parts, vec!["R1"]);
}

#[test]
fn param_not_a_number() {
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("C1", "cap", &["a", "0"], r#"{"c":"big"}"#)]));
    let x = find(&d, codes::E_PARAM);
    assert!(x.message.starts_with("C1 parameter c = \"big\" is not a number"), "{}", x.message);
}

#[test]
fn model_unknown_type_and_pin_count() {
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("X1", "flux_capacitor", &["a", "0"], "{}")]));
    let x = find(&d, codes::E_MODEL);
    assert!(x.message.contains("X1") && x.message.contains("flux_capacitor"));
    let d = err(net_unchecked(&[("V1", "vdc", &["a", "0"], "{}"), ("R1", "res", &["a", "0", "b"], "{}")]));
    let x = find(&d, codes::E_MODEL);
    assert_eq!(x.message, "R1 (res) has 3 pins; this type needs 2.");
}

#[test]
fn singular_names_branch() {
    // bypass the pre-checks to reach the matrix
    let json = r#"{"bsc":1,"parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
        {"id":"V2","type":"vdc","pins":[[2,0],[2,4]],"p":{"v":3}},
        {"id":"R1","type":"res","pins":[[4,0],[4,4]]},
        {"id":"G","type":"gnd","pins":[[0,4]]}],
        "wires":[[0,0,2,0],[2,0,4,0],[0,4,2,4],[2,4,4,4]]}"#;
    let c = parse(json).unwrap();
    let mut e = bs_engine::engine::Engine::new(&c).unwrap();
    let d = e.op().unwrap_err();
    // the singular branch is named as the loop it closes
    assert_eq!(d.code, codes::E_VSRC_LOOP, "{}", d.message);
    assert!(d.message.starts_with("V2 and V1 form a loop") || d.message.starts_with("V1 and V2 form a loop"), "{}", d.message);
}

#[test]
fn newton_failure_names_device() {
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":5}"#), ("R1", "res", &["in", "a"], r#"{"r":10}"#), ("D1", "diode", &["a", "0"], "{}")]);
    let o = SimOptions { itl_dc: 2, ..SimOptions::default() };
    let d = analysis::op_with(&c, &o).unwrap_err();
    let x = find(&d, codes::E_NEWTON);
    assert!(x.message.contains("D1"), "{}", x.message);
    assert!(x.parts.contains(&"D1".to_string()));
    assert!(x.fix.contains("D1"));
}

#[test]
fn timestep_failure_names_device() {
    let c = net(&[
        ("V1", "vpulse", &["in", "0"], r#"{"v1":0,"v2":5,"rise":1e-6,"width":1e-3,"period":2e-3}"#),
        ("R1", "res", &["in", "a"], r#"{"r":10}"#),
        ("D1", "diode", &["a", "0"], "{}"),
    ]);
    let o = SimOptions { itl_tran: 1, ..SimOptions::default() };
    let d = analysis::tran_with(&c, 1e-3, 1e-5, &o).unwrap_err();
    let x = find(&d, codes::E_TIMESTEP);
    assert!(x.message.contains("D1"), "{}", x.message);
    assert!(x.time.is_some());
}
