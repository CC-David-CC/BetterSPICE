# bs-cols source (`crates/bs-cols/src/`)

`lib.rs` holds the whole crate. `Scope::open` starts collecting columns on the current thread, `ser` and `de` are the `serde` hooks a result field names with `serialize_with` and `deserialize_with`, `put`, `take` and `get` move columns in and out of the store, and `marker` and `marker_of` build and read the `{"$col": k}` JSON marker. Columns shorter than `MIN_LEN` (64) stay plain arrays. The desktop app's packer in `src-tauri/src/packed.rs` is the caller that takes the columns out. Test it with `cargo test -p bs-cols`.

## Files

| File | What it does |
|---|---|
| `lib.rs` | The `Scope` type, the column store (thread-local), `ser` and `de`, the `$col` marker helpers and the unit tests. |
