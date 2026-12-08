//! Waveform measurements (min, max, mean, RMS, p-p, frequency, duty, rise / fall time, ripple) and Bode margins for
//! the circuit report. The spectrum is not computed here: it is the engine's one Fourier core, re-exported by
//! [`crate::spectrum`].

use serde::Serialize;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Measurements {
    pub min: f64,
    pub max: f64,
    /// Time-weighted mean over the window.
    pub mean: f64,
    /// Time-weighted RMS over the window.
    pub rms: f64,
    pub pp: f64,
    /// Fundamental frequency from mid-level rising crossings (None if fewer than 2 periods).
    pub freq: Option<f64>,
    /// Fraction of each period above the mid level (None if not periodic).
    pub duty: Option<f64>,
    /// 10 % -> 90 % of the last rising edge (None if no full edge).
    pub rise: Option<f64>,
    /// 90 % -> 10 % of the last falling edge.
    pub fall: Option<f64>,
    /// Peak-to-peak over the last period (periodic) or the last 10 % of the window.
    pub ripple: f64,
    /// Window the ripple was taken over.
    pub ripple_window: (f64, f64),
}

/// Time-weighted integral of y over x (trapezoid).
fn integral(x: &[f64], y: &[f64], f: impl Fn(f64) -> f64) -> f64 {
    let mut acc = 0.0;
    for k in 1..x.len().min(y.len()) {
        acc += 0.5 * (f(y[k - 1]) + f(y[k])) * (x[k] - x[k - 1]);
    }
    acc
}

fn crossings(x: &[f64], y: &[f64], level: f64, rising: bool) -> Vec<f64> {
    let mut v = vec![];
    for k in 1..x.len().min(y.len()) {
        let (a, b) = (y[k - 1], y[k]);
        let hit = if rising { a < level && b >= level } else { a > level && b <= level };
        if hit && b != a {
            v.push(x[k - 1] + (level - a) / (b - a) * (x[k] - x[k - 1]));
        }
    }
    v
}

