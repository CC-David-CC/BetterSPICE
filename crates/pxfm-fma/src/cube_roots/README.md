# pxfm-fma cube roots (`crates/pxfm-fma/src/cube_roots/`)

Cube root and its reciprocal, each correctly rounded. The `f32` versions refine with a Halley step in `f64`.

## Files

| File | What it does |
|---|---|
| `cbrt.rs` | Cube root, `f64`, with a generic and a fused backend. |
| `cbrtf.rs` | Cube root, `f32`. |
| `mod.rs` | Module list. |
| `rcbrt.rs` | Reciprocal cube root, `f64`. |
| `rcbrtf.rs` | Reciprocal cube root, `f32`. |
