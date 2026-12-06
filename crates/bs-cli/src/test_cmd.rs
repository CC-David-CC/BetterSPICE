//! `bspice test`: run the named measurements saved in .bsc files and report them as JUnit XML for CI.
//!
//! Each circuit is simulated once (the analysis its measurements need), then its saved measurements are evaluated the
//! way the app's PASS / FAIL column does (`measure` in the headless hub, tol_cmd::evaluate). A measurement with a
//! limit that is out of range is a failure; a circuit that does not simulate is one error testcase.
use crate::mcp::Headless;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// One testcase: a measurement of a circuit, or the `simulate` step that failed.
pub struct Case {
    pub name: String,
    pub outcome: Outcome,
}

pub enum Outcome {
    Pass,
    /// Out of limits (or not measurable with a limit set): the one-line message.
    Fail(String),
    /// The circuit did not simulate (or could not be read).
    Error(String),
}

pub struct Suite {
    pub file: String,
    pub cases: Vec<Case>,
}

const AC_KINDS: &[&str] = &["gain", "phase", "bw3db", "ugf", "phase_margin", "gain_margin"];

/// `.bsc` files of a folder (sorted, sub-folders included) or the one file given.
pub fn collect(p: &Path) -> Vec<PathBuf> {
    fn walk(p: &Path, out: &mut Vec<PathBuf>) {
        if p.is_dir() {
            let mut v: Vec<PathBuf> = std::fs::read_dir(p).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
            v.sort();
            for e in v {
                walk(&e, out);
            }
        } else if p.extension().is_some_and(|x| x == "bsc") {
            out.push(p.to_path_buf());
        }
    }
    let mut out = vec![];
    if p.is_file() {
        out.push(p.to_path_buf());
    } else {
        walk(p, &mut out);
    }
    out
}

/// The analysis the circuit's measurements need: `forced` when given, else AC for AC kinds, a transient when the
/// circuit has Simulate settings or a time measurement, else the operating point.
fn plan(doc: &Value, defs: &[Value], forced: Option<&str>) -> (String, Value) {
    let kinds: Vec<&str> = defs.iter().filter_map(|d| d["kind"].as_str()).collect();
    let saved = doc["sim"]["simulate"].clone();
    let analysis = match forced {
        Some(a) => a.to_string(),
        None if kinds.iter().any(|k| AC_KINDS.contains(k)) => "ac".into(),
        None if saved.get("stop").is_some() => "tran".into(),
        None if kinds.iter().any(|k| !matches!(*k, "min" | "max" | "final" | "value" | "mean" | "rms" | "pp")) => "tran".into(),
        None => "op".into(),
    };
    let params = if analysis == "tran" && saved.is_object() { saved } else { json!({}) };
    (analysis, params)
}

fn num(v: &Value) -> String {
    match v.as_f64() {
        Some(x) => bs_engine::diag::eng(x, ""),
        None => "no value".into(),
    }
}

fn limit_text(r: &Value) -> String {
    let u = r["unit"].as_str().unwrap_or("");
    let mut parts = vec![];
    if let Some(m) = r["min"].as_f64() {
        parts.push(format!("min {}{u}", bs_engine::diag::eng(m, "")));
    }
    if let Some(m) = r["max"].as_f64() {
        parts.push(format!("max {}{u}", bs_engine::diag::eng(m, "")));
    }
    parts.join(", ")
}

/// Simulate one circuit file and judge its saved measurements. `None`: the file has no measurements (not a test).
pub fn run_file(path: &Path, forced: Option<&str>) -> Option<Suite> {
    let file = path.to_string_lossy().replace('\\', "/");
    let err = |m: String| Some(Suite { file: file.clone(), cases: vec![Case { name: "simulate".into(), outcome: Outcome::Error(m) }] });
    let text = match crate::fsx::read_text(path) {
        Ok(t) => t,
        Err(e) => return err(e),
    };
    let doc: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => return err(format!("not valid JSON: {e}")),
    };
    let defs = doc["measurements"].as_array().cloned().unwrap_or_default();
    if defs.is_empty() {
        return None;
    }
    let (analysis, mut params) = plan(&doc, &defs, forced);
    let mut h = Headless::default();
    if let Err(e) = h.call("open_circuit", &json!({"path": file, "purpose": "scratch"})) {
        return err(e.message);
    }
    params["analysis"] = json!(analysis);
    if let Err(e) = h.call("simulate", &params) {
        return err(format!("{analysis} did not run: {}", e.message));
    }
    let m = match h.call("measure", &json!({})) {
        Ok(m) => m,
        Err(e) => return err(format!("measurements failed: {}", e.message)),
    };
    let cases = m["results"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|r| {
            let name = r["name"].as_str().unwrap_or("?").to_string();
            let u = r["unit"].as_str().unwrap_or("");
            let outcome = match r["pass"].as_bool() {
                Some(false) => {
                    let shown = if r["value"].is_null() { format!("not measurable ({})", r["note"].as_str().unwrap_or("no value")) } else { format!("{}{u}", num(&r["value"])) };
                    Outcome::Fail(format!("{name} = {shown}, limit {}", limit_text(r)))
                }
                _ => Outcome::Pass,
            };
            Case { name, outcome }
        })
        .collect();
    Some(Suite { file, cases })
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

