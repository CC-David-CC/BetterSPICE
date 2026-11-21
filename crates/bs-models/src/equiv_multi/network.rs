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
}

/// The circuit ground inside a model (node `0`, or `gnd` when no pin is called that).
const GND_NODE: &str = "<gnd>";

struct Flat<'a> {
    lib: &'a Lib,
    els: Vec<El>,
    globals: Vec<String>,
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

    fn walk(&mut self, name: &str, map: &HashMap<String, String>, env: &HashMap<String, f64>, prefix: &str, scope: &[String], depth: usize) -> Result<(), String> {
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
        for l in &sub.body {
            let toks = crate::deck::inst_tokens(l);
            let Some(first) = toks.first() else { continue };
            if first.starts_with('.') {
                let d = first.to_ascii_lowercase();
                if matches!(d.as_str(), ".param" | ".ic" | ".nodeset" | ".options" | ".option" | ".temp" | ".end") {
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
                    let x = self.rcl(letter, &toks[3..], &env, &scope)?;
                    self.els.push(match letter {
                        'r' => El::R { a, b, r: x },
                        'c' => El::C { a, b, c: x },
                        _ => El::L { a, b, l: x },
                    });
                }
                'i' => {
                    need(4)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest: Vec<String> = toks[3..].iter().filter(|t| !t.eq_ignore_ascii_case("dc")).cloned().collect();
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
                        if t.contains('(') || t.starts_with("pulse") || t.starts_with("sin") || t.starts_with("pwl") || t.starts_with("exp") {
                            return Err(format!("a time-varying source `{l}`"));
                        }
                        v = eval(&rest[k], &env).map_err(|_| format!("source value `{}`", rest[k]))?;
                        k += 1;
                    }
                    self.els.push(El::V { name: format!("{prefix}{}", toks[0].to_ascii_lowercase()), a, b, v });
                }
                'e' | 'g' => {
                    need(4)?;
                    let ty = if letter == 'e' { "vcvs" } else { "vccs" };
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = &toks[3..];
                    let r0 = rest[0].to_ascii_lowercase();
                    let (c, d, poly) = if r0 == "value" || r0.starts_with("value=") || r0.starts_with('{') {
                        let txt = if r0 == "value" { rest.get(1..).map(|x| x.join(" ")).unwrap_or_default() } else { rest.join(" ") };
                        let txt = txt.trim_start_matches(|c: char| c.is_ascii_alphabetic()).trim_start_matches('=').trim().to_string();
                        let txt = if txt.is_empty() { rest.get(1..).map(|x| x.join(" ")).unwrap_or_default().trim_start_matches('=').trim().to_string() } else { txt };
                        self.poly_expr(&txt, &env, map, prefix)?
                    } else if r0.starts_with("poly") {
                        if !(r0 == "poly(1)" || r0 == "poly" && rest.get(1).is_some_and(|t| t == "(1)" || t == "1")) {
                            return Err(format!("a {} of more than one control", letter.to_ascii_uppercase()));
                        }
                        let k0 = if r0 == "poly(1)" { 1 } else { 2 };
                        let n = rest.get(k0..k0 + 2).ok_or("POLY(1) without control nodes")?;
                        let (c, d) = (self.node(&n[0], map, prefix)?, self.node(&n[1], map, prefix)?);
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
                    // F / H n+ n- Vname gain, or POLY(1) Vname p0 p1 ...
                    need(5)?;
                    let ty = if letter == 'f' { "cccs" } else { "ccvs" };
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = &toks[3..];
                    let r0 = rest[0].to_ascii_lowercase();
                    let (vname, poly) = if r0.starts_with("poly") {
                        let k0 = if r0 == "poly(1)" { 1 } else if rest.get(1).is_some_and(|t| t == "(1)" || t == "1") { 2 } else { return Err(format!("a {} of more than one control", letter.to_ascii_uppercase())) };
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
                    // B n+ n- I={expr} or V={expr}: a polynomial of one control voltage
                    need(4)?;
                    let (a, b) = (self.node(&toks[1], map, prefix)?, self.node(&toks[2], map, prefix)?);
                    let rest = toks[3..].join(" ");
                    let low = rest.trim().to_ascii_lowercase();
                    let (ty, expr) = if let Some(e) = low.strip_prefix("i=").or_else(|| low.strip_prefix("i =")) {
                        ("vccs", e.to_string())
                    } else if let Some(e) = low.strip_prefix("v=").or_else(|| low.strip_prefix("v =")) {
                        ("vcvs", e.to_string())
                    } else {
                        return Err(format!("the element `{}` (B cards have no live part here)", shorten(l)));
                    };
                    let (c, d, poly) = self.poly_expr(&expr, &env, map, prefix).map_err(|m| format!("the element `{}` (B cards have no live part here: {m})", shorten(l)))?;
                    self.els.push(El::Ctl { ty, a, b, c, d, poly });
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
                    self.walk(&subname, &cmap, &cenv, &cp, &scope, depth + 1)?;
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
    let lib = read_deck(deck);
    let name = model.to_ascii_lowercase();
    let sub = lib.subs.get(&name).ok_or_else(|| format!("no .subckt {model} in the deck"))?;
    let pins: Vec<String> = sub.pins.iter().map(|p| p.to_ascii_lowercase()).collect();
    let globals: Vec<String> = lib.globals.iter().filter(|l| l.to_ascii_lowercase().starts_with(".global")).flat_map(|l| l.split_whitespace().skip(1).map(|s| s.to_ascii_lowercase()).collect::<Vec<_>>()).collect();
    let mut f = Flat { lib: &lib, els: vec![], globals };
    let mut env = f.global_env();
    for p in &sub.params {
        if let Some(v) = &p.value {
            if let Ok(x) = eval(v, &env) {
                env.insert(p.key.clone(), x);
            }
        }
    }
    let map: HashMap<String, String> = pins.iter().map(|p| (p.clone(), format!("pin:{p}"))).collect();
    f.walk(&name, &map, &env, "", &[], 0)?;
    if !f.els.iter().any(|e| matches!(e, El::D { .. })) {
        return Err("the subcircuit has no diode".into());
    }
    // the sources a current-controlled source senses: each becomes the sense branch (0 V) of its F / H, with the source's
    // own voltage after it on a node of its own
    let sensed: HashSet<String> = f.els.iter().filter_map(|e| if let El::Cc { vname, .. } = e { Some(vname.clone()) } else { None }).collect();
    let mut vsrc: HashMap<String, (String, String, f64)> = HashMap::new();
    for e in &f.els {
        if let El::V { name, a, b, v } = e {
            if sensed.contains(name) {
                vsrc.insert(name.clone(), (a.clone(), b.clone(), *v));
            }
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
    let mut tails: Vec<(String, String, String, f64)> = vec![];
    let mut count: HashMap<String, usize> = HashMap::new();
    for e in keep {
        let num = |x: f64| json!(x);
        let (ty, p, nodes, dm): (&'static str, Map<String, Value>, Vec<usize>, Option<String>) = match e {
            El::D { a, k, model, inst, scope, env } => {
                let (mtype, params) = f.model_params(&model, &scope, 0)?;
                if mtype != "D" {
                    return Err(format!("diode {model} has a .model of type {mtype}"));
                }
                if crate::map::numeric(&params, &env).ok().and_then(|m| m.get("fc").copied()).is_some_and(|fc| fc >= 1.0) {
                    return Err(format!("diode model {model} has FC >= 1 (an infinite junction capacitance in forward bias: the live diode has no operating point there)"));
                }
                let m = crate::map::map_model("D", if kind == "led" { "led" } else { "diode" }, &params, &env);
                if m.class == "accurate-only" || m.ty.is_empty() {
                    return Err(format!("diode model {model}: {}", m.note));
                }
                if !m.note.is_empty() && m.class != "exact" && !cards.iter().any(|(n, _)| *n == model) {
                    net.notes.push(format!("{model}: {}", m.note.trim_end_matches('.')));
                }
                cards.push((model.clone(), m.note.clone()));
                let mut p: Map<String, Value> = m.params.iter().map(|(k, v)| (k.clone(), num(*v))).collect();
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
            El::R { a, b, r } => {
                if r < 0.0 {
                    return Err(format!("a negative resistance ({r} Ohm)"));
                }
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
            El::Cc { ty, a, b, vname, mut poly } => {
                while poly.len() > 1 && *poly.last().unwrap() == 0.0 {
                    poly.pop();
                }
                let (va, vb, vv) = vsrc[&vname].clone();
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
                tails.push((vname.clone(), to.clone(), vb, vv));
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
    for (_, from, to, v) in tails {
        let (a, b) = (idx(&mut uf, &from), idx(&mut uf, &to));
        net.units.push(NetUnit { ty: "vdc", p: Map::from_iter([("v".to_string(), json!(v))]), pins: vec![a, b] });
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
    for (t, w) in [("res", "R"), ("cap", "C"), ("ind", "L"), ("vdc", "V"), ("vccs", "G"), ("vcvs", "E")] {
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
    }
    rig.nodes = vec!["0".into(); net.npins];
    Ok(out)
}

/// The network family: translate, check against the vendor model, and the record. Ok(None) with `why` when the subcircuit
/// is not a network of live primitives or the check does not agree.
pub fn try_network(job: &EquivJob, rig: &mut PinRig, names: &[String], why: &mut Option<String>) -> Result<Option<EquivOut>, NgFail> {
    // the retry of a job whose ngspice died or hung (equiv.rs retry_as_nport) goes straight to the N-port
    if job.mode == "nport" {
        return Ok(None);
    }
    let net = match translate(rig.deck, &rig.model, &job.kind) {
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
        // FC >= 1 is refused: the live diode has no operating point in forward bias there
        let fc = deck(".subckt F 1 2 3\nD1 1 3 DF\nD2 2 3 DF\n.model DF D(IS=1n CJO=1p VJ=0.1 FC=1)\n.ends\n");
        assert!(translate(&fc, "F", "diode").unwrap_err().contains("FC >= 1"));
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
        assert!(translate(&tube, "T", "diode").unwrap_err().contains("B cards"));
        // the ground inside the model is pin n + nodes; a current-controlled source senses its V source through a sense branch
        let gnd = deck(&format!(".subckt G 1 2 3\nD1 1 0 DS\nD2 2 x DS\nVS x 3 0\nF1 3 1 VS 2\n{MODEL}\n.ends\n"));
        let ng = translate(&gnd, "G", "diode").unwrap();
        let f = ng.units.iter().find(|u| u.ty == "cccs").unwrap();
        assert_eq!((ng.units[0].pins.clone(), f.pins[0], f.pins[1], f.p["gain"].as_f64()), (vec![0, 3 + ng.nodes], 2, 0, Some(2.0)));
        // the sense branch runs from x (the diode's cathode) to a node of its own, and a 0 V source from there to pin 3
        let v = ng.units.iter().find(|u| u.ty == "vdc").unwrap();
        assert_eq!((f.pins[2], f.pins[3], v.pins[0], v.pins[1]), (ng.units[1].pins[1], v.pins[0], f.pins[3], 2));
    }
}
