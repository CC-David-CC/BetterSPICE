//! SPICE netlists (`.cir`, `.net`, `.sp`, `.spi`, `.ckt`, `.txt` with a SPICE deck): every element is mapped to a
//! BetterSPICE part ([`crate::layout::NPart`]), and [`crate::layout`] draws the circuit as a schematic with wires.
//!
//! Read as ngspice reads a deck: the first line is the title, `+` continues a line, `*` starts a comment line, `;` and
//! ` $` start an inline comment, node and element names are case-insensitive, `0` and `gnd` are ground. `.include`,
//! `.inc` and `.lib file [section]` read files next to the netlist. `.param` values and `{expressions}` are evaluated.
//! `.subckt` definitions in the deck travel with the parts that use them (`p.modelText`), and `.model` cards give the
//! semiconductors their parameters (`p.model`, `p.modelText` and the card's numbers for the live view).
//!
//! Elements with no BetterSPICE device of their own that ngspice still runs (B sources, E/G with VALUE or TABLE,
//! W switches, XSPICE A devices, coupled inductors beyond a transformer) are wrapped in a generated `.subckt` and
//! placed as a `subckt` part: Simulate runs them exactly; the report lists them as approximated because the live view
//! does not run them.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde_json::{json, Map, Value};

use crate::diag::{codes, Diag};
use crate::layout::{Circuit, NPart, Skipped};
use crate::Files;

// ------------------------------------------------------------------------------------------------ numbers

/// A SPICE number: `1k`, `4.7u`, `1meg`, `2.2e-9`, `10mil`, with any unit letters after it (`5V`, `10kohm`, `1uF`).
/// `M` is milli, `MEG` mega (ngspice: T G MEG K MIL M U N P F). Returns None for anything that does not start like a
/// number.
pub fn num(s: &str) -> Option<f64> {
    let t = s.trim();
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let ds = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - ds;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let f0 = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - f0;
    }
    if int_digits + frac_digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        if j < b.len() && b[j].is_ascii_digit() {
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            i = j;
        }
    }
    let mant = &t[..i];
    let rest = t[i..].to_ascii_lowercase();
    // what follows must be letters (a scale and / or a unit), not more punctuation ("1.2.3", "5-3")
    if rest.chars().next().is_some_and(|c| !(c.is_alphabetic() || c == 'µ')) {
        return None;
    }
    if rest.starts_with("mil") {
        return Some(mant.parse::<f64>().ok()? * 25.4e-6);
    }
    let sc: i32 = if rest.starts_with("meg") {
        6
    } else {
        match rest.chars().next() {
            Some('t') => 12,
            Some('g') => 9,
            Some('k') => 3,
            Some('m') => -3,
            Some('u') | Some('µ') | Some('μ') => -6,
            Some('n') => -9,
            Some('p') => -12,
            Some('f') => -15,
            _ => 0,
        }
    };
    // decimal exponent arithmetic, so 100n is exactly 1e-7
    let (m, e1) = match mant.find(['e', 'E']) {
        Some(k) => (&mant[..k], mant[k + 1..].parse::<i32>().ok()?),
        None => (mant, 0),
    };
    // ngspice reads digits right after a scale letter as more decimals: 4k7 = 4.7k, 3m3 = 3.3m, 1meg5 = 1.5meg, and 2R2 =
    // 2.2 (R only when the digits end the token; the letters after the digits, "4k7ohm", are a unit)
    let after = &rest[if rest.starts_with("meg") { 3 } else { rest.chars().next().map_or(0, char::len_utf8) }..];
    let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
    let rkm = rest.starts_with('r') && after.len() == digits.len();
    if !digits.is_empty() && (sc != 0 || rkm) && !rest.starts_with("mil") {
        let m2 = if m.contains('.') { format!("{m}{digits}") } else { format!("{m}.{digits}") };
        return format!("{m2}e{}", e1 + sc).parse().ok();
    }
    format!("{m}e{}", e1 + sc).parse().ok()
}

// ------------------------------------------------------------------------------------------------ expressions

/// Evaluate a SPICE parameter expression (`{R1*2}`, `'1/(2*pi*f)'`, `sqrt(2)*vrms`) with the deck's parameters.
pub fn eval(expr: &str, params: &BTreeMap<String, f64>) -> Option<f64> {
    let s = expr.trim();
    let s = s.strip_prefix('{').and_then(|x| x.strip_suffix('}')).or_else(|| s.strip_prefix('\'').and_then(|x| x.strip_suffix('\''))).unwrap_or(s);
    let toks = lex(s)?;
    let mut p = Ev { t: &toks, i: 0, params };
    let v = p.expr()?;
    if p.i != toks.len() {
        return None;
    }
    v.is_finite().then_some(v)
}

#[derive(Clone, Debug, PartialEq)]
enum Tk {
    N(f64),
    Id(String),
    Op(char),
    Pow,
}

fn lex(s: &str) -> Option<Vec<Tk>> {
    let c: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    while i < c.len() {
        let ch = c[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch.is_ascii_digit() || (ch == '.' && c.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let st = i;
            while i < c.len() && (c[i].is_ascii_digit() || c[i] == '.') {
                i += 1;
            }
            if i < c.len() && (c[i] == 'e' || c[i] == 'E') && (c.get(i + 1).is_some_and(|d| d.is_ascii_digit()) || (matches!(c.get(i + 1), Some('+') | Some('-')) && c.get(i + 2).is_some_and(|d| d.is_ascii_digit()))) {
                i += 2;
                while i < c.len() && c[i].is_ascii_digit() {
                    i += 1;
                }
            }
            while i < c.len() && (c[i].is_alphabetic() || c[i] == 'µ') {
                i += 1;
            }
            let t: String = c[st..i].iter().collect();
            out.push(Tk::N(num(&t)?));
        } else if ch.is_alphabetic() || ch == '_' {
            let st = i;
            while i < c.len() && (c[i].is_alphanumeric() || c[i] == '_' || c[i] == '.') {
                i += 1;
            }
            out.push(Tk::Id(c[st..i].iter().collect::<String>().to_ascii_lowercase()));
        } else if ch == '*' && c.get(i + 1) == Some(&'*') {
            out.push(Tk::Pow);
            i += 2;
        } else if ch == '^' {
            out.push(Tk::Pow);
            i += 1;
        } else if "+-*/(),".contains(ch) {
            out.push(Tk::Op(ch));
            i += 1;
        } else {
            return None;
        }
    }
    Some(out)
}

struct Ev<'a> {
    t: &'a [Tk],
    i: usize,
    params: &'a BTreeMap<String, f64>,
}

impl Ev<'_> {
    fn peek(&self) -> Option<&Tk> {
        self.t.get(self.i)
    }
    fn expr(&mut self) -> Option<f64> {
        let mut v = self.term()?;
        while let Some(Tk::Op(c)) = self.peek().cloned() {
            if c != '+' && c != '-' {
                break;
            }
            self.i += 1;
            let r = self.term()?;
            v = if c == '+' { v + r } else { v - r };
        }
        Some(v)
    }
    fn term(&mut self) -> Option<f64> {
        let mut v = self.unary()?;
        while let Some(Tk::Op(c)) = self.peek().cloned() {
            if c != '*' && c != '/' {
                break;
            }
            self.i += 1;
            let r = self.unary()?;
            v = if c == '*' { v * r } else { v / r };
        }
        Some(v)
    }
    fn unary(&mut self) -> Option<f64> {
        match self.peek() {
            Some(Tk::Op('-')) => {
                self.i += 1;
                Some(-self.unary()?)
            }
            Some(Tk::Op('+')) => {
                self.i += 1;
                self.unary()
            }
            _ => self.power(),
        }
    }
    fn power(&mut self) -> Option<f64> {
        let b = self.primary()?;
        if self.peek() == Some(&Tk::Pow) {
            self.i += 1;
            let e = self.unary()?;
            return Some(b.powf(e));
        }
        Some(b)
    }
    fn primary(&mut self) -> Option<f64> {
        match self.t.get(self.i).cloned()? {
            Tk::N(v) => {
                self.i += 1;
                Some(v)
            }
            Tk::Op('(') => {
                self.i += 1;
                let v = self.expr()?;
                if self.peek() != Some(&Tk::Op(')')) {
                    return None;
                }
                self.i += 1;
                Some(v)
            }
            Tk::Id(name) => {
                self.i += 1;
                if self.peek() == Some(&Tk::Op('(')) {
                    self.i += 1;
                    let mut args = Vec::new();
                    if self.peek() != Some(&Tk::Op(')')) {
                        loop {
                            args.push(self.expr()?);
                            match self.peek() {
                                Some(Tk::Op(',')) => self.i += 1,
                                _ => break,
                            }
                        }
                    }
                    if self.peek() != Some(&Tk::Op(')')) {
                        return None;
                    }
                    self.i += 1;
                    let a = |k: usize| args.get(k).copied();
                    return match name.as_str() {
                        "sqrt" => a(0).map(f64::sqrt),
                        "exp" => a(0).map(f64::exp),
                        "ln" | "log" => a(0).map(f64::ln),
                        "log10" => a(0).map(f64::log10),
                        "abs" => a(0).map(f64::abs),
                        "sin" => a(0).map(f64::sin),
                        "cos" => a(0).map(f64::cos),
                        "tan" => a(0).map(f64::tan),
                        "atan" => a(0).map(f64::atan),
                        "sinh" => a(0).map(f64::sinh),
                        "cosh" => a(0).map(f64::cosh),
                        "tanh" => a(0).map(f64::tanh),
                        "floor" => a(0).map(f64::floor),
                        "ceil" => a(0).map(f64::ceil),
                        "int" => a(0).map(f64::trunc),
                        "round" | "nint" => a(0).map(f64::round),
                        "sgn" | "sign" => a(0).map(|x| if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { 0.0 }),
                        "pow" | "pwr" => Some(a(0)?.powf(a(1)?)),
                        "min" => Some(a(0)?.min(a(1)?)),
                        "max" => Some(a(0)?.max(a(1)?)),
                        _ => None,
                    };
                }
                match name.as_str() {
                    "pi" => Some(std::f64::consts::PI),
                    "e" => Some(std::f64::consts::E),
                    _ => self.params.get(&name).copied(),
                }
            }
            _ => None,
        }
    }
}

// ------------------------------------------------------------------------------------------------ lines and tokens

/// Split a logical line into tokens: whitespace and commas separate, except inside (), {} and '...'; `a = b` is one
/// token `a=b`, and `sin (0 1 1k)` is one token `sin(0 1 1k)`.
pub fn tokens(s: &str) -> Vec<String> {
    let mut raw: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut quote = false;
    for ch in s.chars() {
        if quote {
            cur.push(ch);
            if ch == '\'' {
                quote = false;
            }
            continue;
        }
        match ch {
            '\'' => {
                quote = true;
                cur.push(ch);
            }
            '(' | '{' => {
                depth += 1;
                cur.push(ch);
            }
            ')' | '}' => {
                depth -= 1;
                cur.push(ch);
            }
            c if (c.is_whitespace() || c == ',') && depth <= 0 => {
                if !cur.is_empty() {
                    raw.push(std::mem::take(&mut cur));
                }
            }
            '=' if depth <= 0 => {
                if !cur.is_empty() {
                    raw.push(std::mem::take(&mut cur));
                }
                raw.push("=".into());
            }
            _ => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        raw.push(cur);
    }
    let mut out: Vec<String> = Vec::new();
    let mut k = 0;
    while k < raw.len() {
        let t = raw[k].clone();
        if t == "=" {
            if let Some(last) = out.last_mut() {
                last.push('=');
                if let Some(n) = raw.get(k + 1) {
                    if n != "=" {
                        last.push_str(n);
                        k += 1;
                    }
                }
            }
        } else if t.starts_with('(') && out.last().is_some_and(|l| l.chars().all(|c| c.is_ascii_alphabetic()) && !l.is_empty()) {
            out.last_mut().unwrap().push_str(&t);
        } else {
            out.push(t);
        }
        k += 1;
    }
    out
}

/// `key=value` -> (lower key, value).
fn kv(t: &str) -> Option<(String, String)> {
    let (k, v) = t.split_once('=')?;
    if k.is_empty() {
        return None;
    }
    Some((k.trim().to_ascii_lowercase(), v.trim().to_string()))
}

/// One logical line with where it came from.
#[derive(Clone, Debug)]
pub struct Line {
    pub text: String,
    /// Line number of the first physical line (1-based).
    pub no: usize,
    pub file: String,
}

/// Physical lines -> logical lines: `+` continuations joined, comment lines dropped, inline comments cut.
pub fn logical_lines(text: &str, file: &str) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let mut l = raw.trim_end_matches('\r').to_string();
        // inline comments: ';' (LTspice, HSPICE), ' $' (ngspice)
        if let Some(p) = l.find(';') {
            l.truncate(p);
        }
        if let Some(p) = l.find(" $").or_else(|| l.find("\t$")) {
            l.truncate(p);
        }
        // `//` starts a comment too (ngspice): at the line start, or after a blank (paths in .include keep their //)
        let lw = l.trim_start().to_ascii_lowercase();
        if !(lw.starts_with(".inc") || lw.starts_with(".lib")) {
            if let Some(p) = l.match_indices("//").map(|(p, _)| p).find(|&p| p == 0 || l[..p].ends_with(char::is_whitespace)) {
                l.truncate(p);
            }
        }
        let t = l.trim();
        if t.is_empty() || t.starts_with('*') {
            continue;
        }
        if let Some(rest) = t.strip_prefix('+') {
            if let Some(last) = out.last_mut() {
                last.text.push(' ');
                last.text.push_str(rest.trim());
                continue;
            }
        }
        out.push(Line { text: t.to_string(), no: i + 1, file: file.to_string() });
    }
    out
}

