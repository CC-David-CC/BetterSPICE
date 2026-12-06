//! Plain wire (wireseg): resistance and self-inductance from length, size, material and temperature.

use bs_engine::devices::wireseg::geometry;

fn part(p: &str) -> bs_engine::Part {
    let json = format!(r#"{{"bsc":1,"name":"t","parts":[{{"id":"W1","type":"wireseg","pins":[[0,0],[4,0]],"p":{p}}},{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":1}}}},{{"id":"R1","type":"res","pins":[[4,0],[4,4]],"p":{{"r":1}}}},{{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[[0,4,4,4]]}}"#);
    bs_engine::parse(&json).unwrap().parts.into_iter().find(|q| q.id == "W1").unwrap()
}

#[test]
fn copper_one_square_mm_one_metre() {
    let g = geometry(&part(r#"{"len":1,"mm2":1}"#)).unwrap();
    assert!((g.r - 0.01724).abs() < 1e-5, "R {}", g.r);
    // straight wire r = 0.564 mm: 2e-7 * (ln(2/0.000564) - 0.75) = 1.48 uH
    assert!((g.l - 1.484e-6).abs() < 0.01e-6, "L {}", g.l);
}

#[test]
fn awg_diameter_material_and_temperature() {
    let a = geometry(&part(r#"{"len":10,"awg":18}"#)).unwrap();
    assert!((a.d - 1.024e-3).abs() < 2e-6 && (a.r - 0.2094).abs() < 2e-3, "{a:?}");
    let al = geometry(&part(r#"{"len":1,"mm2":1,"material":"al"}"#)).unwrap();
    assert!((al.r - 0.0282).abs() < 1e-5);
    let hot = geometry(&part(r#"{"len":1,"mm2":1,"temp":100}"#)).unwrap();
    assert!((hot.r / 0.01724 - (1.0 + 0.00393 * 80.0)).abs() < 1e-3);
    assert!(geometry(&part(r#"{"len":0}"#)).is_err());
}

#[test]
fn simulates_and_exports_as_r_plus_l() {
    // 100 m of 0.5 mm² copper (3.45 ohm) in series with 1 ohm from a 1 V source: 0.225 A at DC
    let json = r#"{"bsc":1,"name":"t","parts":[{"id":"W1","type":"wireseg","pins":[[0,0],[4,0]],"p":{"len":100,"mm2":0.5}},{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},{"id":"R1","type":"res","pins":[[4,0],[4,4]],"p":{"r":1}},{"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4]],"labels":[{"name":"OUT","at":[4,0]}]}"#;
    let c = bs_engine::parse(json).unwrap();
    let op = bs_engine::analysis::op(&c).expect("op");
    let k = op.net_names.iter().position(|n| n == "OUT").expect("OUT net");
    let v = op.node_v[k];
    assert!((v - 1.0 / 4.448).abs() < 2e-3, "V(OUT) {v}");
    let deck = bs_engine::export::to_spice_deck(&c, &[".op"]);
    assert!(deck.contains("RW1_DCR") || deck.contains("_DCR"), "{deck}");
}
