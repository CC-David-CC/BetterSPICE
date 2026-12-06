//! Regression tests for the engine-core review (live-edit state, analysis limits, export names).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn nv(l: &Live, name: &str) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|n| n.name == name).unwrap_or_else(|| panic!("no net {name}"));
    l.frame().node_v[n]
}

/// Topology edit that keeps every existing part: a 100 MOhm resistor from net `a` to ground.
fn add_bleeder(l: &mut Live, a: &str) {
    let mut c2 = l.circuit().clone();
    let net = c2.nets.iter().position(|n| n.name == a).unwrap();
    let p_a = c2.nets[net].points[0];
    let p_g = c2.nets[0].points[0];
    c2.file.parts.push(PartDef { id: "RX".into(), kind: "res".into(), pins: vec![p_a, p_g], p: serde_json::from_str(r#"{"r":1e8}"#).unwrap(), ..PartDef::default() });
    let c2 = from_file(c2.file).unwrap();
    l.edit(&c2).unwrap();
}

#[test]
fn ac_rejects_unbounded_sweep_instead_of_panicking() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("R1", "res", &["a", "0"], "{}")]);
    let e = analysis::ac(&c, "V1", 1.0, f64::INFINITY, 10).unwrap_err();
    assert_eq!(e[0].code, codes::E_PARAM);
    assert!(e[0].message.contains("AC"), "{}", e[0].message);
    // absurdly many points are refused too (would exhaust memory)
    let e = analysis::ac(&c, "V1", 1e-300, 1e300, 1_000_000).unwrap_err();
    assert_eq!(e[0].code, codes::E_PARAM);
    assert!(analysis::ac(&c, "V1", 1.0, 1e6, 10).is_ok());
}

#[test]
fn tran_rejects_infinite_stop() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("R1", "res", &["a", "0"], "{}")]);
    let e = analysis::tran(&c, f64::INFINITY, 1e-3).unwrap_err();
    assert_eq!(e[0].code, codes::E_PARAM);
}

