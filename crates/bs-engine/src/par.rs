//! Parallel device evaluation inside one Newton iteration, with the same bits as the serial load.
//!
//! The serial load adds every device's stamps into the matrix and the right-hand side in device order:
//! `vals[h] = ((0 + a1) + a2) + ...`. Floating-point addition is not associative, so a parallel load must reproduce that
//! exact sequence of additions for every entry. Here the devices are cut into contiguous blocks (device order), several
//! per thread, of about equal measured cost. A block loads either straight into the matrix or into a log of single
//! additions: `cx.m[h] += g` appends `(h, g)` (the slot starts at -0.0, and -0.0 + g is g exactly, for g = ±0 too;
//! `-=` logs -g, and v + (-g) is v - g exactly). The calling thread adds the logs into the matrix block by block in
//! device order; a block goes straight into the matrix only when the calling thread loads it right after adding every
//! block before it. So every entry sees the serial sequence of additions, whichever thread loaded which block:
//! identical bits at any thread count and any block bounds.
//!
//! Who loads which block is decided at run time: the workers and the calling thread take the next block in turn as they
//! become free (work sharing through one counter), and the calling thread adds the finished blocks in order between its
//! own. A thread that is late (busy machine, a slow block) only delays the blocks it took, not a fixed share.
//!
//! Integration states belong to one device each and are allocated in device order, so a block owns one contiguous
//! range: it gets a copy of the range it writes (`q[0]`, `c[0]`, copied back when the block is added) and reads the
//! states of the last accepted points (`q[1]`, `q[2]`, `c[1]`, moved into a shared read-only input for the load) in
//! place. The convergence tolerances of `crate::num::conv_tol` (read by some models in `load`) are passed along.
//!
//! Workers are persistent threads of the engine that spin between iterations (a hand-off costs about 0.1-0.5 us,
//! a thread spawn about 100 us) and park after a while without work. The parallel load is used only for circuits whose
//! load is measured to cost enough per iteration (`GATE_NS`); everything else, wasm32, and engines inside a batch of
//! runs on `threads::map` keep the serial load. A device that panics on a worker panics the calling thread.

use crate::device::Device;
use crate::engine::{Mode, States};
use std::ops::{Index, IndexMut};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};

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
    pub fine_fd: bool,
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
            fine_fd: self.fine_fd,
        }
    }
}

/// What every block of one load reads: the guess, the states of the last accepted points (moved in from `States`
/// for the load, moved back after), the load's arguments and the convergence tolerances.
struct Input {
    x: Vec<f64>,
    q1: Vec<f64>,
    q2: Vec<f64>,
    c1: Vec<f64>,
    args: Option<LoadArgs>,
    tol: (f64, f64),
}

/// One block of devices (contiguous, device order): the devices (moved in for the load, moved back after), copies of
/// the states they write, and the logs their stamps go to when the block does not load straight into the matrix.
struct Block {
    devs: Vec<Box<dyn Device>>,
    /// States `s0..s1` belong to these devices.
    s0: usize,
    s1: usize,
    q0: Vec<f64>,
    c0: Vec<f64>,
    mlog: Vec<(u32, f64)>,
    rlog: Vec<(u32, f64)>,
    noncon: bool,
    /// Loaded straight into the matrix (by the calling thread, after every earlier block was added): no logs.
    direct: bool,
    /// Time the devices took (ns), for balancing the blocks.
    ns: u64,
}

impl Block {
    fn new() -> Block {
        Block { devs: vec![], s0: 0, s1: 0, q0: vec![], c0: vec![], mlog: vec![], rlog: vec![], noncon: false, direct: false, ns: 0 }
    }

