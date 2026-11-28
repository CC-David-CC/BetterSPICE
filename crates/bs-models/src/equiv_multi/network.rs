//! Multi-pin subcircuits that are a network of the live engine's own primitives (`bspice models equiv --family multi`): dual
//! diodes (BAT54C / BAT54S / BAT54A ...), bridge rectifiers, ESD / TVS steering arrays, diode arrays, zener pairs, with their
//! series resistors, capacitors, inductors and polynomial controlled sources. Their live equivalent is not a fit but the
//! vendor's own network, element for element:
//!
//! * the `.subckt` text is flattened (nested `X` instances expanded, `.param` / subcircuit parameters evaluated, 0 V sources
//!   and 0 Ohm resistors joined as shorts);
//! * each `D` becomes an engine `diode` with its vendor `.model` card mapped by [`crate::map::map_model`] (the mapping the
//!   two-pin `.model D` parts use: ngspice's parameters under their ngspice names, so the live diode runs ngspice's
//!   equations), the instance's area, perimeter, multiplier and temperature passed on;
//! * `R`, `C`, `L` become `res`, `cap`, `ind`; a DC `V` source a `vdc`; a linear `E` / `G`, `POLY(1)` or a `value=`
//!   expression that is a polynomial of one control voltage `v(a,b)`, a `vcvs` / `vccs` with `poly`;
//! * every element is a unit of a `multi` equivalent on the box's pins, and the network's internal nodes are the record's
//!   `nodes` (a unit pin `n + k` is internal node k of an `n`-pin box, `devices/subckt.rs`).
//!
//! Anything else (behavioural `B` sources, tables, current-controlled sources, switches, transistors, the circuit ground
//! inside the model) leaves the part to the other families, with the reason in the record.
//!
//! The translated network is then checked in ngspice against the vendor model it came from ([`check`]): the DC I-V of every
//! pin pair (all other pins open) and the small-signal admittance at zero bias, from 1 kHz to 100 MHz. A record is kept
//! only when it agrees within [`MAX_DC_ERR`] / [`MAX_AC_ERR`]; its `err` and `max` are the worst DC and AC deviations.

use super::*;
use crate::parse::{parse_model_card, parse_subckt_header, Param};
use std::collections::HashMap;

/// Worst relative DC current deviation of the network from the vendor model (floor 1 nA + 1e-6 of the sweep's largest
/// current) for the record to be kept. The two run the same equations in ngspice: this only catches a wrong translation.
pub const MAX_DC_ERR: f64 = 0.01;
/// Worst relative deviation of the small-signal current (zero bias, 1 kHz to 100 MHz), floor 1e-3 of the largest.
pub const MAX_AC_ERR: f64 = 0.02;
/// Most pin pairs swept in the check.
const MAX_PAIRS: usize = 60;
/// Series resistance of the check bench (ohms), so a forward-biased path does not take the source to infinite current.
const BENCH_R: f64 = 10.0;

/// One engine part of the network: `pins` index the box's pins (`< n`) or its internal nodes (`n + k`).
#[derive(Clone, Debug, PartialEq)]
pub struct NetUnit {
    pub ty: &'static str,
    pub p: Map<String, Value>,
    pub pins: Vec<usize>,
}

/// The vendor network in engine parts.
#[derive(Clone, Debug, Default)]
pub struct Network {
    pub units: Vec<NetUnit>,
    /// internal nodes (unit pins `n ..= n + nodes - 1`)
    pub nodes: usize,
    /// box pins
    pub npins: usize,
    /// what the live diodes leave out (from the `.model` mapping: M clamped, LEVEL 3 geometry ...), one entry per card
    pub notes: Vec<String>,
    /// `.model` names of the diodes, in unit order (None for other units)
    pub dmodel: Vec<Option<String>>,
}

impl Network {
    pub fn diodes(&self) -> usize {
        self.units.iter().filter(|u| u.ty == "diode").count()
    }
}

// ------------------------------------------------------------------------------------------------------ deck reading

#[derive(Clone, Debug, Default)]
struct Sub {
    pins: Vec<String>,
    params: Vec<Param>,
    body: Vec<String>,
    models: HashMap<String, String>,
    subs: Vec<String>,
}

/// Logical lines of the deck (`+` continuations joined, comments dropped).
fn logical(deck: &Deck) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for raw in &deck.lines {
        for l in raw.lines() {
            let s = l.trim();
            if s.is_empty() || s.starts_with('*') {
                continue;
            }
            // inline comments: `;` (PSpice) and ` $ ` (ngspice)
            let s = match s.find(';') {
                Some(i) => s[..i].trim_end(),
                None => s,
            };
            let s = match s.find(" $ ") {
                Some(i) => s[..i].trim_end(),
                None => s,
            };
            if let Some(rest) = s.strip_prefix('+') {
                if let Some(last) = out.last_mut() {
                    last.push(' ');
                    last.push_str(rest.trim());
                }
                continue;
            }
            if !s.is_empty() {
                out.push(s.to_string());
            }
        }
    }
    out
}

struct Lib {
    subs: HashMap<String, Sub>,
    models: HashMap<String, String>,
    globals: Vec<String>,
}

fn read_deck(deck: &Deck) -> Lib {
    let mut lib = Lib { subs: HashMap::new(), models: HashMap::new(), globals: vec![] };
    let mut stack: Vec<String> = vec![];
    for l in logical(deck) {
        let low = l.to_ascii_lowercase();
        if low.starts_with(".subckt") {
            if let Some((name, pins, _opt, params)) = parse_subckt_header(&l) {
                let name = name.to_ascii_lowercase();
                if let Some(parent) = stack.last() {
                    if let Some(s) = lib.subs.get_mut(parent) {
                        s.subs.push(name.clone());
                    }
                }
                lib.subs.entry(name.clone()).or_insert(Sub { pins, params, ..Default::default() });
                stack.push(name);
            }
            continue;
        }
        if low.starts_with(".ends") {
            stack.pop();
            continue;
        }
        if low.starts_with(".model") {
            if let Some(name) = l.split_whitespace().nth(1) {
                let name = name.to_ascii_lowercase();
                match stack.last() {
                    Some(s) => {
                        lib.subs.get_mut(s).map(|s| s.models.insert(name, l.clone()));
                    }
                    None => {
                        lib.models.entry(name).or_insert(l.clone());
                    }
                }
            }
            continue;
        }
        match stack.last() {
            Some(s) => lib.subs.get_mut(s).map(|s| s.body.push(l.clone())).unwrap_or(()),
            None => {
                if low.starts_with(".param") || low.starts_with(".global") || low.starts_with(".func") {
                    lib.globals.push(l.clone());
                }
            }
        }
    }
    lib
}

/// `.param a=1 b={a*2}` assignments into `env` (in order; ones that do not evaluate are left out).
fn param_line(l: &str, env: &mut HashMap<String, f64>) {
    for (k, v) in crate::convert::param_assignments(l) {
        if let Ok(x) = eval(&v, env) {
            env.insert(k.to_ascii_lowercase(), x);
        }
    }
}

/// A number or a constant expression.
fn eval(v: &str, env: &HashMap<String, f64>) -> Result<f64, String> {
    if let Some(x) = crate::text::spice_num(v) {
        return Ok(x);
    }
    crate::expr::eval_const(v, env)
}

// ------------------------------------------------------------------------------------------------------ flattening

