//! Agent FX3, 20 November (findings of the device review OR1): device derivatives and charges checked against an
//! independent reference, the device's own DC curve.
//!
//! - OR1-1: the BJT's Kull quasi-saturation charges were set only for a positive epi-layer voltage and jumped by
//!   qco (K - 1) whenever the collector current reversed in saturation, so the transient current spiked to +-0.12 A
//!   from step to step around every zero crossing (ngspice, which has the same step, stops with "timestep too small").
mod common;
use bs_engine::analysis::tran;
use common::*;

/// The reviewer's circuit: an NPN with RCO, base held at 0.85 V (B-C forward-biased whenever the collector is
/// below about 0.5 V), collector driven by a 0.3 V 10 kHz sine, so the collector current reverses twice a period.
#[test]
fn quasi_saturation_collector_current_is_smooth_through_its_zero_crossings() {
    let c = net(&[
        ("Q1", "npn", &["c", "b", "0"], r#"{"is":1e-15,"bf":200,"vaf":80,"rco":20,"qco":1e-10,"vo":5,"gamma":1e-11,"rc":1}"#),
        ("VB", "vdc", &["b", "0"], r#"{"v":0.85}"#),
        ("VC", "vsin", &["c", "0"], r#"{"amp":0.3,"freq":10000,"offset":0.0}"#),
    ]);
    let w = tran(&c, 2e-4, 1e-7).unwrap();
    let ic = wave(&w, "I(Q1.c)");
    let ib = wave(&w, "I(Q1.b)");
    let mut worst: f64 = 0.0;
    let mut worst_b: f64 = 0.0;
    let mut sign_changes = 0;
    for i in 1..ic.len() {
        worst = worst.max((ic[i] - ic[i - 1]).abs());
        worst_b = worst_b.max((ib[i] - ib[i - 1]).abs());
        if ic[i].signum() != ic[i - 1].signum() {
            sign_changes += 1;
        }
    }
    eprintln!("Ic sign changes {sign_changes}, largest step-to-step change of Ic {worst:e} A, of Ib {worst_b:e} A");
    // the collector current really does reverse (4 times in 2 periods, and no more: no step-to-step ringing)
    assert!((4..=6).contains(&sign_changes), "Ic changes sign {sign_changes} times");
    // the sine moves the collector by at most 1.9 mV per 0.1 us step: a few mA of Ic; before the fix 0.24 A
    assert!(worst < 5e-3, "largest step-to-step change of Ic {worst:e} A");
    assert!(worst_b < 5e-3, "largest step-to-step change of Ib {worst_b:e} A");
}
