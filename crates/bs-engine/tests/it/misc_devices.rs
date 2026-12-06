use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

#[test]
fn pot_divides_by_position() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot", &["a", "0", "w"], r#"{"r":10000,"pos":0.25}"#)]);
    let op = analysis::op(&c).unwrap();
    // wiper 25 % from pin 1, plus the default end resistance 0.005 r on each side: 10 * 7550 / 10100
    assert!((v(&op, "w") - 10.0 * 7550.0 / 10100.0).abs() < 1e-9, "{}", v(&op, "w"));
}

#[test]
fn battery_internal_resistance() {
    let c = net(&[("B1", "battery", &["p", "0"], r#"{"v":3.7,"r":0.1}"#), ("RL", "res", &["p", "0"], r#"{"r":3.6}"#)]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "p") - 3.6).abs() < 1e-9, "{}", v(&op, "p"));
}

#[test]
fn fuse_blows_and_warns() {
    let c = net(&[
        ("V1", "vpwl", &["a", "0"], r#"{"points":[[0,0],[1e-3,2]]}"#),
        ("F1", "fuse", &["a", "b"], r#"{"r":0.01,"itrip":1}"#),
        ("RL", "res", &["b", "0"], r#"{"r":1}"#),
    ]);
    let w = analysis::tran(&c, 1e-3, 1e-5).unwrap();
    let d = w.diags.iter().find(|d| d.parts == vec!["F1"]).expect("fuse warning");
    assert!(d.message.starts_with("F1 blew at t = "), "{}", d.message);
    // blew near 1 A * 1.01 ohm = 1.01 V -> t ~ 0.505 ms
    let t = d.time.unwrap();
    assert!((t - 0.505e-3).abs() < 5e-6, "{t}");
    assert!(wave_at(&w, "V(b)", 0.9e-3).abs() < 1e-6);
}

#[test]
fn isin_amplitude() {
    let c = net(&[("I1", "isin", &["a", "0"], r#"{"amp":1e-3,"freq":1000,"offset":0}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let w = analysis::tran(&c, 1e-3, 1e-6).unwrap();
    assert!((wave_at(&w, "V(a)", 0.25e-3) - 1.0).abs() < 1e-3);
}

#[test]
fn opamp_eight_pin_null_pins_unloaded() {
    let c = net_unchecked(&[
        ("VCC", "vdc", &["vp", "0"], r#"{"v":12}"#),
        ("VEE", "vdc", &["vn", "0"], r#"{"v":-12}"#),
        ("VIN", "vdc", &["in", "0"], r#"{"v":1}"#),
        ("U1", "opamp", &["in", "out", "out", "vp", "vn", "", "", ""], "{}"),
        ("RL", "res", &["out", "0"], "{}"),
    ])
    .unwrap();
    assert!(!c.diags.iter().any(|d| d.code == codes::E_UNCONNECTED_PIN), "{:?}", c.diags);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "out") - 1.0).abs() < 1e-3);
}

#[test]
fn igbt_conducts_with_gate() {
    let c = net(&[
        ("VG", "vdc", &["g", "0"], r#"{"v":15}"#),
        ("VC", "vdc", &["cc", "0"], r#"{"v":24}"#),
        ("RL", "res", &["cc", "c"], r#"{"r":24}"#),
        ("Q1", "igbt", &["c", "g", "0"], r#"{"vth":5,"kp":1,"vce_sat":1.5}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let vce = v(&op, "c");
    assert!(vce > 0.4 && vce < 2.5, "{vce}");
}

#[test]
fn power_is_conserved() {
    let c = load_file("verify_bjt_amp.bsc");
    let op = analysis::op(&c).unwrap();
    let total: f64 = op.power.iter().sum();
    assert!(total.abs() < 1e-9, "{total}");
}

#[test]
fn ac_ignores_initial_conditions() {
    let c = net(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("R1", "res", &["in", "out"], r#"{"r":1000}"#),
        ("C1", "cap", &["out", "0"], r#"{"c":1e-6,"ic":3}"#),
    ]);
    let fc = 1.0 / (2.0 * std::f64::consts::PI * 1e-3);
    let r = analysis::ac(&c, "V1", fc, fc, 1).unwrap();
    assert!((r.get("V(out)").unwrap().mag_db[0] + 3.0103).abs() < 1e-3);
}

#[test]
fn led_colour_sets_forward_voltage() {
    let vf = |color: &str| {
        let p = format!(r#"{{"color":"{color}"}}"#);
        let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.02}"#), ("D1", "led", &["a", "0"], &p)]);
        v(&analysis::op(&c).unwrap(), "a")
    };
    let (r, g, b) = (vf("red"), vf("green"), vf("blue"));
    assert!(r > 1.8 && r < 2.0, "{r}");
    assert!(g > 2.1 && g < 2.35, "{g}");
    assert!(b > 3.0 && b < 3.5, "{b}");
}

#[test]
fn tran_max_points_decimates() {
    let c = load_file("bridge_rectifier.bsc");
    let o = analysis::SimOptions { max_points: 100, ..Default::default() };
    let w = analysis::tran_with(&c, 0.02, 1e-5, &o).unwrap();
    assert!(w.t.len() <= 102 && w.t.len() >= 90, "{}", w.t.len());
    assert!((w.t.last().unwrap() - 0.02).abs() < 1e-12);
}
