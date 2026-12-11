//! Parallel ngspice runs in worker processes. ngspice is one global simulator per process (its session mutex
//! serialises every caller), so when [`run_ngspice`](crate::run_ngspice) is called while this process's ngspice is
//! busy with a run that has been going for 250 ms (short runs are cheaper in turn, in-process), the run goes to a worker process (`<program> <args>`, e.g. `bspice ngspice-worker`, or the desktop
//! app's own exe with `--ngspice-worker`) that runs the same deck in its own copy of the same DLL and sends back the
//! vectors bit for bit (raw little-endian f64). A caller that finds ngspice idle runs in-process as before, so a
//! serial program (one Simulate) never starts a worker. At most [`set_parallel`] runs go at once (the Threads
//! setting); idle workers stay for a minute and are then closed. A worker that dies (crash, cancel) is replaced.
//!
//! Protocol, one job per line on the worker's stdin: `{"netlist": "...", "analysis": null | ".tran ...", "omp": n, "scripts": bool}`.
//! Worker stdout: `%%<status>` progress lines while it runs, then `@@<meta json>` and the raw vectors (x, then
//! each series' values and imaginary parts, `len` f64 each, little-endian).

use crate::{err, NgError, NgSeries, NgWaves};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

static PROGRAM: Mutex<Option<(PathBuf, Vec<String>)>> = Mutex::new(None);
/// ngspice runs this process may have going at once (in-process + workers); 1 = never use a worker.
static PARALLEL: AtomicUsize = AtomicUsize::new(1);
/// When the run in this process's ngspice started (None: idle). A caller that finds it busy waits; it goes to a
/// worker only once that run has been going for [`GRACE`], so a queue of short runs stays in-process.
static LOCAL: Mutex<Option<Instant>> = Mutex::new(None);
static LOCAL_FREE: Condvar = Condvar::new();
/// How long the run in this process's ngspice must have been going before a waiting caller starts a worker. A
/// worker costs about 60 ms to start (process + DLL + code models) and the verify suite's runs take 2-3 ms on
/// average, so short runs are cheaper in turn; a run still going after this is likely long (a vendor-model
/// transient takes seconds).
const GRACE: Duration = Duration::from_millis(250);
/// Runs in flight in worker processes.
static REMOTE: AtomicUsize = AtomicUsize::new(0);
/// Bumped by cancel(): a run whose worker was killed after its start reports NG_CANCELLED.
static CANCEL_EPOCH: AtomicU64 = AtomicU64::new(0);
static STATUS: Mutex<String> = Mutex::new(String::new());
/// The size of the transient a worker is running, from its `%#points vectors` lines, and the caller's budget of it
/// (limit, factor, where from), for [`crate::progress`]'s `memory` while only workers run (RV1-2: the run notice had no
/// projection for a run in a worker). The last worker to report wins when several run.
static REMOTE_POINTS: AtomicU64 = AtomicU64::new(0);
static REMOTE_VECTORS: AtomicU64 = AtomicU64::new(0);
static REMOTE_BUDGET: Mutex<Option<(f64, f64, String)>> = Mutex::new(None);

/// (points, vectors, budget) of the worker run in flight, for [`crate::progress`].
pub(crate) fn remote_memory() -> (u64, u64, Option<(f64, f64, String)>) {
    (REMOTE_POINTS.load(Ordering::Relaxed), REMOTE_VECTORS.load(Ordering::Relaxed), REMOTE_BUDGET.lock().map(|b| b.clone()).unwrap_or(None))
}
static IDLE: Mutex<Vec<(Worker, Instant)>> = Mutex::new(Vec::new());
/// Children of the runs in flight and their jobs' groups, for cancel() and cancel_group().
static BUSY: Mutex<Vec<(Arc<Mutex<Child>>, Option<u64>)>> = Mutex::new(Vec::new());
const IDLE_FOR: Duration = Duration::from_secs(60);

/// The command that starts a worker process: `program args...` must call [`worker_main`]. Without it every run
/// stays in-process (serialised).
pub fn set_worker_command(program: PathBuf, args: Vec<String>) {
    *PROGRAM.lock().unwrap_or_else(|e| e.into_inner()) = Some((program, args));
}

