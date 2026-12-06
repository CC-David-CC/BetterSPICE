//! 0.8.0 bug hunt HK: engine regressions found against closed forms.
use crate::common;
use bs_engine::*;
use common::*;

fn net_id(c: &Circuit, name: &str) -> usize {
    c.nets.iter().position(|n| n.name == name).unwrap_or_else(|| panic!("no net {name}"))
}

fn relay_circuit(extra_part: bool, kind: &str, kp: &str) -> Circuit {
    // coil on at 1 ms (an ideal 5 V step), off at 11 ms
    let pulse = r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-9,"fall":1e-9,"width":10e-3,"period":1}"#;
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![("VC", "vpulse", &["c", "0"], pulse)];
    if kind == "relay:spdt" {
        parts.push(("K1", kind, &["c", "0", "com", "no", "nc"], kp));
        parts.push(("R2", "res", &["nc", "0"], r#"{"r":1000}"#));
    } else {
        parts.push(("K1", kind, &["c", "0", "com", "no"], kp));
    }
    parts.push(("VS", "vdc", &["com", "0"], r#"{"v":5}"#));
    parts.push(("R1", "res", &["no", "0"], r#"{"r":1000}"#));
    if extra_part {
        parts.push(("R9", "res", &["x", "0"], r#"{"r":1000}"#));
    }
    net(&parts)
}

/// Run to `t_edit`, make a topology edit (a resistor added elsewhere, so the relay is rebuilt and restored from its saved
/// state), run on to `t_end` and return the largest difference of V(`node`) from a run without the edit.
fn edit_difference(kind: &str, kp: &str, t_edit: f64, t_end: f64, node: &str) -> (f64, f64) {
    let run = |edit: bool| -> Vec<(f64, f64)> {
        let c = relay_circuit(false, kind, kp);
        let mut l = Live::new(&c).unwrap();
        l.set_dt(1e-6);
        while l.frame().t < t_edit - 1e-12 {
            l.advance((t_edit - l.frame().t).min(1e-4), 1e9);
        }
        let c2 = relay_circuit(true, kind, kp);
        if edit {
            l.edit(&c2).unwrap();
        }
        let k = net_id(if edit { &c2 } else { &c }, node);
        let mut out = vec![];
        while l.frame().t < t_end {
            l.advance(1e-6, 1e9);
            out.push((l.frame().t, l.frame().node_v[k]));
        }
        out
    };
    let (a, b) = (run(false), run(true));
    // compare at the times of the run without the edit (the edited run's value at the first time at or after it)
    let mut worst = (0.0f64, 0.0);
    let mut j = 0;
    for &(t, v) in &a {
        while j + 1 < b.len() && b[j].0 < t - 1e-12 {
            j += 1;
        }
        let d = (b[j].1 - v).abs();
        if d > worst.0 {
            worst = (d, t);
        }
    }
    worst
}

/// HK1: a live topology edit restores a relay from its saved state. The contacts must carry on as they were: the edited
/// run and the run without the edit give the same V(no) / V(nc) (closed contact: 5 V * 1000 / 1000.05).
#[test]
fn live_edit_keeps_the_relay_contacts() {
    let cases = [
        // energised and closed (the armature reached 1 in the motion that started at pick)
        ("relay:spdt", r#"{"vcoil":5}"#, 8e-3, 9e-3, "no"),
        ("relay:spdt", r#"{"vcoil":5,"bounce":1e-3}"#, 8e-3, 10e-3, "no"),
        // releasing (the coil current decays through the source's short to the drop at 11 ms + 1.5 tau ln 10 = 13.47 ms):
        // form A opens t_rel (3 ms) after the drop, the form C NC recloses at the end of the fall
        ("relay:spst_no", r#"{"vcoil":5}"#, 15e-3, 17e-3, "no"),
        ("relay:spdt", r#"{"vcoil":5}"#, 15e-3, 17e-3, "nc"),
        ("relay:spdt", r#"{"vcoil":5,"bounce":1e-3}"#, 15e-3, 18e-3, "nc"),
    ];
    let mut bad = vec![];
    for (kind, kp, te, tend, node) in cases {
        let (d, t) = edit_difference(kind, kp, te, tend, node);
        if d > 1e-3 {
            bad.push(format!("{kind} {kp} edit at {te}: V({node}) differs by {d:.4} V at {t:.6} s"));
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// uc384x bench (pins COMP FB CS RTCT GND OUT VCC VREF), RT 10 k, CT 1.5 nF, 1 k on OUT, nets by label.
fn uc_bench(vcc: f64, extra: &str) -> String {
    format!(
        r#"{{"bsc":1,"name":"uc","parts":[
        {{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":{vcc}}}}},
        {{"id":"G1","type":"gnd","pins":[[0,4]]}},
        {{"id":"U1","type":"uc384x","pins":[[10,0],[10,2],[10,4],[10,6],[10,8],[14,0],[14,2],[14,4]],"p":{{}}}},
        {{"id":"G2","type":"gnd","pins":[[10,8]]}},
        {{"id":"RT","type":"res","pins":[[20,0],[20,4]],"p":{{"r":10000}}}},
        {{"id":"CT","type":"cap","pins":[[22,0],[22,4]],"p":{{"c":1.5e-9}}}},
        {{"id":"G3","type":"gnd","pins":[[22,4]]}},
        {{"id":"CR","type":"cap","pins":[[24,0],[24,4]],"p":{{"c":1e-7}}}},
        {{"id":"G4","type":"gnd","pins":[[24,4]]}},
        {{"id":"RG","type":"res","pins":[[26,0],[26,4]],"p":{{"r":1000}}}},
        {{"id":"G5","type":"gnd","pins":[[26,4]]}}{extra}],
        "wires":[],"labels":[
        {{"name":"VCC","at":[0,0]}},{{"name":"VCC","at":[14,2]}},
        {{"name":"COMP","at":[10,0]}},{{"name":"FB","at":[10,2]}},{{"name":"CS","at":[10,4]}},{{"name":"RTCT","at":[10,6]}},
        {{"name":"OUT","at":[14,0]}},{{"name":"VREF","at":[14,4]}},
        {{"name":"VREF","at":[20,0]}},{{"name":"RTCT","at":[20,4]}},{{"name":"RTCT","at":[22,0]}},{{"name":"VREF","at":[24,0]}},{{"name":"OUT","at":[26,0]}},
        {{"name":"COMP","at":[30,0]}},{{"name":"CS","at":[32,0]}}],
        "probes":[]}}"#
    )
}

/// HK2: TI SLUS223 7.3.8 (Shutdown Technique): pulling COMP below two diode drops above ground makes the PWM comparator's
/// output high, and the reset-dominant latch holds the output low. COMP held at 0.5 V and 1.0 V (an ideal source), CS at
/// 0 V through 1 kohm: the output must stay low while the oscillator runs. At 2.0 V (threshold 0.2 V, CS never reaches it)
/// the output runs at the oscillator's duty.
#[test]
fn uc384x_shuts_down_with_comp_below_two_diode_drops() {
    for (vcomp, want_on) in [(0.5, false), (1.0, false), (2.0, true)] {
        let extra = format!(
            r#",{{"id":"VC","type":"vdc","pins":[[30,0],[30,4]],"p":{{"v":{vcomp}}}}},{{"id":"G6","type":"gnd","pins":[[30,4]]}},
            {{"id":"RS","type":"res","pins":[[32,0],[32,4]],"p":{{"r":1000}}}},{{"id":"G7","type":"gnd","pins":[[32,4]]}}"#
        );
        let c = load(&uc_bench(12.0, &extra)).unwrap();
        let w = analysis::tran(&c, 2e-4, 5e-8).unwrap();
        let out = wave(&w, "V(OUT)");
        let rt = wave(&w, "V(RTCT)");
        let late = |s: &[f64]| s.iter().zip(&w.t).filter(|(_, &t)| t > 2e-5).map(|(&v, _)| v).fold(f64::NEG_INFINITY, f64::max);
        let osc = rising_crossings(&w, "V(RTCT)", 2.0).len();
        assert!(osc > 5 && late(rt) > 2.5, "the oscillator does not run ({osc} cycles)");
        let peak = late(out);
        assert_eq!(peak > 5.0, want_on, "COMP {vcomp} V: OUT peaks at {peak} V after 20 us");
    }
}
