//! Steady-state comparison of free-running oscillators.
//!
//! A multivibrator, a blocking oscillator or a ring oscillator starts from an unstable operating point: the first
//! transition happens when round-off has grown to a signal, so two correct simulators start the cycle at different
//! times and every later edge sits at a fixed shift from the other simulator's. A point-by-point comparison then
//! measures the start-up, not the model. After the start-up the waveforms are the same periodic function, so the
//! check compares what does not depend on the phase: the period, and over a whole number of periods the mean, the rms
//! and the 2 % / 98 % levels.

/// Result of [`check`].
#[derive(Clone, Debug)]
pub struct Periodic {
    pub pass: bool,
    pub detail: String,
}

/// Period tolerance (relative) and level tolerance (fraction of the reference's peak-to-peak span).
pub const PERIOD_TOL: f64 = 0.01;
pub const LEVEL_TOL: f64 = 0.01;
/// The 2 % / 98 % levels of a wave with narrow spikes depend on how densely the spike was sampled: 3 % of the span.
pub const TAIL_TOL: f64 = 0.03;

/// Rising crossings of the mid level (with 10 % hysteresis) of `y(t)` for `t >= settle`, as interpolated times.
fn crossings(t: &[f64], y: &[f64], settle: f64, lo: f64, hi: f64) -> Vec<f64> {
    let mid = 0.5 * (lo + hi);
    let h = 0.1 * (hi - lo);
    let mut out = vec![];
    let mut armed = false;
    let mut prev: Option<(f64, f64)> = None;
    for (&x, &v) in t.iter().zip(y.iter()) {
        if x < settle {
            continue;
        }
        if v < mid - h {
            armed = true;
        }
        if let Some((px, pv)) = prev {
            if armed && pv < mid && v >= mid {
                let f = (mid - pv) / (v - pv);
                out.push(px + f * (x - px));
                armed = false;
            }
        }
        prev = Some((x, v));
    }
    out
}

fn median_spacing(c: &[f64]) -> Option<f64> {
    if c.len() < 3 {
        return None;
    }
    let mut d: Vec<f64> = c.windows(2).map(|w| w[1] - w[0]).collect();
    d.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    Some(d[d.len() / 2])
}

/// Time-weighted statistics of `y` over `[a, b]` (linear between samples): mean, rms, and the `q` quantiles.
fn window_stats(t: &[f64], y: &[f64], a: f64, b: f64, q: &[f64]) -> Option<(f64, f64, Vec<f64>)> {
    // segments clipped to the window
    let mut seg: Vec<(f64, f64, f64)> = vec![]; // (duration, v0, v1)
    for i in 1..t.len() {
        let (x0, x1) = (t[i - 1], t[i]);
        if x1 <= a || x0 >= b || x1 <= x0 {
            continue;
        }
        let s0 = x0.max(a);
        let s1 = x1.min(b);
        let at = |x: f64| y[i - 1] + (y[i] - y[i - 1]) * (x - x0) / (x1 - x0);
        seg.push((s1 - s0, at(s0), at(s1)));
    }
    let total: f64 = seg.iter().map(|s| s.0).sum();
    if seg.is_empty() || total <= 0.0 {
        return None;
    }
    let mean = seg.iter().map(|s| s.0 * 0.5 * (s.1 + s.2)).sum::<f64>() / total;
    let rms = (seg.iter().map(|s| s.0 * (s.1 * s.1 + s.1 * s.2 + s.2 * s.2) / 3.0).sum::<f64>() / total).sqrt();
    // quantiles of the time-weighted distribution: each segment spread over 8 equal sub-steps
    let mut samples: Vec<(f64, f64)> = vec![];
    for s in &seg {
        for k in 0..8 {
            let f = (k as f64 + 0.5) / 8.0;
            samples.push((s.1 + (s.2 - s.1) * f, s.0 / 8.0));
        }
    }
    samples.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let qs = q
        .iter()
        .map(|&p| {
            let mut acc = 0.0;
            let mut v = samples[0].0;
            for s in &samples {
                acc += s.1;
                v = s.0;
                if acc >= p * total {
                    break;
                }
            }
            v
        })
        .collect();
    Some((mean, rms, qs))
}

