//! MCP file uploads (tracker item M3): a client hands the server a file inline in `tools/call`.
//!
//! Tests first, through a real `bspice mcp` child on stdio (newline-delimited JSON-RPC 2.0). Every case drives the
//! server the way an MCP host does: `initialize`, a `tools/call` carrying a `.bsc` file or its content, then the tool's
//! normal arguments. On 915d062e8 no tool has an upload argument: `simulate`/`get_report` silently run on the open
//! document, `export_spice` answers "needs `path`", `run_analysis` rejects `content` as an unknown parameter and
//! `measure`/`save_circuit` ignore the extra fields. Every upload case below fails at its first assertion; that is the
//! red-first proof for the M3 build.
//!
//! # The wire contract (the M3 build implements exactly this)
//!
//! The core MCP revision has no upload
//! method: a file travels as ordinary JSON in `tools/call` arguments. The argument name is **not** `file`: `--file` is
//! a `bspice app` global option and a tool property named `file` would shadow it (`app_cmd.rs` refuses that).
//!
//! ## 1. The upload argument
//!
//! A tool that can read a `.bsc` file accepts one of these instead of the open document (or instead of `path`):
//!
//! ```json
//! {"name": "divider.bsc", "content": "<the file's UTF-8 text>"}
//! {"name": "divider.bsc", "base64": "<standard base64 of the file bytes>"}
//! ```
//!
//! - Exactly one of `content` and `base64`; both is a refusal, neither means "no upload, use the normal arguments".
//! - `name` is required whenever one of the two is present. It is the client's file name, used for the extension
//!   check, the messages and the result's `file` label; it is **never used as a path**.
//! - `name` is a plain file name, at most 128 characters: a `/` or `\` separator, a `:` (drive or stream), a `.` or
//!   `..` component, a NUL or any other control character, an empty name, or an extension outside the tool's
//!   allowlist is refused. Nothing is written for a refused name, inside or outside the temp folder.
//! - `base64` is the standard RFC 4648 alphabet with padding (the decoder `import_file` already uses). URL-safe
//!   `-`/`_`, a broken length, or a character outside the alphabet is a refusal.
//! - Circuit tools decode the bytes and require UTF-8 text: a UTF-8 BOM is dropped, a NUL byte says "binary",
//!   a UTF-16 byte-order mark says "UTF-16", other invalid UTF-8 names the offset (the `fsx::decode` messages the
//!   path form gives). CRLF line endings are valid JSON whitespace and load unchanged. `content` is text by
//!   definition; the same UTF-8 check applies to it after encoding.
//! - Size: at most **20 MiB (20 971 520 bytes)** of decoded bytes per upload. `content` longer than that, or a
//!   `base64` string longer than `4 * ceil(20 MiB / 3)` bytes, is refused before it is decoded. An empty payload is
//!   refused.
//! - `path` together with an upload is a refusal on the tools that have a `path` (`export_spice`, `fmea`,
//!   `import_file`): one source of the file, not two.
//!
//! ## 2. Which tools accept it
//!
//! | tool | the upload means | result |
//! |---|---|---|
//! | `simulate` | run this deck instead of the open document | the same summary as the same deck opened by `path`; the session's last result and waveform columns become this run (so `measure`, `get_measurements` and `get_waveform` read it); the open document, its path and its save state are not touched |
//! | `run_analysis` | the same | exactly what `simulate` answers for the same upload |
//! | `fmea` | analyse this deck (headless) | `rows`, `summary`, `nominal`, `faultsPlanned`, `faultsRun`, `failedRuns`, `noFailureData`, `noRating` and `seed` equal the `path` form; `file` is the upload `name` |
//! | `verify_circuit` | compare this deck with ngspice | the automatic spec (an upload has no `.verify.json` sidecar); `file` is the upload `name`; the analyses and `pass` equal the same deck opened by `path` |
//! | `get_report` | report this deck | the HTML report of the upload; with `out` it is written there, without `out` it goes to the system temp folder as `<stem>.report.html` (where `<stem>` comes from the upload name) and that file exists after the call; `bytes` and `text` as today |
//! | `export_spice` | export this deck; `path` becomes optional | `{path: <name>, hier, netlist, mode}`: `path` is the provided name, never a server temp path, and `netlist` is byte-identical to `export_spice {path}` on the same bytes |
//! | `import_file` | importer bytes or text (already `name+base64`; `content` is the text alias) | as today; the name must be an import extension and `path` + upload is refused |
//!
//! `measure`, `get_measurements`, `get_waveform`, `save_circuit`, `tolerance`, `temp_sweep`, `get_derating` and every
//! other tool do **not** take an upload: a `content`/`base64` argument on them is refused with `E_PARAM` and a message
//! naming the tools that do accept one (never silently ignored). `open_circuit {json}` stays the inline-document form;
//! it gets no upload argument.
//!
//! ## 3. Where the upload is stored
//!
//! A decoded upload goes to one fresh private directory named `bspice-upload-*` under the process' temp directory
//! (`std::env::temp_dir()`), in a server-chosen file name; a text upload is written after the UTF-8 check, so the
//! engine sees clean JSON. The directory is removed before the reply is written, on success and on every error path;
//! after any upload call the temp directory holds no `bspice-upload-*` entry. Nothing is written outside that
//! directory except the paths the caller already names (`get_report`'s `out`, `get_derating`'s `out`). The results
//! that report a file (`export_spice`'s `path`, `fmea`'s and `verify_circuit`'s `file`) carry the provided `name`,
//! never the upload's temp path.
//!
//! ## 4. Refusal codes and messages
//!
//! A refusal is a normal tool error: `result.isError == true`, the text inside the data marker, and `E_FILE` or
//! `E_PARAM` in it (the code travels in the message or in `data.diags`):
//!
//! - `E_PARAM`: `content` and `base64` together, `name` missing, `path` together with an upload, or an upload on a
//!   tool that does not accept one. The message names the rule and, for the tool case, the tools that accept one.
//! - `E_FILE`: oversized, empty, invalid base64, a name that is a path (or too long, or with a control character, or
//!   the wrong extension), bytes that are not UTF-8 text, or a temp-file write failure. The message names the
//!   uploaded name (sanitized), the size and, for text, what is wrong with the bytes. Content is never echoed.
//!
//! A refusal changes nothing: the open document, the last result and every file stay as they were, and no temp file
//! is left behind.
//!
//! ## 5. Everything else stays as it is
//!
//! `tools/list` keeps every existing property and adds `content`/`base64`/`name` on the seven tools above;
//! `export_spice`'s `path` is no longer in `required` but stays a property. A path-based `open_circuit`,
//! `simulate`, `measure`, `export_spice`, `get_report`, `fmea` or `import_file {name+base64}` call answers exactly as
//! before, and a refused upload between two such calls changes nothing.
use base64::Engine as _;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

