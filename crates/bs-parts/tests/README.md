# Part standard tests (`crates/bs-parts/tests/`)

Tests for `bs-parts`. Run with `cargo test -p bs-parts`.

## Files

| File | What it checks |
|---|---|
| `parts.rs` | Loading, validation and mapping of parts. Quick models with absurd inputs (zero, negative, huge, text) give a diagnostic or a finite model and never panic. A walk test validates every `.bspart` in the folder named by `BS_WALK_DIR` and is skipped when it is not set. |

## Folders

| Folder | What it holds |
|---|---|
| `fixtures/` | Example parts used by the tests (an NMOS curve wizard part). |
