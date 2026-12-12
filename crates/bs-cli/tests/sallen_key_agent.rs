//! One circuit through the agent tools (MCP and `bspice app`, headless): the Sallen-Key 1 kHz low-pass example.
//! The summary's -3 dB point is the `bw3db` measurement's, `allPass` is never true on values that are all missing,
//! `at` reads an AC sweep, the op-amp's noise names its part, and the drawing has its supplies where the symbol shows.
use bs_cli::mcp::Headless;
use serde_json::{json, Value};

fn example() -> Value {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/filters/sallen-key-low-pass.bsc");
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn open() -> Headless {
    Headless { doc: Some(example()), ..Default::default() }
}

fn call(h: &mut Headless, tool: &str, args: Value) -> Value {
    h.call(tool, &args).unwrap_or_else(|e| panic!("{tool}: {}", e.message))
}

const AC: fn() -> Value = || json!({"analysis": "ac", "source": "V1", "fStart": 10, "fStop": 1e6, "ptsPerDec": 20});

#[test]
fn the_summary_3db_point_is_the_bw3db_measurement() {
    let mut h = open();
    let s = call(&mut h, "simulate", AC());
    let f3 = s["measurements"]["V(VOUT)"]["f3dB"].as_f64().unwrap_or_else(|| panic!("{s}"));
    let m = call(&mut h, "measure", json!({"measurements": [{"name": "bw", "kind": "bw3db", "signal": "V(VOUT)"}]}));
    let bw = m["results"][0]["value"].as_f64().unwrap_or_else(|| panic!("{m}"));
    assert!((f3 / bw - 1.0).abs() < 1e-9, "summary f3dB {f3} Hz, measure bw3db {bw} Hz");
}

#[test]
fn all_pass_is_never_true_on_missing_values() {
    let mut h = open();
    call(&mut h, "simulate", AC());
    let m = call(&mut h, "measure", json!({"measurements": [{"name": "a", "kind": "bw3db", "signal": "V(NOPE)"}, {"name": "b", "kind": "ugf", "signal": "V(NOPE2)"}]}));
    assert!(m["results"].as_array().unwrap().iter().all(|r| r["value"].is_null()), "{m}");
    assert_ne!(m["allPass"], json!(true), "nothing was measured: {m}");
    // a value without limits next to a missing one: not a pass either
    let m = call(&mut h, "measure", json!({"measurements": [{"name": "a", "kind": "bw3db", "signal": "V(VOUT)"}, {"name": "b", "kind": "ugf", "signal": "V(NOPE)"}]}));
    assert_ne!(m["allPass"], json!(true), "{m}");
}

#[test]
fn at_reads_the_gain_and_phase_of_an_ac_sweep() {
    let mut h = open();
    call(&mut h, "simulate", AC());
    let m = call(&mut h, "measure", json!({"measurements": [
        {"name": "at", "kind": "at", "signal": "V(VOUT)", "at": 1000},
        {"name": "g", "kind": "gain", "signal": "V(VOUT)", "at": 1000},
        {"name": "p", "kind": "phase", "signal": "V(VOUT)", "at": 1000}
    ]}));
    let r = &m["results"];
    assert!(r[0]["value"].is_number(), "at on AC: {m}");
    assert_eq!(r[0]["value"], r[1]["value"], "{m}");
    assert_eq!(r[0]["unit"], "dB", "{m}");
    assert_eq!(r[0]["phase"], r[2]["value"], "{m}");
}

#[test]
fn the_op_amps_noise_names_its_part() {
    let mut h = open();
    let s = call(&mut h, "simulate", json!({"analysis": "noise", "output": "VOUT", "source": "V1", "fStart": 10, "fStop": 1e5, "ptsPerDec": 10}));
    let u1 = s["contributors"].as_array().unwrap().iter().find(|c| c["part"] == "U1").unwrap_or_else(|| panic!("{s}"));
    let names: Vec<&str> = u1["sources"].as_array().unwrap().iter().filter_map(|g| g["name"].as_str()).collect();
    assert!(!names.contains(&"pole"), "a bare pole reads as a part of its own: {names:?}");
    assert!(names.iter().any(|n| n.contains("internal")), "{names:?}");
}

#[test]
fn the_op_amps_supplies_are_drawn_as_the_symbol_shows() {
    let d = example();
    let u1 = d["parts"].as_array().unwrap().iter().find(|p| p["id"] == "U1").unwrap();
    let y = |k: usize| u1["pins"][k][1].as_i64().unwrap();
    // pins: in+, in-, out, v+, v-; screen y grows downward
    assert!(y(3) < y(4), "V+ is drawn below V-: {u1}");
    let mut h = open();
    let s = call(&mut h, "simulate", json!({"analysis": "op"}));
    let v = &s["nodeVoltages"];
    assert!((v["V(VCC)"].as_f64().unwrap() - 12.0).abs() < 1e-9 && (v["V(VEE)"].as_f64().unwrap() + 12.0).abs() < 1e-9, "{s}");
    assert!(v["V(VOUT)"].as_f64().unwrap().abs() < 1e-3, "{s}");
    let a = call(&mut h, "simulate", AC());
    let m = &a["measurements"]["V(VOUT)"];
    assert!((m["f3dB"].as_f64().unwrap() / 995.74 - 1.0).abs() < 2e-3 && m["lowDb"].as_f64().unwrap().abs() < 0.01, "{a}");
}
