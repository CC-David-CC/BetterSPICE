//! The MCU debugger (breakpoints, step, variables) in the live engine, and its cost when no breakpoint is set.
use bs_engine::*;
use serde_json::{json, Value};

fn example(path: &str) -> Option<Circuit> {
    let p = format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path);
    let txt = std::fs::read_to_string(&p).ok()?;
    Some(load(&txt).unwrap_or_else(|d| panic!("{path}: {d:#?}")))
}

/// Live step cost of MCU examples (run with `--ignored --nocapture`, release): best of 5 runs.
#[test]
#[ignore]
fn bench_live_mcu() {
    for (path, sim_s) in [("digital-control/mcu-uart-two-mcus.bsc", 0.3), ("digital-control/mcu-pot-pwm-fan.bsc", 0.02), ("digital-control/mcu-blink.bsc", 20.0)] {
        let Some(c) = example(path) else { continue };
        let mut best = f64::INFINITY;
        let mut steps = 0;
        for _ in 0..5 {
            let mut l = Live::new(&c).unwrap();
            let t0 = std::time::Instant::now();
            let mut n = 0u64;
            while l.frame().t < sim_s {
                let r = l.advance(sim_s, 1e9);
                assert!(!r.stopped, "{path}: {:#?}", r.diags);
                n += r.steps as u64;
            }
            let ms = t0.elapsed().as_secs_f64() * 1e3;
            if ms < best {
                best = ms;
                steps = n;
            }
        }
        println!("BENCH {path}: {steps} steps, {best:.1} ms, {:.3} us/step", best * 1e3 / steps as f64);
    }
}

/// The blink example with another program on U1 (the generic MCU: its pins follow the program, here VDD, GND, LED).
fn blink_with(code: &str) -> Circuit {
    let p = format!("{}/../../examples/digital-control/mcu-blink.bsc", env!("CARGO_MANIFEST_DIR"));
    let mut d: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    for part in d["parts"].as_array_mut().unwrap() {
        if part["id"] == "U1" {
            part["p"]["code"] = json!(code);
        }
    }
    load(&d.to_string()).unwrap_or_else(|e| panic!("{e:#?}"))
}

fn var(st: &Value, name: &str) -> f64 {
    st["vars"].as_array().unwrap().iter().find(|v| v[0] == name).unwrap_or_else(|| panic!("no variable {name}: {st}"))[1].as_f64().unwrap()
}

fn pin<'a>(st: &'a Value, name: &str) -> &'a Value {
    st["pins"].as_array().unwrap().iter().find(|v| v["name"] == name).unwrap_or_else(|| panic!("no pin {name}: {st}"))
}

/// Advance until the debugger halts (or `max` seconds of circuit time pass); the halted part id.
fn run_to_halt(l: &mut Live, max: f64) -> Option<String> {
    let t_end = l.frame().t + max;
    while l.frame().t < t_end - 1e-12 {
        let r = l.advance(t_end - l.frame().t, 1e9);
        assert!(!r.stopped, "{:#?}", r.diags);
        if let Some(id) = l.debug_halted() {
            return Some(id.to_string());
        }
    }
    None
}

const BLINK: &str = "pin LED out\nn = 0\nloop\n  n = n + 1\n  LED toggle\n  wait 10ms\nend\n";

/// A breakpoint stops the program before its line runs, the live view stops advancing there, and the variables are
/// read at that point; Continue runs to the next pass 10 ms later.
#[test]
fn pauses_at_a_breakpoint_and_reads_variables() {
    let mut l = Live::new(&blink_with(BLINK)).unwrap();
    let st = l.debug("U1", &json!({"op": "bp", "lines": [5]})).unwrap();
    assert_eq!(st["armed"], true);
    assert_eq!(st["halted"], false);
    assert_eq!(st["lines"], json!([2, 4, 5, 6]), "the lines that hold statements");
    assert_eq!(run_to_halt(&mut l, 0.1).as_deref(), Some("U1"));
    let st = l.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(st["halted"], true);
    assert_eq!(st["line"], 5);
    assert_eq!(st["thread"], "main");
    assert_eq!(st["why"], "breakpoint");
    assert_eq!(var(&st, "n"), 1.0, "line 4 ran, line 5 did not");
    assert_eq!(pin(&st, "LED")["value"], 0.0, "the LED is not toggled yet");
    let t1 = st["t"].as_f64().unwrap();
    assert!(t1 < 1e-3, "the first pass is at the start: {t1}");
    assert!((l.frame().t - t1).abs() < 1e-12, "the live view stopped at the stop: {} vs {t1}", l.frame().t);
    let st = l.debug("U1", &json!({"op": "cont"})).unwrap();
    assert_eq!(st["halted"], false);
    assert_eq!(pin(&st, "LED")["value"], 1.0, "Continue ran the rest of the instant: the LED toggled");
    assert_eq!(run_to_halt(&mut l, 0.1).as_deref(), Some("U1"));
    let st = l.debug("U1", &json!({"op": "state"})).unwrap();
    let t2 = st["t"].as_f64().unwrap();
    assert!(((t2 - t1) - 10e-3).abs() < 1e-6, "the next pass is 10 ms later: {}", t2 - t1);
    assert_eq!(var(&st, "n"), 2.0);
    assert!((l.frame().t - t2).abs() < 1e-12, "the live view stopped at the stop: {} vs {t2}", l.frame().t);
}

