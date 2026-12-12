//! MCP Apps view data in app mode: a real `bspice mcp` child (stdio, newline-delimited JSON-RPC 2.0) as a client that
//! declares `io.modelcontextprotocol/ui`, connected to a fake window (the control-API hub of `app_cli.rs`, no app).
//! The fake answers `simulate` and `get_waveform` as the window does; one case never answers `get_waveform`.
//!
//! Review of M4, cases F2 (probed signal first), F3 (a current sweep in amps), F6 (a window that stops answering must
//! not hold the tool result) and F8 (no ground row in the operating point).

use bs_cli::hub::{Hub, UiLink, UiRequest};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const TOKEN: &str = "fake-app-token-0123456789abcdef";
const UI: &str = "io.modelcontextprotocol/ui";
const MIME: &str = "text/html;profile=mcp-app";
const KEY: &str = "betterspice/view";

/// The circuit of the fake window: OUT with a probe named "Output ripple", a voltage and a current source.
fn doc() -> Value {
    json!({"bsc": 1, "name": "probed", "sim": {}, "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 5.0}},
        {"id": "I1", "type": "idc", "pins": [[0, 0], [0, 4]], "p": {"i": 1e-3}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [8, 0]], "p": {"r": 1000.0}},
        {"id": "C1", "type": "cap", "pins": [[8, 0], [8, 4]], "p": {"c": 1e-6}},
        {"id": "G1", "type": "gnd", "pins": [[0, 4]]}],
        "wires": [[0, 4, 8, 4]], "labels": [{"name": "OUT", "at": [8, 0]}],
        "probes": [{"label": "V OUT", "kind": "v", "at": [8, 0], "name": "Output ripple"}]})
}

struct FakeUi(Mutex<Sender<UiRequest>>);
impl UiLink for FakeUi {
    fn send(&self, req: &UiRequest) -> Result<(), String> {
        self.0.lock().unwrap().send(req.clone()).map_err(|e| e.to_string())
    }
}

/// A fake window. `simulate` answers `sim`; `get_waveform` answers a two-point wave of the asked name, or nothing at
/// all when `waves` is false (a window that stopped answering).
fn fake_app(sim: Value, waves: bool) -> (u16, Arc<Hub>) {
    let port = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
    let hub = Hub::new(TOKEN.into(), None, false, "BetterSPICE (fake)");
    let (tx, rx) = channel::<UiRequest>();
    hub.set_ui(Arc::new(FakeUi(Mutex::new(tx))));
    hub.emit("bridge.ready", json!({}));
    hub.listen(port).unwrap();
    let h = hub.clone();
    std::thread::spawn(move || {
        for r in rx {
            let res = match r.method.as_str() {
                "get_circuit" | "get_engine_input" => json!({"path": null, "dirty": false, "doc": doc()}),
                "simulate" => sim.clone(),
                "get_waveform" if !waves => continue,
                "get_waveform" => json!({"name": r.params["name"], "unit": "V", "x": [0.0, 1e-3], "y": [0.0, 1.0]}),
                m => json!({"echo": m}),
            };
            h.reply(r.rid, Some(res), None);
        }
    });
    (port, hub)
}

struct Mcp {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    id: i64,
}

impl Mcp {
    fn start(port: u16, name: &str) -> Mcp {
        Mcp::start_with_app(port, name, |_| {})
    }

    /// `app` fills the folder bspice looks in for the desktop app (`BSPICE_APP_DIR`): never the real app.
    fn start_with_app(port: u16, name: &str, app: impl FnOnce(&std::path::Path)) -> Mcp {
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("mcp-apps-view-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("work")).unwrap();
        std::fs::create_dir_all(dir.join("app")).unwrap();
        app(&dir.join("app"));
        std::fs::write(dir.join("agent-token"), TOKEN).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_bspice"))
            .arg("mcp")
            .env("BSPICE_PORT", port.to_string())
            .env_remove("BSPICE_HEADLESS")
            .env_remove("BSPICE_MCP_APPS")
            .env("BSPICE_PSPICE", "off")
            .env("BSPICE_APP_DIR", dir.join("app"))
            .env("BSPICE_AGENT_TOKEN", dir.join("agent-token"))
            .env("APPDATA", dir.join("config"))
            .env("XDG_CONFIG_HOME", dir.join("config"))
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
        let mut m = Mcp { child, stdin, lines, id: 0 };
        let caps = json!({"extensions": {UI: {"mimeTypes": [MIME]}}});
        m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": caps, "clientInfo": {"name": "mcp-apps-view", "version": "0"}}), 30);
        writeln!(m.stdin, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})).unwrap();
        m
    }

    /// One request, its answer within `secs`; panics (fails the case) when none comes.
    fn rpc(&mut self, method: &str, params: Value, secs: u64) -> Value {
        self.id += 1;
        writeln!(self.stdin, "{}", json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params})).unwrap();
        self.stdin.flush().unwrap();
        let end = Instant::now() + Duration::from_secs(secs);
        loop {
            let left = end.saturating_duration_since(Instant::now());
            let l = self.lines.recv_timeout(left).unwrap_or_else(|_| panic!("no answer to {method} within {secs} s"));
            let v: Value = serde_json::from_str(&l).unwrap_or(Value::Null);
            if v["id"] == json!(self.id) {
                return v;
            }
        }
    }

    /// The view data of one tool call.
    fn view(&mut self, tool: &str, args: Value, secs: u64) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args}), secs);
        r["result"]["_meta"][KEY].clone()
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn names(plot: &Value) -> Vec<String> {
    plot["series"].as_array().map(|a| a.iter().filter_map(|s| s["name"].as_str().map(String::from)).collect()).unwrap_or_default()
}

