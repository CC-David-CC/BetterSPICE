//! MCP elicitation (tracker item M2): the server asks the client for the circuit a run tool needs.
//!
//! Tests first, through a real `bspice mcp` child on stdio (newline-delimited JSON-RPC 2.0), the same harness as
//! `mcp_tasks.rs`. On `915d062e8` the server never sends a request and never reads `clientCapabilities` (`handle_in`
//! answers a client response with `None`), so every case below fails: they are the red-first proof for the M2 builder.
//!
//! # The wire contract (the M2 builder implements exactly this)
//!
//! Where the MCP page leaves a choice open, the choice is written here and asserted by a case. Nothing else about the
//! server changes: a `tools/call` that does not need input answers as today, byte for byte, and a client that never
//! declares elicitation sees today's refusals (with the clearer words of section 5 when a run tool has no circuit).
//!
//! ## 1. The capability (client side)
//!
//! `elicitation` is a **client** capability. A client declares form mode in `initialize` (2025-06-18 era):
//!
//! ```json
//! {"jsonrpc":"2.0","id":1,"method":"initialize","params":{
//!   "protocolVersion":"2025-06-18","capabilities":{"elicitation":{}},
//!   "clientInfo":{"name":"mcp-elicit-test","version":"0"}}}
//! ```
//!
//! The server stores that declaration for the session and asks the client only when it is there. The server's own
//! `capabilities` object does not grow an `elicitation` member: asking is the client's choice, not the server's
//! offer. The modern `2026-07-28` era carries the same declaration per request in
//! `_meta["io.modelcontextprotocol/clientCapabilities"].elicitation`; these cases drive the 2025-06-18 era, but the
//! server should honour the modern one the same way (not asserted here).
//!
//! ## 2. When the server asks
//!
//! The circuit tools that need a document and answer with an error today when none is open: `simulate`,
//! `run_analysis` (the same call), `tolerance`, `temp_sweep`, `fmea` (when it has no `path`), `get_report`,
//! `get_derating` and `verify_circuit`. A `tools/call` for one of them with **no document open in the session** (and,
//! for `fmea`, **no non-empty `path` argument**) needs input:
//!
//! - if the client declared `elicitation`, the server sends one `elicitation/create` request (section 3) before it
//!   answers the `tools/call`, and the tool does not run while the question is open;
//! - if the client did not, the tool answers at once with today's error plus the sentence of section 5 (it is never
//!   asked, and no silent default is used).
//!
//! `measure` is **not** in that set: with no results its missing input is a simulation, which a file path cannot
//! provide, so it keeps today's error and is never asked (a case pins that).
//! With an open document, or with `fmea`'s explicit `path`, there is nothing to ask: the tool runs exactly as today;
//! the explicit path opens that file first, as `open_circuit {path}` does (document and path; last result cleared).
//! The preflight is shared, so every tool of the set asks the same question; these cases pin `simulate`, `fmea` and
//! `tolerance`, and the no-ask side for an open document, `fmea`'s path and `measure`.
//!
//! A second, separate question: a tool that would **overwrite an existing file** asks for confirmation first when
//! the client declared elicitation (the overwrite half of the proof).
//! `get_report` with an existing explicit `out` is the case here: the `confirm` form of section 3b, accept only with
//! `confirm: true`, and a path this session was allowed to write is not asked about again. A client that did not
//! declare elicitation keeps today's behaviour: the file is replaced silently.
//!
//! A third question, **app mode only**: a tool that would **change the circuit open in the user's window** asks for
//! permission first when the client declared elicitation (the tracker proof's edit half; survey class C). The case
//! here is `set_param` through the fake control-API hub of `app_cli.rs` (no app, no window): the confirm form of
//! section 3c, accept only with `confirm: true`, the edit forwarded once *after* the answer, and a declined edit
//! never forwarded. A client without the capability edits exactly as today.
//!
//! ## 3. The request (server -> client)
//!
//! ```json
//! {"jsonrpc":"2.0","id":11,"method":"elicitation/create","params":{
//!   "message":"No circuit is open. Which .bsc file should `simulate` use?",
//!   "requestedSchema":{
//!     "type":"object",
//!     "properties":{"path":{
//!       "type":"string",
//!       "title":"Circuit file",
//!       "description":"Absolute path, or a path relative to the working folder."}},
//!     "required":["path"]}}}
//! ```
//!
//! - `id`: a JSON-RPC id of the server's choosing (a string or a number), unique in the session and never a client
//!   request id; the client answers with it.
//! - `message`: exactly the string above, with the name of the tool that needs the circuit in place of `simulate`.
//! - `requestedSchema`: exactly the object above, a **flat** form object: one property, `path`, a string with a title
//!   and a description, required; no nested objects or arrays, no other property, no `url` / mode field, and nothing
//!   secret-like (section 6).
//! - It is one JSON line on stdout, sent while the `tools/call` is in flight; notifications may interleave. The
//!   `tools/call` reply comes only after the client answered or the timeout passed.
//!
//! ## 3b. The overwrite confirmation (survey class B)
//!
//! ```json
//! {"jsonrpc":"2.0","id":12,"method":"elicitation/create","params":{
//!   "message":"The report C:\\work\\rc.report.html exists and will be replaced. Nothing is written unless you accept.",
//!   "requestedSchema":{"type":"object","properties":{
//!     "confirm":{"type":"boolean","title":"Overwrite","description":"Replace the existing file.","default":false}},
//!     "required":["confirm"]}}}
//! ```
//!
//! The same shape as section 3 (one flat form property, `<path>` in the message is the file that would be replaced),
//! and the same rules: `params` is exactly message + requestedSchema, no url mode, no secret. Accept counts only when
//! `content.confirm` is exactly `true`; decline, cancel, timeout or an accept without it write nothing.
//!
//! ## 3c. The app-edit permission (survey class C, app mode only)
//!
//! ```json
//! {"jsonrpc":"2.0","id":13,"method":"elicitation/create","params":{
//!   "message":"The agent wants to change the circuit open in your window (`set_param`). Allow it?",
//!   "requestedSchema":{"type":"object","properties":{
//!     "confirm":{"type":"boolean","title":"Allow the change","description":"Change the circuit in your window.","default":false}},
//!     "required":["confirm"]}}}
//! ```
//!
//! Same shape and rules as section 3b, with `<tool>` the forwarded edit. Accept counts only with
//! `content.confirm === true`; the edit is forwarded to the window once, after the answer. Decline/cancel/timeout
//! forward nothing. (Whether the permission lasts the session is the builder's choice, recommended once per session
//! by the survey; these cases send one edit, so they do not pin it.) The question is asked by the MCP server to its
//! MCP client on stdio, never through the window/control API: the window only runs the edit after the answer.
//!
//! ## 4. The answer (client -> server), and what each action does
//!
//! A JSON-RPC response with the request's id and one of:
//!
//! ```json
//! {"jsonrpc":"2.0","id":11,"result":{"action":"accept","content":{"path":"C:\\circuits\\divider.bsc"}}}
//! {"jsonrpc":"2.0","id":11,"result":{"action":"decline"}}
//! {"jsonrpc":"2.0","id":11,"result":{"action":"cancel"}}
//! ```
//!
//! - **accept**: `content` must be an object with a non-empty `path` string matching the schema. The server trims it
//!   and resolves it like `open_circuit` (a relative path is relative to its working folder), opens it (the same code
//!   as `open_circuit {path}`: document and path; the last result is cleared), and then runs the tool as if it had
//!   been called with that document open. The `tools/call` reply is the normal tool result. A missing or wrong
//!   `content` is a refusal (section 5), not a crash and not a default file.
//! - **decline**: the tool refuses with the declined sentence of section 5; nothing runs and no file is opened.
//! - **cancel**: the tool refuses with the cancelled sentence of section 5; nothing runs and no file is opened.
//! - **timeout**: the server waits 300 000 ms (5 min) by default for the answer, then refuses with the timeout
//!   sentence of section 5. `BSPICE_ELICIT_TIMEOUT_MS`, a positive whole number of milliseconds (clamped to
//!   50 ms .. 1 h), sets the wait; the timeout case runs the child with 600 ms. After a timeout the server SHOULD send
//!   `notifications/cancelled` for its request (the mock tolerates it); a late answer is ignored and the question is
//!   never retried.
//! - **accept on an overwrite question** (section 3b): the file is replaced as the tool does today and the path is
//!   remembered for the session, so a second write to it is not asked about again. Decline/cancel/timeout write
//!   nothing and leave the file byte for byte.
//! - **accept on an app-edit question** (section 3c): the edit is forwarded to the window once, after the answer, and
//!   the normal tool result comes back. Decline/cancel/timeout forward nothing.
//!
//! ## 5. The refusals (a `CallToolResult` with `isError: true`, never a silent default)
//!
//! The text is inside the usual `<untrusted-data tool="NAME">` marker. A tool that cannot run because the circuit was
//! not provided refuses with a whole sentence:
//!
//! - decline: "The user declined to give a circuit file, so nothing ran." plus the way out (`path` / `open_circuit`).
//! - cancel: "The user cancelled the question, so nothing ran." plus the way out.
//! - timeout: "The user did not answer within <n> s, so nothing ran." plus the way out.
//! - no capability: today's error, then "This MCP client does not declare elicitation (`capabilities.elicitation`),
//!   so the server cannot ask for a circuit file. Open one with `open_circuit` first."
//! - overwrite declined: "The user kept the existing file, so nothing was written." plus the way out (a different
//!   `out`); the file is unchanged. Cancelled/timeout on an overwrite ask use the cancelled/timeout sentences above.
//! - app edit declined: "The user did not allow changes to the circuit in their window, so nothing was changed."
//!   plus the way out (call it again after the user allows it); the window receives nothing.
//!
//! The cases assert the distinguishing words (declined / cancelled / did not answer / does not declare elicitation),
//! "nothing ran" where the sentence has it, and the way out. They do not assert a diagnostic code: a tool failure is
//! an `isError` result, not a JSON-RPC error.
//!
//! ## 6. No secrets, form mode only
//!
//! The elicitation asks for a file path and nothing else. The schema has exactly one property, `path` (a string with
//! a title and a description); no property name is password/token/secret/key/credential/auth-like; `params` carries
//! no `url` and no `mode: "url"` (the client declared form mode only, so the server must not send a link-mode
//! request); the message asks for no secret; and the accept these cases send contains only `path`.
//!
//! ## 7. `progressToken`
//!
//! A `tools/call` may carry `params._meta.progressToken`. The elicitation round trip leaves it alone: the call gets
//! its normal result, the token is not put in the question (the message and schema a user reads never carry it), and
//! any `notifications/progress` the server sends still carry that token. (This server sends progress only for
//! task-augmented calls today, so the case checks the token if any arrives; `mcp_tasks.rs` owns the task progress.)
//!
//! ## 8. Everything else stays as it is
//!
//! A `tools/call` for a tool with an open document, and any tool that does not run a circuit, answers exactly as
//! before (no ask, no notification, the same bytes). In app mode a client without the capability edits exactly as
//! today (the edit is forwarded with no question). A `bspice app` session or a unit-test session has no MCP client
//! (`Session.out` is `None`), so it never asks and keeps its own path. The M1 task path (`params.task`) creates its
//! task as today; the input questions are asked before it, and a refused question is the plain call's tool error
//! result (cases 20-21).
use bs_cli::hub::{Hub, UiLink, UiRequest};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Every wait for an answer has a limit: a hung child fails its case with a message instead of hanging the suite
/// (each MCP child stays under 120 s).
const LIMIT: Duration = Duration::from_secs(120);
/// How long a case waits for the server's `elicitation/create` while the `tools/call` is in flight. The ask is written
/// before the tool runs, so a long wait only hides a hang; on the unfixed tree the `tools/call` reply arrives first
/// and the case fails at once with the reply that proves the server did not ask.
const ASK_WAIT: Duration = Duration::from_secs(10);
/// How long a case watches for an elicitation it must never get (the no-capability client, `fmea`'s explicit `path`,
/// an open document, `measure`).
const NO_ASK_WAIT: Duration = Duration::from_millis(400);
/// The server's wait for the answer in the timeout case (`BSPICE_ELICIT_TIMEOUT_MS`); the contract's production
/// default is 300 000 ms and the test knob makes the case short.
const TIMEOUT_MS: u64 = 600;
/// The wait every other case grants the server: the mock writes the answer as soon as it has read the ask.
const ANSWER_WAIT_MS: u64 = 60_000;

