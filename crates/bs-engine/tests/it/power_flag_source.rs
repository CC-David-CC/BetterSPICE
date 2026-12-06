//! A power flag with a voltage (`v`) is an ideal DC source from its net to the main ground (0.6.1): the net holds the voltage,
//! the resistor on it draws the right current, every flag of the net shares the one source, two voltages on one net or a second
//! source on it are errors, and a flag without `v` stays a pure net name (the file loads and solves as before).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn doc(power: &str, extra_parts: &str) -> String {
    format!(
        r#"{{"bsc":1,"name":"t","power":[{power}],"parts":[
          {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},
          {{"id":"G1","type":"gnd","pins":[[4,0]]}}{extra_parts}],"wires":[],"labels":[]}}"#
    )
}

#[test]
fn a_5v_flag_is_a_source_to_ground() {
    let c = load(&doc(r#"{"net":"VCC","at":[0,0],"v":5}"#, "")).unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "VCC"), 5.0, 1e-9), "{}", v(&op, "VCC"));
    // 1 kOhm to ground: 5 mA, delivered by the implicit source
    let i = c.part_index("R1").unwrap();
    let ir = op.pin_i[i][0];
    assert!(close(ir, 5e-3, 1e-6), "{ir}");
    let s = c.part_index("PWR_VCC").unwrap();
    assert!(close(op.pin_i[s][0], -5e-3, 1e-6), "{}", op.pin_i[s][0]);
}

#[test]
fn negative_and_text_voltages_and_shared_flags() {
    // -12 V as a number, two flags of the net (one carries the same voltage as text "-12V")
    let c = load(&doc(r#"{"net":"VEE","at":[0,0],"v":-12},{"net":"VEE","at":[10,0],"v":"-12V"}"#, "")).unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "VEE"), -12.0, 1e-9));
    assert_eq!(c.parts.iter().filter(|p| p.id.starts_with("PWR_")).count(), 1, "one source for the net");
}

#[test]
fn two_voltages_on_one_net_is_an_error_naming_both() {
    let r = load(&doc(r#"{"net":"VCC","at":[0,0],"v":5},{"net":"VCC","at":[10,0],"v":3.3}"#, ""));
    let d = r.err().expect("an error");
    let m = d.iter().find(|x| x.message.contains("two voltages")).map(|x| x.message.clone()).unwrap_or_else(|| panic!("{d:#?}"));
    assert!(m.contains("5 V") && m.contains("3.3 V") && m.contains("(0, 0)") && m.contains("(10, 0)"), "{m}");
}

#[test]
fn another_source_on_the_net_is_an_error() {
    let extra = r#",{"id":"V9","type":"vdc","pins":[[0,0],[8,0]],"p":{"v":5}},{"id":"G2","type":"gnd","pins":[[8,0]]}"#;
    let r = load(&doc(r#"{"net":"VCC","at":[0,0],"v":5}"#, extra));
    let d = r.err().expect("two sources in parallel");
    assert!(d.iter().any(|x| x.code == "E_VSRC_LOOP" || x.code == "E_VSRC_SHORT"), "{d:#?}");
}

#[test]
fn a_flag_without_v_is_only_a_name() {
    let plain = doc(r#"{"net":"VCC","at":[0,0]}"#, "");
    // nothing drives the net: no implicit source appears, the part list is the file's
    let c = parse(&plain).unwrap();
    assert_eq!(c.parts.len(), 2);
    assert!(c.parts.iter().all(|p| !p.id.starts_with("PWR_")));
    // a ground flag with a voltage is ignored (ground is 0 V)
    let g = parse(&doc(r#"{"net":"GND","at":[0,0],"v":5}"#, "")).unwrap();
    assert_eq!(g.parts.len(), 2);
}

#[test]
fn the_flag_voltage_is_live_editable_in_place() {
    let c = load(&doc(r#"{"net":"VCC","at":[0,0],"v":5}"#, "")).unwrap();
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-4, 1e4);
    let n = c.net_at([0, 0]).unwrap();
    assert!(close(l.frame().node_v[n], 5.0, 1e-9));
    l.set_param("PWR_VCC", "v", 3.3).unwrap();
    l.advance(1e-4, 1e4);
    assert!(close(l.frame().node_v[n], 3.3, 1e-9), "{}", l.frame().node_v[n]);
}

fn with_child(root_flag: &str, child_flag: &str) -> String {
    format!(
        r#"{{"bsc":1,"name":"t","power":[{root_flag}],"parts":[{{"id":"G0","type":"gnd","pins":[[0,10]]}}],
          "sheets":[{{"id":"S1","name":"x","at":[10,0],"size":[4,4],"pins":[],
            "doc":{{"bsc":1,"parts":[{{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},{{"id":"G","type":"gnd","pins":[[4,0]]}}],
              "power":[{child_flag}]}}}}],"wires":[],"labels":[]}}"#
    )
}

#[test]
fn a_flag_with_a_voltage_in_a_child_sheet_drives_its_global_net() {
    let c = load(&with_child("", r#"{"net":"+5V","at":[0,0],"v":5}"#)).unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    assert_eq!(c.parts.iter().filter(|p| p.id.starts_with("PWR_")).count(), 1);
    let r = c.part_index("S1/R1").unwrap();
    assert!(close(op.pin_i[r][0], 5e-3, 1e-6), "{}", op.pin_i[r][0]);
    assert!(close(v(&op, "+5V"), 5.0, 1e-9));
}

#[test]
fn the_same_net_on_two_sheets_shares_one_source_or_conflicts() {
    // same voltage on the root and in the child: one source
    let c = load(&with_child(r#"{"net":"V5","at":[0,0],"v":5}"#, r#"{"net":"V5","at":[0,0],"v":"5V"}"#)).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(c.parts.iter().filter(|p| p.id.starts_with("PWR_")).count(), 1);
    // two voltages: the error names both
    let d = load(&with_child(r#"{"net":"V5","at":[0,0],"v":5}"#, r#"{"net":"V5","at":[0,0],"v":3.3}"#)).err().expect("an error");
    let m = d.iter().find(|x| x.message.contains("two voltages")).map(|x| x.message.clone()).unwrap_or_else(|| panic!("{d:#?}"));
    assert!(m.contains("5 V") && m.contains("3.3 V"), "{m}");
}

#[test]
fn voltage_text_follows_the_editor_rule() {
    // the editor and the JS engine (ui/src/engine/powerSource.ts parseVoltageText) read "3V3" as 3.3 V and "+5V",
    // "-12 V", "1.8v", "12" as numbers; the engine read "3V3" as 3 V (SI-prefix parser) before
    for (text, want) in [("3V3", 3.3), ("+5V", 5.0), ("-12 V", -12.0), ("1.8v", 1.8), ("12", 12.0), ("-0V5", -0.5)] {
        let c = load(&doc(&format!(r#"{{"net":"VX","at":[0,0],"v":"{text}"}}"#), "")).unwrap_or_else(|d| panic!("{text}: {d:#?}"));
        let op = analysis::op(&c).unwrap();
        assert!(close(v(&op, "VX"), want, 1e-12), "{text}: {}", v(&op, "VX"));
    }
    // not voltage text in the editor (no source there): no source here either, the flag only names the net
    for text in ["5m", "500mV", "VCC5V", "1e3", "3V3V"] {
        let c = load(&doc(&format!(r#"{{"net":"VX","at":[0,0],"v":"{text}"}}"#), "")).unwrap_or_else(|d| panic!("{text}: {d:#?}"));
        assert!(c.part_index("PWR_VX").is_none(), "{text} made a source");
    }
}

#[test]
fn plus_and_minus_rails_of_one_magnitude_are_two_sources() {
    // W1-01: +5V and -5V (and +12V / -12V) gave the one id PWR__5V and the file was refused; the sign is now in the id
    let c = load(&doc(
        r#"{"net":"+5V","at":[0,0],"v":5},{"net":"-5V","at":[0,8],"v":-5},{"net":"+12V","at":[0,16],"v":12},{"net":"-12V","at":[0,24],"v":-12}"#,
        r#",{"id":"R2","type":"res","pins":[[0,8],[4,8]],"p":{"r":1000}},{"id":"G2","type":"gnd","pins":[[4,8]]},
            {"id":"R3","type":"res","pins":[[0,16],[4,16]],"p":{"r":1000}},{"id":"G3","type":"gnd","pins":[[4,16]]},
            {"id":"R4","type":"res","pins":[[0,24],[4,24]],"p":{"r":1000}},{"id":"G4","type":"gnd","pins":[[4,24]]}"#,
    ))
    .unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    for (net, want, id) in [("+5V", 5.0, "PWR_P5V"), ("-5V", -5.0, "PWR_N5V"), ("+12V", 12.0, "PWR_P12V"), ("-12V", -12.0, "PWR_N12V")] {
        assert!(close(v(&op, net), want, 1e-9), "{net} {}", v(&op, net));
        assert!(c.part_index(id).is_some(), "{id}");
    }
    assert_eq!(bs_engine::circuit::power_source_id(" V+ "), "PWR_VP");
    assert_eq!(bs_engine::circuit::power_source_id("+3.3V"), "PWR_P3_3V");
    assert_eq!(bs_engine::circuit::power_source_id("VCC"), "PWR_VCC");
}
