//! LED assemblies and lamps (DEVICES_EXT B6).
use crate::common;
use bs_engine::analysis;
use bs_engine::Live;
use common::*;

#[test]
fn seg7_and_rgb_currents() {
    // segment a lit through 330 ohm from 5 V (cc: anode a, cathode com)
    let c = net_var(
        &[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("R1", "res", &["v", "a"], r#"{"r":330}"#), ("U1", "seg7", &["a", "", "", "", "", "", "", "", "0"], "{}")],
        &[("U1", "cc")],
    );
    let op = analysis::op(&c).unwrap();
    let i = (5.0 - v(&op, "a")) / 330.0;
    // vf 2.0 V at 10 mA with n 2: vf(i) = 2 + 2 VT ln(i / 10 mA)
    let vf = 2.0 + 2.0 * 0.025865 * (i / 10e-3).ln();
    assert!(close(v(&op, "a"), vf, 1e-3), "{} {vf}", v(&op, "a"));
    // common anode RGB: blue cathode pulled low through 150 ohm from 5 V
    let c = net_var(
        &[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("R1", "res", &["b", "0"], r#"{"r":150}"#), ("U1", "led_rgb", &["", "", "b", "v"], "{}")],
        &[("U1", "ca")],
    );
    let op = analysis::op(&c).unwrap();
    let vf = 5.0 - v(&op, "b");
    assert!(vf > 3.0 && vf < 3.2, "{vf}");
}

#[test]
fn lamp_inrush_and_rating() {
    let c = net(&[("V1", "vpwl", &["v", "0"], r#"{"points":[[0,0],[1e-5,12]]}"#), ("L1", "lamp", &["v", "0"], "{}")]);
    let w = analysis::tran(&c, 0.5, 1e-4).unwrap();
    let i = wave(&w, "I(L1)");
    let peak = i.iter().cloned().fold(0.0, f64::max);
    let fin = *i.last().unwrap();
    assert!(close(fin, 5.0 / 12.0, 1e-2), "{fin}");
    assert!(peak > 8.0 * fin, "peak {peak} final {fin}");
}

#[test]
fn neon_strikes_and_maintains() {
    let c = net_var(
        &[("V1", "vpwl", &["v", "0"], r#"{"points":[[0,0],[0.01,150]]}"#), ("R1", "res", &["v", "a"], r#"{"r":100000}"#), ("N1", "lamp", &["a", "0"], "{}")],
        &[("N1", "neon")],
    );
    let w = analysis::tran(&c, 0.02, 1e-5).unwrap();
    let vmax = wave(&w, "V(a)").iter().cloned().fold(0.0, f64::max);
    assert!(vmax > 89.0 && vmax < 92.0, "{vmax}");
    let vend = wave_at(&w, "V(a)", 0.02);
    // v_maint + i ron with ron = 0.1 v_maint / i_rated = 6 k
    let i = (150.0 - vend) / 1e5;
    assert!(close(vend, 60.0 + 6000.0 * i, 2e-3), "{vend}");
}

/// audit-ext: a lamp in a document started at rest begins at room temperature: the first inrush is the cold
/// filament's V / R_cold (R_hot / (2700/300)^1.215 = 2.0 ohm at 12 V 5 W -> about 6 A), not twice that.
#[test]
fn lamp_cold_inrush_from_rest() {
    let json = r#"{"bsc":1,"sim":{"start":"rest"},"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":12}},
      {"id":"L1","type":"lamp","variant":"lamp","pins":[[0,0],[0,4]],"p":{}},{"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[]}"#;
    let c = bs_engine::load(json).unwrap();
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-5, 1e9);
    let k = c.parts.iter().position(|p| p.id == "L1").unwrap();
    let i = l.frame().pin_i[k][0].abs();
    assert!(i > 4.5 && i < 7.0, "{i}");
}