// ------------------------------------------------------------------------------------------------ the deck

#[derive(Clone, Debug)]
pub struct Model {
    pub name: String,
    /// Upper case: D NPN PNP NMOS PMOS NJF PJF VDMOS SW CSW R C L ...
    pub kind: String,
    /// Lower-case keys, raw values.
    pub params: BTreeMap<String, String>,
    pub text: String,
}

#[derive(Clone, Debug)]
pub struct SubDef {
    pub name: String,
    pub ports: Vec<String>,
    /// `params:` defaults (lower key, raw value).
    pub params: Vec<(String, String)>,
    /// The definition as written, `.subckt` to `.ends`.
    pub text: String,
    /// Model and subcircuit names its body refers to (upper case), for the closure that travels with a part.
    pub refs: BTreeSet<String>,
}

#[derive(Clone, Debug)]
pub struct Elem {
    /// As written (`R1`, `vV1`).
    pub name: String,
    /// Upper-case first letter.
    pub letter: char,
    /// Tokens after the name.
    pub toks: Vec<String>,
    pub line: Line,
}

#[derive(Debug, Default)]
pub struct Deck {
    pub title: String,
    pub elems: Vec<Elem>,
    pub models: HashMap<String, Model>,
    pub subckts: HashMap<String, SubDef>,
    pub params: BTreeMap<String, f64>,
    /// `.tran`, `.ac`, `.dc`, `.op` lines.
    pub analyses: Vec<String>,
    pub notes: Vec<Diag>,
    /// Node names joined to ground by `.global` / the `gnd` alias, lower case.
    pub grounds: BTreeSet<String>,
}

impl Deck {
    pub fn model(&self, name: &str) -> Option<&Model> {
        self.models.get(&name.to_ascii_uppercase())
    }
    /// A value token: number, `{expr}`, `'expr'` or a parameter name.
    pub fn value(&self, t: &str) -> Option<f64> {
        let t = t.trim();
        if t.starts_with('{') || t.starts_with('\'') {
            return eval(t, &self.params);
        }
        num(t).or_else(|| self.params.get(&t.to_ascii_lowercase()).copied()).or_else(|| if t.contains(['*', '/', '+', '(']) { eval(t, &self.params) } else { None })
    }
}

/// Parse a deck. `title_line`: the first line is the title (a netlist file); false for generated text (Multisim).
pub fn parse(name: &str, text: &str, files: &dyn Files, title_line: bool) -> Deck {
    let mut d = Deck::default();
    let mut lines = logical_lines(text, name);
    if title_line {
        // the first physical line is the title, also when it is a comment or blank in the file
        let first = text.lines().next().unwrap_or("").trim().to_string();
        d.title = first.trim_start_matches('*').trim().to_string();
        if lines.first().is_some_and(|l| l.no == 1) {
            let l = lines.remove(0);
            let t = l.text.trim();
            // a title that reads like a part: an element name (with a digit, as R1 or Vin1, or one or two letters) and a number
            // among the rest; "Simple RC filter" and "edge cases one" are titles
            let tk = tokens(t);
            let looks_like_part = tk.len() >= 3 && tk[0].chars().any(|c| c.is_ascii_digit()) || tk.first().is_some_and(|f| f.chars().count() <= 2);
            if t.chars().next().is_some_and(|c| "RCLVIDQMJEFGHBKXSWT".contains(c.to_ascii_uppercase())) && tk.len() >= 3 && looks_like_part && tk.iter().skip(1).any(|x| d.value(x).is_some()) && !t.starts_with('.') {
                d.notes.push(Diag::warning(codes::W_VALUE, format!("{name}: the first line '{t}' is read as the title, as SPICE does. If it was meant as a part, the netlist has no title line."), "Add a title line (any text) at the top of the netlist."));
            }
        }
    }
    // ngspice stops reading at the deck's own `.end`: what follows is not part of the circuit
    if let Some(k) = lines.iter().position(|l| {
        let t = l.text.trim().to_ascii_lowercase();
        t == ".end" || t.strip_prefix(".end").is_some_and(|r| r.starts_with(char::is_whitespace))
    }) {
        lines.truncate(k + 1);
    }
    let mut seen_files: Vec<String> = Vec::new();
    expand_includes(&mut lines, files, &mut d, &mut seen_files, 0);
    // .param first (any order in the file), several passes for parameters that use later ones
    let mut pending: Vec<(String, String)> = Vec::new();
    let mut depth = 0;
    for l in &lines {
        let low = l.text.to_ascii_lowercase();
        if low.starts_with(".subckt") {
            depth += 1;
        } else if low.starts_with(".ends") {
            depth -= 1;
        } else if depth == 0 && (low.starts_with(".param") || low.starts_with(".params")) {
            for t in tokens(&l.text).into_iter().skip(1) {
                if let Some((k, v)) = kv(&t) {
                    pending.push((k, v));
                }
            }
        }
    }
    for _ in 0..6 {
        let mut left = Vec::new();
        for (k, v) in pending {
            match d.value(&v) {
                Some(x) => {
                    d.params.insert(k, x);
                }
                None => left.push((k, v)),
            }
        }
        pending = left;
        if pending.is_empty() {
            break;
        }
    }
    for (k, v) in &pending {
        d.notes.push(Diag::warning(codes::W_VALUE, format!("{name}: .param {k}={v} could not be evaluated."), "Write it with numbers and + - * / ^, sqrt, exp, log, min, max."));
    }
    // definitions and elements
    let mut i = 0;
    let mut in_control = false;
    while i < lines.len() {
        let l = lines[i].clone();
        let low = l.text.to_ascii_lowercase();
        i += 1;
        if in_control {
            if low.starts_with(".endc") {
                in_control = false;
            }
            continue;
        }
        if low.starts_with(".control") {
            in_control = true;
            d.notes.push(Diag::warning(codes::W_VALUE, format!("{name}:{}: the .control block (ngspice scripting) is not carried over.", l.no), "Run the analyses from the Analysis panel."));
            continue;
        }
        if low.starts_with(".subckt") {
            let mut body = vec![l.clone()];
            let mut depth = 1;
            while i < lines.len() && depth > 0 {
                let t = lines[i].text.to_ascii_lowercase();
                if t.starts_with(".subckt") {
                    depth += 1;
                } else if t.starts_with(".ends") {
                    depth -= 1;
                }
                body.push(lines[i].clone());
                i += 1;
            }
            if depth > 0 {
                d.notes.push(Diag::warning(codes::E_IMPORT_PARSE, format!("{}:{}: .subckt without .ends.", l.file, l.no), "Close the subcircuit with .ends."));
            }
            add_subckt(&mut d, &body);
            continue;
        }
        if low.starts_with(".model") {
            if let Some(m) = parse_model(&l.text) {
                d.models.insert(m.name.to_ascii_uppercase(), m);
            }
            continue;
        }
        if low.starts_with('.') {
            let kw = low.split_whitespace().next().unwrap_or("").to_string();
            match kw.as_str() {
                ".tran" | ".ac" | ".dc" | ".op" => d.analyses.push(l.text.clone()),
                ".end" | ".param" | ".params" | ".title" | ".endl" | ".ends" | ".include" | ".inc" | ".lib" | ".backanno" => {}
                ".global" => {
                    for t in tokens(&l.text).into_iter().skip(1) {
                        if is_ground_name(&t) {
                            d.grounds.insert(t.to_ascii_lowercase());
                        }
                    }
                }
                _ => d.notes.push(Diag::warning(codes::W_VALUE, format!("{}:{}: '{}' is not carried over.", l.file, l.no, short(&l.text)), match kw.as_str() {
                    ".ic" | ".nodeset" => "Set the initial voltage on the capacitor (its ic value) instead.",
                    ".options" | ".option" | ".opt" => "Simulator options are set in the Analysis panel.",
                    ".temp" => "Set the temperature on the parts (temp) if it matters.",
                    ".func" => "Write the function out in the expressions that use it.",
                    _ => "Nothing to do unless the circuit depends on it.",
                })),
            }
            continue;
        }
        let toks = tokens(&l.text);
        let Some(first) = toks.first() else { continue };
        let letter = first.chars().next().unwrap_or(' ').to_ascii_uppercase();
        if !letter.is_ascii_alphabetic() {
            d.notes.push(Diag::warning(codes::E_IMPORT_PARSE, format!("{}:{}: '{}' is not a SPICE element or directive.", l.file, l.no, short(&l.text)), "Check the netlist line."));
            continue;
        }
        d.elems.push(Elem { name: first.clone(), letter, toks: toks[1..].to_vec(), line: l });
    }
    d
}

fn short(s: &str) -> String {
    let s = s.trim();
    if s.chars().count() > 60 {
        format!("{}...", s.chars().take(57).collect::<String>())
    } else {
        s.to_string()
    }
}

pub fn is_ground_name(n: &str) -> bool {
    let l = n.to_ascii_lowercase();
    l == "0" || l == "gnd" || l == "gnd!"
}

fn expand_includes(lines: &mut Vec<Line>, files: &dyn Files, d: &mut Deck, seen: &mut Vec<String>, depth: usize) {
    let mut out: Vec<Line> = Vec::new();
    let mut skip_lib_section = 0;
    for l in std::mem::take(lines) {
        let low = l.text.to_ascii_lowercase();
        let kw = low.split_whitespace().next().unwrap_or("");
        // `.lib name` ... `.endl` blocks inside a file that is included whole: skipped (they are read by section)
        if skip_lib_section > 0 {
            if kw == ".endl" {
                skip_lib_section -= 1;
            }
            continue;
        }
        if kw == ".include" || kw == ".inc" || kw == ".lib" {
            let rest: Vec<String> = l.text.split_whitespace().skip(1).map(|s| s.trim_matches(['"', '\'']).to_string()).collect();
            if rest.is_empty() {
                continue;
            }
            let (file, section) = if kw == ".lib" && rest.len() >= 2 { (rest[0].clone(), Some(rest[1].clone())) } else { (rest.join(" "), None) };
            // `.lib section` inside a library file (one word, no such file): a section header
            // a netlist never reads outside its own folder: a path that leaves it is looked up by its file name only
            let outside = crate::escapes_folder(&file);
            let lookup = if outside { file.replace('\\', "/").rsplit('/').next().unwrap_or("").to_string() } else { file.clone() };
            if kw == ".lib" && rest.len() == 1 && files.read(&lookup).is_none() && depth > 0 {
                skip_lib_section += 1;
                continue;
            }
            if depth >= 8 || seen.iter().filter(|s| **s == format!("{file}#{section:?}")).count() > 0 {
                continue;
            }
            match files.read(&lookup) {
                Some(b) => {
                    seen.push(format!("{file}#{section:?}"));
                    let text = crate::ltspice::decode(&b);
                    let mut inc = logical_lines(&text, &file);
                    if let Some(sec) = &section {
                        inc = lib_section(&inc, sec);
                    }
                    expand_includes(&mut inc, files, d, seen, depth + 1);
                    out.extend(inc);
                }
                None if outside => d.notes.push(Diag::warning(codes::W_MODEL, format!("{}:{}: the file '{file}' named by {kw} is outside the netlist's folder, so it was not read (a netlist never reads outside its own folder). Parts that use its models are placed but may not simulate.", l.file, l.no), "Copy the file next to the netlist (or import the folder as a .zip) and import again.")),
                None => d.notes.push(Diag::warning(codes::W_MODEL, format!("{}:{}: the file '{file}' named by {kw} was not found next to the netlist. Parts that use its models are placed but may not simulate.", l.file, l.no), "Put the file next to the netlist (or import the folder as a .zip) and import again.")),
            }
            continue;
        }
        out.push(l);
    }
    *lines = out;
}

