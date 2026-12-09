//! The report side of the THD measurements.
//!
//! Three cases, all on the shipped report machinery (`bs_verify::report_run`):
//!
//! | test | what it proves | state on this tree |
//! |---|---|---|
//! | `the_report_thd_row_equals_the_measurement` | the report's measurement row renders exactly the number `measure::eval` reads on the same run | green |
//! | `the_amplitude_sweep_is_monotonic` | THD through the parameter Step rises with the input amplitude, and matches the polynomial's closed form per value | green |
//! | `a_frequency_step_sizes_each_run` | a frequency step gives each run its own stop and maximum step (and its own `f0`), so a 100 Hz / 1 kHz / 10 kHz sweep reads the same clean THD | RED: the step runner reuses the one saved transient and the definition's fixed `f0` |
//!
//! The red test is the failing-first contract for the per-run sizing; the other two are the report's regression proof. The circuits are
//! the engine fixtures under `crates/bs-engine/tests/circuits/h5b/`, loaded by path; the step setups and the THD
//! definitions are written here exactly as a `.bsc` would save them.
use bs_engine::analysis::{tran_with, SimOptions};
use bs_engine::measure::{eval, MeasureDef, MeasureResult};
use bs_engine::Circuit;
use bs_verify::report::ReportOptions;
use bs_verify::report_run::{run_all, Ctx};
use std::path::PathBuf;

/// The engine fixtures the report tests share.
fn fixture(name: &str) -> Circuit {
    let p = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../bs-engine/tests/circuits/h5b")).join(name);
    bs_engine::load_path(&p).unwrap_or_else(|d| panic!("{}: {d:#?}", p.display()))
}

/// The measurement definitions a `.bsc` would carry (`file.extra["measurements"]`), as the report reads them.
fn defs_of(c: &Circuit) -> Vec<MeasureDef> {
    match c.file.extra.get("measurements") {
        Some(v) => serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("the fixture's measurements do not parse: {e}")),
        None => vec![],
    }
}

/// What the report runner builds in `report::build_circuit` before it runs the analyses: the circuit, the options and
/// the saved measurement definitions, with no session probes (the report resolves its own).
fn report_ctx<'a>(c: &'a Circuit, o: &'a ReportOptions) -> Ctx<'a> {
    let pre_diags = bs_engine::validate(c);
    let has_err = pre_diags.iter().any(|d| d.is_error());
    let mut cx = Ctx {
        c,
        o,
        file: "circuit.bsc".into(),
        title: "circuit".into(),
        probes: vec![],
        probe_problems: vec![],
        defs: defs_of(c),
        so: SimOptions::for_circuit(c),
        pre_diags,
        run_diags: vec![],
        has_err,
        op: None,
        tran: None,
        ac: None,
        dc: None,
        step: None,
        tol: None,
        fft: None,
        meas: vec![],
        msgs: Default::default(),
        side: None,
    };
    run_all(&mut cx);
    cx
}

/// The THD of `y = x + a x^2 + b x^3` for `x = A sin`, as a fraction: H2 = aA^2/2, H3 = bA^3/4, H1 = A(1 + 3bA^2/4).
fn poly_thd(a: f64, b: f64, amp: f64) -> f64 {
    let h1 = amp * (1.0 + 3.0 * b * amp * amp / 4.0);
    let h2 = a * amp * amp / 2.0;
    let h3 = b * amp * amp * amp / 4.0;
    (h2 * h2 + h3 * h3).sqrt() / h1
}

/// The report's THD row is the measurement's own number. The overdrive fixture saves one `thd` measurement
/// (`signal` V(OUT), `f0` 1000, harmonics 9), so `build_circuit` runs the saved transient and evaluates it; this test
/// runs the same saved transient itself and asserts the rendered cell is exactly `report_html::measure_value` of that
/// result - not a windowed FFT number, not a second calculation - and that the result is the 26.92 % the fixture stores.
#[test]
fn the_report_thd_row_equals_the_measurement() {
    let c = fixture("overdrive_thd.bsc");
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../bs-engine/tests/circuits/h5b/overdrive_thd.bsc");
    let html = bs_verify::report::build_circuit(c.clone(), file, &ReportOptions::default()).expect("the report builds");
    // the same run the report makes, evaluated independently
    let s = c.file.sim.simulate.as_ref().expect("the fixture saves a transient");
    let (stop, step) = (s.stop.expect("stop"), s.max_step.expect("maxStep"));
    let w = tran_with(&c, stop, step, &SimOptions::for_circuit(&c)).unwrap_or_else(|d| panic!("{d:#?}"));
    let defs = defs_of(&c);
    assert_eq!(defs.len(), 1, "the fixture saves exactly one measurement");
    let mr: MeasureResult = eval(&defs[0], &bs_engine::measure::Data::Waves(&w));
    let value = mr.value.unwrap_or_else(|| panic!("the measurement has no value: {:?}", mr.note));
    assert!((value - 26.9248).abs() <= 0.005, "the overdrive fixture reads {value} % against the stored 26.9248 %");
    let cell = bs_verify::report_html::measure_value(&mr);
    assert!(html.contains(&cell), "the report has no measurement cell {cell:?}");
    assert!(html.contains("THD"), "the report does not name the measurement");
    assert!(html.contains("<td>thd</td>"), "the report's row must carry the kind thd");
    assert!(html.contains("PASS"), "the fixture's max 40 % must render a verdict");
}

