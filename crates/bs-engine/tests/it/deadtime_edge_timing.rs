//! The dead-time generator's edges start at the input's crossing, interpolated between accepted points, not at the
//! accepted point of the event (which the engine resolves only to EVENT_TOL, 1 ns): at a 1 ns step outA used to cross
//! 0.40 ns late.
use crate::common;
use bs_engine::analysis;
use common::*;

#[test]
fn deadtime_edges_follow_the_interpolated_crossing() {
    let c = net(&[
        ("VI", "vpulse", &["IN", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":4.99e-6,"period":1e-5}"#),
        ("U1", "deadtime", &["IN", "OA", "OB", "0"], r#"{"td":5e-7}"#),
        ("RA", "res", &["OA", "0"], r#"{"r":10000}"#),
        ("RB", "res", &["OB", "0"], r#"{"r":10000}"#),
    ]);
    let w = analysis::tran(&c, 2.5e-5, 1e-9).unwrap();
    // exact: the input crosses the 2.55 V upper threshold (2.5 V + half the 0.1 V hysteresis) 5.1 ns into its 10 ns ramp,
    // outA starts td = 500 ns later and its 10 ns smoothstep behind 50 ohm into 10 k reaches 2.5 V at x = 0.501667
    let x = 0.5 + (2.5 / (5.0 * 10000.0 / 10050.0) - 0.5) / 1.5;
    let exact = 1e-6 + 5.1e-9 + 5e-7 + x * 1e-8;
    let c0 = rising_crossings(&w, "V(OA)", 2.5);
    let t = c0.iter().copied().find(|t| *t > 1.4e-6 && *t < 1.6e-6).expect("outA rises");
    assert!((t - exact).abs() < 0.05e-9, "outA crosses at {t:e}, exact {exact:e}");
    // the next period's edge is as exact (the timing does not drift)
    let t2 = c0.iter().copied().find(|t| *t > 1.14e-5 && *t < 1.16e-5).expect("second rise");
    assert!((t2 - exact - 1e-5).abs() < 0.05e-9, "{t2:e}");
}
