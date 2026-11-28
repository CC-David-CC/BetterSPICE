# pxfm-fma, a correctly rounded math library with FMA paths (`crates/pxfm-fma/`)

A copy of the `pxfm` crate, version 0.1.30 (a pure Rust port of the CORE-MATH correctly rounded functions, by Radzivon Bartoshyk, licensed BSD-3-Clause or Apache-2.0). `pxfm` compiles its fused multiply-add code only when the whole build targets FMA, so a portable x86-64 build takes slower paths that emulate the fused products. This copy changes only that: every `cfg(target_feature = "fma")` is true, and each function is inlined into `#[target_feature(enable = "avx2,fma")]` wrappers in `src/dispatch.rs`. The functions `bs-engine` needs (`exp`, `ln`, `pow`, `sin`, `cos`, `tanh` and others) are called through `pxfm_fma::dispatch` from `crates/bs-engine/src/math.rs`: on x86-64 CPUs with AVX2 and FMA the call takes this copy, everywhere else the unchanged `pxfm` crate. Both paths are correctly rounded, so they return the same bits (`tests/same_bits.rs` compares them), and the engine gives identical results on every CPU and platform. `BSPICE_NO_FMA=1` forces the plain path. The modules `bessel`, `gamma`, `err` and `logistic` of `pxfm` were removed because nothing uses them. The two license files are the ones of `pxfm`. Test it with `cargo test -p pxfm-fma`.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: version 0.1.30, edition 2024, depends on `pxfm` 0.1.30 for the plain path. Its header comment says what was changed from upstream. |
| `LICENSE-APACHE.md` | The Apache License 2.0 text of upstream `pxfm`. |
| `LICENSE.md` | The BSD 3-Clause license text and copyright of upstream `pxfm`. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The library: `dispatch.rs` is the added entry point, the rest is the `pxfm` source. |
| `tests/` | `same_bits.rs`, the check that both code paths return the same bits. |
