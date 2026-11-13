//! Added for BetterSPICE (not part of pxfm): correctly rounded f64 functions that take pxfm's FMA code paths on
//! x86-64 CPUs with AVX2 and FMA (chosen once at run time) and the unchanged `pxfm` crate everywhere else.
//!
//! pxfm compiles its FMA paths only when the whole build targets FMA (`cfg(all())`), which a
//! portable x86-64 build does not. This crate is a copy of pxfm with those paths switched on and every function
//! inlined into the `#[target_feature(enable = "avx2,fma")]` wrappers below, so the copy runs only on CPUs that have
//! the instructions. Both paths are meant to be correctly rounded (the one double nearest to the exact value), so they
//! return the same bits: on 50 M arguments per function they agreed everywhere except tan (huge arguments) and atanh
//! (6 hard cases), where pxfm misrounds on one of the paths (checked with mpmath); those two take the plain path on
//! every CPU. tests/same_bits.rs compares both paths on 1 M arguments per function. aarch64 always has FMA and pxfm
//! uses it there; wasm32 takes the plain path.

#[cfg(target_arch = "x86_64")]
mod cpu {
    use std::sync::atomic::{AtomicU8, Ordering};
    /// 0 = not checked yet, 1 = no AVX2 + FMA, 2 = AVX2 + FMA. `BSPICE_NO_FMA=1` forces the plain path (tests).
    static STATE: AtomicU8 = AtomicU8::new(0);
    #[inline(always)]
    pub(crate) fn fma() -> bool {
        match STATE.load(Ordering::Relaxed) {
            2 => true,
            1 => false,
            _ => detect(),
        }
    }
    #[cold]
    #[inline(never)]
    fn detect() -> bool {
        let off = std::env::var_os("BSPICE_NO_FMA").is_some_and(|v| v == "1");
        let yes = !off && std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma");
        STATE.store(if yes { 2 } else { 1 }, Ordering::Relaxed);
        yes
    }
}

/// True when this process takes the FMA copy (x86-64 with AVX2 and FMA, `BSPICE_NO_FMA` unset).
pub fn uses_fma_copy() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        cpu::fma()
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        false
    }
}

macro_rules! one {
    ($(#[$m:meta])* $name:ident, $f:ident) => {
        $(#[$m])*
        #[inline]
        pub fn $name(x: f64) -> f64 {
            #[cfg(target_arch = "x86_64")]
            {
                #[target_feature(enable = "avx2,fma")]
                unsafe fn v3(x: f64) -> f64 {
                    crate::$f(x)
                }
                if cpu::fma() {
                    // SAFETY: the CPU has AVX2 and FMA (checked once in `cpu::detect`).
                    return unsafe { v3(x) };
                }
            }
            // out of line: the call site keeps one load, one branch and one call (the whole function inlined at
            // every call site made the device models' own code slower)
            #[inline(never)]
            fn plain(x: f64) -> f64 {
                pxfm::$f(x)
            }
            plain(x)
        }
    };
}

macro_rules! two {
    ($(#[$m:meta])* $name:ident, $f:ident) => {
        $(#[$m])*
        #[inline]
        pub fn $name(x: f64, y: f64) -> f64 {
            #[cfg(target_arch = "x86_64")]
            {
                #[target_feature(enable = "avx2,fma")]
                unsafe fn v3(x: f64, y: f64) -> f64 {
                    crate::$f(x, y)
                }
                if cpu::fma() {
                    // SAFETY: the CPU has AVX2 and FMA (checked once in `cpu::detect`).
                    return unsafe { v3(x, y) };
                }
            }
            #[inline(never)]
            fn plain(x: f64, y: f64) -> f64 {
                pxfm::$f(x, y)
            }
            plain(x, y)
        }
    };
}

one!(/// e^x
    exp, f_exp);
one!(/// ln x
    ln, f_log);
one!(/// log10 x
    log10, f_log10);
one!(/// ln(1 + x)
    ln_1p, f_log1p);
/// x^y (pxfm's special cases)
#[inline]
pub fn pow(x: f64, y: f64) -> f64 {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "avx2,fma")]
        unsafe fn v3(x: f64, y: f64) -> f64 {
            crate::f_pow(x, y)
        }
        if cpu::fma() {
            // SAFETY: the CPU has AVX2 and FMA (checked once in `cpu::detect`).
            return unsafe { v3(x, y) };
        }
    }
    plain_pow(x, y)
}

/// pxfm's plain `f_pow`, with one fix. For y = -1/2 its no-FMA branch splits `x` for an exact product (Veltkamp:
/// `x * (2^27 + 1)`), which overflows from x = 2^997 on, so it returned NaN for every x from 1.34e300 up (the FMA path
/// returns the right value). There x^(-1/2) = (x 2^-200)^(-1/2) 2^-100: both scalings by a power of two are exact
/// (normal numbers in, a normal result out), so this is the correctly rounded value, the bits of the FMA path.
#[inline(never)]
fn plain_pow(x: f64, y: f64) -> f64 {
    const BIG: f64 = f64::from_bits((1023 + 900) << 52); // 2^900
    const DOWN: f64 = f64::from_bits((1023 - 200) << 52); // 2^-200
    const BACK: f64 = f64::from_bits((1023 - 100) << 52); // 2^-100
    if y == -0.5 && x >= BIG && x < f64::INFINITY {
        return pxfm::f_pow(x * DOWN, -0.5) * BACK;
    }
    pxfm::f_pow(x, y)
}
/// (x^y1, x^y2): the bits of `(pow(x, y1), pow(x, y2))`. The FMA copy computes the logarithm of a shared base once
/// (`f_pow2`); the plain path makes the two calls.
#[inline]
pub fn pow2(x: f64, y1: f64, y2: f64) -> (f64, f64) {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "avx2,fma")]
        unsafe fn v3(x: f64, y1: f64, y2: f64) -> (f64, f64) {
            crate::f_pow2(x, y1, y2)
        }
        if cpu::fma() {
            // SAFETY: the CPU has AVX2 and FMA (checked once in `cpu::detect`).
            return unsafe { v3(x, y1, y2) };
        }
    }
    (plain_pow(x, y1), plain_pow(x, y2))
}
one!(/// sin x
    sin, f_sin);
