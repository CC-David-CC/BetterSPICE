//! The live engine run natively, for the desktop app's heavy circuits (0.5.0 item 4).
//!
//! [`Session`] holds one `bs_engine::Live` and answers the same calls as the WASM `Engine` of crates/bs-wasm (the live
//! worker's `WasmEngine` drives either one through the same methods), so the live view behaves the same on both; the
//! math is the same correctly rounded library on both sides, so the frames are the same bits. src-tauri runs one
//! session per live engine on its own thread and carries the calls over the `bslive` URI scheme
//! (src-tauri/src/live_native.rs); ui/src/engine/live/native.ts is the page side.
//!
//! A call is an operation name and a body (the document's JSON for `new` / `edit`, else a JSON array of arguments). The
//! reply is one binary buffer:
//!
//!   u32 LE length of the header | header JSON (UTF-8) | zero padding to 8 bytes | f64 LE numbers
//!
//! The header always carries `ok`; a failed call `diags` (the engine's Diags) and `msg`. The numbers are, in order: the
//! scope rows the engine took (`smp` floats), the logic-analyzer edges (`lg` floats), the digital edges (`dg` triples
//! t, channel, value) and then the operation's own numbers (`n` floats). Every reply drains the rows, edges and console
//! lines (`logs`) that the call produced, so the page keeps them and `sampledLen` / `takeSamples` / `takeLogic` /
//! `takeDigital` / `takeLogs` cost no call of their own (the engine only adds to them while it steps).
use bs_engine as e;
use serde_json::{json, Map, Value};

/// One live engine and what it reported at load.
#[derive(Default)]
pub struct Session {
    live: Option<e::Live>,
    load_diags: Vec<e::Diag>,
    last_diags: Vec<e::Diag>,
    /// `{ "x,y": netId }`, rebuilt on load / edit
    nop: Value,
}

/// A reply under construction: header fields and the operation's own numbers.
struct Reply {
    head: Map<String, Value>,
    nums: Vec<f64>,
}

impl Reply {
    fn ok() -> Reply {
        let mut head = Map::new();
        head.insert("ok".into(), Value::Bool(true));
        Reply { head, nums: Vec::new() }
    }
    fn set(mut self, k: &str, v: Value) -> Reply {
        self.head.insert(k.into(), v);
        self
    }
}

/// The message of the first error of a list (what the WASM build puts in its EngineError).
fn first_message(d: &[e::Diag]) -> String {
    d.iter()
        .find(|x| x.severity == e::Severity::Error)
        .or(d.first())
        .map(|x| format!("{} {}", x.message, x.fix))
        .unwrap_or_else(|| "The engine reported an error without details.".into())
}

fn failed(d: &[e::Diag]) -> Reply {
    let mut r = Reply::ok();
    r.head.insert("ok".into(), Value::Bool(false));
    r.head.insert("diags".into(), serde_json::to_value(d).unwrap_or(Value::Array(vec![])));
    r.head.insert("msg".into(), Value::String(first_message(d)));
    r
}

fn io_error(msg: &str) -> Reply {
    let d = e::Diag::error(
        "E_ENGINE",
        format!("The native live engine: {msg}."),
        "Restart the simulation; the live view uses the WASM engine when this repeats.",
    );
    failed(&[d])
}

/// The engine as the WASM build makes it: no clock, so `advance`'s second argument is an exact step budget (the
/// `live-steps` feature of crates/bs-wasm). The same budget gives the same steps on both engines.
fn make_live(c: &e::Circuit) -> Result<e::Live, Vec<e::Diag>> {
    let mut live = e::Live::new(c)?;
    live.set_steps_per_ms(1.0);
    Ok(live)
}

