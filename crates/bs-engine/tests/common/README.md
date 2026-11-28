# bs-engine test helpers (`crates/bs-engine/tests/common/`)

The shared module of the integration tests. Test files include it with `mod common;`.

## Files

| File | What it does |
|---|---|
| `mod.rs` | `read` and `load_file` for `tests/circuits`, `net` and `net_unchecked` to build a circuit from a compact part list, and measurement helpers (`v`, `close`, `wave`, `wave_at`, `rising_crossings`, `avg_between`). |
