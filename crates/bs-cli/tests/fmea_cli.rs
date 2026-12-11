//! The CLI JSON contract of `bspice app fmea`, failure analysis stage 1.
//!
//! The engine's rows are pinned in `crates/bs-engine/tests/it/failure.rs` (closed forms) and the MCP answer in
//! `tests/mcp_tasks.rs` and `tests/fmea_timeout.rs`; the headless case table in `tests/app_cli.rs` only checks that a
//! run prints `"faultsRun":2`. This file pins the JSON the command itself prints for a stage-1 run on a small deck: the
//! table of one row per part and failure mode with its measured effect, the nominal measurements, the summary counts,
//! the plan order, and the unsupported row whose severity is `null`.
//!
//! Each case drives a real `bspice app fmea` child process with its own scratch profile and a port nothing listens on,
//! the way `tests/app_cli.rs` does, so the test sees exactly what an agent gets from the command.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// A hung child fails the case instead of hanging the suite.
const LIMIT: Duration = Duration::from_secs(120);

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// A fixture of the engine's failure tests (`crates/bs-engine/tests/fixtures/failure`), the same decks the engine's
/// closed-form tests use.
fn fixture(name: &str) -> PathBuf {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("bs-engine").join("tests").join("fixtures").join("failure").join(name);
    assert!(p.is_file(), "the failure fixture is missing at {}: the case cannot run", p.display());
    p
}

/// A scratch profile: config and token folders, a working directory and the measurement file, all under the temp dir,
/// so no case can reach the user's own BetterSPICE profile or token.
struct Sandbox {
    dir: PathBuf,
}

impl Sandbox {
    fn new(name: &str) -> Sandbox {
        let dir = std::env::temp_dir().join(format!("bs-fmea-cli-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["home", "work"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        Sandbox { dir }
    }

    fn measurements(&self, limits: (f64, f64)) -> PathBuf {
        let p = self.dir.join("measurements.json");
        let def = json!([{"name": "Vout", "kind": "value", "signal": "V(OUT)", "min": limits.0, "max": limits.1}]);
        std::fs::write(&p, serde_json::to_string(&def).unwrap()).unwrap();
        p
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A port nothing listens on, so the child works headless on the file.
fn unused_port() -> String {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port().to_string()
}

/// Runs the command and returns its stdout JSON. A non-zero exit is reported with the stderr the user would see.
fn run_fmea(name: &str, deck: &str, limits: (f64, f64)) -> Value {
    let sandbox = Sandbox::new(name);
    let home = sandbox.dir.join("home");
    let token = home.join("agent-token");
    std::fs::write(&token, "fmea-cli-token-0123456789abcdef").unwrap();
    let measurements = sandbox.measurements(limits);
    let mut cmd = Command::new(bin());
    cmd.arg("app")
        .arg("--headless")
        .arg("--file")
        .arg(fixture(deck))
        .args(["fmea", "--analysis", "op", "--max-depth", "0", "--json"])
        .arg("--measurements")
        .arg(format!("@{}", measurements.display()))
        .current_dir(sandbox.dir.join("work"))
        .env("BSPICE_PORT", unused_port())
        .env("BSPICE_AGENT_TOKEN", &token)
        .env("APPDATA", &home)
        .env("USERPROFILE", &home)
        .env("XDG_CONFIG_HOME", &home)
        .env("HOME", &home)
        .env("BSPICE_PARTS", PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("parts"))
        .env("BSPICE_PSPICE", "off")
        .env_remove("BSPICE_HEADLESS")
        .env_remove("BSPICE_AGENT_NAME")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = cmd.spawn().unwrap_or_else(|e| panic!("cannot start {}: {e}", bin().display()));
    let started = Instant::now();
    let mut child = child;
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if started.elapsed() > LIMIT {
            let _ = child.kill(); // only the process this test started
            panic!("bspice app fmea did not finish within {LIMIT:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let out = child.wait_with_output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert_eq!(out.status.code(), Some(0), "bspice app fmea {deck} failed\nstdout: {stdout}\nstderr: {stderr}");
    serde_json::from_str(stdout.trim()).unwrap_or_else(|e| panic!("the fmea answer is not JSON ({e}): {stdout}\nstderr: {stderr}"))
}

fn num(v: &Value, what: &str) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("{what} is not a number: {v}"))
}

fn close(got: f64, want: f64, what: &str) {
    assert!((got - want).abs() < 1e-9, "{what}: {got}, want {want}");
}

fn array<'a>(v: &'a Value, what: &str) -> &'a Vec<Value> {
    v.as_array().unwrap_or_else(|| panic!("{what} is not an array: {v}"))
}

fn object<'a>(v: &'a Value, what: &str) -> &'a serde_json::Map<String, Value> {
    v.as_object().unwrap_or_else(|| panic!("{what} is not an object: {v}"))
}

