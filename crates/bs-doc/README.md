# bs-doc, the headless document layer (`crates/bs-doc/`)

The editor's `.bsc` document operations as a library, called headless by `bspice mcp` and `bspice app`. `doc.rs` applies an op batch (`add`, `wire`, `move`, `rotate`, `mirror`, `set`, `del`, `bypass`, `label`, `probe`, `doc`, `pindir`) to a `serde_json::Value` document, then normalizes it and summarises it. `reroute.rs` keeps the nets through a headless move, rotate or mirror. `symbols.rs` gives a part added without `pins` its layout from `docs/SYMBOLS.md`, and lays out a `subckt` box from its `pinout`. `bs-doc` reads the part parameters with `bs_engine::params::part_value` and the bus-name rule with `bs_engine::hier::is_bus_name`, so it depends on `bs-engine` next to `serde`, `serde_json` and `regex`. `bs-cli` re-exports the three modules (`bs_cli::doc`, `bs_cli::reroute`, `bs_cli::symbols`, and the same paths under `crate::`), so the CLI, the MCP server, the agent hub and the desktop app keep every existing path. Test it with `cargo test -p bs-doc`.

The two generated tables `doc.rs` embeds stay in the folder their generators write, `crates/bs-cli/src/param_kinds.json` and `crates/bs-cli/src/add_defaults.json`; `doc.rs` reads them with a relative `include_str!`, so there is one copy and no generator or UI change.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: `bs-engine`, `serde`, `serde_json`, `regex` and `workspace-hack`. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The three modules, `lib.rs` and the symbol table data file. |
