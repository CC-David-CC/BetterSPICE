//! Waveform math (tracker item P1, BRIEF-P1): `ddt`, `integ`, `avg`, `rms`, `db` and `xy` as signal functions.
//!
//! A signal name anywhere a waveform is asked for (`get_waveform`, `measure`'s `signal`, `bspice tran --out` / the
//! `--probes` mask, the report's plots, the WASM `wavemath` export) may be an expression:
//! `ddt(V(OUT))` (V/s), `integ(I(R1))` (C), `avg(V(OUT))` (running mean from the first sample), `rms(V(OUT))` (running
//! RMS from the first sample), `db(V(OUT))` (20 log10 |x|, floored at -400 dB) and `xy(V(A), V(B))` (a curve of pairs,
//! returned as two arrays). The parser allows 32 levels in total - a bracket, a unary minus, a call and each `+ - * /`
//! operator take one level of the same counter - so no agent-typed string can build a tree deeper than that; the
//! arithmetic layer works around the operators.
//!
//! # Names
//!
//! A name is resolved as `four::signal_values` resolves one today: an exact series name (`V(OUT)`, `I(R1)`,
//! `@M1[rpm]`), the difference `V(a,b)` of two nets, or a bare net name (`OUT` -> `V(OUT)`); matching is
//! case-insensitive, and an exact series name always wins, so a (hypothetical) net named `ddt` is still found as a
//! series before the parser sees it. `Wave::Series.name` is the resolved series name for a plain operand and the
//! trimmed source text for an expression.
//!
//! # Discretisation: the run's own, non-uniform x axis
//!
//! `Waves::t` is strictly increasing and every series has exactly one value per sample, but a transient's steps are
//! not uniform (breakpoints, adaptive steps), so the real steps `h_k = t_k - t_{k-1}` are used everywhere:
//!
//! * `ddt` - second order for `n >= 3`: the three-point Lagrange derivative on the real gaps in the interior, a
//!   second-order one-sided stencil at each end; `n == 2` uses the secant (first order, documented). Exact for a
//!   quadratic on any grid.
//! * `integ` - cumulative trapezoid from the first sample, `I[0] = 0`; exact for a constant and for data that is
//!   linear between samples, second order otherwise.
//! * `avg` - running time-weighted mean from the run's first sample: `I[k] / (t[k]-t[0])`, `A[0] = y[0]`.
//! * `rms` - running RMS from the run's first sample: `sqrt(I2[k] / (t[k]-t[0]))`, `R[0] = |y[0]|`.
//!
//! "From the first sample" is the run's `t[0]`, never a measurement window: a `measure` with `from`/`to` windows the
//! already-running series afterwards (the LTspice convention). At the last sample the running `avg`/`rms` equal
//! `measure::mean_rms` over the whole run, and the report's statistics, because all are the same trapezoid.
//!
//! `db` is sample-wise, `20*log10(|x|)`: the sign is dropped (a transient level), NaN stays NaN (a skipped readout is
//! not zero), and anything below `|x| = 1e-20` - zero included - reads exactly `-400 dB`. The floor is not taste: a
//! `-inf` cannot be written in JSON and a zero crossing must stay on the plot axis. On an AC result the wiring hands
//! `db` a series whose unit is already `"dB"` (`AcSeries::mag_db`); `db` of a dB series is the identity, so that
//! -300 dB display floor is not re-floored at -400 here.
//!
//! `xy(a,b)` builds a curve of pairs at the same sample index. It is a whole result, not a number: it cannot be an
//! argument of another function or of arithmetic, and it carries no x axis of its own.
//!
//! # Errors
//!
//! Every failure is one `E_PARAM` error [`Diag`]: the message names the bad function, name or axis and the fix says
//! what to do (list the six functions, name a signal the run has, use a transient). Nothing panics: an empty run, a
//! one-sample run, a NaN column and a series of the wrong length are a `Diag` or a NaN value, as documented, and a
//! pathological string (40 KB of brackets, unary minuses or `+` terms) is the level `E_PARAM`, never a stack overflow.
//!
//! # Where it is wired
//!
//! [`eval`] is the one call the wiring uses. `measure` evaluates a `signal` that is no series of the run; `get_waveform`
//! does the same on its stored result; `bspice tran --out` keeps the series `parse(..).refs()` names and appends the
//! expression's column (an `xy` goes under `curves` in the JSON); the report resolves a probe name the same way; the
//! WASM `wavemath(t, series, name)` export wraps [`eval`] on the typed arrays the app already has. The arithmetic layer
//! is this module's parser, and `measure`'s `efficiency` expressions go through it too ([`eval_columns`]), so there is
//! one parser, not two.

use std::borrow::Cow;

use crate::diag::{codes, Diag};
use crate::math::CrMath as _;
use crate::measure::is_time_axis;
use crate::types::Waves;

/// The parser's one recursion budget, and the depth the resulting tree may have. A bracket, a unary minus, a waveform
/// call and each `+ - * /` operator take one level of the same counter, and the 33rd is a parse `Diag`: an unclosed
/// pathological string (W134's F1 was 40 KB of brackets) and a long operator chain (501 `+` terms ended the process the
/// same way) are both that one `E_PARAM`, so nothing agent-typed can overflow the stack of `eval`/`refs`/`Drop`.
const MAX_DEPTH: usize = 32;
/// The value a zero (or anything below `1e-20`) reads as in dB: JSON cannot carry `-inf`.
const DB_FLOOR: f64 = -400.0;
/// `20*log10(1e-20)` is exactly -400: below this magnitude the floor applies.
const DB_FLOOR_MAG: f64 = 1e-20;

fn param(message: impl Into<String>, fix: impl Into<String>) -> Vec<Diag> {
    vec![Diag::error(codes::E_PARAM, message, fix)]
}

/// The one diagnostic every level of the parser answers with: the message says the limit and what shares it, the fix
/// says how to shorten the expression.
fn too_deep() -> Vec<Diag> {
    param(
        format!("The expression is more than {MAX_DEPTH} levels deep: brackets, unary minuses, operators and calls share the limit."),
        "Simplify it: fewer brackets, unary minuses or operators, or one ddt, integ, avg, rms or db per plot.",
    )
}

fn ends_early() -> Vec<Diag> {
    param("The expression ends early: an argument or a signal is missing.", "Complete the expression, for example ddt(V(OUT)).")
}

// ----------------------------------------------------------------------------------------------------- the call tree

/// A parsed waveform-math expression, cheap to evaluate again (no allocation at parse time beyond the tree).
#[derive(Clone, Debug)]
pub struct Expr {
    /// The trimmed source text: the name a function result reports.
    src: String,
    root: Node,
}

