//! fmea's timeout stops only the fmea run (tracker item Y2).
//!
//! The `fmea` tool takes a `timeout` in seconds. While the failure analysis runs, a watchdog thread waits that long and
//! then asks the engine to stop the run, and the call answers its timeout error. On the base the stop is
//! `bs_engine::analysis::run_state::cancel()`: a PROCESS-WIDE cancel epoch, so every run already in flight stops with
//! "Simulation cancelled." - an MCP task beside it (an M1 background task), a second `fmea` call, or any other run
//! that started before the watchdog fired. A timeout belongs to one call, so it must stop only that call's own work:
//! the `run_state` owner of the fmea run, never the whole process.
//!
//! These cases drive a real `bspice mcp` child on stdio (newline-delimited JSON-RPC 2.0), the way `tests/mcp_tasks.rs`
//! drives it: `initialize`, `open_circuit`, a long `tools/call` carrying `params.task` (the M1 background task), then
//! `tasks/get` / `tasks/result`. Each case fails on the base where the plan says "red", and passes once the stop is
//! owner-scoped; the workload lengths follow the ones `tests/mcp_tasks.rs` already relies on:
//!
//! 1. a long `simulate` task works while a plain `fmea` call with a tiny `timeout` expires: the fmea call answers its
//!    timeout error exactly as today, and the task still completes with the plain run's answer, byte for byte. Red on
//!    the base: the process-wide cancel makes the task `failed` with "Simulation cancelled.".
//! 2. two `fmea` tasks run side by side, one with the tiny `timeout`: the timed-out one is `failed` with the timeout
//!    message, and the other finishes with the plain call's rows and summary. Red on the base: its in-flight fault runs
//!    are cancelled (rows whose diagnostic says "Simulation cancelled."), or the whole call fails when its nominal run
//!    is the one in flight.
//! 3. control: an `fmea` call without a `timeout` finishes with its six fault rows. It passes on the base and after the
//!    fix; it proves the workload and the six rows the other two cases rely on.
//!
//! The timeout cases give their fmea call a long nominal run ([`FMEA_LONG_STOP`]): the watchdog fires while the nominal
//! analysis is still stepping, which is what makes the call answer its timeout error on the base (a cancelled nominal
//! run is an error; a cancelled fault run alone would be a severity-4 row) and after the fix (the call's own owner is
//! cancelled). Its memory budget argument ([`FMEA_LONG_MEMORY`]) only raises the pre-run memory limit so the long
//! nominal run passes the budget check; it changes no result.
//!
//! The timeout itself is derived from the same run: each case first runs its workload plainly and times it, then gives
//! the fmea call a quarter of that (see [`timeout_for`]). A fixed 300 ms timeout and a fixed 600 ms floor of the run
//! before it were machine properties: on a faster machine the run finished under the floor and the case failed loudly
//! on a machine fact, and the derived timeout keeps the watchdog inside work that is provably still in flight.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Longest wait for any answer: a hung child fails the case instead of hanging the suite (each MCP child stays under
/// 120 s).
const LIMIT: Duration = Duration::from_secs(120);
/// The `fmea` timeout is not a wall time read from this machine: each case first runs its workload plainly and times it,
/// then gives the fmea call a quarter of that measured run. The watchdog then fires while that work is still in flight
/// on any machine, instead of a fixed 300 ms landing inside a run that a faster machine had already finished; the
/// divisor is set from the pre-fix numbers (the old 300 ms timeout was a quarter to an eighth of the measured
/// 1.2-2.4 s call, and the old 600 ms floor was twice the timeout).
const TIMEOUT_DIVISOR: u32 = 4;
/// The least derived timeout: shorter than this the watchdog races the run's own start, so the case cannot claim the
/// timeout stopped work that was in flight.
const MIN_TIMEOUT: Duration = Duration::from_millis(50);
/// The transient of the six-fault workload (the one `tests/mcp_tasks.rs` runs in about a second for the whole call):
/// 250 ms in the dev profile; 2 s in the quick profile the tiers run, which is about 5x faster, so the call keeps the
/// same seconds there.
const FMEA_STOP: &str = if cfg!(debug_assertions) { "250m" } else { "2000m" };
/// The transient of the nominal run a derived timeout must expire inside: 4 s of simulated time, over 4 million steps at
/// the 1 us maximum step, which is several seconds of work - far longer than the derived timeout even on a much
/// faster machine than this one. The timed call is cancelled long before it finishes, so this costs the timeout only.
const FMEA_LONG_STOP: &str = "4000m";
/// `maxMemory` for the long nominal run: the pre-run budget check sizes a [`FMEA_LONG_STOP`] transient at more than the
/// default fraction of the free memory and would refuse it before the watchdog could fire. No run reaches this size in
/// the case; the limit only lets the analysis start.
const FMEA_LONG_MEMORY: &str = "16G";
/// The fixture `tests/mcp_tasks.rs` uses for fmea: 10 V into R1/R2 (1 k + 1 k), six R1/R2 fault rows, each a short
/// transient. It holds no time-varying source, so the transient's length is set by `stop` / `maxStep` alone.
const FMEA_FIXTURE: &str = "../bs-engine/tests/fixtures/failure/divider.bsc";
/// One case at a time: the timing cases compare one call with another, and several children computing at once on a
/// loaded machine would make the measured lengths noisy.
static SERIAL: Mutex<()> = Mutex::new(());

