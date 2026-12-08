//! P2: `.four` (ngspice Fourier analysis) as an analysis on the one period-locked core (`bs_engine::fourier`).
//!
//! The core's own closed-form tests are in `crates/bs-engine/src/fourier.rs` (W48). These are the analysis' tests:
//! the signal is picked out of a transient's [`Waves`], the last whole periods after the settling time are taken,
//! the result is shaped like ngspice's `.four` table, a bad option is one diagnostic, and the `verification/circuits`
//! runs are compared with W43's ngspice-47 `.four` tables (`notes/baseline-P2/ngspice/four-*.txt`).
use crate::common;
use bs_engine::analysis::SimOptions;
use bs_engine::fourier::{FourOptions, MAX_GRID_POINTS, MAX_HARMONICS};
use bs_engine::four::{four, four_of, four_plan};
use bs_engine::{Series, Waves};
use common::*;
use std::f64::consts::PI;

const F0: f64 = 1e3;
const T: f64 = 1e-3;
/// Samples per period of the synthetic buffers: the window then lands exactly on the samples (as in W48's core tests).
const PERIOD_POINTS: f64 = 1000.0;

/// A one-signal transient in the engine's shape.
fn waves(name: &str, t: Vec<f64>, y: Vec<f64>) -> Waves {
    Waves { t, x_name: "time".into(), series: vec![Series { name: name.into(), unit: "V".into(), values: y }], diags: vec![] }
}

fn message(d: &[bs_engine::Diag]) -> String {
    d.iter().map(|x| format!("{} {}", x.message, x.fix)).collect::<Vec<_>>().join(" | ")
}

/// The last sample time of a run.
fn t_end(w: &Waves) -> f64 {
    *w.t.last().expect("a run has samples")
}

/// A pure 1 kHz sine: the analysis picks `V(OUT)` and the last whole period `[t_end - 1 ms, t_end]` out of a transient
/// of **3.5 periods** (a non-integer number of periods). The signal is written against that window start, so a window
/// that were one sample off would show in the phase. On the samples it is exact: W48 measured the core's floor at
/// 2.3e-16, so the THD and every harmonic above the fundamental are held below 1e-12.
#[test]
fn a_pure_sine_has_no_harmonics() {
    let n = 3501usize;
    let t: Vec<f64> = (0..n).map(|k| k as f64 * T / PERIOD_POINTS).collect();
    let start = t[n - 1] - T;
    let y: Vec<f64> = t.iter().map(|&x| (2.0 * PI * F0 * (x - start)).sin()).collect();
    let w = waves("V(OUT)", t, y);
    let r = four_of(&w, "OUT", &FourOptions::at(F0)).expect("a sine has a fundamental");
    assert_eq!((r.signal.as_str(), r.output.as_str()), ("V(OUT)", "OUT"));
    assert_eq!((r.f0, r.grid, r.periods, r.interp_degree), (F0, 200, 1, 1));
    assert!((r.from - (t_end(&w) - T)).abs() < 1e-15, "window start {} against {}", r.from, t_end(&w) - T);
    assert!((r.to - t_end(&w)).abs() < 1e-15, "window end {} against {}", r.to, t_end(&w));
    assert_eq!(r.harmonics.len(), 9, "the default is ngspice-47's harmonics 1..9");
    let h1 = &r.harmonics[0];
    assert_eq!((h1.n, h1.freq), (1, F0));
    assert!((h1.mag - 1.0).abs() < 1e-12, "fundamental magnitude {}", h1.mag);
    assert!(h1.phase_deg.abs() < 1e-9, "fundamental phase {} (the phase reference is the window start)", h1.phase_deg);
    assert!((h1.norm_mag - 1.0).abs() < 1e-12 && h1.norm_phase_deg.abs() < 1e-9, "normalised fundamental {h1:?}");
    for h in &r.harmonics[1..] {
        assert!(h.mag < 1e-12, "harmonic {} magnitude {}", h.n, h.mag);
    }
    assert!(r.thd < 1e-12, "THD {}", r.thd);
    assert!(r.diags.is_empty(), "{:?}", r.diags);
}

