//! relay / relay_latch against hand calculations.
mod common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

/// Times where a series crosses `level` going down.
fn falling(w: &Waves, name: &str, level: f64) -> Vec<f64> {
    let s = wave(w, name);
    let mut out = Vec::new();
    for k in 1..s.len() {
        if s[k - 1] > level && s[k] <= level {
            let f = (level - s[k - 1]) / (s[k] - s[k - 1]);
            out.push(w.t[k - 1] + f * (w.t[k] - w.t[k - 1]));
        }
    }
    out
}

fn errs(r: Result<Circuit, Vec<Diag>>) -> Vec<Diag> {
    match r {
        Ok(c) => c.diags,
        Err(d) => d,
    }
}

const TAU: f64 = 0.05 / 70.0;

/// Coil switched on at 1 ms for `width`; contact com at 5 V, no and nc loaded with 1 k.
fn spdt(width: f64, extra: &str) -> Circuit {
    let pulse = format!(r#"{{"v1":0,"v2":5,"delay":1e-3,"rise":1e-9,"fall":1e-9,"width":{width},"period":1}}"#);
    let kp = format!(r#"{{"tsw":1e-6{extra}}}"#);
    net(&[
        ("VC", "vpulse", &["c", "0"], &pulse),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], &kp),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
        ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
    ])
}

#[test]
fn relay_operate_and_release_times() {
    let c = spdt(20e-3, "");
    let w = analysis::tran(&c, 40e-3, 1e-4).unwrap();
    // pick: i = 5/70 (1 - e^-t/tau) reaches 0.75*5/70 after tau ln 4; then t_op = 5 ms
    let t_pick = 1e-3 + TAU * 4f64.ln();
    let t_close = t_pick + 5e-3;
    let up = rising_crossings(&w, "V(no)", 2.5);
    assert_eq!(up.len(), 1, "{up:?}");
    assert!((up[0] - t_close).abs() < 5e-6, "NO closes at {} want {}", up[0], t_close);
    let dn = falling(&w, "V(nc)", 2.5);
    assert_eq!(dn.len(), 1);
    // break before make: NC opens first
    assert!(dn[0] < up[0] && up[0] - dn[0] < 5e-6, "{dn:?} {up:?}");
    // release: i decays from 5/70 to 0.1*5/70 after tau ln 10; then t_rel = 3 ms
    let t_rel = 21e-3 + TAU * 10f64.ln() + 3e-3;
    let off = falling(&w, "V(no)", 2.5);
    assert_eq!(off.len(), 1);
    assert!((off[0] - t_rel).abs() < 5e-6, "NO opens at {} want {}", off[0], t_rel);
    // closed contact: 5 V across 1 k + 0.05 ohm
    assert!(close(wave_at(&w, "V(no)", 15e-3), 5.0 * 1000.0 / 1000.05, 1e-6));
    assert!(wave_at(&w, "V(nc)", 15e-3).abs() < 1e-5);
    // coil current at the end of the pulse is 5/70
    assert!(close(wave_at(&w, "I(K1.coil+)", 20.9e-3), 5.0 / 70.0, 1e-3));
}

#[test]
fn relay_pulse_shorter_than_operate_time_does_nothing() {
    let c = spdt(2e-3, "");
    let w = analysis::tran(&c, 20e-3, 1e-4).unwrap();
    assert!(rising_crossings(&w, "V(no)", 2.5).is_empty());
    assert!(wave(&w, "V(nc)").iter().all(|&v| v > 4.9));
}