/// The client capabilities of a client that declared form-mode elicitation (contract section 1).
fn elicitation() -> Value {
    json!({"elicitation": {}})
}

/// The `bspice mcp` binary under test.
fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// A 10 V source into two 1 k parts: the circuit every case opens (its operating point is V(OUT) = 5 V).
fn divider() -> Value {
    json!({"bsc": 1, "name": "divider", "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 10]], "p": {"v": 10}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000}},
        {"id": "R2", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// A fresh folder for one case: config, examples and the working directory all live in it, and the circuit the case
/// asks for (`divider.bsc`) sits in the working directory so a relative accepted path resolves to it. The child never
/// reaches a running app: `BSPICE_HEADLESS=1` and a port nothing listens on.
fn sandbox(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-mcp-elicit-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for sub in ["config/BetterSPICE/parts", "examples", "work"] {
        std::fs::create_dir_all(d.join(sub)).unwrap();
    }
    std::fs::write(d.join("work").join("divider.bsc"), serde_json::to_string_pretty(&divider()).unwrap() + "\n").unwrap();
    d
}

/// A `bspice mcp` child on stdio, with a reader thread so every wait has a limit, and the capability declaration the
/// case starts it with.
struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    id: i64,
    /// The `initialize` reply (the capability cases read it).
    init: Value,
    /// Every `elicitation/create` request the child sent, whole, in order (the answer needs its id).
    asks: Vec<Value>,
    /// Every notification the child sent, whole (`params` included: the progress token case reads it).
    notes: Vec<Value>,
    /// The sandbox: `work/divider.bsc` is the circuit a case accepts.
    dir: PathBuf,
    /// The child has been reaped (so `Drop` must not kill it again).
    reaped: bool,
}

impl Mcp {
    fn start(name: &str, capabilities: Value) -> Mcp {
        Mcp::start_with(name, capabilities, &[])
    }

    fn start_with(name: &str, capabilities: Value, envs: &[(&str, &str)]) -> Mcp {
        Mcp::launch(sandbox(name), capabilities, envs, None)
    }

    /// A child in app mode: no `BSPICE_HEADLESS`, `BSPICE_PORT` the fake control-API hub's, and the hub's token in
    /// the scratch `agent-token` file.
    fn start_app(capabilities: Value, port: u16, dir: PathBuf) -> Mcp {
        Mcp::launch(dir, capabilities, &[], Some(port))
    }

    fn launch(dir: PathBuf, capabilities: Value, envs: &[(&str, &str)], port: Option<u16>) -> Mcp {
        let cfg = dir.join("config");
        let mut cmd = Command::new(bin());
        cmd.arg("mcp")
            .env("BSPICE_PORT", port.map(|p| p.to_string()).unwrap_or_else(|| "1".to_string()))
            .env("BSPICE_PSPICE", "off")
            .env("BSPICE_AGENT_TOKEN", dir.join("agent-token"))
            .env("BSPICE_EXAMPLES", dir.join("examples"))
            .env("APPDATA", &cfg)
            .env("XDG_CONFIG_HOME", &cfg)
            .env("BSPICE_ELICIT_TIMEOUT_MS", ANSWER_WAIT_MS.to_string())
            .current_dir(dir.join("work"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        match port {
            // files only: never the user's window (and never a real app on the default port)
            None => cmd.env("BSPICE_HEADLESS", "1"),
            Some(_) => cmd.env_remove("BSPICE_HEADLESS"),
        };
        for (k, v) in envs {
            cmd.env(k, v);
        }
        let mut child = cmd.spawn().unwrap();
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
        let mut m = Mcp { child, stdin: Some(stdin), lines, id: 0, init: Value::Null, asks: vec![], notes: vec![], dir, reaped: false };
        let init = m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": capabilities, "clientInfo": {"name": "mcp-elicit-test", "version": "0"}}));
        assert_eq!(init["result"]["serverInfo"]["name"], "bspice", "the child must be the bspice mcp server: {init}");
        m.init = init;
        m.notify("notifications/initialized", json!({}));
        m
    }

    /// The absolute path of the circuit the case accepts.
    fn circuit(&self) -> String {
        self.dir.join("work").join("divider.bsc").to_string_lossy().to_string()
    }

    fn write(&mut self, v: Value) {
        let stdin = self.stdin.as_mut().expect("the child's stdin is open");
        writeln!(stdin, "{v}").unwrap();
        stdin.flush().unwrap();
    }

    /// A message with no id: never answered.
    fn notify(&mut self, method: &str, params: Value) {
        self.write(json!({"jsonrpc": "2.0", "method": method, "params": params}));
    }

    /// Send a request; returns its id.
    fn send(&mut self, method: &str, params: Value) -> i64 {
        self.id += 1;
        let id = self.id;
        self.write(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        id
    }

    /// Keep a line's request/notification for the case's assertions.
    fn record(&mut self, v: &Value) {
        match v.get("method").and_then(Value::as_str) {
            Some("elicitation/create") => self.asks.push(v.clone()),
            Some(_) => self.notes.push(v.clone()),
            None => {}
        }
    }

    /// The next line, within `limit`; a request from the server is recorded before it is returned.
    fn next(&mut self, limit: Duration, what: &str) -> Value {
        let line = self.lines.recv_timeout(limit).unwrap_or_else(|_| panic!("bspice mcp sent nothing within {limit:?} while waiting for {what}"));
        let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("bspice mcp wrote a line that is not JSON ({e}): {line}"));
        self.record(&v);
        v
    }

    /// The reply to the request `id`; notifications and server requests are recorded and skipped.
    fn wait_reply(&mut self, id: i64, limit: Duration) -> Value {
        let deadline = Instant::now() + limit;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "bspice mcp did not answer request id {id} within {limit:?}: the call hangs");
            let v = self.next(left, &format!("the reply to id {id}"));
            if v.get("method").is_some() {
                continue; // a notification, or another request from the server (a second ask is caught by its case)
            }
            match v.get("id").and_then(Value::as_i64) {
                Some(got) if got == id => return v,
                other => panic!("bspice mcp answered id {other:?} while the case waited for id {id}: {v}"),
            }
        }
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        let id = self.send(method, params);
        self.wait_reply(id, LIMIT)
    }

    /// Send a `tools/call` and wait for the `elicitation/create` the server must send before it answers. A reply
    /// without an ask is the red-tree evidence, so it fails with the reply.
    fn expect_ask(&mut self, call: i64, limit: Duration) -> Value {
        let deadline = Instant::now() + limit;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "bspice mcp never sent elicitation/create within {limit:?} for tools/call id {call}: the capability is ignored");
            let v = self.next(left, &format!("elicitation/create for tools/call id {call}"));
            if v.get("method").and_then(Value::as_str) == Some("elicitation/create") {
                return v;
            }
            if v.get("method").is_some() {
                continue; // a notification (progress, cancelled)
            }
            if v.get("id").and_then(Value::as_i64) == Some(call) {
                panic!("bspice mcp answered tools/call id {call} without asking for the circuit, although the client declared elicitation: {v}");
            }
            panic!("bspice mcp answered id {:?} while the case waited for elicitation/create: {v}", v.get("id"));
        }
    }

    /// Answer the last elicitation request (`accept` with content, or `decline` / `cancel` without).
    fn answer(&mut self, action: &str, content: Option<Value>) {
        let ask = self.asks.last().unwrap_or_else(|| panic!("no elicitation/create was received, so there is nothing to answer with `{action}`")).clone();
        let id = ask.get("id").cloned().unwrap_or_else(|| panic!("the elicitation/create request has no id: {ask}"));
        let mut result = json!({"action": action});
        if let Some(c) = content {
            result["content"] = c;
        }
        self.write(json!({"jsonrpc": "2.0", "id": id, "result": result}));
    }

    /// A plain `tools/call` whose reply must be a `CallToolResult` (tool errors included, `isError` checked by the case).
    fn call_tool(&mut self, tool: &str, args: Value) -> Value {
        let reply = self.rpc("tools/call", json!({"name": tool, "arguments": args}));
        assert!(reply.get("error").is_none(), "`{tool}` failed with a JSON-RPC error: {reply}");
        reply.get("result").cloned().unwrap_or_else(|| panic!("`{tool}` has no result: {reply}"))
    }

    /// Watch for `wait` without answering: every line is recorded (the "never asked" cases assert `asks` is empty).
    fn drain(&mut self, wait: Duration) {
        let deadline = Instant::now() + wait;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return;
            }
            match self.lines.recv_timeout(left) {
                Ok(line) => {
                    let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("bspice mcp wrote a line that is not JSON ({e}): {line}"));
                    self.record(&v);
                }
                Err(_) => return,
            }
        }
    }

    /// Close stdin: the server answers EOF by exiting 0. A child that outlives its stdin by 10 s is killed and the case
    /// fails.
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
        // The case's sandbox folder (config, examples, work) goes with it: the harness used to leave one folder per
        // case under %TMP% after every run.
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

