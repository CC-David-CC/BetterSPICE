//! ENG-02: a free-running oscillator is compared by its periodic steady state in the auto spec; a driven circuit keeps
//! the strict point-by-point test.
use bs_verify::auto_spec;

fn circuit(extra: &str) -> bs_engine::Circuit {
    let json = format!(
        r#"{{"bsc":1,"name":"t","sim":{{"simulate":{{"stop":1e-3,"maxStep":1e-6}}}},"parts":[
        {{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":5}}}},{{"id":"GND1","type":"gnd","pins":[[0,4]]}},
        {{"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{{"r":1000}}}},{{"id":"C1","type":"cap","pins":[[10,0],[10,4]],"p":{{"c":1e-7}}}}{extra}],
        "wires":[[0,4,10,4]],"labels":[]}}"#
    );
    bs_engine::load(&json).unwrap_or_else(|d| panic!("{d:#?}"))
}

#[test]
fn a_circuit_with_no_driver_gets_the_periodic_comparison() {
    let s = auto_spec(&circuit("")).unwrap();
    assert_eq!(s.periodic_from, Some(0.5e-3));
}

#[test]
fn a_driven_circuit_keeps_the_strict_test() {
    let s = auto_spec(&circuit(r#",{"id":"V2","type":"vsin","pins":[[20,0],[20,4]],"p":{"amp":1,"freq":1000}}"#)).unwrap();
    assert_eq!(s.periodic_from, None);
}
