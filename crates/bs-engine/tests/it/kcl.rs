//! KCL at every approximate-class part: pin currents sum to zero (or the
//! difference is reported as an internal supply), and unpowered blocks draw
//! nothing from their input.
use crate::common;
use bs_engine::*;
use common::*;

/// Run live for `t` seconds and check every part's pin currents.
fn check_kcl(c: &Circuit, t: f64, internal_ok: &[&str]) -> Frame {
    let mut l = Live::new(c).unwrap_or_else(|d| panic!("{d:#?}"));
    let mut k = 0;
    while l.frame().t < t && k < 2000 {
        let r = l.advance(t / 50.0, 1e9);
        assert!(!r.stopped, "{:#?}", r.diags);
        k += 1;
        let f = l.frame();
        for (pi, p) in c.parts.iter().enumerate() {
            let s: f64 = f.pin_i[pi].iter().sum();
            let scale = f.pin_i[pi].iter().fold(1e-6f64, |m, &x| m.max(x.abs()));
            if internal_ok.contains(&p.id.as_str()) {
                assert!((f.internal_i[pi] + s).abs() <= 1e-9 * scale, "{} internal_i {} vs sum {}", p.id, f.internal_i[pi], s);
            } else {
                assert!(s.abs() <= 1e-6 * scale, "{} ({}) pins sum to {} A (largest {}) at t={}: {:?}", p.id, p.kind, s, scale, f.t, f.pin_i[pi]);
                assert_eq!(f.internal_i[pi], 0.0, "{}", p.id);
            }
        }
    }
    l.frame().clone()
}