// ---------------------------------------------------------------- the fake window (app mode)

/// A token no test can confuse with the user's: the fake control-API hub and the child share it through the scratch
/// `agent-token` file.
const APP_TOKEN: &str = "fake-app-token-0123456789abcdef";

/// The circuit the fake window shows: the RC fixture `app_cli.rs` uses, a real drawing that passes the drawing gate.
fn app_doc() -> Value {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("rc.bsc");
    serde_json::from_str(&std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))).unwrap()
}

fn free_port() -> u16 {
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    l.local_addr().unwrap().port()
}

/// An in-process control-API hub with a fake window: every forwarded request is recorded (the case checks the edit
/// was not forwarded before the answer) and answered like `ui/src/agent/bridge.ts` does (the document for the reads,
/// an echo for the forwards). No app, no Tauri, no UI: the same fake `app_cli.rs` uses.
struct FakeApp {
    port: u16,
    /// The methods the fake window received, in order.
    seen: Arc<Mutex<Vec<String>>>,
    _hub: Arc<Hub>,
}

struct FakeUi(Mutex<Sender<UiRequest>>);
impl UiLink for FakeUi {
    fn send(&self, req: &UiRequest) -> Result<(), String> {
        self.0.lock().unwrap().send(req.clone()).map_err(|e| e.to_string())
    }
}

