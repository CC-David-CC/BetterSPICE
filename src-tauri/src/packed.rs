//! Compact IPC for large results. A long transient is millions of numbers: as JSON (~19 bytes per number) the
//! 230k-point buck converter run is 60 MB that Rust serialises, the webview IPC carries as text and the page parses.
//! `simulate_packed` returns the same result as `simulate` as one binary buffer (an ArrayBuffer in the page):
//!
//!   "BSP1" | u32 LE header length | header JSON (UTF-8) | zero padding to 8 bytes | f64 LE numbers
//!
//! The header is the result with every long all-number array replaced by `{"$f64": [first, count]}` (indexes into
//! the f64 block). ui/src/agent/packed.ts turns it back into the identical object.
//!
//! The run itself happens inside a `bs_cols::Scope`: the result's columns (the time axis, every signal) never become
//! JSON numbers (32 bytes each in a `Value`) but go from the engine's vectors straight into the buffer, so a result
//! costs its 8 bytes per number. A buffer over [`CHUNK`] is not sent in one reply: the reply is the 24-byte ticket
//! "BSPC" | u32 0 | u64 id | u64 length, and the page fetches the buffer in pieces with `simulate_chunk`.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;

/// Arrays shorter than this stay in the JSON header (not worth the indirection).
const MIN_PACK: usize = 64;

/// Largest buffer sent in one reply; a bigger one goes in pieces of this size (`simulate_chunk`).
pub const CHUNK: usize = 256 << 20;

/// `pack` of a result whose columns are all inline (no column store).
pub fn pack(v: &Value) -> Vec<u8> {
    pack_cols(v, Vec::new())
}

/// The packed buffer of `v`, whose `{"$col": k}` markers stand for `cols[k]` (bs_cols). Each column is written once
/// (a cloned marker points at the same numbers) and freed as soon as it is in the buffer.
pub fn pack_cols(v: &Value, mut cols: Vec<Vec<f64>>) -> Vec<u8> {
    enum Part {
        Inline(Vec<f64>),
        Col(usize),
    }
    struct W<'a> {
        parts: Vec<Part>,
        at: usize,
        placed: HashMap<usize, usize>,
        cols: &'a [Vec<f64>],
    }
    fn walk(v: &Value, w: &mut W) -> Value {
        match v {
            Value::Object(m) if m.len() == 1 && m.contains_key(bs_cols::KEY) => {
                let k = m[bs_cols::KEY].as_u64().unwrap_or(u64::MAX) as usize;
                let Some(n) = w.cols.get(k).map(|c| c.len()) else { return Value::Array(vec![]) };
                let first = match w.placed.get(&k) {
                    Some(f) => *f,
                    None => {
                        let f = w.at;
                        w.at += n;
                        w.parts.push(Part::Col(k));
                        w.placed.insert(k, f);
                        f
                    }
                };
                json!({ "$f64": [first, n] })
            }
            Value::Array(a) if a.len() >= MIN_PACK && a.iter().all(|x| x.is_number()) => {
                let first = w.at;
                w.at += a.len();
                w.parts.push(Part::Inline(a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()));
                json!({ "$f64": [first, a.len()] })
            }
            Value::Array(a) => Value::Array(a.iter().map(|x| walk(x, w)).collect()),
            Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (k.clone(), walk(x, w))).collect()),
            other => other.clone(),
        }
    }
    let (header, parts, total) = {
        let mut w = W { parts: vec![], at: 0, placed: HashMap::new(), cols: &cols };
        let h = walk(v, &mut w);
        (serde_json::to_vec(&h).unwrap_or_else(|_| b"null".to_vec()), w.parts, w.at)
    };
    let data = (8 + header.len()).div_ceil(8) * 8;
    let mut out = Vec::with_capacity(data + total * 8);
    out.extend_from_slice(b"BSP1");
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(&header);
    out.resize(data, 0);
    let put = |out: &mut Vec<u8>, xs: &[f64]| {
        for x in xs {
            out.extend_from_slice(&x.to_le_bytes());
        }
    };
    for p in parts {
        match p {
            Part::Inline(xs) => put(&mut out, &xs),
            Part::Col(k) => {
                put(&mut out, &cols[k]);
                cols[k] = Vec::new();
            }
        }
    }
    out
}

static PENDING: Mutex<Option<HashMap<u64, Vec<u8>>>> = Mutex::new(None);
static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Most tickets kept at once.
const MAX_TICKETS: usize = 16;

