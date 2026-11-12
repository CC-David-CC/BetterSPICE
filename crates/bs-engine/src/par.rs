//! Parallel device evaluation inside one Newton iteration, with the same bits as the serial load.
//!
//! The serial load adds every device's stamps into the matrix and the right-hand side in device order:
//! `vals[h] = ((0 + a1) + a2) + ...`. Floating-point addition is not associative, so a parallel load must reproduce that
//! exact sequence of additions for every entry. Here the devices are cut into contiguous chunks (device order). The
//! first chunk loads on the calling thread straight into the matrix, as today. Every other chunk loads on a worker into
//! a log of single additions: `cx.m[h] += g` appends `(h, g)` (the slot starts at -0.0, and -0.0 + g is g exactly, for
//! g = ±0 too; `-=` logs -g, and v + (-g) is v - g exactly). The logs are then added into the matrix chunk by chunk in
//! device order, so every entry sees the serial sequence of additions: identical bits at any thread count.
//!
//! Integration states belong to one device each and are allocated in device order, so a chunk owns one contiguous
//! range: a worker gets a copy of its range and the calling thread copies the new values back. The convergence
//! tolerances of `crate::num::conv_tol` (read by some models in `load`) are passed to the worker.
//!
//! Workers are persistent threads of the engine that spin between iterations (a hand-off costs about 0.1-0.5 us,
//! a thread spawn about 100 us) and park after a while without work. The parallel load is used only for circuits whose
//! load is measured to cost enough per iteration (`GATE_NS`); everything else, wasm32, and engines inside a batch of
//! runs on `threads::map` keep the serial load. A device that panics on a worker panics the calling thread.

use crate::device::Device;
use crate::engine::{Mode, States};
use std::ops::{Index, IndexMut};
use std::sync::atomic::{AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// The matrix values or the right-hand side as a device's `load` sees them: `cx.m[h] += g`.
pub struct Stamps<'a> {
    base: &'a mut [f64],
    log: Option<&'a mut Vec<(u32, f64)>>,
}

impl<'a> Stamps<'a> {
    /// Add straight into `base` (the serial load).
    #[inline]
    pub fn direct(base: &'a mut [f64]) -> Stamps<'a> {
        Stamps { base, log: None }
    }
    /// Log every addition (a worker's chunk). Reading a value is not possible in this mode (no device does).
    #[inline]
    pub fn logged(log: &'a mut Vec<(u32, f64)>) -> Stamps<'a> {
        Stamps { base: Default::default(), log: Some(log) }
    }
}

impl Index<usize> for Stamps<'_> {
    type Output = f64;
    #[inline]
    fn index(&self, h: usize) -> &f64 {
        &self.base[h]
    }
}

impl IndexMut<usize> for Stamps<'_> {
    /// One compare per stamp, as a plain slice's bounds check: a worker's `base` is empty, so its stamps (and only
    /// those, or an index out of range, which panics as a slice would) take the out-of-line path.
    #[inline]
    fn index_mut(&mut self, h: usize) -> &mut f64 {
        if h < self.base.len() {
            return &mut self.base[h];
        }
        self.log_slot(h)
    }
}

impl Stamps<'_> {
    #[cold]
    #[inline(never)]
    fn log_slot(&mut self, h: usize) -> &mut f64 {
        match &mut self.log {
            Some(l) => {
                l.push((h as u32, -0.0));
                &mut l.last_mut().expect("just pushed").1
            }
            None => &mut self.base[h],
        }
    }
}

/// The integration states a `load` writes (`q[0]`, `c[0]`) and reads (`q[1]`, `q[2]`, `c[1]`), for the state indices
/// `off..off + len` (the whole `States` in the serial load).
pub struct StView<'a> {
    pub(crate) q0: &'a mut [f64],
    pub(crate) c0: &'a mut [f64],
    pub(crate) q1: &'a [f64],
    pub(crate) q2: &'a [f64],
    pub(crate) c1: &'a [f64],
    pub(crate) off: usize,
}

