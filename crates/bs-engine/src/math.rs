//! One math library for every build of the engine.
//!
//! `f64::exp`, `ln`, `powf`, `sin`, `tanh` ... in Rust's standard library call the platform's C library: the UCRT on
//! Windows, glibc on Linux, Apple's libm on macOS and a port of musl on wasm32 (the live view). They are all within
//! about one unit in the last place, but not the same function: on 20 M random arguments the Windows `exp` and the
//! wasm32 `exp` differ in 9.5 % of the results, `powf` in 11.8 %. A circuit with a diode or a transistor then takes a
//! different Newton path in the live view than in Simulate, and on Linux than on Windows.
//!
//! Every transcendental the engine and its device models use goes through this module instead. It calls `pxfm`, a
//! pure-Rust port of CORE-MATH: every function here is correctly rounded (the exact result rounded to the nearest
//! double). A correctly rounded function has exactly one right answer for every argument, so the result is the same
//! bits on every platform and CPU, whichever internal path (FMA or not) computes it, and it is never less accurate than
//! any platform library. Checked against mpmath at 320 bits on 300 000 random arguments (15 functions): 100 % correctly
//! rounded, where the Windows UCRT reaches 77-99.99 % and the musl port 82-99.7 %.
//!
//! `f64::powi` also differs by platform (the C library's pow on Windows, repeated squaring elsewhere); here it is the
//! correctly rounded pow.
//!
//! `sqrt`, `abs`, `floor`, `mul_add` and the arithmetic operators are exact by IEEE 754 and need nothing here.
//! Call sites use the [`CrMath`] methods (`x.cr_exp()`); a unit test fails if `src/` calls the std versions.

/// pxfm's FMA code paths on x86-64 CPUs with AVX2 + FMA, the plain pxfm crate elsewhere (crates/pxfm-fma). pxfm
/// compiles its FMA paths only into builds that target FMA, so a portable x86-64 build took the plain paths, which
/// emulate the fused products and are 1.5-6x slower (pow 100 ns instead of 19). Both paths are meant to be correctly
/// rounded, so they return the same bits: on 50 M arguments per function they agree everywhere except `tan` (huge
/// arguments) and `atanh` (6 hard cases), where pxfm misrounds on one path or the other; those two stay on the plain
/// path on every CPU. aarch64 (Apple) takes the FMA paths and wasm32 the plain ones, as before. `atan` and `atan2` stay
/// on pxfm itself, which picks its FMA path at run time for them already. The example and verify hashes are the same
/// with the FMA copy and with `BSPICE_NO_FMA=1` (the plain paths).
use pxfm_fma::dispatch as D;

/// e^x, correctly rounded.
#[inline]
pub fn exp(x: f64) -> f64 {
    D::exp(x)
}

/// Natural logarithm, correctly rounded.
#[inline]
pub fn ln(x: f64) -> f64 {
    D::ln(x)
}

/// log10(x), correctly rounded.
#[inline]
pub fn log10(x: f64) -> f64 {
    D::log10(x)
}

/// ln(1 + x), correctly rounded.
#[inline]
pub fn ln_1p(x: f64) -> f64 {
    D::ln_1p(x)
}

/// x^y, correctly rounded, with the IEEE 754 / C99 special cases of `f64::powf` (pow(x, 0) = 1 and pow(1, y) = 1, NaN
/// included).
#[inline]
pub fn powf(x: f64, y: f64) -> f64 {
    if y == 0.0 || x == 1.0 {
        return 1.0;
    }
    D::pow(x, y)
}

/// `(powf(x, y1), powf(x, y2))`, the same bits, with one logarithm of `x` when both take pow's general path (on the
/// FMA path; the plain path makes the two calls).
#[inline]
pub fn powf2(x: f64, y1: f64, y2: f64) -> (f64, f64) {
    if x == 1.0 {
        return (1.0, 1.0);
    }
    if y1 == 0.0 || y2 == 0.0 {
        return (powf(x, y1), powf(x, y2));
    }
    D::pow2(x, y1, y2)
}

/// x^n, correctly rounded: `powf(x, n)`. 0, 1, 2 and -1 take the exact short cut (one rounding at most, so the same
/// bits). `f64::powi` itself differs by platform: the Windows build calls the C library's pow, the others multiply
/// by repeated squaring (up to several units in the last place off).
#[inline]
pub fn powi(x: f64, n: i32) -> f64 {
    match n {
        0 => 1.0,
        1 => x,
        2 => x * x,
        -1 => 1.0 / x,
        _ => powf(x, n as f64),
    }
}

/// sin(x), correctly rounded.
#[inline]
pub fn sin(x: f64) -> f64 {
    D::sin(x)
}

