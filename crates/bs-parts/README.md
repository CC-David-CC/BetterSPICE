# Part standard crate (`crates/bs-parts/`)

`bs-parts` is the reader and checker of the `.bspart` part format ([BSPART.md](../../docs/BSPART.md)). `load` and `load_with_warnings` parse a part, `validate` checks it against the template of its kind, and `to_bsc_part` maps it to a `.bsc` device type and parameters. bspart 1.2 adds `model.spice.text` (the model text inside the part) and the model-only part (a missing required value is a warning when the part carries its model), and the `generic.subckt` box for a multi-device vendor subcircuit. `quick.rs` fits device parameters from a few datasheet numbers, so the UI (through `bs-wasm`), the command line (`bspice parts quick`) and the MCP tools give the same model. The templates are JSON files from `parts/templates/` that `build.rs` embeds at build time. `bs-models`, `bs-cli` and `bs-wasm` depend on this crate. Run the tests with `cargo test -p bs-parts`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Crate manifest: `serde` and `serde_json` only. |
| `build.rs` | Embeds every template JSON from `parts/templates/` and `parts/templates/ext/` into the crate, skipping an extended template whose kind a top-level one already covers. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The library source: loader and validator, quick model fits, symbol checks, embedded templates. |
| `tests/` | Tests of the loader, the validator and the quick model fits, with `fixtures/`. |
