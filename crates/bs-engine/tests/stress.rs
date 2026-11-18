//! Overstress warnings (stress.rs): each code with a circuit that triggers it and one that must not.
use bs_engine::*;

/// A source V1 of `v` volts into the node A, `extra` parts between A and ground, all on one row of grid points:
/// every part is given as raw JSON with pins on the A rail (y = 0) and the ground rail (y = 4).
fn circuit(v: f64, parts: &[String]) -> Circuit {
    let mut ps = vec![
        format!(r#"{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":{v}}}}}"#),
        r#"{"id":"GND1","type":"gnd","pins":[[0,4]]}"#.to_string(),
    ];
    ps.extend(parts.iter().cloned());
    let mut w = vec![];
    for k in 1..=parts.len() {
        let x = 10 * k;
        w.push(format!("[{},0,{},0]", x - 10, x));
        w.push(format!("[{},4,{},4]", x - 10, x));
    }
    let json = format!(r#"{{"bsc":1,"name":"t","parts":[{}],"wires":[{}],"labels":[]}}"#, ps.join(","), w.join(","));
    load(&json).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn part(id: &str, ty: &str, k: i32, p: &str, extra: &str) -> String {
    let x = 10 * k;
    format!(r#"{{"id":"{id}","type":"{ty}","pins":[[{x},0],[{x},4]],"p":{p}{}}}"#, if extra.is_empty() { String::new() } else { format!(",{extra}") })
}

fn codes_op(c: &Circuit) -> Vec<String> {
    analysis::op(c).unwrap_or_else(|d| panic!("{d:#?}")).diags.iter().map(|d| d.code.clone()).collect()
}

fn warned(c: &Circuit, code: &str) -> Option<Diag> {
    analysis::op(c).unwrap().diags.into_iter().find(|d| d.code == code)
}

#[test]
fn diode_straight_across_a_source_warns() {
    let c = circuit(5.0, &[part("D1", "diode", 1, "{}", "")]);
    let d = warned(&c, codes::W_DIODE_ACROSS_SOURCE).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&c)));
    assert!(d.parts.contains(&"D1".to_string()) && d.parts.contains(&"V1".to_string()), "{d:?}");
    assert!(d.message.contains("straight across V1"), "{}", d.message);
}

#[test]
fn led_straight_across_a_source_warns() {
    let c = circuit(5.0, &[part("D1", "led", 1, "{}", "")]);
    assert!(warned(&c, codes::W_DIODE_ACROSS_SOURCE).is_some(), "{:?}", codes_op(&c));
}

#[test]
fn diode_with_a_series_resistor_does_not_warn() {
    // V1 -> R1 -> D1 -> ground
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},{"id":"GND1","type":"gnd","pins":[[0,8]]},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":330}},
        {"id":"D1","type":"led","pins":[[10,0],[10,8]],"p":{}}],
        "wires":[[0,8,10,8]],"labels":[]}"#;
    let c = load(json).unwrap();
    assert!(codes_op(&c).iter().all(|k| !k.starts_with("W_OVER") && k != "W_DIODE_ACROSS_SOURCE"), "{:?}", codes_op(&c));
}