/// cos(x), correctly rounded.
#[inline]
pub fn cos(x: f64) -> f64 {
    D::cos(x)
}

/// (sin x, cos x), each correctly rounded.
#[inline]
pub fn sin_cos(x: f64) -> (f64, f64) {
    D::sin_cos(x)
}

/// tan(x), correctly rounded.
#[inline]
pub fn tan(x: f64) -> f64 {
    D::tan(x)
}

/// atan(x), correctly rounded.
#[inline]
pub fn atan(x: f64) -> f64 {
    pxfm::f_atan(x)
}

/// atan2(y, x), correctly rounded.
#[inline]
pub fn atan2(y: f64, x: f64) -> f64 {
    pxfm::f_atan2(y, x)
}

/// sinh(x), correctly rounded.
#[inline]
pub fn sinh(x: f64) -> f64 {
    D::sinh(x)
}

/// cosh(x), correctly rounded.
#[inline]
pub fn cosh(x: f64) -> f64 {
    D::cosh(x)
}

/// tanh(x), correctly rounded.
#[inline]
pub fn tanh(x: f64) -> f64 {
    D::tanh(x)
}

/// asinh(x), correctly rounded.
#[inline]
pub fn asinh(x: f64) -> f64 {
    D::asinh(x)
}

/// acosh(x), correctly rounded.
#[inline]
pub fn acosh(x: f64) -> f64 {
    D::acosh(x)
}

/// atanh(x), correctly rounded.
#[inline]
pub fn atanh(x: f64) -> f64 {
    D::atanh(x)
}

/// asin(x), correctly rounded.
#[inline]
pub fn asin(x: f64) -> f64 {
    D::asin(x)
}

/// acos(x), correctly rounded.
#[inline]
pub fn acos(x: f64) -> f64 {
    D::acos(x)
}

/// sqrt(x^2 + y^2) without overflow, correctly rounded.
#[inline]
pub fn hypot(x: f64, y: f64) -> f64 {
    D::hypot(x, y)
}

/// log_b(x) as ln(x) / ln(b) (what `f64::log` computes).
#[inline]
pub fn log(x: f64, b: f64) -> f64 {
    ln(x) / ln(b)
}

/// Method forms of the functions above, so `x.exp()` becomes `x.cr_exp()` at a call site.
pub trait CrMath: Copy {
    fn cr_exp(self) -> Self;
    fn cr_ln(self) -> Self;
    fn cr_log10(self) -> Self;
    fn cr_ln_1p(self) -> Self;
    fn cr_powf(self, y: Self) -> Self;
    fn cr_powi(self, n: i32) -> Self;
    fn cr_sin(self) -> Self;
    fn cr_cos(self) -> Self;
    fn cr_sin_cos(self) -> (Self, Self);
    fn cr_tan(self) -> Self;
    fn cr_atan(self) -> Self;
    /// `self` is y, as in `f64::atan2`.
    fn cr_atan2(self, x: Self) -> Self;
    fn cr_sinh(self) -> Self;
    fn cr_cosh(self) -> Self;
    fn cr_tanh(self) -> Self;
    fn cr_asinh(self) -> Self;
    fn cr_acosh(self) -> Self;
    fn cr_atanh(self) -> Self;
    fn cr_asin(self) -> Self;
    fn cr_acos(self) -> Self;
    fn cr_hypot(self, y: Self) -> Self;
}

