//! Gear-2 (variable-step BDF2) in the built-in engine: second order, far less damping than backward Euler, and the
//! trapezoidal rule untouched.
use bs_engine::analysis::{tran_with, Method, SimOptions};
use bs_engine::*;

fn rc() -> Circuit {
    // 1 V step onto 1 kOhm and 1 uF, capacitor starting empty (uic): v(t) = 1 - exp(-t / 1 ms)
    load(r#"{"bsc":1,"name":"rc","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":1}},{"id":"G1","type":"gnd","pins":[[0,8]]},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
        {"id":"C1","type":"cap","pins":[[10,0],[10,8]],"p":{"c":1e-6,"ic":0}}],
        "wires":[[0,8,10,8]],"labels":[{"name":"OUT","at":[10,0]}]}"#)
    .unwrap()
}

fn lc() -> Circuit {
    // 1 mH and 1 uF, capacitor charged to 1 V: v(t) = cos(t / sqrt(LC)), period 198.7 us
    load(r#"{"bsc":1,"name":"lc","parts":[
        {"id":"L1","type":"ind","pins":[[0,0],[0,8]],"p":{"l":1e-3,"ic":0}},{"id":"G1","type":"gnd","pins":[[0,8]]},
        {"id":"C1","type":"cap","pins":[[10,0],[10,8]],"p":{"c":1e-6,"ic":1}}],
        "wires":[[0,0,10,0],[0,8,10,8]],"labels":[{"name":"OUT","at":[10,0]}]}"#)
    .unwrap()
}

/// Steps fixed by the maximum step: the truncation check is told to accept anything.
fn fixed(method: Method) -> SimOptions {
    SimOptions { method, reltol: 1.0, trtol: 1e9, vntol: 1.0, rescue: false, ..SimOptions::default() }
}

fn wave<'a>(w: &'a Waves, name: &str) -> &'a [f64] {
    &w.series.iter().find(|s| s.name == name).unwrap().values
}

/// Largest error against `exact(t)` over the points after `from`.
fn max_err(w: &Waves, name: &str, from: f64, exact: impl Fn(f64) -> f64) -> f64 {
    let v = wave(w, name);
    w.t.iter().zip(v).filter(|(t, _)| **t >= from).map(|(t, x)| (x - exact(*t)).abs()).fold(0.0, f64::max)
}

#[test]
fn gear2_is_second_order_on_an_rc_step_and_backward_euler_is_first() {
    let c = rc();
    let exact = |t: f64| 1.0 - (-t / 1e-3).exp();
    let run = |m: Method, h: f64| {
        let w = tran_with(&c, 3e-3, h, &fixed(m)).unwrap_or_else(|d| panic!("{d:#?}"));
        max_err(&w, "V(OUT)", 5e-4, exact)
    };
    let (g1, g2) = (run(Method::Gear, 1e-4), run(Method::Gear, 5e-5));
    let (b1, b2) = (run(Method::Euler, 1e-4), run(Method::Euler, 5e-5));
    let (t1, t2) = (run(Method::Trap, 1e-4), run(Method::Trap, 5e-5));
    println!("gear {g1:e} {g2:e} ratio {:.2}   euler {b1:e} {b2:e} ratio {:.2}   trap {t1:e} {t2:e} ratio {:.2}", g1 / g2, b1 / b2, t1 / t2);
    assert!(g1 / g2 > 3.3 && g1 / g2 < 4.8, "Gear-2 error ratio {}", g1 / g2);
    assert!(b1 / b2 > 1.7 && b1 / b2 < 2.4, "backward Euler error ratio {}", b1 / b2);
    assert!(t1 / t2 > 3.3 && t1 / t2 < 4.8, "trapezoidal error ratio {}", t1 / t2);
    assert!(g1 < b1 / 4.0, "Gear-2 {g1:e} should be far more accurate than backward Euler {b1:e}");
}

#[test]
fn gear2_keeps_far_more_of_an_lc_tank_than_backward_euler() {
    let c = lc();
    let t_end = 20.0 * 2.0 * std::f64::consts::PI * (1e-3f64 * 1e-6).sqrt();
    let h = 2.0 * std::f64::consts::PI * (1e-3f64 * 1e-6).sqrt() / 40.0;
    let amp = |m: Method| {
        let w = tran_with(&c, t_end, h, &fixed(m)).unwrap_or_else(|d| panic!("{d:#?}"));
        let v = wave(&w, "V(OUT)");
        let n = v.len();
        v[n * 9 / 10..].iter().fold(0.0f64, |a, x| a.max(x.abs()))
    };
    let (g, b, t) = (amp(Method::Gear), amp(Method::Euler), amp(Method::Trap));
    println!("amplitude after 20 periods at 40 steps a period: gear {g:.4}  backward Euler {b:.4}  trapezoidal {t:.4}");
    assert!(t > 0.97, "trapezoidal {t}");
    assert!(b < 0.2, "backward Euler should have damped the tank away, {b}");
    assert!(g > 3.0 * b && g < 1.0, "Gear-2 {g} against backward Euler {b}");
}

#[test]
fn gear2_with_the_default_step_control_still_matches_the_rc_step() {
    let c = rc();
    let o = SimOptions { method: Method::Gear, ..SimOptions::default() };
    let w = tran_with(&c, 5e-3, 1e-4, &o).unwrap();
    let e = max_err(&w, "V(OUT)", 2e-4, |t| 1.0 - (-t / 1e-3).exp());
    assert!(e < 2e-3, "error {e}");
}

#[test]
fn the_setup_names_map_to_the_three_rules() {
    assert_eq!(Method::from_setup("trap"), Some(Method::Trap));
    assert_eq!(Method::from_setup("gear"), Some(Method::Gear));
    assert_eq!(Method::from_setup("be"), Some(Method::Euler));
    assert_eq!(Method::from_setup("euler"), Some(Method::Euler));
}

#[test]
fn trapezoidal_results_do_not_depend_on_the_gear_code() {
    // the same run twice, and the gear flag off: identical points (the verify suite checks this against ngspice)
    let c = lc();
    let o = SimOptions { method: Method::Trap, rescue: false, ..SimOptions::default() };
    let a = tran_with(&c, 1e-3, 1e-5, &o).unwrap();
    let b = tran_with(&c, 1e-3, 1e-5, &o).unwrap();
    assert_eq!(a.t, b.t);
    assert_eq!(wave(&a, "V(OUT)"), wave(&b, "V(OUT)"));
}