/// The common phase reference of one analysis: the first rising mid-level crossing after the start-up of each simulator's
/// wave, the period of each, and the number of whole periods both waves have after that.
#[derive(Clone, Debug)]
pub struct Phase {
    pub ao: f64,
    pub ar: f64,
    pub to: f64,
    pub tr: f64,
    pub k: i64,
}

/// Phase reference from one signal, or None when it is not a clean periodic wave in both simulators (fewer than three
/// crossings, or crossing spacings that scatter by more than 20 %: ringing on a flank counts crossings twice).
pub fn pilot(t: &[f64], yo: &[f64], yr: &[f64], settle: f64) -> Option<Phase> {
    let w: Vec<usize> = (0..t.len()).filter(|&i| t[i] >= settle).collect();
    if w.len() < 8 {
        return None;
    }
    let (rmin, rmax) = w.iter().fold((f64::MAX, f64::MIN), |a, &i| (a.0.min(yr[i]), a.1.max(yr[i])));
    let (omin, omax) = w.iter().fold((f64::MAX, f64::MIN), |a, &i| (a.0.min(yo[i]), a.1.max(yo[i])));
    if rmax <= rmin || omax <= omin {
        return None;
    }
    let co = crossings(t, yo, settle, omin, omax);
    let cr = crossings(t, yr, settle, rmin, rmax);
    let clean = |c: &[f64], m: f64| c.windows(2).all(|w| ((w[1] - w[0]) - m).abs() <= 0.2 * m);
    let (to, tr) = (median_spacing(&co)?, median_spacing(&cr)?);
    if !clean(&co, to) || !clean(&cr, tr) {
        return None;
    }
    let t_end = *t.last()?;
    let k = (((t_end - co[0]) / to).floor().min(((t_end - cr[0]) / tr).floor())) as i64;
    if k < 2 {
        return None;
    }
    Some(Phase { ao: co[0], ar: cr[0], to, tr, k })
}

/// Compare ours (`yo`) and the reference (`yr`) on the common grid `t`, from `settle` on, with the phase reference of the
/// analysis. A flat signal after the start-up (a supply, a bias node) is compared by its level alone.
pub fn check(t: &[f64], yo: &[f64], yr: &[f64], settle: f64, floor: f64, ph: Option<&Phase>) -> Option<Periodic> {
    let w: Vec<usize> = (0..t.len()).filter(|&i| t[i] >= settle).collect();
    if w.len() < 8 {
        return None;
    }
    let (rmin, rmax) = w.iter().fold((f64::MAX, f64::MIN), |a, &i| (a.0.min(yr[i]), a.1.max(yr[i])));
    let (omin, omax) = w.iter().fold((f64::MAX, f64::MIN), |a, &i| (a.0.min(yo[i]), a.1.max(yo[i])));
    let span = rmax - rmin;
    let tl = LEVEL_TOL * span.max(floor);
    let t_end = *t.last()?;
    if span <= 10.0 * floor && omax - omin <= 10.0 * floor {
        let (m1, ..) = window_stats(t, yo, settle, t_end, &[])?;
        let (m2, ..) = window_stats(t, yr, settle, t_end, &[])?;
        let ok = (m1 - m2).abs() <= tl.max(floor);
        return Some(Periodic { pass: ok, detail: format!("steady level: ours {m1:.6e}, reference {m2:.6e}") });
    }
    let ph = ph?;
    let dper = (ph.to - ph.tr).abs() / ph.tr;
    let qs = [0.02, 0.98];
    let (mo, ro, qo) = window_stats(t, yo, ph.ao, ph.ao + ph.k as f64 * ph.to, &qs)?;
    let (mr, rr, qr) = window_stats(t, yr, ph.ar, ph.ar + ph.k as f64 * ph.tr, &qs)?;
    let worst = [(mo - mr).abs(), (ro - rr).abs()].into_iter().fold(0.0f64, f64::max);
    let worst_tail = [(qo[0] - qr[0]).abs(), (qo[1] - qr[1]).abs()].into_iter().fold(0.0f64, f64::max);
    let tt = TAIL_TOL * span.max(floor);
    let pass = dper <= PERIOD_TOL && worst <= tl && worst_tail <= tt;
    Some(Periodic {
        pass,
        detail: format!(
            "periodic steady state, {} periods from {:.4e} s (ours) / {:.4e} s (reference): period {:.6e} vs {:.6e} s ({:.3} %, limit {} %); mean {:.5e} vs {:.5e}, rms {:.5e} vs {:.5e}, 2 % level {:.5e} vs {:.5e}, 98 % level {:.5e} vs {:.5e}; worst mean / rms difference {:.3e} (limit {:.3e} = {} % of the span {:.3e}), worst 2 % / 98 % level difference {:.3e} (limit {:.3e} = {} %)",
            ph.k,
            ph.ao,
            ph.ar,
            ph.to,
            ph.tr,
            100.0 * dper,
            100.0 * PERIOD_TOL,
            mo,
            mr,
            ro,
            rr,
            qo[0],
            qr[0],
            qo[1],
            qr[1],
            worst,
            tl,
            100.0 * LEVEL_TOL,
            span,
            worst_tail,
            tt,
            100.0 * TAIL_TOL
        ),
    })
}

