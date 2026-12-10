//! The MCP tool `import_model`: the same JSON as `bspice models import`, by `paths` or by one uploaded file,
//! writing only where told. Drives a real `bspice mcp` child on stdio (newline-delimited JSON-RPC 2.0), like
//! tests/mcp_upload.rs.
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

const LIMIT: Duration = Duration::from_secs(120);

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/model-import").join(name)
}

fn fixture_text(name: &str) -> String {
    std::fs::read_to_string(fixture(name)).unwrap()
}

fn sandbox(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-model-import-mcp-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for sub in ["config", "work", "childtmp", "home"] {
        std::fs::create_dir_all(d.join(sub)).unwrap();
    }
    d
}

fn zip_store(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in entries {
        let off = out.len() as u32;
        out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(*data);
        central.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        central.extend((data.len() as u32).to_le_bytes());
        central.extend((data.len() as u32).to_le_bytes());
        central.extend((name.len() as u16).to_le_bytes());
        central.extend([0u8; 12]);
        central.extend(off.to_le_bytes());
        central.extend(name.as_bytes());
    }
    let cd_off = out.len() as u32;
    out.extend(&central);
    out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

struct Mcp {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    id: i64,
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
            .env("BSPICE_AGENT_TOKEN", dir.join("home/agent-token"))
            .env("APPDATA", &cfg)
            .env("XDG_CONFIG_HOME", &cfg)
            .env("HOME", dir.join("home"))
            .env("USERPROFILE", dir.join("home"))
            .env("LOCALAPPDATA", dir.join("home"))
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
        let mut m = Mcp { child, stdin: Some(stdin), lines, id: 0 };
        let init = m.rpc("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "model-import-test", "version": "0"}}));
        assert_eq!(init["result"]["serverInfo"]["name"], "bspice", "{init}");
        m.notify("notifications/initialized", json!({}));
        m
    }

    fn notify(&mut self, method: &str, params: Value) {
        let stdin = self.stdin.as_mut().expect("stdin");
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "method": method, "params": params})).unwrap();
        stdin.flush().unwrap();
    }

    fn rpc(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let id = self.id;
        {
            let stdin = self.stdin.as_mut().expect("stdin");
            writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
            stdin.flush().unwrap();
        }
        let deadline = Instant::now() + LIMIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = match self.lines.recv_timeout(left) {
                Ok(l) => l,
                Err(_) => panic!("bspice mcp did not answer `{method}` within {LIMIT:?}"),
            };
            let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("not JSON ({e}): {line}"));
            if v.get("id").and_then(Value::as_i64) == Some(id) {
                return v;
            }
        }
    }

    fn call(&mut self, tool: &str, args: Value) -> Value {
        let r = self.rpc("tools/call", json!({"name": tool, "arguments": args}));
        assert!(r.get("error").is_none(), "`{tool}` refused: {}", r);
        let result = r["result"].clone();
        assert_ne!(result["isError"].as_bool(), Some(true), "`{tool}` failed: {}", result);
        result
    }

    fn call_data(&mut self, tool: &str, args: Value) -> Value {
        let r = self.call(tool, args);
        result_json(&r)
    }
}

/// The JSON object a tool result carries: its text is the object, inside the untrusted-data marker of the MCP layer.
fn result_json(result: &Value) -> Value {
    let text = result["content"].as_array().and_then(|a| a.first()).and_then(|c| c["text"].as_str()).unwrap_or("");
    let (Some(a), Some(b)) = (text.find('{'), text.rfind('}')) else {
        panic!("the tool's text is not JSON: {text}");
    };
    serde_json::from_str(&text[a..=b]).unwrap_or_else(|e| panic!("the tool's text is not JSON ({e}): {text}"))
}

/// The `data.diags` of a refused tool call (the server answers `isError` with the diagnostics in the text).
fn result_diags(result: &Value) -> Vec<Value> {
    let text = result["content"].as_array().and_then(|a| a.first()).and_then(|c| c["text"].as_str()).unwrap_or("");
    let (Some(a), Some(b)) = (text.find('{'), text.rfind('}')) else { return vec![] };
    let v: Value = serde_json::from_str(&text[a..=b]).unwrap_or(Value::Null);
    v["diags"].as_array().cloned().unwrap_or_default()
}

