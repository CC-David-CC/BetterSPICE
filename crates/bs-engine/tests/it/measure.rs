//! H3: the `thd` and `thdn` measurement kinds on the survey's fixtures.
//!
//! `notes/baseline-H3/survey.md` is normative for the two kinds: on the run's chosen signal the P2 core
//! (`bs_engine::fourier::four`, the one period-locked harmonic sum) measures the last `periods` whole periods of the
//! transient after `settle`, on `grid` (200) points per period, harmonics 1..=`harmonics`; the measurement's value is
//!
//!   thd  = 100 * sqrt(sum_{n=2..N} mag(n)^2) / mag(1)                    (percent; no DC term)
//!   thdn = 100 * sqrt(MS - DC^2 - mag(1)^2/2) / sqrt(mag(1)^2/2)         (percent; same window's grid samples)
//!
//! with `MS` and `DC` the mean square and mean of the core's own interpolated window samples (survey sections 4.1,
//! 4.2; the ASCII transcription above keeps this file 7-bit clean).
//!
//! The definitions are parsed from JSON, exactly as a `.bsc` stores them. On the P2 tree `f0`, `harmonics`, `periods`
//! and `settle` are not fields of `MeasureDef` yet, so the parse drops them and the kind falls through to
//! "Unknown measurement kind \"thd\"": every test here is red there by design, and green only when the kinds exist.
//!
//! Fixtures: `crates/bs-engine/tests/circuits/h3/*.bsc`, each carrying its circuit **and** its saved transient setup
//! (`sim.simulate.stop` / `maxStep`). Source-only circuits, so every transient sample is the exact waveform and what
//! the numbers below exercise is the core's window, grid and sum: the probe's target values and the closed forms are
//! in `agents/W93-h3-tests/REPORT.md`.
use crate::common::*;
use bs_engine::analysis::{tran_with, SimOptions};
use bs_engine::four::four_of;
use bs_engine::fourier::FourOptions;
use bs_engine::measure::{eval, Data, MeasureDef, MeasureResult};
use bs_engine::{Circuit, Series, Waves};
use serde_json::Value;
use std::f64::consts::PI;

/// The fixtures' fundamental: 1 kHz, the survey's worked example.
const F0: f64 = 1000.0;
/// The core's grid (survey section 4.3): 200 points per period.
const GRID: usize = 200;

/// Load an H3 fixture and the transient setup saved in it.
fn setup(name: &str) -> (Circuit, f64, f64) {
    let c = load_file(&format!("h3/{name}"));
    let s = c.file.sim.simulate.as_ref().unwrap_or_else(|| panic!("{name}: no sim.simulate block"));
    let (stop, step) = (s.stop.expect("sim.simulate.stop"), s.max_step.expect("sim.simulate.maxStep"));
    assert!(stop > 0.0 && step > 0.0, "{name}: saved transient {stop} s / {step} s");
    (c, stop, step)
}

/// Run an H3 fixture's saved transient, as a saved `sim.simulate` run does.
fn run(name: &str) -> Waves {
    let (c, stop, step) = setup(name);
    tran_with(&c, stop, step, &SimOptions::for_circuit(&c)).unwrap_or_else(|d| panic!("{name}: {d:#?}"))
}

/// A definition with the survey's keys, written as JSON (the `.bsc` shape). `settings` is the JSON tail, for example
/// `r#""f0":1000,"harmonics":9"#`; a key this tree does not know yet is dropped by the parse instead of failing the
/// build, which is the red state of these tests. The signal is `V(OUT)` unless a test names another one, which must go
/// through `def_sig`: a `"signal"` in `settings` as well would be a duplicate key, and serde refuses a definition with
/// two of them (the 3.6 rule: a malformed present value is a diagnostic, never silently overridden).
fn def(kind: &str, settings: &str) -> MeasureDef {
    def_sig(kind, settings, "V(OUT)")
}

