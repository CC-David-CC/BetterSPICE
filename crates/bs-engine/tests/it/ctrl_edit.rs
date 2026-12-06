//! Live code edits of a ctrl block keep its script state and PWM timing.
use crate::common;
use bs_engine::*;

fn circuit(code: &str) -> Circuit {
    let code = serde_json::to_string(code).unwrap();
    let json = format!(
        r#"{{"bsc":1,"parts":[
      {{"id":"U1","type":"ctrl","pins":[[0,0],[2,0],[4,0],[6,0]],"p":{{"inputs":1,"outputs":2,"fs":10000,"code":{code}}}}},
      {{"id":"R1","type":"res","pins":[[0,0],[0,4]]}},{{"id":"R2","type":"res","pins":[[2,0],[2,4]]}},{{"id":"R3","type":"res","pins":[[4,0],[4,4]]}},
      {{"id":"G","type":"gnd","pins":[[6,0]]}},{{"id":"G2","type":"gnd","pins":[[0,4]]}}],
      "wires":[[0,4,2,4],[2,4,4,4]]}}"#
    );
    load(&json).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
#[cfg(feature = "script")]
fn code_edit_keeps_script_state() {
    let a = "fn init(s) { s.n = 0; } fn step(s, t, ain) { s.n += 1; dac(0, s.n * 0.001); pwm(1, 50000.0, 0.3); }";
    let b = "fn init(s) { s.n = 0; } fn step(s, t, ain) { s.n += 2; dac(0, s.n * 0.001); pwm(1, 50000.0, 0.3); }";
    let c = circuit(a);
    let mut l = Live::new(&c).unwrap();
    l.advance(1.0e-3, 1e9); // 11 samples (t = 0 .. 1 ms)
    let k = c.net_at([2, 0]).unwrap();
    let v1 = l.frame().node_v[k];
    l.edit(&circuit(b)).unwrap();
    let r = l.advance(0.5e-3, 1e9);
    assert!(!r.stopped, "{:#?}", r.diags);
    let v2 = l.frame().node_v[k];
    // n continued from ~11 and grew by 2 per sample for 5 samples: not restarted from 0
    assert!(v2 > v1 + 0.008, "v1 {v1} v2 {v2}");
    assert!(v2 < v1 + 0.012, "v1 {v1} v2 {v2}");
}

