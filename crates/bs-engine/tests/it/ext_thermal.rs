//! fuse, pptc, ntc, ptc, rtd, tcouple (DEVICES_EXT A8-A13) against hand calculations.
use crate::common;
use bs_engine::analysis;
use bs_engine::devices::ext::thermal::thermocouple_emf;
use bs_engine::*;
use common::*;

/// Current source `i` into the part (a -> 0).
fn with_i(kind: &str, variant: Option<&str>, params: &str, i: f64) -> Circuit {
    let ip = format!(r#"{{"i":{i}}}"#);
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("I1", "idc", &["a", "0"], &ip), ("X1", kind, &["a", "0"], params)];
    match variant {
        Some(v) => net_var(&parts, &[("X1", v)]),
        None => net(&parts),
    }
}

/// Current `i` switched on at t = 1 us (vccs driven by a pulse) into the part.
fn with_step(kind: &str, variant: Option<&str>, params: &str, i: f64) -> Circuit {
    let vp = format!(r#"{{"v1":0,"v2":{i},"delay":1e-6,"rise":1e-7,"width":1e9,"period":2e9}}"#);
    let parts: Vec<(&str, &str, &[&str], &str)> =
        vec![("VC", "vpulse", &["c", "0"], &vp), ("G1", "vccs", &["0", "a", "c", "0"], r#"{"gm":1}"#), ("X1", kind, &["a", "0"], params)];
    match variant {
        Some(v) => net_var(&parts, &[("X1", v)]),
        None => net(&parts),
    }
}

#[test]
fn fast_fuse_i2t_blow_times() {
    // irated 1: i2t 0.7, itrip 1.9 (0217 datasheet curve, 0.6.1; was 1.5), tau = i2t / itrip^2; W(t) = i^2 tau (1 - e^-t/tau)
    let tau: f64 = 0.7 / (1.9 * 1.9);
    for (i, stop) in [(10.0, 0.02), (2.0, 0.5)] {
        let c = with_step("fuse", Some("fast"), "{}", i);
        let w = analysis::tran(&c, stop, stop / 200.0).unwrap();
        let d = w.diags.iter().find(|d| d.code == "W_FUSE_BLOWN").unwrap_or_else(|| panic!("{i} A: {:?}", w.diags));
        let want = -tau * (1.0 - 0.7 / (i * i * tau)).ln();
        let t = d.time.unwrap() - 1.05e-6;
        assert!((t - want).abs() < 2e-3 * want, "{i} A: blew at {t}, want {want}");
        assert!(d.message.starts_with(&format!("X1 blew at t = ")) && d.message.contains("I²t = 700 mA²s"), "{}", d.message);
    }
    // 1.85 A < itrip: never blows (W -> 0.66 A^2 s)
    let c = with_i("fuse", Some("fast"), "{}", 1.85);
    let w = analysis::tran(&c, 3.0, 0.01).unwrap();
    assert!(w.diags.is_empty(), "{:?}", w.diags);
    // cold resistance 0.1 / irated^1.3 and the hot rise r (1 + 3 W / i2t)
    let op = analysis::op(&with_i("fuse", Some("fast"), "{}", 1.0)).unwrap();
    let wss = tau * 1.0;
    assert!(close(v(&op, "a"), 0.1 * (1.0 + 3.0 * wss / 0.7), 1e-6), "{}", v(&op, "a"));
    // one-node law with the pre-0.6.1 slow values given (i2t 20, itrip 1.5, no body node): 10 A blows after ~0.2 s
    let c = with_step("fuse", Some("slow"), r#"{"itrip":1.5,"i2t":20,"k_body":0}"#, 10.0);
    let w = analysis::tran(&c, 0.5, 2e-3).unwrap();
    let t = w.diags.iter().find(|d| d.code == "W_FUSE_BLOWN").unwrap().time.unwrap();
    let tau: f64 = 20.0 / 2.25;
    let want = -tau * (1.0 - 20.0 / (100.0 * tau)).ln();
    assert!((t - want).abs() < 2e-3 * want, "{t} {want}");
}

#[test]
fn breaker_magnetic_trip_and_reset() {
    // ramp 0 -> 20 V over 20 ms into 1 ohm: 10 A (imag) at V = 10 (1 + r(W)), with
    // r = 0.1 (1 + 3 W / i2t) and W = int i^2 dt ~ 0.367 A^2 s at the trip -> r = 0.1055
    let c = net_var(
        &[
            ("V1", "vpwl", &["v", "0"], r#"{"points":[[0,0],[0.02,20]]}"#),
            ("RL", "res", &["v", "a"], r#"{"r":1}"#),
            ("X1", "fuse", &["a", "0"], "{}"),
        ],
        &[("X1", "breaker")],
    );
    let w = analysis::tran(&c, 0.02, 1e-4).unwrap();
    let d = w.diags.iter().find(|d| d.code == "W_FUSE_BLOWN").expect("trip");
    assert!(d.message.starts_with("X1 tripped at t = "), "{}", d.message);
    let t = d.time.unwrap();
    assert!((t - 0.0110555).abs() < 2e-6, "{t}");
    // reset by click in the live view: conducts again
    let c = net_var(
        &[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("RL", "res", &["v", "a"], r#"{"r":1}"#), ("X1", "fuse", &["a", "0"], r#"{"blown":1}"#)],
        &[("X1", "breaker")],
    );
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1000.0);
    assert!(l.frame().node_v[l.frame().net_names.iter().position(|n| n == "a").unwrap()] > 4.99);
    l.set_param("X1", "blown", 0.0).unwrap();
    l.advance(1e-3, 1000.0);
    let a = l.frame().node_v[l.frame().net_names.iter().position(|n| n == "a").unwrap()];
    assert!(close(a, 5.0 * 0.1 / 1.1, 1e-3), "{a}");
}

#[test]
fn ntc_beta_model_and_self_heating() {
    // 10 uA: no self-heating; R(50 C) = 10k exp(3950 (1/323.15 - 1/298.15))
    let r50 = 10e3 * (3950.0f64 * (1.0 / 323.15 - 1.0 / 298.15)).exp();
    let op = analysis::op(&with_i("ntc", None, r#"{"t_amb":50}"#, 10e-6)).unwrap();
    assert!(close(v(&op, "a"), r50 * 10e-6, 1e-4), "{} vs {}", v(&op, "a"), r50 * 10e-6);
    let op = analysis::op(&with_i("ntc", None, "{}", 10e-6)).unwrap();
    assert!(close(v(&op, "a"), 0.1, 1e-4));
    // Steinhart-Hart (a, b, c fitted to a 10 k NTC)
    let (a, b, cc) = (1.009249522e-3, 2.378405444e-4, 2.019202697e-7);
    let p = format!(r#"{{"sh_a":{a},"sh_b":{b},"sh_c":{cc},"t_amb":25}}"#);
    let op = analysis::op(&with_i("ntc", None, &p, 10e-6)).unwrap();
    let r = v(&op, "a") / 10e-6;
    let y = r.ln();
    let tk = 1.0 / (a + b * y + cc * y * y * y);
    assert!((tk - 298.15).abs() < 0.01, "{tk}");
    // inrush limiter at 1 A: T = 25 + I^2 R(T) / 0.012, R = 5 exp(2800 (1/T - 1/298.15))
    let mut t: f64 = 25.0;
    for _ in 0..200 {
        let r = 5.0 * (2800.0 * (1.0 / (t + 273.15) - 1.0 / 298.15)).exp();
        t = 0.5 * t + 0.5 * (25.0 + r / 0.012);
    }
    let r = 5.0 * (2800.0 * (1.0 / (t + 273.15) - 1.0 / 298.15)).exp();
    let op = analysis::op(&with_i("ntc", Some("icl"), "{}", 1.0)).unwrap();
    assert!(close(v(&op, "a"), r, 1e-3), "{} vs {r} (T = {t})", v(&op, "a"));
}

#[test]
fn ntc_cools_with_time_constant() {
    // icl at 1 A from t = 0 (cold): T rises toward the steady state with tau = 60 s
    // 0.2 A switched on: T rises toward 25 + P / delta with tau = cth / delta = 60 s
    let c = with_step("ntc", Some("icl"), "{}", 0.2);
    let w = analysis::tran(&c, 300.0, 1.0).unwrap();
    let v0 = wave_at(&w, "V(a)", 1e-3);
    let vend = *wave(&w, "V(a)").last().unwrap();
    let v60 = wave_at(&w, "V(a)", 60.0);
    assert!(close(v0, 1.0, 1e-3), "{v0}");
    let f = (v0 - v60) / (v0 - vend);
    // R(T) is nonlinear and P falls as R drops, so the response is faster than 63 % at tau
    assert!(f > 0.6 && f < 0.8, "{f}");
}

#[test]
fn ptc_switching_linear_and_rtd() {
    let rr = |kind: &str, var: Option<&str>, t: f64| {
        let p = format!(r#"{{"t_amb":{t}}}"#);
        let op = analysis::op(&with_i(kind, var, &p, 1e-5)).unwrap();
        v(&op, "a") / 1e-5
    };
    // switching PTC: rmin = r25 e^(-0.01 (80 - 25)); 100 C: 2 rmin e^(0.15 * 20)
    let rmin = 100.0 * (-0.55f64).exp();
    assert!(close(rr("ptc", None, 100.0), 2.0 * rmin * 3f64.exp(), 1e-2), "{}", rr("ptc", None, 100.0));
    assert!(close(rr("ptc", None, 0.0), 100.0 * 0.25f64.exp(), 1e-2));
    // ceiling r_max_ratio * r25
    assert!(close(rr("ptc", None, 250.0), 1e6, 2e-2), "{}", rr("ptc", None, 250.0));
    // KTY: r25 (1 + a dT + b dT^2)
    assert!(close(rr("ptc", Some("linear"), 100.0), 1000.0 * (1.0 + 7.88e-3 * 75.0 + 1.937e-5 * 5625.0), 1e-4));
    // Pt100 Callendar-Van Dusen
    assert!(close(rr("rtd", None, 100.0), 138.5055, 1e-4), "{}", rr("rtd", None, 100.0));
    assert!(close(rr("rtd", None, -100.0), 60.2559, 1e-4), "{}", rr("rtd", None, -100.0));
    assert!(close(rr("rtd", Some("pt1000"), 0.0), 1000.0, 1e-4));
    assert!(close(rr("rtd", Some("ni1000"), 100.0), 1000.0 * (1.0 + 0.5485 + 6.65e-6 * 1e4), 1e-4));
}

#[test]
fn thermocouple_emf_nist() {
    // NIST tables: K(100) = 4.096 mV, K(25) = 1.000 mV, J(100) = 5.269, T(100) = 4.279, E(100) = 6.319, N(100) = 2.774
    assert!((thermocouple_emf("K", 100.0, 0.0) - 4.096e-3).abs() < 2e-6);
    assert!((thermocouple_emf("K", 25.0, 0.0) - 1.000e-3).abs() < 2e-6);
    assert!((thermocouple_emf("K", -100.0, 0.0) + 3.554e-3).abs() < 2e-6);
    assert!((thermocouple_emf("J", 100.0, 0.0) - 5.269e-3).abs() < 2e-6);
    assert!((thermocouple_emf("T", 100.0, 0.0) - 4.279e-3).abs() < 2e-6);
    assert!((thermocouple_emf("T", -100.0, 0.0) + 3.379e-3).abs() < 2e-6);
    assert!((thermocouple_emf("E", 100.0, 0.0) - 6.319e-3).abs() < 2e-6);
    assert!((thermocouple_emf("N", 100.0, 0.0) - 2.774e-3).abs() < 2e-6);
    assert!((thermocouple_emf("K", 1000.0, 0.0) - 41.276e-3).abs() < 5e-6);
    // ranges with their own ITS-90 coefficient sets: E and N below 0 degC, J above 760 degC
    assert!((thermocouple_emf("E", -100.0, 0.0) + 5.237e-3).abs() < 3e-6);
    assert!((thermocouple_emf("E", -200.0, 0.0) + 8.825e-3).abs() < 3e-6);
    assert!((thermocouple_emf("N", -100.0, 0.0) + 2.407e-3).abs() < 3e-6);
    assert!((thermocouple_emf("N", -200.0, 0.0) + 3.990e-3).abs() < 3e-6);
    assert!((thermocouple_emf("J", 1000.0, 0.0) - 57.953e-3).abs() < 5e-6);
    // in a circuit: + pin open-circuit voltage E(t_hot) - E(t_cold)
    let c = net(&[("X1", "tcouple", &["a", "0"], r#"{"t_hot":100,"t_cold":25}"#), ("R1", "res", &["a", "0"], r#"{"r":1e9}"#)]);
    let op = analysis::op(&c).unwrap();
    assert!((v(&op, "a") - 3.096e-3).abs() < 3e-6, "{}", v(&op, "a"));
}

#[test]
fn pptc_holds_trips_and_limits() {
    let build = |vs: f64, rl: f64| {
        let vp = format!(r#"{{"v1":0,"v2":{vs},"delay":1e-6,"rise":1e-7,"width":1e9,"period":2e9}}"#);
        let rp = format!(r#"{{"r":{rl}}}"#);
        net(&[("V1", "vpulse", &["v", "0"], &vp), ("RL", "res", &["v", "a"], &rp), ("X1", "pptc", &["a", "0"], "{}")])
    };
    let build_dc = |vs: f64, rl: f64| {
        let vp = format!(r#"{{"v":{vs}}}"#);
        let rp = format!(r#"{{"r":{rl}}}"#);
        net(&[("V1", "vdc", &["v", "0"], &vp), ("RL", "res", &["v", "a"], &rp), ("X1", "pptc", &["a", "0"], "{}")])
    };
    // hold: 0.5 A through r_ref = 0.375 stays cool
    let op = analysis::op(&build_dc(5.0, 10.0 - 0.375)).unwrap();
    let i = (5.0 - v(&op, "a")) / (10.0 - 0.375);
    assert!(i > 0.49, "{i}");
    // 1.5 A > itrip: tripped state, current falls to the P = (T - t_amb)/rth level
    let op = analysis::op(&build_dc(15.0, 10.0)).unwrap();
    let i = (15.0 - v(&op, "a")) / 10.0;
    let p = v(&op, "a") * i;
    assert!(i < 0.1 && p > 0.1 && p < 1.5, "i {i} p {p}");
    // trip time at i_ttrip = 8 A is about t_trip = 0.1 s (untripped r_ref = (r_min + rmax) / 2 = (0.15 + 0.27) / 2)
    let c = build(8.0 * (0.21 + 0.625), 0.625);
    let w = analysis::tran(&c, 0.3, 1e-3).unwrap();
    let k = wave(&w, "V(a)").iter().position(|&x| x > 4.0).expect("tripped");
    let t = w.t[k];
    assert!(t > 0.08 && t < 0.16, "trip at {t}");
}

#[test]
fn thermal_diags() {
    let r = net_unchecked(&[("I1", "idc", &["a", "0"], r#"{"i":1e-3}"#), ("X1", "pptc", &["a", "0"], r#"{"ihold":2,"itrip":1}"#)]);
    let d = match r {
        Ok(c) => c.diags,
        Err(d) => d,
    };
    assert!(d.iter().any(|d| d.message == "X1 (pptc) parameter ihold = 2 must be below itrip = 1."), "{d:#?}");
    // NTC over its power rating
    let op = analysis::op(&with_i("ntc", None, "{}", 50e-3)).unwrap();
    assert!(op.diags.iter().any(|d| d.code == "W_RATING" && d.message.starts_with("X1 power ")), "{:?}", op.diags);
}

/// Bimetal thermostat (`fuse` variant `thermostat`): open above t_open, reclosed below t_close;
/// with strong self-heating it cycles (opens, cools, recloses).
#[test]
fn thermostat_opens_hot_and_recloses() {
    for (amb, closed) in [(25.0, true), (80.0, false)] {
        let p = format!(r#"{{"t_amb":{amb}}}"#);
        let op = analysis::op(&net_var(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("F1", "fuse", &["a", "b"], &p), ("RL", "res", &["b", "0"], r#"{"r":10}"#)], &[("F1", "thermostat")])).unwrap();
        assert_eq!(v(&op, "b") > 9.0, closed, "{amb}");
    }
    // 2 A through 0.1 ohm, rth 200 K/W: 80 K rise -> opens at 70 C, recloses at 55 C, cycles
    let c = net_var(&[("V1", "vdc", &["a", "0"], r#"{"v":20}"#), ("F1", "fuse", &["a", "b"], r#"{"rth":200,"tau_th":1}"#), ("RL", "res", &["b", "0"], r#"{"r":10}"#)], &[("F1", "thermostat")]);
    let w = analysis::tran(&c, 10.0, 1e-2).unwrap();
    let opens = rising_crossings(&w, "I(RL)", 1.0).len();
    assert!(opens >= 2, "{opens} recloses");
    assert!(wave(&w, "I(RL)").iter().any(|i| i.abs() < 1e-3));
}

/// audit-ext EXT-07: a thermistor in a document that starts at rest (every new editor document) is at its ambient
/// temperature from the first frame, not at 0 degC warming up over minutes; the temperature slider acts at once.
#[test]
fn ntc_starts_at_ambient_from_rest() {
    let json = r#"{"bsc":1,"sim":{"start":"rest"},"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":10000}},{"id":"RT1","type":"ntc","variant":"sensor","pins":[[4,0],[4,4]],"p":{"r25":10000,"beta":3950,"t_amb":25}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4]]}"#;
    let c = bs_engine::load(json).unwrap();
    let mid = c.net_at([4, 0]).unwrap();
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-3, 1e9);
    let v = l.frame().node_v[mid];
    assert!((v - 2.5).abs() < 0.02, "10 k / 10 k at 25 degC: {v}");
    // 50 degC: R = 10k exp(3950 (1/323.15 - 1/298.15)) = 3.59 k
    l.set_param("RT1", "t_amb", 50.0).unwrap();
    l.advance(1e-3, 1e9);
    let v = l.frame().node_v[mid];
    let want = 5.0 * 3.588e3 / (10e3 + 3.588e3);
    assert!((v - want).abs() < 0.03, "{v} {want}");
}

/// An inrush limiter takes a surge far over its pmax for a few milliseconds: 20 V into a cold 10 ohm and 100 uF is 40 W at the
/// first instant (hand calculation V^2 / R), 4 J in all into a part that holds 12 mW per kelvin and takes 60 s to heat, so
/// the heat it holds stays under 0.1 W and pmax = 2.5 W is not exceeded. The warning compares the heat the part holds
/// (delta (T - t_amb)), as it did the steady power at rest. A steady 1 A through it heats it to about 1 W and does warn, with the
/// steady value (before: the first sample over the limit, 3.6 W for the 40 W surge, was reported).
#[test]
fn ntc_surge_is_judged_on_the_heat_it_holds() {
    let vp = r#"{"v1":0,"v2":20,"delay":1e-3,"rise":1e-6,"width":1e9,"period":2e9}"#;
    let c = net_var(
        &[("V1", "vpulse", &["a", "0"], vp), ("X1", "ntc", &["a", "b"], r#"{"r25":10,"beta":3000,"pmax":2.5}"#), ("C1", "cap", &["b", "0"], r#"{"c":100e-6}"#)],
        &[("X1", "icl")],
    );
    let w = analysis::tran(&c, 0.05, 5e-5).unwrap();
    let peak = wave(&w, "V(a)").iter().zip(wave(&w, "V(b)")).map(|(a, b)| (a - b).powi(2) / 10.0).fold(0.0, f64::max);
    assert!(peak > 30.0, "surge {peak} W");
    assert!(!w.diags.iter().any(|d| d.code == "W_RATING"), "{:?}", w.diags);
    // 1 A for good: 10 W cold, it heats until delta (T - t_amb) = R(T) i^2 (about 1 W, hand-solved), over pmax = 0.5 W
    let c = net_var(&[("I1", "idc", &["a", "0"], r#"{"i":1}"#), ("X1", "ntc", &["a", "0"], r#"{"r25":10,"beta":3000,"pmax":0.5,"tau":0.05}"#)], &[("X1", "icl")]);
    let w = analysis::tran(&c, 0.5, 1e-3).unwrap();
    let d = w.diags.iter().find(|d| d.code == "W_RATING").unwrap_or_else(|| panic!("{:?}", w.diags));
    assert!(d.message.starts_with("X1 power ") && d.message.contains("exceeds pmax = 500 mW"), "{}", d.message);
}
