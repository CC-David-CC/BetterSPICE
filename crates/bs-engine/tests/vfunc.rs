//! Function generator sources (vfunc / ifunc): waveform shapes, levels, duty, edges, phase, export.

use bs_engine::devices::sources::Wave;

fn wave(p: &str, variant: Option<&str>) -> Wave {
    let v = variant.map(|v| format!(r#","variant":"{v}""#)).unwrap_or_default();
    let json = format!(
        r#"{{"bsc":1,"name":"t","parts":[{{"id":"V1","type":"vfunc"{v},"pins":[[0,0],[0,4]],"p":{p}}},{{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{{"r":1000}}}},{{"id":"G","type":"gnd","pins":[[0,4]]}}]}}"#
    );
    let c = bs_engine::parse(&json).unwrap();
    Wave::from_part(c.parts.iter().find(|q| q.id == "V1").unwrap())
}

fn mean(w: &Wave, period: f64) -> f64 {
    let n = 20000;
    (0..n).map(|k| w.value(period * (k as f64 + 0.5) / n as f64)).sum::<f64>() / n as f64
}

#[test]
fn square_from_zero_with_duty() {
    let w = wave(r#"{"wave":"square","freq":1000,"vpp":5,"duty":0.25,"rise":1e-9,"fall":1e-9}"#, None);
    assert!((w.value(0.1e-3) - 5.0).abs() < 1e-9, "high early in the period");
    assert!(w.value(0.5e-3).abs() < 1e-9, "low after 25 %");
    assert!((mean(&w, 1e-3) - 1.25).abs() < 1e-3, "average = duty * Vpp");
    assert!(w.has_breakpoints());
}

#[test]
fn square_centred_and_custom_offset() {
    let c = wave(r#"{"wave":"square","freq":1000,"vpp":10,"levels":"centred"}"#, None);
    assert!((c.value(0.2e-3) - 5.0).abs() < 1e-9 && (c.value(0.7e-3) + 5.0).abs() < 1e-9);
    let o = wave(r#"{"wave":"square","freq":1000,"vpp":2,"levels":"custom","offset":3}"#, None);
    assert!((o.value(0.2e-3) - 4.0).abs() < 1e-9 && (o.value(0.7e-3) - 2.0).abs() < 1e-9);
}

#[test]
fn square_rise_and_fall_times() {
    let w = wave(r#"{"wave":"square","freq":1000,"vpp":5,"rise":100e-6,"fall":50e-6}"#, None);
    assert!((w.value(50e-6) - 2.5).abs() < 1e-6, "half way up the 100 us rise");
    // duty 0.5 at the 50 % level: up through 2.5 V at 50 us, down through it 0.5 ms later
    assert!((w.value(0.55e-3) - 2.5).abs() < 1e-6, "{}", w.value(0.55e-3));
    assert!((mean(&w, 1e-3) - 2.5).abs() < 1e-2);
}

#[test]
fn triangle_sawtooth_sine_and_variant() {
    let t = wave(r#"{"freq":1000,"vpp":4,"levels":"centred"}"#, Some("triangle"));
    assert!((t.value(0.5e-3) - 2.0).abs() < 1e-6 && (t.value(0.0) + 2.0).abs() < 1e-6 && t.value(0.25e-3).abs() < 1e-6);
    let s = wave(r#"{"wave":"sawtooth","freq":1000,"vpp":5}"#, None);
    assert!((s.value(0.5e-3) - 2.5).abs() < 0.01 && s.value(0.99e-3) > 4.9);
    let sn = wave(r#"{"wave":"sine","freq":1000,"vpp":10,"levels":"centred"}"#, None);
    assert!((sn.value(0.25e-3) - 5.0).abs() < 1e-9);
    // phase +90 deg advances the waveform a quarter period, like a sine's phase
    let ph = wave(r#"{"wave":"square","freq":1000,"vpp":5,"phase":90}"#, None);
    assert!((ph.value(0.1e-3) - 5.0).abs() < 1e-9 && ph.value(0.4e-3).abs() < 1e-9);
}

#[test]
fn exports_to_spice_pulse_and_runs() {
    let json = r#"{"bsc":1,"name":"t","parts":[
      {"id":"V1","type":"vfunc","pins":[[0,0],[0,4]],"p":{"wave":"square","freq":1000,"vpp":5,"duty":0.25}},
      {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},
      {"id":"G","type":"gnd","pins":[[0,4]]}]}"#;
    let c = bs_engine::parse(json).unwrap();
    let deck = bs_engine::export::to_spice_deck(&c, &[".tran 1u 2m"]);
    assert!(deck.contains("PULSE(0 5e0 0 1e-9 1e-9"), "{deck}");
    let r = bs_engine::analysis::tran(&c, 2e-3, 1e-6).expect("tran runs");
    assert!(!r.t.is_empty());
}

#[test]
fn simple_square() {
    let json = r#"{"bsc":1,"name":"t","parts":[{"id":"V1","type":"vsquare","pins":[[0,0],[0,4]],"p":{"vlo":-2,"vhi":3,"freq":1000,"duty":0.3}},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},{"id":"G","type":"gnd","pins":[[0,4]]}]}"#;
    let c = bs_engine::parse(json).unwrap();
    let w = Wave::from_part(c.parts.iter().find(|q| q.id == "V1").unwrap());
    assert!((w.value(0.1e-3) - 3.0).abs() < 1e-9 && (w.value(0.5e-3) + 2.0).abs() < 1e-9);
    assert!((mean(&w, 1e-3) - (-2.0 + 5.0 * 0.3)).abs() < 1e-3);
    assert!(bs_engine::analysis::tran(&c, 2e-3, 1e-6).is_ok());
}

#[test]
fn simple_square_rise_and_fall_are_optional() {
    let sq = |p: &str| {
        let json = format!(r#"{{"bsc":1,"name":"t","parts":[{{"id":"V1","type":"vsquare","pins":[[0,0],[0,4]],"p":{p}}},{{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{{"r":1000}}}},{{"id":"G","type":"gnd","pins":[[0,4]]}}]}}"#);
        let c = bs_engine::parse(&json).unwrap();
        Wave::from_part(c.parts.iter().find(|q| q.id == "V1").unwrap())
    };
    // not set: the same 1 ns edges as before
    let a = sq(r#"{"vlo":0,"vhi":5,"freq":1000,"duty":0.5}"#);
    let b = sq(r#"{"vlo":0,"vhi":5,"freq":1000,"duty":0.5,"rise":1e-9,"fall":1e-9}"#);
    for k in 0..200 {
        let t = k as f64 * 1e-5;
        assert!((a.value(t) - b.value(t)).abs() < 1e-12, "t={t}");
    }
    // a 100 us rise: a quarter of the way up is 25 us into the edge; the duty (50 % level) stays 50 %
    let r = sq(r#"{"vlo":0,"vhi":5,"freq":1000,"duty":0.5,"rise":1e-4,"fall":2e-4}"#);
    assert!((r.value(2.5e-5) - 1.25).abs() < 1e-6, "{}", r.value(2.5e-5));
    assert!((mean(&r, 1e-3) - 2.5).abs() < 2e-3, "{}", mean(&r, 1e-3));
}

#[test]
fn sine_start_delay_holds_mid_level_like_the_other_waves() {
    // a start delay holds the mid level, then the sine rises from it (the square holds its low level)
    let d = wave(r#"{"wave":"sine","freq":1000,"vpp":4,"levels":"centred","delay":1e-3}"#, None);
    assert_eq!(d.value(0.5e-3), 0.0);
    assert!((d.value(1.25e-3) - 2.0).abs() < 1e-9);
    assert!(d.has_breakpoints() && (d.next_breakpoint(0.0) - 1e-3).abs() < 1e-15);
    // phase alone still advances it from t = 0, and exports with TD 0
    let ph = wave(r#"{"wave":"sine","freq":1000,"vpp":4,"levels":"centred","phase":90}"#, None);
    assert!((ph.value(0.0) - 2.0).abs() < 1e-9);
    let c = bs_engine::parse(r#"{"bsc":1,"name":"t","parts":[{"id":"V1","type":"vfunc","pins":[[0,0],[0,4]],"p":{"wave":"sine","freq":1000,"vpp":4,"levels":"centred","phase":90}},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},{"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[]}"#).unwrap();
    let s = bs_engine::export::to_spice_deck(&c, &[".op"]);
    assert!(s.contains("SIN(0 2e0 1e3 0 0 9e1)"), "{s}");
}
