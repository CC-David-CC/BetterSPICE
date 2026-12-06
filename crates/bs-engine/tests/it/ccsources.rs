//! Current-controlled sources: CCVS (H, `ccvs`) and CCCS (F, `cccs`) with a 0 V sense port s+ -> s-, against
//! hand calculations; SPICE export as H / F naming a 0 V sense source.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

#[test]
fn ccvs_output_is_transresistance_times_sense_current() {
    // 5 V across 1 k through the sense port: I = 5 mA; rt = 200 ohm -> V(out) = 1 V, also into a 1 k load
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":5}"#),
        ("R1", "res", &["v", "s"], r#"{"r":1000}"#),
        ("H1", "ccvs", &["out", "0", "s", "0"], r#"{"rt":200}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "out"), 1.0, 1e-9), "{}", v(&op, "out"));
    // the sense port is a short: V(s) = 0, and its pins carry the 5 mA
    assert!(v(&op, "s").abs() < 1e-12);
    let k = op.part_ids.iter().position(|p| p == "H1").unwrap();
    assert!(close(op.pin_i[k][2], 5e-3, 1e-9), "{:?}", op.pin_i[k]);
    assert!(close(op.pin_i[k][3], -5e-3, 1e-9));
    // the output sources 1 mA into RL: the current into + is -1 mA
    assert!(close(op.pin_i[k][0], -1e-3, 1e-9), "{:?}", op.pin_i[k]);
    // a reversed sense port flips the sign
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("R1", "res", &["v", "s"], r#"{"r":1000}"#), ("H1", "ccvs", &["out", "0", "0", "s"], r#"{"rt":200}"#), ("RL", "res", &["out", "0"], r#"{"r":1000}"#)]);
    assert!(close(v(&analysis::op(&c).unwrap(), "out"), -1.0, 1e-9));
}

#[test]
fn cccs_output_is_gain_times_sense_current() {
    // 10 V across 2 k: I = 5 mA; gain 3 -> 15 mA flows from + through F1 to -, into RL 1 k: V(o) = 15 V
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":10}"#),
        ("R1", "res", &["v", "s"], r#"{"r":2000}"#),
        ("F1", "cccs", &["0", "o", "s", "0"], r#"{"gain":3}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "o"), 15.0, 1e-9), "{}", v(&op, "o"));
    let k = op.part_ids.iter().position(|p| p == "F1").unwrap();
    assert!(close(op.pin_i[k][0], 15e-3, 1e-9) && close(op.pin_i[k][1], -15e-3, 1e-9), "{:?}", op.pin_i[k]);
}

#[test]
fn current_mirror_feedback_and_transient() {
    // a CCCS that senses its own load current: I(RL) = I1 + 0.5 I(RL) -> I(RL) = 2 I1 (positive feedback, gain 0.5)
    let c = net(&[
        ("I1", "idc", &["a", "0"], r#"{"i":1e-3}"#),
        ("F1", "cccs", &["0", "a", "a", "b"], r#"{"gain":0.5}"#),
        ("RL", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "b"), 2.0, 1e-9), "{}", v(&op, "b"));
    // transient: a 1 kHz sine current through the sense port of a 1 k transresistance gives a 1 kHz sine voltage
    let c = net(&[
        ("I1", "isin", &["s", "0"], r#"{"amp":2e-3,"freq":1000}"#),
        ("H1", "ccvs", &["o", "0", "s", "0"], r#"{"rt":1000}"#),
        ("RL", "res", &["o", "0"], r#"{"r":10000}"#),
    ]);
    let w = analysis::tran(&c, 1e-3, 1e-5).unwrap();
    assert!(close(wave_at(&w, "V(o)", 0.25e-3), 2.0, 1e-3), "{}", wave_at(&w, "V(o)", 0.25e-3));
    assert!(close(wave_at(&w, "V(o)", 0.75e-3), -2.0, 1e-3));
}

#[test]
fn ccvs_in_ac_analysis() {
    // AC: 1 V across 1 k + 1 uF in series through the sense port; V(o) = rt * I = rt / (R + 1/(jwC)); at high f -> rt / R
    let c = net(&[
        ("V1", "vsin", &["v", "0"], r#"{"amp":1,"freq":1000}"#),
        ("R1", "res", &["v", "x"], r#"{"r":1000}"#),
        ("C1", "cap", &["x", "s"], r#"{"c":1e-6}"#),
        ("H1", "ccvs", &["o", "0", "s", "0"], r#"{"rt":500}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1e6}"#),
    ]);
    let r = analysis::ac(&c, "V1", 10.0, 1e6, 10).unwrap();
    let s = r.series.iter().find(|s| s.name == "V(o)").unwrap_or_else(|| panic!("{:?}", r.series.iter().map(|s| &s.name).collect::<Vec<_>>()));
    let mag = |k: usize| 10f64.powf(s.mag_db[k] / 20.0);
    let near = |f0: f64| r.f.iter().enumerate().min_by(|a, b| (a.1 - f0).abs().partial_cmp(&(b.1 - f0).abs()).unwrap()).unwrap().0;
    let k = near(1e5);
    assert!(close(mag(k), 0.5, 1e-3), "{}", mag(k));
    // at f: |I| = 1 / sqrt(R^2 + (1/wC)^2), |V(o)| = rt |I|
    let k = near(1.0 / (2.0 * std::f64::consts::PI * 1e-3));
    let w = 2.0 * std::f64::consts::PI * r.f[k];
    let expect = 500.0 / (1000.0f64.powi(2) + (1.0 / (w * 1e-6)).powi(2)).sqrt();
    assert!(close(mag(k), expect, 1e-3), "{} vs {expect} at {}", mag(k), r.f[k]);
}

#[test]
fn live_edit_of_gain_and_transresistance() {
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":5}"#),
        ("R1", "res", &["v", "s"], r#"{"r":1000}"#),
        ("H1", "ccvs", &["out", "0", "s", "0"], r#"{"rt":200}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-6);
    l.advance(1e-5, 1e9);
    l.set_param("H1", "rt", 400.0).unwrap();
    l.advance(1e-5, 1e9);
    let f = l.frame();
    let k = f.net_names.iter().position(|x| x == "out").unwrap();
    assert!(close(f.node_v[k], 2.0, 1e-6), "{}", f.node_v[k]);
}

#[test]
fn spice_export_names_a_zero_volt_sense_source() {
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":5}"#),
        ("R1", "res", &["v", "s"], r#"{"r":1000}"#),
        ("H1", "ccvs", &["out", "0", "s", "m"], r#"{"rt":200}"#),
        ("F1", "cccs", &["0", "o", "m", "0"], r#"{"gain":3}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
        ("RL2", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    let s = bs_engine::export::to_spice(&c);
    assert!(s.contains("VH1_SENSE s m 0"), "{s}");
    assert!(s.contains("H1 out 0 VH1_SENSE 2e2"), "{s}");
    assert!(s.contains("VF1_SENSE m 0 0"), "{s}");
    assert!(s.contains("F1 0 o VF1_SENSE 3e0"), "{s}");
}
