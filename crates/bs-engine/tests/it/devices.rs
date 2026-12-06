use crate::common;
use bs_engine::analysis;
use common::*;

#[test]
fn divider_op() {
    let c = load_file("divider.bsc");
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "OUT") - 7.5).abs() < 1e-6, "{:?}", op.node_v);
}

#[test]
fn diode_forward() {
    // 5 V, 1k, diode: solve I = Is(exp(Vd/Vt)-1), 5 = 1000 I + Vd
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":5}"#), ("R1", "res", &["in", "a"], r#"{"r":1000}"#), ("D1", "diode", &["a", "0"], "{}")]);
    let op = analysis::op(&c).unwrap();
    let vd = v(&op, "a");
    let vt = bs_engine::num::VT;
    let i = (5.0 - vd) / 1000.0;
    let id = 1e-14 * ((vd / vt).exp() - 1.0) + 1e-12 * vd;
    assert!((i - id).abs() < 1e-9, "vd {vd} i {i} id {id}");
    assert!(vd > 0.6 && vd < 0.75);
}
