# pxfm-fma compound powers (`crates/pxfm-fma/src/compound/`)

Functions of the form `(1 + x)^y` and `x^y - 1`, each correctly rounded. They are part of the `pxfm` source. The engine does not call them through `dispatch`.

## Files

| File | What it does |
|---|---|
| `compound_d.rs` | `(1 + x)^y` for `f64` (`f_compound`). |
| `compound_m1.rs` | `(1 + x)^y - 1` for `f64`. |
| `compound_m1f.rs` | `(1 + x)^y - 1` for `f32`. |
| `compoundf.rs` | `(1 + x)^y` for `f32`, through a base 2 logarithm of `1 + x`. |
| `mod.rs` | Module list. |
| `powm1.rs` | `x^y - 1` for `f64`. |
| `powm1f.rs` | `x^y - 1` for `f32`. |
