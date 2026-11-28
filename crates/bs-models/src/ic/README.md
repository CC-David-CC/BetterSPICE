# Gain amplifier benches (`crates/bs-models/src/ic/`)

Support for `../ic.rs`. Op-amp subcircuits that are really gain blocks (instrumentation, difference, current-sense, fixed-gain and power amplifiers) cannot pass the follower test, so they get a bench of their own here. Test with `cargo test -p bs-models`.

## Files

| File | What it does |
|---|---|
| `gain.rs` | Passes a gain amplifier when its differential gain is finite, linear and the same from both inputs, and tells a differential pair from a part that follows one pin. |
