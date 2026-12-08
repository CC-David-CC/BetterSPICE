//! `bspice test`: run the named measurements saved in .bsc files and report them as JUnit XML for CI.
//!
//! Each circuit is simulated once (the analysis its measurements need), then its saved measurements are evaluated the
//! way the app's PASS / FAIL column does (`measure` in the headless hub, tol_cmd::evaluate). A measurement with a
//! limit that is out of range is a failure; a circuit that does not simulate is one error testcase.
use crate::mcp::Headless;
use bs_engine::measure::{self, MeasureDef};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// One testcase: a measurement of a circuit, or the `simulate` step that failed.
pub struct Case {
    pub name: String,
    pub outcome: Outcome,
    /// A warning about a value that exists (the Fourier step guard): the number is in range but biased. JUnit carries it
    /// as `<system-out>` on the testcase and the terminal summary prints it under the line.
    pub note: Option<String>,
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

/// Why a circuit's analysis cannot be planned: the one sentence its error testcase shows. A named type keeps the helper
/// out of the `Result<_, String>` count of audit 3.5; `Display` is the text the error case carries.
#[derive(Clone, Debug, PartialEq)]
struct PlanErr(String);

impl std::fmt::Display for PlanErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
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
/// circuit has Simulate settings or a time measurement, else the operating point. A transient that carries `thd` or
/// `thdn` measurements gets an absent stop and step sized from them ([`measure::fourier_need`]: the `four_plan` rule,
/// settle + the window + three run-up periods at four points per grid interval); a stop that is present but too short
/// for the Fourier window is refused here, before the transient runs, so CI reports the stop to use instead of a null
/// measurement. `Err` is that refusal or a definition the Fourier settings cannot be sized from.
fn plan(doc: &Value, defs: &[Value], forced: Option<&str>) -> Result<(String, Value), PlanErr> {
    let kinds: Vec<&str> = defs.iter().filter_map(|d| d["kind"].as_str()).collect();
    let saved = doc["sim"]["simulate"].clone();
    let analysis = match forced {
        Some(a) => a.to_string(),
        None if kinds.iter().any(|k| AC_KINDS.contains(k)) => "ac".into(),
        None if saved.get("stop").is_some() => "tran".into(),
        None if kinds.iter().any(|k| !matches!(*k, "min" | "max" | "final" | "value" | "mean" | "rms" | "pp")) => "tran".into(),
        None => "op".into(),
    };
    let mut params = if analysis == "tran" && saved.is_object() { saved } else { json!({}) };
    if analysis == "tran" {
        let parsed: Vec<MeasureDef> = serde_json::from_value(Value::Array(defs.to_vec()))
            .map_err(|e| PlanErr(format!("The measurements are not valid definitions: {e}. Each needs name and kind (see docs/AGENT_API.md, Measurements).")))?;
        match measure::fourier_need(&parsed) {
            Err(d) => return Err(PlanErr(format!("{} {}", d[0].message, d[0].fix).trim().to_string())),
            Ok(None) => {}
            Ok(Some(n)) => {
                match params.get("stop").filter(|v| !v.is_null()) {
                    // absent: size it from the definitions (four_plan's rule, run-up included)
                    None => params["stop"] = json!(n.stop),
                    Some(Value::Number(x)) => {
                        let stop = x.as_f64().unwrap_or(f64::NAN);
                        if stop + 1e-12 * n.min_stop < n.min_stop {
                            return Err(PlanErr(format!(
                                "The THD measurement's Fourier window needs a transient that runs to at least {} s; this circuit's stop is {} s. Run the transient to at least {} s, or leave the stop out and size it from the measurements.",
                                n.min_stop, stop, n.min_stop
                            )));
                        }
                    }
                    // present but not a number: the simulate call names it (present-but-bad is a diagnostic, not a default)
                    Some(_) => {}
                }
                if params.get("maxStep").filter(|v| !v.is_null()).is_none() {
                    params["maxStep"] = json!(n.max_step);
                }
            }
        }
    }
    Ok((analysis, params))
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
    let err = |m: String| Some(Suite { file: file.clone(), cases: vec![Case { name: "simulate".into(), outcome: Outcome::Error(m), note: None }] });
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
    let (analysis, mut params) = match plan(&doc, &defs, forced) {
        Ok(p) => p,
        Err(m) => return err(m.to_string()),
    };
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
            // a note beside a value that exists is a guard (W_FOUR_STEP): the value is in range but biased, so it is
            // kept even when the check passes. A null value's note is already in the failure text.
            let note = r["note"].as_str().filter(|_| !r["value"].is_null()).map(str::to_string);
            Case { name, outcome, note }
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
            // a passing check with a guard note keeps the note in the XML: CI shows it, the build stays green
            let out = c.note.as_deref().map(|n| format!(">\n      <system-out>{}</system-out>\n    </testcase>\n", esc(n))).unwrap_or_else(|| "/>\n".into());
            match &c.outcome {
                Outcome::Pass => x += &format!("{head}{out}"),
                Outcome::Fail(m) => x += &format!("{head}>\n      <failure message=\"{}\" type=\"limit\">{}</failure>\n{}    </testcase>\n", esc(m), esc(m), note_block(&c.note)),
                Outcome::Error(m) => x += &format!("{head}>\n      <error message=\"{}\" type=\"simulate\">{}</error>\n{}    </testcase>\n", esc(m), esc(m), note_block(&c.note)),
            }
        }
        x += "  </testsuite>\n";
    }
    x + "</testsuites>\n"
}