    /// Load the block's devices: into `direct` (the matrix values and the right-hand side) or into the logs.
    fn run(&mut self, inp: &Input, direct: Option<(&mut [f64], &mut [f64])>) {
        let Block { devs, s0, s1, q0, c0, mlog, rlog, noncon, direct: was_direct, ns } = self;
        mlog.clear();
        rlog.clear();
        *was_direct = direct.is_some();
        let Some(a) = inp.args else { return };
        crate::num::set_conv_tol(inp.tol.0, inp.tol.1);
        let t0 = std::time::Instant::now();
        let (s0, s1) = (*s0, *s1);
        let st = StView { q0, c0, q1: &inp.q1[s0..s1], q2: &inp.q2[s0..s1], c1: &inp.c1[s0..s1], off: s0 };
        let (m, r) = match direct {
            Some((v, r)) => (Stamps::direct(v), Stamps::direct(r)),
            None => (Stamps::logged(mlog), Stamps::logged(rlog)),
        };
        let mut cx = a.ctx(&inp.x, m, r, st);
        for d in devs.iter_mut() {
            d.load(&mut cx);
        }
        *noncon = cx.noncon;
        *ns = t0.elapsed().as_nanos() as u64;
    }
}

/// What the threads of one engine share.
struct Shared {
    input: RwLock<Input>,
    blocks: Vec<Mutex<Block>>,
    /// The next block to take: (load tag << 32) | (blocks handed out << 16) | next block. Block 0 is always the calling
    /// thread's; the others can be taken as soon as they are handed out.
    next: AtomicU64,
    /// Per block, the tag of the last load that finished it (`PANICKED` added when a device panicked in it).
    done: Vec<AtomicU64>,
    panic: Mutex<Option<Box<dyn std::any::Any + Send>>>,
    quit: AtomicBool,
}

const IDX: u64 = 0xffff;
const READY: u64 = 1 << 16;
const TAG: u64 = 0x7fff_ffff;
const PANICKED: u64 = 1 << 40;

impl Shared {
    /// Take the next block of the present load, if any is left: (tag, block).
    #[inline]
    fn claim(&self) -> Option<(u64, usize)> {
        let mut v = self.next.load(Ordering::Acquire);
        loop {
            let b = v & IDX;
            if b >= (v >> 16) & IDX {
                return None;
            }
            match self.next.compare_exchange_weak(v, v + 1, Ordering::AcqRel, Ordering::Acquire) {
                Ok(_) => return Some((v >> 32, b as usize)),
                Err(w) => v = w,
            }
        }
    }

    /// Load block `b` into its logs (any thread) and mark it done for load `tag`.
    fn run_logged(&self, tag: u64, b: usize) {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let inp = self.input.read().unwrap_or_else(|e| e.into_inner());
            let mut blk = self.blocks[b].lock().unwrap_or_else(|e| e.into_inner());
            blk.run(&inp, None);
        }));
        match r {
            Ok(()) => self.done[b].store(tag, Ordering::Release),
            Err(p) => {
                *self.panic.lock().unwrap_or_else(|e| e.into_inner()) = Some(p);
                self.done[b].store(tag | PANICKED, Ordering::Release);
            }
        }
    }
}

/// Spin this long after the last block before parking (an iteration of a big board comes every 10-500 us).
const SPIN_NS: u128 = 2_000_000;

fn worker_loop(sh: Arc<Shared>) {
    let mut last = std::time::Instant::now();
    let mut spins = 0u32;
    loop {
        if sh.quit.load(Ordering::Acquire) {
            return;
        }
        if let Some((tag, b)) = sh.claim() {
            sh.run_logged(tag, b);
            last = std::time::Instant::now();
            spins = 0;
            continue;
        }
        spins = spins.wrapping_add(1);
        if spins % 1024 == 0 && last.elapsed().as_nanos() > SPIN_NS {
            std::thread::park_timeout(std::time::Duration::from_millis(20));
        } else {
            std::hint::spin_loop();
        }
    }
}

