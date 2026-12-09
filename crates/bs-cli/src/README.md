# Command line source (`crates/bs-cli/src/`)

`main.rs` parses the command line, checks every option against a per-command list (a typo such as `--stp` is an error) and dispatches to `cmd_*` functions or to the modules below. `lib.rs` exports the modules that the desktop app shares. The MCP server (`mcp.rs`) and `bspice app` (`app_cmd.rs`) both call `Session::call_tool`, which forwards to the running app through the hub (`hub.rs`) or runs headless with `doc.rs` and `sim.rs`. Test with `cargo test -p bs-cli`.

## Files

| File | What it does |
|---|---|
| `add_defaults.json` | Generated id prefix, default variant, parameters and pins per part type, for a part added without them. |
| `app_cmd.rs` | `bspice app ...`: drives the running window from a shell, one command per MCP tool. |
| `bom.rs` | `bspice bom` and the MCP `get_bom` tool: the bill of materials, one row per group of identical parts, the sheets flattened with their designators, the parts that are not real left out by the written rule of its module docs (gnd, labels, probes, net ties, ideal sources), and the part number / manufacturer / package from the shipped `parts/` library. |
| `diag.rs` | Diagnostics as JSON in the shape of `bs_engine::Diag`. |
| `doc.rs` | Headless `.bsc` document operations, the same op format as the editor. |
| `drawing.rs` | The drawing-quality gate for agents: library symbols, wires instead of label ties, no shorts. |
| `examples.rs` | Finds and lists the example circuits. |
| `fsx.rs` | Text file reading and writing with clear errors, shared by the CLI, MCP and the app. |
| `hub.rs` | The agent control API core (JSON-RPC 2.0 over a local WebSocket), shared by the app and the relay. |
| `import_cmd.rs` | `bspice import`: schematics and netlists to `.bsc` with an import report. |
| `lib.rs` | Library root: the shared modules. |
| `main.rs` | The `bspice` program: argument parsing and command dispatch. |
| `mcp.rs` | `bspice mcp`: the MCP server over stdio, with the tool list, the dispatch, file uploads (`content`/`base64` + `name` decoded into a private temp directory with a 20 MiB cap, the plain-name and extension rules), the task support (`params.task`, `tasks/get`, `tasks/result`, `tasks/cancel`: one worker thread per task, a shared stdout writer, ttl and concurrency limits) and MCP elicitation (the stdin reader thread and pending-request map, the client capability, `Session::elicit`, and the missing-circuit / overwrite / app-edit questions). |
| `mcp_skills.rs` | Serves the agent skills through the MCP skills extension, with a SHA-256 for each file. |
| `model_symbol.rs` | What a catalog model draws beyond its generated box (P13, P23): `lookup` (its LTspice symbol, else the resistors of a passive network), `for_id` for the desktop library and Assign model, `attach` for `add_part`. |
| `models_cmd.rs` | `bspice models ...`: the vendor model pipeline from `bs-models`. |
| `ngloop.rs` | Loop gain in ngspice by double injection, for vendor-model circuits and as a reference for the engine. |
| `ngnoise.rs` | ngspice `.noise` and `.pz` on a circuit's deck, for vendor-model circuits and as a reference. |
| `ngspice.rs` | `run_ngspice`: runs a netlist in ngspice and returns the vectors in engine shapes. |
| `param_kinds.json` | Generated list of numeric parameters per part type and the keys that hold text. |
| `parts_cmd.rs` | `bspice parts list`, `show`, `new`, `quick` and the matching MCP tools. |
| `placement.rs` | Placement rules for a catalog model added headless, the same as the app applies (including its LTspice symbol and the resistors of a passive network). |
| `probenames.rs` | Maps a probe's own and automatic names to engine signal names for the agent tools. |
| `relay.rs` | `bspice serve`: the control API relay for the browser UI in dev mode. |
| `reroute.rs` | The editor's wire routing for headless edits (port of `ui/src/editor/docops.ts`): nets of a sheet, the rubber-band route that touches nothing of another net, net-label ties when no route is free, the step-aside of a turn, and splicing a part into the wire it lands on. `doc.rs` move, rotate, mirror and add use it so a headless edit keeps the same nets as the same edit in the window. |
| `render.rs` | Headless schematic picture as PNG, drawn with `tiny-skia`. |
| `report.rs` | `bspice report`: the schematic picture plus the verification report. |
| `sim.rs` | The engine adapter: JSON in, JSON out, used by the CLI, MCP and the app's `simulate`. |
| `symbols.rs` | Default pin positions for a part added headless without `pins`. |
| `symbols_golden.json` | IC box pin layouts produced by the TypeScript editor, which a test in `symbols.rs` reproduces. |
| `tempsweep.rs` | Temperature sweeps and corners for the analysis commands and `temp_sweep`. |
| `test_cmd.rs` | `bspice test`: simulates each circuit, judges its saved named measurements and writes JUnit XML for CI. |
| `textout.rs` | Pretty JSON and CSV result text built in parallel pieces, byte for byte the serial output. |
| `threads.rs` | The Threads setting applied to the engine's parallel jobs and ngspice's OpenMP threads. |
| `tol_cmd.rs` | Headless `tolerance` and `measure` tools and the named measurements. |