/// A number argument. The page sends every float as the hex string of its bits ("x3ff0000000000000"): serde_json's
/// default float parser is not correctly rounded (it can land one unit in the last place off), and a time or a value
/// one bit off would make the native run differ from the WASM one. Integers may come as plain JSON numbers.
fn num(v: &Value) -> f64 {
    match v {
        Value::String(s) => s.strip_prefix('x').and_then(|h| u64::from_str_radix(h, 16).ok()).map(f64::from_bits).unwrap_or(f64::NAN),
        Value::Number(n) if n.is_i64() || n.is_u64() => n.as_f64().unwrap_or(f64::NAN),
        // a non-integer plain number: exact only through the standard library's (correctly rounded) parser
        Value::Number(n) => n.to_string().parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}
fn arg_f64(a: &[Value], k: usize) -> f64 {
    a.get(k).map(num).unwrap_or(f64::NAN)
}
fn arg_str(a: &[Value], k: usize) -> &str {
    a.get(k).and_then(Value::as_str).unwrap_or("")
}
fn arg_i32s(a: &[Value], k: usize) -> Vec<i32> {
    a.get(k).and_then(Value::as_array).map(|v| v.iter().map(|x| x.as_i64().unwrap_or(-1) as i32).collect()).unwrap_or_default()
}
fn arg_u32s(a: &[Value], k: usize) -> Vec<u32> {
    a.get(k).and_then(Value::as_array).map(|v| v.iter().map(|x| x.as_u64().unwrap_or(u32::MAX as u64) as u32).collect()).unwrap_or_default()
}
fn arg_f64s(a: &[Value], k: usize) -> Vec<f64> {
    a.get(k).and_then(Value::as_array).map(|v| v.iter().map(num).collect()).unwrap_or_default()
}

impl Session {
    pub fn new() -> Session {
        Session::default()
    }

    /// Answer one call (see the module documentation for the format). Never panics on bad input: a panic inside the
    /// engine is caught by the caller (src-tauri) and reported as a failed call.
    pub fn call(&mut self, op: &str, body: &[u8]) -> Vec<u8> {
        let text = std::str::from_utf8(body).unwrap_or("");
        let r = match op {
            "new" => self.open(text),
            "edit" => self.edit(text),
            _ => {
                let args: Vec<Value> = if text.trim().is_empty() { vec![] } else { serde_json::from_str(text).unwrap_or_default() };
                if self.live.is_none() {
                    io_error("no engine is loaded")
                } else {
                    self.op(op, &args)
                }
            }
        };
        self.encode(r)
    }

    fn open(&mut self, doc: &str) -> Reply {
        self.live = None;
        let c = match e::load(doc) {
            Ok(c) => c,
            Err(d) => return failed(&d),
        };
        let live = match make_live(&c) {
            Ok(l) => l,
            Err(d) => return failed(&d),
        };
        self.load_diags = c.diags.clone();
        self.last_diags.clear();
        self.nop = serde_json::to_value(&c.net_of_point).unwrap_or(Value::Null);
        self.live = Some(live);
        Reply::ok()
    }

    fn edit(&mut self, doc: &str) -> Reply {
        let c = match e::load(doc) {
            Ok(c) => c,
            Err(d) => return failed(&d),
        };
        let Some(live) = self.live.as_mut() else { return io_error("no engine is loaded") };
        self.load_diags = c.diags.clone();
        self.nop = serde_json::to_value(&c.net_of_point).unwrap_or(Value::Null);
        match live.edit(&c) {
            Ok(()) => Reply::ok(),
            Err(d) => failed(&d),
        }
    }

    fn op(&mut self, op: &str, a: &[Value]) -> Reply {
        let live = self.live.as_mut().expect("checked by call");
        match op {
            "advance" => {
                let r = live.advance(arg_f64(a, 0), arg_f64(a, 1).max(1.0));
                let out = Reply::ok()
                    .set("steps", json!(r.steps))
                    .set("rejected", json!(r.rejected))
                    .set("t", json!(r.t))
                    .set("advanced", json!(r.advanced))
                    .set("budget_hit", json!(r.budget_hit))
                    .set("wall_ms", json!(r.wall_ms))
                    .set("stopped", json!(r.stopped))
                    .set("diags", serde_json::to_value(&r.diags).unwrap_or(Value::Array(vec![])));
                self.last_diags = r.diags;
                out
            }
            "setDt" => {
                live.set_dt(arg_f64(a, 0));
                Reply::ok()
            }
            "frame" => {
                // the same numbers as the WASM frame object: t, dt, iters, nodeV, pinIFlat + pinOffsets, extra by id
                let f = live.frame();
                let ids: Vec<&str> = live.circuit().parts.iter().map(|p| p.id.as_str()).collect();
                let mut extra = Map::new();
                for (k, names) in f.extra_names.iter().enumerate() {
                    if names.is_empty() {
                        continue;
                    }
                    let (Some(id), Some(vals)) = (ids.get(k), f.extra.get(k)) else { continue };
                    let mut o = Map::new();
                    for (n, &v) in names.iter().zip(vals) {
                        o.insert(n.clone(), json!(v));
                    }
                    extra.insert((*id).to_string(), Value::Object(o));
                }
                let mut nums = Vec::with_capacity(f.node_v.len() + f.pin_i.len() * 3 + 1);
                nums.extend_from_slice(&f.node_v);
                let mut offs = Vec::with_capacity(f.pin_i.len() + 1);
                let mut acc = 0usize;
                for p in &f.pin_i {
                    offs.push(acc as f64);
                    acc += p.len();
                    nums.extend_from_slice(p);
                }
                offs.push(acc as f64);
                nums.extend_from_slice(&offs);
                let mut r = Reply::ok()
                    .set("t", json!(f.t))
                    .set("dt", json!(f.dt))
                    .set("iters", json!(f.iters))
                    .set("nv", json!(f.node_v.len()))
                    .set("np", json!(acc))
                    .set("nparts", json!(f.pin_i.len()))
                    .set("extra", Value::Object(extra));
                r.nums = nums;
                r
            }
            "sample" => {
                let (nets, parts) = (arg_i32s(a, 0), arg_u32s(a, 1));
                let f = live.frame();
                let mut out = Vec::with_capacity(1 + nets.len() + parts.len());
                out.push(f.t);
                for &n in &nets {
                    out.push(if n >= 0 { f.node_v.get(n as usize).copied().unwrap_or(f64::NAN) } else { f64::NAN });
                }
                for &p in &parts {
                    out.push(f.pin_i.get((p & 0x00FF_FFFF) as usize).and_then(|x| x.get((p >> 24) as usize)).copied().unwrap_or(f64::NAN));
                }
                let mut r = Reply::ok();
                r.nums = out;
                r
            }
            "setSampler" => {
                live.set_sampler(&arg_i32s(a, 0), &arg_u32s(a, 1), arg_f64(a, 2));
                Reply::ok()
            }
            "setSamplerBin" => {
                live.set_sampler_bin(arg_f64(a, 0));
                Reply::ok()
            }
            "setLogic" => {
                live.set_logic(&arg_i32s(a, 0), &arg_f64s(a, 1));
                Reply::ok()
            }
            "digitalChannels" => {
                let ch: Vec<Value> = live.digital_channels().into_iter().map(|(n, w, p)| json!({ "name": n, "width": w, "part": p })).collect();
                Reply::ok().set("v", Value::Array(ch))
            }
            "netOfPoint" => Reply::ok().set("v", self.nop.clone()),
            "netNames" => Reply::ok().set("v", json!(live.circuit().nets.iter().map(|n| n.name.clone()).collect::<Vec<_>>())),
            "partIds" => Reply::ok().set("v", json!(live.circuit().parts.iter().map(|p| p.id.clone()).collect::<Vec<_>>())),
            "setParam" => match live.set_param(arg_str(a, 0), arg_str(a, 1), arg_f64(a, 2)) {
                Ok(()) => Reply::ok(),
                Err(d) => failed(&[d]),
            },
            "sendText" => match live.send_text(arg_str(a, 0), arg_str(a, 1)) {
                Ok(()) => Reply::ok(),
                Err(d) => failed(&[d]),
            },
            "debug" => {
                let cmd: Value = serde_json::from_str(arg_str(a, 1)).unwrap_or(Value::Null);
                match live.debug(arg_str(a, 0), &cmd) {
                    Ok(v) => Reply::ok().set("v", v),
                    Err(d) => failed(&[d]),
                }
            }
            "debugHalted" => Reply::ok().set("v", json!(live.debug_halted().unwrap_or(""))),
            "diags" => {
                let mut all = self.load_diags.clone();
                all.extend(self.last_diags.iter().cloned());
                Reply::ok().set("v", serde_json::to_value(&all).unwrap_or(Value::Array(vec![])))
            }
            "free" => {
                self.live = None;
                Reply::ok()
            }
            _ => io_error(&format!("unknown call {op}")),
        }
    }

    /// The reply buffer, with what the engine collected since the last call drained into it.
    fn encode(&mut self, mut r: Reply) -> Vec<u8> {
        let (mut smp, mut lg, mut dg) = (Vec::new(), Vec::new(), Vec::new());
        let mut logs = Vec::new();
        if let Some(live) = self.live.as_mut() {
            let n = live.sampled_len();
            if n > 0 {
                smp = vec![0.0; n];
                let got = live.take_samples(&mut smp);
                smp.truncate(got);
            }
            lg = live.take_logic();
            for (t, ch, v) in live.take_digital() {
                dg.extend_from_slice(&[t, ch as f64, if v == u64::MAX { f64::NAN } else { v as f64 }]);
            }
            for (t, part, text) in live.take_logs() {
                logs.push(json!({ "t": t, "part": part, "text": text }));
            }
        }
        r.head.insert("smp".into(), json!(smp.len()));
        r.head.insert("lg".into(), json!(lg.len()));
        r.head.insert("dg".into(), json!(dg.len() / 3));
        r.head.insert("n".into(), json!(r.nums.len()));
        if !logs.is_empty() {
            r.head.insert("logs".into(), Value::Array(logs));
        }
        let head = serde_json::to_vec(&Value::Object(r.head)).unwrap_or_else(|_| b"{\"ok\":false}".to_vec());
        let pad = (8 - (4 + head.len()) % 8) % 8;
        let total = smp.len() + lg.len() + dg.len() + r.nums.len();
        let mut out = Vec::with_capacity(4 + head.len() + pad + total * 8);
        out.extend_from_slice(&(head.len() as u32).to_le_bytes());
        out.extend_from_slice(&head);
        out.resize(out.len() + pad, 0);
        for part in [&smp, &lg, &dg, &r.nums] {
            for &x in part.iter() {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        out
    }
}

/// Decode a reply (tests, the QA tools): the header and the four number blocks (rows, logic, digital, own).
/// A float of the header read exactly (the standard library's parser; serde_json's default one may be one unit off).
pub fn head_f64(buf: &[u8], key: &str) -> f64 {
    let hl = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let h = std::str::from_utf8(&buf[4..4 + hl]).unwrap_or("");
    let pat = format!("\"{key}\":");
    let Some(i) = h.find(&pat) else { return f64::NAN };
    let rest = &h[i + pat.len()..];
    let end = rest.find([',', '}']).unwrap_or(rest.len());
    rest[..end].parse().unwrap_or(f64::NAN)
}

pub fn decode(buf: &[u8]) -> (Value, [Vec<f64>; 4]) {
    let hl = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let head: Value = serde_json::from_slice(&buf[4..4 + hl]).unwrap_or(Value::Null);
    let start = 4 + hl + (8 - (4 + hl) % 8) % 8;
    let nums: Vec<f64> = buf[start..].chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect();
    let g = |k: &str| head.get(k).and_then(Value::as_u64).unwrap_or(0) as usize;
    let (a, b, c) = (g("smp"), g("lg"), 3 * g("dg"));
    let blocks = [nums[..a].to_vec(), nums[a..a + b].to_vec(), nums[a + b..a + b + c].to_vec(), nums[a + b + c..].to_vec()];
    (head, blocks)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RC: &str = r#"{"bsc":1,"name":"rc","sim":{"dt":1e-6,"speed":1e-3},"parts":[
      {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
      {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-7}},
      {"id":"G1","type":"gnd","pins":[[0,4]]}],"wires":[[4,4,0,4]],"labels":[],"probes":[]}"#;

    #[test]
    fn rows_and_frames_match_the_engine_called_directly() {
        let mut s = Session::new();
        let (h, _) = decode(&s.call("new", RC.as_bytes()));
        assert_eq!(h["ok"], json!(true), "{h}");
        let (h, _) = decode(&s.call("netOfPoint", b"[]"));
        let net = h["v"]["4,0"].as_i64().unwrap();
        s.call("setSampler", format!("[[{net}],[],\"x{:x}\"]", 2e-6f64.to_bits()).as_bytes());
        // the same engine driven directly
        let c = e::load(RC).unwrap();
        let mut l = make_live(&c).unwrap();
        l.set_sampler(&[net as i32], &[], 2e-6);
        for _ in 0..20 {
            let buf = s.call("advance", format!("[\"x{:x}\", 1000]", 5e-5f64.to_bits()).as_bytes());
            let (_, b) = decode(&buf);
            let r = l.advance(5e-5, 1000.0);
            assert_eq!(head_f64(&buf, "t").to_bits(), r.t.to_bits());
            let mut rows = vec![0.0; l.sampled_len()];
            l.take_samples(&mut rows);
            assert_eq!(b[0].iter().map(|x| x.to_bits()).collect::<Vec<_>>(), rows.iter().map(|x| x.to_bits()).collect::<Vec<_>>());
            let (fh, fb) = decode(&s.call("frame", b"[]"));
            let f = l.frame();
            assert_eq!(fh["nv"].as_u64().unwrap() as usize, f.node_v.len());
            for (a, b) in fb[3][..f.node_v.len()].iter().zip(&f.node_v) {
                assert_eq!(a.to_bits(), b.to_bits());
            }
        }
        let (h, _) = decode(&s.call("setParam", br#"["R1","r",2000]"#));
        assert_eq!(h["ok"], json!(true));
        let (h, _) = decode(&s.call("setParam", br#"["NOPE","r",1]"#));
        assert_eq!(h["ok"], json!(false), "{h}");
        assert!(h["msg"].as_str().unwrap().len() > 3);
    }

    #[test]
    fn a_bad_document_fails_with_diags() {
        let mut s = Session::new();
        let (h, _) = decode(&s.call("new", br#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[1,0]],"p":{"r":1}}]}"#));
        assert_eq!(h["ok"], json!(false));
        assert!(h["diags"].as_array().is_some_and(|d| !d.is_empty()));
        let (h, _) = decode(&s.call("advance", b"[1e-3, 10]"));
        assert_eq!(h["ok"], json!(false));
    }
}
