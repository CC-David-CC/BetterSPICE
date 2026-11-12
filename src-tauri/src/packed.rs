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

/// The wrap-up of the run in flight after the simulator is done: its result being packed for the window (the app's
/// progress shows it as the last step instead of a spinner on a full bar). Cleared when the reply is ready.
static WRAP: Mutex<Option<(&'static str, std::time::Instant)>> = Mutex::new(None);

/// What the wrap-up is doing and for how long (ms), while it runs.
pub fn wrap_now() -> Option<(&'static str, u64)> {
    WRAP.lock().ok().and_then(|g| g.map(|(l, t)| (l, t.elapsed().as_millis() as u64)))
}

fn wrap_set(label: Option<&'static str>) {
    if let Ok(mut g) = WRAP.lock() {
        *g = label.map(|l| (l, std::time::Instant::now()));
    }
}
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
        wrap_set(Some("packing the result"));
        let cols = scope.take();
        drop(scope);
        let b = pack_cols(&v, cols);
        wrap_set(None);
        Ok(if b.len() > CHUNK { ticket(b) } else { b })
    })
    .await
    .unwrap_or_else(|e| Err(crate::commands::worker_crashed(e)))?;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------- the run so far (the Analysis view's plot while a long transient runs) ----------
//
// The page asks every second or so (`simulate_live`) for the signals it plots. The answer is what the run has so far,
// thinned to what a plot needs: time is cut into slices of `width` seconds and each slice keeps two points, at its first
// and last time step, holding the lowest and the highest value of each signal in the order they came (peak detect, as
// `Thin` in bs-engine's transient). Only these slices are kept here (a few thousand points), never a copy of the run.
//
// - bs-engine: the run answers a `run_state::look` at its next progress tick (every 256 steps) on its own thread, with
//   its result so far; the slices are brought up to date from the last sample read. When nobody asks, the run pays one
//   relaxed atomic load per 256 steps.
// - ngspice: each accepted point goes into the slices as ngspice sends it (`bs_ngspice::live`), from the moment the
//   page arms the view (the first call, before the run starts) until it stops it.
//
// `width` 0 keeps every sample (the tests compare that to the final result).

struct Live {
    /// requested names, upper case (matched without regard to case)
    want: Vec<String>,
    width: f64,
    /// the run the slices come from: a bs-engine run id, or u64::MAX for ngspice
    run: Option<u64>,
    engine: &'static str,
    /// per kept signal: (index in the source, name, unit)
    cols: Vec<(usize, String, String)>,
    /// bs-engine: the next sample of the run to read
    next: usize,
    t: Vec<f64>,
    v: Vec<Vec<f64>>,
    open: bool,
    idx: i64,
    t0: f64,
    t1: f64,
    /// per kept signal (min, time of min, max, time of max) of the open slice
    acc: Vec<(f64, f64, f64, f64)>,
}

impl Live {
    fn new(want: Vec<String>, width: f64) -> Live {
        Live { want, width, run: None, engine: "", cols: vec![], next: 0, t: vec![], v: vec![], open: false, idx: 0, t0: 0.0, t1: 0.0, acc: vec![] }
    }
    /// A new run: forget the old one's points and match the wanted names to `names` (index, name, unit).
    fn restart<'a>(&mut self, run: u64, engine: &'static str, names: impl Iterator<Item = (usize, &'a str, &'a str)>) {
        let mut cols: Vec<(usize, String, String)> = vec![];
        for (i, n, u) in names {
            let up = n.to_ascii_uppercase();
            if self.want.contains(&up) && !cols.iter().any(|c| c.1.eq_ignore_ascii_case(n)) {
                cols.push((i, n.to_string(), u.to_string()));
            }
        }
        // in the order the page asked for them
        cols.sort_by_key(|c| self.want.iter().position(|w| w.eq_ignore_ascii_case(&c.1)).unwrap_or(usize::MAX));
        *self = Live { v: vec![vec![]; cols.len()], acc: vec![(0.0, 0.0, 0.0, 0.0); cols.len()], cols, run: Some(run), engine, ..Live::new(std::mem::take(&mut self.want), self.width) };
    }
    fn push(&mut self, t: f64, get: impl Fn(usize) -> f64) {
        if self.width <= 0.0 {
            self.t.push(t);
            for (k, c) in self.cols.iter().enumerate() {
                self.v[k].push(get(c.0));
            }
            return;
        }
        let idx = (t / self.width).floor() as i64;
        if self.open && idx > self.idx {
            self.flush();
        }
        let open = self.open;
        if !open {
            self.idx = idx;
            self.t0 = t;
        }
        self.t1 = t;
        for (k, c) in self.cols.iter().enumerate() {
            let x = get(c.0);
            let a = &mut self.acc[k];
            if !open {
                *a = (x, t, x, t);
                continue;
            }
            // NaN (an ngspice vector that skipped a point) leaves the slice as it is
            if x < a.0 {
                a.0 = x;
                a.1 = t;
            }
            if x > a.2 {
                a.2 = x;
                a.3 = t;
            }
        }
        self.open = true;
    }
    /// The points of the open slice: (times, per signal its values).
    fn open_points(&self) -> (Vec<f64>, Vec<Vec<f64>>) {
        if !self.open {
            return (vec![], vec![vec![]; self.cols.len()]);
        }
        let two = self.t1 > self.t0;
        let t = if two { vec![self.t0, self.t1] } else { vec![self.t0] };
        let v = self.acc.iter().map(|&(lo, tlo, hi, thi)| if !two { vec![lo] } else if tlo <= thi { vec![lo, hi] } else { vec![hi, lo] }).collect();
        (t, v)
    }
    fn flush(&mut self) {
        let (t, v) = self.open_points();
        self.t.extend(t);
        for (k, xs) in v.into_iter().enumerate() {
            self.v[k].extend(xs);
        }
        self.open = false;
    }
    /// Bring the slices up to the bs-engine run's result so far.
    fn from_engine(&mut self, id: u64, w: &bs_engine::types::Waves) {
        if self.run != Some(id) || w.t.len() < self.next {
            self.restart(id, "bs-engine", w.series.iter().enumerate().map(|(i, s)| (i, s.name.as_str(), s.unit.as_str())));
        }
        let n = w.t.len();
        // a signal the run does not keep (a probes-only run) has fewer values: NaN there
        for i in self.next..n {
            self.push(w.t[i], |k| w.series[k].values.get(i).copied().unwrap_or(f64::NAN));
        }
        self.next = n;
    }
    fn from_ngspice(&mut self, p: &bs_ngspice::live::Point) {
        if p.fresh {
            if !p.tran {
                // an operating point or a sweep before the transient: not for the plot
                self.run = None;
                return;
            }
            self.restart(u64::MAX, "ngspice", p.names.iter().enumerate().map(|(i, (n, u))| (i, n.as_str(), u.as_str())));
        }
        if self.run != Some(u64::MAX) {
            return;
        }
        let (Some(s), true) = (p.scale, p.tran) else { return };
        let Some(&t) = p.values.get(s) else { return };
        self.push(t, |k| p.values.get(k).copied().unwrap_or(f64::NAN));
    }
    /// The run so far, shaped like a transient result (`t`, `series` of `{name, unit, values}`).
    fn picture(&self) -> Option<Value> {
        self.run?;
        let (ot, ov) = self.open_points();
        if self.t.len() + ot.len() < 2 {
            return None;
        }
        let mut t = self.t.clone();
        t.extend(ot);
        let series: Vec<Value> = self
            .cols
            .iter()
            .zip(self.v.iter().zip(ov))
            .map(|((_, name, unit), (vs, more))| {
                let mut values = vs.clone();
                values.extend(more);
                json!({ "name": name, "unit": unit, "values": values })
            })
            .collect();
        Some(json!({ "t": t, "series": series, "engine": self.engine, "thinned": self.width > 0.0 }))
    }
}

