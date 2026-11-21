//! Progress of the report being built, for File > Generate report in the app (polled through `report_progress`).
//! A report that runs its analyses can take minutes (a 200-run tolerance analysis of a switching circuit), and the
//! app showed nothing while it worked. The builder says which step it is on; the app draws the bar and offers Cancel,
//! which stops the build at the next step or tolerance run (one engine run in flight cannot be interrupted).
//!
//! One report at a time is shown: the state is process-wide, like the simulation progress. Only a build wrapped in
//! `tracked` (the app's) reports to it: `bspice report`, the agent tools and the tests leave it alone.

use std::cell::Cell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

thread_local! {
    /// this thread builds the tracked report
    static ACTIVE: Cell<bool> = const { Cell::new(false) };
}

/// Whether the report built on this thread is the tracked one. Read it on the builder thread and hand it to workers.
pub fn active() -> bool {
    ACTIVE.with(|a| a.get())
}

/// On the builder thread: the tracked report was cancelled and should stop now.
pub fn stop_now() -> bool {
    active() && cancelled()
}

static BUSY: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
/// Runs finished inside the current step (tolerance runs, parameter-step values), counted from worker threads.
static SUB_DONE: AtomicUsize = AtomicUsize::new(0);
static SUB_TOTAL: AtomicUsize = AtomicUsize::new(0);

/// The run_state owner of the tracked report's engine runs (`tracked` runs the build under it): the step in flight reads
/// only its own run's share. The process-wide share also counted any other run going at the same time (a Simulate in
/// the window, an agent's run, a concurrent test), so a one-run step showed another run's progress (HX2-12). Ids from
/// 2^62 up, apart from the window's runIds (under 2^48).
static OWNER: AtomicU64 = AtomicU64::new(0);
static NEXT_OWNER: AtomicU64 = AtomicU64::new(1 << 62);

/// What each kind of step took in the last report this process built (seconds): the next report weighs its steps by it.
static MEASURED: Mutex<Option<HashMap<&'static str, f64>>> = Mutex::new(None);
/// The highest share shown in this report: the bar never goes back.
static HIGH: AtomicU64 = AtomicU64::new(0);

/// What a step costs when no report has measured it yet: relative units by the kind of analysis (a run of the
/// operating point is the unit). Only the order of size is claimed, the bar is true to the steps done, not to time.
fn default_weight(label: &str) -> f64 {
    match label {
        "Transient" | "Parameter step" => 10.0,
        "Tolerance analysis" => 30.0,
        "Spectrum" => 3.0,
        "AC analysis" | "DC sweep" => 2.0,
        _ => 1.0,
    }
}

struct Steps {
    /// the steps planned, in order (labels the app shows)
    plan: Vec<&'static str>,
    /// `plan` has been called: the steps are known, so the share is true (before that the app shows a busy bar)
    planned: bool,
    /// when the step in flight began, and what each finished step took
    since: Option<Instant>,
    took: Vec<(&'static str, f64)>,
    /// index of the step in flight
    at: usize,
    label: String,
}
static STEPS: Mutex<Steps> = Mutex::new(Steps { plan: Vec::new(), planned: false, since: None, took: Vec::new(), at: 0, label: String::new() });

/// What the app shows.
#[derive(Debug, Clone, serde::Serialize, PartialEq)]
pub struct Snapshot {
    pub busy: bool,
    /// the step in flight, in words ("Tolerance analysis")
    pub stage: String,
    /// 1-based number of that step, and how many there are
    pub step: usize,
    pub steps: usize,
    /// runs done in this step and how many it has (0 when the step is a single run)
    pub runs_done: usize,
    pub runs: usize,
    /// 0..1 over the whole report
    pub fraction: f64,
    pub cancelling: bool,
    /// the steps are known (`fraction` and `steps` mean something); false while the circuit is read
    pub planned: bool,
}

fn lock() -> std::sync::MutexGuard<'static, Steps> {
    STEPS.lock().unwrap_or_else(|e| e.into_inner())
}

/// A report starts: clears an old Cancel. `plan` is filled in by `plan` once the builder knows its steps.
pub fn begin() {
    CANCEL.store(false, Ordering::SeqCst);
    SUB_DONE.store(0, Ordering::SeqCst);
    SUB_TOTAL.store(0, Ordering::SeqCst);
    HIGH.store(0, Ordering::SeqCst);
    let mut s = lock();
    s.plan = vec!["Reading the circuit"];
    s.planned = false;
    s.since = None;
    s.took.clear();
    s.at = 0;
    s.label = "Reading the circuit".into();
    BUSY.store(true, Ordering::SeqCst);
}

