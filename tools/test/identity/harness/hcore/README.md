# Identity harness core crate (`tools/test/identity/harness/hcore/`)

`hcore` depends on `bs-engine` (path set per build by `identity.py`, without default features, with the `script` feature) and `serde_json`. `tran_case(json, stop, max_step)` loads a circuit and runs `bs_engine::analysis::tran`. `live_case(json, total, chunks)` steps the live engine in chunks. Both fold every time point and every value into an FNV-1a hash (`fnv`, `fnv_bytes`) and return it as text, or a `LOADERR` line when the circuit does not load. [hnative](../hnative/README.md) calls these functions.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | The crate manifest with the `bs-engine` path placeholder. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The source folder with `lib.rs`. |
