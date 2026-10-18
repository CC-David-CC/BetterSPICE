//! Live code edits of a ctrl block keep its script state and PWM timing.
mod common;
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
