//! relay / relay_latch against hand calculations (DEVICES_EXT A1, A2).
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
const TAU_C: f64 = 0.075 / 70.0;
const TOP: f64 = 5e-3;
const TREL: f64 = 3e-3;

/// Coil switched on at 1 ms for `width`; contact com at 5 V, no and nc loaded with 1 k.
fn spdt(width: f64, extra: &str) -> Circuit {
    let pulse = format!(r#"{{"v1":0,"v2":5,"delay":1e-3,"rise":1e-9,"fall":1e-9,"width":{width},"period":1}}"#);
    let kp = format!(r#"{{"vcoil":5{extra}}}"#);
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
    // pick: i = 5/70 (1 - e^-t/tau) reaches 0.75*5/70 after tau ln 4
    let t_pick = 1e-3 + TAU * 4f64.ln();
    // armature travels at 1/t_op: NC opens at a = 0.4, NO closes at the end of the travel, t_op after pick (DEVICES_EXT A1)
    let dn = falling(&w, "V(nc)", 2.5);
    let up = rising_crossings(&w, "V(no)", 2.5);
    assert_eq!((up.len(), dn.len()), (1, 1), "{up:?} {dn:?}");
    assert!((dn[0] - (t_pick + 0.4 * TOP)).abs() < 5e-6, "NC opens at {} want {}", dn[0], t_pick + 0.4 * TOP);
    assert!((up[0] - (t_pick + TOP)).abs() < 5e-6, "NO closes at {} want {}", up[0], t_pick + TOP);
    // release: i decays from 5/70 to 0.1*5/70 through L closed = 1.5 lcoil, after tau_c ln 10;
    // NO opens at a = 0.95 (0.05 t_rel), NC recloses at a = 0.4 (0.6 t_rel)
    let t_drop = 21e-3 + TAU_C * 10f64.ln();
    let off = falling(&w, "V(no)", 2.5);
    let nc_on = rising_crossings(&w, "V(nc)", 2.5);
    assert_eq!((off.len(), nc_on.len()), (1, 1));
    assert!((off[0] - (t_drop + 0.05 * TREL)).abs() < 5e-6, "NO opens at {} want {}", off[0], t_drop + 0.05 * TREL);
    assert!((nc_on[0] - (t_drop + 0.6 * TREL)).abs() < 5e-6, "NC closes at {} want {}", nc_on[0], t_drop + 0.6 * TREL);
    // closed contact: 5 V across 1 k + 0.05 ohm
    assert!(close(wave_at(&w, "V(no)", 15e-3), 5.0 * 1000.0 / 1000.05, 1e-6));
    assert!(wave_at(&w, "V(nc)", 15e-3).abs() < 1e-5);
    // coil current at the end of the pulse is 5/70
    assert!(close(wave_at(&w, "I(K1.coil+)", 20.9e-3), 5.0 / 70.0, 1e-3));
}

#[test]
fn relay_pulse_shorter_than_travel_reverses() {
    // 2 ms pulse: driven for ~2.6 ms, a reaches ~0.5 (NC opens) but never 1 (NO stays open)
    let c = spdt(2e-3, "");
    let w = analysis::tran(&c, 20e-3, 1e-4).unwrap();
    assert!(rising_crossings(&w, "V(no)", 2.5).is_empty());
    assert_eq!(falling(&w, "V(nc)", 2.5).len(), 1);
    assert!(wave_at(&w, "V(nc)", 19e-3) > 4.99);
    // a 0.5 ms pulse never reaches a = 0.4: NC stays closed
    let c = spdt(0.5e-3, r#","lcoil":0.005"#);
    let w = analysis::tran(&c, 20e-3, 1e-4).unwrap();
    assert!(wave(&w, "V(nc)").iter().all(|&v| v > 4.9));
}

#[test]
fn relay_pick_drop_hysteresis() {
    // slow triangle 0 -> 5 V in 100 ms -> 0 V at 200 ms: pick at 3.75 V, drop at 0.5 V
    let c = net(&[
        ("VC", "vpwl", &["c", "0"], r#"{"points":[[0,0],[0.1,5],[0.2,0]]}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], "{}"),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
        ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::tran(&c, 0.25, 1e-3).unwrap();
    // for a ramp i lags v by L/R
    let t_on = 0.075 + TAU + TOP;
    let t_off = 0.19 + TAU_C + 0.05 * TREL;
    let up = rising_crossings(&w, "V(no)", 2.5);
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!((up.len(), dn.len()), (1, 1), "{up:?} {dn:?}");
    assert!((up[0] - t_on).abs() < 3e-5, "{} vs {}", up[0], t_on);
    assert!((dn[0] - t_off).abs() < 3e-5, "{} vs {}", dn[0], t_off);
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
    let pulse = r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-9,"width":8e-3,"period":1}"#;
    let c = net_var(
        &[
            ("VC", "vpulse", &["c", "0"], pulse),
            ("K1", "relay", &["c", "0", "com", "nc"], "{}"),
            ("K2", "relay", &["c", "0", "com", "no2"], "{}"),
            ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
            ("R1", "res", &["nc", "0"], r#"{"r":1000}"#),
            ("R2", "res", &["no2", "0"], r#"{"r":1000}"#),
        ],
        &[("K1", "spst_nc"), ("K2", "reed")],
    );
    let w = analysis::tran(&c, 12e-3, 1e-4).unwrap();
    assert!(wave_at(&w, "V(nc)", 0.5e-3) > 4.9);
    let dn = falling(&w, "V(nc)", 2.5);
    assert!((dn[0] - (1e-3 + TAU * 4f64.ln() + 0.4 * TOP)).abs() < 5e-6, "{dn:?}");
    // reed: rcoil 500, lcoil 5 mH, t_op 0.5 ms, ron 0.15
    let tau_reed = 0.005 / 500.0;
    let up = rising_crossings(&w, "V(no2)", 2.5);
    assert!((up[0] - (1e-3 + tau_reed * 4f64.ln() + 0.5e-3)).abs() < 5e-6, "{up:?}");
    assert!(close(wave_at(&w, "V(no2)", 4e-3), 5.0 * 1000.0 / 1000.15, 1e-6));
}

#[test]
fn relay_4pdt_and_dpst_switch_all_poles() {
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
    let loads: Vec<(String, [String; 2])> = (1..=4)
        .flat_map(|k| [(format!("RA{k}"), [format!("no{k}"), "0".to_string()]), (format!("RB{k}"), [format!("nc{k}"), "0".to_string()])])
        .collect();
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
    let c = net_var(
        &[
            ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
            ("K1", "relay", &["c", "0", "com", "x1", "com", "x2"], "{}"),
            ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
            ("R1", "res", &["x1", "0"], r#"{"r":1000}"#),
            ("R2", "res", &["x2", "0"], r#"{"r":1000}"#),
        ],
        &[("K1", "dpst_no")],
    );
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "x1") > 4.99 && v(&op, "x2") > 4.99);
}

#[test]
fn relay_contact_bounce() {
    let c = spdt(20e-3, r#","bounce":1e-3"#);
    let w = analysis::tran(&c, 15e-3, 1e-4).unwrap();
    let up = rising_crossings(&w, "V(no)", 2.5);
    let dn = falling(&w, "V(no)", 2.5);
    let t_close = 1e-3 + TAU * 4f64.ln() + TOP;
    // close, then three bounce openings at 10 %, 45 %, 75 % of the window
    assert_eq!((up.len(), dn.len()), (4, 3), "{up:?} {dn:?}");
    for (k, f) in [0.10, 0.45, 0.75].iter().enumerate() {
        assert!((dn[k] - (t_close + f * 1e-3)).abs() < 5e-6, "{dn:?}");
    }
    assert!((up[3] - (t_close + 0.8e-3)).abs() < 5e-6, "{up:?}");
    assert!(wave_at(&w, "V(no)", t_close + 1.2e-3) > 4.99);
}

/// Coil fed from 5 V through a switch opened at 11 ms (a transistor driver).
fn switched(extra: &str) -> Circuit {
    let kp = format!(r#"{{"vcoil":5{extra}}}"#);
    net(&[
        ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
        ("VG", "vpulse", &["g", "0"], r#"{"v1":0,"v2":1,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":10e-3,"period":1}"#),
        ("S1", "vswitch", &["v5", "c", "g", "0"], r#"{"ron":0.01,"roff":1e6}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], &kp),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
        ("R1", "res", &["no", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":1000}"#),
    ])
}

#[test]
fn relay_suppression_diode_slows_release() {
    let w0 = analysis::tran(&switched(""), 30e-3, 1e-4).unwrap();
    let w1 = analysis::tran(&switched(r#","diode":1"#), 30e-3, 1e-4).unwrap();
    let off0 = falling(&w0, "V(no)", 2.5)[0];
    let off1 = falling(&w1, "V(no)", 2.5)[0];
    // without a diode the coil current collapses into the open switch (kV spike);
    // with it the current free-wheels with L/R (L closed = 75 mH, 70 ohm + diode drop)
    assert!(off0 < 11e-3 + 0.05 * TREL + 1e-4, "{off0}");
    assert!(off1 > off0 + 1e-3, "{off0} {off1}");
    let vmin0 = wave(&w0, "V(c)").iter().cloned().fold(f64::INFINITY, f64::min);
    let vmin1 = wave(&w1, "V(c)").iter().cloned().fold(f64::INFINITY, f64::min);
    assert!(vmin0 < -100.0 && vmin1 > -1.5, "{vmin0} {vmin1}");
}

fn latch(points: &str, variant: &str, extra: &str) -> Circuit {
    let vp = format!(r#"{{"points":{points}}}"#);
    let kp = format!(r#"{{"vcoil":5{extra}}}"#);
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

const TAU_L: f64 = 0.03 / 125.0;
const TOP_L: f64 = 3e-3;

#[test]
fn latch_single_coil_set_and_reset() {
    // +5 V for 20 ms at 10 ms (set), -5 V for 20 ms at 60 ms (reset)
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.03,5],[0.030001,0],[0.06,0],[0.060001,-5],[0.08,-5],[0.080001,0]]", "single_coil", "");
    let w = analysis::tran(&c, 0.1, 1e-4).unwrap();
    let t_set = 0.010 + 1e-6 + TAU_L * 4f64.ln() + 0.95 * TOP_L;
    let up = rising_crossings(&w, "V(no)", 2.5);
    assert_eq!(up.len(), 1, "{up:?}");
    assert!((up[0] - t_set).abs() < 5e-6, "{} vs {}", up[0], t_set);
    // stays set with the coil off
    assert!(wave_at(&w, "V(no)", 0.05) > 4.99);
    assert!(wave_at(&w, "I(K1.coil+)", 0.05).abs() < 1e-6);
    let t_reset = 0.060 + 1e-6 + TAU_L * 4f64.ln() + 0.05 * TOP_L;
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!(dn.len(), 1);
    assert!((dn[0] - t_reset).abs() < 5e-6, "{} vs {}", dn[0], t_reset);
    assert!(wave_at(&w, "V(nc)", 0.095) > 4.99);
    assert!(w.diags.is_empty(), "{:?}", w.diags);
}

#[test]
fn latch_short_pulse_falls_back_long_enough_finishes() {
    // 1 ms pulse: driven ~0.7 ms, a ~0.23 < 0.5: magnet pulls it back, no change
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.011,5],[0.011001,0]]", "single_coil", "");
    let w = analysis::tran(&c, 0.04, 1e-3).unwrap();
    assert!(wave(&w, "V(no)").iter().all(|&v| v < 0.01));
    assert!(wave_at(&w, "V(nc)", 0.039) > 4.99);
    // 2.5 ms pulse: a > 0.5 when the drive stops, the magnet finishes the set
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.0125,5],[0.012501,0]]", "single_coil", "");
    let w = analysis::tran(&c, 0.04, 1e-3).unwrap();
    assert_eq!(rising_crossings(&w, "V(no)", 2.5).len(), 1);
    assert!(wave_at(&w, "V(no)", 0.039) > 4.99);
    let d = w.diags.iter().find(|d| d.code == "W_LATCH_MARGIN").expect("margin warning");
    assert!(d.message.starts_with("K1 set on a 2.") && d.message.ends_with("pulse. Datasheet minimum is 10 ms."), "{}", d.message);
}

#[test]
fn latch_dual_coil() {
    let c = latch("[[0,0],[0.01,0],[0.010001,5],[0.03,5],[0.030001,0]]", "dual_coil", "");
    let w = analysis::tran(&c, 0.1, 1e-4).unwrap();
    let up = rising_crossings(&w, "V(no)", 2.5);
    let dn = falling(&w, "V(no)", 2.5);
    assert_eq!((up.len(), dn.len()), (1, 1), "{up:?} {dn:?}");
    assert!((up[0] - (0.010 + 1e-6 + TAU_L * 4f64.ln() + 0.95 * TOP_L)).abs() < 5e-6);
    assert!((dn[0] - (0.060 + 1e-6 + TAU_L * 4f64.ln() + 0.05 * TOP_L)).abs() < 5e-6);
    assert!(wave_at(&w, "V(no)", 0.05) > 4.99);
    // both coils at once: no movement, W_LATCH_BOTH
    let c = latch("[[0,0],[0.06,0],[0.060001,5],[0.08,5],[0.080001,0]]", "dual_coil", "");
    let w = analysis::tran(&c, 0.1, 1e-4).unwrap();
    assert!(wave(&w, "V(no)").iter().all(|&v| v < 0.01));
    assert!(w.diags.iter().any(|d| d.code == "W_LATCH_BOTH" && d.message.starts_with("Both coils of K1 are energised at t = 60")), "{:?}", w.diags);
}

#[test]
fn latch_initial_state_dc_and_lever() {
    let c = latch("[[0,0]]", "single_coil", r#","state":1"#);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "no") > 4.99);
    // reverse DC on the coil resets at the operating point
    let c = latch("[[0,-5]]", "single_coil", r#","state":1"#);
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "no") < 1e-5 && v(&op, "nc") > 4.99);
    // clicking the test lever toggles it in the live view and it holds
    let c = latch("[[0,0]]", "single_coil", "");
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1000.0);
    l.set_param("K1", "state", 1.0).unwrap();
    l.advance(1e-3, 1000.0);
    let f = l.frame();
    let i = f.net_names.iter().position(|n| n == "no").unwrap();
    assert!(f.node_v[i] > 4.99);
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
    assert!(d.iter().any(|d| d.code == codes::E_PARAM && d.message == "K1 parameter rcoil = -1 is out of range. Allowed values: > 0."), "{d:#?}");
    // wrong pin count for the variant
    let r = net_unchecked(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("K1", "relay", &["c", "0", "com", "no"], "{}"),
        ("R1", "res", &["com", "0"], "{}"),
        ("R2", "res", &["no", "0"], "{}"),
    ]);
    let d = errs(r);
    assert!(d.iter().any(|d| d.code == codes::E_MODEL && d.message.contains("K1 (relay) has 4 pins. This type needs 5")), "{d:#?}");
}

#[test]
fn relay_unknown_variant_and_ratings() {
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
    assert_eq!(e.message, "K1 (relay) variant triple is unknown. Allowed values: spdt, spst_no, spst_nc, dpst_no, dpdt, 4pdt, reed.");
    // 12 V on a 5 V coil and 12 A through the contact: W_RATING, still simulates
    let c = net(&[
        ("VC", "vdc", &["c", "0"], r#"{"v":12}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], "{}"),
        ("VS", "vdc", &["com", "0"], r#"{"v":12}"#),
        ("R2", "res", &["no", "0"], r#"{"r":1}"#),
        ("R3", "res", &["nc", "0"], "{}"),
    ]);
    let op = analysis::op(&c).unwrap();
    let ws: Vec<&str> = op.diags.iter().filter(|d| d.code == "W_RATING" && !d.is_error()).map(|d| d.message.as_str()).collect();
    assert!(ws.contains(&"K1 coil voltage 12 V exceeds 1.5 x vcoil = 7.5 V."), "{ws:?}");
    assert!(ws.iter().any(|m| *m == "K1 contact current 11.429 A exceeds imax = 10 A."), "{ws:?}");
}