impl Expr {
    /// The signal names the expression reads, as written and in the order they appear (for `--probes`: the columns
    /// the run must keep before the expression is evaluated).
    pub fn refs(&self) -> Vec<String> {
        let mut out = Vec::new();
        collect_refs(&self.root, &mut out);
        out
    }
}

#[derive(Clone, Debug)]
enum Node {
    Number(f64),
    Signal(String),
    Neg(Box<Node>),
    Bin(BinOp, Box<Node>, Box<Node>),
    Call(Func, Box<Node>),
    Xy { a: Box<Node>, b: Box<Node>, a_text: String, b_text: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Func {
    Ddt,
    Integ,
    Avg,
    Rms,
    Db,
}

impl Func {
    fn from_name(name: &str) -> Option<Func> {
        if name.eq_ignore_ascii_case("ddt") {
            Some(Func::Ddt)
        } else if name.eq_ignore_ascii_case("integ") {
            Some(Func::Integ)
        } else if name.eq_ignore_ascii_case("avg") {
            Some(Func::Avg)
        } else if name.eq_ignore_ascii_case("rms") {
            Some(Func::Rms)
        } else if name.eq_ignore_ascii_case("db") {
            Some(Func::Db)
        } else {
            None
        }
    }

    /// The name in messages, always the lower-case spelling.
    fn name(self) -> &'static str {
        match self {
            Func::Ddt => "ddt",
            Func::Integ => "integ",
            Func::Avg => "avg",
            Func::Rms => "rms",
            Func::Db => "db",
        }
    }
}

fn collect_refs(n: &Node, out: &mut Vec<String>) {
    match n {
        Node::Number(_) => {}
        Node::Signal(s) => out.push(s.clone()),
        Node::Neg(a) => collect_refs(a, out),
        Node::Bin(_, a, b) => {
            collect_refs(a, out);
            collect_refs(b, out);
        }
        Node::Call(_, a) => collect_refs(a, out),
        Node::Xy { a, b, .. } => {
            collect_refs(a, out);
            collect_refs(b, out);
        }
    }
}

fn has_signal(n: &Node) -> bool {
    match n {
        Node::Number(_) => false,
        Node::Signal(_) => true,
        Node::Neg(a) | Node::Call(_, a) => has_signal(a),
        Node::Bin(_, a, b) => has_signal(a) || has_signal(b),
        // a curve needs a signal on at least one axis: xy(1,2) is a curve of constants, not a waveform (one number as an
        // operand is a constant axis, which a plot can use)
        Node::Xy { a, b, .. } => has_signal(a) || has_signal(b),
    }
}

fn contains_xy(n: &Node) -> bool {
    match n {
        Node::Xy { .. } => true,
        Node::Neg(a) | Node::Call(_, a) => contains_xy(a),
        Node::Bin(_, a, b) => contains_xy(a) || contains_xy(b),
        Node::Number(_) | Node::Signal(_) => false,
    }
}

// -------------------------------------------------------------------------------------------------- the grammar

/// Parse one expression. No run is needed, so an unknown function, an unbalanced or missing parenthesis, an empty
/// expression or a missing argument is a parse error (`E_PARAM`, one `Diag`).
///
/// ```text
/// expr    := term (('+'|'-') term)*
/// term    := unary (('*'|'/') unary)*
/// unary   := '-' unary | atom
/// atom    := number | '(' expr ')' | call | signal
/// call    := ("ddt"|"integ"|"avg"|"rms"|"db") '(' expr ')'      (case-insensitive, 32 levels in total with the
///                                                              brackets, unary minus and the arithmetic operators)
///          | "xy" '(' expr ',' expr ')'                          (only as the whole expression)
/// signal  := V|I '(' ... ')' | '@' ID '[' key ']' | bare name | "quoted series name"
/// number  := decimal, optional '.' and exponent; NO SI suffix (1m is ambiguity: write 0.001)
/// ```
pub fn parse(src: &str) -> Result<Expr, Vec<Diag>> {
    parse_as(src, true)
}

/// [`parse`] for a `measure` `efficiency` power expression, where a constant is valid: the calculators' Insert in wire
/// rows compare a part's drop with the calculator's figure, `signal2` = "0.123" (as before P1). [`eval_columns`] repeats
/// a constant to the run's length.
pub fn parse_value(src: &str) -> Result<Expr, Vec<Diag>> {
    parse_as(src, false)
}

fn parse_as(src: &str, need_signal: bool) -> Result<Expr, Vec<Diag>> {
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return Err(param("The expression is empty.", "Write a signal or an expression, for example V(OUT), ddt(V(OUT)) or avg(I(R1))."));
    }
    let b: Vec<char> = trimmed.chars().collect();
    let mut p = Parser { b: &b, i: 0, levels: 0 };
    let root = p.expr(true)?;
    p.ws();
    if p.i < b.len() {
        let rest: String = b[p.i..].iter().collect();
        return Err(param(format!("Unexpected \"{rest}\" after the expression."), "Check the operator and the brackets: for example 2*V(OUT) or db(ddt(V(OUT)))."));
    }
    if !matches!(root, Node::Xy { .. }) && contains_xy(&root) {
        return Err(param("xy is a curve of pairs, not a number or a signal: it cannot be inside another function or arithmetic.", "Use xy(V(A),V(B)) as the whole expression."));
    }
    if need_signal && !has_signal(&root) {
        if matches!(root, Node::Xy { .. }) {
            return Err(param(
                "xy needs a signal: a curve of two numbers is not a waveform.",
                "Write xy(V(A),V(B)) with two signals of the run.",
            ));
        }
        return Err(param("The expression is a number, not a waveform.", "Use a signal name (V(OUT)) or an expression such as 2*V(OUT)."));
    }
    Ok(Expr { src: trimmed.to_string(), root })
}

struct Parser<'a> {
    b: &'a [char],
    i: usize,
    /// Levels used so far: one per bracket, unary minus, waveform call and `+ - * /` operator (the whole parser's one
    /// counter, [`MAX_DEPTH`]). A binary operator is not recursion here (the loops are iterative), but it adds a node
    /// `eval` and `refs` walk, so it is counted before the node is built: no tree deeper than the budget is ever built.
    levels: usize,
}