fn fake_app(dir: &Path) -> FakeApp {
    fake_app_with(dir, Some("C:/fake/rc.bsc"))
}

/// A fake window whose circuit was never saved: the document has no `path`, as the window reports an unsaved drawing.
fn fake_app_unsaved(dir: &Path) -> FakeApp {
    fake_app_with(dir, None)
}

/// A fake window whose circuit file is `circuit_path` (`None`: an unsaved drawing; the path is never read, a report
/// only names it).
fn fake_app_with(dir: &Path, circuit_path: Option<&str>) -> FakeApp {
    let port = free_port();
    let hub = Hub::new(APP_TOKEN.into(), None, false, "BetterSPICE (fake)");
    let (tx, rx) = channel::<UiRequest>();
    hub.set_ui(Arc::new(FakeUi(Mutex::new(tx))));
    hub.emit("bridge.ready", json!({}));
    hub.listen(port).unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let circuit_path = circuit_path.map(str::to_string);
    {
        let hub = hub.clone();
        let seen = seen.clone();
        std::thread::spawn(move || {
            for r in rx {
                seen.lock().unwrap_or_else(|e| e.into_inner()).push(r.method.clone());
                hub.emit("circuit.changed", json!({"cause": r.method, "author": r.author}));
                let res = match r.method.as_str() {
                    "get_circuit" | "get_engine_input" => json!({"path": circuit_path.clone(), "dirty": false, "doc": app_doc()}),
                    m => json!({"echo": m, "params": r.params, "author": r.author}),
                };
                hub.reply(r.rid, Some(res), None);
            }
        });
    }
    // the child reads its token from BSPICE_AGENT_TOKEN, which Mcp::start_app points at this file
    std::fs::write(dir.join("agent-token"), APP_TOKEN).unwrap();
    FakeApp { port, seen, _hub: hub }
}

impl FakeApp {
    fn methods(&self) -> Vec<String> {
        self.seen.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn forwarded(&self, method: &str) -> usize {
        self.methods().iter().filter(|m| *m == method).count()
    }
}

/// The message of the elicitation request for `tool` (contract section 3), exactly.
fn message_for(tool: &str) -> String {
    format!("No circuit is open. Which .bsc file should `{tool}` use?")
}

/// The flat `requestedSchema` of the elicitation request (contract section 3), exactly.
fn requested_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "title": "Circuit file",
                "description": "Absolute path, or a path relative to the working folder."
            }
        },
        "required": ["path"]
    })
}

/// Is `key` a JSON object key anywhere in `v`?
fn json_has_key(v: &Value, key: &str) -> bool {
    match v {
        Value::Object(o) => o.iter().any(|(k, x)| k == key || json_has_key(x, key)),
        Value::Array(a) => a.iter().any(|x| json_has_key(x, key)),
        _ => false,
    }
}

/// Is the string `s` (ignoring ASCII case) a string anywhere in `v`?
fn json_has_string(v: &Value, s: &str) -> bool {
    match v {
        Value::String(t) => t.trim().eq_ignore_ascii_case(s),
        Value::Object(o) => o.values().any(|x| json_has_string(x, s)),
        Value::Array(a) => a.iter().any(|x| json_has_string(x, s)),
        _ => false,
    }
}

/// A property name that would ask for a secret (contract section 6).
fn secret_like(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["pass", "secret", "token", "key", "credential", "auth", "apikey", "api_key"].iter().any(|w| n.contains(w))
}

/// Check one `elicitation/create` request against contract section 3 and section 6.
fn check_ask(ask: &Value, tool: &str) {
    assert_eq!(ask["jsonrpc"], "2.0", "an elicitation/create is a JSON-RPC request: {ask}");
    assert_eq!(ask["method"], "elicitation/create", "the server asks with elicitation/create: {ask}");
    let id = &ask["id"];
    assert!(id.is_string() || id.is_number(), "the elicitation/create request carries a JSON-RPC id the client answers with: {ask}");
    let p = ask.get("params").unwrap_or_else(|| panic!("the elicitation/create request has no params: {ask}"));
    assert_eq!(p["message"], json!(message_for(tool)), "the message is exactly the contract's (tool name and the way out): {p}");
    assert_eq!(p["requestedSchema"], requested_schema(), "the requestedSchema is exactly the contract's flat object: {p}");
    let mut keys: Vec<&str> = p.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
    keys.sort_unstable();
    assert_eq!(keys, vec!["message", "requestedSchema"], "the params are exactly message + requestedSchema (no url mode, no token): {p}");
    assert!(!json_has_key(p, "url"), "the client declared form mode only, so no url-mode field is sent: {p}");
    assert!(!json_has_string(p, "url"), "the client declared form mode only, so no url-mode value is sent: {p}");
    let props = p["requestedSchema"]["properties"].as_object().unwrap_or_else(|| panic!("the requestedSchema has a properties object: {p}"));
    assert_eq!(props.len(), 1, "the elicitation asks for exactly one input, the path: {p}");
    assert_eq!(props.keys().next().map(String::as_str), Some("path"), "the one input is `path`: {p}");
    for (name, prop) in props {
        assert!(!secret_like(name), "the elicitation asks for no secret-like field, got `{name}`: {p}");
        assert_eq!(prop["type"], "string", "the requestedSchema is flat: `{name}` is a string: {p}");
        assert!(prop.get("properties").is_none() && prop.get("items").is_none(), "the requestedSchema is flat: no nested `{name}`: {p}");
    }
}

/// Check a class A' question (a missing `path` argument): the same flat `path` form, the message naming the tool and
/// what it needs.
fn check_path_ask(ask: &Value, tool: &str, what: &str) {
    assert_eq!(ask["jsonrpc"], "2.0", "an elicitation/create is a JSON-RPC request: {ask}");
    assert_eq!(ask["method"], "elicitation/create", "the server asks with elicitation/create: {ask}");
    assert!(ask["id"].is_string() || ask["id"].is_number(), "the elicitation/create request carries a JSON-RPC id the client answers with: {ask}");
    let p = ask.get("params").unwrap_or_else(|| panic!("the elicitation/create request has no params: {ask}"));
    assert_eq!(
        p["message"],
        json!(format!("`{tool}` needs {what}. Which path should it use?")),
        "the message names the tool and what it needs: {p}"
    );
    assert_eq!(p["requestedSchema"], requested_schema(), "a missing path asks the same flat `path` form: {p}");
    let mut keys: Vec<&str> = p.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
    keys.sort_unstable();
    assert_eq!(keys, vec!["message", "requestedSchema"], "the params are exactly message + requestedSchema: {p}");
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

/// The message of the overwrite confirmation for `file` (contract section 3b), exactly.
fn overwrite_message_for(file: &str) -> String {
    format!("The report {file} exists and will be replaced. Nothing is written unless you accept.")
}

/// The flat `requestedSchema` of the overwrite confirmation (contract section 3b), exactly.
fn confirm_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "confirm": {
                "type": "boolean",
                "title": "Overwrite",
                "description": "Replace the existing file.",
                "default": false
            }
        },
        "required": ["confirm"]
    })
}

