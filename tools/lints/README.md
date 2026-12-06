# Lint ratchet (`tools/lints/`)

Audit item 3.5. The workspace lints themselves are in the root `Cargo.toml` (`[workspace.lints]`, report-only: everything is a warning) and every crate opts in with `[lints] workspace = true`.

| File | What it is |
|---|---|
| `ratchet.py` | Counts `.unwrap()`, `let _ =` and `Result<_, String>` in the non-test Rust code of `crates/` and `src-tauri/src/` (it skips tests, examples, benches, vendor, target, and everything after a `#[cfg(test)]` line). It fails when any count is higher than in `baseline.json` and names the files that grew. `--update` rewrites the baseline (do this after the counts went down, never to let them grow), `--selftest` plants an unwrap in a temp tree and checks that it fails. Runs in the quick tier as `lint-ratchet`. |
| `baseline.json` | The committed counts, in total and per file. |
