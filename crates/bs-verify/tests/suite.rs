//! Runs part of the verification suite against ngspice (skipped when the ngspice DLL is missing)
//! and builds a report.
use std::path::PathBuf;

fn suite(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../verification/circuits").join(name)
}

#[test]
fn linear_circuits_match_ngspice() {
    bs_ngspice::require_ngspice!();
    for c in ["divider.bsc", "rc_step.bsc", "rlc_step.bsc", "controlled_sources.bsc", "rc_ladder50.bsc", "lowr_series_rc.bsc", "lowr_jumpers.bsc", "lowr_open_tree.bsc"] {
        let r = bs_verify::verify_file(&suite(c));
        assert!(r.pass, "{c} fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    }
}

#[test]
fn html_and_report_build() {
    bs_ngspice::require_ngspice!();
    let r = bs_verify::verify_file(&suite("rc_sine.bsc"));
    let page = bs_verify::html::verify_report(&[r], "test");
    assert!(page.contains("<svg") && page.contains("rc_sine"));
    let json = std::fs::read_to_string(suite("bjt_ce.bsc")).unwrap();
    let f = suite("bjt_ce.bsc").to_string_lossy().to_string();
    let rep = bs_verify::report::build(&json, &f, &Default::default()).unwrap();
    assert!(rep.contains("Operating point") && rep.contains("AC analysis") && rep.contains("FFT of V out"), "report misses sections");
}

#[test]
fn vendor_path_catches_a_wrong_pin_map() {
    bs_ngspice::require_ngspice!();
    let Some(lib) = bs_verify::vendor::default_library() else {
        bs_ngspice::skip_test!("KiCad-Spice-Library not found");
    };
    // as `bspice verify-vendor` does: its direct reference decks `.include` the untouched vendor files
    bs_ngspice::allow_deck_scripts(true);
    let mut fx = bs_verify::vendor::fixtures();
    let ok = bs_verify::vendor::run_fixture(&lib, &fx[4]); // 2N2222
    assert!(ok.pass, "{:?}", ok.error);
    fx[4].node_order = &["b", "c", "e"]; // swapped collector / base
    let bad = bs_verify::vendor::run_fixture(&lib, &fx[4]);
    assert!(!bad.pass, "a swapped pin map must not match the direct run");
    // subckt part (`.bsc` model / lib / pinmap): LM358 with in+ and in- swapped
    let k = fx.iter().position(|f| f.model == "LM358/NS").unwrap();
    let ok = bs_verify::vendor::run_fixture(&lib, &fx[k]);
    assert!(ok.pass, "{:?}", ok.error);
    assert!(ok.ours_line.starts_with("XU1 "), "{}", ok.ours_line);
    fx[k].node_order = &["in-", "in+", "v+", "v-", "out"];
    let bad = bs_verify::vendor::run_fixture(&lib, &fx[k]);
    assert!(!bad.pass, "a swapped subckt pinmap must not match the direct run");
}

#[test]
fn approximate_closed_form_fixtures_run() {
    // fixtures with a closed-form reference need neither ngspice nor the model library
    // (example-file fixtures are long transients; they run in `bspice verify-approx`)
    let mut ran = 0usize;
    let mut metrics = 0usize;
    for f in bs_verify::approx::fixtures().iter().filter(|f| f.file.is_none() && matches!(f.reference, bs_verify::approx::Reference::Analytic(..))) {
        let r = bs_verify::approx::run_fixture(None, f);
        ran += 1;
        metrics += r.metrics.len();
        assert!(r.error.is_none(), "{}: {:?}", f.name, r.error);
        for m in &r.metrics {
            assert!(m.error.is_none(), "{} / {}: {:?}", f.name, m.label, m.error);
            assert!(m.err_pct.is_finite(), "{} / {}", f.name, m.label);
        }
    }
    println!("{ran} closed-form fixtures, {metrics} metrics");
    // floor: a filter that matched no fixture passed with nothing run
    assert!(ran >= FLOOR_APPROX_FIXTURES && metrics >= FLOOR_APPROX_METRICS, "only {ran} fixtures with {metrics} metrics ran");
}
const FLOOR_APPROX_FIXTURES: usize = 15;
const FLOOR_APPROX_METRICS: usize = 20;

fn example(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples").join(rel)
}

/// First time the series crosses `thr` going `up` after `after`.
fn crossing(x: &[f64], y: &[f64], thr: f64, up: bool, after: f64) -> Option<f64> {
    (1..x.len()).find(|&i| x[i] > after && ((y[i - 1] < thr) != (y[i] < thr)) && ((y[i] >= thr) == up)).map(|i| x[i - 1] + (thr - y[i - 1]) * (x[i] - x[i - 1]) / (y[i] - y[i - 1]))
}

/// The auto spec of a switching converter relaxes ngspice's absolute current tolerance (abstol 1 pA made cuk.bsc run for
/// more than 20 minutes and sepic.bsc for 111 s at the suite's reltol 1e-6); a plain RC keeps the defaults.
#[test]
fn auto_spec_relaxes_abstol_for_switching_inductive_circuits() {
    for (f, want) in [("switching-converters/cuk.bsc", true), ("switching-converters/sepic.bsc", true), ("diode-circuits/bridge-rectifier-transformer.bsc", true)] {
        let c = bs_engine::load_path(&example(f)).unwrap();
        let spec = bs_verify::auto_spec(&c).unwrap();
        assert_eq!(spec.options.get("abstol").is_some(), want, "{f}");
    }
    // sine-driven LC circuits passed at the default abstol and lost accuracy at 1 nA
    for f in ["diode-circuits/bridge-lc-choke-input-filter.bsc", "rf/crystal-radio-am-receiver.bsc", "transistor-amplifiers/class-c-tuned-amplifier.bsc"] {
        if let Ok(c) = bs_engine::load_path(&example(f)) {
            assert!(bs_verify::auto_spec(&c).unwrap().options.is_empty(), "{f}");
        }
    }
    let rc = bs_engine::load_path(&suite("rc_step.bsc")).unwrap();
    assert!(bs_verify::auto_spec(&rc).unwrap().options.is_empty());
}

/// cuk.bsc through the whole auto-spec verification (op + 10 ms transient at reltol 1e-6) used to run for more than
/// 20 minutes in ngspice; it now takes seconds and agrees with the live engine.
#[test]
fn cuk_verifies_against_ngspice_in_reasonable_time() {
    bs_ngspice::require_ngspice!();
    let t = std::time::Instant::now();
    let c = bs_engine::load_path(&example("switching-converters/cuk.bsc")).unwrap();
    let spec = bs_verify::auto_spec(&c).unwrap();
    let r = bs_verify::verify_circuit(c, &spec, "cuk.bsc");
    assert!(r.pass, "cuk fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    assert!(t.elapsed().as_secs() < 120, "cuk took {:?}", t.elapsed());
}

/// The op-amp, reference and PWM generator of analog-pwm-loop and the dead-time block of deadtime-half-bridge are
/// exported to ngspice (they were comments: "approximate-class model, not exported"), and ngspice accepts the deck
/// (its title "op-amp error amp" was once taken for an error message).
#[test]
fn behavioural_blocks_run_in_ngspice() {
    bs_ngspice::require_ngspice!();
    let series = |w: &bs_ngspice::NgWaves, n: &str| w.series.iter().find(|s| s.name.eq_ignore_ascii_case(n)).map(|s| s.values.clone()).unwrap_or_else(|| panic!("no {n} in {:?}", w.series.iter().map(|s| s.name.clone()).collect::<Vec<_>>()));
    // pwm loop: the error amp integrates up from 0 V towards the 1.25 V reference, the PWM output switches at 100 kHz
    // (100 periods in the 1 ms run, two edges each)
    let c = bs_engine::load_path(&example("digital-control/analog-pwm-loop.bsc")).unwrap();
    let deck = bs_engine::export::to_spice_deck(&c, &[".tran 5e-8 1m 0 5e-8"]);
    assert!(!deck.contains("not exported"), "{deck}");
    let w = bs_ngspice::run_ngspice(&deck, None).unwrap();
    let (vctrl, pwm) = (series(&w, "v(vctrl)"), series(&w, "v(pwm)"));
    assert!(vctrl.last().copied().unwrap() > 0.02 && vctrl.last().copied().unwrap() < 2.5, "vctrl {:?}", vctrl.last());
    let edges = (1..pwm.len()).filter(|&i| (pwm[i - 1] < 1.65) != (pwm[i] < 1.65)).count();
    assert!((196..=202).contains(&edges), "{edges} PWM edges in 1 ms at 100 kHz");
    // dead time: HIN falls at 5 us, LIN rises 200 ns later; HIN rises 200 ns after LIN falls at 10 us
    let c = bs_engine::load_path(&example("mixed-signal/deadtime-half-bridge.bsc")).unwrap();
    let deck = bs_engine::export::to_spice_deck(&c, &[".tran 2e-8 12u 0 2e-8"]);
    assert!(!deck.contains("not exported"), "{deck}");
    let w = bs_ngspice::run_ngspice(&deck, None).unwrap();
    let (hin, lin) = (series(&w, "v(hin)"), series(&w, "v(lin)"));
    let hin_dn = crossing(&w.x, &hin, 2.5, false, 1e-6).unwrap();
    let lin_up = crossing(&w.x, &lin, 2.5, true, 1e-6).unwrap();
    assert!((lin_up - hin_dn - 200e-9).abs() < 30e-9, "HIN falls {hin_dn:e}, LIN rises {lin_up:e}");
    let lin_dn = crossing(&w.x, &lin, 2.5, false, 6e-6).unwrap();
    let hin_up = crossing(&w.x, &hin, 2.5, true, 6e-6).unwrap();
    assert!((hin_up - lin_dn - 200e-9).abs() < 30e-9, "LIN falls {lin_dn:e}, HIN rises {hin_up:e}");
}

/// The twelve examples that failed `verify --all` after the cuk fix, and why each passes now.
#[test]
fn free_running_oscillators_agree_in_steady_state() {
    bs_ngspice::require_ngspice!();
    // the start-up is set by round-off: pointwise they differ by a whole swing, periodic steady state agrees
    for rel in ["oscillators/bjt-astable-multivibrator.bsc", "oscillators/joule-thief.bsc"] {
        let r = bs_verify::verify_file(&example(rel));
        assert!(r.pass, "{rel}:\n{}", bs_verify::text_table(&[r.clone()], false));
        let tran = r.analyses.iter().find(|a| a.kind == "tran").unwrap();
        assert!(tran.signals.iter().any(|s| s.reference == "periodic"), "{rel} should pass through the periodic check");
    }
}

#[test]
fn sampling_error_of_a_coarse_max_step_passes_against_the_fine_reference() {
    bs_ngspice::require_ngspice!();
    // bias-tee: 10 points per 10 MHz period; both simulators are 9.5 mV from the converged answer, ours is 14 fV off it at
    // the fine settings
    let r = bs_verify::verify_file(&example("rf/bias-tee.bsc"));
    assert!(r.pass, "{}", bs_verify::text_table(&[r.clone()], false));
    let tran = r.analyses.iter().find(|a| a.kind == "tran").unwrap();
    assert!(tran.signals.iter().any(|s| s.reference == "fine"));
}

#[test]
fn ngspice_that_stops_at_the_suite_reltol_is_compared_at_a_looser_one() {
    bs_ngspice::require_ngspice!();
    let r = bs_verify::verify_file(&example("power-and-drives/h-bridge-motor.bsc"));
    assert!(r.pass, "{}", bs_verify::text_table(&[r.clone()], false));
    let tran = r.analyses.iter().find(|a| a.kind == "tran").unwrap();
    assert!(tran.note.contains("Timestep too small") && tran.note.contains("reltol"), "{:?}", tran.note);
}

/// Three LC sections whose inductors carry a parallel Rp (L40), Cp (L41) or both (L42): verify compares I(L40..42)
/// against ngspice again, through a 0 V sense source that only verify's own deck has.
#[test]
fn inductor_with_rp_or_cp_verifies_its_current() {
    bs_ngspice::require_ngspice!();
    let text = r#"{"bsc":1,"labels":[{"at":[88,0],"name":"LCOUT"}],"name":"lc rp cp","parts":[
{"id":"VS4","p":{"fall":2e-09,"period":1e-06,"rise":2e-09,"v1":0,"v2":1,"width":5e-07},"pins":[[60,0],[60,4]],"type":"vpulse"},
{"id":"G1","p":{},"pins":[[60,4]],"type":"gnd"},
{"id":"R4","p":{"r":301.0},"pins":[[60,0],[64,0]],"type":"res"},
{"id":"C40","p":{"c":9.1e-11},"pins":[[64,0],[64,4]],"type":"cap"},
{"id":"G2","p":{},"pins":[[64,4]],"type":"gnd"},
{"id":"L40","p":{"l":8.2e-06,"rp":4544.3},"pins":[[66,0],[70,0]],"type":"ind"},
{"id":"C41","p":{"c":9.1e-11},"pins":[[72,0],[72,4]],"type":"cap"},
{"id":"G3","p":{},"pins":[[72,4]],"type":"gnd"},
{"id":"L41","p":{"l":8.2e-06,"cp":3.767e-12},"pins":[[74,0],[78,0]],"type":"ind"},
{"id":"C42","p":{"c":9.1e-11},"pins":[[80,0],[80,4]],"type":"cap"},
{"id":"G4","p":{},"pins":[[80,4]],"type":"gnd"},
{"id":"L42","p":{"l":8.2e-06,"rp":4544.3,"cp":3.767e-12,"dcr":0.1},"pins":[[82,0],[86,0]],"type":"ind"},
{"id":"R5","p":{"r":301.0},"pins":[[88,0],[88,4]],"type":"res"},
{"id":"G5","p":{},"pins":[[88,4]],"type":"gnd"}],
"probes":[],"wires":[[64,0,66,0],[70,0,72,0],[72,0,74,0],[78,0,80,0],[80,0,82,0],[86,0,88,0]],"power":[],"graphics":[],
"sim":{"simulate":{"stop":4e-06,"maxStep":2e-09}}}"#;
    let c = bs_engine::load(text).unwrap();
    // the normal export has no sense source: only verify's deck does
    let export = bs_engine::export::to_spice_ac(&c, None);
    assert!(!export.contains("_SNS") && export.contains("RL40_RP") && export.contains("CL41_CP"), "{export}");
    for id in ["L40", "L41", "L42"] {
        assert!(bs_verify::ng_name(&c, &format!("I({id})")).is_some(), "I({id}) is not mapped to an ngspice vector");
    }
    let spec = bs_verify::auto_spec(&c).unwrap();
    let r = bs_verify::verify_circuit(c, &spec, "lc_rp_cp.bsc");
    assert!(r.error.is_none() && r.pass, "{}", bs_verify::text_table(&[r.clone()], false));
    for id in ["I(L40)", "I(L41)", "I(L42)"] {
        let hit = r.analyses.iter().any(|a| a.signals.iter().any(|s| s.name == id && s.max_abs.is_finite()));
        assert!(hit, "{id} was not compared:\n{}", bs_verify::text_table(&[r.clone()], false));
    }
}

/// HO2: a vendor-model circuit verified by its op only. The op signals make the APPROX figure (a vendor divider whose
/// equivalent is 50 % off read APPROX 0.00 %), and a vendor circuit with nothing compared is a SKIP with the reason,
/// never a perfect APPROX 0.00 %.
#[test]
fn a_vendor_circuit_with_only_an_op_or_nothing_compared_is_not_approx_zero() {
    bs_ngspice::require_ngspice!();
    let d = std::env::temp_dir().join(format!("bs-verify-ho2-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("mydiv.lib"), ".subckt MYDIV in out gnd\nR1 in out 1k\nR2 out gnd 1k\n.ends MYDIV\n").unwrap();
    // the equivalent is the upper resistor alone: 5 V at OUT against the vendor model's 3.333 V
    let bsc = r#"{"bsc": 1, "name": "vendor divider", "parts": [
 {"id": "G1", "type": "gnd", "pins": [[0, 4]]},
 {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 10}},
 {"id": "U1", "type": "subckt", "pins": [[4, 0], [8, 0], [6, 4]], "p": {"model": "MYDIV", "lib": "mydiv.lib", "pinout": "IN:l OUT:r GND:b", "pinmap": [0, 1, 2], "equiv": {"type": "res", "p": {"r": 1000}, "pins": [0, 1]}}},
 {"id": "G2", "type": "gnd", "pins": [[6, 4]]},
 {"id": "RL", "type": "res", "pins": [[8, 0], [8, 4]], "p": {"r": 1000}},
 {"id": "G3", "type": "gnd", "pins": [[8, 4]]}
], "wires": [[0, 0, 4, 0]], "labels": [{"name": "OUT", "at": [8, 0]}, {"name": "IN", "at": [4, 0]}]}"#;
    let op = d.join("div_op.bsc");
    std::fs::write(&op, bsc).unwrap();
    let r = bs_verify::verify_file(&op);
    let a = r.approximate.unwrap_or_else(|| panic!("an APPROX figure: {r:?}"));
    assert!((a - 50.0).abs() < 0.1, "APPROX {a} %, the equivalent's V(OUT) is 50 % off: {}", bs_verify::text_table(&[r.clone()], false));
    assert!(bs_verify::text_table(&[r.clone()], false).contains("op node voltages"));
    // a sidecar with no analysis: nothing is compared
    let none = d.join("div_none.bsc");
    std::fs::write(&none, bsc).unwrap();
    std::fs::write(d.join("div_none.verify.json"), r#"{"analyses": []}"#).unwrap();
    let r = bs_verify::verify_file(&none);
    assert!(r.approximate.is_none(), "nothing compared must not be APPROX {:?}", r.approximate);
    assert!(r.skipped.as_deref().is_some_and(|s| s.contains("nothing was compared")), "{:?}", r.skipped);
    let _ = std::fs::remove_dir_all(&d);
}

// ---------------------------------------------------------------------------------------------------------------
// Check V34: `.tf`, `.four` and `.sens` through `verify_file` on their verification circuits.
//
// These are the run tests W111-v34-builder turns green together with the circuits they name. They fail today because
// `AnalysisSpec` has no `tf` / `four` / `sens` variant (the crate's tests do not compile) and because the three
// `verification/circuits/<name>.bsc` + `<name>.verify.json` files do not exist yet. The row names, order and units
// below are the contract; the tolerances are the measured ones of `notes/REPORT-P2.md` 5.1/5.2 and
// `notes/REPORT-P2sens.md` 6.2.

/// V34 `.tf`: `verification/circuits/tf_opamp.bsc` + `.verify.json`
/// `{"analyses":[{"type":"tf","source":"V1","output":"V(OUT)"}]}`.
///
/// The circuit is the inverting op-amp stage of `notes/baseline-P2/ngspice/tf-inverting-opamp.json` (V1 0.1 V, Rin 1 k,
/// Rf 10 k, E1 VCVS gain -1e5, Ro 50 ohm): a stage, not only a divider. Engine side: `bs_engine::tf::tf(c, "V(OUT)",
/// "V1")`. ngspice side: the same exported deck with `.tf V(OUT) V1` (plot `tf1`, raw vectors `Transfer_function`,
/// `output_impedance_at_V(OUT)` and `V1#Input_impedance`, matched case-insensitively).
///
/// Rows (exact names, in this order): `gain` (V/V), `input_impedance` (ohm), `output_impedance` (ohm), each compared
/// with ngspice at 1e-6 relative (REPORT-P2 5.1 measured <= 1.9e-12). `ours_at` / `ref_at` carry ours and ngspice's
/// value, the `SignalResult` convention, so the first row proves which simulator each number came from.
#[test]
fn tf_analysis_against_ngspice() {
    bs_ngspice::require_ngspice!();
    let r = bs_verify::verify_file(&suite("tf_opamp.bsc"));
    assert!(r.pass, "tf_opamp fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let a = r.analyses.iter().find(|a| a.kind == "tf").unwrap_or_else(|| panic!("no tf analysis in {}", bs_verify::text_table(&[r.clone()], false)));
    let names: Vec<&str> = a.signals.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["gain", "input_impedance", "output_impedance"], "the three .tf rows");
    let gain = &a.signals[0];
    assert!((gain.ours_at - (-9.998894622144253)).abs() < 1e-9, "our gain {} is not the exact -19999999/2000221", gain.ours_at);
    assert!((gain.ref_at - (-9.998894622144253)).abs() < 1e-5, "ngspice's gain {}", gain.ref_at);
}

/// V34 `.four`: `verification/circuits/four_clipped.bsc` + `.verify.json`
/// `{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":9,"grid":200,"periods":1,
///   "stop":0.004,"maxStep":5e-7}]}`.
///
/// A 1 kHz sine driven through 1 k into a diode clipper (D1 OUT to ground, is 1e-14, n 1, rs 1): a clipped sine with
/// real harmonics, not a closed form. Engine side: `bs_engine::four::four(c, "V(OUT)", &FourOptions { f0: 1000.0,
/// harmonics: 9, grid: 200, periods: 1, settle: None }, 0.004, 5e-7, &o)`.
///
/// ngspice side: shared-library ngspice does not execute the `.four` card (notes/baseline-P2/ngspice/README.md), so the
/// reference is the routine the card calls. W111 runs the same `.tran 5e-7 4e-3 0 5e-7` deck through the public
/// `bs_ngspice::NgSpice::get(None)` / `Session` (`load_netlist`, `run`), then `set nfreqs=10` and `fourier 1e3 v(out)`
/// through `Session::command_output`, and parses the printed table: the header
/// `No. Harmonics: 9, THD: <x> %, Gridsize: 200, Interpolation Degree: 1, No. Periods: 1` and one row per harmonic
/// `n freq mag phase norm_mag norm_phase`. Harmonic 0 is ngspice's DC row and is not ours (the engine reports `dc`, not
/// a harmonic 0), so only 1..=9 are compared.
///
/// Rows (exact names, in this order): `H1`..`H9`, then `THD`. A harmonic row compares magnitude (`max_abs`, V: 1e-4
/// relative above a 1e-6 V floor, absolute below it) and phase (`secondary`, degrees: 0.01 deg where both magnitudes are
/// above that floor). `THD` compares the fraction (engine `thd`; ngspice's printed percent / 100) at 1e-4 relative with
/// a 1e-6 absolute floor. `ng_points` counts the parsed ngspice table rows, so >= 9 proves the table was read.
#[test]
fn four_analysis_against_ngspice() {
    bs_ngspice::require_ngspice!();
    let r = bs_verify::verify_file(&suite("four_clipped.bsc"));
    assert!(r.pass, "four_clipped fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let a = r.analyses.iter().find(|a| a.kind == "four").unwrap_or_else(|| panic!("no four analysis in {}", bs_verify::text_table(&[r.clone()], false)));
    let names: Vec<&str> = a.signals.iter().map(|s| s.name.as_str()).collect();
    let want: Vec<String> = (1..=9).map(|n| format!("H{n}")).chain(std::iter::once("THD".to_string())).collect();
    let want: Vec<&str> = want.iter().map(|s| s.as_str()).collect();
    assert_eq!(names, want, "the nine harmonics and the THD row");
    assert!(a.ng_points >= 9, "the ngspice fourier table was parsed into {} points", a.ng_points);
    assert!(a.signals[0].ours_at > 0.1 && a.signals[0].ref_at > 0.1, "H1 of the clipped sine: ours {} ngspice {}", a.signals[0].ours_at, a.signals[0].ref_at);
}

/// V34 `.sens`: `verification/circuits/sens_diode.bsc` + `.verify.json`
/// `{"analyses":[{"type":"sens","output":"V(OUT)"}],
///  "knownDifferences":[{"analysis":"sens","signal":"D1.rs","bound":0.00035,
///    "why":"ngspice .sens does not compute the diode series-resistance row ... ours +3.4571425e-4 V/ohm ..."}]}`.
///
/// The `.bsc` is the diode stage of `crates/bs-engine/tests/circuits/p2/sens-diode.bsc` (V1 1 V, R1 1 k, D1 is 1e-14
/// n 1 rs 1, OUT): a nonlinear stage. Engine side: `bs_engine::sens::sens(c, "V(OUT)", &[], &o)`. ngspice side: `.sens
/// V(OUT)` on the same exported deck (plot `sens1`; raw vectors `v1`, `r1`, `d1:is`, `d1:n`, `d1:rs`).
///
/// Rows (exact names, in circuit order): `V1.v`, `R1.r`, `D1.is`, `D1.n`, `D1.rs`: every row both simulators have.
/// The primary number is the sensitivity (engine `sensitivity`; ngspice's `<part>`, `<part>_<param>` or
/// `<part>:<param>` vector), compared at 1e-5 relative, 5e-5 for a diode `n` (ngspice's own d1:n is 1.58e-5 off,
/// REPORT-P2sens 6.2); where ngspice also has a `<raw>_scale` vector, `normalized_relative` is compared in the same
/// row. ngspice's `d1:rs` is 0 although Rs takes part in its operating point (W89, sens-diode): the relative check
/// cannot pass, and the sidecar's `knownDifferences` entry passes the row as PASS! (`reference == "known"`) when
/// |ours - 0| is inside its bound. The row must carry ours and ngspice's numbers in `ours_at` / `ref_at`, not hide
/// them, and no tolerance may be loosened for it.
#[test]
fn sens_analysis_against_ngspice() {
    bs_ngspice::require_ngspice!();
    let r = bs_verify::verify_file(&suite("sens_diode.bsc"));
    assert!(r.pass, "sens_diode fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let a = r.analyses.iter().find(|a| a.kind == "sens").unwrap_or_else(|| panic!("no sens analysis in {}", bs_verify::text_table(&[r.clone()], false)));
    let names: Vec<&str> = a.signals.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["V1.v", "R1.r", "D1.is", "D1.n", "D1.rs"], "every row both simulators have");
    let rs = a.signals.iter().find(|s| s.name == "D1.rs").expect("the D1.rs row");
    assert!(rs.pass && rs.reference == "known", "D1.rs must pass only as the sidecar's known difference: {} {} / {}", rs.detail, rs.reference, rs.diagnosis);
    assert!(rs.diagnosis.contains("known difference"), "{}", rs.diagnosis);
    assert_eq!(rs.unit, "V/ohm", "the sensitivity unit of a resistance row");
    assert_eq!(rs.ref_at, 0.0, "ngspice's d1:rs vector is 0");
    assert!((rs.ours_at - 3.457142528262257e-4).abs() < 1e-7, "ours {}", rs.ours_at);
    assert!(a.ng_points >= 4, "the ngspice .sens rows were compared into {} points", a.ng_points);
}

// ---------------------------------------------------------------------------------------------------------------
// Check V34 review: the W118 findings F1 (`.sens` instance-parameter mapping), F3 (grid / periods reach ngspice) and
// F5/F6 (`I(...)` outputs and the `.tf` unit of a current source).

/// V34 F1 (W118): a `.sens` row of an instance parameter is compared with ngspice's `<part>_<param>` vector, not with
/// the zero-valued `<part>:<param>` model-parameter spelling; the multiplier row is `<part>_m`.
///
/// The two circuits are W118's reproducers (`tmp/W118-v34-review/cases/sens_area.bsc` and `sens_mult.bsc`: the delivered
/// `sens_diode` stage with `"area": 2` / `"mult": 2` on D1). Probed with `bspice ngspice --analysis '.sens V(OUT)'`,
/// ngspice's real rows are `d1_area` = `d1_m` = -0.0122076264 V/1 while `d1:area` / `d1:m` are 0; ours are
/// -0.0122075953, 2.6e-9 relative at ngspice's default reltol (1.3e-8 at the suite's 1e-6), so the row passes at
/// SENS_REL once it is mapped to the real vector. `D1.rs` stays the sidecar's known difference (`d1:rs` = 0) as in
/// `sens_diode`.
#[test]
fn sens_instance_parameters_compare_the_underscore_vectors() {
    bs_ngspice::require_ngspice!();
    let bsc = |extra: &str| {
        format!(
            r#"{{"bsc":1,"name":"Diode DC sensitivity (sens)","category":"Verification","parts":[
             {{"id":"GND1","type":"gnd","pins":[[0,12]]}},
             {{"id":"V1","type":"vdc","pins":[[0,0],[0,12]],"p":{{"v":1,"tol":0}}}},
             {{"id":"R1","type":"res","pins":[[0,0],[12,0]],"p":{{"r":1000,"tol":0}}}},
             {{"id":"D1","type":"diode","pins":[[12,0],[12,12]],"p":{{"is":1e-14,"n":1,"rs":1{extra}}}}},
             {{"id":"GND2","type":"gnd","pins":[[12,12]]}}],
             "wires":[],"labels":[{{"name":"IN","at":[0,0]}},{{"name":"OUT","at":[12,0]}}],"probes":[]}}"#
        )
    };
    let spec: bs_verify::Spec = serde_json::from_str(
        r#"{"analyses":[{"type":"sens","output":"V(OUT)"}],
            "knownDifferences":[{"analysis":"sens","signal":"D1.rs","bound":0.00035,"why":"ngspice's d1:rs is 0"}]}"#,
    )
    .expect("the sens probe sidecar parses");
    // the area-2 and mult-2 decks give the same ngspice row value: area * mult is the same, so dV/d(area) = dV/d(mult).
    // The exact number moves with ngspice's reltol (the W118 probe ran its default 1e-3, this comparison the suite's
    // 1e-6: -0.01220763 / -0.01220764); the wrong vector is exactly 0, so a relative check is what pins the mapping.
    for (extra, row, vector, ng) in [
        (", \"area\": 2", "D1.area", "d1_area", -0.012207626388838667),
        (", \"mult\": 2", "D1.mult", "d1_m", -0.012207626388838667),
    ] {
        let c = bs_engine::load(&bsc(extra)).expect("the sens probe circuit loads");
        let r = bs_verify::verify_circuit(c, &spec, "sens_instance.bsc");
        assert!(r.pass, "{row} is not compared with its real ngspice row:\n{}", bs_verify::text_table(&[r.clone()], true));
        let a = r.analyses.iter().find(|a| a.kind == "sens").expect("a sens analysis");
        let sg = a.signals.iter().find(|s| s.name == row).unwrap_or_else(|| panic!("no {row} row in {}", bs_verify::text_table(&[r.clone()], false)));
        assert!(sg.pass, "{row} fails: {}", sg.detail);
        assert!((sg.ref_at - ng).abs() / ng.abs() < 1e-5, "{row} was compared with ngspice's {} instead of {ng} (the zero of the wrong vector?)", sg.ref_at);
        assert!(sg.detail.contains(vector), "{row} did not use ngspice's {vector}: {}", sg.detail);
    }
}

