//! The trapezoidal ringing guard (agent acc-trap, 11 November): a state whose derivative zig-zags from step to step
//! under the trapezoidal rule gets a few Gear-2 steps. Reproductions from the examples, the note it gives, and what it
//! must leave alone.
use bs_engine::analysis::{series_names, tran_keep, tran_with, Method, SimOptions};
use bs_engine::*;

fn example(path: &str) -> Circuit {
    let p = format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path);
    load(&std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{p}: {e}"))).unwrap()
}

fn opts(method: Method, guard: bool) -> SimOptions {
    SimOptions { method, trap_guard: guard, ..SimOptions::default() }
}

/// One signal of a transient (only that one kept): times and values.
fn run_one(c: &Circuit, stop: f64, h: f64, o: &SimOptions, sig: &str) -> (Vec<f64>, Vec<f64>, Vec<Diag>) {
    let keep: Vec<bool> = series_names(c).iter().map(|n| n == sig).collect();
    assert!(keep.iter().any(|k| *k), "no {sig}");
    let w = tran_keep(c, stop, h, o, Some(&keep)).unwrap_or_else(|d| panic!("{d:#?}"));
    let v = w.series.iter().find(|s| s.name == sig).unwrap().values.clone();
    (w.t, v, w.diags)
}

/// Over [from, to]: per switching period `tp`, the time mean; returns (spread of the period means, median per-period
/// peak-to-peak). A loop limit cycle shows as a spread of the means.
fn periods(t: &[f64], v: &[f64], from: f64, to: f64, tp: f64) -> (f64, f64) {
    let n = ((to - from) / tp) as usize;
    let (mut means, mut pps) = (Vec::new(), Vec::new());
    for k in 0..n {
        let (a, b) = (from + k as f64 * tp, from + (k + 1) as f64 * tp);
        let idx: Vec<usize> = (0..t.len()).filter(|&j| t[j] >= a && t[j] < b).collect();
        if idx.len() < 3 {
            continue;
        }
        let mut area = 0.0;
        for w in idx.windows(2) {
            area += 0.5 * (v[w[0]] + v[w[1]]) * (t[w[1]] - t[w[0]]);
        }
        means.push(area / (t[idx[idx.len() - 1]] - t[idx[0]]));
        let (lo, hi) = idx.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), &j| (l.min(v[j]), h.max(v[j])));
        pps.push(hi - lo);
    }
    let (lo, hi) = means.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), &x| (l.min(x), h.max(x)));
    pps.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (hi - lo, pps[pps.len() / 2])
}

#[test]
fn interleaved_buck_at_20_ns_has_no_loop_limit_cycle() {
    // examples/discrete-switching-regulators/interleaved-two-phase-buck-pmos at a 20 ns maximum step: the plain
    // trapezoidal rule rings at the switch nodes (D1 / M1 charges alternating 0.1 to 0.4 A for hundreds of steps) and the
    // voltage loop locks into a 5 kHz limit cycle of 31 mV; Gear-2 and ngspice (20 ns and 10 ns) settle, 6.2 to 6.3 mV
    // per-period ripple
    let c = example("discrete-switching-regulators/interleaved-two-phase-buck-pmos.bsc");
    let (stop, h, tp) = (12e-3, 20e-9, 5e-6);
    let (t, v, _) = run_one(&c, stop, h, &opts(Method::Trap, false), "V(OUT)");
    let plain = periods(&t, &v, 9e-3, stop, tp);
    let (t, v, d) = run_one(&c, stop, h, &opts(Method::Trap, true), "V(OUT)");
    let guard = periods(&t, &v, 9e-3, stop, tp);
    println!("period-mean spread / ripple: plain {plain:?} guard {guard:?}");
    assert!(plain.0 > 0.015, "the plain trapezoidal reproduction no longer rings: {plain:?}");
    assert!(guard.0 < 0.006, "limit cycle left with the guard: {guard:?}");
    // per-period ripple: ngspice 6.22 mV (20 ns) and 6.25 mV (10 ns), Gear-2 at 20 ns 6.26 mV
    assert!((guard.1 / 6.24e-3 - 1.0).abs() < 0.03, "ripple {guard:?}");
    let note = d.iter().find(|x| x.code == "W_TRAP_GEAR").unwrap_or_else(|| panic!("no note: {d:?}"));
    assert!(note.message.starts_with("Trapezoidal ringing detected at ") && note.message.contains("switched to Gear for 4 steps"), "{}", note.message);
}

