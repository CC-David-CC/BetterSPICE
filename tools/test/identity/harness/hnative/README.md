# Identity harness runner crate (`tools/test/identity/harness/hnative/`)

`hnative` is the binary of the identity harness. It depends on [hcore](../hcore/README.md). `hnative <cases.tsv> [reps]` reads a tab-separated list (`kind`, `path`, `stop`, `max_step`, where `kind` is `tran` or `live`), runs each case `reps` times through `hcore::tran_case` or `hcore::live_case`, and prints the kind, path, result hash, median time and all times. `identity.py` runs it for each build and compares the hashes.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | The crate manifest: depends on `hcore`. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The source folder with `main.rs`. |
