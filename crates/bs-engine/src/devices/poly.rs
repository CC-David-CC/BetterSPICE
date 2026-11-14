//! POLY controlled sources: SPICE `E` / `G` / `F` / `H` with `POLY(n)` coefficients.
//!
//! A `vcvs`, `vccs`, `ccvs` or `cccs` part with a `poly` key is a polynomial source of its control quantities:
//!
//! * `poly`: the coefficients `p0 p1 p2 ...` (a list of numbers, or text "1 2 0.5" / "1, 2, 0.5"), in ngspice's order. With
//!   n controls x1..xn the terms are the constant, then the monomials of each total degree in turn, the exponent of x1
//!   running from high to low: for n = 2: `p0 + p1 x1 + p2 x2 + p3 x1^2 + p4 x1 x2 + p5 x2^2 + p6 x1^3 + p7 x1^2 x2 + ...`.
//!   Missing trailing coefficients are zero. With one control: `p0 + p1 x + p2 x^2 + ...`.
//! * the controls: `vcvs` / `vccs`: voltages V(c+, c-); `ccvs` / `cccs`: the currents through the 0 V sense branches s+ -> s-.
//!   One control uses the part's four pins. n controls use variant `poly<n>` with the pins `+ - c1+ c1- c2+ c2- ...`
//!   (`s1+ s1- ...` for the current-controlled ones), n up to 4.
//! * the gain keys (`gain`, `gm`, `rt`) are ignored when `poly` is present; `vmin` / `vmax` / `imin` / `imax` are not
//!   applied to a POLY source (ngspice has no limit on POLY either).
//!
//! The output is f(x), Newton-linearised each iteration (the stamp is the gradient, the right side f(x0) - grad . x0), so
//! an operating point, a transient and the AC analysis (the slope at the operating point) all use the one stamp.

use crate::circuit::Part;
use crate::math::CrMath as _;
use crate::device::Device;
use crate::engine::{LoadCtx, Setup, States};
use serde_json::Value;

/// Most controls of one source.
pub const MAX_DIM: usize = 4;

/// A multivariate polynomial in ngspice's coefficient order.
#[derive(Clone, Debug, PartialEq)]
pub struct Poly {
    pub dim: usize,
    pub coef: Vec<f64>,
    /// Exponents of each used coefficient, in the same order.
    pub terms: Vec<Vec<u32>>,
}

/// The exponent vectors of `n` variables of total degree `d`, the first variable's exponent running from high to low.
fn exps(n: usize, d: u32) -> Vec<Vec<u32>> {
    if n == 1 {
        return vec![vec![d]];
    }
    let mut out = Vec::new();
    for e in (0..=d).rev() {
        for mut rest in exps(n - 1, d - e) {
            let mut v = vec![e];
            v.append(&mut rest);
            out.push(v);
        }
    }
    out
}

/// The first `count` monomials of `dim` variables in ngspice's order (the constant, then degree 1, 2, ...).
pub fn terms(dim: usize, count: usize) -> Vec<Vec<u32>> {
    let mut out: Vec<Vec<u32>> = Vec::new();
    let mut d = 0;
    while out.len() < count {
        out.extend(exps(dim, d));
        d += 1;
    }
    out.truncate(count);
    out
}

/// The coefficients of a `poly` value: a JSON list of numbers or text with numbers separated by spaces or commas.
pub fn parse_coef(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Array(a) => a.iter().map(|x| x.as_f64()).collect(),
        Value::String(s) => s.split(|c: char| c.is_whitespace() || c == ',' || c == ';').filter(|t| !t.is_empty()).map(|t| crate::params::parse_value(t)).collect(),
        Value::Number(n) => n.as_f64().map(|x| vec![x]),
        _ => None,
    }
}

