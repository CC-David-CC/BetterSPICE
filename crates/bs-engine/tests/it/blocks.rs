//! Mixed-signal building blocks against hand calculations.
use crate::common;
use bs_engine::*;
use common::*;

fn falling_crossings(w: &Waves, name: &str, level: f64) -> Vec<f64> {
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

fn adc_dac(bits: usize, adc_p: &str, dac_p: &str, vin: (&str, &str)) -> Circuit {
    let mut pins_a: Vec<String> = vec!["in".into(), "clk".into()];
    let mut pins_d: Vec<String> = vec![];
    for k in 0..bits {
        pins_a.push(format!("d{k}"));
        pins_d.push(format!("d{k}"));
    }
    pins_a.push("0".into());
    pins_d.push("out".into());
    pins_d.push("0".into());
    let pa: Vec<&str> = pins_a.iter().map(|s| s.as_str()).collect();
    let pd: Vec<&str> = pins_d.iter().map(|s| s.as_str()).collect();
    net(&[
        ("VIN", vin.0, &["in", "0"], vin.1),
        ("U1", "adc", &pa, adc_p),
        ("U2", "dac", &pd, dac_p),
        ("RL", "res", &["out", "0"], r#"{"r":10000}"#),
    ])
}

#[test]
fn sar_adc_dac_round_trip() {
    // 8-bit, 5 V: LSB = 19.53 mV. Slow ramp 0 -> 5 V in 10 ms, 100 kS/s, tconv = 5 us, DAC settles in 1 us.
    let c = adc_dac(8, r#"{"bits":8,"fs":1e5,"vref":5}"#, r#"{"bits":8,"vref":5,"tsettle":1e-6,"rout":1}"#, ("vpwl", r#"{"points":[[0,0],[0.01,5]]}"#));
    let w = analysis::tran(&c, 0.01, 2e-6).unwrap();
    let lsb = 5.0 / 256.0;
    let vin = wave(&w, "V(in)");
    let vout = wave(&w, "V(out)");
    let mut worst: f64 = 0.0;
    for k in 0..w.t.len() {
        let t = w.t[k];
        if !(1e-4..9.9e-3).contains(&t) {
            continue;
        }
        // the output lags by at most one sample + conversion + settling (16 us) = 8 mV at 500 V/s
        worst = worst.max((vout[k] - vin[k]).abs());
    }
    assert!(worst < 0.5 * lsb + 0.0085 + 1e-3, "worst |out - in| = {worst} V");
    // exact code at a sample instant: v = 2.5 V at t = 5 ms -> code 128
    let code_v = wave_at(&w, "V(out)", 5.0e-3 + 9e-6);
    assert!((code_v - 128.0 * lsb).abs() < 2e-3 || (code_v - 127.0 * lsb).abs() < 2e-3, "{code_v}");
    // the bus is recorded for the logic analyzer
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1e9);
    let names = l.digital_channels();
    assert!(names.iter().any(|(n, w, p)| n == "U1.d" && *w == 8 && p == "U1"), "{names:?}");
    let d = l.take_digital();
    assert!(d.len() > 50, "{} bus changes", d.len());
    assert_eq!(d[0].0, 0.0, "initial value at t = 0");
}

#[test]
fn adc_on_external_clock() {
    // fs = 0: converts on clk rising edges (1 kHz) -> output steps exactly at the edges
    let c = net(&[
        ("VIN", "vdc", &["in", "0"], r#"{"v":3.0}"#),
        ("VCK", "vpulse", &["clk", "0"], r#"{"v1":0,"v2":5,"delay":2e-4,"rise":1e-7,"fall":1e-7,"width":5e-4,"period":1e-3}"#),
        ("U1", "adc", &["in", "clk", "d0", "d1", "d2", "d3", "0"], r#"{"bits":4,"fs":0,"vref":5}"#),
        ("R0", "res", &["d0", "0"], "{}"),
        ("R1", "res", &["d1", "0"], "{}"),
        ("R2", "res", &["d2", "0"], "{}"),
        ("R3", "res", &["d3", "0"], "{}"),
    ]);
    // 3.0 / (5/16) = 9.6 -> code 10 = 0b1010
    let op = analysis::op(&c).unwrap();
    let hi = |n: &str| v(&op, n) > 2.5;
    assert_eq!((hi("d3"), hi("d2"), hi("d1"), hi("d0")), (true, false, true, false));
}

#[test]
fn sigma_delta_adc() {
    let c = adc_dac(8, r#"{"bits":8,"fs":1e3,"vref":5,"arch":"sigma_delta","osr":256}"#, r#"{"bits":8,"vref":5,"tsettle":1e-6}"#, ("vdc", r#"{"v":1.7}"#));
    let w = analysis::tran(&c, 6e-3, 2e-6).unwrap();
    let out = wave_at(&w, "V(out)", 5.9e-3);
    assert!((out - 1.7).abs() < 2.0 * 5.0 / 256.0, "{out}");
}

#[test]
fn sample_and_hold() {
    // 1 kHz sine, hold commanded low at 0.3 ms: output keeps sin(2 pi 0.3) * 2 V within droop
    let c = net(&[
        ("VIN", "vsin", &["in", "0"], r#"{"amp":2,"freq":1000}"#),
        ("VC", "vpulse", &["c", "0"], r#"{"v1":5,"v2":0,"delay":3e-4,"rise":1e-8,"fall":1e-8,"width":1,"period":2}"#),
        ("U1", "sh", &["in", "c", "out", "0"], r#"{"tacq":1e-7,"droop":10}"#),
        ("RL", "res", &["out", "0"], r#"{"r":10000}"#),
    ]);
    let w = analysis::tran(&c, 1e-3, 1e-6).unwrap();
    let held = 2.0 * (2.0 * std::f64::consts::PI * 1000.0 * 3e-4).sin();
    let at = |t| wave_at(&w, "V(out)", t);
    assert!((at(2e-4) - 2.0 * (2.0 * std::f64::consts::PI * 0.2).sin()).abs() < 2e-3, "tracks");
    assert!((at(3.5e-4) - held).abs() < 2e-3, "{} vs {held}", at(3.5e-4));
    // droop 10 V/s over 0.6 ms = 6 mV
    assert!((at(9.5e-4) - (held - 10.0 * 6.5e-4)).abs() < 1.5e-3, "{}", at(9.5e-4));
}

#[test]
fn vco_frequency() {
    for (vc, f) in [(0.0, 1000.0), (2.0, 5000.0)] {
        let p = format!(r#"{{"v":{vc}}}"#);
        let c = net(&[
            ("VC", "vdc", &["c", "0"], &p),
            ("U1", "vco", &["c", "out", "0"], r#"{"f0":1000,"kvco":2000}"#),
            ("RL", "res", &["out", "0"], r#"{"r":10000}"#),
        ]);
        let w = analysis::tran(&c, 4e-3, 1e-5).unwrap();
        let r = rising_crossings(&w, "V(out)", 2.5);
        let per = (r[r.len() - 1] - r[1]) / (r.len() - 2) as f64;
        assert!((1.0 / per - f).abs() < 1e-3 * f, "vc {vc}: {} Hz", 1.0 / per);
        let fl = falling_crossings(&w, "V(out)", 2.5);
        let hi = fl.iter().find(|&&x| x > r[1]).unwrap() - r[1];
        assert!((hi / per - 0.5).abs() < 0.01, "duty {}", hi / per);
    }
}

#[test]
fn pll_locks_to_reference() {
    // ref 2.5 kHz, divide-by-4 feedback, VCO 8 kHz + 2 kHz/V -> locks at 10 kHz with v(ctrl) = 1 V
    let c = net(&[
        ("VR", "vpulse", &["ref", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":1e-7,"fall":1e-7,"width":2e-4,"period":4e-4}"#),
        ("U1", "pfd", &["ref", "fb", "up", "dn", "0"], "{}"),
        ("G1", "vccs", &["0", "lf", "up", "dn"], r#"{"gm":1e-4}"#),
        ("R1", "res", &["lf", "m"], r#"{"r":10000}"#),
        ("C1", "cap", &["m", "0"], r#"{"c":1e-7}"#),
        ("C2", "cap", &["lf", "0"], r#"{"c":1e-9}"#),
        ("RB", "res", &["lf", "0"], r#"{"r":1e9}"#),
        ("U2", "vco", &["lf", "vo", "0"], r#"{"f0":8000,"kvco":2000}"#),
        ("U3", "divider", &["vo", "fb", "0"], r#"{"n":4}"#),
    ]);
    let w = analysis::tran(&c, 0.03, 2e-6).unwrap();
    let vc = wave_at(&w, "V(lf)", 0.029);
    assert!((vc - 1.0).abs() < 0.03, "v(ctrl) = {vc}");
    let r: Vec<f64> = rising_crossings(&w, "V(vo)", 2.5).into_iter().filter(|&t| t > 0.025).collect();
    let f = (r.len() - 1) as f64 / (r[r.len() - 1] - r[0]);
    assert!((f - 10e3).abs() < 20.0, "locked at {f} Hz");
    // phase lock: fb rises within 2 us of ref
    let rr = rising_crossings(&w, "V(ref)", 2.5);
    let fb = rising_crossings(&w, "V(fb)", 2.5);
    let last = *fb.last().unwrap();
    let near = rr.iter().map(|&t| (t - last).abs()).fold(f64::INFINITY, f64::min);
    assert!(near < 2e-6, "phase error {near}");
}

#[test]
fn divider_and_deadtime() {
    let c = net(&[
        ("VC", "vpulse", &["in", "0"], r#"{"v1":0,"v2":5,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":1e-5}"#),
        ("U1", "divider", &["in", "d", "0"], r#"{"n":5}"#),
        ("U2", "deadtime", &["in", "a", "b", "0"], r#"{"td":5e-7}"#),
        ("RD", "res", &["d", "0"], "{}"),
        ("RA", "res", &["a", "0"], "{}"),
        ("RB", "res", &["b", "0"], "{}"),
    ]);
    let w = analysis::tran(&c, 2e-4, 5e-8).unwrap();
    let r = rising_crossings(&w, "V(d)", 2.5);
    let per = (r[r.len() - 1] - r[0]) / (r.len() - 1) as f64;
    assert!((per - 5e-5).abs() < 1e-8, "{per}");
    // deadtime: outA rises 0.5 us after in rises, outB falls with in rising
    let ri = rising_crossings(&w, "V(in)", 2.5);
    let ra = rising_crossings(&w, "V(a)", 2.5);
    let t_in = ri[3];
    let t_a = *ra.iter().find(|&&t| t > t_in).unwrap();
    assert!((t_a - t_in - 5e-7).abs() < 2e-8, "{}", t_a - t_in);
    let fb = falling_crossings(&w, "V(b)", 2.5);
    let t_b = *fb.iter().find(|&&t| t > t_in - 1e-8).unwrap();
    assert!((t_b - t_in).abs() < 2e-8);
    // never both high
    let a = wave(&w, "V(a)");
    let b = wave(&w, "V(b)");
    assert!(a.iter().zip(b).all(|(x, y)| !(*x > 2.5 && *y > 2.5)));
}

#[test]
fn digital_pid_motor_speed() {
    // plant: "motor" speed = first-order lag (tau = 20 ms, gain 1) driven by the PID output;
    // speed sensor 1 V per unit. PI at 1 kHz must reach the 2 V set point without steady-state error.
    let c = net(&[
        ("VSP", "vdc", &["sp", "0"], r#"{"v":2}"#),
        ("U1", "pid", &["spd", "sp", "u", "0"], r#"{"kp":1,"ki":100,"kd":0,"fs":1000,"out_min":0,"out_max":12}"#),
        // armature-like plant: R-C with tau = 20 ms behind a unity buffer
        ("E1", "vcvs", &["drv", "0", "u", "0"], r#"{"gain":1}"#),
        ("RM", "res", &["drv", "spd"], r#"{"r":20000}"#),
        ("CM", "cap", &["spd", "0"], r#"{"c":1e-6}"#),
    ]);
    let w = analysis::tran(&c, 0.3, 1e-4).unwrap();
    let spd = wave(&w, "V(spd)");
    let end = wave_at(&w, "V(spd)", 0.299);
    assert!((end - 2.0).abs() < 5e-3, "speed {end}");
    let peak = spd.iter().cloned().fold(0.0, f64::max);
    assert!(peak < 2.5, "overshoot {peak}");
    // the output updates exactly at the 1 kHz sample instants
    let u = wave(&w, "V(u)");
    let k = w.t.iter().position(|&t| t > 0.0105).unwrap();
    assert!((u[k] - wave_at(&w, "V(u)", 0.0108)).abs() < 1e-9, "held between samples");
}

#[test]
fn fir_and_biquad() {
    // 4-tap moving average at 10 kHz: a step reaches 1/4, 1/2, 3/4, 1 at successive samples
    let c = net(&[
        ("VIN", "vpulse", &["in", "0"], r#"{"v1":0,"v2":1,"delay":5e-5,"rise":1e-8,"fall":1e-8,"width":1,"period":2}"#),
        ("U1", "filter", &["in", "f", "0"], r#"{"kind":"fir","coeffs":[0.25,0.25,0.25,0.25],"fs":10000}"#),
        ("RL", "res", &["f", "0"], "{}"),
    ]);
    let w = analysis::tran(&c, 6e-4, 1e-5).unwrap();
    for (k, want) in [(1, 0.25), (2, 0.5), (3, 0.75), (4, 1.0)] {
        let t = k as f64 * 1e-4 + 5e-5;
        let got = wave_at(&w, "V(f)", t);
        assert!((got - want).abs() < 1e-3, "sample {k}: {got}");
    }
    // biquad low-pass (fc = fs/10, Q = 0.707), DC gain 1, 1 kHz input at fs = 20 kHz -> |H| = 0.85..0.95
    let (fs, fc, q) = (20000.0f64, 2000.0f64, 0.7071f64);
    let w0 = 2.0 * std::f64::consts::PI * fc / fs;
    let al = w0.sin() / (2.0 * q);
    let a0 = 1.0 + al;
    let b0 = (1.0 - w0.cos()) / 2.0 / a0;
    let co = format!("[{},{},{},{},{}]", b0, 2.0 * b0, b0, -2.0 * w0.cos() / a0, (1.0 - al) / a0);
    let p = format!(r#"{{"kind":"biquad","coeffs":{co},"fs":20000}}"#);
    let c = net(&[("VIN", "vdc", &["in", "0"], r#"{"v":1.5}"#), ("U1", "filter", &["in", "f", "0"], &p), ("RL", "res", &["f", "0"], r#"{"r":1e6}"#)]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "f") - 1.5).abs() < 1e-5, "DC gain {}", v(&op, "f") / 1.5);
    let c = net(&[("VIN", "vsin", &["in", "0"], r#"{"amp":1,"freq":6000}"#), ("U1", "filter", &["in", "f", "0"], &p), ("RL", "res", &["f", "0"], "{}")]);
    let w = analysis::tran(&c, 5e-3, 5e-6).unwrap();
    let s = wave(&w, "V(f)");
    let amp = w.t.iter().zip(s).filter(|(t, _)| **t > 3e-3).map(|(_, v)| v.abs()).fold(0.0, f64::max);
    // |H(6 kHz)| of this bilinear 2nd-order low-pass (fc 2 kHz, fs 20 kHz) is about 0.056
    assert!(amp > 0.03 && amp < 0.1, "{amp}");
}

#[test]
fn lut_linear_and_cubic() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":0}"#),
        ("U1", "lut", &["in", "o", "0"], r#"{"table":[[0,0],[1,2],[2,3]]}"#),
        ("U2", "lut", &["in", "q", "0"], r#"{"table":[[0,0],[1,2],[2,3]],"interp":"cubic"}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1e6}"#),
        ("RQ", "res", &["q", "0"], r#"{"r":1e6}"#),
    ]);
    let w = analysis::dc_sweep(&c, "V1", -1.0, 3.0, 0.25).unwrap();
    let o = wave(&w, "V(o)");
    for (k, &x) in w.t.iter().enumerate() {
        let want = if x <= 0.0 { 0.0 } else if x <= 1.0 { 2.0 * x } else if x <= 2.0 { 2.0 + (x - 1.0) } else { 3.0 };
        assert!((o[k] - want).abs() < 2e-3, "x {x}: {} vs {want}", o[k]);
    }
    let q = wave(&w, "V(q)");
    assert!(q.windows(2).all(|p| p[1] >= p[0] - 1e-6), "monotone cubic");
    let k = w.t.iter().position(|&x| (x - 1.0).abs() < 1e-9).unwrap();
    assert!((q[k] - 2.0).abs() < 2e-3);
}

#[test]
fn softstart_uvlo_ocp() {
    let c = net(&[
        ("V1", "vpwl", &["vin", "0"], r#"{"points":[[0,0],[1e-3,6],[2e-3,6],[3e-3,0]]}"#),
        ("U1", "uvlo", &["vin", "ok", "0"], r#"{"von":4.5,"voff":4.0}"#),
        ("U2", "softstart", &["ok", "ss", "0"], r#"{"vset":1,"tss":5e-4}"#),
        ("U3", "ocp", &["vin", "f", "0"], r#"{"vth":5.5,"tdelay":1e-4,"latch":1}"#),
        ("R1", "res", &["ok", "0"], "{}"),
        ("R2", "res", &["ss", "0"], r#"{"r":1e6}"#),
        ("R3", "res", &["f", "0"], "{}"),
    ]);
    let w = analysis::tran(&c, 3e-3, 5e-6).unwrap();
    let on = rising_crossings(&w, "V(ok)", 2.5)[0];
    assert!((on - 0.75e-3).abs() < 2e-6, "uvlo on at {on}"); // 4.5 V on the 6 V/ms ramp
    let off = falling_crossings(&w, "V(ok)", 2.5)[0];
    assert!((off - (2e-3 + 1e-3 * 2.0 / 6.0)).abs() < 2e-6, "uvlo off at {off}"); // 4.0 V falling
    // soft start: 50 % at the middle of the ramp (smoothstep), full after tss
    assert!((wave_at(&w, "V(ss)", on + 2.5e-4) - 0.5).abs() < 0.02);
    assert!((wave_at(&w, "V(ss)", on + 5.2e-4) - 1.0).abs() < 0.01);
    // ocp: vin above 5.5 V from 0.9167 ms; fault after 100 us; latched
    let tf = rising_crossings(&w, "V(f)", 2.5)[0];
    assert!((tf - (5.5 / 6.0 * 1e-3 + 1e-4)).abs() < 2e-6, "fault at {tf}");
    assert!(wave_at(&w, "V(f)", 2.9e-3) > 4.5, "latched");
}

#[test]
fn fsm_traffic_light() {
    // red 4 ms -> green 3 ms -> yellow 1 ms -> red; a pedestrian button (in0) cuts green short
    let fsm = r#"{"inputs":1,"outputs":3,
      "states":[{"name":"red","out":[1,0,0]},{"name":"green","out":"001"},{"name":"yellow","out":2}],
      "transitions":[{"from":"red","to":"green","after":4e-3},
                     {"from":"green","to":"yellow","after":3e-3},
                     {"from":"green","to":"yellow","after":5e-4,"when":"in0"},
                     {"from":"yellow","to":"red","after":1e-3}]}"#;
    let c = net(&[
        ("VB", "vpwl", &["btn", "0"], r#"{"points":[[0,0],[0.0195,0],[0.0195001,5],[0.0205,5],[0.0205001,0]]}"#),
        ("U1", "fsm", &["btn", "r", "y", "g", "0"], fsm),
        ("R1", "res", &["r", "0"], "{}"),
        ("R2", "res", &["y", "0"], "{}"),
        ("R3", "res", &["g", "0"], "{}"),
    ]);
    let w = analysis::tran(&c, 0.03, 1e-5).unwrap();
    let st = |t: f64| (wave_at(&w, "V(r)", t) > 2.5, wave_at(&w, "V(y)", t) > 2.5, wave_at(&w, "V(g)", t) > 2.5);
    assert_eq!(st(1e-3), (true, false, false));
    assert_eq!(st(5e-3), (false, false, true));
    assert_eq!(st(7.5e-3), (false, true, false));
    assert_eq!(st(8.5e-3), (true, false, false));
    // second cycle: red 8..12 ms, green 12..15, yellow 15..16, red 16..20, green from 20 ms;
    // the button is held 19.5..20.5 ms, so green ends after its 0.5 ms minimum at 20.5 ms
    assert_eq!(st(20.3e-3), (false, false, true));
    assert_eq!(st(20.7e-3), (false, true, false));
    let tg = rising_crossings(&w, "V(g)", 2.5);
    assert!((tg[0] - 4e-3).abs() < 2e-7, "exact timer instant {}", tg[0]);
    let fy = rising_crossings(&w, "V(y)", 2.5);
    assert!((fy[2] - 20.5e-3).abs() < 2e-7, "{:?}", fy);
}

#[test]
fn block_diags_are_exact() {
    let e = net_unchecked(&[("U1", "filter", &["a", "b", "0"], r#"{"kind":"biquad","coeffs":[1,2,3]}"#), ("R", "res", &["a", "0"], "{}"), ("R2", "res", &["b", "0"], "{}")]).unwrap();
    let d = analysis::op(&e).unwrap_err();
    assert!(d[0].message.contains("U1 (filter, kind biquad) coeffs must be [b0, b1, b2, a1, a2]"), "{}", d[0].message);
    let e = net_unchecked(&[
        ("U1", "fsm", &["a", "b", "0"], r#"{"inputs":1,"outputs":1,"states":[{"name":"s","out":[1]}],"transitions":[{"from":"s","to":"s","when":"in3"}]}"#),
        ("R", "res", &["a", "0"], "{}"),
        ("R2", "res", &["b", "0"], "{}"),
    ])
    .unwrap();
    let d = analysis::op(&e).unwrap_err();
    assert!(d[0].message.contains("input in3 does not exist (the block has 1 inputs)"), "{}", d[0].message);
    let e = net_unchecked(&[("U1", "adc", &["a", "c", "d0", "0"], r#"{"bits":4}"#), ("R", "res", &["a", "0"], "{}")]);
    let d = e.unwrap_err();
    assert!(d.iter().any(|x| x.message == "U1 (adc) has 4 pins, but with bits = 4 it needs 7."), "{d:#?}");
}