fn serial() -> std::sync::MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// A fresh folder for one case: config (user parts library), examples and the working directory all live in it. The
/// child never reaches a running app: `BSPICE_HEADLESS=1` and a port nothing listens on.
fn sandbox(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-mcp-fmea-timeout-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for sub in ["config/BetterSPICE/parts", "examples", "work"] {
        std::fs::create_dir_all(d.join(sub)).unwrap();
    }
    d
}

/// The long transient the concurrent task runs: a 1 kHz square into a 1 k / 100 nF low-pass, 0.8 s of simulated time in
/// the dev profile and 6.4 s in the quick profile the tiers run (about 5x faster, so the run keeps the same seconds
/// there), with a 1 us maximum step. Its measured plain length sets the timeout (a quarter of it), so the task is
/// still working when the fmea watchdog fires on any machine.
const LONG_SIM_STOP: &str = if cfg!(debug_assertions) { "800m" } else { "6400m" };

fn long_sim_args() -> Value {
    json!({"analysis": "tran", "stop": LONG_SIM_STOP, "maxStep": "1u"})
}

/// The `fmea` arguments of the fixture with the analysis `stop`, an optional `maxMemory`, and an optional timeout, plus
/// a measurement with limits so every row is judged.
fn fixture_fmea(stop: &str, memory: Option<&str>, timeout: Option<f64>) -> Value {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(FMEA_FIXTURE);
    assert!(fixture.is_file(), "the fmea fixture is missing at {}: the case cannot run", fixture.display());
    let mut args = json!({
        "path": fixture.to_string_lossy(),
        "analysis": "tran",
        "stop": stop,
        "maxStep": "1u",
        "measurements": [{"name": "Vout", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1}],
    });
    if let Some(m) = memory {
        args["maxMemory"] = json!(m);
    }
    if let Some(t) = timeout {
        args["timeout"] = json!(t);
    }
    args
}

/// The exact timeout error of the base and the fix: the fmea tool's own words, unchanged (the time as f64 displays it).
fn timeout_message(secs: f64) -> String {
    format!(
        "The failure analysis was stopped after {secs} s (timeout). Give it a larger `timeout`, raise the maximum step, run fewer faults, or shorten the analysis."
    )
}

