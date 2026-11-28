# bs-live, the native live engine (`crates/bs-live/`)

The live engine of the desktop app run natively, for circuits too heavy for the WebAssembly build. `Session` in `src/lib.rs` holds one `bs_engine::Live` and answers the same calls as the WASM `Engine` of [bs-wasm](../bs-wasm/), so the live view behaves the same on both. Each call is an operation name plus a JSON body, and the reply is one binary buffer: a JSON header, then `f64` numbers (scope rows, logic-analyzer edges, digital edges, the operation's own numbers). `go` makes the session run on its own clock through `Session::tick`, and the page fetches what built up with `pull`. `src-tauri/src/live_native.rs` runs one session per live engine on its own thread and carries the calls over a URI scheme, and `ui/src/engine/live/native.ts` is the page side. The crate depends on `bs-engine` and `serde_json`. The example `live_identity` drives a session and the WASM schedule the same way and hashes every answer. Test it with `cargo test -p bs-live`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: depends on `bs-engine` and `serde_json`. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | `live_identity.rs`, the native side of the live identity checks. |
| `src/` | The crate source, `lib.rs`. |
