# pxfm-fma rounding functions (`crates/pxfm-fma/src/rounding/`)

Integer rounding of floats, written as `const fn` where possible. The other modules call rounding through the `CpuRound` trait in `round.rs`.

## Files

| File | What it does |
|---|---|
| `ceil.rs` | Ceiling of `f32` and `f64`. |
| `floor.rs` | Floor of `f32` and `f64`. |
| `mod.rs` | Module list. |
| `rint.rs` | Round to the nearest integer in the current rounding mode, `f64`. |
| `rintf.rs` | The same for `f32`. |
| `round.rs` | Round half away from zero, and the `CpuRound` trait the other modules use. |
| `round_ties_even.rs` | Round half to even. |
| `trunc.rs` | Truncation toward zero, `f64`. |
| `truncf.rs` | Truncation toward zero, `f32`. |
