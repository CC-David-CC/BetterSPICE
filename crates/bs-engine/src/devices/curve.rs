//! Curve-shaped part parameters: an array of `[x, y]` pairs stored on the part (SI units, sorted by x), entered in the
//! Inspector's curve editor (ui/src/panels/inspector/CurveEditor.tsx). `Curve::at` interpolates exactly as `evalCurve`
//! in ui/src/panels/inspector/curve.ts does: piecewise linear, or linear in log x / log y when the axis is logarithmic,
//! held flat beyond the first and last point. A part with no curve never builds one, so its results stay what they were.

use crate::circuit::Part;
use crate::math::CrMath as _;

#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    pts: Vec<(f64, f64)>,
    logx: bool,
    logy: bool,
}

/// The points stored under `key`: finite pairs, sorted by x, a repeated x keeps the later point. Empty when the key is
/// missing or holds anything else.
pub fn points(p: &Part, key: &str) -> Vec<(f64, f64)> {
    // a curve key is read like any other, so the unknown-key check does not call it unused (cap cbias, ind lisat)
    crate::circuit::note_read(key);
    let mut v: Vec<(f64, f64)> = match p.p.get(key).and_then(|v| v.as_array()) {
        Some(a) => a
            .iter()
            .filter_map(|q| {
                let q = q.as_array()?;
                Some((q.first()?.as_f64()?, q.get(1)?.as_f64()?))
            })
            .filter(|q| q.0.is_finite() && q.1.is_finite())
            .collect(),
        None => return Vec::new(),
    };
    v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<(f64, f64)> = Vec::with_capacity(v.len());
    for q in v {
        match out.last_mut() {
            Some(l) if l.0 == q.0 => *l = q,
            _ => out.push(q),
        }
    }
    out
}

impl Curve {
    /// The curve stored under `key` on linear axes (`None` when the part has none).
    pub fn read(p: &Part, key: &str) -> Option<Curve> {
        Curve::read_axes(p, key, false, false)
    }
    /// The same with logarithmic axes; points that a log axis cannot hold (x or y not above 0) are dropped.
    pub fn read_axes(p: &Part, key: &str, logx: bool, logy: bool) -> Option<Curve> {
        let mut pts = points(p, key);
        pts.retain(|q| (!logx || q.0 > 0.0) && (!logy || q.1 > 0.0));
        (!pts.is_empty()).then_some(Curve { pts, logx, logy })
    }
    pub fn new(pts: Vec<(f64, f64)>, logx: bool, logy: bool) -> Curve {
        Curve { pts, logx, logy }
    }
    pub fn len(&self) -> usize {
        self.pts.len()
    }
    pub fn is_empty(&self) -> bool {
        self.pts.is_empty()
    }
    /// y at `x`.
    pub fn at(&self, x: f64) -> f64 {
        let n = self.pts.len();
        if n == 0 {
            return f64::NAN;
        }
        if x <= self.pts[0].0 {
            return self.pts[0].1;
        }
        if x >= self.pts[n - 1].0 {
            return self.pts[n - 1].1;
        }
        let mut k = 1;
        while self.pts[k].0 < x {
            k += 1;
        }
        let ((x0, y0), (x1, y1)) = (self.pts[k - 1], self.pts[k]);
        let t = if self.logx { (x / x0).cr_ln() / (x1 / x0).cr_ln() } else { (x - x0) / (x1 - x0) };
        if self.logy {
            (y0.cr_ln() + t * (y1.cr_ln() - y0.cr_ln())).cr_exp()
        } else {
            y0 + t * (y1 - y0)
        }
    }
    /// The integral of `at` from 0 to `x` (x >= 0) on linear axes: the charge of a capacitor whose capacitance follows
    /// the curve, the flux of an inductor whose inductance follows it. Exact for the piecewise-linear curve.
    pub fn integral(&self, x: f64) -> f64 {
        if self.pts.is_empty() || x <= 0.0 {
            return 0.0;
        }
        self.primitive(x) - self.primitive(0.0)
    }
    /// The integral of `at` from the first point to `x` (flat before the first point).
    fn primitive(&self, x: f64) -> f64 {
        let (x0, y0) = self.pts[0];
        if x <= x0 {
            return y0 * (x - x0);
        }
        let mut acc = 0.0;
        for w in self.pts.windows(2) {
            let ((xa, ya), (xb, yb)) = (w[0], w[1]);
            if x <= xa {
                break;
            }
            let hi = x.min(xb);
            let yhi = ya + (yb - ya) * (hi - xa) / (xb - xa);
            acc += 0.5 * (ya + yhi) * (hi - xa);
        }
        let (xl, yl) = self.pts[self.pts.len() - 1];
        if x > xl {
            acc += yl * (x - xl);
        }
        acc
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_interpolation_and_flat_ends() {
        let c = Curve::new(vec![(0.0, 1.0), (10.0, 0.5), (20.0, 0.1)], false, false);
        assert_eq!(c.at(-5.0), 1.0);
        assert_eq!(c.at(5.0), 0.75);
        assert_eq!(c.at(15.0), 0.3);
        assert_eq!(c.at(50.0), 0.1);
    }
    #[test]
    fn log_axes_interpolate_in_log() {
        let c = Curve::new(vec![(1.0, 10.0), (100.0, 1000.0)], true, true);
        assert!((c.at(10.0) - 100.0).abs() < 1e-9);
    }
    #[test]
    fn integral_matches_trapezoids() {
        let c = Curve::new(vec![(1.0, 1.0), (3.0, 0.5)], false, false);
        // 0..1 flat at 1 -> 1; 1..3 line 1 -> 0.5 -> 1.5; beyond 3 flat at 0.5
        assert!((c.integral(1.0) - 1.0).abs() < 1e-15);
        assert!((c.integral(2.0) - (1.0 + 0.875)).abs() < 1e-15);
        assert!((c.integral(3.0) - 2.5).abs() < 1e-15);
        assert!((c.integral(5.0) - 3.5).abs() < 1e-15);
        // against a fine sum
        let mut s = 0.0;
        let n = 200000;
        for k in 0..n {
            s += c.at((k as f64 + 0.5) * 2.7 / n as f64) * 2.7 / n as f64;
        }
        assert!((c.integral(2.7) - s).abs() < 1e-9);
    }
    #[test]
    fn points_are_sorted_and_deduplicated() {
        let mut p = Part { id: "C1".into(), kind: "cap".into(), variant: None, pins: vec![], nets: vec![], p: Default::default() };
        p.p.insert("k".into(), serde_json::json!([[2.0, 1.0], [1.0, 5.0], [2.0, 7.0], ["x", 1], [3.0]]));
        assert_eq!(points(&p, "k"), vec![(1.0, 5.0), (2.0, 7.0)]);
    }
}
