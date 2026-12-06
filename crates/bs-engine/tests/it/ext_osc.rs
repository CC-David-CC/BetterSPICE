//! xtal / resonator (BVD) and xo modules (DEVICES_EXT A14-A16).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;
use std::f64::consts::PI;

/// Frequency of the minimum of V(mid) in an AC sweep (series resonance).
fn ac_min(c: &Circuit, f0: f64, f1: f64, ppd: u32) -> f64 {
    let r = analysis::ac(c, "V1", f0, f1, ppd).unwrap();
    let s = r.get("V(mid)").unwrap();
    let k = (0..s.mag_db.len()).min_by(|&a, &b| s.mag_db[a].partial_cmp(&s.mag_db[b]).unwrap()).unwrap();
    r.f[k]
}

#[test]
fn xtal_series_resonance_bvd() {
    // fs = freq / (1 + cm / (2 (c0 + cl))) for the defaults (16 MHz, cm 7 fF, c0 3 pF, cl 18 pF)
    let fs = 16e6 / (1.0 + 7e-15 / (2.0 * 21e-12));
    let c = net(&[("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1}"#), ("R1", "res", &["in", "mid"], r#"{"r":10}"#), ("X1", "xtal", &["mid", "0"], "{}")]);
    let f = ac_min(&c, fs * (1.0 - 2e-5), fs * (1.0 + 2e-5), 20_000_000);
    assert!((f / fs - 1.0).abs() < 1e-6, "{f} vs {fs}");
    // at resonance the crystal is its ESR: V(mid) = 40 / 50
    let r = analysis::ac(&c, "V1", fs, fs, 1).unwrap();
    let m = 10f64.powf(r.get("V(mid)").unwrap().mag_db[0] / 20.0);
    assert!(close(m, 40.0 / 50.0, 2e-3), "{m}");
    // with the load capacitance cl in series it resonates at the nominal freq
    let c = net(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1}"#),
        ("R1", "res", &["in", "mid"], r#"{"r":10}"#),
        ("X1", "xtal", &["mid", "x"], "{}"),
        ("CL", "cap", &["x", "0"], r#"{"c":18e-12}"#),
        ("RX", "res", &["x", "0"], r#"{"r":1e9}"#),
    ]);
    let f = ac_min(&c, 16e6 * (1.0 - 2e-5), 16e6 * (1.0 + 2e-5), 20_000_000);
    assert!((f / 16e6 - 1.0).abs() < 2e-6, "{f}");
}

#[test]
fn xtal_ppm_and_32k_preset() {
    let fs = 32768.0 * (1.0 + 20e-6) / (1.0 + 2.5e-15 / (2.0 * (1.2e-12 + 12.5e-12)));
    let c = net(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1}"#),
        ("R1", "res", &["in", "mid"], r#"{"r":1000}"#),
        ("X1", "xtal", &["mid", "0"], r#"{"freq":32768,"cm":2.5e-15,"esr":50e3,"c0":1.2e-12,"cl":12.5e-12,"ppm":20}"#),
    ]);
    let f = ac_min(&c, fs * (1.0 - 1e-4), fs * (1.0 + 1e-4), 2_000_000);
    assert!((f / fs - 1.0).abs() < 2e-6, "{f} {fs}");
}

/// CMOS inverter Pierce oscillator around a 3-pin ceramic resonator.
#[test]
fn resonator_pierce_oscillates() {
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
    let w = analysis::tran(&c, 60e-6, 1e-8).unwrap();
    // rising crossings of the inverter input after it settled
    let ups: Vec<f64> = rising_crossings(&w, "V(in)", 2.5).into_iter().filter(|&t| t > 40e-6).collect();
    assert!(ups.len() > 50, "{} crossings", ups.len());
    let f = (ups.len() - 1) as f64 / (ups[ups.len() - 1] - ups[0]);
    // oscillates near freq with its built-in load caps (inverter loading shifts it slightly)
    assert!((f / 8e6 - 1.0).abs() < 5e-3, "{f}");
}

fn xo_circuit(variant: &str, params: &str, en: f64, vc: Option<f64>) -> Circuit {
    let ev = format!(r#"{{"v":{}}}"#, vc.unwrap_or(en));
    net_var(
        &[
            ("V1", "vdc", &["vdd", "0"], r#"{"v":3.3}"#),
            ("VE", "vdc", &["en", "0"], &ev),
            ("X1", "xo", &["en", "0", "out", "vdd"], params),
            ("RL", "res", &["out", "0"], r#"{"r":10e3}"#),
        ],
        &[("X1", variant)],
    )
}

#[test]
fn xo_square_frequency_and_enable() {
    let c = xo_circuit("xo", r#"{"freq":25e6,"startup":1e-7}"#, 3.3, None);
    let w = analysis::tran(&c, 2.1e-6, 1e-8).unwrap();
    let ups = rising_crossings(&w, "V(out)", 1.65);
    // powered at the operating point: running from t = 0 at 25 MHz
    let f = (ups.len() - 1) as f64 / (ups[ups.len() - 1] - ups[0]);
    assert!((f / 25e6 - 1.0).abs() < 1e-9, "{f}");
    // high level: 3.3 V through rout 30 into 10 k
    let vmax = wave(&w, "V(out)").iter().cloned().fold(0.0, f64::max);
    assert!(close(vmax, 3.3 * 10e3 / 10030.0, 1e-4), "{vmax}");
    // EN raised at 0.5 us: first edge after the start-up time
    let c = net_var(
        &[
            ("V1", "vdc", &["vdd", "0"], r#"{"v":3.3}"#),
            ("VE", "vpulse", &["en", "0"], r#"{"v1":0,"v2":3.3,"delay":0.5e-6,"rise":1e-9,"width":1,"period":2}"#),
            ("X1", "xo", &["en", "0", "out", "vdd"], r#"{"freq":25e6,"startup":1e-7}"#),
            ("RL", "res", &["out", "0"], r#"{"r":10e3}"#),
        ],
        &[("X1", "xo")],
    );
    let w = analysis::tran(&c, 1e-6, 1e-8).unwrap();
    let ups = rising_crossings(&w, "V(out)", 1.65);
    assert!(ups[0] > 0.6e-6 && ups[0] < 0.6e-6 + 2e-8, "{}", ups[0]);
    // EN low: tri-state
    let c = xo_circuit("xo", r#"{"freq":25e6,"startup":1e-7}"#, 0.0, None);
    let w = analysis::tran(&c, 1e-6, 1e-8).unwrap();
    assert!(wave(&w, "V(out)").iter().all(|v| v.abs() < 0.05));
}

#[test]
fn vcxo_pull_and_tcxo_clipped_sine() {
    // VC = VDD: +pull ppm
    let c = xo_circuit("vcxo", r#"{"freq":10e6,"startup":1e-7,"pull":100}"#, 0.0, Some(3.3));
    let w = analysis::tran(&c, 20e-6, 1e-8).unwrap();
    let mut ups = rising_crossings(&w, "V(out)", 1.65);
    // the last rising edge straddles tstop (its end breakpoint lies past the stop time, so the
    // final step is split and the ramp is sampled off its midpoint): measure on complete edges only
    ups.retain(|&t| t < 20e-6 - 5e-8);
    let f = (ups.len() - 1) as f64 / (ups[ups.len() - 1] - ups[0]);
    assert!((f / (10e6 * (1.0 + 100e-6)) - 1.0).abs() < 2e-7, "{f}");
    // tcxo: sine of vpp around VDD/2 behind rout
    let c = xo_circuit("tcxo", r#"{"freq":26e6,"startup":1e-7,"vpp":0.8}"#, 3.3, None);
    let w = analysis::tran(&c, 1e-6, 1e-9).unwrap();
    let s: Vec<f64> = w.t.iter().zip(wave(&w, "V(out)")).filter(|(t, _)| **t > 0.5e-6).map(|(_, v)| *v).collect();
    let (lo, hi) = s.iter().fold((f64::MAX, f64::MIN), |a, &v| (a.0.min(v), a.1.max(v)));
    let k = 10e3 / 10030.0;
    assert!(close(hi - lo, 0.8 * k, 1e-2), "{lo} {hi}");
    assert!(close(0.5 * (hi + lo), 1.65 * k, 1e-3));
    let _ = PI;
}

#[test]
fn xo_low_supply_warns() {
    let c = net_var(
        &[
            ("V1", "vpwl", &["vdd", "0"], r#"{"points":[[0,3.3],[1e-6,3.3],[2e-6,1.0]]}"#),
            ("X1", "xo", &["vdd", "0", "out", "vdd"], r#"{"freq":25e6,"startup":1e-7}"#),
            ("RL", "res", &["out", "0"], r#"{"r":10e3}"#),
        ],
        &[("X1", "xo")],
    );
    let w = analysis::tran(&c, 3e-6, 1e-8).unwrap();
    let d = w.diags.iter().find(|d| d.code == "W_SUPPLY").expect("W_SUPPLY");
    assert!(d.message.starts_with("X1 supply is 1.") && d.message.ends_with("V, below its minimum 1.6 V."), "{}", d.message);
}


/// 74HCU04 (unbuffered) Pierce oscillator around an 8 MHz ceramic resonator: the inverter is
/// biased linear by RF and oscillates at the resonator frequency (a buffered 74HC04 would
/// chatter instead). Unused gates have their inputs grounded.
#[test]
fn hcu04_pierce_oscillator() {
    let c = net_var(
        &[
            ("VDD", "vdc", &["vdd", "0"], r#"{"v":5}"#),
            ("U1", "logic", &["in", "out", "0", "o2", "0", "o3", "0", "o4", "0", "o5", "0", "o6", "0", "vdd"], "{}"),
            ("RF", "res", &["in", "out"], r#"{"r":1e6}"#),
            ("RD", "res", &["out", "xo"], r#"{"r":470}"#),
            ("Y1", "resonator", &["in", "0", "xo"], r#"{"i0":2e-3}"#),
        ],
        &[("Y1", "3pin"), ("U1", "u04")],
    );
    // linear bias at the operating point: input and output near VDD / 2
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "in") - 2.5).abs() < 0.2 && (v(&op, "out") - 2.5).abs() < 0.3, "{} {}", v(&op, "in"), v(&op, "out"));
    let w = analysis::tran(&c, 60e-6, 1e-8).unwrap();
    let ups: Vec<f64> = rising_crossings(&w, "V(in)", 2.5).into_iter().filter(|&t| t > 40e-6).collect();
    assert!(ups.len() > 50, "{} crossings", ups.len());
    let f = (ups.len() - 1) as f64 / (ups[ups.len() - 1] - ups[0]);
    assert!((f / 8e6 - 1.0).abs() < 5e-3, "{f}");
}