static LIVE: Mutex<Option<Live>> = Mutex::new(None);
/// Time the bs-engine runs spent answering looks (ns), all runs together: the live view's whole cost to a run.
static LOOK_NS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn live_lock() -> std::sync::MutexGuard<'static, Option<Live>> {
    LIVE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Arm the view of the run so far for these signals (a change of names or width starts it afresh), or stop it.
fn live_arm(names: Option<Vec<String>>, width: Option<f64>) {
    let Some(names) = names else { return };
    let want: Vec<String> = names.iter().map(|n| n.to_ascii_uppercase()).collect();
    let width = width.filter(|w| w.is_finite() && *w >= 0.0).unwrap_or(0.0);
    let mut g = live_lock();
    if g.as_ref().is_none_or(|l| l.want != want || l.width != width) {
        *g = Some(Live::new(want, width));
    }
    drop(g);
    bs_ngspice::live::set(Some(Box::new(|p: &bs_ngspice::live::Point| {
        if let Some(l) = live_lock().as_mut() {
            l.from_ngspice(p);
        }
    })));
}

fn live_stop() {
    bs_ngspice::live::set(None);
    bs_engine::analysis::run_state::unlook();
    *live_lock() = None;
}

/// The run so far: asks a bs-engine run for its newest samples (waits up to `wait`) and returns the slices.
fn live_now(wait: std::time::Duration) -> Option<Value> {
    if !bs_ngspice::progress().busy && bs_engine::analysis::run_state::progress().is_some() {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        bs_engine::analysis::run_state::look(Box::new(move |id, w| {
            let t0 = std::time::Instant::now();
            if let Some(l) = live_lock().as_mut() {
                l.from_engine(id, w);
            }
            LOOK_NS.fetch_add(t0.elapsed().as_nanos() as u64, std::sync::atomic::Ordering::Relaxed);
            let _ = tx.send(());
        }));
        if rx.recv_timeout(wait).is_err() {
            bs_engine::analysis::run_state::unlook();
        }
    }
    live_lock().as_ref().and_then(Live::picture)
}