/// ctrl with 2 inputs (a0, a1), `no` outputs o0.., driving 1 MΩ loads, plus the given sources.
fn ctrl_circuit(code: &str, no: usize, fs: f64, extra: &[(&str, &str, &[&str], &str)]) -> Circuit {
    let code = serde_json::to_string(code).unwrap();
    let mut pins: Vec<String> = vec!["a0".into(), "a1".into()];
    for k in 0..no {
        pins.push(format!("o{k}"));
    }
    pins.push("0".into());
    let p = format!(r#"{{"inputs":2,"outputs":{no},"fs":{fs},"vhi":5,"vref":5,"rout":1,"code":{code}}}"#);
    let pr: Vec<&str> = pins.iter().map(|s| s.as_str()).collect();
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![("U1", "ctrl", &pr, &p)];
    let loads: Vec<String> = (0..no).map(|k| format!("o{k}")).collect();
    let ids: Vec<String> = (0..no).map(|k| format!("RL{k}")).collect();
    let lp: Vec<[&str; 2]> = loads.iter().map(|l| [l.as_str(), "0"]).collect();
    for k in 0..no {
        parts.push((ids[k].as_str(), "res", &lp[k], r#"{"r":1e6}"#));
    }
    parts.extend_from_slice(extra);
    common::net(&parts)
}

fn crossings(w: &Waves, name: &str, up: bool) -> Vec<f64> {
    let s = &w.get(name).unwrap().values;
    let mut v = Vec::new();
    for k in 1..s.len() {
        if (up && s[k - 1] < 2.5 && s[k] >= 2.5) || (!up && s[k - 1] > 2.5 && s[k] <= 2.5) {
            let f = (2.5 - s[k - 1]) / (s[k] - s[k - 1]);
            v.push(w.t[k - 1] + f * (w.t[k] - w.t[k - 1]));
        }
    }
    v
}

#[test]
#[cfg(feature = "script")]
fn timer_pwm_complementary_deadtime_center_aligned() {
    let code = r#"fn init(s) { timer_pwm(0, 100000.0, 0.4, #{ complementary: 1, deadtime: 200e-9, center_aligned: true }); }
                  fn step(s, t, ain) { }"#;
    let c = ctrl_circuit(code, 2, 1000.0, &[("V0", "vdc", &["a0", "0"], "{}"), ("V1", "vdc", &["a1", "0"], "{}")]);
    let w = analysis::tran(&c, 50e-6, 2e-8).unwrap();
    let up = crossings(&w, "V(o0)", true);
    let dn = crossings(&w, "V(o0)", false);
    // period 10 us, centered 40 % pulse: rise at 3 us (+200 ns dead time), fall at 7 us
    let r = up.iter().find(|&&t| t > 20e-6).unwrap();
    let f = dn.iter().find(|&&t| t > 20e-6).unwrap();
    assert!((r - 23.2e-6).abs() < 3e-8, "rise {r}");
    assert!((f - 27.0e-6).abs() < 3e-8, "fall {f}");
    // complementary: falls at 23 us, rises 200 ns after the master fell
    let cf = crossings(&w, "V(o1)", false).into_iter().find(|&t| t > 20e-6).unwrap();
    let cr = crossings(&w, "V(o1)", true).into_iter().find(|&t| t > 25e-6).unwrap();
    assert!((cf - 23.0e-6).abs() < 3e-8 && (cr - 27.2e-6).abs() < 3e-8, "{cf} {cr}");
    let (a, b) = (&w.get("V(o0)").unwrap().values, &w.get("V(o1)").unwrap().values);
    assert!(a.iter().zip(b).all(|(x, y)| !(*x > 2.5 && *y > 2.5)), "shoot-through");
}

#[test]
#[cfg(feature = "script")]
fn timer_every_adc_trigger_comp_edge_q15() {
    // o0: PWM 50 kHz, 50 %; ADC ch0 triggered mid on-time -> o1 = sampled ramp;
    // timer every 7 us counts -> o2 = 0.1 V per tick; on_edge counts a1 edges -> o3;
    // comparator on a0 > 2 V kills o4's PWM for the rest of the period (cycle-by-cycle limit)
    let code = r#"
      fn init(s) { s.ticks = 0; s.edges = 0; s.v = 0.0;
        timer_pwm(0, 50000.0, 0.5); timer_pwm(4, 50000.0, 0.9);
        adc_config(0, #{ bits: 12, trigger: "pwm0_mid" }); timer_every(7e-6, "tick");
        comp_config(0, #{ ain: 0, threshold: 2.0, hyst: 0.1 }); }
      fn tick(s, t) { s.ticks += 1; dac(2, s.ticks * 0.1); }
      fn on_adc(s, ch, v) { s.v = v; dac(1, v); }
      fn on_edge(s, pin, rising) { if pin == 1 { s.edges += 1; dac(3, s.edges * 0.1); } }
      fn on_comp(s, ch, high) { if high { pwm_off(4); } }
      fn step(s, t, ain) { if q15_add(30000, 30000) != 32767 || q15_mul(q15(0.5), q15(0.5)) != q15(0.25) { print("q15 broken"); } }"#;
    let c = ctrl_circuit(
        code,
        5,
        1e5,
        &[
            // a0: ramp 0 -> 4 V over each 20 us (sawtooth), a1: 100 kHz square
            ("VA", "vpulse", &["a0", "0"], r#"{"v1":0,"v2":4,"delay":0,"rise":1.999e-5,"fall":1e-8,"width":0,"period":2e-5}"#),
            ("VB", "vpulse", &["a1", "0"], r#"{"v1":0,"v2":5,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":1e-5}"#),
        ],
    );
    let mut l = Live::new(&c).unwrap();
    let r = l.advance(1e-4, 1e9);
    assert!(!r.stopped, "{:#?}", r.diags);
    let logs = l.take_logs();
    assert!(logs.is_empty(), "{logs:?}");
    let f = l.frame();
    let v = |n: &str| f.node_v[c.nets.iter().position(|x| x.name == n).unwrap()];
    // 100 us / 7 us = 14 ticks
    assert!((v("o2") - 1.4).abs() < 0.02, "ticks {}", v("o2"));
    // a1 edges in (0, 100 us]: rising at 0.., 10 x rising + 10 x falling, minus the t = 0 level
    assert!((v("o3") - 2.0).abs() < 0.15, "edges {}", v("o3"));
    // mid on-time of the period at 80 us: 85 us -> ramp at 5 us into its 20 us cycle = 1 V
    assert!((v("o1") - 1.0).abs() < 0.01, "adc {}", v("o1"));
    let w = analysis::tran(&c, 1e-4, 5e-8).unwrap();
    // o4: 90 % PWM killed when the ramp passes 2 V (10 us into each 20 us period)
    let dn = crossings(&w, "V(o4)", false);
    let k = dn.iter().find(|&&t| t > 60e-6).unwrap();
    // 2.0 V + hyst/2 = 2.05 V on the 0.2 V/us ramp: 10.25 us into the period
    assert!((k - 70.25e-6).abs() < 1e-7, "kill at {k}");
}
