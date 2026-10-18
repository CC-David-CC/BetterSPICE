//! Inline SVG line charts for the HTML reports (no scripts, no external assets).
//! Colours come from CSS custom properties defined by the page (`--tr1`, `--rule`, ...), so the
//! print stylesheet can switch the whole report to a light ground.

pub struct Trace<'a> {
    pub x: &'a [f64],
    pub y: &'a [f64],
    /// CSS colour, usually `var(--tr1)`.
    pub color: &'a str,
    pub dashed: bool,
    pub width: f64,
    pub label: &'a str,
}

pub struct Axes<'a> {
    pub log_x: bool,
    pub x_unit: &'a str,
    pub y_unit: &'a str,
    pub width: f64,
    pub height: f64,
    /// Optional fixed y range.
    pub y_range: Option<(f64, f64)>,
    pub title: &'a str,
}

impl Default for Axes<'_> {
    fn default() -> Self {
        Axes { log_x: false, x_unit: "s", y_unit: "V", width: 640.0, height: 220.0, y_range: None, title: "" }
    }
}

/// SI-prefixed number for tick labels ("2.5m", "10k").
pub fn si(x: f64) -> String {
    if x == 0.0 || !x.is_finite() {
        return if x == 0.0 { "0".into() } else { format!("{x}") };
    }
    let a = x.abs();
    let pre = [(1e12, "T"), (1e9, "G"), (1e6, "M"), (1e3, "k"), (1.0, ""), (1e-3, "m"), (1e-6, "u"), (1e-9, "n"), (1e-12, "p"), (1e-15, "f")];
    for (s, p) in pre {
        if a >= s * 0.9999999 {
            let v = x / s;
            let t = format!("{:.3}", v);
            let t = t.trim_end_matches('0').trim_end_matches('.').to_string();
            return format!("{t}{p}");
        }
    }
    format!("{x:.2e}")
}

fn nice_step(span: f64, n: f64) -> f64 {
    let raw = span / n;
    let mag = 10f64.powf(raw.log10().floor());
    let f = raw / mag;
    let nf = if f < 1.5 {
        1.0
    } else if f < 3.0 {
        2.0
    } else if f < 7.0 {
        5.0
    } else {
        10.0
    };
    nf * mag
}