impl Parser<'_> {
    /// Take one level of the parser's budget, or answer the one depth `E_PARAM`. Every construct that recurses or adds a
    /// node calls it before doing so, so a too-deep tree is never built and its `Drop` cannot recurse either.
    fn level(&mut self) -> Result<(), Vec<Diag>> {
        self.levels += 1;
        if self.levels > MAX_DEPTH {
            return Err(too_deep());
        }
        Ok(())
    }

    fn ws(&mut self) {
        while self.i < self.b.len() && self.b[self.i].is_whitespace() {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<char> {
        self.b.get(self.i).copied()
    }

    /// `top`: whether this is still the outermost expression (a bracket keeps it, so `(xy(V(A),V(B)))` is allowed;
    /// a call, a unary minus or an operator operand clears it, so `xy` is refused there).
    fn expr(&mut self, top: bool) -> Result<Node, Vec<Diag>> {
        let mut v = self.term(top)?;
        loop {
            self.ws();
            match self.peek() {
                Some('+') => {
                    self.level()?;
                    self.i += 1;
                    let r = self.term(false)?;
                    v = Node::Bin(BinOp::Add, Box::new(v), Box::new(r));
                }
                Some('-') => {
                    self.level()?;
                    self.i += 1;
                    let r = self.term(false)?;
                    v = Node::Bin(BinOp::Sub, Box::new(v), Box::new(r));
                }
                _ => return Ok(v),
            }
        }
    }

    fn term(&mut self, top: bool) -> Result<Node, Vec<Diag>> {
        let mut v = self.unary(top)?;
        loop {
            self.ws();
            match self.peek() {
                Some('*') => {
                    self.level()?;
                    self.i += 1;
                    let r = self.unary(false)?;
                    v = Node::Bin(BinOp::Mul, Box::new(v), Box::new(r));
                }
                Some('/') => {
                    self.level()?;
                    self.i += 1;
                    let r = self.unary(false)?;
                    v = Node::Bin(BinOp::Div, Box::new(v), Box::new(r));
                }
                _ => return Ok(v),
            }
        }
    }

    fn unary(&mut self, top: bool) -> Result<Node, Vec<Diag>> {
        self.ws();
        if self.peek() == Some('-') {
            self.level()?;
            self.i += 1;
            return Ok(Node::Neg(Box::new(self.unary(false)?)));
        }
        self.atom(top)
    }

    fn atom(&mut self, top: bool) -> Result<Node, Vec<Diag>> {
        self.ws();
        let Some(c) = self.peek() else { return Err(ends_early()) };
        if c == '(' {
            // a bracket is a level of the same budget as a call: a 40 KB string of them used to overflow the stack
            self.level()?;
            self.i += 1;
            let v = self.expr(top)?;
            self.ws();
            if self.peek() != Some(')') {
                return Err(param("Missing a closing bracket.", "Close every ( with a )."));
            }
            self.i += 1;
            return Ok(v);
        }
        if c == '"' {
            let s = self.i + 1;
            let e = self.b[s..].iter().position(|ch| *ch == '"').ok_or_else(|| param("Missing a closing quote.", "Close the quoted series name with a second \"."))? + s;
            let name: String = self.b[s..e].iter().collect();
            self.i = e + 1;
            if name.trim().is_empty() {
                return Err(param("The quoted signal name is empty.", "Write the series name between the quotes, for example \"Output ripple\"."));
            }
            return Ok(Node::Signal(name));
        }
        if c.is_ascii_digit() || c == '.' {
            return self.number();
        }
        if c == '@' {
            return self.readout();
        }
        if c.is_alphabetic() || c == '_' {
            let start = self.i;
            while self.i < self.b.len() && (self.b[self.i].is_ascii_alphanumeric() || self.b[self.i] == '_') {
                self.i += 1;
            }
            let name: String = self.b[start..self.i].iter().collect();
            self.ws();
            if self.peek() == Some('(') {
                if let Some(f) = Func::from_name(&name) {
                    return self.call(f);
                }
                if name.eq_ignore_ascii_case("xy") {
                    return self.xy(top);
                }
                // only a voltage or a current is a series wrapper; anything else with ( is a function we do not have
                if name.eq_ignore_ascii_case("v") || name.eq_ignore_ascii_case("i") {
                    return self.paren_signal(start);
                }
                return Err(param(
                    format!("Unknown waveform function \"{name}\"."),
                    "Use ddt, integ, avg, rms, db or xy, for example ddt(V(OUT)).",
                ));
            }
            return Ok(Node::Signal(name));
        }
        Err(param(format!("Unexpected \"{c}\" in the expression."), "Write a signal name, a number or a function such as ddt(V(OUT))."))
    }

    /// `V(name)` / `I(name)` (and their lower case): the text up to the matching `)`, commas and all (`V(A,B)`,
    /// `V(N@8,0)`, `I(U1.in-)`).
    fn paren_signal(&mut self, start: usize) -> Result<Node, Vec<Diag>> {
        let mut d = 0i32;
        loop {
            let Some(&c) = self.b.get(self.i) else {
                let open: String = self.b[start..].iter().collect();
                return Err(param(format!("Missing the closing bracket of \"{}\".", open.trim()), "Close the signal name, for example V(OUT)."));
            };
            self.i += 1;
            match c {
                '(' => d += 1,
                ')' => {
                    d -= 1;
                    if d == 0 {
                        break;
                    }
                }
                _ => {}
            }
        }
        let name: String = self.b[start..self.i].iter().collect();
        Ok(Node::Signal(name.trim().to_string()))
    }

    fn readout(&mut self) -> Result<Node, Vec<Diag>> {
        let start = self.i;
        self.i += 1;
        while self.i < self.b.len() && self.b[self.i] != ']' {
            self.i += 1;
        }
        if self.i >= self.b.len() {
            let open: String = self.b[start..].iter().collect();
            return Err(param(format!("Missing the closing ] of \"{}\".", open.trim()), "Write a readout like @M1[rpm]."));
        }
        self.i += 1;
        Ok(Node::Signal(self.b[start..self.i].iter().collect::<String>().trim().to_string()))
    }

    fn number(&mut self) -> Result<Node, Vec<Diag>> {
        let start = self.i;
        let mut dot = false;
        while self.i < self.b.len() {
            let c = self.b[self.i];
            if c.is_ascii_digit() {
                self.i += 1;
            } else if c == '.' && !dot {
                dot = true;
                self.i += 1;
            } else {
                break;
            }
        }
        if matches!(self.peek(), Some('e') | Some('E')) {
            let save = self.i;
            self.i += 1;
            if matches!(self.peek(), Some('+') | Some('-')) {
                self.i += 1;
            }
            let d0 = self.i;
            while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                self.i += 1;
            }
            if self.i == d0 {
                self.i = save;
            }
        }
        let txt: String = self.b[start..self.i].iter().collect();
        let v: f64 = txt.parse().map_err(|_| param(format!("\"{txt}\" is not a number."), "Write a plain decimal number, for example 0.001 or 1e-3."))?;
        if let Some(c) = self.peek() {
            if c.is_ascii_alphabetic() {
                return Err(param(
                    format!("Numbers have no SI suffix, so \"{txt}{c}\" is not a number."),
                    "Write the value in plain units: 0.001 for 1 m, 1000 for 1 k, 1e6 for 1 meg.",
                ));
            }
        }
        Ok(Node::Number(v))
    }

    fn call(&mut self, f: Func) -> Result<Node, Vec<Diag>> {
        self.level()?;
        // self.i is at '('
        self.i += 1;
        let arg = self.expr(false)?;
        self.ws();
        match self.peek() {
            Some(')') => {
                self.i += 1;
                Ok(Node::Call(f, Box::new(arg)))
            }
            None => Err(param(format!("Missing the closing bracket of {}(", f.name()), "Close the call, for example ddt(V(OUT)).")),
            Some(_) => Err(param(format!("{} takes one signal.", f.name()), format!("Call it as {}(V(OUT)).", f.name()))),
        }
    }

    fn xy(&mut self, top: bool) -> Result<Node, Vec<Diag>> {
        if !top {
            return Err(param(
                "xy is a curve of pairs, not a number or a signal: it cannot be inside another function or arithmetic.",
                "Use xy(V(A),V(B)) as the whole expression.",
            ));
        }
        self.level()?;
        // self.i is at '('
        self.i += 1;
        self.ws();
        let a0 = self.i;
        let a = self.expr(false)?;
        self.ws();
        let a_text: String = self.b[a0..self.i].iter().collect::<String>().trim().to_string();
        if self.peek() != Some(',') {
            return Err(param("xy needs two signals: xy(V(A),V(B)).", "Write xy(V(A),V(B)) with a comma between the two."));
        }
        self.i += 1;
        self.ws();
        let b0 = self.i;
        let b = self.expr(false)?;
        self.ws();
        let b_text: String = self.b[b0..self.i].iter().collect::<String>().trim().to_string();
        if self.peek() != Some(')') {
            return Err(param("Missing the closing bracket of xy(.", "Write xy(V(A),V(B))."));
        }
        self.i += 1;
        Ok(Node::Xy { a: Box::new(a), b: Box::new(b), a_text, b_text })
    }
}