#[test]
fn relay_pick_drop_hysteresis() {
    // slow triangle 0 -> 5 V in 100 ms -> 0 V at 200 ms: pick at 3.75 V, drop at 0.5 V
    let c = net(&[
        ("VC", "vpwl", &["c", "0"], r#"{"points":[[0,0],[0.1,5],[0.2,0]]}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], r#"{"tsw":1e-6}"#),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
        ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::tran(&c, 0.25, 1e-3).unwrap();
    // i lags v by tau: i = (v(t - tau)) / 70 for a ramp
    let t_on = 0.075 + TAU + 5e-3;
    let t_off = 0.19 + TAU + 3e-3;
    let up = rising_crossings(&w, "V(no)", 2.5);
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!((up.len(), dn.len()), (1, 1), "{up:?} {dn:?}");
    assert!((up[0] - t_on).abs() < 2e-5, "{} vs {}", up[0], t_on);
    assert!((dn[0] - t_off).abs() < 2e-5, "{} vs {}", dn[0], t_off);
    // at 2 V rising it is released, at 2 V falling it is still operated
    assert!(wave_at(&w, "V(no)", 0.04) < 0.01);
    assert!(wave_at(&w, "V(no)", 0.16) > 4.9);
}

#[test]
fn relay_dc_operating_point_operated() {
    let c = net(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], "{}"),
        ("VS", "vdc", &["com", "0"], r#"{"v":12}"#),
        ("R1", "res", &["no", "0"], r#"{"r":100}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":100}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "no"), 12.0 * 100.0 / 100.05, 1e-6));
    assert!(v(&op, "nc").abs() < 1e-5);
}

#[test]
fn relay_spst_nc_and_reed_defaults() {
    // NC opens when energized; reed: t_op 0.5 ms, rcoil 500
    let pulse = r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-9,"width":5e-3,"period":1}"#;
    let mut c = net_var(
        &[
            ("VC", "vpulse", &["c", "0"], pulse),
            ("K1", "relay", &["c", "0", "com", "nc"], "{}"),
            ("K2", "relay", &["c", "0", "com", "no2"], r#"{"tsw":1e-6}"#),
            ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
            ("R1", "res", &["nc", "0"], r#"{"r":1000}"#),
            ("R2", "res", &["no2", "0"], r#"{"r":1000}"#),
        ],
        &[("K1", "spst_nc"), ("K2", "reed")],
    );
    c.file.name = "x".into();
    let w = analysis::tran(&c, 10e-3, 1e-4).unwrap();
    assert!(wave_at(&w, "V(nc)", 0.5e-3) > 4.9);
    let dn = falling(&w, "V(nc)", 2.5);
    assert!((dn[0] - (1e-3 + TAU * 4f64.ln() + 5e-3)).abs() < 2e-5, "{dn:?}");
    let tau_reed = 0.005 / 500.0;
    let up = rising_crossings(&w, "V(no2)", 2.5);
    assert!((up[0] - (1e-3 + tau_reed * 4f64.ln() + 0.5e-3)).abs() < 5e-6, "{up:?}");
    // reed contact resistance 0.1 ohm
    assert!(close(wave_at(&w, "V(no2)", 4e-3), 5.0 * 1000.0 / 1000.1, 1e-6));
}

#[test]
fn relay_4pdt_switches_all_poles() {
    let mut pins: Vec<String> = vec!["c".into(), "0".into()];
    for k in 1..=4 {
        pins.push("com".into());
        pins.push(format!("no{k}"));
        pins.push(format!("nc{k}"));
    }
    let pr: Vec<&str> = pins.iter().map(|s| s.as_str()).collect();
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &pr, "{}"),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
    ];
    let loads: Vec<(String, [String; 2])> = (1..=4).flat_map(|k| [(format!("RA{k}"), [format!("no{k}"), "0".to_string()]), (format!("RB{k}"), [format!("nc{k}"), "0".to_string()])]).collect();
    let lp: Vec<(String, Vec<&str>)> = loads.iter().map(|(id, p)| (id.clone(), vec![p[0].as_str(), p[1].as_str()])).collect();
    for (id, p) in &lp {
        parts.push((id.as_str(), "res", p.as_slice(), r#"{"r":1000}"#));
    }
    let c = net_var(&parts, &[("K1", "4pdt")]);
    let op = analysis::op(&c).unwrap();
    for k in 1..=4 {
        assert!(v(&op, &format!("no{k}")) > 4.99);
        assert!(v(&op, &format!("nc{k}")).abs() < 1e-5);
    }
}

#[test]
fn relay_contact_bounce() {
    let c = spdt(20e-3, r#","bounce":1e-3"#);
    let w = analysis::tran(&c, 15e-3, 1e-4).unwrap();
    let up = rising_crossings(&w, "V(no)", 2.5);
    let t_close = 1e-3 + TAU * 4f64.ln() + 5e-3 + 1e-6;
    assert_eq!(up.len(), 3, "{up:?}");
    assert!((up[0] - t_close).abs() < 5e-6);
    // settled closed after the bounce time
    assert!(up[2] < t_close + 1e-3);
    assert!(wave_at(&w, "V(no)", t_close + 1.2e-3) > 4.99);
}

fn latch(points: &str, variant: &str, extra: &str) -> Circuit {
    let vp = format!(r#"{{"points":{points}}}"#);
    let kp = format!(r#"{{"tsw":1e-6{extra}}}"#);
    if variant == "dual_coil" {
        net_var(
            &[
                ("VS1", "vpwl", &["s", "0"], &vp),
                ("VR1", "vpwl", &["r", "0"], r#"{"points":[[0,0],[0.06,0],[0.060001,5],[0.08,5],[0.080001,0]]}"#),
                ("K1", "relay_latch", &["s", "0", "r", "0", "com", "no", "nc"], &kp),
                ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
                ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
                ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
            ],
            &[("K1", "dual_coil")],
        )
    } else {
        net(&[
            ("VC", "vpwl", &["c", "0"], &vp),
            ("K1", "relay_latch", &["c", "0", "com", "no", "nc"], &kp),
            ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
            ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
            ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
        ])
    }
}

#[test]
fn latch_single_coil_set_and_reset() {
    // +5 V for 20 ms at 10 ms (set), -5 V for 20 ms at 60 ms (reset)
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.03,5],[0.030001,0],[0.06,0],[0.060001,-5],[0.08,-5],[0.080001,0]]", "single_coil", "");
    let w = analysis::tran(&c, 0.1, 1e-3).unwrap();
    // set: current above pick at 10 ms + tau ln 4; flip after pulse_min = 10 ms (> t_op)
    let t_set = 0.010 + TAU * 4f64.ln() + 10e-3;
    let up = rising_crossings(&w, "V(no)", 2.5);
    assert_eq!(up.len(), 1, "{up:?}");
    assert!((up[0] - t_set).abs() < 2e-5, "{} vs {}", up[0], t_set);
    // stays set with the coil off
    assert!(wave_at(&w, "V(no)", 0.05) > 4.99);
    assert!(wave_at(&w, "I(K1.coil+)", 0.05).abs() < 1e-6);
    let t_reset = 0.060 + TAU * 4f64.ln() + 10e-3;
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!(dn.len(), 1);
    assert!((dn[0] - t_reset).abs() < 2e-5, "{} vs {}", dn[0], t_reset);
    assert!(wave_at(&w, "V(nc)", 0.095) > 4.99);
}

#[test]
fn latch_short_pulse_does_not_flip() {
    // 5 ms pulse: above pick for about 5 ms + decay < pulse_min 10 ms
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.015,5],[0.015001,0]]", "single_coil", "");
    let w = analysis::tran(&c, 0.04, 1e-3).unwrap();
    assert!(wave(&w, "V(no)").iter().all(|&v| v < 0.01));
    // with pulse_min 3 ms the same pulse sets it
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.015,5],[0.015001,0]]", "single_coil", r#","pulse_min":3e-3,"t_op":2e-3"#);
    let w = analysis::tran(&c, 0.04, 1e-3).unwrap();
    let up = rising_crossings(&w, "V(no)", 2.5);
    assert!((up[0] - (0.010 + TAU * 4f64.ln() + 3e-3)).abs() < 2e-5, "{up:?}");
    assert!(wave_at(&w, "V(no)", 0.039) > 4.99);
}

#[test]
fn latch_dual_coil() {
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.03,5],[0.030001,0]]", "dual_coil", "");
    let w = analysis::tran(&c, 0.1, 1e-3).unwrap();
    let up = rising_crossings(&w, "V(no)", 2.5);
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!((up.len(), dn.len()), (1, 1), "{up:?} {dn:?}");
    assert!((up[0] - (0.010 + TAU * 4f64.ln() + 10e-3)).abs() < 2e-5);
    assert!((dn[0] - (0.060 + TAU * 4f64.ln() + 10e-3)).abs() < 2e-5);
    assert!(wave_at(&w, "V(no)", 0.05) > 4.99);
}

#[test]
fn latch_initial_state_and_dc() {
    let c = latch("[[0,0]]", "single_coil", r#","state":1"#);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "no") > 4.99);
    // reverse DC on the coil resets at the operating point
    let c = latch("[[0,-5]]", "single_coil", r#","state":1"#);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "no") < 1e-5 && v(&op, "nc") > 4.99);
}

#[test]
fn relay_diags() {
    let r = net_unchecked(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], r#"{"vdrop":4,"vpick":3}"#),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
        ("R3", "res", &["nc", "0"], "{}"),
    ]);
    let d = errs(r);
    let e = d.iter().find(|d| d.code == codes::E_PARAM).expect("E_PARAM");
    assert_eq!(e.message, "K1 (relay) parameter vdrop = 4 must be below vpick = 3.");
    assert_eq!(e.parts, vec!["K1".to_string()]);
    let r = net_unchecked(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], r#"{"rcoil":-1}"#),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
        ("R3", "res", &["nc", "0"], "{}"),
    ]);
    let d = errs(r);
    assert!(d.iter().any(|d| d.code == codes::E_PARAM && d.message == "K1 parameter rcoil = -1 is out of range; allowed > 0."), "{d:#?}");
    // wrong pin count for the variant
    let r = net_unchecked(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &["c", "0", "com", "no"], "{}"),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
    ]);
    let d = errs(r);
    assert!(d.iter().any(|d| d.code == codes::E_MODEL && d.message.contains("K1 (relay) has 4 pins; this type needs 5")), "{d:#?}");
}

#[test]
fn relay_unknown_variant_and_overvoltage() {
    let mut c = net_unchecked(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":12}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], "{}"),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
        ("R3", "res", &["nc", "0"], "{}"),
    ])
    .unwrap();
    c.parts[2].variant = Some("triple".into());
    let d = validate(&c);
    let e = d.iter().find(|d| d.code == codes::E_PARAM).expect("variant diag");
    assert_eq!(e.message, "K1 (relay) variant triple is unknown; allowed spst_no, spst_nc, spdt, dpdt, 4pdt, reed.");
    // 12 V on a 5 V coil: warning, still simulates
    let c = net(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":12}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], "{}"),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
        ("R3", "res", &["nc", "0"], "{}"),
    ]);
    let op = analysis::op(&c).unwrap();
    let w = op.diags.iter().find(|d| d.code == codes::E_PARAM).expect("warning");
    assert!(!w.is_error());
    assert_eq!(w.message, "K1 coil sees 12 V, more than 1.5 x its rated vcoil = 5 V.");
}