/// `def` with the signal the definition names: a series name ("V(OUT)"), a bare net ("out") or any case.
fn def_sig(kind: &str, settings: &str, signal: &str) -> MeasureDef {
    assert!(kind == "thd" || kind == "thdn", "the H3 kinds only, not {kind}");
    let tail = settings.trim();
    let json = format!(
        r#"{{"name":"{kind} out","kind":"{kind}","signal":"{signal}"{}{tail}}}"#,
        if tail.is_empty() { "" } else { "," }
    );
    serde_json::from_str(&json).unwrap_or_else(|e| panic!("this definition does not parse: {e}\n{json}"))
}

fn eval_on(d: &MeasureDef, w: &Waves) -> MeasureResult {
    eval(d, &Data::Waves(w))
}

fn note(r: &MeasureResult) -> String {
    r.note.clone().unwrap_or_default()
}

/// The value, or a panic that carries the note (the whole point of these tests when they are red).
fn value_of(r: &MeasureResult) -> f64 {
    r.value.unwrap_or_else(|| panic!("no value: {:?}", note(r)))
}

/// The stop time a "too short" note names: the number after "must reach".
fn must_reach(note: &str) -> f64 {
    let tail = note.split("must reach ").nth(1).unwrap_or_else(|| panic!("the note names no stop time: {note:?}"));
    tail.split(" s").next().unwrap_or(tail).trim().parse().unwrap_or_else(|_| panic!("no number after \"must reach\": {note:?}"))
}

/// The discrete closed form of a +-1 square whose samples sit halfway between the core's grid points, as
/// `tests/it/four.rs::a_square_wave_has_the_odd_harmonic_series` derives it: `|H_n| = 4/(grid*sin(pi*n/grid))` for odd
/// `n` and 0 for even `n`. `THD = sin(pi/grid)*sqrt(sum_{odd n>=3} 1/sin^2(pi*n/grid))`, a fraction. The
/// `1/sinc(n*pi/grid)` against the continuous `4/(pi*n)` series is the grid correction (+10.6 % at H49 with grid 200).
fn square_thd(grid: usize, harmonics: usize) -> f64 {
    let g = grid as f64;
    (PI / g).sin() * (3..=harmonics).step_by(2).map(|n| 1.0 / (PI * n as f64 / g).sin().powi(2)).sum::<f64>().sqrt()
}

/// The fundamental magnitude of that square: `4/(grid*sin(pi/grid))` peak, against the continuous `4/pi`.
fn square_h1(grid: usize) -> f64 {
    4.0 / (grid as f64 * (PI / grid as f64).sin())
}

