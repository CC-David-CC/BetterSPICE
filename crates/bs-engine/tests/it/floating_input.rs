//! W_FLOATING_INPUT: an input nothing sets (logic input, transistor gate, amplifier input, enable pin, MCU input,
//! transceiver input). Each family: a floating case that warns and a fixed case that does not.
use bs_engine::*;

/// The pre-solve diagnostics of a circuit given as parts on named nets ("0" is ground), like `common::net`, without
/// refusing a circuit that has errors.
fn diags(parts: &[(&str, &str, &[&str], &str)]) -> Vec<Diag> {
    let (mut labels, mut ps, mut x, mut gnd) = (Vec::new(), Vec::new(), 0, false);
    for (id, ty, pins, p) in parts {
        let mut pp = Vec::new();
        for pn in pins.iter() {
            x += 1;
            pp.push(format!("[{},0]", x * 2));
            labels.push(format!("{{\"name\":\"{pn}\",\"at\":[{},0]}}", x * 2));
            if *pn == "0" && !gnd {
                gnd = true;
                ps.push(format!("{{\"id\":\"GND\",\"type\":\"gnd\",\"pins\":[[{},0]]}}", x * 2));
            }
        }
        let (t, v) = ty.split_once(':').map_or((*ty, None), |(t, v)| (t, Some(v)));
        let var = v.map(|v| format!(",\"variant\":\"{v}\"")).unwrap_or_default();
        ps.push(format!("{{\"id\":\"{id}\",\"type\":\"{t}\"{var},\"pins\":[{}],\"p\":{}}}", pp.join(","), if p.is_empty() { "{}" } else { p }));
    }
    let json = format!("{{\"bsc\":1,\"name\":\"t\",\"parts\":[{}],\"wires\":[],\"labels\":[{}]}}", ps.join(","), labels.join(","));
    let c = parse(&json).unwrap_or_else(|d| panic!("{d:#?}"));
    validate(&c)
}

fn floating(d: &[Diag]) -> Vec<&Diag> {
    d.iter().filter(|d| d.code == "W_FLOATING_INPUT").collect()
}

fn one(d: &[Diag]) -> &Diag {
    let f = floating(d);
    assert_eq!(f.len(), 1, "{d:#?}");
    assert_eq!(f[0].severity, diag::Severity::Warning);
    f[0]
}

fn none(d: &[Diag]) {
    assert!(floating(d).is_empty(), "{d:#?}");
}

