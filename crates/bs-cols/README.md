# bs-cols, number columns of large results (`crates/bs-cols/`)

A small crate with one source file. A transient result is a time axis and one column of numbers per signal. As `serde_json::Value` every number costs 32 bytes, four times its 8 bytes, so a large result would not fit in memory while it passes through several Values. While a `Scope` is open on the current thread, columns marked with `bs_cols::ser` and `bs_cols::de` serialise as a `{"$col": k}` marker and their numbers go into a store that the desktop app packs straight into the page's buffer. With no scope open (the CLI, MCP, the tests, the WASM engine) a column is a plain number array. `bs-engine` and `bs-ngspice` mark their result columns with it, and `bs-cli` and `src-tauri` open the scope and take the columns. It depends only on `serde` and `serde_json`. Test it with `cargo test -p bs-cols`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: the crate depends on `serde` and `serde_json` only. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The crate's single module, `lib.rs`. |