/// A pure sine reads THD 0 at the core's floor. The fixture's samples are the exact sine and the 200-point grid is
/// interpolated from 1 us steps, so what is left is the core's round-off: the P2 core's own test holds a pure sine's
/// THD below 1e-12 fraction, and the probe on this deck measured 3.5e-16 fraction (3.5e-14 %). 1e-9 % is five orders
/// below any real distortion and well above that floor.
///
/// The 0.5 V DC offset is not a harmonic: THD ignores it, and THD+N's `MS - DC^2` removes it. Without the DC removal
/// THD+N would read `sqrt(0.75 - 0.5)/0.707` = 70.7 %; the probe measures 0 (the subtraction is at round-off), so the
/// 1e-3 % bound is five orders below the un-removed value and also rejects the survey's warned-against shortcut of
/// mixing a raw-sample RMS with the grid's H1 (which would read 0.28 % here).
#[test]
fn a_pure_sine_reads_zero_thd_and_thdn_at_the_cores_floor() {
    let w = run("sine.bsc");
    let thd = eval_on(&def("thd", r#""f0":1000,"harmonics":9,"periods":1"#), &w);
    assert_eq!(thd.unit, "%", "thd is a percentage (survey 4.1)");
    let v = value_of(&thd);
    assert!(v.abs() < 1e-9, "THD {v} % is not at the core's floor (< 1e-9 %): {}", note(&thd));
    // harmonics 1 sums nothing: the empty sum is 0 exactly
    let h1_only = eval_on(&def("thd", r#""f0":1000,"harmonics":1"#), &w);
    assert_eq!(h1_only.value, Some(0.0), "harmonics 1 must read exactly 0: {}", note(&h1_only));
    let thdn = eval_on(&def("thdn", r#""f0":1000,"harmonics":9"#), &w);
    assert_eq!(thdn.unit, "%", "thdn is a percentage (survey 4.2)");
    let n = value_of(&thdn);
    assert!(n.abs() < 1e-3, "THD+N {n} % on a pure sine with a 0.5 V offset (the offset must be removed): {}", note(&thdn));
}

/// A sine plus 10 % of its 3rd harmonic reads 10 %: `0.1/1` by the closed form, and THD+N equals THD because the
/// signal has no content outside harmonics 1 and 3. The probe measured 9.99968 % (the 1 us steps' linear
/// interpolation attenuates the 3 kHz harmonic 3.6e-5 relative more than the 1 kHz one); 0.01 percentage points covers
/// that and is 1e-5 of the full-scale value.
///
/// The last assertion pins the implementation to the one core: the measurement must be exactly 100 * the `.four`
/// analysis' `thd` on the same `Waves` (survey 3.5, 6.2 #17), not a second Fourier implementation.
#[test]
fn a_ten_percent_third_harmonic_reads_ten_percent() {
    let w = run("sine_3rd.bsc");
    let thd = eval_on(&def("thd", r#""f0":1000,"harmonics":9"#), &w);
    let v = value_of(&thd);
    assert!((v - 10.0).abs() <= 0.01, "THD {v} % against the closed form 10.000 % (+-0.01): {}", note(&thd));
    // thdn on a band-limited signal: every other component is the 3rd harmonic, so it equals thd
    let thdn = eval_on(&def("thdn", r#""f0":1000,"harmonics":9"#), &w);
    let n = value_of(&thdn);
    assert!((n - 10.0).abs() <= 0.01, "THD+N {n} % against 10.000 %: {}", note(&thdn));
    assert!((n - v).abs() <= 1e-6, "THD+N {n} % and THD {v} % differ on a band-limited signal");
    // the bare net name and any case find the same series (find, measure.rs)
    let bare = eval_on(&def_sig("thd", r#""f0":1000,"harmonics":9"#, "out"), &w);
    assert_eq!(bare.value, thd.value, "the bare net \"out\" must find V(OUT): {}", note(&bare));
    // one core: the measurement is 100 * fourier::four's thd on the same run
    let f = four_of(&w, "OUT", &FourOptions { f0: F0, harmonics: 9, grid: GRID, periods: 1, settle: None })
        .unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(
        (v - 100.0 * f.thd).abs() <= 1e-12 * (100.0 * f.thd).abs(),
        "the measurement {v} % is not 100 * the core's {} %",
        100.0 * f.thd
    );
}

/// A +-1 square reads the odd-harmonic closed form **with the grid correction**. The pulse's edges fall half a grid
/// interval (2.5 us) off the 200-point grid, so the grid samples are exactly +-1 and `|H_n| = 4/(grid*sin(pi*n/grid))`
/// (the same discrete form `tests/it/four.rs` proves at grid 4096). Over the counted harmonics 2..9 that is
/// 42.916134 % (the continuous 4/(pi*n) series would read 42.879477 %); over 2..49, 47.512845 %, which is ngspice-47's
/// own table line `THD: 47.5128 %` for this deck (`notes/baseline-P2/ngspice/four-square.txt`, H1 1.27329, H3
/// 0.42457). Even harmonics are 0 for a symmetric square.
///
/// `periods` 2 takes the last two whole periods: the same periodic waveform, so the same numbers.
#[test]
fn a_square_reads_the_odd_harmonic_series_with_the_grid_correction() {
    let w = run("square.bsc");
    let want9 = 100.0 * square_thd(GRID, 9);
    assert!((want9 - 42.91613431689352).abs() < 1e-9, "the test's own closed form moved: {want9}");
    assert!((want9 - 42.87947684).abs() > 0.03, "the continuous series is not the grid-corrected one");
    let r = eval_on(&def("thd", r#""f0":1000,"harmonics":9"#), &w);
    let v = value_of(&r);
    assert!((v - want9).abs() <= 1e-3, "THD {v} % against the grid-corrected closed form {want9} %: {}", note(&r));
    // two whole periods: the same signal, the same value
    let two = eval_on(&def("thd", r#""f0":1000,"harmonics":9,"periods":2"#), &w);
    assert!((value_of(&two) - v).abs() <= 1e-6, "periods 2 reads {} % against periods 1 {v} %", value_of(&two));
    // harmonics 49: ngspice-47's own `.four` table for this deck
    let want49 = 100.0 * square_thd(GRID, 49);
    assert!((want49 - 47.512844690580955).abs() < 1e-9, "the test's own closed form moved: {want49}");
    let r49 = eval_on(&def("thd", r#""f0":1000,"harmonics":49"#), &w);
    let v49 = value_of(&r49);
    assert!((v49 - 47.5128).abs() <= 1e-3, "THD (harmonics 49) {v49} % against ngspice-47's table 47.5128 %: {}", note(&r49));
    // thdn of the square: every non-fundamental grid sample over the fundamental, so it counts the harmonics above 9
    // too. The grid's mean square is exactly 1 (+-1 samples) and H1 is the discrete closed form above, so thdn is
    // sqrt(1 - H1^2/2)/sqrt(H1^2/2) = 48.332089 %; the probe measured 48.332089 %.
    let h1 = square_h1(GRID);
    let want_thdn = 100.0 * (1.0 - h1 * h1 / 2.0).max(0.0).sqrt() / (h1 * h1 / 2.0).sqrt();
    let n = eval_on(&def("thdn", r#""f0":1000,"harmonics":9"#), &w);
    let vn = value_of(&n);
    assert!((vn - want_thdn).abs() <= 1e-3, "THD+N {vn} % against the closed form {want_thdn} %: {}", note(&n));
    assert!(vn > v, "THD+N {vn} % must exceed THD {v} % on a square (it counts harmonics above 9)");
}

/// A sine plus known noise reads its RMS ratio in THD+N. The "noise" is deterministic: 0.05 V at 11 kHz and 0.03 V at
/// 13 kHz, two harmonics of f0 above the counted 9, so the core's grid sums over whole periods are exactly orthogonal
/// and
///
///   thdn = sqrt(MS - DC^2 - H1^2/2)/sqrt(H1^2/2) = sqrt(0.05^2 + 0.03^2)/1 = 5.830952 %
///
/// - the same as white noise of RMS `n = sqrt((0.05^2 + 0.03^2)/2) = 0.041231 V` against the 0.7071 V RMS
/// fundamental: `100*sqrt(2)*n/A1` (survey 4.2, 6.1 #6). THD (harmonics 9) does not see the two tones. The probe
/// measured 5.827873 %, 0.053 % low: the 1 us steps' linear interpolation attenuates the 11/13 kHz tones slightly,
/// which the survey's 1 % relative band covers.
#[test]
fn a_sine_with_known_noise_reads_the_rms_ratio_in_thdn() {
    let w = run("sine_noise.bsc");
    let want = 100.0 * (0.05f64 * 0.05 + 0.03 * 0.03).sqrt();
    assert!((want - 5.830951894845301).abs() < 1e-12, "the test's own closed form moved: {want}");
    let thd = eval_on(&def("thd", r#""f0":1000,"harmonics":9"#), &w);
    assert!(value_of(&thd).abs() < 1e-9, "THD must not see content above harmonic 9: {}", note(&thd));
    let thdn = eval_on(&def("thdn", r#""f0":1000,"harmonics":9"#), &w);
    let v = value_of(&thdn);
    assert!((v - want).abs() <= 0.01 * want, "THD+N {v} % against the noise RMS ratio {want} % (+-1 % relative): {}", note(&thdn));
}

/// Content on no harmonic of f0 counts in THD+N and not in THD. 0.05 V at 1.3 kHz and 0.03 V at 7.3 kHz sit between
/// the harmonics; over 10 periods of f0 (2 to 12 ms) they are whole cycles (13 and 73), so the grid sums are
/// orthogonal to every harmonic and to DC:
///
///   thd  = 0
///   thdn = sqrt(0.05^2 + 0.03^2)/1 = 5.830952 %
///
/// Over one period the 1.3 kHz tone is not whole cycles and leaks into DC and the fundamental (the reviewer measured
/// 4.03 % there), so this test asks for the coherent window. Reviewer's probe on 5476c16aa + H3: 5.830619 %.
#[test]
fn non_harmonic_content_reads_in_thdn_and_not_in_thd() {
    let w = run("sine_nonharm.bsc");
    let want = 100.0 * (0.05f64 * 0.05 + 0.03 * 0.03).sqrt();
    let thd = eval_on(&def("thd", r#""f0":1000,"harmonics":9,"periods":10"#), &w);
    assert!(value_of(&thd).abs() < 1e-6, "THD must not see non-harmonic tones: {}", note(&thd));
    let thdn = eval_on(&def("thdn", r#""f0":1000,"harmonics":9,"periods":10"#), &w);
    let v = value_of(&thdn);
    assert!((v - want).abs() <= 0.01 * want, "THD+N {v} % against the tones' RMS ratio {want} % (+-1 % relative): {}", note(&thdn));
}

/// Limits are plain percent for both kinds (survey 4.4): a breach FAILs, no limits gives PASS `None`, and a limit on a
/// value that does not exist is a FAIL (`measure::verdict`).
#[test]
fn limits_pass_and_fail_on_the_value() {
    let w = run("sine_3rd.bsc");
    // (settings, expected pass, expected (min, max) in the result): the value is 10 %
    let cases: &[(&str, Option<bool>, (Option<f64>, Option<f64>))] = &[
        (r#""f0":1000,"max":5"#, Some(false), (None, Some(5.0))),
        (r#""f0":1000,"max":20"#, Some(true), (None, Some(20.0))),
        (r#""f0":1000,"min":20"#, Some(false), (Some(20.0), None)),
        (r#""f0":1000,"min":5"#, Some(true), (Some(5.0), None)),
        (r#""f0":1000,"min":5,"max":20"#, Some(true), (Some(5.0), Some(20.0))),
        (r#""f0":1000"#, None, (None, None)),
    ];
    for (settings, want, limits) in cases {
        let r = eval_on(&def("thd", settings), &w);
        assert_eq!(r.pass, *want, "{settings}: value {:?}, note {:?}", r.value, note(&r));
        assert_eq!((r.min, r.max), *limits, "{settings}: the limits must be kept in the result");
    }
    // a missing value with a limit FAILs (never an absent PASS): a bad f0 gives no value
    let missing = eval_on(&def("thd", r#""f0":0,"harmonics":9,"max":1"#), &w);
    assert_eq!(missing.value, None, "a bad f0 must have no value");
    assert_eq!(missing.pass, Some(false), "a limit on a value that cannot be measured fails: {}", note(&missing));
}

/// Every way the settings can be bad is a note, never a silent default (the 3.6 rule, survey 4.5/5.3): an unusable
/// `fund`, `f0` <= 0, `harmonics` 0/51, `periods` 0 and `settle` < 0 are the core's `E_PARAM` message plus its fix.
/// The unit is `%` in every case, the value is `None`, and a `max` makes it a FAIL. An absent `f0` is no error on a
/// run: the run's dominant tone is used (the test below), so it is not in this list.
#[test]
fn absent_and_bad_settings_are_notes_not_defaults() {
    let w = run("sine.bsc");
    let cases: &[(&str, &[&str])] = &[
        (r#""fund":"nonsense","harmonics":9,"max":1"#, &["not a frequency", "hertz"]),
        (r#""f0":0,"harmonics":9,"max":1"#, &["f0", "positive", "hertz"]),
        (r#""f0":-1,"harmonics":9,"max":1"#, &["f0", "positive", "hertz"]),
        (r#""f0":1000,"harmonics":0,"max":1"#, &["1 to 50 harmonics", "Ask for up to 50"]),
        (r#""f0":1000,"harmonics":51,"max":1"#, &["1 to 50 harmonics", "Ask for up to 50"]),
        (r#""f0":1000,"periods":0,"max":1"#, &["one whole period", "one period or more"]),
        (r#""f0":1000,"settle":-1,"max":1"#, &["zero or more seconds", "Leave the settling time out"]),
    ];
    for (settings, wants) in cases {
        let r = eval_on(&def("thd", settings), &w);
        assert_eq!(r.value, None, "{settings}: a bad setting must not be silently defaulted");
        assert_eq!(r.unit, "%", "{settings}: the unit must be % even without a value");
        assert_eq!(r.pass, Some(false), "{settings}: a max on a missing value fails");
        let n = note(&r);
        for want in *wants {
            assert!(n.contains(want), "{settings}: the note {n:?} does not name {want:?}");
        }
    }
}

/// A stop time short of `settle + periods/f0` cannot give a value: the core's message names the stop needed and its
/// fix says to raise it (survey 5.1). `settle` only moves the requirement; on a periodic signal it does not move the
/// value, because the window is still the last whole period.
#[test]
fn a_run_that_does_not_reach_the_window_names_the_stop_it_needs() {
    let (c, _, step) = setup("sine.bsc");
    let short = tran_with(&c, 0.8e-3, step, &SimOptions::for_circuit(&c)).unwrap_or_else(|d| panic!("{d:#?}"));
    let r = eval_on(&def("thd", r#""f0":1000,"periods":1,"max":1"#), &short);
    assert_eq!(r.value, None, "0.8 of a period must not give a THD");
    assert_eq!(r.pass, Some(false));
    let n = note(&r);
    assert!(n.contains("raise the stop time"), "the note must carry the fix: {n:?}");
    assert!((must_reach(&n) - 1e-3).abs() < 1e-12, "the note must name 0.001 s, not {}", must_reach(&n));
    // the settling time moves the requirement to settle + periods/f0
    let one_ms = tran_with(&c, 1e-3, step, &SimOptions::for_circuit(&c)).unwrap_or_else(|d| panic!("{d:#?}"));
    let r2 = eval_on(&def("thd", r#""f0":1000,"settle":0.0003,"max":1"#), &one_ms);
    assert_eq!(r2.value, None);
    let n2 = note(&r2);
    assert!((must_reach(&n2) - 1.3e-3).abs() < 1e-12, "settle 0.3 ms plus one period needs 0.0013 s: {n2:?}");
    // enough run and a settle that fits: the same value as no settle at all (a periodic signal)
    let r3 = eval_on(&def("thd", r#""f0":1000,"settle":0.0003"#), &run("sine.bsc"));
    assert!(value_of(&r3).abs() < 1e-9, "settle 0.3 ms on the 5 ms run reads {} %", value_of(&r3));
}

/// A transient too coarsely sampled for the harmonics asked keeps its value but carries the guard's warning with the
/// fix text (survey 5.2): at `harmonics` 9 the bound is `1/(20*9*f0)` = 5.5556 us, and this run's largest step in the
/// window is 16.7 us (50 samples per f0 period; the engine's own auto step is 50, which is why the guard exists). The
/// value is biased (the probe reads 9.927 % against the true 10 %), so it is reported with the warning, not hidden.
#[test]
fn a_coarse_step_warns_with_the_maximum_step_fix() {
    let (c, _, _) = setup("sine_3rd.bsc");
    let coarse = tran_with(&c, 0.005, 2e-5, &SimOptions::for_circuit(&c)).unwrap_or_else(|d| panic!("{d:#?}"));
    let r = eval_on(&def("thd", r#""f0":1000,"harmonics":9"#), &coarse);
    let v = value_of(&r);
    assert!((v - 10.0).abs() < 0.5, "the coarse run's value is still a real THD: {v} % against 10 %");
    let n = note(&r).to_ascii_lowercase();
    assert!(!n.is_empty(), "a coarse step must be reported, not silently accepted");
    assert!(n.contains("coarse"), "the warning must say the sampling is too coarse: {:?}", note(&r));
    assert!(n.contains("maximum step"), "the warning must carry the fix (set the maximum step): {:?}", note(&r));
}

/// The result's JSON is the survey's `name, kind, value, unit, pass, min, max` plus `note` when there is one, and the
/// definition keeps `f0`, `harmonics`, `periods` and `settle` when it is saved back to the `.bsc` (survey 4.4).
#[test]
fn the_result_json_has_the_documented_keys() {
    let w = run("sine_3rd.bsc");
    // a FAIL with limits and a note: every key
    let bad = eval_on(&def("thd", r#""f0":1000,"harmonics":0,"max":1"#), &w);
    let j: Value = serde_json::to_value(&bad).unwrap();
    for k in ["name", "kind", "value", "unit", "pass", "max", "note"] {
        assert!(j.get(k).is_some(), "the result JSON has no {k}: {j}");
    }
    assert_eq!((j["name"].as_str(), j["kind"].as_str()), (Some("thd out"), Some("thd")));
    assert!(j["value"].is_null(), "a bad setting has no value: {j}");
    assert_eq!((j["unit"].as_str(), j["pass"].as_bool()), (Some("%"), Some(false)));
    // a PASS with limits has no note; both limits are in the result
    let good = eval_on(&def("thd", r#""f0":1000,"min":5,"max":20"#), &w);
    let g: Value = serde_json::to_value(&good).unwrap();
    assert!(g.get("note").is_none(), "a passing measurement has no note: {g}");
    assert_eq!((g["min"].as_f64(), g["max"].as_f64(), g["pass"].as_bool()), (Some(5.0), Some(20.0), Some(true)));
    // the definition round-trips its settings, so a saved .bsc measures the same window after a reload
    let d = def("thd", r#""f0":1000,"harmonics":9,"periods":2,"settle":0.0001"#);
    let save: Value = serde_json::to_value(&d).unwrap();
    for (k, want) in [("f0", 1000.0), ("harmonics", 9.0), ("periods", 2.0), ("settle", 0.0001)] {
        assert_eq!(save.get(k).and_then(|x| x.as_f64()), Some(want), "the saved definition lost {k}: {save}");
    }
}

/// thd/thdn need a transient: a DC sweep's `Waves` (x is the swept source, not time) is refused explicitly, not read
/// as seconds (survey 4.5).
#[test]
fn a_dc_sweep_is_refused() {
    let sweep = Waves {
        t: vec![0.0, 0.5, 1.0],
        x_name: "V1".into(),
        series: vec![Series { name: "V(OUT)".into(), unit: "V".into(), values: vec![0.0, 0.5, 1.0] }],
        diags: vec![],
    };
    let r = eval_on(&def("thd", r#""f0":1000"#), &sweep);
    assert_eq!(r.value, None, "a DC sweep has no time axis");
    let n = note(&r);
    assert!(n.contains("DC sweep") && n.contains("transient"), "the DC-sweep refusal must be explicit: {n:?}");
}