/// Largest decoded upload the contract allows (20 MiB), from section 1.
const UPLOAD_LIMIT: usize = 20 * 1024 * 1024;
/// Longest upload name the contract allows, from section 1.
const MAX_NAME: usize = 128;
/// Longest wait for any answer: a hung child fails the case instead of hanging the suite (each MCP child stays under
/// 120 s).
const LIMIT: Duration = Duration::from_secs(120);
/// How long the child may take to exit after its stdin closes.
const EXIT_LIMIT: Duration = Duration::from_secs(10);

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// A fresh folder for one case: `config` is the user library and token folder, `examples` the example folder, `work`
/// the process working directory and `childtmp` the child's temp directory (so a temp leak is visible and belongs to
/// the case).
fn sandbox(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-mcp-upload-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for sub in ["config/BetterSPICE/parts", "examples", "work", "childtmp"] {
        std::fs::create_dir_all(d.join(sub)).unwrap();
    }
    d
}

/// A 1 kHz square wave, 1 V, into a 1 k / 100 nF low-pass: op, a transient with real dynamics and named
/// measurements all read the same deterministic numbers.
fn rc_deck() -> Value {
    json!({"bsc": 1, "name": "square-rc", "parts": [
        {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]], "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000, "tol": 5}},
        {"id": "C1", "type": "cap", "pins": [[10, 0], [10, 10]], "p": {"c": 100e-9, "tol": 10}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// A 10 V source into two 1 k parts: V(OUT) is 5.0 V at the operating point, the value every upload case checks.
fn divider_deck() -> Value {
    json!({"bsc": 1, "name": "divider", "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 10]], "p": {"v": 10}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [10, 0]], "p": {"r": 1000}},
        {"id": "R2", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
        {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
      "wires": [[10, 10, 0, 10]], "labels": [{"name": "OUT", "at": [10, 0]}], "probes": []})
}

/// The compact JSON text of a deck, which is what a client uploads as `content`.
fn deck_text(deck: &Value) -> String {
    serde_json::to_string(deck).unwrap()
}

/// A deck written under the child's working directory; the path form uses it.
fn write_deck(dir: &Path, name: &str, deck: &Value) -> PathBuf {
    let p = dir.join("work").join(name);
    std::fs::write(&p, deck_text(deck)).unwrap();
    p
}

/// The `content` form of the upload argument (contract section 1).
fn text_upload(name: &str, text: &str) -> Value {
    json!({"name": name, "content": text})
}

/// The `base64` form of the upload argument.
fn bytes_upload(name: &str, bytes: &[u8]) -> Value {
    json!({"name": name, "base64": base64::engine::general_purpose::STANDARD.encode(bytes)})
}

/// A tool's own arguments with an upload merged in (an upload plus `analysis`, `measurements`, ...).
fn with_upload(args: Value, upload: Value) -> Value {
    let mut out = args;
    let o = out.as_object_mut().expect("tool arguments are an object");
    for (k, v) in upload.as_object().expect("the upload is an object") {
        o.insert(k.clone(), v.clone());
    }
    out
}

/// A member measurement for the divider: 5.0 V inside 4.9..5.1.
fn vout_measurement() -> Value {
    json!({"name": "Vout", "kind": "final", "signal": "V(OUT)", "min": 4.9, "max": 5.1})
}

/// `bspice mcp` is one line of JSON-RPC per message; the reader thread lets every wait time out with a message.
struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    id: i64,
    /// The child's temp directory, so a case can assert no upload is left behind.
    childtmp: PathBuf,
    reaped: bool,
}

impl Mcp {
    fn start(dir: &Path) -> Mcp {
        let cfg = dir.join("config");
        let tmp = dir.join("childtmp");
        let mut child = Command::new(bin())
            .arg("mcp")
            .env("BSPICE_PORT", "1")
            .env("BSPICE_HEADLESS", "1")
            .env("BSPICE_PSPICE", "off")
            .env("BSPICE_AGENT_TOKEN", dir.join("agent-token"))
            .env("BSPICE_EXAMPLES", dir.join("examples"))
            .env("APPDATA", &cfg)
            .env("XDG_CONFIG_HOME", &cfg)
            .env("TMPDIR", &tmp)
            .env("TMP", &tmp)
            .env("TEMP", &tmp)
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
        let mut m = Mcp { child, stdin: Some(stdin), lines, id: 0, childtmp: tmp, reaped: false };
        let init = m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "mcp-upload-test", "version": "0"}}));
        assert_eq!(init["result"]["serverInfo"]["name"], "bspice", "the child must be the bspice mcp server: {init}");
        m.notify("notifications/initialized", json!({}));
        m
    }

    fn notify(&mut self, method: &str, params: Value) {
        let stdin = self.stdin.as_mut().expect("the child's stdin is open");
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "method": method, "params": params})).unwrap();
        stdin.flush().unwrap();
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let id = self.id;
        {
            let stdin = self.stdin.as_mut().expect("the child's stdin is open");
            writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
            stdin.flush().unwrap();
        }
        let deadline = Instant::now() + LIMIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = match self.lines.recv_timeout(left) {
                Ok(l) => l,
                Err(_) => panic!("bspice mcp did not answer `{method}` (id {id}) within {LIMIT:?}: the request hangs"),
            };
            let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("bspice mcp wrote a line that is not JSON ({e}): {}", clip(&line)));
            if v.get("id").and_then(Value::as_i64) == Some(id) {
                return v;
            }
            if v.get("id").map(|x| !x.is_null()).unwrap_or(false) {
                panic!("bspice mcp answered id {} while `{method}` (id {id}) was pending: {}", v["id"], clip(&v.to_string()));
            }
            // any notification (a task status, a log note) is not part of this contract: drop it
        }
    }

    /// The `result` object of a call that must not fail.
    fn call(&mut self, tool: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args}));
        assert!(r.get("error").is_none(), "`{tool}` was refused at the JSON-RPC level: {}", clip(&r.to_string()));
        let result = r["result"].clone();
        assert_ne!(result.get("isError").and_then(Value::as_bool), Some(true), "`{tool}` failed: {}", clip(&result_text(&result)));
        result
    }

    /// A call that must be refused as a tool error; returns the whole `CallToolResult` (its text is the message).
    fn refused(&mut self, tool: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args}));
        assert!(r.get("error").is_none(), "`{tool}` must be refused as a tool error (isError), not as a JSON-RPC error: {}", clip(&r.to_string()));
        let result = r["result"].clone();
        assert_eq!(result.get("isError").and_then(Value::as_bool), Some(true), "`{tool}` had to be refused, but it ran: {}", clip(&result_text(&result)));
        result
    }

    /// A task-augmented call: the reply must be a CreateTaskResult; returns its Task.
    fn create_task(&mut self, tool: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args, "task": {"ttl": 60000}}));
        assert!(r.get("error").is_none(), "the task-augmented `{tool}` call was refused: {}", clip(&r.to_string()));
        r.pointer("/result/task").cloned().unwrap_or_else(|| panic!("no CreateTaskResult from `{tool}`: {}", clip(&r.to_string())))
    }

    /// Poll `tasks/get` until the task is terminal; returns its status.
    fn wait_task(&mut self, id: &str) -> String {
        let deadline = Instant::now() + LIMIT;
        loop {
            let r = self.rpc("tasks/get", json!({"taskId": id}));
            assert!(r.get("error").is_none(), "tasks/get {id} failed: {}", clip(&r.to_string()));
            let t = r.pointer("/result/task").unwrap_or_else(|| panic!("tasks/get has no result.task: {}", clip(&r.to_string())));
            let st = t["status"].as_str().unwrap_or_else(|| panic!("the task has no string status: {t}")).to_string();
            match st.as_str() {
                "completed" | "failed" => return st,
                "working" => {}
                "cancelled" => panic!("the upload task was cancelled: {t}"),
                other => panic!("the task has an unknown status `{other}`: {t}"),
            }
            assert!(Instant::now() < deadline, "the upload task {id} is still working after {LIMIT:?}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// The `result` of `tasks/result` (the CallToolResult the plain call would have returned).
    fn task_result(&mut self, id: &str) -> Value {
        let r = self.rpc("tasks/result", json!({"taskId": id}));
        assert!(r.get("error").is_none(), "tasks/result {id} failed: {}", clip(&r.to_string()));
        r["result"].clone()
    }

    /// Close stdin: the server answers EOF by exiting 0, as every `bspice mcp` run must.
    fn finish(mut self) {
        drop(self.stdin.take());
        let deadline = Instant::now() + EXIT_LIMIT;
        loop {
            match self.child.try_wait().unwrap() {
                Some(st) => {
                    self.reaped = true;
                    assert!(st.success(), "bspice mcp exited with {st} after its stdin closed");
                    return;
                }
                None if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
                None => panic!("bspice mcp did not exit within {EXIT_LIMIT:?} of its stdin closing"),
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

fn clip(s: &str) -> String {
    let mut t: String = s.chars().take(600).collect();
    if t.len() < s.len() {
        t.push_str(" ...");
    }
    t
}

/// The text of a `CallToolResult` (the first text block), or its whole JSON when it has none.
fn result_text(result: &Value) -> String {
    result
        .get("content")
        .and_then(Value::as_array)
        .and_then(|c| c.first())
        .and_then(|c| c.get("text"))
        .and_then(Value::as_str)
        .map(String::from)
        .unwrap_or_else(|| result.to_string())
}

/// The text inside a tool result's `<untrusted-data ...>` marker, the marker line itself excluded.
fn data_body(text: &str) -> &str {
    let body = text.strip_prefix("<untrusted-data").and_then(|r| r.split_once('\n')).map(|(_, r)| r).unwrap_or(text);
    body.strip_suffix("</untrusted-data>").unwrap_or(body).trim_end_matches('\n')
}

/// The JSON text inside a tool result's `<untrusted-data ...>` marker.
fn parse_data(text: &str) -> Value {
    let body = data_body(text);
    serde_json::from_str(body).unwrap_or_else(|e| panic!("the tool result is not the JSON of the data marker ({e}): {}", clip(body)))
}

fn data_object(result: &Value) -> Value {
    parse_data(&result_text(result))
}

/// Every entry under `dir`, recursively, as sorted relative paths; a missing directory is an empty list.
fn snapshot(dir: &Path) -> BTreeSet<String> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeSet<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            let rel = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            out.insert(rel);
            if p.is_dir() && !p.is_symlink() {
                walk(base, &p, out);
            }
        }
    }
    let mut out = BTreeSet::new();
    walk(dir, dir, &mut out);
    out
}

/// The `bspice-upload-*` directories and files left under `dir` (recursively); the contract allows none.
fn upload_leftovers(dir: &Path) -> Vec<String> {
    snapshot(dir).into_iter().filter(|rel| rel.split('/').any(|part| part.starts_with("bspice-upload-"))).collect()
}

fn assert_no_upload_left(tmp: &Path, when: &str) {
    let left = upload_leftovers(tmp);
    assert!(left.is_empty(), "{when}: the upload's temp directory or file was left behind under {}: {left:?}", tmp.display());
}

/// A refused call: `isError`, the refusal code, every needle in the message, and no upload temp left behind.
/// Returns the message text.
fn check_refused(m: &mut Mcp, tool: &str, args: Value, code: &str, needles: &[&str], what: &str) -> String {
    let r = m.refused(tool, args);
    let text = result_text(&r);
    assert!(text.contains(code), "{what}: the refusal must carry the code {code}, got: {}", clip(&text));
    for n in needles {
        assert!(
            text.to_ascii_lowercase().contains(&n.to_ascii_lowercase()),
            "{what}: the refusal must mention {n:?}, got: {}",
            clip(&text)
        );
    }
    assert_no_upload_left(&m.childtmp, what);
    text
}

/// A tool result must not name the upload's temp path (contract section 3).
fn assert_no_temp_path(text: &str, tmp: &Path, what: &str) {
    let shown = tmp.to_string_lossy().to_string();
    assert!(!text.contains(&shown), "{what}: the result names the upload temp directory {shown}: {}", clip(text));
    assert!(!text.to_ascii_lowercase().contains("bspice-upload"), "{what}: the result names an upload temp path: {}", clip(text));
}

/// 1. An uploaded `.bsc` runs through `simulate` (and its `measure`) exactly like the same deck opened by `path`, even
///    while a different circuit is open; the open document is not replaced and the session's last result is the upload's.
#[test]
fn an_uploaded_circuit_simulates_like_the_same_file() {
    let d = sandbox("simulate");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();

    // The open document is the RC; its op is what an ignored upload would return.
    let gc = data_object(&m.call("open_circuit", json!({"path": rc.to_string_lossy() })));
    assert_eq!(gc["circuit"]["name"], "square-rc");
    let rc_op = result_text(&m.call("simulate", json!({"analysis": "op"})));

    let up_args = with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text));
    let up_op = result_text(&m.call("simulate", up_args.clone()));
    assert_no_upload_left(&tmp, "after an uploaded simulate");
    assert_ne!(up_op, rc_op, "the upload must run the uploaded deck, not the open RC document: {}", clip(&up_op));
    let up_data = parse_data(&up_op);
    assert_eq!(up_data["nodeVoltages"]["V(OUT)"], json!(5.0), "the uploaded deck is the divider: {}", clip(&up_op));

    // The session's last result is the upload's run, so measure works on it.
    let up_measure = result_text(&m.call("measure", json!({"measurements": [vout_measurement()]})));
    let um = parse_data(&up_measure);
    assert_eq!(um["results"][0]["value"], json!(5.0), "measure after the uploaded simulate reads its last result: {}", clip(&up_measure));

    // run_analysis takes the same upload and answers what simulate answers. Every result is wrapped in a data marker
    // that names the tool (`<untrusted-data tool="run_analysis">` vs `... tool="simulate">`), so the marker is checked
    // separately and the JSON body is compared byte for byte.
    let up_ra_result = m.call("run_analysis", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text)));
    let up_ra = result_text(&up_ra_result);
    assert!(
        up_ra.starts_with("<untrusted-data tool=\"run_analysis\">"),
        "the run_analysis result is marked as run_analysis: {}",
        clip(&up_ra)
    );
    assert_eq!(data_body(&up_ra), data_body(&up_op), "run_analysis on an upload must answer the same data as simulate");

    // The base64 form is the same file.
    let up_b64 = result_text(&m.call("simulate", with_upload(json!({"analysis": "op"}), bytes_upload("divider.bsc", div_text.as_bytes()))));
    assert_eq!(up_b64, up_op, "content and base64 are the same upload");

    // The upload did not replace the open document (contract section 2).
    let gc = data_object(&m.call("get_circuit", json!({})));
    assert_eq!(gc["path"], json!(rc.to_string_lossy().to_string()), "an uploaded simulate must not replace the open document");
    assert_eq!(gc["circuit"]["name"], "square-rc", "the open document is still the RC");

    // The same deck by path gives the same summaries and measurements.
    m.call("open_circuit", json!({"path": div.to_string_lossy()}));
    let path_op = result_text(&m.call("simulate", json!({"analysis": "op"})));
    let path_measure = result_text(&m.call("measure", json!({"measurements": [vout_measurement()]})));
    assert_eq!(up_op, path_op, "the uploaded deck must simulate exactly like the same deck opened by path");
    assert_eq!(up_b64, path_op, "the base64 upload must simulate exactly like the path form");
    assert_eq!(data_body(&up_ra), data_body(&path_op), "run_analysis on the upload must answer the same data as the path form's simulate");    assert_eq!(up_measure, path_measure, "measure on the uploaded run must equal measure on the path run");
    assert_no_upload_left(&tmp, "after all uploaded calls");
    m.finish();
}

