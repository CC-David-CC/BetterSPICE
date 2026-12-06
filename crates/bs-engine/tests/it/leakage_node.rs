//! W_LEAKAGE_NODE: a node whose operating point is set by leakage (gmin) only.
use crate::common;
use bs_engine::*;
use common::*;

fn leak(d: &[Diag]) -> Vec<&Diag> {
    d.iter().filter(|d| d.code == "W_LEAKAGE_NODE").collect()
}

/// A hold capacitor behind an off MOSFET (gate at 0 V, source at 3 V): the node has the body diode's reverse
/// leakage and gmin only.
fn hold() -> Circuit {
    net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":3}"#),
        ("M1", "nmos", &["h", "0", "in", "0"], "{}"),
        ("C1", "cap", &["h", "0"], r#"{"c":1e-9}"#),
    ])
}

#[test]
fn hold_node_behind_an_off_mosfet_gets_the_warning() {
    let c = hold();
    let op = analysis::op(&c).unwrap();
    let w = leak(&op.diags);
    assert_eq!(w.len(), 1, "{:#?}", op.diags);
    assert!(w[0].message.contains("Net h"), "{}", w[0].message);
    assert!(w[0].parts.iter().any(|p| p == "M1") && w[0].parts.iter().any(|p| p == "C1"), "{:?}", w[0].parts);
    assert!(w[0].fix.contains("leakage only") && w[0].fix.contains("1 GΩ"), "{}", w[0].fix);
    // the op before a transient says it too
    let t = analysis::tran(&c, 1e-6, 1e-7).unwrap();
    assert_eq!(leak(&t.diags).len(), 1, "{:#?}", t.diags);
}

#[test]
fn biased_nodes_get_no_warning() {
    // a divider, a diode in reverse behind a 1 GOhm leak, and a MOSFET gate biased through a resistor
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":5}"#),
        ("R1", "res", &["in", "m"], r#"{"r":1000}"#),
        ("R2", "res", &["m", "0"], r#"{"r":1000}"#),
        ("D1", "diode", &["0", "k"], "{}"),
        ("R3", "res", &["k", "in"], r#"{"r":1e9}"#),
        ("R4", "res", &["in", "g"], r#"{"r":1e6}"#),
        ("R5", "res", &["g", "0"], r#"{"r":1e6}"#),
        ("M1", "nmos", &["in", "g", "0", "0"], "{}"),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(leak(&op.diags).is_empty(), "{:#?}", op.diags);
}

#[test]
fn adding_the_suggested_leakage_clears_the_warning() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":3}"#),
        ("M1", "nmos", &["h", "0", "in", "0"], "{}"),
        ("C1", "cap", &["h", "0"], r#"{"c":1e-9}"#),
        ("RL", "res", &["h", "0"], r#"{"r":1e9}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(leak(&op.diags).is_empty(), "{:#?}", op.diags);
}

#[test]
fn a_huge_operating_point_voltage_is_not_written_out_in_full() {
    // 1e300 A into 1e300 ohm: the net sits at about 1e307 V, held by gmin only. The message printed it with {:.4}, 308
    // digits and four decimals (the edge suite's D32 rule: no number of more than 20 digits in a message; T1)
    let c = net(&[("I1", "idc", &["n", "0"], r#"{"i":1e300}"#), ("R1", "res", &["n", "0"], r#"{"r":1e300}"#)]);
    let op = analysis::op(&c).unwrap();
    let w = leak(&op.diags);
    assert_eq!(w.len(), 1, "{:#?}", op.diags);
    let longest = w[0].message.split(|ch: char| !ch.is_ascii_digit()).map(str::len).max().unwrap_or(0);
    assert!(longest <= 20, "a number of {longest} digits: {}", w[0].message);
    assert!(w[0].message.contains("e307 V"), "{}", w[0].message);
}