/// One flattened element before node numbering.
#[derive(Clone, Debug)]
enum El {
    /// `env`: the parameters where the diode sits (its `.model` may use the subcircuit's parameters)
    D { a: String, k: String, model: String, inst: Vec<(String, f64)>, scope: Vec<String>, env: HashMap<String, f64> },
    R { a: String, b: String, r: f64 },
    C { a: String, b: String, c: f64 },
    L { a: String, b: String, l: f64 },
    /// `name`: the source's full name (a current-controlled source refers to it)
    V { name: String, a: String, b: String, v: f64 },
    /// DC current source: `i` from a through the source to b (SPICE `I a b i`)
    I { a: String, b: String, i: f64 },
    /// controlled source: `vcvs` / `vccs` with the polynomial coefficients of v(c, d)
    Ctl { ty: &'static str, a: String, b: String, c: String, d: String, poly: Vec<f64> },
    /// current-controlled source: `cccs` / `ccvs`, the polynomial of the current through the source `vname`
    Cc { ty: &'static str, a: String, b: String, vname: String, poly: Vec<f64> },
    /// behavioural source (bs-engine `bsrc`): `out` "i" / "v", the expression in the engine's grammar, where `v(k)` is
    /// control node `ctl[k - 2]` and `i(s)` the current through the V source `senses[s]`
    B { out: &'static str, a: String, b: String, expr: String, ctl: Vec<String>, senses: Vec<String> },
    /// time-varying V source (`vsin`, `vpulse`, `vpwl`): the engine part and its parameters (`dc`: the DC value ngspice's
    /// .op / .dc take, when the card gives one)
    Wave { name: String, a: String, b: String, ty: &'static str, p: Map<String, Value> },
    /// transistor (`npn`, `pnp`, `njf`, `pjf`) on its `.model` card
    Semi { nodes: Vec<String>, model: String, inst: Vec<(String, f64)>, scope: Vec<String>, env: HashMap<String, f64> },
    /// an engine part as it is (a transmission line)
    Unit { ty: &'static str, p: Map<String, Value>, nodes: Vec<String> },
}

/// A `.func name(args) {body}` of the deck or a subcircuit.
#[derive(Clone, Debug)]
struct Func {
    args: Vec<String>,
    body: String,
}

/// `.func name(a, b) {body}` / `= {body}` / `body`.
fn parse_func(l: &str) -> Option<(String, Func)> {
    let rest = l.trim().get(5..)?.trim();
    let open = rest.find('(')?;
    let name = rest[..open].trim().to_ascii_lowercase();
    let close = open + rest[open..].find(')')?;
    let args: Vec<String> = rest[open + 1..close].split(',').map(|a| a.trim().to_ascii_lowercase()).filter(|a| !a.is_empty()).collect();
    let mut body = rest[close + 1..].trim();
    body = body.strip_prefix('=').unwrap_or(body).trim();
    let body = strip_outer(body, '{', '}');
    let body = strip_outer(body.trim(), '\'', '\'');
    if name.is_empty() || body.trim().is_empty() {
        return None;
    }
    Some((name, Func { args, body: body.trim().to_string() }))
}

/// `s` without one pair of `open` .. `close` around all of it.
fn strip_outer(s: &str, open: char, close: char) -> &str {
    let t = s.trim();
    if t.starts_with(open) && t.ends_with(close) && t.len() >= 2 {
        let inner = &t[open.len_utf8()..t.len() - close.len_utf8()];
        if open == close {
            return if inner.contains(open) { t } else { inner };
        }
        // the pair must enclose everything (`{a}*{b}` is two groups)
        let mut d = 0i32;
        for c in inner.chars() {
            if c == open {
                d += 1;
            } else if c == close {
                d -= 1;
                if d < 0 {
                    return t;
                }
            }
        }
        if d == 0 {
            return inner;
        }
    }
    t
}

/// The arguments of the call whose `(` is at byte `open` of `s`: (args, index of the closing `)`).
fn call_args(s: &str, open: usize) -> Option<(Vec<String>, usize)> {
    let b = s.as_bytes();
    let mut d = 0i32;
    let mut args = vec![];
    let mut st = open + 1;
    for (k, &c) in b.iter().enumerate().skip(open) {
        match c {
            b'(' => d += 1,
            b')' => {
                d -= 1;
                if d == 0 {
                    args.push(s[st..k].trim().to_string());
                    return Some((args, k));
                }
            }
            b',' if d == 1 => {
                args.push(s[st..k].trim().to_string());
                st = k + 1;
            }
            _ => {}
        }
    }
    None
}

/// Identifiers of an expression replaced by `f(name)` (None keeps the name); `v(...)` / `i(...)` references and numbers
/// with their scale letters are copied as they are.
fn map_idents(s: &str, f: &dyn Fn(&str) -> Option<String>) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        let prev_ok = i == 0 || !(c[i - 1].is_ascii_alphanumeric() || c[i - 1] == '_' || c[i - 1] == '.');
        if (ch.is_ascii_alphabetic() || ch == '_') && prev_ok {
            let st = i;
            while i < c.len() && (c[i].is_ascii_alphanumeric() || c[i] == '_' || c[i] == '$') {
                i += 1;
            }
            let id: String = c[st..i].iter().collect();
            let low = id.to_ascii_lowercase();
            let mut j = i;
            while j < c.len() && c[j] == ' ' {
                j += 1;
            }
            if (low == "v" || low == "i") && j < c.len() && c[j] == '(' {
                let close = c[j..].iter().position(|&x| x == ')').map(|k| j + k).unwrap_or(c.len() - 1);
                out.extend(&c[st..=close]);
                i = close + 1;
                continue;
            }
            match f(&low) {
                Some(r) => out.push_str(&r),
                None => out.push_str(&id),
            }
            continue;
        }
        if ch.is_ascii_digit() || (ch == '.' && c.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let st = i;
            while i < c.len() {
                let x = c[i];
                let exp_sign = (x == '+' || x == '-') && matches!(c[i - 1], 'e' | 'E') && c[st..i - 1].iter().all(|y| y.is_ascii_digit() || *y == '.');
                if x.is_ascii_alphanumeric() || x == '.' || exp_sign {
                    i += 1;
                } else {
                    break;
                }
            }
            out.extend(&c[st..i]);
            continue;
        }
        out.push(ch);
        i += 1;
    }
    out
}

/// The `.func` calls of `s` written out (their bodies with the arguments in place), nested calls too.
fn inline_funcs(s: &str, funcs: &HashMap<String, Func>, depth: usize) -> Result<String, String> {
    if funcs.is_empty() {
        return Ok(s.to_string());
    }
    if depth > 12 {
        return Err(".func calls nested more than 12 deep".into());
    }
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut changed = false;
    while i < b.len() {
        let ch = b[i] as char;
        let prev_ok = i == 0 || !((b[i - 1] as char).is_ascii_alphanumeric() || b[i - 1] == b'_' || b[i - 1] == b'.');
        if (ch.is_ascii_alphabetic() || ch == '_') && prev_ok {
            let st = i;
            while i < b.len() && ((b[i] as char).is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
            let name = s[st..i].to_ascii_lowercase();
            let mut j = i;
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            if let (Some(f), true) = (funcs.get(&name), j < b.len() && b[j] == b'(') {
                let (args, close) = call_args(s, j).ok_or_else(|| format!("an unclosed call of .func {name}"))?;
                let args: Vec<String> = if args.len() == 1 && args[0].is_empty() { vec![] } else { args };
                if args.len() != f.args.len() {
                    return Err(format!(".func {name} called with {} arguments for its {}", args.len(), f.args.len()));
                }
                let body = map_idents(&f.body, &|id| f.args.iter().position(|a| a == id).map(|k| format!("({})", args[k])));
                out.push('(');
                out.push_str(&body);
                out.push(')');
                i = close + 1;
                changed = true;
                continue;
            }
            out.push_str(&s[st..i]);
            continue;
        }
        out.push(ch);
        i += 1;
    }
    if changed {
        inline_funcs(&out, funcs, depth + 1)
    } else {
        Ok(out)
    }
}

/// Does the expression read the circuit (a voltage, a current or the time)?
fn reads_circuit(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    let b = low.as_bytes();
    let word_at = |k: usize| k == 0 || !((b[k - 1] as char).is_ascii_alphanumeric() || b[k - 1] == b'_' || b[k - 1] == b'.');
    (0..b.len()).any(|k| (b[k] == b'v' || b[k] == b'i') && word_at(k) && low[k + 1..].trim_start().starts_with('('))
        || low.match_indices("time").any(|(k, _)| word_at(k) && !b.get(k + 4).is_some_and(|c| (*c as char).is_ascii_alphanumeric() || *c == b'_'))
}

/// `{...}` groups: a constant one becomes its number (numparam), one that reads the circuit its parenthesised text.
fn braces(s: &str, env: &HashMap<String, f64>) -> Result<String, String> {
    let Some(open) = s.find('{') else { return Ok(s.to_string()) };
    let mut d = 0i32;
    let mut close = None;
    for (k, c) in s[open..].char_indices() {
        match c {
            '{' => d += 1,
            '}' => {
                d -= 1;
                if d == 0 {
                    close = Some(open + k);
                    break;
                }
            }
            _ => {}
        }
    }
    let close = close.ok_or("an unclosed {")?;
    let inner = braces(&s[open + 1..close], env)?;
    let rep = if reads_circuit(&inner) {
        format!("({inner})")
    } else {
        match crate::expr::eval_const(&inner, env) {
            Ok(x) if x.is_finite() => format!("({})", spnum(x)),
            _ => format!("({inner})"),
        }
    };
    braces(&format!("{}{rep}{}", &s[..open], &s[close + 1..]), env)
}

/// A number token of a B-source expression with its scale letters (ngspice INPevaluate: T G MEG K MIL M U N P F A, the
/// letters after the scale ignored; an `x` after a number is ignored too, as ngspice does in every mode).
fn expr_number(t: &str) -> Option<f64> {
    let low = t.to_ascii_lowercase();
    // the mantissa and its exponent
    let b = low.as_bytes();
    let mut k = 0;
    while k < b.len() && (b[k].is_ascii_digit() || b[k] == b'.') {
        k += 1;
    }
    if k < b.len() && b[k] == b'e' {
        let mut j = k + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        if j < b.len() && b[j].is_ascii_digit() {
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            k = j;
        }
    }
    let x: f64 = low[..k].parse().ok()?;
    let r = &low[k..];
    if r.is_empty() {
        return Some(x);
    }
    if r.starts_with('x') {
        return Some(x);
    }
    if let Some(v) = crate::text::spice_num(&low) {
        return Some(v);
    }
    // letters spice_num does not take (`0.4V`, `5.6Vdc`): the scale, then anything
    let m = if r.starts_with("meg") {
        1e6
    } else if r.starts_with("mil") {
        25.4e-6
    } else {
        match r.chars().next() {
            Some('t') => 1e12,
            Some('g') => 1e9,
            Some('k') => 1e3,
            Some('m') => 1e-3,
            Some('u') => 1e-6,
            Some('n') => 1e-9,
            Some('p') => 1e-12,
            Some('f') => 1e-15,
            Some('a') => 1e-18,
            _ => 1.0,
        }
    };
    Some(x * m)
}

/// The circuit ground inside a model (node `0`, or `gnd` when no pin is called that).
const GND_NODE: &str = "<gnd>";

struct Flat<'a> {
    lib: &'a Lib,
    els: Vec<El>,
    globals: Vec<String>,
    /// the expressions of the scope's current sources (`G` VALUE, `B ... I=`), by full name: PSpice's `I(G1)` in another
    /// expression is G1's current, which is its value
    gexpr: HashMap<String, String>,
    /// the deck runs in ngspice's LTspice / PSpice compatibility (`ngbehavior=ltpsa`, Simulate's mode): its B sources take
    /// exp() above 14 as exp(14) (1 + x - 14) (measured on the dll), which the live part runs as `expl`
    lt: bool,
}

/// Instance tokens after the nodes: (value tokens, key=value pairs).
fn split_inst(toks: &[String]) -> (Vec<String>, Vec<(String, String)>) {
    let mut vals = vec![];
    let mut kv = vec![];
    for t in toks {
        match t.split_once('=') {
            Some((k, v)) if !k.is_empty() && !t.starts_with('{') => kv.push((k.trim().to_ascii_lowercase(), v.trim().to_string())),
            _ => vals.push(t.clone()),
        }
    }
    (vals, kv)
}

impl Flat<'_> {
    fn node(&self, n: &str, map: &HashMap<String, String>, prefix: &str) -> Result<String, String> {
        let n = n.to_ascii_lowercase();
        if let Some(m) = map.get(&n) {
            return Ok(m.clone());
        }
        if n == "0" || n == "gnd" {
            return Ok(GND_NODE.to_string());
        }
        if self.globals.contains(&n) || n.starts_with("$g_") {
            return Err(format!("it uses the global node `{n}` inside the model"));
        }
        Ok(format!("{prefix}{n}"))
    }

    /// Value of an R / C / L: the first plain token, or `r=` / `c=` / `l=` / `value=`; with `m=` it is divided
    /// (R, L) or multiplied (C).
    fn rcl(&self, letter: char, rest: &[String], env: &HashMap<String, f64>, scope: &[String]) -> Result<f64, String> {
        let (mut vals, kv) = split_inst(rest);
        // `tc=1.018e-3,1.08e-5` comes apart at the comma: the number after tc= is its second coefficient
        if vals.len() == 2 && kv.iter().any(|(k, _)| k == "tc") && crate::text::spice_num(&vals[1]).is_some() {
            vals.pop();
        }
        let key = match letter {
            'r' => "r",
            'c' => "c",
            _ => "l",
        };
        // a resistor / capacitor model name beside the value (`R1 1 4 {RES/2} RBAS`, PSpice's `.MODEL RBAS R(TC1=..)`): only
        // temperature coefficients, which do nothing at the 27 C both run at when the model's TNOM is 27 (or absent)
        let mut scale = 1.0;
        if vals.len() == 2 {
            let k = vals.iter().position(|v| eval(v, env).is_err()).ok_or_else(|| format!("{} `{}` carries two values", letter.to_ascii_uppercase(), rest.join(" ")))?;
            let mname = vals.remove(k).to_ascii_lowercase();
            let (mtype, params) = self.model_params(&mname, scope, 0)?;
            if !matches!((letter, mtype.as_str()), ('r', "R" | "RES") | ('c', "C" | "CAP") | ('l', "L" | "IND")) {
                return Err(format!("{} model {mname} of type {mtype}", letter.to_ascii_uppercase()));
            }
            let nums = crate::map::numeric(&params, env).map_err(|k| format!("{} model {mname}: {k} is not a constant", letter.to_ascii_uppercase()))?;
            let dt = 27.0 - nums.get("tnom").copied().unwrap_or(27.0);
            for (k, v) in &nums {
                match k.as_str() {
                    "tc1" | "tc2" | "tce" | "tnom" | "kf" | "af" | "noisy" => {}
                    "r" | "c" | "l" => scale = *v,
                    _ => return Err(format!("{} model {mname} parameter {k}", letter.to_ascii_uppercase())),
                }
            }
            if dt != 0.0 {
                if nums.contains_key("tce") {
                    return Err(format!("{} model {mname}: an exponential temperature coefficient away from TNOM", letter.to_ascii_uppercase()));
                }
                scale *= 1.0 + nums.get("tc1").copied().unwrap_or(0.0) * dt + nums.get("tc2").copied().unwrap_or(0.0) * dt * dt;
            }
        }
        let txt = kv.iter().find(|(k, _)| k == key || k == "value").map(|(_, v)| v.clone()).or_else(|| vals.first().cloned()).ok_or_else(|| format!("a {} without a value", letter.to_ascii_uppercase()))?;
        if vals.len() > 1 {
            return Err(format!("{} `{}` carries a model or extra values", letter.to_ascii_uppercase(), rest.join(" ")));
        }
        let mut x = eval(&txt, env).map_err(|_| format!("the {} value `{txt}` is not a constant", letter.to_ascii_uppercase()))? * scale;
        for (k, v) in &kv {
            match k.as_str() {
                "m" => {
                    let m = eval(v, env).map_err(|_| format!("m={v} is not a constant"))?;
                    if m <= 0.0 {
                        return Err(format!("m={v}"));
                    }
                    x = if letter == 'c' { x * m } else { x / m };
                }
                // ic only sets a transient start with UIC; temperature coefficients do nothing at the 27 C both run at
                "ic" | "tc" | "tc1" | "tc2" | "tce" | "tnom" => {}
                k if k == key || k == "value" => {}
                // LTspice's Rser / Rpar / Cpar on L and C, noise flags, temperatures: not translated
                _ => return Err(format!("{} parameter `{k}`", letter.to_ascii_uppercase())),
            }
        }
        if !x.is_finite() {
            return Err(format!("{} = {x}", letter.to_ascii_uppercase()));
        }
        Ok(x)
    }

    /// A `value=` expression (or `{...}`) that is a polynomial of one difference voltage: (c, d, coefficients).
    fn poly_expr(&self, expr: &str, env: &HashMap<String, f64>, map: &HashMap<String, String>, prefix: &str) -> Result<(String, String, Vec<f64>), String> {
        let low = expr.to_ascii_lowercase();
        let e = low.trim().trim_matches(|c| c == '{' || c == '}' || c == '\'' || c == '"');
        let mut ctl: Option<(String, String)> = None;
        let mut out = String::new();
        let mut rest = e;
        while let Some(i) = rest.find("v(") {
            // `v(` must start a token (not `dev(`)
            let prev = rest[..i].chars().last();
            if prev.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                out.push_str(&rest[..i + 2]);
                rest = &rest[i + 2..];
                continue;
            }
            out.push_str(&rest[..i]);
            let after = &rest[i + 2..];
            let j = after.find(')').ok_or("an unclosed v(")?;
            let inner: Vec<String> = after[..j].split(',').map(|s| s.trim().to_string()).collect();
            if inner.len() > 2 || inner[0].is_empty() {
                return Err(format!("v({}) does not read", &after[..j]));
            }
            let pair = (self.node(&inner[0], map, prefix)?, if inner.len() == 2 { self.node(&inner[1], map, prefix)? } else { GND_NODE.to_string() });
            match &ctl {
                None => ctl = Some(pair),
                Some(c) if *c == pair => {}
                Some(c) if c.0 == pair.1 && c.1 == pair.0 => {
                    out.push_str("(-s)");
                    rest = &after[j + 1..];
                    continue;
                }
                Some(_) => return Err("an expression of more than one control voltage".into()),
            }
            out.push('s');
            rest = &after[j + 1..];
        }
        out.push_str(rest);
        if out.contains("i(") || out.contains("time") {
            return Err(format!("the expression `{}` uses a current or the time", shorten(e)));
        }
        let (c, d) = ctl.ok_or("an expression of no control voltage")?;
        let mut env = env.clone();
        env.entry("temp".into()).or_insert(27.0);
        let r = crate::expr::eval_rational(&out, &env, true).map_err(|m| format!("the expression `{}` is not a polynomial of v({c},{d}) ({m})", shorten(e)))?;
        if !r.den.is_const() || r.den.0[0] == 0.0 {
            return Err(format!("the expression `{}` is not a polynomial", shorten(e)));
        }
        let k = r.den.0[0];
        let poly: Vec<f64> = r.num.0.iter().map(|x| x / k).collect();
        if poly.iter().any(|x| !x.is_finite()) {
            return Err("a polynomial coefficient is not finite".into());
        }
        Ok((c, d, poly))
    }


    /// `i(G1)` of a current source of the scope written as G1's own expression in parentheses (nested ones too).
    fn current_refs(&self, s: &str, prefix: &str, depth: usize) -> Result<String, String> {
        if depth > 8 {
            return Err("currents of current sources nested more than 8 deep".into());
        }
        let low = s.to_ascii_lowercase();
        let b = low.as_bytes();
        let mut out = String::with_capacity(s.len());
        let mut i = 0;
        let mut changed = false;
        while i < b.len() {
            let word = i == 0 || !((b[i - 1] as char).is_ascii_alphanumeric() || b[i - 1] == b'_');
            if word && b[i] == b'i' && low[i + 1..].trim_start().starts_with('(') {
                let open = i + 1 + (low[i + 1..].len() - low[i + 1..].trim_start().len());
                if let Some(close) = low[open..].find(')').map(|k| open + k) {
                    let name = low[open + 1..close].trim();
                    if let Some(e) = self.gexpr.get(&format!("{prefix}{name}")) {
                        out.push('(');
                        out.push_str(e);
                        out.push(')');
                        i = close + 1;
                        changed = true;
                        continue;
                    }
                }
            }
            let ch = s[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
        if changed {
            self.current_refs(&out, prefix, depth + 1)
        } else {
            Ok(out)
        }
    }

    /// A behavioural source element (bs-engine `bsrc`) of the expression `raw` between `a` and `b`.
    #[allow(clippy::too_many_arguments)]
    fn b_el(&self, out: &'static str, a: String, b: String, raw: &str, env: &HashMap<String, f64>, map: &HashMap<String, String>, prefix: &str, funcs: &HashMap<String, Func>) -> Result<El, String> {
        let mut ctl = vec![];
        let mut senses = vec![];
        let expr = self.bexpr(raw, env, map, prefix, funcs, &mut ctl, &mut senses)?;
        Ok(El::B { out, a, b, expr, ctl, senses })
    }

    /// A vendor expression in the grammar of bs-engine's `bsrc` (devices/bsrc.rs): `.func` calls written out, constant
    /// `{}` groups evaluated (numparam), the dialect's functions mapped as the converter maps them for ngspice
    /// (expr::rewrite_functions: IF, LIMIT, PWR, PWRS, TABLE, URAMP, STP, ...; PSpice `&` `|` `~` as `&&` `||` `!`),
    /// parameters and `temp` as numbers, `v(node[, node])` on the control nodes `ctl` (pin k + 2 of the part), `i(Vname)`
    /// on the V sources `senses`.
    #[allow(clippy::too_many_arguments)]
    fn bexpr(&self, raw: &str, env: &HashMap<String, f64>, map: &HashMap<String, String>, prefix: &str, funcs: &HashMap<String, Func>, ctl: &mut Vec<String>, senses: &mut Vec<String>) -> Result<String, String> {
        let t = strip_outer(raw.trim(), '\'', '\'').to_string();
        let t = strip_outer(&t, '"', '"').to_string();
        let t = self.current_refs(&t, prefix, 0)?;
        let t = inline_funcs(&t, funcs, 0)?;
        let t = braces(&t, env)?;
        let mut rules = vec![];
        let mut bad = vec![];
        let t = crate::expr::fix_booleans(&t, &mut rules);
        let t = crate::expr::rewrite_functions(&t, &mut rules, &mut bad);
        if !bad.is_empty() {
            return Err(format!("the expression uses {}", bad.join(", ")));
        }
        let num = |x: f64| -> String {
            if x < 0.0 || (x == 0.0 && x.is_sign_negative()) {
                format!("({})", spnum(x))
            } else {
                spnum(x)
            }
        };
        let c: Vec<char> = t.chars().collect();
        let mut out = String::with_capacity(t.len() + 16);
        let mut i = 0;
        while i < c.len() {
            let ch = c[i];
            if ch.is_whitespace() {
                i += 1;
                continue;
            }
            if ch.is_ascii_digit() || (ch == '.' && c.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
                let st = i;
                while i < c.len() {
                    let x = c[i];
                    let exp_sign = (x == '+' || x == '-') && matches!(c[i - 1], 'e' | 'E') && c[st..i - 1].iter().all(|y| y.is_ascii_digit() || *y == '.');
                    if x.is_ascii_alphanumeric() || x == '.' || exp_sign {
                        i += 1;
                    } else {
                        break;
                    }
                }
                let tok: String = c[st..i].iter().collect();
                let x = expr_number(&tok).ok_or_else(|| format!("the number `{tok}`"))?;
                out.push_str(&num(x));
                continue;
            }
            if ch.is_ascii_alphabetic() || ch == '_' {
                let st = i;
                while i < c.len() && (c[i].is_ascii_alphanumeric() || c[i] == '_' || c[i] == '$') {
                    i += 1;
                }
                let low: String = c[st..i].iter().collect::<String>().to_ascii_lowercase();
                let mut j = i;
                while j < c.len() && c[j].is_whitespace() {
                    j += 1;
                }
                if j < c.len() && c[j] == '(' {
                    match low.as_str() {
                        "v" | "i" => {
                            let close = c[j..].iter().position(|&x| x == ')').map(|k| j + k).ok_or("an unclosed v( or i(")?;
                            let inner: String = c[j + 1..close].iter().collect();
                            let names: Vec<String> = inner.split(',').map(|s| s.trim().to_string()).collect();
                            if low == "v" {
                                if names.is_empty() || names.len() > 2 || names[0].is_empty() {
                                    return Err(format!("v({inner}) does not read"));
                                }
                                let mut ks = vec![];
                                for n in &names {
                                    let node = self.node(n, map, prefix)?;
                                    let k = match ctl.iter().position(|x| *x == node) {
                                        Some(k) => k,
                                        None => {
                                            ctl.push(node);
                                            ctl.len() - 1
                                        }
                                    };
                                    ks.push((k + 2).to_string());
                                }
                                out.push_str(&format!("v({})", ks.join(",")));
                            } else {
                                if names.len() != 1 || names[0].is_empty() {
                                    return Err(format!("i({inner}) does not read"));
                                }
                                let v = format!("{prefix}{}", names[0].to_ascii_lowercase());
                                if !names[0].to_ascii_lowercase().starts_with('v') {
                                    return Err(format!("the expression reads the current of `{}`, which is not a V source", names[0]));
                                }
                                let s = match senses.iter().position(|x| *x == v) {
                                    Some(s) => s,
                                    None => {
                                        senses.push(v);
                                        senses.len() - 1
                                    }
                                };
                                out.push_str(&format!("i({s})"));
                            }
                            i = close + 1;
                            continue;
                        }
                        "vm" | "vp" | "vr" | "vi" | "vdb" | "im" | "ip" | "ir" | "ii" | "idb" => return Err(format!("the expression uses {low}() (an AC quantity)")),
                        "ddt" | "sdt" | "idt" | "delay" | "absdelay" | "idtmod" | "laplace" | "table_fcn" | "white" | "rand" | "random" | "unif" | "aunif" | "gauss" | "agauss" => return Err(format!("the expression uses {low}()")),
                        "ternary_fcn" => out.push_str("if"),
                        "exp" if self.lt => out.push_str("expl"),
                        "log" => out.push_str("ln"),
                        _ => out.push_str(&low),
                    }
                    continue;
                }
                match low.as_str() {
                    "time" => out.push_str("time"),
                    "temp" | "temper" => out.push_str(&num(env.get("temp").copied().unwrap_or(27.0))),
                    "hertz" => return Err("the expression uses hertz (the AC frequency)".into()),
                    _ => match env.get(&low) {
                        Some(x) if x.is_finite() => out.push_str(&num(*x)),
                        _ if low == "pi" => out.push_str(&spnum(std::f64::consts::PI)),
                        _ => return Err(format!("unknown parameter `{low}`")),
                    },
                }
                continue;
            }
            // PSpice / LTspice `=` as a comparison (`IF(a = b, ...)`)
            if ch == '=' {
                let prev = out.chars().last();
                if c.get(i + 1) == Some(&'=') {
                    out.push_str("==");
                    i += 2;
                } else if matches!(prev, Some('<' | '>' | '!')) {
                    out.push('=');
                    i += 1;
                } else {
                    out.push_str("==");
                    i += 1;
                }
                continue;
            }
            if matches!(ch, '[' | ']' | '{' | '}' | '\'' | '"' | ';' | '@' | '#' | '%' | '~' | '&' | '|' | '$') {
                if (ch == '&' || ch == '|') && c.get(i + 1) == Some(&ch) {
                    out.push(ch);
                    out.push(ch);
                    i += 2;
                    continue;
                }
                return Err(format!("the character `{ch}` in the expression"));
            }
            out.push(ch);
            i += 1;
        }
        bs_engine::devices::bsrc::parse(&out).map_err(|m| format!("the expression `{}` does not read ({m})", shorten(&out)))?;
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn walk(&mut self, name: &str, map: &HashMap<String, String>, env: &HashMap<String, f64>, prefix: &str, scope: &[String], depth: usize, funcs: &HashMap<String, Func>) -> Result<(), String> {
        if depth > 8 {
            return Err("subcircuits nested more than 8 deep".into());
        }
        let sub = self.lib.subs.get(name).ok_or_else(|| format!("no .subckt {name}"))?.clone();
        let mut env = env.clone();
        for l in sub.body.iter().filter(|l| l.to_ascii_lowercase().starts_with(".param")) {
            param_line(l, &mut env);
        }
        let mut scope = scope.to_vec();
        scope.push(name.to_string());
        // the subcircuit's own `.func`s, beside those of the scopes around it
        let mut funcs = funcs.clone();
        for l in sub.body.iter().filter(|l| l.to_ascii_lowercase().starts_with(".func")) {
            let (n, f) = parse_func(l).ok_or_else(|| format!("the `.func` card `{}` does not read", shorten(l)))?;
            funcs.insert(n, f);
        }
        let funcs = &funcs;
        for l in &sub.body {
            let toks = crate::deck::inst_tokens(l);
            let Some(first) = toks.first() else { continue };
            let c0 = first.chars().next().unwrap_or(' ').to_ascii_lowercase();
            if toks.len() < 4 || !(c0 == 'g' || c0 == 'b') {
                continue;
            }
            let rest = toks[3..].join(" ");
            let low = rest.trim().to_ascii_lowercase();
            let e = if c0 == 'b' {
                low.strip_prefix("i=").or_else(|| low.strip_prefix("i =")).map(|e| rest.trim()[rest.trim().len() - e.len()..].to_string())
            } else if low.starts_with("value") || low.starts_with('{') {
                Some(rest.trim().trim_start_matches(|c: char| c.is_ascii_alphabetic()).trim_start_matches('=').trim().to_string())
            } else {
                None
            };
            if let Some(e) = e.filter(|e| !e.is_empty()) {
                self.gexpr.insert(format!("{prefix}{}", first.to_ascii_lowercase()), e);
            }
        }
        for l in &sub.body {
            let toks = crate::deck::inst_tokens(l);
            let Some(first) = toks.first() else { continue };
            if first.starts_with('.') {
                let d = first.to_ascii_lowercase();
                if matches!(d.as_str(), ".param" | ".ic" | ".nodeset" | ".options" | ".option" | ".temp" | ".end" | ".func") {
                    continue;
                }
                return Err(format!("the `{d}` card inside the subcircuit"));
            }
            let letter = first.chars().next().unwrap().to_ascii_lowercase();
            let need = |n: usize| -> Result<(), String> { if toks.len() < n { Err(format!("a short card `{l}`")) } else { Ok(()) } };
            match letter {
                'd' => {
                    need(4)?;
                    let (a, k) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let (mut vals, kv) = split_inst(&toks[3..]);
                    // OFF only sets the first guess of the operating point
                    vals.retain(|v| !v.eq_ignore_ascii_case("off"));
                    let model = vals.first().ok_or("a diode without a model")?.to_ascii_lowercase();
                    let mut inst: Vec<(String, f64)> = vec![];
                    if let Some(a) = vals.get(1) {
                        inst.push(("area".into(), eval(a, &env).map_err(|_| format!("diode area `{a}`"))?));
                    }
                    if let Some(v) = vals.get(2) {
                        return Err(format!("diode instance value `{v}`"));
                    }
                    for (key, v) in kv {
                        let x = eval(&v, &env).map_err(|_| format!("diode {key}={v}"))?;
                        match key.as_str() {
                            "area" => inst.push(("area".into(), x)),
                            "pj" | "perim" => inst.push(("pj".into(), x)),
                            "m" => inst.push(("mult".into(), x)),
                            "temp" => inst.push(("temp".into(), x)),
                            "dtemp" => inst.push(("dtemp".into(), x)),
                            "ic" => {}
                            _ => return Err(format!("diode instance parameter `{key}`")),
                        }
                    }
                    self.els.push(El::D { a, k, model, inst, scope: scope.clone(), env: env.clone() });
                }
                'r' | 'c' | 'l' => {
                    need(4)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    // a value written with the subcircuit's `.func`s (`rs 401 403 {rsm()}`)
                    let vals: Result<Vec<String>, String> = toks[3..].iter().map(|t| if t.contains('(') { inline_funcs(t, funcs, 0) } else { Ok(t.clone()) }).collect();
                    let x = self.rcl(letter, &vals?, &env, &scope)?;
                    self.els.push(match letter {
                        'r' => El::R { a, b, r: x },
                        'c' => El::C { a, b, c: x },
                        _ => El::L { a, b, l: x },
                    });
                }
                'i' => {
                    need(4)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest: Vec<String> = toks[3..].iter().filter(|t| !t.eq_ignore_ascii_case("dc")).map(|t| t.strip_prefix("dc=").or_else(|| t.strip_prefix("DC=")).unwrap_or(t).to_string()).collect();
                    if rest.len() != 1 {
                        return Err(format!("a current source that is not DC `{}`", shorten(l)));
                    }
                    let i = eval(&rest[0], &env).map_err(|_| format!("current source value `{}`", rest[0]))?;
                    self.els.push(El::I { a, b, i });
                }
                'v' => {
                    need(3)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest: Vec<String> = toks[3..].to_vec();
                    let name = format!("{prefix}{}", toks[0].to_ascii_lowercase());
                    let low = rest.join(" ").to_ascii_lowercase();
                    if ["pulse", "sin", "pwl", "exp", "sffm", "am"].iter().any(|k| low.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == *k)) {
                        let (ty, p, _) = wave(&rest, &env).map_err(|m| format!("a time-varying source `{}` ({m})", shorten(l)))?;
                        self.els.push(El::Wave { name, a, b, ty, p });
                        continue;
                    }
                    let mut v = 0.0;
                    let mut k = 0;
                    while k < rest.len() {
                        let t = rest[k].to_ascii_lowercase();
                        if t == "dc" {
                            k += 1;
                            continue;
                        }
                        if t == "ac" {
                            // AC magnitude (and phase) for an AC analysis source: not a bias
                            k += 3;
                            continue;
                        }
                        if t.contains('(') {
                            return Err(format!("a time-varying source `{l}`"));
                        }
                        v = eval(rest[k].trim_start_matches("dc=").trim_start_matches("DC="), &env).map_err(|_| format!("source value `{}`", rest[k]))?;
                        k += 1;
                    }
                    self.els.push(El::V { name, a, b, v });
                }
                'e' | 'g' => {
                    need(4)?;
                    let ty = if letter == 'e' { "vcvs" } else { "vccs" };
                    let out = if letter == 'e' { "v" } else { "i" };
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = &toks[3..];
                    let r0 = rest[0].to_ascii_lowercase();
                    if r0 == "value" || r0.starts_with("value=") || r0.starts_with('{') {
                        let txt = if r0 == "value" { rest.get(1..).map(|x| x.join(" ")).unwrap_or_default() } else { rest.join(" ") };
                        let txt = txt.trim_start_matches(|c: char| c.is_ascii_alphabetic()).trim_start_matches('=').trim().to_string();
                        let txt = if txt.is_empty() { rest.get(1..).map(|x| x.join(" ")).unwrap_or_default().trim_start_matches('=').trim().to_string() } else { txt };
                        match self.poly_expr(&txt, &env, map, prefix) {
                            Ok((c, d, poly)) => self.els.push(El::Ctl { ty, a, b, c, d, poly }),
                            Err(m) => {
                                let el = self.b_el(out, a, b, &txt, &env, map, prefix, funcs).map_err(|m2| format!("{m}; as a behavioural source: {m2}"))?;
                                self.els.push(el);
                            }
                        }
                        continue;
                    }
                    if r0.starts_with("table") {
                        // TABLE {expr} [=] (x1, y1) (x2, y2) ... : PSpice holds the end values (expr::table_expr)
                        let txt = rest.join(" ");
                        let after = txt.trim_start()[5..].trim_start();
                        let (x, pts) = table_parts(after).ok_or_else(|| format!("the TABLE of `{}` does not read", shorten(l)))?;
                        let e = format!("table({x}, {})", pts.join(", "));
                        let el = self.b_el(out, a, b, &e, &env, map, prefix, funcs)?;
                        self.els.push(el);
                        continue;
                    }
                    if ["laplace", "freq", "chebyshev"].iter().any(|k| r0.starts_with(k)) {
                        return Err(format!("the {} source `{}`", r0.split(|c: char| !c.is_ascii_alphabetic()).next().unwrap_or("").to_ascii_uppercase(), shorten(l)));
                    }
                    let (c, d, poly) = if r0.starts_with("poly") {
                        let n = poly_dim(rest).ok_or_else(|| format!("the POLY of `{}` does not read", shorten(l)))?;
                        let k0 = if r0.starts_with("poly(") { 1 } else { 2 };
                        if n > 1 {
                            // a polynomial of n control voltages: a behavioural source of the monomials (ngspice's order)
                            let ns = rest.get(k0..k0 + 2 * n).ok_or("POLY without its control nodes")?;
                            let vars: Vec<String> = (0..n).map(|j| format!("v({},{})", ns[2 * j], ns[2 * j + 1])).collect();
                            let co: Result<Vec<f64>, String> = rest[k0 + 2 * n..].iter().map(|t| eval(t, &env).map_err(|_| format!("POLY coefficient `{t}`"))).collect();
                            let e = poly_text_of(&vars, &co?);
                            let el = self.b_el(out, a, b, &e, &env, map, prefix, funcs)?;
                            self.els.push(el);
                            continue;
                        }
                        let nn = rest.get(k0..k0 + 2).ok_or("POLY(1) without control nodes")?;
                        let (c, d) = (self.node(&nn[0], map, prefix)?, self.node(&nn[1], map, prefix)?);
                        let co: Result<Vec<f64>, String> = rest[k0 + 2..].iter().map(|t| eval(t, &env).map_err(|_| format!("POLY coefficient `{t}`"))).collect();
                        (c, d, co?)
                    } else if rest.len() == 3 {
                        let (c, d) = (self.node(&rest[0], map, prefix)?, self.node(&rest[1], map, prefix)?);
                        let g = eval(&rest[2], &env).map_err(|_| format!("gain `{}`", rest[2]))?;
                        (c, d, vec![0.0, g])
                    } else {
                        return Err(format!("the controlled source `{}`", shorten(l)));
                    };
                    self.els.push(El::Ctl { ty, a, b, c, d, poly });
                }
                'f' | 'h' => {
                    // F / H n+ n- Vname gain, or POLY(n) V1 .. Vn p0 p1 ...
                    need(5)?;
                    let ty = if letter == 'f' { "cccs" } else { "ccvs" };
                    let out = if letter == 'f' { "i" } else { "v" };
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = &toks[3..];
                    let r0 = rest[0].to_ascii_lowercase();
                    let (vname, poly) = if r0.starts_with("poly") {
                        let n = poly_dim(rest).ok_or_else(|| format!("the POLY of `{}` does not read", shorten(l)))?;
                        let k0 = if r0.starts_with("poly(") { 1 } else { 2 };
                        if n > 1 {
                            let vs = rest.get(k0..k0 + n).ok_or("POLY without its sources")?;
                            let vars: Vec<String> = vs.iter().map(|v| format!("i({v})")).collect();
                            let co: Result<Vec<f64>, String> = rest[k0 + n..].iter().map(|t| eval(t, &env).map_err(|_| format!("POLY coefficient `{t}`"))).collect();
                            let e = poly_text_of(&vars, &co?);
                            let el = self.b_el(out, a, b, &e, &env, map, prefix, funcs)?;
                            self.els.push(el);
                            continue;
                        }
                        let v = rest.get(k0).ok_or("POLY(1) without its source")?;
                        let co: Result<Vec<f64>, String> = rest[k0 + 1..].iter().map(|t| eval(t, &env).map_err(|_| format!("POLY coefficient `{t}`"))).collect();
                        (v.clone(), co?)
                    } else if rest.len() == 2 {
                        (rest[0].clone(), vec![0.0, eval(&rest[1], &env).map_err(|_| format!("gain `{}`", rest[1]))?])
                    } else {
                        return Err(format!("the controlled source `{}`", shorten(l)));
                    };
                    self.els.push(El::Cc { ty, a, b, vname: format!("{prefix}{}", vname.to_ascii_lowercase()), poly });
                }
                'b' => {
                    // B n+ n- I={expr} or V={expr}: a polynomial of one control voltage is a vccs / vcvs, anything else a bsrc
                    need(4)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = toks[3..].join(" ");
                    let low = rest.trim().to_ascii_lowercase();
                    let strip = |p: &str| low.strip_prefix(p).map(|e| rest.trim()[rest.trim().len() - e.len()..].to_string());
                    let (ty, out, expr) = if let Some(e) = strip("i=").or_else(|| strip("i =")) {
                        ("vccs", "i", e)
                    } else if let Some(e) = strip("v=").or_else(|| strip("v =")) {
                        ("vcvs", "v", e)
                    } else {
                        return Err(format!("the element `{}` (a B card without I= or V=)", shorten(l)));
                    };
                    // tc1= / tc2= / dtemp= after the expression (LTspice): not translated
                    match self.poly_expr(&expr, &env, map, prefix) {
                        Ok((c, d, poly)) => self.els.push(El::Ctl { ty, a, b, c, d, poly }),
                        Err(m) => {
                            let el = self.b_el(out, a, b, &expr, &env, map, prefix, funcs).map_err(|m2| format!("the element `{}` ({m}; as a behavioural source: {m2})", shorten(l)))?;
                            self.els.push(el);
                        }
                    }
                }
                'q' | 'j' => {
                    // Q c b e [s] model [area], J d g s model [area]
                    let nn = if letter == 'q' { 3 } else { 3 };
                    need(nn + 2)?;
                    let mut nodes: Vec<String> = vec![];
                    for t in &toks[1..=nn] {
                        nodes.push(self.node(t, map, prefix)?);
                    }
                    let (mut vals, kv) = split_inst(&toks[nn + 1..]);
                    vals.retain(|v| !v.eq_ignore_ascii_case("off"));
                    // a fourth node (the BJT substrate) when the next token is not a .model of the scope
                    if letter == 'q' && vals.len() >= 2 && self.model_card(&vals[0].to_ascii_lowercase(), &scope).is_none() {
                        return Err(format!("`{}` has a substrate node", shorten(l)));
                    }
                    let model = vals.first().ok_or("a transistor without a model")?.to_ascii_lowercase();
                    let mut inst: Vec<(String, f64)> = vec![];
                    if let Some(a) = vals.get(1) {
                        inst.push(("area".into(), eval(a, &env).map_err(|_| format!("transistor area `{a}`"))?));
                    }
                    for (key, v) in kv {
                        let x = eval(&v, &env).map_err(|_| format!("transistor {key}={v}"))?;
                        match key.as_str() {
                            "area" => inst.push(("area".into(), x)),
                            "m" => inst.push(("mult".into(), x)),
                            "temp" => inst.push(("temp".into(), x)),
                            "ic" => {}
                            _ => return Err(format!("transistor instance parameter `{key}`")),
                        }
                    }
                    self.els.push(El::Semi { nodes, model, inst, scope: scope.clone(), env: env.clone() });
                }
                's' => {
                    // S n+ n- nc+ nc- model: ngspice's SW, without hysteresis (VH = 0) a pure function of v(nc+, nc-)
                    need(6)?;
                    let n: Result<Vec<String>, String> = toks[1..5].iter().map(|t| self.node(t, map, prefix)).collect();
                    let n = n?;
                    let mname = toks[5].to_ascii_lowercase();
                    let (mtype, params) = self.model_params(&mname, &scope, 0)?;
                    if mtype != "SW" && mtype != "VSWITCH" {
                        return Err(format!("switch model {mname} of type {mtype}"));
                    }
                    let nums = crate::map::numeric(&params, &env).map_err(|k| format!("switch model {mname}: {k} is not a constant"))?;
                    if mtype == "VSWITCH" {
                        // PSpice's VSWITCH: R moves from ROFF to RON log-cubically between VOFF and VON, which is
                        // bs-engine's vswitch (passive.rs: log g on a smoothstep); defaults of the PSpice reference
                        let g = |k: &str, d: f64| nums.get(k).copied().unwrap_or(d);
                        let p = Map::from_iter([("ron".to_string(), json!(g("ron", 1.0))), ("roff".to_string(), json!(g("roff", 1e6))), ("von".to_string(), json!(g("von", 1.0))), ("voff".to_string(), json!(g("voff", 0.0)))]);
                        if !(g("ron", 1.0) > 0.0 && g("roff", 1e6) > 0.0) || g("von", 1.0) == g("voff", 0.0) {
                            return Err(format!("switch model {mname}: RON / ROFF / VON = VOFF"));
                        }
                        self.els.push(El::Unit { ty: "vswitch", p, nodes: n.clone() });
                        continue;
                    }
                    let (vt, vh) = (nums.get("vt").copied().unwrap_or(0.0), nums.get("vh").copied().unwrap_or(0.0));
                    let (ron, roff) = (nums.get("ron").copied().unwrap_or(1.0), nums.get("roff").copied().unwrap_or(1e12));
                    if vh != 0.0 {
                        return Err(format!("switch model {mname} has hysteresis (VH = {vh})"));
                    }
                    if !(ron > 0.0 && roff > 0.0) {
                        return Err(format!("switch model {mname}: RON / ROFF"));
                    }
                    let e = format!("v({},{})/((v({},{}) > {}) ? {} : {})", toks[1], toks[2], toks[3], toks[4], spnum(vt), spnum(ron), spnum(roff));
                    let _ = n;
                    let el = self.b_el("i", self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?, &e, &env, map, prefix, funcs)?;
                    self.els.push(el);
                }
                't' => {
                    // T a+ a- b+ b- Z0= TD=: the lossless line (bs-engine tline, its references not tied: rref 0)
                    need(5)?;
                    let n: Result<Vec<String>, String> = toks[1..5].iter().map(|t| self.node(t, map, prefix)).collect();
                    let (vals, kv) = split_inst(&toks[5..]);
                    if !vals.is_empty() {
                        return Err(format!("the line `{}` carries values without keys", shorten(l)));
                    }
                    let mut z0 = None;
                    let mut td = None;
                    for (k, v) in kv {
                        let x = eval(&v, &env).map_err(|_| format!("line {k}={v}"))?;
                        match k.as_str() {
                            "z0" | "zo" => z0 = Some(x),
                            "td" => td = Some(x),
                            _ => return Err(format!("the line parameter `{k}` (a line given by F / NL)")),
                        }
                    }
                    let (Some(z0), Some(td)) = (z0, td) else { return Err(format!("the line `{}` without Z0 and TD", shorten(l))) };
                    if !(z0 > 0.0 && td > 0.0) {
                        return Err(format!("the line `{}`: Z0 / TD", shorten(l)));
                    }
                    self.els.push(El::Unit { ty: "tline", p: Map::from_iter([("z0".to_string(), json!(z0)), ("td".to_string(), json!(td)), ("rref".to_string(), json!(0.0))]), nodes: n? });
                }
                'x' => {
                    // X name nodes... subname [params: k=v ...]
                    let mut args: Vec<String> = vec![];
                    let mut kv: Vec<(String, String)> = vec![];
                    let mut in_params = false;
                    for t in &toks[1..] {
                        if t.eq_ignore_ascii_case("params:") {
                            in_params = true;
                            continue;
                        }
                        match t.split_once('=') {
                            Some((k, v)) if !t.starts_with('{') => kv.push((k.trim().to_ascii_lowercase(), v.trim().to_string())),
                            _ if !in_params => args.push(t.clone()),
                            _ => {}
                        }
                    }
                    let subname = args.pop().ok_or("an X card without a subcircuit")?.to_ascii_lowercase();
                    let child = self.lib.subs.get(&subname).ok_or_else(|| format!("no .subckt {subname} for `{}`", shorten(l)))?;
                    if child.pins.len() != args.len() {
                        return Err(format!("`{}` has {} nodes for the {} pins of {subname}", shorten(l), args.len(), child.pins.len()));
                    }
                    let iname = toks[0].to_ascii_lowercase();
                    let mut cmap: HashMap<String, String> = HashMap::new();
                    for (p, n) in child.pins.iter().zip(&args) {
                        cmap.insert(p.to_ascii_lowercase(), self.node(n, map, prefix)?);
                    }
                    // the child's parameters: its defaults, overridden by the instance's, evaluated in the caller's env
                    let mut cenv = self.global_env();
                    for p in &child.params {
                        if let Some(v) = &p.value {
                            if let Ok(x) = eval(v, &cenv) {
                                cenv.insert(p.key.clone(), x);
                            }
                        }
                    }
                    for (k, v) in kv {
                        let x = eval(&v, &env).map_err(|_| format!("instance parameter {k}={v}"))?;
                        cenv.insert(k, x);
                    }
                    let cp = format!("{prefix}{iname}.");
                    self.walk(&subname, &cmap, &cenv, &cp, &scope, depth + 1, funcs)?;
                }
                _ => return Err(format!("the element `{}` ({} cards have no live part here)", shorten(l), letter.to_ascii_uppercase())),
            }
        }
        Ok(())
    }

    fn global_env(&self) -> HashMap<String, f64> {
        let mut env = HashMap::new();
        env.insert("temp".into(), 27.0);
        for l in &self.lib.globals {
            if l.to_ascii_lowercase().starts_with(".param") {
                param_line(l, &mut env);
            }
        }
        env
    }

    /// The `.model` card of a diode: the innermost subcircuit that defines it, else the deck's.
    fn model_card(&self, name: &str, scope: &[String]) -> Option<&String> {
        for s in scope.iter().rev() {
            if let Some(m) = self.lib.subs.get(s).and_then(|s| s.models.get(name)) {
                return Some(m);
            }
        }
        self.lib.models.get(name)
    }

    /// The `.model` parameters with an `AKO:` base folded in (base first, the card's own after).
    fn model_params(&self, name: &str, scope: &[String], depth: usize) -> Result<(String, Vec<Param>), String> {
        let card = self.model_card(name, scope).ok_or_else(|| format!("no .model {name}"))?;
        let (_, mtype, ako, params) = parse_model_card(card).ok_or_else(|| format!("the .model card of {name} does not read"))?;
        let Some(base) = ako else { return Ok((mtype.to_ascii_uppercase(), params)) };
        if depth > 4 {
            return Err(format!("AKO chain of {name} too deep"));
        }
        let (bt, mut bp) = self.model_params(&base.to_ascii_lowercase(), scope, depth + 1)?;
        bp.extend(params);
        Ok((if mtype.is_empty() { bt } else { mtype.to_ascii_uppercase() }, bp))
    }
}

fn shorten(s: &str) -> String {
    crate::parse::shorten(s, 70)
}

/// The LTspice ideal diode of a `.model D` card with Ron / Roff / Vfwd / Vrev / Rrev / Epsilon (LTspice help "Diode"; ngspice
/// runs it as the XSPICE sidiode, the converter adds Roff = 1e12 = 1 / gmin when the card leaves it out): forward above Vfwd
/// through Ron, off through Roff, reverse below -Vrev through Rrev, each section continuing the one before. None for a
/// junction diode card (ngspice's sidiode, cfunc.mod: forward from v >= Vfwd, as its AC slope at a zero bias with
/// Vfwd = 0 shows); Err for what is not translated (the quadratic corners of Epsilon / Revepsilon, current limits).
fn ideal_diode(params: &[Param], env: &HashMap<String, f64>) -> Option<Result<String, String>> {
    let keys = ["ron", "roff", "vfwd", "vrev", "rrev", "epsilon", "revepsilon", "ilimit", "revilimit"];
    if !params.iter().any(|p| keys.contains(&p.key.as_str())) {
        return None;
    }
    let nums = match crate::map::numeric(params, env) {
        Ok(n) => n,
        Err(k) => return Some(Err(format!("{k} is not a constant"))),
    };
    let g = |k: &str| nums.get(k).copied();
    for k in ["epsilon", "revepsilon"] {
        if g(k).is_some_and(|x| x != 0.0) {
            return Some(Err(format!("an ideal diode with {} (quadratic corners)", k.to_ascii_uppercase())));
        }
    }
    for k in ["ilimit", "revilimit"] {
        if g(k).is_some_and(|x| x.is_finite()) {
            return Some(Err(format!("an ideal diode with {}", k.to_ascii_uppercase())));
        }
    }
    let ron = g("ron").unwrap_or(1.0);
    let roff = g("roff").unwrap_or(1e12);
    let vf = g("vfwd").unwrap_or(0.0);
    let rrev = g("rrev").unwrap_or(ron);
    if !(ron > 0.0 && roff > 0.0 && rrev > 0.0) {
        return Some(Err("an ideal diode with Ron / Roff / Rrev of 0".into()));
    }
    let n = |x: f64| if x < 0.0 { format!("({})", spnum(x)) } else { spnum(x) };
    let v = "v(2,3)";
    let fwd = format!("({v}-{})/{}+{}/{}", n(vf), n(ron), n(vf), n(roff));
    let off = format!("{v}/{}", n(roff));
    let e = match g("vrev").filter(|x| x.is_finite()) {
        Some(vr) => format!("({v}>={})?({fwd}):(({v}<{})?(({v}+{})/{}-{}/{}):({off}))", n(vf), n(-vr), n(vr), n(rrev), n(vr), n(roff)),
        None => format!("({v}>={})?({fwd}):({off})", n(vf)),
    };
    Some(bs_engine::devices::bsrc::parse(&e).map(|_| e).map_err(|m| format!("the ideal diode's expression does not read ({m})")))
}

/// The number of controls of a `POLY(n)` (also `POLY (n)`), None when it does not read.
fn poly_dim(rest: &[String]) -> Option<usize> {
    let r0 = rest.first()?.to_ascii_lowercase();
    let t = if r0 == "poly" { rest.get(1)?.to_ascii_lowercase() } else { r0.strip_prefix("poly")?.to_string() };
    let n: usize = t.trim().trim_start_matches('(').trim_end_matches(')').trim().parse().ok()?;
    (1..=8).contains(&n).then_some(n)
}

/// A POLY(n) as an expression of its controls `vars` (ngspice's order of the monomials, crate bs-engine poly.rs).
fn poly_text_of(vars: &[String], coef: &[f64]) -> String {
    let terms = bs_engine::devices::poly::terms(vars.len(), coef.len());
    let mut parts = vec![];
    for (c, e) in coef.iter().zip(&terms) {
        if *c == 0.0 {
            continue;
        }
        let mut t = format!("({})", spnum(*c));
        for (k, &ek) in e.iter().enumerate() {
            for _ in 0..ek {
                t.push_str(&format!("*{}", vars[k]));
            }
        }
        parts.push(t);
    }
    if parts.is_empty() {
        "0".into()
    } else {
        parts.join("+")
    }
}

/// A PSpice / LTspice `TABLE {expr} [=] (x1, y1) (x2, y2) ...` after the keyword: the input expression and the points
/// (x1, y1, x2, y2, ... as text).
fn table_parts(s: &str) -> Option<(String, Vec<String>)> {
    let s = s.trim();
    let (x, rest) = if s.starts_with('{') {
        let mut d = 0i32;
        let mut end = None;
        for (k, c) in s.char_indices() {
            match c {
                '{' => d += 1,
                '}' => {
                    d -= 1;
                    if d == 0 {
                        end = Some(k);
                        break;
                    }
                }
                _ => {}
            }
        }
        let e = end?;
        (s[..=e].to_string(), &s[e + 1..])
    } else {
        // an expression up to the first point `(`
        let k = s.find('(')?;
        (s[..k].to_string(), &s[k..])
    };
    let rest = rest.trim().trim_start_matches('=');
    let pts: Vec<String> = rest.split(|c: char| c == '(' || c == ')' || c == ',' || c.is_whitespace()).map(|t| t.trim()).filter(|t| !t.is_empty()).map(|t| t.to_string()).collect();
    if pts.len() < 2 || pts.len() % 2 != 0 {
        return None;
    }
    Some((x, pts))
}

/// A time-varying V source after its nodes (`DC 0 PULSE(-0.68 0.02 51n ...)`, `SIN(0 1 1k)`, `PWL(0 0 1u 5)`): the engine
/// part (`vpulse`, `vsin`, `vpwl`) with its parameters, and the text for ngspice.
fn wave(rest: &[String], env: &HashMap<String, f64>) -> Result<(&'static str, Map<String, Value>, String), String> {
    let text = rest.join(" ");
    let low = text.to_ascii_lowercase();
    let kw = ["pulse", "sin", "pwl", "exp"].into_iter().find(|k| low.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == *k)).ok_or("a SFFM or AM source")?;
    let at = low.match_indices(kw).find(|(k, _)| *k == 0 || !low.as_bytes()[k - 1].is_ascii_alphanumeric()).map(|(k, _)| k).ok_or("no time function")?;
    let args: Vec<String> = text[at + kw.len()..].split(|c: char| c == '(' || c == ')' || c == ',' || c.is_whitespace()).filter(|t| !t.is_empty()).map(|t| t.to_string()).collect();
    // keyword options after the values (PWL r= / td=)
    let mut nums: Vec<f64> = vec![];
    let mut opts: Vec<(String, f64)> = vec![];
    for a in &args {
        match a.split_once('=') {
            Some((k, v)) => opts.push((k.to_ascii_lowercase(), eval(v, env).map_err(|_| format!("`{a}`"))?)),
            None => nums.push(eval(a, env).map_err(|_| format!("the value `{a}`"))?),
        }
    }
    let n = |x: f64| json!(x);
    let mut p = Map::new();
    // the DC value ngspice's .op and .dc take (`DC 0 PULSE ...`); the transient starts from the time function
    let pre: Vec<&str> = text[..at].split(|c: char| c.is_whitespace() || c == '=').filter(|t| !t.is_empty()).collect();
    if let Some(k) = pre.iter().position(|t| t.eq_ignore_ascii_case("dc")) {
        if let Some(v) = pre.get(k + 1) {
            p.insert("dc".into(), n(eval(v, env).map_err(|_| format!("the DC value `{v}`"))?));
        }
    }
    let ty = match kw {
        "pulse" => {
            // PULSE(v1 v2 td tr tf pw per): ngspice takes the analysis step for a missing or zero edge, which a live part
            // does not have
            if nums.len() < 5 || nums[3] <= 0.0 || nums[4] <= 0.0 {
                return Err("a PULSE without its rise and fall times (ngspice takes the analysis step)".into());
            }
            for (k, key) in ["v1", "v2", "delay", "rise", "fall"].iter().enumerate() {
                p.insert(key.to_string(), n(nums[k]));
            }
            p.insert("width".into(), n(nums.get(5).copied().unwrap_or(1e30)));
            p.insert("period".into(), n(nums.get(6).copied().unwrap_or(1e30)));
            "vpulse"
        }
        "sin" => {
            // SIN(vo va freq td theta phase)
            if nums.len() < 3 || nums[2] <= 0.0 {
                return Err("a SIN without its frequency (ngspice takes 1 / the analysis stop time)".into());
            }
            p.insert("offset".into(), n(nums[0]));
            p.insert("amp".into(), n(nums[1]));
            p.insert("freq".into(), n(nums[2]));
            p.insert("delay".into(), n(nums.get(3).copied().unwrap_or(0.0)));
            p.insert("theta".into(), n(nums.get(4).copied().unwrap_or(0.0)));
            p.insert("phase".into(), n(nums.get(5).copied().unwrap_or(0.0)));
            "vsin"
        }
        "exp" => {
            if nums.len() < 6 {
                return Err("an EXP without all six values (ngspice takes the analysis step for the missing ones)".into());
            }
            p.insert("wave".into(), json!("exp"));
            for (k, key) in ["v1", "v2", "td1", "tau1", "td2", "tau2"].iter().enumerate() {
                p.insert(key.to_string(), n(nums[k]));
            }
            "vsin"
        }
        _ => {
            if nums.len() < 2 || nums.len() % 2 != 0 {
                return Err("a PWL of an odd number of values".into());
            }
            let pts: Vec<Value> = nums.chunks(2).map(|c| json!([c[0], c[1]])).collect();
            if nums.chunks(2).collect::<Vec<_>>().windows(2).any(|w| w[1][0] < w[0][0]) {
                return Err("a PWL whose times go back".into());
            }
            p.insert("points".into(), Value::Array(pts));
            for (k, v) in opts {
                match k.as_str() {
                    "r" => {
                        p.insert("r".into(), n(v));
                    }
                    "td" => {
                        p.insert("td".into(), n(v));
                    }
                    _ => return Err(format!("the PWL option {k}=")),
                }
            }
            "vpwl"
        }
    };
    Ok((ty, p, text))
}

/// Union-find over node names.
struct Uf(HashMap<String, String>);
impl Uf {
    fn find(&mut self, a: &str) -> String {
        let mut x = a.to_string();
        let mut path = vec![];
        while let Some(p) = self.0.get(&x) {
            if *p == x {
                break;
            }
            path.push(x.clone());
            x = p.clone();
        }
        for n in path {
            self.0.insert(n, x.clone());
        }
        x
    }
    fn join(&mut self, a: &str, b: &str) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            self.0.insert(rb, ra);
        }
    }
}