/// The timeout one case gives its fmea call: a quarter of its own measured plain workload, so the watchdog fires with
/// that work still in flight whatever this machine's speed. The value returned is the one the child acts on and prints:
/// the timeout crosses to the `bspice mcp` child as JSON text, and the child parses that text with serde_json (1.0.157,
/// no `float_roundtrip`), which can land one ulp away from this process's number - a 7.443285 s plain run gives the
/// quarter 1.8608212499999999 here and 1.86082125 there. So the quarter goes through the same JSON text the child reads,
/// and the expected timeout error text is formatted from what comes back.
fn timeout_for(plain: Duration) -> f64 {
    let t = plain / TIMEOUT_DIVISOR;
    assert!(
        t >= MIN_TIMEOUT,
        "the measured workload is {plain:?}, so the timeout derived from it is {t:?}, under {MIN_TIMEOUT:?}: too short to \
         fire while the work is in flight. Raise the stop time."
    );
    // the JSON text the child reads, parsed the way the child parses it; parsing a number's own JSON text does not move
    // it (checked over 4 M values), so this is the number the child displays
    let wire = serde_json::to_string(&t.as_secs_f64()).expect("the derived timeout is a finite number, so it has JSON text");
    serde_json::from_str(&wire).expect("the timeout's JSON text is a number")
}

