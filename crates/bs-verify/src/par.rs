//! Run independent jobs (circuits of a suite, files of a folder) side by side with `std::thread::scope`, on the
//! thread count of `bs_engine::threads` (the app's Threads setting, `bspice --threads`, `BSPICE_THREADS=n|auto`;
//! Auto = every core but one). Results come back in input order, so reports and tables are identical to a
//! sequential run. bs-engine work runs in parallel; ngspice runs go through bs-ngspice (one at a time in this
//! process, long ones that overlap in its worker processes).

/// Worker threads to use (the setting; Auto = logical cores - 1).
pub fn threads() -> usize {
    bs_engine::threads::get()
}

/// `items.iter().map(f).collect()`, spread over `threads()` threads (work-stealing by index).
pub fn map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    bs_engine::threads::map(items, f)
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
