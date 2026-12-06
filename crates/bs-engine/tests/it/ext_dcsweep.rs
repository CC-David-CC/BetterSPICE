//! DC sweep robustness and speed (QA round 2): continuation between points, oscillators with no
//! stable DC state, and refusals that say their real reason.
use crate::common;
use bs_engine::*;
use common::*;

fn example(rel: &str) -> Circuit {
    load_path(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples").join(rel)).unwrap_or_else(|d| panic!("{rel}: {d:#?}"))
}

#[test]
fn cmos_transmission_gate_examples_sweep_the_ui_default_range() {
    // the UI default (first source, 0 to 12 V in 10 mV): used to stop with E_SINGULAR at the current of
    // VS (7.57 V and 6.95 V) when the dense LU called a well-posed pivot round-off
    for (f, src) in [("logic-families/cmos-transmission-gate.bsc", "VIN"), ("logic-families/cmos-d-latch-transmission-gates.bsc", "VD"), ("logic-families/cmos-xor-transmission-gates.bsc", "VA")] {
        let c = example(f);
        let w = analysis::dc_sweep(&c, src, 0.0, 12.0, 0.01).unwrap_or_else(|d| panic!("{f}: {}", d[0].message));
        assert_eq!(w.t.len(), 1201, "{f}");
        assert!(w.series.iter().all(|s| s.values.iter().all(|v| v.is_finite())), "{f}");
    }
}

#[test]
fn pi_controller_open_loop_at_dc_sweeps_the_ui_default_range() {
    // op-amp output saturated at -15 V with no DC feedback (RF + CF): the sparse LU's static pivot
    // order stopped the sweep with E_NEWTON at V1 = 1.27 V; a failed DC solve of a small circuit now
    // retries with the dense LU
    let c = example("op-amp-circuits/pi-controller-opamp.bsc");
    let w = analysis::dc_sweep(&c, "V1", 0.0, 12.0, 0.01).unwrap_or_else(|d| panic!("{}", d[0].message));
    assert_eq!(w.t.len(), 1201);
    let out = &w.get("V(OUT)").unwrap().values;
    assert!(out.iter().all(|v| v.is_finite() && v.abs() < 16.0), "{:?}", &out[120..130]);
}

#[test]
fn oscillator_dc_sweep_stops_cycling_and_warns() {
    // integrator + comparator + reset switch: a relaxation oscillator with no stable DC state. Each point
    // used to run 20 settle rounds of the full gmin / source / pseudo-transient ladder (110 000 Newton
    // iterations, about 0.13 s per point, 160 s for the UI default sweep)
    let c = example("op-amp-circuits/voltage-to-frequency-integrator.bsc");
    let t0 = std::time::Instant::now();
    let w = analysis::dc_sweep(&c, "VIN", 0.0, 5.0, 0.25).unwrap_or_else(|d| panic!("{}", d[0].message));
    let el = t0.elapsed().as_secs_f64();
    assert_eq!(w.t.len(), 21);
    let d = w.diags.iter().find(|d| d.code == "W_DC_CYCLE").expect("W_DC_CYCLE");
    assert!(d.message.contains("no stable DC state") && !d.parts.is_empty(), "{}", d.message);
    // debug build budget (release: ~0.3 s for these 21 points; it was 1.8 s)
    assert!(el < 300.0, "{el} s");
    let mut e = engine::Engine::new(&c).unwrap();
    e.op().unwrap();
    e.devs[c.part_index("VIN").unwrap()].set_dc(2.0);
    let i0 = e.total_iters;
    e.op_from(true).unwrap();
    assert!(e.total_iters - i0 < 40_000, "{} Newton iterations for one point", e.total_iters - i0);
}

#[test]
fn dc_sweep_walks_to_a_hard_point_from_a_solved_one() {
    // diode string from an ideal source: a cold solve at 40 V is hard, the walk from the previous
    // point (and from 0 V for the first point) gets there
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":1}"#),
        ("D1", "diode", &["a", "b"], r#"{"is":1e-12,"n":1}"#),
        ("D2", "diode", &["b", "c"], r#"{"is":1e-12,"n":1}"#),
        ("R1", "res", &["c", "0"], r#"{"r":0.01}"#),
    ]);
    let w = analysis::dc_sweep(&c, "V1", 40.0, 0.0, -2.0).unwrap_or_else(|d| panic!("{}", d[0].message));
    assert_eq!(w.t.len(), 21);
    let i = &w.get("I(R1)").unwrap().values;
    assert!(i[0] > 1000.0 && i.iter().all(|x| x.is_finite()), "{:?}", &i[..3]);
}

/// Post-breakpoint step collapse (F7 / F13 family): phase-shift-full-bridge at reltol 1e-6 stopped with
/// E_TIMESTEP (339 / 439 / 860 us) when Newton fell into a 2-cycle between bridge-diode linearisations at
/// the 1e-17 s steps after a gate-edge breakpoint; damped late Newton updates finish it (ngspice-47
/// itself stops at 20 ns on this deck). ~1 min in a debug build: runs with `cargo test --release`.
#[test]
#[cfg_attr(debug_assertions, ignore)]
fn phase_shift_full_bridge_completes_at_reltol_1e_6() {
    let c = example("switching-converters/phase-shift-full-bridge.bsc");
    let o = analysis::SimOptions { reltol: 1e-6, ..Default::default() };
    let w = analysis::tran_with(&c, 1.2e-3, 1e-7, &o).unwrap_or_else(|d| panic!("{}", d[0].message));
    assert!(*w.t.last().unwrap() >= 1.2e-3 * (1.0 - 1e-9));
}

#[test]
fn dc_sweep_refusals_name_the_real_reason() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":1}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let msg = |a: f64, b: f64, s: f64| analysis::dc_sweep(&c, "V1", a, b, s).unwrap_err()[0].message.clone();
    let m = msg(0.0, 5.0, 1e-9);
    assert!(m.contains("5.000e9 points") && m.contains("limit"), "{m}");
    let fix = analysis::dc_sweep(&c, "V1", 0.0, 5.0, 1e-9).unwrap_err()[0].fix.clone();
    assert!(fix.contains("step of at least"), "{fix}");
    assert!(msg(0.0, 5.0, 0.0).contains("step is 0"));
    assert!(msg(0.0, 5.0, -1.0).contains("points away"));
    assert!(msg(0.0, f64::NAN, 1.0).contains("finite"));
    assert!(analysis::dc_sweep(&c, "V9", 0.0, 1.0, 0.1).unwrap_err()[0].message.contains("V9"));
}
