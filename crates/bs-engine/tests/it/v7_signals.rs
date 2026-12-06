//! Signal sources against their definitions (V7, 1.0.0: every signal type and variation checked against ngspice,
//! verification/gen/p1_signals.json). Each test failed before its fix.
use crate::common;
use bs_engine::*;
use common::*;

/// A DC sweep sets the swept source to the sweep value (ngspice `.dc`: the source's DC value is replaced). A sine with a
/// phase used to keep `amp sin(phase)` on top of the swept value: V1 (1 V amplitude, phase 30 deg) swept to 1 V gave
/// 1.5 V, I7 (1 mA, phase 45 deg) swept to 1 mA gave 1.707 V across 1 k (gen_sig_dc_sweeps against ngspice).
#[test]
fn a_dc_sweep_of_a_sine_with_a_phase_gives_the_sweep_value() {
    let c = net(&[
        ("V1", "vsin", &["a", "0"], r#"{"amp":1,"freq":1000,"offset":0.3,"phase":30}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("I7", "isin", &["b", "0"], r#"{"amp":1e-3,"freq":1000,"offset":1e-4,"phase":45}"#),
        ("R7", "res", &["b", "0"], r#"{"r":1000}"#),
        ("V3", "vsin", &["d", "0"], r#"{"amp":2,"freq":50,"offset":0.1,"phase":-90,"delay":1e-3,"theta":5}"#),
        ("R3", "res", &["d", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::dc_sweep(&c, "V1", -2.0, 2.0, 0.5).unwrap();
    for (k, &x) in w.t.iter().enumerate() {
        assert!((wave(&w, "V(a)")[k] - x).abs() < 1e-12, "V1 = {x}: V(a) = {}", wave(&w, "V(a)")[k]);
    }
    let w = analysis::dc_sweep(&c, "I7", -2e-3, 2e-3, 5e-4).unwrap();
    for (k, &x) in w.t.iter().enumerate() {
        assert!((wave(&w, "V(b)")[k] - 1000.0 * x).abs() < 1e-9, "I7 = {x}: V(b) = {}", wave(&w, "V(b)")[k]);
    }
    let w = analysis::dc_sweep(&c, "V3", 0.0, 3.0, 1.0).unwrap();
    for (k, &x) in w.t.iter().enumerate() {
        assert!((wave(&w, "V(d)")[k] - x).abs() < 1e-12, "V3 = {x}: V(d) = {}", wave(&w, "V(d)")[k]);
    }
    // the operating point (no sweep) is still the sine's value at t = 0: offset + amp sin(phase)
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - (0.3 + 0.5)).abs() < 1e-12, "{}", v(&op, "a"));
}

/// An SFFM or AM source is exported as a B source with its formula. The B source carried no AC drive (an AC analysis
/// swept from it gave nothing in ngspice), the voltage source had no `I(V1)` (the B source's branch is `I(BV1)`), and a
/// series `rs` (voltage) or parallel `rp` (current) was left out. Now the B source sits in series (voltage) or in
/// parallel (current) with the source's own 0 V / 0 A element, which carries `AC mag phase` and the branch current.
#[test]
fn an_sffm_or_am_source_exports_its_ac_drive_current_and_resistance() {
    let c = net(&[
        ("V1", "vsin", &["a", "0"], r#"{"wave":"sffm","offset":0.5,"amp":1,"freq":1e4,"mdi":2,"fs":1e3,"rs":50,"ac_mag":0.5,"ac_phase":20}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("I2", "isin", &["b", "0"], r#"{"wave":"am","amp":1e-3,"oc":1,"fm":400,"freq":8e3,"rp":2000}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let ac = export::to_spice_ac(&c, Some("V1"));
    let line = |s: &str, head: &str| s.lines().find(|l| l.starts_with(head)).map(str::to_string).unwrap_or_else(|| panic!("no {head} line in\n{s}"));
    assert!(line(&ac, "V1 ").contains("DC 0 AC 5e-1 2e1"), "{ac}");
    assert!(line(&ac, "RV1_RS ").contains("5e1"), "{ac}");
    assert!(line(&ac, "BV1 ").contains("V='5e-1+1e0*sin("), "{ac}");
    let ac = export::to_spice_ac(&c, Some("I2"));
    assert!(line(&ac, "I2 ").contains("DC 0 AC 1"), "{ac}");
    assert!(line(&ac, "RI2_RP ").contains("2e3"), "{ac}");
    // without the AC analysis: no AC on the 0 V element, the same formula
    let tr = export::to_spice(&c);
    assert!(!line(&tr, "V1 ").contains("AC"), "{tr}");
    assert!(line(&tr, "BI2 ").contains("I='u(time-0)*1e-3*"), "{tr}");
}

/// ngspice-47's B source knows the constants `pi` and `e` (checked on the dll: `B1 n 0 V=2*pi*e` gives 17.0794684); the
/// behavioural source refused them ("`(` expected"), so a vendor expression with `2*pi*f` did not load.
#[test]
fn a_behavioural_source_reads_pi_and_e() {
    let c = net(&[
        ("B1", "bsrc", &["a", "0"], r#"{"out":"v","expr":"2*pi*e"}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
        ("B2", "bsrc", &["b", "0"], r#"{"out":"v","expr":"PI + E^2 + exp(1)"}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - 2.0 * std::f64::consts::PI * std::f64::consts::E).abs() < 1e-12, "{}", v(&op, "a"));
    let want = std::f64::consts::PI + std::f64::consts::E * std::f64::consts::E + std::f64::consts::E;
    assert!((v(&op, "b") - want).abs() < 1e-12, "{} vs {want}", v(&op, "b"));
}