/// 2. `fmea` on an uploaded deck equals `fmea {path}`; the result's `file` is the provided name, never a temp path.
#[test]
fn an_uploaded_circuit_fmea_matches_the_path_form() {
    let d = sandbox("fmea");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    // A different circuit is open: the upload must be analysed, not the open document.
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    let settings = json!({"analysis": "op", "measurements": [vout_measurement()]});

    let path_result = m.call("fmea", with_upload(settings.clone(), json!({"path": div.to_string_lossy().to_string()})));
    let path = data_object(&path_result);
    let up_result = m.call("fmea", with_upload(settings.clone(), text_upload("divider.bsc", &div_text)));
    let up = data_object(&up_result);
    assert_no_upload_left(&tmp, "after an uploaded fmea");

    for k in [
        "analysis", "defaults", "failedRuns", "faultsPlanned", "faultsRun", "maxParallelRuns", "maxRuns", "noFailureData", "noRating", "nominal", "notes",
        "partsTotal", "partsWithData", "rows", "seed", "summary", "unsupported",
    ] {
        assert_eq!(path[k], up[k], "fmea `{k}` differs between the path form and the upload: path {} upload {}", clip(&path[k].to_string()), clip(&up[k].to_string()));
    }
    assert!(up["rows"].as_array().is_some_and(|r| !r.is_empty()), "the upload fmea must produce rows: {}", clip(&up.to_string()));
    assert_eq!(up["file"], json!("divider.bsc"), "the upload's result names the provided name, not a temp path");
    let path_file = path["file"].as_str().unwrap().replace('\\', "/");
    assert!(path_file.ends_with("/divider.bsc"), "the path form still names its path: {}", path_file);
    assert_no_temp_path(&result_text(&up_result), &tmp, "the uploaded fmea result");
    m.finish();
}