fn lib_section(lines: &[Line], sec: &str) -> Vec<Line> {
    let mut out = Vec::new();
    let mut on = false;
    for l in lines {
        let t: Vec<&str> = l.text.split_whitespace().collect();
        let kw = t.first().map(|s| s.to_ascii_lowercase()).unwrap_or_default();
        if kw == ".lib" && t.len() == 2 && t[1].eq_ignore_ascii_case(sec) {
            on = true;
            continue;
        }
        if kw == ".endl" && on {
            break;
        }
        if on {
            out.push(l.clone());
        }
    }
    out
}

pub fn parse_model(text: &str) -> Option<Model> {
    let t: Vec<&str> = text.split_whitespace().collect();
    if t.len() < 3 {
        return None;
    }
    let name = t[1].to_string();
    let rest = text.splitn(3, char::is_whitespace).nth(2).unwrap_or("").trim().to_string();
    // "NPN(IS=1f BF=100)" or "NPN (IS=...)" or "NPN IS=..."
    let flat = rest.replace(['(', ')'], " ");
    let toks = tokens(&flat);
    let kind = toks.first()?.to_ascii_uppercase();
    let mut params = BTreeMap::new();
    for x in toks.iter().skip(1) {
        if let Some((k, v)) = kv(x) {
            params.insert(k, v);
        } else if x.eq_ignore_ascii_case("pchan") || x.eq_ignore_ascii_case("nchan") {
            params.insert(x.to_ascii_lowercase(), "1".into());
        }
    }
    Some(Model { name, kind, params, text: text.trim().to_string() })
}

fn add_subckt(d: &mut Deck, body: &[Line]) {
    let head = tokens(&body[0].text);
    if head.len() < 2 {
        return;
    }
    let name = head[1].clone();
    let mut ports = Vec::new();
    let mut params = Vec::new();
    let mut in_params = false;
    for t in head.iter().skip(2) {
        let low = t.to_ascii_lowercase();
        if low == "params:" || low == "param:" {
            in_params = true;
            continue;
        }
        if let Some(r) = low.strip_prefix("params:") {
            in_params = true;
            if let Some(kv) = kv(r) {
                params.push(kv);
            }
            continue;
        }
        if let Some(p) = kv(t) {
            params.push(p);
            in_params = true;
        } else if !in_params {
            ports.push(t.clone());
        }
    }
    let mut refs = BTreeSet::new();
    for l in &body[1..] {
        let tk = tokens(&l.text);
        let Some(f) = tk.first() else { continue };
        let c = f.chars().next().unwrap_or(' ').to_ascii_uppercase();
        // a model or subcircuit name: any plain word after the nodes; the closure keeps only names that exist
        if c.is_ascii_alphabetic() && !f.starts_with('.') {
            for t in tk.iter().skip(1) {
                if !t.contains('=') && !t.contains('(') && t.chars().next().is_some_and(|ch| ch.is_ascii_alphabetic()) {
                    refs.insert(t.to_ascii_uppercase());
                }
            }
        }
    }
    let text = body.iter().map(|l| l.text.clone()).collect::<Vec<_>>().join("\n");
    d.subckts.insert(name.to_ascii_uppercase(), SubDef { name, ports, params, text, refs });
}

/// The text a part needs to run a model or subcircuit: its definition plus every model / subcircuit it uses.
pub fn closure(d: &Deck, name: &str) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    let mut done: BTreeSet<String> = BTreeSet::new();
    let mut todo = vec![name.to_ascii_uppercase()];
    let mut found = false;
    while let Some(n) = todo.pop() {
        if !done.insert(n.clone()) {
            continue;
        }
        if let Some(s) = d.subckts.get(&n) {
            found = true;
            out.push(s.text.clone());
            todo.extend(s.refs.iter().cloned());
        } else if let Some(m) = d.models.get(&n) {
            found = true;
            out.push(m.text.clone());
        }
    }
    found.then(|| out.join("\n") + "\n")
}

// ------------------------------------------------------------------------------------------------ mapping

/// Map a parsed deck to parts. Part ids come from the element names (Multisim's `rR1` -> `R1`), unique per deck.
pub fn to_circuit(d: &Deck, file: &str, format: &str) -> Circuit {
    let mut c = Circuit { title: d.title.clone(), file: file.to_string(), format: format.to_string(), ..Default::default() };
    c.notes.extend(d.notes.iter().cloned());
    let mut ids: BTreeSet<String> = BTreeSet::new();
    let mut id_of: HashMap<String, String> = HashMap::new();
    let mut ids_by_index: Vec<String> = Vec::new();
    for e in &d.elems {
        let mut id = part_id(&e.name);
        let base = id.clone();
        let mut k = 2;
        while !ids.insert(id.to_ascii_uppercase()) {
            id = format!("{base}_{k}");
            k += 1;
        }
        id_of.entry(e.name.to_ascii_uppercase()).or_insert(id.clone());
        ids_by_index.push(id);
    }
    // inductors coupled by K: pairs become transformers
    let mut l_by_name: HashMap<String, &Elem> = HashMap::new();
    for e in &d.elems {
        if e.letter == 'L' {
            l_by_name.insert(e.name.to_ascii_uppercase(), e);
        }
    }
    let mut k_uses: HashMap<String, usize> = HashMap::new();
    for e in d.elems.iter().filter(|e| e.letter == 'K') {
        for t in e.toks.iter().filter(|t| l_by_name.contains_key(&t.to_ascii_uppercase())) {
            *k_uses.entry(t.to_ascii_uppercase()).or_default() += 1;
        }
    }
    let mut consumed: BTreeSet<String> = BTreeSet::new();
    let mut wrap_groups: Vec<Vec<&Elem>> = Vec::new();
    // W switches: the control source goes into the block with the switch (a subcircuit cannot see outside sources)
    let mut w_uses: HashMap<String, usize> = HashMap::new();
    for e in d.elems.iter().filter(|e| matches!(e.letter, 'W' | 'F' | 'H')) {
        if let Some(v) = e.toks.get(2) {
            *w_uses.entry(v.to_ascii_uppercase()).or_default() += 1;
        }
    }
    for e in d.elems.iter().filter(|e| e.letter == 'W') {
        if let Some(src) = e.toks.get(2).and_then(|v| d.elems.iter().find(|x| x.name.eq_ignore_ascii_case(v))) {
            if w_uses.get(&src.name.to_ascii_uppercase()) == Some(&1) {
                wrap_groups.push(vec![src, e]);
            }
        }
    }
    for e in d.elems.iter().filter(|e| e.letter == 'K') {
        let ls: Vec<&Elem> = e.toks.iter().filter_map(|t| l_by_name.get(&t.to_ascii_uppercase()).copied()).collect();
        let kval = e.toks.iter().rev().find(|t| !l_by_name.contains_key(&t.to_ascii_uppercase())).and_then(|t| d.value(t));
        if ls.len() == 2 && ls.iter().all(|l| k_uses.get(&l.name.to_ascii_uppercase()) == Some(&1)) && kval.is_some() {
            let (l1, l2) = (ls[0], ls[1]);
            let (v1, v2) = (l_value(d, l1), l_value(d, l2));
            if let (Some(v1), Some(v2), Some(k)) = (v1, v2, kval) {
                let id = id_of[&e.name.to_ascii_uppercase()].clone();
                let mut p = Map::new();
                p.insert("lp".into(), json!(v1));
                p.insert("ratio".into(), json!((v2 / v1).sqrt()));
                let kk = k.min(0.999999);
                p.insert("k".into(), json!(kk));
                let exact = k <= 0.999999;
                c.parts.push(NPart {
                    id,
                    ty: "xfmr".into(),
                    variant: None,
                    pins: vec!["p1".into(), "p2".into(), "s1".into(), "s2".into()],
                    nets: vec![node(d, &l1.toks[0]), node(d, &l1.toks[1]), node(d, &l2.toks[0]), node(d, &l2.toks[1])],
                    p,
                    confidence: if exact { 1.0 } else { 0.7 },
                    rule: format!("{} and {} coupled by {} (k = {}): a transformer, Lp = {} H, turns ratio sqrt(Ls/Lp) = {:.4}{}", l1.name, l2.name, e.name, k, v1, (v2 / v1).sqrt(), if exact { "" } else { "; k was limited to 0.999999" }),
                    symbol: format!("SPICE K ({} {})", l1.name, l2.name),
                    value: format!("k={k}"),
                    ..Default::default()
                });
                consumed.insert(l1.name.to_ascii_uppercase());
                consumed.insert(l2.name.to_ascii_uppercase());
                consumed.insert(e.name.to_ascii_uppercase());
                continue;
            }
        }
        // three or more windings, or one inductor in two couplings: the inductors and couplings run as one wrapped block
        let mut g: Vec<&Elem> = ls.clone();
        g.push(e);
        wrap_groups.push(g);
    }
    // merge wrap groups that share an inductor
    let mut merged: Vec<Vec<&Elem>> = Vec::new();
    for g in wrap_groups {
        let names: BTreeSet<String> = g.iter().map(|e| e.name.to_ascii_uppercase()).collect();
        if let Some(m) = merged.iter_mut().find(|m| m.iter().any(|e| names.contains(&e.name.to_ascii_uppercase()))) {
            for e in g {
                if !m.iter().any(|x| x.name.eq_ignore_ascii_case(&e.name)) {
                    m.push(e);
                }
            }
        } else {
            merged.push(g);
        }
    }
    for g in merged {
        for e in &g {
            consumed.insert(e.name.to_ascii_uppercase());
        }
        let lead = g.iter().find(|e| e.letter == 'K' || e.letter == 'W').map(|e| e.name.clone()).unwrap_or_default();
        let id = id_of.get(&lead.to_ascii_uppercase()).cloned().unwrap_or(lead.clone());
        let what = if g.iter().any(|e| e.letter == 'W') {
            format!("{} is a current-controlled switch (drawn with its control source {})", lead, g.iter().filter(|e| e.letter != 'W').map(|e| e.name.clone()).collect::<Vec<_>>().join(", "))
        } else {
            format!("coupled inductors ({}) with more than two windings or shared couplings", g.iter().map(|e| e.name.clone()).collect::<Vec<_>>().join(", "))
        };
        c.parts.push(wrap(d, &g, &id, &what));
    }
    // F / H sense sources: a 0 V source used only as an ammeter becomes the sense port of the controlled source
    let mut sense_absorbed: BTreeSet<String> = BTreeSet::new();
    let mut fh_count: HashMap<String, usize> = HashMap::new();
    for e in d.elems.iter().filter(|e| matches!(e.letter, 'F' | 'H')) {
        if let Some(v) = e.toks.get(2) {
            *fh_count.entry(v.to_ascii_uppercase()).or_default() += 1;
        }
    }
    for (ei, e) in d.elems.iter().enumerate() {
        let up = e.name.to_ascii_uppercase();
        if consumed.contains(&up) {
            continue;
        }
        if e.letter == 'V' && fh_count.get(&up) == Some(&1) && is_zero_source(d, e) {
            // drawn as the sense port of the F / H element that names it
            sense_absorbed.insert(up);
            continue;
        }
        let id = ids_by_index[ei].clone();
        match map_elem(d, e, &id, &sense_absorbed_peek(d, e, &fh_count)) {
            Mapped::Part(p) => c.parts.push(*p),
            Mapped::Skip(why) => c.skipped.push(Skipped { id, symbol: format!("SPICE {}", e.letter), reason: why }),
        }
    }
    // F / H sense ports put in series with a source that stays: that source's + lead moves to the port
    // several F / H elements that read one source that stays (or one 0 V source): their sense ports go in a chain, one
    // after the other, not side by side (two ports between the same two nodes are a loop of voltage sources)
    {
        let mut groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (i, p) in c.parts.iter().enumerate() {
            if let Some((src, _, _)) = &p.relink {
                groups.entry(src.to_ascii_uppercase()).or_default().push(i);
            }
        }
        for idxs in groups.values().filter(|v| v.len() > 1) {
            let first = c.parts[idxs[0]].nets[2].clone();
            let mids: Vec<String> = (0..idxs.len()).map(|j| format!("{first}~sense{}", j + 1)).collect();
            for (j, &i) in idxs.iter().enumerate() {
                let part = &mut c.parts[i];
                part.nets[2] = if j == 0 { first.clone() } else { mids[j - 1].clone() };
                part.nets[3] = mids[j].clone();
                if let Some(r) = part.relink.as_mut() {
                    r.2 = mids[idxs.len() - 1].clone();
                }
            }
        }
    }
    let relinks: Vec<(String, usize, String)> = c.parts.iter().filter_map(|p| p.relink.clone()).collect();
    for (pid, k, n) in relinks {
        if let Some(p) = c.parts.iter_mut().find(|p| p.id.eq_ignore_ascii_case(&pid)) {
            if k < p.nets.len() {
                p.nets[k] = n;
            }
        }
    }
    for a in &d.analyses {
        sim_from(a, &mut c, d);
    }
    c.grounds = d.grounds.clone();
    c
}