#[test]
fn reverse_diode_across_a_source_does_not_warn() {
    // anode to ground, cathode to the 5 V rail: blocking, no current
    let c = circuit(5.0, &[format!(r#"{{"id":"D1","type":"diode","pins":[[10,4],[10,0]],"p":{{}}}}"#)]);
    assert!(!codes_op(&c).contains(&"W_DIODE_ACROSS_SOURCE".to_string()), "{:?}", codes_op(&c));
}

#[test]
fn resistor_over_its_power_rating_warns() {
    // 10 V across 1 kOhm is 100 mW
    let over = circuit(10.0, &[part("R1", "res", 1, r#"{"r":1000}"#, r#""prated":0.05"#)]);
    let d = warned(&over, codes::W_OVER_POWER).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&over)));
    assert!(d.message.contains("R1 dissipates 100 mW, over its 50 mW power rating"), "{}", d.message);
    let ok = circuit(10.0, &[part("R1", "res", 1, r#"{"r":1000}"#, r#""prated":0.25"#)]);
    assert!(!codes_op(&ok).contains(&"W_OVER_POWER".to_string()));
    let unrated = circuit(10.0, &[part("R1", "res", 1, r#"{"r":1000}"#, "")]);
    assert!(!codes_op(&unrated).contains(&"W_OVER_POWER".to_string()));
}

#[test]
fn capacitor_over_its_voltage_rating_warns() {
    let over = circuit(12.0, &[part("C1", "cap", 1, r#"{"c":1e-6}"#, r#""vwork":6.3"#)]);
    let d = warned(&over, codes::W_OVER_VOLTAGE).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&over)));
    assert!(d.message.contains("C1 sees 12 V, over its 6.3 V voltage rating"), "{}", d.message);
    let ok = circuit(12.0, &[part("C1", "cap", 1, r#"{"c":1e-6}"#, r#""vwork":25"#)]);
    assert!(!codes_op(&ok).contains(&"W_OVER_VOLTAGE".to_string()));
}

#[test]
fn polarised_capacitor_driven_backwards_warns() {
    let c = circuit(-5.0, &[format!(r#"{{"id":"C1","type":"cap","variant":"polarized","pins":[[10,0],[10,4]],"p":{{"c":1e-6}},"vwork":16}}"#)]);
    let d = warned(&c, codes::W_OVER_VOLTAGE).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&c)));
    assert!(d.message.contains("reverse-biased"), "{}", d.message);
}

#[test]
fn diode_over_forward_current_and_reverse_voltage_warns() {
    // 5 V through 10 ohm is about 430 mA forward
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},{"id":"GND1","type":"gnd","pins":[[0,8]]},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":10}},
        {"id":"D1","type":"diode","pins":[[10,0],[10,8]],"p":{},"ifmax":0.2,"vrmax":50}],
        "wires":[[0,8,10,8]],"labels":[]}"#;
    let c = load(json).unwrap();
    let d = warned(&c, codes::W_OVER_CURRENT).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&c)));
    assert!(d.parts == vec!["D1".to_string()], "{d:?}");
    // the same diode turned around sees 5 V in reverse: under 50 V, and a vrmax of 3 V is over
    let rev = json.replace(r#""pins":[[10,0],[10,8]],"p":{},"ifmax":0.2,"vrmax":50"#, r#""pins":[[10,8],[10,0]],"p":{},"vrmax":3"#);
    let c = load(&rev).unwrap();
    let d = warned(&c, codes::W_OVER_VOLTAGE).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&c)));
    assert!(d.message.contains("in reverse"), "{}", d.message);
    let fine = json.replace(r#""ifmax":0.2"#, r#""ifmax":1"#);
    assert!(!codes_op(&load(&fine).unwrap()).contains(&"W_OVER_CURRENT".to_string()));
}

#[test]
fn inductor_over_its_current_rating_warns_in_a_transient() {
    // 5 V across 0.5 ohm and 1 mH: 10 A at the end of the run
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},{"id":"GND1","type":"gnd","pins":[[0,8]]},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":0.5}},
        {"id":"L1","type":"ind","pins":[[10,0],[10,8]],"p":{"l":1e-3},"iwork":3}],
        "wires":[[0,8,10,8]],"labels":[]}"#;
    let c = load(json).unwrap();
    let w = analysis::tran(&c, 10e-3, 1e-5).unwrap();
    let d = w.diags.iter().find(|d| d.code == codes::W_OVER_CURRENT).unwrap_or_else(|| panic!("{:?}", w.diags));
    assert!(d.message.starts_with("L1 carries"), "{}", d.message);
    let ok = load(&json.replace(r#""iwork":3"#, r#""iwork":30"#)).unwrap();
    assert!(!analysis::tran(&ok, 10e-3, 1e-5).unwrap().diags.iter().any(|d| d.code == codes::W_OVER_CURRENT));
}

#[test]
fn a_short_spike_does_not_trip_a_power_rating_but_a_peak_voltage_does() {
    // 1 ms of 20 V into 100 ohm (4 W) in a 1 s run: the average over the 1 % window is far below 0.25 W
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vpulse","pins":[[0,0],[0,8]],"p":{"v1":0,"v2":20,"delay":0.1,"rise":1e-6,"fall":1e-6,"width":1e-4,"period":2}},
        {"id":"GND1","type":"gnd","pins":[[0,8]]},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":100},"prated":0.25},
        {"id":"C1","type":"cap","pins":[[10,0],[10,8]],"p":{"c":1e-9},"vwork":16}],
        "wires":[[0,8,10,8]],"labels":[]}"#;
    let c = load(json).unwrap();
    let w = analysis::tran(&c, 0.3, 1e-3).unwrap();
    assert!(!w.diags.iter().any(|d| d.code == codes::W_OVER_POWER), "{:?}", w.diags);
    assert!(w.diags.iter().any(|d| d.code == codes::W_OVER_VOLTAGE && d.parts == vec!["C1".to_string()]), "{:?}", w.diags);
}

#[test]
fn transistor_limits_warn() {
    // an NPN as a 2 kOhm collector load switch: Vce and Ic against vmax / imax
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,12]],"p":{"v":12}},{"id":"GND1","type":"gnd","pins":[[0,12]]},
        {"id":"VB","type":"vdc","pins":[[20,6],[20,12]],"p":{"v":0.5}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":100}},
        {"id":"Q1","type":"npn","pins":[[10,2],[14,6],[10,10]],"p":{},"vmax":6,"imax":0.5,"pmax":0.5}],
        "wires":[[10,0,10,2],[10,10,10,12],[0,12,20,12],[14,6,20,6]],"labels":[]}"#;
    let c = load(json).unwrap();
    let ds = analysis::op(&c).unwrap().diags;
    assert!(ds.iter().any(|d| d.code == codes::W_OVER_VOLTAGE && d.parts == vec!["Q1".to_string()]), "{ds:?}");
    let ok = load(&json.replace(r#""vmax":6"#, r#""vmax":40"#)).unwrap();
    assert!(!analysis::op(&ok).unwrap().diags.iter().any(|d| d.code == codes::W_OVER_VOLTAGE));
}

// ENG-08: a loop with no resistance gave 1e27 A and more with no diagnostic at all.
#[test]
fn a_source_across_two_diodes_with_no_resistance_says_so() {
    let json = r#"{"bsc":1,"name":"t","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[4,0]],"p":{"v":5}},
        {"id":"D1","type":"diode","pins":[[0,0],[8,0]],"p":{}},
        {"id":"D2","type":"diode","pins":[[8,0],[4,0]],"p":{"bv":2}},
        {"id":"GND1","type":"gnd","pins":[[4,0]]}],"wires":[],"labels":[]}"#;
    let c = load(json).unwrap();
    let d = warned(&c, codes::W_UNPHYSICAL).unwrap_or_else(|| panic!("no warning: {:?}", codes_op(&c)));
    assert!(d.message.contains("not physical") && d.message.contains("no resistance"), "{}", d.message);
}

#[test]
fn a_nano_ohm_short_across_a_source_says_so_in_the_op_and_the_transient() {
    let c = circuit(5.0, &[part("R1", "res", 1, r#"{"r":1e-9}"#, "")]);
    assert!(warned(&c, codes::W_UNPHYSICAL).is_some(), "{:?}", codes_op(&c));
    let w = analysis::tran(&c, 1e-4, 1e-5).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(w.diags.iter().any(|d| d.code == codes::W_UNPHYSICAL), "{:?}", w.diags.iter().map(|d| &d.code).collect::<Vec<_>>());
}

#[test]
fn a_normal_circuit_has_no_unphysical_warning() {
    let c = circuit(5.0, &[part("R1", "res", 1, r#"{"r":1000}"#, "")]);
    assert!(!codes_op(&c).contains(&"W_UNPHYSICAL".to_string()));
    let c = circuit(1000.0, &[part("R1", "res", 1, r#"{"r":0.1}"#, "")]); // 10 kA: a big busbar, below the limit
    assert!(!codes_op(&c).contains(&"W_UNPHYSICAL".to_string()));
}
