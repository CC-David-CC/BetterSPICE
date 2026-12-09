# bs-doc source (`crates/bs-doc/src/`)

`lib.rs` declares the three modules. `doc.rs` is the headless `.bsc` document layer: the op parser against the editor's op format, `normalize`, `summary`, the numeric parameters per part type and the part catalog defaults (the two generated tables stay in `crates/bs-cli/src/`). `reroute.rs` is the editor's wire routing for headless edits: the nets of a sheet, the rubber-band route that touches nothing of another net, net-label ties when no route is free, the step-aside of a turn, and splicing a two-pin part into the wire it lands on. `symbols.rs` holds the default pin table read from `docs/SYMBOLS.md` and the `subckt` box layout. Test with `cargo test -p bs-doc`.

## Files

| File | What it does |
|---|---|
| `doc.rs` | Headless `.bsc` document operations, the same op format as the editor, and the summary the agent tools return. |
| `lib.rs` | Library root: the three modules. |
| `reroute.rs` | The editor's wire routing for headless edits (topology, the rubber-band route, label ties, the turn's step-aside, splicing a part into a wire). |
| `symbols.rs` | Default pin positions for a part added headless without `pins`, from `docs/SYMBOLS.md` and the `subckt` box formula. |
| `symbols_golden.json` | IC box pin layouts produced by the TypeScript editor, which a test in `symbols.rs` reproduces. |