/// V34 F3 (W118): `set fourgridsize` and `set nperiods` reach ngspice-47, so a sidecar's `grid` / `periods` are compared
/// on their own window instead of ngspice's 200-point, one-period default.
///
/// The clipped sine's H3 differs between the engine's grid-20 and grid-200 Fourier windows by about 1 % (its harmonics
/// move with the interpolation grid), so the grid-20 comparison can only pass at FOUR_REL 1e-4 when ngspice ran the same
/// 20-point grid; the test runs both and asserts the H3 values really differ. The damped sine (theta 500) over three
/// periods gives a different H1 from one period, so the three-period pass proves `nperiods` was read (and the analysis'
/// header self-check would fail it loudly if the printed `Gridsize:` / `No. Periods:` were not the sidecar's).
#[test]
fn four_grid_and_periods_reach_ngspice() {
    bs_ngspice::require_ngspice!();
    let text = std::fs::read_to_string(suite("four_clipped.bsc")).expect("four_clipped.bsc reads");
    let run = |sidecar: &str, file: &str| {
        let spec: bs_verify::Spec = serde_json::from_str(sidecar).expect("the four sidecar parses");
        bs_verify::verify_text(&text, &spec, file)
    };
    let g20 = run(r#"{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":9,"grid":20,"periods":1,"stop":0.004,"maxStep":5e-7}]}"#, "four_g20.bsc");
    let g200 = run(r#"{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":9,"grid":200,"periods":1,"stop":0.004,"maxStep":5e-7}]}"#, "four_g200.bsc");
    for (r, what) in [(&g20, "grid 20"), (&g200, "grid 200")] {
        assert!(r.pass, "{what} fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    }
    let h3 = |r: &bs_verify::CircuitResult| {
        r.analyses[0].signals.iter().find(|s| s.name == "H3").unwrap_or_else(|| panic!("no H3 row: {}", bs_verify::text_table(&[r.clone()], false))).ours_at
    };
    let (a, b) = (h3(&g20), h3(&g200));
    assert!((a - b).abs() / b.abs() > 1e-3, "H3 is not grid-sensitive (grid 20 {a}, grid 200 {b}), so the grid-20 pass proves nothing");
    assert_eq!(g20.analyses[0].ng_points, 9, "the nine ngspice table rows");
    // periods 3 on a damped sine: the window is the last 3 of the 4 simulated periods
    let mut v: serde_json::Value = serde_json::from_str(&text).expect("the circuit is JSON");
    v["parts"][1]["p"]["theta"] = serde_json::json!(500.0);
    let damped = serde_json::to_string(&v).expect("the damped circuit serializes");
    let d3 = {
        let spec: bs_verify::Spec = serde_json::from_str(r#"{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":5,"grid":200,"periods":3,"stop":0.004,"maxStep":5e-7}]}"#).unwrap();
        bs_verify::verify_text(&damped, &spec, "four_damped3.bsc")
    };
    let d1 = {
        let spec: bs_verify::Spec = serde_json::from_str(r#"{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":5,"grid":200,"periods":1,"stop":0.004,"maxStep":5e-7}]}"#).unwrap();
        bs_verify::verify_text(&damped, &spec, "four_damped1.bsc")
    };
    for (r, what) in [(&d3, "periods 3"), (&d1, "periods 1")] {
        assert!(r.pass, "{what} fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    }
    let h1 = |r: &bs_verify::CircuitResult| r.analyses[0].signals.iter().find(|s| s.name == "H1").expect("the H1 row").ours_at;
    let (p3, p1) = (h1(&d3), h1(&d1));
    assert!((p3 - p1).abs() / p1.abs() > 1e-3, "H1 does not change with the window (3 periods {p3}, 1 period {p1}), so the periods-3 pass proves nothing");
}

/// V34 N4: a harmonic below the 1e-6 V floor compares its magnitude absolutely and its phase not at all (the row's
/// `secondary` stays 0 and its detail says why). A clean 1 kHz sine straight across a 1 k resistor leaves H2..H3 at the
/// transient's numerical residue (H2 about 1.5e-16 V in the engine).
#[test]
fn four_phase_below_the_floor_is_not_compared() {
    bs_ngspice::require_ngspice!();
    let text = r#"{"bsc":1,"name":"sine","parts":[
        {"id":"GND1","type":"gnd","pins":[[0,0]]},
        {"id":"V1","type":"vsin","pins":[[8,0],[0,0]],"p":{"amp":1,"freq":1000,"offset":0}},
        {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000,"tol":0}},
        {"id":"GND2","type":"gnd","pins":[[8,4]]}],
        "wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
    let spec: bs_verify::Spec = serde_json::from_str(r#"{"analyses":[{"type":"four","freq":1000,"output":"V(OUT)","harmonics":3,"grid":200,"periods":1,"stop":0.004,"maxStep":5e-7}]}"#).expect("the four sidecar parses");
    let r = bs_verify::verify_text(text, &spec, "four_sine.bsc");
    assert!(r.pass, "the clean sine fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let a = &r.analyses[0];
    for n in ["H2", "H3"] {
        let sg = a.signals.iter().find(|s| s.name == n).unwrap_or_else(|| panic!("no {n} row: {}", bs_verify::text_table(&[r.clone()], false)));
        assert!(sg.ours_at.abs() < 1e-6 && sg.ref_at.abs() < 1e-6, "{n}: ours {} ngspice {}", sg.ours_at, sg.ref_at);
        assert!(sg.detail.contains("phase not compared"), "{n}: {}", sg.detail);
        assert_eq!(sg.secondary, 0.0, "{n} compares no phase below the floor: {}", sg.detail);
    }
}

/// V34 F5/F6 (W118): a `.tf` from a current source is a transimpedance, so its gain row carries the unit `V/A` (it was
/// hard-coded `V/V`), and the current-source transfer itself is compared with ngspice's `.tf` (I1 into 1 k: gain 1000,
/// input impedance 1000 ohm, output impedance 1000 ohm on both sides).
#[test]
fn tf_of_a_current_source_has_the_transimpedance_unit() {
    bs_ngspice::require_ngspice!();
    let text = r#"{"bsc":1,"name":"tf current source","parts":[
        {"id":"GND1","type":"gnd","pins":[[0,0]]},
        {"id":"I1","type":"idc","pins":[[8,0],[0,0]],"p":{"i":0.001}},
        {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000,"tol":0}},
        {"id":"GND2","type":"gnd","pins":[[8,4]]}],
        "wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
    let spec: bs_verify::Spec = serde_json::from_str(r#"{"analyses":[{"type":"tf","source":"I1","output":"V(OUT)"}]}"#).expect("the tf sidecar parses");
    let r = bs_verify::verify_text(text, &spec, "tf_current.bsc");
    assert!(r.pass, "the current-source .tf fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let gain = &r.analyses[0].signals[0];
    assert_eq!(gain.name, "gain");
    assert_eq!(gain.unit, "V/A", "V(OUT)/I(I1) is a transimpedance, not a voltage gain");
    assert!((gain.ours_at - 1000.0).abs() < 1e-6 && (gain.ref_at - 1000.0).abs() < 1e-6, "ours {} ngspice {}", gain.ours_at, gain.ref_at);
}
