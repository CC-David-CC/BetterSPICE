# Updater examples (`crates/bs-update/examples/`)

Needs the `net` feature: `cargo run -p bs-update --features net --example access-check -- <dir>... --platform P --as-version V`.

## Files

| File | What it does |
|---|---|
| `access-check.rs` | Runs the app's own update code with no window against the real server, to see whether an installed copy's update access works. It never prints the token. Options `--download` and `--apply` fetch and apply the package. |