/// The message of the app-edit permission (contract section 3c), exactly.
fn edit_message_for(tool: &str) -> String {
    format!("The agent wants to change the circuit open in your window (`{tool}`). Allow it?")
}

/// The flat `requestedSchema` of the app-edit permission (contract section 3c), exactly.
fn edit_confirm_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "confirm": {
                "type": "boolean",
                "title": "Allow the change",
                "description": "Change the circuit in your window.",
                "default": false
            }
        },
        "required": ["confirm"]
    })
}

/// Check one confirm-form `elicitation/create` request against contract sections 3b/3c.
fn check_confirm_form(ask: &Value, message: String, schema: Value) {
    assert_eq!(ask["jsonrpc"], "2.0", "an elicitation/create is a JSON-RPC request: {ask}");
    assert_eq!(ask["method"], "elicitation/create", "the server asks with elicitation/create: {ask}");
    let id = &ask["id"];
    assert!(id.is_string() || id.is_number(), "the elicitation/create request carries a JSON-RPC id the client answers with: {ask}");
    let p = ask.get("params").unwrap_or_else(|| panic!("the elicitation/create request has no params: {ask}"));
    assert_eq!(p["message"], json!(message), "the message is exactly the contract's: {p}");
    assert_eq!(p["requestedSchema"], schema, "the requestedSchema is exactly the contract's flat confirm object: {p}");
    let mut keys: Vec<&str> = p.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
    keys.sort_unstable();
    assert_eq!(keys, vec!["message", "requestedSchema"], "the params are exactly message + requestedSchema: {p}");
    assert!(!json_has_key(p, "url"), "form mode only: no url-mode field: {p}");
    assert!(!json_has_string(p, "url"), "form mode only: no url-mode value: {p}");
    let props = p["requestedSchema"]["properties"].as_object().unwrap_or_else(|| panic!("the requestedSchema has a properties object: {p}"));
    assert_eq!(props.keys().map(String::as_str).collect::<Vec<_>>(), vec!["confirm"], "the one input is `confirm`: {p}");
    let prop = &p["requestedSchema"]["properties"]["confirm"];
    assert_eq!(prop["type"], "boolean", "the confirm input is a boolean: {p}");
    assert!(prop["title"].is_string() && prop["description"].is_string(), "the confirm input has a title and a description: {p}");
    assert_eq!(p["requestedSchema"]["required"], json!(["confirm"]), "`confirm` is required: {p}");
    for name in props.keys() {
        assert!(!secret_like(name), "the confirm question asks for no secret-like field, got `{name}`: {p}");
    }
}

/// Check one overwrite `elicitation/create` request against contract section 3b.
fn check_confirm_ask(ask: &Value, file: &str) {
    check_confirm_form(ask, overwrite_message_for(file), confirm_schema());
}

/// Check one app-edit `elicitation/create` request against contract section 3c.
fn check_edit_ask(ask: &Value, tool: &str) {
    check_confirm_form(ask, edit_message_for(tool), edit_confirm_schema());
}

/// The JSON body inside a successful tool result's `<untrusted-data ...>` marker.
fn data_object(result: &Value) -> Value {
    let body = body_text(result);
    serde_json::from_str(&body).unwrap_or_else(|e| panic!("the tool result is not the JSON of the data marker ({e}): {}", clip(&body)))
}

/// A successful tool result's data.
fn ok_data(result: &Value) -> Value {
    assert_ne!(result["isError"], true, "the tool had to succeed: {result}");
    data_object(result)
}

/// A refused tool result's text; fails when the tool did not refuse with `isError: true`.
fn error_text(result: &Value) -> String {
    assert_eq!(result["isError"], true, "the tool had to refuse with a tool error (`isError: true`): {result}");
    body_text(result)
}

/// The shared refusal rules of contract section 5: a tool error whose text says what happened, plus the case's
/// distinguishing words. A tool failure is an `isError` result, not a JSON-RPC error, so no diagnostic code is
/// required (survey doubt 11).
fn check_refusal(text: &str, extra: &[&str]) {
    let low = text.to_ascii_lowercase();
    assert!(!low.trim().is_empty(), "the refusal carries a message: {text:?}");
    for e in extra {
        assert!(low.contains(&e.to_ascii_lowercase()), "the refusal must say `{e}`: {text}");
    }
}

fn clip(s: &str) -> String {
    let mut t: String = s.chars().take(600).collect();
    if t.len() < s.len() {
        t.push_str(" ...");
    }
    t
}

