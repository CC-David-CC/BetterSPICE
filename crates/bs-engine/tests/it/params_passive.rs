//! The datasheet parameters of passives and sources (BetterSPICE 0.6.1): temperature coefficients, a resistor's voltage
//! coefficient and parasitics, a capacitor's leakage and DC-bias curve, an inductor's self-resonance and saturation curve,
//! a sine source's damping, a source's series / parallel resistance. Each is checked against a hand calculation (the
//! same parameters against ngspice are in verification/params), and a part that sets none of them keeps its model.
use crate::common;
use bs_engine::analysis;
use common::*;

fn at(w: &bs_engine::Waves, name: &str, t: f64) -> f64 {
    let s = &w.get(name).unwrap_or_else(|| panic!("no series {name}")).values;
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
fn plain_parts_keep_their_models() {
    use bs_engine::devices::passive_x::*;
    let part = |kind: &str, p: &str| bs_engine::circuit::Part { id: "X1".into(), kind: kind.into(), variant: None, pins: vec![], nets: vec![], p: serde_json::from_str(p).unwrap() };
    for (k, p) in [("res", r#"{"r":1000}"#), ("res", r#"{"r":1000,"tc1":0,"tc2":0,"vc1":0,"esl":0,"cp":0}"#)] {
        assert!(!res_wants(&part(k, p)), "{p}");
    }
    assert!(!cap_wants(&part("cap", r#"{"c":1e-6,"esr":0.1,"esl":1e-9,"rleak":0,"tc1":0}"#)));
    assert!(!ind_wants(&part("ind", r#"{"l":1e-3,"dcr":0.1,"cp":1e-12,"rp":1e5,"srf":0}"#)));
    assert!(res_wants(&part("res", r#"{"tc1":1e-3}"#)) && res_wants(&part("res", r#"{"vc2":1e-4}"#)) && res_wants(&part("res", r#"{"esl":1e-9}"#)) && res_wants(&part("res", r#"{"cp":1e-12}"#)));
    assert!(cap_wants(&part("cap", r#"{"rleak":1e6}"#)) && cap_wants(&part("cap", r#"{"cbias":[[0,1],[5,0.5]]}"#)));
    assert!(ind_wants(&part("ind", r#"{"srf":1e7}"#)) && ind_wants(&part("ind", r#"{"lisat":[[0,1],[1,0.5]]}"#)));
    // a temperature coefficient at the model temperature changes nothing but still routes through the extended model
    assert_eq!(tempco(&part("res", r#"{"tc1":1e-3,"temp":27}"#)), Some(1.0));
    assert_eq!(tempco(&part("res", r#"{"r":5}"#)), None);
}

#[test]
fn resistor_temperature_coefficient() {
    // R1 2k, tc1 3e-3, tc2 1e-6, 85 C against 27 C: factor 1 + 3e-3 * 58 + 1e-6 * 58^2 over R2 1k from 5 V
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "b"], r#"{"r":2000,"tc1":3e-3,"tc2":1e-6,"temp":85}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let r1 = 2000.0 * (1.0 + 3e-3 * 58.0 + 1e-6 * 58.0 * 58.0);
    let exp = 5.0 * 1000.0 / (r1 + 1000.0);
    let got = v(&analysis::op(&c).unwrap(), "b");
    assert!((got - exp).abs() < 1e-9, "{got} vs {exp}");
    // tnom moves the reference: at 0 C with tnom 25 and tc1 -2e-3 the factor is 1.05
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000,"tc1":-2e-3,"temp":0,"tnom":25}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let exp = 5.0 * 1000.0 / (1050.0 + 1000.0);
    assert!((v(&analysis::op(&c).unwrap(), "b") - exp).abs() < 1e-9);
}

#[test]
fn resistor_voltage_coefficient() {
    // 10 V over R1 = 1k (1 + 0.01 v + 1e-4 v^2) in series with 1k: solve v1 + 1000 i = 10 by bisection
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":10}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000,"vc1":0.01,"vc2":1e-4}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let f = |v1: f64| v1 + 1000.0 * v1 / (1000.0 * (1.0 + 0.01 * v1 + 1e-4 * v1 * v1)) - 10.0;
    let (mut lo, mut hi) = (0.0f64, 10.0f64);
    for _ in 0..80 {
        let m = 0.5 * (lo + hi);
        if f(m) > 0.0 { hi = m } else { lo = m }
    }
    let op = analysis::op(&c).unwrap();
    let got = v(&op, "a") - v(&op, "b");
    assert!((got - lo).abs() < 1e-9, "{got} vs {lo}");
    // a negative voltage sees the same coefficients mirrored through v (an odd function plus the quadratic)
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":-10}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000,"vc1":0.01,"vc2":1e-4}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let g = |v1: f64| v1 + 1000.0 * v1 / (1000.0 * (1.0 + 0.01 * v1 + 1e-4 * v1 * v1)) + 10.0;
    let (mut lo, mut hi) = (-10.0f64, 0.0f64);
    for _ in 0..80 {
        let m = 0.5 * (lo + hi);
        if g(m) > 0.0 { hi = m } else { lo = m }
    }
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - v(&op, "b") - lo).abs() < 1e-9);
}

#[test]
fn resistor_parasitics_in_ac() {
    // 1k with 1 uH in series and 1 pF across, from a 0 ohm source into nothing else: |Z| = |(R + jwL) || 1/(jwC)|;
    // measured as the divider against 1k to ground
    let c = net(&[
        ("V1", "vsin", &["a", "0"], r#"{"amp":1,"freq":1e6}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000,"esl":1e-6,"cp":1e-12}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1000}"#),
    ]);
    let f = 5e6;
    let r = analysis::ac(&c, "V1", f, f, 1).unwrap();
    let w = 2.0 * std::f64::consts::PI * f;
    // Z1 = (R + jwL) / (1 + jwC (R + jwL)); H = R2 / (R2 + Z1)
    let (zr, zi) = (1000.0, w * 1e-6);
    let (dr, di) = (1.0 - w * 1e-12 * zi, w * 1e-12 * zr);
    let den = dr * dr + di * di;
    let (z1r, z1i) = ((zr * dr + zi * di) / den, (zi * dr - zr * di) / den);
    let (hr, hi) = (1000.0 + z1r, z1i);
    let want_db = 20.0 * (1000.0 / (hr * hr + hi * hi).sqrt()).log10();
    let got = r.series.iter().find(|s| s.name == "V(b)").unwrap().mag_db[0];
    assert!((got - want_db).abs() < 1e-6, "{got} dB vs {want_db} dB");
}

#[test]
fn capacitor_leakage_resistance() {
    // 5 V through 1 M into 1 uF with 1 M leakage: DC divider 2.5 V; the time constant is (1M || 1M) 1 uF = 0.5 s
    let c = net(&[
        ("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":1e-9,"width":100,"period":200}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1e6}"#),
        ("C1", "cap", &["b", "0"], r#"{"c":1e-6,"rleak":1e6}"#),
    ]);
    let w = analysis::tran(&c, 2.0, 1e-3).unwrap();
    for &t in &[0.25, 0.5, 1.0, 2.0] {
        let exp = 2.5 * (1.0 - (-t / 0.5f64).exp());
        let got = at(&w, "V(b)", t);
        assert!((got - exp).abs() < 3e-3, "t {t}: {got} vs {exp}");
    }
}

#[test]
fn capacitor_temperature_coefficient() {
    // C = 1 uF (1 + tc1 dT + tc2 dT^2), dT = 100: charged through 1 k
    let (tc1, tc2) = (-750e-6, 1e-7);
    let c = net(&[
        ("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":1,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("C1", "cap", &["b", "0"], r#"{"c":1e-6,"tc1":-750e-6,"tc2":1e-7,"temp":125,"tnom":25}"#),
    ]);
    let tau: f64 = 1e-3 * (1.0 + tc1 * 100.0 + tc2 * 1e4);
    let w = analysis::tran(&c, 5e-3, 1e-5).unwrap();
    for &t in &[0.5e-3, 1e-3, 3e-3] {
        let exp = 1.0 - (-t / tau).exp();
        let got = at(&w, "V(b)", t);
        assert!((got - exp).abs() < 2e-3, "t {t}: {got} vs {exp}");
    }
}

/// Capacitance ratio of the test curve at |v| (the piecewise-linear curve through the points of CBIAS).
const CBIAS: &str = "[[0,1],[4,0.85],[8,0.55],[12,0.35]]";
fn ratio(x: f64) -> f64 {
    let p = [(0.0, 1.0), (4.0, 0.85), (8.0, 0.55), (12.0, 0.35)];
    let x = x.abs();
    if x >= 12.0 {
        return 0.35;
    }
    for w in p.windows(2) {
        if x <= w[1].0 {
            return w[0].1 + (w[1].1 - w[0].1) * (x - w[0].0) / (w[1].0 - w[0].0);
        }
    }
    1.0
}

#[test]
fn capacitor_bias_derating_conserves_the_charge_of_the_curve() {
    // 10 V step through 1 k into 10 uF whose small-signal capacitance follows CBIAS. The charge that flowed in must be
    // q(v) = c * integral of the ratio from 0 to v, at every instant: integrate I(C1) and compare with the curve's integral
    let c = net(&[
        ("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":10,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("C1", "cap", &["b", "0"], &format!(r#"{{"c":1e-5,"cbias":{CBIAS}}}"#)),
    ]);
    let w = analysis::tran(&c, 0.06, 1e-5).unwrap();
    let ic = &w.get("I(C1)").unwrap().values;
    let mut q = 0.0;
    for k in 1..w.t.len() {
        q += 0.5 * (ic[k] + ic[k - 1]) * (w.t[k] - w.t[k - 1]);
    }
    let vend = at(&w, "V(b)", 0.06);
    let n = 20000;
    let mut want = 0.0;
    for k in 0..n {
        want += ratio((k as f64 + 0.5) * vend / n as f64) * vend / n as f64;
    }
    want *= 1e-5;
    assert!((q - want).abs() < 2e-3 * want, "charge {q} C vs {want} C at {vend} V");
    // the derating must slow nothing down at the end: v settles at 10 V
    assert!((vend - 10.0).abs() < 0.05, "{vend}");
}

#[test]
fn capacitor_bias_derating_small_signal_at_the_bias() {
    // 5 V DC plus AC through 1 k into 10 uF: the AC sees c * ratio(5 V) = 10 uF * (0.85 - 0.3 * 1/4) = 7.75 uF
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("C1", "cap", &["b", "0"], &format!(r#"{{"c":1e-5,"cbias":{CBIAS}}}"#)),
    ]);
    let f = 20.0;
    let r = analysis::ac(&c, "V1", f, f, 1).unwrap();
    let cc = 1e-5 * ratio(5.0);
    let w = 2.0 * std::f64::consts::PI * f;
    let want = -10.0 * (1.0 + (w * 1000.0 * cc).powi(2)).log10();
    let got = r.series.iter().find(|s| s.name == "V(b)").unwrap().mag_db[0];
    assert!((got - want).abs() < 1e-6, "{got} dB vs {want} dB");
}

#[test]
fn inductor_self_resonance_and_srf() {
    // 10 uH with SRF 20 MHz: the parallel capacitance is 1 / (L (2 pi srf)^2) and the impedance peaks at the SRF
    let c = net(&[
        ("V1", "vsin", &["a", "0"], r#"{"amp":1,"freq":1e6}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("L1", "ind", &["b", "0"], r#"{"l":1e-5,"srf":2e7,"rp":1e6}"#),
    ]);
    let r = analysis::ac(&c, "V1", 5e6, 8e7, 100).unwrap();
    let s = r.series.iter().find(|s| s.name == "V(b)").unwrap();
    let (k, _) = s.mag_db.iter().enumerate().fold((0, f64::MIN), |m, (i, &x)| if x > m.1 { (i, x) } else { m });
    assert!((r.f[k] / 2e7 - 1.0).abs() < 0.03, "peak at {} Hz", r.f[k]);
}

#[test]
fn inductor_saturation_follows_the_curve() {
    // 5 V into 2 ohm and L1 = 100 uH whose inductance falls with the current: i' = (V - R i) / (L ratio(i)); RK4 as the reference
    let c = net(&[
        ("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":5,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["a", "b"], r#"{"r":2}"#),
        ("L1", "ind", &["b", "0"], r#"{"l":1e-4,"lisat":[[0,1],[1,0.9],[2,0.5],[3,0.15]]}"#),
    ]);
    let rat = |x: f64| {
        let p = [(0.0, 1.0), (1.0, 0.9), (2.0, 0.5), (3.0, 0.15)];
        let x = x.abs();
        if x >= 3.0 {
            return 0.15;
        }
        p.windows(2).find(|w| x <= w[1].0).map(|w| w[0].1 + (w[1].1 - w[0].1) * (x - w[0].0) / (w[1].0 - w[0].0)).unwrap()
    };
    let f = |i: f64| (5.0 - 2.0 * i) / (1e-4 * rat(i));
    let (mut i, mut t, h) = (0.0f64, 0.0f64, 1e-9);
    let mut want = Vec::new();
    for &probe in &[2e-5, 5e-5, 1e-4, 2e-4] {
        while t < probe {
            let k1 = f(i);
            let k2b = f(i + h / 2.0 * k1);
            let k3b = f(i + h / 2.0 * k2b);
            let k4b = f(i + h * k3b);
            i += h / 6.0 * (k1 + 2.0 * k2b + 2.0 * k3b + k4b);
            t += h;
        }
        want.push((probe, i));
    }
    let w = analysis::tran(&c, 3e-4, 1e-7).unwrap();
    for (probe, exp) in want {
        let got = at(&w, "I(L1)", probe);
        assert!((got - exp).abs() < 2e-3 * exp.abs().max(0.1), "t {probe}: {got} A vs {exp} A");
    }
}

#[test]
fn damped_sine_source() {
    use bs_engine::devices::sources::Wave;
    let s = Wave::Sin { amp: 2.0, freq: 100.0, offset: 1.0, phase: 0.0, delay: 1e-3, theta: 50.0 };
    let t: f64 = 4.5e-3;
    let want = 1.0 + 2.0 * (-50.0 * (t - 1e-3)).exp() * (2.0 * std::f64::consts::PI * 100.0 * (t - 1e-3)).sin();
    assert!((s.value(t) - want).abs() < 1e-12);
    // theta 0 is the plain sine, bit for bit
    let p = Wave::Sin { amp: 2.0, freq: 100.0, offset: 1.0, phase: 0.0, delay: 1e-3, theta: 0.0 };
    assert_eq!(p.value(t), 1.0 + 2.0 * (2.0 * std::f64::consts::PI * 100.0 * (t - 1e-3)).sin());
}

#[test]
fn source_series_and_parallel_resistance() {
    // 5 V behind 1 k into 1 k: 2.5 V
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5,"rs":1000}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    assert!((v(&analysis::op(&c).unwrap(), "a") - 2.5).abs() < 1e-9);
    // 1 mA with 1 k across it into 1 k: 0.5 V
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":1e-3,"rp":1000}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    assert!((v(&analysis::op(&c).unwrap(), "a") - 0.5).abs() < 1e-9);
}

#[test]
fn exp_sffm_am_waveforms_follow_the_spice_formulas() {
    use bs_engine::devices::sources::Wave;
    let pi2 = 2.0 * std::f64::consts::PI;
    let e = Wave::Exp { v1: 1.0, v2: 5.0, td1: 1e-3, tau1: 1e-3, td2: 4e-3, tau2: 2e-3 };
    assert_eq!(e.value(0.5e-3), 1.0);
    let up = |t: f64| 1.0 + 4.0 * (1.0 - (-(t - 1e-3) / 1e-3f64).exp());
    assert!((e.value(2.5e-3) - up(2.5e-3)).abs() < 1e-12);
    let t: f64 = 6e-3;
    assert!((e.value(t) - (up(t) + (1.0 - 5.0) * (1.0 - (-(t - 4e-3) / 2e-3f64).exp()))).abs() < 1e-12);
    assert_eq!(e.next_breakpoint(0.0), 1e-3);
    assert_eq!(e.next_breakpoint(2e-3), 4e-3);
    let s = Wave::Sffm { vo: 1.0, va: 2.0, fc: 5e3, mdi: 3.0, fs: 500.0 };
    let t: f64 = 1.23e-4;
    assert!((s.value(t) - (1.0 + 2.0 * (pi2 * 5e3 * t + 3.0 * (pi2 * 500.0 * t).sin()).sin())).abs() < 1e-12);
    assert_eq!(s.value(0.0), 1.0);
    let a = Wave::Am { va: 2.0, oc: 1.5, fm: 500.0, fc: 5e3, td: 2e-4 };
    assert_eq!(a.value(1e-4), 0.0);
    let t: f64 = 7.5e-4;
    assert!((a.value(t) - 2.0 * (1.5 + (pi2 * 500.0 * (t - 2e-4)).sin()) * (pi2 * 5e3 * (t - 2e-4)).sin()).abs() < 1e-12);
}

#[test]
fn source_ac_magnitude_and_phase() {
    // 0.5 at 30 degrees into an RC low pass: |V(b)| = 0.5 |H|, phase 30 + arg H
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":1,"ac_mag":0.5,"ac_phase":30}"#),
        ("R1", "res", &["a", "b"], r#"{"r":1000}"#),
        ("C1", "cap", &["b", "0"], r#"{"c":1e-7}"#),
    ]);
    let f = 1000.0;
    let r = analysis::ac(&c, "V1", f, f, 1).unwrap();
    let w = 2.0 * std::f64::consts::PI * f * 1000.0 * 1e-7;
    let want_db = 20.0 * (0.5 / (1.0 + w * w).sqrt()).log10();
    let want_ph = 30.0 - w.atan().to_degrees();
    let s = r.series.iter().find(|s| s.name == "V(b)").unwrap();
    assert!((s.mag_db[0] - want_db).abs() < 1e-6, "{} vs {}", s.mag_db[0], want_db);
    assert!((s.phase_deg[0] - want_ph).abs() < 1e-6, "{} vs {}", s.phase_deg[0], want_ph);
}

#[test]
fn controlled_source_output_limits() {
    let e = |vin: f64| {
        let c = net(&[
            ("V1", "vdc", &["a", "0"], &format!(r#"{{"v":{vin}}}"#)),
            ("E1", "vcvs", &["b", "0", "a", "0"], r#"{"gain":10,"vmin":-3,"vmax":5}"#),
            ("R1", "res", &["b", "0"], r#"{"r":1000}"#),
        ]);
        v(&analysis::op(&c).unwrap(), "b")
    };
    assert!((e(0.2) - 2.0).abs() < 1e-9);
    assert!((e(1.0) - 5.0).abs() < 1e-9);
    assert!((e(-1.0) + 3.0).abs() < 1e-9);
    let g = |vin: f64| {
        let c = net(&[
            ("V1", "vdc", &["a", "0"], &format!(r#"{{"v":{vin}}}"#)),
            ("G1", "vccs", &["0", "b", "a", "0"], r#"{"gm":1e-3,"imin":-1e-3,"imax":2e-3}"#),
            ("R1", "res", &["b", "0"], r#"{"r":1000}"#),
        ]);
        v(&analysis::op(&c).unwrap(), "b")
    };
    assert!((g(0.5) - 0.5).abs() < 1e-9);
    assert!((g(5.0) - 2.0).abs() < 1e-9);
    assert!((g(-5.0) + 1.0).abs() < 1e-9);
}