/// The plot of the transient in flight. `names`: the signals to show (as the result names them: `V(OUT)`, `I(R1)`)
/// and `width` the time slice (s) of the thinning (0: every sample): given, they arm the view (call it once before
/// the run starts, so an ngspice run is seen from its first point); `stop: true` ends it. Returns the run so far in
/// the packed format (`t`, `series`, `engine`, `thinned`), or an empty reply while there is nothing yet.
#[tauri::command]
pub async fn simulate_live(names: Option<Vec<String>>, width: Option<f64>, stop: Option<bool>) -> Result<tauri::ipc::Response, String> {
    if stop == Some(true) {
        live_stop();
        return Ok(tauri::ipc::Response::new(Vec::new()));
    }
    live_arm(names, width);
    let v = tauri::async_runtime::spawn_blocking(|| live_now(std::time::Duration::from_millis(300))).await.map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(v.map(|v| pack(&v)).unwrap_or_default()))
}

// ---------- a big CSV written in pieces ----------

// The page writes a CSV of millions of rows a few megabytes at a time instead of building gigabytes of text in memory:
// `csv_begin` shows the Save dialog and writes the first piece, `csv_append` adds the next ones. Only a file the
// dialog returned in this session can be appended to (a script in the window cannot write to any other path).

static CSV_OPEN: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());

