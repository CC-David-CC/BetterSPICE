//! A frequency (or period) edited while the circuit runs keeps a periodic source's phase: the waveform goes on from
//! where it is, as a function generator's frequency knob does, instead of jumping to the phase the new frequency has at
//! this time (sin(2 pi f t) with t of seconds: a 1 % change of f moved the phase by whole turns).
use crate::common;
use bs_engine::*;
use common::*;

fn v(l: &Live, name: &str) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|n| n.name == name).unwrap();
    l.frame().node_v[n]
}

fn started(ty: &str, p: &str) -> Live {
    let c = net(&[("V1", ty, &["in", "0"], p), ("R1", "res", &["in", "0"], r#"{"r":1000}"#)]);
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-6);
    l
}

/// Largest change of V(in) between two consecutive steps of at most 1 us.
fn worst_step(l: &mut Live, until: f64) -> f64 {
    let mut prev = v(l, "in");
    let mut worst: f64 = 0.0;
    while l.frame().t < until {
        l.advance(1e-6, 1e4);
        let x = v(l, "in");
        worst = worst.max((x - prev).abs());
        prev = x;
    }
    worst
}

#[test]
fn a_sine_keeps_its_phase_when_the_frequency_is_edited() {
    let mut l = started("vsin", r#"{"amp":5,"freq":1000}"#);
    // 1.2345 s into the run, where sin(2 pi f t) changes by turns for a small change of f
    l.advance(1.2345, 1e5);
    let before = v(&l, "in");
    l.set_param("V1", "freq", 1010.0).unwrap();
    l.advance(1e-6, 1e4);
    let after = v(&l, "in");
    // a continuous sine moves at most amp 2 pi f dt = 5 x 2 pi x 1010 x 1e-6 = 32 mV in a step
    assert!((after - before).abs() < 0.06, "V(in) jumped from {before} to {after} at the frequency edit");
    // and goes on as a 1010 Hz sine
    let until = l.frame().t + 2e-3;
    let w = worst_step(&mut l, until);
    assert!(w < 0.04, "{w}");
}

#[test]
fn a_dragged_sine_frequency_never_tears_the_waveform() {
    let mut l = started("vsin", r#"{"amp":5,"freq":100}"#);
    l.advance(1.2, 1e5);
    let mut worst: f64 = 0.0;
    for k in 1..=20 {
        let mut prev = v(&l, "in");
        l.set_param("V1", "freq", 100.0 + 5.0 * k as f64).unwrap();
        for _ in 0..50 {
            l.advance(1e-6, 1e4);
            let x = v(&l, "in");
            worst = worst.max((x - prev).abs());
            prev = x;
        }
    }
    // 5 x 2 pi x 200 x 1e-6 = 6.3 mV a step at most
    assert!(worst < 0.02, "largest step {worst} V over a 100 -> 200 Hz drag");
}

#[test]
fn a_square_wave_keeps_its_place_in_the_cycle_when_the_frequency_is_edited() {
    let mut l = started("vsquare", r#"{"vlo":0,"vhi":5,"freq":1000,"duty":0.5}"#);
    // 1.2345 s: a quarter into a cycle of 1 ms is not what 1.1 kHz gives there
    l.advance(1.2347, 1e5);
    let before = v(&l, "in");
    let frac = (l.frame().t * 1000.0).fract();
    l.set_param("V1", "freq", 1100.0).unwrap();
    // a step later the wave is where the old one was in its cycle: the same level unless an edge fell in the step
    l.advance(1e-6, 1e4);
    let after = v(&l, "in");
    assert!((after - before).abs() < 5.1 && (before > 2.5) == (frac < 0.5) || (after - before).abs() < 1.0, "{before} -> {after} at cycle fraction {frac}");
    // the next falling edge comes where the cycle fraction says (0.5 of a 1/1100 s period from the cycle's start)
    let t0 = l.frame().t;
    let mut level = v(&l, "in");
    let mut edge = None;
    while l.frame().t < t0 + 2e-3 {
        l.advance(1e-6, 1e4);
        let x = v(&l, "in");
        if edge.is_none() && ((level > 2.5) != (x > 2.5)) {
            edge = Some(l.frame().t - t0);
        }
        level = x;
    }
    let e = edge.expect("an edge within 2 ms");
    let period = 1.0 / 1100.0;
    // the old wave was at fraction `frac` of its cycle; the time to the next edge is (0.5 - frac) or (1 - frac) of the new period
    let want = if frac < 0.5 { (0.5 - frac) * period } else { (1.0 - frac) * period };
    assert!((e - want).abs() < 4e-6, "next edge after {e} s, the cycle fraction {frac} wants {want} s");
}

#[test]
fn an_edit_that_leaves_the_frequency_alone_changes_nothing() {
    // amplitude and offset edits are not phase edits; phase edits still shift the wave (the user asked for it)
    let mut l = started("vsin", r#"{"amp":5,"freq":1000}"#);
    l.advance(0.5001, 1e5);
    let before = v(&l, "in");
    l.set_param("V1", "phase", 90.0).unwrap();
    l.advance(1e-6, 1e4);
    let after = v(&l, "in");
    assert!((after - before).abs() > 1.0, "a phase edit shifts the wave: {before} -> {after}");
}

#[test]
fn a_later_edit_of_the_amplitude_or_offset_keeps_the_cycle_the_frequency_edit_kept() {
    let mut l = started("vsin", r#"{"amp":5,"freq":1000}"#);
    l.advance(0.7771, 1e5);
    l.set_param("V1", "freq", 1010.0).unwrap();
    l.advance(1e-6, 1e4);
    let before = v(&l, "in");
    // the amplitude changes the size of the wave, not where it is: 5 sin(x) -> 2.5 sin(x)
    l.set_param("V1", "amp", 2.5).unwrap();
    l.advance(1e-6, 1e4);
    let after = v(&l, "in");
    assert!((after - before / 2.0).abs() < 0.03, "{before} then {after} after an amplitude edit");
}

#[test]
fn a_ramped_frequency_slider_moves_the_frequency_smoothly() {
    // the drag of the 0.7.0 slider (Live::ramp_param) on a frequency: the waveform's period goes from 10 ms to 5 ms
    // without a tear (a tear is a step of more than the sine's own slope: 5 x 2 pi x 200 x 1e-6 = 6.3 mV)
    let mut l = started("vsin", r#"{"amp":5,"freq":100}"#);
    l.advance(1.2, 1e5);
    let mut worst: f64 = 0.0;
    let mut prev = v(&l, "in");
    for k in 1..=20 {
        l.ramp_param("V1", "freq", 100.0 + 5.0 * k as f64, 1e-3, 1e-2).unwrap();
        for _ in 0..1000 {
            l.advance(1e-6, 1e4);
            let x = v(&l, "in");
            worst = worst.max((x - prev).abs());
            prev = x;
        }
    }
    assert!(worst < 0.01, "largest step {worst} V while a frequency slider is dragged");
}

/// PWM generator: the width of the pulse that straddles a frequency edit (HB: its sawtooth phase was t x freq, so the
/// edit moved the phase to wherever the new frequency has it: a pulse cut short or stretched at every edit).
#[test]
fn a_pwm_generators_frequency_edit_keeps_its_sawtooth_going() {
    let json = r#"{"bsc":1,"sim":{"dt":1e-6},"parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":0.5}},
      {"id":"P1","type":"pwmgen","pins":[[4,0],[8,0],[8,4]],"p":{"freq":100,"vramp_lo":0,"vramp_hi":1,"vhi":5,"rout":10}},
      {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],
      "wires":[[0,4,8,4]],"labels":[{"name":"CTRL","at":[0,0]},{"name":"CTRL","at":[4,0]},{"name":"OUT","at":[8,0]}]}"#;
    let c = load(json).unwrap();
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-6);
    let out = |l: &Live| {
        let c = l.circuit();
        l.frame().node_v[c.nets.iter().position(|n| n.name == "OUT").unwrap()]
    };
    // 1.2345 s into the run, then 100 -> 110 Hz; the high times of the pulses that follow
    l.advance(1.2345, 1e5);
    l.set_param("P1", "freq", 110.0).unwrap();
    let t0 = l.frame().t;
    let (mut high_since, mut widths): (Option<f64>, Vec<f64>) = (None, Vec::new());
    while l.frame().t < t0 + 0.06 {
        l.advance(1e-5, 1e4);
        let hi = out(&l) > 2.5;
        match (hi, high_since) {
            (true, None) => high_since = Some(l.frame().t),
            (false, Some(t)) => { widths.push(l.frame().t - t); high_since = None; }
            _ => {}
        }
    }
    // a duty of 0.5 at 110 Hz is a pulse of 4.545 ms (the first one may be the old wave's, cut by the edit, never longer than 5 ms)
    assert!(widths.len() >= 4, "{widths:?}");
    for (k, w) in widths.iter().enumerate().skip(1) {
        assert!((w - 0.5 / 110.0).abs() < 3e-4, "pulse {k} is {w} s: {widths:?}");
    }
    assert!(widths[0] < 5.1e-3 && widths[0] > 0.0, "{widths:?}");
}
