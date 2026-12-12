//! M2: the BetterSPICE card of a background run. A `tolerance` task for a client that declares
//! `io.modelcontextprotocol/ui` carries the card's view in `_meta["betterspice/view"].task`: the creation result (the
//! Working card), the app-only `task_state` polls, `tasks/result` and the terminal status notification (the Done card
//! with the statistics of the real result), `task_cancel` (Cancel) and `task_start` (Run again). A plain client sees none
//! of it. A real `bspice mcp` child, headless, on stdio.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const UI: &str = "io.modelcontextprotocol/ui";
const MIME: &str = "text/html;profile=mcp-app";
const KEY: &str = "betterspice/view";
const LIMIT: Duration = Duration::from_secs(60);
/// Runs of the long case: enough to see the card working and cancel it (debug build).
const LONG_RUNS: u64 = if cfg!(debug_assertions) { 60 } else { 480 };

static SERIAL: Mutex<()> = Mutex::new(());
fn serial() -> std::sync::MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

/// A 1 kHz square into a 1 k / 100 nF low-pass with 5 % / 10 % parts.
fn square_rc() -> Value {
    json!({"bsc": 1, "name": "square-rc", "parts": [
        {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]], "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000, "tol": 5}},
        {"id": "C1", "type": "cap", "pins": [[10, 0], [10, 10]], "p": {"c": 100e-9, "tol": 10}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// Two 1 k parts and a 10 V source: a quick operating-point run, with limits so it has a yield.
fn divider() -> Value {
    json!({"bsc": 1, "name": "div", "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 10]], "p": {"v": 10}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000}},
        {"id": "R2", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

fn short_args() -> Value {
    json!({"analysis": "op", "mode": "mc", "runs": 20, "seed": 1, "measurements": [{"name": "Vout", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1}]})
}

fn long_args() -> Value {
    json!({"analysis": "tran", "mode": "mc", "runs": LONG_RUNS, "seed": 7, "stop": "25m", "maxStep": "1u", "measurements": [{"name": "Vout", "kind": "final", "signal": "V(OUT)"}]})
}

struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    id: i64,
    /// `params` of every `notifications/tasks/status` seen.
    statuses: Vec<Value>,
}

impl Mcp {
    fn start(name: &str, ui: bool) -> Mcp {
        let dir = std::env::temp_dir().join(format!("bs-mcp-apps-task-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["config/BetterSPICE/parts", "examples", "work"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        let cfg = dir.join("config");
        let mut child = Command::new(PathBuf::from(env!("CARGO_BIN_EXE_bspice")))
            .arg("mcp")
            .env("BSPICE_PORT", "1")
            .env("BSPICE_HEADLESS", "1")
            .env_remove("BSPICE_MCP_APPS")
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
            for l in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(l).is_err() {
                    break;
                }
            }
        });
        let mut m = Mcp { child, stdin: Some(stdin), lines, id: 0, statuses: vec![] };
        let caps = if ui { json!({"extensions": {UI: {"mimeTypes": [MIME]}}}) } else { json!({}) };
        m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": caps, "clientInfo": {"name": "mcp-apps-task", "version": "0"}}));
        m.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}}));
        m
    }

    fn send(&mut self, v: Value) {
        let s = self.stdin.as_mut().unwrap();
        writeln!(s, "{v}").unwrap();
        s.flush().unwrap();
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let id = self.id;
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        let deadline = Instant::now() + LIMIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = self.lines.recv_timeout(left).unwrap_or_else(|_| panic!("no answer to `{method}` in {LIMIT:?}"));
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["method"] == "notifications/tasks/status" {
                self.statuses.push(v["params"].clone());
                continue;
            }
            if v.get("id").and_then(Value::as_i64) == Some(id) {
                return v;
            }
        }
    }

    fn call(&mut self, name: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": name, "arguments": args}));
        assert!(r.get("error").is_none(), "`{name}` failed: {r}");
        r["result"].clone()
    }

    fn create(&mut self, tool: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args, "task": {"ttl": 120000}}));
        assert!(r.get("error").is_none(), "task `{tool}` refused: {r}");
        r["result"].clone()
    }

    fn open(&mut self, doc: Value) {
        self.call("open_circuit", json!({"json": doc}));
    }

    /// Poll the card's `task_state` until the state is `want`; returns that view.
    fn wait_card(&mut self, id: &str, want: &str) -> Value {
        let end = Instant::now() + LIMIT;
        loop {
            let r = self.call("task_state", json!({"taskId": id}));
            let v = r["_meta"][KEY].clone();
            if v["task"]["state"] == want {
                return v;
            }
            assert!(Instant::now() < end, "the card never reached `{want}`: {v}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        drop(self.stdin.take());
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn a_task_for_a_card_client_starts_the_working_card_and_ends_in_the_done_card() {
    let _g = serial();
    let mut m = Mcp::start("done", true);
    m.open(divider());
    let created = m.create("tolerance", short_args());
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    // the Working card: the creation result carries it
    let w = &created["_meta"][KEY];
    assert_eq!(w["tool"], "tolerance", "{created}");
    assert_eq!((w["task"]["state"].as_str(), w["task"]["id"].as_str()), (Some("working"), Some(id.as_str())), "{w}");
    assert_eq!(w["task"]["title"], "Monte Carlo \u{b7} 20 runs \u{b7} Vout of V(OUT)");
    assert_eq!(w["task"]["runs"], 20);
    assert_eq!(w["circuit"]["name"], "div", "Open in BetterSPICE needs the circuit");
    // the Done card: the poll, tasks/result and the terminal notification carry the same
    let done = m.wait_card(&id, "done");
    let t = &done["task"]["tol"];
    assert_eq!(done["task"]["title"], "Monte Carlo \u{b7} 20 runs \u{b7} Vout of V(OUT)");
    let plain = m.call("tolerance", short_args());
    let plain_v = &plain["_meta"][KEY];
    assert_eq!(plain_v["task"]["tol"], done["task"]["tol"], "the task and the plain call give the same figures");
    assert_eq!(t["yieldPct"], 100.0);
    assert_eq!((t["count"].as_u64(), t["pass"].as_u64(), t["limitMin"].as_f64(), t["limitMax"].as_f64()), (Some(20), Some(20), Some(4.9), Some(5.1)));
    assert!((t["nominal"].as_f64().unwrap() - 5.0).abs() < 1e-9 && t["sigma"].as_f64().unwrap() > 0.0, "{t}");
    assert!(t["min"].as_f64().unwrap() <= t["mean"].as_f64().unwrap() && t["mean"].as_f64().unwrap() <= t["max"].as_f64().unwrap());
    let sens = t["sens"].as_array().unwrap();
    assert_eq!(sens.len(), 2, "R1 and R2");
    assert!(sens[0]["share"].as_f64().unwrap() >= sens[1]["share"].as_f64().unwrap(), "most first");
    assert_eq!((sens[0]["key"].as_str(), sens[0]["tolPct"].as_f64()), (Some("r"), Some(1.0)));
    assert_eq!((t["seed"].as_u64(), t["failed"].as_u64(), t["dist"].as_str()), (Some(1), Some(0), Some("gauss")));
    let r = m.rpc("tasks/result", json!({"taskId": id}));
    assert_eq!(r["result"]["_meta"][KEY]["task"]["tol"], done["task"]["tol"], "{r}");
    assert_eq!(r["result"]["_meta"]["io.modelcontextprotocol/related-task"]["taskId"], id.as_str());
    // the terminal status notification carries the view too
    let n = m.statuses.iter().find(|p| p["taskId"] == id.as_str() && p["status"] == "completed").unwrap_or_else(|| panic!("{:?}", m.statuses));
    assert_eq!(n["_meta"][KEY]["task"]["state"], "done");
}

#[test]
fn cancel_ends_the_card_and_the_task() {
    let _g = serial();
    let mut m = Mcp::start("cancel", true);
    m.open(square_rc());
    let created = m.create("tolerance", long_args());
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    let r = m.call("task_cancel", json!({"taskId": id}));
    assert_eq!(r["_meta"][KEY]["task"]["state"], "cancelled", "{r}");
    assert!(r.get("isError").is_none());
    let t = m.rpc("tasks/get", json!({"taskId": id}));
    assert_eq!(t["result"]["task"]["status"], "cancelled");
    // a second Cancel keeps the state
    let again = m.call("task_cancel", json!({"taskId": id}));
    assert_eq!(again["_meta"][KEY]["task"]["state"], "cancelled");
}

#[test]
fn a_working_poll_tells_how_far_the_run_is_and_never_invents_it() {
    let _g = serial();
    let mut m = Mcp::start("poll", true);
    m.open(square_rc());
    let created = m.create("tolerance", long_args());
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    let mut seen: Vec<Option<f64>> = vec![];
    let end = Instant::now() + LIMIT;
    loop {
        let v = m.call("task_state", json!({"taskId": id}))["_meta"][KEY].clone();
        if v["task"]["state"] == "done" {
            break;
        }
        assert_eq!(v["task"]["state"], "working");
        assert_eq!(v["task"]["message"], "The operation is now in progress.");
        seen.push(v["task"]["fraction"].as_f64());
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(30));
    }
    let f: Vec<f64> = seen.iter().flatten().copied().collect();
    assert!(f.iter().all(|x| (0.0..=1.0).contains(x)), "{f:?}");
    assert!(f.windows(2).all(|w| w[0] <= w[1] + 1e-9), "progress never goes back: {f:?}");
    assert!(f.iter().any(|x| *x > 0.0 && *x < 1.0), "a long run shows part way at least once: {f:?}");
}

#[test]
fn run_again_starts_a_new_background_run_from_the_cards_arguments() {
    let _g = serial();
    let mut m = Mcp::start("again", true);
    m.open(divider());
    let created = m.create("tolerance", short_args());
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    let first = m.wait_card(&id, "done");
    let args = first["task"]["args"].clone();
    assert_eq!(args["runs"], 20, "the card keeps what it ran with");
    let r = m.call("task_start", json!({"tool": "tolerance", "arguments": args}));
    let v = &r["_meta"][KEY];
    let id2 = v["task"]["id"].as_str().unwrap().to_string();
    assert_ne!(id2, id);
    assert_eq!(v["task"]["state"], "working");
    let second = m.wait_card(&id2, "done");
    assert_eq!(second["task"]["tol"], first["task"]["tol"], "the same seed gives the same figures");
    let bad = m.call("task_start", json!({"tool": "simulate", "arguments": {}}));
    assert_eq!(bad["isError"], true);
}

#[test]
fn a_failed_run_is_a_failed_card() {
    let _g = serial();
    let mut m = Mcp::start("failed", true);
    m.open(divider());
    let created = m.create("tolerance", json!({"analysis": "op", "runs": 5, "measurements": [{"name": "Vout", "kind": "final", "signal": "V(NOPE)"}], "mode": "mc", "metric": "nope"}));
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    let v = m.wait_card(&id, "failed");
    assert!(v["task"]["message"].as_str().is_some_and(|t| !t.is_empty()), "{v}");
}

#[test]
fn a_plain_tolerance_call_is_the_done_card() {
    let _g = serial();
    let mut m = Mcp::start("plain", true);
    m.open(divider());
    let r = m.call("tolerance", short_args());
    let v = &r["_meta"][KEY];
    assert_eq!((v["task"]["state"].as_str(), v["task"]["id"].is_null(), v["task"]["async"].as_bool()), (Some("done"), true, Some(false)), "{v}");
    assert_eq!(v["task"]["tol"]["name"], "Vout");
    // no measurements: no statistics, so the circuit's card
    let r = m.call("tolerance", json!({"analysis": "op", "runs": 5}));
    assert!(r["_meta"][KEY]["task"].is_null() && r["_meta"][KEY]["circuit"].is_object(), "{r}");
}

#[test]
fn a_client_without_cards_gets_none_of_it() {
    let _g = serial();
    let mut m = Mcp::start("plainclient", false);
    m.open(divider());
    let created = m.create("tolerance", short_args());
    assert!(created.get("_meta").is_none(), "{created}");
    let id = created["task"]["taskId"].as_str().unwrap().to_string();
    let r = m.rpc("tasks/result", json!({"taskId": id}));
    assert!(r["result"]["_meta"].get(KEY).is_none(), "{r}");
    for t in ["task_state", "task_cancel", "task_start"] {
        let e = m.rpc("tools/call", json!({"name": t, "arguments": {"taskId": id}}));
        assert!(e["error"]["message"].as_str().is_some_and(|x| x.contains("Unknown tool")), "{t}: {e}");
    }
    assert!(m.statuses.iter().all(|p| p.get("_meta").is_none()), "{:?}", m.statuses);
    let tl = m.rpc("tools/list", json!({}));
    assert!(tl["result"]["tools"].as_array().unwrap().iter().all(|t| !["task_state", "task_cancel", "task_start"].contains(&t["name"].as_str().unwrap())));
}

#[test]
fn the_card_tools_are_app_only_and_listed_for_a_card_client() {
    let _g = serial();
    let mut m = Mcp::start("list", true);
    let tl = m.rpc("tools/list", json!({}));
    let tools = tl["result"]["tools"].as_array().unwrap();
    for n in ["task_state", "task_cancel", "task_start"] {
        let t = tools.iter().find(|t| t["name"] == n).unwrap_or_else(|| panic!("{n} not listed"));
        assert_eq!(t["_meta"]["ui"]["visibility"], json!(["app"]), "{n}");
    }
    let tol = tools.iter().find(|t| t["name"] == "tolerance").unwrap();
    assert_eq!(tol["_meta"]["ui"]["resourceUri"], "ui://betterspice/view", "the page is linked to tolerance");
}
