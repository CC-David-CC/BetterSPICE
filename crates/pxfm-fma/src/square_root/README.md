# pxfm-fma roots (`crates/pxfm-fma/src/square_root/`)

Square root and reciprocal square root functions. `rsqrt` is exposed through `dispatch`.

## Files

| File | What it does |
|---|---|
| `mod.rs` | Module list. |
| `rsqrt.rs` | Reciprocal square root for `f64`, with a dyadic fallback for hard cases. |
| `rsqrtf.rs` | Reciprocal square root for `f32`. |
| `sqrt1pm1.rs` | `sqrt(1 + x) - 1` for `f64`, accurate near zero. |
| `sqrt1pm1f.rs` | `sqrt(1 + x) - 1` for `f32`. |
| `sqrtf.rs` | Square root for `f32`. |
