# bs-ngspice, ngspice loaded at run time (`crates/bs-ngspice/`)

Loads the ngspice shared library (`ngspice.dll`, `libngspice.so`) at run time with `libloading`, so there is no link-time dependency. ngspice keeps global state and starts once per process, so `NgSpice::get` returns one process-wide instance and `NgSpice::session` serialises users with a mutex. `run_ngspice(netlist, analysis)` runs a deck and returns the vectors as `NgWaves`, `run_netlist` returns chosen vectors, `NgWaves` looks a series up by name through an index built on first use (rebuilt when the series change length, and invalidated where a name is edited in place), `cancel` and `progress` serve the progress bar and Cancel, and the `budget` module stops a transient that would pass a memory or point limit. A result vector of 1 MiB or more (131 072 points) is freed in ngspice with `unlet` as soon as it is copied, and the rest of the plot at the end, so the copy loop stays linear in the number of vectors. A 20 002-vector operating point through `bspice ngspice` measured a median 258 ms, against 51 178 ms while every one-point vector was freed with its own `unlet`. A run that finds ngspice busy goes to a worker process (`pool.rs`, entered through `worker_main`), and every run after a deck that made ngspice call its exit handler goes to a worker process. Vendor models run with `ngbehavior=ltpsa`. `bs-verify`, `bs-models`, `bs-cli` and `src-tauri` call it. It depends on `bs-cols`, `libloading`, `serde` and `serde_json`. Most tests need the ngspice library and skip when they cannot find it. Test it with `cargo test -p bs-ngspice`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: depends on `bs-cols`, `libloading`, `serde` and `serde_json`. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The library, the worker pool and the Windows dialog filter. |
| `tests/` | Integration tests of cancel, stuck runs, workers, budgets and `.spiceinit`. |