/// 3. `get_report` and `export_spice` on an upload: the report is produced (explicit `out`, and the system-temp default
///    that survives the upload's temp directory) and the exported deck is byte-identical to the `path` form.
#[test]
fn an_uploaded_circuit_reports_and_exports() {
    let d = sandbox("report");
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();

    let path = data_object(&m.call("export_spice", json!({"path": div.to_string_lossy()})));
    let text_export = m.call("export_spice", text_upload("divider.bsc", &div_text));
    let up_text = data_object(&text_export);
    let b64_export = m.call("export_spice", bytes_upload("divider.bsc", div_text.as_bytes()));
    let up_b64 = data_object(&b64_export);
    assert_no_upload_left(&tmp, "after an uploaded export_spice");
    assert_eq!(up_text["netlist"], path["netlist"], "the content upload's deck must equal the path form's deck");
    assert_eq!(up_b64["netlist"], path["netlist"], "the base64 upload's deck must equal the path form's deck");
    assert_eq!(up_text["path"], json!("divider.bsc"), "export_spice labels an upload with the provided name");
    assert_eq!(up_b64["path"], json!("divider.bsc"), "export_spice labels an upload with the provided name");
    assert_eq!(up_text["hier"], json!(false));
    assert_no_temp_path(&result_text(&text_export), &tmp, "the uploaded export_spice result");

    // An explicit out is honoured and holds the report.
    let out = d.join("work").join("upload-report.html");
    let report = m.call("get_report", with_upload(json!({"sections": ["summary"], "maxChars": 400, "out": out.to_string_lossy().to_string()}), text_upload("divider.bsc", &div_text)));
    let rd = data_object(&report);
    assert_no_upload_left(&tmp, "after an uploaded get_report with out");
    assert_eq!(rd["out"], json!(out.to_string_lossy().to_string()), "get_report reports the out it wrote");
    assert!(out.is_file(), "the report HTML must exist at {}", out.display());
    assert_eq!(rd["bytes"].as_u64().unwrap(), std::fs::metadata(&out).unwrap().len(), "the report bytes are the file's bytes");
    let report_text = rd["text"].as_str().unwrap();
    assert!(report_text.contains("divider"), "the uploaded report names the circuit: {}", clip(report_text));

    // Without an out the report goes to the system temp folder and must outlive the upload's temp directory.
    let report2 = m.call("get_report", with_upload(json!({"sections": ["summary"], "maxChars": 400}), text_upload("divider.bsc", &div_text)));
    let rd2 = data_object(&report2);
    assert_no_upload_left(&tmp, "after an uploaded get_report with the default out");
    let default_out = PathBuf::from(rd2["out"].as_str().unwrap_or_else(|| panic!("get_report has no out: {}", clip(&rd2.to_string()))));
    assert!(default_out.is_file(), "the default report out must still exist after the upload's temp directory is gone: {}", default_out.display());
    let parent = std::fs::canonicalize(default_out.parent().unwrap()).unwrap();
    assert_eq!(parent, std::fs::canonicalize(&tmp).unwrap(), "the default report out goes to the system temp folder, not the deleted upload directory: {}", default_out.display());
    assert!(rd2["text"].as_str().unwrap().contains("divider"), "the default report names the circuit: {}", clip(&rd2.to_string()));
    m.finish();
}