/// Load cost per iteration (ns, measured) from which the parallel load is used.
static GATE_NS: AtomicU64 = AtomicU64::new(9_000);
/// Most threads (calling thread included) unless the thread setting asks for fewer.
static MAX_CHUNKS: AtomicUsize = AtomicUsize::new(4);
/// Fewest devices per thread.
static MIN_DEVS_PER_CHUNK: AtomicUsize = AtomicUsize::new(16);
/// Blocks per thread: a thread that is ahead takes the next block, and the calling thread adds the finished blocks
/// in between, so no thread waits long for one slow share.
static BLOCKS_PER_THREAD: AtomicUsize = AtomicUsize::new(4);
/// Fewest devices per block (unless `BSPICE_LOAD_THREADS` forces more threads than that allows).
const MIN_DEVS_PER_BLOCK: usize = 4;
/// Least measured work per block (ns): handing a block out and adding it costs about 0.3-0.6 us, so a board whose
/// whole load is short gets fewer blocks (at least one per thread).
static MIN_BLOCK_NS: AtomicU64 = AtomicU64::new(2_500);

/// Tune the gate (tests and measurements): `gate_ns` = measured load cost per iteration from which the parallel load
/// is used (0 = always, also for a few devices), `max_chunks` = most threads one run uses (calling thread included),
/// `min_devs` = fewest devices per thread. The thread setting (`threads::get`) still caps the threads. Changes speed
/// only, never results.
pub fn configure(gate_ns: u64, max_chunks: usize, min_devs: usize) {
    GATE_NS.store(gate_ns, Ordering::Relaxed);
    MAX_CHUNKS.store(max_chunks.max(1), Ordering::Relaxed);
    MIN_DEVS_PER_CHUNK.store(min_devs.max(1), Ordering::Relaxed);
}

/// Blocks of the parallel loads started from now on (tests and measurements): at most `per_thread` per thread (at
/// least 1), each with at least `min_block_ns` of measured work (0 = no minimum). Changes speed only, never results.
pub fn configure_blocks(per_thread: usize, min_block_ns: u64) {
    BLOCKS_PER_THREAD.store(per_thread.max(1), Ordering::Relaxed);
    MIN_BLOCK_NS.store(min_block_ns, Ordering::Relaxed);
}

/// `BSPICE_LOAD_THREADS=n` (tests, measurements): every engine of this process with at least n devices loads on n
/// threads from its first iteration, whatever its size and the thread setting.
fn forced() -> Option<usize> {
    static F: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
    *F.get_or_init(|| std::env::var("BSPICE_LOAD_THREADS").ok().and_then(|v| v.trim().parse::<usize>().ok()).filter(|&n| n >= 1))
}

