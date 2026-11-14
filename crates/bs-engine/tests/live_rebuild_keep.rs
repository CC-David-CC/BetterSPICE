//! A capacitor that gets an ESR or an ESL while the circuit runs (the part rebuilds: new internal nodes) keeps the
//! voltage it holds: the new nodes start where the plate's pin is, not at 0 V (which emptied the capacitor).
use bs_engine::*;

fn rc(p: &str) -> Live {
    let json = format!(
        r#"{{"bsc":1,"sim":{{"start":"rest"}},"parts":[
          {{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":5}}}},
          {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},
          {{"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{p}}},
          {{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[[0,4,4,4]],"labels":[{{"name":"OUT","at":[4,0]}}]}}"#
    );
    let mut l = Live::new(&load(&json).unwrap()).unwrap();
    l.set_dt(1e-6);
    l
}

fn vout(l: &Live) -> f64 {
    let c = l.circuit();
    let n = c.nets.iter().position(|n| n.name == "OUT").unwrap();
    l.frame().node_v[n]
}

#[test]
fn adding_an_esr_or_an_esl_to_a_charged_capacitor_keeps_its_voltage() {
    for (p, key, val) in [
        (r#"{"c":1e-6}"#, "esr", 0.1),
        (r#"{"c":1e-6}"#, "esr", 5.0),
        (r#"{"c":1e-6}"#, "esl", 1e-6),
        (r#"{"c":1e-6}"#, "esl", 1e-8),
        (r#"{"c":1e-6,"esr":0.1}"#, "esl", 1e-7),
        (r#"{"c":1e-6,"esl":1e-7}"#, "esr", 0.1),
        (r#"{"c":1e-6,"ic":0}"#, "esr", 0.1),
        (r#"{"c":1e-6,"rleak":1e7}"#, "esr", 0.1),
    ] {
        let mut l = rc(p);
        l.advance(1.5e-3, 1e5);
        let v0 = vout(&l);
        assert!(v0 > 3.5 && v0 < 4.5, "{p}: {v0}");
        l.set_param("C1", key, val).unwrap();
        l.advance(1e-6, 1e4);
        let v1 = vout(&l);
        assert!((v1 - v0).abs() < 0.03, "{p}: V(out) {v0} -> {v1} after {key} = {val} was added to the capacitor");
        // and it goes on charging towards 5 V
        l.advance(1e-3, 1e5);
        assert!(vout(&l) > v0, "{p}: still charging after {key} = {val}");
    }
}

#[test]
fn removing_an_esr_keeps_the_voltage_too() {
    let mut l = rc(r#"{"c":1e-6,"esr":2}"#);
    l.advance(1.5e-3, 1e5);
    let v0 = vout(&l);
    l.set_param("C1", "esr", 0.0).unwrap();
    l.advance(1e-6, 1e4);
    assert!((vout(&l) - v0).abs() < 0.03, "{v0} -> {}", vout(&l));
}
