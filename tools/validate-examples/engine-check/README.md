# Engine check program (`tools/validate-examples/engine-check/`)

`main.rs` is a small Rust program that checks example circuits against the real engine. For each file given it runs `bs_engine::load` and `bs_engine::validate`, then (unless `--no-tran`) a transient with the file's `sim.simulate` stop and maximum step through `bs_engine::analysis::tran`. It prints the diagnostics and the minimum and maximum of each labelled net over the last 20 % of the run. It has no `Cargo.toml` here on purpose: [engine-check.mjs](../engine-check.mjs) writes a temporary crate that depends on `bs-engine` and builds this file as its `main.rs`. Run `node tools/validate-examples/engine-check.mjs [--no-tran] [files...]`.

## Files

| File | What it does |
|---|---|
| `main.rs` | The program: load, validate and transient of each example, with a one-line result per file. |
