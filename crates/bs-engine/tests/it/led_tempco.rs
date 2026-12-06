//! 0.8.1: an LED's forward voltage falls with temperature. The level-1 diode's IS(T) law with the silicon EG (1.11 eV) made
//! Vf RISE about 2.4 mV/K (white LED at 20 mA: 3.184 V at 27 C, 3.560 V at 85 C, found by the parts calculator report).
//! The LED now defaults EG so the law gives the datasheet tempco: red / orange / yellow / amber -2.5 mV/K (OSRAM LO M67F and
//! LY T676 datasheets, TC VF typ -2.5 mV/K), green / blue / white / UV -3.0 mV/K (Kingbright InGaN green -2.9 mV/K, InGaN
//! white paper -3.0), IR -1.3 mV/K (OSRAM SFH 4248). `vf_tc` (V/K) sets it, `eg` wins over both.
use crate::common;
use bs_engine::analysis;
use common::*;

fn vf(color: &str, extra: &str, temp: f64) -> f64 {
    let c = net(&[
        ("I1", "idc", &["a", "0"], r#"{"i":0.02}"#),
        ("D1", "led", &["a", "0"], &format!(r#"{{"color":"{color}","temp":{temp}{extra}}}"#)),
    ]);
    v(&analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}")), "a")
}

fn tc(color: &str, extra: &str) -> f64 {
    (vf(color, extra, 85.0) - vf(color, extra, 27.0)) / 58.0
}

#[test]
fn colour_defaults_give_the_datasheet_tempco() {
    for (color, want) in [("red", -2.5e-3), ("yellow", -2.5e-3), ("green", -3.0e-3), ("white", -3.0e-3), ("blue", -3.0e-3), ("ir", -1.3e-3)] {
        let got = tc(color, "");
        // the mean slope over 27..85 C differs from the 27 C slope by the curvature (a few percent)
        assert!(got < 0.0 && (got - want).abs() < 0.2e-3, "{color}: {got} V/K, want {want}");
    }
    // the reproduced case: the white LED must not rise 376 mV between 27 and 85 C
    let d = vf("white", "", 85.0) - vf("white", "", 27.0);
    assert!(d < -0.1 && d > -0.25, "white dVf 27..85 C = {d}");
}

#[test]
fn vf_tc_and_a_datasheet_vf_keep_their_tempco() {
    let t = tc("white", r#","vf_tc":-0.002"#);
    assert!((t + 2.0e-3).abs() < 0.2e-3, "vf_tc -2 mV/K: {t}");
    // a datasheet Vf at 20 mA moves IS, EG follows it
    let t = tc("red", r#","vf":2.3"#);
    assert!((t + 2.5e-3).abs() < 0.2e-3, "red vf 2.3: {t}");
    // an explicit eg keeps the old law (silicon band-gap: rises)
    assert!(tc("red", r#","eg":1.11"#) > 1e-3);
    // the nominal-temperature drop is unchanged
    assert!((vf("white", "", 27.0) - 3.184).abs() < 0.01, "{}", vf("white", "", 27.0));
}

