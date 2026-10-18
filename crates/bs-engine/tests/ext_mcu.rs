//! mcu: ctrl programs on MCU pins (DEVICES_EXT B9).
mod common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

#[test]
fn attiny85_runs_a_program() {
    // PB3 (pin 2) analog in, PB0 (pin 5) digital out: high when the input exceeds 1 V
    let p = r#"{"vdd":5,"pinmap":{"PB3":"ain0","PB0":"out0"},"code":"fn step(s, t, ain) { dout(0, ain[0] > 1.0); }","fs":1e4}"#;
    let c = net_var(
        &[
            ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("VI", "vpwl", &["ain", "0"], r#"{"points":[[0,0],[1e-3,0],[1.001e-3,2]]}"#),
            ("U1", "mcu", &["", "ain", "", "0", "o", "", "", "v5"], p),
            ("RL", "res", &["o", "0"], r#"{"r":1e5}"#),
        ],
        &[("U1", "attiny85_dip8")],
    );
    let w = analysis::tran(&c, 2e-3, 1e-5).unwrap();
    assert!(wave_at(&w, "V(o)", 0.9e-3) < 0.1);
    assert!(wave_at(&w, "V(o)", 1.9e-3) > 4.9, "{}", wave_at(&w, "V(o)", 1.9e-3));
    // supply current idd flows VCC -> GND
    let op = analysis::op(&c).unwrap();
    let k = op.part_ids.iter().position(|p| p == "U1").unwrap();
    assert!(op.pin_i[k][7] > 9e-3, "{}", op.pin_i[k][7]);
}

#[test]
fn mcu_without_code_is_a_placeholder_and_bad_pinmap_is_reported() {
    let c = net_var(&[("V5", "vdc", &["v5", "0"], r#"{"v":5}"#), ("U1", "mcu", &["", "", "", "0", "", "", "", "v5"], "{}")], &[("U1", "attiny85_dip8")]);
    let op = analysis::op(&c).unwrap();
    assert!(op.diags.iter().any(|d| d.code == "W_NO_MODEL"));
    let r = net_unchecked(&[("V5", "vdc", &["v5", "0"], r#"{"v":5}"#), ("U1", "mcu", &["v5", "0", "a", "b", "c", "d"], r#"{"pinmap":{"PZ9":"out0"},"code":"fn step(s,t,a){}"}"#)]);
    let c = r.unwrap();
    let e = analysis::op(&c).unwrap_err();
    assert!(e.iter().any(|d| d.message.starts_with("U1 (mcu) pinmap names pin PZ9")), "{e:#?}");
}