impl Poly {
    pub fn new(dim: usize, coef: Vec<f64>) -> Poly {
        let terms = terms(dim, coef.len());
        Poly { dim, coef, terms }
    }
    /// The polynomial of a part (None: no `poly` key, or it does not read).
    pub fn from_part(p: &Part, dim: usize) -> Option<Poly> {
        let v = p.p.get("poly")?;
        if !p.has("poly") {
            return None;
        }
        Some(Poly::new(dim, parse_coef(v)?))
    }
    /// The value and the gradient at `x`.
    pub fn eval(&self, x: &[f64], grad: &mut [f64]) -> f64 {
        let mut f = 0.0;
        grad.iter_mut().for_each(|g| *g = 0.0);
        for (c, e) in self.coef.iter().zip(&self.terms) {
            let mut t = *c;
            for (k, &ek) in e.iter().enumerate() {
                t *= x[k].cr_powi(ek as i32);
            }
            f += t;
            for k in 0..self.dim {
                if e[k] == 0 {
                    continue;
                }
                let mut d = *c * e[k] as f64 * x[k].cr_powi(e[k] as i32 - 1);
                for (j, &ej) in e.iter().enumerate() {
                    if j != k {
                        d *= x[j].cr_powi(ej as i32);
                    }
                }
                grad[k] += d;
            }
        }
        f
    }
}

/// Pin names of a POLY variant (`poly2` .. `poly4`) of a controlled source.
pub fn variant_pins(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    let n: usize = variant?.strip_prefix("poly")?.parse().ok()?;
    Some(match (kind, n) {
        ("vcvs" | "vccs", 2) => &["+", "-", "c1+", "c1-", "c2+", "c2-"],
        ("vcvs" | "vccs", 3) => &["+", "-", "c1+", "c1-", "c2+", "c2-", "c3+", "c3-"],
        ("vcvs" | "vccs", 4) => &["+", "-", "c1+", "c1-", "c2+", "c2-", "c3+", "c3-", "c4+", "c4-"],
        ("ccvs" | "cccs", 2) => &["+", "-", "s1+", "s1-", "s2+", "s2-"],
        ("ccvs" | "cccs", 3) => &["+", "-", "s1+", "s1-", "s2+", "s2-", "s3+", "s3-"],
        ("ccvs" | "cccs", 4) => &["+", "-", "s1+", "s1-", "s2+", "s2-", "s3+", "s3-", "s4+", "s4-"],
        _ => return None,
    })
}

/// A POLY source with only constant and linear terms stamps the same every iteration; any higher term makes it nonlinear.
pub fn part_is_linear(p: &Part) -> bool {
    if !wants(p) {
        return true;
    }
    match p.p.get("poly").and_then(parse_coef) {
        Some(c) => {
            let t = terms(dim_of(p.nets.len()), c.len());
            c.iter().zip(&t).all(|(c, e)| *c == 0.0 || e.iter().sum::<u32>() <= 1)
        }
        None => true,
    }
}

/// Number of controls of a part from its pin count (2 output pins + 2 per control).
pub fn dim_of(nets: usize) -> usize {
    (nets.saturating_sub(2) / 2).clamp(1, MAX_DIM)
}

