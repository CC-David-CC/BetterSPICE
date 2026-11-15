//! 0.8.0 bug hunt HL (live view): regressions for the live engine's findings.
use bs_engine::*;

fn sine(freq: f64) -> Circuit {
    let json = format!(
        r#"{{"bsc":1,"sim":{{"dt":3.3e-5,"speed":0.02}},"parts":[{{"id":"V1","type":"vsin","pins":[[4,0],[4,4]],"p":{{"amp":1,"freq":{freq}}}}},
          {{"id":"R1","type":"res","pins":[[4,0],[8,0]],"p":{{"r":1000}}}},{{"id":"G","type":"gnd","pins":[[4,4]]}}],"wires":[[4,4,8,4]]}}"#
    );
    load(&json).unwrap_or_else(|d| panic!("{d:#?}"))
}

/// The largest step over the next `span` seconds (every engine step a sampler row).
fn largest_step(l: &mut Live, span: f64) -> f64 {
    l.set_sampler(&[0], &[], 1e-300);
    let t0 = l.frame().t;
    while l.frame().t < t0 + span {
        l.advance(1e-4, 1e9);
    }
    let mut rows = vec![0.0; l.sampled_len()];
    l.take_samples(&mut rows);
    let (mut prev, mut big) = (t0, 0.0f64);
    // a row is [t, V(net 0)]
    for row in rows.chunks(2) {
        let t = row[0];
        big = big.max(t - prev);
        prev = t;
    }
    big
}

/// HL1: a sine's frequency set while running (the Inspector's setParam, the in-place path) is the device's own step
/// limit 1 / (20 f) from then on, as a fresh run and `edit` take it. Before, set_param kept the old limit: 50 Hz raised
/// to 10 kHz at a 33 us live step stepped 33 us, 3 steps a cycle of 100 us.
#[test]
fn set_param_frequency_takes_the_new_step_limit() {
    let limit = 1.0 / (20.0 * 1e4);
    let mut fresh = Live::new(&sine(1e4)).unwrap();
    fresh.set_dt(3.3e-5);
    let f = largest_step(&mut fresh, 1e-3);
    assert!(f <= limit * (1.0 + 1e-9), "a fresh run at 10 kHz: largest step {f:.6e} s");
    let mut l = Live::new(&sine(50.0)).unwrap();
    l.set_dt(3.3e-5);
    while l.frame().t < 0.01 {
        l.advance(0.01 - l.frame().t, 1e9);
    }
    l.set_param("V1", "freq", 1e4).unwrap();
    let big = largest_step(&mut l, 1e-3);
    assert!(big <= limit * (1.0 + 1e-9), "largest step after the frequency edit {big:.3e} s, the sine's limit {limit:.3e} s");
}

/// HL2: a parameter that rebuilds the part (a capacitor's ESR, typed in the Inspector while running) keeps the live max
/// step set by set_dt (the page's timebase and Live quality), as the in-place path does. Before, the rebuilt engine went
/// back to the document's sim.dt, here 1e-5 s where the page had set 1e-7 s, and the page never set it again.
#[test]
fn rebuilding_param_keeps_the_set_step() {
    let json = r#"{"bsc":1,"sim":{"dt":1e-5,"speed":1e-3},"parts":[{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},{"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-7}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4]]}"#;
    let c = load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-7);
    while l.frame().t < 1e-3 {
        l.advance(1e-3 - l.frame().t, 1e9);
    }
    l.set_param("C1", "esr", 0.1).unwrap();
    let big = largest_step(&mut l, 5e-4);
    assert!(big <= 1e-7 * (1.0 + 1e-9), "largest step after the rebuilding edit {big:.3e} s, set_dt 1e-7 s");
    // a topology edit with a new sim.dt of its own takes that one
    let mut d: serde_json::Value = serde_json::from_str(json).unwrap();
    d["sim"]["dt"] = serde_json::json!(2e-6);
    d["parts"][2]["p"]["esr"] = serde_json::json!(0.2);
    l.edit(&load(&d.to_string()).unwrap()).unwrap();
    let big = largest_step(&mut l, 5e-4);
    assert!(big <= 2e-6 * (1.0 + 1e-9) && big > 1e-6, "largest step after an edit with sim.dt 2e-6: {big:.3e} s");
}