fn row<'a>(rows: &'a [Value], part: &str, mode: &str) -> &'a Value {
    rows.iter()
        .find(|r| r["part"] == json!(part) && r["mode"] == json!(mode))
        .unwrap_or_else(|| panic!("no {part} {mode} row; the rows are {:?}", rows.iter().map(|r| (r["part"].clone(), r["mode"].clone())).collect::<Vec<_>>()))
}

/// One measured value of a row (`measurements[0]`, the fixture has one measurement).
fn measured(r: &Value) -> &Value {
    &array(&r["measurements"], "row.measurements")[0]
}

/// The divider fixture: 10 V into R1/R2 (1 k + 1 k), OUT at the junction. Its stage-1 table has a closed form per row:
/// open R1 0 V, open R2 10 V, drift x1.5 4 V / 6 V, short R1 10 V, short R2 has no V(OUT) (OUT becomes the ground net).
#[test]
fn the_divider_stage_one_table_is_the_cli_answer() {
    let answer = run_fmea("divider", "divider.bsc", (4.9, 5.1));

    // the command's own fields
    assert_eq!(answer["analysis"], "op");
    assert_eq!(answer["maxDepth"], 0);
    assert_eq!(answer["maxRuns"], 2000);
    assert_eq!(answer["seed"], 1);
    assert_eq!(answer["maxParallelRuns"], 6);
    assert_eq!(answer["cascadeRuns"], 0);
    assert_eq!(answer["mode"], "headless", "the command runs on the file, never the window: {answer}");
    assert_eq!(answer["faultsPlanned"], 6);
    assert_eq!(answer["faultsRun"], 6);
    assert_eq!(answer["failedRuns"], 0);
    assert_eq!(answer["unsupported"], 0);
    assert_eq!(answer["partsTotal"], 3);
    assert_eq!(answer["partsWithData"], 2);
    assert_eq!(answer["noFailureData"], json!(["V1"]), "the source with no failure data is listed, not skipped");
    assert_eq!(answer["defaults"], json!({"parts": 3, "part": 0, "family": 0, "kind": 2, "none": 1}));

    // the nominal run: one measurement, PASS at the divider's 5 V
    let nominal = array(&answer["nominal"], "nominal");
    assert_eq!(nominal.len(), 1, "the fixture has one measurement: {nominal:?}");
    assert_eq!(nominal[0]["name"], "Vout");
    assert_eq!(nominal[0]["kind"], "value");
    assert_eq!(nominal[0]["unit"], "V");
    close(num(&nominal[0]["value"], "nominal Vout"), 5.0, "nominal Vout");
    assert_eq!(nominal[0]["pass"], true);
    assert_eq!(nominal[0]["min"], 4.9);
    assert_eq!(nominal[0]["max"], 5.1);

    // the table: one row per part and mode, in plan order (rate x share descending, then part id, then mode), with the
    // faulted value of every measurement
    let rows = array(&answer["rows"], "rows");
    let mut seen: Vec<(String, String)> = rows.iter().map(|r| (r["part"].as_str().unwrap().into(), r["mode"].as_str().unwrap().into())).collect();
    seen.sort();
    assert_eq!(
        seen,
        vec![
            ("R1".into(), "drift".into()),
            ("R1".into(), "open".into()),
            ("R1".into(), "short".into()),
            ("R2".into(), "drift".into()),
            ("R2".into(), "open".into()),
            ("R2".into(), "short".into()),
        ],
        "one row per part and failure mode: {rows:?}"
    );
    // the order is the documented plan order, whatever the table's shares are today: rate x share descending, ties by
    // part id then mode
    let key = |r: &Value| (num(&r["rateFit"], "rateFit") * num(&r["share"], "share"), r["part"].as_str().unwrap().to_string(), r["mode"].as_str().unwrap().to_string());
    let mut sorted: Vec<Value> = rows.to_vec();
    sorted.sort_by(|a, b| {
        let (ka, pa, ma) = key(a);
        let (kb, pb, mb) = key(b);
        kb.total_cmp(&ka).then(pa.cmp(&pb)).then(ma.cmp(&mb))
    });
    assert_eq!(rows, &sorted, "the rows come in plan order (the likely faults first): {rows:?}");
    let want = [("R1", "open", Some(0.0)), ("R2", "open", Some(10.0)), ("R1", "drift", Some(4.0)), ("R2", "drift", Some(6.0)), ("R1", "short", Some(10.0)), ("R2", "short", None)];
    for (part, mode, value) in want {
        let r = row(rows, part, mode);
        assert_eq!(r["kind"], "res", "{part} {mode} kind");
        assert_eq!(r["severity"], 2, "{part} {mode} leaves the 4.9..5.1 V limit: {r}");
        let share = num(&r["share"], "share");
        assert!((0.0..=1.0).contains(&share) && share > 0.0, "{part} {mode} share is a fraction: {r}");
        close(num(&r["rateFit"], "rateFit"), 2.0, &format!("{part} {mode} rateFit"));
        assert_eq!(r["pins"], json!([]), "a whole-part mode names no pin: {r}");
        assert_eq!(r["cascade"], json!([]), "stage 1 follows no damage: {r}");
        assert!(r["cascadeNote"].is_null(), "stage 1 has no cascade note: {r}");
        let m = measured(r);
        assert_eq!(m["name"], "Vout");
        close(num(&m["nominal"], "measurement nominal"), 5.0, &format!("{part} {mode} nominal"));
        match value {
            Some(v) => {
                close(num(&m["value"], "measurement value"), v, &format!("{part} {mode} V(OUT)"));
                close(num(&m["delta"], "measurement delta"), v - 5.0, &format!("{part} {mode} delta"));
            }
            None => {
                assert!(m["value"].is_null(), "R2 short leaves OUT on the ground net, so V(OUT) has no value: {m}");
                assert!(m["delta"].is_null(), "no value, no delta: {m}");
            }
        }
        assert_eq!(m["pass"], false, "{part} {mode} is outside the limit: {m}");
    }

    // the summary and the estimate are the counts the window and a reader use
    assert_eq!(answer["summary"]["severity"], json!({"0": 0, "1": 0, "2": 6, "3": 0, "4": 0}));
    assert_eq!(answer["summary"]["failedRuns"], 0);
    assert_eq!(answer["summary"]["notJudged"], 0);
    assert_eq!(answer["summary"]["unsupported"], 0);
    let estimate = object(&answer["estimate"], "estimate");
    for key in ["parts", "faults", "maxDepth", "maxParallelRuns", "runs", "nominalRunSec", "totalSec", "cascadeUpperBound"] {
        assert!(estimate.contains_key(key), "the estimate has no `{key}`: {estimate:?}");
    }
    assert_eq!(answer["estimate"]["parts"], 3);
    assert_eq!(answer["estimate"]["faults"], 6);
    assert_eq!(answer["estimate"]["runs"], 7, "the nominal run and six fault runs");
    assert_eq!(answer["estimate"]["maxDepth"], 0);
    let total = num(&answer["estimate"]["totalSec"], "estimate.totalSec");
    assert!(total >= num(&answer["estimate"]["nominalRunSec"], "estimate.nominalRunSec"), "the estimate covers at least one nominal run: {estimate:?}");

    // a reader is told stage 2 is off
    let notes = array(&answer["notes"], "notes");
    assert!(notes.iter().any(|n| n.as_str().unwrap_or("").contains("Stage 2 is off")), "the notes say the run is stage 1 only: {notes:?}");
}

