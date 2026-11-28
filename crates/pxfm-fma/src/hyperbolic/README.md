# pxfm-fma hyperbolic functions (`crates/pxfm-fma/src/hyperbolic/`)

Hyperbolic sine, cosine, tangent and their inverses. `dispatch` exposes `sinh`, `cosh`, `tanh`, `asinh` and `acosh` on the FMA copy. `atanh` takes the plain path on every CPU.

## Files

| File | What it does |
|---|---|
| `acosh.rs` | Inverse hyperbolic cosine, `f64`, with its refinement tables. |
| `acoshf.rs` | Inverse hyperbolic cosine, `f32`. |
| `asinh.rs` | Inverse hyperbolic sine, `f64`. |
| `asinhf.rs` | Inverse hyperbolic sine, `f32`. |
| `atanh.rs` | Inverse hyperbolic tangent, `f64`. |
| `atanhf.rs` | Inverse hyperbolic tangent, `f32`. |
| `cosh.rs` | Hyperbolic cosine, `f64`. |
| `coshf.rs` | Hyperbolic cosine, `f32`. |
| `mod.rs` | Module list. |
| `sinh.rs` | Hyperbolic sine, `f64`, with an accurate exponential for the hard cases. |
| `sinhf.rs` | Hyperbolic sine, `f32`. |
| `tanh.rs` | Hyperbolic tangent, `f64`. |
| `tanhf.rs` | Hyperbolic tangent, `f32`. |