/// F6: a window that answers `simulate` and then never `get_waveform` must not hold the tool result for 8 x 30 s. The
/// result comes within a few seconds and still shows the circuit.
#[test]
fn a_silent_window_does_not_hold_the_simulate_result() {
    let sigs: Vec<String> = (1..=8).map(|k| format!("V(N{k})")).collect();
    let (port, _hub) = fake_app(json!({"analysis": "tran", "signals": sigs, "points": 2, "measurements": {}}), false);
    let mut m = Mcp::start(port, "silent");
    let t = Instant::now();
    let v = m.view("simulate", json!({"analysis": "tran", "stop": "1m"}), 20);
    assert!(t.elapsed() < Duration::from_secs(15), "the result took {:?}", t.elapsed());
    assert_eq!(v["circuit"]["name"], "probed", "{v}");
    assert!(v["plot"].is_null(), "{v}");
}

/// F2, F3 and F8 through the window: the probed signal first, a current sweep in amps, no ground row.
#[test]
fn the_window_view_follows_probes_units_and_ground() {
    // F2: nine signals, the probed V(OUT) last in the window's order
    let mut sigs: Vec<String> = (1..=8).map(|k| format!("V(N{k})")).collect();
    sigs.push("V(OUT)".into());
    let (port, _hub) = fake_app(json!({"analysis": "tran", "signals": sigs, "points": 2, "measurements": {}}), true);
    let mut m = Mcp::start(port, "probes");
    let v = m.view("simulate", json!({"analysis": "tran", "stop": "1m"}), 60);
    assert_eq!(names(&v["plot"]).first().map(String::as_str), Some("V(OUT)"), "{:?}", names(&v["plot"]));
    drop(m);

    // F3: a DC sweep of I1
    let (port, _hub) = fake_app(json!({"analysis": "dc", "signals": ["V(OUT)"], "points": 2, "measurements": {}}), true);
    let mut m = Mcp::start(port, "amps");
    let v = m.view("simulate", json!({"analysis": "dc", "source": "I1", "start": 0, "stop": "1m", "step": "0.1m"}), 60);
    assert_eq!(v["plot"]["xUnit"], "A", "{v}");
    drop(m);

    // F8: the operating point
    let (port, _hub) = fake_app(json!({"analysis": "op", "measurements": {"V(0)": 0.0, "V(OUT)": 5.0}}), true);
    let mut m = Mcp::start(port, "ground");
    let v = m.view("simulate", json!({"analysis": "op"}), 60);
    let rows: Vec<String> = v["values"].as_array().map(|a| a.iter().filter_map(|r| r["name"].as_str().map(String::from)).collect()).unwrap_or_default();
    assert_eq!(rows, vec!["V(OUT)".to_string()], "{v}");
}

/// The card's Open in BetterSPICE: no app beside bspice gives one line; a (fake) app is started with the card's circuit
/// written to a .bsc. The fake is a copy of bspice, which ends at once on the file argument.
#[test]
fn open_in_app_starts_the_app_beside_bspice_or_says_it_is_missing() {
    let card = json!({"bsc": 1, "name": "divider", "parts": [{"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {"r": 1000.0}}], "wires": []});
    let call = json!({"name": "open_in_app", "arguments": {"circuit": card, "name": "divider.bsc"}});

    let mut none = Mcp::start_with_app(1, "open-none", |_| {});
    let listed = none.rpc("tools/list", json!({}), 30);
    let tool = listed["result"]["tools"].as_array().unwrap().iter().find(|t| t["name"] == "open_in_app").cloned().expect("listed for the card");
    assert_eq!(tool["_meta"]["ui"]["visibility"], json!(["app"]));
    let r = none.rpc("tools/call", call.clone(), 30)["result"].clone();
    assert_eq!(r["isError"], json!(true), "{r}");
    assert_eq!(r["content"][0]["text"], json!("BetterSPICE app not found"));

    let mut fake = Mcp::start_with_app(1, "open-fake", |d| {
        std::fs::copy(env!("CARGO_BIN_EXE_bspice"), d.join(format!("betterspice{}", std::env::consts::EXE_SUFFIX))).unwrap();
    });
    let r = fake.rpc("tools/call", call, 30)["result"].clone();
    assert!(r.get("isError").is_none(), "{r}");
    assert_eq!(r["content"][0]["text"], json!("Opened divider.bsc in BetterSPICE."));
    let file = PathBuf::from(r["structuredContent"]["opened"].as_str().expect("the file it opened"));
    let written: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(written["parts"][0]["id"], "R1", "the card's circuit");
    assert!(r["structuredContent"]["app"].as_str().unwrap().contains("open-fake"), "the fake, never the real app: {r}");
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}