// --------------------------------------------------------------------------------------------- the results

/// What one expression evaluates to.
pub enum Wave<'a> {
    /// One value per sample of the run: `y.len() == run.t.len()`, over the run's own x axis.
    Series {
        /// The resolved series name for a plain operand, the trimmed source text for an expression.
        name: String,
        /// The composed unit: `V/s`, `C`, `V*s`, `dB`, or the operand's own unit.
        unit: String,
        /// The values: borrowed from the run for a plain signal, allocated for an expression.
        y: Cow<'a, [f64]>,
    },
    /// `xy(a,b)`: a curve of pairs, not a function of the x axis.
    Xy {
        /// The trimmed source text.
        name: String,
        /// The name of the x operand as written.
        x_name: String,
        /// The name of the y operand as written.
        y_name: String,
        /// The x operand's unit.
        x_unit: String,
        /// The y operand's unit.
        y_unit: String,
        x: Vec<f64>,
        y: Vec<f64>,
    },
}

/// Resolve one user-supplied name against one finished run: a plain signal name (as today), or an expression. This is
/// the call the wiring makes: it tries an exact series name first, so every name that works today still means the
/// same series, then parses and evaluates.
pub fn eval<'a>(run: &'a Waves, name: &str) -> Result<Wave<'a>, Vec<Diag>> {
    let asked = name.trim();
    if asked.is_empty() {
        return Err(param("No signal is named.", "Name a signal, for example V(OUT)."));
    }
    // the existing meaning first: an exact series name (case-insensitive), borrowed whole
    if let Some(s) = run.series.iter().find(|s| s.name.eq_ignore_ascii_case(asked)) {
        check_len(&s.name, s.values.len(), run.t.len())?;
        return Ok(Wave::Series { name: s.name.clone(), unit: s.unit.clone(), y: Cow::Borrowed(&s.values) });
    }
    let e = parse(asked)?;
    let src = RunSource { run };
    if let Node::Xy { a, b, a_text, b_text } = &e.root {
        let (x, x_unit) = curve_operand(eval_node(a, &src)?, run.t.len(), "xy's x signal")?;
        let (y, y_unit) = curve_operand(eval_node(b, &src)?, run.t.len(), "xy's y signal")?;
        return Ok(Wave::Xy { name: e.src, x_name: a_text.clone(), y_name: b_text.clone(), x_unit, y_unit, x, y });
    }
    if let Node::Signal(text) = &e.root {
        let r = src.resolve(text)?;
        return Ok(Wave::Series { name: r.name, unit: r.unit, y: r.y });
    }
    let (y, unit) = match eval_node(&e.root, &src)? {
        Val::Series(y, unit) => (y, unit),
        Val::Scalar(v) => (Cow::Owned(vec![v; run.t.len()]), String::new()),
    };
    Ok(Wave::Series { name: e.src, unit, y })
}

/// A curve operand as one value per sample: a scalar operand (a number) is a constant axis.
fn curve_operand(v: Val<'_>, n: usize, what: &str) -> Result<(Vec<f64>, String), Vec<Diag>> {
    match v {
        Val::Series(y, unit) => {
            if y.len() == n {
                Ok((y.into_owned(), unit))
            } else {
                Err(param(format!("{what} has {} values but the run has {n} samples.", y.len()), "Use signals of the same transient."))
            }
        }
        Val::Scalar(x) => Ok((vec![x; n], String::new())),
    }
}

/// Evaluate an already parsed expression against named columns: the `measure` `efficiency` power expressions, which
/// have no [`Waves`] of their own. `x` is the run's axis (used by the time operators) and `x_name` its name, so the
/// four time operators obey the same rule as [`eval`] (a DC sweep's x is the swept source, not time); `n` the number of
/// samples; with `scalar`, each signal is its first value repeated (an operating point has one value per signal).
///
/// This is [`parse`]'s one arithmetic/evaluation engine, so `measure` and the waveform names cannot drift apart. Errors
/// are the same one-`E_PARAM`-`Diag` shape as [`eval`].
pub fn eval_columns(expr: &Expr, cols: &[(&str, &[f64])], x: &[f64], x_name: &str, n: usize, scalar: bool) -> Result<Vec<f64>, Vec<Diag>> {
    if matches!(expr.root, Node::Xy { .. }) {
        return Err(param("A curve of x/y pairs is not a measurement value.", "Measure a single waveform. xy is for a plot."));
    }
    let src = ColumnSource { cols, x, x_name, n, scalar };
    match eval_node(&expr.root, &src)? {
        Val::Scalar(v) => Ok(vec![v; n]),
        Val::Series(y, _) => {
            if y.len() == n {
                Ok(y.into_owned())
            } else if y.len() == 1 {
                let v = y[0];
                Ok(vec![v; n])
            } else {
                Err(param(format!("The expression has {} values but {n} are needed.", y.len()), "Use signals of the same run."))
            }
        }
    }
}

