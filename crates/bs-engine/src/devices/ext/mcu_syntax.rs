//! The Arduino-flavoured surface of the MCU language (docs/MCU_PERIPHERALS.md, "Arduino style").
//!
//! There is no second runtime. `lower` turns a program written with braces, `setup()` / `loop()`,
//! `digitalWrite(PIN, HIGH)`, `analogRead(PIN)`, `fn name(a) { ... }`, `every(50us) { ... }`,
//! `on(BTN, FALLING) { ... }` and friends into the line-based text that `mcu_lang::compile` already
//! understands. Every lowered line remembers the source line and column of its tokens, so errors and
//! run-time messages name the line the user wrote.
//!
//! The old line-based statements (`LED on`, `wait 10ms`, `loop` ... `end`, `pin LED out`) stay legal
//! inside a program in the new style: a statement this module does not know is passed on unchanged
//! (only its expressions are rewritten).
//!
//! Decisions:
//! - Pin roles come from `pin` declarations, `const LED = PA5`, `pinMode(...)` and from how a pin is
//!   used (`analogRead(P)` makes P an analog input). A pin used two ways is an error.
//! - A pin has one PWM frequency, fixed where it is first declared or used: `pwm(P, 25kHz, d)` with a
//!   number, never an expression.
//! - A user function is inlined at each call (the language has no call stack). A `return` must be the
//!   last statement of its branch, a function cannot call itself, and calls in `while` conditions or
//!   `else if` conditions are refused with a sentence that says what to write instead.
//! - `delay(500)` is milliseconds as in Arduino, `delay(500ms)` and `delay(1s)` carry their unit.
//! - `analogRead(P)` returns ADC counts, `volts(P)` volts, `analogWrite(P, 0..255)` sets a PWM duty.

use std::collections::{HashMap, HashSet};

use super::mcu_lang::{did_you_mean, tokenize_for_syntax, LangErr, Tk};

// ------------------------------------------------------------------ lexer

#[derive(Clone, Copy, Debug, PartialEq)]
enum K {
    Id,
    Num,
    Str,
    Op,
}

#[derive(Clone, Debug)]
struct T {
    k: K,
    s: String,
    line: usize,
    col: usize,
}

impl T {
    fn is_op(&self, s: &str) -> bool {
        self.k == K::Op && self.s == s
    }
    fn is_id(&self, s: &str) -> bool {
        self.k == K::Id && self.s == s
    }
}

