//! The one Fourier core of the engine: the windows with their gains, a real FFT, tones and the distortion figures (THD,
//! THD+N, SNR, SINAD, SFDR, ENOB) for the report, and the period-locked `.four` harmonic sum for the `.four` analysis and
//! the THD path.
//!
//! The spectrum half moved here from `bs-verify/src/spectrum.rs` (a port of `ui/src/panels/scope/spectrum.ts`, the live
//! FFT tab), so the engine, the WASM build, the report and the analyses share one FFT and one THD path: this is the only
//! FFT in Rust. The `.four` half follows ngspice-47: the last whole periods of the run, interpolated onto a fixed uniform
//! grid, a direct sum at the harmonics (no window, because whole periods are coherent), magnitudes and phases normalised
//! to the fundamental, and THD. Its numbers were checked against ngspice-47's own `fourier` tables on its own transients.
//!
//! Every transcendental goes through [`crate::math::CrMath`] (`cr_cos`, `cr_sin`, `cr_sin_cos`, `cr_atan2`, `cr_hypot`,
//! `cr_log10`, `cr_powf`): the engine sources may not call the platform's libm (the test in `math.rs`), because the FFT
//! twiddles, the windows and the `.four` grid interpolation must give the same bits in the live view (wasm32) and natively.
//! The `.four` phase sum uses the correctly rounded `cr_sin_cos` at the exact angles `2π·n·k/grid`; the phase itself is
//! `cr_atan2(cos-coefficient, sin-coefficient)`, so a sine that starts at the window start reads 0°.
//!
//! Spectrum conventions (the ones a bench spectrum analyser uses): `amp[k]` is the single-sided PEAK amplitude of bin k,
//! corrected for the window's coherent gain, so a bin-centred sine of A volts peak reads A in every window. Power in a band
//! of bins is `sum(amp^2) / (2 ENBW)`, which does not depend on where a tone falls between bins.
//!
//! `.four` conventions (ngspice-47, read off its printed tables): the window is the last `periods` whole periods,
//! `[t_end - periods/f0, t_end]`; the uniform grid has `grid` points per period at `t0 + k·T/grid` for
//! `k = 0 .. grid·periods - 1` (no duplicate endpoint), the transient is linearly interpolated onto it (ngspice's
//! "Interpolation Degree: 1"), harmonic `n` reads `mag·sin(2π·n·f0·(t - from) + phase_deg)` with `from` the window start,
//! and the normalised phase is `phase(n) - phase(1)`. ngspice-47's defaults are harmonics 1..=9 (`nfreqs` = 10), 200 grid
//! points per period and one period; the same numbers are the defaults here, and the harmonic count can be raised to 50.

use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::diag::{codes, Diag};
use crate::math::CrMath;

pub const WINDOWS: &[(&str, &str, usize)] = &[
    ("hann", "Hann", 2),
    ("hamming", "Hamming", 2),
    ("blackman", "Blackman", 3),
    ("blackmanharris", "Blackman-Harris", 4),
    ("flattop", "Flat top", 5),
    ("rect", "Rectangular", 2),
];

/// FFT size cap, as `FFT_CAP` in the app.
pub const FFT_CAP: usize = 1 << 20;

/// `!(a > b)` with the NaN cases kept as the negation has them (a comparison with NaN is false, so `!(…)` is true).
/// Written out because the negated comparison trips clippy's partial-order lint, and the NaN branch is meant: a NaN
/// sample must take the same branch as "not greater".
#[inline]
fn not_greater(a: f64, b: f64) -> bool {
    a.is_nan() || b.is_nan() || a <= b
}

/// Canonical window id (unknown names fall back to Hann, as the app does).
pub fn window_id(name: &str) -> &'static str {
    let n = name.trim().to_ascii_lowercase();
    let n = match n.as_str() {
        "rectangular" | "none" | "boxcar" => "rect",
        "blackman-harris" | "blackman_harris" => "blackmanharris",
        "flat top" | "flat-top" => "flattop",
        o => o,
    };
    WINDOWS.iter().find(|w| w.0 == n).map(|w| w.0).unwrap_or("hann")
}
pub fn window_label(id: &str) -> &'static str {
    WINDOWS.iter().find(|w| w.0 == id).map(|w| w.1).unwrap_or("Hann")
}
pub fn lobe_of(id: &str) -> usize {
    WINDOWS.iter().find(|w| w.0 == id).map(|w| w.2).unwrap_or(2)
}

fn coef(name: &str) -> &'static [f64] {
    match name {
        "rect" => &[1.0],
        "hamming" => &[0.54, 0.46],
        "blackman" => &[0.42, 0.5, 0.08],
        "blackmanharris" => &[0.35875, 0.48829, 0.14128, 0.01168],
        "flattop" => &[0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
        _ => &[0.5, 0.5],
    }
}

/// The window's samples (periodic form).
pub fn window_coeffs(name: &str, n: usize) -> Vec<f64> {
    let c = coef(window_id(name));
    (0..n)
        .map(|k| {
            let x = 2.0 * PI * k as f64 / n as f64;
            c.iter().enumerate().map(|(j, a)| (if j % 2 == 1 { -1.0 } else { 1.0 }) * a * (j as f64 * x).cr_cos()).sum()
        })
        .collect()
}

/// (coherent gain, equivalent noise bandwidth in bins, sum) of a window.
pub fn window_figures(w: &[f64]) -> (f64, f64, f64) {
    let n = w.len() as f64;
    let (s, s2) = w.iter().fold((0.0, 0.0), |a, v| (a.0 + v, a.1 + v * v));
    (s / n, if s != 0.0 { n * s2 / (s * s) } else { 1.0 }, s)
}

