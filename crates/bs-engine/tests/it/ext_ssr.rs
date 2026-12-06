//! ssr (DEVICES_EXT A3): LED input with hysteresis, MOSFET / triac / photomos outputs.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn ssr(variant: &str, vin: &str, vload: &str, rload: f64) -> Circuit {
    let rl = format!(r#"{{"r":{rload}}}"#);
    net_var(
        &[
            ("VI", if vin.contains("points") { "vpwl" } else { "vdc" }, &["vi", "0"], vin),
            ("RI", "res", &["vi", "inp"], r#"{"r":390}"#),
            ("K1", "ssr", &["inp", "0", "o1", "o2"], "{}"),
            ("VL", if vload.contains("amp") { "vsin" } else if vload.contains("points") { "vpwl" } else { "vdc" }, &["vl", "0"], vload),
            ("RL", "res", &["vl", "o1"], &rl),
            ("RG", "res", &["o2", "0"], r#"{"r":1e-3}"#),
        ],
        &[("K1", variant)],
    )
}

#[test]
fn led_forward_voltage_fit() {
    let c = net(&[("I1", "idc", &["a", "0"], r#"{"i":10e-3}"#), ("K1", "ssr", &["a", "0", "o", "0"], "{}"), ("R1", "res", &["o", "0"], "{}")]);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "a"), 1.2, 1e-4), "{}", v(&op, "a"));
}

#[test]
fn dc_on_off_and_body_diode() {
    let op = analysis::op(&ssr("dc", r#"{"v":5}"#, r#"{"v":12}"#, 100.0)).unwrap();
    // on: 12 V over 100 + 0.1 + 0.001 ohm
    let i = 12.0 / 100.101;
    assert!(close(v(&op, "o1"), i * 0.101, 1e-3), "{}", v(&op, "o1"));
    let op = analysis::op(&ssr("dc", r#"{"v":0}"#, r#"{"v":12}"#, 100.0)).unwrap();
    assert!(v(&op, "o1") > 11.99);
    // reverse: the body diode conducts out2 -> out1
    let op = analysis::op(&ssr("dc", r#"{"v":0}"#, r#"{"v":-5}"#, 100.0)).unwrap();
    let vd = -v(&op, "o1");
    assert!(vd > 0.5 && vd < 0.9, "body diode drop {vd}");
    // photomos blocks both polarities when off and passes both when on
    let op = analysis::op(&ssr("photomos", r#"{"v":0}"#, r#"{"v":-5}"#, 100.0)).unwrap();
    assert!(v(&op, "o1") < -4.99);
    let op = analysis::op(&ssr("photomos", r#"{"v":5}"#, r#"{"v":-5}"#, 100.0)).unwrap();
    assert!(close(v(&op, "o1"), -5.0 * 0.101 / 100.101, 1e-3));
}

#[test]
fn input_hysteresis_and_delays() {
    // input ramps 0 -> 5 V -> 0 over 20 ms; LED current crosses if_on = 5 mA rising and
    // if_off = 2 mA falling; the output follows t_on = t_off = 100 us later
    let c = ssr("dc", r#"{"points":[[0,0],[0.01,5],[0.02,0]]}"#, r#"{"v":12}"#, 100.0);
    let w = analysis::tran(&c, 0.02, 1e-5).unwrap();
    let on = falling_t(&w, "V(o1)", 6.0);
    let off = rising_crossings(&w, "V(o1)", 6.0);
    assert_eq!((on.len(), off.len()), (1, 1), "{on:?} {off:?}");
    let i_on = wave_at(&w, "I(K1.in+)", on[0] - 1e-4);
    let i_off = wave_at(&w, "I(K1.in+)", off[0] - 1e-4);
    assert!((i_on - 5e-3).abs() < 2e-5, "{i_on}");
    assert!((i_off - 2e-3).abs() < 2e-5, "{i_off}");
}

fn falling_t(w: &Waves, name: &str, level: f64) -> Vec<f64> {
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

#[test]
fn ac_zero_cross_turn_on_and_current_zero_turn_off() {
    // 230 V rms 50 Hz into 100 ohm; input on at 3 ms (line near its peak), off at 25 ms
    let c = ssr(
        "ac",
        r#"{"points":[[0,0],[0.003,0],[0.0030001,5],[0.025,5],[0.0250001,0]]}"#,
        r#"{"amp":325,"freq":50}"#,
        100.0,
    );
    let w = analysis::tran(&c, 0.04, 2e-5).unwrap();
    let il = |t: f64| wave_at(&w, "I(RL)", t);
    // waits for the zero crossing at 10 ms (|v| < vzc = 15 V)
    assert!(il(5e-3).abs() < 1e-3, "{}", il(5e-3));
    assert!(il(8e-3).abs() < 1e-3);
    // conducts the whole next half cycles: at 15 ms i = (325 - vtm) / 100.1
    assert!(close(-il(15e-3), (325.0 - 1.0) / 100.101, 2e-3), "{}", il(15e-3));
    assert!(close(il(25e-3), (325.0 - 1.0) / 100.101, 2e-3), "{}", il(25e-3));
    // input off at 25 ms: keeps conducting until the current zero at 30 ms
    assert!(il(28e-3) > 1.0);
    assert!(il(35e-3).abs() < 1e-3, "{}", il(35e-3));
    // first conduction starts within the zero-cross window before 10 ms + a few us
    let t_on = w.t.iter().zip(wave(&w, "I(RL)")).find(|(_, &i)| i.abs() > 0.02).map(|(t, _)| *t).unwrap();
    assert!(t_on > 9.5e-3 && t_on < 10.6e-3, "{t_on}");
}

#[test]
fn ac_ssr_on_dc_never_turns_off() {
    let c = ssr("ac", r#"{"points":[[0,5],[0.01,5],[0.0100001,0]]}"#, r#"{"v":12}"#, 100.0);
    let w = analysis::tran(&c, 0.02, 1e-4).unwrap();
    assert!(wave_at(&w, "I(RL)", 0.019) > 0.1);
}

#[test]
fn ssr_diags() {
    let r = net_unchecked(&[
        ("I1", "idc", &["a", "0"], r#"{"i":10e-3}"#),
        ("K1", "ssr", &["a", "0", "o", "0"], r#"{"if_on":1e-3,"if_off":2e-3}"#),
        ("R1", "res", &["o", "0"], "{}"),
    ]);
    let d = match r {
        Ok(c) => c.diags,
        Err(d) => d,
    };
    assert!(d.iter().any(|d| d.message == "K1 (ssr) parameter if_off = 0.002 must be below if_on = 0.001."), "{d:#?}");
}

/// HU2 / the examples agent: a zero-cross ac ssr turns off at the current zero at any max step. With a 26 ohm heater on
/// 325 V and a step of 100 us the current went from +0.2 A to -0.2 A without a point below ih (50 mA), so the relay stayed
/// on after its input fell (rms 8.77 A against 6.50 A at 20 us). Same cure as the triac's (769558e81): a sign change
/// between two accepted points counts as passing zero.
#[test]
fn ac_ssr_turns_off_at_the_current_zero_at_any_step() {
    // input on from 0 to 40 ms (two mains cycles), then off to 0.4 s
    let c = ssr("ac", r#"{"points":[[0,5],[0.0399,5],[0.04,0],[0.1,0]]}"#, r#"{"amp":325,"freq":50}"#, 26.0);
    for ms in [2e-5, 1e-4, 3e-4] {
        let w = analysis::tran(&c, 0.1, ms).unwrap_or_else(|d| panic!("{d:#?}"));
        let i = wave(&w, "I(RL)");
        let t = &w.t;
        let late = t.iter().zip(i.iter()).filter(|(t, _)| **t > 0.065).map(|(_, i)| i.abs()).fold(0.0, f64::max);
        assert!(late < 0.05, "max step {ms}: the ssr is still on after its input fell ({late} A)");
    }
}
