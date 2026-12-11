//! `tasks/cancel` stops the runs of the task it names, and only those, for `tolerance`, `temp_sweep`, `get_report` and
//! `verify_circuit`.
//!
//! Item Y2b: `stop_task_work` (`crates/bs-cli/src/mcp.rs`) asks a cancelled task's `run_state` owner
//! (`run_state::cancel_of(owner)`) and its ngspice group to stop, and those reach the runs begun on the task's own worker
//! thread. The tolerance pool, the temp-sweep runs, the report build and the verify build spread their work over threads
//! of their own, which begin their runs with no owner: so with another task working (`alone == false`) the process-wide
//! `run_state::cancel()` / `bs_ngspice::cancel()` are not used and a cancelled task's runs keep going in the background
//! (wasted CPU, late result dropped).
//!
//! Nothing the MCP surface reports tells whether a cancelled task's work stopped: `tasks/cancel` sets the status before
//! it asks the work to stop, a cancelled worker publishes no late result, and `tasks/result` answers `-32602` at once, all
//! the same on the base and after the fix. The one honest event is the server's stderr line when the cancelled worker's
//! tool call ends - the tool call returns only after every pool run and every ngspice job it began has ended:
//!
//! ```text
//! bspice mcp: task <id> stopped (its work ended)
//! ```
//!
//! (a line at both cancelled early returns of `run_task_worker`; the case below accepts `stopped` or `work ended`, so
//! either wording passes). These cases drive a real `bspice mcp` child on stdio (newline-delimited JSON-RPC 2.0), the way
//! `tests/mcp_tasks.rs` drives it, capture its stderr beside its stdout, and for each tool start two tasks of that tool:
//!
//! 1. both are `working` (the `alone == false` condition), the long one is cancelled with `tasks/cancel`;
//! 2. the cancelled task is `cancelled` in the reply and stays cancelled;
//! 3. the child logs that the cancelled task's work ended within [`LINE_BOUND`] (3 s; for the verify build a third of
//!    the ngspice time its reference measurably had left when the cancel landed, at most 2 s) - on the base the whole
//!    batch is still running then, so the line cannot come;
//! 4. the other task finishes normally, `completed`, with its own real result (not an error, not a cancellation);
//! 5. the cancelled task keeps no result (`tasks/result` is `-32602`) and the child exits within 10 s of its stdin
//!    closing.
//!
//! A control cancels the only working task of `tolerance`: the alone path already stopped the work through the
//! process-wide stop on the base, so the control passes as soon as the diagnostic line exists (and after the fix it passes
//! through the owner stop); it proves the workloads and the cancel path.
//!
//! Every case first runs its "other" workload as a plain (non-task) call, timed: how long that work takes is the stop's
//! calibration, so the cancel lands in its first part and enough of its work is still to come when the cancel lands. The
//! workloads are sized in the dev profile measured on this machine (a transient step is about 4 us; the pools run on the
//! two threads the child is given): the cancel lands after the one run the worker thread begins itself (the tolerance
//! nominal, the report's tolerance nominal, the verify transient - all of which the owner already reaches on the base)
//! and the batch left behind is 3.5-11 s.
//!
//! No stop or floor is a wall time read from this machine: the stop is at most two fifths of the other workload's
//! measured plain run (three fifths of its work still to come), and the case then checks on the task itself that it
//! really finished with at least twice the wait still unknown when it started. A faster machine shrinks both the
//! workload and the stop, so the case keeps cancelling in the same part of the work; a machine much faster than this one
//! fails loudly with "the task finished before the cancel", never passes silently.
//!
//! The quick profile the tiers run is about 5x faster than dev, so every run count below is picked by profile
//! (`cfg!(debug_assertions)`): the dev profile keeps the values the cases were measured with, the quick profile gets the
//! longer ones that keep the same seconds on the wall clock. The bounds ([`LINE_BOUND`], [`BOUND`], ...) stay the same
//! in both profiles.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Longest wait for any answer: a hung child fails the case instead of hanging the suite (each MCP child stays under
/// 120 s).
const LIMIT: Duration = Duration::from_secs(120);
/// The other task's work is done with when the cancel lands: the stop is at most this part of the other workload's
/// measured plain run, so at least the rest of its work is still to come when the cancel lands. Two fifths is set from
/// the stops this case was measured at: the control's fixed 2.6 s stop of a 5.635 s plain pool was 0.46 of it and the
/// old absolute 600 ms floor of a 300 ms stop was twice it. No wall time: a faster machine moves the workload and the
/// stop together, a loaded one leaves the stop where the fixed value was and only makes the workload longer.
const STOP_NUMERATOR: u32 = 2;
/// See [`STOP_NUMERATOR`].
const STOP_DENOMINATOR: u32 = 5;
/// How long the cancelled worker may take to log that its work ended: the proof's bound. On the base the batch left
/// behind runs 3.5-11 s (the verify build's ngspice reference ~5 s), so the line cannot arrive inside it.
const LINE_BOUND: Duration = Duration::from_secs(3);
/// [`LINE_BOUND`] for `verify_circuit`: its leftover is the ngspice reference of the cancelled transient. No absolute
/// `ng_ms` floor is trusted for it: the plain run's measured reference minus the time the cancelled task itself had
/// already spent before the cancel is the time the reference had left, and the cancelled call must log its end in a
/// third of that. This cap is the most it may take even when the leftover is larger.
const LINE_BOUND_VERIFY: Duration = Duration::from_secs(2);
/// The least time the cancelled verify's ngspice reference must provably have had left when the cancel landed: it is
/// derived per run from the plain run's `ng_ms` and the task's own before-cancel time (see [`two_tasks`]), not from an
/// absolute reference length. The 3 s transient measures 4.6-10 s of ngspice here, so this floor sits 2-4x below it; a
/// machine fast enough to go under it fails loudly with the numbers, it never lets a still-running reference pass.
///
/// The old absolute `ng_ms` floor was the flake and did not even prove the stop: 2305 ms was measured under the 2500 ms
/// assertion, and 2500 ms with a 1 s cancel wait leaves 1.5 s, less than the old 2 s bound, so a reference still running
/// could fit inside it. A measured leftover cannot.
const MIN_LEFTOVER: Duration = Duration::from_millis(1500);
/// The other task must finish within this long of its creation: it is `working` when the cancel arrives and its answer is
/// checked afterwards. (It is not part of the proof of the stop; the bound for that is [`LINE_BOUND`].)
const BOUND: Duration = Duration::from_secs(15);
/// How long after both tasks are created the long one is cancelled: the tool has begun its own runs then (the plain
/// workload is seconds long, the one run on the worker thread takes 0.19-0.76 s or, for verify, is still stepping).
/// This is the most the wait may be: when the other workload's measured plain run is shorter than this assumes (a
/// faster machine), the wait shrinks to [`STOP_NUMERATOR`]/[`STOP_DENOMINATOR`] of it instead, so the cancel keeps
/// landing in the same part of the work.
const START_WAIT: Duration = Duration::from_millis(300);
// The workload sizes, by profile. The dev profile keeps the values the cases were measured with; the quick profile the
// tiers run is about 5x faster, so its values are longer and keep the same wall-clock length. See the module header.

