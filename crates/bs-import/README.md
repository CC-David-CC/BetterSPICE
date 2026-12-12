# Schematic importer crate (`crates/bs-import/`)

`bs-import` opens schematics from other tools as BetterSPICE `.bsc` circuits. It reads KiCad (`.kicad_sch`), EasyEDA Pro (`.epro`, `.eprj`, `.epro2`), Altium (`.SchDoc`, `.PrjPcb`), LTspice (`.asc`), Multisim and plain SPICE netlists. Each reader fills a neutral `ir::Ir`, `netlist.rs` builds the nets from the geometry, `matcher.rs` maps each symbol to an engine device, and `emit.rs` writes the `.bsc` with an import report. The entry points are in `src/lib.rs`: `read_ir`, `read_circuit`, `import` and `import_ir`. `pile.rs` sorts a pile of files a user drops (a maker's zip, a model, its `.asy`, a folder) into model / symbol / schematic, so the model import (`bspice models import`) and the schematic importer each name the door that reads the file. `modelsym.rs` converts the maker's `.asy` in memory for that import. The crate needs `bs-engine` for tests only. `bs-cli` (`bspice import`), `bs-wasm` (the web app) and `src-tauri` (the desktop app) depend on it. The format notes are in [IMPORT.md](../../docs/IMPORT.md). Run the tests with `cargo test -p bs-import`.

The EasyEDA Pro V3 (`.epro2`) reader is also the reference for the writer `bspice export-easyeda` (`crates/bs-cli/src/export_easyeda.rs`): the exported project is read back with `read_ir` and compared with the circuit's netlist on every example (`crates/bs-cli/tests/export_easyeda.rs`), and the full `bspice import` round trip is compared too. That round trip drops a part whose type `data/symbols.json` knows only at the editor's default pin count (the parameter-driven `mcu`, `ctrl`, `fsm`, `dac`, `tff` and similar kinds). The export names those parts, and their type, variant, parameters and connections are intact in the `.epro2`.

`kicad.rs` is also the reference for the KiCad writer on the way out (`bspice export-kicad`, `crates/bs-cli/src/kicad_export.rs`): the writer's file version, symbol placement and pin transform are the ones this reader reads, so an exported schematic read back with KiCad's own `kicad-cli sch export netlist` must give the circuit's netlist. The writer's symbols are embedded copies with the library's pin numbers and positions. The reader's geometry and transform need nothing new for them, and a re-export through `kicad-cli` gives the circuit's netlist with 0 differences. The full `bspice import` round trip also keeps the connectivity and values (0 differences), but it boxes a part drawn with a `Simulation_SPICE` symbol and loses its source type (`Simulation_SPICE:VSIN` on `examples/op-amp-circuits/inverting-amplifier.bsc`), so a re-export draws that part as a generated symbol.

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
