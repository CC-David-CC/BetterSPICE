# Updater tests (`crates/bs-update/tests/`)

Tests for `bs-update`. Run with `cargo test -p bs-update --features net`.

## Files

| File | What it checks |
|---|---|
| `mock_server.rs` | The update check and download against a local mock server: token errors, offline, garbage answers, wrong signature, redirects, a cut and resumed download, cancel. |
| `patch_entry_size.rs` | A patch entry far larger than the size its signed list states stops at that size. |
| `patch_lock.rs` | A patch holds a lock while it runs, and a second apply or a `recover` leaves it alone. |
| `patch_trust.rs` | Every byte of a patch file is signed (the program in front included), `apply` refuses a version the copy is newer or too old for, and `keygen` writes a new private key file. |