/// 4. Binary content where text is expected is refused (nothing written), CRLF text still loads, and the importer keeps
///    its own byte-level format check.
#[test]
fn a_binary_upload_is_refused_where_text_is_expected_and_crlf_still_loads() {
    let d = sandbox("content");
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": div.to_string_lossy()}));

    // CRLF is JSON whitespace: the same deck loads and simulates the same.
    let lf = result_text(&m.call("simulate", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text))));
    let pretty = serde_json::to_string_pretty(&divider_deck()).unwrap().replace('\n', "\r\n");
    assert!(pretty.contains("\r\n"), "the CRLF fixture has CRLF line endings");
    let crlf = result_text(&m.call("simulate", with_upload(json!({"analysis": "op"}), text_upload("divider-crlf.bsc", &pretty))));
    assert_eq!(crlf, lf, "a CRLF text deck must load and simulate exactly like the LF text");
    assert_eq!(parse_data(&crlf)["nodeVoltages"]["V(OUT)"], json!(5.0), "the CRLF divider ran: {}", clip(&crlf));

    // A binary payload where a .bsc (JSON text) is expected.
    let png = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52];
    check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), bytes_upload("image.bsc", &png)), "E_FILE", &["binary"], "a binary .bsc upload");
    check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), bytes_upload("not-utf8.bsc", &[0x7B, 0xE9, 0x7D])), "E_FILE", &["UTF-8"], "an invalid-UTF-8 .bsc upload");
    check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), bytes_upload("utf16.bsc", &[0xFF, 0xFE, 0x7B, 0x00, 0x7D, 0x00])), "E_FILE", &["UTF-16"], "a UTF-16 .bsc upload");

    // The importer receives bytes: the same payload is its own format error, not the circuit text check.
    let imp = m.refused("import_file", bytes_upload("board.zip", &png));
    let imp_text = result_text(&imp);
    assert!(!imp_text.contains("not UTF-8"), "import_file must judge bytes with the importer, not the circuit text check: {}", clip(&imp_text));
    assert!(!imp_text.contains("binary file"), "import_file must judge bytes with the importer, not the circuit text check: {}", clip(&imp_text));
    assert!(imp_text.contains("E_IMPORT") || imp_text.contains("E_FILE"), "the importer's refusal carries its own code: {}", clip(&imp_text));
    assert_no_upload_left(&tmp, "after the importer's refusal");

    // A PDF has no consumer yet: the upload is refused as an unsupported import, never accepted and dropped.
    let pdf = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n";
    let pdf_refusal = check_refused(&mut m, "import_file", bytes_upload("datasheet.pdf", pdf), "E_", &["pdf"], "a PDF upload on import_file");
    assert!(pdf_refusal.contains("format") || pdf_refusal.contains("import"), "the PDF refusal says why: {}", clip(&pdf_refusal));
    m.finish();
}

/// 5. An upload over 20 MiB of decoded bytes is refused with the size and the limit in the message, both for `content`
///    and for `base64` (before the decode), and no temp file is left.
#[test]
fn an_oversized_upload_is_refused_and_leaves_no_temp() {
    let d = sandbox("oversized");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    let rc_op = result_text(&m.call("simulate", json!({"analysis": "op"})));

    // content just over the limit
    let big = "A".repeat(UPLOAD_LIMIT + 1);
    let text = check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), text_upload("big.bsc", &big)), "E_FILE", &["20"], "an over-limit content upload");
    assert!(text.contains("MB") || text.contains("MiB"), "the size refusal names the limit: {}", clip(&text));

    // base64 just over the encoded limit: refused before the decode
    let encoded_limit = 4 * UPLOAD_LIMIT.div_ceil(3);
    let big64 = "A".repeat(encoded_limit + 4);
    let text = check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), json!({"name": "big.bsc", "base64": big64})), "E_FILE", &["20"], "an over-limit base64 upload");
    assert!(text.contains("MB") || text.contains("MiB"), "the size refusal names the limit: {}", clip(&text));

    // the open document and its last result are untouched
    let gc = data_object(&m.call("get_circuit", json!({})));
    assert_eq!(gc["path"], json!(rc.to_string_lossy().to_string()), "a refused upload must not change the open document");
    assert_eq!(result_text(&m.call("simulate", json!({"analysis": "op"}))), rc_op, "a refused upload must not change the simulation");
    assert_no_upload_left(&tmp, "after the oversized uploads");
    m.finish();
}

