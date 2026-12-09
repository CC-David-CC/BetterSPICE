//! Waveform math through the CLI (`--probes`), the two hooks W129's plan asked for and W134's F1/F3 found untested:
//!
//! * an expression probe becomes a real column: `--probes 'integ(I(R1))' --out csv` holds `time,I(R1),integ(I(R1))`,
//!   the column is the cumulative trapezoid of the recorded current to the last bit, and its last value is the charge
//!   the ramp puts through the resistor (`7.5e-6 C` for this circuit);
//! * an `xy` probe is a curve in the JSON under `curves`, with both operand names and units, and its pairs are the
//!   samples of the two series it names;
//! * a pathological `--probes` name (10,000 brackets) is one `E_PARAM` diagnostic and exit 1, not the stack overflow of
//!   W134's F1 (exit -1073741571 through MCP).
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-cli-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A resistive divider on a `vpwl` ramp: IN goes 0 -> 10 V in 1 ms and holds, V(OUT) = IN/2, so
/// `I(R1) = (V(IN)-V(OUT))/1k = V(IN)/2k` is 0 -> 5 mA in 1 ms and 5 mA after: piecewise linear, so the trapezoid
/// integral is exact. `integ(I(R1))` at 2 ms = 0.5 * 5 mA * 1 ms + 5 mA * 1 ms = 7.5e-6 C.
fn ramp_circuit(dir: &Path) -> String {
    let doc = serde_json::json!({
        "bsc": 1, "name": "probes-math",
        "parts": [
            {"id": "V1", "type": "vpwl", "pins": [[0, 0], [0, 4]], "p": {"points": [[0, 0], [0.001, 10], [0.002, 10]], "r": 0}},
            {"id": "R1", "type": "res", "pins": [[0, 0], [8, 0]], "p": {"r": 1000}},
            {"id": "R2", "type": "res", "pins": [[8, 0], [8, 4]], "p": {"r": 1000}},
            {"id": "G1", "type": "gnd", "pins": [[0, 4]]}
        ],
        "wires": [[0, 4, 8, 4]],
        "labels": [{"name": "OUT", "at": [8, 0]}]
    });
    let f = dir.join("ramp.bsc");
    std::fs::write(&f, doc.to_string()).unwrap();
    f.to_string_lossy().to_string()
}