fn check_len(name: &str, got: usize, want: usize) -> Result<(), Vec<Diag>> {
    if got == want {
        return Ok(());
    }
    Err(param(
        format!("The signal \"{name}\" has {got} values but the run has {want} samples."),
        "Use a signal of this run (the result was recorded with one value per sample).",
    ))
}

// ------------------------------------------------------------------------------------------- the resolvers

/// A signal resolved to values and a unit.
struct Resolved<'a> {
    name: String,
    unit: String,
    y: Cow<'a, [f64]>,
}

/// The values an expression reads: a run's series for [`eval`], named columns for [`eval_columns`].
trait Source<'a> {
    fn resolve(&self, text: &str) -> Result<Resolved<'a>, Vec<Diag>>;
    fn x(&self) -> &'a [f64];
    fn n(&self) -> usize;
    fn scalar(&self) -> bool;
    fn time_axis(&self, f: Func) -> Result<(), Vec<Diag>>;
}

struct RunSource<'a> {
    run: &'a Waves,
}

impl<'a> Source<'a> for RunSource<'a> {
    fn resolve(&self, text: &str) -> Result<Resolved<'a>, Vec<Diag>> {
        resolve_run(self.run, text)
    }

    fn x(&self) -> &'a [f64] {
        let run: &'a Waves = self.run;
        &run.t
    }

    fn n(&self) -> usize {
        self.run.t.len()
    }

    fn scalar(&self) -> bool {
        false
    }

    fn time_axis(&self, f: Func) -> Result<(), Vec<Diag>> {
        if is_time_axis(&self.run.x_name) {
            Ok(())
        } else {
            Err(time_axis_error(f, &self.run.x_name))
        }
    }
}

/// The one "that operator needs a transient" `E_PARAM`, for both sources: the run's own name is the evidence (`V1` for a
/// DC sweep of V1), so the message says what the axis was instead of repeating the operator.
fn time_axis_error(f: Func, x_name: &str) -> Vec<Diag> {
    param(
        format!("{} needs a transient result, not a run whose x axis is \"{}\".", f.name(), x_name.trim()),
        "Run a transient (tran) and apply the operator to its signals.",
    )
}

/// The name of the series a bare net/`V(a)` is stored under, exactly as the engine makes it.
fn named<'a>(run: &'a Waves, name: &str) -> Option<&'a crate::types::Series> {
    run.series.iter().find(|s| s.name.eq_ignore_ascii_case(name))
}

/// The inside of `V(...)` (any case), or the name itself when it has no wrapper.
fn v_inner(s: &str) -> &str {
    let t = s.trim();
    match t.get(..2) {
        Some(p) if p.eq_ignore_ascii_case("v(") && t.ends_with(')') && t.len() > 2 => &t[2..t.len() - 1],
        _ => t,
    }
}

fn has_wrapper(s: &str) -> bool {
    let t = s.trim();
    t.get(..2).is_some_and(|p| p.eq_ignore_ascii_case("v(")) && t.ends_with(')') && t.len() > 2
}

fn resolve_run<'a>(run: &'a Waves, text: &str) -> Result<Resolved<'a>, Vec<Diag>> {
    let asked = text.trim();
    if asked.is_empty() {
        return Err(param("No signal is named.", "Name a signal, for example V(OUT)."));
    }
    if let Some(s) = named(run, asked) {
        check_len(&s.name, s.values.len(), run.t.len())?;
        return Ok(Resolved { name: s.name.clone(), unit: s.unit.clone(), y: Cow::Borrowed(&s.values) });
    }
    // the difference V(a,b): a net name may itself hold a comma, so every split is tried (four::signal_values)
    if has_wrapper(asked) {
        let inner = v_inner(asked);
        for (i, _) in inner.match_indices(',') {
            let (a, b) = (inner[..i].trim(), inner[i + 1..].trim());
            if a.is_empty() || b.is_empty() {
                continue;
            }
            if let (Some(sa), Some(sb)) = (named(run, &format!("V({a})")), named(run, &format!("V({b})"))) {
                check_len(&sa.name, sa.values.len(), run.t.len())?;
                check_len(&sb.name, sb.values.len(), run.t.len())?;
                let y: Vec<f64> = sa.values.iter().zip(sb.values.iter()).map(|(x, r)| x - r).collect();
                return Ok(Resolved { name: format!("V({a},{b})"), unit: sa.unit.clone(), y: Cow::Owned(y) });
            }
        }
    }
    // a bare net name means its voltage
    if !asked.contains('(') && !asked.starts_with('@') {
        if let Some(s) = named(run, &format!("V({asked})")) {
            check_len(&s.name, s.values.len(), run.t.len())?;
            return Ok(Resolved { name: s.name.clone(), unit: s.unit.clone(), y: Cow::Borrowed(&s.values) });
        }
    }
    Err(no_signal(asked, run.series.iter().map(|s| s.name.as_str())))
}

fn no_signal<'a>(asked: &str, names: impl Iterator<Item = &'a str>) -> Vec<Diag> {
    let have: Vec<&str> = names.take(8).collect();
    let hint = if have.is_empty() { "The result has no signals.".to_string() } else { format!("The result has {}.", have.join(", ")) };
    param(
        format!("There is no signal \"{asked}\" in this result."),
        format!("Name a signal like V(OUT) or I(R1), a net like OUT, or a difference like V(OUT,REF). {hint}"),
    )
}

struct ColumnSource<'a> {
    cols: &'a [(&'a str, &'a [f64])],
    x: &'a [f64],
    x_name: &'a str,
    n: usize,
    scalar: bool,
}

impl<'a> Source<'a> for ColumnSource<'a> {
    fn resolve(&self, text: &str) -> Result<Resolved<'a>, Vec<Diag>> {
        let asked = text.trim();
        if asked.is_empty() {
            return Err(param("No signal is named.", "Name a signal, for example V(OUT)."));
        }
        let find = |name: &str| self.cols.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(n, v)| (*n, *v));
        if let Some((name, v)) = find(asked) {
            check_col_len(name, v.len(), self.n, self.scalar)?;
            return Ok(Resolved { name: name.to_string(), unit: String::new(), y: Cow::Borrowed(v) });
        }
        if has_wrapper(asked) {
            let inner = v_inner(asked);
            for (i, _) in inner.match_indices(',') {
                let (a, b) = (inner[..i].trim(), inner[i + 1..].trim());
                if a.is_empty() || b.is_empty() {
                    continue;
                }
                if let (Some((_, sa)), Some((_, sb))) = (find(&format!("V({a})")), find(&format!("V({b})"))) {
                    check_col_len(&format!("V({a})"), sa.len(), self.n, self.scalar)?;
                    check_col_len(&format!("V({b})"), sb.len(), self.n, self.scalar)?;
                    let y: Vec<f64> = sa.iter().zip(sb.iter()).map(|(x, r)| x - r).collect();
                    return Ok(Resolved { name: format!("V({a},{b})"), unit: String::new(), y: Cow::Owned(y) });
                }
            }
        }
        if !asked.contains('(') && !asked.starts_with('@') {
            if let Some((name, v)) = find(&format!("V({asked})")) {
                check_col_len(name, v.len(), self.n, self.scalar)?;
                return Ok(Resolved { name: name.to_string(), unit: String::new(), y: Cow::Borrowed(v) });
            }
        }
        Err(no_signal(asked, self.cols.iter().map(|(n, _)| *n)))
    }

    fn x(&self) -> &'a [f64] {
        self.x
    }

    fn n(&self) -> usize {
        self.n
    }

    fn scalar(&self) -> bool {
        self.scalar
    }

    fn time_axis(&self, f: Func) -> Result<(), Vec<Diag>> {
        // `measure`'s efficiency expressions are evaluated on the run's own x axis, so the four time operators obey the
        // same rule as a waveform name: `ddt(V(OUT))` on a DC sweep (x_name = the swept source) is refused, not
        // differentiated against the sweep. An operating point's repeated value never reaches here (`scalar` rejects it
        // first).
        if is_time_axis(self.x_name) {
            Ok(())
        } else {
            Err(time_axis_error(f, self.x_name))
        }
    }
}