/// For an F / H element: the sense source and whether it is a pure 0 V ammeter used only by this element.
fn sense_absorbed_peek(d: &Deck, e: &Elem, fh: &HashMap<String, usize>) -> Option<(Vec<String>, bool)> {
    if !matches!(e.letter, 'F' | 'H') {
        return None;
    }
    let v = e.toks.get(2)?;
    let src = d.elems.iter().find(|x| x.name.eq_ignore_ascii_case(v))?;
    let pure = fh.get(&src.name.to_ascii_uppercase()) == Some(&1) && is_zero_source(d, src);
    Some((vec![node(d, &src.toks[0]), node(d, src.toks.get(1).map(|s| s.as_str()).unwrap_or("0"))], pure))
}

fn is_zero_source(d: &Deck, e: &Elem) -> bool {
    if e.toks.len() < 2 {
        return false;
    }
    let spec = e.toks[2..].join(" ").to_ascii_lowercase();
    if spec.trim().is_empty() {
        return true;
    }
    let s = parse_source(d, &e.toks[2..]);
    s.kind == SrcKind::Dc && s.dc == 0.0 && s.ac_mag.is_none()
}

/// `vV1` (Multisim) -> `V1`; other names stay as written.
pub fn part_id(name: &str) -> String {
    let mut ch = name.chars();
    let (Some(a), Some(b)) = (ch.next(), ch.next()) else { return name.to_string() };
    if a.is_ascii_lowercase() && b.is_ascii_uppercase() && name.len() > 2 {
        return name[1..].to_string();
    }
    name.to_string()
}

/// Node name as the net key: lower case (SPICE nodes are case-insensitive), ground aliases to "0".
pub fn node(d: &Deck, n: &str) -> String {
    let l = n.trim().to_ascii_lowercase();
    if is_ground_name(&l) || d.grounds.contains(&l) {
        "0".into()
    } else {
        l
    }
}

fn l_value(d: &Deck, e: &Elem) -> Option<f64> {
    e.toks.iter().skip(2).find(|t| !t.contains('=')).and_then(|t| d.value(t)).or_else(|| e.toks.iter().skip(2).filter_map(|t| kv(t)).find(|(k, _)| k == "l").and_then(|(_, v)| d.value(&v)))
}

enum Mapped {
    Part(Box<NPart>),
    Skip(String),
}

fn base(id: &str, e: &Elem, ty: &str, pins: &[&str], nets: Vec<String>) -> NPart {
    NPart {
        id: id.to_string(),
        ty: ty.to_string(),
        variant: None,
        pins: pins.iter().map(|s| s.to_string()).collect(),
        nets,
        p: Map::new(),
        confidence: 1.0,
        rule: String::new(),
        symbol: format!("SPICE {}", e.letter),
        value: e.toks.iter().skip(pins.len()).cloned().collect::<Vec<_>>().join(" "),
        line: e.line.no,
        ..Default::default()
    }
}

/// Numbers of a model card that the live view uses (the card itself goes in `p.modelText` for Simulate).
fn card_numbers(d: &Deck, m: &Model) -> Map<String, Value> {
    let mut p = Map::new();
    for (k, v) in &m.params {
        if let Some(x) = d.value(v) {
            p.insert(k.clone(), json!(x));
        }
    }
    p
}

fn attach_model(d: &Deck, part: &mut NPart, m: &Model) {
    part.p.insert("model".into(), json!(m.name));
    part.p.insert("modelText".into(), json!(m.text));
    for (k, v) in card_numbers(d, m) {
        part.p.entry(k).or_insert(v);
    }
}

fn inst_params(d: &Deck, toks: &[String]) -> BTreeMap<String, f64> {
    toks.iter().filter_map(|t| kv(t)).filter_map(|(k, v)| d.value(&v).map(|x| (k, x))).collect()
}