/// The square the long `simulate` task runs: a 1 kHz square, 1 V, into a 1 k / 100 nF low-pass.
fn square_rc() -> Value {
    json!({"bsc": 1, "name": "square-rc", "parts": [
        {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]], "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000, "tol": 5}},
        {"id": "C1", "type": "cap", "pins": [[10, 0], [10, 10]], "p": {"c": 100e-9, "tol": 10}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// A `bspice mcp` child on stdio, with a reader thread so every wait has a limit.
struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    id: i64,
    /// The child has been reaped (so `Drop` must not kill it again).
    reaped: bool,
}

impl Mcp {
    fn start(name: &str) -> Mcp {
        let dir = sandbox(name);
        let cfg = dir.join("config");
        let mut child = Command::new(bin())
            .arg("mcp")
            .env("BSPICE_PORT", "1")
            .env("BSPICE_HEADLESS", "1")
            .env("BSPICE_PSPICE", "off")
            .env("BSPICE_AGENT_TOKEN", dir.join("agent-token"))
            .env("BSPICE_EXAMPLES", dir.join("examples"))
            .env("APPDATA", &cfg)
            .env("XDG_CONFIG_HOME", &cfg)
            .current_dir(dir.join("work"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(l) => {
                        if tx.send(l).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
        let mut m = Mcp { child, stdin: Some(stdin), lines, id: 0, reaped: false };
        let init = m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "fmea-timeout-test", "version": "0"}}));
        assert_eq!(init["result"]["serverInfo"]["name"], "bspice", "the child must be the bspice mcp server: {init}");
        m.notify("notifications/initialized", json!({}));
        m
    }

    /// A message with no id: never answered.
    fn notify(&mut self, method: &str, params: Value) {
        let stdin = self.stdin.as_mut().expect("the child's stdin is open");
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "method": method, "params": params})).unwrap();
        stdin.flush().unwrap();
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.rpc_within(method, params, LIMIT)
    }

    fn rpc_within(&mut self, method: &str, params: Value, limit: Duration) -> Value {
        self.id += 1;
        let id = self.id;
        {
            let stdin = self.stdin.as_mut().expect("the child's stdin is open");
            writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
            stdin.flush().unwrap();
        }
        let deadline = Instant::now() + limit;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = match self.lines.recv_timeout(left) {
                Ok(l) => l,
                Err(_) => panic!("bspice mcp did not answer `{method}` (id {id}) within {limit:?}: the request hangs"),
            };
            let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("bspice mcp wrote a line that is not JSON ({e}): {line}"));
            // status notifications (and any other notification) are not part of this contract: drop them
            if v.get("method").and_then(Value::as_str) == Some("notifications/tasks/status") {
                continue;
            }
            if v.get("id").and_then(Value::as_i64) == Some(id) {
                return v;
            }
            if v.get("id").map(|x| !x.is_null()).unwrap_or(false) {
                panic!("bspice mcp answered id {} while `{method}` (id {id}) was pending: {v}", v["id"]);
            }
        }
    }

    /// The `result` of a call that must not fail.
    fn result(&mut self, method: &str, params: Value) -> Value {
        let r = self.rpc(method, params);
        assert!(r.get("error").is_none(), "`{method}` failed: {r}");
        r["result"].clone()
    }

    /// A task-augmented `tools/call`; returns its Task object.
    fn create_task(&mut self, tool: &str, args: Value, task: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args, "task": task}));
        assert!(r.get("error").is_none(), "the task-augmented `{tool}` call was refused: {r}");
        let result = r.get("result").unwrap_or_else(|| panic!("the task-augmented `{tool}` call has no result: {r}"));
        let t = result.get("task").cloned().unwrap_or_else(|| {
            panic!("no CreateTaskResult: `{tool}` with `task` returned something else (is the task feature missing?): {r}")
        });
        assert!(result.get("content").is_none() && result.get("isError").is_none(), "a CreateTaskResult is not the tool result: {r}");
        assert!(t["taskId"].is_string(), "the CreateTaskResult names no taskId: {t}");
        t
    }

    /// The Task of `tasks/get`.
    fn task(&mut self, id: &str) -> Value {
        let r = self.rpc("tasks/get", json!({"taskId": id}));
        assert!(r.get("error").is_none(), "tasks/get {id} failed: {r}");
        r.pointer("/result/task").unwrap_or_else(|| panic!("tasks/get has no result.task: {r}")).clone()
    }

    fn status(&mut self, id: &str) -> String {
        let t = self.task(id);
        t["status"].as_str().unwrap_or_else(|| panic!("the task has no string status: {t}")).to_string()
    }

    /// Poll `tasks/get` until the status is one of `want`; returns every Task seen, in order.
    fn wait_status(&mut self, id: &str, want: &[&str], limit: Duration) -> Vec<Value> {
        let deadline = Instant::now() + limit;
        let mut seen: Vec<Value> = Vec::new();
        loop {
            let t = self.task(id);
            let st = t["status"].as_str().unwrap_or("").to_string();
            assert!(matches!(st.as_str(), "working" | "completed" | "failed" | "cancelled"), "unknown task status `{st}`: {t}");
            let terminal = matches!(st.as_str(), "completed" | "failed" | "cancelled");
            seen.push(t);
            if want.contains(&st.as_str()) {
                return seen;
            }
            assert!(!terminal, "the task reached `{st}` while the case waited for {want:?}: {seen:?}");
            assert!(Instant::now() < deadline, "the task is still `{st}` after {limit:?}: {seen:?}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Close stdin: the server answers EOF by exiting 0. A child that outlives its stdin by 10 s is killed and the case
    /// fails (a task thread that never ends keeps the process alive).
    fn finish(mut self) {
        drop(self.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match self.child.try_wait().unwrap() {
                Some(st) => {
                    self.reaped = true;
                    assert!(st.success(), "bspice mcp exited with {st} after its stdin closed");
                    return;
                }
                None if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
                None => panic!("bspice mcp did not exit within 10 s of its stdin closing"),
            }
        }
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        drop(self.stdin.take());
        if !self.reaped {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

/// The JSON body inside a tool result's `<untrusted-data ...>` marker.
fn data_object(result: &Value) -> Value {
    let text = body_text(result);
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("the tool result is not the JSON of the data marker ({e}): {}", clip(&text)))
}

/// The text of a tool result's first text block, without the `<untrusted-data>` marker.
fn body_text(result: &Value) -> String {
    let text = result
        .get("content")
        .and_then(Value::as_array)
        .and_then(|c| c.first())
        .and_then(|c| c.get("text"))
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("the tool result carries no text block: {result}"));
    let body = text.strip_prefix("<untrusted-data").and_then(|r| r.split_once('\n')).map(|(_, r)| r).unwrap_or(text);
    let body = body.strip_suffix("</untrusted-data>").unwrap_or(body).trim_end_matches('\n');
    body.to_string()
}

fn clip(s: &str) -> String {
    let mut t: String = s.chars().take(600).collect();
    if t.len() < s.len() {
        t.push_str(" ...");
    }
    t
}

/// Drop the related-task `_meta` from a `tasks/result` reply so it can be compared with the plain result.
fn without_meta(mut v: Value) -> Value {
    if let Some(o) = v.as_object_mut() {
        o.remove("_meta");
    }
    v
}

/// 1. A long `simulate` task works while a plain `fmea` call with a tiny `timeout` expires. The fmea call answers its
///    own timeout error exactly as it does today, and the task beside it completes with the plain run's result, byte
///    for byte. Red on the base: the fmea watchdog calls the process-wide `run_state::cancel()`, so the task's run is
///    cancelled too and the task becomes `failed` with "Simulation cancelled.".
#[test]
fn an_fmea_timeout_does_not_cancel_a_concurrent_task() {
    let _serial = serial();
    let mut m = Mcp::start("fmea-concurrent-task");
    m.result("tools/call", json!({"name": "open_circuit", "arguments": {"json": square_rc()}}));

    // The same long transient first as a plain call: it gives the length the task needs to be seen working, the exact
    // answer the task must still return, and the timeout the fmea call gets (a quarter of it).
    let sim_args = long_sim_args();
    let t0 = Instant::now();
    let plain = m.result("tools/call", json!({"name": "simulate", "arguments": sim_args.clone()}));
    let plain_time = t0.elapsed();
    assert!(plain.get("isError").is_none(), "the plain long simulate failed: {plain}");
    let timeout = timeout_for(plain_time);
    println!("case 1: plain long simulate {plain_time:?}, fmea timeout {timeout} s (a quarter of it)");

    let task = m.create_task("simulate", sim_args, json!({"ttl": 60000}));
    let id = task["taskId"].as_str().unwrap().to_string();
    assert_eq!(m.status(&id), "working", "the long simulate task works when the fmea call starts: {task}");

    // The fmea call with the derived timeout, beside the task. It must report its own timeout - and only its own work
    // must stop.
    let fmea_start = Instant::now();
    let reply = m.rpc("tools/call", json!({"name": "fmea", "arguments": fixture_fmea(FMEA_LONG_STOP, Some(FMEA_LONG_MEMORY), Some(timeout))}));
    let fmea_time = fmea_start.elapsed();
    assert!(reply.get("error").is_none(), "an fmea timeout is a tool error (isError true), not a JSON-RPC error: {reply}");
    let fmea = reply["result"].clone();
    assert_eq!(fmea["isError"], true, "the fmea call must report its timeout as a tool error: {fmea}");
    assert_eq!(
        body_text(&fmea),
        timeout_message(timeout),
        "the fmea timeout error text is unchanged (the fix stops the work through its owner, not the message)"
    );
    assert!(
        fmea_time >= Duration::from_secs_f64(timeout),
        "the fmea call answered in {fmea_time:?}, before its {timeout} s timeout: no timeout fired, the case proves nothing"
    );

    // The task beside it must finish normally, with the plain run's result (not a cancelled run's error).
    let seen = m.wait_status(&id, &["completed", "failed", "cancelled"], LIMIT);
    let done = seen.last().unwrap();
    assert_eq!(
        done["status"], "completed",
        "the fmea timeout stopped the concurrent task; the task must finish normally with its own result (base bug: the \
         watchdog's process-wide run_state::cancel() cancels every run in flight, then the task fails with \"Simulation \
         cancelled.\"): {done}"
    );
    let reply = m.rpc("tasks/result", json!({"taskId": id}));
    assert!(reply.get("error").is_none(), "the completed task answers tasks/result: {reply}");
    let got = without_meta(reply["result"].clone());
    assert_ne!(got["isError"], true, "the task's result is its run's answer, not an error: {got}");
    assert_eq!(
        serde_json::to_string(&got).unwrap(),
        serde_json::to_string(&plain).unwrap(),
        "the task's result must be the plain run's result, byte for byte (the same arguments and the same engine)"
    );
    m.finish();
}

/// 2. Two `fmea` tasks side by side, one with a tiny `timeout`: the timed-out one is `failed` with the timeout message,
///    and the other finishes with the plain call's rows and summary. Red on the base: the timed-out call's
///    process-wide cancel stops the other call's in-flight runs (rows whose diagnostic says "Simulation cancelled."),
///    or fails the whole call when its nominal run is the one in flight.
#[test]
fn an_fmea_timeout_does_not_cancel_another_fmea_run() {
    let _serial = serial();
    let mut m = Mcp::start("fmea-two-calls");

    // The plain call first: the rows/summary the surviving task must return, the length the two calls overlap on, and
    // the timeout the timed-out one gets (a quarter of that length).
    let t0 = Instant::now();
    let plain = m.result("tools/call", json!({"name": "fmea", "arguments": fixture_fmea(FMEA_STOP, None, None)}));
    let plain_time = t0.elapsed();
    assert!(plain.get("isError").is_none(), "the plain fmea call failed: {plain}");
    let baseline = data_object(&plain);
    assert_eq!(baseline["faultsPlanned"], 6, "the fixture plans six R1/R2 fault rows: {baseline}");
    assert_eq!(baseline["faultsRun"], 6, "the plain call ran the six fault rows: {baseline}");
    let timeout = timeout_for(plain_time);
    println!("case 2: plain fmea {plain_time:?}, the timed-out fmea gets {timeout} s (a quarter of it)");

    // Two tasks back to back: A times out at once, B must run its six faults beside it.
    let a = m.create_task("fmea", fixture_fmea(FMEA_LONG_STOP, Some(FMEA_LONG_MEMORY), Some(timeout)), json!({"ttl": 60000}));
    let a_id = a["taskId"].as_str().unwrap().to_string();
    assert_eq!(m.status(&a_id), "working", "the timed-out fmea task works when it is created: {a}");
    let b = m.create_task("fmea", fixture_fmea(FMEA_STOP, None, None), json!({"ttl": 60000}));
    let b_id = b["taskId"].as_str().unwrap().to_string();
    assert_ne!(b_id, a_id, "two tasks have two ids");
    assert_eq!(m.status(&b_id), "working", "the other fmea task works beside it: {b}");

    // A: failed, with the tool's own timeout error and a status message that says so.
    let seen = m.wait_status(&a_id, &["completed", "failed", "cancelled"], LIMIT);
    let a_done = seen.last().unwrap();
    assert_eq!(a_done["status"], "failed", "an fmea call whose timeout expires fails the task: {a_done}");
    let message = a_done["statusMessage"].as_str().unwrap_or_default();
    assert!(message.contains("(timeout)"), "the failed task's statusMessage says the timeout expired: {a_done}");
    let reply = m.rpc("tasks/result", json!({"taskId": a_id}));
    assert!(reply.get("error").is_none(), "the failed task keeps its result: {reply}");
    let a_result = without_meta(reply["result"].clone());
    assert_eq!(a_result["isError"], true, "the timed-out fmea call's result is the tool error: {a_result}");
    assert_eq!(body_text(&a_result), timeout_message(timeout), "the timed-out task's error text is unchanged");

    // B: completed, with the plain call's rows and summary (its own work was never stopped).
    let seen = m.wait_status(&b_id, &["completed", "failed", "cancelled"], LIMIT);
    let b_done = seen.last().unwrap();
    assert_eq!(
        b_done["status"], "completed",
        "the other fmea call's timeout stopped this task; it must finish normally (base bug: the process-wide cancel \
         stops every run in flight, so the rows are cancelled or the nominal run fails): {b_done}"
    );
    let reply = m.rpc("tasks/result", json!({"taskId": b_id}));
    assert!(reply.get("error").is_none(), "the completed fmea task answers tasks/result: {reply}");
    let b_result = without_meta(reply["result"].clone());
    assert_ne!(b_result["isError"], true, "the surviving task's result is its rows, not an error: {b_result}");
    let got = data_object(&b_result);
    assert_eq!(got["analysis"], baseline["analysis"], "the surviving task ran the plain call's analysis: {got}");
    assert_eq!(got["faultsPlanned"], baseline["faultsPlanned"], "the surviving task planned the plain call's faults: {got}");
    assert_eq!(got["faultsRun"], baseline["faultsRun"], "the surviving task ran the plain call's faults: {got}");
    assert_eq!(got["rows"], baseline["rows"], "the surviving task's rows are the plain call's rows (the same values and diagnostics)");
    assert_eq!(got["summary"], baseline["summary"], "the surviving task's summary is the plain call's: {got}");
    assert_eq!(got["nominal"], baseline["nominal"], "the surviving task's nominal measurements are the plain call's");
    // the two measured wall times in `estimate` differ run to run; every other estimate field is deterministic
    let estimate_of = |data: &Value| {
        let mut e = data["estimate"].clone();
        let o = e.as_object_mut().unwrap_or_else(|| panic!("the fmea answer has no `estimate` object: {data}"));
        for measured in ["nominalRunSec", "totalSec"] {
            assert!(o.remove(measured).is_some(), "the fmea estimate carries no measured wall time `{measured}`: {data}");
        }
        e
    };
    assert_eq!(estimate_of(&got), estimate_of(&baseline), "the surviving task's estimate is the plain call's apart from the two measured wall times");
    m.finish();
}

/// 3. Control: an `fmea` call without a timeout finishes with its six fault rows, no cancellation. Passes on the base
///    and after the fix; it proves the workload and the six rows the other cases rely on.
#[test]
fn an_fmea_call_without_a_timeout_finishes() {
    let _serial = serial();
    let mut m = Mcp::start("fmea-control");

    let t0 = Instant::now();
    let reply = m.rpc("tools/call", json!({"name": "fmea", "arguments": fixture_fmea(FMEA_STOP, None, None)}));
    let elapsed = t0.elapsed();
    assert!(reply.get("error").is_none(), "the fmea call answers with a tool result: {reply}");
    let result = reply["result"].clone();
    assert_ne!(result["isError"], true, "the fmea call without a timeout succeeds: {result}");
    let data = data_object(&result);
    assert_eq!(data["analysis"], "tran", "the fmea call ran the tran analysis: {data}");
    assert_eq!(data["faultsPlanned"], 6, "the fixture plans six R1/R2 fault rows: {data}");
    assert_eq!(data["faultsRun"], 6, "the six fault rows ran: {data}");
    let rows = data["rows"].as_array().unwrap_or_else(|| panic!("the fmea answer has no `rows` array: {data}"));
    assert_eq!(rows.len(), 6, "one row per fault: {data}");
    for row in rows {
        assert_ne!(row["severity"], 4, "no row is unjudged (severity 4) on a plain call: {row}");
        let diagnostic = row["diagnostic"].as_str().unwrap_or("");
        assert!(!diagnostic.contains("cancelled"), "no row carries a cancellation diagnostic: {row}");
    }
    // The workload the other cases derive their timeout from: it must leave room for one (the same relation, so the
    // control fails loudly if the workload is too short rather than on an absolute wall time of its own).
    let timeout = timeout_for(elapsed);
    println!("case 3: the control fmea call took {elapsed:?}; a timed call on it would get {timeout} s");
    m.finish();
}
