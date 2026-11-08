//! Progress of the report being built, for File > Generate report in the app (polled through `report_progress`).
//! A report that runs its analyses can take minutes (a 200-run tolerance analysis of a switching circuit), and the
//! app showed nothing while it worked. The builder says which step it is on; the app draws the bar and offers Cancel,
//! which stops the build at the next step or tolerance run (one engine run in flight cannot be interrupted).
//!
//! One report at a time is shown: the state is process-wide, like the simulation progress. Only a build wrapped in
//! `tracked` (the app's) reports to it: `bspice report`, the agent tools and the tests leave it alone.

use std::cell::Cell;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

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

struct Steps {
    /// the steps planned, in order (labels the app shows)
    plan: Vec<&'static str>,
    /// index of the step in flight
    at: usize,
    label: String,
}
static STEPS: Mutex<Steps> = Mutex::new(Steps { plan: Vec::new(), at: 0, label: String::new() });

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
}

fn lock() -> std::sync::MutexGuard<'static, Steps> {
    STEPS.lock().unwrap_or_else(|e| e.into_inner())
}

/// A report starts: clears an old Cancel. `plan` is filled in by `plan` once the builder knows its steps.
pub fn begin() {
    CANCEL.store(false, Ordering::SeqCst);
    SUB_DONE.store(0, Ordering::SeqCst);
    SUB_TOTAL.store(0, Ordering::SeqCst);
    let mut s = lock();
    s.plan = vec!["Reading the circuit"];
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

pub fn snapshot() -> Snapshot {
    let busy = BUSY.load(Ordering::SeqCst);
    let s = lock();
    let steps = s.plan.len().max(1);
    let (done, total) = (SUB_DONE.load(Ordering::SeqCst), SUB_TOTAL.load(Ordering::SeqCst));
    let inner = if total > 0 { done.min(total) as f64 / total as f64 } else { 0.0 };
    Snapshot {
        busy,
        stage: if busy { s.label.clone() } else { String::new() },
        step: if busy { s.at + 1 } else { 0 },
        steps: if busy { steps } else { 0 },
        runs_done: done.min(total),
        runs: total,
        fraction: if busy { ((s.at as f64 + inner) / steps as f64).clamp(0.0, 1.0) } else { 0.0 },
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
    f()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_runs_and_cancel() {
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
            assert!((b.fraction - 0.5).abs() < 1e-9, "{b:?}");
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
}
