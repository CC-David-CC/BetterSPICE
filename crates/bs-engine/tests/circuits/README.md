# Engine test circuits (`crates/bs-engine/tests/circuits/`)

`.bsc` circuits that the integration tests in `crates/bs-engine/tests/` load by name (for example `api.rs` reads
`tests/circuits/<name>` under `CARGO_MANIFEST_DIR`). The top level holds small circuits for single behaviours: a
floating capacitor, a circuit with no ground, a high-Q LC tank, a 200-stage RC ladder, live edits of a module and others.
`hier/` holds hierarchical sheets. `semi/` holds semiconductor test circuits with `.verify.json` sidecars, which the
semiconductor tests compare with ngspice.

Run the tests that use them with `cargo test -p bs-engine`.
