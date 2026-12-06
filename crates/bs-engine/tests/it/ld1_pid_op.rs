//! LD1 (0.9.0 hunt): the `pid` block's operating point is the loop's steady state. The DC solve took one sample of the
//! first guess and held it: a closed loop (sp 1 V, kp 2, a unity-gain RC plant) gave out = kp sp = 2 V with the plant
//! charged to 2 V, and the first transient sample moved it at once (to 0), settling at the steady state 0.667 V
//! (kp sp / (1 + kp), the hand calculation) only after the plant's time constant. Now the operating point is 0.667 V and a
//! transient from it stays there; the integrator holds its state (0) in the DC solve and integrates from there.
use crate::common;
use bs_engine::analysis;
use common::*;

fn plant(pid: &str) -> bs_engine::Circuit {
    net(&[
        ("U1", "pid", &["in", "sp", "out", "0"], pid),
        ("VSP", "vdc", &["sp", "0"], r#"{"v":1}"#),
        ("R1", "res", &["out", "in"], r#"{"r":10000}"#),
        ("C1", "cap", &["in", "0"], r#"{"c":4.7e-6}"#),
    ])
}

#[test]
fn pid_operating_point_is_the_loop_steady_state() {
    let c = plant(r#"{"kp":2,"ki":0,"fs":1000}"#);
    let op = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(close(v(&op, "out"), 2.0 / 3.0, 1e-4), "op out {}", v(&op, "out"));
    assert!(close(v(&op, "in"), 2.0 / 3.0, 1e-4), "op in {}", v(&op, "in"));
    // a transient from it stays (before: 2 V at t = 0, 0 V after the first sample)
    let w = analysis::tran(&c, 0.05, 1e-4).unwrap_or_else(|d| panic!("{d:#?}"));
    for t in [0.0, 1.5e-3, 1e-2, 4.9e-2] {
        let o = wave_at(&w, "V(out)", t);
        assert!((o - 2.0 / 3.0).abs() < 1e-3, "out at {t} s: {o}");
    }
    // a clamp holds the operating point at the limit (kp 20 alone gives 20 (1 - y) = y, 0.952 V; out_max 0.5 V caps it)
    let c = plant(r#"{"kp":20,"ki":0,"fs":1000,"out_max":0.5}"#);
    let op = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(close(v(&op, "out"), 0.5, 1e-3), "clamped op out {}", v(&op, "out"));
}

#[test]
fn pid_integrator_starts_from_the_operating_point() {
    // PI: the DC solve holds the integrator at 0 (no time passes in it), so the operating point is the P steady state and the
    // integral then removes the error (before: 2.02 V, the integrator had taken one step in the DC solve)
    let c = plant(r#"{"kp":2,"ki":20,"fs":1000}"#);
    let op = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(close(v(&op, "out"), 2.0 / 3.0, 1e-4), "op out {}", v(&op, "out"));
    let w = analysis::tran(&c, 0.6, 1e-4).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(wave_at(&w, "V(out)", 1e-3) < 0.7, "{}", wave_at(&w, "V(out)", 1e-3));
    assert!((wave_at(&w, "V(in)", 0.59) - 1.0).abs() < 0.01, "{}", wave_at(&w, "V(in)", 0.59));
}