const SUPPLY: (&str, &str, &[&str], &str) = ("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#);

// ------------------------------------------------------------------ logic

#[test]
fn and_gate_with_a_floating_input_warns() {
    // in1 pulled down (a button to VCC with 10 k to ground), in2 on an open button only
    let d = diags(&[
        SUPPLY,
        ("SW1", "sw:push_no", &["vcc", "a"], r#"{"state":0}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1e4}"#),
        ("SW2", "sw:push_no", &["vcc", "b"], r#"{"state":0}"#),
        ("U1", "gate:and2", &["a", "b", "y"], r#"{"vcc":5}"#),
        ("R2", "res", &["y", "0"], r#"{"r":1e3}"#),
    ]);
    let w = one(&d);
    assert_eq!(w.message, "U1 in2 floating.");
    assert_eq!(w.fix, "Add a pull-down or pull-up.");
    assert_eq!(w.parts, vec!["U1".to_string()]);
    assert_eq!(w.at.len(), 1);
}

#[test]
fn and_gate_with_pull_downs_does_not_warn() {
    let d = diags(&[
        SUPPLY,
        ("SW1", "sw:push_no", &["vcc", "a"], r#"{"state":0}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1e4}"#),
        ("SW2", "sw:push_no", &["vcc", "b"], r#"{"state":0}"#),
        ("R3", "res", &["b", "0"], r#"{"r":1e4}"#),
        ("U1", "gate:and2", &["a", "b", "y"], r#"{"vcc":5}"#),
        ("R2", "res", &["y", "0"], r#"{"r":1e3}"#),
    ]);
    none(&d);
}

#[test]
fn an_open_switch_alone_warns_and_a_closed_one_does_not() {
    let open = diags(&[SUPPLY, ("SW1", "sw:spst", &["vcc", "a"], r#"{"state":0}"#), ("U1", "not", &["a", "y"], "{}"), ("R1", "res", &["y", "0"], "{}")]);
    assert_eq!(one(&open).message, "U1 in floating.");
    let closed = diags(&[SUPPLY, ("SW1", "sw:spst", &["vcc", "a"], r#"{"state":1}"#), ("U1", "not", &["a", "y"], "{}"), ("R1", "res", &["y", "0"], "{}")]);
    none(&closed);
    // the core switch by its `closed` parameter
    let off = diags(&[SUPPLY, ("S1", "switch", &["vcc", "a"], r#"{"closed":0}"#), ("U1", "not", &["a", "y"], "{}"), ("R1", "res", &["y", "0"], "{}")]);
    assert_eq!(one(&off).message, "U1 in floating.");
}

#[test]
fn every_input_floating_says_inputs() {
    let d = diags(&[SUPPLY, ("U1", "gate:nand2", &["a", "b", "y"], r#"{"vcc":5}"#), ("R1", "res", &["y", "0"], "{}")]);
    assert_eq!(one(&d).message, "U1 inputs floating.");
    assert_eq!(one(&d).at.len(), 2);
}

#[test]
fn flip_flop_inputs_name_their_pins_and_set_rst_may_stay_open() {
    // J and K open, CLK driven by a gate output, SET and RST open (they read low by design)
    let d = diags(&[
        SUPPLY,
        ("U1", "gate:buf", &["vcc", "clk"], r#"{"vcc":5}"#),
        ("U3", "jkff", &["j", "clk", "k", "s", "r", "q", "qn"], "{}"),
        ("R1", "res", &["q", "0"], "{}"),
        ("R2", "res", &["qn", "0"], "{}"),
    ]);
    assert_eq!(one(&d).message, "U3 J, K floating.");
    let d = diags(&[SUPPLY, ("U2", "dff", &["vcc", "c", "q", "qn"], "{}"), ("R1", "res", &["q", "0"], "{}"), ("R2", "res", &["qn", "0"], "{}")]);
    assert_eq!(one(&d).message, "U2 CLK floating.");
}

#[test]
fn a_push_pull_output_sets_the_input() {
    let d = diags(&[SUPPLY, ("U1", "gate:inv", &["vcc", "m"], r#"{"vcc":5}"#), ("U2", "gate:inv", &["m", "y"], r#"{"vcc":5}"#), ("R1", "res", &["y", "0"], "{}")]);
    none(&d);
}

#[test]
fn an_open_drain_output_alone_warns_and_a_pull_up_fixes_it() {
    let alone = diags(&[
        SUPPLY,
        ("U1", "gate:inv", &["vcc", "m"], r#"{"vcc":5,"od":1}"#),
        ("U2", "gate:inv", &["m", "y"], r#"{"vcc":5}"#),
        ("R1", "res", &["y", "0"], "{}"),
    ]);
    assert_eq!(one(&alone).message, "U2 in floating.");
    let pulled = diags(&[
        SUPPLY,
        ("U1", "gate:inv", &["vcc", "m"], r#"{"vcc":5,"od":1}"#),
        ("RP", "res", &["m", "vcc"], r#"{"r":1e4}"#),
        ("U2", "gate:inv", &["m", "y"], r#"{"vcc":5}"#),
        ("R1", "res", &["y", "0"], "{}"),
    ]);
    none(&pulled);
}

#[test]
fn a_label_nothing_drives_is_floating() {
    let d = diags(&[SUPPLY, ("U1", "gate:inv", &["EN", "y"], r#"{"vcc":5}"#), ("R1", "res", &["y", "0"], "{}")]);
    assert_eq!(one(&d).message, "U1 in floating.");
}

// ------------------------------------------------------------------ transistor gates

#[test]
fn floating_mosfet_gate_warns() {
    let d = diags(&[
        SUPPLY,
        ("R1", "res", &["vcc", "d"], r#"{"r":1000}"#),
        ("M1", "nmos", &["d", "g", "0"], "{}"),
        ("SW1", "sw:push_no", &["vcc", "g"], r#"{"state":0}"#),
    ]);
    let w = one(&d);
    assert_eq!(w.message, "M1 gate is floating.");
    assert_eq!(w.fix, "Add a gate pull-down or drive the gate.");
}

#[test]
fn mosfet_gate_with_pull_down_or_push_pull_drive_does_not_warn() {
    let pulled = diags(&[
        SUPPLY,
        ("R1", "res", &["vcc", "d"], r#"{"r":1000}"#),
        ("M1", "nmos", &["d", "g", "0"], "{}"),
        ("SW1", "sw:push_no", &["vcc", "g"], r#"{"state":0}"#),
        ("R2", "res", &["g", "0"], r#"{"r":1e4}"#),
    ]);
    none(&pulled);
    let driven = diags(&[
        SUPPLY,
        ("R1", "res", &["vcc", "d"], r#"{"r":1000}"#),
        ("M1", "nmos", &["d", "g", "0"], "{}"),
        ("U1", "gate:buf", &["vcc", "g"], r#"{"vcc":5}"#),
    ]);
    none(&driven);
}

#[test]
fn capacitor_coupled_gate_is_left_to_the_floating_net_error() {
    let d = diags(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("C1", "cap", &["in", "g"], r#"{"c":1e-6}"#),
        ("M1", "nmos", &["d", "g", "0"], "{}"),
        ("R1", "res", &["in", "d"], r#"{"r":1000}"#),
        ("C2", "cap", &["g", "0"], r#"{"c":1e-9}"#),
    ]);
    assert!(d.iter().any(|x| x.code == "E_FLOATING_NET"), "{d:#?}");
    none(&d);
}

#[test]
fn igbt_and_jfet_gates() {
    let d = diags(&[SUPPLY, ("R1", "res", &["vcc", "c"], r#"{"r":100}"#), ("Q1", "igbt", &["c", "g", "0"], "{}")]);
    assert_eq!(one(&d).message, "Q1 gate is floating.");
    let d = diags(&[SUPPLY, ("R1", "res", &["vcc", "c"], r#"{"r":100}"#), ("Q1", "igbt", &["c", "g", "0"], "{}"), ("R2", "res", &["g", "0"], r#"{"r":1e4}"#)]);
    none(&d);
    // a self-biased JFET (gate to ground through a resistor) is set; one on an open switch is not
    let d = diags(&[SUPPLY, ("R1", "res", &["vcc", "d"], r#"{"r":1000}"#), ("J1", "njf", &["d", "g", "0"], "{}"), ("RG", "res", &["g", "0"], r#"{"r":1e6}"#)]);
    none(&d);
}

// ------------------------------------------------------------------ amplifiers

#[test]
fn op_amp_input_through_a_capacitor_only_warns() {
    // a follower fed through a coupling capacitor with no bias resistor
    let d = diags(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("C1", "cap", &["in", "p"], r#"{"c":1e-6}"#),
        ("U1", "opamp", &["p", "out", "out"], "{}"),
        ("R1", "res", &["out", "0"], r#"{"r":1e4}"#),
    ]);
    assert_eq!(one(&d).message, "U1 in+ floating.");
    let d = diags(&[
        ("V1", "vsin", &["in", "0"], r#"{"amp":1,"freq":1000}"#),
        ("C1", "cap", &["in", "p"], r#"{"c":1e-6}"#),
        ("RB", "res", &["p", "0"], r#"{"r":1e5}"#),
        ("U1", "opamp", &["p", "out", "out"], "{}"),
        ("R1", "res", &["out", "0"], r#"{"r":1e4}"#),
    ]);
    none(&d);
}

#[test]
fn comparator_input() {
    let d = diags(&[SUPPLY, ("U1", "comparator", &["a", "ref", "out", "vcc", "0"], "{}"), ("R1", "res", &["vcc", "ref"], "{}"), ("R2", "res", &["ref", "0"], "{}"), ("R3", "res", &["out", "0"], "{}")]);
    assert_eq!(one(&d).message, "U1 in+ floating.");
    let d = diags(&[SUPPLY, ("U1", "comparator", &["vcc", "ref", "out", "vcc", "0"], "{}"), ("R1", "res", &["vcc", "ref"], "{}"), ("R2", "res", &["ref", "0"], "{}"), ("R3", "res", &["out", "0"], "{}")]);
    none(&d);
}

#[test]
fn a_linear_hall_output_drives_the_comparator() {
    // the linear output is push-pull: `od` (default 1 for the switch variants) does not apply to it
    let d = diags(&[
        SUPPLY,
        ("U1", "hall:linear", &["vcc", "0", "h"], r#"{"b":35,"sens":14}"#),
        ("U2", "comparator", &["h", "ref", "out", "vcc", "0"], "{}"),
        ("R1", "res", &["vcc", "ref"], "{}"),
        ("R2", "res", &["ref", "0"], "{}"),
        ("R3", "res", &["out", "0"], "{}"),
    ]);
    none(&d);
    // the switch variant is open drain: alone it leaves the input floating
    let d = diags(&[
        SUPPLY,
        ("U1", "hall", &["vcc", "0", "h"], "{}"),
        ("U2", "comparator", &["h", "ref", "out", "vcc", "0"], "{}"),
        ("R1", "res", &["vcc", "ref"], "{}"),
        ("R2", "res", &["ref", "0"], "{}"),
        ("R3", "res", &["out", "0"], "{}"),
    ]);
    assert_eq!(one(&d).message, "U2 in+ floating.");
}

#[test]
fn a_current_source_into_a_capacitor_sets_the_input() {
    // an integrator: a transconductance into a capacitor, read by an amplifier (a charge pump and its loop filter
    // feeding a VCO is the same)
    let d = diags(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":1}"#),
        ("G1", "vccs", &["0", "x", "in", "0"], r#"{"gm":1e-4}"#),
        ("C1", "cap", &["x", "0"], r#"{"c":1e-6,"ic":1}"#),
        ("U1", "opamp", &["x", "out", "out"], "{}"),
        ("R1", "res", &["out", "0"], r#"{"r":1e4}"#),
    ]);
    none(&d);
}

// ------------------------------------------------------------------ enable pins

#[test]
fn load_switch_on_pin() {
    let d = diags(&[SUPPLY, ("U1", "loadsw", &["vcc", "out", "on", "0"], "{}"), ("R1", "res", &["out", "0"], "{}")]);
    assert_eq!(one(&d).message, "U1 ON floating.");
    let d = diags(&[SUPPLY, ("U1", "loadsw", &["vcc", "out", "vcc", "0"], "{}"), ("R1", "res", &["out", "0"], "{}")]);
    none(&d);
}

#[test]
fn an_enable_with_an_internal_pull_may_stay_open() {
    // en5 LDO: EN has 1 MOhm to GND in the model
    let d = diags(&[SUPPLY, ("U1", "ldo:en5", &["vcc", "0", "en", "nc", "out"], "{}"), ("R1", "res", &["out", "0"], "{}")]);
    none(&d);
}

// ------------------------------------------------------------------ MCU and transceivers

const MCU_CODE: &str = r#"pin BTN in\npin LED out\nloop\n  LED = BTN\n  wait 1ms\nend\n"#;

#[test]
fn mcu_input_without_a_pull() {
    let p = format!(r#"{{"vdd":5,"code":"{MCU_CODE}"}}"#);
    let d = diags(&[SUPPLY, ("U1", "mcu", &["vcc", "0", "btn", "led"], &p), ("R1", "res", &["led", "0"], "{}")]);
    assert_eq!(one(&d).message, "U1 BTN floating.");
    let pulled = format!(r#"{{"vdd":5,"code":"{}"}}"#, MCU_CODE.replace("pin BTN in", "pin BTN in pullup"));
    let d = diags(&[SUPPLY, ("U1", "mcu", &["vcc", "0", "btn", "led"], &pulled), ("R1", "res", &["led", "0"], "{}")]);
    none(&d);
}

#[test]
fn rs485_driver_input() {
    let d = diags(&[
        SUPPLY,
        ("U1", "rs485", &["ro", "0", "vcc", "di", "0", "a", "b", "vcc"], "{}"),
        ("RT", "res", &["a", "b"], r#"{"r":120}"#),
        ("R1", "res", &["ro", "0"], r#"{"r":1e4}"#),
    ]);
    assert_eq!(one(&d).message, "U1 DI floating.");
    let d = diags(&[
        SUPPLY,
        ("U1", "rs485", &["ro", "0", "vcc", "vcc", "0", "a", "b", "vcc"], "{}"),
        ("RT", "res", &["a", "b"], r#"{"r":120}"#),
        ("R1", "res", &["ro", "0"], r#"{"r":1e4}"#),
    ]);
    none(&d);
}
