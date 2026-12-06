//! Live::ramp_param: a slider dragged while running turns the parameter like a pot, linearly over simulated time,
//! instead of jumping once per screen frame (0.6.1).
use crate::common;
use bs_engine::*;
use common::*;

fn rc() -> Circuit {
    net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":1}"#),
        ("R1", "res", &["in", "out"], r#"{"r":1000}"#),
        ("C1", "cap", &["out", "0"], r#"{"c":1e-7}"#),
    ])
}

fn v(l: &Live, name: &str) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|n| n.name == name).unwrap();
    l.frame().node_v[n]
}

fn param(l: &Live, part: &str, key: &str) -> f64 {
    let c = l.circuit();
    c.parts[c.part_index(part).unwrap()].p[key].as_f64().unwrap()
}

/// Steps of at most 1 us, advanced one at a time: (t, V(in)) after each.
fn walk(l: &mut Live, until: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    while l.frame().t < until {
        l.advance(1e-6, 1e4);
        out.push((l.frame().t, v(l, "in")));
    }
    out
}

fn started() -> Live {
    let mut l = Live::new(&rc()).unwrap();
    l.set_dt(1e-6);
    l.advance(1e-5, 1e4);
    l
}

#[test]
fn a_ramp_moves_step_by_step_and_ends_exactly_on_the_value() {
    let mut l = started();
    let t0 = l.frame().t;
    l.ramp_param("V1", "v", 4.0, 1e-4, 1e-3).unwrap();
    assert_eq!(l.ramping(), 1);
    let rows = walk(&mut l, t0 + 2.1e-4);
    // never a jump: 3 V over 200 us (first_span 100 us times the lead 2) in steps of 1 us is 15 mV a step (a little more for the step aimed at)
    let mut prev = 1.0;
    let mut worst: f64 = 0.0;
    for &(t, x) in &rows {
        assert!(x >= prev - 1e-12, "the ramp went back at t = {t}: {x} after {prev}");
        worst = worst.max(x - prev);
        prev = x;
        // linear in time, never ahead of the value given: between the start and the end value
        assert!((1.0..=4.0).contains(&x), "{x}");
    }
    assert!(worst <= 0.031, "largest step {worst} V");
    assert!(rows.len() >= 100, "{} steps", rows.len());
    // half way in time, half way in value (within a step)
    let mid = rows.iter().find(|r| r.0 >= t0 + 1e-4).unwrap();
    assert!((mid.1 - 2.5).abs() < 0.07, "{mid:?}");
    // the end: exactly the value, as if set directly
    assert_eq!(v(&l, "in"), 4.0);
    assert_eq!(param(&l, "V1", "v"), 4.0);
    assert_eq!(l.ramping(), 0);
}

#[test]
fn set_directly_is_one_jump() {
    let mut l = started();
    let t0 = l.frame().t;
    l.set_param("V1", "v", 4.0).unwrap();
    let rows = walk(&mut l, t0 + 2e-6);
    assert_eq!(rows[0].1, 4.0);
}

#[test]
fn the_span_is_the_run_time_between_two_values() {
    let mut l = started();
    let t0 = l.frame().t;
    l.ramp_param("V1", "v", 2.0, 1e-4, 1e-3).unwrap();
    // the span of a first value is first_span times RAMP_LEAD (2)
    walk(&mut l, t0 + 2.1e-4);
    assert_eq!(v(&l, "in"), 2.0);
    // the next value 210 us after the first (within max_span): it takes twice that gap to get there, so a value that
    // comes a little late still finds the parameter moving
    let t1 = l.frame().t;
    l.ramp_param("V1", "v", 5.0, 1e-4, 1e-3).unwrap();
    let rows = walk(&mut l, t1 + 5e-4);
    let gap = t1 - t0;
    let half = rows.iter().find(|r| r.0 >= t1 + gap).unwrap();
    assert!((half.1 - 3.5).abs() < 0.05, "{half:?} gap {gap}");
    let end = rows.iter().find(|r| r.1 == 5.0).unwrap();
    assert!(end.0 >= t1 + 2.0 * gap - 2e-6 && end.0 <= t1 + 2.0 * gap + 2e-6, "ended at {} for {}", end.0, t1 + 2.0 * gap);
    // a value long after the previous one (past max_span) is a new drag: first_span again
    l.advance(2e-3, 1e4);
    let t2 = l.frame().t;
    l.ramp_param("V1", "v", 1.0, 1e-4, 1e-3).unwrap();
    let rows = walk(&mut l, t2 + 3e-4);
    let end = rows.iter().find(|r| r.1 == 1.0).unwrap();
    assert!(end.0 <= t2 + 2e-4 + 2e-6, "{} > {}", end.0, t2 + 2e-4);
}