impl<'a> StView<'a> {
    /// Every state.
    pub fn of(st: &'a mut States) -> StView<'a> {
        let [q0, q1, q2, _] = &mut st.q;
        let [c0, c1] = &mut st.c;
        StView { q0: &mut q0[..], c0: &mut c0[..], q1: &q1[..], q2: &q2[..], c1: &c1[..], off: 0 }
    }
    /// Charge / flux of state `i` at the last accepted time point.
    #[inline]
    pub fn q_prev(&self, i: usize) -> f64 {
        self.q1[i - self.off]
    }
}

/// Everything a chunk's `load` needs besides the devices and the states.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LoadArgs {
    pub mode: Mode,
    pub t: f64,
    pub h: f64,
    pub ag0: f64,
    pub trap: bool,
    pub gear: [f64; 2],
    pub srcfact: f64,
    pub gmin: f64,
    pub init: bool,
    pub pred: bool,
    pub max_step: f64,
    pub uic: bool,
}

impl LoadArgs {
    pub(crate) fn ctx<'a>(&self, x: &'a [f64], m: Stamps<'a>, rhs: Stamps<'a>, st: StView<'a>) -> crate::engine::LoadCtx<'a> {
        crate::engine::LoadCtx {
            x,
            m,
            rhs,
            st,
            mode: self.mode,
            t: self.t,
            h: self.h,
            ag0: self.ag0,
            trap: self.trap,
            gear: self.gear,
            srcfact: self.srcfact,
            gmin: self.gmin,
            noncon: false,
            init: self.init,
            pred: self.pred,
            max_step: self.max_step,
            uic: self.uic,
        }
    }
}

/// One worker chunk: its devices (moved in for the load, moved back after), copies of the guess and of its states,
/// and the logs it fills.
struct Job {
    devs: Vec<Box<dyn Device>>,
    x: Vec<f64>,
    q0: Vec<f64>,
    c0: Vec<f64>,
    q1: Vec<f64>,
    q2: Vec<f64>,
    c1: Vec<f64>,
    off: usize,
    args: Option<LoadArgs>,
    tol: (f64, f64),
    mlog: Vec<(u32, f64)>,
    rlog: Vec<(u32, f64)>,
    noncon: bool,
    /// Time the devices took (ns), for balancing the chunks.
    ns: u64,
}

impl Job {
    fn new() -> Job {
        Job { devs: vec![], x: vec![], q0: vec![], c0: vec![], q1: vec![], q2: vec![], c1: vec![], off: 0, args: None, tol: (0.0, 0.0), mlog: vec![], rlog: vec![], noncon: false, ns: 0 }
    }
    fn run(&mut self) {
        crate::num::set_conv_tol(self.tol.0, self.tol.1);
        self.mlog.clear();
        self.rlog.clear();
        let Some(a) = self.args else { return };
        let t0 = std::time::Instant::now();
        let st = StView { q0: &mut self.q0, c0: &mut self.c0, q1: &self.q1, q2: &self.q2, c1: &self.c1, off: self.off };
        let mut cx = a.ctx(&self.x, Stamps::logged(&mut self.mlog), Stamps::logged(&mut self.rlog), st);
        for d in self.devs.iter_mut() {
            d.load(&mut cx);
        }
        self.noncon = cx.noncon;
        self.ns = t0.elapsed().as_nanos() as u64;
    }
}

const IDLE: u32 = 0;
const GO: u32 = 1;
const DONE: u32 = 2;
const QUIT: u32 = 3;
const PANICKED: u32 = 4;

struct Slot {
    job: Mutex<Option<Box<Job>>>,
    state: AtomicU32,
    panic: Mutex<Option<Box<dyn std::any::Any + Send>>>,
}

