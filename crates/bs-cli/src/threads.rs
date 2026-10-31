//! The Threads setting, applied to every simulator in this process: bs-engine's parallel jobs
//! (`bs_engine::threads`) and ngspice's OpenMP device evaluation (`bs_ngspice::set_omp_threads`). Used by
//! `bspice --threads` and the desktop app's Settings (src-tauri `set_threads`).
use serde_json::{json, Value};

/// Apply a setting: `None` = Auto (logical cores - 1), `Some(n)` = n threads.
pub fn apply(n: Option<usize>) {
    bs_engine::threads::set(n);
    let t = bs_engine::threads::get();
    bs_ngspice::set_omp_threads(t);
    // ngspice runs that overlap (verify circuits, a parameter step's values) go to worker processes
    bs_ngspice::set_parallel(t);
}

/// Let overlapping ngspice runs use worker processes started as `<this exe> <args>` (args: `ngspice-worker` for
/// bspice, `--ngspice-worker` for the desktop app); the process must call `bs_ngspice::worker_main` for them.
pub fn enable_ngspice_workers(args: &[&str]) {
    if let Ok(exe) = std::env::current_exe() {
        bs_ngspice::set_worker_command(exe, args.iter().map(|s| s.to_string()).collect());
    }
}

/// `{setting: "auto" | n, threads, cores, label}` for diagnostics and the Settings dialog.
pub fn info() -> Value {
    let n = bs_engine::threads::get();
    json!({
        "setting": bs_engine::threads::setting().map(Value::from).unwrap_or_else(|| Value::from("auto")),
        "threads": n,
        "cores": bs_engine::threads::cores(),
        "auto": bs_engine::threads::auto(),
        "label": bs_engine::threads::label(n),
    })
}
