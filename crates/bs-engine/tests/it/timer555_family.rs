//! 0.8.1: the `family` key of the 555 (bipolar NE555, cmos TLC555 / LMC555) and `tdelay`, the propagation delay from a comparator
//! trip to the start of the output and discharge edge (`tpd` is the edge time). Both were documented or missing before.
use crate::common;
use bs_engine::analysis;
use common::*;

fn astable(extra: &str, c: f64) -> bs_engine::Circuit {
    net(&[
        ("VCC", "vdc", &["vcc", "0"], r#"{"v":5}"#),
        ("RA", "res", &["vcc", "dis"], r#"{"r":10000}"#),
        ("RB", "res", &["dis", "thr"], r#"{"r":10000}"#),
        ("C1", "cap", &["thr", "0"], &format!(r#"{{"c":{c}}}"#)),
        ("CC", "cap", &["ctrl", "0"], r#"{"c":1e-8}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1e6}"#),
        ("U1", "timer555", &["0", "thr", "out", "vcc", "ctrl", "thr", "dis", "vcc"], extra),
    ])
}

fn period(c: &bs_engine::Circuit, stop: f64) -> (f64, f64) {
    let w = analysis::tran(c, stop, stop / 4000.0).unwrap();
    let ups = rising_crossings(&w, "V(out)", 2.5);
    assert!(ups.len() >= 4, "{ups:?}");
    let per = (ups[ups.len() - 1] - ups[1]) / (ups.len() - 2) as f64;
    let hi = wave(&w, "V(out)").iter().cloned().fold(0.0, f64::max);
    (per, hi)
}

#[test]
fn cmos_family_has_a_rail_to_rail_output_and_low_supply_current() {
    let (_, hi_b) = period(&astable("{}", 1e-9), 3e-4);
    let (_, hi_c) = period(&astable(r#"{"family":"cmos"}"#, 1e-9), 3e-4);
    // NE555: 1.7 V below the supply; TLC555 / LMC555: the rail
    assert!((hi_b - 3.3).abs() < 0.1, "bipolar high {hi_b}");
    assert!(hi_c > 4.95, "cmos high {hi_c}");
    let op = analysis::op(&net(&[("VCC", "vdc", &["vcc", "0"], r#"{"v":5}"#), ("U1", "timer555", &["0", "vcc", "out", "vcc", "vcc", "0", "0", "vcc"], r#"{"family":"cmos"}"#)])).unwrap();
    let icc = -op.pin_i[op.part_ids.iter().position(|p| p == "VCC").unwrap()][0];
    assert!(icc < 0.5e-3 && icc > 50e-6, "cmos supply current {icc}");
}

#[test]
fn tdelay_adds_to_each_half_period() {
    let (p0, _) = period(&astable("{}", 1e-9), 3e-4);
    let (p1, _) = period(&astable(r#"{"tdelay":1e-6}"#, 1e-9), 3e-4);
    // two edges per period, each started 1 us late, and the capacitor overshoots the trip level meanwhile (RA = RB = 10 k, 1 nF:
    // about 0.5 V/us at the thresholds, which the next phase has to take back): 2 us plus the overshoot, 3.1 us in this circuit
    let d = p1 - p0;
    assert!(d > 2.0e-6 && d < 4.0e-6, "period {p0} -> {p1}: +{d}");
}
