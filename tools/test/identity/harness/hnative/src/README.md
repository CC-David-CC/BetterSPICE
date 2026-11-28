# Identity harness runner source (`tools/test/identity/harness/hnative/src/`)

`main.rs` is the whole binary of [hnative](../README.md): it parses the case list, calls `hcore::tran_case` or `hcore::live_case` for each row and prints one line per case. It has no tests of its own. The identity check that runs it is `python tools/test/identity.py`.

## Files

| File | What it does |
|---|---|
| `main.rs` | The `main` function: read the list, run each case `reps` times, print hash and timings. |
