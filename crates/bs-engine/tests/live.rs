mod common;
use bs_engine::*;
use common::*;

#[test]
fn bridge_live_runs_and_rectifies() {
    let c = load_file("bridge_rectifier.bsc");
    let mut l = Live::new(&c).expect("live");
    let mut vmax: f64 = 0.0;
    for _ in 0..100 {
        let r = l.advance(1e-3, 1000.0);
        assert!(r.diags.is_empty(), "{:?}", r.diags);
        vmax = vmax.max(l.frame().v_at([36, 4]).unwrap());
    }
    let f = l.frame();
    assert!(f.t >= 0.1 - 1e-9);
    // peak 12 V minus two diode drops (n = 1.8, ~1 V each at peak current)
    assert!(vmax > 9.0 && vmax < 11.5, "vmax {vmax}");
    // KCL at each part: pin currents sum to 0
    for (i, p) in f.pin_i.iter().enumerate() {
        let s: f64 = p.iter().sum();
        assert!(s.abs() < 1e-9, "part {i} sum {s}");
    }
}

#[test]
#[ignore]
fn bench_bridge() {
    let c = load_file("bridge_rectifier.bsc");
    let mut l = Live::new(&c).unwrap();
    let t0 = std::time::Instant::now();
    let mut steps = 0u64;
    let mut it = 0u64;
    while l.frame().t < 0.2 {
        let r = l.advance(1e-3, 1e9);
        steps += r.steps as u64;
        it += 1;
        assert!(r.diags.is_empty());
    }
    let us = t0.elapsed().as_secs_f64() * 1e6;
    println!("bridge: {steps} steps in {:.1} ms, {:.2} us/step ({it} advance calls)", us / 1e3, us / steps as f64);
}