/// True when a worker command is set, so runs can leave this process.
pub(crate) fn has_worker() -> bool {
    PROGRAM.lock().unwrap_or_else(|e| e.into_inner()).is_some()
}

/// How many ngspice runs may go at once (the Threads setting; clamped to 1..=64). 1 = in-process only.
pub fn set_parallel(n: usize) {
    let n = n.clamp(1, 64);
    PARALLEL.store(n, Ordering::Relaxed);
    // a lower setting closes the idle workers it no longer allows (Threads 1: all of them)
    let extra: Vec<(Worker, Instant)> = {
        let mut idle = IDLE.lock().unwrap_or_else(|e| e.into_inner());
        let keep = n - 1;
        if idle.len() > keep {
            let k = idle.len() - keep;
            idle.drain(..k).collect()
        } else {
            vec![]
        }
    };
    drop(extra);
}

/// Close the workers idle for [`IDLE_FOR`] (killed and waited for outside the lock). Returns how many.
fn reap_idle() -> usize {
    let old: Vec<(Worker, Instant)> = {
        let mut idle = IDLE.lock().unwrap_or_else(|e| e.into_inner());
        let (old, keep): (Vec<_>, Vec<_>) = idle.drain(..).partition(|(_, t)| t.elapsed() >= IDLE_FOR);
        *idle = keep;
        old
    };
    old.len()
}

/// Park a worker for the next run; a background thread closes it once it has been idle for [`IDLE_FOR`] (workers
/// used to stay until the next run, so one parameter step on Auto left a worker process per core for the session).
fn park(w: Worker) {
    IDLE.lock().unwrap_or_else(|e| e.into_inner()).push((w, Instant::now()));
    static REAPER: std::sync::Once = std::sync::Once::new();
    REAPER.call_once(|| {
        let _ = std::thread::Builder::new().name("ngspice-worker-reaper".into()).spawn(|| loop {
            std::thread::sleep(Duration::from_secs(10));
            reap_idle();
        });
    });
}

/// ngspice runs in flight in worker processes.
pub fn remote_runs() -> usize {
    REMOTE.load(Ordering::SeqCst)
}

pub(crate) fn remote_status() -> String {
    STATUS.lock().map(|s| s.clone()).unwrap_or_default()
}

/// Kill the workers of the runs in flight (their runs return NG_CANCELLED). True when there was one.
pub(crate) fn cancel_remote() -> bool {
    let busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    if busy.is_empty() {
        return false;
    }
    CANCEL_EPOCH.fetch_add(1, Ordering::SeqCst);
    for (c, _) in busy.iter() {
        let _ = c.lock().unwrap_or_else(|e| e.into_inner()).kill();
    }
    true
}

/// Kill the workers of `group`'s runs (their runs see `job_cancelled` and return NG_CANCELLED); the others go on.
pub(crate) fn cancel_group(group: u64) -> bool {
    let busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let mut any = false;
    for (c, _) in busy.iter().filter(|(_, g)| *g == Some(group)) {
        let _ = c.lock().unwrap_or_else(|e| e.into_inner()).kill();
        any = true;
    }
    any
}