fn map_elem(d: &Deck, e: &Elem, id: &str, sense: &Option<(Vec<String>, bool)>) -> Mapped {
    let n = |k: usize| node(d, e.toks.get(k).map(|s| s.as_str()).unwrap_or("0"));
    let need = |k: usize| e.toks.len() >= k;
    let toks = &e.toks;
    match e.letter {
        'R' | 'C' | 'L' => {
            if !need(3) && !(need(2) && toks.iter().any(|t| t.contains('='))) {
                return Mapped::Skip(format!("{}: too few fields ({}).", e.name, short(&e.line.text)));
            }
            let (ty, key) = match e.letter {
                'R' => ("res", "r"),
                'C' => ("cap", "c"),
                _ => ("ind", "l"),
            };
            let rest = &toks[2.min(toks.len())..];
            let ip = inst_params(d, rest);
            let raw_val = rest.iter().find(|t| !t.contains('=')).cloned().or_else(|| rest.iter().filter_map(|t| kv(t)).find(|(k, _)| k == key || k == "value").map(|(_, v)| v));
            let behavioural = raw_val.as_deref().is_some_and(|v| v.to_ascii_lowercase().contains("v(") || v.to_ascii_lowercase().contains("i(") || v.to_ascii_lowercase().contains("time"));
            if behavioural {
                return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} with a value that depends on voltages, currents or time", e.name))));
            }
            let mut v = raw_val.as_deref().and_then(|t| d.value(t));
            // a model name as the value (semiconductor resistor / capacitor): the model's own value if it has one
            let mut model_note = String::new();
            if v.is_none() {
                if let Some(m) = raw_val.as_deref().and_then(|t| d.model(t)) {
                    let mv = m.params.get(key).or_else(|| m.params.get("r")).and_then(|x| d.value(x));
                    model_note = format!("value from model {}", m.name);
                    v = mv.or_else(|| rest.iter().skip(1).find(|t| !t.contains('=')).and_then(|t| d.value(t)));
                }
            }
            let Some(mut v) = v else {
                return Mapped::Skip(format!("{}: the value '{}' could not be read.", e.name, raw_val.unwrap_or_default()));
            };
            let m = ip.get("m").copied().unwrap_or(1.0);
            if m != 1.0 && m > 0.0 {
                v = if e.letter == 'C' { v * m } else { v / m };
            }
            let mut part = base(id, e, ty, &["a", "b"], vec![n(0), n(1)]);
            part.p.insert(key.into(), json!(v));
            for k in ["tc1", "tc2", "temp", "tnom"] {
                if let Some(x) = ip.get(k) {
                    part.p.insert(k.into(), json!(x));
                }
            }
            if let Some(tc) = rest.iter().filter_map(|t| kv(t)).find(|(k, _)| k == "tc") {
                let xs: Vec<f64> = tc.1.split(|c: char| c == ',' || c.is_whitespace()).filter_map(|x| d.value(x)).collect();
                if let Some(a) = xs.first() {
                    part.p.insert("tc1".into(), json!(a));
                }
                if let Some(b) = xs.get(1) {
                    part.p.insert("tc2".into(), json!(b));
                }
            }
            if let Some(x) = ip.get("ic") {
                if e.letter != 'R' {
                    part.p.insert("ic".into(), json!(x));
                }
            }
            part.rule = if model_note.is_empty() { format!("SPICE {}", e.letter) } else { model_note };
            part.value = raw_val.unwrap_or_default();
            Mapped::Part(Box::new(part))
        }
        'V' | 'I' => {
            if !need(2) {
                return Mapped::Skip(format!("{}: too few fields.", e.name));
            }
            let current = e.letter == 'I';
            let s = parse_source(d, &toks[2..]);
            // SPICE's current source drives from n+ through itself to n-, so the current leaves n-; ours leaves its +
            let mut part = base(id, e, "vdc", &["+", "−"], if current { vec![n(1), n(0)] } else { vec![n(0), n(1)] });
            part.value = toks[2..].join(" ");
            let (ty, approx) = source_part(&s, current, &mut part.p);
            part.ty = ty.to_string();
            if let Some(m) = s.ac_mag {
                part.p.insert("ac_mag".into(), json!(m));
                if let Some(ph) = s.ac_phase {
                    part.p.insert("ac_phase".into(), json!(ph));
                }
            }
            if let Some(a) = approx {
                part.confidence = 0.7;
                part.rule = format!("approximated: {a}");
            } else {
                part.rule = format!("SPICE {} source", if current { "current" } else { "voltage" });
            }
            for w in &s.unread {
                part.warnings.push(format!("'{w}' in the source line was not understood and is left out"));
            }
            Mapped::Part(Box::new(part))
        }
        'D' => {
            if !need(3) {
                return Mapped::Skip(format!("{}: a diode needs two nodes and a model.", e.name));
            }
            let model = d.model(&toks[2]);
            let led = toks[2].to_ascii_uppercase().contains("LED") || model.is_some_and(|m| m.text.to_ascii_uppercase().contains("LED"));
            let mut part = base(id, e, if led { "led" } else { "diode" }, &["anode", "cathode"], vec![n(0), n(1)]);
            part.value = toks[2].clone();
            if let Some(m) = model {
                attach_model(d, &mut part, m);
                let bv = m.params.get("bv").and_then(|x| d.value(x));
                if !led && bv.is_some_and(|b| b < 100.0) {
                    part.variant = Some("zener".into());
                }
                part.rule = format!("SPICE D with model {}", m.name);
            } else {
                part.p.insert("model".into(), json!(toks[2]));
                part.confidence = 0.7;
                part.rule = format!("approximated: model {} is not in the netlist, the diode runs on default values until a model is assigned", toks[2]);
            }
            area(d, &toks[3..], &mut part);
            Mapped::Part(Box::new(part))
        }
        'Q' => {
            // nodes until the model name (3 or 4 nodes; a 4th is the substrate)
            let mi = (3..toks.len()).find(|&k| d.model(&toks[k]).is_some()).unwrap_or(if toks.len() >= 5 && !toks[4].contains('=') && d.value(&toks[4]).is_none() { 4 } else { 3 });
            if toks.len() <= mi {
                return Mapped::Skip(format!("{}: a transistor needs three nodes and a model.", e.name));
            }
            let model = d.model(&toks[mi]);
            let pnp = model.map(|m| m.kind == "PNP").unwrap_or(toks[mi].to_ascii_uppercase().contains("PNP"));
            let mut part = base(id, e, if pnp { "pnp" } else { "npn" }, &["c", "b", "e"], vec![n(0), n(1), n(2)]);
            part.value = toks[mi].clone();
            if let Some(m) = model {
                attach_model(d, &mut part, m);
                part.rule = format!("SPICE Q with model {}", m.name);
            } else {
                part.p.insert("model".into(), json!(toks[mi]));
                part.confidence = 0.7;
                part.rule = format!("approximated: model {} is not in the netlist, the transistor runs on default values until a model is assigned", toks[mi]);
            }
            // SPICE's saturation current is 1e-16 A when the card does not set IS (the live engine's own default is 1e-14)
            part.p.entry("is").or_insert(json!(1e-16));
            if mi == 4 && n(3) != "0" {
                part.warnings.push(format!("the substrate node {} is not drawn (it was tied to {} in the netlist)", toks[3], toks[3]));
            }
            area(d, &toks[mi + 1..], &mut part);
            Mapped::Part(Box::new(part))
        }
        'M' => {
            let mi = (3..toks.len()).find(|&k| d.model(&toks[k]).is_some()).unwrap_or(if toks.len() > 4 { 4 } else { 3 });
            if toks.len() <= mi {
                return Mapped::Skip(format!("{}: a MOSFET needs its nodes and a model.", e.name));
            }
            let model = d.model(&toks[mi]);
            let kind = model.map(|m| m.kind.clone()).unwrap_or_default();
            let pch = kind == "PMOS" || (kind == "VDMOS" && model.is_some_and(|m| m.params.contains_key("pchan"))) || (model.is_none() && toks[mi].to_ascii_uppercase().contains("PMOS"));
            let four = mi == 4 && n(3) != n(2);
            let mut part = base(id, e, if pch { "pmos" } else { "nmos" }, if four { &["d", "g", "s", "b"] } else { &["d", "g", "s"] }, if four { vec![n(0), n(1), n(2), n(3)] } else { vec![n(0), n(1), n(2)] });
            if four {
                part.variant = Some("4pin".into());
            } else if kind == "VDMOS" {
                part.variant = Some("power".into());
                part.p.insert("vdmos".into(), json!(1));
            }
            part.value = toks[mi].clone();
            let ip = inst_params(d, &toks[mi + 1..]);
            for (k, v) in &ip {
                if matches!(k.as_str(), "l" | "w" | "m" | "ad" | "as" | "pd" | "ps" | "nrd" | "nrs") {
                    part.p.insert(k.clone(), json!(v));
                }
            }
            if let Some(m) = model {
                attach_model(d, &mut part, m);
                let level = m.params.get("level").and_then(|x| d.value(x)).unwrap_or(1.0);
                if level > 3.0 && kind != "VDMOS" {
                    part.confidence = 0.7;
                    part.rule = format!("approximated: model {} is level {level} (BSIM class). The live view runs it as level 1, Simulate uses the card as written", m.name);
                } else {
                    part.rule = format!("SPICE M with model {}", m.name);
                }
            } else {
                part.p.insert("model".into(), json!(toks[mi]));
                part.confidence = 0.7;
                part.rule = format!("approximated: model {} is not in the netlist, the MOSFET runs on default values", toks[mi]);
            }
            Mapped::Part(Box::new(part))
        }
        'J' => {
            if !need(4) {
                return Mapped::Skip(format!("{}: a JFET needs three nodes and a model.", e.name));
            }
            let model = d.model(&toks[3]);
            let p = model.map(|m| m.kind == "PJF").unwrap_or(false);
            let mut part = base(id, e, if p { "pjf" } else { "njf" }, &["d", "g", "s"], vec![n(0), n(1), n(2)]);
            part.value = toks[3].clone();
            if let Some(m) = model {
                attach_model(d, &mut part, m);
                part.rule = format!("SPICE J with model {}", m.name);
            } else {
                part.p.insert("model".into(), json!(toks[3]));
                part.confidence = 0.7;
                part.rule = format!("approximated: model {} is not in the netlist", toks[3]);
            }
            area(d, &toks[4..], &mut part);
            Mapped::Part(Box::new(part))
        }
        'E' | 'G' => {
            let low: Vec<String> = toks.iter().map(|t| t.to_ascii_lowercase()).collect();
            if low.iter().any(|t| t.starts_with("value") || t.starts_with("table") || t.starts_with("laplace") || t.starts_with("freq") || t.starts_with("vol=") || t.starts_with("cur=")) || (need(3) && (low[2].starts_with("value") || low[2].starts_with("table"))) {
                return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} is a behavioural {} source", e.name, e.letter))));
            }
            if let Some(k) = low.iter().position(|t| t.starts_with("poly(")) {
                let nc: usize = low[k][5..].trim_end_matches(')').trim().parse().unwrap_or(1);
                if !(1..=4).contains(&nc) || toks.len() < k + 1 + 2 * nc {
                    return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} is a POLY source with {nc} controls", e.name))));
                }
                let mut pins: Vec<String> = vec!["+".into(), "−".into()];
                let mut nets = vec![n(0), n(1)];
                for j in 0..nc {
                    if nc == 1 {
                        pins.push("c+".into());
                        pins.push("c−".into());
                    } else {
                        pins.push(format!("c{}+", j + 1));
                        pins.push(format!("c{}−", j + 1));
                    }
                    nets.push(node(d, &toks[k + 1 + 2 * j]));
                    nets.push(node(d, &toks[k + 2 + 2 * j]));
                }
                let coeffs: Vec<f64> = toks[k + 1 + 2 * nc..].iter().filter_map(|t| d.value(t)).collect();
                let pin_refs: Vec<&str> = pins.iter().map(|s| s.as_str()).collect();
                let mut part = base(id, e, if e.letter == 'E' { "vcvs" } else { "vccs" }, &pin_refs, nets);
                if nc > 1 {
                    part.variant = Some(format!("poly{nc}"));
                }
                part.p.insert("poly".into(), json!(coeffs));
                part.rule = format!("SPICE {} POLY({nc})", e.letter);
                return Mapped::Part(Box::new(part));
            }
            if !need(5) {
                return Mapped::Skip(format!("{}: a controlled source needs four nodes and a gain.", e.name));
            }
            let Some(g) = d.value(&toks[4]) else {
                return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} has a gain that could not be read", e.name))));
            };
            let mut part = base(id, e, if e.letter == 'E' { "vcvs" } else { "vccs" }, &["+", "−", "c+", "c−"], vec![n(0), n(1), n(2), n(3)]);
            part.p.insert(if e.letter == 'E' { "gain" } else { "gm" }.into(), json!(g));
            part.value = toks[4].clone();
            part.rule = format!("SPICE {}", e.letter);
            Mapped::Part(Box::new(part))
        }
        'F' | 'H' => {
            if !need(4) {
                return Mapped::Skip(format!("{}: a current-controlled source needs two nodes, a sense source and a gain.", e.name));
            }
            if toks[2].to_ascii_lowercase().starts_with("poly") {
                return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} is a POLY current-controlled source", e.name))));
            }
            let Some(g) = d.value(&toks[3]) else {
                return Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} has a gain that could not be read", e.name))));
            };
            let Some((snets, pure)) = sense.clone() else {
                return Mapped::Skip(format!("{}: the sense source {} is not in the netlist.", e.name, toks[2]));
            };
            let ty = if e.letter == 'F' { "cccs" } else { "ccvs" };
            let mut part = base(id, e, ty, &["+", "−", "s+", "s−"], vec![n(0), n(1), snets[0].clone(), snets[1].clone()]);
            part.p.insert(if e.letter == 'F' { "gain" } else { "rt" }.into(), json!(g));
            part.value = format!("{} {}", toks[2], toks[3]);
            if pure {
                part.rule = format!("SPICE {}: the 0 V source {} is its sense port", e.letter, toks[2]);
                Mapped::Part(Box::new(part))
            } else {
                // the source stays; the sense port goes in series with it on a node of its own
                let src = d.elems.iter().find(|x| x.name.eq_ignore_ascii_case(&toks[2])).unwrap();
                let mid = format!("{}~sense", snets[0]);
                part.nets[2] = snets[0].clone();
                part.nets[3] = mid.clone();
                part.rule = format!("SPICE {}: sense port in series with {} (the + lead of {} moved to it)", e.letter, toks[2], toks[2]);
                part.relink = Some((part_id(&src.name), 0, mid));
                Mapped::Part(Box::new(part))
            }
        }
        'S' => {
            if !need(5) {
                return Mapped::Skip(format!("{}: a switch needs four nodes and a model.", e.name));
            }
            let mut part = base(id, e, "vswitch", &["a", "b", "c+", "c−"], vec![n(0), n(1), n(2), n(3)]);
            part.value = toks[4].clone();
            let m = d.model(&toks[4]);
            let get = |k: &str, def: f64| m.and_then(|m| m.params.get(k)).and_then(|x| d.value(x)).unwrap_or(def);
            let (vt, vh) = (get("vt", 0.0), get("vh", 0.0));
            part.p.insert("ron".into(), json!(get("ron", 1.0)));
            part.p.insert("roff".into(), json!(get("roff", 1e12)));
            // the engine's switch moves smoothly between voff and von; SPICE's switches hard at vt with a hysteresis vh
            let span = if vh.abs() > 1e-6 { vh.abs() } else { 1e-3 };
            part.p.insert("von".into(), json!(vt + span));
            part.p.insert("voff".into(), json!(vt - span));
            part.confidence = 0.7;
            part.rule = format!("approximated: SPICE S (threshold {vt} V, hysteresis {vh} V) as a switch that turns on smoothly between {} V and {} V", vt - span, vt + span);
            Mapped::Part(Box::new(part))
        }
        'T' => {
            if !need(4) {
                return Mapped::Skip(format!("{}: a transmission line needs four nodes.", e.name));
            }
            let ip: BTreeMap<String, f64> = inst_params(d, &toks[4..]);
            let mut part = base(id, e, "tline", &["A+", "A−", "B+", "B−"], vec![n(0), n(1), n(2), n(3)]);
            if let Some(z) = ip.get("z0").or(ip.get("zo")) {
                part.p.insert("z0".into(), json!(z));
            }
            if let Some(t) = ip.get("td") {
                part.p.insert("td".into(), json!(t));
            } else if let (Some(f), Some(nl)) = (ip.get("f"), ip.get("nl").or(Some(&0.25))) {
                part.p.insert("td".into(), json!(nl / f));
            }
            part.rule = "SPICE T (lossless line)".into();
            Mapped::Part(Box::new(part))
        }
        'X' => map_x(d, e, id),
        'B' | 'W' | 'A' | 'O' | 'U' | 'Y' | 'P' | 'Z' | 'N' => {
            let what = match e.letter {
                'B' => "a behavioural source",
                'W' => "a current-controlled switch",
                'A' => "an XSPICE code model",
                'O' | 'U' | 'Y' | 'P' => "a lossy transmission line",
                'Z' => "a MESFET",
                _ => "a device without a BetterSPICE part",
            };
            Mapped::Part(Box::new(wrap(d, &[e], id, &format!("{} is {what}", e.name))))
        }
        'K' => Mapped::Skip(format!("{}: the coupling names no inductor of this netlist.", e.name)),
        _ => Mapped::Skip(format!("{}: '{}' elements are not read.", e.name, e.letter)),
    }
}

fn area(d: &Deck, rest: &[String], part: &mut NPart) {
    if let Some(a) = rest.iter().find(|t| !t.contains('=')).and_then(|t| d.value(t)) {
        if a != 1.0 {
            part.p.insert("area".into(), json!(a));
        }
    }
    if let Some((_, v)) = rest.iter().filter_map(|t| kv(t)).find(|(k, _)| k == "area") {
        if let Some(a) = d.value(&v) {
            part.p.insert("area".into(), json!(a));
        }
    }
}

/// An X instance: a `subckt` part with the definition from the deck (`p.modelText`), or the name only when the
/// definition is not in the netlist (Simulate then looks for it in the model libraries).
fn map_x(d: &Deck, e: &Elem, id: &str) -> Mapped {
    let toks = &e.toks;
    // the subcircuit name: the last word that is not name=value and not "params:"
    let mut name_k = None;
    for (k, t) in toks.iter().enumerate() {
        let low = t.to_ascii_lowercase();
        if low == "params:" || low.starts_with("params:") {
            break;
        }
        if !t.contains('=') {
            name_k = Some(k);
        }
    }
    let Some(nk) = name_k else { return Mapped::Skip(format!("{}: no subcircuit name.", e.name)) };
    let sname = toks[nk].clone();
    let nodes: Vec<String> = toks[..nk].iter().map(|t| node(d, t)).collect();
    let inst: Vec<(String, String)> = toks[nk + 1..].iter().filter_map(|t| kv(t.trim_start_matches("params:").trim_start_matches("PARAMS:"))).collect();
    let def = d.subckts.get(&sname.to_ascii_uppercase());
    let ports: Vec<String> = match def {
        Some(s) if s.ports.len() == nodes.len() => s.ports.clone(),
        _ => (1..=nodes.len()).map(|k| k.to_string()).collect(),
    };
    let names = unique_pin_names(&ports);
    let pin_refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
    let mut part = base(id, e, "subckt", &pin_refs, nodes.clone());
    part.value = sname.clone();
    part.p.insert("title".into(), json!(sname.chars().take(12).collect::<String>()));
    part.p.insert("pinout".into(), json!(pinout(&names)));
    part.p.insert("pinmap".into(), json!((0..names.len()).collect::<Vec<_>>()));
    match def {
        Some(s) => {
            if s.ports.len() != nodes.len() {
                part.warnings.push(format!("{} has {} nodes but .subckt {} has {} ports", e.name, nodes.len(), s.name, s.ports.len()));
            }
            let mut text = closure(d, &sname).unwrap_or_default();
            let mut model = s.name.clone();
            // instance parameters: a copy of the definition with those defaults, so the part runs with its own values
            if !inst.is_empty() {
                let spec = format!("{}_{}", s.name, id.replace(|c: char| !c.is_ascii_alphanumeric(), "_"));
                let mut head = format!(".subckt {spec} {}", s.ports.join(" "));
                let mut ps: Vec<(String, String)> = s.params.clone();
                for (k, v) in &inst {
                    if let Some(x) = ps.iter_mut().find(|(a, _)| a == k) {
                        x.1 = v.clone();
                    } else {
                        ps.push((k.clone(), v.clone()));
                    }
                }
                // values that use deck parameters are written as numbers
                let ps: Vec<String> = ps.iter().map(|(k, v)| format!("{k}={}", d.value(v).map(|x| format!("{x:e}")).unwrap_or(v.clone()))).collect();
                if !ps.is_empty() {
                    head.push_str(" params: ");
                    head.push_str(&ps.join(" "));
                }
                let body: Vec<&str> = s.text.lines().skip(1).collect();
                text.push_str(&format!("{head}\n{}\n", body.join("\n")));
                model = spec;
            }
            // deck parameters a definition uses are set inside it, so the text runs on its own
            let used: Vec<String> = d.params.iter().filter(|(k, _)| text.to_ascii_lowercase().contains(k.as_str())).map(|(k, v)| format!(".param {k}={v:e}")).collect();
            if !used.is_empty() {
                text = format!("{}\n{text}", used.join("\n"));
            }
            part.p.insert("model".into(), json!(model));
            part.p.insert("modelText".into(), json!(text));
            part.rule = format!("SPICE X: subcircuit {} from the netlist", s.name);
        }
        None => {
            part.p.insert("model".into(), json!(sname));
            part.confidence = 0.6;
            part.rule = format!("approximated: subcircuit {sname} is not defined in the netlist. Simulate looks for it in the model libraries");
        }
    }
    Mapped::Part(Box::new(part))
}

