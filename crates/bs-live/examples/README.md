# bs-live examples (`crates/bs-live/examples/`)

One command line program. It is the native half of the check that the live view gives the same bits in the desktop app and in the WASM engine. Run it with `cargo run --release -p bs-live --example live_identity -- <cases.tsv>`.

## Files

| File | What it does |
|---|---|
| `live_identity.rs` | Reads a tab-separated case list, drives `bs_live::Session` through the same call schedule the WASM engine gets (`tools/qa/live/lib.mjs`), hashes every answer with FNV-1a over little-endian `f64`s and prints one line per case. It also runs `bs_engine::analysis::tran` for the Simulate comparison. |
