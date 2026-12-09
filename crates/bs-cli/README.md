# Command line, MCP server and agent hub crate (`crates/bs-cli/`)

`bs-cli` builds the `bspice` program and the `bs_cli` library. The program (`src/main.rs`) runs the analyses (`op`, `tran`, `ac`, `dc`, `noise`, `pz`, `loopgain`, `tf`, `sens`, `four`), the derating and smoke report (`derate`), `render`, `export-spice`, `export-faust` (a Faust program of an audio circuit), `verify-faust` (each Faust export against the engine), `report`, `import`, `parts`, `models`, `verify`, `test` (design checks with JUnit output for CI), `app` (one command per agent tool, with the same arguments as the MCP tools; `fmea` is the failure analysis, one fault at a time and then the cascade an overstressed part starts), `mcp` (an MCP server over stdio, whose `simulate` and `run_analysis` tools take the same analysis names, `tf`, `sens` and `four` included) and `serve` (a relay for the browser UI). The library holds the pieces that the desktop app (`src-tauri`) shares: the engine adapter `sim.rs`, the agent control API in `hub.rs`, document operations in `doc.rs`, the drawing-quality gate in `drawing.rs` and the schematic renderer in `render.rs`. It depends on `bs-engine`, `bs-ngspice`, `bs-models`, `bs-parts`, `bs-import`, `bs-verify` and `bs-cols`. Only `src-tauri` depends on it. The agent API is described in [AGENT_API.md](../../docs/AGENT_API.md). Run the tests with `cargo test -p bs-cli`.

`bspice derate` (MCP `get_derating`) is the derating and smoke report: every non-ground part against every rating its kind carries, the worst peak over the run as a percent, PASS / DERATE / SMOKE at the limit (80 % by default), and the parts with no rating or not checked. The figures are `bs_engine::stress::derate`'s; `sim.rs` holds `derate_path` / `derate_in` and the JSON, text and HTML renderers; the report section is in `bs-verify`. Shape, states and exit codes: [AGENT_API.md, Derating and smoke report](../../docs/AGENT_API.md#derating-and-smoke-report); the rating keys: [DEVICES.md](../../docs/DEVICES.md#ratings-and-the-derating-report).

`bspice app fmea` (MCP `fmea`, `fmea_doc` in `src/mcp.rs`) is the failure analysis: stage 1 runs the nominal analysis and then one fault per failure mode, and stage 2 derates each faulted circuit and applies the overstress failure mode of every part the fault destroyed, then runs again. `--max-depth N` (`maxDepth` in the MCP tool) is the number of cascade steps after the first fault, default 3 and 0 for stage 1 alone; each row carries a `cascade` list, severity 3 is destructive, a chain cut at the limit gets a `W_CASCADE_DEPTH` warning naming the next part and the argument to raise, and the cascade analyses count into the 2000-run limit as an upper bound. With `--mission-hours T` (`missionHours`) the result gains the stage-3 `probability` block (the system figure over the mission, the counted-rate rule, the per-part table) and the CSV a last `pFail` column. E4b adds `--temperature C` (the Arrhenius mission temperature, Ea by kind from the failure-mode table, reference 40 C), `--rate-spread F` (an input bracket factor from 1 up; 1 is off, and it is never a confidence interval) and `--structure <json|@file|key=value>` (`{groups: [{parts, k?}]}`, groups in parallel or k-of-n in series with the unnamed parts), plus the ranked Birnbaum `importance` list, the report's top-contributor table, and the `birnbaum`/`importanceRank` CSV columns before the last `pFail`. Shape and arguments: [AGENT_API.md, Failure analysis](../../docs/AGENT_API.md#failure-analysis-fmea).

## Hierarchical SPICE export (`export-spice --hier`, MCP `export_spice`)

`bspice export-spice <file.bsc> [--hier] [-o out.cir]` writes the ngspice netlist; flat is the default and byte-identical to earlier releases. `--hier` (P17) keeps the sheets: one `.subckt` per distinct sheet content, one `X` line per placement, a global label or power flag used inside a sheet as an extra port `G_<name>`, no `.global`, and the flat CLI deck shape (no analysis lines and no `.end`). A circuit Simulate would run on the accurate (vendor-model) deck is refused with `E_MODEL`, naming each part and its model; export that one flat. Code: `cmd_export_spice` in `src/main.rs`, `export_spice_path_with` / `hier_deck_of` in `src/sim.rs`, the writer in `bs_engine::export_hier::to_spice_hier`.

The MCP tool `export_spice` takes `{path, hier?}` (`hier` default false), reads the `.bsc` file on disk (never the open document) and returns `{path, hier, netlist, mode}` (`mode` is `"headless"`); `bspice app export-spice --path f.bsc [--hier]` prints the same JSON. A vendor-model circuit is refused the same way. It is a read-only tool, so it works without a window.

## Measurements

The MCP `measure` tool, `bspice app measure` and `bspice test` judge named measurements on a run (docs/AGENT_API.md, Measurements). Besides the time and AC kinds, `thd` and `thdn` are period-locked Fourier measurements: the required fundamental `f0` in hertz, the highest harmonic `harmonics` (1 to 50, default 9, `thd` only), the whole periods at the end of the run `periods` (default 1) and an optional settling time `settle`. The values are percentages (`unit: "%"`), and the tool's answer adds `diags`, the Fourier guards `W_FOUR_WINDOW` (the run does not reach the window; `apply.stop`) and `W_FOUR_STEP` (the samples are too coarse for the harmonics asked; `apply.maxStep`) for the UI's one-click fix. The kinds, the values and the guards are in `bs-engine`'s `measure` module. `bspice test` and the tolerance analysis size an absent transient stop and step from those definitions and refuse a saved stop that is too short for the window (`src/test_cmd.rs`, `src/tol_cmd.rs`); the tolerance answer also carries a `W_FOUR_STEP` when the step given is coarser than the guard's bound.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Crate manifest: the `bspice` binary, the `bs_cli` library, features `engine` and `spice-export`. |
| `build.rs` | Links the Visual C++ runtime statically so `bspice.exe` runs on a fresh Windows. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | `ipc_bridge.rs`, a stdin and stdout bridge that the browser QA scripts use in place of the desktop app. |
| `skills/` | The `betterspice` agent skill that `bspice mcp` serves (see `src/mcp_skills.rs`). |
| `src/` | The program and library source. |
| `tests/` | End-to-end tests of the binary and reference comparisons against ngspice, with `fixtures/`. |