impl Drop for Mcp {
    fn drop(&mut self) {
        drop(self.stdin.take());
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn tools_list_has_import_model() {
    let dir = sandbox("list");
    let mut m = Mcp::start(&dir);
    let r = m.rpc("tools/list", json!({}));
    let tools = r["result"]["tools"].as_array().unwrap();
    let t = tools.iter().find(|t| t["name"] == "import_model").unwrap_or_else(|| panic!("no import_model in tools/list"));
    for key in ["paths", "name", "base64", "content", "model", "mpn", "out", "save", "place", "at", "id", "replace"] {
        assert!(t["inputSchema"]["properties"].get(key).is_some(), "import_model has no `{key}`: {t}");
    }
    assert_eq!(t["inputSchema"]["required"], json!([]));
}

#[test]
fn import_model_paths_returns_the_part_and_writes_nothing() {
    let dir = sandbox("paths");
    let mut m = Mcp::start(&dir);
    let before: Vec<PathBuf> = std::fs::read_dir(dir.join("work")).unwrap().flatten().map(|e| e.path()).collect();
    let v = m.call_data(
        "import_model",
        json!({"paths": [fixture("qdemo.lib").to_string_lossy(), fixture("qdemo.asy").to_string_lossy()]}),
    );
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["mode"], "headless");
    assert_eq!(v["summary"]["kind"], "transistor.npn");
    assert_eq!(v["summary"]["model"], "QDEMO");
    assert_eq!(v["summary"]["live"]["params"]["bf"], 630.0);
    assert_eq!(v["summary"]["symbol"]["id"], "ltspice-qdemo");
    assert!(v["summary"]["text"]["bytes"].as_u64().unwrap() > 100, "{}", v["summary"]["text"]);
    assert!(v["part"]["model"]["spice"]["text"].as_str().unwrap().contains(".subckt QDEMO"));
    let after: Vec<PathBuf> = std::fs::read_dir(dir.join("work")).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(before.len(), after.len(), "a file was written without `out`");
}

#[test]
fn import_model_takes_an_uploaded_zip_and_an_uploaded_lib() {
    let dir = sandbox("upload");
    let mut m = Mcp::start(&dir);
    let zip = zip_store(&[("qdemo.lib", fixture_text("qdemo.lib").as_bytes()), ("qdemo.asy", fixture_text("qdemo.asy").as_bytes())]);
    let v = m.call_data("import_model", json!({"name": "qdemo.zip", "base64": base64::engine::general_purpose::STANDARD.encode(&zip)}));
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["summary"]["model"], "QDEMO");
    assert_eq!(v["summary"]["symbol"]["pins"], 3);
    // a single model file by `content` catches the upload extension check (.lib is not an importer extension)
    let v = m.call_data("import_model", json!({"name": "plain_npn.lib", "content": fixture_text("plain_npn.lib")}));
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["summary"]["kind"], "transistor.npn");
    assert!(v["summary"]["symbol"].is_null());
}

#[test]
fn import_model_refusal_is_a_tool_error_with_diags() {
    let dir = sandbox("refuse");
    let mut m = Mcp::start(&dir);
    let r = m.rpc(
        "tools/call",
        json!({"name": "import_model", "arguments": {"paths": [fixture("qdemo.lib").to_string_lossy()], "model": "NOPE"}}),
    );
    let result = &r["result"];
    assert_eq!(result["isError"].as_bool(), Some(true), "the wrong --model was not refused: {r}");
    let diags = result_diags(result);
    assert_eq!(diags.first().and_then(|d| d["code"].as_str()), Some("E_IMPORT_MODEL_NOT_FOUND"), "{r}");
    assert!(result["content"][0]["text"].as_str().unwrap_or("").contains("NOPE"), "{r}");
}

#[test]
fn import_model_save_writes_the_user_library() {
    let dir = sandbox("save");
    let mut m = Mcp::start(&dir);
    let args = json!({"paths": [fixture("qdemo.lib").to_string_lossy(), fixture("qdemo.asy").to_string_lossy()], "save": true});
    let v = m.call_data("import_model", args.clone());
    let lib = v["written"]["library"].as_str().unwrap().to_string();
    assert!(PathBuf::from(&lib).exists(), "{lib}");
    let r = m.rpc("tools/call", json!({"name": "import_model", "arguments": args}));
    assert_eq!(r["result"]["isError"].as_bool(), Some(true), "a second save did not refuse: {r}");
    assert_eq!(result_diags(&r["result"]).first().and_then(|d| d["code"].as_str()), Some("E_IMPORT_PART_EXISTS"), "{r}");
    let mut replace = args;
    replace["replace"] = json!(true);
    let v = m.call_data("import_model", replace);
    assert_eq!(v["ok"], true, "{v}");
}