fn syn(s: &str, at: &T) -> T {
    T { k: if s.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_') { K::Id } else if s.chars().next().is_some_and(|c| c.is_ascii_digit() || c == '-') && s.len() > 1 { K::Num } else { K::Op }, s: s.to_string(), line: at.line, col: at.col }
}

fn syn_id(s: &str, at: &T) -> T {
    T { k: K::Id, s: s.to_string(), line: at.line, col: at.col }
}

fn syn_num(s: &str, at: &T) -> T {
    T { k: K::Num, s: s.to_string(), line: at.line, col: at.col }
}

fn err<R>(line: usize, col: usize, msg: impl Into<String>) -> Result<R, LangErr> {
    Err(LangErr { line, col, msg: msg.into() })
}

fn err_at<R>(t: &T, msg: impl Into<String>) -> Result<R, LangErr> {
    err(t.line, t.col, msg)
}

const OPS2: [&str; 14] = ["&&", "||", "==", "!=", "<=", ">=", "<<", ">>", "+=", "-=", "*=", "/=", "++", "--"];

fn lex(code: &str) -> Result<Vec<T>, LangErr> {
    let ch: Vec<char> = code.chars().collect();
    let mut out = Vec::new();
    let (mut i, mut line, mut ls) = (0usize, 1usize, 0usize);
    while i < ch.len() {
        let c = ch[i];
        let col = i - ls + 1;
        if c == '\n' {
            line += 1;
            i += 1;
            ls = i;
        } else if c.is_whitespace() {
            i += 1;
        } else if c == '#' || (c == '/' && ch.get(i + 1) == Some(&'/')) {
            while i < ch.len() && ch[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && ch.get(i + 1) == Some(&'*') {
            let (l0, c0) = (line, col);
            i += 2;
            loop {
                match (ch.get(i), ch.get(i + 1)) {
                    (None, _) => return err(l0, c0, "this /* comment has no closing */"),
                    (Some('*'), Some('/')) => {
                        i += 2;
                        break;
                    }
                    (Some('\n'), _) => {
                        line += 1;
                        i += 1;
                        ls = i;
                    }
                    _ => i += 1,
                }
            }
        } else if c == '\'' && ((ch.get(i + 2) == Some(&'\'') && ch.get(i + 1).is_some_and(|x| *x != '\\' && *x != '\'')) || (ch.get(i + 1) == Some(&'\\') && ch.get(i + 3) == Some(&'\''))) {
            // a C character constant: 'A' is 65, a backslash n is 10
            let (code, len) = if ch[i + 1] == '\\' {
                (match ch[i + 2] { 'n' => 10, 'r' => 13, 't' => 9, '0' => 0, o => o as u32 }, 4)
            } else {
                (ch[i + 1] as u32, 3)
            };
            out.push(T { k: K::Num, s: code.to_string(), line, col });
            i += len;
        } else if c == '"' {
            let st = i;
            i += 1;
            loop {
                match ch.get(i) {
                    None | Some('\n') => return err(line, col, "the text has no closing quote; end it with \""),
                    Some('"') => {
                        i += 1;
                        break;
                    }
                    Some('\\') => i += 2,
                    _ => i += 1,
                }
            }
            out.push(T { k: K::Str, s: ch[st..i].iter().collect(), line, col });
        } else if c.is_ascii_digit() || (c == '.' && ch.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let st = i;
            let hex = c == '0' && matches!(ch.get(i + 1), Some('x') | Some('X') | Some('b') | Some('B'));
            while i < ch.len() {
                let d = ch[i];
                // `50%` is a percentage, `7%3` is 7 modulo 3
                let pct = d == '%' && !ch.get(i + 1).is_some_and(|n| n.is_alphanumeric() || *n == '_' || *n == '(' || *n == '.');
                if d.is_alphanumeric() || d == '_' || d == '.' || pct || d == 'µ' || d == 'Ω' {
                    // 1e-3 and 2.5e+4: a sign right after an exponent letter belongs to the number
                    if !hex && (d == 'e' || d == 'E') && matches!(ch.get(i + 1), Some('-') | Some('+')) && ch.get(i + 2).is_some_and(|x| x.is_ascii_digit()) {
                        i += 2;
                        continue;
                    }
                    i += 1;
                } else {
                    break;
                }
            }
            out.push(T { k: K::Num, s: ch[st..i].iter().collect(), line, col });
        } else if c.is_alphabetic() || c == '_' {
            let st = i;
            while i < ch.len() && (ch[i].is_alphanumeric() || ch[i] == '_') {
                i += 1;
            }
            out.push(T { k: K::Id, s: ch[st..i].iter().collect(), line, col });
        } else {
            let two: String = ch[i..ch.len().min(i + 2)].iter().collect();
            if OPS2.contains(&two.as_str()) {
                out.push(T { k: K::Op, s: two, line, col });
                i += 2;
            } else if "+-*/%()[]{},;:.=<>&|!?~^".contains(c) {
                out.push(T { k: K::Op, s: c.to_string(), line, col });
                i += 1;
            } else {
                return err(line, col, format!("'{c}' is not part of the language"));
            }
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ detection

/// Does this program use the Arduino-flavoured surface (and so need `lower`)? Old line-based programs
/// never contain braces, semicolons, `let` / `const` / `fn` / `void` or a statement that starts with a call.
pub fn needs_lowering(code: &str) -> bool {
    // a program that does not lex but has braces is in the new style: lowering reports the bad character or text
    // where it is, instead of the old tokenizer complaining about the first `{`
    let Ok(toks) = lex(code) else { return super::mcu_lang::blank(code).chars().any(|c| c == '{' || c == '}') };
    for (k, t) in toks.iter().enumerate() {
        let start = k == 0 || toks[k - 1].line < t.line;
        if t.k == K::Op && matches!(t.s.as_str(), "{" | "}" | ";" | "++" | "--" | "+=" | "-=" | "*=" | "/=" | "&&" | "||") {
            return true;
        }
        if t.k == K::Op && t.s == "!" && toks.get(k + 1).is_some_and(|n| !n.is_op("=")) {
            return true;
        }
        if t.k == K::Id && start {
            if matches!(t.s.as_str(), "let" | "const" | "fn" | "void" | "setup" | "int" | "float" | "double" | "long" | "bool" | "byte" | "var") && toks.get(k + 1).is_some() {
                return true;
            }
            if toks.get(k + 1).is_some_and(|n| n.is_op("(")) && !matches!(t.s.as_str(), "if" | "while" | "else" | "repeat" | "print") {
                return true;
            }
            if toks.get(k + 1).is_some_and(|n| n.is_op(".")) && toks.get(k + 3).is_some_and(|n| n.is_op("(")) {
                return true;
            }
        }
        if t.k == K::Id && matches!(t.s.as_str(), "HIGH" | "LOW" | "digitalRead" | "digitalWrite" | "analogRead" | "millis" | "micros") {
            return true;
        }
    }
    false
}

// ------------------------------------------------------------------ roles

#[derive(Clone, Copy, PartialEq, Debug)]
enum Role {
    Out,
    In,
    Analog,
    Pwm,
    Dac,
}

impl Role {
    fn phrase(self) -> &'static str {
        match self {
            Role::Out => "a digital output",
            Role::In => "a digital input",
            Role::Analog => "an analog input",
            Role::Pwm => "a pwm output",
            Role::Dac => "a dac output",
        }
    }
    fn left(self) -> bool {
        matches!(self, Role::In | Role::Analog)
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Use {
    Write,
    Interrupt,
    Read,
    Analog,
    Pwm,
    Dac,
    ModeOut,
    ModeIn,
    ModePullup,
    ModePulldown,
}

/// A pin of the program, in order of first appearance.
#[derive(Clone, Debug)]
struct PinInfo {
    name: String,
    phys: Option<String>,
    /// tokens of the `pin` statement (an explicit declaration), or empty
    explicit: Vec<T>,
    role: Option<Role>,
    pull: i8,
    freq: Option<String>,
    uses: Vec<(Use, usize, usize)>,
}

#[derive(Clone, Debug)]
enum Decl {
    Pin(PinInfo),
    Bus { kind: String, toks: Vec<T>, pins: Vec<String> },
}

fn board_like(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty() && b[0].is_ascii_alphabetic() && s.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_') && s.bytes().any(|c| c.is_ascii_digit()) && s.len() <= 10
}

fn stmt_start(toks: &[T], k: usize) -> bool {
    k == 0 || toks[k - 1].line < toks[k].line || (toks[k - 1].k == K::Op && matches!(toks[k - 1].s.as_str(), ";" | "{" | "}"))
}

/// Tokens of the statement that starts at `k`: until `;`, a brace or the end of the line.
fn stmt_tokens(toks: &[T], k: usize) -> &[T] {
    let line = toks[k].line;
    let mut e = k;
    while e < toks.len() && toks[e].line == line && !(toks[e].k == K::Op && matches!(toks[e].s.as_str(), ";" | "{" | "}")) {
        e += 1;
    }
    &toks[k..e]
}

const BUS_KINDS: [&str; 4] = ["uart", "i2c", "spi", "can"];

/// Pins and buses of a program, in order of first appearance (token scan, never fails).
fn collect(toks: &[T]) -> Vec<Decl> {
    let mut decls: Vec<Decl> = Vec::new();
    let mut assigned_names: HashSet<String> = HashSet::new();
    // names that are variables / constants, so that `const A = B` with B a constant is not a pin alias
    for k in 0..toks.len() {
        if toks[k].k == K::Id && toks.get(k + 1).is_some_and(|n| n.is_op("=")) && !toks.get(k + 2).is_some_and(|n| n.is_op("=")) && !(k > 0 && toks[k - 1].is_op(".")) {
            let st = stmt_start(toks, k) || (k > 0 && toks[k - 1].k == K::Id && stmt_start(toks, k - 1)) || (k > 1 && toks[k - 1].k == K::Id && toks[k - 2].k == K::Id && stmt_start(toks, k - 2));
            let is_const_pin = k > 0 && toks[k - 1].is_id("const") && toks.get(k + 2).is_some_and(|n| n.k == K::Id && board_like(&n.s));
            if st && !is_const_pin {
                assigned_names.insert(toks[k].s.clone());
            }
        }
    }
    let find = |decls: &mut Vec<Decl>, name: &str| -> usize {
        if let Some(p) = decls.iter().position(|d| matches!(d, Decl::Pin(p) if p.name == name)) {
            return p;
        }
        decls.push(Decl::Pin(PinInfo { name: name.to_string(), phys: None, explicit: Vec::new(), role: None, pull: 0, freq: None, uses: Vec::new() }));
        decls.len() - 1
    };
    let mut k = 0;
    while k < toks.len() {
        let t = &toks[k];
        if t.k != K::Id {
            k += 1;
            continue;
        }
        let start = stmt_start(toks, k);
        // explicit declarations
        if start && t.s == "pin" && toks.get(k + 1).is_some_and(|n| n.k == K::Id) && toks.get(k + 2).is_some() && stmt_tokens(toks, k).len() >= 3 {
            let st = stmt_tokens(toks, k);
            let name = st[1].s.clone();
            let kind_at = if st.get(2).is_some_and(|n| n.is_op("=")) { 4 } else { 2 };
            let kind = st.get(kind_at).map(|x| x.s.as_str()).unwrap_or("");
            if matches!(kind, "out" | "in" | "analog" | "dac" | "pwm" | "complement") {
                let i = find(&mut decls, &name);
                if let Decl::Pin(p) = &mut decls[i] {
                    p.explicit = st.to_vec();
                    p.phys = if kind_at == 4 { st.get(3).map(|x| x.s.clone()) } else { None };
                    p.role = Some(match kind {
                        "out" | "complement" => Role::Out,
                        "in" => Role::In,
                        "analog" => Role::Analog,
                        "dac" => Role::Dac,
                        _ => Role::Pwm,
                    });
                }
            }
            k += st.len();
            continue;
        }
        if start && t.s == "bus" && toks.get(k + 1).is_some_and(|n| n.k == K::Id) && toks.get(k + 2).is_some_and(|n| BUS_KINDS.contains(&n.s.as_str())) && stmt_tokens(toks, k).len() >= 3 {
            let st = stmt_tokens(toks, k);
            let kind = st[2].s.clone();
            let roles = match kind.as_str() {
                "uart" | "can" => 2,
                "i2c" => 2,
                _ => 4,
            };
            let pins: Vec<String> = st.iter().skip(3).take(roles).take_while(|x| x.k == K::Id).map(|x| x.s.clone()).collect();
            decls.push(Decl::Bus { kind, toks: st.to_vec(), pins });
            k += st.len();
            continue;
        }
        // const LED = PA5  (an alias of a board pin)
        if start && t.s == "const" {
            let st = stmt_tokens(toks, k);
            let eq = st.iter().position(|x| x.is_op("="));
            if let Some(e) = eq {
                if e >= 2 && st.len() == e + 2 && st[e + 1].k == K::Id && board_like(&st[e + 1].s) && !assigned_names.contains(&st[e + 1].s) && st[e - 1].k == K::Id {
                    let i = find(&mut decls, &st[e - 1].s);
                    if let Decl::Pin(p) = &mut decls[i] {
                        p.phys = Some(st[e + 1].s.clone());
                    }
                }
            }
            k += st.len().max(1);
            continue;
        }
        // uses: FUNC ( PIN ...
        if toks.get(k + 1).is_some_and(|n| n.is_op("(")) && !(k > 0 && toks[k - 1].is_op(".")) {
            let f = t.s.as_str();
            let u = match f {
                "digitalWrite" | "toggle" => Some(Use::Write),
                "digitalRead" => Some(Use::Read),
                "attachInterrupt" | "on" => Some(Use::Interrupt),
                "analogRead" | "volts" => Some(Use::Analog),
                "pwm" | "analogWrite" | "duty" => Some(Use::Pwm),
                "dac" => Some(Use::Dac),
                "pinMode" => Some(Use::ModeOut),
                _ => None,
            };
            if let (Some(mut u), Some(a)) = (u, toks.get(k + 2)) {
                // `on(` and `pwm(` are also ordinary words: only a call whose first argument is a name counts
                let known = a.k == K::Id && !matches!(a.s.as_str(), "HIGH" | "LOW");
                if known && toks.get(k + 3).is_some_and(|n| n.is_op(",") || n.is_op(")")) {
                    if f == "pinMode" {
                        let m = toks.get(k + 4).map(|x| x.s.as_str()).unwrap_or("");
                        u = match m {
                            "OUTPUT" => Use::ModeOut,
                            "INPUT" => Use::ModeIn,
                            "INPUT_PULLUP" => Use::ModePullup,
                            "INPUT_PULLDOWN" => Use::ModePulldown,
                            _ => Use::ModeIn,
                        };
                    }
                    let i = find(&mut decls, &a.s);
                    if let Decl::Pin(p) = &mut decls[i] {
                        p.uses.push((u, a.line, a.col));
                        // pwm(P, 25kHz, d): the frequency is part of the declaration
                        if f == "pwm" && p.freq.is_none() {
                            if let (Some(c), Some(fr), Some(d)) = (toks.get(k + 3), toks.get(k + 4), toks.get(k + 5)) {
                                if c.is_op(",") && fr.k == K::Num && d.is_op(",") {
                                    p.freq = Some(fr.s.clone());
                                }
                            }
                        }
                    }
                }
            }
        }
        k += 1;
    }
    decls
}

fn resolve_roles(decls: &mut [Decl]) -> Result<(), LangErr> {
    for d in decls.iter_mut() {
        let Decl::Pin(p) = d else { continue };
        if !p.explicit.is_empty() {
            continue;
        }
        let strong = |u: Use| matches!(u, Use::Write | Use::Interrupt | Use::Analog | Use::Pwm | Use::Dac);
        let role_of = |u: Use| match u {
            Use::Write | Use::ModeOut => Role::Out,
            Use::Interrupt | Use::Read | Use::ModeIn | Use::ModePullup | Use::ModePulldown => Role::In,
            Use::Analog => Role::Analog,
            Use::Pwm => Role::Pwm,
            Use::Dac => Role::Dac,
        };
        let first_strong = p.uses.iter().find(|u| strong(u.0)).copied();
        let role = match first_strong {
            Some((u, _, _)) => role_of(u),
            None => match p.uses.iter().find(|u| matches!(u.0, Use::ModeOut | Use::ModeIn | Use::ModePullup | Use::ModePulldown)) {
                Some((u, _, _)) => role_of(*u),
                None => Role::In,
            },
        };
        // every other use must fit the role
        for &(u, l, c) in &p.uses {
            let fits = match (role, u) {
                (Role::Out, Use::Write | Use::Read | Use::ModeOut) => true,
                (Role::In, Use::Interrupt | Use::Read | Use::ModeIn | Use::ModePullup | Use::ModePulldown) => true,
                (Role::Analog, Use::Analog | Use::ModeIn) => true,
                (Role::Pwm, Use::Pwm | Use::ModeOut) => true,
                (Role::Dac, Use::Dac | Use::ModeOut) => true,
                _ => false,
            };
            if !fits {
                let (fu, fl, _) = first_strong.or_else(|| p.uses.first().copied()).unwrap();
                let other = role_of(u);
                let hint = match (role, u) {
                    (Role::Analog, Use::Read) => format!(" Read it with analogRead({0}) or volts({0}).", p.name),
                    (Role::Pwm, Use::Read) => format!(" Read its duty with duty({0}).", p.name),
                    _ => String::new(),
                };
                let _ = fu;
                return err(l, c, format!("{} is {} on line {} and {} here, but a pin has one role.{hint}", p.name, role.phrase(), fl, other.phrase()));
            }
        }
        p.pull = if p.uses.iter().any(|u| u.0 == Use::ModePullup) { 1 } else if p.uses.iter().any(|u| u.0 == Use::ModePulldown) { -1 } else { 0 };
        p.role = Some(role);
    }
    Ok(())
}

/// A pin of the program for the symbol: name, side ('l' / 'r') and the chip pin it is wired to (alias).
#[derive(Clone, Debug, PartialEq)]
pub struct PinSpec {
    pub name: String,
    pub side: char,
    pub phys: Option<String>,
}

/// The schematic pins of a program in the new style (tolerant: lines with errors still give their pins).
pub fn scan_pins(code: &str) -> Vec<PinSpec> {
    let Ok(toks) = lex(code) else { return Vec::new() };
    let mut decls = collect(&toks);
    // an inferred role that clashes is reported by `lower`; the symbol still shows the pin (as an input)
    if resolve_roles(&mut decls).is_err() {
        for d in decls.iter_mut() {
            if let Decl::Pin(p) = d {
                if p.role.is_none() {
                    p.role = Some(Role::In);
                }
            }
        }
    }
    let mut out: Vec<PinSpec> = Vec::new();
    let mut push = |n: &str, side: char, phys: Option<String>| {
        if n != "VDD" && n != "GND" && !out.iter().any(|x| x.name == n) {
            out.push(PinSpec { name: n.to_string(), side, phys });
        }
    };
    for d in &decls {
        match d {
            Decl::Pin(p) => {
                let side = match p.role {
                    Some(r) if r.left() => 'l',
                    Some(_) => 'r',
                    None => 'l',
                };
                push(&p.name, side, p.phys.clone());
            }
            Decl::Bus { kind, pins, .. } => {
                let sides: &[char] = match kind.as_str() {
                    "uart" => &['r', 'l'],
                    "i2c" => &['r', 'r'],
                    "spi" => &['r', 'r', 'l', 'r'],
                    _ => &['r', 'l'],
                };
                for (i, n) in pins.iter().enumerate() {
                    push(n, sides[i], None);
                }
            }
        }
    }
    out
}

// ------------------------------------------------------------------ syntax tree

#[derive(Clone, Debug)]
struct Node {
    head: Vec<T>,
    body: Option<Vec<Node>>,
    els: Option<Box<Node>>,
}

struct P<'a> {
    toks: &'a [T],
    i: usize,
    /// an opening bracket that a statement ran into a `{`, a `}` or the end of the program without closing
    unclosed: Option<T>,
}

#[derive(PartialEq)]
enum End {
    Semi,
    Brace,
    Line,
    Close,
    Eof,
}

impl<'a> P<'a> {
    fn read_stmt(&mut self) -> (Vec<T>, End) {
        let mut out: Vec<T> = Vec::new();
        let mut depth = 0i32;
        let mut open: Vec<T> = Vec::new();
        while self.i < self.toks.len() {
            let t = &self.toks[self.i];
            if depth > 0 && t.k == K::Op && matches!(t.s.as_str(), "{" | "}") {
                self.unclosed = open.last().cloned();
                return (out, End::Eof);
            }
            if let Some(last) = out.last() {
                if depth == 0 && t.line > last.line && !(last.k == K::Op && matches!(last.s.as_str(), "," | "+" | "-" | "*" | "/" | "&&" | "||" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "&" | "|" | "=" | "(" | "!")) {
                    // Allman style: the brace on the next line opens the block of this statement
                    if t.is_op("{") {
                        self.i += 1;
                        return (out, End::Brace);
                    }
                    return (out, End::Line);
                }
            }
            if t.k == K::Op {
                match t.s.as_str() {
                    "(" | "[" => {
                        depth += 1;
                        open.push(t.clone());
                    }
                    ")" | "]" => {
                        depth -= 1;
                        open.pop();
                    }
                    ";" if depth <= 0 => {
                        self.i += 1;
                        return (out, End::Semi);
                    }
                    "{" if depth <= 0 => {
                        self.i += 1;
                        return (out, End::Brace);
                    }
                    "}" if depth <= 0 => return (out, End::Close),
                    _ => {}
                }
            }
            out.push(t.clone());
            self.i += 1;
        }
        if depth > 0 {
            self.unclosed = open.last().cloned();
        }
        (out, End::Eof)
    }

    fn block(&mut self, top: bool, opener: Option<&T>) -> Result<Vec<Node>, LangErr> {
        let mut nodes = Vec::new();
        loop {
            if self.i >= self.toks.len() {
                if top {
                    return Ok(nodes);
                }
                let o = opener.unwrap();
                return err_at(o, "this { has no matching }");
            }
            if self.toks[self.i].is_op("}") {
                if top {
                    return err_at(&self.toks[self.i], "this } has no matching {");
                }
                self.i += 1;
                return Ok(nodes);
            }
            if self.toks[self.i].is_op(";") {
                self.i += 1;
                continue;
            }
            let (head, end) = self.read_stmt();
            if let Some(o) = self.unclosed.take() {
                return err_at(&o, format!("this {} has no matching {}", o.s, if o.s == "(" { ")" } else { "]" }));
            }
            if head.is_empty() {
                if end == End::Brace {
                    // a bare { } block
                    let o = self.toks[self.i - 1].clone();
                    let body = self.block(false, Some(&o))?;
                    nodes.extend(body);
                }
                continue;
            }
            let mut node = Node { head, body: None, els: None };
            if end == End::Brace {
                let o = self.toks[self.i - 1].clone();
                node.body = Some(self.block(false, Some(&o))?);
            }
            self.attach_else(&mut node)?;
            nodes.push(node);
        }
    }

    fn attach_else(&mut self, node: &mut Node) -> Result<(), LangErr> {
        if !is_new_if(node) {
            return Ok(());
        }
        // optional `;` after a closing brace or single statement
        while self.i < self.toks.len() && self.toks[self.i].is_op(";") && false {
            self.i += 1;
        }
        if self.i < self.toks.len() && self.toks[self.i].is_id("else") {
            let (head, end) = self.read_stmt();
            let mut e = Node { head, body: None, els: None };
            if end == End::Brace {
                let o = self.toks[self.i - 1].clone();
                e.body = Some(self.block(false, Some(&o))?);
            }
            // `else stmt` (no brace): the rest of the line is the body
            if e.body.is_none() && e.head.len() > 1 && !e.head[1].is_id("if") {
                let rest = e.head.split_off(1);
                e.body = Some(vec![Node { head: rest, body: None, els: None }]);
            }
            self.attach_else(&mut e)?;
            node.els = Some(Box::new(e));
        }
        Ok(())
    }
}

/// Index just after the `)` that closes the `(` at `open`.
fn close_paren(h: &[T], open: usize) -> Option<usize> {
    let mut d = 0;
    for (k, t) in h.iter().enumerate().skip(open) {
        if t.is_op("(") {
            d += 1;
        } else if t.is_op(")") {
            d -= 1;
            if d == 0 {
                return Some(k + 1);
            }
        }
    }
    None
}

/// `if (cond) stmt` on one line: the tokens after the condition are a statement of their own.
fn tail_stmt(h: &[T]) -> Option<usize> {
    let open = if h[0].is_id("else") { 2 } else { 1 };
    if !h.get(open)?.is_op("(") {
        return None;
    }
    let after = close_paren(h, open)?;
    let t = h.get(after)?;
    if t.k == K::Op && !matches!(t.s.as_str(), "(" | "{") {
        return None;
    }
    if t.k == K::Id && matches!(t.s.as_str(), "and" | "or" | "is" | "not") {
        return None;
    }
    if t.k == K::Num || t.k == K::Str {
        return None;
    }
    Some(after)
}

fn is_new_if(n: &Node) -> bool {
    let h = &n.head;
    let ifish = h[0].is_id("if") || (h[0].is_id("else") && h.get(1).is_some_and(|t| t.is_id("if")));
    ifish && (n.body.is_some() || tail_stmt(h).is_some())
}

// ------------------------------------------------------------------ lowering

const TYPES: [&str; 17] = ["int", "float", "double", "long", "bool", "boolean", "byte", "char", "short", "unsigned", "uint8_t", "uint16_t", "uint32_t", "int8_t", "int16_t", "int32_t", "var"];

/// A C type that stores whole numbers.
fn is_int_type(w: &str) -> bool {
    matches!(w, "int" | "long" | "short" | "byte" | "char" | "unsigned" | "uint8_t" | "uint16_t" | "uint32_t" | "int8_t" | "int16_t" | "int32_t")
}

const BUILTINS: [&str; 24] = [
    "pinMode", "digitalWrite", "digitalRead", "analogRead", "analogWrite", "analogReadResolution", "volts", "duty", "pwm", "dac", "toggle", "millis", "micros", "delay", "delayMicroseconds", "every", "on", "attachInterrupt", "min", "max", "abs", "clamp", "round", "floor",
];

#[derive(Clone, Debug)]
struct FnDef {
    params: Vec<String>,
    body: Vec<Node>,
    locals: HashSet<String>,
    at: T,
}

/// One lowered line: text and where its tokens came from.
#[derive(Clone, Debug)]
pub struct OutLine {
    pub text: String,
    /// (column in the lowered line, source line, source column), one per token
    pub spans: Vec<(usize, usize, usize)>,
}

/// The lowered program and the map back to the source.
#[derive(Clone, Debug)]
pub struct Lowered {
    pub lines: Vec<OutLine>,
}

impl Lowered {
    pub fn text(&self) -> String {
        self.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n") + "\n"
    }
    /// Source line of a lowered line (1-based).
    pub fn src_line(&self, n: usize) -> usize {
        self.lines.get(n.wrapping_sub(1)).and_then(|l| l.spans.first()).map_or(1, |s| s.1)
    }
    pub fn remap(&self, e: LangErr) -> LangErr {
        let Some(l) = self.lines.get(e.line.wrapping_sub(1)) else { return e };
        let mut best = l.spans.first().copied();
        for s in &l.spans {
            if s.0 <= e.col {
                best = Some(*s);
            }
        }
        match best {
            Some((c0, sl, sc)) => LangErr { line: sl, col: sc + e.col.saturating_sub(c0), msg: e.msg },
            None => e,
        }
    }
}

struct Em {
    fns: HashMap<String, FnDef>,
    pins: Vec<PinInfo>,
    user_vars: HashSet<String>,
    out: Vec<OutLine>,
    top: Vec<OutLine>,
    threads: Vec<OutLine>,
    loop_: Vec<OutLine>,
    inits: Vec<OutLine>,
    call_id: usize,
    stack: Vec<String>,
    scopes: Vec<(HashMap<String, String>, Option<String>)>,
    dt: Option<Vec<T>>,
    depth: usize,
    adc_bits: Option<u32>,
    db_id: usize,
    seen_loop: Option<usize>,
    /// variables declared with a C integer type (int, long, byte, uint8_t ...): every value stored in them is cut toward zero
    ints: HashSet<String>,
}

fn line_of(toks: &[T]) -> OutLine {
    let mut text = String::new();
    let mut spans = Vec::new();
    for t in toks {
        if !text.is_empty() {
            text.push(' ');
        }
        spans.push((text.chars().count() + 1, t.line, t.col));
        text.push_str(&t.s);
    }
    OutLine { text, spans }
}

fn split_args(toks: &[T]) -> Vec<Vec<T>> {
    let mut out: Vec<Vec<T>> = Vec::new();
    let mut cur: Vec<T> = Vec::new();
    let mut d = 0;
    for t in toks {
        if t.is_op("(") || t.is_op("[") {
            d += 1;
        } else if t.is_op(")") || t.is_op("]") {
            d -= 1;
        }
        if d == 0 && t.is_op(",") {
            out.push(std::mem::take(&mut cur));
        } else {
            cur.push(t.clone());
        }
    }
    if !cur.is_empty() || !out.is_empty() {
        out.push(cur);
    }
    out
}

fn join_commas(args: &[Vec<T>], at: &T) -> Vec<T> {
    let mut v = Vec::new();
    for (k, a) in args.iter().enumerate() {
        if k > 0 {
            v.push(syn(",", at));
        }
        v.extend(a.iter().cloned());
    }
    v
}

/// "500" is milliseconds, "500ms" keeps its unit.
fn with_unit(num: &T, unit: &str) -> T {
    let plain = num.s.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '_') || (num.s.contains(['e', 'E']) && num.s.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '-' | '+')));
    if plain {
        T { k: K::Num, s: format!("{}{}", num.s, unit), line: num.line, col: num.col }
    } else {
        num.clone()
    }
}

fn period_of(t: &T) -> Option<f64> {
    let toks = tokenize_for_syntax(&t.s)?;
    match toks.first() {
        Some(Tk::Num(v, 's')) if *v > 0.0 => Some(*v),
        Some(Tk::Num(v, 'H')) if *v > 0.0 => Some(1.0 / v),
        _ => None,
    }
}

impl Em {
    fn emit(&mut self, toks: &[T]) {
        let l = line_of(toks);
        self.out.push(l);
    }

    fn rename(&self, name: &str) -> String {
        for (m, _) in self.scopes.iter().rev().take(1) {
            if let Some(n) = m.get(name) {
                return n.clone();
            }
        }
        name.to_string()
    }

    fn pin_arg(&self, a: &[T], what: &str, at: &T) -> Result<String, LangErr> {
        if a.len() == 1 && a[0].k == K::Id {
            if matches!(a[0].s.as_str(), "HIGH" | "LOW" | "INPUT" | "OUTPUT" | "INPUT_PULLUP" | "INPUT_PULLDOWN" | "RISING" | "FALLING" | "CHANGE") {
                return err_at(&a[0], format!("{} is a level or a mode, not a pin; the pin comes first: {what}(PIN, ...)", a[0].s));
            }
            return Ok(a[0].s.clone());
        }
        err_at(a.first().unwrap_or(at), format!("{what} takes a pin name first, e.g. {what}(LED, ...)"))
    }

    fn pin_info(&self, n: &str) -> Option<&PinInfo> {
        self.pins.iter().find(|p| p.name == n)
    }

    /// Rewrite the expression tokens: Arduino names, C operators, user function calls (hoisted before the line).
    fn rx(&mut self, toks: &[T]) -> Result<Vec<T>, LangErr> {
        let mut out: Vec<T> = Vec::new();
        let mut k = 0;
        while k < toks.len() {
            let t = &toks[k];
            match t.k {
                K::Op => match t.s.as_str() {
                    "&&" => out.push(syn_id("and", t)),
                    "||" => out.push(syn_id("or", t)),
                    "!" => {
                        // the operand: a name (with a call or a field), a number or a bracket group
                        let mut e = k + 1;
                        if e < toks.len() && toks[e].k == K::Id {
                            e += 1;
                            if e < toks.len() && toks[e].is_op("(") {
                                e = close_paren(toks, e).unwrap_or(toks.len());
                            }
                            if e + 1 < toks.len() && toks[e].is_op(".") && toks[e + 1].k == K::Id {
                                e += 2;
                            }
                        } else if e < toks.len() && toks[e].is_op("(") {
                            e = close_paren(toks, e).unwrap_or(toks.len());
                        } else if e < toks.len() {
                            e += 1;
                        }
                        if e == k + 1 {
                            return err_at(t, "! needs something to negate, e.g. !done");
                        }
                        let inner = self.rx(&toks[k + 1..e])?;
                        out.push(syn("(", t));
                        out.push(syn_id("not", t));
                        out.extend(inner);
                        out.push(syn(")", t));
                        k = e;
                        continue;
                    }
                    "++" | "--" | "+=" | "-=" | "*=" | "/=" => return err_at(t, format!("{} is a statement, not a value; write it on its own line", t.s)),
                    "?" | ":" => return err_at(t, "there is no a ? b : c; use if ... else"),
                    "[" | "]" => return err_at(t, "arrays are not part of the language yet; use one variable per value"),
                    "^" | "~" => return err_at(t, format!("{} is not part of the language; use & | << >> for bits", t.s)),
                    _ => out.push(t.clone()),
                },
                K::Id => {
                    let after_dot = k > 0 && toks[k - 1].is_op(".");
                    let call = toks.get(k + 1).is_some_and(|n| n.is_op("(")) && !after_dot;
                    if after_dot {
                        out.push(t.clone());
                    } else if call {
                        let close = close_paren(toks, k + 1).ok_or_else(|| LangErr { line: t.line, col: t.col, msg: format!("{}( has no closing )", t.s) })?;
                        let inner = &toks[k + 2..close - 1];
                        let raw_args = split_args(inner);
                        let name = t.s.as_str();
                        match name {
                            "digitalRead" | "volts" | "duty" | "analogRead" => {
                                if raw_args.len() != 1 {
                                    return err_at(t, format!("{name} takes one pin, e.g. {name}(PIN)"));
                                }
                                let p = self.pin_arg(&raw_args[0], name, t)?;
                                out.push(syn_id(&p, t));
                                if name == "analogRead" {
                                    out.push(syn(".", t));
                                    out.push(syn_id("counts", t));
                                }
                            }
                            "millis" | "micros" => {
                                if !raw_args.is_empty() {
                                    return err_at(t, format!("{name}() takes nothing"));
                                }
                                // the clock is a float sum of steps: a nanosecond of slack keeps 100 us from reading 99
                                for s in ["(", "floor", "(", "time", "*", if name == "millis" { "1000" } else { "1000000" }, "+", "0.001", ")", ")"] {
                                    out.push(syn(s, t));
                                }
                            }
                            "min" | "max" | "abs" | "clamp" | "round" | "floor" | "map" | "constrain" => {
                                let mut args = Vec::new();
                                for a in &raw_args {
                                    args.push(self.rx(a)?);
                                }
                                out.push(syn_id(if name == "constrain" { "clamp" } else { name }, t));
                                out.push(syn("(", t));
                                out.extend(join_commas(&args, t));
                                out.push(syn(")", t));
                            }
                            _ if self.fns.contains_key(name) => {
                                let mut args = Vec::new();
                                for a in &raw_args {
                                    args.push(self.rx(a)?);
                                }
                                let r = self.inline_call(name, args, t)?;
                                out.push(syn_id(&r, t));
                            }
                            "pinMode" | "digitalWrite" | "analogWrite" | "pwm" | "dac" | "toggle" | "delay" | "delayMicroseconds" | "attachInterrupt" | "analogReadResolution" | "on" | "every" => {
                                return err_at(t, format!("{name}(...) does something and gives no value; write it on a line of its own"));
                            }
                            _ => {
                                let mut c: Vec<&str> = BUILTINS.to_vec();
                                let fnames: Vec<String> = self.fns.keys().cloned().collect();
                                c.extend(fnames.iter().map(|s| s.as_str()));
                                return err_at(t, format!("{name} is not a function of the language.{}", did_you_mean(name, &c)));
                            }
                        }
                        k = close;
                        continue;
                    } else {
                        match t.s.as_str() {
                            "HIGH" => out.push(syn_num("1", t)),
                            "LOW" => out.push(syn_num("0", t)),
                            "dt" if self.dt.is_some() && !self.user_vars.contains("dt") => {
                                // the sample period of the enclosing every(...): the time written there, or 1 / the rate
                                for d in self.dt.clone().unwrap() {
                                    out.push(T { k: d.k, s: d.s, line: t.line, col: t.col });
                                }
                            }
                            _ => {
                                let n = self.rename(&t.s);
                                out.push(T { k: K::Id, s: n, line: t.line, col: t.col });
                            }
                        }
                    }
                }
                _ => out.push(t.clone()),
            }
            k += 1;
        }
        Ok(out)
    }

    fn inline_call(&mut self, name: &str, args: Vec<Vec<T>>, at: &T) -> Result<String, LangErr> {
        let fd = self.fns[name].clone();
        if fd.params.len() != args.len() {
            return err_at(at, format!("{name} takes {} value{}, got {}", fd.params.len(), if fd.params.len() == 1 { "" } else { "s" }, args.len()));
        }
        if self.stack.iter().any(|s| s == name) {
            return err_at(at, format!("{name} calls itself; a function cannot call itself, use a loop"));
        }
        if self.stack.len() >= 16 {
            return err_at(at, "functions call each other more than 16 deep");
        }
        self.call_id += 1;
        let pre = format!("{}_{}_", name, self.call_id);
        for (p, a) in fd.params.iter().zip(args) {
            let mut l = vec![syn_id(&format!("{pre}{p}"), at), syn("=", at)];
            l.extend(a);
            self.emit(&l);
        }
        let ret = format!("{pre}ret");
        self.emit(&[syn_id(&ret, at), syn("=", at), syn_num("0", at)]);
        let mut map = HashMap::new();
        for p in fd.params.iter().chain(fd.locals.iter()) {
            map.insert(p.clone(), format!("{pre}{p}"));
        }
        self.scopes.push((map, Some(ret.clone())));
        self.stack.push(name.to_string());
        let r = self.nodes(&fd.body, true);
        self.stack.pop();
        self.scopes.pop();
        r?;
        Ok(ret)
    }

    fn nodes(&mut self, ns: &[Node], tail: bool) -> Result<(), LangErr> {
        for (k, n) in ns.iter().enumerate() {
            self.node(n, tail && k + 1 == ns.len())?;
        }
        Ok(())
    }

    fn body(&mut self, n: &Node, tail: bool) -> Result<(), LangErr> {
        if let Some(b) = &n.body {
            self.depth += 1;
            let r = self.nodes(b, tail);
            self.depth -= 1;
            r
        } else {
            Ok(())
        }
    }

    fn cond_tokens(&self, h: &[T], from: usize) -> Result<(Vec<T>, usize), LangErr> {
        if !h.get(from).is_some_and(|t| t.is_op("(")) {
            return err_at(&h[from.min(h.len() - 1)], format!("{} needs its condition in brackets: {} (...) {{", h[0].s, h[0].s));
        }
        let after = close_paren(h, from).ok_or_else(|| LangErr { line: h[from].line, col: h[from].col, msg: "a ( has no matching )".into() })?;
        Ok((h[from + 1..after - 1].to_vec(), after))
    }

    fn has_user_call(&self, toks: &[T]) -> bool {
        toks.iter().enumerate().any(|(k, t)| t.k == K::Id && self.fns.contains_key(&t.s) && toks.get(k + 1).is_some_and(|n| n.is_op("(")))
    }

    fn if_chain(&mut self, n: &Node, tail: bool) -> Result<(), LangErr> {
        // n.head: `if (c) [stmt]` or `else if (c) [stmt]` or `else [stmt]`
        let mut cur: &Node = n;
        let mut first = true;
        loop {
            let h = &cur.head;
            let is_else = h[0].is_id("else");
            if is_else && h.get(1).is_none_or(|t| !t.is_id("if")) {
                // plain else
                self.emit(&[h[0].clone()]);
                self.block_or_stmt(cur, tail)?;
                break;
            }
            let from = if is_else { 2 } else { 1 };
            let (c, _) = self.cond_tokens(h, from)?;
            if !first && self.has_user_call(&c) {
                return err_at(&h[0], "else if cannot call your own functions; compute the value in a variable before the if");
            }
            let c = self.rx(&c)?;
            let mut line = vec![];
            if is_else {
                line.push(h[0].clone());
            }
            line.push(syn_id("if", &h[from - 1]));
            line.push(syn("(", &h[from]));
            line.extend(c);
            line.push(syn(")", &h[from]));
            self.emit(&line);
            self.block_or_stmt(cur, tail)?;
            first = false;
            match &cur.els {
                Some(e) => cur = e,
                None => break,
            }
        }
        let at = n.head[0].clone();
        self.emit(&[syn_id("end", &at)]);
        Ok(())
    }

    /// The body of an if / while / every ...: a brace block or the rest of the line.
    fn block_or_stmt(&mut self, n: &Node, tail: bool) -> Result<(), LangErr> {
        if n.body.is_some() {
            return self.body(n, tail);
        }
        if let Some(after) = tail_stmt(&n.head) {
            let s = n.head[after..].to_vec();
            return self.simple(&s, tail, &n.head[0]);
        }
        Ok(())
    }

    fn node(&mut self, n: &Node, tail: bool) -> Result<(), LangErr> {
        let h = &n.head;
        if h.is_empty() {
            return Ok(());
        }
        let w = if h[0].k == K::Id { h[0].s.as_str() } else { "" };
        let has_body = n.body.is_some();
        match w {
            "pin" | "bus" if h.get(1).is_some_and(|t| t.k == K::Id) => {
                if self.depth > 0 || !self.scopes.is_empty() {
                    return err_at(&h[0], format!("{w} only works at the top of the program, outside blocks and functions"));
                }
                return Ok(());
            }
            "fn" | "void" if has_body => {
                let name = h.get(1).map(|t| t.s.as_str()).unwrap_or("");
                if name == "setup" {
                    return self.setup_block(n);
                }
                if name == "loop" {
                    return self.loop_block(n);
                }
                return Ok(());
            }
            w if TYPES.contains(&w) && has_body && h.get(1).is_some_and(|t| t.k == K::Id) && h.get(2).is_some_and(|t| t.is_op("(")) => return Ok(()),
            "setup" if has_body => return self.setup_block(n),
            "loop" if has_body => return self.loop_block(n),
            "every" if has_body => return self.every_block(n),
            "on" if has_body && h.get(1).is_some_and(|t| t.is_op("(")) => return self.on_block(n),
            "if" if is_new_if(n) => return self.if_chain(n, tail),
            "while" if has_body || tail_stmt(h).is_some() => {
                let (c, _) = self.cond_tokens(h, 1)?;
                if self.has_user_call(&c) {
                    return err_at(&h[0], "a while condition cannot call your own functions; call it inside the loop and keep the result in a variable");
                }
                let c = self.rx(&c)?;
                let mut line = vec![h[0].clone(), syn("(", &h[0])];
                line.extend(c);
                line.push(syn(")", &h[0]));
                self.emit(&line);
                self.block_or_stmt(n, false)?;
                self.emit(&[syn_id("end", &h[0])]);
                return Ok(());
            }
            "repeat" if has_body || tail_stmt(h).is_some() => {
                let (c, _) = self.cond_tokens(h, 1)?;
                let c = self.rx(&c)?;
                let mut line = vec![h[0].clone()];
                line.extend(c);
                self.emit(&line);
                self.block_or_stmt(n, false)?;
                self.emit(&[syn_id("end", &h[0])]);
                return Ok(());
            }
            "for" | "do" | "switch" | "break" | "continue" | "goto" => {
                let hint = match w {
                    "for" => "use repeat (n) { ... } or a while loop",
                    "do" => "use a while loop",
                    "switch" => "use if / else if / else",
                    _ => "restructure the loop with an if",
                };
                return err_at(&h[0], format!("{w} is not part of the language; {hint}"));
            }
            _ => {}
        }
        if has_body {
            return err_at(&h[0], format!("{} does not take a {{ block; blocks belong to setup, loop, every, on, if, while, repeat and fn", h[0].s));
        }
        self.simple(h, tail, &h[0])
    }

    fn setup_block(&mut self, n: &Node) -> Result<(), LangErr> {
        if self.depth > 0 || !self.scopes.is_empty() {
            return err_at(&n.head[0], "setup only works at the top of the program");
        }
        // the statements of setup run once at the top: they are top-level statements
        match &n.body {
            Some(b) => self.nodes(b, false),
            None => Ok(()),
        }
    }

    fn loop_block(&mut self, n: &Node) -> Result<(), LangErr> {
        if self.depth > 0 || !self.scopes.is_empty() {
            return err_at(&n.head[0], "loop only works at the top of the program");
        }
        if let Some(l) = self.seen_loop {
            return err_at(&n.head[0], format!("a program has one loop (line {l}); use every(...) for other periodic work"));
        }
        self.seen_loop = Some(n.head[0].line);
        let saved = std::mem::take(&mut self.out);
        self.emit(&[syn_id("loop", &n.head[0])]);
        let r = self.body(n, false);
        self.emit(&[syn_id("end", &n.head[0])]);
        let blk = std::mem::replace(&mut self.out, saved);
        self.loop_.extend(blk);
        r
    }

    fn every_block(&mut self, n: &Node) -> Result<(), LangErr> {
        let h = &n.head;
        if self.depth > 0 || !self.scopes.is_empty() {
            return err_at(&h[0], "every only works at the top of the program");
        }
        let (c, _) = self.cond_tokens(h, 1)?;
        if c.len() != 1 || c[0].k != K::Num {
            return err_at(&h[0], "every takes a fixed time like every(50us) or a rate like every(20kHz)");
        }
        let per = period_of(&c[0]);
        let Some(per) = per else {
            return err_at(&c[0], "every takes a fixed time like every(50us) or a rate like every(20kHz)");
        };
        let saved = std::mem::take(&mut self.out);
        self.emit(&[h[0].clone(), c[0].clone()]);
        let _ = per;
        self.dt = Some(if freq_hz(&c[0].s).is_some() && period_unit_is_freq(&c[0]) {
            vec![syn("(", &c[0]), syn_num("1", &c[0]), syn("/", &c[0]), c[0].clone(), syn(")", &c[0])]
        } else {
            vec![c[0].clone()]
        });
        let r = self.body(n, false);
        self.dt = None;
        self.emit(&[syn_id("end", &h[0])]);
        let blk = std::mem::replace(&mut self.out, saved);
        self.threads.extend(blk);
        r
    }

    fn edge_word(t: &T) -> Result<&'static str, LangErr> {
        Ok(match t.s.as_str() {
            "RISING" => "rises",
            "FALLING" => "falls",
            "CHANGE" => "changes",
            _ => return err_at(t, "the edge is RISING, FALLING or CHANGE"),
        })
    }

    fn on_block(&mut self, n: &Node) -> Result<(), LangErr> {
        let h = &n.head;
        if self.depth > 0 || !self.scopes.is_empty() {
            return err_at(&h[0], "on(...) only works at the top of the program");
        }
        let (c, _) = self.cond_tokens(h, 1)?;
        let args = split_args(&c);
        if args.len() < 2 || args.len() > 3 || args[0].len() != 1 || args[1].len() != 1 {
            return err_at(&h[0], "write on(PIN, FALLING) { ... } or on(PIN, FALLING, debounce: 20ms) { ... }");
        }
        let pin = args[0][0].clone();
        let ev = Self::edge_word(&args[1][0])?;
        let deb = self.debounce_arg(args.get(2).map(|a| a.as_slice()), &h[0])?;
        let saved = std::mem::take(&mut self.out);
        let r = self.when_block(&pin, ev, deb, |em| em.body(n, false), &h[0]);
        let blk = std::mem::replace(&mut self.out, saved);
        self.threads.extend(blk);
        r
    }

    fn debounce_arg(&self, a: Option<&[T]>, at: &T) -> Result<Option<T>, LangErr> {
        let Some(a) = a else { return Ok(None) };
        // `debounce: 20ms` or just `20ms`
        let v: Vec<&T> = a.iter().filter(|t| !(t.is_id("debounce") || t.is_op(":"))).collect();
        if v.len() != 1 || v[0].k != K::Num {
            return err_at(a.first().unwrap_or(at), "debounce takes a time like debounce: 20ms");
        }
        Ok(Some(with_unit(v[0], "ms")))
    }

    fn when_block(&mut self, pin: &T, ev: &str, deb: Option<T>, f: impl FnOnce(&mut Self) -> Result<(), LangErr>, at: &T) -> Result<(), LangErr> {
        if self.pin_info(&pin.s).is_none() {
            return err_at(pin, format!("{} is not a pin", pin.s));
        }
        self.emit(&[syn_id("when", at), pin.clone(), syn_id(ev, at)]);
        if let Some(d) = deb {
            self.db_id += 1;
            let v = format!("db_{}_{}", pin.s, self.db_id);
            // the first edge always counts, later ones only after the debounce time
            self.inits.push(line_of(&[syn_id(&v, at), syn("=", at), syn("-1000", at)]));
            self.emit(&[syn_id("if", at), syn_id("time", at), syn("-", at), syn_id(&v, at), syn(">=", at), d]);
            self.emit(&[syn_id(&v, at), syn("=", at), syn_id("time", at)]);
            let r = f(self);
            self.emit(&[syn_id("end", at)]);
            self.emit(&[syn_id("end", at)]);
            return r;
        }
        let r = f(self);
        self.emit(&[syn_id("end", at)]);
        r
    }

    /// After `x = ...` for a variable of a C integer type: `x = x - x % 1` (the value cut toward zero, as C stores it).
    fn trunc_after(&mut self, target: &str, at: &T) {
        if self.ints.contains(target) {
            let x = || syn_id(target, at);
            self.emit(&[x(), syn("=", at), x(), syn("-", at), x(), syn("%", at), syn_num("1", at)]);
        }
    }

    fn assign_target(&self, t: &T) -> String {
        self.rename(&t.s)
    }

    fn simple(&mut self, h: &[T], tail: bool, anchor: &T) -> Result<(), LangErr> {
        if h.is_empty() {
            return Ok(());
        }
        let t0 = &h[0];
        let w = if t0.k == K::Id { t0.s.as_str() } else { "" };
        // declarations: let / const / int x = 1, y = 2
        if w == "let" || w == "const" || w == "var" || TYPES.contains(&w) {
            let mut k = 1;
            while k < h.len() && h[k].k == K::Id && (TYPES.contains(&h[k].s.as_str()) || h[k].s == "const") && h.get(k + 1).is_some_and(|n| n.k == K::Id) {
                k += 1;
            }
            let is_int = h[..k].iter().any(|t| t.k == K::Id && is_int_type(&t.s)) && !h[..k].iter().any(|t| t.k == K::Id && matches!(t.s.as_str(), "float" | "double"));
            let parts = split_args(&h[k..]);
            for p in parts {
                if p.is_empty() {
                    continue;
                }
                if p[0].k != K::Id {
                    return err_at(&p[0], "a declaration names a variable: let level = 0");
                }
                let name = p[0].clone();
                if let Some(pi) = self.pin_info(&name.s) {
                    if pi.phys.is_some() && w == "const" {
                        continue; // `const LED = PA5`: the alias of a pin
                    }
                }
                let target = self.assign_target(&name);
                let mut l = vec![T { k: K::Id, s: target, line: name.line, col: name.col }, syn("=", &name)];
                if p.len() >= 3 && p[1].is_op("=") {
                    let e = self.rx(&p[2..])?;
                    l.extend(e);
                } else if p.len() == 1 {
                    l.push(syn_num("0", &name));
                } else {
                    return err_at(&p[1], "write let x = 5 (a variable takes its value with =)");
                }
                let tname = l[0].s.clone();
                self.emit(&l);
                if is_int {
                    self.ints.insert(tname.clone());
                    self.trunc_after(&tname, &name);
                }
            }
            return Ok(());
        }
        if w == "return" {
            let Some((_, Some(ret))) = self.scopes.last().map(|s| (&s.0, s.1.clone())) else {
                return err_at(t0, "return only works inside a function");
            };
            if !tail {
                return err_at(t0, "return must be the last statement of its branch; put the rest in an else");
            }
            if h.len() > 1 {
                let e = self.rx(&h[1..])?;
                let mut l = vec![syn_id(&ret, t0), syn("=", t0)];
                l.extend(e);
                self.emit(&l);
            }
            return Ok(());
        }
        // calls
        if t0.k == K::Id && h.get(1).is_some_and(|t| t.is_op("(")) {
            if let Some(close) = close_paren(h, 1) {
                if close == h.len() {
                    let inner = &h[2..close - 1];
                    return self.call_stmt(&t0.s, inner, t0);
                }
            }
        }
        // Serial.println(...)
        if w == "Serial" && h.get(1).is_some_and(|t| t.is_op(".")) && h.get(2).is_some_and(|t| t.k == K::Id) && h.get(3).is_some_and(|t| t.is_op("(")) {
            let close = close_paren(h, 3).unwrap_or(h.len());
            let inner = &h[4..close.saturating_sub(1).max(4)];
            let m = h[2].s.as_str();
            return match m {
                "begin" | "flush" | "end" => Ok(()),
                "print" | "write" => self.print_stmt(inner, t0, true),
                "println" => self.print_stmt(inner, t0, false),
                _ => err_at(&h[2], format!("Serial.{m} is not available; use Serial.println(a, b) to write to the Console")),
            };
        }
        // x++ / x-- / x += e
        if t0.k == K::Id && h.len() >= 2 && h[1].k == K::Op && matches!(h[1].s.as_str(), "++" | "--" | "+=" | "-=" | "*=" | "/=") {
            let target = self.assign_target(t0);
            let op = &h[1].s[..1];
            let rhs = if h[1].s.len() == 2 && (h[1].s == "++" || h[1].s == "--") {
                if h.len() != 2 {
                    return err_at(&h[2], "x++ stands alone on its line");
                }
                vec![syn_num("1", &h[1])]
            } else {
                if h.len() < 3 {
                    return err_at(&h[1], format!("{} needs a value after it", h[1].s));
                }
                self.rx(&h[2..])?
            };
            let mut l = vec![T { k: K::Id, s: target.clone(), line: t0.line, col: t0.col }, syn("=", &h[1]), T { k: K::Id, s: target, line: t0.line, col: t0.col }, syn(op, &h[1]), syn("(", &h[1])];
            l.extend(rhs);
            l.push(syn(")", &h[1]));
            self.emit(&l);
            let tn = self.assign_target(t0);
            self.trunc_after(&tn, t0);
            return Ok(());
        }
        // assignment or an old statement: rewrite the expressions, keep the shape
        let _ = anchor;
        let mut toks = h.to_vec();
        // assignment target in an inlined function
        if t0.k == K::Id && h.get(1).is_some_and(|t| t.is_op("=")) {
            let target = self.assign_target(t0);
            let rhs = self.rx(&h[2..])?;
            let mut l = vec![T { k: K::Id, s: target, line: t0.line, col: t0.col }, h[1].clone()];
            l.extend(rhs);
            self.emit(&l);
            let tn = self.assign_target(t0);
            self.trunc_after(&tn, t0);
            return Ok(());
        }
        // old statements keep their own words (print, wait, NAME on, send ...): only expressions change
        if matches!(w, "end" | "else" | "loop" | "pin" | "bus") {
            self.emit_old(&toks);
            return Ok(());
        }
        toks = self.rx(&toks)?;
        self.emit_old(&toks);
        Ok(())
    }

    fn emit_old(&mut self, toks: &[T]) {
        self.emit(toks);
    }

    /// `open`: Serial.print, the line stays open and the next print of the same instant goes on it.
    fn print_stmt(&mut self, inner: &[T], at: &T, open: bool) -> Result<(), LangErr> {
        let args = split_args(inner);
        let mut line = vec![syn_id("print", at)];
        let mut first = true;
        for a in &args {
            if a.is_empty() {
                continue;
            }
            if !first {
                line.push(syn(",", at));
            }
            first = false;
            if a.len() == 1 && a[0].k == K::Str {
                line.push(a[0].clone());
            } else {
                let e = self.rx(a)?;
                // an expression item is bracketed so that `a - b` is one value
                line.push(syn("(", at));
                line.extend(e);
                line.push(syn(")", at));
            }
        }
        if open {
            line.push(syn_id("nonl", at));
        }
        self.emit(&line);
        Ok(())
    }

    fn call_stmt(&mut self, name: &str, inner: &[T], at: &T) -> Result<(), LangErr> {
        let args = split_args(inner);
        let need = |n: usize, usage: &str| -> Result<(), LangErr> {
            if args.len() != n {
                return err_at(at, format!("{name} takes {n} value{}: {usage}", if n == 1 { "" } else { "s" }));
            }
            Ok(())
        };
        match name {
            "pinMode" => {
                need(2, "pinMode(PIN, OUTPUT)")?;
                self.pin_arg(&args[0], name, at)?;
                if !(args[1].len() == 1 && matches!(args[1][0].s.as_str(), "OUTPUT" | "INPUT" | "INPUT_PULLUP" | "INPUT_PULLDOWN")) {
                    return err_at(args[1].first().unwrap_or(at), "the mode is OUTPUT, INPUT, INPUT_PULLUP or INPUT_PULLDOWN");
                }
                Ok(())
            }
            "analogReadResolution" => {
                need(1, "analogReadResolution(12)")?;
                Ok(())
            }
            "digitalWrite" => {
                need(2, "digitalWrite(PIN, HIGH)")?;
                let p = self.pin_arg(&args[0], name, at)?;
                let v = &args[1];
                if v.len() == 1 && matches!(v[0].s.as_str(), "HIGH" | "1" | "true") {
                    self.emit(&[syn_id(&p, at), syn_id("on", at)]);
                } else if v.len() == 1 && matches!(v[0].s.as_str(), "LOW" | "0" | "false") {
                    self.emit(&[syn_id(&p, at), syn_id("off", at)]);
                } else {
                    let e = self.rx(v)?;
                    let mut l = vec![syn_id(&p, at), syn("=", at)];
                    l.extend(e);
                    self.emit(&l);
                }
                Ok(())
            }
            "toggle" => {
                need(1, "toggle(PIN)")?;
                let p = self.pin_arg(&args[0], name, at)?;
                self.emit(&[syn_id(&p, at), syn_id("toggle", at)]);
                Ok(())
            }
            "pwm" => {
                need(3, "pwm(PIN, 25kHz, 0.4)")?;
                let p = self.pin_arg(&args[0], name, at)?;
                let f = &args[1];
                if let Some(pi) = self.pin_info(&p) {
                    if let Some(want) = pi.freq.clone().or_else(|| declared_freq(&pi.explicit)) {
                        let same = f.len() == 1 && f[0].k == K::Num && freq_hz(&f[0].s) == freq_hz(&want);
                        if !same && f.len() == 1 && f[0].k == K::Num {
                            return err_at(&f[0], format!("{p} already runs at {want}; a pwm pin has one frequency, set where it is first used"));
                        }
                        if !same && !(f.len() == 1 && f[0].k == K::Num) {
                            return err_at(f.first().unwrap_or(at), format!("the frequency of {p} is fixed ({want}); it cannot be an expression. Use duty({p}, d) to change the duty"));
                        }
                    }
                }
                let e = self.rx(&args[2])?;
                let mut l = vec![syn_id(&p, at), syn("=", at)];
                l.extend(e);
                self.emit(&l);
                Ok(())
            }
            "duty" | "dac" => {
                need(2, &format!("{name}(PIN, value)"))?;
                let p = self.pin_arg(&args[0], name, at)?;
                let e = self.rx(&args[1])?;
                let mut l = vec![syn_id(&p, at), syn("=", at)];
                l.extend(e);
                self.emit(&l);
                Ok(())
            }
            "analogWrite" => {
                need(2, "analogWrite(PIN, 0..255)")?;
                let p = self.pin_arg(&args[0], name, at)?;
                let e = self.rx(&args[1])?;
                let mut l = vec![syn_id(&p, at), syn("=", at), syn("(", at)];
                l.extend(e);
                l.extend([syn(")", at), syn("/", at), syn_num("255", at)]);
                self.emit(&l);
                Ok(())
            }
            "delay" | "delayMicroseconds" => {
                need(1, &format!("{name}(500)"))?;
                let unit = if name == "delay" { "ms" } else { "us" };
                let a = &args[0];
                if a.len() == 1 && a[0].k == K::Num {
                    self.emit(&[syn_id("wait", at), with_unit(&a[0], unit)]);
                } else {
                    let e = self.rx(a)?;
                    let mut l = vec![syn_id("wait", at), syn("(", at)];
                    l.extend(e);
                    l.extend([syn(")", at), syn("*", at), syn_num(if name == "delay" { "0.001" } else { "0.000001" }, at)]);
                    self.emit(&l);
                }
                Ok(())
            }
            "attachInterrupt" => {
                if self.depth > 0 || !self.scopes.is_empty() {
                    return err_at(at, "attachInterrupt only works at the top of the program or in setup");
                }
                if args.len() < 3 || args.len() > 4 || args[0].len() != 1 || args[1].len() != 1 || args[2].len() != 1 {
                    return err_at(at, "write attachInterrupt(PIN, handler, FALLING) or attachInterrupt(PIN, handler, FALLING, 20ms)");
                }
                let h = args[1][0].clone();
                if !self.fns.contains_key(&h.s) {
                    let c: Vec<String> = self.fns.keys().cloned().collect();
                    let cs: Vec<&str> = c.iter().map(|s| s.as_str()).collect();
                    return err_at(&h, format!("{} is not a function; write fn {}() {{ ... }} first.{}", h.s, h.s, did_you_mean(&h.s, &cs)));
                }
                let ev = Self::edge_word(&args[2][0])?;
                let deb = self.debounce_arg(args.get(3).map(|a| a.as_slice()), at)?;
                let pin = args[0][0].clone();
                let saved = std::mem::take(&mut self.out);
                let r = self.when_block(&pin, ev, deb, |em| em.stmt_call(&h), at);
                let blk = std::mem::replace(&mut self.out, saved);
                self.threads.extend(blk);
                r
            }
            "print" | "println" | "log" => self.print_stmt(inner, at, false),
            _ if self.fns.contains_key(name) => {
                let mut a2 = Vec::new();
                for a in &args {
                    a2.push(self.rx(a)?);
                }
                self.inline_call(name, a2, at)?;
                Ok(())
            }
            "every" | "on" | "setup" | "loop" | "if" | "while" | "repeat" => err_at(at, format!("{name}(...) needs a {{ block after it")),
            _ => {
                let mut c: Vec<&str> = BUILTINS.to_vec();
                let fnames: Vec<String> = self.fns.keys().cloned().collect();
                c.extend(fnames.iter().map(|s| s.as_str()));
                c.extend(["Serial.println", "print", "toggle"]);
                err_at(at, format!("{name} is not a statement or function of the language.{}", did_you_mean(name, &c)))
            }
        }
    }

    fn stmt_call(&mut self, h: &T) -> Result<(), LangErr> {
        self.inline_call(&h.s, Vec::new(), h).map(|_| ())
    }
}

fn period_unit_is_freq(t: &T) -> bool {
    matches!(tokenize_for_syntax(&t.s).and_then(|v| v.into_iter().next()), Some(Tk::Num(_, 'H')))
}

fn declared_freq(explicit: &[T]) -> Option<String> {
    let at = explicit.iter().position(|t| t.is_id("pwm"))?;
    explicit.get(at + 1).filter(|t| t.k == K::Num).map(|t| t.s.clone())
}

fn freq_hz(s: &str) -> Option<f64> {
    match tokenize_for_syntax(s)?.first() {
        Some(Tk::Num(v, _)) => Some(*v),
        _ => None,
    }
}

fn collect_locals(ns: &[Node], out: &mut HashSet<String>) {
    for n in ns {
        let h = &n.head;
        if let Some(t) = h.first() {
            let w = t.s.as_str();
            if t.k == K::Id && (w == "let" || w == "var" || TYPES.contains(&w)) {
                let mut k = 1;
                while k < h.len() && h[k].k == K::Id && TYPES.contains(&h[k].s.as_str()) && h.get(k + 1).is_some_and(|x| x.k == K::Id) {
                    k += 1;
                }
                for p in split_args(&h[k..]) {
                    if let Some(f) = p.first() {
                        if f.k == K::Id {
                            out.insert(f.s.clone());
                        }
                    }
                }
            }
        }
        if let Some(b) = &n.body {
            collect_locals(b, out);
        }
        if let Some(e) = &n.els {
            collect_locals(std::slice::from_ref(e.as_ref()), out);
        }
    }
}

fn collect_fns(ns: &[Node], fns: &mut HashMap<String, FnDef>) -> Result<(), LangErr> {
    for n in ns {
        let h = &n.head;
        let Some(t) = h.first() else { continue };
        let is_fn = n.body.is_some()
            && t.k == K::Id
            && ((matches!(t.s.as_str(), "fn" | "void") && h.get(1).is_some_and(|x| x.k == K::Id)) || (TYPES.contains(&t.s.as_str()) && h.get(1).is_some_and(|x| x.k == K::Id) && h.get(2).is_some_and(|x| x.is_op("("))));
        if is_fn {
            let name = h[1].s.clone();
            if name == "setup" || name == "loop" {
                continue;
            }
            let open = h.iter().position(|x| x.is_op("(")).ok_or_else(|| LangErr { line: t.line, col: t.col, msg: format!("write fn {name}(a, b) {{ ... }}") })?;
            let close = close_paren(h, open).ok_or_else(|| LangErr { line: t.line, col: t.col, msg: "a ( has no matching )".into() })?;
            let mut params = Vec::new();
            for a in split_args(&h[open + 1..close - 1]) {
                match a.iter().rev().find(|x| x.k == K::Id) {
                    Some(p) => params.push(p.s.clone()),
                    None => return err_at(&a[0], "a parameter is a name, e.g. fn f(x, y)"),
                }
            }
            if fns.contains_key(&name) {
                return err_at(&h[1], format!("{name} is defined twice"));
            }
            if BUILTINS.contains(&name.as_str()) || matches!(name.as_str(), "map" | "constrain" | "print" | "log" | "volts") {
                return err_at(&h[1], format!("{name} is a word of the language; pick another function name"));
            }
            let body = n.body.clone().unwrap();
            let mut locals = HashSet::new();
            collect_locals(&body, &mut locals);
            for p in &params {
                locals.remove(p);
            }
            fns.insert(name, FnDef { params, body, locals, at: t.clone() });
        } else if let Some(b) = &n.body {
            let _ = b;
        }
    }
    Ok(())
}

/// Words that look like variables: every name assigned or declared in the source.
fn user_vars(toks: &[T]) -> HashSet<String> {
    let mut s = HashSet::new();
    for k in 0..toks.len() {
        if toks[k].k == K::Id && toks.get(k + 1).is_some_and(|n| n.is_op("=")) {
            s.insert(toks[k].s.clone());
        }
    }
    s
}

/// Lower a program in the new style to the line-based MCU language.
pub fn lower(code: &str) -> Result<Lowered, LangErr> {
    let toks = lex(code)?;
    let mut decls = collect(&toks);
    resolve_roles(&mut decls)?;
    let mut p = P { toks: &toks, i: 0, unclosed: None };
    let tree = p.block(true, None)?;
    let mut fns = HashMap::new();
    collect_fns(&tree, &mut fns)?;
    let pins: Vec<PinInfo> = decls
        .iter()
        .filter_map(|d| if let Decl::Pin(p) = d { Some(p.clone()) } else { None })
        .collect();
    let mut adc_bits = None;
    for k in 0..toks.len() {
        if toks[k].is_id("analogReadResolution") && toks.get(k + 2).is_some_and(|n| n.k == K::Num) {
            if let Ok(v) = toks[k + 2].s.parse::<u32>() {
                if (1..=24).contains(&v) {
                    adc_bits = Some(v);
                }
            }
        }
    }
    let mut em = Em {
        fns,
        pins,
        user_vars: user_vars(&toks),
        out: Vec::new(),
        top: Vec::new(),
        threads: Vec::new(),
        loop_: Vec::new(),
        inits: Vec::new(),
        call_id: 0,
        stack: Vec::new(),
        scopes: Vec::new(),
        dt: None,
        depth: 0,
        adc_bits,
        db_id: 0,
        seen_loop: None,
        ints: HashSet::new(),
    };
    em.nodes(&tree, false)?;
    let _ = em.fns.values().map(|f| &f.at).count();
    // section order: declarations, once-only lines, event / timer threads, the loop
    let mut lines: Vec<OutLine> = Vec::new();
    for d in &decls {
        match d {
            Decl::Pin(pi) => {
                if !pi.explicit.is_empty() {
                    lines.push(line_of(&pi.explicit));
                    continue;
                }
                let at = T { k: K::Id, s: String::new(), line: pi.uses.first().map_or(1, |u| u.1), col: pi.uses.first().map_or(1, |u| u.2) };
                let mut l = vec![syn_id("pin", &at), syn_id(&pi.name, &at)];
                if let Some(ph) = &pi.phys {
                    l.push(syn("=", &at));
                    l.push(syn_id(ph, &at));
                }
                match pi.role.unwrap_or(Role::In) {
                    Role::Out => l.push(syn_id("out", &at)),
                    Role::In => {
                        l.push(syn_id("in", &at));
                        if pi.pull > 0 {
                            l.push(syn_id("pullup", &at));
                        } else if pi.pull < 0 {
                            l.push(syn_id("pulldown", &at));
                        }
                    }
                    Role::Analog => {
                        l.push(syn_id("analog", &at));
                        if let Some(b) = em.adc_bits {
                            l.push(syn_id("bits", &at));
                            l.push(syn_num(&b.to_string(), &at));
                        }
                    }
                    Role::Dac => l.push(syn_id("dac", &at)),
                    Role::Pwm => {
                        l.push(syn_id("pwm", &at));
                        l.push(syn_num(pi.freq.as_deref().unwrap_or("490Hz"), &at));
                    }
                }
                lines.push(line_of(&l));
            }
            Decl::Bus { toks, .. } => lines.push(line_of(toks)),
        }
    }
    lines.extend(std::mem::take(&mut em.inits));
    lines.extend(std::mem::take(&mut em.out));
    lines.extend(std::mem::take(&mut em.top));
    lines.extend(std::mem::take(&mut em.threads));
    lines.extend(std::mem::take(&mut em.loop_));
    if lines.is_empty() {
        lines.push(OutLine { text: String::new(), spans: Vec::new() });
    }
    Ok(Lowered { lines })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::devices::ext::mcu_lang::{compile, detect, pin_names, Lang};

    pub const BLINK: &str = "const LED = PA5\nsetup { pinMode(LED, OUTPUT) }\nloop {\n  digitalWrite(LED, HIGH); delay(500ms)\n  digitalWrite(LED, LOW);  delay(500ms)\n}\n";

    pub const BUCK: &str = "const DIVIDER = 4.0\npin VOUT_SENSE = PA0 analog 12bit\npin GATE       = PA8 pwm 100kHz\nlet target = 5.0, kp = 0.005, ki = 150, integ = 0.35\n\nevery(50us) {\n  let vout = volts(VOUT_SENSE) * DIVIDER\n  let err  = target - vout\n  integ = clamp(integ + ki * err * dt, 0, 0.9)\n  duty(GATE, clamp(integ + kp * err, 0, 0.9))\n}\nevery(1ms) { Serial.println(\"Vout\", vout, \"duty\", duty(GATE)) }\n";

    pub const FAN: &str = "pin BTN = PB0 in pullup\npin FAN = PA8 pwm 25kHz\nlet level = 0\non(BTN, FALLING, debounce: 20ms) {\n  level = (level + 1) % 4\n  duty(FAN, level / 3)\n}\n";

    #[test]
    fn all_three_compile() {
        for c in [BLINK, BUCK, FAN] {
            assert!(compile(c).is_ok(), "{:?}", compile(c).err());
        }
        assert_eq!(pin_names(FAN), ["VDD", "GND", "BTN", "FAN"]);
        assert_eq!(detect(FAN, None), Lang::Mcu);
    }

    fn err_of(code: &str) -> LangErr {
        match compile(code) {
            Ok(_) => panic!("compiled: {code}"),
            Err(e) => e,
        }
    }

    #[test]
    fn lowering_text_of_the_basic_statements() {
        let t = lower("pin A analog\nlet n = 0\nloop {\n  if (digitalRead(B) == LOW && n < 3) n++\n  else if (n >= 3) { toggle(O) } else { n = 0 }\n  while (!digitalRead(B)) delay(2)\n  Serial.println(\"n=\", n)\n}\n").unwrap().text();
        assert!(t.contains("pin A analog\npin B in\npin O out\n"), "{t}");
        assert!(t.contains("if ( B == 0 and n < 3 )\nn = n + ( 1 )\nelse if ( n >= 3 )\nO toggle\nelse\nn = 0\nend"), "{t}");
        assert!(t.contains("while ( ( not B ) )\nwait 2ms\nend"), "{t}");
        assert!(t.contains("print \"n=\" , ( n )"), "{t}");
    }

    #[test]
    fn allman_braces_block_comments_and_a_setup_after_the_loop() {
        let code = "/* a sketch\n   with a block comment */\nvoid loop()\n{\n  digitalWrite(PA1, HIGH);\n  delay(1);\n}\nvoid setup()\n{\n  pinMode(PA1, OUTPUT);\n  x = 5;\n}\n";
        let p = compile(code).unwrap();
        assert_eq!(p.pins.len(), 1);
        // setup runs before the loop whatever the order in the file
        let t = lower(code).unwrap().text();
        assert!(t.find("x = 5").unwrap() < t.find("loop").unwrap(), "{t}");
    }

    #[test]
    fn every_statement_has_a_plain_error_at_the_source_position() {
        let e = err_of("loop {\n  for (i = 0; i < 3; i++) { }\n}\n");
        assert!(e.line == 2 && e.col == 3 && e.msg.contains("repeat"), "{e:?}");
        let e = err_of("fn f(x) { return f(x) }\nloop { y = f(1) }\n");
        assert!(e.line == 1 && e.msg.contains("calls itself"), "{e:?}");
        let e = err_of("fn f(x) {\n  return 1\n  x = 2\n}\nloop { y = f(1) }\n");
        assert!(e.line == 2 && e.msg.contains("last statement"), "{e:?}");
        let e = err_of("loop {\n  digitalWrite(P, HIGH)\n  y = analogRead(P)\n}\n");
        assert!(e.line == 3 && e.msg.contains("P is a digital output on line 2") && e.msg.contains("an analog input"), "{e:?}");
        let e = err_of("loop {\n  pwm(F, 1kHz, 0.5)\n  pwm(F, 2kHz, 0.5)\n}\n");
        assert!(e.line == 3 && e.msg.contains("one frequency"), "{e:?}");
        let e = err_of("loop {\n  digitalWrite(PA1)\n}\n");
        assert!(e.line == 2 && e.msg.contains("takes 2 values"), "{e:?}");
        let e = err_of("loop {\n  while (g(1)) { }\n}\nfn g(x) { return x }\n");
        assert!(e.line == 2 && e.msg.contains("while condition"), "{e:?}");
        let e = err_of("loop {\n  x = 1 +\n}\n");
        assert!(e.line == 2, "{e:?}");
        let e = err_of("setup {\n  x = 1\n");
        assert!(e.line == 1 && e.msg.contains("no matching }"), "{e:?}");
        let e = err_of("loop { }\nloop { }\n");
        assert!(e.line == 2 && e.msg.contains("one loop"), "{e:?}");
        let e = err_of("on(B, SOMETIMES) { }\n");
        assert!(e.line == 1 && e.msg.contains("RISING, FALLING or CHANGE"), "{e:?}");
        let e = err_of("every(100) { }\n");
        assert!(e.line == 1 && e.msg.contains("every(50us)"), "{e:?}");
    }

    #[test]
    fn typo_gets_a_suggestion() {
        let e = err_of("pin LED out\nloop\n  LDE toggle\nend\n");
        assert!(e.msg.contains("Did you mean LED"), "{e:?}");
        let e = err_of("loop {\n  delya(5)\n}\n");
        assert!(e.msg.contains("Did you mean delay"), "{e:?}");
        let e = err_of("pin POTENTIOMETER analog\nloop\n  x = POTENTIOMETRE\n  wait 1ms\nend\n");
        assert!(e.msg.contains("Did you mean POTENTIOMETER"), "{e:?}");
    }

    #[test]
    fn pins_are_found_even_when_the_program_has_an_error() {
        let p = pin_specs_of("pin A = PA0 analog\nloop {\n  digitalWrite(B, 1 +\n}\n");
        assert_eq!(p, [("A".to_string(), 'l', Some("PA0".to_string())), ("B".to_string(), 'r', None)]);
    }

    fn pin_specs_of(code: &str) -> Vec<(String, char, Option<String>)> {
        scan_pins(code).into_iter().map(|p| (p.name, p.side, p.phys)).collect()
    }

    #[test]
    fn roles_and_sides_follow_the_use() {
        let p = pin_specs_of("loop {\n  a = analogRead(AIN)\n  digitalWrite(OUT1, a > 100)\n  if (digitalRead(BTN) == LOW) pwm(FAN, 20kHz, 0.5)\n}\nconst LED = PA5\nsetup { pinMode(LED, OUTPUT); pinMode(IN2, INPUT_PULLUP) }\n");
        let names: Vec<&str> = p.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(names, ["AIN", "OUT1", "BTN", "FAN", "LED", "IN2"]);
        let sides: String = p.iter().map(|x| x.1).collect();
        assert_eq!(sides, "lrlrrl");
        assert_eq!(p[4].2.as_deref(), Some("PA5"));
    }

    #[test]
    fn the_old_style_is_left_alone() {
        let code = "pin LED out\npin BTN in pullup\nloop\n  if BTN is low\n    LED on\n  else\n    LED off\n  end\n  wait 10ms\nend\n";
        assert!(!needs_lowering(code));
        assert!(needs_lowering("pin LED out\nloop\n  LED on\n  digitalWrite(LED, 1)\nend\n") == true);
    }

    #[test]
    fn mixed_old_and_new_statements_run_together() {
        // old statements (`LED on`, `wait 10ms`, `end`) inside a program that uses the new calls
        let p = compile("pin LED out\npin BTN in pullup\nloop\n  if digitalRead(BTN) == LOW\n    LED on\n  else\n    LED off\n  end\n  wait 10ms\nend\n").unwrap();
        assert_eq!(p.pins.len(), 2);
    }

    #[test]
    fn inferred_pwm_frequency_comes_from_the_first_call_and_dt_from_the_rate() {
        let t = lower("every(20kHz) { x = dt }\nloop { pwm(P, 25kHz, 0.5); pwm(P, 25000, 0.4) }\n").unwrap().text();
        assert!(t.contains("pin P pwm 25kHz"), "{t}");
        assert!(t.contains("x = ( 1 / 20kHz )"), "{t}");
    }
}