/// The follower fixture: 1 V in, a unity op-amp on +-5 V rails. Its table has four rows that run (stuck high/low pull
/// OUT to 5 V / 0 V, output open and supply short leave it at 1 V) and one that cannot: the op-amp sets no `vos` value,
/// so its drift row has no severity at all and is counted as unsupported, not as a failed run.
#[test]
fn a_mode_the_part_cannot_carry_is_null_not_a_failed_run() {
    let answer = run_fmea("follower", "opamp_follower.bsc", (0.99, 1.01));
    assert_eq!(answer["faultsPlanned"], 5);
    assert_eq!(answer["faultsRun"], 5, "every row is attempted, the unsupported one included");
    assert_eq!(answer["unsupported"], 1);
    assert_eq!(answer["failedRuns"], 0);
    assert_eq!(answer["summary"]["severity"], json!({"0": 2, "1": 0, "2": 2, "3": 0, "4": 0}));

    let rows = array(&answer["rows"], "rows");
    let stuck_hi = row(rows, "U1", "stuck_hi");
    assert_eq!(stuck_hi["severity"], 2, "stuck high puts OUT at the +5 V rail, outside the 0.99..1.01 V limit: {stuck_hi}");
    close(num(&measured(stuck_hi)["value"], "stuck_hi Vout"), 5.0, "stuck_hi V(OUT)");
    let stuck_lo = row(rows, "U1", "stuck_lo");
    assert_eq!(stuck_lo["severity"], 2, "stuck low puts OUT at 0 V: {stuck_lo}");
    close(num(&measured(stuck_lo)["value"], "stuck_lo Vout"), 0.0, "stuck_lo V(OUT)");
    for mode in ["pin_open", "pin_short"] {
        let r = row(rows, "U1", mode);
        assert_eq!(r["severity"], 0, "{mode} leaves the follower at 1 V: {r}");
        close(num(&measured(r)["value"], "Vout"), 0.99999, &format!("{mode} V(OUT)"));
    }

    let drift = row(rows, "U1", "drift");
    assert!(drift["severity"].is_null(), "a transform the part cannot carry has no severity: {drift}");
    assert!(drift["detected"].is_null(), "no run, so nothing was detected: {drift}");
    assert_eq!(array(&drift["measurements"], "drift.measurements").len(), 0, "an unsupported row has no measurements: {drift}");
    let diagnostic = drift["diagnostic"].as_str().unwrap_or_else(|| panic!("the unsupported row says why: {drift}"));
    assert!(diagnostic.contains("vos"), "the diagnostic names the missing value: {drift}");
    let notes = array(&answer["notes"], "notes");
    assert!(notes.iter().any(|n| n.as_str().unwrap_or("").contains("counted as unsupported")), "the notes explain the unsupported row: {notes:?}");
}

/// The key shape every row carries (part, mode, kind, share, rateFit, source, severity, detected, measurements, warnings,
/// diagnostic, cascade, cascadeNote), checked once so a renamed or dropped field fails here and not in a consumer.
#[test]
fn every_row_carries_the_documented_fields() {
    let answer = run_fmea("fields", "divider.bsc", (4.9, 5.1));
    let rows = array(&answer["rows"], "rows");
    let first = object(&rows[0], "rows[0]");
    for key in ["part", "kind", "mode", "pins", "share", "rateFit", "source", "severity", "detected", "measurements", "warnings", "diagnostic", "cascade", "cascadeNote"] {
        assert!(first.contains_key(key), "a row has no `{key}`: {first:?}");
    }
    let m = object(&measured(&rows[0]), "measurements[0]");
    for key in ["name", "kind", "nominal", "value", "delta", "deltaPct", "pass", "min", "max", "unit", "detector"] {
        assert!(m.contains_key(key), "a measurement has no `{key}`: {m:?}");
    }
    // the fixture paths are reported as the user typed them apart from the separators: a `.bsc` name, never a temp path
    assert!(answer["file"].as_str().unwrap_or("").ends_with("divider.bsc"), "the answer names the circuit file: {answer}");
}