/// Steady-state figures of one transient signal of a switching circuit, as tools/qa/live LV-VS1 reads a vendor-model
/// circuit: over the last quarter of the run, on each simulator's own samples, the time-weighted mean and, for a signal
/// that switches, the frequency of its rising mid-level crossings and its duty (the share of the window above the middle
/// of its swing). A pointwise comparison of such a circuit measures where each switching edge falls and how each
/// simulator started, so it says about 100 % for a converter whose output, frequency and duty agree within 1 %.
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Steady {
    /// The window, [0.75 stop, stop] (s).
    pub from: f64,
    pub to: f64,
    pub mean_ours: f64,
    pub mean_ref: f64,
    /// The reference's scale: its range over [2 %, 100 %] of the run, at least 1 % of its magnitude and the floor.
    pub scale: f64,
    /// What the mean difference is a share of: the larger of `scale` and the reference's level |mean_ref| (a regulated
    /// node, FB at 2.5 V with 0.1 V of range, is judged by its level), at least the circuit's floor ([`Steady::with_floor`]).
    pub norm: f64,
    /// |mean_ours - mean_ref| in % of `norm`.
    pub mean_pct: f64,
    /// Switching signals only (the reference swings by at least half its scale in the window, with at least five
    /// evenly spaced crossings): frequency (Hz) and duty (0..1) of each, None where that simulator's wave is not periodic.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freq_ours: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freq_ref: Option<f64>,
    /// |f_ours - f_ref| / f_ref in %, 100 when the reference switches and ours does not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freq_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duty_ours: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duty_ref: Option<f64>,
    /// |duty_ours - duty_ref| in percentage points (LV-VS1's oscDuty is absolute too), 100 when ours does not switch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duty_pts: Option<f64>,
}

impl Steady {
    /// At least `floor` as the mean's measure: verify gives 1 % of the circuit's largest level, so a node that sits a few
    /// millivolts off ground (an isolated secondary's ground, held only by a Y capacitor) is not judged by its millivolts.
    pub fn with_floor(&mut self, floor: f64) {
        if floor > self.norm {
            self.norm = floor;
            self.mean_pct = 100.0 * (self.mean_ours - self.mean_ref).abs() / self.norm;
        }
    }

    /// The largest of the mean, frequency and duty figures (%).
    pub fn worst(&self) -> f64 {
        [Some(self.mean_pct), self.freq_pct, self.duty_pts].into_iter().flatten().fold(0.0f64, f64::max)
    }

    /// One line for the signal's detail.
    pub fn detail(&self) -> String {
        let mut s = format!(
            "steady state over the last quarter ({:.4e} to {:.4e} s): mean {:.5e} vs {:.5e} ({:.3} % of {:.3e}, the larger of its level and its range)",
            self.from, self.to, self.mean_ours, self.mean_ref, self.mean_pct, self.norm
        );
        if let Some(fr) = self.freq_ref {
            let fo = self.freq_ours.map(|f| format!("{f:.5e}")).unwrap_or_else(|| "not periodic".into());
            let dr = self.duty_ref.unwrap_or(f64::NAN);
            let d_o = self.duty_ours.map(|d| format!("{d:.4}")).unwrap_or_else(|| "-".into());
            s.push_str(&format!(
                ", frequency {fo} vs {fr:.5e} Hz ({:.3} %), duty {d_o} vs {dr:.4} ({:.3} points)",
                self.freq_pct.unwrap_or(f64::NAN),
                self.duty_pts.unwrap_or(f64::NAN)
            ));
        }
        s
    }
}

