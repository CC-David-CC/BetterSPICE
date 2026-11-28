# Model library unzip tool (`crates/bs-unzip/`)

`bs-unzip` unpacks the model library zip inside the Windows setups. Windows' own `tar.exe` converts each name to the system code page, skips names that do not fit and cannot write paths over 260 characters. This program writes every name as it is in the zip, through a `\\?\` path, and counts every failure. Usage: `bs-unzip <zip> <dest> [--strip N]`. The NSIS script `scripts/installer/model-library.nsi` bundles and calls it. It depends only on the `zip` crate and links the Visual C++ runtime statically (`build.rs`), because the setup may run on a PC without the redistributable. Build it with `cargo build -p bs-unzip --release`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Crate manifest: the `zip` crate with deflate, and `static_vcruntime` as a build dependency. |
| `build.rs` | Links the Visual C++ runtime statically (a no-op on other targets). |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The program: `main.rs`. |
