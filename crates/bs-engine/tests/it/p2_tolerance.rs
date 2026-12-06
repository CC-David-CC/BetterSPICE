//! P2 (0.7.0): Tolerance analysis over every part kind with a stated accuracy (tolerance.rs EXTRA_TOLS).
use crate::common;
use bs_engine::measure::MeasureDef;
use bs_engine::tolerance::{self, Dist, Mode, Rng, Spec, TolPart};
use common::*;

fn def(sig: &str) -> MeasureDef {
    MeasureDef { name: sig.into(), kind: "value".into(), signal: sig.into(), ..Default::default() }
}
fn mc(c: &bs_engine::Circuit, sig: &str, n: usize, seed: u64) -> tolerance::MeasureStats {
    let spec = Spec { n, seed, mode: Mode::Mc, ..Default::default() };
    let r = tolerance::run(c, &spec, &[def(sig)]).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(r.failed_runs, 0);
    r.stats[0].clone()
}

/// The first release's plan_mc, copied: one stream, nominal * (1 + tol * delta).
fn plan_mc_v1(parts: &[TolPart], n: usize, seed: u64) -> Vec<Vec<f64>> {
    let mut rng = Rng::new(seed);
    (0..n).map(|_| parts.iter().map(|p| p.nominal * (1.0 + p.tol * rng.delta(p.dist))).collect()).collect()
}

const DIV: &[(&str, &str, &[&str], &str)] = &[
    ("V1", "vdc", &["in", "0"], r#"{"v":10}"#),
    ("R1", "res", &["in", "out"], r#"{"r":10000,"tol":1}"#),
    ("R2", "res", &["out", "0"], r#"{"r":10000,"tol":1}"#),
];

#[test]
fn old_kinds_draw_the_same_numbers() {
    let c = net(DIV);
    let parts = tolerance::tol_parts(&c);
    assert_eq!(parts.len(), 2);
    assert!(parts.iter().all(|p| !p.fresh && !p.abs));
    assert_eq!(tolerance::plan_mc(&parts, 50, 7), plan_mc_v1(&parts, 50, 7));
    // frozen numbers (the first release's stream): seed 1, first run
    let first = &tolerance::plan_mc(&parts, 1, 1)[0];
    let r = plan_mc_v1(&parts, 1, 1);
    assert_eq!(first, &r[0]);
}

#[test]
fn adding_a_new_kind_does_not_move_old_draws() {
    let old = net(DIV);
    let mut p: Vec<(&str, &str, &[&str], &str)> = DIV.to_vec();
    p.insert(1, ("U1", "opamp", &["out", "o2", "o2"], r#"{"vos":0,"vos_max":0.002}"#));
    let new = net(&p);
    let po = tolerance::tol_parts(&old);
    let pn = tolerance::tol_parts(&new);
    assert_eq!(pn.len(), 3);
    assert!(pn.iter().any(|x| x.id == "U1" && x.key == "vos" && x.abs && x.fresh && (x.tol - 0.002).abs() < 1e-15));
    let a = tolerance::plan_mc(&po, 40, 3);
    let b = tolerance::plan_mc(&pn, 40, 3);
    // the new part draws from its own stream: R1 and R2 keep every draw
    for k in 0..40 {
        assert_eq!(a[k][0], b[k][0]);
        assert_eq!(a[k][1], b[k][1]);
    }
}

#[test]
fn divider_sigma_matches_the_closed_form() {
    let c = net(DIV);
    let s = mc(&c, "V(out)", 4000, 11);
    // V = Vin R2 / (R1 + R2): dV/dR1 = -Vin/(4R), dV/dR2 = +Vin/(4R)
    let sr = 10000.0 * 0.01 * tolerance::sigma_of(Dist::Gauss);
    let want = 10.0 / (4.0 * 10000.0) * sr * 2f64.sqrt();
    assert!((s.sigma / want - 1.0).abs() < 0.04, "sigma {} want {want}", s.sigma);
    assert!((s.mean - 5.0).abs() < 4.0 * want / 4000f64.sqrt() + 1e-9, "mean {}", s.mean);
}

#[test]
fn opamp_offset_spread() {
    // unity-gain follower of a 0 V input: output = vos (plus the tiny finite-gain error)
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":1}"#),
        ("U1", "opamp", &["in", "out", "out", "vp", "vn"], r#"{"vos":0,"vos_max":0.003,"gain":1e7}"#),
        ("VP", "vdc", &["vp", "0"], r#"{"v":5}"#),
        ("VN", "vdc", &["vn", "0"], r#"{"v":-5}"#),
    ]);
    let s = mc(&c, "V(out)", 3000, 5);
    let want = 0.003 * tolerance::sigma_of(Dist::Gauss);
    assert!((s.sigma / want - 1.0).abs() < 0.05, "{} vs {want}", s.sigma);
    assert!((s.mean - 1.0).abs() < 5e-4);
    assert!(s.max - 1.0 <= 0.003 + 1e-5 && 1.0 - s.min <= 0.003 + 1e-5, "limited to the +-3 sigma = vos_max");
}

#[test]
fn uniform_and_worst_case_for_new_kinds() {
    // a regulator output with 2 % uniform accuracy
    let c = net(&[("U1", "reg", &["in", "out", "0"], r#"{"vset":3.3,"tol":2,"tolDist":"uniform"}"#), ("V1", "vdc", &["in", "0"], r#"{"v":9}"#), ("RL", "res", &["out", "0"], r#"{"r":1000,"tol":0}"#)]);
    let parts = tolerance::tol_parts(&c);
    assert_eq!(parts.iter().filter(|p| p.fresh).count(), 1);
    let s = mc(&c, "V(out)", 3000, 2);
    let want = 3.3 * 0.02 * tolerance::sigma_of(Dist::Uniform);
    assert!((s.sigma / want - 1.0).abs() < 0.05, "{} vs {want}", s.sigma);
    let spec = Spec { mode: Mode::Worst, ..Default::default() };
    let r = tolerance::run(&c, &spec, &[def("V(out)")]).unwrap();
    assert!((r.stats[0].max - 3.3 * 1.02).abs() < 5e-3 && (r.stats[0].min - 3.3 * 0.98).abs() < 5e-3, "{:?}", r.stats[0]);
}

#[test]
fn every_extra_kind_is_listed_and_documented() {
    for e in tolerance::EXTRA_TOLS {
        assert!(!e.kinds.is_empty() && !e.what.is_empty());
        assert!(e.tol_key.chars().all(|c| c.is_ascii_lowercase() || c == '_' || c == '0'), "{}", e.tol_key);
    }
}

#[test]
fn led_forward_voltage_spread() {
    let mk = |dev: &str| net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("D1", "led", &["a", "0"], &format!(r#"{{"color":"red"{dev}}}"#))]);
    let v0 = v(&bs_engine::analysis::op(&mk("")).unwrap(), "a");
    let v1 = v(&bs_engine::analysis::op(&mk(r#","vf_dev":0.1"#)).unwrap(), "a");
    assert!((v1 - v0 - 0.1).abs() < 1e-4, "{v0} {v1}");
    // Tolerance: vf_tol 0.15 V (3 sigma) -> sigma of the forward voltage
    let c = mk(r#","vf_tol":0.15"#);
    let s = mc(&c, "V(a)", 2000, 9);
    let want = 0.15 * tolerance::sigma_of(Dist::Gauss);
    assert!((s.sigma / want - 1.0).abs() < 0.06, "{} vs {want}", s.sigma);
    assert!((s.mean - v0).abs() < 0.01);
}