/// The steps the build will go through, in order. The first `stage` call moves to the first of them.
pub fn plan(steps: Vec<&'static str>) {
    if !active() {
        return;
    }
    let mut s = lock();
    s.plan = steps;
    s.planned = true;
    s.at = 0;
    s.label.clear();
}

/// Moves to the step labelled `label` (one of the planned ones; an unplanned label is shown without moving the bar).
pub fn stage(label: &'static str) {
    if !active() {
        return;
    }
    SUB_DONE.store(0, Ordering::SeqCst);
    SUB_TOTAL.store(0, Ordering::SeqCst);
    let mut s = lock();
    // the step that ends: what it took, for the weights of the next report
    if let (Some(t), Some(i)) = (s.since, s.plan.get(s.at).copied().filter(|_| s.planned)) {
        let secs = t.elapsed().as_secs_f64();
        s.took.push((i, secs));
    }
    s.since = Some(Instant::now());
    if let Some(i) = s.plan.iter().position(|l| *l == label) {
        s.at = i;
    }
    s.label = label.to_string();
}

/// The step in flight has `n` runs (tolerance runs, step values).
pub fn runs(n: usize) {
    if !active() {
        return;
    }
    SUB_DONE.store(0, Ordering::SeqCst);
    SUB_TOTAL.store(n, Ordering::SeqCst);
}

/// One run of the step finished (safe from worker threads; call it only when `active()` was true on the builder thread).
pub fn run_done() {
    SUB_DONE.fetch_add(1, Ordering::SeqCst);
}

/// The report is done, failed or was cancelled.
pub fn end() {
    {
        // a report that was not cancelled keeps what each of its steps took (the last one too)
        let mut s = lock();
        let finished = !CANCEL.load(Ordering::SeqCst) && BUSY.load(Ordering::SeqCst) && s.planned;
        if finished {
            if let (Some(t), Some(l)) = (s.since, s.plan.get(s.at).copied()) {
                let secs = t.elapsed().as_secs_f64();
                s.took.push((l, secs));
            }
            let mut m = MEASURED.lock().unwrap_or_else(|e| e.into_inner());
            let m = m.get_or_insert_with(HashMap::new);
            for (l, secs) in s.took.drain(..) {
                m.insert(l, secs.max(0.05));
            }
        }
    }
    BUSY.store(false, Ordering::SeqCst);
    SUB_DONE.store(0, Ordering::SeqCst);
    SUB_TOTAL.store(0, Ordering::SeqCst);
}

/// Cancel: the build stops at the next step or run. False when no report is being built.
pub fn cancel() -> bool {
    if !BUSY.load(Ordering::SeqCst) {
        return false;
    }
    CANCEL.store(true, Ordering::SeqCst);
    true
}

/// Cancel was asked for (any thread; `stop_now` on the builder thread).
pub fn cancelled() -> bool {
    CANCEL.load(Ordering::SeqCst)
}

/// The message a cancelled build returns (the app matches "cancelled" to say so without an error).
pub const CANCELLED: &str = "The report was cancelled.";

/// The share of the whole report done: the steps finished weigh what they cost (the seconds the last report of this
/// process measured for each, else units by kind of analysis) and the step in flight counts by its own runs, or by
/// the engine's own fraction when it is one run. Nothing is claimed before the steps are planned, and the share
/// never goes back.
fn share(s: &Steps, done: usize, total: usize) -> f64 {
    let m = MEASURED.lock().unwrap_or_else(|e| e.into_inner());
    let all_measured = m.as_ref().is_some_and(|m| s.plan.iter().all(|l| m.contains_key(l)));
    let w = |l: &&'static str| if all_measured { m.as_ref().and_then(|m| m.get(*l)).copied().unwrap_or(1.0) } else { default_weight(l) };
    let sum: f64 = s.plan.iter().map(w).sum();
    if !(sum > 0.0) {
        return 0.0;
    }
    let before: f64 = s.plan.iter().take(s.at).map(w).sum();
    let inner = if total > 0 {
        done.min(total) as f64 / total as f64
    } else {
        // one run: the engine's own share of it, of this report's own run only (the bar does not wait on a step with no
        // runs); a finished run waits for its step to end
        let owner = OWNER.load(Ordering::SeqCst);
        if owner == 0 { 0.0 } else { bs_engine::analysis::run_state::progress_of(owner).map(|(f, _)| f.min(0.99)).unwrap_or(0.0) }
    };
    let cur = s.plan.get(s.at).map(w).unwrap_or(0.0);
    ((before + cur * inner) / sum).clamp(0.0, 1.0)
}