/// `BSPICE_LOAD_BLOCKS=k` (measurements): k blocks per thread instead of `BLOCKS_PER_THREAD`, whatever the work.
fn blocks_forced() -> Option<usize> {
    static F: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
    *F.get_or_init(|| std::env::var("BSPICE_LOAD_BLOCKS").ok().and_then(|v| v.trim().parse::<usize>().ok()).filter(|&n| n >= 1))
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

/// Threads for a load of `ndev` devices.
fn chunk_budget(ndev: usize) -> usize {
    if let Some(n) = forced() {
        return n.min(ndev).max(1);
    }
    let t = crate::threads::get().min(MAX_CHUNKS.load(Ordering::Relaxed));
    t.min(ndev / MIN_DEVS_PER_CHUNK.load(Ordering::Relaxed)).max(1)
}

/// Blocks for a load of `ndev` devices on `threads` threads whose serial load was measured at `load_ns` per load:
/// `BLOCKS_PER_THREAD` per thread, fewer when the load is short (`MIN_BLOCK_NS`; not with `BSPICE_LOAD_THREADS`,
/// so the tests split even small circuits into many blocks).
fn block_budget(ndev: usize, threads: usize, load_ns: Option<f64>) -> usize {
    let mut b = threads * blocks_forced().unwrap_or_else(|| BLOCKS_PER_THREAD.load(Ordering::Relaxed));
    if let (Some(ns), None, None) = (load_ns, forced(), blocks_forced()) {
        let min = MIN_BLOCK_NS.load(Ordering::Relaxed);
        if min > 0 {
            b = b.min((ns / min as f64).round() as usize);
        }
    }
    b.min(ndev / MIN_DEVS_PER_BLOCK).max(threads).min(ndev).min(IDX as usize / 2)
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

/// Loads between two re-balancings of the block bounds.
const REBALANCE: u32 = 64;

/// A running parallel load: the block bounds, the shared blocks and the worker threads.
///
/// One load: the calling thread moves the devices and copies of their written states into the blocks, then lets the
/// workers take blocks 1, 2, ... in turn (whoever is free takes the next one). It loads block 0 itself straight into
/// the matrix, then adds the finished blocks' logs in block order, and between those takes blocks too: a block it
/// takes right after adding every block before it goes straight into the matrix as well. So every matrix and
/// right-hand-side entry sees the serial sequence of additions whichever thread loaded which block: the same bits at
/// any thread and block count.
pub(crate) struct ParLoad {
    /// Device index where block k starts (k = 0..blocks), then the device count.
    dev_at: Vec<usize>,
    /// State index where block k starts, then the state count.
    st_at: Vec<usize>,
    threads: usize,
    sh: Arc<Shared>,
    workers: Vec<std::thread::JoinHandle<()>>,
    /// Tag of the present load (31 bits, never 0).
    tag: u64,
    /// Estimated cost per device (ns per load), refined from the measured time of each block.
    cost: Vec<f64>,
    /// Measured time per block (ns) since the last re-balancing.
    took: Vec<u64>,
    /// Parallel loads so far.
    loads: u32,
    /// Serial or parallel, chosen per window of loads by measured time.
    choice: Choice,
}

/// Loads per window of the serial / parallel choice.
const WINDOW: u32 = 64;
/// At first every this many windows one runs the other way, to see whether it has become the faster one (a busy
/// machine can make the parallel load slower than the serial one: a thread that is not running holds up the
/// load). The gap doubles while the choice stays the same, up to `EXPLORE_MAX`.
const EXPLORE_MIN: u32 = 16;
const EXPLORE_MAX: u32 = 64;

/// Measured time per load of the serial and the parallel load (changes the speed only: both give the same bits).
struct Choice {
    /// Mean time per load (ns), smoothed over the windows; 0 = not measured yet.
    ser_ns: f64,
    par_ns: f64,
    /// The present window runs serial.
    serial: bool,
    /// Time and loads in the present window.
    acc: u64,
    n: u32,
    /// Windows since the last one run the other way, and the gap.
    since: u32,
    every: u32,
    /// The faster one at the last window.
    best: bool,
    /// The present window runs the other way to look (its time replaces the old estimate).
    exploring: bool,
}

impl Choice {
    fn new() -> Choice {
        Choice { ser_ns: 0.0, par_ns: 0.0, serial: false, acc: 0, n: 0, since: 0, every: EXPLORE_MIN, best: false, exploring: false }
    }

    /// One load of `ns` took place; at the end of a window, choose the next one. A window that has already taken longer
    /// than a whole window the other way (after at least 4 loads) ends early, so a look at a much slower way (a busy
    /// machine can make the parallel load ten times slower) costs little.
    fn took(&mut self, ns: u64) {
        self.acc += ns;
        self.n += 1;
        let other = if self.serial { self.par_ns } else { self.ser_ns };
        if self.n < WINDOW && !(self.n >= 4 && other > 0.0 && self.acc as f64 > other * WINDOW as f64) {
            return;
        }
        let mean = self.acc as f64 / self.n as f64;
        self.acc = 0;
        self.n = 0;
        let was = self.serial;
        let est = if was { &mut self.ser_ns } else { &mut self.par_ns };
        // a look replaces the old (stale) estimate; the running choice is smoothed
        *est = if *est == 0.0 || self.exploring { mean } else { 0.5 * *est + 0.5 * mean };
        // the serial load is measured in the second window, then one window in `every` runs the other way
        let best = self.ser_ns != 0.0 && self.ser_ns < self.par_ns;
        let explore = self.ser_ns == 0.0 || (best == self.best && self.since + 1 >= self.every);
        if best != self.best {
            // the choice changed: look again soon
            self.every = EXPLORE_MIN;
        } else if explore {
            self.every = (self.every * 2).min(EXPLORE_MAX);
        }
        self.best = best;
        self.serial = if explore { !best } else { best };
        self.since = if explore || best != was { 0 } else { self.since + 1 };
        self.exploring = explore;
    }
}

impl ParLoad {
    /// Cut `cost.len()` devices into blocks of about equal measured cost, in device order.
    fn new(cost: &[u64], owner: &[usize]) -> Option<ParLoad> {
        let ndev = cost.len();
        let threads = chunk_budget(ndev);
        if threads < 2 {
            return None;
        }
        let load_ns = cost.iter().sum::<u64>() as f64 / PROBE_LOADS as f64;
        // + 1 ns: devices too quick for the clock still count
        let cost: Vec<f64> = cost.iter().map(|&c| c as f64 + 1.0).collect();
        let dev_at = cut(&cost, block_budget(ndev, threads, Some(load_ns)));
        let n = dev_at.len() - 1;
        if n < 2 {
            return None;
        }
        let st_at = dev_at.iter().map(|&d| owner.partition_point(|&o| o < d)).collect();
        let sh = Arc::new(Shared {
            input: RwLock::new(Input { x: vec![], q1: vec![], q2: vec![], c1: vec![], args: None, tol: (0.0, 0.0) }),
            blocks: (0..n).map(|_| Mutex::new(Block::new())).collect(),
            // nothing to take until the first load
            next: AtomicU64::new(0),
            done: (0..n).map(|_| AtomicU64::new(0)).collect(),
            panic: Mutex::new(None),
            quit: AtomicBool::new(false),
        });
        let mut p = ParLoad { dev_at, st_at, threads: threads.min(n), sh, workers: vec![], tag: 0, cost, took: vec![0; n], loads: 0, choice: Choice::new() };
        for k in 1..p.threads {
            let s2 = p.sh.clone();
            // no thread for a worker: no parallel load (dropping `p` stops the workers already started)
            let th = std::thread::Builder::new().name(format!("bs-load-{k}")).spawn(move || worker_loop(s2)).ok()?;
            p.workers.push(th);
        }
        Some(p)
    }

    /// Threads this load uses (calling thread included).
    pub(crate) fn chunks(&self) -> usize {
        self.threads
    }

    fn blocks(&self) -> usize {
        self.dev_at.len() - 1
    }

    /// Move the block bounds so every block takes about as long (changes the speed only: any bounds give the same
    /// bits).
    fn rebalance(&mut self, owner: &[usize]) {
        let n = self.blocks();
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

    /// One load of every device into `vals` / `rhs` (zeroed by the caller), bit-identical to the serial loop: the
    /// serial loop itself or the parallel load, whichever was measured faster lately. Returns `noncon`.
    pub(crate) fn load(&mut self, devs: &mut Vec<Box<dyn Device>>, x: &[f64], st: &mut States, a: LoadArgs, vals: &mut [f64], rhs: &mut [f64]) -> bool {
        let t0 = std::time::Instant::now();
        let serial = self.choice.serial && forced().is_none();
        let noncon = if serial || devs.len() != *self.dev_at.last().unwrap() || st.q[0].len() != *self.st_at.last().unwrap() {
            // (a changed circuit is never expected: serial)
            let mut cx = a.ctx(x, Stamps::direct(vals), Stamps::direct(rhs), StView::of(st));
            for d in devs.iter_mut() {
                d.load(&mut cx);
            }
            cx.noncon
        } else {
            self.load_par(devs, x, st, a, vals, rhs)
        };
        self.choice.took(t0.elapsed().as_nanos() as u64);
        noncon
    }

    /// The parallel load.
    fn load_par(&mut self, devs: &mut Vec<Box<dyn Device>>, x: &[f64], st: &mut States, a: LoadArgs, vals: &mut [f64], rhs: &mut [f64]) -> bool {
        let n = self.blocks();
        PAR_LOADS.fetch_add(1, Ordering::Relaxed);
        let sh = self.sh.clone();
        self.tag = (self.tag % TAG) + 1;
        let tag = self.tag;
        // what every block reads
        {
            let mut inp = sh.input.write().unwrap_or_else(|e| e.into_inner());
            let Input { x: ix, q1, q2, c1, args, tol } = &mut *inp;
            ix.clear();
            ix.extend_from_slice(x);
            std::mem::swap(q1, &mut st.q[1]);
            std::mem::swap(q2, &mut st.q[2]);
            std::mem::swap(c1, &mut st.c[1]);
            *args = Some(a);
            *tol = crate::num::conv_tol();
        }
        // the blocks in order; each can be taken as soon as it is handed out (block 0 stays this thread's)
        sh.next.store(tag << 32 | READY | 1, Ordering::Release);
        let mut all = devs.drain(..);
        for k in 0..n {
            let mut blk = sh.blocks[k].lock().unwrap_or_else(|e| e.into_inner());
            blk.devs.extend(all.by_ref().take(self.dev_at[k + 1] - self.dev_at[k]));
            let (s0, s1) = (self.st_at[k], self.st_at[k + 1]);
            blk.s0 = s0;
            blk.s1 = s1;
            blk.q0.clear();
            blk.q0.extend_from_slice(&st.q[0][s0..s1]);
            blk.c0.clear();
            blk.c0.extend_from_slice(&st.c[0][s0..s1]);
            drop(blk);
            if k > 0 {
                sh.next.fetch_add(READY, Ordering::AcqRel);
            }
            if k == 1 {
                for w in &self.workers {
                    w.thread().unpark();
                }
            }
        }
        drop(all);
        let mut noncon = false;
        // block k is added next; block 0 goes straight into the matrix
        let mut k = 0;
        let mut direct = true;
        loop {
            if direct {
                let inp = sh.input.read().unwrap_or_else(|e| e.into_inner());
                let mut blk = sh.blocks[k].lock().unwrap_or_else(|e| e.into_inner());
                blk.run(&inp, Some((&mut *vals, &mut *rhs)));
            } else {
                let d = sh.done[k].load(Ordering::Acquire);
                if d != tag {
                    if d == tag | PANICKED {
                        let p = sh.panic.lock().unwrap_or_else(|e| e.into_inner()).take();
                        std::panic::resume_unwind(p.unwrap_or_else(|| Box::new("a part's load panicked on a worker thread")));
                    }
                    // not finished yet: take a block meanwhile, or wait
                    match sh.claim() {
                        Some((_, b)) if b == k => direct = true,
                        Some((t, b)) => sh.run_logged(t, b),
                        None => std::hint::spin_loop(),
                    }
                    continue;
                }
            }
            // add block k: states back, logs into the matrix, devices back
            {
                let mut blk = sh.blocks[k].lock().unwrap_or_else(|e| e.into_inner());
                let blk = &mut *blk;
                if !blk.direct {
                    for &(h, g) in &blk.mlog {
                        vals[h as usize] += g;
                    }
                    for &(r, g) in &blk.rlog {
                        rhs[r as usize] += g;
                    }
                }
                st.q[0][blk.s0..blk.s1].copy_from_slice(&blk.q0);
                st.c[0][blk.s0..blk.s1].copy_from_slice(&blk.c0);
                noncon |= blk.noncon;
                self.took[k] += blk.ns;
                devs.append(&mut blk.devs);
            }
            k += 1;
            direct = false;
            if k == n {
                break;
            }
        }
        // every block is in (so no thread reads the input any more): the states back
        {
            let mut inp = sh.input.write().unwrap_or_else(|e| e.into_inner());
            let Input { q1, q2, c1, args, .. } = &mut *inp;
            std::mem::swap(q1, &mut st.q[1]);
            std::mem::swap(q2, &mut st.q[2]);
            std::mem::swap(c1, &mut st.c[1]);
            *args = None;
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
        self.sh.quit.store(true, Ordering::Release);
        for w in &self.workers {
            w.thread().unpark();
        }
        for w in self.workers.drain(..) {
            let _ = w.join();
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

    /// The serial / parallel choice measures both, keeps the faster one and follows a change.
    #[test]
    fn choice_keeps_the_faster_load() {
        let mut c = Choice::new();
        // `n` loads, each at `par` or `ser` ns as the choice runs it; returns which ran serial
        let loads = |c: &mut Choice, n: usize, par: u64, ser: u64| -> Vec<bool> {
            (0..n)
                .map(|_| {
                    let s = c.serial;
                    c.took(if s { ser } else { par });
                    s
                })
                .collect()
        };
        let w = WINDOW as usize;
        let serial = |r: &[bool]| r.iter().filter(|&&s| s).count();
        // first window parallel, second serial (measured once), then the faster one: parallel
        let r = loads(&mut c, 2 * w, 100, 200);
        assert!(!r[0] && r[w], "{r:?}");
        let r = loads(&mut c, 200 * w, 100, 200);
        assert!(serial(&r) <= 12 * w, "{} serial loads of {}", serial(&r), r.len());
        // the parallel load becomes slow (busy machine): serial at once, a short look now and then
        let r = loads(&mut c, 100 * w, 500, 200);
        assert!(serial(&r[w..2 * w]) == w, "{r:?}");
        assert!(serial(&r[20 * w..]) >= 80 * w - 4 * w / 2, "{} serial loads of {}", serial(&r[20 * w..]), 80 * w);
        // a look at the slow way ends early: well under a whole window each
        let looks = r[20 * w..].windows(2).filter(|p| p[0] && !p[1]).count();
        assert!(looks >= 1 && 80 * w - serial(&r[20 * w..]) <= looks * w / 2, "{looks} looks");
        // and back to parallel when it is fast again, at the next look
        let r = loads(&mut c, 100 * w, 100, 200);
        assert!(serial(&r[..20 * w]) < 20 * w, "{r:?}");
        assert!(serial(&r[40 * w..]) <= 4 * w, "{} serial loads", serial(&r[40 * w..]));
    }

    /// Blocks: at least one per thread, at most one per device, `BLOCKS_PER_THREAD` per thread when there are
    /// enough devices and enough work.
    #[test]
    fn block_budget_bounds() {
        assert_eq!(block_budget(578, 4, None), 16);
        assert_eq!(block_budget(3, 3, None), 3);
        assert_eq!(block_budget(20, 4, None), 5);
        assert_eq!(block_budget(10, 4, None), 4);
        if forced().is_none() && blocks_forced().is_none() {
            assert_eq!(block_budget(578, 4, Some(1e6)), 16);
            assert_eq!(block_budget(578, 4, Some(25_000.0)), 10);
            assert_eq!(block_budget(578, 4, Some(9_000.0)), 4);
        }
    }

    /// A direct stamp outside the matrix panics, as the plain slice did.
    #[test]
    #[should_panic]
    fn direct_stamp_out_of_range_panics() {
        let mut v = vec![0.0; 3];
        Stamps::direct(&mut v)[3] += 1.0;
    }
}

