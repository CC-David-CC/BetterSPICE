//! Beta FX2 (hunt HM1-2): the rg inamp at +-5 V met its own step equations only to 3.5 mV. Its target row's Jacobian came
//! from a forward difference whose 1e-6 V step, through the gain rf / rbuf = 2.47e6, moved the target 6 V, past the clamp
//! at the rails and across the slew tanh: Newton converged linearly and stopped on its step test with the error in it.
//! The target row now has its exact Jacobian there (analog.rs amp_target_jac, device.rs FdBlock::load_exact).
use bs_engine::analysis::{self, Method, SimOptions};
use bs_engine::*;
use std::f64::consts::PI;

fn sclamp(x: f64, lo: f64, hi: f64, w: f64) -> f64 {
    let w = w.min(0.25 * (hi - lo));
    let smax = |a: f64, b: f64| 0.5 * (a + b + ((a - b) * (a - b) + w * w).sqrt());
    let smin = |a: f64, b: f64| 0.5 * (a + b - ((a - b) * (a - b) + w * w).sqrt());
    smin(smax(x, lo), hi)
}

/// The largest miss of the transient points of the bench (gain 201, 5 mV +- 4 mV at 1 kHz, 10 kOhm load) against the
/// discrete pole equation tau dY/dt + f(Y - target) = 0 of the method, from the 6th point on (the first steps are
/// backward Euler in every method).
fn worst_residual(sup: f64, m: Method) -> f64 {
    let json = format!(
        r#"{{"bsc":1,"name":"t","parts":[
 {{"id":"GND","type":"gnd","pins":[[0,0]]}},
 {{"id":"VP","type":"vdc","pins":[[2,0],[0,0]],"p":{{"v":{sup}}}}},
 {{"id":"VN","type":"vdc","pins":[[4,0],[0,0]],"p":{{"v":{}}}}},
 {{"id":"VA","type":"vsin","pins":[[6,0],[0,0]],"p":{{"amp":0.004,"freq":1000,"offset":2.505}}}},
 {{"id":"VB","type":"vdc","pins":[[8,0],[0,0]],"p":{{"v":2.5}}}},
 {{"id":"U1","type":"inamp","variant":"rg","pins":[[6,0],[8,0],[10,0],[12,0],[0,0],[14,0],[2,0],[4,0]],"p":{{}}}},
 {{"id":"RG","type":"res","pins":[[10,0],[12,0]],"p":{{"r":247}}}},
 {{"id":"R1","type":"res","pins":[[14,0],[0,0]],"p":{{"r":10000}}}}],
 "wires":[],"labels":[{{"name":"A","at":[6,0]}},{{"name":"B","at":[8,0]}},{{"name":"G1","at":[10,0]}},{{"name":"G2","at":[12,0]}},{{"name":"O1","at":[14,0]}}]}}"#,
        -sup
    );
    let c = load(&json).unwrap();
    // the part's defaults: rf 24.7 kOhm, buffers through 0.01 ohm, vos 50 uV, CMRR 100 dB, rail 1.2 V, gbw 1 MHz at a
    // closed-loop gain of 10, slew 1.2 V/us; the output stage follows Y through 1 ohm into R1
    let (rf, rbuf, vos, cm) = (24.7e3, 0.01, 50e-6, 10f64.powf(-100.0 / 20.0));
    let tau = 10.0 / (2.0 * PI * 1e6);
    let sv = tau * 1.2e6;
    let mut o = SimOptions::for_circuit(&c);
    o.method = m;
    o.trap_guard = false;
    let w = analysis::tran_with(&c, 3e-3, 1e-6, &o).unwrap();
    let g = |n: &str| &w.get(&format!("V({n})")).unwrap().values;
    let (a, b, g1, g2, o1) = (g("A"), g("B"), g("G1"), g("G2"), g("O1"));
    let f = |k: usize| {
        let d = 0.5 * (vos + cm * (0.5 * (a[k] + b[k])));
        let i1 = (a[k] + d - g1[k]) / rbuf;
        let i2 = (b[k] - d - g2[k]) / rbuf;
        let tc = sclamp((g1[k] - g2[k]) + rf * (i1 - i2), -sup + 1.2, sup - 1.2, 0.02);
        let y = o1[k] * (1.0 + 1e-4);
        (y, sv * ((y - tc) / sv).tanh())
    };
    let mut worst = 0.0f64;
    for k in 6..w.t.len() {
        let h = w.t[k] - w.t[k - 1];
        let ((yb, fb), (ya, fa)) = (f(k), f(k - 1));
        let r = match m {
            Method::Euler => tau * (yb - ya) / h + fb,
            _ => tau * (yb - ya) / h + 0.5 * (fa + fb),
        };
        worst = worst.max((r * h / tau).abs());
    }
    worst
}

#[test]
fn rg_inamp_meets_its_step_equations_at_5v_and_15v() {
    for sup in [5.0, 15.0] {
        for m in [Method::Euler, Method::Trap] {
            let r = worst_residual(sup, m);
            // the round-off floor: an ulp of 2.5 V (4.4e-16) on each buffer node through the gain 2.47e6 is 1.1e-9 V;
            // before the fix 1.8e-3 V (Euler) and 3.5e-3 V (trapezoidal) at +-5 V
            assert!(r < 1e-8, "+-{sup} V {m:?}: the points miss the step equation by {r:e} V");
        }
    }
}