pub fn measure(x: &[f64], y: &[f64]) -> Measurements {
    let n = x.len().min(y.len());
    let mut m = Measurements::default();
    if n == 0 {
        return m;
    }
    let (x, y) = (&x[..n], &y[..n]);
    m.min = y.iter().cloned().fold(f64::INFINITY, f64::min);
    m.max = y.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    m.pp = m.max - m.min;
    let span = x[n - 1] - x[0];
    if span > 0.0 {
        m.mean = integral(x, y, |v| v) / span;
        m.rms = (integral(x, y, |v| v * v) / span).sqrt();
    } else {
        m.mean = y[0];
        m.rms = y[0].abs();
    }
    let mid = 0.5 * (m.max + m.min);
    let up = crossings(x, y, mid, true);
    let down = crossings(x, y, mid, false);
    if m.pp > 1e-12 * m.max.abs().max(m.min.abs()).max(1e-30) && up.len() >= 3 {
        // average over the last periods (skips start-up)
        let k = up.len();
        let used = (k - 1).min(10);
        let period = (up[k - 1] - up[k - 1 - used]) / used as f64;
        if period > 0.0 {
            m.freq = Some(1.0 / period);
            let t0 = up[k - 2];
            let t1 = up[k - 1];
            if let Some(&td) = down.iter().find(|&&d| d > t0 && d < t1) {
                m.duty = Some((td - t0) / (t1 - t0));
            }
            m.ripple_window = (t0, t1);
        }
    }
    if m.ripple_window == (0.0, 0.0) {
        m.ripple_window = (x[0] + 0.9 * span, x[n - 1]);
    }
    let (r0, r1) = m.ripple_window;
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for k in 0..n {
        if x[k] >= r0 && x[k] <= r1 {
            lo = lo.min(y[k]);
            hi = hi.max(y[k]);
        }
    }
    m.ripple = if hi >= lo { hi - lo } else { 0.0 };
    if m.pp > 0.0 {
        let l10 = m.min + 0.1 * m.pp;
        let l90 = m.min + 0.9 * m.pp;
        let r10 = crossings(x, y, l10, true);
        let r90 = crossings(x, y, l90, true);
        if let Some(&t90) = r90.last() {
            if let Some(&t10) = r10.iter().rev().find(|&&t| t <= t90) {
                m.rise = Some(t90 - t10);
            }
        }
        let f90 = crossings(x, y, l90, false);
        let f10 = crossings(x, y, l10, false);
        if let Some(&t10) = f10.last() {
            if let Some(&t90) = f90.iter().rev().find(|&&t| t <= t10) {
                m.fall = Some(t10 - t90);
            }
        }
    }
    m
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Margins {
    /// Frequency where |H| crosses 0 dB (first, going up in frequency).
    pub f_gain_cross: Option<f64>,
    /// 180 + phase at the gain crossover (degrees).
    pub phase_margin: Option<f64>,
    /// Frequency where the phase crosses -180 deg.
    pub f_phase_cross: Option<f64>,
    /// -|H| dB at the phase crossover.
    pub gain_margin: Option<f64>,
    /// Gain at the first frequency (dB) and the first -3 dB point below it going up.
    pub dc_gain_db: f64,
    pub f_3db: Option<f64>,
    /// Peak gain and the -3 dB points around the peak (band-pass / amplifier bandwidth).
    pub peak_db: f64,
    pub f_peak: f64,
    pub f_low_3db: Option<f64>,
    pub f_high_3db: Option<f64>,
    /// Unwrapped phase (degrees), for plots.
    pub phase_unwrapped: Vec<f64>,
}

/// Margins of a transfer function given as dB and (wrapped) degrees over ascending frequency.
pub fn margins(f: &[f64], db: &[f64], deg: &[f64]) -> Margins {
    let mut m = Margins::default();
    let n = f.len().min(db.len()).min(deg.len());
    if n == 0 {
        return m;
    }
    // unwrap phase
    let mut ph = Vec::with_capacity(n);
    let mut off = 0.0;
    for k in 0..n {
        if k > 0 {
            let d = deg[k] + off - ph[k - 1];
            if d > 180.0 {
                off -= 360.0;
            } else if d < -180.0 {
                off += 360.0;
            }
        }
        ph.push(deg[k] + off);
    }
    // normalise so the low-frequency phase is in (-180, 180]
    let shift = (ph[0] / 360.0).round() * 360.0;
    for p in ph.iter_mut() {
        *p -= shift;
    }
    m.dc_gain_db = db[0];
    let kp = (0..n).max_by(|&i, &j| db[i].partial_cmp(&db[j]).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0);
    m.peak_db = db[kp];
    m.f_peak = f[kp];
    let lf = |a: f64, b: f64, ya: f64, yb: f64, y: f64| -> f64 {
        // log-frequency interpolation
        let t = (y - ya) / (yb - ya);
        10f64.powf(a.log10() + t * (b.log10() - a.log10()))
    };
    for k in 1..n {
        if m.f_3db.is_none() && db[k - 1] >= m.dc_gain_db - 3.0 && db[k] < m.dc_gain_db - 3.0 {
            m.f_3db = Some(lf(f[k - 1], f[k], db[k - 1], db[k], m.dc_gain_db - 3.0));
        }
        if m.f_gain_cross.is_none() && db[k - 1] >= 0.0 && db[k] < 0.0 {
            let fc = lf(f[k - 1], f[k], db[k - 1], db[k], 0.0);
            let t = (fc.log10() - f[k - 1].log10()) / (f[k].log10() - f[k - 1].log10());
            m.f_gain_cross = Some(fc);
            m.phase_margin = Some(180.0 + ph[k - 1] + t * (ph[k] - ph[k - 1]));
        }
        // the gain margin as margin() of MATLAB / python-control gives it: of every point where the phase passes -180 + 360 k,
        // the one nearest 0 dB (the first downward -180 only, as before, read a conditionally stable loop's deep margin, HX2-11)
        let (k0, k1) = (((ph[k - 1] + 180.0) / 360.0).floor(), ((ph[k] + 180.0) / 360.0).floor());
        if k0 != k1 && db[k - 1] >= -250.0 && db[k] >= -250.0 {
            let target = 360.0 * k0.max(k1) - 180.0;
            let fp = lf(f[k - 1], f[k], ph[k - 1], ph[k], target);
            let t = (fp.log10() - f[k - 1].log10()) / (f[k].log10() - f[k - 1].log10());
            let gm = -(db[k - 1] + t * (db[k] - db[k - 1]));
            if m.gain_margin.is_none_or(|g| gm.abs() < g.abs()) {
                m.f_phase_cross = Some(fp);
                m.gain_margin = Some(gm);
            }
        }
    }
    let lvl = m.peak_db - 3.0;
    for k in (1..=kp).rev() {
        if db[k - 1] < lvl && db[k] >= lvl {
            m.f_low_3db = Some(lf(f[k - 1], f[k], db[k - 1], db[k], lvl));
            break;
        }
    }
    for k in kp + 1..n {
        if db[k - 1] >= lvl && db[k] < lvl {
            m.f_high_3db = Some(lf(f[k - 1], f[k], db[k - 1], db[k], lvl));
            break;
        }
    }
    m.phase_unwrapped = ph;
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn square_wave() {
        let x: Vec<f64> = (0..10001).map(|k| k as f64 * 1e-6).collect(); // 10 ms
        let y: Vec<f64> = x.iter().map(|&t| if (t * 1000.0).fract() < 0.25 { 5.0 } else { 0.0 }).collect();
        let m = measure(&x, &y);
        assert!((m.freq.unwrap() - 1000.0).abs() < 1.0, "{:?}", m.freq);
        assert!((m.duty.unwrap() - 0.25).abs() < 0.01, "{:?}", m.duty);
        assert!((m.mean - 1.25).abs() < 0.01);
        assert!((m.pp - 5.0).abs() < 1e-12);
    }

    /// The time-weighted RMS of a sine (W65's MINOR: this test used to call the dead `fft` here; the spectrum is the
    /// engine's one Fourier core now, so only the measurement is tested).
    #[test]
    fn sine_rms() {
        let x: Vec<f64> = (0..20001).map(|k| k as f64 * 1e-6).collect(); // 20 ms
        let y: Vec<f64> = x.iter().map(|&t| 2.0 * (2.0 * std::f64::consts::PI * 1000.0 * t).sin()).collect();
        let m = measure(&x, &y);
        assert!((m.rms - 2.0 / 2f64.sqrt()).abs() < 1e-3);
    }

    #[test]
    fn integrator_margins() {
        // H = 1000 / (s (1 + s/1e4)) ... approximate with closed form on a grid
        let f: Vec<f64> = (0..100).map(|k| 10f64.powf(k as f64 / 20.0)).collect();
        let (mut db, mut ph) = (vec![], vec![]);
        for &fi in &f {
            let w = 2.0 * std::f64::consts::PI * fi;
            let mag = 1e4 / (w * (1.0 + (w / 6.28e4).powi(2)).sqrt());
            db.push(20.0 * mag.log10());
            ph.push(-90.0 - (w / 6.28e4).atan().to_degrees());
        }
        let m = margins(&f, &db, &ph);
        assert!(m.f_gain_cross.is_some());
        let pm = m.phase_margin.unwrap();
        assert!(pm > 80.0 && pm < 90.0, "{pm}");
    }
}
