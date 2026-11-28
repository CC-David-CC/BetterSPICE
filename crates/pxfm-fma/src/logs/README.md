# pxfm-fma logarithms (`crates/pxfm-fma/src/logs/`)

Logarithms of base `e`, 2 and 10 with the `1 + x` forms and `logit`. Each logarithm has a fast path, a double-double path, and for the rare hard rounding cases a triple-double or dyadic path, each with its own coefficient table. `dispatch` exposes `f_log`, `f_log10` and `f_log1p` as `ln`, `log10` and `ln_1p`.

## Files

| File | What it does |
|---|---|
| `fast_log.rs` | A short fast logarithm used as the first step of other functions. |
| `fast_log_dd.rs` | Fast logarithm results in double-double, with its inverse table. |
| `log.rs` | Natural logarithm for `f64` (`f_log`) and its dyadic fallback. |
| `log10.rs` | Base 10 logarithm for `f64`. |
| `log10dd.rs` | Base 10 logarithm in double-double. |
| `log10dd_coeffs.rs` | Coefficient table for `log10dd.rs`. |
| `log10f.rs` | Base 10 logarithm for `f32`. |
| `log10p1.rs` | `log10(1 + x)` for `f64`. |
| `log10p1_tables.rs` | Tables for `log10p1.rs`: exact integer cases. |
| `log10p1f.rs` | `log10(1 + x)` for `f32`. |
| `log10td.rs` | Base 10 logarithm in triple-double. |
| `log10td_coeffs.rs` | Coefficient table for `log10td.rs`. |
| `log1p.rs` | `ln(1 + x)` for `f64` (`f_log1p`). |
| `log1p_dd.rs` | `ln(1 + x)` in double-double, with a tiny-argument case. |
| `log1p_dyadic.rs` | The slow accurate `ln(1 + x)` in 128-bit dyadic form. |
| `log1p_dyadic_tables.rs` | Tables for `log1p_dyadic.rs`. |
| `log1pf.rs` | `ln(1 + x)` for `f32`. |
| `log1pmx.rs` | `ln(1 + x) - x` for `f64`. |
| `log1pmxf.rs` | `ln(1 + x) - x` for `f32`. |
| `log2.rs` | Base 2 logarithm for `f64`. |
| `log2dd.rs` | Base 2 logarithm in double-double. |
| `log2dd_coeffs.rs` | Coefficient table for `log2dd.rs`. |
| `log2f.rs` | Base 2 logarithm for `f32`, with its table. |
| `log2p1.rs` | `log2(1 + x)` for `f64`. |
| `log2p1_dyadic_tables.rs` | Dyadic tables for `log2p1.rs`. |
| `log2p1_tables.rs` | Tables for `log2p1.rs`: exact cases and inverse values. |
| `log2p1f.rs` | `log2(1 + x)` for `f32`. |
| `log2td.rs` | Base 2 logarithm in triple-double. |
| `log2td_coeffs.rs` | Coefficient table for `log2td.rs`. |
| `log_dd.rs` | Natural logarithm in double-double, with a fast variant. |
| `log_dd_coeffs.rs` | Coefficient table for `log_dd.rs`. |
| `log_dyadic.rs` | Natural logarithm in 128-bit dyadic form, with its reduction steps. |
| `log_range_reduction.rs` | Range reduction steps for the dyadic logarithm. |
| `log_td.rs` | Natural logarithm in triple-double. |
| `log_td_table.rs` | Table for `log_td.rs`. |
| `logf.rs` | Natural logarithm for `f32`, with generic and fused backends. |
| `logit.rs` | `ln(x / (1 - x))` for `f64`. |
| `logitf.rs` | `ln(x / (1 - x))` for `f32`. |
| `mod.rs` | Module list and shared constants. |
