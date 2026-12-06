//! `cap` with `esl` and `ind` with `cp` / `rp`: the real-component parasitics the live-view equivalents of vendor
//! capacitors, inductors and ferrite beads use (crates/bs-models/src/equiv.rs). Impedance from the AC analysis
//! against the closed-form network.
use crate::common;
use bs_engine::*;
use common::*;

type C = (f64, f64);

fn phasor(s: &types::AcSeries, k: usize) -> C {
    let m = 10f64.powf(s.mag_db[k] / 20.0);
    let p = s.phase_deg[k].to_radians();
    (m * p.cos(), m * p.sin())
}
fn div(a: C, b: C) -> C {
    let d = b.0 * b.0 + b.1 * b.1;
    ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
}
fn par(a: C, b: C) -> C {
    div((a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0), (a.0 + b.0, a.1 + b.1))
}

/// Z = V(IN) of the DUT between IN and ground, driven by a 1 A AC current source, at every AC frequency.
fn impedance(dut: (&str, &str, &str)) -> (Vec<f64>, Vec<C>) {
    // 1e12 ohm in parallel gives the current source its DC path (a capacitor alone has none)
    let c = net(&[("I1", "idc", &["in", "0"], r#"{"i":0}"#), ("RB", "res", &["in", "0"], r#"{"r":1e12}"#), (dut.0, dut.1, &["in", "0"], dut.2)]);
    let r = analysis::ac(&c, "I1", 100.0, 3e9, 10).unwrap();
    let v = r.series.iter().find(|s| s.name.eq_ignore_ascii_case("V(IN)")).expect("no V(IN)");
    let z = (0..r.f.len()).map(|k| phasor(v, k)).collect();
    (r.f, z)
}

fn close(a: C, b: C, tol: f64, what: &str) {
    let e = ((a.0 - b.0).hypot(a.1 - b.1)) / b.0.hypot(b.1);
    assert!(e < tol, "{what}: {a:?} vs {b:?} (relative error {e})");
}

#[test]
fn capacitor_with_esr_and_esl_is_a_series_rlc() {
    let (c, esr, esl) = (1e-6, 0.02, 2e-9);
    let (f, z) = impedance(("C1", "cap", r#"{"c":1e-6,"esr":0.02,"esl":2e-9}"#));
    for (k, &fk) in f.iter().enumerate() {
        let w = 2.0 * std::f64::consts::PI * fk;
        close(z[k], (esr, w * esl - 1.0 / (w * c)), 2e-3, &format!("{fk} Hz"));
    }
    // the self-resonance is where the reactance changes sign: 1 / (2 pi sqrt(L C)) = 3.56 MHz
    let srf = 1.0 / (2.0 * std::f64::consts::PI * (esl * c).sqrt());
    let k = (0..f.len()).find(|&k| z[k].1 > 0.0).unwrap();
    assert!((f[k] / srf - 1.0).abs() < 0.3, "crosses at {} Hz, expected {srf}", f[k]);
}

#[test]
fn inductor_with_cp_and_rp_is_a_parallel_resonator() {
    let (l, dcr, cp, rp) = (1e-6, 0.1, 2e-12, 1000.0);
    let (f, z) = impedance(("L1", "ind", r#"{"l":1e-6,"dcr":0.1,"cp":2e-12,"rp":1000}"#));
    for (k, &fk) in f.iter().enumerate() {
        let w = 2.0 * std::f64::consts::PI * fk;
        let branch = par((dcr, w * l), (0.0, -1.0 / (w * cp)));
        close(z[k], par(branch, (rp, 0.0)), 2e-3, &format!("{fk} Hz"));
    }
    // parts without the new keys behave as before
    let (_, z0) = impedance(("L2", "ind", r#"{"l":1e-6,"dcr":0.1}"#));
    let w = 2.0 * std::f64::consts::PI * 100.0;
    close(z0[0], (0.1, w * 1e-6), 1e-6, "plain inductor");
}

#[test]
fn capacitor_esl_runs_in_a_transient_and_an_operating_point() {
    // a step into R + (C with ESR and ESL): settles to the source voltage
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":1}"#),
        ("R1", "res", &["in", "a"], r#"{"r":100}"#),
        ("C1", "cap", &["a", "0"], r#"{"c":1e-9,"esr":1,"esl":1e-8}"#),
    ]);
    let w = analysis::tran(&c, 2e-6, 1e-9).unwrap();
    let a = w.series.iter().find(|s| s.name.eq_ignore_ascii_case("V(A)")).unwrap();
    assert!((a.values.last().unwrap() - 1.0).abs() < 1e-3, "settled at {}", a.values.last().unwrap());
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - 1.0).abs() < 1e-6);
}