fn check_col_len(name: &str, got: usize, want: usize, scalar: bool) -> Result<(), Vec<Diag>> {
    if scalar || got == want {
        return Ok(());
    }
    Err(param(
        format!("The signal \"{name}\" has {got} values but the expression needs {want}."),
        "Use signals of the same run.",
    ))
}

// --------------------------------------------------------------------------------------------- the evaluation

/// One evaluated operand: a number (broadcast over the samples) or one value per sample.
enum Val<'a> {
    Scalar(f64),
    Series(Cow<'a, [f64]>, String),
}

fn cow_map<'a>(y: Cow<'a, [f64]>, f: impl Fn(f64) -> f64) -> Cow<'a, [f64]> {
    match y {
        Cow::Borrowed(s) => Cow::Owned(s.iter().map(|&v| f(v)).collect()),
        Cow::Owned(s) => Cow::Owned(s.into_iter().map(f).collect()),
    }
}

fn bin_scalar(op: BinOp, a: f64, b: f64) -> f64 {
    match op {
        BinOp::Add => a + b,
        BinOp::Sub => a - b,
        BinOp::Mul => a * b,
        BinOp::Div => a / b,
    }
}

fn unit_bin(op: BinOp, a: &str, b: &str) -> Result<String, Vec<Diag>> {
    match op {
        BinOp::Add | BinOp::Sub => {
            if a.is_empty() {
                Ok(b.to_string())
            } else if b.is_empty() || a == b {
                Ok(a.to_string())
            } else {
                Err(param(format!("Cannot add or subtract {a} and {b}."), "Add signals of the same kind (V with V, A with A)."))
            }
        }
        BinOp::Mul => Ok(if a.is_empty() {
            b.to_string()
        } else if b.is_empty() {
            a.to_string()
        } else {
            format!("{a}*{b}")
        }),
        BinOp::Div => Ok(if b.is_empty() {
            a.to_string()
        } else if a == b {
            String::new()
        } else {
            format!("{a}/{b}")
        }),
    }
}

fn eval_bin<'a>(op: BinOp, av: Val<'a>, bv: Val<'a>) -> Result<Val<'a>, Vec<Diag>> {
    match (av, bv) {
        (Val::Scalar(a), Val::Scalar(b)) => Ok(Val::Scalar(bin_scalar(op, a, b))),
        (Val::Scalar(a), Val::Series(y, u)) => Ok(Val::Series(cow_map(y, |v| bin_scalar(op, a, v)), unit_bin(op, "", &u)?)),
        (Val::Series(y, u), Val::Scalar(b)) => Ok(Val::Series(cow_map(y, |v| bin_scalar(op, v, b)), unit_bin(op, &u, "")?)),
        (Val::Series(a, ua), Val::Series(b, ub)) => {
            if a.len() != b.len() {
                return Err(param("The two sides of the expression have a different number of points.", "Use signals of the same run."));
            }
            let unit = unit_bin(op, &ua, &ub)?;
            let y: Vec<f64> = a.iter().zip(b.iter()).map(|(x, y)| bin_scalar(op, *x, *y)).collect();
            Ok(Val::Series(Cow::Owned(y), unit))
        }
    }
}

fn db_one(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    let a = x.abs();
    if !(a > DB_FLOOR_MAG) {
        DB_FLOOR
    } else {
        20.0 * a.cr_log10()
    }
}

fn db_val<'a>(v: Val<'a>) -> Val<'a> {
    match v {
        Val::Scalar(x) => Val::Scalar(db_one(x)),
        // an AC series is already in dB (`AcSeries::mag_db`): db of a dB level is the identity, keeping the AC
        // analysis' own -300 dB display floor rather than re-flooring it at -400
        Val::Series(y, unit) if unit == "dB" => Val::Series(y, "dB".to_string()),
        Val::Series(y, _) => Val::Series(cow_map(y, db_one), "dB".to_string()),
    }
}

fn eval_node<'a, S: Source<'a>>(n: &Node, s: &S) -> Result<Val<'a>, Vec<Diag>> {
    match n {
        Node::Number(v) => Ok(Val::Scalar(*v)),
        Node::Signal(text) => {
            let r = s.resolve(text)?;
            if s.scalar() {
                Ok(Val::Scalar(r.y.first().copied().unwrap_or(f64::NAN)))
            } else {
                Ok(Val::Series(r.y, r.unit))
            }
        }
        Node::Neg(a) => Ok(match eval_node(a, s)? {
            Val::Scalar(v) => Val::Scalar(-v),
            Val::Series(y, u) => Val::Series(cow_map(y, |v| -v), u),
        }),
        Node::Bin(op, a, b) => eval_bin(*op, eval_node(a, s)?, eval_node(b, s)?),
        Node::Call(f, a) => {
            let v = eval_node(a, s)?;
            if *f == Func::Db {
                return Ok(db_val(v));
            }
            if s.scalar() {
                return Err(param(format!("{} needs a transient waveform, not a single value.", f.name()), "Use a transient result and a signal such as V(OUT)."));
            }
            s.time_axis(*f)?;
            let (y, unit) = match v {
                Val::Series(y, u) => (y, u),
                Val::Scalar(_) => {
                    return Err(param(format!("{} needs a signal, not a number.", f.name()), format!("Apply it to a signal, for example {}(V(OUT)).", f.name())))
                }
            };
            let x = s.x();
            let n = s.n();
            if y.len() != n || x.len() != n {
                return Err(param(
                    format!("{} needs one value per sample: it has {} values on {n} samples.", f.name(), y.len()),
                    "Use a signal of this run (the result was recorded with one value per sample).",
                ));
            }
            if n < 2 {
                return Err(param(
                    format!("{} needs at least 2 samples. This result has {n}.", f.name()),
                    "Run a longer transient (a derivative or an integral needs two samples).",
                ));
            }
            for k in 1..n {
                if !(x[k] > x[k - 1]) {
                    return Err(param(
                        "The run's x axis does not strictly increase, so the steps are not real sample intervals.",
                        "Use a transient whose samples increase in time.",
                    ));
                }
            }
            Ok(Val::Series(Cow::Owned(time_value(*f, y.as_ref(), x, &unit)), time_unit(*f, &unit)))
        }
        Node::Xy { .. } => unreachable!("xy is handled before evaluation: it is not a number"),
    }
}

