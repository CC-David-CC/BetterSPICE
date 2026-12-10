# Part standard source (`crates/bs-parts/src/`)

The modules of `bs-parts`. `lib.rs` has the `Part` type, `load`, `validate` and `to_bsc_part`. `symbol.rs` parses and checks the `symbol` section of a part and standalone `.bssym` files ([SYMBOL_FORMAT.md](../../../docs/SYMBOL_FORMAT.md)). `templates.rs` exposes the templates that `build.rs` embedded. `quick.rs` fits model parameters from datasheet numbers. Test with `cargo test -p bs-parts`.

## Files

| File | What it does |
|---|---|
| `lib.rs` | Parses `.bspart` JSON (`load`), checks it against its template (`validate`), and maps it to a `.bsc` part (`to_bsc_part`). bspart 1.2: `model.spice.text` (the model inside the part, `file` optional), the model-only part (a missing required value is a warning when the part carries its model) and the `generic.subckt` box. |
| `quick.rs` | Quick models: fits diode, BJT and MOSFET parameters from a few datasheet numbers and gives typical defaults per variant. |
| `symbol.rs` | The `symbol` section of a part: serde types and `validate_symbol`, with the same messages as the editor's audit. |
| `templates.rs` | The part templates embedded from `parts/templates/`, parsed once. |