/// Pin names of a box, unique and non-empty.
pub fn unique_pin_names(ports: &[String]) -> Vec<String> {
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    ports
        .iter()
        .enumerate()
        .map(|(k, p)| {
            let mut n = p.trim().replace(char::is_whitespace, "_");
            if n.is_empty() {
                n = (k + 1).to_string();
            }
            let c = seen.entry(n.to_ascii_uppercase()).or_insert(0);
            *c += 1;
            if *c > 1 {
                format!("{n}_{c}")
            } else {
                n
            }
        })
        .collect()
}

/// `name:side` list for a box: the first half on the left, the rest on the right.
pub fn pinout(names: &[String]) -> String {
    let half = names.len().div_ceil(2);
    names.iter().enumerate().map(|(k, n)| format!("{}:{}", n.replace(':', "_"), if k < half { 'l' } else { 'r' })).collect::<Vec<_>>().join(" ")
}

/// Wrap elements BetterSPICE has no device for in a generated `.subckt`: Simulate (ngspice) runs them as written.
pub fn wrap(d: &Deck, es: &[&Elem], id: &str, why: &str) -> NPart {
    // nodes in order of first use; ground stays global (0 inside a subcircuit is the global ground)
    let mut ports: Vec<String> = Vec::new();
    let mut lines: Vec<String> = Vec::new();
    let mut models: BTreeSet<String> = BTreeSet::new();
    let mut cur_outside: Vec<String> = Vec::new();
    for e in es {
        let toks = &e.toks;
        let nn = node_count(d, e);
        for t in toks.iter().take(nn) {
            let k = node(d, t);
            if k != "0" && !ports.contains(&k) {
                ports.push(k);
            }
        }
        // nodes an expression reads, V(a) V(a,b) VDB(a): they sit outside the block, so they are ports too
        let (rn, rcur) = expression_refs(&e.line.text);
        for t in rn {
            let k = node(d, &t);
            if k != "0" && !ports.contains(&k) {
                ports.push(k);
            }
        }
        for src in rcur {
            if !es.iter().any(|x| x.name.eq_ignore_ascii_case(&src)) {
                cur_outside.push(src);
            }
        }
        let mut l = e.line.text.clone();
        // ground aliases inside: written as 0
        for t in toks.iter().take(nn) {
            if node(d, t) == "0" && t != "0" {
                l = l.replacen(&format!(" {t} "), " 0 ", 1);
            }
        }
        lines.push(l);
        for t in toks.iter().skip(nn) {
            let u = t.to_ascii_uppercase();
            if d.models.contains_key(&u) || d.subckts.contains_key(&u) {
                models.insert(u);
            }
        }
    }
    let sub = format!("BSW_{}", id.replace(|c: char| !c.is_ascii_alphanumeric(), "_"));
    let mut text = String::new();
    let used: Vec<String> = d.params.iter().filter(|(k, _)| lines.iter().any(|l| l.to_ascii_lowercase().contains(k.as_str()))).map(|(k, v)| format!(".param {k}={v:e}")).collect();
    for u in &used {
        text.push_str(u);
        text.push('\n');
    }
    text.push_str(&format!(".subckt {sub} {}\n", ports.iter().map(|p| sanitize_node(p)).collect::<Vec<_>>().join(" ")));
    for l in &lines {
        // node names are written as in the netlist; sanitize only changes names ngspice would not read as ports
        text.push_str(l);
        text.push('\n');
    }
    text.push_str(&format!(".ends {sub}\n"));
    for m in &models {
        if let Some(t) = closure(d, m) {
            text.push_str(&t);
        }
    }
    let names = unique_pin_names(&ports);
    let pin_refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
    let e0 = es[0];
    let mut part = base(id, e0, "subckt", &pin_refs, ports.clone());
    part.value = es.iter().map(|e| short(&e.line.text)).collect::<Vec<_>>().join("; ");
    part.p.insert("title".into(), json!(id.chars().take(12).collect::<String>()));
    part.p.insert("pinout".into(), json!(pinout(&names)));
    part.p.insert("pinmap".into(), json!((0..names.len()).collect::<Vec<_>>()));
    part.p.insert("model".into(), json!(sub));
    part.p.insert("modelText".into(), json!(text));
    part.confidence = 0.7;
    part.rule = format!("approximated: {why}. It is drawn as a block that Simulate runs as written. The live view does not run it");
    if !cur_outside.is_empty() {
        part.confidence = 0.5;
        part.rule.push_str(&format!(". It reads the current of {}, a source outside the block, which ngspice cannot see inside a subcircuit", cur_outside.join(", ")));
    }
    part
}

/// The nodes an element line reads in `V(a)`, `V(a,b)`, `VM(a)`, `VDB(a)` ... and the sources in `I(Vname)`.
fn expression_refs(line: &str) -> (Vec<String>, Vec<String>) {
    let (mut nodes, mut curs) = (Vec::new(), Vec::new());
    let ch: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < ch.len() {
        if ch[i].is_ascii_alphabetic() && (i == 0 || !(ch[i - 1].is_ascii_alphanumeric() || ch[i - 1] == '_' || ch[i - 1] == '.')) {
            let st = i;
            while i < ch.len() && (ch[i].is_ascii_alphanumeric() || ch[i] == '_') {
                i += 1;
            }
            let word: String = ch[st..i].iter().collect::<String>().to_ascii_lowercase();
            if i < ch.len() && ch[i] == '(' && matches!(word.as_str(), "v" | "vm" | "vp" | "vr" | "vi" | "vdb" | "vph" | "i" | "im" | "ip" | "ir" | "ii" | "idb") {
                if let Some(close) = ch[i..].iter().position(|&c| c == ')') {
                    let inner: String = ch[i + 1..i + close].iter().collect();
                    for a in inner.split(',').map(str::trim).filter(|a| !a.is_empty() && !a.contains(['(', '+', '*', '/', ' '])) {
                        if word.starts_with('v') {
                            nodes.push(a.to_string());
                        } else {
                            curs.push(a.to_string());
                        }
                    }
                    i += close;
                }
            }
        } else {
            i += 1;
        }
    }
    (nodes, curs)
}

fn sanitize_node(n: &str) -> String {
    n.to_string()
}

/// How many of an element's tokens are nodes.
fn node_count(d: &Deck, e: &Elem) -> usize {
    let t = &e.toks;
    match e.letter {
        'R' | 'C' | 'L' | 'V' | 'I' | 'D' | 'B' | 'F' | 'H' | 'W' => 2,
        'J' | 'Z' => 3,
        'Q' => (3..t.len()).find(|&k| d.model(&t[k]).is_some()).unwrap_or(3),
        'M' => (3..t.len()).find(|&k| d.model(&t[k]).is_some()).unwrap_or(4),
        'E' | 'G' => {
            if t.iter().any(|x| x.to_ascii_lowercase().starts_with("value") || x.to_ascii_lowercase().starts_with("table")) {
                2
            } else if let Some(k) = t.iter().position(|x| x.to_ascii_lowercase().starts_with("poly(")) {
                let nc: usize = t[k][5..].trim_end_matches(')').trim().parse().unwrap_or(1);
                2 + 2 * nc
            } else {
                4
            }
        }
        'S' | 'T' | 'O' => 4,
        'K' => 0,
        'X' | 'A' | 'U' | 'Y' | 'P' | 'N' => {
            // all plain tokens but the last name
            let k = t.iter().rposition(|x| !x.contains('=') && !x.starts_with('[') && !x.starts_with('%')).unwrap_or(0);
            if e.letter == 'A' {
                // XSPICE: every token except the model (last plain word); vectors in [ ] are nodes too
                t.len().saturating_sub(1)
            } else {
                k
            }
        }
        _ => 2,
    }
}

// ------------------------------------------------------------------------------------------------ sources

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SrcKind {
    Dc,
    Sin,
    Pulse,
    Pwl,
    Exp,
    Sffm,
    Am,
}

#[derive(Clone, Debug)]
pub struct Source {
    pub kind: SrcKind,
    pub dc: f64,
    pub args: Vec<f64>,
    pub ac_mag: Option<f64>,
    pub ac_phase: Option<f64>,
    /// PWL `r=` / `td=`
    pub pwl_r: Option<f64>,
    pub pwl_td: Option<f64>,
    pub unread: Vec<String>,
}

/// The value part of a V / I line: `dc 5 ac 1 0 sin(0 1 1k)`, `5`, `pulse(0 5 0 1n 1n 5u 10u)`, `pwl(0 0 1m 5) r=0`.
pub fn parse_source(d: &Deck, toks: &[String]) -> Source {
    let mut s = Source { kind: SrcKind::Dc, dc: 0.0, args: vec![], ac_mag: None, ac_phase: None, pwl_r: None, pwl_td: None, unread: vec![] };
    let mut k = 0;
    let fun_args = |t: &str| -> Vec<f64> {
        let inner = t.split_once('(').map(|x| x.1).unwrap_or("");
        let inner = inner.strip_suffix(')').unwrap_or(inner);
        tokens(inner).iter().filter_map(|x| d.value(x)).collect()
    };
    while k < toks.len() {
        let t = &toks[k];
        let low = t.to_ascii_lowercase();
        if low == "dc" {
            if let Some(v) = toks.get(k + 1).and_then(|x| d.value(x)) {
                s.dc = v;
                k += 2;
                continue;
            }
            k += 1;
            continue;
        }
        if low == "ac" {
            let m = toks.get(k + 1).and_then(|x| d.value(x));
            if let Some(m) = m {
                s.ac_mag = Some(m);
                let ph = toks.get(k + 2).and_then(|x| d.value(x));
                if let Some(ph) = ph {
                    s.ac_phase = Some(ph);
                    k += 3;
                } else {
                    k += 2;
                }
            } else {
                s.ac_mag = Some(1.0);
                k += 1;
            }
            continue;
        }
        if low.starts_with("distof1") || low.starts_with("distof2") {
            // distortion analysis inputs: skipped with their numbers
            k += 1;
            while k < toks.len() && d.value(&toks[k]).is_some() {
                k += 1;
            }
            continue;
        }
        let f = |name: &str| low.starts_with(&format!("{name}(")) || low == name;
        let take_args = |k: &mut usize| -> Vec<f64> {
            if toks[*k].contains('(') {
                let a = fun_args(&toks[*k]);
                *k += 1;
                a
            } else {
                // "sin 0 1 1k" without parentheses: the numbers that follow
                *k += 1;
                let mut a = vec![];
                while *k < toks.len() && d.value(&toks[*k]).is_some() {
                    a.push(d.value(&toks[*k]).unwrap());
                    *k += 1;
                }
                a
            }
        };
        if f("sin") {
            s.kind = SrcKind::Sin;
            s.args = take_args(&mut k);
            continue;
        }
        if f("pulse") {
            s.kind = SrcKind::Pulse;
            s.args = take_args(&mut k);
            continue;
        }
        if f("pwl") {
            s.kind = SrcKind::Pwl;
            // `pwl(0 0 1m 5 r=0 td=1u)`: the keywords may sit inside the parentheses
            if let Some((_, inner)) = toks[k].split_once('(') {
                for x in tokens(inner.strip_suffix(')').unwrap_or(inner)) {
                    match kv(&x) {
                        Some((key, v)) if key == "r" => s.pwl_r = d.value(&v),
                        Some((key, v)) if key == "td" => s.pwl_td = d.value(&v),
                        _ => {}
                    }
                }
            }
            s.args = take_args(&mut k);
            continue;
        }
        if f("exp") {
            s.kind = SrcKind::Exp;
            s.args = take_args(&mut k);
            continue;
        }
        if f("sffm") {
            s.kind = SrcKind::Sffm;
            s.args = take_args(&mut k);
            continue;
        }
        if f("am") {
            s.kind = SrcKind::Am;
            s.args = take_args(&mut k);
            continue;
        }
        if let Some((key, v)) = kv(t) {
            match key.as_str() {
                "r" if s.kind == SrcKind::Pwl => s.pwl_r = d.value(&v),
                "td" if s.kind == SrcKind::Pwl => s.pwl_td = d.value(&v),
                "dc" => s.dc = d.value(&v).unwrap_or(0.0),
                _ => s.unread.push(t.clone()),
            }
            k += 1;
            continue;
        }
        if let Some(v) = d.value(t) {
            if k == 0 || s.kind == SrcKind::Dc {
                s.dc = v;
                k += 1;
                continue;
            }
        }
        s.unread.push(t.clone());
        k += 1;
    }
    s
}

