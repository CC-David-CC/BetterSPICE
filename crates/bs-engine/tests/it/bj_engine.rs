//! Agent BJ, 6 November: regressions from the engine bug hunt.
use crate::common;
use bs_engine::analysis::{op, tran_with, SimOptions};
use common::*;

/// A low open-loop gain beside the default slew / gbw used to clip the output at gain x slew / (2 pi gbw) = 1.6 V
/// (the pole node's swing limit is the stage's current limit).
#[test]
fn low_gain_opamp_reaches_the_rails() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("U1", "opamp", &["a", "o", "o"], r#"{"gain":10}"#)]);
    let r = op(&c).unwrap();
    // gain / (1 + gain) = 4.545 V; the stage's tanh compresses it by 0.3 %
    assert!(close(v(&r, "o"), 5.0 * 10.0 / 11.0, 0.01), "{}", v(&r, "o"));
}

#[test]
fn clipped_opamp_parameters_are_warned() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":1}"#), ("U1", "opamp", &["a", "o", "o"], r#"{"gain":100,"gbw":1e8}"#)]);
    assert!(c.diags.iter().any(|d| d.code == "W_PARAM" && d.message.contains("U1")), "{:?}", c.diags);
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":1}"#), ("U1", "opamp", &["a", "o", "o"], "{}")]);
    assert!(!c.diags.iter().any(|d| d.code == "W_PARAM"), "{:?}", c.diags);
}

/// The hard-switched push-pull with a tapped secondary used to stop with E_SINGULAR at 180 us at reltol 1e-6: behind the
/// gate edge the truncation estimate read the round-off of the charges (the island of the secondary floats on 1e-7 S
/// beside C/h = 1e4 S) as curvature and asked for steps down to 1e-18 s. Slow (about 20 s optimised), so ignored by default:
/// `cargo test -p bs-engine --release --test bj_engine -- --ignored`.
#[test]
#[ignore]
fn push_pull_tapped_secondary_runs_at_reltol_1e6() {
    let json = std::fs::read_to_string(format!("{}/../../examples/transformers/push-pull-tapped-secondary-two-outputs.bsc", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let c = bs_engine::load(&json).unwrap();
    let o = SimOptions { reltol: 1e-6, abstol: 1e-9, ..SimOptions::default() };
    let w = tran_with(&c, 200e-6, 1e-7, &o).unwrap_or_else(|d| panic!("{} {}", d[0].code, d[0].message));
    assert!(*w.t.last().unwrap() >= 199e-6);
}

/// BJ-01: a MOSFET with a drain-bulk capacitor (or Meyer / overlap charges) at a drain bias above 4 V started its transient with
/// a charge jump: the DC iteration whose drain step 0 -> 5 V `limvds` held to 4 V counted as converged (a cut-off device feels
/// nothing else), and the capacitor state it left was that of 4 V. The drain dipped 0.75 V in the first 0.1 ns.
#[test]
fn mosfet_with_junction_caps_starts_its_transient_at_rest() {
    for p in [r#"{"level":1,"vto":1.7,"kp":0.05,"cbd":1.5e-13}"#, r#"{"level":1,"vto":1.7,"kp":0.05,"cgdo":2.6e-12,"cgso":1e-11,"cbs":2e-13}"#, r#"{"level":2,"vto":1.7,"w":1e-4,"l":2e-6,"tox":2e-8,"cj":1e-4,"cbd":1e-13}"#] {
        let c = net(&[("VD", "vdc", &["vd", "0"], r#"{"v":5}"#), ("RD", "res", &["vd", "d"], r#"{"r":100}"#), ("M1", "nmos", &["d", "0", "0", "0"], p)]);
        let w = bs_engine::analysis::tran(&c, 2e-8, 1e-9).unwrap();
        let s = w.get("V(d)").unwrap();
        let (lo, hi) = s.values.iter().fold((f64::MAX, f64::MIN), |(l, h), &v| (l.min(v), h.max(v)));
        assert!(hi - lo < 1e-3, "{p}: V(d) moved {lo}..{hi} with nothing happening");
    }
}