impl CrMath for f64 {
    #[inline]
    fn cr_exp(self) -> f64 {
        exp(self)
    }
    #[inline]
    fn cr_ln(self) -> f64 {
        ln(self)
    }
    #[inline]
    fn cr_log10(self) -> f64 {
        log10(self)
    }
    #[inline]
    fn cr_ln_1p(self) -> f64 {
        ln_1p(self)
    }
    #[inline]
    fn cr_powf(self, y: f64) -> f64 {
        powf(self, y)
    }
    #[inline]
    fn cr_powi(self, n: i32) -> f64 {
        powi(self, n)
    }
    #[inline]
    fn cr_sin(self) -> f64 {
        sin(self)
    }
    #[inline]
    fn cr_cos(self) -> f64 {
        cos(self)
    }
    #[inline]
    fn cr_sin_cos(self) -> (f64, f64) {
        sin_cos(self)
    }
    #[inline]
    fn cr_tan(self) -> f64 {
        tan(self)
    }
    #[inline]
    fn cr_atan(self) -> f64 {
        atan(self)
    }
    #[inline]
    fn cr_atan2(self, x: f64) -> f64 {
        atan2(self, x)
    }
    #[inline]
    fn cr_sinh(self) -> f64 {
        sinh(self)
    }
    #[inline]
    fn cr_cosh(self) -> f64 {
        cosh(self)
    }
    #[inline]
    fn cr_tanh(self) -> f64 {
        tanh(self)
    }
    #[inline]
    fn cr_asinh(self) -> f64 {
        asinh(self)
    }
    #[inline]
    fn cr_acosh(self) -> f64 {
        acosh(self)
    }
    #[inline]
    fn cr_atanh(self) -> f64 {
        atanh(self)
    }
    #[inline]
    fn cr_asin(self) -> f64 {
        asin(self)
    }
    #[inline]
    fn cr_acos(self) -> f64 {
        acos(self)
    }
    #[inline]
    fn cr_hypot(self, y: f64) -> f64 {
        hypot(self, y)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// IEEE / C99 special values: the same answers as the std functions.
    #[test]
    fn special_values_match_std() {
        let xs = [0.0, -0.0, 1.0, -1.0, 0.5, 2.0, 10.0, -2.5, 1e-310, f64::MIN_POSITIVE, 1e308, f64::INFINITY, f64::NEG_INFINITY, f64::NAN, 709.9, -745.2, 3.0];
        let same = |a: f64, b: f64| a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan());
        // within one unit in the last place of the std result (the std functions are not correctly rounded)
        let close = |a: f64, b: f64| same(a, b) || (a - b).abs() <= 2.0 * f64::EPSILON * b.abs();
        for &x in &xs {
            assert!(close(exp(x), x.exp()), "exp {x}");
            assert!(close(ln(x), x.ln()), "ln {x}");
            assert!(close(tanh(x), x.tanh()), "tanh {x}");
            assert!(close(sin(x), x.sin()) || x.abs() > 1e300, "sin {x}");
            for &y in &xs {
                assert!(close(powf(x, y), x.powf(y)), "pow {x} {y}: {} {}", powf(x, y), x.powf(y));
            }
        }
        assert!(same(powf(-8.0, 1.0 / 3.0), f64::NAN));
        assert!(same(powf(0.0, -1.0), f64::INFINITY));
        assert!(same(powf(-0.0, -1.0), f64::NEG_INFINITY));
        assert!(same(powf(1.0, f64::NAN), 1.0));
        assert!(same(powf(f64::NAN, 0.0), 1.0));
    }

    #[test]
    fn powi_is_correctly_rounded_pow() {
        let mut s = 0x2545F4914F6CDD1Du64;
        for _ in 0..100_000 {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            let x = f64::from_bits(s) % 1e3;
            let n = (s >> 40) as i32 % 40 - 20;
            let (a, b) = (powi(x, n), powf(x, n as f64));
            assert!(a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan()), "{x} {n}");
        }
    }

    /// Correct rounding spot checks (values from mpmath at 320 bits).
    #[test]
    fn correctly_rounded_spots() {
        assert_eq!(exp(1.0), std::f64::consts::E);
        assert_eq!(ln(std::f64::consts::E), 1.0);
        assert_eq!(log10(1000.0), 3.0);
        assert_eq!(powf(2.0, 0.5), std::f64::consts::SQRT_2);
        assert_eq!(atan(1.0) * 4.0, std::f64::consts::PI);
    }

    /// The ban: engine sources call the std transcendentals only through this module.
    #[test]
    fn no_std_transcendentals_in_engine_sources() {
        let banned = [
            ".exp(", ".ln(", ".log10(", ".log2(", ".log(", ".ln_1p(", ".exp_m1(", ".exp2(", ".powf(", ".powi(", ".sin(", ".cos(", ".tan(", ".sin_cos(", ".asin(", ".acos(", ".atan(", ".atan2(", ".sinh(", ".cosh(", ".tanh(", ".asinh(", ".acosh(", ".atanh(", ".hypot(", ".cbrt(", "f64::exp", "f64::ln", "f64::sin", "f64::cos", "f64::tan", "f64::powf", "f64::powi",
        ];
        // mech.rs is held by another change; its two tanh calls are listed in the 0.5.0 math report
        let skip = ["math.rs", "mech.rs"];
        let mut bad = vec![];
        let mut stack = vec![std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/src"))];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                    continue;
                }
                let name = p.file_name().unwrap().to_string_lossy().to_string();
                if !name.ends_with(".rs") || skip.contains(&name.as_str()) {
                    continue;
                }
                let src = std::fs::read_to_string(&p).unwrap();
                for (i, line) in src.lines().enumerate() {
                    let code = line.split("//").next().unwrap_or("");
                    for b in banned {
                        if code.contains(b) {
                            bad.push(format!("{}:{}: {}", p.display(), i + 1, line.trim()));
                        }
                    }
                }
            }
        }
        assert!(bad.is_empty(), "use crate::math (x.cr_exp() ...), not the std functions:\n{}", bad.join("\n"));
    }
}
