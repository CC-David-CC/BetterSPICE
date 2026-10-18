//! Numerics of the comparison: common grids, linear interpolation, error metrics.

/// Linear interpolation of `y(x)` at `xq` (`x` ascending, repeated x allowed: the later sample wins
/// on the right of a jump). Clamped to the end values outside the range.
pub fn interp(x: &[f64], y: &[f64], xq: f64) -> f64 {
    let n = x.len().min(y.len());
    if n == 0 {
        return f64::NAN;
    }
    if xq <= x[0] {
        return y[0];
    }
    if xq >= x[n - 1] {
        return y[n - 1];
    }
    // first index with x > xq
    let k = x[..n].partition_point(|&v| v <= xq);
    let (x0, x1) = (x[k - 1], x[k]);
    if x1 <= x0 {
        return y[k];
    }
    y[k - 1] + (y[k] - y[k - 1]) * (xq - x0) / (x1 - x0)
}

/// Sorted union of two ascending grids over their overlapping range; points closer than
/// `1e-12 * span` are merged.
pub fn union_grid(a: &[f64], b: &[f64]) -> Vec<f64> {
    if a.is_empty() || b.is_empty() {
        return vec![];
    }
    let lo = a[0].max(b[0]);
    let hi = a[a.len() - 1].min(b[b.len() - 1]);
    let span = (hi - lo).abs().max(f64::MIN_POSITIVE);
    let mut v: Vec<f64> = a.iter().chain(b.iter()).copied().filter(|&x| x >= lo - 1e-15 * span && x <= hi + 1e-15 * span).collect();
    v.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
    let tol = 1e-12 * span;
    let mut out: Vec<f64> = Vec::with_capacity(v.len());
    for x in v {
        if out.last().map(|&l| (x - l).abs() > tol).unwrap_or(true) {
            out.push(x);
        }
    }
    out
}

/// Error statistics of `ours - reference` on a common grid.
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct ErrStats {
    /// max |ours - ref|
    pub max_abs: f64,
    /// x where `max_abs` happens
    pub at: f64,
    /// ours and ref at `at`
    pub ours_at: f64,
    pub ref_at: f64,
    /// sqrt(mean((ours - ref)^2)) over the grid points
    pub rms: f64,
    /// max(ref) - min(ref)
    pub range: f64,
    /// max |ref|
    pub max_ref: f64,
}

pub fn stats(x: &[f64], ours: &[f64], reference: &[f64]) -> ErrStats {
    let mut s = ErrStats::default();
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut acc = 0.0;
    let n = x.len().min(ours.len()).min(reference.len());
    for i in 0..n {
        let e = ours[i] - reference[i];
        let ae = if e.is_nan() { f64::INFINITY } else { e.abs() };
        if ae > s.max_abs || i == 0 {
            s.max_abs = ae;
            s.at = x[i];
            s.ours_at = ours[i];
            s.ref_at = reference[i];
        }
        acc += if ae.is_finite() { e * e } else { 0.0 };
        lo = lo.min(reference[i]);
        hi = hi.max(reference[i]);
        s.max_ref = s.max_ref.max(reference[i].abs());
    }
    if n > 0 {
        s.rms = (acc / n as f64).sqrt();
        s.range = hi - lo;
    }
    s
}

/// Wrap a phase difference into (-180, 180].
pub fn wrap_deg(d: f64) -> f64 {
    let mut x = d % 360.0;
    if x > 180.0 {
        x -= 360.0;
    } else if x <= -180.0 {
        x += 360.0;
    }
    x
}

/// Min/max bucket decimation of several series sharing one x grid, keeping at most about
/// `2 * buckets` points; every series keeps its extremes in each bucket (edges survive).
pub fn decimate(x: &[f64], ys: &[&[f64]], buckets: usize) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = x.len();
    if n <= 2 * buckets.max(1) {
        return (x.to_vec(), ys.iter().map(|y| y.to_vec()).collect());
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let (x0, x1) = (x[0], x[n - 1]);
    let span = (x1 - x0).max(f64::MIN_POSITIVE);
    let mut start = 0;
    while start < n {
        let b = (((x[start] - x0) / span) * buckets as f64).floor() as i64;
        let mut end = start;
        while end < n && ((((x[end] - x0) / span) * buckets as f64).floor() as i64) == b {
            end += 1;
        }
        for y in ys {
            let (mut imin, mut imax) = (start, start);
            for i in start..end {
                if y[i] < y[imin] {
                    imin = i;
                }
                if y[i] > y[imax] {
                    imax = i;
                }
            }
            keep[imin] = true;
            keep[imax] = true;
        }
        start = end.max(start + 1);
    }
    let idx: Vec<usize> = (0..n).filter(|&i| keep[i]).collect();
    (idx.iter().map(|&i| x[i]).collect(), ys.iter().map(|y| idx.iter().map(|&i| y[i]).collect()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interp_and_union() {
        let x = [0.0, 1.0, 2.0];
        let y = [0.0, 10.0, 0.0];
        assert_eq!(interp(&x, &y, 0.5), 5.0);
        assert_eq!(interp(&x, &y, 1.5), 5.0);
        assert_eq!(interp(&x, &y, -1.0), 0.0);
        assert_eq!(interp(&x, &y, 3.0), 0.0);
        let g = union_grid(&[0.0, 0.5, 1.0, 2.0], &[0.0, 0.25, 1.0, 1.5]);
        assert_eq!(g, vec![0.0, 0.25, 0.5, 1.0, 1.5]);
    }

    #[test]
    fn stats_and_wrap() {
        let s = stats(&[0.0, 1.0, 2.0], &[0.0, 1.1, 2.0], &[0.0, 1.0, 2.0]);
        assert!((s.max_abs - 0.1).abs() < 1e-12);
        assert_eq!(s.at, 1.0);
        assert_eq!(s.range, 2.0);
        assert!((wrap_deg(359.0) + 1.0).abs() < 1e-12);
        assert!((wrap_deg(-181.0) - 179.0).abs() < 1e-12);
    }

    #[test]
    fn decimate_keeps_spike() {
        let x: Vec<f64> = (0..10000).map(|i| i as f64).collect();
        let mut y = vec![0.0; 10000];
        y[5003] = 7.0;
        let (dx, dy) = decimate(&x, &[&y], 100);
        assert!(dx.len() <= 400);
        assert!(dy[0].iter().any(|&v| v == 7.0));
    }
}
