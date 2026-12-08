# bs-verify, engine against ngspice and circuit reports (`crates/bs-verify/`)

Runs a `.bsc` circuit through `bs-engine` and through ngspice (the same netlist, written by `bs_engine::export`), compares the results point by point and classifies them with the tolerances of [ARCHITECTURE.md](../../docs/ARCHITECTURE.md). It is the library behind `bspice verify` and `bspice report`. `verify_file` and `verify_circuit` give a `CircuitResult`, `auto_spec` builds a spec for a circuit that has no `.verify.json` sidecar, `text_table` and `html.rs` print the results, and `report.rs` builds the per-circuit HTML report. The spectrum section of a report uses `src/spectrum.rs`, which only re-exports the engine's one Fourier core, `bs_engine::fourier` (FFT, windows, spectrum, THD): the same code the `.four` analysis and the WASM `fourier(...)` export use, so there is one implementation in Rust. A suite is `verification/circuits/<name>.bsc` plus `<name>.verify.json`. The crate depends on `bs-engine`, `bs-ngspice`, `bs-models`, `serde` and `serde_json`, and `bs-cli` and `src-tauri` call it. The suite tests skip when the ngspice library is missing. Test it with `cargo test -p bs-verify`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: depends on `bs-engine`, `bs-ngspice`, `bs-models`, `serde` and `serde_json`. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | Debug programs for one circuit: deck dump, step trace, timing, DC and gmin probes. |
| `src/` | The comparison, suite, report and HTML modules. |
| `tests/` | Integration tests of the automatic spec and the suite. |