/// Frequency and duty of `y(t)` over `[a, b]`: rising crossings of the middle of its swing in the window with 10 %
/// hysteresis, None unless there are at least five, evenly spaced (every spacing within 20 % of the median).
fn switching(t: &[f64], y: &[f64], a: f64, b: f64) -> Option<(f64, f64)> {
    let (lo, hi) = t.iter().zip(y).filter(|(x, _)| **x >= a && **x <= b).fold((f64::MAX, f64::MIN), |m, (_, &v)| (m.0.min(v), m.1.max(v)));
    if !(hi > lo) {
        return None;
    }
    let c: Vec<f64> = crossings(t, y, a, lo, hi).into_iter().filter(|x| *x <= b).collect();
    if c.len() < 5 {
        return None;
    }
    let m = median_spacing(&c)?;
    if !c.windows(2).all(|w| ((w[1] - w[0]) - m).abs() <= 0.2 * m) {
        return None;
    }
    let f = (c.len() - 1) as f64 / (c[c.len() - 1] - c[0]);
    let mid = 0.5 * (lo + hi);
    let (mut above, mut total) = (0.0, 0.0);
    for i in 1..t.len() {
        let (x0, x1) = (t[i - 1].max(a), t[i].min(b));
        if x1 <= x0 {
            continue;
        }
        total += x1 - x0;
        if 0.5 * (y[i - 1] + y[i]) > mid {
            above += x1 - x0;
        }
    }
    (total > 0.0).then_some((f, above / total))
}

