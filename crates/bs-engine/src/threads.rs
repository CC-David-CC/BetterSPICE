//! Thread count for independent simulation work (verify suites, folder runs, parameter steps): the "Threads" setting
//! of the app and `bspice --threads`. Auto (the default) is every logical core but one, so the UI / the shell that
//! started the run stays responsive; `n` is exactly n threads (1 = serial). `BSPICE_THREADS=n|auto` sets it for a
//! process that never calls `set` (scripts, child processes). A single transient stays on one thread: its steps
//! depend on each other and one step of a typical circuit costs a few microseconds, less than handing work to a
//! thread. On wasm32 everything runs on the calling thread.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// 0 = not set (environment, else Auto); otherwise the thread count (`usize::MAX` = Auto set explicitly).
static SETTING: AtomicUsize = AtomicUsize::new(0);
const AUTO: usize = usize::MAX;

/// Logical cores of this machine (1 when unknown, and on wasm32).
pub fn cores() -> usize {
    #[cfg(target_arch = "wasm32")]
    {
        1
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1)
    }
}

/// What Auto means here: every core but one, at least one.
pub fn auto() -> usize {
    cores().saturating_sub(1).max(1)
}

/// Parse a setting: `auto` (or empty / 0) is `None`, a positive integer is `Some(n)`; anything else is an error.
pub fn parse(s: &str) -> Result<Option<usize>, String> {
    let t = s.trim();
    if t.is_empty() || t.eq_ignore_ascii_case("auto") {
        return Ok(None);
    }
    match t.parse::<usize>() {
        Ok(0) => Ok(None),
        Ok(n) => Ok(Some(n)),
        Err(_) => Err(format!("--threads {t} is not a thread count. Use auto or a whole number from 1 to {}", cores())),
    }
}

/// Set the thread count for this process: `None` = Auto, `Some(n)` = n threads (clamped to 1..=256).
pub fn set(n: Option<usize>) {
    SETTING.store(n.map(|n| n.clamp(1, 256)).unwrap_or(AUTO), Ordering::Relaxed);
}

/// The setting as given: `None` = Auto.
pub fn setting() -> Option<usize> {
    match SETTING.load(Ordering::Relaxed) {
        0 => std::env::var("BSPICE_THREADS").ok().and_then(|s| parse(&s).ok()).flatten(),
        AUTO => None,
        n => Some(n),
    }
}

/// Threads to use for independent jobs: the setting, Auto = `auto()`. Always 1 on wasm32.
pub fn get() -> usize {
    if cfg!(target_arch = "wasm32") {
        return 1;
    }
    setting().unwrap_or_else(auto).max(1)
}

/// Threads `map` would use for `jobs` jobs (never more threads than jobs).
pub fn for_jobs(jobs: usize) -> usize {
    get().min(jobs).max(1)
}

/// The thread count as diagnostics show it: "Simulated on 7 threads" / "Simulated on 1 thread".
pub fn label(n: usize) -> String {
    format!("Simulated on {n} thread{}", if n == 1 { "" } else { "s" })
}

/// `items.iter().map(f).collect()`, spread over `for_jobs(items.len())` threads (each takes the next unclaimed
/// index). Results come back in input order, so a report built from them is identical to a serial run's.
pub fn map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    map_n(items, for_jobs(items.len()), f)
}

thread_local! {
    static IN_BATCH: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// True on the worker threads of `map` / `map_n`: each runs one whole job of a batch, so a run there keeps its device
/// load on its own thread (crate::par) and the batch does not oversubscribe the cores.
pub fn in_batch() -> bool {
    IN_BATCH.with(|b| b.get())
}

/// `map` with an explicit thread count.
pub fn map_n<T: Sync, R: Send>(items: &[T], threads: usize, f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    map_n_owned(0, items, threads, f)
}

/// `map_n` with a [`crate::analysis::run_state`] owner: every worker thread runs its jobs inside
/// [`crate::analysis::run_state::owned`], so the analyses they begin belong to `owner` and a watchdog's
/// [`crate::analysis::run_state::cancel_of`] reaches them. The serial path (`n <= 1` or wasm32) runs `f` on the calling
/// thread, which already carries the owner. Owner 0 is `map_n` exactly: no owner.
pub fn map_n_owned<T: Sync, R: Send>(owner: u64, items: &[T], threads: usize, f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let n = threads.min(items.len());
    if n <= 1 || cfg!(target_arch = "wasm32") {
        return items.iter().map(f).collect();
    }
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<Option<R>>> = Mutex::new((0..items.len()).map(|_| None).collect());
    std::thread::scope(|s| {
        for _ in 0..n {
            s.spawn(|| {
                crate::analysis::run_state::owned(owner, || loop {
                    IN_BATCH.with(|b| b.set(true));
                    let k = next.fetch_add(1, Ordering::Relaxed);
                    if k >= items.len() {
                        break;
                    }
                    let r = f(&items[k]);
                    out.lock().unwrap_or_else(|e| e.into_inner())[k] = Some(r);
                })
            });
        }
    });
    out.into_inner().unwrap_or_else(|e| e.into_inner()).into_iter().map(|r| r.expect("every job ran")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_order_on_any_thread_count() {
        let v: Vec<u64> = (0..300).collect();
        let want: Vec<u64> = v.iter().map(|x| x * x + 1).collect();
        for n in [1, 2, 3, 7, 64] {
            assert_eq!(map_n(&v, n, |x| x * x + 1), want, "{n} threads");
        }
        assert!(map_n(&Vec::<u8>::new(), 4, |x| *x).is_empty());
    }

    #[test]
    fn map_n_owned_sets_the_run_state_owner_of_every_worker() {
        use crate::analysis::run_state;
        let v: Vec<u64> = (0..64).collect();
        // more jobs than threads, so every worker runs some and each reports its own thread's owner
        assert_eq!(map_n_owned(42, &v, 3, |_| run_state::owner_on_this_thread()), vec![42; 64], "every job of an owned pool runs under its owner");
        assert!(map_n(&v, 3, |_| run_state::owner_on_this_thread()).iter().all(|&o| o == 0), "map_n leaves every worker at owner 0");
        // the serial path (`n <= 1`) runs on the calling thread, which already carries the caller's owner
        let serial = run_state::owned(7, || map_n_owned(7, &v[..1], 4, |_| run_state::owner_on_this_thread()));
        assert_eq!(serial, vec![7]);
        assert_eq!(run_state::owner_on_this_thread(), 0, "a pool leaves the calling thread's owner as it was");
    }

    #[test]
    fn parses_the_setting() {
        assert_eq!(parse("auto"), Ok(None));
        assert_eq!(parse(" AUTO "), Ok(None));
        assert_eq!(parse(""), Ok(None));
        assert_eq!(parse("0"), Ok(None));
        assert_eq!(parse("7"), Ok(Some(7)));
        assert!(parse("-1").is_err());
        assert!(parse("lots").is_err());
        assert_eq!(label(1), "Simulated on 1 thread");
        assert_eq!(label(7), "Simulated on 7 threads");
        assert!(auto() >= 1 && auto() <= cores().max(1));
    }
}