fn time_unit(f: Func, unit: &str) -> String {
    match f {
        Func::Ddt => {
            if unit.is_empty() {
                "1/s".to_string()
            } else {
                format!("{unit}/s")
            }
        }
        Func::Integ => {
            if unit == "A" {
                // A*s is a coulomb: the charge an integral of a current is
                "C".to_string()
            } else if unit.is_empty() {
                "s".to_string()
            } else {
                format!("{unit}*s")
            }
        }
        Func::Avg | Func::Rms => unit.to_string(),
        Func::Db => "dB".to_string(),
    }
}

/// The values of one time operator on the real, non-uniform steps (the caller checked `n >= 2` and a strictly
/// increasing `x`).
fn time_value(f: Func, y: &[f64], x: &[f64], _unit: &str) -> Vec<f64> {
    let n = y.len();
    let mut out = vec![0.0; n];
    match f {
        Func::Ddt => {
            if n == 2 {
                let secant = (y[1] - y[0]) / (x[1] - x[0]);
                out[0] = secant;
                out[1] = secant;
            } else {
                // first sample: one-sided, second order
                {
                    let h0 = x[1] - x[0];
                    let h1 = x[2] - x[1];
                    out[0] = -(2.0 * h0 + h1) / (h0 * (h0 + h1)) * y[0] + (h0 + h1) / (h0 * h1) * y[1] - h0 / (h1 * (h0 + h1)) * y[2];
                }
                // interior: the three-point Lagrange derivative on the real gaps
                for k in 1..n - 1 {
                    let h0 = x[k] - x[k - 1];
                    let h1 = x[k + 1] - x[k];
                    out[k] = -h1 / (h0 * (h0 + h1)) * y[k - 1] + (h1 - h0) / (h0 * h1) * y[k] + h0 / (h1 * (h0 + h1)) * y[k + 1];
                }
                // last sample: the mirror of the first stencil
                {
                    let h0 = x[n - 2] - x[n - 3];
                    let h1 = x[n - 1] - x[n - 2];
                    out[n - 1] = h1 / (h0 * (h0 + h1)) * y[n - 3] - (h0 + h1) / (h0 * h1) * y[n - 2] + (h0 + 2.0 * h1) / (h1 * (h0 + h1)) * y[n - 1];
                }
            }
        }
        Func::Integ => {
            out[0] = 0.0;
            for k in 1..n {
                let h = x[k] - x[k - 1];
                out[k] = out[k - 1] + 0.5 * (y[k - 1] + y[k]) * h;
            }
        }
        Func::Avg => {
            out[0] = y[0];
            let mut acc = 0.0;
            for k in 1..n {
                let h = x[k] - x[k - 1];
                acc += 0.5 * (y[k - 1] + y[k]) * h;
                let span = x[k] - x[0];
                out[k] = if span > 0.0 { acc / span } else { y[0] };
            }
        }
        Func::Rms => {
            out[0] = y[0].abs();
            let mut acc = 0.0;
            for k in 1..n {
                let h = x[k] - x[k - 1];
                acc += 0.5 * (y[k - 1] * y[k - 1] + y[k] * y[k]) * h;
                let span = x[k] - x[0];
                out[k] = if span > 0.0 { (acc / span).max(0.0).sqrt() } else { y[0].abs() };
            }
        }
        Func::Db => unreachable!("db is sample-wise"),
    }
    out
}

