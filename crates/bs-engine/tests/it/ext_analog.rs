//! darr, timer556, pot_dual, xfmr_multi, bridge_sensor, asensor, inamp, isense_hall, mult, audioamp, digipot, display.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;
use std::f64::consts::PI;

type P<'a> = (&'a str, &'a str, &'a [&'a str], &'a str);

fn op_of(parts: &[P], var: &[(&str, &str)]) -> OpResult {
    analysis::op(&net_var(parts, var)).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
fn uln2003_sinks_the_load() {
    for (vin, on) in [(5.0, true), (0.0, false)] {
        let s = format!(r#"{{"v":{vin}}}"#);
        let op = op_of(
            &[
                ("V1", "vdc", &["v12", "0"], r#"{"v":12}"#),
                ("VI", "vdc", &["in1", "0"], &s),
                ("U1", "darr", &["in1", "0", "0", "0", "0", "0", "0", "0", "v12", "", "", "", "", "", "", "out1"], "{}"),
                ("RL", "res", &["v12", "out1"], r#"{"r":60}"#),
            ],
            &[("U1", "uln2003")],
        );
        let vo = v(&op, "out1");
        if on {
            // ~200 mA: Darlington saturation about 0.8 - 1.2 V
            assert!(vo > 0.6 && vo < 1.3, "{vo}");
            // input current (5 - 2 VBE) / 2.7 k
            let k = op.part_ids.iter().position(|p| p == "U1").unwrap();
            let iin = op.pin_i[k][0];
            assert!(iin > 1.0e-3 && iin < 1.6e-3, "{iin}");
        } else {
            assert!(vo > 11.9, "{vo}");
        }
    }
}

/// DEVICES_EXT B1: the `pot` variants `log` and `rlog` have an audio taper (they used to be linear).
#[test]
fn pot_log_and_rlog_tapers() {
    // the taper itself: no end resistance (its 0.005 r default is checked in review_defaults.rs)
    let at = |var: &str, pos: f64, extra: &str| {
        let p = format!(r#"{{"r":10000,"pos":{pos},"r_end":0{extra}}}"#);
        let op = op_of(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot", &["a", "0", "w"], &p)], &[("P1", var)]);
        v(&op, "w")
    };
    let log = |x: f64| (10f64.powf(2.0 * x) - 1.0) / 99.0;
    assert!(close(at("lin", 0.5, ""), 5.0, 1e-9));
    // log: the wiper has moved 9.09 % of the track from pin a at half rotation
    assert!(close(at("log", 0.5, ""), 10.0 * (1.0 - log(0.5)), 1e-9), "{}", at("log", 0.5, ""));
    // rlog is the mirror image: f = 1 - log(1 - pos)
    assert!(close(at("rlog", 0.25, ""), 10.0 * log(0.75), 1e-9), "{}", at("rlog", 0.25, ""));
    assert!(close(at("log", 0.0, ""), 10.0, 1e-6) && close(at("log", 1.0, ""), 0.0, 1e-6));
    // end resistance on both sides keeps the divider symmetric at mid travel
    assert!(close(at("lin", 0.5, r#","r_end":50"#), 5.0, 1e-9));
    assert!(close(at("lin", 0.5, ""), 5.0, 1e-9));
    // the SPICE export uses the same split
    let c = net_var(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot", &["a", "0", "w"], r#"{"r":10000,"pos":0.5,"r_end":0}"#)], &[("P1", "log")]);
    let deck = bs_engine::export::to_spice(&c);
    assert!(deck.contains("RP1A a w 9.0909090909"), "{deck}");
}

#[test]
fn timer556_two_astables() {
    let c = net(&[
        ("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#),
        ("U1", "timer556", &["d1", "t1", "c1", "vcc", "o1", "t1", "0", "t2", "o2", "vcc", "c2", "t2", "d2", "vcc"], "{}"),
        ("RA1", "res", &["vcc", "d1"], r#"{"r":1000}"#),
        ("RB1", "res", &["d1", "t1"], r#"{"r":10000}"#),
        ("C1", "cap", &["t1", "0"], r#"{"c":10e-9}"#),
        ("RA2", "res", &["vcc", "d2"], r#"{"r":1000}"#),
        ("RB2", "res", &["d2", "t2"], r#"{"r":20000}"#),
        ("C2", "cap", &["t2", "0"], r#"{"c":10e-9}"#),
        ("CC1", "cap", &["c1", "0"], r#"{"c":10e-9}"#),
        ("CC2", "cap", &["c2", "0"], r#"{"c":10e-9}"#),
    ]);
    let w = analysis::tran(&c, 3e-3, 1e-6).unwrap();
    for (n, rb) in [("V(o1)", 10e3), ("V(o2)", 20e3)] {
        let ups: Vec<f64> = rising_crossings(&w, n, 2.5).into_iter().filter(|&t| t > 1e-3).collect();
        let f = (ups.len() - 1) as f64 / (ups[ups.len() - 1] - ups[0]);
        let want = 1.0 / (0.693 * (1e3 + 2.0 * rb) * 10e-9);
        assert!((f / want - 1.0).abs() < 0.05, "{n}: {f} vs {want}");
    }
}

#[test]
fn passives_pot_dual_xfmr_bridge() {
    let op = op_of(
        &[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot_dual", &["a", "0", "w1", "a", "0", "w2"], r#"{"pos":0.25,"r_end":0}"#)],
        &[("P1", "lin")],
    );
    // wiper at pos from a: v(w) = 10 (1 - 0.25)
    assert!(close(v(&op, "w1"), 7.5, 1e-9) && close(v(&op, "w2"), 7.5, 1e-9));
    // log taper: f = (10^(2 pos) - 1)/99
    let op = op_of(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot_dual", &["a", "0", "w1", "a", "0", "w2"], r#"{"pos":0.5,"r_end":0}"#)], &[("P1", "log")]);
    assert!(close(v(&op, "w1"), 10.0 * (1.0 - 9.0 / 99.0), 1e-9), "{}", v(&op, "w1"));
    // centre-tapped transformer, ratio 2 at 1 kHz: s1 - s2 = 2 x primary, centre tap halves it
    let c = net_var(
        &[
            ("V1", "vsin", &["p", "0"], r#"{"amp":1,"freq":1000}"#),
            ("T1", "xfmr_multi", &["p", "0", "s1", "sct", "s2"], r#"{"ratio":2,"lp":0.1}"#),
            ("RL", "res", &["s1", "s2"], r#"{"r":1e6}"#),
            ("RG", "res", &["sct", "0"], r#"{"r":1}"#),
        ],
        &[("T1", "ct")],
    );
    let r = analysis::ac(&c, "V1", 1000.0, 1000.0, 1).unwrap();
    let m = |n: &str| 10f64.powf(r.get(n).unwrap().mag_db[0] / 20.0);
    assert!(close(m("V(s1)"), 1.0, 2e-3), "{}", m("V(s1)"));
    assert!(close(m("V(s2)"), 1.0, 2e-3));
    // bridge sensor: 2 mV/V at full scale with 5 V excitation -> 10 mV
    let op = op_of(&[("V1", "vdc", &["e", "0"], r#"{"v":5}"#), ("B1", "bridge_sensor", &["e", "0", "op", "om"], r#"{"x":1}"#)], &[]);
    assert!(close(v(&op, "op") - v(&op, "om"), 10e-3, 1e-6), "{}", v(&op, "op") - v(&op, "om"));
}

#[test]
fn sensors_and_amplifiers() {
    // LM35: 10 mV / degC at 25 degC
    let op = op_of(&[("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#), ("U1", "asensor", &["vcc", "0", "o"], "{}"), ("R1", "res", &["o", "0"], r#"{"r":1e6}"#)], &[("U1", "temp")]);
    assert!(close(v(&op, "o"), 0.25, 1e-3), "{}", v(&op, "o"));
    // INA128-style: Rg 1 k -> gain 1 + 2 * 24.7 k / 1 k = 50.4; 10 mV in, ref 1 V
    let op = op_of(
        &[
            ("V1", "vdc", &["vp", "0"], r#"{"v":12}"#),
            ("V2", "vdc", &["vn", "0"], r#"{"v":-12}"#),
            ("VC", "vdc", &["inm", "0"], r#"{"v":2}"#),
            ("VD", "vdc", &["inp", "inm"], r#"{"v":0.01}"#),
            ("VR", "vdc", &["ref", "0"], r#"{"v":1}"#),
            ("U1", "inamp", &["inp", "inm", "rg1", "rg2", "ref", "out", "vp", "vn"], r#"{"vos":0}"#),
            ("RG", "res", &["rg1", "rg2"], r#"{"r":1000}"#),
            ("RL", "res", &["out", "0"], r#"{"r":1e5}"#),
        ],
        &[("U1", "rg")],
    );
    let want = 1.0 + 0.01 * (1.0 + 2.0 * 24.7e3 / 1e3);
    assert!(close(v(&op, "out"), want, 2e-3), "{} {want}", v(&op, "out"));
    // ACS712-5B: 5 A -> 2.5 + 0.185 * 5 V
    let op = op_of(
        &[
            ("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#),
            ("I1", "idc", &["ipp", "0"], r#"{"i":5}"#),
            ("U1", "isense_hall", &["ipp", "0", "vcc", "0", "o", "f"], "{}"),
            ("CF", "cap", &["f", "0"], r#"{"c":1e-9}"#),
            ("R1", "res", &["o", "0"], r#"{"r":1e5}"#),
        ],
        &[],
    );
    assert!(close(v(&op, "o"), 2.5 + 0.185 * 5.0, 2e-3), "{}", v(&op, "o"));
    assert!(close(v(&op, "ipp"), 5.0 * 1.2e-3, 1e-6));
    // AD633: (2 V)(3 V)/10 + 0.5 V
    let op = op_of(
        &[
            ("V1", "vdc", &["vp", "0"], r#"{"v":15}"#),
            ("V2", "vdc", &["vn", "0"], r#"{"v":-15}"#),
            ("VX", "vdc", &["x", "0"], r#"{"v":2}"#),
            ("VY", "vdc", &["y", "0"], r#"{"v":3}"#),
            ("VZ", "vdc", &["z", "0"], r#"{"v":0.5}"#),
            ("U1", "mult", &["x", "0", "y", "0", "z", "w", "vp", "vn"], "{}"),
            ("RL", "res", &["w", "0"], r#"{"r":1e5}"#),
        ],
        &[],
    );
    assert!(close(v(&op, "w"), 1.1, 1e-3), "{}", v(&op, "w"));
}

#[test]
fn lm386_gain_pins_and_btl() {
    let build = |cap: bool| {
        let mut parts: Vec<P> = vec![
            ("V1", "vdc", &["vs", "0"], r#"{"v":9}"#),
            ("VI", "vsin", &["in", "0"], r#"{"amp":0.01,"freq":1000}"#),
            ("U1", "audioamp", &["g1", "0", "in", "0", "o", "vs", "", "g8"], "{}"),
            ("RL", "res", &["o", "0"], r#"{"r":1e5}"#),
        ];
        if cap {
            parts.push(("CG", "cap", &["g1", "g8"], r#"{"c":10e-6}"#));
        }
        net_var(&parts, &[("U1", "lm386")])
    };
    let gain = |c: &Circuit| {
        let r = analysis::ac(c, "VI", 1000.0, 1000.0, 1).unwrap();
        10f64.powf(r.get("V(o)").unwrap().mag_db[0] / 20.0)
    };
    assert!(close(gain(&build(false)), 20.0, 2e-2), "{}", gain(&build(false)));
    assert!(close(gain(&build(true)), 200.0, 3e-2), "{}", gain(&build(true)));
    // output idles at VS / 2
    let op = analysis::op(&build(false)).unwrap();
    assert!(close(v(&op, "o"), 4.5, 1e-3));
    // BTL: differential gain 20 between OUT+ and OUT-
    let c = net_var(
        &[
            ("V1", "vdc", &["vdd", "0"], r#"{"v":5}"#),
            ("VI", "vdc", &["inp", "0"], r#"{"v":0.05}"#),
            ("U1", "audioamp", &["inp", "0", "op", "om", "vdd", "0", "vdd"], "{}"),
            ("RL", "res", &["op", "om"], r#"{"r":8}"#),
        ],
        &[("U1", "btl")],
    );
    let op = analysis::op(&c).unwrap();
    let vd = v(&op, "op") - v(&op, "om");
    assert!(close(vd, 1.0 * 8.0 / 8.4, 2e-2), "{vd}");
    let _ = PI;
}

#[test]
fn digipot_updown_steps_and_display_backlight() {
    // X9C103: 10 nINC falling edges with U/nD high, nCS low: code 50 -> 60
    let c = net_var(
        &[
            ("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#),
            ("VI", "vpulse", &["inc", "0"], r#"{"v1":5,"v2":0,"delay":1e-5,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":1e-5}"#),
            ("U1", "digipot", &["inc", "vcc", "vcc", "0", "w", "0", "0", "vcc"], "{}"),
            ("RW", "res", &["w", "0"], r#"{"r":1e9}"#),
        ],
        &[("U1", "updown")],
    );
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-7);
    l.advance(10.5e-5, 1e9);
    let k = l.circuit().part_index("U1").unwrap();
    let f = l.frame();
    let code = f.extra[k][0];
    assert_eq!(code, 60.0);
    let iw = f.node_v[f.net_names.iter().position(|n| n == "w").unwrap()];
    // VH 5 V, VL 0: W = 5 * (60/99 r + rw) / (r + 2 rw) approx
    assert!(close(iw, 5.0 * (60.0 / 99.0 * 1e4 + 75.0) / (1e4 + 150.0), 1e-3), "{iw}");
    // HD44780 backlight: 5 V through 100 ohm into A-K
    let mut pins = vec!["0", "vcc", "", "", "", "", "", "", "", "", "", "", "", "", "a", "0"];
    pins[2] = "";
    let c = net_var(&[("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#), ("RB", "res", &["vcc", "a"], r#"{"r":100}"#), ("U1", "display", &pins, "{}")], &[("U1", "hd44780")]);
    let op = analysis::op(&c).unwrap();
    let i = (5.0 - v(&op, "a")) / 100.0;
    assert!(i > 15e-3 && i < 22e-3, "{i}");
}

/// ULN2003 switching times: 5 V input step, 120 ohm to 12 V (100 mA): the output falls about
/// 0.25 us after the input rises (t_on) and rises about 1 us after it falls (t_off, stored
/// base charge), as in the datasheet (0.25 / 1 us typical).
#[test]
fn uln2003_switching_times() {
    let c = net_var(
        &[
            ("VCC", "vdc", &["v12", "0"], r#"{"v":12}"#),
            ("VI", "vpulse", &["in", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":2e-5}"#),
            ("U1", "darr", &["in", "0", "0", "0", "0", "0", "0", "0", "v12", "", "", "", "", "", "", "out"], "{}"),
            ("RL", "res", &["v12", "out"], r#"{"r":120}"#),
        ],
        &[("U1", "uln2003")],
    );
    let w = analysis::tran(&c, 1.2e-5, 2e-9).unwrap();
    let s = wave(&w, "V(out)");
    let cross = |from: usize, up: bool| -> f64 {
        for k in from.max(1)..s.len() {
            if (s[k - 1] < 6.0) == up && (s[k] >= 6.0) == up {
                return w.t[k];
            }
        }
        f64::NAN
    };
    let k1 = w.t.iter().position(|&t| t > 1e-6).unwrap();
    let ton = cross(k1, false) - 1e-6;
    let k2 = w.t.iter().position(|&t| t > 6e-6).unwrap();
    let toff = cross(k2, true) - 6e-6;
    assert!(ton > 0.1e-6 && ton < 0.5e-6, "t_on {ton}");
    assert!(toff > 0.5e-6 && toff < 2e-6, "t_off {toff}");
}