/// Is this part a POLY source?
pub fn wants(p: &Part) -> bool {
    matches!(p.kind.as_str(), "vcvs" | "vccs" | "ccvs" | "cccs") && p.has("poly") && p.nets.len() >= 4
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Out {
    /// Voltage output (E, H): a branch unknown.
    Volt,
    /// Current output (G, F).
    Cur,
}

/// The POLY source: n controls, one output.
pub struct PolySrc {
    out: Out,
    /// Controls are the currents of 0 V sense branches (F, H) rather than voltages (E, G).
    sensed: bool,
    n_out: [usize; 2],
    ctrl: Vec<[usize; 2]>,
    poly: Poly,
    /// Output branch (E, H).
    br: usize,
    /// Sense branches (F, H), one per control.
    sb: Vec<usize>,
    /// Matrix handles: output row/col entries and per-control entries.
    h_out: [usize; 4],
    h_ctl: Vec<[usize; 4]>,
    h_sense: Vec<[usize; 4]>,
    x: Vec<f64>,
    g: Vec<f64>,
}

impl PolySrc {
    pub fn new(p: &Part) -> Option<PolySrc> {
        let dim = dim_of(p.nets.len());
        let poly = Poly::from_part(p, dim)?;
        let (out, sensed) = match p.kind.as_str() {
            "vcvs" => (Out::Volt, false),
            "vccs" => (Out::Cur, false),
            "ccvs" => (Out::Volt, true),
            _ => (Out::Cur, true),
        };
        let ctrl = (0..dim).map(|k| [p.nets[2 + 2 * k], p.nets[3 + 2 * k]]).collect();
        Some(PolySrc { out, sensed, n_out: [p.nets[0], p.nets[1]], ctrl, poly, br: 0, sb: vec![], h_out: [0; 4], h_ctl: vec![], h_sense: vec![], x: vec![0.0; dim], g: vec![0.0; dim] })
    }
    fn controls(&self, x: &[f64], out: &mut [f64]) {
        for k in 0..self.ctrl.len() {
            out[k] = if self.sensed { x[self.sb[k]] } else { x[self.ctrl[k][0]] - x[self.ctrl[k][1]] };
        }
    }
}

impl Device for PolySrc {
    fn setup(&mut self, s: &mut Setup) {
        let [a, b] = self.n_out;
        if self.out == Out::Volt {
            self.br = s.branch("output");
            self.h_out = [s.entry(a, self.br), s.entry(b, self.br), s.entry(self.br, a), s.entry(self.br, b)];
        }
        for k in 0..self.ctrl.len() {
            let [c, d] = self.ctrl[k];
            if self.sensed {
                let bs = s.branch("sense");
                self.sb.push(bs);
                self.h_sense.push([s.entry(c, bs), s.entry(d, bs), s.entry(bs, c), s.entry(bs, d)]);
                // the output depends on the sense branch current
                self.h_ctl.push(match self.out {
                    Out::Volt => [s.entry(self.br, bs), 0, 0, 0],
                    Out::Cur => [s.entry(a, bs), s.entry(b, bs), 0, 0],
                });
            } else {
                self.h_ctl.push(match self.out {
                    Out::Volt => [s.entry(self.br, c), s.entry(self.br, d), 0, 0],
                    Out::Cur => [s.entry(a, c), s.entry(a, d), s.entry(b, c), s.entry(b, d)],
                });
            }
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let n = self.ctrl.len();
        let mut xv = std::mem::take(&mut self.x);
        let mut g = std::mem::take(&mut self.g);
        self.controls(cx.x, &mut xv);
        let f = self.poly.eval(&xv, &mut g);
        // the constant of the linearisation: f(x0) - grad . x0
        let c0 = f - g.iter().zip(&xv).map(|(a, b)| a * b).sum::<f64>();
        if self.out == Out::Volt {
            let m = &mut cx.m;
            m[self.h_out[0]] += 1.0;
            m[self.h_out[1]] -= 1.0;
            m[self.h_out[2]] += 1.0;
            m[self.h_out[3]] -= 1.0;
            cx.rhs[self.br] += c0;
        } else {
            let [a, b] = self.n_out;
            cx.rhs[a] -= c0;
            cx.rhs[b] += c0;
        }
        for k in 0..n {
            if self.sensed {
                let h = &self.h_sense[k];
                cx.m[h[0]] += 1.0;
                cx.m[h[1]] -= 1.0;
                cx.m[h[2]] += 1.0;
                cx.m[h[3]] -= 1.0;
                let hc = &self.h_ctl[k];
                match self.out {
                    Out::Volt => cx.m[hc[0]] -= g[k],
                    Out::Cur => {
                        cx.m[hc[0]] += g[k];
                        cx.m[hc[1]] -= g[k];
                    }
                }
            } else {
                let hc = &self.h_ctl[k];
                match self.out {
                    Out::Volt => {
                        cx.m[hc[0]] -= g[k];
                        cx.m[hc[1]] += g[k];
                    }
                    Out::Cur => {
                        cx.m[hc[0]] += g[k];
                        cx.m[hc[1]] -= g[k];
                        cx.m[hc[2]] -= g[k];
                        cx.m[hc[3]] += g[k];
                    }
                }
            }
        }
        self.x = xv;
        self.g = g;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let mut xv = vec![0.0; self.ctrl.len()];
        let mut g = vec![0.0; self.ctrl.len()];
        self.controls(x, &mut xv);
        let (i_out, ) = match self.out {
            Out::Volt => (x[self.br],),
            Out::Cur => (self.poly.eval(&xv, &mut g),),
        };
        out[0] = i_out;
        out[1] = -i_out;
        for k in 0..self.ctrl.len() {
            let c = if self.sensed { x[self.sb[k]] } else { 0.0 };
            out[2 + 2 * k] = c;
            out[3 + 2 * k] = -c;
        }
    }
    fn branch(&self) -> Option<usize> {
        None
    }
    fn update(&mut self, p: &Part) -> Result<bool, crate::diag::Diag> {
        match Poly::from_part(p, self.ctrl.len()) {
            Some(q) => {
                self.poly = q;
                Ok(true)
            }
            None => Ok(false),
        }
    }
}
