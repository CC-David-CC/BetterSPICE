# Identity harness (`tools/test/identity/harness/`)

This is a small Cargo workspace that [identity.py](../../identity.py) builds against two commits of `bs-engine` and runs on the lists next to it (`quick.tsv`, `full-long.tsv`). `hcore` has two functions, `tran_case` and `live_case`, that run a circuit through the engine and return a hash of every number it produces. `hnative` is the command line around it: `hnative <cases.tsv> [reps]` prints, per case, the hash and the median time. If two builds print the same hash, their results are bit for bit identical. The engine path in `hcore/Cargo.toml` is a placeholder (`{ENGINE}`) that `identity.py` fills in for each build. Run the check with `python tools/test/identity.py --ref <release tag> --list quick`.

## Files

| File | What it does |
|---|---|
| `Cargo.lock` | Locked dependency versions of the harness workspace. |
| `Cargo.toml` | The workspace manifest with the members `hcore` and `hnative` and the release and profiling profiles. |

## Folders

| Folder | What it holds |
|---|---|
| `hcore/` | The library crate that runs a case and hashes the result. |
| `hnative/` | The binary crate that reads a case list and prints hashes and timings. |
