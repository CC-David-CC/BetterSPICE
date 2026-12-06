//! Hunt HH (0.7.0): the ambient of a self-heating IC block without `tamb` / `temp` is its own default device temperature
//! (25 C for reg, ldo, vref and opamp, whose `temp` / `tnom` default to 25), so a vanishing thermal resistance gives the
//! part exactly as it is without self-heating (it ran 2 K warm at the semiconductors' 27 C before).
use crate::common;
use bs_engine::analysis;
use common::*;

fn out(parts: &[(&str, &str, &[&str], &str)]) -> f64 {
    v(&analysis::op(&net(parts)).unwrap_or_else(|d| panic!("{d:#?}")), "out")
}

#[test]
fn a_vanishing_rth_leaves_an_ic_block_at_its_own_ambient() {
    // reg (ldo kind) with 100 ppm/K: 2 K too warm was 1 mV on 5 V
    let reg = |extra: &str| {
        out(&[
            ("V1", "vdc", &["in", "0"], r#"{"v":12}"#),
            ("U1", "reg", &["in", "out", "0"], &format!(r#"{{"vset":5,"tc":100,"kind":"ldo"{extra}}}"#)),
            ("RL", "res", &["out", "0"], r#"{"r":50,"tol":0}"#),
        ])
    };
    let (plain, tiny) = (reg(""), reg(r#","rth_ja":1e-9"#));
    assert!((plain - tiny).abs() < 1e-9, "reg: plain {plain} vs rth 1e-9 {tiny}");
    // ldo with 2000 ppm/K
    let ldo = |extra: &str| {
        out(&[
            ("V1", "vdc", &["in", "0"], r#"{"v":9}"#),
            ("U1", "ldo", &["in", "0", "out"], &format!(r#"{{"vset":3.3,"tc":2000{extra}}}"#)),
            ("RL", "res", &["out", "0"], r#"{"r":20,"tol":0}"#),
        ])
    };
    let (plain, tiny) = (ldo(""), ldo(r#","rth_ja":1e-9"#));
    assert!((plain - tiny).abs() < 1e-9, "ldo: plain {plain} vs rth 1e-9 {tiny}");
    // an explicit device temperature is still the ambient
    let (warm, warm_tiny) = (reg(r#","temp":60"#), reg(r#","temp":60,"rth_ja":1e-9"#));
    assert!((warm - warm_tiny).abs() < 1e-9, "temp 60: plain {warm} vs rth 1e-9 {warm_tiny}");
}