/// Our source type and parameters. Returns the type and, when it is an approximation, what was approximated.
fn source_part(s: &Source, current: bool, p: &mut Map<String, Value>) -> (&'static str, Option<String>) {
    let a = |k: usize, def: f64| s.args.get(k).copied().unwrap_or(def);
    match s.kind {
        SrcKind::Dc => {
            p.insert(if current { "i" } else { "v" }.into(), json!(s.dc));
            (if current { "idc" } else { "vdc" }, None)
        }
        SrcKind::Sin => {
            p.insert("offset".into(), json!(a(0, 0.0)));
            p.insert("amp".into(), json!(a(1, 0.0)));
            p.insert("freq".into(), json!(a(2, 0.0)));
            if a(3, 0.0) != 0.0 {
                p.insert("delay".into(), json!(a(3, 0.0)));
            }
            if a(4, 0.0) != 0.0 {
                p.insert("theta".into(), json!(a(4, 0.0)));
            }
            if a(5, 0.0) != 0.0 {
                p.insert("phase".into(), json!(a(5, 0.0)));
            }
            let note = (s.dc != 0.0 && a(0, 0.0) != s.dc).then(|| format!("the DC value {} of the source is not used in the transient (SIN sets the offset {})", s.dc, a(0, 0.0)));
            (if current { "isin" } else { "vsin" }, note)
        }
        SrcKind::Pulse => {
            let keys = ["v1", "v2", "delay", "rise", "fall", "width", "period"];
            for (k, key) in keys.iter().enumerate() {
                if let Some(v) = s.args.get(k) {
                    p.insert((*key).into(), json!(v));
                }
            }
            // SPICE: rise / fall 0 means the time step; the engine wants a time > 0
            for key in ["rise", "fall"] {
                if p.get(key).and_then(|v| v.as_f64()).is_some_and(|v| v <= 0.0) {
                    p.insert(key.into(), json!(1e-9));
                }
            }
            if current {
                // there is no pulse current source: a function generator square of the same levels
                let (v1, v2) = (a(0, 0.0), a(1, 0.0));
                let per = a(6, 1e-3).max(1e-12);
                let mut q = Map::new();
                q.insert("wave".into(), json!("square"));
                q.insert("freq".into(), json!(1.0 / per));
                q.insert("ipp".into(), json!((v2 - v1).abs()));
                q.insert("levels".into(), json!("custom"));
                q.insert("offset".into(), json!((v1 + v2) / 2.0));
                q.insert("duty".into(), json!((a(5, per / 2.0) + (a(3, 0.0) + a(4, 0.0)) / 2.0) / per));
                q.insert("delay".into(), json!(a(2, 0.0)));
                *p = q;
                return ("ifunc", Some("a pulse current source as a square-wave current generator with the same levels, period and duty".into()));
            }
            ("vpulse", None)
        }
        SrcKind::Pwl => {
            let pts: Vec<Value> = s.args.chunks(2).filter(|c| c.len() == 2).map(|c| json!([c[0], c[1]])).collect();
            p.insert("points".into(), Value::Array(pts));
            if let Some(r) = s.pwl_r {
                p.insert("r".into(), json!(r));
            }
            if let Some(td) = s.pwl_td {
                p.insert("td".into(), json!(td));
            }
            if current {
                p.clear();
                p.insert("i".into(), json!(s.args.get(1).copied().unwrap_or(0.0)));
                return ("idc", Some("a PWL current source as a DC current at its first value".into()));
            }
            ("vpwl", None)
        }
        SrcKind::Exp => {
            p.insert("wave".into(), json!("exp"));
            for (k, key) in ["v1", "v2", "td1", "tau1", "td2", "tau2"].iter().enumerate() {
                if let Some(v) = s.args.get(k) {
                    p.insert((*key).into(), json!(v));
                }
            }
            (if current { "isin" } else { "vsin" }, None)
        }
        SrcKind::Sffm => {
            p.insert("wave".into(), json!("sffm"));
            for (k, key) in ["offset", "amp", "freq", "mdi", "fs"].iter().enumerate() {
                if let Some(v) = s.args.get(k) {
                    p.insert((*key).into(), json!(v));
                }
            }
            (if current { "isin" } else { "vsin" }, None)
        }
        SrcKind::Am => {
            p.insert("wave".into(), json!("am"));
            for (k, key) in ["amp", "oc", "fm", "freq", "delay"].iter().enumerate() {
                if let Some(v) = s.args.get(k) {
                    p.insert((*key).into(), json!(v));
                }
            }
            (if current { "isin" } else { "vsin" }, None)
        }
    }
}


// ------------------------------------------------------------------------------------------------ analyses

/// `.tran`, `.ac`, `.dc`, `.op` into the circuit's sim block (the Analysis panel opens with them).
fn sim_from(line: &str, c: &mut Circuit, d: &Deck) {
    let t = tokens(line);
    let kw = t.first().map(|s| s.to_ascii_lowercase()).unwrap_or_default();
    let sim = c.sim.get_or_insert_with(|| json!({}));
    let first = sim.get("analysis").is_none();
    match kw.as_str() {
        ".tran" => {
            let nums: Vec<f64> = t[1..].iter().filter(|x| !x.contains('=')).filter_map(|x| d.value(x)).collect();
            let uic = t.iter().any(|x| x.eq_ignore_ascii_case("uic"));
            let mut s = json!({});
            match nums.len() {
                0 => return,
                1 => s["stop"] = json!(nums[0]),
                _ => {
                    s["stop"] = json!(nums[1]);
                    if let Some(st) = nums.get(2).filter(|x| **x > 0.0) {
                        s["start"] = json!(st);
                    }
                    if let Some(m) = nums.get(3).filter(|x| **x > 0.0) {
                        s["maxStep"] = json!(m);
                    }
                }
            }
            if uic {
                s["uic"] = json!(true);
            }
            sim["simulate"] = s;
            if first {
                sim["analysis"] = json!("tran");
            }
        }
        ".ac" if t.len() >= 5 => {
            let (Some(np), Some(f1), Some(f2)) = (d.value(&t[2]), d.value(&t[3]), d.value(&t[4])) else { return };
            let ppd = match t[1].to_ascii_lowercase().as_str() {
                "dec" => np,
                "oct" => np * std::f64::consts::LOG2_10,
                _ => (np / (f2 / f1.max(1e-30)).log10().max(1e-9)).max(1.0),
            };
            let src = d.elems.iter().find(|e| matches!(e.letter, 'V' | 'I') && e.toks.iter().any(|x| x.eq_ignore_ascii_case("ac"))).map(|e| part_id(&e.name));
            let mut s = json!({ "fStart": f1, "fStop": f2, "ppd": ppd.round().max(1.0) as u32 });
            if let Some(src) = src {
                s["source"] = json!(src);
            }
            sim["ac"] = s;
            if first {
                sim["analysis"] = json!("ac");
            }
        }
        ".dc" if t.len() >= 5 => {
            let (Some(a), Some(b), Some(st)) = (d.value(&t[2]), d.value(&t[3]), d.value(&t[4])) else { return };
            sim["dc"] = json!({ "source": part_id(&t[1]), "start": a, "stop": b, "step": st });
            if first {
                sim["analysis"] = json!("dc");
            }
            if t.len() > 5 {
                c.notes.push(Diag::warning(codes::W_VALUE, format!("'{}': only the first swept source is carried over.", short(line)), "Use a Step analysis for the second source."));
            }
        }
        ".op" => {
            sim["op"] = json!({});
            if first {
                sim["analysis"] = json!("op");
            }
        }
        _ => {}
    }
}