struct Worker {
    child: Arc<Mutex<Child>>,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Drop for Worker {
    fn drop(&mut self) {
        // closing stdin ends the worker's loop; kill in case it is stuck
        let mut c = self.child.lock().unwrap_or_else(|e| e.into_inner());
        let _ = c.kill();
        let _ = c.wait();
    }
}

fn spawn() -> Option<Worker> {
    let (program, args) = PROGRAM.lock().ok()?.clone()?;
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().ok()?;
    let stdin = child.stdin.take()?;
    let stdout = BufReader::new(child.stdout.take()?);
    Some(Worker { child: Arc::new(Mutex::new(child)), stdin, stdout })
}

/// Worker processes may be used (a worker command is set and the Threads setting is above 1).
pub(crate) fn enabled() -> bool {
    PARALLEL.load(Ordering::Relaxed) > 1 && PROGRAM.lock().map(|p| p.is_some()).unwrap_or(false)
}

/// Claim this process's ngspice for one run. `patient`: wait as long as it takes; otherwise give up (false) once
/// the run in it has been going for [`GRACE`] (a worker is then worth starting), or when this thread's job is
/// cancelled while it waits. True = run in-process now (release with [`release_local`]).
pub(crate) fn claim_local(patient: bool) -> bool {
    let mut cur = LOCAL.lock().unwrap_or_else(|e| e.into_inner());
    while let Some(since) = *cur {
        let age = since.elapsed();
        if (!patient && age >= GRACE) || crate::job_cancelled() {
            return false;
        }
        let slice = if patient { Duration::from_secs(1) } else { GRACE - age };
        cur = LOCAL_FREE.wait_timeout(cur, slice).unwrap_or_else(|e| e.into_inner()).0;
    }
    *cur = Some(Instant::now());
    true
}

pub(crate) fn release_local() {
    *LOCAL.lock().unwrap_or_else(|e| e.into_inner()) = None;
    LOCAL_FREE.notify_one();
}

/// A parked worker that is still alive (one killed from outside, or crashed while idle, is dropped here: its next job
/// failed with "cannot send the job", although a new worker would have run it).
fn take_idle() -> Option<Worker> {
    loop {
        let (w, _) = IDLE.lock().unwrap_or_else(|e| e.into_inner()).pop()?;
        let alive = matches!(w.child.lock().unwrap_or_else(|e| e.into_inner()).try_wait(), Ok(None));
        if alive {
            return Some(w);
        }
    }
}

/// How a worker that stopped ended, for the message: a crash inside a model or code model has an exit code that says so.
fn exit_note(w: &Worker) -> String {
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_millis(500) {
        match w.child.lock().unwrap_or_else(|e| e.into_inner()).try_wait() {
            Ok(Some(st)) => {
                return match st.code() {
                    Some(c) if (c as u32) >= 0xC000_0000 => format!(", exit code {:#X}: it crashed inside ngspice or a model", c as u32),
                    Some(c) => format!(", exit code {c}"),
                    None => format!(", {st}"),
                };
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => break,
        }
    }
    String::new()
}

/// Run in a worker when this process's ngspice is busy and a slot is free; `None` = run in-process.
pub(crate) fn try_remote(netlist: &str, analysis: Option<&str>) -> Option<Result<NgWaves, NgError>> {
    let par = PARALLEL.load(Ordering::Relaxed);
    if !enabled() {
        return None;
    }
    // one slot is the in-process ngspice
    let mut cur = REMOTE.load(Ordering::SeqCst);
    loop {
        if cur + 1 >= par {
            return None;
        }
        match REMOTE.compare_exchange(cur, cur + 1, Ordering::SeqCst, Ordering::SeqCst) {
            Ok(_) => break,
            Err(now) => cur = now,
        }
    }
    run_remote(netlist, analysis)
}

/// Run in a worker whatever the Threads setting says: this process's ngspice can no longer run anything. `None` = no
/// worker can be started.
pub(crate) fn try_remote_forced(netlist: &str, analysis: Option<&str>) -> Option<Result<NgWaves, NgError>> {
    REMOTE.fetch_add(1, Ordering::SeqCst);
    run_remote(netlist, analysis)
}

static FRESH_RUNS: AtomicUsize = AtomicUsize::new(0);

/// Runs sent to a fresh worker so far ([`crate::in_fresh_workers`]), for tests and diagnostics.
pub fn fresh_runs() -> usize {
    FRESH_RUNS.load(Ordering::SeqCst)
}

/// Run in a new worker process of its own, closed once it answers (never an idle worker, never parked): a clean ngspice
/// that nothing an earlier deck did can have changed, whatever the Threads setting says. `None` = no worker can be
/// started.
pub(crate) fn run_fresh(netlist: &str, analysis: Option<&str>) -> Option<Result<NgWaves, NgError>> {
    if !has_worker() {
        return None;
    }
    FRESH_RUNS.fetch_add(1, Ordering::SeqCst);
    REMOTE.fetch_add(1, Ordering::SeqCst);
    run_in_worker(netlist, analysis, true)
}

/// The run itself; the caller has taken its slot in [`REMOTE`].
fn run_remote(netlist: &str, analysis: Option<&str>) -> Option<Result<NgWaves, NgError>> {
    run_in_worker(netlist, analysis, false)
}

/// [`run_remote`]; `fresh`: in a newly started worker that is closed after the run.
fn run_in_worker(netlist: &str, analysis: Option<&str>, fresh: bool) -> Option<Result<NgWaves, NgError>> {
    struct Slot;
    impl Drop for Slot {
        fn drop(&mut self) {
            REMOTE.fetch_sub(1, Ordering::SeqCst);
        }
    }
    let _slot = Slot;
    reap_idle();
    let w = if fresh { None } else { take_idle() };
    let mut w = match w.or_else(spawn) {
        Some(w) => w,
        None => return None,
    };
    let epoch = CANCEL_EPOCH.load(Ordering::SeqCst);
    BUSY.lock().unwrap_or_else(|e| e.into_inner()).push((w.child.clone(), crate::job_group()));
    // a cancel that came before the line above found no worker to kill
    let r = if crate::job_cancelled() { Err("cancelled".to_string()) } else { run_in(&mut w, netlist, analysis) };
    BUSY.lock().unwrap_or_else(|e| e.into_inner()).retain(|(c, _)| !Arc::ptr_eq(c, &w.child));
    match r {
        Ok((res, last)) => {
            // (a worker whose ngspice cannot take another deck says so and ends: it is not parked)
            if !fresh && !last {
                park(w);
            }
            Some(res)
        }
        Err(why) => {
            let note = exit_note(&w);
            drop(w);
            if CANCEL_EPOCH.load(Ordering::SeqCst) != epoch || crate::job_cancelled() {
                return Some(Err(crate::cancelled_err()));
            }
            Some(Err(err("NG_RUN", format!("The ngspice worker process stopped: {why}{note}."), "Run it again. With Threads set to 1 it runs inside the app instead (a crash in a model would then close the app: save first).")))
        }
    }
}

/// One job on a worker: Ok(the run's result, whether the worker ends after it) or Err(why the worker failed).
fn run_in(w: &mut Worker, netlist: &str, analysis: Option<&str>) -> Result<(Result<NgWaves, NgError>, bool), String> {
    // the cores are shared by the runs going at once: each worker's OpenMP threads get its share (oversubscribed
    // OpenMP threads spin and slow every run down)
    let share = (PARALLEL.load(Ordering::Relaxed) / (REMOTE.load(Ordering::SeqCst) + 1)).clamp(1, crate::omp_threads().max(1));
    // the caller's memory budget and point cap are thread-local here: the job carries them, or a run in a worker had no
    // limit (RV1: every run after a deck that called ngspice's exit handler goes to a worker since FX4)
    let budget = crate::budget::current().map(|b| json!({ "limit": b.limit, "factor": b.factor, "from": b.from, "advice": b.advice }));
    let job = json!({ "netlist": netlist, "analysis": analysis, "omp": share, "scripts": crate::DECK_SCRIPTS.load(Ordering::SeqCst), "budget": budget, "max_points": crate::budget::max_points() });
    REMOTE_POINTS.store(0, Ordering::Relaxed);
    REMOTE_VECTORS.store(0, Ordering::Relaxed);
    if let Ok(mut b) = REMOTE_BUDGET.lock() {
        *b = crate::budget::current().map(|b| (b.limit, b.factor, b.from));
    }
    writeln!(w.stdin, "{job}").and_then(|_| w.stdin.flush()).map_err(|e| format!("cannot send the job ({e})"))?;
    let mut line = String::new();
    loop {
        line.clear();
        if w.stdout.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("it exited".into());
        }
        let l = line.trim_end_matches(['\r', '\n']);
        if let Some(s) = l.strip_prefix("%%") {
            if let Ok(mut st) = STATUS.lock() {
                *st = s.to_string();
            }
        } else if let Some(c) = l.strip_prefix("%#") {
            let mut it = c.split(' ').map(|x| x.parse::<u64>().ok());
            if let (Some(Some(p)), Some(Some(v))) = (it.next(), it.next()) {
                REMOTE_POINTS.store(p, Ordering::Relaxed);
                REMOTE_VECTORS.store(v, Ordering::Relaxed);
            }
        } else if let Some(m) = l.strip_prefix("@@") {
            let meta: Value = serde_json::from_str(m).map_err(|e| format!("bad reply ({e})"))?;
            return decode(&meta, &mut w.stdout).map(|r| (r, meta["last"] == json!(true)));
        }
    }
}

/// `n` little-endian f64 straight into the vector (no byte buffer of the same size beside it: a long run's vector is
/// 40 MB and more).
fn read_f64s(r: &mut impl Read, n: usize) -> Result<Vec<f64>, String> {
    let mut v = vec![0f64; n];
    // SAFETY: the f64 buffer is n * 8 initialised bytes, and every bit pattern is a valid f64
    let bytes = unsafe { std::slice::from_raw_parts_mut(v.as_mut_ptr() as *mut u8, n * 8) };
    r.read_exact(bytes).map_err(|e| format!("short reply ({e})"))?;
    if cfg!(target_endian = "big") {
        for x in &mut v {
            *x = f64::from_bits(u64::from_le(x.to_bits()));
        }
    }
    Ok(v)
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

fn code_of(s: &str) -> &'static str {
    // NG_MEMORY and NG_POINTS: the budget and the point cap a job carries ([`run_in`])
    const CODES: [&str; 15] = ["NG_CANCELLED", "NG_COMMAND", "NG_DLL_LOAD", "NG_DLL_MISSING", "NG_INIT", "NG_MEMORY", "NG_NETLIST", "NG_NO_VECTOR", "NG_OP_STALLED", "NG_POINTS", "NG_RUN", "NG_STALLED", "NG_SYMBOL", "NG_TIMEOUT", "NG_WORKER"];
    CODES.iter().find(|c| **c == s).copied().unwrap_or("NG_RUN")
}

fn decode(meta: &Value, r: &mut impl Read) -> Result<Result<NgWaves, NgError>, String> {
    let s = |k: &str| meta[k].as_str().unwrap_or("").to_string();
    if meta["ok"] != json!(true) {
        return Ok(Err(NgError { code: code_of(&s("code")), message: s("message"), fix: s("fix"), log: strs(&meta["log"]) }));
    }
    let mut w = NgWaves { analysis: s("analysis"), plot: s("plot"), x_name: s("x_name"), warnings: strs(&meta["warnings"]), ..Default::default() };
    w.x = read_f64s(r, meta["x_len"].as_u64().unwrap_or(0) as usize)?;
    for se in meta["series"].as_array().cloned().unwrap_or_default() {
        let n = se["len"].as_u64().unwrap_or(0) as usize;
        let values = read_f64s(r, n)?;
        let imag = if se["imag"] == json!(true) { Some(read_f64s(r, n)?) } else { None };
        let g = |k: &str| se[k].as_str().unwrap_or("").to_string();
        w.series.push(NgSeries { name: g("name"), raw: g("raw"), unit: g("unit"), values, imag });
    }
    Ok(Ok(w))
}

/// `v` as little-endian bytes, 64 kB at a time.
fn put_f64s(out: &mut impl Write, v: &[f64]) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(8 << 13);
    for chunk in v.chunks(1 << 13) {
        buf.clear();
        for x in chunk {
            buf.extend_from_slice(&x.to_le_bytes());
        }
        out.write_all(&buf)?;
    }
    Ok(())
}

