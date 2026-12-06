//! The Newton predictor (`SimOptions::predictor`, `Engine::predictor`, agent c1, 13 November): off by default and then the
//! exact path; on, each time step starts Newton from the last accepted point extrapolated along the last step. These
//! tests hold it to the bounds measured on the 90 timing cases (report c1-predictor.md) and check the fallback to the
//! exact start where a predicted start does not converge.
use bs_engine::analysis::{tran_with, SimOptions};
use bs_engine::engine::Engine;
use bs_engine::*;

fn example(path: &str) -> Circuit {
    let p = format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path);
    load(&std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{p}: {e}"))).unwrap()
}

fn run(c: &Circuit, stop: f64, h: f64, pred: bool) -> Waves {
    let o = SimOptions { predictor: pred, ..SimOptions::for_circuit(c) };
    tran_with(c, stop, h, &o).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn bits(w: &Waves) -> Vec<u64> {
    w.t.iter().chain(w.series.iter().flat_map(|s| s.values.iter())).map(|v| v.to_bits()).collect()
}

/// Steps the engine as a transient does and returns (steps whose start was predicted, fallbacks to the exact start).
fn counters(c: &Circuit, stop: f64, h: f64, pred: bool) -> (u64, u64, u64) {
    let mut e = Engine::new(c).unwrap_or_else(|d| panic!("{d:#?}"));
    e.predictor = pred;
    e.op().unwrap();
    e.start_tran_until(h, stop);
    while e.t < stop * (1.0 - 1e-12) {
        e.step().unwrap_or_else(|d| panic!("{d:?}"));
    }
    (e.pred_steps, e.pred_fallbacks, e.total_iters)
}

/// Largest difference of the predicted run from the exact run over the exact run's points, relative to the signal's
/// swing, and the difference of the final values (same scale).
fn diff(a: &Waves, b: &Waves, name: &str) -> (f64, f64) {
    let sa = a.get(name).unwrap_or_else(|| panic!("no {name}"));
    let sb = b.get(name).unwrap();
    let lo = sa.values.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = sa.values.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let scale = (hi - lo).max(1e-6);
    let mut j = 0;
    let mut worst = 0.0f64;
    for (i, &t) in a.t.iter().enumerate() {
        while j + 1 < b.t.len() && b.t[j + 1] < t {
            j += 1;
        }
        let v = if j + 1 < b.t.len() && b.t[j + 1] > b.t[j] && t >= b.t[j] {
            sb.values[j] + (sb.values[j + 1] - sb.values[j]) * (t - b.t[j]) / (b.t[j + 1] - b.t[j])
        } else {
            sb.values[j]
        };
        worst = worst.max((v - sa.values[i]).abs() / scale);
    }
    let fin = (sb.values.last().unwrap() - sa.values.last().unwrap()).abs() / scale;
    (worst, fin)
}

#[test]
fn off_by_default_and_off_is_the_exact_path() {
    assert!(!SimOptions::default().predictor);
    for (p, stop, h) in [("audio/audio-envelope-follower.bsc", 0.075, 2.5e-5), ("oscillators/555-astable.bsc", 0.003, 1e-6)] {
        let c = example(p);
        assert!(!SimOptions::for_circuit(&c).predictor, "{p}");
        let base = analysis::tran_with(&c, stop, h, &SimOptions::for_circuit(&c)).unwrap();
        let off = run(&c, stop, h, false);
        assert_eq!(bits(&base), bits(&off), "{p}: predictor off must be the exact path bit for bit");
        assert!(!off.diags.iter().any(|d| d.code == "W_PREDICTOR"), "{p}");
        let (ps, fb, _) = counters(&c, stop, h, false);
        assert_eq!((ps, fb), (0, 0), "{p}: nothing predicted with the predictor off");
    }
}

#[test]
fn on_predicts_saves_iterations_and_stays_within_the_measured_bound() {
    // (circuit, stop, max step, fewer iterations expected): an envelope detector (diode + RC) and a bridge rectifier,
    // where the predictor saves iterations, and a 555 astable (comparators, a latch, a discharge transistor), where it
    // does not (6269 iterations against 6255: its starts across the latch flips fall back to the exact start)
    let cases = [
        ("audio/audio-envelope-follower.bsc", 0.075, 2.5e-5, true),
        ("oscillators/555-astable.bsc", 0.003, 1e-6, false),
        ("diode-circuits/bridge-rectifier-filtered.bsc", 0.12, 2e-4, true),
    ];
    for (p, stop, h, saves) in cases {
        let c = example(p);
        let exact = run(&c, stop, h, false);
        let pred = run(&c, stop, h, true);
        assert_ne!(bits(&exact), bits(&pred), "{p}: the predictor changed nothing (not running?)");
        let (ps, _fb, it_p) = counters(&c, stop, h, true);
        let (_, _, it_e) = counters(&c, stop, h, false);
        assert!(ps > 0, "{p}: no step was predicted");
        if saves {
            assert!(it_p < it_e, "{p}: {it_p} Newton iterations with the predictor, {it_e} without");
        }
        for s in &exact.series {
            let (worst, fin) = diff(&exact, &pred, &s.name);
            // away from edges the measured differences are far smaller; the pointwise maximum includes the shift
            // of a switching edge by a fraction of a step (see the report), so the bound is on the swing
            assert!(worst < PRED_MAX_POINTWISE, "{p} {}: {worst:.3e} of its swing", s.name);
            assert!(fin < PRED_MAX_FINAL, "{p} {}: final value off by {fin:.3e} of its swing", s.name);
        }
    }
}

/// Bounds from the measurement (c1-predictor.md): on these three circuits the largest pointwise difference was 6.5 % of
/// the swing (the supply current spikes of the envelope follower, a spike moved by a fraction of a step) and the largest
/// final difference 2e-6 of the swing. Across all 90 timing cases the pointwise maximum reaches 94 % on switching edges
/// of power converters, which is why these bounds hold only for these circuits.
const PRED_MAX_POINTWISE: f64 = 0.1;
const PRED_MAX_FINAL: f64 = 0.01;

#[test]
fn a_predicted_start_that_fails_falls_back_to_the_exact_start_and_says_so() {
    // the buzzer driver's switching transistor at its 50 ms edge: the extrapolated start does not converge at 2 steps
    let c = example("audio/active-buzzer-driver.bsc");
    let (ps, fb, _) = counters(&c, 0.15, 5e-5, true);
    assert!(ps > 0);
    assert!(fb > 0, "expected a fallback at the 50 ms edge");
    let w = run(&c, 0.15, 5e-5, true);
    assert!(w.t.last().unwrap() >= &(0.15 * (1.0 - 1e-9)), "the run reached its stop time");
    let note = w.diags.iter().find(|d| d.code == "W_PREDICTOR").expect("the fallback note");
    assert!(note.message.contains("exact start"), "{}", note.message);
}