/// `V(OUT,REF)` is the voltage between two nets: the difference of the two series, as `.tf` and the noise analysis
/// take it. Two identical sines cancel to nothing, so the analysis says there is no fundamental.
#[test]
fn a_difference_signal_is_the_voltage_between_the_two_nets() {
    let n = 1001usize;
    let t: Vec<f64> = (0..n).map(|k| k as f64 * T / PERIOD_POINTS).collect();
    let sine: Vec<f64> = t.iter().map(|&x| (2.0 * PI * F0 * x).sin()).collect();
    let mut w = waves("V(OUT)", t, sine.clone());
    w.series.push(Series { name: "V(REF)".into(), unit: "V".into(), values: vec![0.5; n] });
    let r = four_of(&w, "V(OUT,REF)", &FourOptions::at(F0)).expect("a sine above a DC reference");
    assert_eq!((r.signal.as_str(), r.output.as_str()), ("V(OUT,REF)", "OUT,REF"));
    assert!((r.harmonics[0].mag - 1.0).abs() < 1e-12 && r.thd < 1e-12, "{:?}", r.harmonics[0]);
    // equal signals: the difference has no fundamental, which is named (as the core does)
    w.series[1].values = sine;
    let e = four_of(&w, "V(OUT,REF)", &FourOptions::at(F0)).expect_err("the difference is zero");
    assert!(message(&e).contains("no component at 1000 Hz"), "{}", message(&e));
}

/// A sine plus a known 2nd and 3rd harmonic: the amplitudes and phases of the `.four` table come back. The samples
/// lie exactly on the grid, so the core's error is round-off (W48 measured 1e-14 / 1e-13); this holds the brief's
/// 1e-4 relative and 0.01 degree, with four orders to spare.
#[test]
fn known_harmonics_keep_their_amplitude_and_phase() {
    let n = 1024usize;
    let t: Vec<f64> = (0..=n).map(|k| k as f64 * T / n as f64).collect();
    let y: Vec<f64> = t
        .iter()
        .map(|&x| {
            let th = 2.0 * PI * F0 * x;
            th.sin() + 0.01 * (2.0 * th + 0.7).sin() + 0.003 * (3.0 * th - 1.1).sin()
        })
        .collect();
    let r = four_of(&waves("V(OUT)", t, y), "V(OUT)", &FourOptions { grid: 1024, ..FourOptions::at(F0) }).expect("the fundamental is there");
    let want = [(1.0, 0.0), (0.01, 0.7f64.to_degrees()), (0.003, (-1.1f64).to_degrees())];
    for (h, (mag, deg)) in r.harmonics.iter().zip(want) {
        assert!((h.mag - mag).abs() <= 1e-9 * mag, "harmonic {} magnitude {} against {mag} (1e-9 relative)", h.n, h.mag);
        assert!((h.phase_deg - deg).abs() < 1e-6, "harmonic {} phase {} against {deg} deg (1e-6 degree)", h.n, h.phase_deg);
        assert!((h.norm_mag - mag).abs() <= 1e-9 * mag, "harmonic {} normalised magnitude {}", h.n, h.norm_mag);
        assert!((h.norm_phase_deg - deg).abs() < 1e-6, "harmonic {} normalised phase {}", h.n, h.norm_phase_deg);
    }
    let want_thd = (0.01f64 * 0.01 + 0.003 * 0.003).sqrt();
    assert!((r.thd - want_thd).abs() <= 1e-12 * want_thd, "THD {} against {want_thd}", r.thd);
}

