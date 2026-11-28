# pxfm-fma single precision sine and cosine (`crates/pxfm-fma/src/sin_cosf/`)

The `f32` functions of the sine and cosine family. They compute in `f64` after an argument reduction, and the `pi` variants take the argument in half turns.

## Files

| File | What it does |
|---|---|
| `argument_reduction.rs` | Reduction of an `f32` argument by `pi / 32` for small and large values, plain and fused. |
| `argument_reduction_pi.rs` | The same reduction for the `pi` variants. |
| `cosf.rs` | Cosine, `f32`. |
| `cosm1f.rs` | Cosine minus one, `f32`. |
| `cospif.rs` | Cosine of `pi x`, `f32`. |
| `cscf.rs` | Cosecant, `f32`. |
| `mod.rs` | Module list. |
| `secf.rs` | Secant, `f32`. |
| `sincf.rs` | `sin(x) / x`, `f32`. |
| `sincosf.rs` | Sine and cosine together, `f32`. |
| `sincosf_eval.rs` | The shared polynomial evaluation and the table of sines at multiples of `pi / 32`. |
| `sincospif.rs` | Sine and cosine of `pi x`, `f32`. |
| `sincpif.rs` | `sin(pi x) / (pi x)`, `f32`. |
| `sinf.rs` | Sine, `f32`. |
| `sinmxf.rs` | `sin(x) - x`, `f32`. |
| `sinpif.rs` | Sine of `pi x`, `f32`. |
