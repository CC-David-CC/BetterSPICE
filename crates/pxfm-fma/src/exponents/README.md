# pxfm-fma exponentials (`crates/pxfm-fma/src/exponents/`)

`e^x`, `2^x` and `10^x` with their `- 1` forms, in `f64` and `f32`.  `dispatch` exposes `exp` from here.

## Files

| File | What it does |
|---|---|
| `auxiliary.rs` | `ldexp` and a fast `ldexp`: scaling by a power of two with correct subnormal results. |
| `exp.rs` | `e^x` for `f64` (`f_exp`) with its two reduction tables. |
| `exp10.rs` | `10^x` for `f64`. |
| `exp10f.rs` | `10^x` for `f32`. |
| `exp10m1.rs` | `10^x - 1` for `f64`. |
| `exp10m1f.rs` | `10^x - 1` for `f32`. |
| `exp2.rs` | `2^x` for `f64`. |
| `exp2f.rs` | `2^x` for `f32`, with its table. |
| `exp2m1.rs` | `2^x - 1` for `f64`, with the accurate path for tiny `x`. |
| `exp2m1f.rs` | `2^x - 1` for `f32`. |
| `exp_f128.rs` | A 128-bit rational evaluation of `e^x` for the hard cases. |
| `expf.rs` | `e^x` for `f32`, with generic and fused backends. |
| `expm1.rs` | `e^x - 1` for `f64`. |
| `expm1f.rs` | `e^x - 1` for `f32`. |
| `logisticf.rs` | The logistic function `1 / (1 + e^-x)` for `f32`. |
| `mod.rs` | Module list. |