one!(/// cos x
    cos, f_cos);
/// tan x: the plain pxfm path on every CPU. On 50 M arguments pxfm's FMA and plain paths gave different bits for
/// tan (huge arguments) (each path misrounds a few hard cases, checked with mpmath), so the dispatch would split native from WASM.
#[inline]
pub fn tan(x: f64) -> f64 {
    #[inline(never)]
    fn plain(x: f64) -> f64 {
        pxfm::f_tan(x)
    }
    plain(x)
}
one!(/// sinh x
    sinh, f_sinh);
one!(/// cosh x
    cosh, f_cosh);
one!(/// tanh x
    tanh, f_tanh);
one!(/// asinh x
    asinh, f_asinh);
one!(/// acosh x
    acosh, f_acosh);
/// atanh x: the plain pxfm path on every CPU. On 50 M arguments pxfm's FMA and plain paths gave different bits for
/// atanh (6 cases) (each path misrounds a few hard cases, checked with mpmath), so the dispatch would split native from WASM.
#[inline]
pub fn atanh(x: f64) -> f64 {
    #[inline(never)]
    fn plain(x: f64) -> f64 {
        pxfm::f_atanh(x)
    }
    plain(x)
}
one!(/// asin x
    asin, f_asin);
one!(/// acos x
    acos, f_acos);
one!(/// 1 / sqrt(x)
    rsqrt, f_rsqrt);
two!(/// sqrt(x^2 + y^2)
    hypot, f_hypot);

/// (sin x, cos x)
#[inline]
pub fn sin_cos(x: f64) -> (f64, f64) {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "avx2,fma")]
        unsafe fn v3(x: f64) -> (f64, f64) {
            crate::f_sincos(x)
        }
        if cpu::fma() {
            // SAFETY: the CPU has AVX2 and FMA (checked once in `cpu::detect`).
            return unsafe { v3(x) };
        }
    }
    #[inline(never)]
    fn plain(x: f64) -> (f64, f64) {
        pxfm::f_sincos(x)
    }
    plain(x)
}

/// atan x: pxfm itself picks its FMA path at run time for atan, so the unchanged crate is used on every CPU.
#[inline]
pub fn atan(x: f64) -> f64 {
    pxfm::f_atan(x)
}

/// atan2(y, x): as `atan`, pxfm's own run-time choice.
#[inline]
pub fn atan2(y: f64, x: f64) -> f64 {
    pxfm::f_atan2(y, x)
}

/// The plain (no FMA) pxfm functions, for tests that compare both paths in one process.
pub mod plain {
    pub use pxfm::{
        f_acos, f_acosh, f_asin, f_asinh, f_atanh, f_cos, f_cosh, f_exp, f_hypot, f_log, f_log10, f_log1p, f_rsqrt,
        f_sin, f_sincos, f_sinh, f_tan, f_tanh,
    };
    /// pxfm's `f_pow` with the fix of the plain path (see `plain_pow`).
    pub fn f_pow(x: f64, y: f64) -> f64 {
        super::plain_pow(x, y)
    }
}
