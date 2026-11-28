# Updater and patch crate (`crates/bs-update/`)

`bs-update` makes, checks and applies update patches, and asks GitHub Releases whether a newer version exists. A patch is a zip of only the changed files with a signed `patch.json` (`src/patch.rs`: `make`, `read`, `apply`, `recover`). The signature is Ed25519 (`src/sign.rs`). The `bs-patch` program (`src/bin/bs-patch.rs`) makes patches on the build PC and, with a patch appended to it, patches an installed copy when run. The `net` feature adds the update check and download (`src/net.rs`: `check`, `download`) and the problem report upload (`src/bugreport.rs`). The desktop app `src-tauri` depends on it with `net`. Test with `cargo test -p bs-update --features net`. Release steps that use it are in [RELEASING.md](../../docs/RELEASING.md).

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Crate manifest: the `net` feature (pulls in `ureq`), `bs-patch` binary, `access-check` example. |
| `build.rs` | Links the Visual C++ runtime statically so `bs-patch` runs on a PC without the redistributable. |

## Folders

| Folder | What it holds |
|---|---|
| `examples/` | `access-check.rs`, a headless check of an installed copy's update access. |
| `src/` | The library and the `bin/bs-patch.rs` program. |
| `tests/` | Tests against a mock server and of patch size and lock rules. |