struct Worker {
    slot: Arc<Slot>,
    th: Option<std::thread::JoinHandle<()>>,
}

/// Spin this long after the last job before parking (an iteration of a big board comes every 10-500 us).
const SPIN_NS: u128 = 2_000_000;

fn worker_loop(slot: Arc<Slot>) {
    let mut last = std::time::Instant::now();
    let mut spins = 0u32;
    loop {
        match slot.state.load(Ordering::Acquire) {
            GO => {
                let mut g = slot.job.lock().unwrap_or_else(|e| e.into_inner());
                let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    if let Some(j) = g.as_mut() {
                        j.run();
                    }
                }));
                drop(g);
                match r {
                    Ok(()) => slot.state.store(DONE, Ordering::Release),
                    Err(p) => {
                        *slot.panic.lock().unwrap_or_else(|e| e.into_inner()) = Some(p);
                        slot.state.store(PANICKED, Ordering::Release);
                    }
                }
                last = std::time::Instant::now();
                spins = 0;
            }
            QUIT => return,
            _ => {
                spins = spins.wrapping_add(1);
                if spins % 1024 == 0 && last.elapsed().as_nanos() > SPIN_NS {
                    std::thread::park_timeout(std::time::Duration::from_millis(20));
                } else {
                    std::hint::spin_loop();
                }
            }
        }
    }
}

/// Load cost per iteration (ns, measured) from which the parallel load is used.
static GATE_NS: AtomicU64 = AtomicU64::new(9_000);
/// Most chunks (calling thread included) unless the thread setting asks for fewer.
static MAX_CHUNKS: AtomicUsize = AtomicUsize::new(4);
/// Fewest devices per chunk.
static MIN_DEVS_PER_CHUNK: AtomicUsize = AtomicUsize::new(16);

/// Tune the gate (tests and measurements): `gate_ns` = measured load cost per iteration from which the parallel load
/// is used (0 = always, also for a few devices), `max_chunks` = most threads one run uses (calling thread included),
/// `min_devs` = fewest devices per chunk. The thread setting (`threads::get`) still caps the chunks. Changes speed
/// only, never results.
pub fn configure(gate_ns: u64, max_chunks: usize, min_devs: usize) {
    GATE_NS.store(gate_ns, Ordering::Relaxed);
    MAX_CHUNKS.store(max_chunks.max(1), Ordering::Relaxed);
    MIN_DEVS_PER_CHUNK.store(min_devs.max(1), Ordering::Relaxed);
}

/// `BSPICE_LOAD_THREADS=n` (tests, measurements): every engine of this process with at least n devices loads on n
/// threads from its first iteration, whatever its size and the thread setting.
fn forced() -> Option<usize> {
    static F: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
    *F.get_or_init(|| std::env::var("BSPICE_LOAD_THREADS").ok().and_then(|v| v.trim().parse::<usize>().ok()).filter(|&n| n >= 1))
}

static PAR_LOADS: AtomicU64 = AtomicU64::new(0);

/// Parallel loads run in this process so far (tests and measurements).
pub fn parallel_loads() -> u64 {
    PAR_LOADS.load(Ordering::Relaxed)
}

/// Loads to time before deciding.
const PROBE_LOADS: u32 = 8;

/// The engine's parallel-load state.
#[derive(Default)]
pub(crate) enum Par {
    /// Not decided yet: the first loads are timed per device.
    #[default]
    Undecided,
    Probing { loads: u32, cost: Vec<u64> },
    Off,
    On(ParLoad),
}

impl Par {
    /// Whether the next load should be timed (and the caller should call `probe` with the per-device times).
    pub(crate) fn wants_probe(&mut self, ndev: usize, nstates_owner_ok: bool) -> bool {
        if let Par::Undecided = self {
            let chunks = chunk_budget(ndev);
            *self = if chunks < 2 || !nstates_owner_ok || cfg!(target_arch = "wasm32") || crate::threads::in_batch() {
                Par::Off
            } else {
                Par::Probing { loads: 0, cost: vec![0; ndev] }
            };
        }
        matches!(self, Par::Probing { .. })
    }

