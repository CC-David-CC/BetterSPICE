//! Controller and driver ICs (DEVICES.md): gatedrv, hbridge, supervisor,
//! pwmctl (closed loops), ledctl, chgctl.
mod common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

type P<'a> = (&'a str, &'a str, &'a [&'a str], &'a str);

fn tran(parts: &[P], var: &[(&str, &str)], stop: f64, dt: f64) -> Waves {
    analysis::tran(&net_var(parts, var), stop, dt).unwrap_or_else(|d| panic!("{d:#?}"))
}
fn op_v(parts: &[P], var: &[(&str, &str)]) -> OpResult {
    analysis::op(&net_var(parts, var)).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
fn gatedrv_half_bridge_bootstrap_and_uvlo() {
    // UCC27282-style: HIN / LIN 100 kHz complementary, HS held low by the low-side load,
    // 100 nF bootstrap charged through the internal diode, 2.2 nF on each gate
    let parts: Vec<P> = vec![
        ("VD", "vdc", &["vdd", "0"], r#"{"v":12}"#),
        ("VH", "vpulse", &["hin", "0"], r#"{"v1":0,"v2":3.3,"delay":2e-6,"rise":1e-8,"fall":1e-8,"width":4e-6,"period":1e-5}"#),
        ("VL", "vpulse", &["lin", "0"], r#"{"v1":3.3,"v2":0,"delay":2e-6,"rise":1e-8,"fall":1e-8,"width":4e-6,"period":1e-5}"#),
        ("U1", "gatedrv", &["hin", "lin", "vdd", "0", "ho", "hs", "lo", "vb"], "{}"),
        ("CB", "cap", &["vb", "hs"], r#"{"c":1e-7}"#),
        ("RHS", "res", &["hs", "0"], r#"{"r":100}"#),
        ("CH", "cap", &["ho", "hs"], r#"{"c":2.2e-9}"#),
        ("CL", "cap", &["lo", "0"], r#"{"c":2.2e-9}"#),
    ];
    let w = tran(&parts, &[("U1", "half_bridge")], 40e-6, 2e-8);
    // at the op LIN is high: LO at VDD, bootstrap charged to VDD minus the diode
    let vboot = wave_at(&w, "V(vb)", 1e-6) - wave_at(&w, "V(hs)", 1e-6);
    assert!(vboot > 10.8 && vboot < 11.6, "boot {vboot}");
    assert!(wave_at(&w, "V(lo)", 1e-6) > 11.9);
    // HIN high (t = 2..6 us + period): HO - HS ~ VB - HS, LO low (propagation 20 ns + edge)
    let ho = wave_at(&w, "V(ho)", 15e-6) - wave_at(&w, "V(hs)", 15e-6);
    assert!(ho > 10.5, "ho {ho}");
    assert!(wave_at(&w, "V(lo)", 15e-6) < 0.1);
    assert!(wave_at(&w, "V(ho)", 19e-6) - wave_at(&w, "V(hs)", 19e-6) < 0.1);
    // the edges: 2.2 nF behind 5 ohm source -> 10-90 % in about 2.2 tau = 24 ns, after tpd 20 ns
    let up = rising_crossings(&w, "V(lo)", 6.0);
    let t50 = up.iter().find(|&&t| t > 15e-6).copied().unwrap();
    assert!(t50 > 16e-6 + 20e-9 && t50 < 16e-6 + 80e-9, "{t50}");
    // UVLO: VDD 3 V keeps both outputs low
    let mut low = parts.clone();
    low[0] = ("VD", "vdc", &["vdd", "0"], r#"{"v":3}"#);
    let w = tran(&low, &[("U1", "half_bridge")], 20e-6, 2e-8);
    assert!(wave(&w, "V(lo)").iter().all(|v| v.abs() < 0.05));
    assert!(w.t.iter().zip(wave(&w, "V(ho)")).all(|(_, v)| *v < 3.5));
}

#[test]
fn gatedrv_low_side_switches_a_mosfet() {
    let w = tran(
        &[
            ("VD", "vdc", &["vdd", "0"], r#"{"v":12}"#),
            ("VI", "vpulse", &["in", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":2e-6,"period":5e-6}"#),
            ("U1", "gatedrv", &["in", "vdd", "0", "g"], r#"{"src_a":4,"snk_a":4}"#),
            ("M1", "nmos", &["d", "g", "0", "0"], r#"{"vto":2,"kp":5}"#),
            ("RD", "res", &["vdd", "d"], r#"{"r":12}"#),
        ],
        &[("U1", "low")],
        10e-6,
        2e-8,
    );
    assert!(wave_at(&w, "V(g)", 2e-6) > 11.9 && wave_at(&w, "V(d)", 2e-6) < 0.2, "{}", wave_at(&w, "V(d)", 2e-6));
    assert!(wave_at(&w, "V(g)", 4.5e-6) < 0.05 && wave_at(&w, "V(d)", 4.5e-6) > 11.9);
}

#[test]
fn hbridge_truth_table_and_current_limit() {
    for (var, a, b, want) in [("in1_in2", 3.3, 0.0, 1.0), ("in1_in2", 0.0, 3.3, -1.0), ("in1_in2", 3.3, 3.3, 0.0), ("pwm_dir", 3.3, 3.3, 1.0), ("pwm_dir", 3.3, 0.0, -1.0), ("pwm_dir", 0.0, 3.3, 0.0)] {
        let (sa, sb) = (format!(r#"{{"v":{a}}}"#), format!(r#"{{"v":{b}}}"#));
        let op = op_v(
            &[
                ("VM", "vdc", &["vm", "0"], r#"{"v":12}"#),
                ("V1", "vdc", &["in1", "0"], &sa),
                ("V2", "vdc", &["in2", "0"], &sb),
                ("U1", "hbridge", &["vm", "0", "in1", "in2", "o1", "o2"], r#"{"rds_on":0.5}"#),
                ("RL", "res", &["o1", "o2"], r#"{"r":11}"#),
            ],
            &[("U1", var)],
        );
        let i = (v(&op, "o1") - v(&op, "o2")) / 11.0;
        assert!((i - want * 12.0 / 12.0).abs() < 2e-2, "{var} {a} {b}: {i}");
    }
    // current limit: 1 ohm motor + 1 mH from 12 V would draw 11 A; ilim 2 A chops it
    let w = tran(
        &[
            ("VM", "vdc", &["vm", "0"], r#"{"v":12}"#),
            ("V1", "vpulse", &["in1", "0"], r#"{"v1":0,"v2":3.3,"delay":1e-5,"rise":1e-7,"fall":1e-7,"width":1,"period":2}"#),
            ("U1", "hbridge", &["vm", "0", "in1", "0", "o1", "o2"], r#"{"rds_on":0.1,"ilim":2}"#),
            ("L1", "ind", &["o1", "m"], r#"{"l":1e-3}"#),
            ("R1", "res", &["m", "o2"], r#"{"r":1}"#),
        ],
        &[("U1", "in1_in2")],
        3e-3,
        1e-6,
    );
    let imax = wave(&w, "I(L1)").iter().cloned().fold(0.0, f64::max);
    assert!(imax < 2.3 && imax > 1.8, "{imax}");
}

#[test]
fn supervisor_reset_delay_and_window() {
    let w = tran(
        &[
            ("V1", "vpwl", &["vin", "0"], r#"{"points":[[0,0],[1e-3,3.3],[3e-3,3.3],[4e-3,2.5]]}"#),
            ("U1", "supervisor", &["vin", "0", "out"], r#"{"vth":2.93,"delay":2e-4}"#),
            ("RL", "res", &["out", "0"], r#"{"r":1e5}"#),
        ],
        &[("U1", "reset")],
        5e-3,
        1e-5,
    );
    // rising through 2.96 V at 0.897 ms -> high 0.2 ms later; falling through 2.93 V at 3.46 ms
    let up = rising_crossings(&w, "V(out)", 1.5);
    assert!(up.len() == 1 && (up[0] - (2.96 / 3.3 * 1e-3 + 2e-4)).abs() < 2e-5, "{up:?}");
    assert!(wave_at(&w, "V(out)", 3.4e-3) > 2.9 && wave_at(&w, "V(out)", 3.6e-3) < 0.05);
    // window: out high only between 2.93 and 3.22 V
    for (vin, hi) in [(2.5, false), (3.0, true), (3.5, false)] {
        let s = format!(r#"{{"v":{vin}}}"#);
        let op = op_v(&[("V1", "vdc", &["vin", "0"], &s), ("U1", "supervisor", &["vin", "0", "out"], "{}"), ("RL", "res", &["out", "0"], r#"{"r":1e5}"#)], &[("U1", "window")]);
        assert_eq!(v(&op, "out") > 1.0, hi, "{vin}");
    }
}

/// TL494-style voltage-mode buck 12 V -> 5 V at 1 A, 100 kHz: the error amplifier integrates
/// on 680 nF at COMP, the ramp comparator sets the duty, soft start 1 ms.
#[test]
fn pwmctl_vmode_buck_12_to_5() {
    let w = tran(
        &[
            ("V1", "vdc", &["in", "0"], r#"{"v":12}"#),
            ("U1", "pwmctl", &["in", "0", "fb", "comp", "0", "gate", "", "", ""], r#"{"fsw":1e5,"vref":0.8}"#),
            ("S1", "vswitch", &["in", "sw", "gate", "0"], r#"{"ron":0.05,"roff":1e7,"von":6,"voff":5}"#),
            ("D1", "diode", &["0", "sw"], r#"{"is":1e-8,"n":1.2}"#),
            ("L1", "ind", &["sw", "out"], r#"{"l":47e-6}"#),
            ("C1", "cap", &["out", "0"], r#"{"c":100e-6}"#),
            ("RL", "res", &["out", "0"], r#"{"r":5}"#),
            ("R1", "res", &["out", "fb"], r#"{"r":52500}"#),
            ("R2", "res", &["fb", "0"], r#"{"r":10000}"#),
            ("CC", "cap", &["comp", "0"], r#"{"c":6.8e-7}"#),
        ],
        &[("U1", "vmode")],
        8e-3,
        1e-6,
    );
    let vo = avg_between(&w, "V(out)", 7e-3, 8e-3);
    assert!(close(vo, 5.0, 1e-2), "{vo}");
    // switching at 100 kHz
    let n = rising_crossings(&w, "V(gate)", 6.0).iter().filter(|&&t| t > 7e-3).count();
    assert!((99..=101).contains(&n), "{n} cycles");
    // soft start: no overshoot beyond 10 %
    let vmax = wave(&w, "V(out)").iter().cloned().fold(0.0, f64::max);
    assert!(vmax < 5.5, "{vmax}");
}