/// A buffer too big for one reply is kept here and a ticket goes back instead.
fn ticket(bytes: Vec<u8>) -> Vec<u8> {
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let len = bytes.len() as u64;
    let mut g = PENDING.lock().unwrap_or_else(|e| e.into_inner());
    let m = g.get_or_insert_with(HashMap::new);
    // parallel runs (a parameter step) each have a ticket the page is still fetching: keep them, and only drop the
    // oldest ones when more than MAX_TICKETS wait (a page that never fetched its piece)
    while m.len() >= MAX_TICKETS {
        let Some(oldest) = m.keys().min().copied() else { break };
        m.remove(&oldest);
    }
    m.insert(id, bytes);
    let mut t = Vec::with_capacity(24);
    t.extend_from_slice(b"BSPC");
    t.extend_from_slice(&0u32.to_le_bytes());
    t.extend_from_slice(&id.to_le_bytes());
    t.extend_from_slice(&len.to_le_bytes());
    t
}

/// One piece of a ticketed buffer: up to `len` bytes (at most [`CHUNK`]) from `offset`. The buffer is freed after the
/// piece that reaches its end, or with `last: true`.
#[tauri::command]
pub fn simulate_chunk(id: u64, offset: u64, len: u64, last: Option<bool>) -> Result<tauri::ipc::Response, String> {
    chunk(id, offset, len, last).map(tauri::ipc::Response::new)
}

fn chunk(id: u64, offset: u64, len: u64, last: Option<bool>) -> Result<Vec<u8>, String> {
    let mut g = PENDING.lock().unwrap_or_else(|e| e.into_inner());
    let m = g.get_or_insert_with(HashMap::new);
    let Some(b) = m.get(&id) else { return Err(format!("No result {id} is waiting (a newer run replaced it).")) };
    let (o, n) = (offset as usize, (len as usize).min(CHUNK));
    if o > b.len() {
        return Err(format!("Offset {o} is past the end of result {id} ({} bytes).", b.len()));
    }
    let end = (o + n).min(b.len());
    let piece = b[o..end].to_vec();
    if end == b.len() || last == Some(true) {
        m.remove(&id);
    }
    Ok(piece)
}

/// Memory the system can give this process now (bytes), for the note before a big run; null where unknown.
#[tauri::command]
pub fn memory_available() -> Option<u64> {
    available_memory()
}

#[cfg(windows)]
fn available_memory() -> Option<u64> {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(buf: *mut MemoryStatusEx) -> i32;
    }
    let mut m = MemoryStatusEx { length: std::mem::size_of::<MemoryStatusEx>() as u32, memory_load: 0, total_phys: 0, avail_phys: 0, total_page_file: 0, avail_page_file: 0, total_virtual: 0, avail_virtual: 0, avail_extended_virtual: 0 };
    // SAFETY: a MEMORYSTATUSEX of the right size with its length set, as the call requires
    (unsafe { GlobalMemoryStatusEx(&mut m) } != 0).then_some(m.avail_phys)
}