/// A ±1 square sampled at the half-sample offsets: no sample sits on a jump, so the odd harmonics are the discrete
/// `4/(N·sin(π·n/N))` (which tends to `4/(π·n)`; the gap at n = 9 is `(π·n/N)²/6` = 8e-6 at N = 4096). Even harmonics
/// vanish. THD over the odd harmonics 3..49 is 0.472976 (finite series), not the infinite 0.483426.
#[test]
fn a_square_wave_has_the_odd_harmonic_series() {
    let n = 4096usize;
    let t: Vec<f64> = (0..=n).map(|k| (k as f64 + 0.5) * T / n as f64).collect();
    let y: Vec<f64> = t.iter().map(|&x| if (2.0 * PI * F0 * x).sin() >= 0.0 { 1.0 } else { -1.0 }).collect();
    let discrete = |h: usize| 4.0 / (n as f64 * (PI * h as f64 / n as f64).sin());
    let continuous = |h: usize| 4.0 / (PI * h as f64);
    let r = four_of(&waves("V(OUT)", t, y), "OUT", &FourOptions { grid: n, harmonics: MAX_HARMONICS, ..FourOptions::at(F0) }).expect("the square has a fundamental");
    for h in &r.harmonics {
        if h.n % 2 == 0 {
            assert!(h.mag < 1e-12, "even harmonic {} magnitude {}", h.n, h.mag);
            continue;
        }
        let want = discrete(h.n);
        assert!((h.mag - want).abs() <= 1e-12 * want, "harmonic {} magnitude {} against the discrete closed form {want}", h.n, h.mag);
        if h.n <= 9 {
            let c = continuous(h.n);
            assert!((h.mag - c).abs() <= 2e-4 * c, "harmonic {} magnitude {} against 4/(pi n) = {c} (the discrete-continuous gap)", h.n, h.mag);
        }
    }
    let want_thd: f64 = (3..MAX_HARMONICS).step_by(2).map(|h| { let a = discrete(h); a * a }).sum::<f64>().sqrt() / discrete(1);
    assert!((r.thd - want_thd).abs() <= 1e-12 * want_thd, "THD {} against the finite series {want_thd}", r.thd);
}

/// The window selection: 5.5 periods in the buffer still give the **last whole periods**. The signal is written against
/// the start of the last period, so a window that were one sample off would show in the phase and the THD.
#[test]
fn the_last_whole_periods_are_taken_from_the_end_of_the_buffer() {
    let n = 5501usize;
    let t: Vec<f64> = (0..n).map(|k| k as f64 * T / PERIOD_POINTS).collect();
    let start = t[n - 1] - T;
    let y: Vec<f64> = t.iter().map(|&x| (2.0 * PI * F0 * (x - start) + 0.4).sin()).collect();
    let w = waves("V(OUT)", t, y);
    let r = four_of(&w, "OUT", &FourOptions::at(F0)).expect("the run holds one whole period");
    assert!((r.from - start).abs() < 1e-15, "window start {} against {start}", r.from);
    assert!((r.to - t_end(&w)).abs() < 1e-15, "window end {} against {}", r.to, t_end(&w));
    assert!((r.harmonics[0].mag - 1.0).abs() < 1e-12, "fundamental magnitude {}", r.harmonics[0].mag);
    assert!((r.harmonics[0].phase_deg - 0.4f64.to_degrees()).abs() < 1e-9, "fundamental phase {}", r.harmonics[0].phase_deg);
    assert!(r.thd < 1e-12, "THD {} (the buffer holds 5.5 periods, not a whole number)", r.thd);
    // two periods: the same answer over the last two whole periods, not the 5.5 in the buffer
    let r2 = four_of(&w, "OUT", &FourOptions { periods: 2, ..FourOptions::at(F0) }).expect("the run holds two whole periods");
    assert!((r2.from - (t_end(&w) - 2.0 * T)).abs() < 1e-15, "2-period window start {}", r2.from);
    assert!((r2.harmonics[0].phase_deg - 0.4f64.to_degrees()).abs() < 1e-9 && r2.thd < 1e-12, "{:?}", r2.harmonics[0]);
}