/// The amplitude-sweep case through the existing parameter Step: `V1.amp` over 0.05 .. 0.8 in the polynomial
/// fixture. THD grows with the amplitude (H2 as A^2 and H3 as A^3 against a fundamental that grows as A), so the five
/// runs must be strictly increasing; each one is also the closed-form THD at its own amplitude to 1e-4 relative, which
/// is what the step runner's per-run measurement evaluation is for.
#[test]
fn the_amplitude_sweep_is_monotonic() {
    let mut c = fixture("poly_bsrc.bsc");
    let amps = [0.05f64, 0.1, 0.2, 0.4, 0.8];
    c.file.sim.extra.insert(
        "step".into(),
        serde_json::json!({"mode": "param", "param": "V1.amp", "values": "0.05, 0.1, 0.2, 0.4, 0.8", "base": "tran"}),
    );
    c.file.extra.insert(
        "measurements".into(),
        serde_json::json!([{"name": "THD", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9}]),
    );
    let mut o = ReportOptions::default();
    o.sections = Some(vec!["tran".into(), "step".into()]);
    let cx = report_ctx(&c, &o);
    let st = cx.step.as_ref().unwrap_or_else(|| panic!("the parameter step did not run: msgs {:?}", cx.msgs.keys().collect::<Vec<_>>()));
    assert_eq!(st.mode, "param");
    assert_eq!((st.part.as_str(), st.key.as_str()), ("V1", "amp"));
    assert_eq!(st.runs.len(), amps.len());
    let mut last = 0.0f64;
    for (r, amp) in st.runs.iter().zip(amps) {
        assert!(r.error.is_none(), "amp {amp}: the run failed: {:?}", r.error);
        assert_eq!(r.measures.len(), 1, "amp {amp}: the THD definition must be evaluated per value");
        let v = r.measures[0].value.unwrap_or_else(|| panic!("amp {amp}: no value: {:?}", r.measures[0].note));
        assert!(v > last, "amp {amp}: THD {v} % is not above the previous value {last} % (the sweep must be monotonic)");
        let want = 100.0 * poly_thd(0.01, 0.005, amp);
        assert!((v - want).abs() <= 1e-4 * want, "amp {amp}: THD {v} % against the closed form {want} % (1e-4 relative)");
        last = v;
    }
}

/// A frequency step must give every run its own stop time and maximum step (and derive `f0` from the swept value).
/// The RC is linear, so its THD is the numeric floor at every frequency; the saved 5 ms / 0.5 us transient can serve
/// 1 kHz but not 100 Hz (a 1 kHz window is a tenth of a period) or 10 kHz (the definition's 1 kHz is a tenth of the
/// signal), and the step runner currently repeats that one transient and one `f0` for all three values, so the 100 Hz
/// and 10 kHz rows are wrong. With the per-run sizing each run is sized `settle + (periods+3)/f0` / `min(1/(4 f0 grid), bound)` with
/// its own `f0`, and all three read the same clean THD. The test asks for exactly that: a value on every run, below
/// 0.01 %, and the three within 0.01 percentage points of each other.
#[test]
fn a_frequency_step_sizes_each_run() {
    let mut c = fixture("rc_linear.bsc");
    c.file.sim.extra.insert(
        "step".into(),
        serde_json::json!({"mode": "param", "param": "V1.freq", "values": "100, 1000, 10000", "base": "tran"}),
    );
    c.file.extra.insert(
        "measurements".into(),
        serde_json::json!([{"name": "THD", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9}]),
    );
    let mut o = ReportOptions::default();
    o.sections = Some(vec!["tran".into(), "step".into()]);
    let cx = report_ctx(&c, &o);
    let st = cx.step.as_ref().unwrap_or_else(|| panic!("the parameter step did not run: msgs {:?}", cx.msgs.keys().collect::<Vec<_>>()));
    assert_eq!((st.part.as_str(), st.key.as_str()), ("V1", "freq"));
    assert_eq!(st.runs.len(), 3);
    let mut values = Vec::new();
    for r in &st.runs {
        assert!(r.error.is_none(), "{}: the run failed: {:?}", r.label, r.error);
        let m = &r.measures[0];
        let v = m.value.unwrap_or_else(|| panic!("{}: no THD value: {:?}", r.label, m.note));
        values.push((r.label.clone(), v, m.note.clone()));
    }
    let all = values.iter().map(|(l, v, _)| format!("{l} -> {v} %")).collect::<Vec<_>>().join(", ");
    let wrong: Vec<String> = values.iter().filter(|(_, v, _)| !(*v < 0.01)).map(|(l, v, n)| format!("{l} reads {v} %{}", n.as_deref().map(|n| format!(" ({n})")).unwrap_or_default())).collect();
    assert!(wrong.is_empty(), "a frequency step must size each run for its own f0; the linear RC must read the numeric floor on every value: {} (all rows: {all})", wrong.join("; "));
    let (first_label, first, _) = &values[0];
    for (label, v, _) in &values[1..] {
        assert!((v - first).abs() < 0.01, "{label} reads {v} % against {first_label}'s {first} %: the frequency step is not measured per run (all rows: {all})");
    }
}
