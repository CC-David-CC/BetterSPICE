//! Every ext device in the live view: pin currents obey KCL at every frame,
//! readouts are published with their names, nothing stops the simulation.
use crate::common;
use bs_engine::*;
use common::*;

fn run(c: &Circuit, t: f64, id: &str, names: &[&str]) -> Frame {
    let mut l = Live::new(c).unwrap_or_else(|d| panic!("{id}: {d:#?}"));
    let k = c.part_index(id).unwrap();
    assert_eq!(l.frame().extra_names[k], names.iter().map(|s| s.to_string()).collect::<Vec<_>>(), "{id} readout names");
    for _ in 0..20 {
        let r = l.advance(t / 20.0, 1e9);
        assert!(!r.stopped, "{id}: {:#?}", r.diags);
        let f = l.frame();
        for (pi, p) in c.parts.iter().enumerate() {
            let s: f64 = f.pin_i[pi].iter().sum();
            let scale = f.pin_i[pi].iter().fold(1e-9f64, |m, &x| m.max(x.abs()));
            assert!(s.abs() <= 1e-6 * scale + 1e-12, "{} ({}) pins sum to {s} A at t = {}: {:?}", p.id, p.kind, f.t, f.pin_i[pi]);
        }
        assert!(f.extra[k].iter().all(|v| v.is_finite()), "{id}: {:?}", f.extra[k]);
    }
    l.frame().clone()
}

