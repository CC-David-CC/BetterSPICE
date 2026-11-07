//! Agent HB, 7 November: two transient failures that ngspice does not have.
//!
//! 1. `water-level-alarm-darlington` with the water switch at Ron 1 kohm (a plain value edit): both transistors of the
//!    Darlington pair are saturated by 1.8 mA of base current and are cut off at once when the switch opens. Newton comes
//!    down the two junctions' exponential about one thermal voltage per iteration (25 to 40 iterations) and the 20
//!    allowed ended every try, so the step was divided to 2.5e-16 s and the run ended in E_SINGULAR (a matrix with C/h of
//!    the buzzer's motional capacitor in it). Reference: the same circuit as an ngspice deck (SW, R/L/C for the buzzer;
//!    the part is not exported), run with `bspice ngspice`: V(BZN) = 0.8226 V with the pair on, 5.7990 V after the
//!    switch opens (the diode clamps the coil current), 5.7625 V at 20.1 ms.
//! 2. A buzzer at a maximum step of 2e-7 s or less (DF item 3): the truncation check read the round-off of the motional
//!    capacitor's charge as curvature (see `lte_step`). The results must not depend on the step.
mod common;
use bs_engine::analysis::tran;
use common::*;

#[test]
fn water_level_alarm_with_a_1k_water_switch_runs_and_matches_ngspice() {
    let c = load_file("hb_water_level_1k.bsc");
    let w = tran(&c, 0.03, 25e-6).unwrap_or_else(|d| panic!("{d:#?}"));
    let v = |t: f64| wave_at(&w, "V(BZN)", t);
    assert!((v(0.010) - 0.8226).abs() < 0.003, "pair on: {}", v(0.010));
    assert!((v(0.0200007) - 5.7990).abs() < 0.01, "just after the switch opens: {}", v(0.0200007));
    assert!((v(0.0201) - 5.7628).abs() < 0.01, "{}", v(0.0201));
    assert!((v(0.0040) - 5.0).abs() < 0.01, "dry: {}", v(0.0040));
}

#[test]
fn a_buzzer_gives_the_same_answer_at_a_small_maximum_step() {
    let c = load_file("hb_buzzer_small_step.bsc");
    let coarse = tran(&c, 3e-3, 1e-6).unwrap_or_else(|d| panic!("1e-6: {d:#?}"));
    for ms in [2e-7, 1e-7] {
        let fine = tran(&c, 3e-3, ms).unwrap_or_else(|d| panic!("max step {ms}: {d:#?}"));
        for name in ["I(BZ1)", "I(Q1.b)"] {
            let range = wave(&coarse, name).iter().fold(0.0f64, |a, &x| a.max(x.abs()));
            for t in [0.00011, 0.0003, 0.0006, 0.00101, 0.0016, 0.0021, 0.0026] {
                let (a, b) = (wave_at(&coarse, name, t), wave_at(&fine, name, t));
                assert!((a - b).abs() < 2e-3 * range, "{name} at {t} s, max step {ms}: {a} against {b}");
            }
        }
    }
}
