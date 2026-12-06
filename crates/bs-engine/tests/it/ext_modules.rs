//! pir, ultrasonic, touch, irrx, mic, rf parts, peltier, gas, ota.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;
use std::f64::consts::PI;

fn node(l: &Live, n: &str) -> f64 {
    let f = l.frame();
    f.node_v[f.net_names.iter().position(|x| x == n).unwrap()]
}

#[test]
fn pir_holds_after_motion() {
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("U1", "pir", &["v", "o", "0"], r#"{"t_hold":0.01}"#), ("R1", "res", &["o", "0"], r#"{"r":1e5}"#)]);
    let mut l = Live::new(&c).unwrap();
    assert!(node(&l, "o") < 0.01);
    l.set_param("U1", "motion", 1.0).unwrap();
    l.advance(1e-3, 1e9);
    assert!(close(node(&l, "o"), 3.3 * 1e5 / (1e5 + 100.0), 1e-3), "{}", node(&l, "o"));
    l.set_param("U1", "motion", 0.0).unwrap();
    l.advance(5e-3, 1e9);
    assert!(node(&l, "o") > 3.0);
    l.advance(10e-3, 1e9);
    assert!(node(&l, "o") < 0.01);
}

/// The PIR output comes from the module's 3.3 V regulator: 0 V with no supply (it was 3.3 V with VCC open or at 0 V),
/// VCC less the dropout below 3.5 V, 3.3 V above.
#[test]
fn pir_output_follows_its_supply() {
    for (vcc, want) in [(None, 0.0), (Some(0.0), 0.0), (Some(2.0), 1.8), (Some(5.0), 3.3), (Some(12.0), 3.3)] {
        let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![("U1", "pir", &["v", "o", "0"], r#"{"motion":1}"#), ("R1", "res", &["o", "0"], r#"{"r":1e5}"#)];
        let s = vcc.map(|v: f64| format!(r#"{{"v":{v}}}"#)).unwrap_or_default();
        if vcc.is_some() {
            parts.push(("V1", "vdc", &["v", "0"], &s));
        }
        let c = net(&parts);
        let r = analysis::tran(&c, 1e-3, 1e-5).unwrap_or_else(|d| panic!("{d:#?}"));
        let o = wave_at(&r, "V(o)", 1e-3);
        assert!((o - want * 1e5 / (1e5 + 100.0)).abs() < 1e-3, "VCC {vcc:?}: OUT {o} V, want {want} V");
        let l = Live::new(&c).unwrap();
        assert!((node(&l, "o") - want * 1e5 / (1e5 + 100.0)).abs() < 1e-3, "live, VCC {vcc:?}: OUT {} V", node(&l, "o"));
    }
}

#[test]
fn ultrasonic_echo_width() {
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":5}"#),
        ("VT", "vpulse", &["trig", "0"], r#"{"v1":0,"v2":5,"delay":1e-4,"rise":1e-7,"fall":1e-7,"width":12e-6,"period":1}"#),
        ("U1", "ultrasonic", &["v", "trig", "echo", "0"], r#"{"dist":0.5}"#),
        ("R1", "res", &["echo", "0"], r#"{"r":1e5}"#),
    ]);
    let w = analysis::tran(&c, 6e-3, 1e-5).unwrap();
    let up = rising_crossings(&w, "V(echo)", 2.5);
    let s = wave(&w, "V(echo)");
    let kd = (1..s.len()).find(|&k| s[k - 1] > 2.5 && s[k] <= 2.5).unwrap();
    let width = w.t[kd] - up[0];
    assert!((up[0] - (1e-4 + 12e-6 + 0.25e-3)).abs() < 5e-6, "{}", up[0]);
    assert!((width - 1.0 / 343.0).abs() < 5e-6, "{width}");
}

#[test]
fn touch_and_irrx() {
    // TTP223 direct mode (AHLB low, TOG low): Q follows the touch after t_resp
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
        ("U1", "touch", &["q", "0", "pad", "0", "v", "0"], r#"{"t_resp":1e-3}"#),
        ("R1", "res", &["q", "0"], r#"{"r":1e5}"#),
        ("R2", "res", &["pad", "0"], r#"{"r":1e6}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.set_param("U1", "touch", 1.0).unwrap();
    l.advance(0.5e-3, 1e9);
    assert!(node(&l, "q") < 0.1);
    l.advance(1e-3, 1e9);
    assert!(node(&l, "q") > 3.2);
    // IR receiver with a NEC code: low for the 9 ms leader at 10 ms
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("U1", "irrx", &["o", "0", "v"], r#"{"code":305419896}"#)]);
    let w = analysis::tran(&c, 0.08, 1e-4).unwrap();
    assert!(wave_at(&w, "V(o)", 5e-3) > 4.9);
    assert!(wave_at(&w, "V(o)", 15e-3) < 0.1);
    assert!(wave_at(&w, "V(o)", 21e-3) > 4.9);
    // 32 data bursts + leader + stop
    assert_eq!(rising_crossings(&w, "V(o)", 2.5).len(), 34);
}

#[test]
fn rf_attenuator_saw_antenna_rfamp() {
    let s21 = |part: &str, var: Option<&str>, f: f64, extra: &str| {
        let p = format!("{{{extra}}}");
        let parts: Vec<(&str, &str, &[&str], &str)> =
            vec![("V1", "vsin", &["s", "0"], r#"{"amp":1,"freq":1}"#), ("RS", "res", &["s", "in"], r#"{"r":50}"#), ("U1", part, &["in", "out", "0"], &p), ("RL", "res", &["out", "0"], r#"{"r":50}"#)];
        let c = match var {
            Some(v) => net_var(&parts, &[("U1", v)]),
            None => net(&parts),
        };
        let r = analysis::ac(&c, "V1", f, f, 1).unwrap();
        // matched: vout = 0.5 * S21
        2.0 * 10f64.powf(r.get("V(out)").unwrap().mag_db[0] / 20.0)
    };
    assert!(close(s21("attenuator", None, 1e6, ""), 10f64.powf(-0.5), 1e-3), "{}", s21("attenuator", None, 1e6, ""));
    // SAW filter: il at f0, -3 dB at f0 +- bw/2
    let f0 = 433.92e6;
    let at0 = s21("saw", None, f0, "");
    assert!(close(at0, 10f64.powf(-2.5 / 20.0), 2e-3), "{at0}");
    let edge = s21("saw", None, f0 + 0.5e6, "") / at0;
    assert!(close(edge, 0.5f64.sqrt(), 2e-2), "{edge}");
    // antenna: 50 ohm radiation resistance with +j 20 at f0
    let c = net(&[("I1", "idc", &["f", "0"], r#"{"i":0}"#), ("A1", "antenna", &["f"], r#"{"x":20}"#)]);
    let r = analysis::ac(&c, "I1", 2.45e9, 2.45e9, 1).unwrap();
    let z = 10f64.powf(r.get("V(f)").unwrap().mag_db[0] / 20.0);
    assert!(close(z, (50.0f64 * 50.0 + 400.0).sqrt(), 1e-3), "{z}");
    // RF amplifier: |S21| 15 dB: an ideal 1 mV source gives 10^(15/20) mV across the 50 ohm load
    let c = net(&[
        ("V5", "vdc", &["v", "0"], r#"{"v":5}"#),
        ("V1", "vsin", &["in", "0"], r#"{"amp":1e-3,"freq":1}"#),
        ("U1", "rfamp", &["in", "out", "v", "0"], "{}"),
        ("RL", "res", &["out", "0"], r#"{"r":50}"#),
    ]);
    let r = analysis::ac(&c, "V1", 1e8, 1e8, 1).unwrap();
    let g = 10f64.powf(r.get("V(out)").unwrap().mag_db[0] / 20.0);
    assert!(close(g, 10f64.powf(0.75), 1e-2), "{g}");
    let _ = PI;
}

#[test]
fn peltier_gas_ota() {
    // 1 A through the TEC: dT = rth (S T i - i^2 r / 2) = 1 * (0.05 * 300 - 1) = 14 K; v = r i + S dT
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":1}"#), ("P1", "peltier", &["a", "0"], "{}")]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "a"), 2.0 + 0.05 * 14.0, 1e-6), "{}", v(&op, "a"));
    // MQ sensor: warmed at 5 V on the heater, Rs = r0 (ppm / ppm0)^-k
    let c = net(&[
        ("VH", "vdc", &["h", "0"], r#"{"v":5}"#),
        ("VC", "vdc", &["c", "0"], r#"{"v":5}"#),
        ("U1", "gas", &["h", "0", "c", "s"], r#"{"ppm":1000,"r0":1e4,"ppm0":1000,"k":0.4}"#),
        ("RL", "res", &["s", "0"], r#"{"r":10000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "s"), 2.5, 1e-3), "{}", v(&op, "s"));
    // OTA: Iabc set by 1 mA into IABC, 10 mV input -> Iout = 1 mA tanh(10 mV / 2 VT) into 1 k
    let c = net(&[
        ("VP", "vdc", &["vp", "0"], r#"{"v":15}"#),
        ("VN", "vdc", &["vn", "0"], r#"{"v":-15}"#),
        ("VI", "vdc", &["ip", "0"], r#"{"v":0.01}"#),
        ("RB", "res", &["vp", "iabc"], r#"{"r":28800}"#),
        ("U1", "ota", &["ip", "0", "iabc", "o", "vp", "vn"], "{}"),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let k = op.part_ids.iter().position(|p| p == "U1").unwrap();
    let iabc = op.pin_i[k][2];
    let want = iabc * (0.01f64 / (2.0 * 0.025865)).tanh() * 1000.0;
    assert!(close(v(&op, "o"), want, 1e-2), "{} {want}", v(&op, "o"));
    assert!(iabc > 0.9e-3 && iabc < 1.1e-3, "{iabc}");
}

/// PDM MEMS microphone: 1 kHz tone at -6 dBFS (114 dB SPL, -26 dBFS sensitivity), 1.024 MHz
/// clock, LR low (data while CLK is high). The density of ones follows 0.5 (1 + 0.5 sin).
#[test]
fn pdm_mic_density_follows_the_tone() {
    let c = net_var(
        &[
            ("VD", "vdc", &["vdd", "0"], r#"{"v":1.8}"#),
            ("VC", "vpulse", &["clk", "0"], r#"{"v1":0,"v2":1.8,"delay":0,"rise":1e-8,"fall":1e-8,"width":4.783e-7,"period":9.765625e-7}"#),
            ("U1", "mic", &["vdd", "0", "clk", "data", "0"], r#"{"spl":114,"tone_f":1000}"#),
            ("RD", "res", &["data", "0"], r#"{"r":1e5}"#),
        ],
        &[("U1", "mems_pdm")],
    );
    let w = analysis::tran(&c, 1e-3, 1e-7).unwrap();
    let t_clk = 9.765625e-7;
    let density = |t0: f64, t1: f64| {
        let (mut n, mut ones) = (0, 0);
        let mut t = t0 - t0 % t_clk + 0.25 * t_clk;
        while t < t1 {
            n += 1;
            if wave_at(&w, "V(data)", t) > 0.9 {
                ones += 1;
            }
            t += t_clk;
        }
        ones as f64 / n as f64
    };
    let hi = density(0.2e-3, 0.3e-3);
    let lo = density(0.7e-3, 0.8e-3);
    assert!((hi - 0.75).abs() < 0.06 && (lo - 0.25).abs() < 0.06, "{hi} {lo}");
    // the second half of each clock period the line is released (pulled low by RD)
    assert!(wave_at(&w, "V(data)", 0.2e-3 + 0.75 * t_clk - (0.2e-3 % t_clk)) < 0.1);
}