/// Import a SPICE netlist file.
pub fn read(name: &str, bytes: &[u8], files: &dyn Files) -> Result<Circuit, Vec<Diag>> {
    let text = crate::ltspice::decode(bytes);
    if text.trim().is_empty() {
        return Err(vec![Diag::error(codes::E_IMPORT_FORMAT, format!("{name} is empty."), "Pick the netlist file.")]);
    }
    // a binary file with the right extension is not a netlist (random bytes would otherwise import as stray parts)
    let ctl = text.chars().filter(|c| (*c < ' ' && !matches!(*c, '\t' | '\r' | '\n' | '\u{c}')) || *c == '\u{fffd}').count();
    if ctl > 0 && ctl * 50 >= text.chars().count() {
        return Err(vec![Diag::error(codes::E_IMPORT_FORMAT, format!("{name} is not a text file (it holds binary data), so it is not a SPICE netlist."), "Pick the netlist as plain text (.cir, .net, .sp), or export it again from the tool that made it.")]);
    }
    let d = parse(name, &text, files, true);
    if d.elems.is_empty() {
        return Err(vec![Diag::error(codes::E_IMPORT_FORMAT, format!("{name} has no SPICE elements (R, C, L, V, I, D, Q, M, X ...)."), "Pick a SPICE netlist (.cir, .net, .sp) with the circuit in it. A file of models or a library alone has no circuit to import.")]);
    }
    Ok(to_circuit(&d, name, "spice"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MemFiles;

    #[test]
    fn numbers_follow_spice() {
        assert_eq!(num("1k"), Some(1e3));
        assert_eq!(num("4.7u"), Some(4.7e-6));
        assert_eq!(num("1meg"), Some(1e6));
        assert_eq!(num("1M"), Some(1e-3));
        assert_eq!(num("10mil"), Some(10.0 * 25.4e-6));
        assert_eq!(num("2.2e-9"), Some(2.2e-9));
        assert_eq!(num("5V"), Some(5.0));
        assert_eq!(num("1.516e-005A"), Some(1.516e-5));
        assert_eq!(num("10Gohm"), Some(1e10));
        assert_eq!(num("-.5"), Some(-0.5));
        assert_eq!(num("abc"), None);
        assert_eq!(num("1.2.3"), None);
    }

    #[test]
    fn expressions() {
        let mut p = BTreeMap::new();
        p.insert("rval".to_string(), 1000.0);
        assert_eq!(eval("{rval*2}", &p), Some(2000.0));
        assert_eq!(eval("'1/(2*pi*1k*1u)'", &p).map(|v| (v * 1000.0).round()), Some(159155.0));
        assert_eq!(eval("{2**3+sqrt(16)}", &p), Some(12.0));
        assert_eq!(eval("{-rval/4}", &p), Some(-250.0));
        assert_eq!(eval("{max(1,2)}", &p), Some(2.0));
        assert_eq!(eval("{nope}", &p), None);
    }

    #[test]
    fn tokens_keep_groups() {
        assert_eq!(tokens("V1 in 0 sin (0 1 1k)"), vec!["V1", "in", "0", "sin(0 1 1k)"]);
        assert_eq!(tokens("R1 a b {r * 2} tc = 1m"), vec!["R1", "a", "b", "{r * 2}", "tc=1m"]);
        assert_eq!(tokens("X1 a b sub params: k = 2"), vec!["X1", "a", "b", "sub", "params:", "k=2"]);
    }

    fn deck(t: &str) -> Circuit {
        let d = parse("t.cir", t, &MemFiles::default(), true);
        to_circuit(&d, "t.cir", "spice")
    }

    #[test]
    fn maps_the_basic_elements() {
        let c = deck("rc test\nV1 in 0 PULSE(0 5 0 1n 1n 5u 10u)\nR1 in out 1k\nC1 out 0 100n IC=1\n.tran 1u 1m\n.end\n");
        assert_eq!(c.parts.len(), 3);
        let v = &c.parts[0];
        assert_eq!(v.ty, "vpulse");
        assert_eq!(v.p["v2"], json!(5.0));
        assert_eq!(c.parts[1].p["r"], json!(1000.0));
        assert_eq!(c.parts[2].p["c"], json!(100e-9));
        assert_eq!(c.parts[2].p["ic"], json!(1.0));
        assert_eq!(c.parts[2].nets, vec!["out", "0"]);
        assert_eq!(c.sim.as_ref().unwrap()["simulate"]["stop"], json!(1e-3));
    }

    #[test]
    fn models_params_and_subcircuits() {
        let c = deck(
            "amp\n.param rb=100k gain={2*5}\nVcc vcc 0 12\nQ1 c b e Q2N3904\nRB vcc b {rb}\nE1 o 0 b 0 {gain}\nX1 c o filt params: rr=2k\n.model Q2N3904 NPN(IS=6.734f BF=416.4)\n.subckt filt a b params: rr=1k\nR1 a b {rr}\n.ends\n.end\n",
        );
        let q = c.parts.iter().find(|p| p.id == "Q1").unwrap();
        assert_eq!(q.ty, "npn");
        assert_eq!(q.p["model"], json!("Q2N3904"));
        assert_eq!(q.p["bf"], json!(416.4));
        assert!(q.p["modelText"].as_str().unwrap().starts_with(".model Q2N3904"));
        assert_eq!(c.parts.iter().find(|p| p.id == "RB").unwrap().p["r"], json!(100e3));
        assert_eq!(c.parts.iter().find(|p| p.id == "E1").unwrap().p["gain"], json!(10.0));
        let x = c.parts.iter().find(|p| p.id == "X1").unwrap();
        assert_eq!(x.ty, "subckt");
        assert_eq!(x.pins, vec!["a", "b"]);
        let mt = x.p["modelText"].as_str().unwrap();
        assert!(mt.contains(".subckt filt_X1 a b params: rr=2e3"), "{mt}");
        assert_eq!(x.p["model"], json!("filt_X1"));
    }

    #[test]
    fn transformer_from_two_coupled_inductors() {
        let c = deck("x\nV1 a 0 sin(0 10 50)\nL1 a 0 10m\nL2 s 0 40m\nK1 L1 L2 0.99\nR1 s 0 100\n");
        let t = c.parts.iter().find(|p| p.ty == "xfmr").unwrap();
        assert_eq!(t.nets, vec!["a", "0", "s", "0"]);
        assert!((t.p["ratio"].as_f64().unwrap() - 2.0).abs() < 1e-12);
        assert!(!c.parts.iter().any(|p| p.ty == "ind"));
    }

    #[test]
    fn ammeter_source_becomes_the_sense_port() {
        let c = deck("x\nV1 a 0 5\nVs a b 0\nR1 b 0 1k\nF1 0 c Vs 10\nR2 c 0 100\n");
        assert!(!c.parts.iter().any(|p| p.id == "Vs"));
        let f = c.parts.iter().find(|p| p.id == "F1").unwrap();
        assert_eq!(f.ty, "cccs");
        assert_eq!(f.nets, vec!["0", "c", "a", "b"]);
    }

    #[test]
    fn behavioural_sources_are_wrapped() {
        let c = deck("x\nV1 a 0 1\nB1 b 0 V=V(a)*2\nR1 b 0 1k\n");
        let b = c.parts.iter().find(|p| p.id == "B1").unwrap();
        assert_eq!(b.ty, "subckt");
        assert!(b.confidence < 0.75);
        assert!(b.p["modelText"].as_str().unwrap().contains("B1 b 0 V=V(a)*2"));
    }

    // ---- HU1 (0.9.0 hunt): each of these failed before its fix, against ngspice running the same netlist ----

    /// ngspice reads digits after a scale letter as decimals: 4k7 is 4.7 k (the importer read 4 k).
    #[test]
    fn digits_after_a_scale_letter_are_decimals() {
        for (t, v) in [("4k7", 4.7e3), ("4K7", 4.7e3), ("2R2", 2.2), ("4r7", 4.7), ("1u5", 1.5e-6), ("3m3", 3.3e-3), ("1meg5", 1.5e6), ("1.5k5", 1.55e3), ("10k5", 10.5e3), ("4k7ohm", 4.7e3), ("1e3k5", 1.5e6)] {
            let got = num(t).unwrap_or(f64::NAN);
            assert!((got - v).abs() <= 1e-12 * v.abs(), "{t}: {got} not {v}");
        }
        // unchanged: a unit letter then digits, mil, plain scales
        assert_eq!(num("100R"), Some(100.0));
        assert_eq!(num("1mil"), Some(25.4e-6));
        assert_eq!(num("1uF"), Some(1e-6));
        assert_eq!(num("2R2ohm"), Some(2.0));
    }

    /// ngspice stops at the deck's own `.end`.
    #[test]
    fn nothing_after_end_is_read() {
        let c = deck("x\nV1 a 0 1\nR1 a 0 1k\n.end\nR9 a 0 5\n");
        assert_eq!(c.parts.len(), 2, "{:?}", c.parts.iter().map(|p| &p.id).collect::<Vec<_>>());
        // .ends is not the end
        let c = deck("x\n.subckt S a b\nR1 a b 1k\n.ends\nV1 a 0 1\nX1 a 0 S\nR2 a 0 1k\n.end\n");
        assert_eq!(c.parts.len(), 3);
    }

    /// `//` is a comment (ngspice), as a whole line and after a blank; a path in .include keeps its slashes.
    #[test]
    fn double_slash_comments() {
        let c = deck("x\n// R9 1 0 1\nV1 a 0 1 // volts\nR1 a 0 1k\n");
        assert_eq!(c.parts.len(), 2);
        assert!(c.notes.iter().all(|n| !n.message.contains("not a SPICE element")), "{:?}", c.notes);
        let l = logical_lines(".include //srv/models.lib\nR1 a b 1k // c\n", "t");
        assert_eq!(l[0].text, ".include //srv/models.lib");
        assert_eq!(l[1].text, "R1 a b 1k");
    }

    /// SPICE `I n+ n-`: the current leaves n-. Ours leaves its + pin: the nets are swapped (the import gave -1 V where
    /// ngspice gives +1 V across the load).
    #[test]
    fn current_sources_leave_the_spice_minus_node() {
        let c = deck("x\nI1 0 f DC 1m\nR1 f 0 1k\nI2 a b SIN(0 1m 1k)\nR2 b 0 1k\nR3 a 0 1k\n");
        let i1 = c.parts.iter().find(|p| p.id == "I1").unwrap();
        assert_eq!(i1.nets, vec!["f", "0"]);
        assert_eq!(i1.ty, "idc");
        let i2 = c.parts.iter().find(|p| p.id == "I2").unwrap();
        assert_eq!(i2.nets, vec!["b", "a"]);
        // a voltage source keeps its order
        let c = deck("x\nV1 p q 1\nR1 p q 1k\n");
        assert_eq!(c.parts.iter().find(|p| p.id == "V1").unwrap().nets, vec!["p", "q"]);
    }

    /// `PWL(... r=0 td=10u)`: the keywords inside the parentheses were dropped (ngspice repeats from 0 after the delay).
    #[test]
    fn pwl_keywords_inside_the_parentheses() {
        let c = deck("x\nV1 a 0 PWL(0 0 50u 1 100u 3 r=0 td=10u)\nR1 a 0 1k\n");
        let v = &c.parts[0];
        assert_eq!(v.ty, "vpwl");
        assert_eq!(v.p["r"], json!(0.0));
        assert!((v.p["td"].as_f64().unwrap() - 10e-6).abs() < 1e-15);
        assert_eq!(v.p["points"].as_array().unwrap().len(), 3);
    }

    /// Two F / H elements that read one source: their sense ports sit in a chain with it, not side by side (two ports
    /// between the same nodes were a loop of voltage sources: Simulate refused the circuit, ngspice ran it).
    #[test]
    fn two_current_controlled_sources_on_one_source_chain_their_ports() {
        let c = deck("x\nV1 in 0 2\nR1 in 0 1k\nF1 0 f V1 2\nRF f 0 1k\nH1 h 0 V1 100\nRH h 0 1k\n");
        let f = c.parts.iter().find(|p| p.id == "F1").unwrap();
        let h = c.parts.iter().find(|p| p.id == "H1").unwrap();
        let v = c.parts.iter().find(|p| p.id == "V1").unwrap();
        // in -> F1 port -> mid -> H1 port -> mid2 -> V1 +
        assert_eq!((f.nets[2].as_str(), f.nets[3].as_str()), ("in", "in~sense1"));
        assert_eq!((h.nets[2].as_str(), h.nets[3].as_str()), ("in~sense1", "in~sense2"));
        assert_eq!(v.nets[0], "in~sense2");
        assert_eq!(v.nets[1], "0");
    }

    /// A B source reads V(in) from outside: `in` is a port of its block, or ngspice stops with a singular matrix.
    #[test]
    fn a_wrapped_expression_gets_the_nodes_it_reads_as_ports() {
        let c = deck("x\nV1 in 0 3\nR1 in 0 1k\nB1 b 0 V=V(in)*2+1\nRB b 0 1k\nB2 0 bi I=v(in,b)/1k\nRBI bi 0 1k\n");
        let b1 = c.parts.iter().find(|p| p.id == "B1").unwrap();
        assert_eq!(b1.nets, vec!["b", "in"]);
        assert!(b1.p["modelText"].as_str().unwrap().contains(".subckt BSW_B1 b in"), "{}", b1.p["modelText"]);
        let b2 = c.parts.iter().find(|p| p.id == "B2").unwrap();
        assert!(b2.nets.contains(&"in".to_string()) && b2.nets.contains(&"b".to_string()), "{:?}", b2.nets);
        // a current read from a source outside the block cannot be a port: said in the rule
        let c = deck("x\nV1 in 0 3\nR1 in 0 1k\nB1 b 0 V=I(V1)*1k\nRB b 0 1k\n");
        let b1 = c.parts.iter().find(|p| p.id == "B1").unwrap();
        assert!(b1.rule.contains("current of V1"), "{}", b1.rule);
    }

    /// An include outside the netlist's folder is not read (absolute paths, drives, `..`).
    #[test]
    fn includes_never_leave_the_folder() {
        for p in ["../x.lib", "..\\x.lib", "a/../../x.lib", "/etc/passwd", "C:/Windows/win.ini", "C:\\Windows\\win.ini", "~/x.lib"] {
            assert!(crate::escapes_folder(p), "{p}");
        }
        for p in ["x.lib", "sub/x.lib", "sub\\x.lib", "a..b/x.lib"] {
            assert!(!crate::escapes_folder(p), "{p}");
        }
        let base = std::env::temp_dir().join(format!("bs_inc_{}", std::process::id()));
        let sub = base.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(base.join("secret.lib"), ".model SECRET D(IS=1f)\n").unwrap();
        std::fs::write(sub.join("ok.lib"), ".model OKM D(IS=2f)\n").unwrap();
        let files = crate::DirFiles { root: sub.clone() };
        let abs = base.join("secret.lib").to_string_lossy().replace('\\', "/");
        let t = format!("x\n.include ../secret.lib\n.include {abs}\n.include ok.lib\nV1 a 0 1\nD1 a 0 SECRET\nD2 a 0 OKM\n");
        let d = parse("t.cir", &t, &files, true);
        let c = to_circuit(&d, "t.cir", "spice");
        let _ = std::fs::remove_dir_all(&base);
        assert!(!d.models.contains_key("SECRET"), "read a file outside the folder");
        assert!(d.models.contains_key("OKM"));
        assert!(d.notes.iter().any(|n| n.message.contains("outside the netlist's folder")), "{:?}", d.notes);
        assert!(c.parts.iter().any(|p| p.id == "D2"));
    }

    /// Random bytes with a netlist extension are refused with a plain message, not imported as stray parts.
    #[test]
    fn a_binary_file_is_not_a_netlist() {
        let mut junk: Vec<u8> = Vec::new();
        let mut x = 12345u32;
        for _ in 0..4000 {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            junk.push((x >> 24) as u8);
        }
        let e = read("junk.cir", &junk, &MemFiles::default()).err().expect("refused");
        assert!(e[0].message.contains("not a text file"), "{}", e[0].message);
        // UTF-16 text of both byte orders still reads
        let text = "t\nV1 1 0 5\nR1 1 0 1k\n.end\n";
        let mut le = vec![0xFF, 0xFE];
        let mut be = vec![0xFE, 0xFF];
        for u in text.encode_utf16() {
            le.extend(u.to_le_bytes());
            be.extend(u.to_be_bytes());
        }
        for b in [le, be] {
            let c = read("u.cir", &b, &MemFiles::default()).expect("utf-16");
            assert_eq!(c.parts.len(), 2);
        }
    }

    /// A title is not a part ("Simple RC filter", "edge cases one"): no warning, as the netlist has a title.
    #[test]
    fn an_ordinary_title_is_not_warned_about() {
        let d = parse("t.cir", "Simple RC filter 10 k
V1 a 0 1
R1 a 0 1k
", &MemFiles::default(), true);
        assert!(d.notes.is_empty(), "{:?}", d.notes);
        let d = parse("t.cir", "R1 a 0 1k
V1 a 0 1
", &MemFiles::default(), true);
        assert!(d.notes.iter().any(|n| n.message.contains("read as the title")), "a part in the title line is still said");
    }
}
