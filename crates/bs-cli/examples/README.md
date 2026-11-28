# Command line examples (`crates/bs-cli/examples/`)

## Files

| File | What it does |
|---|---|
| `ipc_bridge.rs` | A bridge for the browser QA scripts: reads one JSON request on stdin (`simulate` or `model_text`), runs the same library functions the desktop app's commands call, and writes the reply on stdout, with no window. Run with `cargo run -p bs-cli --example ipc_bridge`. |
