# Identity harness core source (`tools/test/identity/harness/hcore/src/`)

The whole library is `lib.rs`: the hash helpers and the two case runners of [hcore](../README.md). It is built only through the harness workspace in the parent folders, and there is no test of its own. The check that uses it is `python tools/test/identity.py`.

## Files

| File | What it does |
|---|---|
| `lib.rs` | `tran_case`, `live_case` and the FNV hash helpers. |