/// In-place complex FFT (n a power of two).
pub fn fft_in_place(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    if n < 2 {
        return;
    }
    let bits = n.trailing_zeros();
    for i in 0..n {
        let j = i.reverse_bits() >> (usize::BITS - bits);
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let cos: Vec<f64> = (0..n / 2).map(|k| (2.0 * PI * k as f64 / n as f64).cr_cos()).collect();
    let sin: Vec<f64> = (0..n / 2).map(|k| -(2.0 * PI * k as f64 / n as f64).cr_sin()).collect();
    let mut len = 2;
    while len <= n {
        let half = len >> 1;
        let step = n / len;
        let mut i = 0;
        while i < n {
            let mut tw = 0;
            for j in 0..half {
                let (a, b) = (i + j, i + j + half);
                let vr = re[b] * cos[tw] - im[b] * sin[tw];
                let vi = re[b] * sin[tw] + im[b] * cos[tw];
                re[b] = re[a] - vr;
                im[b] = im[a] - vi;
                re[a] += vr;
                im[a] += vi;
                tw += step;
            }
            i += len;
        }
        len <<= 1;
    }
}

/// FFT of n real samples (a power of two, n >= 4): bins 0 ..= n/2.
pub fn real_fft(x: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let n = x.len();
    let h = n >> 1;
    let mut zr: Vec<f64> = (0..h).map(|m| x[2 * m]).collect();
    let mut zi: Vec<f64> = (0..h).map(|m| x[2 * m + 1]).collect();
    fft_in_place(&mut zr, &mut zi);
    let (mut re, mut im) = (vec![0.0; h + 1], vec![0.0; h + 1]);
    for k in 0..=h {
        let (a, b) = (k % h, (h - k) % h);
        let (er, ei) = ((zr[a] + zr[b]) / 2.0, (zi[a] - zi[b]) / 2.0);
        let (or, oi) = ((zi[a] + zi[b]) / 2.0, -(zr[a] - zr[b]) / 2.0);
        let (c, s) = ((2.0 * PI * k as f64 / n as f64).cr_cos(), -(2.0 * PI * k as f64 / n as f64).cr_sin());
        re[k] = er + or * c - oi * s;
        im[k] = ei + or * s + oi * c;
    }
    (re, im)
}

#[derive(Clone, Debug)]
pub struct Spectrum {
    pub n: usize,
    pub dt: f64,
    pub df: f64,
    /// Single-sided peak amplitude per bin 0 ..= n/2.
    pub amp: Vec<f64>,
    pub window: &'static str,
    pub enbw: f64,
    pub cg: f64,
}

/// Spectrum of n uniformly sampled points (n a power of two).
pub fn spectrum_of(u: &[f64], dt: f64, window: &str) -> Spectrum {
    let n = u.len();
    let name = window_id(window);
    let w = window_coeffs(name, n);
    let (cg, enbw, sum) = window_figures(&w);
    let xs: Vec<f64> = u.iter().zip(&w).map(|(v, w)| if v.is_finite() { v * w } else { 0.0 }).collect();
    let (re, im) = real_fft(&xs);
    let amp = (0..=n / 2)
        .map(|k| {
            let m = re[k].cr_hypot(im[k]) / sum;
            if k == 0 || k == n / 2 {
                m
            } else {
                2.0 * m
            }
        })
        .collect();
    Spectrum { n, dt, df: 1.0 / (n as f64 * dt), amp, window: name, enbw, cg }
}

/// Samples of any spacing resampled onto a uniform grid of a power of two points (at least one per sample up to `cap`).
pub fn uniform_grid(t: &[f64], v: &[f64], points: usize, cap: usize) -> (Vec<f64>, f64) {
    let m = t.len();
    let (t0, t1) = (t[0], t[m - 1]);
    let mut n = 1usize;
    while n < cap.min(points.max(m)) {
        n <<= 1;
    }
    let dt = (t1 - t0) / (n as f64 - 1.0);
    let mut u = vec![0.0; n];
    let val = |k: usize| if v[k].is_finite() { v[k] } else { 0.0 };
    if m > n {
        let mut area = vec![0.0; m];
        for k in 1..m {
            area[k] = area[k - 1] + (t[k] - t[k - 1]) * (val(k) + val(k - 1)) / 2.0;
        }
        let vals: Vec<f64> = (0..m).map(val).collect();
        let mut j = 0usize;
        let integral = |x: f64, j: &mut usize| {
            while *j < m - 2 && t[*j + 1] < x {
                *j += 1;
            }
            let (a, b) = (t[*j], t[*j + 1]);
            let f = if b > a { ((x - a) / (b - a)).clamp(0.0, 1.0) } else { 0.0 };
            let vx = vals[*j] + (vals[*j + 1] - vals[*j]) * f;
            area[*j] + (x - a) * (vals[*j] + vx) / 2.0
        };
        let mut lo = integral(t0, &mut j);
        for k in 0..n {
            let a = t0.max(t0 + (k as f64 - 0.5) * dt);
            let b = t1.min(t0 + (k as f64 + 0.5) * dt);
            let hi = integral(b, &mut j);
            u[k] = if b > a { (hi - lo) / (b - a) } else { vals[j] };
            lo = hi;
        }
        return (u, dt);
    }
    let mut j = 0usize;
    for k in 0..n {
        let tk = t0 + k as f64 * dt;
        while j < m - 2 && t[j + 1] < tk {
            j += 1;
        }
        let a = t[j];
        let b = if j + 1 < m { t[j + 1] } else { a };
        let f = if b > a { ((tk - a) / (b - a)).clamp(0.0, 1.0) } else { 0.0 };
        let (va, vb) = (v[j], v[(j + 1).min(m - 1)]);
        u[k] = (if va.is_finite() { va } else { 0.0 }) * (1.0 - f) + (if vb.is_finite() { vb } else { 0.0 }) * f;
    }
    (u, dt)
}

pub fn band_mean_square(amp: &[f64], k0: isize, k1: isize, enbw: f64) -> f64 {
    let a = k0.max(0) as usize;
    let b = k1.min(amp.len() as isize - 1);
    if b < 0 {
        return 0.0;
    }
    let s: f64 = (a..=b as usize).map(|k| amp[k] * amp[k]).sum();
    s / (2.0 * enbw)
}

fn centroid(amp: &[f64], k0: isize, k1: isize) -> f64 {
    let (mut sw, mut s) = (0.0, 0.0);
    let a = k0.max(0);
    let b = k1.min(amp.len() as isize - 1);
    for k in a..=b {
        let p = amp[k as usize] * amp[k as usize];
        sw += p;
        s += p * k as f64;
    }
    if sw != 0.0 {
        s / sw
    } else {
        (k0 + k1) as f64 / 2.0
    }
}

/// Mean-square level of a tone at bin `k` that lies so close to DC (`k <= lobe`) that its lower skirt overlaps the DC lobe
/// (a window's DC response is zero from bin `lobe` up, so only the upper skirt is clean): the lower skirt is taken as the
/// mirror image of the upper one, and a neighbouring tone's skirt is never read twice. Only bins `k - w ..= k + w` count.
fn near_dc_mean_square(amp: &[f64], k: usize, w: usize, enbw: f64) -> f64 {
    let mut s = amp[k] * amp[k];
    for d in 1..=w {
        if k + d < amp.len() {
            s += 2.0 * amp[k + d] * amp[k + d];
        }
    }
    s / (2.0 * enbw)
}

/// Fraction of a bin by which a tone near DC lies above (+) or below (-) its peak bin `k`, from the clean upper neighbour only.
/// Exact for a Hann window (offset = (2r - 1) / (r + 1), r = amp[k+1] / amp[k]); other windows: the tone is taken at the bin.
fn near_dc_offset(amp: &[f64], k: usize, enbw: f64) -> f64 {
    if (enbw - 1.5).abs() > 0.02 || not_greater(amp[k], 0.0) || k + 1 >= amp.len() {
        return 0.0;
    }
    let r = amp[k + 1] / amp[k];
    ((2.0 * r - 1.0) / (r + 1.0)).clamp(-0.5, 0.5)
}

/// Half width of the band read for a tone near DC: one bin less than the lobe, so neighbouring harmonics stay apart.
fn near_dc_width(lobe: usize) -> usize {
    lobe.saturating_sub(1).max(1)
}

fn median_of(a: &[f64]) -> f64 {
    let mut b = a.to_vec();
    b.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    if b.is_empty() {
        0.0
    } else {
        b[b.len() >> 1]
    }
}

fn local_floor(amp: &[f64], k: usize, skip: usize) -> f64 {
    let span = 24usize;
    let mut v = vec![];
    let lo = k.saturating_sub(span).max(1);
    let hi = (k + span).min(amp.len().saturating_sub(2));
    for q in lo..=hi {
        if q.abs_diff(k) > skip {
            v.push(amp[q]);
        }
    }
    median_of(&v)
}

#[derive(Clone, Debug)]
pub struct Peak {
    pub k: usize,
    pub f: f64,
    pub rms: f64,
}

/// The strongest tones, strongest first.
pub fn find_peaks(amp: &[f64], df: f64, enbw: f64, lobe: usize, max: usize, ratio: f64) -> Vec<Peak> {
    let n = amp.len();
    if n < 8 {
        return vec![];
    }
    let step = (n / 1024).max(1);
    let all: Vec<f64> = (1..n - 1).step_by(step).map(|k| amp[k]).collect();
    let floor = median_of(&all) * ratio;
    // From bin `lobe` up (a fundamental in bin 2 of a two-period record with a Hann window): the window's DC response is zero
    // there, so DC leakage cannot make a peak, but bin `lobe` must also stand clear of the DC bin itself.
    let mut cand: Vec<usize> = (lobe.max(2)..n - 1)
        .filter(|&k| amp[k] > floor && amp[k] >= amp[k - 1] && amp[k] > amp[k + 1] && (k != lobe || amp[k] > 1e-6 * amp[0]))
        .collect();
    cand.sort_by(|&a, &b| amp[b].partial_cmp(&amp[a]).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<Peak> = vec![];
    for k in cand {
        if out.len() >= max {
            break;
        }
        if out.iter().any(|p| p.k.abs_diff(k) <= 2 * lobe) {
            continue;
        }
        if k <= lobe {
            // too close to DC to read the lower skirt (see near_dc_mean_square)
            out.push(Peak { k, f: (k as f64 + near_dc_offset(amp, k, enbw)) * df, rms: near_dc_mean_square(amp, k, near_dc_width(lobe), enbw).sqrt() });
            continue;
        }
        let (a, b) = (k as isize - lobe as isize, (k + lobe) as isize);
        let c = centroid(amp, a, b);
        out.push(Peak { k, f: c * df, rms: band_mean_square(amp, a, b, enbw).sqrt() });
    }
    out
}

#[derive(Clone, Debug)]
pub struct Harmonic {
    pub h: usize,
    pub f: f64,
    pub rms: f64,
}

#[derive(Clone, Debug)]
pub struct Distortion {
    pub f0: f64,
    pub rms: f64,
    pub harmonics: Vec<Harmonic>,
    /// Ratios of RMS values, 0.01 = 1 %.
    pub thd: f64,
    pub thdn: f64,
    /// Decibels.
    pub snr: f64,
    pub sinad: f64,
    pub sfdr: f64,
    pub enob: f64,
    /// The largest spur outside the fundamental: (frequency, rms).
    pub spur: Option<(f64, f64)>,
    pub noise_rms: f64,
}

/// THD, THD+N, SNR, SINAD and SFDR of the strongest tone. `None` when no tone stands clear of the noise floor.
pub fn distortion(amp: &[f64], df: f64, enbw: f64, lobe: usize, max_harmonic: usize) -> Option<Distortion> {
    let n = amp.len();
    if n < 16 {
        return None;
    }
    let nyq = n - 1;
    let lobe_i = lobe as isize;
    let peaks = find_peaks(amp, df, enbw, lobe, 1, 6.0);
    let p0 = peaks.first()?;
    let fc = p0.f / df;
    // A fundamental in the DC lobe's reach (bin 2 of a two-period record): bands are one bin narrower, the lower skirt is read
    // from its mirror image, the tone sits at its bin, and harmonics may share a bin between two bands (only the centre counts).
    let near_dc = fc.round() <= lobe as f64;
    let hw = if near_dc { near_dc_width(lobe) } else { lobe };
    let hw_i = hw as isize;
    let band = |kc: f64| (kc.round() as isize - hw_i, kc.round() as isize + hw_i);
    let (a1, b1) = band(fc);
    let pf = if near_dc { near_dc_mean_square(amp, fc.round() as usize, hw, enbw) } else { band_mean_square(amp, a1, b1, enbw) };
    if not_greater(pf, 0.0) {
        return None;
    }
    let mut used = vec![false; n];
    for k in a1.max(0)..=b1.min(nyq as isize) {
        used[k as usize] = true;
    }
    let mut harmonics = vec![];
    let mut ph = 0.0;
    for h in 2..=max_harmonic {
        let kh = fc * h as f64;
        if kh + lobe as f64 >= nyq as f64 {
            break;
        }
        let reach = ((h as f64 * 0.12).ceil() as isize).max(1);
        let kr = kh.round() as isize;
        let (mut kb, mut best) = (kr, -1.0f64);
        for q in kr - reach..=kr + reach {
            if q > 0 && (q as usize) < nyq && amp[q as usize] > best {
                best = amp[q as usize];
                kb = q;
            }
        }
        if best < 0.0 {
            continue;
        }
        let kc = if near_dc { kb as f64 } else { centroid(amp, kb - hw_i, kb + hw_i) };
        let (a, b) = band(kc);
        if a <= 0 {
            continue;
        }
        if not_greater(amp[kb as usize], 3.0 * local_floor(amp, kb as usize, lobe + 1)) {
            continue;
        }
        let clash = if near_dc { used[kb as usize] } else { (a..=b.min(nyq as isize)).any(|k| used[k as usize]) };
        if clash {
            continue;
        }
        // (near DC a harmonic must also be a peak of its own: a bin on the fundamental's falling skirt is not one)
        if near_dc && !(amp[kb as usize] >= amp[kb as usize - 1] && amp[kb as usize] >= amp[kb as usize + 1]) {
            continue;
        }
        let ms = if near_dc { near_dc_mean_square(amp, kb as usize, hw, enbw) } else { band_mean_square(amp, a, b, enbw) };
        for k in a..=b.min(nyq as isize) {
            used[k as usize] = true;
        }
        harmonics.push(Harmonic { h, f: kc * df, rms: ms.sqrt() });
        ph += ms;
    }
    let (mut noise, mut n_bins, mut n_used) = (0.0, 0usize, 0usize);
    for k in lobe + 1..nyq {
        n_bins += 1;
        if used[k] {
            n_used += 1;
            continue;
        }
        noise += amp[k] * amp[k];
    }
    noise /= 2.0 * enbw;
    if n_bins > n_used && n_used > 0 {
        noise *= n_bins as f64 / (n_bins - n_used) as f64;
    }
    let (mut sk, mut sv) = (0usize, 0.0f64);
    for k in lobe + 1..nyq {
        if ((k as isize) < a1 || (k as isize) > b1) && amp[k] > sv && amp[k] >= amp[k - 1] && amp[k] >= amp[k + 1] {
            sv = amp[k];
            sk = k;
        }
    }
    let spur = (sk > 0).then(|| (centroid(amp, sk as isize - lobe_i, (sk + lobe) as isize) * df, band_mean_square(amp, sk as isize - lobe_i, (sk + lobe) as isize, enbw).sqrt()));
    let db = |r: f64| 10.0 * r.max(1e-300).cr_log10();
    let sinad = db(pf / (ph + noise).max(1e-300));
    Some(Distortion {
        f0: p0.f,
        rms: pf.sqrt(),
        harmonics,
        thd: (ph / pf).sqrt(),
        thdn: ((ph + noise) / pf).sqrt(),
        snr: db(pf / noise.max(1e-300)),
        sinad,
        sfdr: spur.map(|s| 20.0 * (pf.sqrt() / s.1.max(1e-300)).cr_log10()).unwrap_or(f64::INFINITY),
        enob: (sinad - 1.76) / 6.02,
        spur,
        noise_rms: noise.sqrt(),
    })
}

// ------------------------------------------------------------------ .four: the period-locked harmonic sum

/// Most harmonics [`four`] computes: the `.four` cap.
pub const MAX_HARMONICS: usize = 50;
/// Default number of harmonics: ngspice-47's `nfreqs` = 10 means harmonics 1..=9.
pub const DEFAULT_HARMONICS: usize = 9;
/// Default uniform-grid points per period: ngspice-47's `fourgridsize`.
pub const DEFAULT_GRID: usize = 200;
/// Default number of whole periods in the window: ngspice-47's "No. Periods".
pub const DEFAULT_PERIODS: usize = 1;
/// Fewest grid points per period a window may have.
pub const MIN_GRID: usize = 8;
/// Most grid points one window may hold (`grid × periods`): bounds the work and the memory of the direct sum.
pub const MAX_GRID_POINTS: usize = 1 << 20;

/// What [`four`] analyses: the frequency and the shape of the window and the grid. The defaults are ngspice-47's `.four`
/// defaults; [`FourOptions::at`] sets the frequency and keeps them.
#[derive(Clone, Copy, Debug)]
pub struct FourOptions {
    /// Fundamental frequency in hertz; must be positive. [`Default`] leaves it 0 (a frequency is not a value to guess),
    /// so set it, for example with [`FourOptions::at`].
    pub f0: f64,
    /// Highest harmonic to compute, 1 ..= [`MAX_HARMONICS`]; the default 9 is harmonics 1..=9.
    pub harmonics: usize,
    /// Uniform-grid points per period. The grid must resolve the highest harmonic: more than `2 × harmonics` points.
    pub grid: usize,
    /// Whole periods taken from the end of the run (ngspice's "No. Periods", default 1).
    pub periods: usize,
    /// Seconds after the first sample that the window must start: the settling guard. `None` takes the end of the run as
    /// the only anchor.
    pub settle: Option<f64>,
}

impl Default for FourOptions {
    fn default() -> Self {
        FourOptions { f0: 0.0, harmonics: DEFAULT_HARMONICS, grid: DEFAULT_GRID, periods: DEFAULT_PERIODS, settle: None }
    }
}

impl FourOptions {
    /// The ngspice-47 `.four` defaults at `f0` hertz: harmonics 1..=9, 200 grid points per period, one period, no
    /// settling guard.
    pub fn at(f0: f64) -> Self {
        FourOptions { f0, ..FourOptions::default() }
    }
}

/// One harmonic of a `.four` window.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FourHarmonic {
    /// Harmonic number, 1 = the fundamental.
    pub n: usize,
    /// `n · f0`, in hertz.
    pub freq: f64,
    /// Peak amplitude: harmonic `n` reads `mag · sin(2π·n·f0·(t - from) + phase_deg)`.
    pub mag: f64,
    /// Phase in degrees, in (-180, 180], relative to the window start `from`.
    pub phase_deg: f64,
    /// `mag / mag(1)`.
    pub norm_mag: f64,
    /// `phase_deg(n) - phase_deg(1)`, in degrees.
    pub norm_phase_deg: f64,
}

/// The result of [`four`]: the window and the harmonics of the last whole periods.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Fourier {
    /// The fundamental frequency the harmonics were taken at.
    pub f0: f64,
    /// Grid points per period.
    pub grid: usize,
    /// Whole periods in the window.
    pub periods: usize,
    /// Start of the window in the samples' time: the phase reference.
    pub from: f64,
    /// End of the window: the last sample's time.
    pub to: f64,
    /// Harmonics 1 ..= the requested count, in order.
    pub harmonics: Vec<FourHarmonic>,
    /// `sqrt(Σ_{n≥2} mag(n)²) / mag(1)`, a fraction (0.01 = 1 %), as [`Distortion::thd`].
    pub thd: f64,
    /// DC value of the window samples: `Σ u_k / M`, the mean the harmonic sum leaves out (ngspice's harmonic 0).
    pub dc: f64,
    /// Total RMS of the window samples, DC included: `sqrt(Σ u_k² / M)`. With [`Fourier::dc`] and
    /// `mag(1)² / 2` it gives a Parseval-consistent THD+N on the same grid (see `measure`'s `thdn`).
    pub rms: f64,
}