/// 6. A name that is a path (traversal, absolute, drive-relative, separator, too long, control character), a wrong
///    extension or an unsafe link reference is refused; nothing appears outside the temp folder.
#[test]
fn a_traversal_or_absolute_name_is_refused() {
    let d = sandbox("names");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    let before = snapshot(&d);

    let escape = format!("C:\\Windows\\bspice-m3-escape-{}.bsc", std::process::id());
    let long = format!("{}.bsc", "n".repeat(MAX_NAME));
    let names: [(&str, &str); 12] = [
        ("..\\..\\escape.bsc", "a traversal name"),
        ("../escape.bsc", "a traversal name"),
        ("C:\\Windows\\escape.bsc", "an absolute name"),
        ("C:/Windows/escape.bsc", "an absolute name"),
        ("a/b.bsc", "a name with a separator"),
        ("a\\b.bsc", "a name with a separator"),
        ("escape.bsc\n", "a name with a control character"),
        ("escape\u{0}.bsc", "a name with a NUL"),
        (".", "the single-dot name"),
        ("..", "the double-dot name"),
        ("photo.png", "a name with a wrong extension"),
        ("", "an empty name"),
    ];
    for (name, what) in names {
        // A path-like name is refused as a name; a wrong extension is refused as an extension.
        let needle = if name.ends_with(".png") { ".bsc" } else { "name" };
        check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), text_upload(name, &div_text)), "E_FILE", &[needle], what);
        assert_eq!(snapshot(&d), before, "refusing {what} ({name:?}) must write nothing in the sandbox");
    }
    // too long
    check_refused(&mut m, "simulate", with_upload(json!({"analysis": "op"}), text_upload(&long, &div_text)), "E_FILE", &["name"], "a 129-character name");
    // the absolute names did not land on disk
    assert!(!Path::new(&escape).exists(), "a refused absolute name must not create {escape}");
    assert!(!d.join("escape.bsc").exists(), "a refused traversal name must not create a file beside the sandbox");
    assert!(!d.parent().unwrap().join("escape.bsc").exists(), "a refused traversal name must not create a file in the parent folder");

    // a plain name works and runs the deck
    let plain = result_text(&m.call("simulate", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text))));
    assert_eq!(parse_data(&plain)["nodeVoltages"]["V(OUT)"], json!(5.0), "a plain name is accepted: {}", clip(&plain));

    // A symlink where a naive implementation would put the file must never be followed. Creating one needs a
    // privilege this session may not have: say so loudly, but always prove nothing was written outside.
    let link = d.join("work").join("upload-link.bsc");
    let outside = d.join("outside.txt");
    std::fs::write(&outside, "KEEP").unwrap();
    match symlink_file(&outside, &link) {
        Ok(()) => {
            let r = m.call("simulate", with_upload(json!({"analysis": "op"}), text_upload("upload-link.bsc", &div_text)));
            let value = data_object(&r)["nodeVoltages"]["V(OUT)"].clone();
            assert_eq!(value, json!(5.0), "a plain name next to a symlink still runs the uploaded deck: {}", clip(&result_text(&r)));
            assert_eq!(std::fs::read_to_string(&outside).unwrap(), "KEEP", "the upload must never write through a symlink on disk");
            let _ = std::fs::remove_file(&link);
            assert_no_upload_left(&tmp, "after the symlink case");
        }
        Err(e) => eprintln!(
            "SKIPPED the symlink sub-case (this session may not create a file symlink: {e}); the path-like names above are still refused, and the upload name is never used as a path by construction"
        ),
    }
    m.finish();
}

/// 7. The argument shape and the tool list are enforced: one content field, a required name, no path + upload, no
///    upload on a tool that does not take one, a valid base64 alphabet and the right extension.
#[test]
fn an_uploaded_shape_or_tool_conflict_is_refused() {
    let d = sandbox("conflicts");
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    let rc_op = result_text(&m.call("simulate", json!({"analysis": "op"})));

    // content + base64 together
    let both = with_upload(json!({"analysis": "op"}), json!({"name": "divider.bsc", "content": div_text, "base64": base64::engine::general_purpose::STANDARD.encode(div_text.as_bytes())}));
    check_refused(&mut m, "simulate", both, "E_PARAM", &["content", "base64", "both"], "content and base64 together");
    // a missing name
    check_refused(&mut m, "simulate", json!({"analysis": "op", "content": div_text}), "E_PARAM", &["name"], "content without a name");
    check_refused(&mut m, "simulate", json!({"analysis": "op", "base64": base64::engine::general_purpose::STANDARD.encode(div_text.as_bytes())}), "E_PARAM", &["name"], "base64 without a name");
    // an upload on a tool that does not take one names the tools that do
    for tool in ["measure", "save_circuit", "tolerance"] {
        let text = check_refused(&mut m, tool, with_upload(json!({}), text_upload("divider.bsc", &div_text)), "E_PARAM", &[tool], &format!("an upload on {tool}"));
        assert!(text.contains("simulate") && text.contains("export_spice"), "the refusal on `{tool}` must name the tools that do accept an upload: {}", clip(&text));
    }
    // path + upload
    check_refused(&mut m, "fmea", with_upload(json!({"analysis": "op", "path": div.to_string_lossy().to_string()}), text_upload("divider.bsc", &div_text)), "E_PARAM", &["path", "upload"], "fmea with path and an upload");
    check_refused(&mut m, "export_spice", with_upload(json!({"path": div.to_string_lossy().to_string()}), text_upload("divider.bsc", &div_text)), "E_PARAM", &["path", "upload"], "export_spice with path and an upload");
    check_refused(&mut m, "import_file", with_upload(json!({"path": div.to_string_lossy().to_string()}), bytes_upload("board.cir", b"* x\n.end\n")), "E_PARAM", &["path", "upload"], "import_file with path and an upload");
    // base64 rules and the extension allowlist
    check_refused(&mut m, "simulate", json!({"analysis": "op", "name": "divider.bsc", "base64": "not base64!!"}), "E_FILE", &["base64"], "an invalid base64 payload");
    check_refused(&mut m, "simulate", json!({"analysis": "op", "name": "photo.png", "content": div_text}), "E_FILE", &[".bsc"], "a .png name on a circuit tool");
    // an empty payload
    check_refused(&mut m, "simulate", json!({"analysis": "op", "name": "empty.bsc", "content": ""}), "E_FILE", &["empty"], "an empty upload");

    // A name alone is not an upload: the call runs on the open document as before.
    let plain = result_text(&m.call("simulate", json!({"analysis": "op", "name": "divider.bsc"})));
    assert_eq!(plain, rc_op, "a name without content/base64 must be a normal call on the open document");
    assert_no_upload_left(&tmp, "after the refused shapes");
    m.finish();
}

