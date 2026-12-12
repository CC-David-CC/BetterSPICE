//! The `simulate` summary an agent reads (MCP and `bspice app`, headless): AC phase, -3 dB and peak, a 0 V AC signal
//! named as such, a transient's settled block, a note when the stop is shorter than the circuit's own, the op's
//! currents, and unlabelled nets named by their pins.
use bs_cli::mcp::Headless;
use serde_json::{json, Value};

/// V1 -> R1 1k -> OUT (no label) -> C1 159.15n to ground: a 1 kHz low-pass. V2 is a 5 V DC supply on R3, with no AC.
fn rc(source: Value) -> Value {
    json!({
        "bsc": 1, "name": "rc",
        "parts": [
            source,
            {"id": "R1", "type": "res", "pins": [[0, 0], [8, 0]], "p": {"r": 1000}},
            {"id": "C1", "type": "cap", "pins": [[8, 0], [8, 4]], "p": {"c": 159.155e-9}},
            {"id": "G1", "type": "gnd", "pins": [[0, 4]]},
            {"id": "V2", "type": "vdc", "pins": [[20, 0], [20, 4]], "p": {"v": 5}},
            {"id": "R3", "type": "res", "pins": [[20, 0], [24, 0]], "p": {"r": 1000}},
            {"id": "R4", "type": "res", "pins": [[24, 0], [24, 4]], "p": {"r": 1000}}
        ],
        "wires": [[0, 4, 8, 4], [8, 4, 20, 4], [20, 4, 24, 4]],
        "labels": [{"name": "DC5", "at": [20, 0]}, {"name": "HALF", "at": [24, 0]}],
        "sim": {"simulate": {"stop": 0.01}}
    })
}

fn run(doc: Value, args: Value) -> Value {
    let mut h = Headless { doc: Some(doc), ..Default::default() };
    h.call("simulate", &args).unwrap_or_else(|e| panic!("{}", e.message))
}

fn out_name(s: &Value) -> String {
    let names = s["netNames"].as_object().unwrap_or_else(|| panic!("no netNames: {s}"));
    assert_eq!(names.get("N@0,0"), Some(&json!("V1.+/R1.1")), "{s}");
    let (net, pins) = names.iter().find(|(_, p)| p.as_str().is_some_and(|p| p.contains("C1."))).unwrap_or_else(|| panic!("{s}"));
    assert!(net.starts_with("N@"), "{net}");
    let pins = pins.as_str().unwrap();
    assert!(pins.contains("R1.2") && pins.contains("C1.1"), "{pins}");
    format!("V({net})")
}

#[test]
fn an_ac_summary_has_phase_the_3db_point_and_the_peak() {
    let s = run(rc(json!({"id": "V1", "type": "vsin", "pins": [[0, 0], [0, 4]], "p": {"amp": 1, "freq": 1000}})), json!({"analysis": "ac", "fStart": "10", "fStop": "1meg", "ptsPerDec": 50}));
    let out = out_name(&s);
    let m = &s["measurements"][&out];
    let f3 = m["f3dB"].as_f64().unwrap_or_else(|| panic!("no f3dB: {m}"));
    assert!((f3 - 1000.0).abs() < 20.0, "f3dB {f3}");
    assert!((m["phaseAtF3dB"].as_f64().unwrap() + 45.0).abs() < 2.0, "{m}");
    assert!(m["lowDb"].as_f64().unwrap().abs() < 0.01, "{m}");
    assert!(m["peakDb"].as_f64().unwrap().abs() < 0.01 && m["fPeak"].as_f64().unwrap() < 20.0, "{m}");
    assert!(m["phaseFirst"].as_f64().unwrap().abs() < 2.0 && (m["phaseLast"].as_f64().unwrap() + 90.0).abs() < 2.0, "{m}");
    // a node with DC only: no -300 dB floor as a number
    assert_eq!(s["measurements"]["V(DC5)"], json!("0 V, no AC"), "{s}");
    assert_eq!(s["measurements"]["V(HALF)"], json!("0 V, no AC"), "{s}");
}

#[test]
fn a_transient_summary_has_a_settled_block_and_names_the_circuits_own_stop() {
    let step = json!({"id": "V1", "type": "vpwl", "pins": [[0, 0], [0, 4]], "p": {"points": [[0, 0], [1e-6, 1], [1, 1]], "r": 0}});
    let s = run(rc(step.clone()), json!({"analysis": "tran", "stop": "5m", "maxStep": "10u"}));
    let out = out_name(&s);
    let m = &s["measurements"][&out];
    let b = &m["settled"];
    assert!((b["from"].as_f64().unwrap() - 4.5e-3).abs() < 1e-6, "{b}");
    assert!((b["mean"].as_f64().unwrap() - 1.0).abs() < 1e-3 && b["pp"].as_f64().unwrap() < 1e-3, "{b}");
    assert!(b["min"].is_number() && b["max"].is_number(), "{b}");
    assert!(m["min"].as_f64().unwrap() < 0.1, "the whole-run values stay: {m}");
    assert_eq!(s["note"], json!("The circuit's own stop time is 10 ms."), "{s}");
    // the caller's window
    let s = run(rc(step.clone()), json!({"analysis": "tran", "stop": "5m", "maxStep": "10u", "settle": "0"}));
    let b = &s["measurements"][&out]["settled"];
    assert_eq!(b["from"], json!(0.0), "{b}");
    assert!(b["pp"].as_f64().unwrap() > 0.9, "{b}");
    // the circuit's own stop: no note
    let s = run(rc(step), json!({"analysis": "tran", "maxStep": "10u"}));
    assert!(s.get("note").is_none(), "{s}");
}

#[test]
fn an_op_summary_has_every_two_pin_current() {
    let s = run(rc(json!({"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 1}})), json!({"analysis": "op"}));
    let c = s["currents"].as_object().unwrap_or_else(|| panic!("no currents: {s}"));
    let i = |k: &str| c.get(k).and_then(|v| v.as_f64()).unwrap_or_else(|| panic!("no {k}: {s}"));
    assert!((i("I(R3)").abs() - 2.5e-3).abs() < 1e-9, "{s}");
    assert!((i("I(V2)").abs() - 2.5e-3).abs() < 1e-9, "{s}");
    assert!(i("I(R1)").abs() < 1e-9 && i("I(C1)").abs() < 1e-9, "{s}");
    assert!(c.contains_key("I(V1)") && c.contains_key("I(R4)"), "{s}");
    assert!(!c.keys().any(|k| k.starts_with("I(G1")), "{s}");
    // the unlabelled net, by its pins, and still under its own name
    let out = out_name(&s);
    assert!(s["nodeVoltages"][&out].is_number(), "{s}");
}
