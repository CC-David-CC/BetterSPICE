# pxfm-fma source (`crates/pxfm-fma/src/`)

`dispatch.rs` is the only file that is not from `pxfm`. It checks once at run time for AVX2 and FMA (`uses_fma_copy`) and calls the FMA copy or the plain `pxfm` function. `tan` and `atanh` take the plain path on every CPU, because `pxfm`'s two paths differ in a few hard cases. `atan` and `atan2` call `pxfm` directly, which already picks its FMA path itself. The single files hold one function each (`f32` versions end in `f`, names with `pi` take the argument in half turns), with their helper tables. The shared files are double-double, triple-double and 128-bit dyadic arithmetic, polynomial evaluators and range reduction. The files that are the main implementation for one function family sit in the subfolders.

## Files

| File | What it does |
|---|---|
| `acos.rs` | Arccosine of an `f64`. |
| `acosf.rs` | Arccosine of an `f32`. |
| `acospi.rs` | Arccosine divided by pi, `f64`. |
| `acospif.rs` | Arccosine divided by pi, `f32`. |
| `asin.rs` | Arcsine of an `f64`, with its fast evaluation. |
| `asin_eval_dyadic.rs` | The slow, 128-bit dyadic evaluation of arcsine for the hard cases. |
| `asinf.rs` | Arcsine of an `f32`. |
| `asinpi.rs` | Arcsine divided by pi, `f64`. |
| `asinpif.rs` | Arcsine divided by pi, `f32`, with its table. |
| `bits.rs` | Bit-level helpers for floats: exponent and mantissa access and exponent setting. |
| `common.rs` | Shared helpers: fused multiply-add wrappers, integer and odd-integer tests, exponent masks. |
| `cosm1.rs` | Cosine minus one, accurate near zero. |
| `csc.rs` | Cosecant, `f64`. |
| `dispatch.rs` | The BetterSPICE entry point: run-time CPU check, `exp`, `ln`, `log10`, `ln_1p`, `pow`, `pow2`, `sin`, `cos`, `sin_cos`, `tan`, hyperbolic and inverse functions, `rsqrt`, `hypot`, `atan`, `atan2`, and the `plain` module. |
| `double_double.rs` | The `DoubleDouble` type: a value as the sum of two `f64`, with exact products and sums. |
| `dyadic_float.rs` | `DyadicFloat128`: a 128-bit mantissa float used by the slow accurate paths. |
| `lib.rs` | Crate root: the upstream license header, lint settings and the module list. |
| `polyeval.rs` | Polynomial evaluation by Horner and Estrin schemes, plain, double-double and fused versions. |
| `pow.rs` | `x` to the power `y` for `f64` (`f_pow`) and the paired `f_pow2`. |
| `pow_exec.rs` | The log and exp steps of `pow` in double-double and the exact fallback. |
| `pow_tables.rs` | Lookup tables for `pow`: inverses, logarithms and `2^x` pieces. |
| `powf.rs` | `x` to the power `y` for `f32`. |
| `powf_tables.rs` | Lookup tables for `powf`. |
| `sec.rs` | Secant, `f64`. |
| `shared_eval.rs` | Small double-double polynomial evaluators shared by several functions. |
| `sin.rs` | Sine and cosine of an `f64`: small-argument range reduction, the `SinCos` evaluation and the accurate paths. |
| `sin_helper.rs` | Sine and cosine in double-double and 128-bit forms for the slow paths of `sin.rs`. |
| `sin_table.rs` | Table of sine and cosine at multiples of pi over 128. |
| `sinc.rs` | `sin(x) / x`. |
| `sincos.rs` | Sine and cosine together (`f_sincos`). |
| `sincos_dyadic.rs` | 128-bit dyadic range reduction and evaluation of sine and cosine. |
| `sincos_reduce.rs` | Argument reduction modulo 2 pi for any size of argument, with the large-argument reducer. |
| `sincos_reduce_tables.rs` | The table of bits of 128 over pi used by the large-argument reduction. |
| `sincospi.rs` | Sine and cosine of `pi x` with reduction by 64ths of a turn, plain and fused versions. |
| `sincospi_tables.rs` | Table of sine and cosine at multiples of pi over 64. |
| `sincpi.rs` | `sin(pi x) / (pi x)`. |
| `sinmx.rs` | `sin(x) - x`, accurate for small `x`. |
| `triple_double.rs` | The `TripleDouble` type, three `f64` for about 160 bits, used by the hard cases of the logarithms. |

## Folders

| Folder | What it holds |
|---|---|
| `compound/` | Powers of `1 + x`: `(1+x)^y`, `(1+x)^y - 1` and `x^y - 1`, in `f64` and `f32`. |
| `cube_roots/` | Cube root and reciprocal cube root, `f64` and `f32`. |
| `exponents/` | `e^x`, `2^x`, `10^x`, their `- 1` forms, the logistic function and the helpers they share. |
| `hyperbolic/` | Hyperbolic sine, cosine and tangent and their inverses, `f64` and `f32`. |
| `logs/` | Natural, base 2 and base 10 logarithms, the `1 + x` forms, `logit` and their coefficient tables. |
| `rounding/` | Floor, ceiling, truncation, rounding and round-to-integer for `f32` and `f64`. |
| `sin_cosf/` | The `f32` sine, cosine and related functions: argument reduction and the shared evaluation. |
| `square_root/` | Square root of `f32`, reciprocal square root and `sqrt(1 + x) - 1`. |
| `tangent/` | Tangent, cotangent, arctangent and `atan2`, with the `pi` variants, `f64` and `f32`. |
| `triangle/` | Hypotenuse and cathetus functions. |