/// The tolerance workload's transient stops. Dev: the long task runs 60 Monte Carlo runs of 50 ms (30 rounds on the
/// child's two threads, about 5.9 s, the cancel at 300 ms leaves 29) and the other 10 runs of 100 ms (about 2.3 s).
/// Quick: both 400 ms, so the pool stays seconds long and the other run is a real pool there.
const TOL_LONG_STOP: &str = if cfg!(debug_assertions) { "50m" } else { "400m" };
const TOL_OTHER_STOP: &str = if cfg!(debug_assertions) { "100m" } else { "400m" };
/// The tolerance control's stop: two Monte Carlo runs of a 500 ms transient are its whole pool in the dev profile (both
/// in flight when the cancel lands at 2.6 s, after the nominal and before the pool end); 10 s in the quick profile, where
/// 500 ms would end the pool before the cancel.
const TOL_CONTROL_STOP: &str = if cfg!(debug_assertions) { "500m" } else { "10000m" };
/// The saved transient of the `get_report` circuits (seconds), which the report build's tolerance section repeats: 200 ms
/// in the dev profile (the long task's nominal run ends before the 1.15 s cancel and its 30-run pool keeps going); 1 s in
/// the quick profile, where a 200 ms run would be a pool of too little work.
const REPORT_TRAN_STOP: f64 = if cfg!(debug_assertions) { 0.2 } else { 1.0 };
/// The saved transient of the other `verify_circuit` task (seconds): 200 ms in the dev profile; 800 ms in the quick
/// profile the tiers run, so its plain call is a real verify against the measured stop.
const VERIFY_OTHER_TRAN_STOP: f64 = if cfg!(debug_assertions) { 0.2 } else { 0.8 };
/// The saved transient of the long `verify_circuit` task (seconds), 1 us maximum step. It is twice the old 1.5 s so its
/// ngspice reference is long by construction: the case derives its bound from the measured reference, and the floor it
/// must clear ([`MIN_LEFTOVER`]) sits well below what this deck measures even on a busy machine.
const VERIFY_LONG_TRAN_STOP: f64 = 3.0;
/// The threads the child's pools may use: two, so every pool really runs side by side on any machine with two cores and
/// the batch lengths below are the same everywhere (`BSPICE_THREADS` is read by `bs-engine`'s thread setting).
const CHILD_THREADS: &str = "2";
/// One case at a time: the cases compare lengths with each other and several children computing at once would make them
/// noisy.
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
    let d = std::env::temp_dir().join(format!("bs-mcp-task-cancel-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for sub in ["config/BetterSPICE/parts", "examples", "work"] {
        std::fs::create_dir_all(d.join(sub)).unwrap();
    }
    d
}