// ---------------------------------------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Series;

    fn run(t: Vec<f64>, name: &str, unit: &str, values: Vec<f64>) -> Waves {
        Waves { t, series: vec![Series { name: name.into(), unit: unit.into(), values }], x_name: "time".into(), diags: vec![] }
    }

    #[test]
    fn parse_names_the_bad_function_and_lists_the_six() {
        let d = parse("foo(V(OUT))").expect_err("an unknown function is a parse error");
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].code, codes::E_PARAM);
        assert!(d[0].message.contains("foo"), "{}", d[0].message);
        for f in ["ddt", "integ", "avg", "rms", "db", "xy"] {
            assert!(d[0].fix.contains(f), "the fix lists {f}: {}", d[0].fix);
        }
        for bad in ["", "   ", "ddt(V(OUT)", "ddt()", "xy(V(OUT))", "db(xy(V(OUT), V(OUT)))", "xy(V(OUT), V(OUT)) + 1", "1m"] {
            assert!(parse(bad).is_err(), "{bad:?} should not parse");
        }
        let mut deep = String::new();
        for _ in 0..40 {
            deep.push_str("ddt(");
        }
        deep.push_str("V(OUT)");
        for _ in 0..40 {
            deep.push(')');
        }
        assert!(parse(&deep).is_err(), "40 nested calls are refused");
    }

    #[test]
    fn ddt_is_exact_for_a_quadratic_on_a_non_uniform_grid() {
        let t = vec![0.0, 1e-6, 9e-6, 1.2e-5, 1.8e-5, 2.6e-5];
        let y: Vec<f64> = t.iter().map(|x| 1e6 * x * x).collect();
        let w = run(t.clone(), "V(Q)", "V", y);
        let Wave::Series { unit, y, .. } = eval(&w, "ddt(V(Q))").expect("ddt of t^2") else { panic!("a waveform") };
        assert_eq!(unit, "V/s");
        for (k, &x) in t.iter().enumerate() {
            let want = 2e6 * x;
            assert!((y[k] - want).abs() <= 1e-9 * (1.0 + want.abs()), "sample {k}: {} for {want}", y[k]);
        }
    }

    #[test]
    fn integ_is_exact_for_a_linear_function_on_a_non_uniform_grid() {
        let t = vec![0.0, 1e-6, 9e-6, 1.2e-5, 1.8e-5, 2.6e-5];
        let y: Vec<f64> = t.iter().map(|x| 1e6 * x).collect();
        let w = run(t.clone(), "V(T)", "V", y);
        let Wave::Series { unit, y, .. } = eval(&w, "integ(V(T))").expect("integ of t") else { panic!("a waveform") };
        assert_eq!(unit, "V*s");
        assert_eq!(y[0], 0.0);
        for (k, &x) in t.iter().enumerate() {
            let want = 5e5 * x * x;
            assert!((y[k] - want).abs() <= 1e-12 * (1.0 + want.abs()), "sample {k}: {} for {want}", y[k]);
        }
    }

    #[test]
    fn db_drops_the_sign_and_floors_at_minus_400() {
        let w = run(vec![0.0, 1.0, 2.0], "V(OUT)", "V", vec![0.5, 0.0, -0.5]);
        let Wave::Series { unit, y, .. } = eval(&w, "db(V(OUT))").expect("db") else { panic!("a waveform") };
        assert_eq!(unit, "dB");
        assert!((y[0] + 6.020599913279624).abs() <= 1e-12);
        assert_eq!(y[1], -400.0);
        assert!((y[2] + 6.020599913279624).abs() <= 1e-12);
    }

    #[test]
    fn the_efficiency_arithmetic_is_the_same_parser() {
        let x = vec![0.0, 1.0, 2.0];
        let a = [5.0, 5.0, 5.0];
        let b = [-0.5, -0.5, -0.5];
        let cols: [(&str, &[f64]); 2] = [("V(OUT)", &a), ("I(V1)", &b)];
        let e = parse("-V(OUT)*I(V1)").expect("the efficiency expression parses");
        let v = eval_columns(&e, &cols, &x, "time", 3, false).expect("it evaluates");
        assert_eq!(v, vec![2.5, 2.5, 2.5]);
        // an operating point: one value per signal, repeated for the two columns `op_value` passes
        let e = parse("V(OUT)*I(V1)").expect("parses");
        let v = eval_columns(&e, &cols, &[0.0, 1.0], "time", 2, true).expect("evaluates");
        assert_eq!(v, vec![-2.5, -2.5]);
        // a missing signal names itself, as measure's old parser did
        let e = parse("V(IN").expect_err("unbalanced");
        assert_eq!(e[0].code, codes::E_PARAM);
        // a time operator on columns: allowed on a time axis, refused on a DC sweep's axis (the same rule as `eval`)
        let e = parse("ddt(V(OUT))").expect("parses");
        let v = eval_columns(&e, &cols, &x, "time", 3, false).expect("ddt on a time axis");
        assert_eq!(v, vec![0.0, 0.0, 0.0]);
        let d = eval_columns(&e, &cols, &x, "V1", 3, false).expect_err("ddt on a DC sweep is refused");
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].code, codes::E_PARAM);
        assert!(d[0].message.to_ascii_lowercase().contains("transient"), "{}", d[0].message);
    }

    /// The one level counter covers brackets, unary minuses and the arithmetic operators as well as calls: exactly 32
    /// levels parse, the 33rd is the one `E_PARAM`, and a 40 KB string or a 500-term chain is that error instead of the
    /// stack overflow W134's F1 reproduced (exit -1073741571); the 501-term chain crashed this module even after the
    /// bracket guard alone.
    #[test]
    fn the_depth_limit_covers_brackets_unary_and_operators() {
        let wrap = |n: usize| format!("{}V(OUT){}", "(".repeat(n), ")".repeat(n));
        assert!(parse(&wrap(MAX_DEPTH)).is_ok(), "32 brackets parse");
        let d = parse(&wrap(MAX_DEPTH + 1)).expect_err("33 brackets are refused");
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].code, codes::E_PARAM);
        assert!(d[0].message.contains(&MAX_DEPTH.to_string()), "the message says the limit: {}", d[0].message);
        assert!(!d[0].fix.trim().is_empty());
        let minus = |n: usize| format!("{}V(OUT)", "-".repeat(n));
        assert!(parse(&minus(MAX_DEPTH)).is_ok(), "32 unary minuses parse");
        assert!(parse(&minus(MAX_DEPTH + 1)).is_err(), "33 unary minuses are refused");
        // mixed levels: calls, brackets and unary minus share the same counter
        let ok = format!("{}ddt(V(OUT)){}", "(".repeat(31), ")".repeat(31));
        assert!(parse(&ok).is_ok(), "31 brackets + 1 call = 32 levels parse");
        let refused = format!("{}ddt(V(OUT)){}", "(".repeat(32), ")".repeat(32));
        assert!(parse(&refused).is_err(), "32 brackets + 1 call = 33 levels are refused");
        // a chain of operators is not parser recursion (the loops are iterative) but it is tree depth: 32 operators
        // parse, 33 are refused, and a 501-term chain (3.5 KB) is the diagnostic, not another stack overflow.
        let sum = |terms: usize| vec!["V(OUT)"; terms].join("+");
        assert!(parse(&sum(MAX_DEPTH + 1)).is_ok(), "32 + operators parse");
        let d = parse(&sum(MAX_DEPTH + 2)).expect_err("33 + operators are refused");
        assert_eq!(d[0].code, codes::E_PARAM);
        assert!(parse(&sum(501)).is_err(), "a 501-term chain is refused");
        assert!(parse(&sum(5_000)).is_err(), "a 5,000-term chain is refused");
        let deep_parens = format!("{}V(OUT){}", "(".repeat(20_000), ")".repeat(20_000));
        assert!(parse(&deep_parens).is_err(), "a 40 KB bracket string is an error, not a crash");
        let deep_minus = format!("{}V(OUT)", "-".repeat(20_000));
        assert!(parse(&deep_minus).is_err(), "a 20 KB unary string is an error, not a crash");
    }

    /// A curve needs a signal on at least one axis: `xy(1,2)` is a curve of constants and is refused like any other
    /// expression that reads no signal, while one number as an operand (a constant axis) is still allowed.
    #[test]
    fn a_curve_of_two_constants_is_refused() {
        let d = parse("xy(1,2)").expect_err("two numbers are not a waveform");
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].code, codes::E_PARAM);
        assert!(d[0].message.contains("xy"), "{}", d[0].message);
        assert!(parse("xy(V(OUT), 2)").is_ok(), "a constant y axis is allowed");
        assert!(parse("xy(1, V(OUT))").is_ok(), "a constant x axis is allowed");
    }

    #[test]
    fn refs_are_in_order_and_a_plain_name_borrows() {
        let w = run(vec![0.0, 1.0], "V(OUT)", "V", vec![1.0, 2.0]);
        assert_eq!(parse("db(ddt(V(OUT)))").unwrap().refs(), vec!["V(OUT)"]);
        assert_eq!(parse("xy(V(A), V(B))").unwrap().refs(), vec!["V(A)", "V(B)"]);
        let Wave::Series { name, y, .. } = eval(&w, "V(OUT)").expect("plain") else { panic!("a waveform") };
        assert_eq!(name, "V(OUT)");
        assert!(matches!(y, Cow::Borrowed(_)));
    }
}