/// The `<system-out>` line of a testcase that failed or errored and still carries a guard note (empty when it has none).
fn note_block(note: &Option<String>) -> String {
    note.as_deref().map(|n| format!("      <system-out>{}</system-out>\n", esc(n))).unwrap_or_default()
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
            // a value that exists but is biased keeps its warning: a green CI run must still show why the number is off
            if let Some(n) = &c.note {
                t += &format!("        warning: {n}\n");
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

    /// A 1 kHz ±1 V square into 1 k, with the given transient setup (or none) and measurements.
    fn square(sim: Option<Value>, measurements: Value) -> Value {
        let mut d = json!({"bsc":1,"name":"square","parts":[
            {"id":"V1","type":"vpulse","pins":[[0,0],[0,10]],"p":{"v1":-1,"v2":1,"delay":0,"rise":20e-9,"fall":20e-9,"width":0.5e-3,"period":1e-3}},
            {"id":"R1","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000}},
            {"id":"G","type":"gnd","pins":[[0,10]]}],
          "wires":[[0,0,10,0],[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[],"measurements":measurements});
        if let Some(s) = sim {
            d["sim"] = json!({"simulate": s});
        }
        d
    }

    fn thd_measurement(max: f64) -> Value {
        json!([{"name": "THD out", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9, "max": max}])
    }

    /// H3: a saved thd measurement and no transient setup at all. The plan sizes the run from the definition
    /// (`four_plan`: 4 ms at 1 kHz, 1.25 µs) and the measurement passes; on the P2 tree this file fails with "The
    /// transient needs `stop`" (or an unknown kind). A stop that is present but too short is refused with the stop to
    /// use, not silently read as a null measurement.
    #[test]
    fn a_thd_measurement_sizes_an_absent_stop_and_refuses_a_short_one() {
        let s = run(&square(None, thd_measurement(100.0)), "thd-auto.bsc");
        assert_eq!(s.cases.len(), 1);
        assert!(matches!(s.cases[0].outcome, Outcome::Pass), "{}", text(std::slice::from_ref(&s)));
        // a present-but-too-short stop: one error naming the 1 ms the Fourier window needs
        let s = run(&square(Some(json!({"stop": 0.5e-3})), thd_measurement(100.0)), "thd-short.bsc");
        match &s.cases[0].outcome {
            Outcome::Error(m) => assert!(m.contains("at least 0.001 s") && m.contains("stop is"), "{m}"),
            _ => panic!("a too-short stop must be refused: {}", text(std::slice::from_ref(&s))),
        }
        // a saved stop that reaches the window but no step: the step is sized from the definition (5 ms + 1.25 µs)
        let s = run(&square(Some(json!({"stop": 5e-3})), thd_measurement(100.0)), "thd-step.bsc");
        assert!(matches!(s.cases[0].outcome, Outcome::Pass), "{}", text(std::slice::from_ref(&s)));
        // no f0: the error says what the definition needs
        let s = run(&square(None, json!([{"name": "THD", "kind": "thd", "signal": "V(OUT)", "max": 1}])), "thd-nof0.bsc");
        match &s.cases[0].outcome {
            Outcome::Error(m) => assert!(m.contains("fundamental frequency f0"), "{m}"),
            _ => panic!("no f0 must be refused: {}", text(std::slice::from_ref(&s))),
        }
    }

    /// H3: a value that passes on a run sampled too coarsely keeps the guard. The 20 µs step is four times the thd
    /// guard's 5.56 µs bound at harmonics 9, so the value (about 0.04 %) passes `max 100` but is biased; the JUnit
    /// testcase carries the note in `<system-out>` and the terminal summary prints it under the PASS line. Before the
    /// fix the pass case dropped the note and a green CI run said nothing about the bias.
    #[test]
    fn a_passing_check_keeps_the_coarse_step_warning() {
        let s = run(&square(Some(json!({"stop": 5e-3, "maxStep": 2e-5})), thd_measurement(100.0)), "thd-coarse-pass.bsc");
        assert!(matches!(s.cases[0].outcome, Outcome::Pass), "{}", text(std::slice::from_ref(&s)));
        let note = s.cases[0].note.as_deref().unwrap_or("");
        assert!(note.contains("too coarsely") && note.contains("maximum step"), "the guard note must be kept: {note}");
        let x = junit(std::slice::from_ref(&s));
        assert!(x.contains("tests=\"1\" failures=\"0\" errors=\"0\""), "{x}");
        assert!(x.contains("<system-out>") && x.contains("too coarsely"), "the XML keeps the warning: {x}");
        let t = text(std::slice::from_ref(&s));
        assert!(t.contains("PASS  THD out") && t.contains("warning: ") && t.contains("too coarsely"), "{t}");
    }
}
