//! Datasheet helpers of 0.6.1 (P1 audit round): an LED's Vf at a test current and its IV curve, a MOSFET's Rds(on) at a gate
//! voltage, an IGBT's on-state slope, tail and co-packed diode, a battery's own open-circuit curve. Each against a hand
//! calculation; parts that set none of the keys are covered by the hnative hashes and `bspice verify`.
use crate::common;
use bs_engine::analysis;
use common::*;

const KOQ: f64 = 1.38064852e-23 / 1.6021766208e-19;
const VT: f64 = KOQ * (27.0 + 273.15);

fn json_op(parts: &str, wires: &str) -> bs_engine::OpResult {
    let c = bs_engine::load(&format!(r#"{{"bsc":1,"parts":[{parts},{{"id":"G","type":"gnd","pins":[[0,40]]}}],"wires":[{wires}]}}"#)).unwrap();
    analysis::op(&c).unwrap()
}

#[test]
fn led_forward_voltage_at_the_test_current() {
    // 20 mA into the LED: its voltage is the datasheet Vf
    let go = |p: &str, i: f64| {
        let c = net(&[("I1", "idc", &["a", "0"], &format!(r#"{{"i":{i}}}"#)), ("D1", "led", &["a", "0"], p)]);
        v(&analysis::op(&c).unwrap(), "a")
    };
    assert!((go(r#"{"vf":1.9,"if_test":0.02}"#, 0.02) - 1.9).abs() < 1e-3);
    // N and RS given: the solved IS goes with them, and at 5 mA the voltage follows the ideal law
    let (n, rs, vf, it) = (2.2, 3.0, 2.1, 0.02);
    let is = it / (((vf - it * rs) / (n * VT)).exp() - 1.0);
    let want = n * VT * (5e-3 / is + 1.0).ln() + 5e-3 * rs;
    let got = go(r#"{"vf":2.1,"n":2.2,"rs":3,"color":"green"}"#, 5e-3);
    assert!((got - want).abs() < 2e-3, "{got} vs {want}");
    // a given IS wins over Vf
    let plain = go(r#"{"is":1e-18}"#, 0.02);
    assert!((go(r#"{"is":1e-18,"vf":3.3}"#, 0.02) - plain).abs() < 1e-12);
}

#[test]
fn led_iv_curve_is_fitted() {
    // points of a known diode (IS 1e-20, N 2, RS 2): the fit recovers its voltage at a current between them
    let (is, n, rs) = (1e-20f64, 2.0, 2.0);
    let vat = |i: f64| n * VT * (i / is + 1.0).ln() + i * rs;
    let pts: Vec<String> = [1e-3, 3e-3, 1e-2, 3e-2, 6e-2].iter().map(|&i| format!("[{},{}]", vat(i), i)).collect();
    let p = format!(r#"{{"rs":2,"iv":[{}]}}"#, pts.join(","));
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.02}"#), ("D1", "led", &["a", "0"], &p)]);
    let got = v(&analysis::op(&c).unwrap(), "a");
    assert!((got - vat(0.02)).abs() < 2e-3, "{got} vs {}", vat(0.02));
}

/// Vds of an N-channel level-1 MOSFET (kp from `beta`) at drain current `id` by bisection: beta vds (vgst - vds/2) (1 + lambda vds) = id
fn vds_level1(beta: f64, vgst: f64, lambda: f64, id: f64) -> f64 {
    let (mut lo, mut hi) = (0.0f64, vgst);
    for _ in 0..100 {
        let m = 0.5 * (lo + hi);
        if beta * m * (vgst - 0.5 * m) * (1.0 + lambda * m) > id { hi = m } else { lo = m }
    }
    lo
}

#[test]
fn mosfet_rdson_sets_the_transconductance() {
    // Rds(on) 0.05 ohm at 10 V with VTO 3: 1 A at 10 V on the gate gives about 50 mV (triode correction included)
    let run = |kind: &str, p: &str, vg: f64, id: f64| {
        let (sg, sd) = if kind == "nmos" { (vg, id) } else { (-vg, -id) };
        let c = net(&[
            ("V1", "vdc", &["g", "0"], &format!(r#"{{"v":{sg}}}"#)),
            ("I1", "idc", &["0", "d"], &format!(r#"{{"i":{}}}"#, -sd)),
            ("M1", kind, &["d", "g", "0"], p),
        ]);
        v(&analysis::op(&c).unwrap(), "d")
    };
    let beta = 1.0 / (0.05 * 7.0);
    let want = vds_level1(beta, 7.0, 0.01, 1.0);
    let got = run("nmos", r#"{"vto":3,"rdson":0.05,"vgs_rds":10}"#, 10.0, 1.0);
    assert!((got - want).abs() < 1e-4, "{got} vs {want}");
    // RD and RS count in the datasheet figure: the channel is Rds(on) - RD - RS
    let beta = 1.0 / (0.03 * 7.0);
    let want = vds_level1(beta, 7.0, 0.01, 1.0) + 1.0 * 0.02;
    let got = run("nmos", r#"{"vto":3,"rdson":0.05,"rd":0.01,"rs":0.01}"#, 10.0, 1.0);
    assert!((got - want).abs() < 2e-4, "{got} vs {want}");
    // two figures solve the threshold: vth 2, beta 3.125 gives 0.04 ohm at 10 V and 0.128 ohm at 4.5 V
    let beta = 3.125;
    let got = run("nmos", r#"{"rdson":0.04,"rdson2":0.128}"#, 4.5, 0.1);
    let want = vds_level1(beta, 2.5, 0.01, 0.1);
    assert!((got - want).abs() < 2e-4, "{got} vs {want}");
    // a P-channel part is the mirror image
    let got = run("pmos", r#"{"vto":-3,"rdson":0.05}"#, 10.0, 1.0);
    let want = vds_level1(1.0 / (0.05 * 7.0), 7.0, 0.01, 1.0);
    assert!((got + want).abs() < 1e-4, "{got} vs {}", -want);
    // a typed Rds(on) wins over a KP the part carries (beta W1-19: every placed power MOSFET carries its preset's KP): KP 20
    // keeps the channel, 1 / (20 x 7) ohm at 10 V, and RD takes the rest of the 0.05 ohm
    let got = run("nmos", r#"{"vto":3,"kp":20,"rdson":0.05}"#, 10.0, 1.0);
    let want = vds_level1(20.0, 7.0, 0.01, 1.0) + 1.0 * (0.05 - 1.0 / (20.0 * 7.0));
    assert!((got - want).abs() < 2e-4, "{got} vs {want}");
    // a KP whose channel alone is more than Rds(on) (0.1 x 7: 1.43 ohm) is solved from Rds(on) instead
    let got = run("nmos", r#"{"vto":3,"kp":0.1,"rdson":0.05}"#, 10.0, 1.0);
    let want = vds_level1(1.0 / (0.05 * 7.0), 7.0, 0.01, 1.0);
    assert!((got - want).abs() < 1e-4, "{got} vs {want}");
}

#[test]
fn igbt_on_state_slope_tail_and_copacked_diode() {
    let vce = |p: &str, ic: f64| {
        let c = net(&[
            ("V1", "vdc", &["g", "0"], r#"{"v":15}"#),
            ("I1", "idc", &["0", "c"], &format!(r#"{{"i":{}}}"#, -ic)),
            ("Q1", "igbt", &["c", "g", "0"], p),
        ]);
        v(&analysis::op(&c).unwrap(), "c")
    };
    // rce adds its resistance in series: 1 ohm is about 10 V more at 10 A
    let base = vce(r#"{"vth":5,"kp":1,"vce_sat":1.5}"#, 10.0);
    let slope = vce(r#"{"vth":5,"kp":1,"vce_sat":1.5,"rce":1.0}"#, 10.0);
    assert!(slope - base > 9.0 && slope - base < 10.5, "{base} -> {slope}");
    // Vce(sat) at 1 A with no rce is the old model
    assert_eq!(vce(r#"{"vth":5,"kp":1,"vce_sat":1.5,"ic_vce":1}"#, 10.0).to_bits(), base.to_bits());
    // the co-packed diode conducts emitter to collector at its Vf (1.5 V at 1 A, 10 mohm)
    let c = net(&[("V1", "vdc", &["c", "0"], r#"{"v":-5}"#), ("R1", "res", &["c", "x"], r#"{"r":3.5}"#), ("V2", "vdc", &["x", "0"], r#"{"v":0}"#), ("Q1", "igbt", &["c", "0", "0"], r#"{"fwd":1,"fwd_vf":1.5,"fwd_if":1,"fwd_rs":0.01}"#)]);
    let _ = c;
    let c = net(&[("V1", "vdc", &["s", "0"], r#"{"v":-5}"#), ("R1", "res", &["s", "c"], r#"{"r":3.5}"#), ("Q1", "igbt", &["c", "0", "0"], r#"{"fwd":1,"fwd_vf":1.5,"fwd_if":1,"fwd_rs":0.01}"#)]);
    let vc = v(&analysis::op(&c).unwrap(), "c");
    assert!((vc + 1.5).abs() < 0.04, "{vc}");
    // tail: 10 V through 10 ohm, gate off at 10 us; 3 us later the load still carries 0.3 I0 exp(-3 us / 5 us)
    let tail = |p: &str| {
        let c = net(&[
            ("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#),
            ("R1", "res", &["vcc", "c"], r#"{"r":10}"#),
            ("VG", "vpulse", &["g", "0"], r#"{"v1":15,"v2":0,"delay":10e-6,"rise":1e-9,"fall":1e-9,"width":1,"period":2}"#),
            ("Q1", "igbt", &["c", "g", "0"], p),
        ]);
        let w = analysis::tran(&c, 25e-6, 5e-8).unwrap();
        let s = &w.get("I(R1)").unwrap().values;
        let at = |t: f64| {
            let k = w.t.partition_point(|&x| x < t);
            s[k.min(s.len() - 1)]
        };
        (at(9.5e-6), at(13e-6), at(20e-6))
    };
    let (i0, i3, i10) = tail(r#"{"vth":5,"kp":1,"vce_sat":1.5,"tf":5e-6,"tail_frac":0.3}"#);
    let want3 = 0.3 * i0 * (-3.0f64 / 5.0).exp();
    assert!((i3 - want3).abs() < 0.2 * want3, "tail at 3 us: {i3} vs {want3} (I0 {i0})");
    let want10 = 0.3 * i0 * (-10.0f64 / 5.0).exp();
    assert!((i10 - want10).abs() < 0.25 * want10, "tail at 10 us: {i10} vs {want10}");
    let (_, n3, _) = tail(r#"{"vth":5,"kp":1,"vce_sat":1.5}"#);
    assert!(n3.abs() < 1e-3, "no tail: {n3}");
}

#[test]
fn battery_own_open_circuit_curve() {
    let ocv = |p: &str| {
        let op = json_op(&format!(r#"{{"id":"B1","type":"battery","variant":"liion","pins":[[0,0],[0,40]],"p":{p}}}"#), "");
        op.node_v[1]
    };
    // soc 0.5 on the chemistry table: 3.79 V (the table's own point); a straight curve 3.0 to 4.0 V gives 3.5 V
    assert!((ocv(r#"{"soc":0.5}"#) - 3.79).abs() < 1e-9);
    assert!((ocv(r#"{"soc":0.5,"ocv":[[0,3.0],[1,4.0]]}"#) - 3.5).abs() < 1e-9);
    // the same points as the table give the same voltage (the table is piecewise linear on tenths of the charge)
    let pts = "[[0,3.0],[0.1,3.45],[0.2,3.6],[0.3,3.68],[0.4,3.74],[0.5,3.79],[0.6,3.84],[0.7,3.9],[0.8,3.97],[0.9,4.07],[1,4.2]]";
    assert!((ocv(&format!(r#"{{"soc":0.63,"ocv":{pts}}}"#)) - ocv(r#"{"soc":0.63}"#)).abs() < 1e-9);
    // cells multiply it
    assert!((ocv(r#"{"soc":0.5,"cells":3,"ocv":[[0,3.0],[1,4.0]]}"#) - 10.5).abs() < 1e-9);
}

#[test]
fn diode_vf_and_reverse_leakage_helpers() {
    // 10 mA into a diode given by Vf 0.7 V at 10 mA (N 1.1, RS 0.5): 0.7 V
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("D1", "diode", &["a", "0"], r#"{"vf":0.7,"n":1.1,"rs":0.5}"#)]);
    assert!((v(&analysis::op(&c).unwrap(), "a") - 0.7).abs() < 1e-3);
    // a given IS wins
    let a = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("D1", "diode", &["a", "0"], r#"{"is":1e-12,"vf":0.2}"#)]);
    let b = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("D1", "diode", &["a", "0"], r#"{"is":1e-12}"#)]);
    assert_eq!(v(&analysis::op(&a).unwrap(), "a").to_bits(), v(&analysis::op(&b).unwrap(), "a").to_bits());
    // Ir 1 uA reverse (flat above a few Vt): through 1 k the current is 1 uA to 1 % at 10 V and at 40 V, and the forward voltage at 10 mA is not disturbed
    for vr in [-10.0, -40.0] {
        let r = net(&[("V1", "vdc", &["s", "0"], &format!(r#"{{"v":{vr}}}"#)), ("R1", "res", &["s", "a"], r#"{"r":1000}"#), ("D1", "diode", &["a", "0"], r#"{"ir":1e-6}"#)]);
        let op = analysis::op(&r).unwrap();
        let i = (v(&op, "s") - v(&op, "a")) / 1000.0;
        assert!((i.abs() - 1e-6).abs() < 1e-8, "{vr}: {i}");
    }
    let f = net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("D1", "diode", &["a", "0"], r#"{"vf":0.7,"ir":1e-6}"#)]);
    assert!((v(&analysis::op(&f).unwrap(), "a") - 0.7).abs() < 3e-3);
}

#[test]
fn igbt_datasheet_capacitances_map_to_the_model() {
    use bs_engine::devices::semi::igbt_caps;
    let part = |p: &str| bs_engine::circuit::Part { id: "Q1".into(), kind: "igbt".into(), variant: None, pins: vec![], nets: vec![], p: serde_json::from_str(p).unwrap() };
    // Cres = Cgd, Cies = Cgs + Cgd, Coes = Cce + Cgd
    let (cgs, cgd, cce) = igbt_caps(&part(r#"{"cies":2e-9,"coes":5e-10,"cres":2e-10}"#));
    assert!((cgs - 1.8e-9).abs() < 1e-18 && (cgd - 2e-10).abs() < 1e-18 && (cce - 3e-10).abs() < 1e-18, "{cgs} {cgd} {cce}");
    // cgs / cgd alone are used as given; nothing given gives nothing
    assert_eq!(igbt_caps(&part(r#"{"cgs":1e-9,"cgd":1e-10}"#)), (1e-9, 1e-10, 0.0));
    assert_eq!(igbt_caps(&part(r#"{}"#)), (0.0, 0.0, 0.0));
    // the datasheet figures replace the preset cgs 900 pF / cgd 200 pF every placed IGBT carries (catalog.ts IGBT_CAPS):
    // Cies 1 nF, Coes 100 pF, Cres 20 pF give Cgs 980 pF, Cgd 20 pF, Cce 80 pF (before: 900 pF, 200 pF and 0)
    let (cgs, cgd, cce) = igbt_caps(&part(r#"{"cgs":9e-10,"cgd":2e-10,"cies":1e-9,"coes":1e-10,"cres":2e-11}"#));
    assert!((cgs - 9.8e-10).abs() < 1e-21 && (cgd - 2e-11).abs() < 1e-21 && (cce - 8e-11).abs() < 1e-21, "{cgs} {cgd} {cce}");
    assert_eq!(igbt_caps(&part(r#"{"cgs":1e-9,"cgd":1e-10,"cies":9e-9}"#)), (9e-9 - 1e-10, 1e-10, 0.0));
    // and the export carries all three
    let c = bs_engine::load(r#"{"bsc":1,"parts":[{"id":"Q1","type":"igbt","pins":[[0,0],[2,2],[0,4]],"p":{"cies":2e-9,"coes":5e-10,"cres":2e-10}},{"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"C","at":[0,0]}]}"#).unwrap();
    let s = bs_engine::export::to_spice_deck(&c, &[".op"]);
    assert!(s.contains("CQ1_GS ") && s.contains("1.80000") && s.contains("CQ1_GD ") && s.contains("2e-10") && s.contains("CQ1_CE ") && s.contains("3e-10"), "{s}");
    // a gate step through 1 k with collector and emitter shorted, the datasheet's Cies condition: Cres sits on the outer
    // collector (beta W1-21; on the inner node the off collector diode left it floating and the gate saw Cies - Cres = 1.8 nF),
    // so the gate charges Cies = 2 nF, tau = 2 us
    let c = net(&[
        ("V1", "vpulse", &["s", "0"], r#"{"v1":0,"v2":3,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["s", "g"], r#"{"r":1000}"#),
        ("Q1", "igbt", &["0", "g", "0"], r#"{"cies":2e-9,"cres":2e-10}"#),
    ]);
    let w = analysis::tran(&c, 6e-6, 1e-8).unwrap();
    let s = &w.get("V(g)").unwrap().values;
    let k = w.t.partition_point(|&x| x < 2e-6);
    let want = 3.0 * (1.0 - (-2e-6f64 / 2e-6).exp());
    assert!((s[k] - want).abs() < 0.05 * want, "{} vs {want}", s[k]);
    // the same with the preset cgs / cgd of a placed IGBT still in the part: the datasheet figures set the gate, tau = 2 us
    // (with the preset winning it was 1 k x 1.1 nF)
    let c = net(&[
        ("V1", "vpulse", &["s", "0"], r#"{"v1":0,"v2":3,"delay":0,"rise":1e-9,"width":1,"period":2}"#),
        ("R1", "res", &["s", "g"], r#"{"r":1000}"#),
        ("Q1", "igbt", &["0", "g", "0"], r#"{"cgs":9e-10,"cgd":2e-10,"cies":2e-9,"cres":2e-10}"#),
    ]);
    let w = analysis::tran(&c, 6e-6, 1e-8).unwrap();
    let s = &w.get("V(g)").unwrap().values;
    let k = w.t.partition_point(|&x| x < 2e-6);
    assert!((s[k] - want).abs() < 0.05 * want, "preset caps in the part: {} vs {want}", s[k]);
}