/// The transient every workload runs: a 1 kHz square, 1 V, into a 1 k / 100 nF low-pass with 5 % / 10 % parts.
fn square_rc() -> Value {
    json!({"bsc": 1, "name": "square-rc", "parts": [
        {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]], "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000, "tol": 5}},
        {"id": "C1", "type": "cap", "pins": [[10, 0], [10, 10]], "p": {"c": 100e-9, "tol": 10}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// The same circuit with a saved transient setup (`stop` and `max_step` in seconds): the verify build runs the
/// transient the circuit file has a setup for.
fn square_rc_with_tran(stop: f64, max_step: f64) -> Value {
    let mut doc = square_rc();
    doc["sim"] = json!({"simulate": {"stop": stop, "maxStep": max_step}});
    doc
}

/// The same circuit with a saved transient setup and a saved tolerance analysis (`sim.tol`, the block the report build's
/// tolerance section runs): `runs` Monte Carlo runs of that transient, at most `tolerance::MAX_JOBS` of them at a time.
fn square_rc_with_tol(stop: f64, max_step: f64, runs: u32, seed: u32) -> Value {
    let mut doc = square_rc();
    doc["sim"] = json!({
        "simulate": {"stop": stop, "maxStep": max_step},
        "tol": {"mode": "mc", "runs": runs, "seed": seed, "base": "tran"},
    });
    doc
}

/// The measurement every Monte Carlo or sweep run is judged by (a final value of the output), so the answer carries a
/// real number per run.
fn vout() -> Value {
    json!([{"name": "Vout", "kind": "final", "signal": "V(OUT)"}])
}

/// The path a report of this case writes: in the child's working folder (the sandbox's `work`).
fn report_out(case: &str, which: &str) -> String {
    std::env::temp_dir().join(format!("bs-mcp-task-cancel-{case}-{}", std::process::id())).join("work").join(format!("{which}.html")).to_string_lossy().to_string()
}

/// A `bspice mcp` child on stdio, with a reader thread for each stream so every wait has a limit. The stderr lines are
/// kept (the last [`STDERR_KEPT`]) for the messages of the cases, and handed out one by one for the waits.
struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    stderr: Receiver<String>,
    stderr_seen: Arc<Mutex<Vec<String>>>,
    id: i64,
    /// The child has been reaped (so `Drop` must not kill it again).
    reaped: bool,
}

/// How many stderr lines a case keeps to report them when a wait fails.
const STDERR_KEPT: usize = 200;

impl Mcp {
    fn start(name: &str) -> Mcp {
        let dir = sandbox(name);
        let cfg = dir.join("config");
        let mut child = Command::new(bin())
            .arg("mcp")
            .env("BSPICE_PORT", "1")
            .env("BSPICE_HEADLESS", "1")
            .env("BSPICE_PSPICE", "off")
            .env("BSPICE_THREADS", CHILD_THREADS)
            .env("BSPICE_AGENT_TOKEN", dir.join("agent-token"))
            .env("BSPICE_EXAMPLES", dir.join("examples"))
            .env("APPDATA", &cfg)
            .env("XDG_CONFIG_HOME", &cfg)
            .current_dir(dir.join("work"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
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
        let (etx, stderr_rx) = mpsc::channel();
        let seen: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let seen2 = seen.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines() {
                match line {
                    Ok(l) => {
                        {
                            let mut s = seen2.lock().unwrap_or_else(|e| e.into_inner());
                            if s.len() == STDERR_KEPT {
                                s.remove(0);
                            }
                            s.push(l.clone());
                        }
                        if etx.send(l).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
        let mut m = Mcp { child, stdin: Some(stdin), lines, stderr: stderr_rx, stderr_seen: seen, id: 0, reaped: false };
        let init = m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "task-cancel-owners-test", "version": "0"}}));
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
            if v.get("method").and_then(Value::as_str).is_some() {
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

    /// A plain `tools/call` that must succeed; returns the CallToolResult.
    fn call(&mut self, tool: &str, args: Value) -> Value {
        let r = self.result("tools/call", json!({"name": tool, "arguments": args}));
        assert_ne!(r["isError"], true, "the plain `{tool}` call failed: {r}");
        r
    }

    fn open(&mut self, doc: Value) {
        self.call("open_circuit", json!({"json": doc}));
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

    /// The stderr lines the child wrote, for a failure message.
    fn stderr_tail(&self) -> String {
        let s = self.stderr_seen.lock().unwrap_or_else(|e| e.into_inner());
        s.iter().cloned().collect::<Vec<_>>().join("\n")
    }

    /// Wait until the child logs that the work of task `id` ended; fails with the stderr tail after `bound`.
    ///
    /// The line the server writes at a cancelled worker's early return (`mcp.rs`'s `run_task_worker`) is the one honest
    /// event that says a cancelled tool call returned - for these four tools that means every pool run and every ngspice
    /// job the call began has ended. Both wordings pass ("stopped" and "work ended"), so the line's exact text stays the
    /// builder's choice.
    fn wait_work_ended(&mut self, id: &str, bound: Duration) {
        let deadline = Instant::now() + bound;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.stderr.recv_timeout(left) {
                Ok(line) => {
                    if line.contains(&format!("task {id} ")) && (line.contains("stopped") || line.contains("work ended")) {
                        println!("case: the child logged the cancelled task's end {bound:?} bound, line: {line}");
                        return;
                    }
                }
                Err(_) => panic!(
                    "the child did not log that the cancelled task {id}'s work ended within {bound:?}: its tool call is \
                     still running (the batch the tool spread over its own threads runs on - base bug: `stop_task_work` \
                     reaches only the runs of the task's own worker thread, so with another task working, alone == false, \
                     the process-wide stop is not used). Captured stderr:\n{}\n",
                    self.stderr_tail()
                ),
            }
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

/// The JSON body inside a tool result's `<untrusted-data ...>` marker.
fn data_object(result: &Value) -> Value {
    let text = body_text(result);
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("the tool result is not the JSON of the data marker ({e}): {}", clip(&text)))
}

fn clip(s: &str) -> String {
    let mut t: String = s.chars().take(600).collect();
    if t.len() < s.len() {
        t.push_str(" ...");
    }
    t
}

/// The `result` of a `tasks/result` reply without its related-task `_meta`, so it can be compared with a plain call's.
fn without_meta(mut v: Value) -> Value {
    if let Some(o) = v.as_object_mut() {
        o.remove("_meta");
    }
    v
}

/// The data of a completed task must carry no cancellation anywhere (a run that was stopped says "Simulation
/// cancelled.").
fn assert_not_cancelled(data: &Value, what: &str) {
    let text = data.to_string();
    assert!(!text.contains("cancelled") && !text.contains("canceled"), "the {what} answer carries a cancellation: {}", clip(&text));
}

// ------------------------------------------------------------------------------------------------ the case shapes

/// The two workloads of one two-task case and the documents they read (the report and the verify build run what the
/// circuit file has a setup for, so the two tasks need their own document).
struct Workload {
    /// The case's sandbox name (it also names the temp folder).
    name: &'static str,
    /// The tool of both tasks.
    tool: &'static str,
    /// The long task's arguments and the document it reads.
    long: Value,
    long_doc: Value,
    /// The other task's arguments and the document it reads.
    other: Value,
    other_doc: Value,
    /// How long the cancelled worker may take to log that its work ended.
    line_bound: Duration,
    /// The most the cancel of the long task waits after the two tasks were created; when the other workload's measured
    /// plain run is shorter than this assumes, two fifths of it is used instead (see [`two_tasks`]).
    start_wait: Duration,
    /// Run the long task's workload plainly first: its measured ngspice reference and the time the task itself had
    /// spent before the cancel give the bound for the cancelled work (see [`two_tasks`]).
    long_baseline: bool,
}

/// The result checks of the other task: it must be the same answer its plain call gave, or say the same about it.
type OtherCheck = fn(&Value, &Value);

/// One case for one tool: two tasks of that tool work, the long one is cancelled, and only its runs stop.
///
/// The shape: the other workload as a plain call first (timed, kept as the answer the other task must give), the long
/// task, the other task, both `working` at the cancel, the cancel, the "work ended" line within the bound, and the other
/// task's own answer.
fn two_tasks(w: Workload, check_other: OtherCheck) {
    let _serial = serial();
    let mut m = Mcp::start(w.name);

    // 1. the other workload as a plain call: its length (the case needs it to overlap the cancel) and its answer
    m.open(w.other_doc.clone());
    let t0 = Instant::now();
    let baseline = m.call(w.tool, w.other.clone());
    let baseline_time = t0.elapsed();
    assert!(!baseline.get("isError").is_some_and(|e| e == true), "the plain `{tool}` baseline failed: {baseline}", tool = w.tool);
    // the verify build's leftover after a cancel is its ngspice reference: measure it on a plain run here; the task's
    // own before-cancel time (step 3) turns it into the bound the cancelled call must beat
    let mut long_ng_ms = None;
    if w.long_baseline {
        m.open(w.long_doc.clone());
        let plain = m.call(w.tool, w.long.clone());
        assert_ne!(plain["isError"], true, "the plain long `{}` baseline failed: {plain}", w.tool);
        let data = data_object(&plain);
        let tran = data["analyses"].as_array().and_then(|a| a.iter().find(|x| x["kind"] == "tran")).unwrap_or_else(|| panic!("the plain long `{}` run compared no transient: {data}", w.tool));
        let ng_ms = tran["ng_ms"].as_f64().unwrap_or(0.0);
        assert!(
            ng_ms > 0.0,
            "the plain long `{tool}` run measured no ngspice reference time (`ng_ms` is {ng_ms}): {data}",
            tool = w.tool
        );
        long_ng_ms = Some(ng_ms);
    }
    // The stop, derived from this run's own measurements: where the fixed value is earlier than two fifths of the other
    // workload's plain run, it stays (that is where the cases cancel on this machine and after the long task's own runs
    // have begun); where the workload is shorter than that (a machine faster than this one), the stop is two fifths of
    // it, so three fifths of the work the other task's answer is compared from is still to come when the cancel lands.
    // For the verify build the same bound is applied to its measured ngspice reference, so the cancel cannot land after
    // the reference has ended either.
    let mut start_wait = w.start_wait.min(baseline_time * STOP_NUMERATOR / STOP_DENOMINATOR);
    if let Some(ng_ms) = long_ng_ms {
        start_wait = start_wait.min(Duration::from_secs_f64(ng_ms / 1e3 * f64::from(STOP_NUMERATOR) / f64::from(STOP_DENOMINATOR)));
    }
    println!(
        "case {}: plain `{}` other {baseline_time:?}{}, cancel at {start_wait:?} (fixed cap {:?})",
        w.name,
        w.tool,
        long_ng_ms.map(|ms| format!(", plain long reference {ms} ms")).unwrap_or_default(),
        w.start_wait
    );

    // 2. the two tasks, created back to back
    m.open(w.long_doc.clone());
    let long_requested = Instant::now();
    let long = m.create_task(w.tool, w.long.clone(), json!({"ttl": 120000}));
    let long_id = long["taskId"].as_str().unwrap().to_string();
    assert_eq!(long["status"], "working", "a new `{}` task is working: {long}", w.tool);
    m.open(w.other_doc.clone());
    let other = m.create_task(w.tool, w.other.clone(), json!({"ttl": 120000}));
    let other_id = other["taskId"].as_str().unwrap().to_string();
    assert_ne!(other_id, long_id, "two tasks have two ids");
    assert_eq!(other["status"], "working", "the other `{}` task is working when it is created: {other}", w.tool);
    let other_start = Instant::now();

    // 3. both working, then the long one is cancelled (alone == false: the other task is still working)
    std::thread::sleep(start_wait);
    assert_eq!(
        m.status(&long_id),
        "working",
        "the long `{}` task finished before the cancel: raise its stop time for this machine",
        w.tool
    );
    assert_eq!(m.status(&other_id), "working", "the other `{}` task finished before the cancel: raise its stop time", w.tool);
    // how long the long task can have lived before the cancel: measured from the request that created it, so the
    // reference cannot have run longer than this (step 4)
    let before_cancel = long_requested.elapsed();
    let cancel_reply = m.rpc("tasks/cancel", json!({"taskId": long_id}));
    assert!(cancel_reply.get("error").is_none(), "tasks/cancel of the working task failed: {cancel_reply}");
    assert_eq!(cancel_reply["result"]["task"]["taskId"], long_id.as_str(), "the reply names the cancelled task: {cancel_reply}");
    assert_eq!(cancel_reply["result"]["task"]["status"], "cancelled", "a cancelled task is `cancelled` in the reply: {cancel_reply}");
    assert_eq!(m.status(&long_id), "cancelled", "a cancelled task stays cancelled");
    let cancel_at = Instant::now();

    // 4. the bound: the cancelled task's work ends inside it. For the verify build the plain run measured the ngspice
    // reference, and `before_cancel` measured how much of the task's life went by, so the difference is a floor on how
    // much longer a reference that was NOT stopped keeps the cancelled call alive; a third of it (and at most the cap)
    // is the bound, so no machine speed makes a still-running reference fit inside it.
    let line_bound = match long_ng_ms {
        Some(ng_ms) => {
            let leftover = Duration::from_secs_f64(ng_ms / 1e3).saturating_sub(before_cancel);
            assert!(
                leftover >= MIN_LEFTOVER,
                "the cancelled `{tool}` task's ngspice reference would have had {leftover:?} left after the cancel (a \
                 plain run took {ng_ms} ms, and the task lived {before_cancel:?} before the cancel): under \
                 {MIN_LEFTOVER:?} a stopped reference cannot be told from one still running. Raise the transient's stop \
                 or lower its maximum step for this machine.",
                tool = w.tool
            );
            let bound = w.line_bound.min(leftover / 3);
            println!(
                "case {}: plain ngspice reference {ng_ms} ms, {before_cancel:?} before the cancel, {leftover:?} left; \
                 the cancelled call must log its end within {bound:?}",
                w.name
            );
            bound
        }
        None => w.line_bound,
    };
    m.wait_work_ended(&long_id, line_bound);
    println!("case {}: the cancelled task's work ended {:?} after the cancel", w.name, cancel_at.elapsed());

    // 5. the other task: completed, with its own real answer
    let seen = m.wait_status(&other_id, &["completed", "failed", "cancelled"], LIMIT);
    let done = seen.last().unwrap();
    let other_time = other_start.elapsed();
    assert_eq!(
        done["status"],
        "completed",
        "the other `{}` task was stopped by the cancel of the task beside it; it must finish normally with its own \
         result: {done}",
        w.tool
    );
    assert!(other_time <= BOUND, "the other `{}` task finished {other_time:?} after it was created, past {BOUND:?}", w.tool);
    // The overlap proof, measured on the task itself: it ran for more than twice the wait, so the cancel landed before
    // half of its work was done and there was work in flight to be compared from. This replaces the fixed 600 ms floor
    // of the plain call (a wall time from this machine): the multiple 2 is that old floor over the old 300 ms stop, and
    // both sides here are measured in this run.
    assert!(
        other_time >= start_wait * 2,
        "the other `{}` task finished {other_time:?} after it was created, less than twice the {start_wait:?} the cancel \
         waited: the cancel did not land in the first half of its work, so work in flight cannot be told from work that \
         had already finished. Raise its stop time for this machine.",
        w.tool
    );
    println!("case {}: the other task ran {other_time:?} against the {start_wait:?} stop", w.name);
    let reply = m.rpc("tasks/result", json!({"taskId": other_id}));
    assert!(reply.get("error").is_none(), "the completed task answers tasks/result: {reply}");
    let gotten = without_meta(reply["result"].clone());
    assert_ne!(gotten["isError"], true, "the other task's result is its tool's answer, not an error: {gotten}");
    assert_not_cancelled(&data_object(&gotten), &format!("other `{}` task's", w.tool));
    check_other(&gotten, &baseline);

    // 6. nothing of the cancelled task is published late, and the child ends with its stdin
    let r = m.rpc("tasks/result", json!({"taskId": long_id}));
    assert_eq!(r.pointer("/error/code").and_then(Value::as_i64), Some(-32602), "a cancelled task keeps no result: {r}");
    assert_eq!(m.status(&long_id), "cancelled", "the cancelled task never becomes completed or failed");
    m.finish();
}

/// The control: the only working task is cancelled, and the child logs that its work ended. The alone path already
/// stopped the work on the base (through the process-wide stop), so this passes as soon as the diagnostic line exists;
/// after the fix it passes through the owner stop.
///
/// The stop is derived from the same run: the workload is first run plainly and timed, and the cancel lands at two
/// fifths of that (or at the fixed value, whichever is earlier), so the work is still in flight when the cancel lands
/// on any machine instead of only when a fixed wall time happens to fall inside it.
fn one_task(name: &str, doc: Value, tool: &str, args: Value, start_wait: Duration, line_bound: Duration) {
    let _serial = serial();
    let mut m = Mcp::start(name);
    m.open(doc);
    let t0 = Instant::now();
    let _ = m.call(tool, args.clone());
    let plain_time = t0.elapsed();
    let stop = start_wait.min(plain_time * STOP_NUMERATOR / STOP_DENOMINATOR);
    println!("control {name}: plain `{tool}` {plain_time:?}, cancel at {stop:?} (fixed cap {start_wait:?})");
    let task = m.create_task(tool, args, json!({"ttl": 120000}));
    let id = task["taskId"].as_str().unwrap().to_string();
    assert_eq!(task["status"], "working", "a new `{tool}` task is working: {task}");
    std::thread::sleep(stop);
    assert_eq!(m.status(&id), "working", "the only `{tool}` task finished before the cancel: raise its stop time for this machine");
    let cancel_reply = m.rpc("tasks/cancel", json!({"taskId": id}));
    assert!(cancel_reply.get("error").is_none(), "tasks/cancel of the working task failed: {cancel_reply}");
    assert_eq!(cancel_reply["result"]["task"]["status"], "cancelled", "a cancelled task is `cancelled` in the reply: {cancel_reply}");
    let cancel_at = Instant::now();
    m.wait_work_ended(&id, line_bound);
    println!("control {name}: the cancelled task's work ended {:?} after the cancel", cancel_at.elapsed());
    assert_eq!(m.status(&id), "cancelled", "the cancelled task stays cancelled");
    // the server is still healthy after the cancel
    let gc = m.call("get_circuit", json!({}));
    assert!(gc["content"].is_array(), "a plain call answers after the cancel: {gc}");
    m.finish();
}

// ------------------------------------------------------------------------------------------------ the four tools

/// `tolerance`: the Monte Carlo pool of the engine's tolerance analysis. The nominal run belongs to the task's worker
/// thread (the owner reaches it on the base too); the pool's runs begin on threads of their own. The long task runs 60
/// runs of a 50 ms transient in the dev profile: on the child's two threads that is 30 rounds, about 5.9 s, and the
/// cancel at 300 ms leaves 29 rounds. The other task runs 10 runs of a 100 ms transient (about 2.3 s). The quick profile
/// the tiers run uses 400 ms for both ([`TOL_LONG_STOP`], [`TOL_OTHER_STOP`]), which keeps the same seconds there.
#[test]
fn cancelling_a_tolerance_task_stops_its_runs_and_not_the_other_task() {
    two_tasks(Workload {
            name: "tolerance-two-tasks",
            tool: "tolerance",
            long: json!({"analysis": "tran", "mode": "mc", "runs": 60, "seed": 7, "stop": TOL_LONG_STOP, "maxStep": "1u", "measurements": vout()}),
            long_doc: square_rc(),
            other: json!({"analysis": "tran", "mode": "mc", "runs": 10, "seed": 11, "stop": TOL_OTHER_STOP, "maxStep": "1u", "measurements": vout()}),
            other_doc: square_rc(),
            line_bound: LINE_BOUND,
            start_wait: START_WAIT,
            long_baseline: false,
        },
        |gotten, baseline| {
            assert_eq!(
                serde_json::to_string(gotten).unwrap(),
                serde_json::to_string(baseline).unwrap(),
                "the other tolerance task's answer must be its plain call's answer, byte for byte (same seed, same arguments)"
            );
            let data = data_object(gotten);
            assert_eq!(data["analysis"], "tran", "the other tolerance task ran the transient: {data}");
            assert_eq!(data["runs"], 10, "the other tolerance task ran its ten Monte Carlo runs: {data}");
            assert_eq!(data["failedRuns"], 0, "no run of the other tolerance task failed: {data}");
        },
    );
}

/// The control: the only `tolerance` task is cancelled. Two runs of a 500 ms transient are its whole pool in the dev
/// profile, both in flight when the cancel lands in the pool phase (2.6 s: after the nominal, before the pool ends), so
/// the alone path's process-wide stop reaches every one of them on the base. The quick profile the tiers run uses 10 s
/// ([`TOL_CONTROL_STOP`]), where 500 ms would end the pool before the cancel.
#[test]
fn cancelling_the_only_tolerance_task_stops_it() {
    one_task(
        "tolerance-control",
        square_rc(),
        "tolerance",
        json!({"analysis": "tran", "mode": "mc", "runs": 2, "seed": 7, "stop": TOL_CONTROL_STOP, "maxStep": "1u", "measurements": vout()}),
        Duration::from_millis(2600),
        LINE_BOUND,
    );
}

/// `temp_sweep`: every run of the sweep begins on a thread of its own (one run per temperature, side by side); nothing
/// of the call runs on the task's worker thread. The long task sweeps twelve temperatures over a 500 ms transient (about
/// 1.9 s a run, six rounds on the child's two threads, about 11 s); the other four over a 300 ms transient (about 2.3 s).
#[test]
fn cancelling_a_temp_sweep_task_stops_its_runs_and_not_the_other_task() {
    two_tasks(Workload {
            name: "temp-sweep-two-tasks",
            tool: "temp_sweep",
            long: json!({"analysis": "tran", "temps": [-40, -20, 0, 25, 50, 75, 100, 125, 150, 175, 200, 220], "stop": "500m", "maxStep": "1u", "measurements": vout()}),
            long_doc: square_rc(),
            other: json!({"analysis": "tran", "temps": [-40, 25, 85, 125], "stop": "300m", "maxStep": "1u", "measurements": vout()}),
            other_doc: square_rc(),
            line_bound: LINE_BOUND,
            start_wait: START_WAIT,
            long_baseline: false,
        },
        |gotten, baseline| {
            assert_eq!(
                serde_json::to_string(gotten).unwrap(),
                serde_json::to_string(baseline).unwrap(),
                "the other sweep's answer must be its plain call's answer, byte for byte (same temperatures)"
            );
            let data = data_object(gotten);
            assert_eq!(data["analysis"], "tran", "the other sweep ran the transient: {data}");
            assert_eq!(data["sweep"], "temperature", "the other sweep swept the temperature: {data}");
            let runs = data["runs"].as_array().unwrap_or_else(|| panic!("the other sweep answer has no runs: {data}"));
            assert_eq!(runs.len(), 4, "the other sweep ran its four temperatures: {data}");
            for run in runs {
                assert_eq!(run["summary"]["analysis"], "tran", "a run of the other sweep is a transient: {run}");
                assert!(run["summary"]["points"].as_u64().unwrap_or(0) > 1000, "a run of the other sweep kept its points: {run}");
            }
        },
    );
}

/// `get_report`: the report build runs the analyses the circuit has a setup for on the task's worker thread, and the
/// tolerance section it has a setup for (`sim.tol`) on a pool of its own. The long task's circuit has a 200 ms transient
/// and 30 Monte Carlo runs of it in the dev profile: the nominal run (0.76 s) is done before the cancel (1.15 s) and 14
/// rounds of two runs (about 11 s) remain. The other task's circuit has the same transient and six runs (about 3 s). The
/// quick profile the tiers run uses a 1 s transient for both ([`REPORT_TRAN_STOP`]), which keeps the same seconds there.
#[test]
fn cancelling_a_get_report_task_stops_its_runs_and_not_the_other_task() {
    two_tasks(Workload {
            name: "get-report-two-tasks",
            tool: "get_report",
            long: json!({"out": report_out("get-report-two-tasks", "long"), "sections": ["tol"], "maxChars": 300}),
            long_doc: square_rc_with_tol(REPORT_TRAN_STOP, 1e-6, 30, 3),
            other: json!({"out": report_out("get-report-two-tasks", "other"), "sections": ["tol"], "maxChars": 300}),
            other_doc: square_rc_with_tol(REPORT_TRAN_STOP, 1e-6, 6, 5),
            line_bound: LINE_BOUND,
            start_wait: Duration::from_millis(1150),
            long_baseline: false,
        },
        |gotten, _baseline| {
            let data = data_object(gotten);
            assert!(data["bytes"].as_u64().unwrap_or(0) > 1000, "the other report was written with content: {data}");
            let out = data["out"].as_str().unwrap_or_else(|| panic!("the other report names no file: {data}"));
            let written = std::fs::metadata(out).unwrap_or_else(|e| panic!("the other report's file {out} is missing: {e}"));
            assert_eq!(written.len(), data["bytes"].as_u64().unwrap(), "the other report's file holds what the answer says: {data}");
        },
    );
}

/// `verify_circuit`: the verify build runs each analysis of its spec on the task's worker thread (owned on the base too)
/// and its ngspice reference on a thread of its own (no owner, no job scope) in this process. The long task verifies a
/// circuit whose saved transient is 3 s (about 3 million steps: the reference measures 4.6-10 s here) - the case derives
/// its bound from that per-run measurement ([`MIN_LEFTOVER`]) instead of an absolute `ng_ms` floor, which flaked at
/// 2305 ms and left less time than the bound it was meant to protect; the other task verifies one whose saved transient
/// is 200 ms in the dev profile and 800 ms in the quick profile the tiers run ([`VERIFY_OTHER_TRAN_STOP`], and its
/// measured plain run calibrates the stop like every other case's).
#[test]
fn cancelling_a_verify_task_stops_its_runs_and_not_the_other_task() {
    bs_ngspice::require_ngspice!();
    two_tasks(Workload {
            name: "verify-two-tasks",
            tool: "verify_circuit",
            long: json!({}),
            long_doc: square_rc_with_tran(VERIFY_LONG_TRAN_STOP, 1e-6),
            other: json!({}),
            other_doc: square_rc_with_tran(VERIFY_OTHER_TRAN_STOP, 1e-6),
            line_bound: LINE_BOUND_VERIFY,
            start_wait: Duration::from_millis(1000),
            long_baseline: true,
        },
        |gotten, baseline| {
            let data = data_object(gotten);
            let base = data_object(baseline);
            assert_eq!(data["pass"], true, "the other verify passed: {data}");
            let kinds = |d: &Value| d["analyses"].as_array().map(|a| a.iter().filter_map(|x| x["kind"].as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default();
            assert_eq!(kinds(&data), kinds(&base), "the other verify compared the analyses its plain call compared: {data}");
            let analyses = data["analyses"].as_array().unwrap_or_else(|| panic!("the other verify answer has no analyses: {data}"));
            let tran = analyses.iter().find(|a| a["kind"] == "tran").unwrap_or_else(|| panic!("the other verify compared a transient: {data}"));
            assert_eq!(tran["pass"], true, "the other verify's transient comparison passed: {tran}");
            assert!(tran["signals"].as_array().is_some_and(|s| !s.is_empty()), "the other verify compared its signals: {tran}");
        },
    );
}