#[cfg(target_os = "linux")]
fn available_memory() -> Option<u64> {
    let t = std::fs::read_to_string("/proc/meminfo").ok()?;
    let l = t.lines().find(|l| l.starts_with("MemAvailable:"))?;
    l.split_whitespace().nth(1)?.parse::<u64>().ok().map(|kb| kb * 1024)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn available_memory() -> Option<u64> {
    None
}

/// The inverse of `pack` (tests; the page decodes in packed.ts).
#[cfg(test)]
pub fn unpack(b: &[u8]) -> Option<Value> {
    if b.get(..4)? != b"BSP1" {
        return None;
    }
    let hl = u32::from_le_bytes(b.get(4..8)?.try_into().ok()?) as usize;
    let header: Value = serde_json::from_slice(b.get(8..8 + hl)?).ok()?;
    let data = (8 + hl).div_ceil(8) * 8;
    fn walk(v: Value, b: &[u8], data: usize) -> Value {
        match v {
            Value::Object(m) if m.len() == 1 && m.contains_key("$f64") => {
                let r = &m["$f64"];
                let (first, n) = (r[0].as_u64().unwrap_or(0) as usize, r[1].as_u64().unwrap_or(0) as usize);
                Value::Array((0..n).map(|i| {
                    let o = data + (first + i) * 8;
                    json!(f64::from_le_bytes(b[o..o + 8].try_into().unwrap()))
                }).collect())
            }
            Value::Object(m) => Value::Object(m.into_iter().map(|(k, x)| (k, walk(x, b, data))).collect()),
            Value::Array(a) => Value::Array(a.into_iter().map(|x| walk(x, b, data)).collect()),
            other => other,
        }
    }
    Some(walk(header, b, data))
}

/// `simulate` (commands.rs, same arguments, same rejection Diag[]) with the result packed for the IPC: the run's
/// columns go straight into the buffer (bs_cols), and a buffer over [`CHUNK`] comes back as a ticket.
#[tauri::command]
pub async fn simulate_packed(
    json: Option<String>,
    doc: Option<Value>,
    analysis: String,
    params: Option<Value>,
    path: Option<String>,
) -> Result<tauri::ipc::Response, Value> {
    let params = params.unwrap_or(Value::Null);
    let json = crate::commands::simulate_input(json, doc)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, Value> {
        let scope = bs_cols::Scope::open();
        let v = crate::commands::simulate_blocking(&json, &analysis, &params, path.as_deref())?;
        let cols = scope.take();
        drop(scope);
        let b = pack_cols(&v, cols);
        Ok(if b.len() > CHUNK { ticket(b) } else { b })
    })
    .await
    .unwrap_or_else(|e| Err(crate::commands::worker_crashed(e)))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_packed_from_its_columns_equals_the_plain_result() {
        let doc = r#"{"bsc":1,"name":"rc","parts":[{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
            {"id":"R1","type":"res","pins":[[0,0],[8,0]],"p":{"r":1000}},{"id":"C1","type":"cap","pins":[[8,0],[8,4]],"p":{"c":1e-7}},
            {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,8,4]],"labels":[{"name":"OUT","at":[8,0]}],"probes":[]}"#;
        let p = json!({"stop": 2e-3, "maxStep": 1e-6});
        let plain = crate::commands::simulate_blocking(doc, "tran", &p, None).unwrap();
        let scope = bs_cols::Scope::open();
        let v = crate::commands::simulate_blocking(doc, "tran", &p, None).unwrap();
        let cols = scope.take();
        drop(scope);
        assert!(v["t"].get(bs_cols::KEY).is_some(), "the time axis went to the store: {}", &v.to_string()[..200.min(v.to_string().len())]);
        assert!(cols.len() >= 4, "every series went to the store ({} columns)", cols.len());
        let small = serde_json::to_vec(&v).unwrap().len();
        assert!(small < 4000, "the scoped result Value holds no numbers ({small} bytes)");
        let n = plain["t"].as_array().unwrap().len();
        assert!(n > 1900, "{n} points");
        let b = pack_cols(&v, cols);
        assert_eq!(unpack(&b).unwrap(), plain, "the packed columns differ from the plain result");
        // a cloned marker (ngspice's pin taps copy a series) is written once and read twice
        let mut twice = v.clone();
        let s0 = twice["series"][0].clone();
        twice["series"].as_array_mut().unwrap().push(s0);
        let scope = bs_cols::Scope::open();
        let v2 = crate::commands::simulate_blocking(doc, "tran", &p, None).unwrap();
        let mut t2 = v2.clone();
        let c0 = t2["series"][0].clone();
        t2["series"].as_array_mut().unwrap().push(c0);
        let b2 = pack_cols(&t2, scope.take());
        let u = unpack(&b2).unwrap();
        assert_eq!(u["series"][0]["values"], u["series"].as_array().unwrap().last().unwrap()["values"]);
        assert!(b2.len() < b.len() + 8 * n / 2, "the copied series added no numbers ({} vs {} bytes)", b2.len(), b.len());
        drop(twice);
    }

    #[test]
    fn a_big_buffer_goes_as_a_ticket_and_comes_back_in_pieces() {
        let data: Vec<u8> = (0..(CHUNK + 1000)).map(|i| (i % 251) as u8).collect();
        let t = ticket(data.clone());
        assert_eq!(&t[..4], b"BSPC");
        let id = u64::from_le_bytes(t[8..16].try_into().unwrap());
        let len = u64::from_le_bytes(t[16..24].try_into().unwrap());
        assert_eq!(len as usize, data.len());
        let mut got = chunk(id, 0, CHUNK as u64, None).unwrap();
        got.extend(chunk(id, CHUNK as u64, CHUNK as u64, None).unwrap());
        assert_eq!(got, data);
        assert!(chunk(id, 0, 10, None).is_err(), "freed after the last piece");
    }

    #[test]
    fn available_memory_is_known_here() {
        #[cfg(any(windows, target_os = "linux"))]
        assert!(memory_available().is_some_and(|b| b > 1 << 26));
    }

    #[test]
    fn pack_round_trips_and_keeps_short_arrays_inline() {
        let t: Vec<f64> = (0..1000).map(|i| i as f64 * 1e-6).collect();
        let v = json!({"analysis": "tran", "t": t, "series": [{"name": "V(OUT)", "unit": "V", "values": t.iter().map(|x| x * 3.3).collect::<Vec<_>>()}],
            "diags": [], "net_names": ["0", "OUT"], "pins": [[1, 2], [3, 4]], "x": [1.5, null, 2.0], "neg": -0.0, "tiny": 5e-324});
        let b = pack(&v);
        assert_eq!(unpack(&b).unwrap(), v);
        let header_len = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        assert!(header_len < 400, "long arrays left the header: {header_len}");
        assert!(b.len() < serde_json::to_vec(&v).unwrap().len());
    }

    // ---- bc-rust: the scoped (desktop) result against the plain one, for real examples ----

    fn first_diff(a: &Value, b: &Value, at: &str) -> Option<String> {
        match (a, b) {
            (Value::Object(x), Value::Object(y)) => {
                for (k, v) in x {
                    match y.get(k) {
                        Some(w) => { if let Some(d) = first_diff(v, w, &format!("{at}.{k}")) { return Some(d); } }
                        None => return Some(format!("{at}.{k} missing in packed")),
                    }
                }
                y.keys().find(|k| !x.contains_key(*k)).map(|k| format!("{at}.{k} only in packed"))
            }
            (Value::Array(x), Value::Array(y)) => {
                if x.len() != y.len() { return Some(format!("{at} length {} vs {}", x.len(), y.len())); }
                x.iter().zip(y).enumerate().find_map(|(i, (v, w))| first_diff(v, w, &format!("{at}[{i}]")))
            }
            // short arrays stay JSON text in the header, and serde_json's default parser is off by 1 ulp on some
            // numbers (the page's JSON.parse is exact), so numbers compare to 4 ulp; columns are binary and exact
            (Value::Number(x), Value::Number(y)) => {
                let (x, y) = (x.as_f64().unwrap_or(f64::NAN), y.as_f64().unwrap_or(f64::NAN));
                ((x - y).abs() > 4.0 * f64::EPSILON * x.abs().max(y.abs())).then(|| format!("{at}: plain {x} vs packed {y}"))
            }
            _ => (a != b).then(|| format!("{at}: plain {a} vs packed {b}")),
        }
    }

    fn nan_cols(cols: &[Vec<f64>]) -> usize {
        cols.iter().map(|c| c.iter().filter(|x| x.is_nan()).count()).sum()
    }

    /// (example, analysis, extra params, cap on the stop time in steps of maxStep). Paths are relative to src-tauri.
    fn example_cases() -> Vec<(&'static str, &'static str, Value)> {
        let ac = json!({"source": "V1", "fStart": 10, "fStop": 100000, "ppd": 10});
        let dc = json!({"source": "V1", "start": 0, "stop": 5, "step": 0.05});
        vec![
            ("basics/rc-charge", "tran", json!({})),
            ("basics/rlc-damping-comparison", "tran", json!({})),
            ("basics/lc-tank", "tran", json!({})),
            ("oscillators/555-astable", "tran", json!({})),
            ("switching-converters/boost-5v-to-12v", "tran", json!({})),
            ("diode-circuits/bridge-rectifier-filtered", "tran", json!({})),
            ("mixed-signal/deadtime-half-bridge", "tran", json!({})),
            ("transistor-amplifiers/bjt-bias-fixed-vs-divider", "tran", json!({})),
            ("filters/active-high-pass", "ac", ac.clone()),
            ("audio/speaker-crossover-lc-2way", "ac", ac),
            ("basics/voltage-divider", "dc", dc.clone()),
            ("diode-circuits/bridge-rectifier-filtered", "dc", dc),
            ("basics/voltage-divider", "op", json!({})),
            ("transistor-amplifiers/bjt-bias-fixed-vs-divider", "op", json!({})),
            ("vendor-chip-regulators/boost-uc3843-12v-24v-current-limit", "tran", json!({"probes": ["V(OUT)", "I(U1.Out)"]})),
            ("vendor-chip-regulators/buck-tps40195-type3-loop-measured", "tran", json!({"probes": ["I(U1.VIN)"]})),
            // not sync-buck-lm5116: ngspice refuses it with a fatal error, after which no ngspice run works in this
            // test process (the keepAll test then failed or passed by test order)
        ]
    }

    #[test]
    fn real_examples_scoped_equal_plain() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let root = std::path::Path::new("..").join("examples");
        let mut report = vec![];
        let mut failures = vec![];
        for (name, analysis, extra) in example_cases() {
            let path = root.join(format!("{name}.bsc"));
            let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let doc: Value = serde_json::from_str(&text).unwrap();
            let mut p = extra.clone();
            if analysis == "tran" {
                let sim = &doc["sim"]["simulate"];
                let max_step = sim["maxStep"].as_f64().unwrap_or(1e-5);
                let stop = sim["stop"].as_f64().unwrap_or(1e-3).min(300.0 * max_step);
                p["stop"] = json!(stop);
                p["maxStep"] = json!(max_step);
            }
            let ps = path.to_string_lossy().to_string();
            let needs_ng = crate::accurate::needed(&text);
            if needs_ng && bs_ngspice::find_library().is_none() {
                report.push(format!("{name}: skipped (no ngspice)"));
                continue;
            }
            let plain = crate::commands::simulate_blocking(&text, analysis, &p, Some(&ps));
            let scope = bs_cols::Scope::open();
            let scoped = crate::commands::simulate_blocking(&text, analysis, &p, Some(&ps));
            let cols = scope.take();
            drop(scope);
            match (plain, scoped) {
                (Ok(plain), Ok(v)) => {
                    let nans = nan_cols(&cols);
                    let ncols = cols.len();
                    let b = pack_cols(&v, cols);
                    let u = unpack(&b).unwrap();
                    if first_diff(&plain, &u, "").is_some() {
                        let again = crate::commands::simulate_blocking(&text, analysis, &p, Some(&ps)).unwrap();
                        report.push(format!("{name} {analysis}: DIFF; a second plain run equals the first: {}", again == plain));
                        failures.push(format!("{name} {analysis}: scoped/packed differs from plain at {:?}", first_diff(&plain, &u, "")));
                    }
                    report.push(format!("{name} {analysis}: equal(4ulp)={} cols={ncols} nan={nans} bytes={}", first_diff(&plain, &u, "").is_none(), b.len()));
                }
                (Err(a), Err(b)) => report.push(format!("{name} {analysis}: both rejected, same={} diff={:?}", a == b, first_diff(&a, &b, ""))),
                (a, b) => failures.push(format!("{name} {analysis}: plain ok={} scoped ok={}", a.is_ok(), b.is_ok())),
            }
        }
        for l in &report {
            println!("BCRUST {l}");
        }
        assert!(failures.is_empty(), "{failures:?}");
    }

    #[test]
    fn ngspice_keep_all_keeps_every_vector() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if bs_ngspice::find_library().is_none() {
            println!("BCRUST keepAll: no ngspice, skipped");
            return;
        }
        let dir = std::env::temp_dir().join(format!("bs-bcrust-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v.lib"), "* vendor
.subckt BUF in out vcc vee
E1 out 0 in 0 1
R1 vcc vee 10k
.ends
").unwrap();
        let doc = r#"{"bsc":1,"name":"acc","parts":[
          {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":50}},
          {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"v.lib","pinmap":[0,1,2,3]}},
          {"id":"R2","type":"res","pins":[[8,0],[0,4]],"p":{"r":1000}},
          {"id":"R3","type":"res","pins":[[8,0],[0,4]],"p":{"r":2000}},
          {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
        let base = json!({"stop": 1.0, "maxStep": 1e-6, "probes": ["V(OUT)"]});
        let thin = crate::accurate::simulate(doc, "tran", &base, &dir).unwrap_or_else(|e| panic!("{e}"));
        let mut all_p = base.clone();
        all_p["keepAll"] = json!(true);
        let all = crate::accurate::simulate(doc, "tran", &all_p, &dir).unwrap_or_else(|e| panic!("{e}"));
        let names = |v: &Value| v["series"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        println!("BCRUST keepAll: absent -> {:?} ({} pts); keepAll -> {:?} ({} pts)", names(&thin), thin["t"].as_array().unwrap().len(), names(&all), all["t"].as_array().unwrap().len());
        assert!(names(&all).len() > names(&thin).len(), "keepAll must keep more vectors than the probes only");
        assert_eq!(names(&thin).len(), 1 + 0, "{:?}", names(&thin));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parallel_runs_keep_each_others_tickets() {
        // a parameter step runs several native transients at once: each big reply is a ticket the page still fetches
        let a = ticket(vec![1u8; 100]);
        let b = ticket(vec![2u8; 200]);
        let ia = u64::from_le_bytes(a[8..16].try_into().unwrap());
        let ib = u64::from_le_bytes(b[8..16].try_into().unwrap());
        assert_eq!(chunk(ia, 0, 100, None).unwrap(), vec![1u8; 100], "the older ticket was dropped by the newer one");
        assert_eq!(chunk(ib, 0, 200, None).unwrap(), vec![2u8; 200]);
    }
}