#[test]
fn a_newer_value_turns_from_where_the_ramp_is() {
    let mut l = started();
    let t0 = l.frame().t;
    l.ramp_param("V1", "v", 4.0, 1e-4, 1e-3).unwrap();
    walk(&mut l, t0 + 5e-5);
    let here = v(&l, "in");
    l.ramp_param("V1", "v", 1.0, 1e-4, 1e-3).unwrap();
    let rows = walk(&mut l, t0 + 3e-4);
    // no jump at the turn
    assert!((rows[0].1 - here).abs() < 0.05, "{} after {here}", rows[0].1);
    assert_eq!(rows.last().unwrap().1, 1.0);
    assert_eq!(param(&l, "V1", "v"), 1.0);
}

#[test]
fn set_param_ends_a_ramp_on_the_value() {
    let mut l = started();
    let t0 = l.frame().t;
    l.ramp_param("V1", "v", 4.0, 1e-4, 1e-3).unwrap();
    walk(&mut l, t0 + 3e-5);
    l.set_param("V1", "v", 3.0).unwrap();
    assert_eq!(l.ramping(), 0);
    assert_eq!(param(&l, "V1", "v"), 3.0);
    walk(&mut l, t0 + 2e-4);
    assert_eq!(v(&l, "in"), 3.0);
    assert_eq!(l.ramping(), 0);
}

#[test]
fn a_bad_end_value_is_refused_and_nothing_moves() {
    let mut l = started();
    assert!(l.ramp_param("R1", "r", -1.0, 1e-4, 1e-3).is_err());
    assert_eq!(l.ramping(), 0);
    assert_eq!(param(&l, "R1", "r"), 1000.0);
    // a resistor ramps as well (the output follows a smooth change of R)
    l.ramp_param("R1", "r", 2000.0, 1e-4, 1e-3).unwrap();
    let t0 = l.frame().t;
    walk(&mut l, t0 + 2.1e-4);
    assert_eq!(param(&l, "R1", "r"), 2000.0);
}

#[test]
fn a_ramp_after_the_drag_matches_setting_the_value_once_settled() {
    // the same circuit, one dragged from 1 V to 4 V, one set to 4 V at once: after the transient both sit at 4 V
    let mut a = started();
    let mut b = started();
    a.ramp_param("V1", "v", 4.0, 1e-4, 1e-3).unwrap();
    b.set_param("V1", "v", 4.0).unwrap();
    a.advance(5e-3, 1e5);
    b.advance(5e-3, 1e5);
    assert_eq!(param(&a, "V1", "v"), param(&b, "V1", "v"));
    assert_eq!(v(&a, "in"), v(&b, "in"));
    assert!((v(&a, "out") - v(&b, "out")).abs() < 1e-9, "{} {}", v(&a, "out"), v(&b, "out"));
}

#[test]
fn an_edit_ends_the_ramps() {
    let mut l = started();
    l.ramp_param("V1", "v", 4.0, 1e-4, 1e-3).unwrap();
    let mut c = rc();
    if let Some(fp) = c.file.parts.iter_mut().find(|p| p.id == "V1") {
        fp.p.insert("v".into(), serde_json::json!(4.0));
    }
    let i = c.part_index("V1").unwrap();
    c.parts[i].p.insert("v".into(), serde_json::json!(4.0));
    l.edit(&c).unwrap();
    assert_eq!(l.ramping(), 0);
    l.advance(2e-6, 1e4);
    assert_eq!(v(&l, "in"), 4.0);
}
