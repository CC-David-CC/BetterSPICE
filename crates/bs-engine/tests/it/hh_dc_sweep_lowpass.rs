//! Hunt HH (0.7.0): a DC sweep point of a regulator is its operating point. The `reg` (ldo kind) and the `ldo` with
//! `psrr_db` feed input ripple through an input low-pass; a DC sweep solved each point with the low-pass still at the
//! previous point's input, psrr x the sweep step off (3 mV per 3 V step at 60 dB). In a DC solve the low-pass is in its
//! steady state, the input itself, so the ripple term is zero (as in the exported ngspice deck, where it is an RC).
use crate::common;
use bs_engine::analysis;
use common::*;

fn sweep_vs_op(parts: &[(&str, &str, &[&str], &str)], what: &str, tol: f64) {
    let c = net(parts);
    let o = analysis::SimOptions::for_circuit(&c);
    let w = analysis::dc_sweep_keep(&c, "V1", 6.0, 12.0, 3.0, &o, None).unwrap_or_else(|d| panic!("{d:#?}"));
    let out = wave(&w, "V(out)");
    for (k, vin) in [6.0, 9.0, 12.0].iter().enumerate() {
        let mut p: Vec<(&str, &str, &[&str], String)> = parts.iter().map(|(a, b, n, q)| (*a, *b, *n, q.to_string())).collect();
        p[0].3 = format!(r#"{{"v":{vin}}}"#);
        let q: Vec<(&str, &str, &[&str], &str)> = p.iter().map(|(a, b, n, s)| (*a, *b, *n, s.as_str())).collect();
        let op = analysis::op(&net(&q)).unwrap_or_else(|d| panic!("{d:#?}"));
        let want = v(&op, "out");
        assert!((out[k] - want).abs() < tol, "{what}: sweep {vin} V gives {} V, the operating point {want} V", out[k]);
    }
}

#[test]
fn a_dc_sweep_point_of_a_regulator_is_its_operating_point() {
    sweep_vs_op(
        &[
            ("V1", "vdc", &["in", "0"], r#"{"v":6}"#),
            ("U1", "reg", &["in", "out", "0"], r#"{"vset":5,"kind":"ldo"}"#),
            ("RL", "res", &["out", "0"], r#"{"r":50,"tol":0}"#),
        ],
        "reg",
        1e-7,
    );
    sweep_vs_op(
        &[
            ("V1", "vdc", &["in", "0"], r#"{"v":6}"#),
            ("U1", "ldo", &["in", "0", "out"], r#"{"vset":3.3,"psrr_db":40}"#),
            ("RL", "res", &["out", "0"], r#"{"r":33,"tol":0}"#),
        ],
        "ldo",
        1e-7,
    );
    // with self-heating the power of each point follows its own input as well (24 mV off at 12 V before); the junction
    // fixed point is converged to 2 mK, 1e-6 V on this output (100 ppm/K of 5 V), from a warm and a cold start alike
    sweep_vs_op(
        &[
            ("V1", "vdc", &["in", "0"], r#"{"v":6}"#),
            ("U1", "reg", &["in", "out", "0"], r#"{"vset":5,"kind":"ldo","tc":100,"rth_ja":100}"#),
            ("RL", "res", &["out", "0"], r#"{"r":50,"tol":0}"#),
        ],
        "reg self-heating",
        2e-6,
    );
}