/// Save dialog for a CSV, then write `text` (the header and the first rows) to the chosen file. Resolves the path, or
/// null on cancel. `path` skips the dialog for a .csv file in the system's temp folder only (the exe QA scripts).
#[tauri::command]
pub async fn csv_begin<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    text: String,
    suggested_name: Option<String>,
    directory: Option<String>,
    path: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let target = match path {
        Some(p) => temp_csv(&p)?,
        None => {
            let mut d = app.dialog().file().set_title("Save CSV").add_filter("CSV", &["csv"]);
            if let Some(p) = directory.filter(|p| std::path::Path::new(p).is_dir()) {
                d = d.set_directory(p);
            }
            if let Some(n) = suggested_name {
                d = d.set_file_name(n);
            }
            let Some(fp) = d.blocking_save_file() else { return Ok(None) };
            fp.into_path().map_err(|e| format!("The chosen location is not a local path ({e}); save to a local or mapped drive."))?
        }
    };
    csv_write(&target, &text, true)?;
    CSV_OPEN.lock().unwrap_or_else(|e| e.into_inner()).push(target.clone());
    Ok(Some(target.to_string_lossy().to_string()))
}

/// Append `text` to a CSV that `csv_begin` started; `last: true` closes it (no more pieces). Returns the file's size.
#[tauri::command]
pub fn csv_append(path: String, text: String, last: Option<bool>) -> Result<u64, String> {
    let p = std::path::PathBuf::from(&path);
    let mut open = CSV_OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let Some(k) = open.iter().position(|x| *x == p) else { return Err(format!("{path} was not started with the Save dialog of this export.")) };
    let r = csv_write(&p, &text, false);
    if last == Some(true) || r.is_err() {
        open.remove(k);
    }
    r
}

/// A .csv path inside the temp folder (no `..`), for `csv_begin` without the dialog.
fn temp_csv(p: &str) -> Result<std::path::PathBuf, String> {
    let path = std::path::PathBuf::from(p);
    let tmp = std::env::temp_dir();
    let ok = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("csv"))
        && !path.components().any(|c| matches!(c, std::path::Component::ParentDir))
        && path.parent().and_then(|d| d.canonicalize().ok()).zip(tmp.canonicalize().ok()).is_some_and(|(d, t)| d.starts_with(t));
    if ok { Ok(path) } else { Err(format!("{p}: a CSV is written without the Save dialog only into the temp folder.")) }
}