/// Step runs to the next statement: within the same instant at once, across a wait by advancing the circuit.
#[test]
fn steps_statement_by_statement() {
    let mut l = Live::new(&blink_with(BLINK)).unwrap();
    l.debug("U1", &json!({"op": "bp", "lines": [4]})).unwrap();
    assert!(run_to_halt(&mut l, 0.1).is_some());
    let t0 = l.debug("U1", &json!({"op": "state"})).unwrap()["t"].as_f64().unwrap();
    // no breakpoints from here: only the steps stop it
    l.debug("U1", &json!({"op": "bp", "lines": []})).unwrap();
    let st = l.debug("U1", &json!({"op": "step"})).unwrap();
    assert_eq!((st["halted"].clone(), st["line"].clone()), (json!(true), json!(5)), "{st}");
    assert_eq!(st["why"], "step");
    assert_eq!(var(&st, "n"), 1.0);
    let st = l.debug("U1", &json!({"op": "step"})).unwrap();
    assert_eq!(st["line"], 6, "{st}");
    assert_eq!(pin(&st, "LED")["value"], 1.0);
    // the wait: the program sleeps, the step completes only once the circuit reached the next pass
    let st = l.debug("U1", &json!({"op": "step"})).unwrap();
    assert_eq!(st["halted"], false);
    assert_eq!(st["armed"], true, "the step is still to be done");
    assert_eq!(run_to_halt(&mut l, 0.1).as_deref(), Some("U1"));
    let st = l.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(st["line"], 4, "after the wait and the loop end, line 4 again: {st}");
    assert!(((st["t"].as_f64().unwrap() - t0) - 10e-3).abs() < 1e-6);
    // Continue with no breakpoint and no step: the debugger is off and the program runs on
    let st = l.debug("U1", &json!({"op": "cont"})).unwrap();
    assert_eq!(st["armed"], false);
    assert_eq!(run_to_halt(&mut l, 0.05), None);
}

/// Pause stops at the next statement of the running program.
#[test]
fn pause_at_the_next_statement() {
    let mut l = Live::new(&blink_with(BLINK)).unwrap();
    l.advance(25e-3, 1e9);
    let st = l.debug("U1", &json!({"op": "pause"})).unwrap();
    assert_eq!(st["halted"], false);
    assert_eq!(run_to_halt(&mut l, 0.1).as_deref(), Some("U1"));
    let st = l.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(st["line"], 4, "the program wakes from its wait at 30 ms: {st}");
    assert!((st["t"].as_f64().unwrap() - 30e-3).abs() < 1e-4, "{st}");
    assert_eq!(st["why"], "pause");
    assert_eq!(var(&st, "n"), 3.0);
}

/// Debugging does not change what the circuit does: the LED pin after many stops is the same as without the debugger.
#[test]
fn stopping_does_not_change_the_waveform() {
    let c = blink_with(BLINK);
    let mut a = Live::new(&c).unwrap();
    let mut b = Live::new(&c).unwrap();
    b.debug("U1", &json!({"op": "bp", "lines": [5, 6]})).unwrap();
    let mut stops = 0;
    while b.frame().t < 0.055 {
        let left = 0.055 - b.frame().t;
        if run_to_halt(&mut b, left).is_some() {
            stops += 1;
            // Continue at line 5 stops at line 6 in the same instant
            while b.debug("U1", &json!({"op": "cont"})).unwrap()["halted"] == true {
                stops += 1;
            }
        }
    }
    assert_eq!(stops, 12, "two stops in each of the 6 passes");
    a.advance(b.frame().t - a.frame().t, 1e9);
    let sa = a.debug("U1", &json!({"op": "state"})).unwrap();
    let sb = b.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(sa["armed"], false, "reading the state does not arm the debugger");
    assert_eq!(var(&sa, "n"), var(&sb, "n"));
    let (va, vb) = (pin(&sa, "LED")["volts"].as_f64().unwrap(), pin(&sb, "LED")["volts"].as_f64().unwrap());
    assert!((va - vb).abs() < 1e-3, "LED pin {va} V without, {vb} V with the stops");
}

