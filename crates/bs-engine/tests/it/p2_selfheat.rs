//! P2 (0.7.0): junction self-heating (devices/selfheat.rs), against hand calculations.
use crate::common;
use bs_engine::analysis;
use common::*;

const D: &str = r#""is":1e-12,"n":1.5,"rs":0.05"#;

fn diode_op(extra: &str, i: f64) -> (f64, f64) {
    let c = net(&[("I1", "idc", &["a", "0"], &format!(r#"{{"i":{i}}}"#)), ("D1", "diode", &["a", "0"], &format!("{{{D}{extra}}}"))]);
    let o = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    let k = o.part_ids.iter().position(|p| p == "D1").unwrap();
    (v(&o, "a"), o.power[k])
}

#[test]
fn steady_state_tj_is_ta_plus_p_rth() {
    let (v_cold, p_cold) = diode_op("", 0.5);
    let (v_hot, p_hot) = diode_op(r#","rth_ja":100,"tamb":25"#, 0.5);
    // hand calculation: Tj = Ta + P Rth with the power of the heated diode; the plain model at that temperature gives the same voltage
    let tj = 25.0 + 100.0 * p_hot;
    let (v_ref, _) = diode_op(&format!(r#","temp":{tj}"#), 0.5);
    assert!((v_hot - v_ref).abs() < 2e-6, "heated {v_hot} vs plain at {tj} C: {v_ref}");
    // and it is really hotter, so the forward voltage fell (about -2 mV/K)
    assert!(tj > 60.0 && v_hot < v_cold - 0.01, "tj {tj}, {v_cold} -> {v_hot}");
    assert!(p_hot < p_cold);
    // the ambient moves Tj one for one: Ta = 85 C
    let (v85, p85) = diode_op(r#","rth_ja":100,"tamb":85"#, 0.5);
    let tj85 = 85.0 + 100.0 * p85;
    let (v85r, _) = diode_op(&format!(r#","temp":{tj85}"#), 0.5);
    assert!((v85 - v85r).abs() < 2e-6);
    // rth_jc + rth_ca is the same as rth_ja
    let (vs, _) = diode_op(r#","rth_jc":25,"rth_ca":75,"tamb":25"#, 0.5);
    assert!((vs - v_hot).abs() < 1e-9);
}

#[test]
fn without_rth_nothing_changes() {
    let (a, pa) = diode_op("", 0.2);
    let (b, pb) = diode_op(r#","cth":3,"tamb":60"#, 0.2); // cth and tamb alone do not switch it on
    assert_eq!(a.to_bits(), b.to_bits());
    assert_eq!(pa.to_bits(), pb.to_bits());
}

#[test]
fn thermal_time_constant() {
    // 5 V step through 8.6 ohm into the diode (about 0.5 A), Rth 100 K/W, Cth 0.01 J/K: tau = 1 s
    let mk = |extra: &str| {
        net(&[
            ("V1", "vpulse", &["s", "0"], r#"{"v1":0,"v2":5,"delay":0.05,"rise":1e-4,"fall":1e-4,"width":100,"period":200}"#),
            ("R1", "res", &["s", "a"], r#"{"r":8.6,"tol":0}"#),
            ("D1", "diode", &["a", "0"], &format!("{{{D}{extra}}}")),
        ])
    };
    let c = mk(r#","rth_ja":100,"cth":0.01,"tamb":25"#);
    let w = analysis::tran(&c, 5.0, 0.01).unwrap_or_else(|d| panic!("{d:#?}"));
    // integrate the ODE for Tj on the recorded power (independent of the device): Cth dT/dt = P - (T - Ta)/Rth
    let (rth, cth, ta) = (100.0, 0.01, 25.0);
    let va = wave(&w, "V(a)");
    let vs = wave(&w, "V(s)");
    let pw: Vec<f64> = (0..w.t.len()).map(|k| va[k] * (vs[k] - va[k]) / 8.6).collect();
    let mut tj = vec![ta; w.t.len()];
    for k in 1..w.t.len() {
        let dt = w.t[k] - w.t[k - 1];
        let tinf = ta + 0.5 * (pw[k] + pw[k - 1]) * rth;
        tj[k] = tinf + (tj[k - 1] - tinf) * (-dt / (rth * cth)).exp();
    }
    // the model's voltage follows: V(a) at some times equals the plain diode (same current) at that Tj
    for t in [0.5, 1.0, 1.5, 2.5, 4.5] {
        let k = w.t.partition_point(|&x| x < t).min(w.t.len() - 1);
        let (vr, _) = {
            let cc = net(&[("I1", "idc", &["a", "0"], &format!(r#"{{"i":{}}}"#, (vs[k] - va[k]) / 8.6)), ("D1", "diode", &["a", "0"], &format!(r#"{{{D},"temp":{}}}"#, tj[k]))]);
            let o = analysis::op(&cc).unwrap();
            (v(&o, "a"), 0.0)
        };
        assert!((va[k] - vr).abs() < 3e-4, "t {t}: tran {} plain {} at Tj {}", va[k], vr, tj[k]);
    }
    // the rise itself: at one tau after the step Tj has gone 63.2 % of the way to its final value
    let t0 = 0.05;
    let fin = *tj.last().unwrap() - ta;
    let k1 = w.t.partition_point(|&x| x < t0 + 1.0);
    let frac = (tj[k1] - ta) / fin;
    assert!((frac - 0.632).abs() < 0.03, "{frac}");
    // and the heated result differs from the cold one, which sits at the 27 C model
    let cold = analysis::tran(&mk(""), 5.0, 0.01).unwrap();
    assert!(wave_at(&cold, "V(a)", 4.5) - wave_at(&w, "V(a)", 4.5) > 0.005);
}

#[test]
fn live_edit_turns_self_heating_on_and_shows_tj() {
    use bs_engine::Live;
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.5}"#), ("D1", "diode", &["a", "0"], &format!("{{{D},\"tamb\":25}}"))]);
    let mut l = Live::new(&c).unwrap();
    let pi = l.circuit().part_index("D1").unwrap();
    let va = |l: &Live| {
        let n = l.circuit().nets.iter().position(|n| n.name == "a").unwrap();
        l.frame().node_v[n]
    };
    let cold = va(&l);
    assert!(!l.frame().extra_names[pi].iter().any(|n| n == "tj"));
    l.set_param("D1", "rth_ja", 100.0).unwrap();
    l.advance(1e-3, 1e4);
    let hot = va(&l);
    assert!(hot < cold - 0.005, "{cold} -> {hot}");
    let k = l.frame().extra_names[pi].iter().position(|n| n == "tj").expect("tj readout");
    let tj = l.frame().extra[pi][k];
    // Tj = Ta + P Rth with the power the frame reports
    let p = l.frame().power[pi];
    assert!((tj - (25.0 + 100.0 * p)).abs() < 0.2, "tj {tj} P {p}");
    // and off again: the plain model returns
    l.set_param("D1", "rth_ja", 0.0).unwrap();
    l.advance(1e-3, 1e4);
    assert!((va(&l) - cold).abs() < 1e-6);
}

/// IGBT and LDO: the same fixed point, against the plain model at the junction temperature the heated part reports.
#[test]
fn igbt_and_ldo_self_heat() {
    // IGBT: 10 V through 2 ohm, gate 15 V. Reference: the same part with a negligible Rth at ambient = the heated Tj.
    let igbt = |extra: &str| {
        let c = net(&[
            ("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#),
            ("R1", "res", &["vcc", "c"], r#"{"r":8,"tol":0}"#),
            ("VG", "vdc", &["g", "0"], r#"{"v":15}"#),
            ("Q1", "igbt", &["c", "g", "0"], &format!(r#"{{"vth":5,"kp":2,"vce_sat":1.5{extra}}}"#)),
        ]);
        let o = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
        let k = o.part_ids.iter().position(|p| p == "Q1").unwrap();
        (v(&o, "c"), o.power[k])
    };
    let (vc_plain, _) = igbt("");
    let (vc_cold, _) = igbt(r#","rth_ja":1e-9,"tamb":27"#);
    assert!((vc_plain - vc_cold).abs() < 1e-6);
    let (vc_hot, p) = igbt(r#","rth_ja":15,"tamb":27"#);
    let tj = 27.0 + 15.0 * p;
    let (vc_ref, _) = igbt(&format!(r#","rth_ja":1e-9,"tamb":{tj}"#));
    assert!(tj > 40.0, "tj {tj}");
    assert!((vc_hot - vc_ref).abs() < 2e-6, "heated {vc_hot} vs {vc_ref} at {tj} C");
    assert!((vc_hot - vc_cold).abs() > 1e-3, "temperature must matter: {vc_cold} {vc_hot}");
    // LDO: the output follows its tempco with the junction
    let ldo = |extra: &str| {
        let c = net(&[
            ("V1", "vdc", &["in", "0"], r#"{"v":9}"#),
            ("U1", "ldo", &["in", "0", "out"], &format!(r#"{{"vset":3.3,"tc":2000,"tnom":25{extra}}}"#)),
            ("RL", "res", &["out", "0"], r#"{"r":20,"tol":0}"#),
        ]);
        let o = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
        let k = o.part_ids.iter().position(|p| p == "U1").unwrap();
        (v(&o, "out"), o.power[k])
    };
    let (v0, _) = ldo(r#","temp":25"#);
    let (vh, pl) = ldo(r#","rth_ja":40,"tamb":25"#);
    let tj = 25.0 + 40.0 * pl;
    let (vr, _) = ldo(&format!(r#","temp":{tj}"#));
    assert!(tj > 40.0 && vh > v0 + 0.01, "{v0} {vh} tj {tj}");
    assert!((vh - vr).abs() < 2e-4, "{vh} vs {vr} at {tj}");
}