/// [`Steady`] figures of ours (`to`, `yo`) against the reference (`tr`, `yr`), each on its own time points, for a run
/// to `stop`. `floor`: the smallest scale (1 mV for a voltage). None when a window has no samples.
pub fn steady(to: &[f64], yo: &[f64], tr: &[f64], yr: &[f64], stop: f64, floor: f64) -> Option<Steady> {
    let (a, b) = (0.75 * stop, stop);
    let (mo, ..) = window_stats(to, yo, a, b, &[])?;
    let (mr, ..) = window_stats(tr, yr, a, b, &[])?;
    // the reference's scale, as LV-VS1's scaleOf: its range from 2 % of the run on
    let (smin, smax) = tr.iter().zip(yr).filter(|(t, _)| **t >= 0.02 * stop).fold((f64::MAX, f64::MIN), |m, (_, &v)| (m.0.min(v), m.1.max(v)));
    if !(smax >= smin) {
        return None;
    }
    let scale = (smax - smin).max(0.01 * smax.abs().max(smin.abs())).max(floor);
    let norm = scale.max(mr.abs());
    let mut s = Steady { from: a, to: b, mean_ours: mo, mean_ref: mr, scale, norm, mean_pct: 100.0 * (mo - mr).abs() / norm, ..Default::default() };
    // a switching signal: the reference swings by at least half its scale in the window
    let (wmin, wmax) = tr.iter().zip(yr).filter(|(t, _)| **t >= a && **t <= b).fold((f64::MAX, f64::MIN), |m, (_, &v)| (m.0.min(v), m.1.max(v)));
    if wmax - wmin >= 0.5 * scale {
        if let Some((fr, dr)) = switching(tr, yr, a, b) {
            s.freq_ref = Some(fr);
            s.duty_ref = Some(dr);
            match switching(to, yo, a, b) {
                Some((fo, d_o)) => {
                    s.freq_ours = Some(fo);
                    s.duty_ours = Some(d_o);
                    s.freq_pct = Some(100.0 * (fo - fr).abs() / fr);
                    s.duty_pts = Some(100.0 * (d_o - dr).abs());
                }
                None => {
                    s.freq_pct = Some(100.0);
                    s.duty_pts = Some(100.0);
                }
            }
        }
    }
    Some(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pulse train with a start-up shift: same period and duty, different phase.
    fn train(shift: f64, period: f64, duty: f64, n: usize, dt: f64) -> (Vec<f64>, Vec<f64>) {
        let t: Vec<f64> = (0..n).map(|i| i as f64 * dt).collect();
        let y = t
            .iter()
            .map(|&x| {
                let p = ((x - shift) / period).rem_euclid(1.0);
                if x < shift {
                    0.0
                } else if p < duty {
                    5.0
                } else {
                    0.0
                }
            })
            .collect();
        (t, y)
    }

    #[test]
    fn steady_figures_ignore_the_phase_and_see_frequency_and_duty() {
        // the same wave started at another time (156 periods in the window): mean, frequency and duty agree, pointwise they do not
        let (t, a) = train(0.0034, 0.00032, 0.25, 200000, 1e-6);
        let (_, b) = train(0.0011, 0.00032, 0.25, 200000, 1e-6);
        let s = steady(&t, &a, &t, &b, 0.2, 1e-3).expect("steady");
        assert!(s.freq_ref.is_some() && s.worst() < 0.5, "{}", s.detail());
        // 2 % faster and 5 points more duty
        let (_, c) = train(0.0011, 0.00032 / 1.02, 0.30, 200000, 1e-6);
        let s = steady(&t, &c, &t, &b, 0.2, 1e-3).expect("steady");
        assert!((s.freq_pct.unwrap() - 2.0).abs() < 0.3 && (s.duty_pts.unwrap() - 5.0).abs() < 0.5, "{}", s.detail());
        // a flat output with a small ripple: the mean alone, as a share of its level (0.1 % high)
        let flat: Vec<f64> = t.iter().map(|x| 24.0 + 0.01 * (x * 3e4).sin()).collect();
        let f2: Vec<f64> = flat.iter().map(|v| v * 1.001).collect();
        let s = steady(&t, &f2, &t, &flat, 0.2, 1e-3).expect("steady");
        assert!(s.freq_ref.is_none() && (s.mean_pct - 0.1).abs() < 0.001, "{}", s.detail());
        // a node a few millivolts off ground: judged against the circuit's floor, not its millivolts
        let g: Vec<f64> = t.iter().map(|x| -0.002 + 0.001 * (x * 3e4).sin()).collect();
        let g2: Vec<f64> = g.iter().map(|v| v + 0.0015).collect();
        let mut s = steady(&t, &g2, &t, &g, 0.2, 1e-3).expect("steady");
        assert!(s.mean_pct > 50.0, "{}", s.detail());
        s.with_floor(5.0);
        assert!((s.mean_pct - 0.03).abs() < 0.001, "{}", s.detail());
    }

    #[test]
    fn shifted_start_of_the_same_wave_passes() {
        let (t, a) = train(0.0034, 0.0032, 0.25, 20000, 1e-6);
        let (_, b) = train(0.0011, 0.0032, 0.25, 20000, 1e-6);
        let ph = pilot(&t, &a, &b, 0.005).expect("phase");
        let p = check(&t, &a, &b, 0.005, 1e-6, Some(&ph)).expect("periodic");
        assert!(p.pass, "{}", p.detail);
    }

    #[test]
    fn a_different_period_or_duty_fails() {
        let (t, a) = train(0.0034, 0.0032, 0.25, 20000, 1e-6);
        let (_, b) = train(0.0011, 0.0032 * 1.05, 0.25, 20000, 1e-6);
        let ph = pilot(&t, &a, &b, 0.005).expect("phase");
        let p = check(&t, &a, &b, 0.005, 1e-6, Some(&ph)).expect("periodic");
        assert!(!p.pass, "{}", p.detail);
        let (_, c) = train(0.0011, 0.0032, 0.30, 20000, 1e-6);
        let ph = pilot(&t, &a, &c, 0.005).expect("phase");
        let p = check(&t, &a, &c, 0.005, 1e-6, Some(&ph)).expect("periodic");
        assert!(!p.pass, "{}", p.detail);
    }

    #[test]
    fn no_oscillation_gives_no_verdict() {
        let t: Vec<f64> = (0..100).map(|i| i as f64 * 1e-3).collect();
        let ramp: Vec<f64> = t.iter().map(|x| x * 10.0).collect();
        assert!(pilot(&t, &ramp, &ramp, 0.0).is_none());
    }

    #[test]
    fn flat_levels_are_compared() {
        let t: Vec<f64> = (0..100).map(|i| i as f64 * 1e-3).collect();
        let a = vec![5.0; 100];
        let b = vec![5.0 + 1e-9; 100];
        assert!(check(&t, &a, &b, 0.0, 1e-6, None).unwrap().pass);
        let c = vec![5.1; 100];
        assert!(!check(&t, &a, &c, 0.0, 1e-6, None).unwrap().pass);
    }
}
