# bs-engine, the simulation engine (`crates/bs-engine/`)

The simulation core of BetterSPICE: pure Rust, no unsafe code, and it builds for `wasm32-unknown-unknown`. It reads a `.bsc` circuit, builds the nets from geometry, checks it and solves it with modified nodal analysis, Newton iteration and an adaptive transient. The entry points are `bs_engine::load` and `load_path` (parse, net list and checks, in `lib.rs`), `analysis::op`, `analysis::tran`, `analysis::ac`, `analysis::dc_sweep` (batch analyses), `Live` (the stepping engine of the live view), `noise`, `pz` and `loopgain` (small-signal analyses), `tolerance` and `measure`, and `to_spice` (ngspice netlist export, used for verification). Every problem it finds is a `Diag` with a message and a one-line fix. All transcendental functions go through `math.rs`, which calls [pxfm-fma](../pxfm-fma/) and the `pxfm` crate, so results have the same bits on every platform and in the live view. The contract is in [ARCHITECTURE.md](../../docs/ARCHITECTURE.md) and [DEVICES.md](../../docs/DEVICES.md). `bs-cli`, `bs-import`, `bs-live`, `bs-models`, `bs-verify`, `bs-wasm` and `src-tauri` depend on it. It depends on `bs-cols`, `pxfm`, `pxfm-fma`, `serde` and `serde_json`, and on `rhai` for the `ctrl` part when the default feature `script` is on. Test it with `cargo test -p bs-engine`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: dependencies and the `script` feature that pulls in Rhai for the `ctrl` part. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | Small programs for profiling, sweeping and debugging the engine on circuit files. |
| `src/` | The engine: circuit model, solver, analyses, export and the device models. |
| `tests/` | Integration tests: devices against hand calculations, the live view, diagnostics, export and odd inputs. |
