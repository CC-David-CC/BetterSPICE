# pxfm-fma tangent and arctangent (`crates/pxfm-fma/src/tangent/`)

Tangent, cotangent and arctangent functions, with the `pi` variants that take or return half turns. `dispatch` takes `tan` from here on the plain path, and `atan` and `atan2` from `pxfm` itself.

## Files

| File | What it does |
|---|---|
| `atan.rs` | Arctangent, `f64`. |
| `atan2.rs` | Two-argument arctangent, `f64`, with the hard-case evaluation. |
| `atan2f.rs` | Two-argument arctangent, `f32`. |
| `atan2pi.rs` | Two-argument arctangent divided by pi, `f64`. |
| `atan2pif.rs` | Two-argument arctangent divided by pi, `f32`. |
| `atanf.rs` | Arctangent, `f32`. |
| `atanpi.rs` | Arctangent divided by pi, `f64`. |
| `atanpif.rs` | Arctangent divided by pi, `f32`. |
| `cot.rs` | Cotangent, `f64`. |
| `cotf.rs` | Cotangent, `f32`. |
| `cotpi.rs` | Cotangent of `pi x`, `f64`. |
| `cotpif.rs` | Cotangent of `pi x`, `f32`. |
| `evalf.rs` | The shared `f32` tangent evaluation and its table at multiples of `pi / 32`. |
| `mod.rs` | Module list. |
| `tan.rs` | Tangent, `f64`. |
| `tanf.rs` | Tangent, `f32`. |
| `tanpi.rs` | Tangent of `pi x`, `f64`. |
| `tanpi_table.rs` | Tables of tangent at multiples of `pi / 64` and `pi / 128`. |
| `tanpif.rs` | Tangent of `pi x`, `f32`. |
