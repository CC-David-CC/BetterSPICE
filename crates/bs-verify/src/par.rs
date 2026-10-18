//! Run independent jobs (circuits of a suite, files of a folder) on every core with `std::thread::scope`.
//! Results come back in input order, so reports and tables are identical to a sequential run. ngspice calls stay
//! serialized by bs-ngspice's own session lock; bs-engine work runs in parallel. `BSPICE_THREADS=n` caps the
//! thread count (1 = sequential).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// Worker threads to use: `BSPICE_THREADS`, else the number of logical cores.
pub fn threads() -> usize {
    if let Some(n) = std::env::var("BSPICE_THREADS").ok().and_then(|s| s.trim().parse::<usize>().ok()) {
        return n.max(1);
    }
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1)
}

/// `items.iter().map(f).collect()`, spread over `threads()` threads (work-stealing by index).
pub fn map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let n = threads().min(items.len());
    if n <= 1 {
        return items.iter().map(f).collect();
    }
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<Option<R>>> = Mutex::new((0..items.len()).map(|_| None).collect());
    std::thread::scope(|s| {
        for _ in 0..n {
            s.spawn(|| loop {
                let k = next.fetch_add(1, Ordering::Relaxed);
                if k >= items.len() {
                    break;
                }
                let r = f(&items[k]);
                out.lock().unwrap_or_else(|e| e.into_inner())[k] = Some(r);
            });
        }
    });
    out.into_inner().unwrap_or_else(|e| e.into_inner()).into_iter().map(|r| r.expect("every job ran")).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn keeps_order() {
        let v: Vec<u64> = (0..200).collect();
        let r = super::map(&v, |x| x * x);
        assert_eq!(r, v.iter().map(|x| x * x).collect::<Vec<_>>());
    }
}