    /// Per-device time of one load (ns): after `PROBE_LOADS` loads, decide.
    pub(crate) fn probe(&mut self, times: &[u64], owner: &[usize]) {
        let Par::Probing { loads, cost } = self else { return };
        for (c, t) in cost.iter_mut().zip(times) {
            *c += t;
        }
        *loads += 1;
        if *loads < PROBE_LOADS {
            return;
        }
        let per_load: u64 = cost.iter().sum::<u64>() / *loads as u64;
        if per_load < GATE_NS.load(Ordering::Relaxed) && forced().is_none() {
            *self = Par::Off;
            return;
        }
        let cost = std::mem::take(cost);
        *self = match ParLoad::new(&cost, owner) {
            Some(p) => Par::On(p),
            None => Par::Off,
        };
    }
}

fn chunk_budget(ndev: usize) -> usize {
    if let Some(n) = forced() {
        return n.min(ndev).max(1);
    }
    let t = crate::threads::get().min(MAX_CHUNKS.load(Ordering::Relaxed));
    t.min(ndev / MIN_DEVS_PER_CHUNK.load(Ordering::Relaxed)).max(1)
}

/// Cut devices of estimated cost `cost` into `chunks` contiguous chunks of about equal cost: the device index where
/// each chunk starts, then `cost.len()`.
fn cut(cost: &[f64], chunks: usize) -> Vec<usize> {
    let total: f64 = cost.iter().sum::<f64>().max(1e-9);
    let mut at = vec![0];
    let mut acc = 0.0;
    for (i, &c) in cost.iter().enumerate() {
        let k = at.len() as f64;
        // a new chunk starts when the running cost passes k / chunks of the total
        if acc * chunks as f64 >= k * total && i > *at.last().unwrap() && at.len() < chunks {
            at.push(i);
        }
        acc += c;
    }
    at.push(cost.len());
    at
}

/// Loads between two re-balancings of the chunk bounds.
const REBALANCE: u32 = 64;

/// A running parallel load: the chunk bounds and one worker per chunk after the first.
pub(crate) struct ParLoad {
    /// Device index where chunk k starts (k = 0..chunks), then the device count.
    dev_at: Vec<usize>,
    /// State index where chunk k starts, then the state count.
    st_at: Vec<usize>,
    workers: Vec<Worker>,
    jobs: Vec<Option<Box<Job>>>,
    /// Estimated cost per device (ns per load), refined from the measured time of each chunk.
    cost: Vec<f64>,
    /// Measured time per chunk (ns) since the last re-balancing.
    took: Vec<u64>,
    loads: u32,
}

impl ParLoad {
    /// Cut `cost.len()` devices into chunks of about equal measured cost, in device order.
    fn new(cost: &[u64], owner: &[usize]) -> Option<ParLoad> {
        let ndev = cost.len();
        let chunks = chunk_budget(ndev);
        if chunks < 2 {
            return None;
        }
        // + 1 ns: devices too quick for the clock still count
        let cost: Vec<f64> = cost.iter().map(|&c| c as f64 + 1.0).collect();
        let dev_at = cut(&cost, chunks);
        let n = dev_at.len() - 1;
        if n < 2 {
            return None;
        }
        let st_at = dev_at.iter().map(|&d| owner.partition_point(|&o| o < d)).collect();
        let jobs = (1..n).map(|_| Some(Box::new(Job::new()))).collect();
        let mut p = ParLoad { dev_at, st_at, workers: Vec::with_capacity(n - 1), jobs, cost, took: vec![0; n], loads: 0 };
        for k in 1..n {
            let slot = Arc::new(Slot { job: Mutex::new(None), state: AtomicU32::new(IDLE), panic: Mutex::new(None) });
            let s2 = slot.clone();
            // no thread for a worker: no parallel load (dropping `p` stops the workers already started)
            let th = std::thread::Builder::new().name(format!("bs-load-{k}")).spawn(move || worker_loop(s2)).ok()?;
            p.workers.push(Worker { slot, th: Some(th) });
        }
        Some(p)
    }