/// Arduino-style code: breakpoints and stops use the lines as written.
#[test]
fn arduino_code_uses_its_own_lines() {
    let code = "int n = 0;\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {\n  n = n + 1;\n  digitalWrite(LED, HIGH);\n  delay(10);\n}\n";
    let mut l = Live::new(&blink_with(code)).unwrap();
    l.debug("U1", &json!({"op": "bp", "lines": [7]})).unwrap();
    assert!(run_to_halt(&mut l, 0.1).is_some());
    let st = l.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(st["line"], 7, "{st}");
    assert_eq!(var(&st, "n"), 1.0);
    let st = l.debug("U1", &json!({"op": "step"})).unwrap();
    assert_eq!(st["line"], 8, "{st}");
}

/// Two MCUs, each with its own breakpoints: the receiver stops in its `when U gets` block, the sender does not.
#[test]
fn two_mcus_each_their_own_breakpoints() {
    let Some(c) = example("digital-control/mcu-uart-two-mcus.bsc") else { return };
    let mut l = Live::new(&c).unwrap();
    // U2 line 8: LED = U.byte / 255, the first line of its `when U gets` block
    let st = l.debug("U2", &json!({"op": "bp", "lines": [8]})).unwrap();
    assert_eq!(st["armed"], true);
    assert_eq!(l.debug("U1", &json!({"op": "state"})).unwrap()["armed"], false);
    assert_eq!(run_to_halt(&mut l, 0.05).as_deref(), Some("U2"));
    let s2 = l.debug("U2", &json!({"op": "state"})).unwrap();
    assert_eq!(s2["thread"], "when U gets");
    assert_eq!(s2["line"], 8);
    let byte = s2["buses"][0]["bytes"][0].as_f64().unwrap();
    assert!((126.0..=128.0).contains(&byte), "the pot in the middle sends about 127: {s2}");
    let s1 = l.debug("U1", &json!({"op": "state"})).unwrap();
    assert_eq!(s1["halted"], false);
    l.debug("U2", &json!({"op": "cont"})).unwrap();
    // the next byte comes 20 ms later
    let t1 = s2["t"].as_f64().unwrap();
    assert_eq!(run_to_halt(&mut l, 0.05).as_deref(), Some("U2"));
    let t2 = l.debug("U2", &json!({"op": "state"})).unwrap()["t"].as_f64().unwrap();
    assert!((t2 - t1 - 20e-3).abs() < 2e-3, "{}", t2 - t1);
    // a breakpoint on U1 too: the next stop is U1 sending, then U2 receiving
    l.debug("U2", &json!({"op": "cont"})).unwrap();
    l.debug("U1", &json!({"op": "bp", "lines": [6]})).unwrap();
    assert_eq!(run_to_halt(&mut l, 0.05).as_deref(), Some("U1"));
    l.debug("U1", &json!({"op": "cont"})).unwrap();
    assert_eq!(run_to_halt(&mut l, 0.05).as_deref(), Some("U2"));
}

/// A part without a program says so.
#[test]
fn debug_needs_an_mcu() {
    let mut l = Live::new(&blink_with(BLINK)).unwrap();
    assert!(l.debug("R1", &json!({"op": "state"})).is_err());
    assert!(l.debug("NOPE", &json!({"op": "state"})).is_err());
}

/// A saved circuit keeps its breakpoints on the part (`"breakpoints": [5]`, next to `p.code`): the engine loads it as
/// before, and the program runs without stopping until the live view sets them (the UI does on load).
#[test]
fn breakpoints_in_the_file_load() {
    let p = format!("{}/../../examples/digital-control/mcu-blink.bsc", env!("CARGO_MANIFEST_DIR"));
    let mut d: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    for part in d["parts"].as_array_mut().unwrap() {
        if part["id"] == "U1" {
            part["breakpoints"] = json!([5, 6]);
        }
    }
    let c = load(&d.to_string()).unwrap_or_else(|e| panic!("{e:#?}"));
    let mut l = Live::new(&c).unwrap();
    assert_eq!(run_to_halt(&mut l, 0.6), None);
}
