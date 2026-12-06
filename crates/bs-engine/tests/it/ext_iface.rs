//! lvlshift, rs485, can, rs232, isolator (DEVICES_EXT B8, B9).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

type P<'a> = (&'a str, &'a str, &'a [&'a str], &'a str);

fn op_of(parts: &[P], var: &[(&str, &str)]) -> OpResult {
    analysis::op(&net_var(parts, var)).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
fn level_shifter_1t45_both_directions() {
    let run = |dir: f64, a: Option<f64>, b: Option<f64>| {
        let (sd, sa, sb) = (format!(r#"{{"v":{dir}}}"#), format!(r#"{{"v":{}}}"#, a.unwrap_or(0.0)), format!(r#"{{"v":{}}}"#, b.unwrap_or(0.0)));
        let mut parts: Vec<P> = vec![
            ("VA", "vdc", &["va", "0"], r#"{"v":1.8}"#),
            ("VB", "vdc", &["vb", "0"], r#"{"v":5}"#),
            ("VD", "vdc", &["dir", "0"], &sd),
            ("U1", "lvlshift", &["va", "0", "a", "b", "dir", "vb"], "{}"),
            ("RA", "res", &["a", "0"], r#"{"r":1e5}"#),
            ("RB", "res", &["b", "0"], r#"{"r":1e5}"#),
        ];
        if a.is_some() {
            parts.push(("SA", "vdc", &["a", "0"], &sa));
        }
        if b.is_some() {
            parts.push(("SB", "vdc", &["b", "0"], &sb));
        }
        let op = op_of(&parts, &[("U1", "1t45")]);
        (v(&op, "a"), v(&op, "b"))
    };
    let (_, b) = run(1.8, Some(1.8), None);
    assert!(close(b, 5.0 * 1e5 / (1e5 + 15.0), 1e-6), "{b}");
    let (_, b) = run(1.8, Some(0.0), None);
    assert!(b.abs() < 1e-3);
    let (a, _) = run(0.0, None, Some(5.0));
    assert!(close(a, 1.8 * 1e5 / (1e5 + 15.0), 1e-6), "{a}");
}

#[test]
fn level_shifter_txs_open_drain_style() {
    // A1 pulled low by an external driver -> B1 low; A2 left to the pull-ups -> B2 high
    let parts: Vec<P> = vec![
        ("VA", "vdc", &["va", "0"], r#"{"v":3.3}"#),
        ("VB", "vdc", &["vb", "0"], r#"{"v":5}"#),
        ("U1", "lvlshift", &["va", "vb", "va", "0", "a1", "a2", "b1", "b2"], "{}"),
        ("SA", "vdc", &["s", "0"], r#"{"v":0}"#),
        ("RS", "res", &["s", "a1"], r#"{"r":10}"#),
    ];
    let op = op_of(&parts, &[("U1", "txs2")]);
    assert!(v(&op, "b1") < 0.1, "{}", v(&op, "b1"));
    assert!(v(&op, "b2") > 4.9 && v(&op, "a2") > 3.2, "{} {}", v(&op, "b2"), v(&op, "a2"));
}

#[test]
fn rs485_driver_and_receiver() {
    for (di, want_ro) in [(5.0, true), (0.0, false)] {
        let sd = format!(r#"{{"v":{di}}}"#);
        let parts: Vec<P> = vec![
            ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("SD", "vdc", &["di", "0"], &sd),
            ("U1", "rs485", &["ro", "0", "v5", "di", "0", "a", "b", "v5"], "{}"),
            ("RT", "res", &["a", "b"], r#"{"r":54}"#),
            ("RL", "res", &["ro", "0"], r#"{"r":1e5}"#),
        ];
        let op = op_of(&parts, &[]);
        let vd = v(&op, "a") - v(&op, "b");
        // vod 2 V into 54 ohm (DEVICES_EXT B9, beta W1-18; the bias network 12 k is negligible)
        let want = if di > 2.5 { 1.0 } else { -1.0 } * 2.0;
        assert!(close(vd, want, 3e-3), "{vd} {want}");
        assert_eq!(v(&op, "ro") > 2.5, want_ro);
    }
}

#[test]
fn can_dominant_recessive() {
    for (txd, dom) in [(0.0, true), (5.0, false)] {
        let st = format!(r#"{{"v":{txd}}}"#);
        let parts: Vec<P> = vec![
            ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("ST", "vdc", &["txd", "0"], &st),
            ("U1", "can", &["txd", "0", "v5", "rxd", "vref", "canl", "canh", "0"], "{}"),
            ("RT", "res", &["canh", "canl"], r#"{"r":60}"#),
            ("RL", "res", &["rxd", "0"], r#"{"r":1e5}"#),
        ];
        let op = op_of(&parts, &[]);
        let vd = v(&op, "canh") - v(&op, "canl");
        if dom {
            // v_dom 2 V into the 60 ohm of a terminated bus (DEVICES_EXT B9, ISO 11898-2 1.5 to 3 V; beta W1-16)
            assert!(close(vd, 2.0, 1e-2), "{vd}");
        } else {
            assert!(vd.abs() < 1e-3 && close(v(&op, "canh"), 2.5, 1e-3), "{vd}");
        }
        assert_eq!(v(&op, "rxd") < 2.5, dom);
        assert!(close(v(&op, "vref"), 2.5, 1e-3));
    }
}

#[test]
fn rs232_levels() {
    for (tin, rin) in [(0.0, 10.0), (5.0, -10.0)] {
        let (st, sr) = (format!(r#"{{"v":{tin}}}"#), format!(r#"{{"v":{rin}}}"#));
        let parts: Vec<P> = vec![
            ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("ST", "vdc", &["t1in", "0"], &st),
            ("SR", "vdc", &["r1in", "0"], &sr),
            ("U1", "rs232", &["c1p", "vp", "c1m", "c2p", "c2m", "vm", "t2out", "r2in", "r2out", "t1in", "t1in", "r1out", "r1in", "t1out", "0", "v5"], "{}"),
            ("RT", "res", &["t1out", "0"], r#"{"r":1e6}"#),
            ("RO", "res", &["r1out", "0"], r#"{"r":1e6}"#),
            ("RX", "res", &["r2in", "0"], r#"{"r":1e6}"#),
        ];
        let op = op_of(&parts, &[]);
        // V+ = 2 VCC - 1 = 9 V, V- = -9 V; drivers to V+ - 1 / V- + 1
        assert!(close(v(&op, "vp"), 9.0, 2e-3) && close(v(&op, "vm"), -9.0, 2e-3), "{} {}", v(&op, "vp"), v(&op, "vm"));
        let want = if tin < 1.0 { 8.0 } else { -8.0 };
        assert!(close(v(&op, "t1out"), want, 2e-3), "{}", v(&op, "t1out"));
        assert_eq!(v(&op, "r1out") > 2.5, rin < 0.0);
    }
}

#[test]
fn isolator_crosses_the_barrier() {
    // side 2 sits at +100 V common mode: OUTA follows INA relative to GND2
    let parts: Vec<P> = vec![
        ("V1", "vdc", &["v1", "0"], r#"{"v":3.3}"#),
        ("VG2", "vdc", &["g2", "0"], r#"{"v":100}"#),
        ("V2", "vdc", &["v2", "g2"], r#"{"v":5}"#),
        ("SA", "vdc", &["ina", "0"], r#"{"v":3.3}"#),
        ("SB", "vdc", &["inb", "0"], r#"{"v":0}"#),
        ("U1", "isolator", &["v1", "ina", "inb", "0", "g2", "outb", "outa", "v2"], "{}"),
        ("RA", "res", &["outa", "g2"], r#"{"r":1e5}"#),
        ("RB", "res", &["outb", "g2"], r#"{"r":1e5}"#),
    ];
    let op = op_of(&parts, &[]);
    assert!(close(v(&op, "outa") - 100.0, 5.0 * 1e5 / (1e5 + 50.0), 1e-5), "{}", v(&op, "outa"));
    assert!((v(&op, "outb") - 100.0).abs() < 1e-3);
    // i2c: a low on SDA1 appears on SDA2; SCL left high on both sides
    let parts: Vec<P> = vec![
        ("V1", "vdc", &["v1", "0"], r#"{"v":3.3}"#),
        ("V2", "vdc", &["v2", "0"], r#"{"v":5}"#),
        ("U1", "isolator", &["v1", "sda1", "scl1", "0", "0", "scl2", "sda2", "v2"], "{}"),
        ("R1", "res", &["v1", "sda1"], r#"{"r":4700}"#),
        ("R2", "res", &["v1", "scl1"], r#"{"r":4700}"#),
        ("R3", "res", &["v2", "sda2"], r#"{"r":4700}"#),
        ("R4", "res", &["v2", "scl2"], r#"{"r":4700}"#),
        ("SL", "vdc", &["s", "0"], r#"{"v":0}"#),
        ("RS", "res", &["s", "sda1"], r#"{"r":10}"#),
    ];
    let op = op_of(&parts, &[("U1", "i2c")]);
    assert!(v(&op, "sda2") < 0.2, "{}", v(&op, "sda2"));
    assert!(v(&op, "scl1") > 3.2 && v(&op, "scl2") > 4.9);
}