    /// Chunks (threads) this load uses.
    pub(crate) fn chunks(&self) -> usize {
        self.dev_at.len() - 1
    }

    /// Move the chunk bounds so every thread takes about as long (changes the speed only: any bounds give the same
    /// bits).
    fn rebalance(&mut self, owner: &[usize]) {
        let n = self.chunks();
        for k in 0..n {
            let (a, b) = (self.dev_at[k], self.dev_at[k + 1]);
            let est: f64 = self.cost[a..b].iter().sum();
            if est > 0.0 && self.took[k] > 0 {
                let f = self.took[k] as f64 / REBALANCE as f64 / est;
                // half way to the measurement, so one noisy window does not swing the bounds
                let f = 0.5 + 0.5 * f;
                self.cost[a..b].iter_mut().for_each(|c| *c *= f);
            }
        }
        let at = cut(&self.cost, n);
        if at.len() == n + 1 {
            self.st_at = at.iter().map(|&d| owner.partition_point(|&o| o < d)).collect();
            self.dev_at = at;
        }
        self.took.iter_mut().for_each(|t| *t = 0);
    }

    /// One load of every device into `vals` / `rhs` (zeroed by the caller), bit-identical to the serial loop.
    /// Returns `noncon`.
    pub(crate) fn load(&mut self, devs: &mut Vec<Box<dyn Device>>, x: &[f64], st: &mut States, a: LoadArgs, vals: &mut [f64], rhs: &mut [f64]) -> bool {
        let n = self.chunks();
        if devs.len() != *self.dev_at.last().unwrap() || st.q[0].len() != *self.st_at.last().unwrap() || self.jobs.iter().any(|j| j.is_none()) {
            // the circuit changed under us (never expected): serial
            let mut cx = a.ctx(x, Stamps::direct(vals), Stamps::direct(rhs), StView::of(st));
            for d in devs.iter_mut() {
                d.load(&mut cx);
            }
            return cx.noncon;
        }
        PAR_LOADS.fetch_add(1, Ordering::Relaxed);
        let tol = crate::num::conv_tol();
        // hand out the chunks from the last (each drain takes the tail of `devs`)
        for k in (1..n).rev() {
            let mut job = self.jobs[k - 1].take().expect("checked above");
            job.devs.extend(devs.drain(self.dev_at[k]..));
            let (s0, s1) = (self.st_at[k], self.st_at[k + 1]);
            job.x.clear();
            job.x.extend_from_slice(x);
            for (dst, src) in [(&mut job.q0, &st.q[0]), (&mut job.q1, &st.q[1]), (&mut job.q2, &st.q[2]), (&mut job.c0, &st.c[0]), (&mut job.c1, &st.c[1])] {
                dst.clear();
                dst.extend_from_slice(&src[s0..s1]);
            }
            job.off = s0;
            job.args = Some(a);
            job.tol = tol;
            let w = &self.workers[k - 1];
            *w.slot.job.lock().unwrap_or_else(|e| e.into_inner()) = Some(job);
            w.slot.state.store(GO, Ordering::Release);
            if let Some(th) = &w.th {
                th.thread().unpark();
            }
        }
        // the first chunk on this thread, straight into the matrix
        let t0 = std::time::Instant::now();
        let mut noncon = {
            let mut cx = a.ctx(x, Stamps::direct(vals), Stamps::direct(rhs), StView::of(st));
            for d in devs.iter_mut() {
                d.load(&mut cx);
            }
            cx.noncon
        };
        self.took[0] += t0.elapsed().as_nanos() as u64;
        // collect in device order: states back, logs added, devices back
        for k in 1..n {
            let w = &self.workers[k - 1];
            loop {
                match w.slot.state.load(Ordering::Acquire) {
                    DONE => break,
                    PANICKED => {
                        let p = w.slot.panic.lock().unwrap_or_else(|e| e.into_inner()).take();
                        std::panic::resume_unwind(p.unwrap_or_else(|| Box::new("a part's load panicked on a worker thread")));
                    }
                    _ => std::hint::spin_loop(),
                }
            }
            w.slot.state.store(IDLE, Ordering::Relaxed);
            let mut job = w.slot.job.lock().unwrap_or_else(|e| e.into_inner()).take().expect("the worker hands its job back");
            let (s0, s1) = (self.st_at[k], self.st_at[k + 1]);
            st.q[0][s0..s1].copy_from_slice(&job.q0);
            st.c[0][s0..s1].copy_from_slice(&job.c0);
            for &(h, g) in &job.mlog {
                vals[h as usize] += g;
            }
            for &(r, g) in &job.rlog {
                rhs[r as usize] += g;
            }
            noncon |= job.noncon;
            self.took[k] += job.ns;
            devs.append(&mut job.devs);
            self.jobs[k - 1] = Some(job);
        }
        self.loads += 1;
        if self.loads % REBALANCE == 0 {
            self.rebalance(&st.owner);
        }
        noncon
    }
}