#[test]
fn reg_unpowered_draws_nothing() {
    // input fed through an open switch: the node must stay at 0 V, not be pulled negative by iq
    for kind in ["ldo", "buck", "boost", "buckboost", "chargepump", "ref"] {
        let p = format!(r#"{{"kind":"{kind}","vset":5,"iq":1e-3}}"#);
        let c = net(&[
            ("V1", "vdc", &["src", "0"], r#"{"v":12}"#),
            ("SW1", "switch", &["src", "in"], r#"{"closed":0}"#),
            ("CIN", "cap", &["in", "0"], r#"{"c":1e-6}"#),
            ("RB", "res", &["in", "0"], r#"{"r":1e6}"#),
            ("U1", "reg", &["in", "out", "0"], &p),
            ("CO", "cap", &["out", "0"], r#"{"c":1e-5}"#),
            ("RL", "res", &["out", "0"], r#"{"r":100}"#),
        ]);
        let op = analysis::op(&c).unwrap();
        let vin = v(&op, "in");
        assert!(vin > -1e-6 && vin < 0.0125, "{kind}: unpowered input at {vin} V");
        let f = check_kcl(&c, 2e-3, &[]);
        let k = c.part_index("U1").unwrap();
        assert!(f.pin_i[k][0].abs() < 1e-9, "{kind}: input current {}", f.pin_i[k][0]);
    }
}

#[test]
fn reg_below_uvlo_is_off_and_smooth() {
    // sweep the input through the turn-on region: no negative input current, monotone output
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":0}"#),
        ("U1", "reg", &["in", "out", "0"], r#"{"kind":"ldo","vset":3.3,"uvlo":2.5}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::dc_sweep(&c, "V1", 0.0, 5.0, 0.05).unwrap();
    let iv = wave(&w, "I(V1)");
    let vo = wave(&w, "V(out)");
    for k in 0..w.t.len() {
        if w.t[k] < 1.99 {
            assert!(vo[k].abs() < 1e-6, "out {} at vin {}", vo[k], w.t[k]);
            assert!(iv[k].abs() < 1e-9, "input current {} at vin {}", iv[k], w.t[k]);
        }
        if k > 0 {
            assert!(vo[k] >= vo[k - 1] - 1e-6);
        }
    }
    assert!((vo[w.t.len() - 1] - 3.3).abs() < 0.05);
}

#[test]
fn kcl_power_blocks_floating_gnd() {
    // gnd pin of the block is not circuit ground: the lag node current must still return through it
    for kind in ["ldo", "buck", "boost", "iso"] {
        let p = format!(r#"{{"kind":"{kind}","vset":5}}"#);
        let c = net(&[
            ("V1", "vdc", &["in", "g"], r#"{"v":12}"#),
            ("RG", "res", &["g", "0"], r#"{"r":10}"#),
            ("U1", "reg", &["in", "out", "g"], &p),
            ("CO", "cap", &["out", "g"], r#"{"c":1e-5}"#),
            ("RL", "res", &["out", "g"], r#"{"r":50}"#),
        ]);
        let f = check_kcl(&c, 5e-4, &[]);
        // RG carries no current: everything returns to V1 through the block's gnd pin
        let k = c.part_index("RG").unwrap();
        assert!(f.pin_i[k][0].abs() < 1e-6, "{kind}: {} A leaks through ground", f.pin_i[k][0]);
    }
}

#[test]
fn kcl_analog_ics() {
    let c = net_var(&[
        ("VCC", "vdc", &["vp", "0"], r#"{"v":12}"#),
        ("VEE", "vdc", &["vn", "0"], r#"{"v":-12}"#),
        ("VIN", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("U1", "opamp", &["in", "m", "out", "vp", "vn"], "{}"),
        ("R1", "res", &["m", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["m", "out"], r#"{"r":2000}"#),
        ("RL", "res", &["out", "0"], r#"{"r":500}"#),
        ("U2", "opamp", &["in", "o3", "o3"], "{}"),
        ("RL3", "res", &["o3", "0"], r#"{"r":1000}"#),
        ("U3", "comparator", &["in", "0", "co", "vp", "0"], r#"{"hyst":0.1}"#),
        ("RC", "res", &["co", "vp"], r#"{"r":10000}"#),
        ("U4", "vref", &["k", "0", "k"], "{}"),
        ("RK", "res", &["vp", "k"], r#"{"r":2000}"#),
        ("U5", "not", &["co", "no"], "{}"),
        ("RN", "res", &["no", "0"], r#"{"r":1000}"#),
    ], &[("U4", "shunt")]);
    let fr = check_kcl(&c, 2e-3, &["U2", "U5"]);
    let k = c.part_index("U2").unwrap();
    // 3-pin op-amp drives 1 kΩ from its internal rails: the internal supply delivers what the out pin sources
    assert!((fr.internal_i[k] + fr.pin_i[k][2]).abs() < 1e-9);
}

#[test]
fn opamp_unpowered_draws_no_iq() {
    let c = net(&[
        ("VCC", "vdc", &["src", "0"], r#"{"v":12}"#),
        ("SW1", "switch", &["src", "vp"], r#"{"closed":0}"#),
        ("C1", "cap", &["vp", "0"], r#"{"c":1e-6}"#),
        ("U1", "opamp", &["0", "out", "out", "vp", "0"], r#"{"iq":2e-3}"#),
        ("U2", "comparator", &["0", "out", "c", "vp", "0"], "{}"),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
        ("RC", "res", &["c", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    // the open switch's leakage charges the dead rail until iq starts (powered() is 0 below 0.5 V); it must never be
    // pulled negative or up to a working supply
    assert!(v(&op, "vp") > -1e-6 && v(&op, "vp") < 0.55, "{}", v(&op, "vp"));
}

#[test]
fn kcl_555_and_mixed() {
    let c = net(&[
        ("VCC", "vdc", &["vcc", "0"], r#"{"v":9}"#),
        ("RA", "res", &["vcc", "dis"], r#"{"r":1000}"#),
        ("RB", "res", &["dis", "thr"], r#"{"r":10000}"#),
        ("CT", "cap", &["thr", "0"], r#"{"c":1e-8}"#),
        ("U1", "timer555", &["0", "thr", "out", "vcc", "ctl", "thr", "dis", "vcc"], "{}"),
        ("CC", "cap", &["ctl", "0"], r#"{"c":1e-8}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1000}"#),
        ("U2", "pwmgen", &["thr", "pw", "0"], r#"{"freq":50000,"vramp_lo":3,"vramp_hi":6}"#),
        ("RP", "res", &["pw", "0"], r#"{"r":1000}"#),
    ]);
    check_kcl(&c, 1e-3, &[]);
}
