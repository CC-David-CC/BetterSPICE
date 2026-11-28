# Schematic importer crate (`crates/bs-import/`)

`bs-import` opens schematics from other tools as BetterSPICE `.bsc` circuits. It reads KiCad (`.kicad_sch`), EasyEDA Pro (`.epro`, `.eprj`, `.epro2`), Altium (`.SchDoc`, `.PrjPcb`), LTspice (`.asc`), Multisim and plain SPICE netlists. Each reader fills a neutral `ir::Ir`, `netlist.rs` builds the nets from the geometry, `matcher.rs` maps each symbol to an engine device, and `emit.rs` writes the `.bsc` with an import report. The entry points are in `src/lib.rs`: `read_ir`, `read_circuit`, `import` and `import_ir`. The crate needs `bs-engine` for tests only. `bs-cli` (`bspice import`), `bs-wasm` (the web app) and `src-tauri` (the desktop app) depend on it. The format notes are in [IMPORT.md](../../docs/IMPORT.md). Run the tests with `cargo test -p bs-import`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Crate manifest: `serde`, `serde_json`, `miniz_oxide` and `regex`, with `bs-engine` for tests only. |

## Folders

| Folder | What it holds |
|---|---|
| `data/` | `symbols.json`: pin names and grid offsets of every BetterSPICE symbol, generated from the editor. |
| `examples/` | Developer programs that dump, compare and count what the readers find. |
| `src/` | The readers, netlisting, matching and emitting code. |
| `tests/` | Integration tests and their `fixtures/`. |
| `tools/` | The generator for `data/symbols.json`. |