/// The meta line of a run's result as the worker sends it (the raw vectors follow it, [`write_vectors`]).
fn meta_of(r: &Result<NgWaves, NgError>) -> Value {
    match r {
        Err(e) => json!({ "ok": false, "code": e.code, "message": e.message, "fix": e.fix, "log": e.log }),
        Ok(w) => {
            let series: Vec<Value> = w.series.iter().map(|s| json!({ "name": s.name, "raw": s.raw, "unit": s.unit, "len": s.values.len(), "imag": s.imag.is_some() })).collect();
            json!({ "ok": true, "analysis": w.analysis, "plot": w.plot, "x_name": w.x_name, "warnings": w.warnings, "x_len": w.x.len(), "series": series })
        }
    }
}

/// The raw vectors of a result in the order [`decode`] reads them, written a vector at a time: the worker no longer
/// builds the whole reply in memory beside the result (a third copy of a long run: the mains flyback's 5.16 million
/// points held about 10 GB in the worker and ended it).
fn write_vectors(out: &mut impl Write, r: &Result<NgWaves, NgError>) -> std::io::Result<()> {
    if let Ok(w) = r {
        put_f64s(out, &w.x)?;
        for s in &w.series {
            put_f64s(out, &s.values)?;
            if let Some(im) = &s.imag {
                put_f64s(out, im)?;
            }
        }
    }
    Ok(())
}

