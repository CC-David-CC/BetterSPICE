//! MCU language: complementary PWM with dead time (`pin LO complement HI dead 500ns`), docs/MCU_PERIPHERALS.md.
use crate::common;
use bs_engine::analysis;
use common::*;

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn bridge(code: &str) -> bs_engine::Circuit {
    let p = leak(serde_json::json!({ "code": code }).to_string());
    net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
        ("U1", "mcu", &["v", "0", "hi", "lo"], p),
        ("RH", "res", &["hi", "0"], r#"{"r":10000}"#),
        ("RL", "res", &["lo", "0"], r#"{"r":10000}"#),
    ])
}

/// Times where a waveform crosses `th` (rising when `up`).
fn cross(w: &bs_engine::Waves, name: &str, th: f64, up: bool) -> Vec<f64> {
    let s = &w.get(name).unwrap().values;
    (1..s.len()).filter(|&k| if up { s[k - 1] < th && s[k] >= th } else { s[k - 1] >= th && s[k] < th }).map(|k| w.t[k]).collect()
}

#[test]
fn complement_with_dead_time_never_overlaps() {
    // 20 kHz (50 us), duty 0.3 from the first period: HI high 0.5 .. 15 us, LO high 15.5 .. 50 us of every period
    let c = bridge("pin HI pwm 20kHz\npin LO complement HI dead 500ns\nHI = 0.3\n");
    let w = analysis::tran(&c, 210e-6, 1e-7).unwrap();
    let hr = cross(&w, "V(hi)", 1.65, true);
    let hf = cross(&w, "V(hi)", 1.65, false);
    let lr = cross(&w, "V(lo)", 1.65, true);
    let lf = cross(&w, "V(lo)", 1.65, false);
    assert!(hr.len() >= 3 && lr.len() >= 3, "{hr:?} {lr:?}");
    // the duty takes effect at the next period (preload); find the first full period with HI pulses
    let p = 50e-6;
    for &t in &hr[1..3] {
        let s = (t / p).floor() * p;
        assert!((t - (s + 0.5e-6)).abs() < 2e-8, "HI rises {t}, period start {s}");
        // HI falls at s + 15 us, LO rises 500 ns later, LO falls at the next period start
        let f = hf.iter().copied().find(|&x| x > t).unwrap();
        assert!((f - (s + 15e-6)).abs() < 2e-8, "HI falls {f}");
        let r = lr.iter().copied().find(|&x| x > f).unwrap();
        assert!((r - (f + 0.5e-6)).abs() < 2e-8, "LO rises {r}");
        let lo_off = lf.iter().copied().find(|&x| x > r).unwrap();
        assert!((lo_off - (s + p)).abs() < 2e-8, "LO falls {lo_off}");
    }
    // never both high
    let (h, l) = (&w.get("V(hi)").unwrap().values, &w.get("V(lo)").unwrap().values);
    assert!(h.iter().zip(l.iter()).all(|(a, b)| !(*a > 1.65 && *b > 1.65)));
}

#[test]
fn complement_steady_at_duty_0_and_1_and_without_dead_time() {
    // duty 0: LO steady high (no dead-time notches); duty 1: HI steady high, LO low
    let w = analysis::tran(&bridge("pin HI pwm 10kHz\npin LO complement HI dead 1us\n"), 500e-6, 1e-6).unwrap();
    assert!(cross(&w, "V(lo)", 1.65, false).is_empty() && wave_at(&w, "V(lo)", 300e-6) > 3.2);
    let w = analysis::tran(&bridge("pin HI pwm 10kHz\npin LO complement HI dead 1us\nHI = 1\n"), 500e-6, 1e-6).unwrap();
    assert!(wave_at(&w, "V(hi)", 300e-6) > 3.2 && wave_at(&w, "V(lo)", 300e-6) < 0.1);
    // no dead time: LO is exactly the inverse of HI
    let w = analysis::tran(&bridge("pin HI pwm 10kHz\npin LO complement HI\nHI = 0.5\n"), 400e-6, 1e-7).unwrap();
    for t in [225e-6, 275e-6, 325e-6, 375e-6] {
        assert!((wave_at(&w, "V(hi)", t) > 1.65) != (wave_at(&w, "V(lo)", t) > 1.65), "{t}");
    }
}

#[test]
fn complement_errors_say_what_to_write() {
    let err = |code: &str| {
        let p = leak(serde_json::json!({ "code": code }).to_string());
        let c = net_unchecked(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "a", "b"], p)]);
        let d = match c {
            Ok(c) => match analysis::op(&c) {
                Ok(op) => op.diags,
                Err(d) => d,
            },
            Err(d) => d,
        };
        d.into_iter().find(|d| d.code == "E_SCRIPT").map(|d| d.message).unwrap_or_default()
    };
    assert!(err("pin A out\npin B complement A\n").contains("not a pwm pin"));
    assert!(err("pin B complement A\npin A pwm 1kHz\n").contains("not declared"));
    assert!(err("pin A pwm 1kHz\npin B complement A dead 5\n").contains("dead takes a time"));
    assert!(err("pin A pwm 1kHz\npin B complement A\nB = 0.5\n").contains("follows its pwm pin"));
}
