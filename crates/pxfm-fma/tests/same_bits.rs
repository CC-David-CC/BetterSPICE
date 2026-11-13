//! The FMA copy and the plain pxfm crate return the same bits (src/dispatch.rs). Skipped on CPUs without AVX2 + FMA
//! (there both sides are the plain crate).
use pxfm_fma::dispatch as d;
use pxfm_fma::dispatch::plain as p;

struct R(u64);
impl R {
    fn n(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn u(&mut self) -> f64 {
        (self.n() >> 11) as f64 / (1u64 << 53) as f64
    }
    /// uniform in [lo, hi], log-uniform over the exponents, raw bit patterns
    fn arg(&mut self, lo: f64, hi: f64) -> f64 {
        match self.n() % 3 {
            0 => lo + (hi - lo) * self.u(),
            1 => (if self.n() & 1 == 0 { 1.0 } else { -1.0 }) * ((self.u() * 2.0 - 1.0) * 60.0).exp2() * hi.abs().max(lo.abs()).min(1e300),
            _ => f64::from_bits(self.n()),
        }
    }
}

fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}

const N: usize = 1_000_000;

#[test]
fn one_argument_functions_agree() {
    if !d::uses_fma_copy() {
        return;
    }
    type F = fn(f64) -> f64;
    let fs: [(&str, F, F, f64, f64); 15] = [
        ("exp", d::exp, p::f_exp, -750.0, 750.0),
        ("ln", d::ln, p::f_log, 0.0, 1e10),
        ("log10", d::log10, p::f_log10, 0.0, 1e10),
        ("ln_1p", d::ln_1p, p::f_log1p, -1.0, 10.0),
        ("sin", d::sin, p::f_sin, -100.0, 100.0),
        ("cos", d::cos, p::f_cos, -100.0, 100.0),
        ("sinh", d::sinh, p::f_sinh, -710.0, 710.0),
        ("cosh", d::cosh, p::f_cosh, -710.0, 710.0),
        ("tanh", d::tanh, p::f_tanh, -20.0, 20.0),
        ("asinh", d::asinh, p::f_asinh, -1e6, 1e6),
        ("acosh", d::acosh, p::f_acosh, 1.0, 1e6),
        ("asin", d::asin, p::f_asin, -1.0, 1.0),
        ("acos", d::acos, p::f_acos, -1.0, 1.0),
        ("rsqrt", d::rsqrt, p::f_rsqrt, 0.0, 1e10),
        ("sin_cos", |x| d::sin_cos(x).1, |x| p::f_sincos(x).1, -100.0, 100.0),
    ];
    for (name, f, g, lo, hi) in fs {
        let mut r = R(0x9E37_79B9_7F4A_7C15 ^ name.len() as u64);
        for _ in 0..N {
            let x = r.arg(lo, hi);
            assert!(same(f(x), g(x)), "{name}({x:e}): {:e} vs {:e}", f(x), g(x));
        }
    }
}

#[test]
fn pow_and_hypot_agree() {
    if !d::uses_fma_copy() {
        return;
    }
    let mut r = R(0x1234_5678);
    for _ in 0..N {
        let (x, y) = match r.n() % 4 {
            0 => (f64::from_bits(r.n()), f64::from_bits(r.n())),
            1 => ((r.u() * 40.0 - 20.0).exp2(), (r.u() * 2.0 - 1.0) * 10.0),
            2 => (1.0 + (r.u() - 0.5) * 1e-6, (r.u() * 2.0 - 1.0) * 1e7),
            _ => (r.u() * 100.0, ((r.n() % 41) as f64 - 20.0) * 0.5),
        };
        assert!(same(d::pow(x, y), p::f_pow(x, y)), "pow({x:e}, {y:e})");
        assert!(same(d::hypot(x, y), p::f_hypot(x, y)), "hypot({x:e}, {y:e})");
    }
}

#[test]
fn pow2_is_two_pows() {
    // on every CPU: pow2 must give the bits of two separate pow calls on the same path (the FMA copy shares the
    // logarithm of x; FMA against plain is pow_and_hypot_agree)
    let mut r = R(0x5151_2026);
    let sp = [0.0, -0.0, 1.0, -1.0, 2.0, -2.0, 0.5, -0.5, 3.0, f64::INFINITY, f64::NEG_INFINITY, f64::NAN, 1e300, -1e-300];
    for _ in 0..N {
        let (x, y1, y2) = match r.n() % 5 {
            0 => (f64::from_bits(r.n()), f64::from_bits(r.n()), f64::from_bits(r.n())),
            1 => {
                // the transformer core: q = 1 + |x|^n, q^(1/n) and q^(-(n+1)/n)
                let n = 0.5 + r.u() * 20.0;
                let x = ((r.u() * 2.0 - 1.0) * 40.0).exp2();
                (1.0 + d::pow(x, n), 1.0 / n, -(n + 1.0) / n)
            }
            2 => (sp[(r.n() % 14) as usize], sp[(r.n() % 14) as usize], (r.u() * 2.0 - 1.0) * 10.0),
            3 => (-(r.u() * 100.0), ((r.n() % 41) as f64 - 20.0), ((r.n() % 41) as f64 - 20.0) * 0.5),
            _ => (r.u() * 100.0, sp[(r.n() % 14) as usize], (r.u() * 2.0 - 1.0) * 1e3),
        };
        let (a, b) = d::pow2(x, y1, y2);
        assert!(same(a, d::pow(x, y1)) && same(b, d::pow(x, y2)), "pow2({x:e}, {y1:e}, {y2:e})");
    }
}

#[test]
fn pow_minus_half_of_huge_bases() {
    // on every CPU: pxfm's plain path returned NaN for pow(x, -0.5) from x = 2^997 (1.34e300) on; the dispatch's
    // plain path scales such x by 2^-200 (exact) and gives the correctly rounded 1 / sqrt(x) (values checked with
    // mpmath at 300 bits), the bits of the FMA path
    let known = [(1e308, 0x1ff5_73d6_8f90_3ea2u64), (1.3393857490036326e300, 0x20c6_a09e_67e9_45b3), (f64::MAX, 0x1ff0_0000_0000_0000)];
    for (x, want) in known {
        assert_eq!(p::f_pow(x, -0.5).to_bits(), want, "plain pow({x:e}, -0.5)");
        assert_eq!(d::pow(x, -0.5).to_bits(), want, "pow({x:e}, -0.5)");
        let (a, b) = d::pow2(x, -0.5, 0.5);
        assert_eq!((a.to_bits(), b.to_bits()), (want, x.sqrt().to_bits()), "pow2({x:e}, -0.5, 0.5)");
    }
    let mut r = R(0x0997_2026);
    for _ in 0..N {
        // every base from 2^900 to the largest double, and the edge 2^997 within a few units
        let x = if r.n() % 8 == 0 {
            f64::from_bits(((1023 + 997) << 52) + (r.n() % 64) - 32)
        } else {
            f64::from_bits(((1023 + 900 + r.n() % 124) << 52) | (r.n() & ((1 << 52) - 1)))
        };
        let v = p::f_pow(x, -0.5);
        assert!(v.is_finite() && v > 0.0, "plain pow({x:e}, -0.5) = {v:e}");
        assert!(same(v, d::pow(x, -0.5)), "pow({x:e}, -0.5): {:e} vs {v:e}", d::pow(x, -0.5));
    }
}