/// Translate the subcircuit `model` of `deck` (pins `pins`) into engine parts. Err names the first element that has no
/// live part (or why the subcircuit is not a network of them).
pub fn translate(deck: &Deck, model: &str, kind: &str) -> Result<Network, String> {
    translate_in(deck, model, kind, true)
}

/// [`translate`] for a deck ngspice runs with (`lt`) or without its LTspice / PSpice compatibility (Mode::Ltpsa / Native):
/// the B-source exp() of the two differ above 14.
pub fn translate_in(deck: &Deck, model: &str, kind: &str, lt: bool) -> Result<Network, String> {
    let lib = read_deck(deck);
    let name = model.to_ascii_lowercase();
    let sub = lib.subs.get(&name).ok_or_else(|| format!("no .subckt {model} in the deck"))?;
    let pins: Vec<String> = sub.pins.iter().map(|p| p.to_ascii_lowercase()).collect();
    let globals: Vec<String> = lib.globals.iter().filter(|l| l.to_ascii_lowercase().starts_with(".global")).flat_map(|l| l.split_whitespace().skip(1).map(|s| s.to_ascii_lowercase()).collect::<Vec<_>>()).collect();
    let mut f = Flat { lib: &lib, els: vec![], globals, gexpr: HashMap::new(), lt };
    let mut env = f.global_env();
    for p in &sub.params {
        if let Some(v) = &p.value {
            if let Ok(x) = eval(v, &env) {
                env.insert(p.key.clone(), x);
            }
        }
    }
    let map: HashMap<String, String> = pins.iter().map(|p| (p.clone(), format!("pin:{p}"))).collect();
    let mut funcs: HashMap<String, Func> = HashMap::new();
    for l in lib.globals.iter().filter(|l| l.to_ascii_lowercase().starts_with(".func")) {
        if let Some((n, fu)) = parse_func(l) {
            funcs.insert(n, fu);
        }
    }
    f.walk(&name, &map, &env, "", &[], 0, &funcs)?;
    if !f.els.iter().any(|e| matches!(e, El::D { .. })) {
        return Err("the subcircuit has no diode".into());
    }
    // the sources a current-controlled source senses: each becomes the sense branch (0 V) of its F / H, with the source's
    // own voltage after it on a node of its own
    let mut sensed: HashSet<String> = f.els.iter().filter_map(|e| if let El::Cc { vname, .. } = e { Some(vname.clone()) } else { None }).collect();
    for e in &f.els {
        if let El::B { senses, .. } = e {
            sensed.extend(senses.iter().cloned());
        }
    }
    // each sensed source: its nodes and what it is (a DC value, or a time function: the engine part and its parameters)
    let mut vsrc: HashMap<String, (String, String, &'static str, Map<String, Value>)> = HashMap::new();
    for e in &f.els {
        match e {
            El::V { name, a, b, v } if sensed.contains(name) => {
                vsrc.insert(name.clone(), (a.clone(), b.clone(), "vdc", Map::from_iter([("v".to_string(), json!(v))])));
            }
            El::Wave { name, a, b, ty, p, .. } if sensed.contains(name) => {
                vsrc.insert(name.clone(), (a.clone(), b.clone(), ty, p.clone()));
            }
            _ => {}
        }
    }
    if let Some(v) = sensed.iter().find(|v| !vsrc.contains_key(*v)) {
        return Err(format!("a current-controlled source senses `{v}`, which is not a V source of the model"));
    }
    // shorts: 0 V sources and 0 Ohm resistors join their nodes; one between two fixed nodes (box pins, the ground) stays
    // a 0 V source
    let mut uf = Uf(HashMap::new());
    let fixed = |n: &str| n.starts_with("pin:") || n == GND_NODE;
    let mut keep: Vec<El> = vec![];
    for e in f.els.drain(..) {
        let short = match &e {
            El::V { name, a, b, v } if *v == 0.0 && !sensed.contains(name) => Some((a.clone(), b.clone())),
            El::R { a, b, r } if *r == 0.0 => Some((a.clone(), b.clone())),
            El::V { name, .. } if sensed.contains(name) => continue,
            El::Wave { name, .. } if sensed.contains(name) => continue,
            _ => None,
        };
        match short {
            Some((a, b)) => {
                let (ra, rb) = (uf.find(&a), uf.find(&b));
                if fixed(&ra) && fixed(&rb) && ra != rb {
                    keep.push(El::V { name: String::new(), a, b, v: 0.0 });
                } else if fixed(&rb) {
                    uf.join(&rb, &ra);
                } else {
                    uf.join(&ra, &rb);
                }
            }
            None => keep.push(e),
        }
    }
    // node numbers: box pins first, then internal nodes in order of appearance, the circuit ground last (index n + nodes)
    const GND_IDX: usize = usize::MAX;
    let mut internal: Vec<String> = vec![];
    let mut idx = |uf: &mut Uf, n: &str| -> usize {
        let r = uf.find(n);
        if let Some(p) = r.strip_prefix("pin:") {
            return pins.iter().position(|x| x == p).unwrap();
        }
        if r == GND_NODE {
            return GND_IDX;
        }
        match internal.iter().position(|x| *x == r) {
            Some(k) => pins.len() + k,
            None => {
                internal.push(r);
                pins.len() + internal.len() - 1
            }
        }
    };
    let mut net = Network { npins: pins.len(), ..Default::default() };
    let mut cards: Vec<(String, String)> = vec![];
    // each sensed source: where the chain of its sense branches (one per F / H) ends so far, and its - node and voltage
    let mut chain: HashMap<String, String> = HashMap::new();
    let mut tails: Vec<(String, String, String, &'static str, Map<String, Value>)> = vec![];
    let mut count: HashMap<String, usize> = HashMap::new();
    for e in keep {
        let num = |x: f64| json!(x);
        let (ty, p, nodes, dm): (&'static str, Map<String, Value>, Vec<usize>, Option<String>) = match e {
            El::D { a, k, model, inst, scope, env } => {
                let (mtype, params) = f.model_params(&model, &scope, 0)?;
                if mtype != "D" {
                    return Err(format!("diode {model} has a .model of type {mtype}"));
                }
                // LTspice's ideal diode (Ron / Vfwd / Vrev ...; XSPICE sidiode in ngspice): its three straight sections as
                // a behavioural source
                if let Some(e) = ideal_diode(&params, &env) {
                    let e = e.map_err(|m| format!("diode model {model}: {m}"))?;
                    let (ia, ik) = (idx(&mut uf, &a), idx(&mut uf, &k));
                    let p = Map::from_iter([("out".to_string(), json!("i")), ("expr".to_string(), json!(e)), ("ns".to_string(), json!(0))]);
                    if ia != ik {
                        net.units.push(NetUnit { ty: "bsrc", p, pins: vec![ia, ik, ia, ik] });
                        net.dmodel.push(Some(model));
                    }
                    continue;
                }
                // FC >= 1 (BAS40-07, BAS40-07V, PSSI3120): ngspice-47 keeps it and its depletion capacitance is infinite from
                // V = VJ on (AC response 0 there, the transient stops "timestep too small" when the junction reaches VJ);
                // PSpice 23.1 gave no listing for the AC run within 45 s. The live diode takes Berkeley SPICE 3f5's limit,
                // FC = 0.95 ("coefficient Fc too large, limited to .95"): ngspice's own numbers below 0.95 VJ, finite above
                let fc_big = crate::map::numeric(&params, &env).ok().and_then(|m| m.get("fc").copied()).filter(|fc| *fc >= 1.0);
                let m = crate::map::map_model("D", if kind == "led" { "led" } else { "diode" }, &params, &env);
                if m.class == "accurate-only" || m.ty.is_empty() {
                    return Err(format!("diode model {model}: {}", m.note));
                }
                if !m.note.is_empty() && m.class != "exact" && !cards.iter().any(|(n, _)| *n == model) {
                    net.notes.push(format!("{model}: {}", m.note.trim_end_matches('.')));
                }
                cards.push((model.clone(), m.note.clone()));
                let mut p: Map<String, Value> = m.params.iter().map(|(k, v)| (k.clone(), num(*v))).collect();
                if let Some(fc) = fc_big {
                    p.insert("fc".into(), num(0.95));
                    if !net.notes.iter().any(|n| n.starts_with(&format!("{model}: FC"))) {
                        net.notes.push(format!("{model}: FC = {fc} runs as 0.95, Berkeley SPICE's limit (ngspice's junction capacitance is infinite from VJ on)"));
                    }
                }
                // IS = 0 (Vishay's capacitance-only diodes `IS=0 BV=1T`): ngspice and the live diode take EPSMIN (1e-28 A) for
                // it; the engine part's range wants it above 0, so it is written so
                if p.get("is").and_then(|v| v.as_f64()) == Some(0.0) {
                    p.insert("is".into(), num(1e-28));
                }
                // PSpice's device temperature on the card (T_ABS, deg C; ngspice reads it in its PSpice mode) is the
                // instance temperature of the live diode; T_MEASURED is TNOM
                if let Ok(nums) = crate::map::numeric(&params, &env) {
                    if let Some(t) = nums.get("t_abs") {
                        p.insert("temp".into(), num(*t));
                    }
                    if let Some(t) = nums.get("t_measured") {
                        p.insert("tnom".into(), num(*t));
                    }
                }
                for (k, v) in inst {
                    p.insert(k, num(v));
                }
                (if m.ty == "led" { "led" } else { "diode" }, p, vec![idx(&mut uf, &a), idx(&mut uf, &k)], Some(model))
            }
            El::R { a, b, r } if r < 0.0 => {
                let p = Map::from_iter([("out".to_string(), json!("i")), ("expr".to_string(), json!(format!("v(2,3)/({})", spnum(r)))), ("ns".to_string(), json!(0))]);
                let (ia, ib) = (idx(&mut uf, &a), idx(&mut uf, &b));
                ("bsrc", p, vec![ia, ib, ia, ib], None)
            }
            El::R { a, b, r } => {
                (("res"), Map::from_iter([("r".to_string(), num(r))]), vec![idx(&mut uf, &a), idx(&mut uf, &b)], None)
            }
            El::C { a, b, c } => {
                if c == 0.0 {
                    continue;
                }
                if c < 0.0 {
                    return Err(format!("a negative capacitance ({c} F)"));
                }
                ("cap", Map::from_iter([("c".to_string(), num(c))]), vec![idx(&mut uf, &a), idx(&mut uf, &b)], None)
            }
            El::L { a, b, l } => {
                if l <= 0.0 {
                    return Err(format!("an inductance of {l} H"));
                }
                ("ind", Map::from_iter([("l".to_string(), num(l))]), vec![idx(&mut uf, &a), idx(&mut uf, &b)], None)
            }
            El::V { a, b, v, .. } => ("vdc", Map::from_iter([("v".to_string(), num(v))]), vec![idx(&mut uf, &a), idx(&mut uf, &b)], None),
            // the engine's idc drives its current out of its + pin: + is SPICE's n-
            El::I { a, b, i } => ("idc", Map::from_iter([("i".to_string(), num(i))]), vec![idx(&mut uf, &b), idx(&mut uf, &a)], None),
            El::Ctl { ty, a, b, c, d, mut poly } => {
                while poly.len() > 1 && *poly.last().unwrap() == 0.0 {
                    poly.pop();
                }
                let nodes = vec![idx(&mut uf, &a), idx(&mut uf, &b), idx(&mut uf, &c), idx(&mut uf, &d)];
                let mut p = Map::new();
                if poly.len() == 2 && poly[0] == 0.0 {
                    p.insert(if ty == "vcvs" { "gain" } else { "gm" }.into(), num(poly[1]));
                } else {
                    p.insert("poly".into(), json!(poly));
                }
                (ty, p, nodes, None)
            }
            El::B { out, a, b, expr, ctl, senses } => {
                let mut nodes = vec![idx(&mut uf, &a), idx(&mut uf, &b)];
                for n in &ctl {
                    nodes.push(idx(&mut uf, n));
                }
                for vname in &senses {
                    let (va, vb, vty, vp) = vsrc[vname].clone();
                    let n = {
                        let c = count.entry(vname.clone()).or_insert(0usize);
                        *c += 1;
                        *c
                    };
                    let from = chain.get(vname).cloned().unwrap_or(va);
                    let to = format!("sense:{vname}:{n}");
                    chain.insert(vname.clone(), to.clone());
                    tails.retain(|t| t.0 != *vname);
                    tails.push((vname.clone(), to.clone(), vb, vty, vp));
                    nodes.push(idx(&mut uf, &from));
                    nodes.push(idx(&mut uf, &to));
                }
                let p = Map::from_iter([("out".to_string(), json!(out)), ("expr".to_string(), json!(expr)), ("ns".to_string(), json!(senses.len()))]);
                ("bsrc", p, nodes, None)
            }
            El::Wave { a, b, ty, p, .. } => (ty, p, vec![idx(&mut uf, &a), idx(&mut uf, &b)], None),
            El::Unit { ty, p, nodes } => {
                let n: Vec<usize> = nodes.iter().map(|x| idx(&mut uf, x)).collect();
                (ty, p, n, None)
            }
            El::Semi { nodes, model, inst, scope, env } => {
                let (mtype, params) = f.model_params(&model, &scope, 0)?;
                if !matches!(mtype.as_str(), "NPN" | "PNP" | "NJF" | "PJF") {
                    return Err(format!("transistor {model} has a .model of type {mtype}"));
                }
                let kind = mtype.to_ascii_lowercase();
                let m = crate::map::map_model(&mtype, &kind, &params, &env);
                if m.class == "accurate-only" || m.ty.is_empty() || m.variant.is_some() {
                    return Err(format!("transistor model {model}: {}", if m.note.is_empty() { "no live part" } else { &m.note }));
                }
                if !m.note.is_empty() && m.class != "exact" && !cards.iter().any(|(n, _)| *n == model) {
                    net.notes.push(format!("{model}: {}", m.note.trim_end_matches('.')));
                }
                cards.push((model.clone(), m.note.clone()));
                let mut p: Map<String, Value> = m.params.iter().map(|(k, v)| (k.clone(), num(*v))).collect();
                for (k, v) in inst {
                    p.insert(k, num(v));
                }
                let ty: &'static str = match m.ty.as_str() {
                    "npn" => "npn",
                    "pnp" => "pnp",
                    "njf" => "njf",
                    _ => "pjf",
                };
                let n: Vec<usize> = nodes.iter().map(|x| idx(&mut uf, x)).collect();
                (ty, p, n, Some(model))
            }
            El::Cc { ty, a, b, vname, mut poly } => {
                while poly.len() > 1 && *poly.last().unwrap() == 0.0 {
                    poly.pop();
                }
                let (va, vb, vty, vp) = vsrc[&vname].clone();
                // the sense branch from where this source's chain ends so far to a node of its own
                let n = {
                    let c = count.entry(vname.clone()).or_insert(0usize);
                    *c += 1;
                    *c
                };
                let from = chain.get(&vname).cloned().unwrap_or(va);
                let to = format!("sense:{vname}:{n}");
                chain.insert(vname.clone(), to.clone());
                tails.retain(|t| t.0 != vname);
                tails.push((vname.clone(), to.clone(), vb, vty, vp));
                let nodes = vec![idx(&mut uf, &a), idx(&mut uf, &b), idx(&mut uf, &from), idx(&mut uf, &to)];
                let mut p = Map::new();
                if poly.len() == 2 && poly[0] == 0.0 {
                    p.insert(if ty == "cccs" { "gain" } else { "rt" }.into(), num(poly[1]));
                } else {
                    p.insert("poly".into(), json!(poly));
                }
                (ty, p, nodes, None)
            }
        };
        // a two-pin element with both ends on one node does nothing
        if nodes.len() == 2 && nodes[0] == nodes[1] {
            continue;
        }
        net.units.push(NetUnit { ty, p, pins: nodes });
        net.dmodel.push(dm);
    }
    // the end of each sense chain to the source's - node, with the source's own voltage
    for (_, from, to, ty, p) in tails {
        let (a, b) = (idx(&mut uf, &from), idx(&mut uf, &to));
        net.units.push(NetUnit { ty, p, pins: vec![a, b] });
        net.dmodel.push(None);
    }
    // the circuit ground is index n + nodes
    let g = pins.len() + internal.len();
    for u in net.units.iter_mut() {
        for k in u.pins.iter_mut() {
            if *k == GND_IDX {
                *k = g;
            }
        }
    }
    net.nodes = internal.len();
    if net.units.len() > 200 {
        return Err(format!("{} elements (200 are handled)", net.units.len()));
    }
    Ok(net)
}

// ------------------------------------------------------------------------------------------------------ structure

/// Plain-words structure of the network: how its diodes sit between the pins ("2 diodes, common cathode", "bridge
/// rectifier", "ESD steering array, 4 lines") and its extras.
pub fn structure(net: &Network, names: &[String]) -> String {
    let n = net.npins;
    // the pin each diode end reaches through series resistors / inductors on otherwise unshared internal nodes
    let deg = |node: usize| net.units.iter().filter(|u| u.pins.contains(&node)).count();
    let reach = |start: usize, from_unit: usize| -> Option<usize> {
        let (mut node, mut came) = (start, from_unit);
        for _ in 0..8 {
            if node < n {
                return Some(node);
            }
            if deg(node) != 2 {
                return None;
            }
            let (k, u) = net.units.iter().enumerate().find(|(k, u)| *k != came && u.pins.contains(&node))?;
            if !matches!(u.ty, "res" | "ind" | "vdc") || u.pins.len() != 2 {
                return None;
            }
            node = if u.pins[0] == node { u.pins[1] } else { u.pins[0] };
            came = k;
        }
        None
    };
    let mut paths: Vec<(Option<usize>, Option<usize>, bool)> = vec![];
    let mut zener = 0;
    for (k, u) in net.units.iter().enumerate().filter(|(_, u)| u.ty == "diode" || u.ty == "led") {
        let (a, c) = (reach(u.pins[0], k), reach(u.pins[1], k));
        let bv = u.p.get("bv").and_then(|v| v.as_f64()).unwrap_or(f64::INFINITY);
        let z = bv < 200.0;
        zener += z as usize;
        if !paths.iter().any(|p| p.0 == a && p.1 == c) {
            paths.push((a, c, z));
        }
    }
    let nd = net.diodes();
    let pin = |k: usize| names.get(k).cloned().unwrap_or_else(|| (k + 1).to_string());
    let both: Vec<(usize, usize)> = paths.iter().filter_map(|p| Some((p.0?, p.1?))).collect();
    let all_pins = both.len() == paths.len();
    let mut s = if nd == 1 {
        "1 diode".to_string()
    } else if !all_pins {
        // diodes meeting at an internal node: back-to-back pairs (zener / TVS) or a network
        let internal_pairs = net.units.iter().filter(|u| u.ty == "diode").filter(|u| u.pins.iter().any(|&p| p >= n)).count();
        if internal_pairs >= 2 && net.units.iter().filter(|u| u.ty == "diode").all(|u| {
            let (a, c) = (u.pins[0], u.pins[1]);
            a >= n && c < n || c >= n && a < n
        }) {
            format!("{nd} diodes, back-to-back through an internal node{}", if zener >= 2 { " (zener / TVS pairs)" } else { "" })
        } else {
            format!("{nd} diodes in a network with internal nodes")
        }
    } else if both.len() == 1 {
        format!("{nd} diodes in parallel ({} to {})", pin(both[0].0), pin(both[0].1))
    } else if both.len() == 2 {
        let ((a1, k1), (a2, k2)) = (both[0], both[1]);
        // two paths of several diodes each (a pair of parallel dies per path): said once
        let d = if nd == 2 { "2 diodes".to_string() } else { format!("{nd} diodes in 2 paths") };
        if k1 == k2 {
            format!("{d}, common cathode ({} and {} to {})", pin(a1), pin(a2), pin(k1))
        } else if a1 == a2 {
            format!("{d}, common anode ({} to {} and {})", pin(a1), pin(k1), pin(k2))
        } else if k1 == a2 || k2 == a1 {
            let (x, m, y) = if k1 == a2 { (a1, k1, k2) } else { (a2, k2, k1) };
            format!("{d} in series ({} to {} to {})", pin(x), pin(m), pin(y))
        } else if a1 == k2 && k1 == a2 {
            format!("{d}, antiparallel ({} and {})", pin(a1), pin(k1))
        } else {
            format!("{d}, independent ({} to {}, {} to {})", pin(a1), pin(k1), pin(a2), pin(k2))
        }
    } else {
        let cath: HashSet<usize> = both.iter().map(|p| p.1).collect();
        let anod: HashSet<usize> = both.iter().map(|p| p.0).collect();
        let pos: Vec<usize> = cath.iter().copied().filter(|c| !anod.contains(c)).collect();
        let neg: Vec<usize> = anod.iter().copied().filter(|a| !cath.contains(a)).collect();
        let mids: Vec<usize> = cath.intersection(&anod).copied().collect();
        if both.len() == 4 && pos.len() == 1 && neg.len() == 1 && mids.len() == 2 && mids.iter().all(|m| both.contains(&(*m, pos[0])) && both.contains(&(neg[0], *m))) {
            format!("bridge rectifier (AC {} and {}, + {}, - {})", pin(mids[0].min(mids[1])), pin(mids[0].max(mids[1])), pin(pos[0]), pin(neg[0]))
        } else if pos.len() == 1 && neg.len() == 1 && !mids.is_empty() && mids.iter().all(|m| both.contains(&(*m, pos[0])) && both.contains(&(neg[0], *m))) {
            format!("steering array, {} lines between rails {} and {}", mids.len(), pin(pos[0]), pin(neg[0]))
        } else if cath.len() == 1 {
            format!("{} diodes, common cathode ({})", both.len(), pin(*cath.iter().next().unwrap()))
        } else if anod.len() == 1 {
            format!("{} diodes, common anode ({})", both.len(), pin(*anod.iter().next().unwrap()))
        } else {
            format!("{nd} diodes between {} pins", cath.union(&anod).count())
        }
    };
    let count = |t: &str| net.units.iter().filter(|u| u.ty == t).count();
    let mut extra = vec![];
    for (t, w) in [("res", "R"), ("cap", "C"), ("ind", "L"), ("vdc", "V"), ("vccs", "G"), ("vcvs", "E"), ("bsrc", "B"), ("vpulse", "pulse V"), ("vsin", "sine V"), ("vpwl", "PWL V"), ("npn", "NPN"), ("pnp", "PNP"), ("njf", "JFET"), ("pjf", "JFET"), ("tline", "T")] {
        let c = count(t);
        if c > 0 {
            extra.push(format!("{c} {w}"));
        }
    }
    if !extra.is_empty() {
        s += &format!(", with {}", extra.join(", "));
    }
    s
}

use std::collections::HashSet;

/// The record of a network: `{type: "multi", p: {}, nodes, units: [{type, p, pins}]}`.
pub fn equiv_value(net: &Network) -> Value {
    let units: Vec<Value> = net.units.iter().map(|u| json!({ "type": u.ty, "p": u.p, "pins": u.pins })).collect();
    let mut e = json!({ "type": "multi", "p": {}, "units": units });
    if net.nodes > 0 {
        e["nodes"] = json!(net.nodes);
    }
    e
}

// ------------------------------------------------------------------------------------------------------ ngspice check

fn spnum(x: f64) -> String {
    format!("{x:e}")
}

/// The network as an ngspice subcircuit (`.subckt <name> p0 .. pn-1`), the units on their pins and internal nodes; diode
/// parameters under the ngspice names the live diode reads.
pub fn spice_subckt(net: &Network, name: &str) -> Vec<String> {
    let node = |k: usize| if k < net.npins { format!("p{k}") } else if k < net.npins + net.nodes { format!("i{}", k - net.npins) } else { "0".to_string() };
    let mut out = vec![format!(".subckt {name} {}", (0..net.npins).map(|k| format!("p{k}")).collect::<Vec<_>>().join(" "))];
    for (j, u) in net.units.iter().enumerate() {
        let n: Vec<String> = u.pins.iter().map(|&k| node(k)).collect();
        let f = |k: &str| u.p.get(k).and_then(|v| v.as_f64());
        match u.ty {
            "diode" | "led" => {
                let inst = ["area", "pj", "mult", "temp", "dtemp"];
                let mp: Vec<String> = u.p.iter().filter(|(k, _)| !inst.contains(&k.as_str())).filter_map(|(k, v)| v.as_f64().map(|x| format!("{k}={}", spnum(x)))).collect();
                out.push(format!(".model md{j} d({})", mp.join(" ")));
                let ip: Vec<String> = inst.iter().filter_map(|k| f(k).map(|x| format!("{}={}", if *k == "mult" { "m" } else { k }, spnum(x)))).collect();
                out.push(format!("d{j} {} {} md{j} {}", n[0], n[1], ip.join(" ")));
            }
            "res" => out.push(format!("r{j} {} {} {}", n[0], n[1], spnum(f("r").unwrap_or(1.0)))),
            "cap" => out.push(format!("c{j} {} {} {}", n[0], n[1], spnum(f("c").unwrap_or(0.0)))),
            "ind" => out.push(format!("l{j} {} {} {}", n[0], n[1], spnum(f("l").unwrap_or(0.0)))),
            "vdc" => out.push(format!("v{j} {} {} dc {}", n[0], n[1], spnum(f("v").unwrap_or(0.0)))),
            "idc" => out.push(format!("i{j} {} {} dc {}", n[1], n[0], spnum(f("i").unwrap_or(0.0)))),
            "vcvs" | "vccs" => {
                let l = if u.ty == "vcvs" { 'e' } else { 'g' };
                match u.p.get("poly").and_then(|v| v.as_array()) {
                    Some(c) => out.push(format!("{l}{j} {} {} poly(1) {} {} {}", n[0], n[1], n[2], n[3], poly_text(c))),
                    None => out.push(format!("{l}{j} {} {} {} {} {}", n[0], n[1], n[2], n[3], spnum(f(if l == 'e' { "gain" } else { "gm" }).unwrap_or(0.0)))),
                }
            }
            "bsrc" => {
                let ns = f("ns").unwrap_or(0.0) as usize;
                let base = n.len() - 2 * ns;
                for k in 0..ns {
                    out.push(format!("vs{j}_{k} {} {} dc 0", n[base + 2 * k], n[base + 2 * k + 1]));
                }
                let e = u.p.get("expr").and_then(|v| v.as_str()).unwrap_or("0");
                let e = expr_nodes(e, &n, j).replace("expl(", "exp(");
                let o = if u.p.get("out").and_then(|v| v.as_str()) == Some("v") { "v" } else { "i" };
                out.push(format!("b{j} {} {} {o}={e}", n[0], n[1]));
            }
            "vpulse" | "vsin" | "vpwl" => {
                let g = |k: &str, d: f64| f(k).unwrap_or(d);
                let (fun, t0) = match u.ty {
                    "vpulse" => (format!("pulse({} {} {} {} {} {} {})", spnum(g("v1", 0.0)), spnum(g("v2", 0.0)), spnum(g("delay", 0.0)), spnum(g("rise", 0.0)), spnum(g("fall", 0.0)), spnum(g("width", 1e30)), spnum(g("period", 1e30))), g("v1", 0.0)),
                    "vsin" if u.p.get("wave").and_then(|v| v.as_str()) == Some("exp") => {
                        (format!("exp({} {} {} {} {} {})", spnum(g("v1", 0.0)), spnum(g("v2", 0.0)), spnum(g("td1", 0.0)), spnum(g("tau1", 0.0)), spnum(g("td2", 0.0)), spnum(g("tau2", 0.0))), g("v1", 0.0))
                    }
                    "vsin" => (format!("sin({} {} {} {} {} {})", spnum(g("offset", 0.0)), spnum(g("amp", 0.0)), spnum(g("freq", 0.0)), spnum(g("delay", 0.0)), spnum(g("theta", 0.0)), spnum(g("phase", 0.0))), g("offset", 0.0)),
                    _ => {
                        let pts: Vec<String> = u.p.get("points").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|q| q.as_array()).flat_map(|q| q.iter().filter_map(|x| x.as_f64()).map(spnum).collect::<Vec<_>>()).collect()).unwrap_or_default();
                        let mut t = format!("pwl({})", pts.join(" "));
                        if let Some(r) = f("r") {
                            t += &format!(" r={}", spnum(r));
                        }
                        if let Some(d) = f("td") {
                            t += &format!(" td={}", spnum(d));
                        }
                        (t, 0.0)
                    }
                };
                out.push(format!("v{j} {} {} dc {} {fun}", n[0], n[1], spnum(f("dc").unwrap_or(t0))));
            }
            "vswitch" => {
                out.push(format!(".model sw{j} vswitch(ron={} roff={} von={} voff={})", spnum(f("ron").unwrap_or(1.0)), spnum(f("roff").unwrap_or(1e6)), spnum(f("von").unwrap_or(1.0)), spnum(f("voff").unwrap_or(0.0))));
                out.push(format!("s{j} {} {} {} {} sw{j}", n[0], n[1], n[2], n[3]));
            }
            "tline" => out.push(format!("t{j} {} {} {} {} z0={} td={}", n[0], n[1], n[2], n[3], spnum(f("z0").unwrap_or(50.0)), spnum(f("td").unwrap_or(1e-9)))),
            "npn" | "pnp" | "njf" | "pjf" => {
                let inst = ["area", "mult", "temp"];
                let mp: Vec<String> = u.p.iter().filter(|(k, _)| !inst.contains(&k.as_str())).filter_map(|(k, v)| v.as_f64().map(|x| format!("{k}={}", spnum(x)))).collect();
                out.push(format!(".model mq{j} {}({})", u.ty, mp.join(" ")));
                let ip: Vec<String> = inst.iter().filter_map(|k| f(k).map(|x| format!("{}={}", if *k == "mult" { "m" } else { k }, spnum(x)))).collect();
                let l = if u.ty.ends_with("jf") { 'j' } else { 'q' };
                out.push(format!("{l}{j} {} {} {} mq{j} {}", n[0], n[1], n[2], ip.join(" ")));
            }
            "cccs" | "ccvs" => {
                // the sense branch s+ -> s- is a 0 V source of its own
                let l = if u.ty == "cccs" { 'f' } else { 'h' };
                out.push(format!("vs{j} {} {} dc 0", n[2], n[3]));
                match u.p.get("poly").and_then(|v| v.as_array()) {
                    Some(c) => out.push(format!("{l}{j} {} {} poly(1) vs{j} {}", n[0], n[1], poly_text(c))),
                    None => out.push(format!("{l}{j} {} {} vs{j} {}", n[0], n[1], spnum(f(if l == 'f' { "gain" } else { "rt" }).unwrap_or(0.0)))),
                }
            }
            _ => {}
        }
    }
    out.push(".ends".into());
    out
}

