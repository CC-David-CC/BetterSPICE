//! A dragged duty (Live::ramp_param on a square wave) must not slow the engine to a crawl (HB round 2).
use crate::common;
use bs_engine::*;
use common::*;

#[test]
fn a_dragged_duty_keeps_the_step_count_bounded() {
    let c = net(&[("V1", "vsquare", &["in", "0"], r#"{"freq":3,"vlo":0,"vhi":5,"duty":0.5}"#), ("R1", "res", &["in", "0"], r#"{"r":1000}"#)]);
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-4);
    l.advance(1.5, 1e5);
    let mut steps = 0u64;
    for k in 1..=20 {
        l.ramp_param("V1", "duty", 0.5 + k as f64 * 0.02, 0.0167, 0.25).unwrap();
        let r = l.advance(0.05, 200.0);
        steps += r.steps as u64;
    }
    eprintln!("steps {steps} t {}", l.frame().t);
    // 1 s of run time at dt = 1e-4 is 10 000 steps; edges and a ramp add a few hundred, not millions
    assert!(steps < 40_000, "{steps} steps for 1 s of run time");
}
