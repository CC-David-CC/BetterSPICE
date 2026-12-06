//! Live-view throughput with a mix of ext devices (run: cargo test --release --test ext_perf -- --ignored --nocapture).
use crate::common;
use bs_engine::*;
use common::*;

#[test]
#[ignore]
fn live_throughput_mixed_ext_devices() {
    let c = net_var(
        &[
            ("V5", "vdc", &["v5", "0"], r#"{"v":5}"#),
            ("V12", "vdc", &["v12", "0"], r#"{"v":12}"#),
            ("VC", "vpulse", &["clk", "0"], r#"{"v1":0,"v2":5,"delay":1e-4,"rise":1e-7,"fall":1e-7,"width":5e-4,"period":1e-3}"#),
            ("U1", "logic", &["qb", "qc", "qd", "qe", "qf", "qg", "qh", "0", "qhp", "v5", "clk", "clk", "0", "clk", "qa", "v5"], "{}"),
            ("U2", "darr", &["qa", "qb", "0", "0", "0", "0", "0", "0", "v12", "", "", "", "", "", "o2", "o1"], "{}"),
            ("K1", "relay", &["v12", "o1", "com", "no", "nc"], r#"{"vcoil":12,"rcoil":400}"#),
            ("VS", "vdc", &["com", "0"], r#"{"v":12}"#),
            ("M1", "dcmotor", &["no", "0"], "{}"),
            ("R1", "res", &["nc", "0"], r#"{"r":100}"#),
            ("RO", "res", &["v12", "o2"], r#"{"r":120}"#),
        ],
        &[("U1", "595"), ("U2", "uln2003")],
    );
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-5);
    let t0 = std::time::Instant::now();
    let mut steps = 0u64;
    while l.frame().t < 0.2 {
        let r = l.advance(0.01, 1e9);
        assert!(!r.stopped, "{:?}", r.diags);
        steps += r.steps as u64;
    }
    let ms = t0.elapsed().as_secs_f64() * 1e3;
    println!("{steps} steps in {ms:.1} ms: {:.0} steps/ms, sim/wall = {:.2}", steps as f64 / ms, 0.2 / (ms * 1e-3));
}

fn bench(name: &str, c: &Circuit, t_end: f64) {
    let mut l = Live::new(c).unwrap();
    l.set_dt(1e-5);
    let t0 = std::time::Instant::now();
    let mut steps = 0u64;
    let mut it0 = 0;
    while l.frame().t < t_end {
        let r = l.advance(t_end / 20.0, 1e9);
        assert!(!r.stopped, "{:?}", r.diags);
        steps += r.steps as u64;
        it0 += l.frame().iters;
    }
    let ms = t0.elapsed().as_secs_f64() * 1e3;
    println!("{name}: {steps} steps in {ms:.1} ms: {:.0} steps/ms ({it0})", steps as f64 / ms);
}

#[test]
#[ignore]
fn live_throughput_per_device() {
    let clk = r#"{"v1":0,"v2":5,"delay":1e-4,"rise":1e-7,"fall":1e-7,"width":5e-4,"period":1e-3}"#;
    bench("rc only", &net(&[("VC", "vpulse", &["clk", "0"], clk), ("R1", "res", &["clk", "a"], r#"{"r":1000}"#), ("C1", "cap", &["a", "0"], r#"{"c":1e-7}"#)]), 0.1);
    bench("595", &net_var(&[("V5", "vdc", &["v5", "0"], r#"{"v":5}"#), ("VC", "vpulse", &["clk", "0"], clk), ("U1", "logic", &["qb", "qc", "qd", "qe", "qf", "qg", "qh", "0", "qhp", "v5", "clk", "clk", "0", "clk", "qa", "v5"], "{}")], &[("U1", "595")]), 0.1);
    bench("uln2003", &net_var(&[("V12", "vdc", &["v12", "0"], r#"{"v":12}"#), ("VC", "vpulse", &["clk", "0"], clk), ("U2", "darr", &["clk", "0", "0", "0", "0", "0", "0", "0", "v12", "", "", "", "", "", "o2", "o1"], "{}"), ("RO", "res", &["v12", "o1"], r#"{"r":120}"#)], &[("U2", "uln2003")]), 0.1);
    bench("relay", &net(&[("VC", "vpulse", &["clk", "0"], clk), ("K1", "relay", &["clk", "0", "com", "no", "nc"], "{}"), ("VS", "vdc", &["com", "0"], r#"{"v":12}"#), ("R1", "res", &["no", "0"], r#"{"r":100}"#), ("R2", "res", &["nc", "0"], r#"{"r":100}"#)]), 0.1);
    bench("dcmotor", &net(&[("VC", "vpulse", &["clk", "0"], clk), ("M1", "dcmotor", &["clk", "0"], "{}")]), 0.1);
}
