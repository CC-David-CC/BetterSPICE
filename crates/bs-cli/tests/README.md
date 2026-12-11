# Command line tests (`crates/bs-cli/tests/`)

Tests that need ngspice start with `bs_ngspice::require_ngspice!()`: without the library they print SKIPPED, and under `BS_REQUIRE_ALL=1` they fail. Tests that need `kicad-cli` (the KiCad export's round trip) skip the same way when the tool is missing; they find it through `BSPICE_KICAD_CLI`, then `PATH`, then the newest `C:\Program Files\KiCad\*`. The gated corpus round trip (`BSPICE_KICAD_ALL=1`) fails instead of skipping when the tool is missing, because that run explicitly asks for the corpus proof.

Tests of the `bspice` program and the `bs_cli` library. Tests that compare with ngspice skip themselves when the ngspice library is missing. Run all with `cargo test -p bs-cli`. Add `-- --nocapture` to see the comparison tables.

## Files

| File | What it checks |
|---|---|
| `app_cli.rs` | Every `bspice app` command runs headless and forwards to a fake app, auth failure, a relay without a window, and that each MCP tool has a command and a test. |
| `cli.rs` | The binary end to end: validate, tran, render, MCP handshake and the control API hub. |
| `design_checks.rs` | `bspice test` (gate V35): a failing design check exits 1 with one JUnit failure naming value and limit, passing checks exit 0, an unsimulatable circuit is an error testcase. |
| `deck_allowlist_examples.rs` | Every example's ngspice deck (as `bspice export-spice` writes it, the deck Simulate and Verify run) passes the deck allowlist whole: no line is left out. Four worker threads. `BS_ALLOWLIST_REPORT=<file>` writes every left-out line. |
| `export_kicad.rs` | `bspice export-kicad`: the exported schematic read back with KiCad's own command line (`kicad-cli sch export netlist`, `kicad-cli sch erc`) on the five reviewed examples (0 netlist differences by `.bsc` designator through the reference mapping, no annotation warning on stdout or stderr, one `lib_symbol_issues` warning per generated symbol and no other ERC warning), every pin's stub checked with the importer's reader and transform, the command end to end, and with `BSPICE_KICAD_ALL=1` every example's netlist against the circuit's. |
| `fmea_timeout.rs` | An `fmea` call's `timeout` stops only that call's analyses: the call still answers its exact timeout error while a concurrent M1 task and a second `fmea` task finish normally, through a real `bspice mcp` child. |
| `fuse_parts_datasheet.rs` | Library fuse and resettable fuse parts reach their datasheet opening-time points within the stated tolerance. |
| `geometry_nets_headless.rs` | Headless move, rotate, mirror and add keep every net, as the editor does: a turned series part is not shorted, a rubber-band wire never runs along another net, a flip never lands a pin on another net, four turns are the identity, a part added onto a wire goes in series. Nets read by the engine's netlister. |
| `hd_cli.rs` | Command line behaviours checked against the docs, such as SI suffixes in `parts quick`. |
| `large_deck_budget.rs` | One plain operating point of a large linear deck loads, checks and solves once: a generated 20 000-resistor chain's `bspice op` carries all 20 002 nets and its median release run stays under 300 ms (about 390 ms before the duplicated load work and the result's `serde_json::Value` tree were removed). `#[ignore]`d for its size, so cargo-quick never runs it; the weekly tier entry `large-linear-op-budget` does. |
| `loopgain_ref.rs` | The loop gain analysis against a hand-derived result and against ngspice with Middlebrook injections. |
| `mcp_canaries.rs` | Text from circuits, part and symbol files, models, examples and imported files comes back from every MCP tool family inside the data marker (`<untrusted-data>`), cannot close it early, is capped in length, and nothing it asks for happens. |
| `mcp_elicit.rs` | MCP elicitation (M2, M2b): the server asks the user mid-call through a real `bspice mcp` child: the client capability in both protocol eras, the old eras' `elicitation/create` requests with the missing-path, overwrite and confirm questions, accept, decline, cancel and timeout, the flat form schema, the 2026-07-28 delivery (the `InputRequiredResult` reply answered by a retry's `inputResponses`, T1-T10, including the task-augmented call and `-32021`), and a client without the capability getting today's error. |
| `mcp_tasks.rs` | MCP tasks (M1): the task capability and the eight optional tools, CreateTaskResult, `tasks/get`/`result`/`cancel`, status notifications, ttl expiry, the finished-task bound, the newer plain result not being replaced by an older task result, plain calls answered during a task, and (M1b) the `fmea` task being the plain call with no session result, through a real `bspice mcp` child. |
| `mcp_upload.rs` | MCP file uploads (M3): the wire contract for `content`/`base64` + `name` on the seven tools, the size/name/type/UTF-8 refusals, the temp cleanup and the path-form parity, through a real `bspice mcp` child. |
| `noise_pz_ngspice.rs` | The engine's noise and pole-zero analyses against ngspice on the same circuits. |
| `ngspice_budget.rs` | The ngspice wrapper keeps its result reading linear in the number of vectors: a generated 20 000-resistor chain's `.op` through `bspice ngspice` prints all 20 002 vectors and finishes under 3 s in a release build. `#[ignore]`d for its run time and memory, so cargo-quick never runs it; the weekly tier entry `ngspice-chain-20000-budget` does. |
| `p2_ngspice.rs` | Junction self-heating and per-source AC magnitude against ngspice. |
| `parity_docops.rs` | Audit item 1.6: the headless document ops (`bs-doc`) give every document of `tests/fixtures/parity-docops.json`, the file the editor's `docops.ts` is checked against in `ui/tests/parity-docops.test.mjs`. |
| `p23_symbols.rs` | `bspice app --file` add-part on a scratch catalog: a library model with an `.asy` writes its symbol, `symPins`, pin points and `symbols` entry into the circuit; a passive network gets `p.res` (P23). |
| `model_import.rs` | Model import, first slice: the hermetic maker-like pile (`tests/fixtures/model-import/`) becomes a `.bspart` (`bspice models import`), the part validates and has no machine path, `--place` writes `p.model` / `p.modelText` / `p.pinmap` / symbol / `symPins` into a `.bsc`, `--save` and `--out` refuse an existing file without `--replace`, nothing is written without an option, the classifier cases (`1N4148` stays a diode, E C B maps, a complex subckt is a box), the refusals, and the `bspice import` hints. The real Diotec zip and four catalog models are gated on `local-tests.txt` / the installed model library and skip loudly. |
| `model_import_mcp.rs` | The MCP `import_model` tool through a real `bspice mcp` child: the tool schema, `paths`, an uploaded zip and an uploaded `.lib`, the `-32010` refusal with `data.diags`, and `save` / `replace`. |
| `probe_colour_headless.rs` | A probe added headless gets the first free trace colour and removing a probe recolours no other. |
| `temp_sweep.rs` | The circuit temperature against ngspice and the `--temp` and `--corners` options. |
| `vendor_budget.rs` | The accurate (vendor-model) deck build stays linear in the number of parts: a generated 2 000-stage vendor board's `.op` through `bspice op` keeps all 4 001 net names (4 000 nodes and ground), 4 000 currents and 2 000 vendor instances and finishes under 4 s in a release build. `#[ignore]`d for its run time, so cargo-quick never runs it; the weekly tier entry `vendor-board-2000-op-budget` does. |
| `task_cancel_owners.rs` | `tasks/cancel` stops a task's own runs and no other task's for `tolerance`, `temp_sweep`, `get_report` and `verify_circuit`, the batches they spread over their own threads included: two tasks of one tool work, one is cancelled and its worker logs that its work ended within the stated bound while the other finishes with its own result, through a real `bspice mcp` child. For `verify_circuit` the bound is derived from the same run, a third of the ngspice reference time the cancelled task had left (at most 2 s, and the run must measure at least 1.5 s of leftover), never a fixed reference length. |

## Folders

| Folder | What it holds |
|---|---|
| `fixtures/` | Small `.bsc` circuits used by the tests, including `loopgain/` and `noisepz/` sets. |
