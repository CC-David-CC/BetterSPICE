# bs-verify tests (`crates/bs-verify/tests/`)

Integration tests of the verification suite. Run them with `cargo test -p bs-verify`. They skip when the ngspice library is not found.

## Files

| File | What it does |
|---|---|
| `auto_periodic.rs` | A free-running oscillator is compared by its periodic steady state in the automatic spec, and a driven circuit keeps the strict point-by-point test. |
| `four_measurements.rs` | The `thd`/`thd+n` measurements against ngspice's own `.four` on the four reference decks (square, triangle, pure sine, diode-clipped sine), at 9 and 49 harmonics, with the fundamental taken from each run; the whole-band THD+N figures and the settable band. |
| `report_thd.rs` | The report side of the THD measurements: the report's THD row equals the measurement on the same run, the amplitude Step is monotonic and matches the polynomial's closed form per value, and a frequency Step sizes every run and derives its own `f0`. |
| `suite.rs` | Runs part of the verification suite against ngspice and builds the HTML report and the circuit report. |