/// A `bsrc` expression for ngspice: `v(k)` on the node of the unit's pin k, `i(s)` on its sense source `vs<j>_<s>`.
fn expr_nodes(e: &str, n: &[String], j: usize) -> String {
    let c: Vec<char> = e.chars().collect();
    let mut out = String::with_capacity(e.len() + 16);
    let mut i = 0;
    while i < c.len() {
        let is_ref = (c[i] == 'v' || c[i] == 'i') && c.get(i + 1) == Some(&'(') && (i == 0 || !(c[i - 1].is_ascii_alphanumeric() || c[i - 1] == '_'));
        if is_ref {
            if let Some(close) = c[i..].iter().position(|&x| x == ')').map(|k| i + k) {
                let inner: String = c[i + 2..close].iter().collect();
                let ks: Vec<usize> = inner.split(',').filter_map(|t| t.trim().parse().ok()).collect();
                if c[i] == 'v' {
                    let names: Vec<String> = ks.iter().map(|&k| n.get(k).cloned().unwrap_or_else(|| "0".into())).collect();
                    out.push_str(&format!("v({})", names.join(",")));
                } else {
                    out.push_str(&format!("i(vs{j}_{})", ks.first().copied().unwrap_or(0)));
                }
                i = close + 1;
                continue;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// POLY coefficients for ngspice, at least two (a constant alone is `c 0`).
fn poly_text(c: &[Value]) -> String {
    let mut v: Vec<String> = c.iter().filter_map(|x| x.as_f64()).map(spnum).collect();
    while v.len() < 2 {
        v.push("0".into());
    }
    v.join(" ")
}

/// Pin pairs (a < b) the check sweeps: pins joined through the network (any element), at most [`MAX_PAIRS`].
fn pairs(net: &Network) -> (Vec<(usize, usize)>, usize) {
    let total = net.npins + net.nodes + 1;
    let mut comp: Vec<usize> = (0..total).collect();
    fn root(c: &mut Vec<usize>, x: usize) -> usize {
        let mut r = x;
        while c[r] != r {
            r = c[r];
        }
        c[x] = r;
        r
    }
    for u in &net.units {
        for w in u.pins.windows(2) {
            let (a, b) = (root(&mut comp, w[0]), root(&mut comp, w[1]));
            comp[a] = b;
        }
    }
    let mut out = vec![];
    for a in 0..net.npins {
        for b in a + 1..net.npins {
            if root(&mut comp, a) == root(&mut comp, b) {
                out.push((a, b));
            }
        }
    }
    let all = out.len();
    out.truncate(MAX_PAIRS);
    (out, all)
}

/// The pairs a bench can drive: a pin an ideal voltage output holds against the circuit ground (a B / E source
/// `V(PF) = ...`, a laser's light output) cannot be the grounded pin of a pair (the bench would short the source, in the
/// vendor model as well): the pair is driven from that pin instead, or left out when both are held.
fn bench_pairs(net: &Network, prs: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    let gnd = net.npins + net.nodes;
    let held = |k: usize| net.units.iter().any(|u| {
        let v_out = matches!(u.ty, "vcvs" | "ccvs" | "vdc" | "vpulse" | "vsin" | "vpwl") || (u.ty == "bsrc" && u.p.get("out").and_then(|v| v.as_str()) == Some("v"));
        v_out && ((u.pins[0] == k && u.pins[1] == gnd) || (u.pins[1] == k && u.pins[0] == gnd))
    });
    prs.into_iter().map(|(a, b)| if held(b) && !held(a) { (b, a) } else { (a, b) }).filter(|&(_, b)| !held(b)).collect()
}

/// Result of [`check`]: worst DC and AC deviations and how much was compared.
#[derive(Clone, Debug, Default)]
pub struct Checked {
    pub dc: f64,
    pub ac: f64,
    pub pairs: usize,
    pub all_pairs: usize,
    pub vmax: f64,
    /// the pair and polarity of the worst DC point
    pub worst: String,
    /// the open pins' resistance to ground in the bench (0 = 1 GOhm)
    pub shunt: f64,
}

/// Run the vendor model and the network side by side in ngspice: for each pin pair a DC sweep of +-`vmax` through
/// [`BENCH_R`] (plus a fine one over +-3 V) and a zero-bias AC sweep 1 kHz to 100 MHz, all other pins open (1 GOhm).
pub fn check(rig: &mut PinRig, net: &Network, shunt: f64) -> Result<Checked, NgFail> {
    let bv: f64 = net.units.iter().filter(|u| u.ty == "diode" || u.ty == "led").filter_map(|u| u.p.get("bv").and_then(|v| v.as_f64())).filter(|x| x.is_finite() && *x > 0.0).sum();
    let vmax = (1.2 * bv + 3.0).clamp(5.0, 1500.0);
    let (prs, all) = pairs(net);
    let sub = spice_subckt(net, "md1_equiv_net");
    let mut out = Checked { pairs: prs.len(), all_pairs: all, vmax, ..Default::default() };
    let prs = bench_pairs(net, prs);
    out.pairs = prs.len();
    for (a, b) in prs {
        let mut src = sub.clone();
        let q: Vec<String> = (0..net.npins).map(|k| if k == b { "0".to_string() } else { format!("q{k}") }).collect();
        rig.nodes = (0..net.npins).map(|k| if k == b { "0".to_string() } else { format!("p{k}") }).collect();
        for k in (0..net.npins).filter(|&k| k != b) {
            // 1 GOhm (the live engine's open pin): 1 TOhm left a node held only by junctions of IS 1e-20 A singular
            src.push(format!("rlp{k} p{k} 0 {}", spnum(shunt)));
            src.push(format!("rlq{k} q{k} 0 {}", spnum(shunt)));
        }
        src.push(format!("xeq {} md1_equiv_net", q.join(" ")));
        let ac_src = |ac: bool| -> Vec<String> {
            let mut s = src.clone();
            s.push(format!("v1 s 0 dc 0{}", if ac { " ac 1" } else { "" }));
            s.push("vmp s sp 0".into());
            s.push(format!("rbp sp p{a} {BENCH_R}"));
            s.push("e1 t 0 s 0 1".into());
            s.push("vmq t tq 0".into());
            s.push(format!("rbq tq q{a} {BENCH_R}"));
            s
        };
        for (lo, hi, step) in [(-vmax, vmax, vmax / 200.0), (-3.0, 3.0, 0.01)] {
            let p = rig.run("network dc", &ac_src(false), &format!(".dc v1 {} {} {}", spnum(lo), spnum(hi), spnum(step)))?;
            let (Some(ip), Some(iq)) = (p.get("i(vmp)"), p.get("i(vmq)")) else { return Err(nofail("no i(vmp) / i(vmq) in the network DC sweep")) };
            let imax = ip.iter().fold(0.0_f64, |m, x| m.max(x.abs()));
            for (k, (x, y)) in ip.iter().zip(iq).enumerate() {
                let e = (y - x).abs() / (x.abs() + 1e-9 + 1e-6 * imax);
                if e > out.dc {
                    out.dc = e;
                    out.worst = format!("pins {}-{} at {:.3} V", a + 1, b + 1, p.x.get(k).copied().unwrap_or(0.0));
                }
            }
        }
        let p = rig.run("network ac", &ac_src(true), ".ac dec 2 1k 100meg")?;
        let (Some(ip), Some(iq)) = (p.cget("i(vmp)"), p.cget("i(vmq)")) else { return Err(nofail("no i(vmp) / i(vmq) in the network AC sweep")) };
        let mag = |c: &(f64, f64)| (c.0 * c.0 + c.1 * c.1).sqrt();
        let imax = ip.iter().map(mag).fold(0.0_f64, f64::max);
        for (x, y) in ip.iter().zip(iq) {
            let d = mag(&(y.0 - x.0, y.1 - x.1));
            out.ac = out.ac.max(d / (mag(x) + 1e-3 * imax + 1e-15));
        }
        // a network with a time function (a ripple source, a B source of `time`): the transient too, 5 V on the pair
        if let Some(stop) = time_span(net) {
            let mut s = ac_src(false);
            let k = s.len() - 6;
            s[k] = "v1 s 0 dc 5".into();
            let p = rig.run("network tran", &s, &format!(".tran {} {}", spnum(stop / 2000.0), spnum(stop)))?;
            let mut names = vec![("i(vmp)".to_string(), "i(vmq)".to_string())];
            names.extend((0..net.npins).filter(|&k| k != b).map(|k| (format!("v(p{k})"), format!("v(q{k})"))));
            for (np, nq) in names {
                let (Some(xp), Some(xq)) = (p.get(&np), p.get(&nq)) else { return Err(nofail("no pin vectors in the network transient")) };
                let m = xp.iter().fold(0.0_f64, |m, x| m.max(x.abs()));
                for (k, (x, y)) in xp.iter().zip(xq).enumerate() {
                    let e = (y - x).abs() / (x.abs() + 1e-9 + 1e-3 * m);
                    if e > out.dc {
                        out.dc = e;
                        out.worst = format!("pins {}-{}, {np} at {:.3e} s of a 5 V transient", a + 1, b + 1, p.x.get(k).copied().unwrap_or(0.0));
                    }
                }
            }
        }
    }
    rig.nodes = vec!["0".into(); net.npins];
    Ok(out)
}

/// The transient span of a network with a time function: five periods of its slowest source (a PWL: its last point and as
/// long again), 20 us for a B source of `time`; None for a network without one.
fn time_span(net: &Network) -> Option<f64> {
    let mut span: Option<f64> = None;
    for u in &net.units {
        let f = |k: &str| u.p.get(k).and_then(|v| v.as_f64());
        let t = match u.ty {
            "vpulse" => f("period").filter(|p| *p < 1e20).map(|p| 5.0 * p + f("delay").unwrap_or(0.0)).or_else(|| Some(2.0 * (f("delay").unwrap_or(0.0) + f("rise").unwrap_or(0.0) + f("fall").unwrap_or(0.0) + f("width").filter(|w| *w < 1e20).unwrap_or(0.0)))),
            "vsin" if u.p.get("wave").and_then(|v| v.as_str()) == Some("exp") => Some(2.0 * (f("td2").unwrap_or(0.0) + 3.0 * f("tau2").unwrap_or(0.0))),
            "vsin" => f("freq").map(|fr| 5.0 / fr + f("delay").unwrap_or(0.0)),
            "vpwl" => u.p.get("points").and_then(|v| v.as_array()).and_then(|a| a.last()).and_then(|q| q.get(0)).and_then(|t| t.as_f64()).map(|t| 2.0 * t + f("td").unwrap_or(0.0)),
            "bsrc" if u.p.get("expr").and_then(|v| v.as_str()).is_some_and(|e| e.contains("time")) => Some(20e-6),
            _ => None,
        };
        if let Some(t) = t.filter(|t| t.is_finite() && *t > 0.0) {
            span = Some(span.map_or(t, |s: f64| s.max(t)));
        }
    }
    span.map(|s| s.clamp(1e-6, 10e-3))
}

/// The network family: translate, check against the vendor model, and the record. Ok(None) with `why` when the subcircuit
/// is not a network of live primitives or the check does not agree.
pub fn try_network(job: &EquivJob, rig: &mut PinRig, names: &[String], why: &mut Option<String>) -> Result<Option<EquivOut>, NgFail> {
    // the retry of a job whose ngspice died or hung (equiv.rs retry_as_nport) goes straight to the N-port
    if job.mode == "nport" {
        return Ok(None);
    }
    let net = match translate_in(rig.deck, &rig.model, &job.kind, rig.mode == crate::ng::Mode::Ltpsa) {
        Ok(n) => n,
        Err(m) => {
            // the reason is worth a word on diode parts only (an op-amp is not expected to be a diode network)
            if matches!(job.kind.as_str(), "diode" | "schottky" | "zener" | "led" | "tvs") {
                *why = Some(format!("network: {m}"));
            }
            return Ok(None);
        }
    };
    if net.npins != names.len() {
        *why = Some(format!("network: {} pins in the deck, {} in the catalog", net.npins, names.len()));
        return Ok(None);
    }
    let mut c = match check(rig, &net, 1e9) {
        Ok(c) => c,
        Err(e) => {
            if e.fatal || rig.dead {
                return Err(e);
            }
            *why = Some(format!("network-run: {}", e.message.chars().take(160).collect::<String>()));
            return Ok(None);
        }
    };
    // a node held only by junctions of tiny IS (Wurth's RGB LEDs, IS 1e-20 A) and 1 GOhm is all but floating: ngspice's
    // two copies then stop at points that differ by 1e-7 A. The same comparison with the open pins on 1 MOhm says whether
    // the networks differ
    if c.dc > MAX_DC_ERR || c.ac > MAX_AC_ERR {
        if let Ok(c2) = check(rig, &net, 1e6) {
            if c2.dc <= MAX_DC_ERR && c2.ac <= MAX_AC_ERR {
                c = Checked { shunt: 1e6, ..c2 };
            }
        } else if rig.dead {
            return Err(nofail("ngspice died in the network check"));
        }
    }
    if c.dc > MAX_DC_ERR || c.ac > MAX_AC_ERR {
        *why = Some(format!("network-mismatch: the translated network is off the vendor model by {:.2} % (DC, {}) / {:.2} % (AC)", c.dc * 100.0, c.worst, c.ac * 100.0));
        return Ok(None);
    }
    if let Err(m) = engine_smoke(&net, names) {
        *why = Some(format!("network-live: {m}"));
        return Ok(None);
    }
    let shape = structure(&net, names);
    let mut how = format!(
        "{shape}: the vendor's own network ({} element{}{}), diodes on their vendor .model cards; in ngspice it matches the vendor model within {} DC (every pin pair, +-{} V) and {} AC (zero bias, 1 kHz to 100 MHz)",
        net.units.len(),
        if net.units.len() == 1 { "" } else { "s" },
        if net.nodes > 0 { format!(", {} internal node{}", net.nodes, if net.nodes == 1 { "" } else { "s" }) } else { String::new() },
        pct(c.dc),
        fmt_v(c.vmax),
        pct(c.ac)
    );
    if c.pairs < c.all_pairs {
        how += &format!(" ({} of {} pin pairs checked)", c.pairs, c.all_pairs);
    }
    if c.shunt == 1e6 {
        how += " (compared with the open pins on 1 MOhm: on 1 GOhm a node held only by its junctions floats)";
    }
    if !net.notes.is_empty() {
        how += &format!("; {}", net.notes.join("; "));
    }
    Ok(Some(EquivOut {
        id: job.id.clone(),
        mpn: job.mpn.clone(),
        kind: job.kind.clone(),
        status: "fit".into(),
        family: "network".into(),
        equiv: Some(equiv_value(&net)),
        err: sig(c.dc),
        max: sig(c.ac),
        band: (0.0, 0.0),
        how,
        ..Default::default()
    }))
}

/// The record in the live engine (bs-engine, the code of the WASM live view): the operating point of each of up to six
/// connected pin pairs at +-2 V through 1 kOhm, the other pins on 1 MOhm. Err names the first that fails.
pub fn engine_smoke(net: &Network, names: &[String]) -> Result<(), String> {
    let equiv = equiv_value(net);
    let pinout: Vec<String> = (0..net.npins).map(|k| format!("P{k}:l")).collect();
    let (prs, _) = pairs(net);
    let prs = bench_pairs(net, prs);
    for &(a, b) in prs.iter().take(6) {
        for v in [2.0, -2.0] {
            // parts on grid points of their own, nets by label; pin b on ground
            let mut parts: Vec<Value> = vec![];
            let mut labels: Vec<Value> = vec![];
            let pin_net = |k: usize| if k == a { "PA".to_string() } else if k == b { "0".to_string() } else { format!("Q{k}") };
            let mut x = 0;
            let mut place = |id: &str, ty: &str, nets: Vec<String>, p: Value, parts: &mut Vec<Value>, labels: &mut Vec<Value>| {
                let mut pins = vec![];
                for n in &nets {
                    x += 2;
                    let pt = json!([x, 0]);
                    if n == "0" {
                        parts.push(json!({"id": format!("G{x}"), "type": "gnd", "pins": [pt.clone()]}));
                    } else {
                        labels.push(json!({"name": n, "at": pt.clone()}));
                    }
                    pins.push(pt);
                }
                parts.push(json!({"id": id, "type": ty, "pins": pins, "p": p}));
            };
            place("V1", "vdc", vec!["IN".into(), "0".into()], json!({"v": v}), &mut parts, &mut labels);
            place("R1", "res", vec!["IN".into(), "PA".into()], json!({"r": 1000.0}), &mut parts, &mut labels);
            place("U", "subckt", (0..net.npins).map(pin_net).collect(), json!({"pinout": pinout.join(" "), "model": "EQUIV", "equiv": equiv}), &mut parts, &mut labels);
            for k in (0..net.npins).filter(|&k| k != a && k != b) {
                place(&format!("RL{k}"), "res", vec![format!("Q{k}"), "0".into()], json!({"r": 1e6}), &mut parts, &mut labels);
            }
            let doc = json!({"bsc": 1, "name": "network smoke", "parts": parts, "wires": [], "labels": labels});
            let pin = |k: usize| names.get(k).cloned().unwrap_or_else(|| (k + 1).to_string());
            let c = bs_engine::load(&doc.to_string()).map_err(|d| format!("the live engine refuses the record: {}", d.first().map(|d| d.message.clone()).unwrap_or_default()))?;
            let op = bs_engine::analysis::op(&c).map_err(|d| format!("the live engine finds no operating point with {v} V on pins {}-{}: {}", pin(a), pin(b), d.first().map(|d| d.message.chars().take(120).collect::<String>()).unwrap_or_default()))?;
            if op.node_v.iter().any(|x| !x.is_finite()) {
                return Err(format!("the live engine's operating point with {v} V on pins {}-{} is not finite", pin(a), pin(b)));
            }
        }
    }
    Ok(())
}

fn pct(x: f64) -> String {
    if x < 1e-4 {
        "0.01 %".to_string()
    } else {
        format!("{:.2} %", x * 100.0)
    }
}

fn fmt_v(v: f64) -> String {
    if v >= 100.0 {
        format!("{v:.0}")
    } else {
        format!("{v:.1}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deck(text: &str) -> Deck {
        let mut d = Deck::default();
        for l in text.lines() {
            d.push(l, None);
        }
        d
    }

    const MODEL: &str = ".model DS D(IS=2.5n N=1.06 RS=1.6 BV=30 IBV=10u CJO=10p M=0.33 TT=5n)";

    #[test]
    fn a_dual_diode_becomes_two_engine_diodes_on_its_pins() {
        // BAT54C: anodes 1 and 2, common cathode 3
        let d = deck(&format!(".subckt BAT54C 1 2 3\nD1 1 3 DS\nD2 2 3 DS\n{MODEL}\n.ends\n"));
        let n = translate(&d, "BAT54C", "schottky").unwrap();
        assert_eq!(n.units.len(), 2);
        assert_eq!((n.units[0].ty, n.units[0].pins.clone(), n.units[1].pins.clone(), n.nodes), ("diode", vec![0, 2], vec![1, 2], 0));
        assert_eq!(n.units[0].p["is"], json!(2.5e-9));
        assert_eq!(n.units[0].p["bv"], json!(30.0));
        assert_eq!(structure(&n, &["1".into(), "2".into(), "3".into()]), "2 diodes, common cathode (1 and 2 to 3)");
        // and the live engine runs it (an operating point in every pin pair at +-2 V)
        engine_smoke(&n, &["1".into(), "2".into(), "3".into()]).unwrap();
        // FC >= 1 runs as Berkeley's 0.95 (ngspice's capacitance is infinite from VJ on), with a note
        let fc = deck(".subckt F 1 2 3\nD1 1 3 DF\nD2 2 3 DF\n.model DF D(IS=1n CJO=1p VJ=0.1 FC=1)\n.ends\n");
        let nf = translate(&fc, "F", "diode").unwrap();
        assert_eq!(nf.units[0].p["fc"], json!(0.95));
        assert!(nf.notes[0].contains("FC = 1 runs as 0.95"), "{:?}", nf.notes);
        // BAT54S series, BAT54A common anode
        let s = translate(&deck(&format!(".subckt S 1 2 3\nD1 1 3 DS\nD2 3 2 DS\n{MODEL}\n.ends\n")), "S", "diode").unwrap();
        assert_eq!(structure(&s, &["1".into(), "2".into(), "3".into()]), "2 diodes in series (1 to 3 to 2)");
        let a = translate(&deck(&format!(".subckt A 1 2 3\nD1 3 1 DS\nD2 3 2 DS\n{MODEL}\n.ends\n")), "A", "diode").unwrap();
        assert_eq!(structure(&a, &["1".into(), "2".into(), "3".into()]), "2 diodes, common anode (3 to 1 and 2)");
    }

    #[test]
    fn series_resistors_internal_nodes_nested_subcircuits_and_parameters_translate() {
        let d = deck(&format!(
            ".param rr=2\n.subckt CELL a k params: rs=1\nR1 a x {{rs*rr}}\nD1 x k DS 2 m=3\nC1 a k 1p\n.ends\n.subckt BR AC1 AC2 P N\nX1 AC1 P CELL rs=0.5\nX2 AC2 P CELL\nX3 N AC1 CELL\nX4 N AC2 CELL\nV9 N N2 0\nL1 N2 N 1n\n{MODEL}\n.ends\n"
        ));
        let n = translate(&d, "BR", "diode").unwrap();
        // 4 cells of R + D + C, the 0 V source joins N2 to N, the inductor on one node drops
        assert_eq!(n.units.len(), 12, "{:?}", n.units);
        assert_eq!(n.nodes, 4);
        let r: Vec<f64> = n.units.iter().filter(|u| u.ty == "res").map(|u| u.p["r"].as_f64().unwrap()).collect();
        assert_eq!(r, vec![1.0, 2.0, 2.0, 2.0]);
        let d0 = n.units.iter().find(|u| u.ty == "diode").unwrap();
        assert_eq!((d0.p["area"].as_f64(), d0.p["mult"].as_f64(), d0.pins[1]), (Some(2.0), Some(3.0), 2));
        assert_eq!(structure(&n, &["AC1".into(), "AC2".into(), "P".into(), "N".into()]), "bridge rectifier (AC AC1 and AC2, + P, - N), with 4 R, 4 C");
    }

    #[test]
    fn a_polynomial_value_source_becomes_a_poly_vccs_and_behavioural_parts_are_refused() {
        // Nexperia BAT54CTB: a leakage G of v(3,1) with a temperature factor (1 at 25 C, a constant at 27 C)
        let d = deck(&format!(
            ".subckt TB 1 2 3\n.param vc0=1.25e-8 vc1=1.829e-9 vc2=4.99e-11 tc1=0.1 tc2=0.04\nd1 1 3 DS\ng1 3 1 value = {{(vc0+vc1*v(3,1)+vc2*v(3,1)*v(3,1))*(1.0+tc1*(temp-25)*exp(tc2*(temp-25)))}}\n{MODEL}\n.ends\n"
        ));
        let n = translate(&d, "TB", "schottky").unwrap();
        let g = n.units.iter().find(|u| u.ty == "vccs").unwrap();
        assert_eq!(g.pins, vec![2, 0, 2, 0]);
        let k = 1.0 + 0.1 * 2.0 * (0.04_f64 * 2.0).exp();
        let c: Vec<f64> = g.p["poly"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        for (a, b) in c.iter().zip([1.25e-8 * k, 1.829e-9 * k, 4.99e-11 * k]) {
            assert!((a / b - 1.0).abs() < 1e-12, "{c:?}");
        }
        // a B source linear in v(1) (against the ground) is a vccs; a tube's 3/2 power law is not a polynomial
        let b = deck(&format!(".subckt B 1 2 3\nD1 1 3 DS\nB1 3 2 I=v(1)*1m\n{MODEL}\n.ends\n"));
        let nb = translate(&b, "B", "diode").unwrap();
        assert_eq!((nb.units[1].ty, nb.units[1].pins.clone(), nb.units[1].p["gm"].as_f64()), ("vccs", vec![2, 1, 0, 3], Some(1e-3)));
        let tube = deck(&format!(".subckt T a k\nD1 a x DS\nB1 x k i = ((uramp(v(x, k)))^1.5)/2133.33\n{MODEL}\n.ends\n"));
        let nt = translate(&tube, "T", "diode").unwrap();
        assert_eq!((nt.units[1].ty, nt.units[1].pins.clone()), ("bsrc", vec![2, 1, 2, 1]));
        assert_eq!(nt.units[1].p["expr"], json!("((max(v(2,3),0e0))^1.5e0)/2.13333e3"));
        engine_smoke(&nt, &["a".into(), "k".into()]).unwrap();
        // the ground inside the model is pin n + nodes; a current-controlled source senses its V source through a sense branch
        let gnd = deck(&format!(".subckt G 1 2 3\nD1 1 0 DS\nD2 2 x DS\nVS x 3 0\nF1 3 1 VS 2\n{MODEL}\n.ends\n"));
        let ng = translate(&gnd, "G", "diode").unwrap();
        let f = ng.units.iter().find(|u| u.ty == "cccs").unwrap();
        assert_eq!((ng.units[0].pins.clone(), f.pins[0], f.pins[1], f.p["gain"].as_f64()), (vec![0, 3 + ng.nodes], 2, 0, Some(2.0)));
        // the sense branch runs from x (the diode's cathode) to a node of its own, and a 0 V source from there to pin 3
        let v = ng.units.iter().find(|u| u.ty == "vdc").unwrap();
        assert_eq!((f.pins[2], f.pins[3], v.pins[0], v.pins[1]), (ng.units[1].pins[1], v.pins[0], f.pins[3], 2));
    }

    /// V4: the behavioural elements MD1 left as N-ports translate to bs-engine parts, each written back for ngspice as the
    /// vendor wrote it (the ngspice check runs the two side by side).
    #[test]
    fn behavioural_sources_funcs_tables_polys_waves_transistors_and_switches_translate() {
        let d = deck(&format!(
            ".func lin(x, k) {{k*x}}\n.subckt Z 1 2 3\n.param g0=2m\n.func sq(a) {{a*a}}\nD1 1 2 DS\n\
             G1 2 3 VALUE={{ {{g0}}*tanh(lin(V(1,2), 3)) + sq(V(3)) }}\n\
             E2 4 0 TABLE {{V(1)}} = (0,0) (1,2) (2,3)\nR4 4 0 1k\n\
             G3 1 3 POLY(2) 1 2 3 0 0 1m 2m 0.5m\n\
             VR 5 3 DC 0 PULSE -0.68 0.02 51NS 0.2US 0.2US 4.6US 5US\nF1 1 2 VR -1.25\nD5 5 2 DS\n\
             Q1 1 2 3 QN 2\nS1 1 3 2 0 SMOD\n\
             .model QN NPN(IS=1e-15 BF=150 VAF=50)\n.model SMOD SW(VT=1 RON=0.01 ROFF=1e6)\n{MODEL}\n.ends\n"
        ));
        let n = translate(&d, "Z", "diode").unwrap();
        let by = |t: &str| n.units.iter().filter(|u| u.ty == t).collect::<Vec<_>>();
        let b = by("bsrc");
        assert_eq!(b.len(), 4, "{:?}", n.units);
        // the .func calls written out and the {g0} group evaluated
        assert_eq!(b[0].p["expr"], json!("((2e-3)*tanh(((3e0)*(v(2,3))))+((v(4))*(v(4))))"));
        assert_eq!(b[0].pins, vec![1, 2, 0, 1, 2]);
        // the TABLE holds its end values (PSpice), the POLY(2) is the monomials in ngspice's order
        assert!(b[1].p["expr"].as_str().unwrap().starts_with("pwl(min(max((v(2)),0e0),2e0),"), "{}", b[1].p["expr"]);
        assert_eq!(b[2].p["expr"], json!("(1e-3)*v(2,3)+(2e-3)*v(4,5)+(5e-4)*v(2,3)*v(2,3)"));
        // the switch without hysteresis
        assert_eq!(b[3].p["expr"], json!("v(2,3)/((v(4,5)>1e0)?1e-2:1e6)"));
        // the sensed ripple source: the F's sense branch, then the pulse on its own node with its DC value
        let w = by("vpulse");
        assert_eq!((w.len(), w[0].p["v1"].as_f64(), w[0].p["dc"].as_f64(), w[0].p["period"].as_f64()), (1, Some(-0.68), Some(0.0), Some(5e-6)));
        let q = by("npn");
        assert_eq!((q.len(), q[0].pins.clone(), q[0].p["bf"].as_f64(), q[0].p["area"].as_f64()), (1, vec![0, 1, 2], Some(150.0), Some(2.0)));
        // the ngspice text of the network carries every element as it reads
        let sub = spice_subckt(&n, "x").join("\n");
        for want in ["pulse(-6.8e-1 2e-2 5.1e-8 2e-7 2e-7 4.6e-6 5e-6)", "npn(", "dc 0e0"] {
            assert!(sub.contains(want), "{want} in\n{sub}");
        }
        // what still has no live part is named
        let lap = deck(&format!(".subckt L 1 2\nD1 1 2 DS\nE1 3 0 LAPLACE {{V(1)}} {{1/(1+s)}}\nR1 3 2 1k\n{MODEL}\n.ends\n"));
        assert!(translate(&lap, "L", "diode").unwrap_err().contains("LAPLACE"));
        let dd = deck(&format!(".subckt L 1 2\nD1 1 2 DS\nB1 1 2 I=ddt(V(1))*1n\n{MODEL}\n.ends\n"));
        assert!(translate(&dd, "L", "diode").unwrap_err().contains("ddt"));
    }
}
