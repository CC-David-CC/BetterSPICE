use crate::common;
use bs_engine::analysis;
use common::*;

pub fn series<'a>(w: &'a bs_engine::Waves, name: &str) -> &'a [f64] {
    &w.get(name).unwrap_or_else(|| panic!("no series {name}: {:?}", w.series.iter().map(|s| &s.name).collect::<Vec<_>>())).values
}

pub fn at(w: &bs_engine::Waves, name: &str, t: f64) -> f64 {
    let s = series(w, name);
    let k = w.t.partition_point(|&x| x < t);
    if k == 0 {
        return s[0];
    }
    if k >= w.t.len() {
        return s[s.len() - 1];
    }
    let (t0, t1) = (w.t[k - 1], w.t[k]);
    s[k - 1] + (s[k] - s[k - 1]) * (t - t0) / (t1 - t0)
}

#[test]
fn rc_charge_matches_exponential() {
    let c = net(&[
        ("V1", "vpulse", &["in", "0"], r#"{"v1":0,"v2":1,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["in", "out"], r#"{"r":1000}"#),
        ("C1", "cap", &["out", "0"], r#"{"c":1e-6}"#),
    ]);
    let w = analysis::tran(&c, 5e-3, 1e-5).unwrap();
    for &t in &[0.5e-3, 1e-3, 2e-3, 4e-3] {
        let exp = 1.0 - (-t / 1e-3f64).exp();
        let got = at(&w, "V(out)", t);
        assert!((got - exp).abs() < 2e-3, "t {t}: {got} vs {exp}");
    }
    let i = at(&w, "I(C1)", 1e-3);
    let exp = (-1.0f64).exp() * 1e-3;
    assert!((i - exp).abs() < 2e-6, "{i} vs {exp}");
}

#[test]
fn rl_current_rise_and_dcr() {
    let c = net(&[
        ("V1", "vpulse", &["in", "0"], r#"{"v1":0,"v2":1,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["in", "a"], r#"{"r":90}"#),
        ("L1", "ind", &["a", "0"], r#"{"l":0.1,"dcr":10}"#),
    ]);
    let w = analysis::tran(&c, 5e-3, 1e-5).unwrap();
    let i = at(&w, "I(L1)", 1e-3);
    let exp = 0.01 * (1.0 - (-1.0f64).exp());
    assert!((i - exp).abs() < 2e-5, "{i} vs {exp}");
}

#[test]
fn source_waveforms() {
    use bs_engine::devices::sources::Wave;
    let w = Wave::Pulse { v1: 0.0, v2: 5.0, delay: 1e-6, rise: 1e-6, fall: 2e-6, width: 3e-6, period: 10e-6 };
    assert_eq!(w.value(0.5e-6), 0.0);
    assert!((w.value(1.5e-6) - 2.5).abs() < 1e-9);
    assert_eq!(w.value(3e-6), 5.0);
    assert!((w.value(6e-6) - 2.5).abs() < 1e-9);
    assert_eq!(w.value(9e-6), 0.0);
    assert!((w.next_breakpoint(1.2e-6) - 2e-6).abs() < 1e-15);
    let p = Wave::Pwl { pts: vec![(0.0, 0.0), (1e-3, 2.0), (2e-3, 2.0)], td: 0.0, rep: None };
    assert!((p.value(0.5e-3) - 1.0).abs() < 1e-12);
    assert_eq!(p.value(5e-3), 2.0);
    assert_eq!(p.next_breakpoint(0.2e-3), 1e-3);
    let s = Wave::Sin { amp: 2.0, freq: 50.0, offset: 1.0, phase: 90.0, delay: 0.0, theta: 0.0 };
    assert!((s.value(0.0) - 3.0).abs() < 1e-12);
    // a start delay holds the starting value, then the sine runs from its phase
    let d = Wave::Sin { amp: 2.0, freq: 50.0, offset: 1.0, phase: 0.0, delay: 5e-3, theta: 0.0 };
    assert_eq!(d.value(1e-3), 1.0);
    assert!((d.value(10e-3) - 3.0).abs() < 1e-9);
    assert!(d.has_breakpoints() && d.next_breakpoint(0.0) == 5e-3);
}

#[test]
fn current_source_into_resistor() {
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":2e-3}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - 2.0).abs() < 1e-9, "{:?} {:?}", op.net_names, op.node_v);
}

#[test]
fn switch_on_off() {
    let mk = |closed: u8| {
        let p = format!(r#"{{"closed":{closed},"ron":1,"roff":1e6}}"#);
        net(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("S1", "switch", &["a", "b"], &p), ("R1", "res", &["b", "0"], r#"{"r":9}"#)])
    };
    let on = analysis::op(&mk(1)).unwrap();
    assert!((v(&on, "b") - 9.0).abs() < 1e-9);
    let off = analysis::op(&mk(0)).unwrap();
    assert!((v(&off, "b") - 10.0 * 9.0 / (1e6 + 9.0)).abs() < 1e-9);
}

#[test]
fn vswitch_thresholds() {
    let mk = |vc: f64| {
        let p = format!(r#"{{"v":{vc}}}"#);
        net(&[
            ("V1", "vdc", &["a", "0"], r#"{"v":10}"#),
            ("VC", "vdc", &["c", "0"], &p),
            ("S1", "vswitch", &["a", "b", "c", "0"], r#"{"von":2,"voff":1,"ron":1,"roff":1e6}"#),
            ("R1", "res", &["b", "0"], r#"{"r":9}"#),
        ])
    };
    assert!((v(&analysis::op(&mk(3.0)).unwrap(), "b") - 9.0).abs() < 1e-9);
    assert!(v(&analysis::op(&mk(0.0)).unwrap(), "b") < 1e-3);
    let mid = v(&analysis::op(&mk(1.5)).unwrap(), "b");
    assert!((mid - 10.0 * 9.0 / 1009.0).abs() < 1e-6, "{mid}");
}

#[test]
fn zener_breakdown_at_bv() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":12}"#),
        ("R1", "res", &["in", "k"], r#"{"r":1000}"#),
        ("D1", "diode", &["0", "k"], r#"{"bv":5.1,"ibv":1e-3}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let vz = v(&op, "k");
    assert!(vz > 5.1 && vz < 5.25, "{vz}");
}

#[test]
fn led_drop() {
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":5}"#), ("R1", "res", &["in", "a"], r#"{"r":150}"#), ("D1", "led", &["a", "0"], "{}")]);
    let op = analysis::op(&c).unwrap();
    let va = v(&op, "a");
    assert!(va > 1.8 && va < 2.3, "{va}");
}

#[test]
fn npn_common_emitter_bias() {
    let c = net(&[
        ("VB", "vdc", &["bb", "0"], r#"{"v":1}"#),
        ("VC", "vdc", &["cc", "0"], r#"{"v":10}"#),
        ("RB", "res", &["bb", "b"], r#"{"r":10000}"#),
        ("RC", "res", &["cc", "c"], r#"{"r":1000}"#),
        ("Q1", "npn", &["c", "b", "0"], r#"{"is":1e-14,"bf":100}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let vb = v(&op, "b");
    let vc = v(&op, "c");
    let ib = (1.0 - vb) / 1e4;
    let ic = (10.0 - vc) / 1e3;
    assert!((ic / ib - 100.0).abs() < 0.5, "beta {}", ic / ib);
    let vt = bs_engine::num::VT;
    let ic_em = 1e-14 * ((vb / vt).exp() - 1.0);
    assert!((ic - ic_em).abs() / ic < 1e-3, "{ic} {ic_em}");
}

#[test]
fn pnp_mirror_of_npn() {
    let c = net(&[
        ("VB", "vdc", &["bb", "0"], r#"{"v":-1}"#),
        ("VC", "vdc", &["cc", "0"], r#"{"v":-10}"#),
        ("RB", "res", &["bb", "b"], r#"{"r":10000}"#),
        ("RC", "res", &["cc", "c"], r#"{"r":1000}"#),
        ("Q1", "pnp", &["c", "b", "0"], r#"{"is":1e-14,"bf":100}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let ib = (-1.0 - v(&op, "b")) / 1e4;
    let ic = (-10.0 - v(&op, "c")) / 1e3;
    assert!((ic / ib - 100.0).abs() < 0.5);
}

#[test]
fn nmos_saturation_square_law() {
    let c = net(&[
        ("VG", "vdc", &["g", "0"], r#"{"v":4}"#),
        ("VD", "vdc", &["dd", "0"], r#"{"v":10}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":100}"#),
        ("M1", "nmos", &["d", "g", "0"], r#"{"vto":2,"kp":0.01,"lambda":0}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let id = (10.0 - v(&op, "d")) / 100.0;
    assert!((id - 0.02).abs() < 1e-6, "{id}");
}

#[test]
fn nmos_triode_and_pmos() {
    let c = net(&[
        ("VG", "vdc", &["g", "0"], r#"{"v":10}"#),
        ("VD", "vdc", &["dd", "0"], r#"{"v":1}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":10}"#),
        ("M1", "nmos", &["d", "g", "0"], r#"{"vto":2,"kp":0.1,"lambda":0}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let vd = v(&op, "d");
    let id = (1.0 - vd) / 10.0;
    let exp = 0.1 * vd * (8.0 - 0.5 * vd);
    assert!((id - exp).abs() < 1e-6 * id.abs() + 1e-9, "{id} {exp}");
    let c = net(&[
        ("VG", "vdc", &["g", "0"], r#"{"v":-4}"#),
        ("VD", "vdc", &["dd", "0"], r#"{"v":-10}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":100}"#),
        ("M1", "pmos", &["d", "g", "0"], r#"{"vto":-2,"kp":0.01,"lambda":0}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let id = (-10.0 - v(&op, "d")) / 100.0;
    assert!((id + 0.02).abs() < 1e-6, "{id}");
}

#[test]
fn mos_depletion_and_body_diode() {
    let mut c = net(&[
        ("VD", "vdc", &["dd", "0"], r#"{"v":10}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":100}"#),
        ("M1", "nmos", &["d", "0", "0"], r#"{"vto":2,"kp":0.01,"lambda":0}"#),
    ]);
    c.parts.iter_mut().find(|p| p.id == "M1").unwrap().variant = Some("dep".into());
    let op = analysis::op(&c).unwrap();
    let id = (10.0 - v(&op, "d")) / 100.0;
    assert!((id - 0.02).abs() < 1e-6, "dep {id}");
    let mut c = net(&[
        ("VD", "vdc", &["dd", "0"], r#"{"v":-5}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":100}"#),
        ("M1", "nmos", &["d", "0", "0"], r#"{"bodyDiode":1}"#),
    ]);
    c.parts.iter_mut().find(|p| p.id == "M1").unwrap().variant = Some("power".into());
    let op = analysis::op(&c).unwrap();
    assert!(v(&op, "d") < -0.4 && v(&op, "d") > -0.9, "{}", v(&op, "d"));
}

#[test]
fn jfet_saturation() {
    let c = net(&[
        ("VD", "vdc", &["dd", "0"], r#"{"v":10}"#),
        ("RD", "res", &["dd", "d"], r#"{"r":1000}"#),
        ("J1", "njf", &["d", "0", "0"], r#"{"vto":-2,"beta":1e-3}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let id = (10.0 - v(&op, "d")) / 1000.0;
    assert!((id - 4e-3).abs() < 1e-8, "{id}");
}

#[test]
fn controlled_sources() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":0.5}"#),
        ("R0", "res", &["in", "0"], "{}"),
        ("E1", "vcvs", &["o1", "0", "in", "0"], r#"{"gain":4}"#),
        ("R1", "res", &["o1", "0"], "{}"),
        ("G1", "vccs", &["0", "o2", "in", "0"], r#"{"gm":0.01}"#),
        ("R2", "res", &["o2", "0"], r#"{"r":100}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "o1") - 2.0).abs() < 1e-9);
    // G1: 5 mA flows from + (gnd) through the part to - (o2): o2 rises to +0.5 V
    assert!((v(&op, "o2") - 0.5).abs() < 1e-9, "{}", v(&op, "o2"));
}

#[test]
fn transformer_ratio() {
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":1000}"#),
        ("T1", "xfmr", &["p", "0", "s", "0"], r#"{"lp":0.1,"ratio":0.5,"k":0.9999}"#),
        ("RL", "res", &["s", "0"], r#"{"r":1e4}"#),
        ("RG", "res", &["s", "0"], r#"{"r":1e9}"#),
    ]);
    let w = analysis::tran(&c, 3e-3, 1e-6).unwrap();
    let vs = series(&w, "V(s)");
    let peak = vs.iter().cloned().fold(0.0f64, |a, b| a.max(b.abs()));
    assert!((peak - 5.0).abs() < 0.1, "{peak}");
}

#[test]
fn ac_rc_lowpass() {
    let c = net(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("R1", "res", &["in", "out"], r#"{"r":1000}"#),
        ("C1", "cap", &["out", "0"], r#"{"c":1e-6}"#),
    ]);
    let fc = 1.0 / (2.0 * std::f64::consts::PI * 1e-3);
    let r = analysis::ac(&c, "V1", fc, fc, 1).unwrap();
    let s = r.get("V(out)").unwrap();
    assert!((s.mag_db[0] + 3.0103).abs() < 1e-3, "{}", s.mag_db[0]);
    assert!((s.phase_deg[0] + 45.0).abs() < 1e-3);
    let r = analysis::ac(&c, "V1", 10.0, 1e5, 10).unwrap();
    assert_eq!(r.f.len(), 41);
}

#[test]
fn ac_rlc_resonance() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":0}"#),
        ("R1", "res", &["in", "a"], r#"{"r":10}"#),
        ("L1", "ind", &["a", "b"], r#"{"l":1e-3}"#),
        ("C1", "cap", &["b", "0"], r#"{"c":1e-6}"#),
        ("RB", "res", &["b", "0"], r#"{"r":1e12}"#),
    ]);
    let f0 = 1.0 / (2.0 * std::f64::consts::PI * (1e-3f64 * 1e-6).sqrt());
    let r = analysis::ac(&c, "V1", f0, f0, 1).unwrap();
    let q: f64 = (1e-3f64 / 1e-6).sqrt() / 10.0;
    let got = r.get("V(b)").unwrap().mag_db[0];
    assert!((got - 20.0 * q.log10()).abs() < 1e-3, "{got}");
}

#[test]
fn dc_sweep_diode() {
    let c = net(&[("V1", "vdc", &["in", "0"], "{}"), ("R1", "res", &["in", "a"], r#"{"r":100}"#), ("D1", "diode", &["a", "0"], "{}")]);
    let w = analysis::dc_sweep(&c, "V1", 0.0, 5.0, 0.5).unwrap();
    assert_eq!(w.t.len(), 11);
    let va = series(&w, "V(a)");
    assert!(va[0].abs() < 1e-9 && va[10] > 0.6 && va[10] < 0.8);
    assert!(va.windows(2).all(|p| p[1] >= p[0]));
}

#[test]
fn cap_ic_and_esr() {
    let c = net(&[("C1", "cap", &["a", "0"], r#"{"c":1e-6,"ic":5}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let w = analysis::tran(&c, 2e-3, 1e-5).unwrap();
    // ngspice uic: no t = 0 point; the first step starts from the capacitor's 5 V
    assert!(w.t[0] > 0.0 && (w.get("V(a)").unwrap().values[0] - 5.0).abs() < 1e-2);
    let exp = 5.0 * (-1.0f64).exp();
    assert!((at(&w, "V(a)", 1e-3) - exp).abs() < 0.01, "{}", at(&w, "V(a)", 1e-3));
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":1}"#), ("C1", "cap", &["in", "0"], r#"{"c":1e-6,"esr":1}"#)]);
    analysis::op(&c).unwrap();
}