/// The stop time the Fourier window needs, `t[0] + settle + periods/f0`, when the run ends before it; `None` when the
/// run reaches the window. This is [`four`]'s own window rule (one part in 1e12 of the window of slack, so a run that
/// reaches the window does not fail on the addition's last bit), shared with the code that reports the case as a
/// `W_FOUR_WINDOW` guard instead of reading the message text. `None` for an empty run or an option no window can be
/// built from (those are [`four`]'s other errors).
pub fn window_need(t: &[f64], o: &FourOptions) -> Option<f64> {
    let (Some(&t0), Some(&t_end)) = (t.first(), t.last()) else { return None };
    if o.periods == 0 || !(o.f0.is_finite() && o.f0 > 0.0) {
        return None;
    }
    let span = o.periods as f64 / o.f0;
    let need = t0 + o.settle.unwrap_or(0.0) + span;
    (t_end + 1e-12 * span < need).then_some(need)
}

/// The `.four` harmonic sum of `y(t)` sampled at `t`: the last `o.periods` whole periods of the run, linearly interpolated
/// onto a uniform grid of `o.grid` points per period (ngspice's "Interpolation Degree: 1"), then a direct sum at
/// `n·f0` for `n = 1 ..= o.harmonics`. There is no window: whole periods are coherent and a window would bias the
/// harmonics, which ngspice does not do.
///
/// `from` is the window start and the phase reference: harmonic `n` reads `mag · sin(2π·n·f0·(t - from) + phase_deg)`.
/// `norm_mag` is `mag / mag(1)` and `norm_phase_deg` is `phase_deg(n) - phase_deg(1)`. `thd` is the fraction
/// `sqrt(Σ_{n≥2} mag(n)²) / mag(1)`. `dc` and `rms` are the mean and the total RMS of the same uniform-grid window
/// samples the harmonics are summed from (DC included), so `sqrt(rms² - dc² - mag(1)²/2)` is the window's
/// non-fundamental AC content on the core's own grid: that is what a THD+N measurement needs.
///
/// `Err` is one `E_PARAM` diagnostic for: an f0 that is not a positive number, a harmonic count outside 1 ..= 50, a grid
/// outside 8 ..= 1048576 or one that cannot resolve the highest harmonic, zero periods, a negative or non-finite settling
/// time, arrays of different lengths, fewer than two samples, times that do not increase, a run that does not reach the
/// window after settling (the message names the stop time needed), or a signal with no fundamental (magnitude 0), whose
/// harmonics and THD have nothing to be measured against.
pub fn four(t: &[f64], y: &[f64], o: &FourOptions) -> Result<Fourier, Vec<Diag>> {
    let bad = |m: String, fix: &str| vec![Diag::error(codes::E_PARAM, m, fix.to_string())];
    if !(o.f0.is_finite() && o.f0 > 0.0) {
        return Err(bad(format!("The Fourier frequency f0 = {} Hz is not a positive number.", o.f0), "Give the fundamental frequency in hertz, for example --freq 1k."));
    }
    if o.harmonics == 0 || o.harmonics > MAX_HARMONICS {
        return Err(bad(format!("The Fourier analysis computes 1 to {MAX_HARMONICS} harmonics; {} were asked for.", o.harmonics), "Ask for up to 50 harmonics; the default is 9."));
    }
    if o.grid < MIN_GRID {
        return Err(bad(format!("The Fourier grid has {} points per period; at least {MIN_GRID} are needed.", o.grid), "Use the default of 200 points per period, or a larger number."));
    }
    if o.grid > MAX_GRID_POINTS {
        return Err(bad(format!("The Fourier grid has {} points per period; at most {MAX_GRID_POINTS} are taken.", o.grid), "Use the default of 200 points per period, or a smaller number."));
    }
    if 2 * o.harmonics >= o.grid {
        return Err(bad(
            format!("Harmonic {} is the highest asked for, and it needs more than {} grid points per period; the grid has {}.", o.harmonics, 2 * o.harmonics, o.grid),
            &format!("Raise the grid to at least {} points per period, or ask for fewer harmonics.", 2 * o.harmonics + 1),
        ));
    }
    if o.periods == 0 {
        return Err(bad("The Fourier window needs at least one whole period.".to_string(), "Ask for one period or more."));
    }
    if let Some(s) = o.settle {
        if !(s.is_finite() && s >= 0.0) {
            return Err(bad(format!("The settling time before the Fourier window must be zero or more seconds, not {s}."), "Leave the settling time out, or give the time after which the signal is steady."));
        }
    }
    let npts = match o.grid.checked_mul(o.periods) {
        Some(n) if n <= MAX_GRID_POINTS => n,
        _ => {
            return Err(bad(
                format!("A Fourier window of {} period(s) on {} grid points per period needs {} points; at most {MAX_GRID_POINTS} are taken.", o.periods, o.grid, o.grid.saturating_mul(o.periods)),
                "Use fewer grid points per period or fewer periods.",
            ))
        }
    };
    if t.len() != y.len() {
        return Err(bad(
            format!("The Fourier core needs one value per time sample: {} samples and {} values were given.", t.len(), y.len()),
            "Pass the transient's time and value arrays of the same length.",
        ));
    }
    if t.len() < 2 {
        return Err(bad(format!("The Fourier core needs at least two samples; {} were given.", t.len()), "Run the transient for at least the settling time plus one whole period."));
    }
    for i in 1..t.len() {
        if not_greater(t[i], t[i - 1]) {
            return Err(bad(
                format!("The Fourier samples' times must increase: sample {} is at {} s and sample {} at {} s.", i - 1, t[i - 1], i, t[i]),
                "Pass one transient's time array, in the order it was recorded.",
            ));
        }
    }
    let period = 1.0 / o.f0;
    let span = o.periods as f64 * period;
    let settle = o.settle.unwrap_or(0.0);
    let t_end = t[t.len() - 1];
    if let Some(need) = window_need(t, o) {
        return Err(bad(
            format!("A Fourier window of {} period(s) at {} Hz after {} s of settling must reach {} s; the samples end at {} s.", o.periods, o.f0, settle, need, t_end),
            &format!("Run the transient to at least {} s (raise the stop time).", need),
        ));
    }
    let from = t_end - span;
    let grid = o.grid;
    let dt = period / grid as f64;
    let mut u = Vec::with_capacity(npts);
    let mut j = 0usize;
    for k in 0..npts {
        let x = from + k as f64 * dt;
        while j + 2 < t.len() && t[j + 1] < x {
            j += 1;
        }
        let a = t[j];
        let hi = (j + 1).min(t.len() - 1);
        let b = t[hi];
        let va = if y[j].is_finite() { y[j] } else { 0.0 };
        let vb = if y[hi].is_finite() { y[hi] } else { 0.0 };
        let f = if b > a { ((x - a) / (b - a)).clamp(0.0, 1.0) } else { 0.0 };
        u.push(va + (vb - va) * f);
    }
    // The window's DC and total RMS: the same grid samples as the harmonic sum, so a THD+N built from them and from
    // mag(1) is consistent (the mean square is Parseval's, not a second interpolation of the raw transient).
    let (mut sum, mut sum_sq) = (0.0, 0.0);
    for &v in &u {
        sum += v;
        sum_sq += v * v;
    }
    let dc = sum / npts as f64;
    let rms = (sum_sq / npts as f64).sqrt();
    let mut harmonics = Vec::with_capacity(o.harmonics);
    let scale = 2.0 / npts as f64;
    for n in 1..=o.harmonics {
        let (mut ca, mut sa) = (0.0, 0.0);
        for (k, &v) in u.iter().enumerate() {
            // the harmonic advances 2π·n/grid per grid step; reducing n·k modulo the grid keeps the angle exact and small
            let angle = 2.0 * PI * ((n * k) % grid) as f64 / grid as f64;
            let (s, c) = angle.cr_sin_cos();
            ca += v * c;
            sa += v * s;
        }
        let (ca, sa) = (ca * scale, sa * scale);
        harmonics.push(FourHarmonic {
            n,
            freq: n as f64 * o.f0,
            mag: ca.cr_hypot(sa),
            phase_deg: ca.cr_atan2(sa).to_degrees(),
            norm_mag: 1.0,
            norm_phase_deg: 0.0,
        });
    }
    let mag1 = harmonics[0].mag;
    let phase1 = harmonics[0].phase_deg;
    if not_greater(mag1, 0.0) {
        return Err(bad(
            format!("The Fourier analysis found no component at {} Hz: the fundamental magnitude is 0, so the harmonics and the THD have nothing to be measured against.", o.f0),
            "Check the frequency against the signal, or analyse a run in which the source is on.",
        ));
    }
    let mut distortion_power = 0.0;
    for h in harmonics.iter_mut() {
        h.norm_mag = h.mag / mag1;
        h.norm_phase_deg = h.phase_deg - phase1;
        if h.n > 1 {
            distortion_power += h.mag * h.mag;
        }
    }
    Ok(Fourier { f0: o.f0, grid, periods: o.periods, from, to: t_end, harmonics, thd: distortion_power.sqrt() / mag1, dc, rms })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A bin-centred sine with a 2nd and 3rd harmonic and no noise: amplitudes and THD are exact in every window.
    fn tone(n: usize, dt: f64, f0: f64, h2: f64, h3: f64) -> Vec<f64> {
        (0..n).map(|k| {
            let t = k as f64 * dt;
            (2.0 * PI * f0 * t).cr_sin() + h2 * (2.0 * PI * 2.0 * f0 * t).cr_sin() + h3 * (2.0 * PI * 3.0 * f0 * t).cr_sin() + 0.5
        }).collect()
    }

    #[test]
    fn a_bin_centred_sine_reads_its_amplitude_in_every_window() {
        let (n, dt) = (4096, 1e-5);
        let f0 = 10.0 / (n as f64 * dt);
        let u = tone(n, dt, f0, 0.0, 0.0);
        for (w, _, _) in WINDOWS {
            let sp = spectrum_of(&u, dt, w);
            let k = (f0 / sp.df).round() as usize;
            assert!((sp.amp[k] - 1.0).abs() < 1e-9, "{w}: {}", sp.amp[k]);
            assert!((sp.amp[0] - 0.5).abs() < 1e-9, "{w}: dc {}", sp.amp[0]);
        }
    }

    #[test]
    fn thd_of_known_harmonics() {
        let (n, dt) = (8192, 1e-5);
        let df = 1.0 / (n as f64 * dt);
        let f0 = 100.0 * df;
        let u = tone(n, dt, f0, 0.01, 0.003);
        let sp = spectrum_of(&u, dt, "blackmanharris");
        let d = distortion(&sp.amp, sp.df, sp.enbw, lobe_of("blackmanharris"), 9).expect("tone found");
        let want = (0.01f64 * 0.01 + 0.003 * 0.003).sqrt();
        assert!((d.f0 - f0).abs() < df * 0.01, "f0 {}", d.f0);
        assert!((d.thd - want).abs() / want < 0.01, "thd {} vs {}", d.thd, want);
        assert_eq!(d.harmonics.len(), 2);
        assert!((d.rms - 1.0 / 2f64.sqrt()).abs() < 1e-3);
        assert!(d.sinad > 39.0 && d.sfdr > 38.0 && d.sfdr < 42.0, "sfdr {}", d.sfdr);
    }

    /// A fundamental in FFT bin 2 (two periods in the record), odd harmonics like a symmetric clipper. The peak search used to
    /// start at bin 1 + lobe and picked a harmonic. Closed form: THD = sqrt(sum a_h^2) / a_1. On two periods neighbouring
    /// harmonics (every 2 bins) share bins in a Hann window and the DC lobe hides the fundamental's lower skirt (read from its
    /// mirror image), so the figure is held to 3 % of itself, not the 0.1 % of a long record.
    #[test]
    fn a_fundamental_in_bin_two_is_found_and_its_thd_is_close_to_the_closed_form() {
        let (n, dt) = (4096usize, 1e-6f64);
        let f = 2.0 / (n as f64 * dt);
        let a = [1.0, 0.0, 0.2, 0.0, 0.12, 0.0, 0.07, 0.0, 0.04];
        let u: Vec<f64> = (0..n)
            .map(|k| a.iter().enumerate().map(|(i, &x)| x * (2.0 * PI * (i + 1) as f64 * f * k as f64 * dt + 0.4 * i as f64).cr_sin()).sum())
            .collect();
        let want = a[1..].iter().map(|x| x * x).sum::<f64>().sqrt() / a[0];
        for w in ["hann", "hamming"] {
            let sp = spectrum_of(&u, dt, w);
            let d = distortion(&sp.amp, sp.df, sp.enbw, lobe_of(w), 9).expect(w);
            assert!((d.f0 - f).abs() < sp.df * 0.2, "{w} f0 {}", d.f0);
            assert!((d.thd - want).abs() < want * 0.03, "{w} thd {} vs {}", d.thd, want);
            assert_eq!(d.harmonics.len(), 4, "{w} harmonics");
        }
    }

    /// DC plus a tone in bin 2: the tone is the fundamental and DC does not inflate its level. Pure DC: no peak in the DC lobe (rounding noise further out may show as a peak, as it always did).
    #[test]
    fn dc_is_never_taken_for_a_fundamental_near_bin_two() {
        let (n, dt) = (4096usize, 1e-6f64);
        let f = 2.0 / (n as f64 * dt);
        let u: Vec<f64> = (0..n).map(|k| 0.3 + (2.0 * PI * f * k as f64 * dt).cr_sin()).collect();
        let sp = spectrum_of(&u, dt, "hann");
        let d = distortion(&sp.amp, sp.df, sp.enbw, lobe_of("hann"), 9).expect("tone found");
        assert!((d.f0 - f).abs() < sp.df * 0.05 && (d.rms - 1.0 / 2f64.sqrt()).abs() < 0.01 && d.thd < 1e-6, "{} {} {}", d.f0, d.rms, d.thd);
        let dc = vec![0.7; n];
        for w in ["hann", "blackmanharris", "flattop", "rect"] {
            let sp = spectrum_of(&dc, dt, w);
            let near0: Vec<usize> = find_peaks(&sp.amp, sp.df, sp.enbw, lobe_of(w), 20, 4.0).iter().map(|p| p.k).filter(|&k| k <= lobe_of(w) + 1).collect();
            assert!(near0.is_empty(), "{w}: {near0:?}");
        }
    }

    /// A pure tone at 1.994 and 2.3 periods: its own skirt must not be read as harmonics, and its frequency is within 0.05 bin.
    #[test]
    fn a_pure_tone_near_bin_two_has_no_harmonics() {
        let n = 4096usize;
        for per in [1.994f64, 2.3] {
            let u: Vec<f64> = (0..n).map(|k| 0.3 * (2.0 * PI * per * k as f64 / n as f64).cr_sin()).collect();
            let sp = spectrum_of(&u, 1.0 / n as f64, "hann");
            let d = distortion(&sp.amp, sp.df, sp.enbw, 2, 9).expect("tone found");
            assert!((d.f0 / sp.df - per).abs() < 0.05 && d.thd < 0.005, "{per}: f0 {} bins, thd {}", d.f0 / sp.df, d.thd);
        }
    }

    #[test]
    fn window_names_fall_back_to_hann() {
        assert_eq!(window_id("Rectangular"), "rect");
        assert_eq!(window_id("blackman-harris"), "blackmanharris");
        assert_eq!(window_id("nonsense"), "hann");
        let (cg, enbw, _) = window_figures(&window_coeffs("hann", 1024));
        assert!((cg - 0.5).abs() < 1e-12 && (enbw - 1.5).abs() < 1e-9);
    }

    #[test]
    fn uneven_samples_are_put_on_a_power_of_two_grid() {
        let t: Vec<f64> = (0..1000).map(|k| (k as f64 / 999.0).cr_powf(1.2)).collect();
        let v: Vec<f64> = t.iter().map(|x| x * 2.0).collect();
        let (u, dt) = uniform_grid(&t, &v, 512, FFT_CAP);
        assert_eq!(u.len(), 1024);
        assert!((u[1023] - 2.0).abs() < 1e-9 && (dt * 1023.0 - 1.0).abs() < 1e-9);
    }

    /// The numbers the app's TypeScript (`ui/src/panels/scope/spectrum.ts`) gives for the same samples: a 1234.5 Hz tone
    /// with two harmonics and a little noise, unevenly spaced in time. The figures were printed by node from that file.
    #[test]
    fn the_port_gives_the_numbers_of_the_app() {
        let (n, dt) = (20000usize, 1e-5f64);
        let t: Vec<f64> = (0..n).map(|k| k as f64 * dt + 2e-7 * (k as f64 * 0.37).cr_sin()).collect();
        let tau = 2.0 * PI;
        let v: Vec<f64> = (0..n)
            .map(|k| {
                let x = t[k];
                0.5 + (tau * 1234.5 * x).cr_sin() + 0.02 * (tau * 2469.0 * x + 0.3).cr_sin() + 0.005 * (tau * 3703.5 * x).cr_sin() + 1e-4 * ((k * k) as f64 * 0.001).cr_sin()
            })
            .collect();
        // window, f0, rms, thd, thdn, snr, sinad, sfdr, noise rms
        let want: [(&str, f64, f64, f64, f64, f64, f64, f64, f64); 3] = [
            ("hann", 1234.5000844021404, 0.7067411730087917, 0.02058082134812402, 0.021322965360729904, 45.07258541437491, 33.42304797203831, 33.99280885754735, 0.003941224031875371),
            ("blackmanharris", 1234.4999975563476, 0.7067516707298637, 0.020581886963421215, 0.020583291127797214, 72.38052050699464, 33.72970366594564, 33.992344251482436, 0.0001699185598208157),
            ("rect", 1234.9971064534857, 0.7038695723895353, 0.02082269062176318, 0.09452922075248828, 20.704692383732453, 20.48867844358434, 33.889835283114856, 0.06490192411242396),
        ];
        let (u, d) = uniform_grid(&t, &v, 16384, FFT_CAP);
        for (w, f0, rms, thd, thdn, snr, sinad, sfdr, noise) in want {
            let sp = spectrum_of(&u, d, w);
            let x = distortion(&sp.amp, sp.df, sp.enbw, lobe_of(w), 9).expect(w);
            let near = |a: f64, b: f64, what: &str| assert!((a - b).abs() <= 1e-6 * b.abs().max(1e-9), "{w} {what}: {a} against the app's {b}");
            near(sp.df, 5.000102039002854, "bin spacing");
            near(x.f0, f0, "f0");
            near(x.rms, rms, "rms");
            near(x.thd, thd, "thd");
            near(x.thdn, thdn, "thd+n");
            near(x.snr, snr, "snr");
            near(x.sinad, sinad, "sinad");
            near(x.sfdr, sfdr, "sfdr");
            near(x.noise_rms, noise, "noise");
            assert_eq!(x.harmonics.len(), 2, "{w}");
        }
    }

    // ---------------------------------------------------------------- .four

    const F0: f64 = 1e3;
    const T: f64 = 1e-3;

    /// One whole period of samples, `t_k = k·T/n` for `k = 0..=n` (the endpoint is included, so the last sample is the
    /// end of the period and the window is `[0, T]`).
    fn one_period(n: usize, y: impl Fn(f64) -> f64) -> (Vec<f64>, Vec<f64>) {
        let t: Vec<f64> = (0..=n).map(|k| k as f64 * T / n as f64).collect();
        let v: Vec<f64> = t.iter().map(|&x| y(x)).collect();
        (t, v)
    }

    /// The defaults are ngspice-47's, and a frequency that was not set is refused rather than guessed.
    #[test]
    fn the_defaults_are_ngspices() {
        let d = FourOptions::default();
        assert_eq!((d.harmonics, d.grid, d.periods, d.settle), (9, 200, 1, None));
        assert_eq!(FourOptions::at(F0).f0, F0);
        let (t, y) = one_period(64, |x| (2.0 * PI * F0 * x).cr_sin());
        let e = four(&t, &y, &FourOptions::default()).unwrap_err();
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].code, codes::E_PARAM);
        assert!(e[0].message.contains("not a positive number"), "{}", e[0].message);
    }

    /// A pure sine on a grid exactly one period long: the fundamental is exact and the other harmonics are at round-off.
    /// The THD floor is about 2e-16 (the sums leave that much), so the test holds it below 1e-12.
    #[test]
    fn a_pure_sine_has_no_harmonics() {
        let (t, y) = one_period(1024, |x| (2.0 * PI * F0 * x).cr_sin());
        let r = four(&t, &y, &FourOptions { grid: 1024, ..FourOptions::at(F0) }).expect("a sine has a fundamental");
        assert_eq!((r.grid, r.periods), (1024, 1));
        assert_eq!(r.f0, F0);
        assert!(r.from.abs() < 1e-15 && (r.to - T).abs() < 1e-15, "window {} .. {}", r.from, r.to);
        let h1 = &r.harmonics[0];
        assert!((h1.mag - 1.0).abs() < 1e-12, "fundamental magnitude {}", h1.mag);
        assert!(h1.phase_deg.abs() < 1e-9, "fundamental phase {}", h1.phase_deg);
        for h in &r.harmonics[1..] {
            assert!(h.mag < 1e-12, "harmonic {} magnitude {}", h.n, h.mag);
        }
        assert!(r.thd < 1e-12, "THD {}", r.thd);
    }

    /// A sine with a known 2nd and 3rd harmonic: their amplitudes and phases come back. The samples land exactly on the
    /// grid, so the round-off is about 1e-14 relative and 1e-12 degree; the test holds the brief's 1e-4 and 0.01 degree
    /// with four orders to spare and states the tighter numbers it actually meets.
    #[test]
    fn known_harmonics_keep_their_amplitude_and_phase() {
        let (t, y) = one_period(1024, |x| {
            let th = 2.0 * PI * F0 * x;
            th.cr_sin() + 0.01 * (2.0 * th + 0.7).cr_sin() + 0.003 * (3.0 * th - 1.1).cr_sin()
        });
        let r = four(&t, &y, &FourOptions { grid: 1024, ..FourOptions::at(F0) }).expect("the fundamental is there");
        let want = [(1.0, 0.0), (0.01, 0.7f64.to_degrees()), (0.003, (-1.1f64).to_degrees())];
        for (h, (mag, deg)) in r.harmonics.iter().zip(want) {
            assert!((h.mag - mag).abs() <= 1e-9 * mag, "harmonic {} magnitude {} against {mag} (1e-9 relative)", h.n, h.mag);
            assert!((h.phase_deg - deg).abs() < 1e-6, "harmonic {} phase {} against {deg} deg (1e-6 degree)", h.n, h.phase_deg);
            assert!((h.freq - h.n as f64 * F0).abs() < 1e-9, "harmonic {} frequency {}", h.n, h.freq);
        }
        let want_thd = (0.01f64 * 0.01 + 0.003 * 0.003).sqrt();
        assert!((r.thd - want_thd).abs() <= 1e-12 * want_thd, "THD {} against {want_thd}", r.thd);
        assert!((r.harmonics[1].norm_mag - 0.01).abs() < 1e-9, "normalised 2nd {}", r.harmonics[1].norm_mag);
        assert!((r.harmonics[2].norm_mag - 0.003).abs() < 1e-9, "normalised 3rd {}", r.harmonics[2].norm_mag);
        assert!((r.harmonics[2].norm_phase_deg - (-1.1f64).to_degrees()).abs() < 1e-6, "normalised 3rd phase {}", r.harmonics[2].norm_phase_deg);
    }

    /// The window's DC and total RMS come from the same uniform grid as the harmonics (the THD+N measurement needs
    /// both). A sine on a 0.5 V offset sampled on the grid reads dc = 0.5 and rms = sqrt(0.5² + 1/2) = sqrt(0.75) at
    /// the round-off floor; the offset is not distortion, so the THD stays at its floor.
    #[test]
    fn the_window_reports_its_dc_and_total_rms() {
        let (t, y) = one_period(512, |x| 0.5 + (2.0 * PI * F0 * x).cr_sin());
        let r = four(&t, &y, &FourOptions { grid: 512, ..FourOptions::at(F0) }).expect("a sine has a fundamental");
        assert!((r.dc - 0.5).abs() < 1e-12, "DC {}", r.dc);
        let want = (0.25f64 + 0.5).sqrt();
        assert!((r.rms - want).abs() < 1e-12, "RMS {} against {want}", r.rms);
        assert!(r.thd < 1e-12, "the offset is not distortion: THD {}", r.thd);

        // the buffer holds 3.5 periods and only its last one carries the 1 V offset: dc/rms follow the window, not the
        // buffer (the samples lie on the 200-point grid, so the mean and the mean square are exact)
        let n = 3501usize;
        let t: Vec<f64> = (0..n).map(|k| k as f64 * T / 1000.0).collect();
        let from = t[n - 1] - T;
        let y: Vec<f64> = t.iter().map(|&x| if x < from { (2.0 * PI * F0 * x).cr_sin() } else { 1.0 + (2.0 * PI * F0 * x).cr_sin() }).collect();
        let r = four(&t, &y, &FourOptions::at(F0)).expect("the run holds a whole period");
        assert!((r.from - from).abs() < 1e-15, "window start {} against {}", r.from, from);
        assert!((r.dc - 1.0).abs() < 1e-12, "DC {} of the last period only", r.dc);
        let want = (1.0f64 + 0.5).sqrt();
        assert!((r.rms - want).abs() < 1e-12, "RMS {} against {want}", r.rms);
    }

    /// A fine step that does not divide the period (1.001 µs, about 999 samples per period), so the window starts between
    /// two samples and the whole grid is interpolated. The signal is written against the window start, so the phases are
    /// the source phases. The brief's tolerances for this case are 1e-4 relative and 0.01 degree; the linear
    /// interpolation error is O((2π·f0·dt)²/8) = 5e-6 here, and the measured values are printed in the failure messages.
    #[test]
    fn a_fine_non_aligned_step_keeps_the_stated_tolerances() {
        let dt = 1.001e-6;
        let t: Vec<f64> = (0..1002).map(|k| k as f64 * dt).collect();
        let from = t[t.len() - 1] - T;
        let y: Vec<f64> = t
            .iter()
            .map(|&x| {
                let th = 2.0 * PI * F0 * (x - from);
                th.cr_sin() + 0.01 * (2.0 * th + 0.7).cr_sin() + 0.003 * (3.0 * th - 1.1).cr_sin()
            })
            .collect();
        let r = four(&t, &y, &FourOptions::at(F0)).expect("the run holds one whole period");
        assert!((r.from - from).abs() < 1e-15, "window start {} against {}", r.from, from);
        let want = [(1.0, 0.0), (0.01, 0.7f64.to_degrees()), (0.003, (-1.1f64).to_degrees())];
        for (h, (mag, deg)) in r.harmonics.iter().zip(want) {
            assert!((h.mag - mag).abs() <= 1e-4 * mag, "harmonic {} magnitude {} against {mag} (1e-4 relative)", h.n, h.mag);
            assert!((h.phase_deg - deg).abs() <= 0.01, "harmonic {} phase {} against {deg} deg (0.01 degree)", h.n, h.phase_deg);
        }
        let want_thd = (0.01f64 * 0.01 + 0.003 * 0.003).sqrt();
        assert!((r.thd - want_thd).abs() <= 1e-4 * want_thd, "THD {} against {want_thd}", r.thd);
        for h in &r.harmonics[3..] {
            assert!(h.mag < 1e-6, "harmonic {} magnitude {} (the interpolation leaves below 1e-6)", h.n, h.mag);
        }
    }

    /// 3.5 periods in the buffer (a non-integer number of periods): the core must take the last whole period(s), not the
    /// buffer. The signal is written against the last period's start, so a window one sample off would show in the phases
    /// and the THD; the result is exact because this buffer is sampled on the grid.
    #[test]
    fn whole_periods_are_taken_from_the_end_of_the_buffer() {
        let n = 3501usize;
        let t: Vec<f64> = (0..n).map(|k| k as f64 * T / 1000.0).collect();
        let from = t[n - 1] - T;
        let y: Vec<f64> = t.iter().map(|&x| (2.0 * PI * F0 * (x - from) + 0.4).cr_sin()).collect();
        let r = four(&t, &y, &FourOptions::at(F0)).expect("the run holds one whole period");
        assert!((r.from - from).abs() < 1e-15, "window start {} against {}", r.from, from);
        assert!((r.to - t[n - 1]).abs() < 1e-15, "window end {} against {}", r.to, t[n - 1]);
        assert!((r.harmonics[0].mag - 1.0).abs() < 1e-12, "fundamental magnitude {}", r.harmonics[0].mag);
        assert!((r.harmonics[0].phase_deg - 0.4f64.to_degrees()).abs() < 1e-9, "fundamental phase {}", r.harmonics[0].phase_deg);
        assert!(r.thd < 1e-12, "THD {} (a 3.5-period window would not be a sine)", r.thd);
        // two whole periods: the same answer, and a 2-period window, not the 3.5 periods in the buffer
        let r2 = four(&t, &y, &FourOptions { periods: 2, ..FourOptions::at(F0) }).expect("the run holds two whole periods");
        assert!((r2.from - (t[n - 1] - 2.0 * T)).abs() < 1e-15, "2-period window start {} against {}", r2.from, t[n - 1] - 2.0 * T);
        assert!((r2.harmonics[0].mag - 1.0).abs() < 1e-12, "2-period fundamental magnitude {}", r2.harmonics[0].mag);
        assert!((r2.harmonics[0].phase_deg - 0.4f64.to_degrees()).abs() < 1e-9, "2-period fundamental phase {}", r2.harmonics[0].phase_deg);
        assert!(r2.thd < 1e-12, "2-period THD {}", r2.thd);
    }

    /// A ±1 square sampled at the half-sample offsets `t_k = (k + 0.5)·T/N`: no sample sits on a jump, so the sequence is
    /// a clean square and its discrete harmonics are exact, `4/(N·sin(π·n/N))` for odd n (which tends to `4/(π·n)`; the
    /// gap at n = 9 is `(π·n/N)²/6` = 8e-6 at N = 4096). Even harmonics vanish. THD over the odd harmonics 3..49 is the
    /// finite-series 0.472976; the infinite series is 0.483426, and ngspice-47's 200-point grid reads 0.475128 because
    /// that grid under-resolves the high harmonics (its own table says so). The half-sample offset is a delay of T/(2N)
    /// against the window start, so odd harmonic n reads 180·n/N degrees.
    #[test]
    fn a_square_wave_has_the_odd_harmonic_series() {
        let n = 4096usize;
        let t: Vec<f64> = (0..=n).map(|k| (k as f64 + 0.5) * T / n as f64).collect();
        let y: Vec<f64> = t.iter().map(|&x| if (2.0 * PI * F0 * x).cr_sin() >= 0.0 { 1.0 } else { -1.0 }).collect();
        let discrete = |h: usize| 4.0 / (n as f64 * (PI * h as f64 / n as f64).cr_sin());
        let continuous = |h: usize| 4.0 / (PI * h as f64);
        let r = four(&t, &y, &FourOptions { grid: n, harmonics: MAX_HARMONICS, ..FourOptions::at(F0) }).expect("the square has a fundamental");
        for h in &r.harmonics {
            if h.n % 2 == 0 {
                assert!(h.mag < 1e-12, "even harmonic {} magnitude {}", h.n, h.mag);
                continue;
            }
            let want = discrete(h.n);
            assert!((h.mag - want).abs() <= 1e-12 * want, "harmonic {} magnitude {} against the discrete closed form {want}", h.n, h.mag);
            let want_phase = 180.0 * h.n as f64 / n as f64;
            assert!((h.phase_deg - want_phase).abs() < 1e-9, "harmonic {} phase {} against {want_phase} deg", h.n, h.phase_deg);
            if h.n <= 9 {
                let c = continuous(h.n);
                assert!((h.mag - c).abs() <= 2e-4 * c, "harmonic {} magnitude {} against 4/(pi n) = {c}", h.n, h.mag);
            }
        }
        let want_thd: f64 = (3..MAX_HARMONICS).step_by(2).map(|h| { let a = discrete(h); a * a }).sum::<f64>().sqrt() / discrete(1);
        assert!((r.thd - want_thd).abs() <= 1e-12 * want_thd, "THD {} against the finite series {want_thd}", r.thd);
        assert!((r.thd - 0.4729762632).abs() < 1e-9, "THD {} is not the 3..49 finite series", r.thd);
        // harmonics 1..=9 only: the same series cut at 9, within 1e-4 of the continuous 0.428795
        let r9 = four(&t, &y, &FourOptions { grid: n, harmonics: 9, ..FourOptions::at(F0) }).expect("the square has a fundamental");
        assert!((r9.thd - 0.428794768).abs() <= 1e-4, "THD to 9 {} against the continuous finite series 0.428794768", r9.thd);
        assert!(r9.thd < 0.483425848, "THD to 9 {} must be below the infinite series", r9.thd);
    }

    /// Every way the options or the samples can be wrong is one E_PARAM diagnostic that names the problem and the fix.
    #[test]
    fn bad_options_and_short_runs_give_a_diagnostic() {
        let (t, y) = one_period(256, |x| (2.0 * PI * F0 * x).cr_sin());
        let good = FourOptions { grid: 64, ..FourOptions::at(F0) };
        assert!(four(&t, &y, &good).is_ok());
        // (options, needle the message must name)
        let cases: Vec<(FourOptions, &str)> = vec![
            (FourOptions { f0: 0.0, ..good }, "not a positive number"),
            (FourOptions { f0: -2.0, ..good }, "not a positive number"),
            (FourOptions { harmonics: 0, ..good }, "1 to 50"),
            (FourOptions { harmonics: MAX_HARMONICS + 1, ..good }, "51"),
            (FourOptions { grid: 4, ..good }, "at least 8"),
            (FourOptions { grid: MIN_GRID, harmonics: 9, ..good }, "grid points per period"),
            (FourOptions { grid: MAX_GRID_POINTS + 1, ..good }, "at most"),
            (FourOptions { periods: 0, ..good }, "one whole period"),
            (FourOptions { periods: usize::MAX, ..good }, "at most"),
            (FourOptions { settle: Some(-1.0), ..good }, "settling time"),
            (FourOptions { settle: Some(f64::NAN), ..good }, "settling time"),
        ];
        for (o, needle) in cases {
            let e = four(&t, &y, &o).expect_err("this call must be refused");
            assert_eq!(e.len(), 1, "{needle}: {e:?}");
            assert_eq!(e[0].code, codes::E_PARAM, "{needle}: {e:?}");
            assert_eq!(e[0].severity, crate::diag::Severity::Error, "{needle}: {e:?}");
            assert!(e[0].message.contains(needle), "message {:?} does not name {needle:?}", e[0].message);
            assert!(!e[0].fix.is_empty(), "{needle}: no fix");
        }
        // a run shorter than the window, and one that does not reach the settling time: the message names the stop time
        let short = [0.0, 0.4 * T];
        let e = four(&short, &[0.0, 0.39], &FourOptions::at(F0)).expect_err("0.4 periods is not a period");
        assert_eq!(e[0].code, codes::E_PARAM);
        assert!(e[0].message.contains("must reach 0.001"), "message {:?}", e[0].message);
        let settle_short = [0.0, 1.5 * T];
        let e = four(&settle_short, &[0.0, 0.1], &FourOptions { settle: Some(0.6 * T), ..FourOptions::at(F0) }).expect_err("the window before settling is not after it");
        assert!(e[0].message.contains("settling"), "message {:?}", e[0].message);
        // sample arrays that are not one run
        let e = four(&t, &y[..10], &good).expect_err("lengths differ");
        assert!(e[0].message.contains("one value per time sample"), "message {:?}", e[0].message);
        let e = four(&[0.0], &[1.0], &good).expect_err("one sample");
        assert!(e[0].message.contains("at least two samples"), "message {:?}", e[0].message);
        let e = four(&[0.0, 0.6 * T, 0.5 * T], &[0.0, 1.0, 2.0], &good).expect_err("times go backwards");
        assert!(e[0].message.contains("must increase"), "message {:?}", e[0].message);
        // a signal with no fundamental: the harmonics have nothing to be normalised against
        let zeros = vec![0.0; t.len()];
        let e = four(&t, &zeros, &good).expect_err("no fundamental");
        assert!(e[0].message.contains("no component"), "message {:?}", e[0].message);
    }
}