#[test]
fn tran_refuses_runs_that_cannot_finish() {
    // a 1e300 Hz source asks for a step of ~1e-302 s: this used to step (and allocate) for hours; it is
    // now refused at load (frequencies above 1 PHz, params::MAX_FREQ)
    let e = net_unchecked(&[("V1", "vsin", &["a", "0"], r#"{"amp":1,"freq":1e300}"#), ("R1", "res", &["a", "0"], "{}")]).unwrap_err();
    assert!(e.iter().any(|d| d.code == codes::E_PARAM && d.message.contains("V1") && d.message.contains("freq")), "{e:?}");
    // an allowed frequency that still needs too many steps for the stop time is refused by the transient
    let c = net(&[("V1", "vsin", &["a", "0"], r#"{"amp":1,"freq":1e14}"#), ("R1", "res", &["a", "0"], "{}")]);
    let e = analysis::tran(&c, 1e-3, 1e-6).unwrap_err();
    assert_eq!(e[0].code, codes::E_PARAM);
    assert!(e[0].message.contains("V1") && e[0].fix.contains("V1"), "{}", e[0]);
    // the same for a user max step
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":1}"#), ("R1", "res", &["a", "0"], "{}")]);
    let e = analysis::tran(&c, 1.0, 1e-12).unwrap_err();
    assert!(e[0].message.contains("maximum step"), "{}", e[0]);
    assert!(analysis::tran(&c, 1e-3, 1e-6).is_ok());
}

#[test]
fn tran_stops_when_a_part_keeps_the_steps_femtoseconds_long() {
    // a pwm generator at 1 PHz (the highest frequency a part may have) puts a breakpoint every fs; no
    // max_step announces it (1e16 Hz is now refused at load, params::MAX_FREQ)
    let c = net(&[("VC", "vdc", &["c", "0"], r#"{"v":0.5}"#), ("P1", "pwmgen", &["c", "o", "0"], r#"{"freq":1e15}"#), ("RL", "res", &["o", "0"], r#"{"r":1e4}"#)]);
    let t0 = std::time::Instant::now();
    let e = analysis::tran(&c, 1e-3, 1e-4).unwrap_err();
    assert_eq!(e[0].code, codes::E_TIMESTEP, "{}", e[0]);
    assert!(e[0].message.contains("P1") && e[0].fix.contains("P1"), "{}", e[0]);
    assert!(t0.elapsed().as_secs_f64() < 120.0);
}

#[test]
fn set_param_rejects_non_finite() {
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("R1", "res", &["a", "0"], "{}")]);
    let mut l = Live::new(&c).unwrap();
    for bad in [f64::NAN, f64::INFINITY] {
        let e = l.set_param("R1", "r", bad).unwrap_err();
        assert_eq!(e.code, codes::E_PARAM);
        assert!(e.message.contains("R1"), "{}", e.message);
    }
}

#[test]
fn export_net_names_are_case_insensitive_unique() {
    // ngspice node names are case-insensitive: "Out" and "OUT" must not merge
    let c = net(&[("V1", "vdc", &["Out", "0"], r#"{"v":5}"#), ("R1", "res", &["Out", "OUT"], "{}"), ("R2", "res", &["OUT", "0"], "{}")]);
    let a = export::spice_net_name(&c, c.nets.iter().position(|n| n.name == "Out").unwrap());
    let b = export::spice_net_name(&c, c.nets.iter().position(|n| n.name == "OUT").unwrap());
    assert_ne!(a.to_ascii_lowercase(), b.to_ascii_lowercase(), "{a} vs {b}");
}

#[test]
fn live_edit_keeps_sample_and_hold_in_hold() {
    // sh pins: in, ctrl, out, gnd. ctrl high for 1 ms (track), then low (hold)
    let c = net(&[
        ("VI", "vsin", &["in", "0"], r#"{"amp":2,"freq":500,"offset":2.5}"#),
        ("VC", "vpulse", &["ctl", "0"], r#"{"v1":5,"v2":0,"delay":1e-3,"rise":1e-8,"fall":1e-8,"width":1,"period":2}"#),
        ("S1", "sh", &["in", "ctl", "out", "0"], r#"{"tacq":1e-7}"#),
        ("RL", "res", &["out", "0"], r#"{"r":1e6}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(1.3e-3, 1e5);
    let held = nv(&l, "out");
    l.advance(0.2e-3, 1e5);
    assert!((nv(&l, "out") - held).abs() < 0.02, "hold before edit: {} vs {held}", nv(&l, "out"));
    add_bleeder(&mut l, "in");
    l.advance(0.4e-3, 1e5);
    // the input swings by volts meanwhile; a held sample must not follow it
    assert!((nv(&l, "out") - held).abs() < 0.05, "hold lost after edit: {} vs {held}, in = {}", nv(&l, "out"), nv(&l, "in"));
}

#[test]
fn live_edit_keeps_fsm_outputs() {
    let c = net(&[
        ("R0", "res", &["i0", "0"], "{}"),
        (
            "F1",
            "fsm",
            &["i0", "o0", "0"],
            r#"{"inputs":1,"outputs":1,"initial":"on","states":[{"name":"on","out":[1]},{"name":"off","out":[0]}],"transitions":[{"from":"on","to":"off","after":1.0}]}"#,
        ),
        ("RL", "res", &["o0", "0"], r#"{"r":1e4}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-4, 1e5);
    assert!(nv(&l, "o0") > 4.5, "on: {}", nv(&l, "o0"));
    add_bleeder(&mut l, "o0");
    l.advance(1e-4, 1e5);
    assert!(nv(&l, "o0") > 4.5, "fsm output dropped after edit: {}", nv(&l, "o0"));
}

#[test]
fn live_edit_keeps_vco_phase_consistent() {
    // vco pins: ctrl, out, gnd; f0 = 1 kHz at ctrl = 0
    let c = net(&[("RC", "res", &["c", "0"], "{}"), ("X1", "vco", &["c", "o", "0"], r#"{"f0":1000,"kvco":0}"#), ("RL", "res", &["o", "0"], r#"{"r":1e4}"#)]);
    let mut l = Live::new(&c).unwrap();
    l.advance(10e-3, 1e5);
    let _ = l.take_digital();
    add_bleeder(&mut l, "o");
    l.advance(1e-3, 1e5);
    let edges = l.take_digital().len();
    // 1 kHz: two output edges per millisecond; a phase jump by f0 * t makes it burst
    assert!(edges <= 3, "{edges} edges in 1 ms after a topology edit");
}

#[test]
fn live_edit_keeps_state_of_capacitor_and_inductor_with_ic() {
    // C with ic = 0 charges to 5 V; L with ic = 0 carries a current: an edit must not reset either to its ic
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":5}"#),
        ("R1", "res", &["in", "c"], r#"{"r":100}"#),
        ("C1", "cap", &["c", "0"], r#"{"c":1e-6,"ic":0}"#),
        ("R2", "res", &["in", "l"], r#"{"r":100}"#),
        ("L1", "ind", &["l", "0"], r#"{"l":1e-3,"ic":0}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(2e-3, 1e5);
    let (vc, il) = (nv(&l, "c"), l.frame().pin_i[l.circuit().part_index("L1").unwrap()][0]);
    assert!(vc > 4.99, "{vc}");
    assert!(il > 0.049, "{il}");
    add_bleeder(&mut l, "in");
    l.advance(2e-5, 1e5);
    assert!((nv(&l, "c") - vc).abs() < 0.05, "capacitor with ic jumped on a topology edit: {vc} -> {}", nv(&l, "c"));
    let il2 = l.frame().pin_i[l.circuit().part_index("L1").unwrap()][0];
    assert!((il2 - il).abs() < 0.002, "inductor with ic jumped on a topology edit: {il} -> {il2}");
}

#[test]
fn live_new_on_an_unchecked_circuit_reports_instead_of_panicking() {
    // `parse` netlists without validating; a resistor with one pin used to index out of bounds
    let c = parse(r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]]},{"id":"R1","type":"res","pins":[[0,0]]},{"id":"G","type":"gnd","pins":[[0,4]]}]}"#).unwrap();
    let e = Live::new(&c).err().expect("must be an error");
    assert!(e.iter().any(|d| d.code == codes::E_MODEL && d.message.contains("R1")), "{e:?}");
    assert!(analysis::op(&c).is_err());
}

#[test]
fn live_edit_keeps_pid_integrator() {
    // pid pins: in, sp, out, gnd. pure integrator, 1 V error, 1000 /s
    let c = net(&[
        ("VS", "vdc", &["sp", "0"], r#"{"v":1}"#),
        ("RI", "res", &["pi", "0"], "{}"),
        ("P1", "pid", &["pi", "sp", "o", "0"], r#"{"kp":0,"ki":1000,"fs":1e5,"out_min":0,"out_max":5}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1e5}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(2e-3, 1e5);
    let before = nv(&l, "o");
    assert!(before > 1.5 && before < 2.5, "{before}");
    add_bleeder(&mut l, "o");
    l.advance(1e-4, 1e5);
    let after = nv(&l, "o");
    assert!(after > before - 0.05, "integrator reset by a topology edit: {before} -> {after}");
}

#[test]
fn slow_iir_filter_starts_settled() {
    // y[n] = 0.001 x[n] + 0.999 y[n-1]: DC gain 1, time constant 1000 samples
    let c = net(&[
        ("V1", "vdc", &["i", "0"], r#"{"v":2}"#),
        ("F1", "filter", &["i", "o", "0"], r#"{"kind":"iir","fs":1e5,"coeffs":{"b":[0.001],"a":[1,-0.999]}}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1e5}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    let y = v(&op, "o");
    assert!((y - 2.0).abs() < 0.02, "DC operating point of a unity-gain filter on 2 V: {y}");
}

#[test]
fn live_edit_keeps_pwmgen_high_mid_period() {
    // pwmgen pins: ctrl, out, gnd. 1 kHz, ctrl 0.5 V on a 0..1 V ramp: high for the first 0.5 ms
    let c = net(&[("VC", "vdc", &["c", "0"], r#"{"v":0.5}"#), ("P1", "pwmgen", &["c", "o", "0"], r#"{"freq":1000,"vramp_lo":0,"vramp_hi":1}"#), ("RL", "res", &["o", "0"], r#"{"r":1e4}"#)]);
    let mut l = Live::new(&c).unwrap();
    l.advance(0.25e-3, 1e5);
    assert!(nv(&l, "o") > 4.0, "high: {}", nv(&l, "o"));
    add_bleeder(&mut l, "o");
    l.advance(0.05e-3, 1e5);
    assert!(nv(&l, "o") > 4.0, "output dropped by a topology edit: {}", nv(&l, "o"));
}

/// Sum of the pin currents into net `name` (A): zero when the reported currents obey KCL.
fn net_kcl(l: &Live, name: &str) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|x| x.name == name).unwrap();
    let mut s = 0.0;
    for (pi, p) in c.parts.iter().enumerate() {
        for (k, &pn) in p.nets.iter().enumerate() {
            if pn == n {
                s += l.frame().pin_i[pi][k];
            }
        }
    }
    s
}

#[test]
fn comparator_pin_currents_follow_the_output_edge() {
    // comparator pins: in+, in-, out, v+, v-. in+ rises through 1 V at t = 1 ms; the output edge lasts tpd = 1 ms
    let c = net(&[
        ("VP", "vpwl", &["ip", "0"], r#"{"points":[[0,0],[1e-3,0],[1.0001e-3,2],[1,2]]}"#),
        ("VR", "vdc", &["im", "0"], r#"{"v":1}"#),
        ("VS", "vdc", &["vcc", "0"], r#"{"v":5}"#),
        ("U1", "comparator", &["ip", "im", "o", "vcc", "0"], r#"{"tpd":1e-3}"#),
        ("RL", "res", &["o", "0"], r#"{"r":1000}"#),
    ]);
    let mut l = Live::new(&c).unwrap();
    l.advance(1.6e-3, 1e5);
    let mid = nv(&l, "o");
    assert!(mid > 0.5 && mid < 4.5, "output should be mid-edge: {mid}");
    let k = net_kcl(&l, "o");
    assert!(k.abs() < 1e-6, "pin currents into the output net do not sum to zero: {k} A (v = {mid})");
}

#[test]
fn reg_pin_currents_match_the_solved_currents() {
    // reg pins: in, out, gnd. The input steps (PSRR term follows it) and the switcher ripple is on (small max step):
    // the current reported at the out pin must be the one the load drew
    let c = net(&[
        ("V1", "vpulse", &["vin", "0"], r#"{"v1":8,"v2":12,"delay":1e-4,"rise":1e-5,"fall":1e-5,"width":2e-4,"period":1e-3}"#),
        ("U1", "reg", &["vin", "o", "0"], r#"{"kind":"buck","vset":5,"fsw":1e5,"ripple":0.02}"#),
        ("RL", "res", &["o", "0"], r#"{"r":10}"#),
        ("U2", "reg", &["vin", "o2", "0"], r#"{"kind":"ldo","vset":5}"#),
        ("RL2", "res", &["o2", "0"], r#"{"r":10}"#),
    ]);
    let w = analysis::tran(&c, 6e-4, 1e-7).unwrap();
    for (u, r) in [("U1", "RL"), ("U2", "RL2")] {
        let (ig, il) = (wave(&w, &format!("I({u}.out)")), wave(&w, &format!("I({r})")));
        let worst = ig.iter().zip(il).map(|(a, b)| (a + b).abs()).fold(0.0, f64::max);
        assert!(worst < 1e-4, "{u}: out pin current and load current differ by {worst} A");
    }
}

#[test]
fn long_pwl_table_matches_linear_interpolation_and_is_fast() {
    let n = 40_000;
    let pts: Vec<[f64; 2]> = (0..n).map(|k| [k as f64 * 1e-6, (k % 7) as f64]).collect();
    let pj = serde_json::json!({ "points": pts }).to_string();
    let c = net(&[("V1", "vpwl", &["a", "0"], &pj), ("R1", "res", &["a", "0"], "{}")]);
    let t0 = std::time::Instant::now();
    let w = analysis::tran(&c, 0.01, 1e-5).unwrap();
    assert!(t0.elapsed().as_secs_f64() < 20.0, "PWL transient took {:?}", t0.elapsed());
    // at t = 10 us * 3 + 0.5 us the table is between points 31 (value 3) and 32 (value 4)
    let v = wave_at(&w, "V(a)", 31.5e-6);
    assert!((v - 3.5).abs() < 1e-6, "{v}");
}

#[cfg(feature = "script")]
#[test]
fn q15_helpers_saturate_instead_of_overflowing() {
    // ctrl: pins ain0, ain1, out0, out1, gnd with the default inputs / outputs = 2
    let code = r#"fn step(s, t, ain) { let a = q15_add(9223372036854775807, 5); let m = q15_mul(9223372036854775807, 9223372036854775807); let d = q15_sub(-9223372036854775807, 9223372036854775807); dout(0, a == 32767 && m == 32767 && d == -32768); }"#;
    let pj = serde_json::json!({ "code": code, "fs": 1e4 }).to_string();
    let c = net(&[("R0", "res", &["a0", "0"], "{}"), ("R1", "res", &["a1", "0"], "{}"), ("U1", "ctrl", &["a0", "a1", "o0", "o1", "0"], &pj), ("RL", "res", &["o0", "0"], r#"{"r":1e4}"#)]);
    let w = analysis::tran(&c, 1e-3, 1e-5).unwrap();
    let s = wave(&w, "V(o0)");
    assert!(s.last().unwrap() > &3.0, "script did not see saturated values: {}", s.last().unwrap());
}
