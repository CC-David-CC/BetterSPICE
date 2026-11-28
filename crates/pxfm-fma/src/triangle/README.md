# pxfm-fma triangle functions (`crates/pxfm-fma/src/triangle/`)

Side lengths of a right triangle: the hypotenuse from two legs, and a leg from the hypotenuse and the other leg. `dispatch` exposes `hypot`.

## Files

| File | What it does |
|---|---|
| `cathetus.rs` | `sqrt(x^2 - y^2)`, a leg of a right triangle, `f64`. |
| `cathetusf.rs` | The same for `f32`. |
| `hypot.rs` | `sqrt(x^2 + y^2)`, `f64`. |
| `hypot3f.rs` | `sqrt(x^2 + y^2 + z^2)`, `f32`. |
| `hypotf.rs` | `sqrt(x^2 + y^2)`, `f32`. |
| `mod.rs` | Module list. |