pub fn counts(suites: &[Suite]) -> (usize, usize, usize) {
    let all = suites.iter().flat_map(|s| s.cases.iter());
    let (mut n, mut f, mut e) = (0, 0, 0);
    for c in all {
        n += 1;
        match c.outcome {
            Outcome::Fail(_) => f += 1,
            Outcome::Error(_) => e += 1,
            Outcome::Pass => {}
        }
    }
    (n, f, e)
}

/// JUnit XML: one testsuite per circuit, one testcase per measurement.
pub fn junit(suites: &[Suite]) -> String {
    let (n, f, e) = counts(suites);
    let mut x = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<testsuites name=\"bspice test\" tests=\"{n}\" failures=\"{f}\" errors=\"{e}\">\n");
    for s in suites {
        let (sn, sf, se) = counts(std::slice::from_ref(s));
        x += &format!("  <testsuite name=\"{}\" tests=\"{sn}\" failures=\"{sf}\" errors=\"{se}\">\n", esc(&s.file));
        for c in &s.cases {
            let head = format!("    <testcase classname=\"{}\" name=\"{}\"", esc(&s.file), esc(&c.name));
            match &c.outcome {
                Outcome::Pass => x += &format!("{head}/>\n"),
                Outcome::Fail(m) => x += &format!("{head}>\n      <failure message=\"{}\" type=\"limit\">{}</failure>\n    </testcase>\n", esc(m), esc(m)),
                Outcome::Error(m) => x += &format!("{head}>\n      <error message=\"{}\" type=\"simulate\">{}</error>\n    </testcase>\n", esc(m), esc(m)),
            }
        }
        x += "  </testsuite>\n";
    }
    x + "</testsuites>\n"
}

/// The text summary printed to the terminal.
pub fn text(suites: &[Suite]) -> String {
    let mut t = String::new();
    for s in suites {
        t += &format!("{}\n", s.file);
        for c in &s.cases {
            match &c.outcome {
                Outcome::Pass => t += &format!("  PASS  {}\n", c.name),
                Outcome::Fail(m) => t += &format!("  FAIL  {m}\n"),
                Outcome::Error(m) => t += &format!("  ERROR {m}\n"),
            }
        }
    }
    let (n, f, e) = counts(suites);
    t += &format!("\n{} circuit(s), {n} check(s): {} pass, {f} fail, {e} error\n", suites.len(), n - f - e);
    t
}

#[cfg(test)]
mod tests {
    use super::*;

    fn divider(extra: Value) -> Value {
        json!({"bsc":1,"name":"div","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
            {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
            {"id":"R2","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000}},
            {"id":"G","type":"gnd","pins":[[0,10]]}],
          "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[],"measurements":extra})
    }

    fn run(doc: &Value, name: &str) -> Suite {
        let dir = std::env::temp_dir().join(format!("bspice-test-cmd-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, doc.to_string()).unwrap();
        run_file(&p, None).unwrap()
    }

    #[test]
    fn a_failing_limit_is_a_failure_with_value_and_limit() {
        let s = run(&divider(json!([
            {"name": "Vout ok", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1},
            {"name": "Vout high", "kind": "final", "signal": "V(OUT)", "min": 6, "max": 7}])), "a.bsc");
        let x = junit(&[s]);
        assert!(x.contains("tests=\"2\" failures=\"1\" errors=\"0\""), "{x}");
        assert!(x.contains("name=\"Vout high\">") && x.contains("<failure message=\"Vout high = 5"), "{x}");
        assert!(x.contains("min 6") && x.contains("max 7"), "{x}");
    }

    #[test]
    fn an_unsimulatable_circuit_is_an_error_case() {
        let s = run(&json!({"bsc":1,"name":"empty","parts":[],"wires":[],"labels":[],"probes":[],
            "measurements":[{"name":"x","kind":"final","signal":"V(OUT)","max":1}]}), "b.bsc");
        assert!(matches!(s.cases[0].outcome, Outcome::Error(_)));
        assert!(junit(&[s]).contains("<error message="));
    }
}