#[test]
fn kcl_relays_switches_ssr() {
    let c = net(&[
        ("VC", "vpulse", &["c", "0"], r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-6,"width":5e-3,"period":20e-3}"#),
        ("K1", "relay", &["c", "0", "com", "no", "nc"], r#"{"diode":1}"#),
        ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
        ("R1", "res", &["no", "0"], r#"{"r":100}"#),
        ("R2", "res", &["nc", "0"], r#"{"r":100}"#),
    ]);
    run(&c, 40e-3, "K1", &["state", "a", "i_coil"]);
    let c = net_var(
        &[
            ("VC", "vpulse", &["c", "0"], r#"{"v1":-5,"v2":5,"delay":1e-3,"rise":1e-6,"width":15e-3,"period":30e-3}"#),
            ("K1", "relay_latch", &["c", "0", "com", "no", "nc", "com", "no2", "nc2"], "{}"),
            ("VS", "vdc", &["com", "0"], r#"{"v":5}"#),
            ("R1", "res", &["no", "0"], r#"{"r":100}"#),
            ("R2", "res", &["nc", "0"], r#"{"r":100}"#),
            ("R3", "res", &["no2", "0"], r#"{"r":100}"#),
            ("R4", "res", &["nc2", "0"], r#"{"r":100}"#),
        ],
        &[("K1", "single_coil_2p")],
    );
    run(&c, 60e-3, "K1", &["state", "a", "i_coil"]);
    let c = net_var(
        &[("VS", "vdc", &["c", "0"], r#"{"v":5}"#), ("S1", "sw", &["c", "a1", "b1", "c", "a2", "b2"], r#"{"state":1}"#), ("R1", "res", &["a1", "0"], "{}"), ("R2", "res", &["b2", "0"], "{}"), ("R3", "res", &["b1", "a2"], "{}")],
        &[("S1", "dpdt")],
    );
    run(&c, 1e-3, "S1", &["state"]);
    let c = net_var(
        &[
            ("VI", "vpulse", &["vi", "0"], r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-6,"width":10e-3,"period":20e-3}"#),
            ("RI", "res", &["vi", "i"], r#"{"r":390}"#),
            ("K1", "ssr", &["i", "0", "o1", "o2"], "{}"),
            ("VL", "vsin", &["vl", "0"], r#"{"amp":325,"freq":50}"#),
            ("RL", "res", &["vl", "o1"], r#"{"r":100}"#),
            ("RG", "res", &["o2", "0"], r#"{"r":1}"#),
        ],
        &[("K1", "ac")],
    );
    run(&c, 40e-3, "K1", &["state"]);
}

#[test]
fn kcl_opto_amux() {
    let c = net_var(
        &[
            ("VI", "vpulse", &["vi", "0"], r#"{"v1":0,"v2":5,"delay":1e-5,"rise":1e-8,"width":5e-5,"period":1e-4}"#),
            ("RI", "res", &["vi", "a"], r#"{"r":390}"#),
            ("U1", "opto", &["a", "0", "c", "0"], "{}"),
            ("V1", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("RC", "res", &["v5", "c"], r#"{"r":1000}"#),
        ],
        &[("U1", "darlington")],
    );
    run(&c, 2e-4, "U1", &["if", "ic"]);
    let c = net_var(
        &[
            ("VI", "vpulse", &["vi", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"width":5e-6,"period":1e-5}"#),
            ("RI", "res", &["vi", "a"], r#"{"r":390}"#),
            ("U1", "opto", &["a", "0", "v5", "o", "0", "en"], "{}"),
            ("RE", "res", &["en", "0"], r#"{"r":1e9}"#),
            ("V1", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("RL", "res", &["v5", "o"], r#"{"r":350}"#),
        ],
        &[("U1", "logic")],
    );
    run(&c, 2e-5, "U1", &["if", "state"]);
    let mut pins: Vec<&str> = vec!["y0", "y1", "y2", "y3", "y4", "y5", "y6", "y7", "z", "s0", "0", "0", "0", "vdd", "0", "0"];
    pins[10] = "0";
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![
        ("VD", "vdd", &["vdd", "0"], ""),
        ("U1", "amux", &pins, "{}"),
        ("VS", "vpulse", &["s0", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"width":5e-6,"period":1e-5}"#),
        ("RZ", "res", &["z", "0"], r#"{"r":1000}"#),
    ];
    parts[0] = ("VD", "vdc", &["vdd", "0"], r#"{"v":5}"#);
    let ys = ["y0", "y1", "y2", "y3", "y4", "y5", "y6", "y7"];
    let ids = ["V0", "V1", "V2", "V3", "V4", "V5", "V6", "V7"];
    let vals = [r#"{"v":0.5}"#, r#"{"v":1}"#, r#"{"v":1.5}"#, r#"{"v":2}"#, r#"{"v":2.5}"#, r#"{"v":3}"#, r#"{"v":3.5}"#, r#"{"v":4}"#];
    let pinsets: Vec<[&str; 2]> = ys.iter().map(|y| [*y, "0"]).collect();
    for k in 0..8 {
        parts.push((ids[k], "vdc", &pinsets[k], vals[k]));
    }
    let c = net_var(&parts, &[("U1", "1x8")]);
    run(&c, 2e-5, "U1", &["ch"]);
}

#[test]
fn kcl_thermal_osc_motors() {
    let c = net_var(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("RL", "res", &["a", "b"], r#"{"r":10}"#), ("F1", "fuse", &["b", "0"], "{}")], &[("F1", "slow")]);
    run(&c, 1e-3, "F1", &["w", "blown"]);
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("RL", "res", &["a", "b"], r#"{"r":10}"#), ("F1", "pptc", &["b", "0"], "{}")]);
    run(&c, 1e-3, "F1", &["T", "r", "tripped"]);
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("RL", "res", &["a", "b"], r#"{"r":10}"#), ("T1", "ntc", &["b", "0"], "{}")]);
    run(&c, 1e-3, "T1", &["T", "r"]);
    let c = net(&[("X1", "tcouple", &["a", "0"], "{}"), ("RL", "res", &["a", "0"], r#"{"r":1000}"#)]);
    run(&c, 1e-3, "X1", &["emf"]);
    let c = net_var(
        &[
            ("VDD", "vdc", &["vdd", "0"], r#"{"v":5}"#),
            ("MP", "pmos", &["out", "in", "vdd", "vdd"], r#"{"vto":-1,"kp":2e-3}"#),
            ("MN", "nmos", &["out", "in", "0", "0"], r#"{"vto":1,"kp":2e-3}"#),
            ("RF", "res", &["in", "out"], r#"{"r":1e6}"#),
            ("RD", "res", &["out", "xo"], r#"{"r":470}"#),
            ("Y1", "resonator", &["in", "0", "xo"], r#"{"i0":2e-3}"#),
        ],
        &[("Y1", "3pin")],
    );
    run(&c, 2e-6, "Y1", &["f_osc", "p_drive"]);
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("X1", "xo", &["v", "0", "o", "v"], r#"{"freq":1e6}"#), ("RL", "res", &["o", "0"], r#"{"r":1000}"#)]);
    run(&c, 5e-6, "X1", &["f"]);
    let c = net(&[("V1", "vpwl", &["p", "0"], r#"{"points":[[0,0],[1e-3,12]]}"#), ("M1", "dcmotor", &["p", "0"], r#"{"ripple":0.1}"#)]);
    run(&c, 0.02, "M1", &["rpm", "torque", "p_mech", "eff", "angle", "back_emf"]);
    let c = net(&[("VA", "vdc", &["a", "0"], r#"{"v":2.8}"#), ("VB", "vpwl", &["b", "0"], r#"{"points":[[0,0],[1e-3,2.8]]}"#), ("M1", "stepper", &["a", "0", "b", "0"], "{}")]);
    run(&c, 0.01, "M1", &["angle", "rpm", "step", "torque"]);
    let c = net(&[("V1", "vpwl", &["p", "0"], r#"{"points":[[0,0],[1e-3,12]]}"#), ("L1", "solenoid", &["p", "0"], "{}")]);
    run(&c, 0.03, "L1", &["x", "state", "force", "speed"]);
    let c = net(&[
        ("VS", "vpulse", &["sig", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":1e-6,"fall":1e-6,"width":2e-3,"period":20e-3}"#),
        ("V5", "vdc", &["vcc", "0"], r#"{"v":5}"#),
        ("M1", "servo", &["sig", "vcc", "0"], "{}"),
    ]);
    run(&c, 0.05, "M1", &["angle", "target"]);
    let c = net(&[("V1", "vsin", &["a", "0"], r#"{"amp":2,"freq":440}"#), ("X1", "speaker", &["a", "0"], "{}")]);
    run(&c, 0.01, "X1", &["p", "spl"]);
    let c = net_var(&[("V1", "vsin", &["a", "0"], r#"{"amp":5,"freq":4000}"#), ("X1", "buzzer", &["a", "0"], "{}")], &[("X1", "piezo")]);
    run(&c, 0.002, "X1", &["spl", "f"]);
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("RA", "res", &["v", "a"], r#"{"r":10e3}"#), ("RB", "res", &["v", "b"], r#"{"r":10e3}"#), ("E1", "encoder", &["a", "0", "b"], r#"{"rpm":30}"#)]);
    run(&c, 0.1, "E1", &["pos", "angle"]);
}
