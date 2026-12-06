//! `bspice test` (tracker P3, gate V35): a failing design check must fail the user's CI job.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;

fn circuit(measurements: Value) -> String {
    json!({"bsc":1,"name":"divider","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
        {"id":"R2","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000}},
        {"id":"G","type":"gnd","pins":[[0,10]]}],
      "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[],"measurements":measurements})
    .to_string()
}

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bspice-design-checks-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn run(args: &[&str]) -> (i32, String) {
    let o = Command::new(env!("CARGO_BIN_EXE_bspice")).env("BSPICE_PORT", "1").args(args).stdin(std::process::Stdio::null()).output().unwrap();
    (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).to_string())
}

#[test]
fn failing_design_checks_fail_the_job_with_value_and_limit_in_junit() {
    let d = dir("fail");
    std::fs::write(d.join("div.bsc"), circuit(json!([
        {"name": "Vout in range", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1},
        {"name": "Vout too high", "kind": "final", "signal": "V(OUT)", "min": 6, "max": 7}]))).unwrap();
    let xml = d.join("out.xml");
    let (code, out) = run(&["test", d.to_str().unwrap(), "--junit", xml.to_str().unwrap()]);
    assert_eq!(code, 1, "{out}");
    let x = std::fs::read_to_string(&xml).unwrap();
    assert!(x.contains("tests=\"2\" failures=\"1\" errors=\"0\""), "{x}");
    assert_eq!(x.matches("<failure").count(), 1, "{x}");
    assert!(x.contains("Vout too high = 5") && x.contains("min 6") && x.contains("max 7"), "{x}");
    assert!(x.contains("<testcase classname=") && x.contains("name=\"Vout in range\"/>"), "{x}");
}

#[test]
fn all_checks_passing_exits_zero() {
    let d = dir("pass");
    let f = d.join("ok.bsc");
    std::fs::write(&f, circuit(json!([{"name": "Vout", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1}]))).unwrap();
    let xml = d.join("ok.xml");
    let (code, out) = run(&["test", f.to_str().unwrap(), "--junit", xml.to_str().unwrap()]);
    assert_eq!(code, 0, "{out}");
    assert!(std::fs::read_to_string(&xml).unwrap().contains("failures=\"0\" errors=\"0\""));
}

#[test]
fn an_unsimulatable_circuit_is_an_error_testcase_and_fails_the_job() {
    let d = dir("err");
    std::fs::write(d.join("empty.bsc"), json!({"bsc":1,"name":"empty","parts":[],"wires":[],"labels":[],"probes":[],
        "measurements":[{"name":"x","kind":"final","signal":"V(OUT)","max":1}]}).to_string()).unwrap();
    let xml = d.join("e.xml");
    let (code, out) = run(&["test", d.to_str().unwrap(), "--junit", xml.to_str().unwrap()]);
    assert_eq!(code, 1, "{out}");
    let x = std::fs::read_to_string(&xml).unwrap();
    assert!(x.contains("errors=\"1\"") && x.contains("<error message="), "{x}");
}