impl Drop for ParLoad {
    fn drop(&mut self) {
        for w in &self.workers {
            w.slot.state.store(QUIT, Ordering::Release);
            if let Some(th) = &w.th {
                th.thread().unpark();
            }
        }
        for w in &mut self.workers {
            if let Some(th) = w.th.take() {
                let _ = th.join();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_stamps_reproduce_serial_sums() {
        // the serial sum of a sequence vs. a prefix added directly and the rest replayed from a log
        let ops: Vec<(usize, f64, bool)> = (0..2000).map(|i| ((i * 7) % 13, crate::math::sin(i as f64 * 0.37) * crate::math::powi(10.0, (i % 9) as i32 - 4), i % 3 == 0)).collect();
        let mut serial = vec![0.0; 13];
        {
            let mut s = Stamps::direct(&mut serial);
            for &(h, g, neg) in &ops {
                if neg {
                    s[h] -= g;
                } else {
                    s[h] += g;
                }
            }
        }
        for cut in [0, 1, 500, 1999, 2000] {
            let mut v = vec![0.0; 13];
            let mut log = vec![];
            {
                let mut s = Stamps::direct(&mut v);
                for &(h, g, neg) in &ops[..cut] {
                    if neg {
                        s[h] -= g;
                    } else {
                        s[h] += g;
                    }
                }
            }
            {
                let mut s = Stamps::logged(&mut log);
                for &(h, g, neg) in &ops[cut..] {
                    if neg {
                        s[h] -= g;
                    } else {
                        s[h] += g;
                    }
                }
            }
            for &(h, g) in &log {
                v[h as usize] += g;
            }
            for (a, b) in v.iter().zip(&serial) {
                assert_eq!(a.to_bits(), b.to_bits(), "cut {cut}");
            }
        }
        // signed zeros: -0.0 + -0.0 stays -0.0 through the log
        let mut v = vec![-0.0];
        let mut log = vec![];
        Stamps::logged(&mut log)[0] += -0.0;
        for &(h, g) in &log {
            v[h as usize] += g;
        }
        assert_eq!(v[0].to_bits(), (-0.0f64).to_bits());
    }

    /// A direct stamp outside the matrix panics, as the plain slice did.
    #[test]
    #[should_panic]
    fn direct_stamp_out_of_range_panics() {
        let mut v = vec![0.0; 3];
        Stamps::direct(&mut v)[3] += 1.0;
    }
}