pub fn snapshot() -> Snapshot {
    let busy = BUSY.load(Ordering::SeqCst);
    let s = lock();
    let planned = busy && s.planned;
    let steps = s.plan.len().max(1);
    let (done, total) = (SUB_DONE.load(Ordering::SeqCst), SUB_TOTAL.load(Ordering::SeqCst));
    let fraction = if planned {
        let f = share(&s, done, total);
        let hi = f64::from_bits(HIGH.load(Ordering::SeqCst)).max(f);
        HIGH.store(hi.to_bits(), Ordering::SeqCst);
        hi
    } else {
        0.0
    };
    Snapshot {
        busy,
        planned,
        stage: if busy { s.label.clone() } else { String::new() },
        step: if planned { s.at + 1 } else { 0 },
        steps: if planned { steps } else { 0 },
        runs_done: done.min(total),
        runs: total,
        fraction,
        cancelling: busy && CANCEL.load(Ordering::SeqCst),
    }
}

/// Runs `f` as one report build: begin, always end (also on an early return or a panic).
pub fn tracked<T>(f: impl FnOnce() -> T) -> T {
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            ACTIVE.with(|a| a.set(false));
            end();
        }
    }
    begin();
    ACTIVE.with(|a| a.set(true));
    let _g = Guard;
    let owner = NEXT_OWNER.fetch_add(1, Ordering::SeqCst);
    OWNER.store(owner, Ordering::SeqCst);
    bs_engine::analysis::run_state::owned(owner, f)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The report state is process-wide: its tests take turns (the test harness runs functions side by side).
    static ONE: Mutex<()> = Mutex::new(());

    #[test]
    fn steps_runs_and_cancel() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        tracked(|| {
            plan(vec!["Operating point", "Tolerance analysis", "Writing the report"]);
            stage("Operating point");
            let a = snapshot();
            assert!(a.busy && a.step == 1 && a.steps == 3 && a.fraction == 0.0, "{a:?}");
            stage("Tolerance analysis");
            runs(4);
            run_done();
            run_done();
            let b = snapshot();
            assert_eq!((b.step, b.runs_done, b.runs), (2, 2, 4));
            // 1 + 30 + 1 units: the operating point is done, the tolerance step is half through its runs
        assert!((b.fraction - 16.0 / 32.0).abs() < 1e-9, "{b:?}");
        // a snapshot never goes back, and nothing is claimed before the steps are planned
        run_done();
        let c0 = snapshot().fraction;
        assert!(c0 > b.fraction);
        plan(vec!["Operating point", "Tolerance analysis", "Writing the report"]);
        stage("Operating point");
        assert!(snapshot().fraction >= c0, "the share never falls");
            assert!(cancel() && stop_now() && snapshot().cancelling);
        });
        assert!(!active() && !stop_now(), "the thread is no longer tracked");
        let c = snapshot();
        assert!(!c.busy && c.fraction == 0.0 && c.stage.is_empty());
        assert!(!cancel(), "nothing to cancel once it ended");
        tracked(|| assert!(!stop_now(), "a new report clears the old Cancel"));
        // an untracked build (CLI, tests) leaves the shared state alone
        stage("Tolerance analysis");
        assert!(!snapshot().busy);
    }

    /// The step in flight counts its own engine run only: another run going in the process at the same time (a Simulate
    /// in the window, a test on another thread) does not move the report's bar (HX2-12).
    #[test]
    fn a_one_run_step_reads_its_own_run_not_another() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        use bs_engine::analysis::run_state;
        // another run, on another thread and with no owner, half done
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let (ready, started) = std::sync::mpsc::channel::<()>();
        let other = std::thread::spawn(move || {
            let r = run_state::begin();
            r.tick(0.5);
            ready.send(()).unwrap();
            wait.recv().unwrap();
            drop(r);
        });
        started.recv().unwrap();
        tracked(|| {
            plan(vec!["Transient", "Writing the report"]);
            stage("Transient");
            let a = snapshot();
            assert_eq!(a.fraction, 0.0, "another run's share leaked into the report: {a:?}");
            // the report's own run (on its thread, inside `tracked`) at 40 %: 10 units of 11 weigh the transient
            let own = run_state::begin();
            own.tick(0.4);
            let b = snapshot();
            assert!((b.fraction - 0.4 * 10.0 / 11.0).abs() < 1e-9, "{b:?}");
            drop(own);
        });
        go.send(()).unwrap();
        other.join().unwrap();
    }
}
