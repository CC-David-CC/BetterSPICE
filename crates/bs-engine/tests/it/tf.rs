//! P2: `.tf` (DC transfer function). The small-signal gain from an input source to an output node, the input
//! resistance at that source and the output resistance at the output node, all from the operating point's
//! linearised conductance matrix G (one LU factor, a unit drive at the source and a 1 A probe at the output).
//!
//! Reference values: `notes/baseline-P2/ngspice/tf-*.json` and `notes/baseline-P2/circuits/tf-*.cir` (ngspice-47
//! through the vendored DLL, W43). The hand formulas on the decks are repeated in the comments below.
use crate::common;
use bs_engine::analysis::SimOptions;
use common::*;

fn tf(c: &bs_engine::Circuit, out: &str, src: &str) -> bs_engine::tf::TfResult {
    bs_engine::tf::tf(c, out, src, &SimOptions::default()).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn message(d: &[bs_engine::Diag]) -> String {
    d.iter().map(|x| format!("{} {}", x.message, x.fix)).collect::<Vec<_>>().join(" | ")
}

/// Vin 10 V, R1 1 k from IN to OUT, R2 2 k OUT to ground.
///   gain = R2/(R1+R2) = 2/3, Rin = R1+R2 = 3000, Rout = R1||R2 = 666.6667, V(OUT) at the point = 10 * 2/3.
/// ngspice-47: 0.6666666666666666, 666.6666666666666, 2999.9999999999995 ohm.
#[test]
fn a_resistive_divider_matches_the_hand_values_and_ngspice() {
    let c = net(&[("V1", "vdc", &["IN", "0"], r#"{"v":10}"#), ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#), ("R2", "res", &["OUT", "0"], r#"{"r":2000,"tol":0}"#)]);
    let r = tf(&c, "OUT", "V1");
    assert_eq!((r.output.as_str(), r.source.as_str()), ("V(OUT)", "V1"));
    assert_eq!(r.transfer, "V(OUT)/V(V1)");
    assert!(close_rel(r.gain, 2.0 / 3.0, 1e-12), "gain {}", r.gain);
    assert!(close_rel(r.input_impedance, 3000.0, 1e-12), "Rin {}", r.input_impedance);
    assert!(close_rel(r.output_impedance, 2000.0 / 3.0, 1e-12), "Rout {}", r.output_impedance);
    assert!(close_rel(r.v_out, 10.0 * 2.0 / 3.0, 1e-12), "V(OUT) {}", r.v_out);
    // the same three numbers ngspice-47 printed for this deck
    assert!(close_rel(r.gain, 0.6666666666666666, 1e-12), "{}", r.gain);
    assert!(close_rel(r.input_impedance, 2999.9999999999995, 1e-12), "{}", r.input_impedance);
    assert!(close_rel(r.output_impedance, 666.6666666666666, 1e-12), "{}", r.output_impedance);
}

/// The inverting op-amp stage of `notes/baseline-P2/circuits/tf-inverting-opamp.cir`: Rin 1 k, Rf 10 k, a VCVS of
/// gain -A (A = 1e5) as the ideal op-amp and Ro 50 ohm in series with its output.
///
/// The deck's comment gives gain = -k/(1+(1+k)/A), Rin = Rin/(1+gain/A), Rout = Ro/(1+A*beta) with k = 10 and
/// beta = 1/11. Those are the Rf/Ro-less textbook forms: they ignore Ro in gain and Rin and Rf across the output in
/// Rout, and are 5e-7 relative off. The exact solution of the network the deck describes (rational arithmetic on the
/// same MNA, `tmp/W49-p2-tf/exact.py`) is
///   gain = -19999999/2000221   = -9.998894622144253
///   Rin  = 100011050/100001    = 1000.1004989950101 ohm
///   Rout = 11000/2000221       = 0.005499392317148955 ohm
/// which is what ngspice-47 reports to its own round-off (5e-7 from the textbook forms, not ill-conditioning).
#[test]
fn an_inverting_op_amp_stage_matches_the_exact_hand_values() {
    let c = net(&[
        ("Vin", "vdc", &["in", "0"], r#"{"v":0.1}"#),
        ("Rin", "res", &["in", "inv"], r#"{"r":1000,"tol":0}"#),
        ("Rf", "res", &["inv", "out"], r#"{"r":10000,"tol":0}"#),
        ("E1", "vcvs", &["e", "0", "inv", "0"], r#"{"gain":-1e5}"#),
        ("Ro", "res", &["e", "out"], r#"{"r":50,"tol":0}"#),
    ]);
    let r = tf(&c, "out", "Vin");
    let (gain, rin, rout) = (-19_999_999.0 / 2_000_221.0, 100_011_050.0 / 100_001.0, 11_000.0 / 2_000_221.0);
    assert!(close_rel(r.gain, gain, 1e-9), "gain {} against the exact value {gain}", r.gain);
    assert!(close_rel(r.input_impedance, rin, 1e-9), "Rin {} against the exact value {rin}", r.input_impedance);
    assert!(close_rel(r.output_impedance, rout, 1e-9), "Rout {} against the exact value {rout}", r.output_impedance);
    assert!(close_rel(r.v_out, 0.1 * gain, 1e-9), "V(out) {} against 0.1 * gain", r.v_out);
    // ngspice-47 through the vendored DLL, notes/baseline-P2/ngspice/tf-inverting-opamp.json (the plan's 1e-6 bound
    // for engine-vs-ngspice; the two are the same exact solve, within 2e-13 here)
    assert!(close_rel(r.gain, -9.998894622144253, 1e-6), "{}", r.gain);
    assert!(close_rel(r.input_impedance, 1000.10049899501, 1e-6), "{}", r.input_impedance);
    assert!(close_rel(r.output_impedance, 0.005499392317148022, 1e-6), "{}", r.output_impedance);
}

/// A current-source drive: 1 mA into 2 k. The transfer is the transimpedance V(OUT)/I(I1) = 2000 V/A, the input
/// resistance is the resistance the source sees (2000 ohm) and the output resistance at OUT (the source killed) is
/// the same 2 k. ngspice's own `.tf` names these three numbers the same way (`input_impedance`, `output_impedance`).
#[test]
fn a_current_source_drive_gives_the_transimpedance_and_the_resistance_it_sees() {
    let c = net(&[("I1", "idc", &["OUT", "0"], r#"{"i":0.001}"#), ("R1", "res", &["OUT", "0"], r#"{"r":2000,"tol":0}"#)]);
    let r = tf(&c, "OUT", "I1");
    assert_eq!(r.transfer, "V(OUT)/I(I1)");
    assert!(close_rel(r.gain, 2000.0, 1e-12), "gain {}", r.gain);
    assert!(close_rel(r.input_impedance, 2000.0, 1e-12), "Rin {}", r.input_impedance);
    assert!(close_rel(r.output_impedance, 2000.0, 1e-12), "Rout {}", r.output_impedance);
    assert!(close_rel(r.v_out, 2.0, 1e-12), "V(OUT) {}", r.v_out);
}

/// A difference output `V(OUT,REF)`: Vin 10 V, R1 1 k IN→OUT, R2 2 k OUT→REF, R3 3 k REF→ground. Hand values:
///   V(REF) = 3/5 V(OUT), so V(OUT) = 25/3 V, V(OUT,REF) = 10/3 V; gain 1/3,
///   Rin = 10 V / ((10 - 25/3) V / 1 k) = 6000 ohm, Rout = 4000/3 ohm (1 A in at OUT, out at REF, Vin shorted).
#[test]
fn a_difference_output_is_measured_between_the_two_nets() {
    let c = net(&[
        ("V1", "vdc", &["IN", "0"], r#"{"v":10}"#),
        ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#),
        ("R2", "res", &["OUT", "REF"], r#"{"r":2000,"tol":0}"#),
        ("R3", "res", &["REF", "0"], r#"{"r":3000,"tol":0}"#),
    ]);
    let r = tf(&c, "V(OUT,REF)", "V1");
    assert_eq!(r.output, "V(OUT,REF)");
    assert_eq!(r.transfer, "V(OUT,REF)/V(V1)");
    assert!(close_rel(r.gain, 1.0 / 3.0, 1e-12), "gain {}", r.gain);
    assert!(close_rel(r.input_impedance, 6000.0, 1e-12), "Rin {}", r.input_impedance);
    assert!(close_rel(r.output_impedance, 4000.0 / 3.0, 1e-12), "Rout {}", r.output_impedance);
    assert!(close_rel(r.v_out, 10.0 / 3.0, 1e-12), "V(OUT,REF) {}", r.v_out);
}

/// Every way the analysis can be given a bad output or source is one E_PARAM naming what to do.
#[test]
fn bad_outputs_and_sources_are_named() {
    let c = net(&[("V1", "vdc", &["IN", "0"], r#"{"v":1}"#), ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#), ("R2", "res", &["OUT", "0"], r#"{"r":1000,"tol":0}"#)]);
    let e = message(&bs_engine::tf::tf(&c, "NOPE", "V1", &SimOptions::default()).unwrap_err());
    assert!(e.contains("There is no net NOPE in the circuit for the transfer-function output."), "{e}");
    let e = message(&bs_engine::tf::tf(&c, "OUT", "R1", &SimOptions::default()).unwrap_err());
    assert!(e.contains("is a res, not an independent source"), "{e}");
    let e = message(&bs_engine::tf::tf(&c, "0", "V1", &SimOptions::default()).unwrap_err());
    assert!(e.contains("is the reference node itself"), "{e}");
    let e = message(&bs_engine::tf::tf(&c, "", "V1", &SimOptions::default()).unwrap_err());
    assert!(e.contains("No transfer-function output net is chosen."), "{e}");
    let e = message(&bs_engine::tf::tf(&c, "OUT", "NOPE", &SimOptions::default()).unwrap_err());
    assert!(e.contains("is not in the circuit") && e.contains("V1"), "{e}");
    // a bypassed source is not in the simulated circuit, and says so (the pz pattern)
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[10,0],[10,6]],"p":{"v":1},"bypass":"open"},
        {"id":"V2","type":"vdc","pins":[[0,0],[0,6]],"p":{"v":1}},
        {"id":"R1","type":"res","pins":[[0,0],[0,6]],"p":{"r":1000}},
        {"id":"GND","type":"gnd","pins":[[0,6]]}]}"#;
    let c = bs_engine::load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    let e = message(&bs_engine::tf::tf(&c, "OUT", "V1", &SimOptions::default()).unwrap_err());
    assert!(e.contains("V1 is bypassed (open)"), "{e}");
}