/// 8. No `bspice-upload-*` directory or file is left in the child's temp folder after any successful or refused upload.
#[test]
fn no_upload_temp_is_left_behind() {
    let d = sandbox("temp");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    assert_no_upload_left(&tmp, "after initialize");

    // successes on every accepting tool
    m.call("simulate", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after simulate");
    m.call("run_analysis", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after run_analysis");
    m.call("fmea", with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after fmea");
    m.call("export_spice", bytes_upload("divider.bsc", div_text.as_bytes()));
    assert_no_upload_left(&tmp, "after export_spice");
    let out = d.join("work").join("leak-report.html");
    m.call("get_report", with_upload(json!({"sections": ["summary"], "maxChars": 200, "out": out.to_string_lossy().to_string()}), text_upload("divider.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after get_report with out");
    let report = data_object(&m.call("get_report", with_upload(json!({"sections": ["summary"], "maxChars": 200}), text_upload("divider.bsc", &div_text))));
    assert_no_upload_left(&tmp, "after get_report with the default out");
    let default_out = PathBuf::from(report["out"].as_str().unwrap());
    assert!(default_out.is_file(), "the default report out survives: {}", default_out.display());
    assert_eq!(std::fs::canonicalize(default_out.parent().unwrap()).unwrap(), std::fs::canonicalize(&tmp).unwrap(), "the default report out is in the child's temp folder");

    // failures of every class
    m.refused("simulate", with_upload(json!({"analysis": "op"}), bytes_upload("image.bsc", &[0x89, b'P', b'N', b'G', 0x00])));
    assert_no_upload_left(&tmp, "after a binary refusal");
    m.refused("simulate", with_upload(json!({"analysis": "op"}), text_upload("../escape.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after a name refusal");
    m.refused("simulate", json!({"analysis": "op", "name": "x.bsc", "content": div_text, "base64": "AAAA"}));
    assert_no_upload_left(&tmp, "after a shape refusal");
    m.refused("measure", with_upload(json!({}), text_upload("divider.bsc", &div_text)));
    assert_no_upload_left(&tmp, "after a tool refusal");

    m.finish();
    assert_no_upload_left(&tmp, "after the child exited");
}

/// 9. The inline form does not change a path-based call: the same `opened` echo, simulation, measurement, deck and
///    report as before, the existing `import_file {name, base64}` form, and the old tool properties.
#[test]
fn a_path_based_call_is_unchanged() {
    let d = sandbox("path");
    write_deck(&d, "rc.bsc", &rc_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();

    // The tool table keeps the old schemas and adds the upload arguments on the accepting tools.
    let tools = m.rpc("tools/list", json!({}))["result"].clone();
    let list = tools["tools"].as_array().unwrap();
    let schema = |name: &str| list.iter().find(|t| t["name"] == name).unwrap_or_else(|| panic!("tools/list lost `{name}`"))["inputSchema"].clone();
    let sim = schema("simulate");
    assert!(sim["properties"]["analysis"].is_object(), "simulate keeps `analysis`: {sim}");
    assert_eq!(sim["required"], json!(["analysis"]), "simulate keeps `analysis` required: {sim}");
    for p in ["content", "base64", "name"] {
        assert!(sim["properties"].get(p).is_some(), "simulate advertises `{p}`: {sim}");
    }
    let report = schema("get_report");
    for p in ["content", "base64", "name"] {
        assert!(report["properties"].get(p).is_some(), "get_report advertises `{p}`: {report}");
    }
    let export = schema("export_spice");
    assert!(export["properties"]["path"].is_object(), "export_spice keeps its `path` property: {export}");
    assert!(export["properties"].get("content").is_some(), "export_spice advertises `content`: {export}");
    let import = schema("import_file");
    for p in ["path", "name", "base64"] {
        assert!(import["properties"].get(p).is_some(), "import_file keeps `{p}`: {import}");
    }
    let measure = schema("measure");
    assert!(measure["properties"].get("content").is_none(), "measure takes no upload: {measure}");

    // The path form answers exactly as before: opened echo, op summary, measurement.
    let opened = data_object(&m.call("open_circuit", json!({"path": "rc.bsc"})));
    assert_eq!(opened["opened"], json!("rc.bsc"), "open_circuit echoes the path it was given");
    assert_eq!(opened["mode"], json!("headless"));
    let gc = data_object(&m.call("get_circuit", json!({})));
    assert_eq!(gc["path"], json!("rc.bsc"), "get_circuit keeps the relative path");

    let op = m.call("simulate", json!({"analysis": "op"}));
    assert_eq!(
        data_object(&op),
        json!({"analysis": "op", "diags": [], "mode": "headless", "nodeVoltages": {"V(0)": 0.0, "V(N@0,0)": -1.0, "V(OUT)": -1.0}, "currents": {"I(C1)": 0.0, "I(R1)": 0.0, "I(V1)": 0.0}, "netNames": {"N@0,0": "V1.+/R1.1"}}),
        "the path-based operating point is unchanged"
    );
    let measure = data_object(&m.call("measure", json!({"measurements": [vout_measurement()]})));
    assert_eq!(measure["results"][0]["value"], json!(-1.0), "the path-based measurement is unchanged");

    // A refused upload between two path calls changes nothing.
    m.refused("simulate", with_upload(json!({"analysis": "op"}), text_upload("../escape.bsc", "{}")));
    assert_eq!(result_text(&m.call("simulate", json!({"analysis": "op"}))), result_text(&op), "a refused upload does not change the path-based simulation");
    let ex = m.call("export_spice", json!({"path": "rc.bsc"}));
    assert_eq!(
        data_object(&ex)["netlist"],
        json!("* square-rc\n* exported by bs-engine for ngspice\nV1 N_0_0 0 DC -1e0 PULSE(-1e0 1e0 0 2e-8 2e-8 5e-4 1e-3)\nR1 N_0_0 OUT 1e3\nC1 OUT 0 1e-7\n"),
        "the path-based deck is unchanged"
    );

    // Existing inline forms stay: import_file {name, base64} and open_circuit {json}.
    let cir = b"* m3 upload\nV1 in 0 DC 5\nR1 in out 1k\nR2 out 0 1k\n.end\n";
    let imp = data_object(&m.call("import_file", bytes_upload("m3.cir", cir)));
    assert_eq!(imp["opened"], json!(true), "import_file {{name, base64}} still opens: {}", clip(&imp.to_string()));
    assert!(imp["counts"]["parts"].as_u64().unwrap_or(0) > 0, "the imported netlist has parts: {}", clip(&imp.to_string()));
    // and the new text alias is the same import
    let imp_text = data_object(&m.call("import_file", text_upload("m3.cir", std::str::from_utf8(cir).unwrap())));
    assert_eq!(imp_text["counts"], imp["counts"], "import_file {{name, content}} imports the same text as {{name, base64}}");

    // The path form of a report still works and writes where it says.
    let report_out = d.join("work").join("path-report.html");
    let report = data_object(&m.call("get_report", json!({"out": report_out.to_string_lossy().to_string(), "sections": ["summary"], "maxChars": 200})));
    assert_eq!(report["out"], json!(report_out.to_string_lossy().to_string()));
    assert!(report_out.is_file(), "the path-based report exists at {}", report_out.display());
    assert_no_upload_left(&tmp, "after the path-based calls");
    m.finish();
}

/// 10. An uploaded `simulate` as an MCP task gives the plain call's result byte for byte and still installs the
///     session's last result (M1's task rule meets M3's upload).
#[test]
fn an_uploaded_simulate_as_a_task_matches_the_plain_call() {
    let d = sandbox("task");
    let rc = write_deck(&d, "rc.bsc", &rc_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": rc.to_string_lossy()}));
    let rc_op = result_text(&m.call("simulate", json!({"analysis": "op"})));
    let args = with_upload(json!({"analysis": "op"}), text_upload("divider.bsc", &div_text));

    let plain = result_text(&m.call("simulate", args.clone()));
    assert_ne!(plain, rc_op, "the plain uploaded simulate runs the divider, not the open RC");

    let task = m.create_task("simulate", args);
    let id = task["taskId"].as_str().unwrap_or_else(|| panic!("the CreateTaskResult has no taskId: {task}")).to_string();
    assert_eq!(m.wait_task(&id), "completed", "an uploaded simulate task completes");
    let result = m.task_result(&id);
    assert_eq!(result_text(&result), plain, "tasks/result on an uploaded simulate equals the plain call's result byte for byte");
    assert_eq!(parse_data(&result_text(&result))["nodeVoltages"]["V(OUT)"], json!(5.0), "the task ran the uploaded divider");

    // The loop installs the task's last result, so measure/get_measurements read the upload's run.
    let measured = m.call("measure", json!({"measurements": [vout_measurement()]}));
    assert_eq!(data_object(&measured)["results"][0]["value"], json!(5.0), "measure reads the last result an uploaded task installed: {}", clip(&result_text(&measured)));
    let gm = data_object(&m.call("get_measurements", json!({})));
    assert_eq!(gm["measurements"]["V(OUT)"], json!(5.0), "get_measurements reads the task's last result: {}", clip(&gm.to_string()));
    let gc = data_object(&m.call("get_circuit", json!({})));
    assert_eq!(gc["path"], json!(rc.to_string_lossy().to_string()), "the task's upload did not replace the open document");

    assert_no_upload_left(&tmp, "after the uploaded task");
    m.finish();
}

/// 11. The tracker's import proof: a KiCad schematic arrives by `name+base64` and opens; a single uploaded file
///     carries no neighbour sheets, so the importer reports the referenced sub-sheet (existing behaviour the new
///     limits must keep). A `.kicad_pro` alone is not a schematic.
#[test]
fn an_uploaded_kicad_schematic_imports() {
    let d = sandbox("kicad");
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../bs-import/tests/fixtures");
    let sch = std::fs::read(fixtures.join("divider.kicad_sch")).unwrap();
    let r = m.call("import_file", bytes_upload("divider.kicad_sch", &sch));
    let data = data_object(&r);
    assert_eq!(data["opened"], json!(true), "the KiCad upload opens: {}", clip(&data.to_string()));
    assert_eq!(data["report"]["format"], json!("kicad"), "the importer reports kicad: {}", clip(&data.to_string()));
    assert!(data["counts"]["parts"].as_u64().unwrap_or(0) >= 3, "the uploaded schematic has parts: {}", clip(&data.to_string()));
    let codes: Vec<&str> = data["diags"].as_array().into_iter().flatten().filter_map(|d| d["code"].as_str()).collect();
    assert!(
        codes.contains(&"E_IMPORT_MISSING"),
        "a single uploaded KiCad file cannot carry its sub-sheet, and the importer says so: {codes:?}"
    );
    assert_no_upload_left(&tmp, "after a KiCad upload");

    // A project file alone names a schematic that is not in the upload: refused, not opened half-empty.
    let pro = std::fs::read(fixtures.join("divider.kicad_pro")).unwrap();
    let refusal = m.refused("import_file", bytes_upload("divider.kicad_pro", &pro));
    let text = result_text(&refusal);
    assert!(text.to_ascii_lowercase().contains("schematic"), "a .kicad_pro alone is refused with a schematic message: {}", clip(&text));
    assert_no_upload_left(&tmp, "after a .kicad_pro upload");
    m.finish();
}

/// 12. `verify_circuit` on an upload equals the same deck opened by `path` (both use the automatic spec: an upload has
///     no `.verify.json` sidecar). Needs ngspice; without it the case is a loud skip.
#[test]
fn an_uploaded_circuit_verifies_like_the_path_form() {
    bs_ngspice::require_ngspice!();
    let d = sandbox("verify");
    let div = write_deck(&d, "divider.bsc", &divider_deck());
    let div_text = deck_text(&divider_deck());
    let mut m = Mcp::start(&d);
    let tmp = m.childtmp.clone();
    m.call("open_circuit", json!({"path": div.to_string_lossy()}));
    let path_result = m.call("verify_circuit", json!({}));
    let up_result = m.call("verify_circuit", text_upload("divider.bsc", &div_text));
    assert_no_upload_left(&tmp, "after an uploaded verify_circuit");
    let path = data_object(&path_result);
    let up = data_object(&up_result);
    assert_eq!(up["file"], json!("divider.bsc"), "the upload's verify result names the provided name");
    assert_eq!(up["spec"], path["spec"], "both use the automatic verify spec");
    // The two runs were timed separately; every error figure and verdict must match.
    let mut path_rest = strip_verify_timings(path.clone());
    let mut up_rest = strip_verify_timings(up.clone());
    if let Some(o) = path_rest.as_object_mut() {
        o.remove("file");
    }
    if let Some(o) = up_rest.as_object_mut() {
        o.remove("file");
    }
    assert_eq!(up_rest, path_rest, "the upload verifies like the same deck opened by path");
    assert_no_temp_path(&result_text(&up_result), &tmp, "the uploaded verify result");
    m.finish();
}

/// The verify result without the two per-analysis wall-clock figures, which differ between two runs of the same deck.
fn strip_verify_timings(mut v: Value) -> Value {
    if let Some(an) = v["analyses"].as_array_mut() {
        for a in an {
            if let Some(o) = a.as_object_mut() {
                o.remove("ours_ms");
                o.remove("ng_ms");
            }
        }
    }
    v
}

/// A file symlink, or the OS's refusal (Windows needs a privilege this session may not have).
fn symlink_file(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_file(target, link)
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = (target, link);
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "this platform has no file symlinks"))
    }
}
