# pxfm-fma tests (`crates/pxfm-fma/tests/`)

One integration test. Run it with `cargo test -p pxfm-fma`. On a CPU without AVX2 and FMA both sides are the plain crate, so the test skips.

## Files

| File | What it does |
|---|---|
| `same_bits.rs` | Draws 1 M arguments per function (uniform, log-uniform and raw bit patterns) and checks that `pxfm_fma::dispatch` and `dispatch::plain` return equal bits. |