fn ticks(lo: f64, hi: f64, n: f64) -> Vec<f64> {
    if !(hi > lo) {
        return vec![lo];
    }
    let st = nice_step(hi - lo, n);
    let mut v = vec![];
    let mut t = (lo / st).ceil() * st;
    while t <= hi + st * 1e-9 {
        v.push(if t.abs() < st * 1e-9 { 0.0 } else { t });
        t += st;
    }
    v
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Render traces into an SVG string.
pub fn chart(traces: &[Trace], ax: &Axes) -> String {
    let (w, h) = (ax.width, ax.height);
    let (ml, mr, mt, mb) = (58.0, 12.0, if ax.title.is_empty() { 10.0 } else { 24.0 }, 28.0);
    let (pw, ph) = (w - ml - mr, h - mt - mb);
    let tx = |x: f64| if ax.log_x { x.max(1e-300).log10() } else { x };
    let (mut xlo, mut xhi, mut ylo, mut yhi) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for t in traces {
        for (&x, &y) in t.x.iter().zip(t.y.iter()) {
            if !x.is_finite() || !y.is_finite() || (ax.log_x && x <= 0.0) {
                continue;
            }
            xlo = xlo.min(tx(x));
            xhi = xhi.max(tx(x));
            ylo = ylo.min(y);
            yhi = yhi.max(y);
        }
    }
    if let Some((a, b)) = ax.y_range {
        ylo = a;
        yhi = b;
    }
    if !xlo.is_finite() {
        xlo = 0.0;
        xhi = 1.0;
    }
    if !ylo.is_finite() {
        ylo = -1.0;
        yhi = 1.0;
    }
    if xhi <= xlo {
        xhi = xlo + 1.0;
    }
    if yhi - ylo <= 1e-15 * yhi.abs().max(ylo.abs()).max(1e-30) {
        let m = yhi.abs().max(1e-12) * 1e-3;
        ylo -= m;
        yhi += m;
    }
    let pad = (yhi - ylo) * 0.06;
    ylo -= pad;
    yhi += pad;
    let px = |x: f64| ml + (tx(x) - xlo) / (xhi - xlo) * pw;
    let py = |y: f64| mt + (yhi - y) / (yhi - ylo) * ph;
    let mut s = format!(
        "<svg class=\"chart\" viewBox=\"0 0 {w} {h}\" width=\"{w}\" height=\"{h}\" xmlns=\"http://www.w3.org/2000/svg\" role=\"img\"><title>{}</title>",
        esc(ax.title)
    );
    s.push_str(&format!("<rect x=\"{ml}\" y=\"{mt}\" width=\"{pw}\" height=\"{ph}\" fill=\"var(--scope-bg)\" stroke=\"var(--rule)\" stroke-width=\"1\"/>"));
    if !ax.title.is_empty() {
        s.push_str(&format!("<text x=\"{ml}\" y=\"15\" class=\"ct\">{}</text>", esc(ax.title)));
    }
    // y grid
    for t in ticks(ylo, yhi, 5.0) {
        let y = py(t);
        s.push_str(&format!("<line x1=\"{ml}\" x2=\"{}\" y1=\"{y:.1}\" y2=\"{y:.1}\" stroke=\"var(--rule)\" stroke-width=\"1\"/>", ml + pw));
        s.push_str(&format!("<text x=\"{}\" y=\"{:.1}\" class=\"tk\" text-anchor=\"end\">{}{}</text>", ml - 5.0, y + 3.5, si(t), esc(ax.y_unit)));
    }
    // x grid
    if ax.log_x {
        let (d0, d1) = (xlo.floor() as i32, xhi.ceil() as i32);
        let every = ((d1 - d0) as f64 / 8.0).ceil().max(1.0) as i32;
        for d in d0..=d1 {
            let lx = d as f64;
            if lx < xlo - 1e-9 || lx > xhi + 1e-9 {
                continue;
            }
            let x = ml + (lx - xlo) / (xhi - xlo) * pw;
            s.push_str(&format!("<line x1=\"{x:.1}\" x2=\"{x:.1}\" y1=\"{mt}\" y2=\"{}\" stroke=\"var(--rule)\" stroke-width=\"1\"/>", mt + ph));
            if (d - d0) % every == 0 {
                s.push_str(&format!("<text x=\"{x:.1}\" y=\"{}\" class=\"tk\" text-anchor=\"middle\">{}{}</text>", mt + ph + 16.0, si(10f64.powi(d)), esc(ax.x_unit)));
            }
        }
    } else {
        for t in ticks(xlo, xhi, 6.0) {
            let x = ml + (t - xlo) / (xhi - xlo) * pw;
            s.push_str(&format!("<line x1=\"{x:.1}\" x2=\"{x:.1}\" y1=\"{mt}\" y2=\"{}\" stroke=\"var(--rule)\" stroke-width=\"1\"/>", mt + ph));
            s.push_str(&format!("<text x=\"{x:.1}\" y=\"{}\" class=\"tk\" text-anchor=\"middle\">{}{}</text>", mt + ph + 16.0, si(t), esc(ax.x_unit)));
        }
    }
    for t in traces {
        let mut d = String::new();
        let mut pen = false;
        for (&x, &y) in t.x.iter().zip(t.y.iter()) {
            if !x.is_finite() || !y.is_finite() || (ax.log_x && x <= 0.0) {
                pen = false;
                continue;
            }
            let yy = py(y).clamp(mt - 2.0, mt + ph + 2.0);
            d.push_str(&format!("{}{:.1},{:.1}", if pen { "L" } else { "M" }, px(x), yy));
            pen = true;
        }
        let dash = if t.dashed { " stroke-dasharray=\"5 4\"" } else { "" };
        s.push_str(&format!(
            "<path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\"{dash} stroke-linejoin=\"round\"><title>{}</title></path>",
            t.color,
            t.width,
            esc(t.label)
        ));
    }
    // legend
    let mut lx = ml + 8.0;
    for t in traces.iter().filter(|t| !t.label.is_empty()) {
        let dash = if t.dashed { " stroke-dasharray=\"5 4\"" } else { "" };
        s.push_str(&format!("<line x1=\"{lx}\" x2=\"{}\" y1=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"2\"{dash}/>", lx + 18.0, mt + 10.0, mt + 10.0, t.color));
        s.push_str(&format!("<text x=\"{}\" y=\"{}\" class=\"lg\">{}</text>", lx + 22.0, mt + 13.5, esc(t.label)));
        lx += 30.0 + 6.5 * t.label.chars().count() as f64;
    }
    s.push_str("</svg>");
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn si_labels() {
        assert_eq!(si(0.0025), "2.5m");
        assert_eq!(si(10000.0), "10k");
        assert_eq!(si(-1.0), "-1");
    }
    #[test]
    fn chart_renders() {
        let x = [0.0, 1e-3, 2e-3];
        let y = [0.0, 1.0, 0.5];
        let s = chart(&[Trace { x: &x, y: &y, color: "var(--tr1)", dashed: false, width: 1.5, label: "ours" }], &Axes::default());
        assert!(s.starts_with("<svg") && s.ends_with("</svg>"));
        assert!(s.contains("1m"));
    }
}
