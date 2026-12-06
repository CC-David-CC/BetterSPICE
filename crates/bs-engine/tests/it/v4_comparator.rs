//! The comparator's open-drain output and its delay against overdrive (V4, verify-approx LM393 85 %).
//! References: the push-pull output's own crossing (half way through its edge, a smoothstep over `tpd`), and the LM393
//! datasheet's negative-transition response times (TI SLCS005AH figure 7-3: 0.79 / 0.52 / 0.35 us at 5 / 20 / 100 mV
//! overdrive, 5.1 kOhm to 5 V) as a `tpd_od` curve.
use crate::common;
use bs_engine::analysis;
use common::*;

fn falling(w: &bs_engine::types::Waves, name: &str, level: f64, after: f64) -> f64 {
    let y = wave(w, name);
    for k in 1..y.len() {
        if w.t[k] > after && y[k - 1] > level && y[k] <= level {
            return w.t[k - 1] + (level - y[k - 1]) / (y[k] - y[k - 1]) * (w.t[k] - w.t[k - 1]);
        }
    }
    f64::NAN
}

/// 2.6 V falling to 2.4 V at 10 us against 2.5 V; output pulled up to 5 V through `rp` (open drain) or loaded by it.
fn bench(p: &str, rp: f64) -> bs_engine::Circuit {
    let rpp = format!(r#"{{"r":{rp}}}"#);
    net(&[
        ("VCC", "vdc", &["vcc", "0"], r#"{"v":5}"#),
        ("VIN", "vpulse", &["inp", "0"], r#"{"v1":2.6,"v2":2.4,"delay":1e-5,"rise":1e-9,"fall":1e-9,"width":2e-5,"period":4e-5}"#),
        ("VREF", "vdc", &["inn", "0"], r#"{"v":2.5}"#),
        ("U1", "comparator", &["inp", "inn", "out", "vcc", "0"], p),
        ("RP", "res", &["out", "vcc"], rpp.as_str()),
    ])
}

#[test]
fn an_open_drain_output_crosses_its_middle_when_the_push_pull_output_does() {
    for rp in [1e3, 5e3, 100e3] {
        let od = analysis::tran(&bench(r#"{"tpd":1e-6,"opendrain":1}"#, rp), 2e-5, 5e-9).unwrap();
        let pp = analysis::tran(&bench(r#"{"tpd":1e-6}"#, rp), 2e-5, 5e-9).unwrap();
        let (to, tp) = (falling(&od, "V(out)", 2.5, 1e-5) - 1e-5, falling(&pp, "V(out)", 2.5, 1e-5) - 1e-5);
        // push-pull: half way through the 1 us edge (the pull-up shifts it by rout / rp); open drain: the same within 1 %
        assert!((tp - 0.5e-6).abs() < 1.5e-8, "push-pull {tp} with {rp} ohm");
        assert!((to - tp).abs() < 0.01 * tp, "open drain {to} s, push-pull {tp} s, pull-up {rp} ohm (35.9 ns before)");
        // and it is off when high: the pull-up holds the output at the supply
        let hi = wave_at(&od, "V(out)", 9e-6);
        assert!((hi - 5.0).abs() < 1e-3, "{hi}");
    }
}

#[test]
fn the_overdrive_delay_is_read_at_the_overdrive_the_input_reaches() {
    // datasheet points less half the 30 ns fall: the crossing of 2.5 V lands at the datasheet's 0.35 us for 100 mV
    let p = r#"{"tpd":1e-7,"tpd_f":3e-8,"opendrain":1,"tpd_od":[[0.005,7.75e-7],[0.02,5.05e-7],[0.1,3.35e-7]]}"#;
    let w = analysis::tran(&bench(p, 5000.0), 2e-5, 5e-9).unwrap();
    let t = falling(&w, "V(out)", 2.5, 1e-5) - 1e-5;
    assert!((t - 3.5e-7).abs() < 1e-8, "{t} s (datasheet 0.35 us at 100 mV; 0.47 us when the overdrive was read at the step that found the crossing)");
}