/// The transient the analysis runs when the caller gives no stop and no step: four periods for the default one-period
/// window (three of run-up), and four transient points per grid interval for the grid to interpolate. The full run then
/// reaches the window the core needs.
#[test]
fn the_planned_transient_fills_the_window() {
    let p = four_plan(&FourOptions::at(F0)).expect("the default options are valid");
    assert!(close_rel(p.stop, 4.0 * T, 1e-15), "planned stop {} against 4 periods", p.stop);
    assert!(close_rel(p.max_step, T / (4.0 * 200.0), 1e-15), "planned step {}", p.max_step);
    let c = net(&[("V1", "vsin", &["IN", "0"], r#"{"amp":1,"freq":1000,"offset":0}"#), ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#), ("C1", "cap", &["OUT", "0"], r#"{"c":1e-7}"#)]);
    let r = four(&c, "OUT", &FourOptions::at(F0), 0.0, 0.0, &SimOptions::default()).expect("the planned run reaches its window");
    assert!((r.from - 3.0 * T).abs() < 1e-12, "the window starts after the three run-up periods, at {}", r.from);
    assert!((r.to - 4.0 * T).abs() < 1e-12, "the run ends at the planned stop, {}", r.to);
    assert!(r.thd < 1e-6, "the driven RC is on its steady state from t = 0, THD {}", r.thd);
}

/// W65's MAJOR: the grid's range and the `grid × periods` cap are checked in the plan, before the transient, so a
/// bad grid is one immediate `E_PARAM` instead of a 21.7 s run that ends in the same words. The negative stop in the
/// same call proves the order (the plan must speak first); the valid-grid call names the stop, so the failure is the
/// grid and not the stop check.
#[test]
fn an_out_of_range_grid_is_refused_before_the_transient_runs() {
    let c = net(&[("V1", "vsin", &["IN", "0"], r#"{"amp":1,"freq":1000,"offset":0}"#), ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#), ("C1", "cap", &["OUT", "0"], r#"{"c":1e-7}"#)]);
    let e = four(&c, "OUT", &FourOptions { grid: MAX_GRID_POINTS + 1, ..FourOptions::at(F0) }, -1.0, 1e-6, &SimOptions::default()).expect_err("the grid is out of range");
    assert_eq!(e[0].code, bs_engine::codes::E_PARAM, "{e:?}");
    assert!(e[0].message.contains("at most 1048576 are taken"), "{}", e[0].message);
    // the window's own bound: grid × periods at most 2^20 points
    let e = four(&c, "OUT", &FourOptions { grid: MAX_GRID_POINTS, periods: 2, ..FourOptions::at(F0) }, -1.0, 1e-6, &SimOptions::default()).expect_err("the window is too large");
    assert!(e[0].message.contains("needs 2097152 points; at most 1048576 are taken"), "{}", e[0].message);
    // the control: the largest valid grid plans (the cap is not off by one), and a bad stop alone is the run's error
    four_plan(&FourOptions { grid: MAX_GRID_POINTS, ..FourOptions::at(F0) }).expect("grid 1048576 is the largest taken");
    let e = four(&c, "OUT", &FourOptions::at(F0), -1.0, 1e-6, &SimOptions::default()).expect_err("a negative stop");
    assert!(message(&e).contains("stop time"), "{}", message(&e));
}

/// Every way the analysis can be given bad options or too little run is one E_PARAM diagnostic that names the problem
/// and the fix (the 3.6 rule). A bad f0 is refused before the transient starts.
#[test]
fn bad_options_and_short_runs_give_a_diagnostic() {
    let c = net(&[("V1", "vsin", &["IN", "0"], r#"{"amp":1,"freq":1000,"offset":0}"#), ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#), ("C1", "cap", &["OUT", "0"], r#"{"c":1e-7}"#)]);
    for f0 in [0.0, -1.0, f64::NAN] {
        let e = four(&c, "OUT", &FourOptions::at(f0), 0.001, 1e-6, &SimOptions::default()).expect_err("f0 is not a frequency");
        assert_eq!(e[0].code, bs_engine::codes::E_PARAM, "f0 {f0}: {e:?}");
        assert!(e[0].message.contains("not a positive number"), "f0 {f0}: {}", e[0].message);
        assert!(!e[0].fix.is_empty());
    }
    // a stop or a step that is present but bad is named, not silently replaced by the plan
    let e = four(&c, "OUT", &FourOptions::at(F0), -1.0, 1e-6, &SimOptions::default()).expect_err("a negative stop");
    assert!(message(&e).contains("stop"), "{}", message(&e));
    let e = four(&c, "OUT", &FourOptions::at(F0), 0.005, f64::NAN, &SimOptions::default()).expect_err("a NaN step");
    assert!(message(&e).contains("step"), "{}", message(&e));
    // a run shorter than one whole period: the diagnostic names the stop time it needs
    let e = four(&c, "OUT", &FourOptions::at(F0), 0.4 * T, 1e-6, &SimOptions::default()).expect_err("0.4 periods is not a period");
    assert_eq!(e[0].code, bs_engine::codes::E_PARAM, "{e:?}");
    assert!(e[0].message.contains("must reach 0.001") && e[0].fix.contains("raise the stop time"), "{}", message(&e));
    // a signal the transient does not have, and no signal at all
    let w = waves("V(OUT)", vec![0.0, T], vec![0.0, 1.0]);
    let e = four_of(&w, "V(NOPE)", &FourOptions::at(F0)).expect_err("no such signal");
    assert!(message(&e).contains("NOPE") && message(&e).contains("V(OUT)"), "{}", message(&e));
    let e = four_of(&w, "", &FourOptions::at(F0)).expect_err("no signal chosen");
    assert!(message(&e).contains("No Fourier signal"), "{}", message(&e));
    // an option the transient is sized from, through the plan the CLI uses
    let e = four_plan(&FourOptions { grid: 4, ..FourOptions::at(F0) }).expect_err("a 4-point grid");
    assert!(message(&e).contains("at least 8"), "{}", message(&e));
    let e = four_plan(&FourOptions { periods: 0, ..FourOptions::at(F0) }).expect_err("no periods");
    assert!(message(&e).contains("one whole period"), "{}", message(&e));
}

// ---------------------------------------------------------------- end to end against ngspice-47's own `.four` tables

/// `verification/circuits/rc_sine.bsc`: 1 kHz sine (1 V peak, 0.5 V offset, 30 deg) into a 1 k / 100 nF low-pass.
/// W43 ran exactly this circuit's exported deck with `.options reltol=1e-6` and `.tran 5e-6 5e-3 0 5e-6`
/// (`rc_sine.verify.json`) and `fourier 1e3 v(out)` with `nfreqs=50`; the table is
/// `notes/baseline-P2/ngspice/four-rc-sine.txt`: H1 0.846693 at -2.1441 deg and THD 0.000362134 %.
///
/// The two transients are the same linear MNA solved with the same trapezoidal rule at the same maximum step from the
/// same operating point, so they differ only by the local truncation error of their adaptive steps, which averages over
/// a whole period. W48 measured the core on ngspice's own transient at 5.2e-7 relative and 2.5e-5 degree; measured here
/// with the engine's transient: H1 5.19e-7 relative, phase 2.52e-5 deg, THD gap 3.3e-12 — the same numbers, i.e. the
/// two transients give the same harmonics to the table's 6-significant-digit print rounding (5e-7). The test holds
/// 1e-5 relative, 1e-3 degree and 1e-9 absolute, about 20 times the measured gap.
#[test]
fn the_rc_sine_verify_circuit_matches_ngspices_four_table() {
    let c = bs_engine::load_path(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../verification/circuits/rc_sine.bsc"))).unwrap_or_else(|d| panic!("{d:#?}"));
    let mut sim = SimOptions::default();
    sim.reltol = 1e-6;
    let o = FourOptions { f0: 1e3, harmonics: 49, grid: 200, periods: 1, settle: None };
    let r = four(&c, "OUT", &o, 0.005, 5e-6, &sim).expect("the verify run reaches its window");
    assert_eq!((r.grid, r.periods), (200, 1));
    // four-rc-sine.txt row 1: 1000 Hz 0.846693 -2.1441 deg
    let h1 = &r.harmonics[0];
    assert!((h1.mag - 0.846693).abs() <= 1e-5 * 0.846693, "H1 magnitude {} against ngspice 0.846693", h1.mag);
    assert!((h1.phase_deg - -2.1441).abs() <= 1e-3, "H1 phase {} against ngspice -2.1441 deg", h1.phase_deg);
    // the table's THD over harmonics 2..49: 0.000362134 % = 3.62134e-6 as a fraction
    assert!((r.thd - 3.62134e-6).abs() <= 1e-9, "THD {} against ngspice 3.62134e-6", r.thd);
}

/// `verification/circuits/controlled_sources.bsc`: a sine through a 1 k/1 k divider drives an E source (gain 10) and a
/// G source (1 mS) into 2 k with 100 nF. W43's deck: `.options reltol=1e-6`, `.tran 2e-6 3e-3 0 2e-6`, then
/// `fourier 1e3 v(gout)` and `fourier 1e3 v(eout)` with `nfreqs=50` (`notes/baseline-P2/ngspice/four-controlled-sources.txt`):
/// V(GOUT) H1 0.622663 at 128.512 deg, THD 0.000868116 %; V(EOUT) H1 4.99993 at -7.0038e-8 deg, THD 5.26882e-12 %.
///
/// Both nodes are linear and settled, so the same reasoning as the RC circuit applies. Measured: V(GOUT) H1 4.58e-7
/// relative, phase 2.96e-5 deg, THD gap 2.3e-12; V(EOUT) H1 7.33e-7, phase 2.1e-13 deg, THD gap 5.2e-14 — again the
/// tables' own 6-digit print rounding. The test holds 1e-5 relative and 1e-3 degree, THD 1e-9 (GOUT) / 1e-12 (EOUT,
/// whose ngspice THD is 5.3e-14: two solver residues around the round-off floor).
#[test]
fn the_controlled_sources_verify_circuit_matches_ngspices_four_tables() {
    let c = bs_engine::load_path(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../verification/circuits/controlled_sources.bsc"))).unwrap_or_else(|d| panic!("{d:#?}"));
    let mut sim = SimOptions::default();
    sim.reltol = 1e-6;
    let o = FourOptions { f0: 1e3, harmonics: 49, grid: 200, periods: 1, settle: None };
    let gout = four(&c, "GOUT", &o, 0.003, 2e-6, &sim).expect("the verify run reaches its window");
    assert!((gout.harmonics[0].mag - 0.622663).abs() <= 1e-5 * 0.622663, "V(GOUT) H1 {} against ngspice 0.622663", gout.harmonics[0].mag);
    assert!((gout.harmonics[0].phase_deg - 128.512).abs() <= 1e-3, "V(GOUT) H1 phase {} against 128.512 deg", gout.harmonics[0].phase_deg);
    assert!((gout.thd - 8.68116e-6).abs() <= 1e-9, "V(GOUT) THD {} against ngspice 8.68116e-6", gout.thd);
    let eout = four(&c, "EOUT", &o, 0.003, 2e-6, &sim).expect("the verify run reaches its window");
    assert!((eout.harmonics[0].mag - 4.99993).abs() <= 1e-5 * 4.99993, "V(EOUT) H1 {} against ngspice 4.99993", eout.harmonics[0].mag);
    assert!((eout.harmonics[0].phase_deg - -7.0038e-8).abs() <= 1e-3, "V(EOUT) H1 phase {} against -7.0038e-8 deg", eout.harmonics[0].phase_deg);
    assert!((eout.thd - 5.26882e-14).abs() <= 1e-12, "V(EOUT) THD {} against ngspice 5.26882e-14", eout.thd);
}

/// `notes/baseline-P2/circuits/four-sine-harmonics.cir` as a `.bsc` circuit: three vsin in series, 1 V at 1 kHz plus a
/// 0.05 V 2nd at +30 deg and a 0.02 V 3rd at -45 deg. The circuit has no state (independent sources and one resistor),
/// so every transient sample is the exact waveform and the only difference from ngspice's table
/// (`four-sine-harmonics.txt`: H1 0.999996, H2 0.0499992 at 30 deg, H3 0.0199993 at -45 deg, THD 5.38509 %) is the
/// linear interpolation of ngspice's own 200-point grid: the closed form is H1 1, H2 0.05, H3 0.02 and
/// THD 5.3851648 %. Measured: 2.1e-8, 8.2e-8 and 8.1e-7 relative on the three magnitudes, 1.7e-6 degree on the worst
/// phase, 7.9e-7 relative on the THD — so 1e-5 relative and 1e-3 degree cover both sides' grid error.
#[test]
fn the_sine_with_known_harmonics_deck_matches_ngspices_four_table() {
    let c = net(&[
        ("V1", "vsin", &["N1", "0"], r#"{"amp":1,"freq":1000}"#),
        ("V2", "vsin", &["N2", "N1"], r#"{"amp":0.05,"freq":2000,"phase":30}"#),
        ("V3", "vsin", &["OUT", "N2"], r#"{"amp":0.02,"freq":3000,"phase":-45}"#),
        ("R1", "res", &["OUT", "0"], r#"{"r":1000,"tol":0}"#),
    ]);
    let r = four(&c, "OUT", &FourOptions { f0: 1e3, harmonics: 9, grid: 200, periods: 1, settle: None }, 0.005, 1e-6, &SimOptions::default()).expect("the deck reaches its window");
    let want = [0.999996, 0.0499992, 0.0199993];
    let phase = [2.10115e-7, 30.0, -45.0];
    for (h, (mag, deg)) in r.harmonics.iter().take(3).zip(want.into_iter().zip(phase)) {
        assert!((h.mag - mag).abs() <= 1e-5 * mag, "harmonic {} magnitude {} against ngspice {mag}", h.n, h.mag);
        assert!((h.phase_deg - deg).abs() <= 1e-3, "harmonic {} phase {} against ngspice {deg} deg", h.n, h.phase_deg);
    }
    assert!((r.thd - 0.0538509).abs() <= 1e-5 * 0.0538509, "THD {} against ngspice 5.38509 %", r.thd);
}

/// `notes/baseline-P2/circuits/four-square.cir` as a `.bsc` circuit: a 1 kHz, -1 V .. +1 V pulse with 20 ns edges.
/// ngspice-47's table (`four-square.txt`) reads H1 1.27329 at -0.9 deg, H3 0.42457 at -2.7 deg, H5 0.25491 at -4.5 deg
/// and THD 47.5128 % over harmonics 2..49; the continuous series is 4/(pi n) (THD over 3..49 = 47.2976 %). The
/// 200-point grid under-resolves a square, so the table runs high by 1/sinc(n*pi/200) (ngspice's own README: +4e-5 at
/// H1, +4e-4 at H3, +10.6 % at H49); both simulators interpolate onto the same 200-point grid and the pulse's edges fall
/// on the grid's sample times, so the grid bias is common to both. Measured: H1..H9 within 2.8e-6 relative, the phases
/// within 1.3e-10 degree, and THD 0.4751284 against 0.475128 (4.5e-7 absolute) — hence 1e-4 relative, 0.01 degree and
/// 1e-4 absolute. Neither side computes the continuous 47.2976 %.
#[test]
fn the_square_wave_deck_matches_ngspices_four_table() {
    let c = net(&[
        ("V1", "vpulse", &["OUT", "0"], r#"{"v1":-1,"v2":1,"delay":0,"rise":20e-9,"fall":20e-9,"width":0.5e-3,"period":1e-3}"#),
        ("R1", "res", &["OUT", "0"], r#"{"r":1000,"tol":0}"#),
    ]);
    let r = four(&c, "OUT", &FourOptions { f0: 1e3, harmonics: 49, grid: 200, periods: 1, settle: None }, 0.005, 1e-6, &SimOptions::default()).expect("the deck reaches its window");
    let want = [(1, 1.27329, -0.9), (3, 0.42457, -2.7), (5, 0.25491, -4.5), (7, 0.182258, -6.3), (9, 0.141943, -8.1)];
    for (n, mag, deg) in want {
        let h = &r.harmonics[n - 1];
        assert_eq!(h.n, n);
        assert!((h.mag - mag).abs() <= 1e-4 * mag, "harmonic {n} magnitude {} against ngspice {mag}", h.mag);
        assert!((h.phase_deg - deg).abs() <= 0.01, "harmonic {n} phase {} against ngspice {deg} deg", h.phase_deg);
    }
    for h in r.harmonics.iter().filter(|h| h.n % 2 == 0) {
        assert!(h.mag < 1e-3, "even harmonic {} magnitude {} (a square has only odd harmonics)", h.n, h.mag);
    }
    assert!((r.thd - 0.475128).abs() <= 1e-4, "THD {} against ngspice 47.5128 %", r.thd);
}