fn csv_write(p: &std::path::Path, text: &str, first: bool) -> Result<u64, String> {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!first)
        .truncate(first)
        .open(p)
        .map_err(|e| format!("Cannot write {}: {e}", p.display()))?;
    f.write_all(text.as_bytes()).map_err(|e| format!("Cannot write {}: {e} (is the disk full?)", p.display()))?;
    f.metadata().map(|m| m.len()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_packed_from_its_columns_equals_the_plain_result() {
        // simulate_command_shapes_and_idle_progress cancels "the run in flight" and checks the app is idle: not while this runs
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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

    // ---- the run so far (simulate_live) ----

    const RC: &str = r#"{"bsc":1,"name":"rc","parts":[{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},
        {"id":"R1","type":"res","pins":[[0,0],[8,0]],"p":{"r":1000}},{"id":"C1","type":"cap","pins":[[8,0],[8,4]],"p":{"c":1e-7}},
        {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,8,4]],"labels":[{"name":"OUT","at":[8,0]}],"probes":[]}"#;

    fn nums(v: &Value) -> Vec<f64> {
        v.as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default()
    }
    fn series_of(v: &Value, name: &str) -> Vec<f64> {
        v["series"].as_array().and_then(|a| a.iter().find(|s| s["name"] == name)).map(|s| nums(&s["values"])).unwrap_or_default()
    }

    /// Run `go` on a thread and look at the run so far every 50 ms while it goes: (the pictures, the final result).
    fn watch(names: &[&str], width: f64, go: impl FnOnce() -> Value + Send + 'static) -> (Vec<Value>, Value) {
        live_arm(Some(names.iter().map(|s| s.to_string()).collect()), Some(width));
        let h = std::thread::spawn(go);
        let mut pics = vec![];
        while !h.is_finished() {
            std::thread::sleep(std::time::Duration::from_millis(50));
            if let Some(p) = live_now(std::time::Duration::from_millis(300)) {
                if !h.is_finished() {
                    pics.push(p);
                }
            }
        }
        let fin = h.join().unwrap();
        live_stop();
        (pics, fin)
    }

    #[test]
    fn the_run_so_far_is_a_prefix_of_the_result() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let p = json!({"stop": 0.4, "maxStep": 1e-6});
        let (pics, fin) = watch(&["V(OUT)", "I(R1)", "V(NOPE)"], 0.0, move || crate::commands::simulate_blocking(RC, "tran", &p, None).unwrap());
        let (t, out, ir) = (nums(&fin["t"]), series_of(&fin, "V(OUT)"), series_of(&fin, "I(R1)"));
        assert!(t.len() > 300_000 && out.len() == t.len() && ir.len() == t.len(), "{} points", t.len());
        assert!(pics.len() >= 2, "only {} looks while the run went", pics.len());
        let mut grew = 0;
        for pic in &pics {
            let pt = nums(&pic["t"]);
            assert_eq!(pic["engine"], "bs-engine");
            assert_eq!(pic["series"].as_array().unwrap().len(), 2, "V(NOPE) is in no run: left out");
            assert_eq!(pic["series"][0]["name"], "V(OUT)");
            let n = pt.len();
            assert!(n > 1 && n < t.len(), "a look during the run has part of it ({n} of {})", t.len());
            assert_eq!(&pt[..], &t[..n], "time so far = the start of the result's time");
            assert_eq!(&series_of(pic, "V(OUT)")[..], &out[..n], "V(OUT) so far = the start of the result");
            assert_eq!(&series_of(pic, "I(R1)")[..], &ir[..n], "I(R1) so far = the start of the result");
            grew = grew.max(n);
        }
        println!("LIVE engine: {} looks, the last with {grew} of {} points", pics.len(), t.len());
        assert!(live_now(std::time::Duration::from_millis(10)).is_none(), "stopped: nothing kept");
    }

    /// Slices of `width` over the samples (t, v) up to `upto` (exclusive of the slice that holds it): first and last
    /// time of each slice with its lowest and highest value in the order they came (written plainly, without `Live`).
    fn slices(t: &[f64], v: &[f64], width: f64, upto: i64) -> (Vec<f64>, Vec<f64>) {
        let (mut ot, mut ov) = (vec![], vec![]);
        let mut i = 0;
        while i < t.len() {
            let k = (t[i] / width).floor() as i64;
            if k >= upto {
                break;
            }
            let mut j = i;
            while j + 1 < t.len() && ((t[j + 1] / width).floor() as i64) == k {
                j += 1;
            }
            let s = &v[i..=j];
            let lo = (0..s.len()).fold(0, |b, q| if s[q] < s[b] { q } else { b });
            let hi = (0..s.len()).fold(0, |b, q| if s[q] > s[b] { q } else { b });
            if j > i {
                ot.extend([t[i], t[j]]);
                ov.extend(if lo <= hi { [s[lo], s[hi]] } else { [s[hi], s[lo]] });
            } else {
                ot.push(t[i]);
                ov.push(s[0]);
            }
            i = j + 1;
        }
        (ot, ov)
    }

    #[test]
    fn the_thinned_run_so_far_keeps_every_slices_extremes() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let stop = 0.4;
        let width = stop / 2000.0;
        let p = json!({"stop": stop, "maxStep": 1e-6});
        let (pics, fin) = watch(&["V(OUT)"], width, move || crate::commands::simulate_blocking(RC, "tran", &p, None).unwrap());
        let (t, out) = (nums(&fin["t"]), series_of(&fin, "V(OUT)"));
        assert!(pics.len() >= 2, "only {} looks", pics.len());
        for pic in &pics {
            let (pt, pv) = (nums(&pic["t"]), series_of(pic, "V(OUT)"));
            assert_eq!(pic["thinned"], true);
            assert!(pt.len() <= 2 * 2001 + 2, "{} points: thinned to what the plot needs", pt.len());
            // every slice before the one still filling equals the slices of the final result
            let last = (pt[pt.len() - 1] / width).floor() as i64;
            let (et, ev) = slices(&t, &out, width, last);
            let n = et.len();
            assert!(n > 10 && pt.len() >= n, "{n} slices done");
            assert_eq!(&pt[..n], &et[..], "slice times");
            assert_eq!(&pv[..n], &ev[..], "slice extremes");
        }
        // the whole run, thinned, is the final result's slices
        let (et, _) = slices(&t, &out, width, i64::MAX);
        println!("LIVE thinned: {} looks, {} points of the {} the whole run thins to ({} samples)", pics.len(), nums(&pics[pics.len() - 1]["t"]).len(), et.len(), t.len());
    }

    #[test]
    fn the_ngspice_run_so_far_is_a_prefix_of_the_result() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if bs_ngspice::find_library().is_none() {
            println!("LIVE ngspice: no ngspice, skipped");
            return;
        }
        let dir = std::env::temp_dir().join(format!("bs-live-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v.lib"), "* vendor\n.subckt BUF in out vcc vee\nE1 out 0 in 0 1\nR1 vcc vee 10k\n.ends\n").unwrap();
        let doc = r#"{"bsc":1,"name":"acc","parts":[
          {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":50}},
          {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"v.lib","pinmap":[0,1,2,3]}},
          {"id":"R2","type":"res","pins":[[8,0],[12,0]],"p":{"r":1000}},
          {"id":"C2","type":"cap","pins":[[12,0],[0,4]],"p":{"c":1e-6}},
          {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[8,0]},{"name":"F","at":[12,0]}]}"#;
        let p = json!({"stop": 0.5, "maxStep": 1e-6, "keepAll": true});
        let d2 = dir.clone();
        let (pics, fin) = watch(&["V(F)", "V(OUT)"], 0.0, move || crate::accurate::simulate(doc, "tran", &p, &d2).unwrap_or_else(|e| panic!("{e}")));
        let _ = std::fs::remove_dir_all(&dir);
        let (t, f) = (nums(&fin["t"]), series_of(&fin, "V(F)"));
        assert!(t.len() > 100_000 && f.len() == t.len(), "{} points, V(F) {}", t.len(), f.len());
        assert!(!pics.is_empty(), "no look while ngspice ran");
        let part = pics.iter().filter(|p| nums(&p["t"]).len() < t.len()).count();
        assert!(part > 0, "no look had part of the run ({} looks)", pics.len());
        for pic in &pics {
            assert_eq!(pic["engine"], "ngspice");
            let pt = nums(&pic["t"]);
            let n = pt.len();
            assert!(n > 1 && n <= t.len());
            assert_eq!(&pt[..], &t[..n], "ngspice time so far = the start of the result's time");
            assert_eq!(&series_of(pic, "V(F)")[..], &f[..n], "V(F) so far = the start of the result");
            assert_eq!(&series_of(pic, "V(OUT)")[..], &series_of(&fin, "V(OUT)")[..n]);
        }
        println!("LIVE ngspice: {} looks, {part} of them during the run, the last with {} of {} points", pics.len(), nums(&pics[pics.len() - 1]["t"]).len(), t.len());
    }

    /// The live view must not slow the run: the class-D half bridge at 20 ms / 10 ns (2 M steps), plain and with the
    /// page's look every second, twice each, alternating. `cargo test --release -- --ignored live_view_cost --nocapture`
    #[test]
    #[ignore]
    fn live_view_cost() {
        let _one = crate::commands::SIM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let path = std::path::Path::new("..").join("examples/audio/class-d-amplifier-half-bridge.bsc");
        let text = std::fs::read_to_string(&path).unwrap();
        let stop = std::env::var("LIVE_STOP").ok().and_then(|s| s.parse().ok()).unwrap_or(20e-3);
        let p = json!({"stop": stop, "maxStep": 10e-9, "keepAll": true});
        let names = ["V(AUDIO)", "V(TRI)", "V(PWM)", "V(LC)", "V(OUT)"];
        LOOK_NS.store(0, std::sync::atomic::Ordering::Relaxed);
        let rounds: usize = std::env::var("LIVE_ROUNDS").ok().and_then(|s| s.parse().ok()).unwrap_or(8);
        let mut times: Vec<(bool, f64)> = vec![];
        for round in 0..rounds {
            // ABBA order (off, on, on, off, ...): a slow drift of the machine weighs on both alike
            let with = matches!(round % 4, 1 | 2);
            let (text, p, ps) = (text.clone(), p.clone(), path.to_string_lossy().to_string());
            if with {
                live_arm(Some(names.iter().map(|s| s.to_string()).collect()), Some(stop / 2000.0));
            }
            // timed inside the run's thread (the looking thread sleeps a second between looks)
            let h = std::thread::spawn(move || {
                let t0 = std::time::Instant::now();
                let scope = bs_cols::Scope::open();
                let v = crate::commands::simulate_blocking(&text, "tran", &p, Some(&ps)).unwrap();
                let secs = t0.elapsed().as_secs_f64();
                let cols = scope.take();
                (v, cols.first().map(|c| c.len()).unwrap_or(0), secs)
            });
            let (mut looks, mut last) = (0, std::time::Instant::now());
            while !h.is_finished() {
                std::thread::sleep(std::time::Duration::from_millis(20));
                if with && last.elapsed() >= std::time::Duration::from_millis(1000) {
                    last = std::time::Instant::now();
                    if live_now(std::time::Duration::from_millis(300)).is_some() {
                        looks += 1;
                    }
                }
            }
            let (_, n, secs) = h.join().unwrap();
            live_stop();
            let spent = LOOK_NS.swap(0, std::sync::atomic::Ordering::Relaxed) as f64 * 1e-9;
            println!("LIVE cost: round {round} live={with} {secs:.3} s, {n} points, {looks} looks, {:.2} ms of the run's thread answering them ({:.4} %)", spent * 1e3, spent / secs * 100.0);
            times.push((with, secs));
        }
        let stats = |w: bool| {
            let mut xs: Vec<f64> = times.iter().filter(|x| x.0 == w).map(|x| x.1).collect();
            xs.sort_by(f64::total_cmp);
            (xs.iter().sum::<f64>() / xs.len() as f64, xs[xs.len() / 2], xs[0])
        };
        let ((a, am, a0), (b, bm, b0)) = (stats(false), stats(true));
        println!(
            "LIVE cost: plain mean {a:.3} median {am:.3} best {a0:.3} s; with the live view mean {b:.3} median {bm:.3} best {b0:.3} s: mean {:+.2} %, median {:+.2} %, best {:+.2} %",
            (b / a - 1.0) * 100.0,
            (bm / am - 1.0) * 100.0,
            (b0 / a0 - 1.0) * 100.0
        );
    }

    #[test]
    fn a_csv_goes_into_its_file_in_pieces_only_where_allowed() {
        let dir = std::env::temp_dir().join(format!("bs-csv-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("x.csv");
        let p = temp_csv(&f.to_string_lossy()).unwrap();
        csv_write(&p, "time,V(OUT)\n0,1", true).unwrap();
        CSV_OPEN.lock().unwrap().push(p.clone());
        csv_append(p.to_string_lossy().to_string(), "\n1,2".into(), None).unwrap();
        assert_eq!(csv_append(p.to_string_lossy().to_string(), "\n2,3".into(), Some(true)).unwrap(), 23);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "time,V(OUT)\n0,1\n1,2\n2,3");
        assert!(csv_append(p.to_string_lossy().to_string(), "x".into(), None).is_err(), "closed after the last piece");
        assert!(csv_append("C:/x/other.csv".into(), "x".into(), None).is_err(), "only a file the dialog started");
        assert!(temp_csv("C:/Windows/x.csv").is_err() && temp_csv(&dir.join("x.bsc").to_string_lossy()).is_err());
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