fn lc() -> Circuit {
    // 1 mH and 1 uF, capacitor charged to 1 V: v(t) = cos(t / sqrt(LC)), period 198.7 us
    load(r#"{"bsc":1,"name":"lc","parts":[
        {"id":"L1","type":"ind","pins":[[0,0],[0,8]],"p":{"l":1e-3,"ic":0}},{"id":"G1","type":"gnd","pins":[[0,8]]},
        {"id":"C1","type":"cap","pins":[[10,0],[10,8]],"p":{"c":1e-6,"ic":1}}],
        "wires":[[0,0,10,0],[0,8,10,8]],"labels":[{"name":"OUT","at":[10,0]}]}"#)
    .unwrap()
}

#[test]
fn a_resolved_lc_tank_is_left_to_the_trapezoidal_rule() {
    // a ring the steps resolve never zig-zags: the guard does nothing and the points are those of the plain rule
    let c = lc();
    for h in [2e-6, 5e-6, 2e-5] {
        let a = tran_with(&c, 2e-3, h, &opts(Method::Trap, true)).unwrap();
        let b = tran_with(&c, 2e-3, h, &opts(Method::Trap, false)).unwrap();
        assert!(!a.diags.iter().any(|d| d.code == "W_TRAP_GEAR"), "{:?}", a.diags);
        assert_eq!(a.t, b.t, "step {h}");
        assert!(a.series.iter().zip(&b.series).all(|(x, y)| x.values == y.values), "step {h}");
    }
}

#[test]
fn gear_and_backward_euler_runs_are_not_watched() {
    let c = example("discrete-switching-regulators/buck-synchronous-complementary-switches.bsc");
    for m in [Method::Gear, Method::Euler] {
        let a = tran_with(&c, 2e-4, 4e-8, &opts(m, true)).unwrap();
        let b = tran_with(&c, 2e-4, 4e-8, &opts(m, false)).unwrap();
        assert!(!a.diags.iter().any(|d| d.code == "W_TRAP_GEAR"));
        assert_eq!(a.t, b.t);
        assert!(a.series.iter().zip(&b.series).all(|(x, y)| x.values == y.values));
    }
}

#[test]
fn a_growing_alternation_still_starts_the_joule_thief() {
    // examples/oscillators/joule-thief at its saved 1 us step: the transistor's start-up is an unstable mode with
    // lambda h > 2, which the trapezoidal rule turns into a growing alternation. Gear-2 at that step damps it (BDF2 is
    // stable far into the right half plane) and the oscillator never starts (LED current 0, at 1 us and at 100 ns). The
    // guard leaves a growing zig-zag alone: the LED current is that of the plain rule (and of 10 ns runs, where all three
    // rules start it).
    let c = example("oscillators/joule-thief.bsc");
    let mean = |o: &SimOptions| {
        let (t, v, _) = run_one(&c, 2e-3, 1e-6, o, "I(LED1)");
        let from = t.iter().position(|x| *x >= 1e-3).unwrap();
        let mut area = 0.0;
        for k in from..t.len() - 1 {
            area += 0.5 * (v[k] + v[k + 1]) * (t[k + 1] - t[k]);
        }
        area / (t[t.len() - 1] - t[from])
    };
    let (guard, plain, gear) = (mean(&opts(Method::Trap, true)), mean(&opts(Method::Trap, false)), mean(&opts(Method::Gear, true)));
    println!("LED current, second half: guard {guard} plain {plain} gear {gear}");
    assert!(gear.abs() < 1e-3, "Gear-2 at 1 us was expected not to start it: {gear}");
    assert!(guard > 5e-3 && (guard / plain - 1.0).abs() < 0.05, "guard {guard} plain {plain}");
}
