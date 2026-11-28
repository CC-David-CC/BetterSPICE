# bs-verify tests (`crates/bs-verify/tests/`)

Integration tests of the verification suite. Run them with `cargo test -p bs-verify`. They skip when the ngspice library is not found.

## Files

| File | What it does |
|---|---|
| `auto_periodic.rs` | A free-running oscillator is compared by its periodic steady state in the automatic spec, and a driven circuit keeps the strict point-by-point test. |
| `suite.rs` | Runs part of the verification suite against ngspice and builds the HTML report and the circuit report. |