/// 1. A client that declared elicitation gets the `elicitation/create` request of a `simulate` with no open circuit;
///    accept opens the accepted path and runs the tool, and that answer is the same as open_circuit + simulate.
#[test]
fn accept_opens_the_file_and_the_tool_runs() {
    let mut m = Mcp::start("accept", elicitation());
    let path = m.circuit();
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");
    assert_eq!(m.asks.len(), 1, "one missing path is one question: {:?}", m.asks);

    m.answer("accept", Some(json!({"path": path.clone()})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered call gets its tool result, not a JSON-RPC error: {reply}");
    let data = ok_data(&reply["result"]);
    assert_eq!(data["analysis"], "op", "the accepted file ran the analysis: {data}");
    let vout = data["nodeVoltages"]["V(OUT)"].as_f64().unwrap_or_else(|| panic!("the divider's operating point has V(OUT): {data}"));
    assert!((vout - 5.0).abs() < 1e-6, "the divider's V(OUT) is 5 V, got {vout}: {data}");

    // accept is open_circuit + the tool: the session's circuit is the file the user named
    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert_eq!(g["path"], json!(path.clone()), "the accepted path is the open document, as open_circuit opens it: {g}");

    // the same call with that document opened explicitly gives the same answer, byte for byte
    m.call_tool("open_circuit", json!({"path": path}));
    let again = ok_data(&m.call_tool("simulate", json!({"analysis": "op"})));
    assert_eq!(
        serde_json::to_string(&again).unwrap(),
        serde_json::to_string(&data).unwrap(),
        "accept + simulate is exactly open_circuit + simulate (same document, same arguments)"
    );
    m.finish();
}

/// 2. `fmea` elicits the same way; a relative accepted path is resolved against the server's working directory and
///    the failure analysis runs on that circuit.
#[test]
fn an_accepted_relative_path_runs_fmea() {
    let mut m = Mcp::start("fmea", elicitation());
    let call = m.send("tools/call", json!({"name": "fmea", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "fmea");

    m.answer("accept", Some(json!({"path": "divider.bsc"})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered fmea gets its tool result: {reply}");
    let result = reply["result"].clone();
    let data = ok_data(&result);
    assert!(
        data["faultsRun"].as_u64().unwrap_or(0) >= 1,
        "the accepted circuit ran the failure analysis (one fault per part row at least): {data}"
    );
    assert!(data["partsTotal"].as_u64().unwrap_or(0) >= 3, "the divider's parts are in the analysis: {data}");
    let file = data["file"].as_str().unwrap_or_else(|| panic!("fmea names the circuit it read: {data}")).replace('\\', "/");
    assert!(file.ends_with("divider.bsc"), "the relative accepted path resolved to the working directory's divider.bsc, got {file}: {data}");
    m.finish();
}

/// 3. Decline: the tool refuses with the declined sentence, nothing runs, no file is opened, and there is no retry.
#[test]
fn decline_is_refused_and_nothing_runs() {
    let mut m = Mcp::start("decline", elicitation());
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");

    m.answer("decline", None);
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "a declined ask answers the tool call with a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["declined", "circuit file", "nothing ran"]);
    m.drain(NO_ASK_WAIT);
    assert_eq!(m.asks.len(), 1, "a declined question is not asked again: {:?}", m.asks);

    // nothing was opened by the declined ask
    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert!(g["path"].is_null(), "a declined elicitation opens no file: {g}");
    m.finish();
}

/// 4. Cancel: the tool refuses with the cancelled sentence, nothing runs, no file is opened, no retry.
#[test]
fn cancel_is_a_refusal_with_the_cancelled_note() {
    let mut m = Mcp::start("cancel", elicitation());
    let call = m.send("tools/call", json!({"name": "fmea", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "fmea");

    m.answer("cancel", None);
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "a cancelled ask answers the tool call with a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["cancelled", "nothing ran"]);
    m.drain(NO_ASK_WAIT);
    assert_eq!(m.asks.len(), 1, "a cancelled question is not asked again: {:?}", m.asks);

    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert!(g["path"].is_null(), "a cancelled elicitation opens no file: {g}");
    m.finish();
}

/// 5. A client that did not declare elicitation is never asked: the tool refuses with today's error plus the "does
///    not declare elicitation / open one first" sentence, and the same client runs normally once a circuit is open.
#[test]
fn a_client_without_elicitation_is_never_asked_and_gets_a_clear_refusal() {
    let mut m = Mcp::start("nocaps", json!({}));
    // the server does not advertise an elicitation capability of its own: asking is the client's choice
    assert!(
        m.init["result"]["capabilities"].get("elicitation").is_none(),
        "the server capabilities do not grow an `elicitation` member: {}",
        m.init["result"]["capabilities"]
    );
    let reply = m.rpc("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    assert!(reply.get("error").is_none(), "the refusal is a tool result, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["does not declare elicitation", "circuit file", "open_circuit"]);

    // never asked, not even after the answer
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "a client that did not declare clientCapabilities.elicitation is never asked: {:?}", m.asks);

    // the capability is only needed for the missing input: with a circuit open the same client runs normally
    let path = m.circuit();
    m.call_tool("open_circuit", json!({"path": path}));
    let data = ok_data(&m.call_tool("simulate", json!({"analysis": "op"})));
    assert!(data["nodeVoltages"].is_object(), "the same client simulates an open circuit: {data}");
    m.finish();
}

/// 6. An unanswered request is refused with the timeout sentence after the server's wait; it is not retried.
#[test]
fn an_unanswered_request_times_out_and_changes_nothing() {
    let ms = TIMEOUT_MS.to_string();
    let mut m = Mcp::start_with("timeout", elicitation(), &[("BSPICE_ELICIT_TIMEOUT_MS", ms.as_str())]);
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");

    // never answer: the server must give up on its own and refuse the call
    let start = Instant::now();
    let reply = m.wait_reply(call, Duration::from_secs(30));
    let waited = start.elapsed();
    assert!(reply.get("error").is_none(), "the timeout is a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["did not answer", "nothing ran"]);
    assert!(
        waited >= Duration::from_millis(TIMEOUT_MS / 2),
        "the server refused {waited:?} after asking, under the {TIMEOUT_MS} ms it granted the client: it must wait for the answer"
    );
    assert_eq!(m.asks.len(), 1, "a timeout is one question, never a retry: {:?}", m.asks);
    // nothing was opened by the timed-out ask
    m.drain(NO_ASK_WAIT);
    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert!(g["path"].is_null(), "a timed-out elicitation opens no file: {g}");
    m.finish();
}

/// 7. The question is form mode only and asks for no secret: one flat `path` string, no url/mode field, no
///    password/token-like property, no secret in the message; the accept carries the path and nothing else.
#[test]
fn the_elicitation_never_asks_for_secrets_or_url_mode() {
    let mut m = Mcp::start("secrets", elicitation());
    let path = m.circuit();
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");

    // stated again on its own so a failure names the rule, not the shape helper
    let p = &ask["params"];
    assert!(!json_has_key(p, "url"), "the client declared form mode only: no url-mode field: {p}");
    assert!(!json_has_string(p, "url"), "the client declared form mode only: no url-mode value: {p}");
    let schema = &p["requestedSchema"];
    let props = schema["properties"].as_object().unwrap_or_else(|| panic!("the requestedSchema has properties: {schema}"));
    assert_eq!(props.len(), 1, "the elicitation asks for one input, the path: {schema}");
    let props_json = json!(props);
    for w in ["password", "passphrase", "secret", "token", "api key", "api_key", "credential", "private key", "authorization"] {
        assert!(!props_json.to_string().to_ascii_lowercase().contains(w), "the requestedSchema asks for no secret (`{w}`): {schema}");
        assert!(!p["message"].as_str().unwrap_or("").to_ascii_lowercase().contains(w), "the message asks for no secret (`{w}`): {p}");
    }
    assert_eq!(props.keys().next().map(String::as_str), Some("path"), "the one input is `path`: {schema}");

    m.answer("accept", Some(json!({"path": path})));
    let data = ok_data(&m.wait_reply(call, LIMIT)["result"]);
    assert_eq!(data["analysis"], "op", "the form was answered with the path and the tool ran: {data}");
    m.finish();
}

/// 8. A `tools/call` carrying `_meta.progressToken` still elicits and gets its result; the token is not put in the
///    question, and any progress notification carries that same token.
#[test]
fn a_progress_token_survives_the_elicitation_round_trip() {
    let mut m = Mcp::start("progress", elicitation());
    let path = m.circuit();
    let token = "tok-elicit-42";
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}, "_meta": {"progressToken": token}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");
    assert!(ask["params"].get("progressToken").is_none(), "the client's progress token is not put in the question: {ask}");

    m.answer("accept", Some(json!({"path": path})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the progress-carrying call gets its result: {reply}");
    let data = ok_data(&reply["result"]);
    assert_eq!(data["analysis"], "op", "the call ran through the elicitation round trip: {data}");
    for n in &m.notes {
        if n["method"] == "notifications/progress" {
            assert_eq!(n["params"]["progressToken"], json!(token), "every progress notification carries the request's token: {n}");
        }
    }
    m.finish();
}

/// 9. With a document open there is nothing to ask: an elicitation-declaring client gets no request and the tool runs.
#[test]
fn an_open_circuit_is_not_elicited() {
    let mut m = Mcp::start("opendoc", elicitation());
    let path = m.circuit();
    m.call_tool("open_circuit", json!({"path": path}));
    let data = ok_data(&m.call_tool("simulate", json!({"analysis": "op"})));
    assert_eq!(data["analysis"], "op", "the open document ran the analysis: {data}");
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "an open document needs no question: {:?}", m.asks);
    m.finish();
}

/// 10. `fmea` with its `path` given needs no question: it reads that file (and does not open it as the session's
///     document, as today).
#[test]
fn fmea_with_its_path_is_not_elicited() {
    let mut m = Mcp::start("fmeapath", elicitation());
    let path = m.circuit();
    let data = ok_data(&m.call_tool("fmea", json!({"analysis": "op", "path": path})));
    assert!(data["faultsRun"].as_u64().unwrap_or(0) >= 1, "the explicit path ran the failure analysis: {data}");
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "fmea with its path asks nothing: {:?}", m.asks);
    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert!(g["path"].is_null(), "fmea with an explicit path does not open the file as the session document: {g}");
    m.finish();
}

/// 11. The question is shared: `tolerance` (another tool of the set) asks the same question and runs the analysis on
///     the accepted file.
#[test]
fn tolerance_asks_and_runs_on_the_accepted_file() {
    let mut m = Mcp::start("tolerance", elicitation());
    let path = m.circuit();
    let args = json!({"analysis": "op", "mode": "mc", "runs": 3, "seed": 1,
                      "measurements": [{"name": "Vout", "kind": "final", "signal": "V(OUT)"}]});
    let call = m.send("tools/call", json!({"name": "tolerance", "arguments": args}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "tolerance");

    m.answer("accept", Some(json!({"path": path})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered tolerance call gets its tool result: {reply}");
    let data = ok_data(&reply["result"]);
    assert_eq!(data["analysis"], "op", "the accepted file ran the tolerance analysis: {data}");
    assert_eq!(data["runs"], 3, "the requested runs ran on the accepted file: {data}");
    m.finish();
}

/// 12. `measure` is deliberately not in the set: with no results its missing input is a simulation, which a path
///     cannot provide, so it keeps today's error and is never asked, although the client declared elicitation.
#[test]
fn measure_keeps_its_error_and_is_not_elicited() {
    let mut m = Mcp::start("measureskip", elicitation());
    let args = json!({"measurements": [{"name": "Vout", "kind": "final", "signal": "V(OUT)"}]});
    let reply = m.rpc("tools/call", json!({"name": "measure", "arguments": args}));
    assert!(reply.get("error").is_none(), "measure answers a tool result: {reply}");
    let text = error_text(&reply["result"]);
    assert!(
        text.to_ascii_lowercase().contains("no simulation results yet"),
        "measure keeps its normal error (a path would not give it a run to read): {text}"
    );
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "measure is never asked for a circuit file: {:?}", m.asks);
    m.finish();
}

/// 13. An overwrite asks first (the tracker proof's overwrite half): `get_report` to an existing `out` sends the
///     confirm question; accept with `confirm: true` replaces the file, and the session remembers the path it was
///     allowed to write (a second report to it is not asked again).
#[test]
fn an_overwrite_asks_first_and_accept_replaces_the_file() {
    let mut m = Mcp::start("overwrite", elicitation());
    let path = m.circuit();
    m.call_tool("open_circuit", json!({"path": path}));
    let out = m.dir.join("work").join("report.html").to_string_lossy().to_string();
    std::fs::write(&out, "OLD REPORT\n").unwrap();

    let call = m.send("tools/call", json!({"name": "get_report", "arguments": {"out": out, "sections": ["summary"]}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_confirm_ask(&ask, &out);
    m.answer("accept", Some(json!({"confirm": true})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered report gets its tool result: {reply}");
    let data = ok_data(&reply["result"]);
    assert_eq!(
        data["out"].as_str().map(|s| s.replace('\\', "/")),
        Some(out.replace('\\', "/")),
        "the report was written to the path the question named: {data}"
    );
    let written = std::fs::read_to_string(&out).unwrap();
    assert_ne!(written, "OLD REPORT\n", "accept replaced the existing file");
    assert!(written.to_ascii_lowercase().contains("<html"), "the report HTML was written: {:.200}", written);

    // a path this session was allowed to write is not asked about again
    let again = ok_data(&m.call_tool("get_report", json!({"out": out, "sections": ["summary"]})));
    assert!(again["bytes"].as_u64().unwrap_or(0) > 0, "the second report wrote a page: {again}");
    assert!(
        std::fs::read_to_string(&out).unwrap().to_ascii_lowercase().contains("<html"),
        "the second report replaced the file with its page"
    );
    m.drain(NO_ASK_WAIT);
    assert_eq!(m.asks.len(), 1, "a path the user already allowed is not asked about again: {:?}", m.asks);
    m.finish();
}

/// 14. A declined overwrite writes nothing: the file stays byte for byte and the tool refuses naming the kept file.
#[test]
fn a_declined_overwrite_keeps_the_file() {
    let mut m = Mcp::start("owdecline", elicitation());
    let path = m.circuit();
    m.call_tool("open_circuit", json!({"path": path}));
    let out = m.dir.join("work").join("keep.html").to_string_lossy().to_string();
    std::fs::write(&out, "OLD REPORT\n").unwrap();

    let call = m.send("tools/call", json!({"name": "get_report", "arguments": {"out": out, "sections": ["summary"]}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_confirm_ask(&ask, &out);
    m.answer("decline", None);
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "a declined overwrite answers a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["kept the existing file", "nothing was written"]);
    assert_eq!(std::fs::read_to_string(&out).unwrap(), "OLD REPORT\n", "a declined overwrite leaves the file byte for byte");
    m.finish();
}

/// 15. Without the capability today's behaviour stays: the existing file is replaced silently and the client is
///     never asked.
#[test]
fn a_client_without_elicitation_overwrites_as_today() {
    let mut m = Mcp::start("ownocaps", json!({}));
    let path = m.circuit();
    m.call_tool("open_circuit", json!({"path": path}));
    let out = m.dir.join("work").join("silent.html").to_string_lossy().to_string();
    std::fs::write(&out, "OLD REPORT\n").unwrap();

    let data = ok_data(&m.call_tool("get_report", json!({"out": out, "sections": ["summary"]})));
    assert_eq!(
        data["out"].as_str().map(|s| s.replace('\\', "/")),
        Some(out.replace('\\', "/")),
        "the report was written to the existing path: {data}"
    );
    assert_ne!(
        std::fs::read_to_string(&out).unwrap(),
        "OLD REPORT\n",
        "a client without elicitation keeps today's silent overwrite"
    );
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "a client without elicitation is never asked, not even before an overwrite: {:?}", m.asks);
    m.finish();
}

/// 16. An edit of the circuit open in the user's window asks first (the tracker proof's edit half): the fake window
///     receives the `set_param` only after `confirm: true`, then the normal tool result comes back.
#[test]
fn an_edit_of_the_open_window_asks_first() {
    let dir = sandbox("appedit");
    let app = fake_app(&dir);
    let mut m = Mcp::start_app(elicitation(), app.port, dir);
    let call = m.send("tools/call", json!({"name": "set_param", "arguments": {"id": "R1", "key": "r", "value": 2200}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_edit_ask(&ask, "set_param");
    assert_eq!(
        app.forwarded("set_param"),
        0,
        "the edit is not forwarded before the question is answered: {:?}",
        app.methods()
    );

    m.answer("accept", Some(json!({"confirm": true})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered edit gets its tool result: {reply}");
    assert_ne!(reply["result"]["isError"], true, "the edit was applied in the window: {reply}");
    assert_eq!(
        app.forwarded("set_param"),
        1,
        "the edit was forwarded exactly once, after the answer: {:?}",
        app.methods()
    );
    m.finish();
}

/// 17. A declined edit never reaches the window: the tool refuses with the "did not allow changes" sentence and the
///     fake window receives no `set_param`.
#[test]
fn a_declined_edit_is_not_forwarded() {
    let dir = sandbox("appeditdecline");
    let app = fake_app(&dir);
    let mut m = Mcp::start_app(elicitation(), app.port, dir);
    let call = m.send("tools/call", json!({"name": "set_param", "arguments": {"id": "R1", "key": "r", "value": 2200}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_edit_ask(&ask, "set_param");

    m.answer("decline", None);
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "a declined edit answers a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["did not allow changes", "nothing was changed"]);
    assert_eq!(
        app.forwarded("set_param"),
        0,
        "a declined edit never reaches the window: {:?}",
        app.methods()
    );
    m.finish();
}

/// 18. Without the capability the edit is forwarded as today: no question, one `set_param` in the window.
#[test]
fn a_client_without_elicitation_edits_as_today() {
    let dir = sandbox("appeditnocaps");
    let app = fake_app(&dir);
    let mut m = Mcp::start_app(json!({}), app.port, dir);
    let reply = m.rpc("tools/call", json!({"name": "set_param", "arguments": {"id": "R1", "key": "r", "value": 2200}}));
    assert!(reply.get("error").is_none(), "the edit answers a tool result: {reply}");
    assert_ne!(reply["result"]["isError"], true, "the edit was applied as today: {reply}");
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "a client without elicitation is never asked before an edit: {:?}", m.asks);
    assert_eq!(
        app.forwarded("set_param"),
        1,
        "the edit was forwarded as today: {:?}",
        app.methods()
    );
    m.finish();
}

/// 19. In app mode with an unsaved window circuit and no `out`, the overwrite question names the file the report
///     actually writes: `%TEMP%\<circuit name>-report.html`, not another path (MINOR 1).
#[test]
fn an_app_report_without_out_asks_about_the_file_it_writes() {
    let dir = sandbox("appreport");
    let app = fake_app_unsaved(&dir);
    let mut m = Mcp::start_app(elicitation(), app.port, dir);
    // The window's circuit was never saved, so the report goes to the temp folder under the document's name
    // ("RC step" -> rc-step, the editor's slug rule).
    let out = std::env::temp_dir().join("rc-step-report.html");
    let shown = out.to_string_lossy().to_string();
    std::fs::write(&out, "OLD REPORT\n").unwrap();

    let call = m.send("tools/call", json!({"name": "get_report", "arguments": {"sections": ["summary"]}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_confirm_ask(&ask, &shown);
    m.answer("accept", Some(json!({"confirm": true})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered report gets its tool result: {reply}");
    let data = ok_data(&reply["result"]);
    assert_eq!(
        data["out"].as_str().map(|s| s.replace('\\', "/")),
        Some(shown.replace('\\', "/")),
        "the report was written to the file the question named: {data}"
    );
    assert_ne!(
        std::fs::read_to_string(&out).unwrap(),
        "OLD REPORT\n",
        "accept replaced the file the question named"
    );
    m.finish();
    let _ = std::fs::remove_file(&out);
}

/// 20. A declined question on a task-augmented `tools/call` refuses that call with the same `isError` tool result a
///     plain call gets, not a JSON-RPC error (MINOR 2).
#[test]
fn a_declined_task_question_is_a_tool_error() {
    let mut m = Mcp::start("taskdecline", elicitation());
    let call = m.send("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}, "task": {"ttl": 60000}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_ask(&ask, "simulate");

    m.answer("decline", None);
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "a declined task question answers a tool error, not a JSON-RPC error: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["declined", "circuit file", "nothing ran"]);
    assert!(reply["result"].get("task").is_none(), "a refused question creates no task: {reply}");
    m.finish();
}

/// 21. A task-augmented call from a client without the capability gets the missing-input note in its stored result:
///     the task's `isError` result is the plain call's result (the note included) (MINOR 2).
#[test]
fn a_task_without_elicitation_carries_the_note() {
    let mut m = Mcp::start("tasknocaps", json!({}));
    let reply = m.rpc("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}, "task": {"ttl": 60000}}));
    assert!(reply.get("error").is_none(), "the task is created: {reply}");
    let id = reply["result"]["task"]["taskId"]
        .as_str()
        .unwrap_or_else(|| panic!("the reply is a CreateTaskResult: {reply}"))
        .to_string();
    let got = m.rpc("tasks/result", json!({"taskId": id}));
    assert!(got.get("error").is_none(), "the task result is available: {got}");
    let mut task = got["result"].clone();
    let text = error_text(&task);
    check_refusal(&text, &["does not declare elicitation", "circuit file", "open_circuit"]);
    if let Some(o) = task.as_object_mut() {
        o.remove("_meta"); // tasks/result adds the related-task metadata to the reply, not to the tool result
    }

    // the plain call on the same session refuses with exactly the same CallToolResult (same document, same note)
    let plain = m.rpc("tools/call", json!({"name": "simulate", "arguments": {"analysis": "op"}}));
    assert!(plain.get("error").is_none(), "the plain call answers a tool result: {plain}");
    assert_eq!(
        serde_json::to_string(&plain["result"]).unwrap(),
        serde_json::to_string(&task).unwrap(),
        "the task's stored result is exactly the plain call's, the capability note included"
    );
    m.finish();
}

/// 22. A present-but-empty `path` is missing, not a path: `open_circuit {"path": ""}` asks for a file, as a call
///     with no `path` does (NIT 5).
#[test]
fn an_empty_path_argument_asks_for_the_path() {
    let mut m = Mcp::start("emptypath", elicitation());
    let path = m.circuit();
    let call = m.send("tools/call", json!({"name": "open_circuit", "arguments": {"path": ""}}));
    let ask = m.expect_ask(call, ASK_WAIT);
    check_path_ask(&ask, "open_circuit", "a file path");

    m.answer("accept", Some(json!({"path": path.clone()})));
    let reply = m.wait_reply(call, LIMIT);
    assert!(reply.get("error").is_none(), "the answered open_circuit gets its tool result: {reply}");
    assert_ne!(reply["result"]["isError"], true, "the accepted path opened: {reply}");
    let g = ok_data(&m.call_tool("get_circuit", json!({})));
    assert_eq!(g["path"], json!(path.clone()), "the accepted path is the open document: {g}");
    m.finish();
}

/// 23. An `out` that is the circuit file itself is refused before any question: no ask whose accept could not be
///     honoured (NIT 6).
#[test]
fn an_out_that_is_the_circuit_file_asks_nothing_and_is_refused() {
    let ms = "500".to_string();
    let mut m = Mcp::start_with("samefile", elicitation(), &[("BSPICE_ELICIT_TIMEOUT_MS", ms.as_str())]);
    let path = m.circuit();
    let before = std::fs::read_to_string(&path).unwrap();
    m.call_tool("open_circuit", json!({"path": path.clone()}));

    let reply = m.rpc("tools/call", json!({"name": "get_report", "arguments": {"out": path.clone(), "sections": ["summary"]}}));
    assert!(reply.get("error").is_none(), "the refusal is a tool result: {reply}");
    let text = error_text(&reply["result"]);
    check_refusal(&text, &["is the circuit file itself", "it was not written"]);
    m.drain(NO_ASK_WAIT);
    assert!(m.asks.is_empty(), "an `out` the report refuses is not asked about: {:?}", m.asks);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), before, "the circuit file is untouched");
    m.finish();
}
