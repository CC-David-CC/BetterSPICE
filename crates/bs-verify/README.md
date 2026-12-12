# bs-verify, engine against ngspice and circuit reports (`crates/bs-verify/`)

Runs a `.bsc` circuit through `bs-engine` and through ngspice (the same netlist, written by `bs_engine::export`), compares the results point by point and classifies them with the tolerances of [ARCHITECTURE.md](../../docs/ARCHITECTURE.md). It is the library behind `bspice verify` and `bspice report`. `verify_file` and `verify_circuit` give a `CircuitResult`, `auto_spec` builds a spec for a circuit that has no `.verify.json` sidecar, `text_table` and `html.rs` print the results, and `report.rs` builds the per-circuit HTML report. The spectrum section of a report uses `src/spectrum.rs`, which only re-exports the engine's one Fourier core, `bs_engine::fourier` (FFT, windows, spectrum, THD): the same code the `.four` analysis and the WASM `fourier(...)` export use, so there is one implementation in Rust. A report's Spectrum section labels its FFT tiles **THD (windowed FFT)** and **THD+N (windowed FFT)** and prints the named measurement's own value as **Coherent THD (measurement)**: the measurement's last whole periods rather than the FFT window, so the report shows both methods with their labels. A suite is `verification/circuits/<name>.bsc` plus `<name>.verify.json`. The crate depends on `bs-engine`, `bs-ngspice`, `bs-models`, `serde` and `serde_json`, and `bs-cli` and `src-tauri` call it. The suite tests that need ngspice start with `bs_ngspice::require_ngspice!`: without the library they print a `SKIPPED` line, and under `BS_REQUIRE_ALL=1` the skip fails the test. Test it with `cargo test -p bs-verify`.

The analyses a sidecar may name are `op`, `tran`, `ac`, `dc`, `noise`, and the scalar analyses `tf`
(`gain`, `input_impedance`, `output_impedance` against ngspice `.tf`), `four` (`H1`..`HN`,
phases above the magnitude floor and `THD` against ngspice's `fourier` table of the same
transient) and `sens` (every sensitivity row both simulators compute against ngspice `.sens`;
a row ngspice cannot compute is a `knownDifferences` entry with its proof, never a loosened
tolerance). The rows, tolerances and sidecar JSON are in
[docs/VERIFICATION.md](../../docs/VERIFICATION.md#analyses-rows-and-tolerances). `tf` is covered both by a
controlled-source stage (`verification/circuits/tf_opamp.bsc`) and by the built-in 3-pin op-amp part
(`tf_opamp_device.bsc`). A `.sens` instance parameter is matched to ngspice's `<part>_<param>` vector
(`<part>_m` for the multiplier) and a model parameter to `<part>:<param>`. The `four`
comparison drives ngspice through `bs_ngspice::Session` (shared-library ngspice does not execute a
`.four` card), and `tf` / `sens` read ngspice's `tf1` / `sens1` plots through the same bridge.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: depends on `bs-engine`, `bs-ngspice`, `bs-models`, `serde` and `serde_json`. |
| `src/lib.rs` | `Spec` / `AnalysisSpec` (the sidecar), `verify_file` / `verify_circuit`, the compare rules and the `tf` / `four` / `sens` runs. |
| `src/suite.rs` | `expect`, reference netlists, `EngineRun` (the engine-only result of each analysis) and the noise comparison. |
| `src/decks.rs` | The ngspice decks `bspice verify` writes for other tools, one per analysis. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | Debug programs for one circuit: deck dump, step trace, timing, DC and gmin probes. |
| `src/` | The comparison, suite, report and HTML modules. |
| `tests/` | Integration tests of the automatic spec and the suite (including the `tf` / `four` / `sens` run tests). |