/// A run's result as the worker sends it: the meta line and the raw vectors.
#[cfg(test)]
fn encode(r: &Result<NgWaves, NgError>) -> (Value, Vec<u8>) {
    let mut bin = vec![];
    write_vectors(&mut bin, r).expect("writes into memory");
    (meta_of(r), bin)
}

/// Entry point of a worker process (`bspice ngspice-worker`, `betterspice --ngspice-worker`): jobs on stdin,
/// results on stdout, until stdin closes. Returns the process exit code.
pub fn worker_main() -> i32 {
    crate::IN_WORKER.store(true, Ordering::SeqCst);
    // stdin is read on its own thread: when it closes the app is gone (closed, crashed, killed), and a run in progress
    // has nobody left to answer. It used to go on to its end, at full load, long after the app was closed.
    let (tx, jobs) = std::sync::mpsc::channel::<String>();
    let _ = std::thread::Builder::new().name("ngspice-worker-stdin".into()).spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if tx.send(line).is_err() {
                break;
            }
        }
        std::process::exit(0);
    });
    let done = Arc::new(AtomicBool::new(false));
    for line in jobs {
        if line.trim().is_empty() {
            continue;
        }
        let job: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(n) = job["omp"].as_u64().filter(|&n| n > 0) {
            crate::set_omp_threads(n as usize);
        }
        crate::allow_deck_scripts(job["scripts"] == json!(true));
        // progress lines while it runs
        done.store(false, Ordering::SeqCst);
        let d2 = done.clone();
        let ticker = std::thread::spawn(move || {
            let mut last = String::new();
            let mut last_n = (0, 0);
            while !d2.load(Ordering::SeqCst) {
                let p = crate::progress();
                if p.busy && p.status != last && !p.status.contains('\n') {
                    last = p.status.clone();
                    let mut o = std::io::stdout().lock();
                    let _ = writeln!(o, "%%{last}");
                    let _ = o.flush();
                }
                // the transient's size so far (points, vectors with the scale), for the caller's run notice (RV1-2)
                if let Some(m) = p.memory.as_ref().map(|m| (m.points, m.signals + 1)).filter(|n| *n != last_n) {
                    last_n = m;
                    let mut o = std::io::stdout().lock();
                    let _ = writeln!(o, "%#{} {}", m.0, m.1);
                    let _ = o.flush();
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        });
        // the caller's memory budget and point cap ([`run_in`]), for this job only
        let budget = job["budget"]["limit"].as_f64().map(|limit| crate::budget::Budget {
            limit,
            factor: job["budget"]["factor"].as_f64().unwrap_or(1.0),
            from: job["budget"]["from"].as_str().unwrap_or("").to_string(),
            advice: job["budget"]["advice"].as_str().unwrap_or("").to_string(),
        });
        let cap = job["max_points"].as_u64();
        let run = || crate::run_local(job["netlist"].as_str().unwrap_or(""), job["analysis"].as_str());
        let capped = || match cap {
            Some(n) => crate::budget::with_max_points(n, run),
            None => run(),
        };
        let r = match budget {
            Some(b) => crate::budget::with(b, capped),
            None => capped(),
        };
        done.store(true, Ordering::SeqCst);
        let _ = ticker.join();
        // its ngspice cannot run anything more (STUCK), or this deck called ngspice's exit handler (SUSPECT: another
        // deck loaded into it can crash the process): the worker ends after this answer, which says so
        let last = crate::STUCK.load(Ordering::SeqCst) || crate::SUSPECT.load(Ordering::SeqCst);
        let mut meta = meta_of(&r);
        if last {
            meta["last"] = json!(true);
        }
        let mut o = std::io::BufWriter::with_capacity(1 << 20, std::io::stdout().lock());
        if writeln!(o, "@@{meta}").and_then(|_| write_vectors(&mut o, &r)).and_then(|_| o.flush()).is_err() {
            return 1;
        }
        drop(o);
        drop(r);
        // the next job goes to a new worker
        if last {
            return 0;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The tests below share the idle list.
    static IDLE_TESTS: Mutex<()> = Mutex::new(());

    #[test]
    fn dead_idle_workers_are_skipped_and_exit_codes_are_named() {
        let _one = IDLE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dead = dummy();
        dead.child.lock().unwrap().kill().unwrap();
        let note = exit_note(&dead);
        assert!(note.contains("exit code") || note.contains("signal"), "{note:?}");
        let alive = dummy();
        let pid = alive.child.lock().unwrap().id();
        IDLE.lock().unwrap().clear();
        IDLE.lock().unwrap().push((alive, Instant::now()));
        IDLE.lock().unwrap().push((dead, Instant::now()));
        let got = take_idle().expect("the live one");
        assert_eq!(got.child.lock().unwrap().id(), pid);
        assert!(take_idle().is_none());
        // a running worker: no note after the short wait
        assert_eq!(exit_note(&got), "");
    }

    /// A stand-in worker process (reads stdin until it closes).
    fn dummy() -> Worker {
        #[cfg(windows)]
        let mut cmd = Command::new("cmd");
        #[cfg(windows)]
        cmd.args(["/c", "more"]);
        #[cfg(not(windows))]
        let mut cmd = Command::new("cat");
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().expect("dummy worker");
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Worker { child: Arc::new(Mutex::new(child)), stdin, stdout }
    }

    #[test]
    fn idle_workers_are_closed() {
        let _one = IDLE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        // expired ones go on the next reap; a lower Threads setting closes the extra ones (1: all)
        let old = Instant::now().checked_sub(IDLE_FOR + Duration::from_secs(1)).unwrap_or_else(Instant::now);
        IDLE.lock().unwrap().push((dummy(), old));
        IDLE.lock().unwrap().push((dummy(), Instant::now()));
        IDLE.lock().unwrap().push((dummy(), Instant::now()));
        if old.elapsed() >= IDLE_FOR {
            assert_eq!(reap_idle(), 1);
        }
        let par = PARALLEL.load(Ordering::Relaxed);
        set_parallel(2);
        assert!(IDLE.lock().unwrap().len() <= 1);
        set_parallel(1);
        assert!(IDLE.lock().unwrap().is_empty());
        PARALLEL.store(par, Ordering::Relaxed);
    }

    #[test]
    fn results_cross_the_pipe_bit_for_bit() {
        let w = NgWaves {
            analysis: "ac".into(),
            plot: "ac1".into(),
            x_name: "frequency".into(),
            x: vec![1.0, 10.0, 1e300],
            series: vec![
                NgSeries { name: "V(OUT)".into(), raw: "out".into(), unit: "V".into(), values: vec![f64::NAN, f64::INFINITY, -0.0], imag: Some(vec![1e-320, f64::NEG_INFINITY, 0.1 + 0.2]) },
                NgSeries { name: "I(V1)".into(), raw: "v1#branch".into(), unit: "A".into(), values: vec![1.0, 2.0, 3.0], imag: None },
            ],
            warnings: vec!["warning: x".into()],
            ..Default::default()
        };
        let (meta, bin) = encode(&Ok(w.clone()));
        let back = decode(&serde_json::from_str(&meta.to_string()).unwrap(), &mut bin.as_slice()).unwrap().unwrap();
        let bits = |v: &[f64]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&back.x), bits(&w.x));
        for (a, b) in back.series.iter().zip(&w.series) {
            assert_eq!((&a.name, &a.raw, &a.unit), (&b.name, &b.raw, &b.unit));
            assert_eq!(bits(&a.values), bits(&b.values));
            assert_eq!(a.imag.as_deref().map(bits), b.imag.as_deref().map(bits));
        }
        assert_eq!((back.analysis, back.plot, back.x_name, back.warnings), (w.analysis, w.plot, w.x_name, w.warnings));
        let e = NgError { code: "NG_NETLIST", message: "bad".into(), fix: "fix it".into(), log: vec!["l1".into()] };
        let (meta, bin) = encode(&Err(e));
        let back = decode(&meta, &mut bin.as_slice()).unwrap().unwrap_err();
        assert_eq!((back.code, back.message.as_str(), back.fix.as_str(), back.log.len()), ("NG_NETLIST", "bad", "fix it", 1));
    }
}