fn tran(f: &str, probes: &str, out: &str) -> std::process::Output {
    Command::new(bin())
        .args(["tran", f, "--stop", "2m", "--max-step", "10u", "--probes", probes, "--out", out])
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

/// One CSV row split into its cells (the fields here hold no commas, so no quoting is needed).
fn cells(line: &str) -> Vec<&str> {
    line.split(',').collect()
}

#[test]
fn an_expression_probe_is_the_trapezoid_of_the_current() {
    let dir = scratch("probes-integ");
    let f = ramp_circuit(&dir);
    let o = tran(&f, "integ(I(R1))", "csv");
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let err = String::from_utf8_lossy(&o.stderr);
    assert_eq!(o.status.code(), Some(0), "{text}{err}");
    let mut lines = text.lines();
    let head = cells(lines.next().expect("a header line"));
    assert_eq!(head, ["time", "I(R1)", "integ(I(R1))"], "only the series the expression reads plus its own column");
    let mut rows: Vec<(f64, f64, f64)> = Vec::new();
    for line in lines {
        if line.trim().is_empty() {
            continue; // the CLI ends a stdout result with one blank line
        }
        let c = cells(line);
        assert_eq!(c.len(), 3, "three cells per row: {line:?}");
        rows.push((c[0].trim().parse().expect("t"), c[1].trim().parse().expect("I(R1)"), c[2].trim().parse().expect("integ")));
    }
    assert!(rows.len() > 50, "the run keeps its steps: {} rows", rows.len());
    // the recorded current is the ramp's: 0 A at t0, 5 mA at and after the 1 ms corner (within the source's own edge)
    assert!(rows[0].1.abs() < 1e-12, "I(R1) starts at 0 A: {}", rows[0].1);
    let last = rows.last().unwrap();
    assert!((last.0 - 0.002).abs() < 1e-12, "the run reaches 2 ms: {}", last.0);
    assert!((last.1 - 5e-3).abs() <= 1e-9, "I(R1) is 5 mA after the corner: {}", last.1);
    // the column is the cumulative trapezoid of the I(R1) column itself, sample for sample (the expression's own rule)
    let mut acc = 0.0;
    let mut checked = 0usize;
    for k in 1..rows.len() {
        let h = rows[k].0 - rows[k - 1].0;
        acc += 0.5 * (rows[k - 1].1 + rows[k].1) * h;
        let got = rows[k].2;
        assert!(
            (got - acc).abs() <= 1e-12 * (1e-6 + got.abs()),
            "integ at t = {:e} s: {got:e} C for the trapezoid {acc:e} C (row {k})",
            rows[k].0
        );
        checked += 1;
    }
    assert!(checked > 50, "every row after the first was compared: {checked}");
    // and the closed form of the charge: 0.5 * 5 mA * 1 ms + 5 mA * 1 ms = 7.5e-6 C
    let want = 7.5e-6;
    let got = last.2;
    assert!((got - want).abs() <= 1e-6 * want, "integ(I(R1)) at 2 ms: {got:e} C for the closed form {want:e} C");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_xy_probe_is_a_curve_in_the_json() {
    let dir = scratch("probes-xy");
    let f = ramp_circuit(&dir);
    let o = tran(&f, "xy(V(OUT),I(R1))", "json");
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let err = String::from_utf8_lossy(&o.stderr);
    assert_eq!(o.status.code(), Some(0), "{text}{err}");
    let v: Value = serde_json::from_str(&text).expect("a JSON result");
    let t: Vec<f64> = v["t"].as_array().expect("a time axis").iter().map(|x| x.as_f64().unwrap()).collect();
    // the two series the curve reads are kept (the pre-run mask), and no other column was recorded
    let names: Vec<String> = v["series"].as_array().expect("series").iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(names.len(), 2, "the mask keeps exactly the curve's two series: {names:?}");
    let col = |n: &str| -> Vec<f64> {
        let s = v["series"].as_array().unwrap().iter().find(|s| s["name"].as_str().unwrap().eq_ignore_ascii_case(n)).unwrap_or_else(|| panic!("{n} kept: {names:?}"));
        s["values"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()
    };
    let vo = col("V(OUT)");
    let ir = col("I(R1)");
    assert_eq!(vo.len(), t.len());
    assert_eq!(ir.len(), t.len());
    let curves = v["curves"].as_array().expect("an xy probe is a curve");
    assert_eq!(curves.len(), 1, "one curve: {curves:?}");
    let c = &curves[0];
    assert_eq!(c["name"].as_str(), Some("xy(V(OUT),I(R1))"));
    assert_eq!(c["xName"].as_str(), Some("V(OUT)"));
    assert_eq!(c["yName"].as_str(), Some("I(R1)"));
    assert_eq!(c["xUnit"].as_str(), Some("V"));
    assert_eq!(c["yUnit"].as_str(), Some("A"));
    let x: Vec<f64> = c["x"].as_array().expect("x pairs").iter().map(|x| x.as_f64().unwrap()).collect();
    let y: Vec<f64> = c["y"].as_array().expect("y pairs").iter().map(|x| x.as_f64().unwrap()).collect();
    assert_eq!(x.len(), t.len(), "one pair per sample");
    assert_eq!(y.len(), t.len());
    for k in [0usize, t.len() / 2, t.len() - 1] {
        assert_eq!(x[k], vo[k], "pair {k}: x is V(OUT) at that sample");
        assert_eq!(y[k], ir[k], "pair {k}: y is I(R1) at that sample");
    }
    // the curve is the divider's operating line: at 2 ms V(IN) = 10 V, V(OUT) = 5 V and I(R1) = 5 mA
    assert!((x[x.len() - 1] - 5.0).abs() <= 1e-9, "V(OUT) at 2 ms: {}", x[x.len() - 1]);
    assert!((y[y.len() - 1] - 5e-3).abs() <= 1e-9, "I(R1) at 2 ms: {}", y[y.len() - 1]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// W134's F1 through the command line this time: 10,000 nested brackets (a 20 KB argument) used to overflow the
/// parser's stack and abort the process (exit -1073741571). It must be one `E_PARAM` diagnostic and exit 1.
#[test]
fn a_pathological_probes_name_is_a_diagnostic_not_a_crash() {
    let dir = scratch("probes-deep");
    let f = ramp_circuit(&dir);
    let deep = format!("{}V(OUT){}", "(".repeat(10_000), ")".repeat(10_000));
    assert!(deep.len() > 20_000);
    let o = tran(&f, &deep, "json");
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let err = String::from_utf8_lossy(&o.stderr);
    assert_eq!(o.status.code(), Some(1), "a refused --probes is exit 1, not a crash: {text}{err}");
    assert!(text.contains("E_PARAM"), "the refusal is a diagnostic: {}", &text[..text.len().min(400)]);
    assert!(text.contains("--probes"), "the diagnostic names the option: {}", &text[..text.len().min(400)]);
    // the same class through the arithmetic layer: a 500-term `+` chain (3.5 KB) also ended the process before the
    // parser's one level counter covered operators, because the tree it builds is as deep as the chain is long
    let chain = vec!["V(OUT)"; 500].join("+");
    let o = tran(&f, &chain, "json");
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    assert_eq!(o.status.code(), Some(1), "a 500-term chain is exit 1, not a crash: {text}");
    assert!(text.contains("E_PARAM"), "the chain refusal is a diagnostic: {text}");
    // still a working binary after the refusal: the same circuit runs with a normal probe
    let ok = tran(&f, "V(OUT)", "json");
    assert_eq!(ok.status.code(), Some(0), "{}", String::from_utf8_lossy(&ok.stdout));
    let _ = std::fs::remove_dir_all(&dir);
}
