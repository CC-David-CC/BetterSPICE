//! The MCU language (docs/MCU_PERIPHERALS.md): a small line-based language of
//! our own for the `mcu` part. This module tokenizes and compiles a program
//! into one instruction list per thread (the main program, each `every`,
//! each `when`); `mcu_run.rs` interprets it against the pins.
//!
//! ```text
//! pin LED out
//! pin BTN in pullup
//! loop
//!   if BTN is low
//!     LED on
//!   else
//!     LED off
//!   end
//!   wait 10ms
//! end
//! ```
//!
//! Decisions (simplest option, documented): one statement per line; `#` or
//! `//` start a comment; names are case-sensitive, keywords lower case;
//! numbers are f64; every variable is global and starts at 0; top-level
//! statements run once at start, then `loop` repeats; a `send` / `read`
//! blocks its thread until the bus transfer is done.

use std::fmt::Write as _;

/// The language of an `mcu` part's code.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Lang {
    /// the MCU language (line-based, or with the Arduino-flavoured surface of mcu_syntax.rs)
    Mcu,
    /// a Rhai program (`fn init(s)`, `fn step(s, t, ain)`) on the ctrl engine
    Rhai,
}

/// `code` with comments and strings blanked (newlines kept), so that a word in a comment never counts.
/// `//`, `#` and `/* */` are comments; `#{` is a Rhai map and stays.
pub fn blank(code: &str) -> String {
    let ch: Vec<char> = code.chars().collect();
    let mut out = String::with_capacity(code.len());
    let mut i = 0;
    while i < ch.len() {
        let c = ch[i];
        if c == '"' {
            out.push(' ');
            i += 1;
            while i < ch.len() && ch[i] != '"' && ch[i] != '\n' {
                if ch[i] == '\\' {
                    out.push(' ');
                    i += 1;
                }
                out.push(' ');
                i += 1;
            }
            if i < ch.len() && ch[i] == '"' {
                out.push(' ');
                i += 1;
            }
        } else if (c == '/' && ch.get(i + 1) == Some(&'/')) || (c == '#' && ch.get(i + 1) != Some(&'{')) {
            while i < ch.len() && ch[i] != '\n' {
                out.push(' ');
                i += 1;
            }
        } else if c == '/' && ch.get(i + 1) == Some(&'*') {
            out.push_str("  ");
            i += 2;
            while i < ch.len() && !(ch[i] == '*' && ch.get(i + 1) == Some(&'/')) {
                out.push(if ch[i] == '\n' { '\n' } else { ' ' });
                i += 1;
            }
            if i < ch.len() {
                out.push_str("  ");
                i += 2;
            }
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// Names after `fn ` followed by `(` in (blanked) code.
fn fn_defs(b: &str) -> Vec<String> {
    let bytes = b.as_bytes();
    let mut v = Vec::new();
    let mut i = 0;
    while let Some(k) = b[i..].find("fn ") {
        let s = i + k;
        let before_ok = s == 0 || !(bytes[s - 1].is_ascii_alphanumeric() || bytes[s - 1] == b'_');
        let rest = b[s + 3..].trim_start();
        let name: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
        if before_ok && !name.is_empty() && rest[name.len()..].trim_start().starts_with('(') {
            v.push(name);
        }
        i = s + 3;
    }
    v
}

/// Does the (blanked) code contain something only the MCU language has?
fn has_mcu_marker(b: &str) -> bool {
    const CALLS: [&str; 15] = ["pinMode(", "digitalWrite(", "digitalRead(", "analogRead(", "attachInterrupt(", "Serial.", "millis(", "micros(", "delayMicroseconds(", "analogWrite(", "analogReadResolution(", "delay(", "duty(", "toggle(", "volts("];
    if CALLS.iter().any(|c| b.contains(c)) {
        return true;
    }
    for line in b.lines() {
        let t = line.trim();
        let w: Vec<&str> = t.split_whitespace().collect();
        if w.len() >= 3 && w[0] == "pin" && is_ident(w[1]) && (w[2] == "=" || matches!(w[2], "out" | "in" | "analog" | "dac" | "pwm" | "complement")) {
            return true;
        }
        if w.len() >= 3 && w[0] == "bus" && is_ident(w[1]) && matches!(w[2], "uart" | "i2c" | "spi" | "can") {
            return true;
        }
        if t == "loop" || t == "setup" || t.starts_with("loop {") || t.starts_with("loop{") || t.starts_with("on(") || t.starts_with("on (") || t.starts_with("setup {") || t.starts_with("setup{") || t.starts_with("setup(") || t.starts_with("void setup") || t.starts_with("void loop") || t.starts_with("every ") || t.starts_with("every(") || t.starts_with("when ") || (w.len() >= 2 && w[0] == "wait" && !t.contains('(')) {
            return true;
        }
    }
    false
}

/// The language of an `mcu` part's code. `tag` is the part's `lang` parameter (`"mcu"`, `"rhai"`, or `"auto"` / none).
/// Auto: a program that defines `fn init(` / `fn step(` is Rhai, as is one with any `fn name(` and nothing of the
/// MCU language in it (`pin LED out`, `setup`, `pinMode(`, `wait 10ms` ...). Comments and strings never count.
pub fn detect(code: &str, tag: Option<&str>) -> Lang {
    match tag {
        Some("rhai") => return Lang::Rhai,
        Some("mcu") => return Lang::Mcu,
        _ => {}
    }
    let b = blank(code);
    let fns = fn_defs(&b);
    if fns.is_empty() {
        return Lang::Mcu;
    }
    if fns.iter().any(|f| f == "step" || f == "init") {
        return Lang::Rhai;
    }
    if has_mcu_marker(&b) {
        Lang::Mcu
    } else {
        Lang::Rhai
    }
}

/// Old Rhai programs (`fn step(s, t, ain) { ... }`) keep running on the ctrl engine.
pub fn is_rhai(code: &str) -> bool {
    detect(code, None) == Lang::Rhai
}

fn is_ident(s: &str) -> bool {
    let mut c = s.chars();
    matches!(c.next(), Some(ch) if ch.is_ascii_alphabetic() || ch == '_') && c.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

/// " Did you mean X?" for a name that is not known (edit distance of at most a third of the length, 1 to 2).
pub fn did_you_mean(name: &str, cands: &[&str]) -> String {
    fn dist(a: &str, b: &str) -> usize {
        // edit distance with swapped neighbours counting once (LDE for LED)
        let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
        let mut m = vec![vec![0usize; b.len() + 1]; a.len() + 1];
        for (i, row) in m.iter_mut().enumerate() {
            row[0] = i;
        }
        for j in 0..=b.len() {
            m[0][j] = j;
        }
        for i in 1..=a.len() {
            for j in 1..=b.len() {
                let sub = m[i - 1][j - 1] + (a[i - 1] != b[j - 1]) as usize;
                m[i][j] = sub.min(m[i - 1][j] + 1).min(m[i][j - 1] + 1);
                if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                    m[i][j] = m[i][j].min(m[i - 2][j - 2] + 1);
                }
            }
        }
        m[a.len()][b.len()]
    }
    let lim = (name.chars().count() / 3).clamp(1, 2);
    let mut best: Option<(usize, &str)> = None;
    for c in cands {
        if *c == name {
            continue;
        }
        let d = dist(&name.to_ascii_lowercase(), &c.to_ascii_lowercase());
        if d <= lim && best.is_none_or(|b| d < b.0) {
            best = Some((d, c));
        }
    }
    best.map_or(String::new(), |(_, c)| format!(" Did you mean {c}?"))
}

fn strip_comment(line: &str) -> &str {
    let mut in_str = false;
    let b = line.as_bytes();
    let mut k = 0;
    while k < b.len() {
        match b[k] {
            b'"' => in_str = !in_str,
            b'\\' if in_str => k += 1,
            b'#' if !in_str => return &line[..k],
            b'/' if !in_str && b.get(k + 1) == Some(&b'/') => return &line[..k],
            _ => {}
        }
        k += 1;
    }
    line
}

/// A pin the program declares: name, side ('l' / 'r') and the chip pin it is wired to (`pin VOUT = PA0 analog`).
pub use super::mcu_syntax::PinSpec;

/// The schematic pins a program declares, in order. A tolerant scan (lines with errors still give their pins),
/// mirrored by `mcuPins` in ui/src/editor/symbols/ext-pins.ts. VDD and GND are not listed.
pub fn pin_specs(code: &str) -> Vec<PinSpec> {
    if super::mcu_syntax::needs_lowering(code) {
        return super::mcu_syntax::scan_pins(code);
    }
    let mut out: Vec<PinSpec> = Vec::new();
    let mut push = |n: &str, side: char, phys: Option<String>| {
        if is_ident(n) && !out.iter().any(|x| x.name == n) && n != "VDD" && n != "GND" {
            out.push(PinSpec { name: n.to_string(), side, phys });
        }
    };
    for line in code.lines() {
        let t: Vec<&str> = strip_comment(line).split_whitespace().collect();
        if t.len() < 3 {
            continue;
        }
        if t[0] == "pin" {
            let (kind, phys) = if t[2] == "=" && t.len() >= 5 { (t[4], Some(t[3].to_string())) } else { (t[2], None) };
            let side = if matches!(kind, "in" | "analog") { 'l' } else { 'r' };
            push(t[1], side, phys);
        } else if t[0] == "bus" {
            let sides: &[char] = match t[2] {
                "uart" => &['r', 'l'],
                "i2c" => &['r', 'r'],
                "spi" => &['r', 'r', 'l', 'r'],
                "can" => &['r', 'l'],
                _ => &[],
            };
            for (k, &s) in sides.iter().enumerate() {
                match t.get(3 + k) {
                    Some(n) if is_ident(n) => push(n, s, None),
                    _ => break,
                }
            }
        }
    }
    out
}

/// The schematic pins a program declares, in order: (name, side 'l' / 'r').
pub fn declared_pins(code: &str) -> Vec<(String, char)> {
    pin_specs(code).into_iter().map(|p| (p.name, p.side)).collect()
}

/// Full pin list of a generic MCU running this program: VDD, GND, then the declared pins.
pub fn pin_names(code: &str) -> Vec<String> {
    let mut v = vec!["VDD".to_string(), "GND".to_string()];
    v.extend(declared_pins(code).into_iter().map(|x| x.0));
    v
}

/// Arduino and board names of the preset chips: `D13` of an Uno is PB5 of the ATmega328P.
pub fn board_alias(variant: &str, name: &str) -> Option<String> {
    let n = name;
    let digits = |p: &str| -> Option<usize> { n.strip_prefix(p).and_then(|d| d.parse::<usize>().ok()) };
    match variant {
        "atmega328p_tqfp32" => {
            if n == "LED_BUILTIN" {
                return Some("PB5".into());
            }
            if let Some(d) = digits("D") {
                return Some(match d {
                    0..=7 => format!("PD{d}"),
                    8..=13 => format!("PB{}", d - 8),
                    _ => return None,
                });
            }
            if let Some(a) = digits("A") {
                return Some(match a {
                    0..=5 => format!("PC{a}"),
                    6 => "ADC6".into(),
                    7 => "ADC7".into(),
                    _ => return None,
                });
            }
            None
        }
        "attiny85_dip8" => match n {
            "D0" => Some("PB0".into()),
            "D1" | "LED_BUILTIN" => Some("PB1".into()),
            "D2" | "A1" => Some("PB2".into()),
            "D3" | "A3" => Some("PB3".into()),
            "D4" | "A2" => Some("PB4".into()),
            "D5" | "A0" => Some("PB5".into()),
            _ => None,
        },
        "stm32f103c8_lqfp48" => {
            if n == "LED_BUILTIN" {
                return Some("PC13".into());
            }
            if let Some(a) = digits("A") {
                return Some(match a {
                    0..=7 => format!("PA{a}"),
                    8 | 9 => format!("PB{}", a - 8),
                    _ => return None,
                });
            }
            None
        }
        _ => None,
    }
}

// ------------------------------------------------------------------ tokens

#[derive(Clone, Debug, PartialEq)]
pub enum Tk {
    Id(String),
    /// value, unit letter ('s' time, 'H' frequency, 'V', 'A', 'O' ohm, '%', ' ' none)
    Num(f64, char),
    Str(String),
    Op(&'static str),
}

#[derive(Clone, Debug)]
struct Tok {
    t: Tk,
    col: usize,
}

/// A compile error: line, column (1-based) and message.
#[derive(Clone, Debug)]
pub struct LangErr {
    pub line: usize,
    pub col: usize,
    pub msg: String,
}

fn err<T>(line: usize, col: usize, msg: impl Into<String>) -> Result<T, LangErr> {
    Err(LangErr { line, col, msg: msg.into() })
}

const OPS: [&str; 20] = ["<=", ">=", "==", "!=", "<<", ">>", "+", "-", "*", "/", "%", "(", ")", ",", "<", ">", "=", "&", "|", "."];

fn unit_scale(suffix: &str) -> Option<(f64, char)> {
    if suffix.is_empty() {
        return Some((1.0, ' '));
    }
    if suffix == "%" {
        return Some((0.01, '%'));
    }
    let units: [(&str, char); 14] = [("baud", ' '), ("bps", ' '), ("bits", ' '), ("bit", ' '), ("Hz", 'H'), ("hz", 'H'), ("ohm", 'O'), ("Ohm", 'O'), ("Ω", 'O'), ("V", 'V'), ("v", 'V'), ("A", 'A'), ("s", 's'), ("S", 's')];
    let (pre, unit) = units.iter().find_map(|(u, c)| suffix.strip_suffix(u).map(|p| (p, *c))).unwrap_or((suffix, ' '));
    let m = match pre {
        "" => 1.0,
        "p" => 1e-12,
        "n" => 1e-9,
        "u" | "µ" => 1e-6,
        "m" => 1e-3,
        "k" | "K" => 1e3,
        "M" | "meg" => 1e6,
        "G" => 1e9,
        _ => return None,
    };
    // "M" alone or with a unit is mega; "m" is milli ("ms", "mV")
    Some((m, unit))
}

fn tokenize(line: &str, ln: usize) -> Result<Vec<Tok>, LangErr> {
    let s = strip_comment(line);
    let ch: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < ch.len() {
        let c = ch[i];
        let col = i + 1;
        if c.is_whitespace() {
            i += 1;
        } else if c == '"' {
            let mut v = String::new();
            i += 1;
            loop {
                match ch.get(i) {
                    None => return err(ln, col, "the text has no closing quote. End it with \""),
                    Some('"') => {
                        i += 1;
                        break;
                    }
                    Some('\\') => {
                        v.push(match ch.get(i + 1) {
                            Some('n') => '\n',
                            Some('r') => '\r',
                            Some('t') => '\t',
                            Some(&o) => o,
                            None => '\\',
                        });
                        i += 2;
                    }
                    Some(&o) => {
                        v.push(o);
                        i += 1;
                    }
                }
            }
            out.push(Tok { t: Tk::Str(v), col });
        } else if c.is_ascii_digit() || (c == '.' && ch.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let start = i;
            let v: f64;
            if c == '0' && matches!(ch.get(i + 1), Some('x') | Some('X') | Some('b') | Some('B')) {
                let radix = if matches!(ch[i + 1], 'x' | 'X') { 16 } else { 2 };
                i += 2;
                let ds = i;
                while i < ch.len() && (ch[i].is_digit(radix) || ch[i] == '_') {
                    i += 1;
                }
                let digits: String = ch[ds..i].iter().filter(|&&d| d != '_').collect();
                v = match u64::from_str_radix(&digits, radix) {
                    Ok(n) => n as f64,
                    Err(_) => return err(ln, col, format!("{} is not a number", ch[start..i].iter().collect::<String>())),
                };
                if i < ch.len() && (ch[i].is_alphanumeric()) {
                    return err(ln, col, format!("{} is not a number. Hex numbers look like 0x3C", ch[start..=i].iter().collect::<String>()));
                }
                out.push(Tok { t: Tk::Num(v, ' '), col });
                continue;
            }
            while i < ch.len() && (ch[i].is_ascii_digit() || ch[i] == '.' || ch[i] == '_') {
                i += 1;
            }
            let mut text: String = ch[start..i].iter().filter(|&&d| d != '_').collect();
            // exponent 1e-3
            if i < ch.len() && (ch[i] == 'e' || ch[i] == 'E') && ch.get(i + 1).is_some_and(|d| d.is_ascii_digit() || ((*d == '-' || *d == '+') && ch.get(i + 2).is_some_and(|e| e.is_ascii_digit()))) {
                let es = i;
                i += 2;
                while i < ch.len() && ch[i].is_ascii_digit() {
                    i += 1;
                }
                text.extend(&ch[es..i]);
            }
            // 4k7: prefix letter between digits
            if i + 1 < ch.len() && "pnumkKMGR".contains(ch[i]) && ch[i + 1].is_ascii_digit() && !text.contains('.') {
                let p = ch[i];
                i += 1;
                let ds = i;
                while i < ch.len() && ch[i].is_ascii_digit() {
                    i += 1;
                }
                text = format!("{}.{}", text, ch[ds..i].iter().collect::<String>());
                let tail: String = ch[i..].iter().take_while(|d| d.is_alphabetic() || **d == 'Ω').collect();
                i += tail.chars().count();
                let pre = if p == 'R' { String::new() } else { p.to_string() };
                let Some((m, u)) = unit_scale(&format!("{pre}{tail}")) else {
                    return err(ln, col, format!("{} is not a number with a unit. Write e.g. 4k7, 10ms, 25kHz", ch[start..i].iter().collect::<String>()));
                };
                let Ok(x) = text.parse::<f64>() else { return err(ln, col, format!("{text} is not a number")) };
                out.push(Tok { t: Tk::Num(x * m, u), col });
                continue;
            }
            let Ok(x) = text.parse::<f64>() else { return err(ln, col, format!("{text} is not a number")) };
            // `50%` is a percentage, `7%3` is 7 modulo 3: a % right before a digit, a name or a bracket is the operator
            let pct = |k: usize| !ch.get(k + 1).is_some_and(|n| n.is_alphanumeric() || *n == '_' || *n == '(' || *n == '.');
            let mut e = i;
            while e < ch.len() && (ch[e].is_alphabetic() || (ch[e] == '%' && pct(e)) || ch[e] == 'Ω' || ch[e] == 'µ') {
                e += 1;
            }
            let tail: String = ch[i..e].iter().collect();
            i += tail.chars().count();
            let Some((m, u)) = unit_scale(&tail) else {
                return err(ln, col, format!("{}{} is not a number with a unit. Write e.g. 10ms, 100us, 25kHz, 3.3V, 4k7, 50%", text, tail));
            };
            v = x * m;
            out.push(Tok { t: Tk::Num(v, u), col });
        } else if c.is_alphabetic() || c == '_' {
            let start = i;
            while i < ch.len() && (ch[i].is_alphanumeric() || ch[i] == '_') {
                i += 1;
            }
            out.push(Tok { t: Tk::Id(ch[start..i].iter().collect()), col });
        } else {
            let rest: String = ch[i..ch.len().min(i + 2)].iter().collect();
            let Some(op) = OPS.iter().find(|o| rest.starts_with(**o)) else {
                return err(ln, col, format!("'{c}' is not part of the language"));
            };
            i += op.len();
            out.push(Tok { t: Tk::Op(op), col });
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ program

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum BusKind {
    Uart,
    I2c,
    Spi,
    Can,
}

impl BusKind {
    pub fn word(self) -> &'static str {
        match self {
            BusKind::Uart => "uart",
            BusKind::I2c => "i2c",
            BusKind::Spi => "spi",
            BusKind::Can => "can",
        }
    }
}

/// Role of a pin: plain or as a bus line.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PinKind {
    /// push-pull or open-drain output, initial level
    Out { od: bool, high: bool },
    /// digital input: pull 1 up, -1 down, 0 none
    In { pull: i8 },
    Analog { bits: u32 },
    Dac { bits: u32 },
    Pwm { freq: f64 },
    /// complementary output of pwm pin `of` (index in `pins`): high while that pin's PWM is low, with `dead` seconds
    /// of dead time before each output turns on (`pin LO complement HI dead 200ns`)
    Comp { of: usize, dead: f64 },
    /// bus line: bus index, line index within the bus (uart TX RX, i2c SDA SCL, spi SCK MOSI MISO CS, can TX RX)
    Bus { bus: usize, line: u8 },
}

#[derive(Clone, Debug)]
pub struct PinDecl {
    pub name: String,
    pub kind: PinKind,
    pub line: usize,
    /// the chip pin this one is wired to (`pin VOUT_SENSE = PA0 analog`), or the board name (`D13`)
    pub phys: Option<String>,
}

#[derive(Clone, Debug)]
pub struct BusDecl {
    pub name: String,
    pub kind: BusKind,
    pub rate: f64,
    /// declared pin indices, in line order
    pub pins: Vec<usize>,
    pub line: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Field {
    Byte,
    Id,
    Len,
    Ack,
    Counts,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Func {
    Min,
    Max,
    Abs,
    Clamp,
    Round,
    Floor,
    Map,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Bin {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Lt,
    Gt,
    Le,
    Ge,
    Eq,
    Ne,
    And,
    Or,
    BitAnd,
    BitOr,
    Shl,
    Shr,
}

#[derive(Clone, Debug)]
pub enum Expr {
    Num(f64),
    Var(usize),
    Pin(usize),
    /// bus or pin field: (index, is_bus, field, optional index argument)
    Field(usize, bool, Field, Option<Box<Expr>>),
    Time,
    Neg(Box<Expr>),
    Not(Box<Expr>),
    Bin(Bin, Box<Expr>, Box<Expr>),
    Call(Func, Vec<Expr>),
}

#[derive(Clone, Debug)]
pub enum Item {
    Str(String),
    Expr(Expr),
    /// 5x7 font columns of a text (for graphic displays)
    Font(String),
}

#[derive(Clone, Debug)]
pub enum Ins {
    /// write a pin: level / duty / volts
    Set(usize, Expr),
    /// on (1), off (0), toggle (2)
    Level(usize, u8),
    Var(usize, Expr),
    Wait(Expr),
    Jmp(usize),
    /// jump when the expression is false (0)
    Jz(Expr, usize),
    RepInit(usize, Expr),
    /// repeat counter test: exit to the target when done, else count down
    RepTest(usize, usize),
    /// back edge of while / repeat (yields after many steps at one instant)
    Back(usize),
    /// end of `loop`: a pass that took no time lasts `tick`
    LoopBack(usize),
    /// the values of a print line, and whether the line stays open (Serial.print): the next print of the same instant goes on it
    Print(Vec<Item>, bool),
    Send(usize, Vec<Item>, Option<usize>),
    /// read: bus, address (i2c), count, target variable
    Read(usize, Option<Expr>, Option<Expr>, usize),
    End,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Trig {
    Main,
    Every(f64),
    Rise(usize),
    Fall(usize),
    Change(usize),
    Gets(usize),
}

#[derive(Clone, Debug)]
pub struct Thread {
    pub trig: Trig,
    pub code: Vec<Ins>,
    pub lines: Vec<usize>,
}

#[derive(Clone, Debug, Default)]
pub struct Program {
    pub pins: Vec<PinDecl>,
    pub buses: Vec<BusDecl>,
    pub vars: Vec<String>,
    pub threads: Vec<Thread>,
    pub nslots: usize,
}

const KEYWORDS: &[&str] = &[
    "pin", "bus", "loop", "every", "when", "end", "if", "else", "while", "repeat", "wait", "print", "nonl", "send", "read", "into", "on", "off", "toggle", "high", "low", "is", "and", "or", "not", "rises", "falls", "changes", "gets", "time",
    "true", "false", "font", "out", "in", "analog", "dac", "pwm", "pullup", "pulldown", "opendrain", "bits", "uart", "i2c", "spi", "can",
];

fn func_of(s: &str) -> Option<(Func, usize)> {
    Some(match s {
        "min" => (Func::Min, 2),
        "max" => (Func::Max, 2),
        "abs" => (Func::Abs, 1),
        "clamp" => (Func::Clamp, 3),
        "round" => (Func::Round, 1),
        "floor" => (Func::Floor, 1),
        "map" => (Func::Map, 5),
        _ => return None,
    })
}

struct Line {
    n: usize,
    toks: Vec<Tok>,
}

struct Parser {
    lines: Vec<Line>,
    li: usize,
    prog: Program,
    /// variables that are assigned somewhere (reads of others are errors)
    assigned: Vec<bool>,
    /// first read position of each variable
    first_read: Vec<Option<(usize, usize)>>,
}

/// Cursor over one line's tokens.
struct Cur<'a> {
    t: &'a [Tok],
    k: usize,
    ln: usize,
}

impl<'a> Cur<'a> {
    fn peek(&self) -> Option<&'a Tk> {
        self.t.get(self.k).map(|x| &x.t)
    }
    fn col(&self) -> usize {
        self.t.get(self.k).map_or_else(|| self.t.last().map_or(1, |x| x.col + 1), |x| x.col)
    }
    fn next(&mut self) -> Option<&'a Tk> {
        let r = self.t.get(self.k).map(|x| &x.t);
        self.k += 1;
        r
    }
    fn is_op(&self, o: &str) -> bool {
        matches!(self.peek(), Some(Tk::Op(x)) if *x == o)
    }
    fn is_word(&self, w: &str) -> bool {
        matches!(self.peek(), Some(Tk::Id(x)) if x == w)
    }
    fn done(&self) -> bool {
        self.k >= self.t.len()
    }
    fn word(&mut self, what: &str) -> Result<String, LangErr> {
        let c = self.col();
        match self.next() {
            Some(Tk::Id(s)) => Ok(s.clone()),
            _ => err(self.ln, c, format!("expected {what}")),
        }
    }
    fn end_of_line(&self, after: &str) -> Result<(), LangErr> {
        if self.done() {
            Ok(())
        } else {
            err(self.ln, self.col(), format!("unexpected {} after {after}. Put one statement per line", tk_text(&self.t[self.k].t)))
        }
    }
}

fn tk_text(t: &Tk) -> String {
    match t {
        Tk::Id(s) => s.clone(),
        Tk::Num(v, _) => format!("{v}"),
        Tk::Str(s) => format!("\"{s}\""),
        Tk::Op(o) => o.to_string(),
    }
}

enum Term {
    End,
    Else(Option<Expr>),
    Eof,
}

#[derive(Clone, Copy, PartialEq)]
enum Ctx {
    Top,
    Block,
}

impl Parser {
    fn pin(&self, n: &str) -> Option<usize> {
        self.prog.pins.iter().position(|p| p.name == n)
    }
    fn bus(&self, n: &str) -> Option<usize> {
        self.prog.buses.iter().position(|p| p.name == n)
    }
    fn var(&mut self, n: &str) -> usize {
        if let Some(k) = self.prog.vars.iter().position(|v| v == n) {
            return k;
        }
        self.prog.vars.push(n.to_string());
        self.assigned.push(false);
        self.first_read.push(None);
        self.prog.vars.len() - 1
    }
    fn check_new_name(&self, n: &str, ln: usize, col: usize) -> Result<(), LangErr> {
        if KEYWORDS.contains(&n) || func_of(n).is_some() {
            return err(ln, col, format!("{n} is a word of the language. Pick another name"));
        }
        if n == "VDD" || n == "GND" {
            return err(ln, col, format!("{n} is the supply pin. Pick another name"));
        }
        // the Arduino constants: a pin called HIGH would swallow the level in digitalWrite(P, HIGH)
        if matches!(n, "HIGH" | "LOW" | "INPUT" | "OUTPUT" | "INPUT_PULLUP" | "INPUT_PULLDOWN" | "RISING" | "FALLING" | "CHANGE") {
            return err(ln, col, format!("{n} is a constant of the Arduino-style language. Pick another name"));
        }
        if self.pin(n).is_some() || self.bus(n).is_some() {
            return err(ln, col, format!("{n} is declared twice. Give every pin and bus its own name"));
        }
        Ok(())
    }

    // ---------------------------------------------------------- declarations

    fn decl_pin(&mut self, c: &mut Cur) -> Result<(), LangErr> {
        let col = c.col();
        let name = c.word("a pin name after pin, e.g. pin LED out")?;
        self.check_new_name(&name, c.ln, col)?;
        let mut phys = None;
        if c.is_op("=") {
            c.next();
            let pc = c.col();
            match c.next() {
                Some(Tk::Id(s)) => phys = Some(s.clone()),
                _ => return err(c.ln, pc, format!("write the chip pin after =, e.g. pin {name} = PA0 analog")),
            }
        }
        let kc = c.col();
        let kw = match c.next() {
            Some(Tk::Id(s)) => s.clone(),
            _ => return err(c.ln, kc, format!("say what {name} is: pin {name} out, in, analog, dac or pwm 1kHz")),
        };
        let kind = match kw.as_str() {
            "out" => {
                let (mut od, mut high) = (false, false);
                while let Some(Tk::Id(w)) = c.peek() {
                    match w.as_str() {
                        "opendrain" => od = true,
                        "high" => high = true,
                        "low" => high = false,
                        _ => return err(c.ln, c.col(), format!("{w} is not an option of an output. Write opendrain or high")),
                    }
                    c.next();
                }
                PinKind::Out { od, high }
            }
            "in" => {
                let pull = match c.peek() {
                    Some(Tk::Id(w)) if w == "pullup" => 1,
                    Some(Tk::Id(w)) if w == "pulldown" => -1,
                    None => 0,
                    Some(_) => return err(c.ln, c.col(), "an input takes pullup or pulldown, or nothing"),
                };
                if pull != 0 {
                    c.next();
                }
                PinKind::In { pull }
            }
            "analog" | "dac" => {
                let mut bits = 12;
                if let Some(Tk::Num(v, ' ')) = c.peek() {
                    // analog 12bit
                    let bc = c.col();
                    if *v >= 1.0 && *v <= 24.0 && v.fract() == 0.0 {
                        bits = *v as u32;
                        c.next();
                    } else {
                        return err(c.ln, bc, "bits takes a number from 1 to 24, e.g. 12bit");
                    }
                } else if c.is_word("bits") {
                    c.next();
                    let bc = c.col();
                    match c.next() {
                        Some(Tk::Num(v, _)) if *v >= 1.0 && *v <= 24.0 => bits = *v as u32,
                        _ => return err(c.ln, bc, "bits takes a number from 1 to 24, e.g. bits 10"),
                    }
                }
                if kw == "analog" {
                    PinKind::Analog { bits }
                } else {
                    PinKind::Dac { bits }
                }
            }
            "pwm" => {
                let fc = c.col();
                let freq = match c.next() {
                    Some(Tk::Num(v, u)) if *v > 0.0 && (*u == 'H' || *u == ' ') => *v,
                    Some(Tk::Num(_, _)) => return err(c.ln, fc, "a pwm frequency is in Hz, e.g. pin FAN pwm 25kHz"),
                    _ => 1e3,
                };
                PinKind::Pwm { freq }
            }
            "complement" => {
                let mc = c.col();
                let main = c.word(&format!("the pwm pin {name} complements, e.g. pin {name} complement HI dead 200ns"))?;
                let Some(m) = self.pin(&main) else {
                    return err(c.ln, mc, format!("{main} is not declared. Declare the pwm pin first: pin {main} pwm 20kHz"));
                };
                if !matches!(self.prog.pins[m].kind, PinKind::Pwm { .. }) {
                    return err(c.ln, mc, format!("{main} is not a pwm pin. A complement follows a pin declared pin {main} pwm 20kHz"));
                }
                if self.prog.pins.iter().any(|p| matches!(p.kind, PinKind::Comp { of, .. } if of == m)) {
                    return err(c.ln, mc, format!("{main} already has a complementary pin. A pwm pin has at most one"));
                }
                let mut dead = 0.0;
                if c.is_word("dead") {
                    c.next();
                    let dc = c.col();
                    dead = match c.next() {
                        Some(Tk::Num(v, 's')) if *v >= 0.0 => *v,
                        Some(Tk::Num(v, ' ')) if *v == 0.0 => 0.0,
                        _ => return err(c.ln, dc, "dead takes a time, e.g. dead 200ns"),
                    };
                }
                PinKind::Comp { of: m, dead }
            }
            "input" | "output" | "adc" => return err(c.ln, kc, format!("write {} instead of {kw}", match kw.as_str() { "input" => "in", "output" => "out", _ => "analog" })),
            _ => return err(c.ln, kc, format!("{kw} is not a pin kind. Write out, in, analog, dac, pwm or complement")),
        };
        c.end_of_line("the pin declaration")?;
        self.prog.pins.push(PinDecl { name, kind, line: c.ln, phys });
        Ok(())
    }

    fn decl_bus(&mut self, c: &mut Cur) -> Result<(), LangErr> {
        let col = c.col();
        let name = c.word("a bus name after bus, e.g. bus OLED i2c SDA SCL")?;
        self.check_new_name(&name, c.ln, col)?;
        let kc = c.col();
        let kw = c.word("the bus kind: uart, i2c, spi or can")?;
        let (kind, roles, def): (BusKind, &[&str], f64) = match kw.as_str() {
            "uart" => (BusKind::Uart, &["TX", "RX"], 9600.0),
            "i2c" => (BusKind::I2c, &["SDA", "SCL"], 100e3),
            "spi" => (BusKind::Spi, &["SCK", "MOSI", "MISO", "CS"], 1e6),
            "can" => (BusKind::Can, &["TX", "RX"], 500e3),
            _ => return err(c.ln, kc, format!("{kw} is not a bus kind. Write uart, i2c, spi or can")),
        };
        let b = self.prog.buses.len();
        let mut pins = Vec::new();
        for (k, r) in roles.iter().enumerate() {
            let pc = c.col();
            let n = match c.peek() {
                Some(Tk::Id(s)) => s.clone(),
                _ => return err(c.ln, pc, format!("name the {kw} pins: bus {name} {kw} {}", roles.join(" "))),
            };
            c.next();
            self.check_new_name(&n, c.ln, pc)?;
            pins.push(self.prog.pins.len());
            self.prog.pins.push(PinDecl { name: n, kind: PinKind::Bus { bus: b, line: k as u8 }, line: c.ln, phys: None });
            let _ = r;
        }
        let rc = c.col();
        let rate = match c.peek() {
            Some(Tk::Num(v, _)) if *v > 0.0 => {
                let v = *v;
                c.next();
                v
            }
            None => def,
            _ => return err(c.ln, rc, format!("the last word is the rate, e.g. {}", match kind { BusKind::Uart => "115200", BusKind::I2c => "400kHz", BusKind::Spi => "1MHz", BusKind::Can => "500k" })),
        };
        c.end_of_line("the bus declaration")?;
        self.prog.buses.push(BusDecl { name, kind, rate, pins, line: c.ln });
        Ok(())
    }

    // ---------------------------------------------------------- expressions

    fn expr(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.and_e(c)?;
        while c.is_word("or") {
            c.next();
            let b = self.and_e(c)?;
            a = Expr::Bin(Bin::Or, Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    fn and_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.not_e(c)?;
        while c.is_word("and") {
            c.next();
            let b = self.not_e(c)?;
            a = Expr::Bin(Bin::And, Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    fn not_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        if c.is_word("not") {
            c.next();
            return Ok(Expr::Not(Box::new(self.not_e(c)?)));
        }
        self.bor_e(c)
    }
    // C precedence, loosest first: or, and, not, | , & , == != (and `is`), < > <= >=, << >>, + -, * / %.
    // (Bit operators bind looser than comparisons, as in C: `a & 1 == 1` is `a & (1 == 1)`.)
    fn bor_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.band_e(c)?;
        while c.is_op("|") {
            c.next();
            let b = self.band_e(c)?;
            a = Expr::Bin(Bin::BitOr, Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    fn band_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.eq_e(c)?;
        while c.is_op("&") {
            c.next();
            let b = self.eq_e(c)?;
            a = Expr::Bin(Bin::BitAnd, Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    fn eq_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.rel_e(c)?;
        if c.is_word("is") {
            c.next();
            let neg = if c.is_word("not") {
                c.next();
                true
            } else {
                false
            };
            let wc = c.col();
            let hi = match c.next() {
                Some(Tk::Id(w)) if w == "high" || w == "on" => true,
                Some(Tk::Id(w)) if w == "low" || w == "off" => false,
                _ => return err(c.ln, wc, "write is high or is low"),
            };
            let e = if hi { Expr::Bin(Bin::Ne, Box::new(a), Box::new(Expr::Num(0.0))) } else { Expr::Bin(Bin::Eq, Box::new(a), Box::new(Expr::Num(0.0))) };
            return Ok(if neg { Expr::Not(Box::new(e)) } else { e });
        }
        loop {
            let op = match c.peek() {
                Some(Tk::Op("==")) => Bin::Eq,
                Some(Tk::Op("!=")) => Bin::Ne,
                Some(Tk::Op("=")) => return err(c.ln, c.col(), "to compare, write == (one = sets a value)"),
                _ => return Ok(a),
            };
            c.next();
            let b = self.rel_e(c)?;
            a = Expr::Bin(op, Box::new(a), Box::new(b));
        }
    }
    fn rel_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.shift_e(c)?;
        loop {
            let op = match c.peek() {
                Some(Tk::Op("<")) => Bin::Lt,
                Some(Tk::Op(">")) => Bin::Gt,
                Some(Tk::Op("<=")) => Bin::Le,
                Some(Tk::Op(">=")) => Bin::Ge,
                _ => return Ok(a),
            };
            c.next();
            let b = self.shift_e(c)?;
            a = Expr::Bin(op, Box::new(a), Box::new(b));
        }
    }
    fn shift_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.add_e(c)?;
        loop {
            let op = if c.is_op("<<") {
                Bin::Shl
            } else if c.is_op(">>") {
                Bin::Shr
            } else {
                return Ok(a);
            };
            c.next();
            let b = self.add_e(c)?;
            a = Expr::Bin(op, Box::new(a), Box::new(b));
        }
    }
    fn add_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.mul_e(c)?;
        loop {
            let op = if c.is_op("+") {
                Bin::Add
            } else if c.is_op("-") {
                Bin::Sub
            } else {
                return Ok(a);
            };
            c.next();
            let b = self.mul_e(c)?;
            a = Expr::Bin(op, Box::new(a), Box::new(b));
        }
    }
    fn mul_e(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let mut a = self.unary(c)?;
        loop {
            let op = if c.is_op("*") {
                Bin::Mul
            } else if c.is_op("/") {
                Bin::Div
            } else if c.is_op("%") {
                Bin::Rem
            } else {
                return Ok(a);
            };
            c.next();
            let b = self.unary(c)?;
            a = Expr::Bin(op, Box::new(a), Box::new(b));
        }
    }
    fn unary(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        if c.is_op("-") {
            c.next();
            return Ok(Expr::Neg(Box::new(self.unary(c)?)));
        }
        self.primary(c)
    }
    fn primary(&mut self, c: &mut Cur) -> Result<Expr, LangErr> {
        let col = c.col();
        let ln = c.ln;
        match c.next() {
            Some(Tk::Num(v, _)) => Ok(Expr::Num(*v)),
            Some(Tk::Op("(")) => {
                let e = self.expr(c)?;
                if !c.is_op(")") {
                    return err(ln, c.col(), "a ( has no matching )");
                }
                c.next();
                Ok(e)
            }
            Some(Tk::Str(_)) => err(ln, col, "text can only be printed or sent: print \"...\" or send BUS \"...\""),
            Some(Tk::Id(w)) => {
                let w = w.clone();
                match w.as_str() {
                    "true" | "high" | "on" => return Ok(Expr::Num(1.0)),
                    "false" | "low" | "off" => return Ok(Expr::Num(0.0)),
                    "time" => return Ok(Expr::Time),
                    _ => {}
                }
                if let Some((f, n)) = func_of(&w) {
                    if !c.is_op("(") {
                        return err(ln, c.col(), format!("{w} needs its values in brackets, e.g. {w}({})", vec!["x"; n].join(", ")));
                    }
                    c.next();
                    let mut args = Vec::new();
                    loop {
                        args.push(self.expr(c)?);
                        if c.is_op(",") {
                            c.next();
                            continue;
                        }
                        break;
                    }
                    if !c.is_op(")") {
                        return err(ln, c.col(), format!("{w}(...) is missing its )"));
                    }
                    c.next();
                    if args.len() != n {
                        return err(ln, col, format!("{w} takes {n} value{}, got {}", if n == 1 { "" } else { "s" }, args.len()));
                    }
                    return Ok(Expr::Call(f, args));
                }
                let pin = self.pin(&w);
                let bus = self.bus(&w);
                if c.is_op(".") {
                    c.next();
                    let fc = c.col();
                    let f = c.word("a field after the dot, e.g. .byte")?;
                    let field = match f.as_str() {
                        "byte" => Field::Byte,
                        "id" => Field::Id,
                        "len" => Field::Len,
                        "ack" => Field::Ack,
                        "counts" => Field::Counts,
                        _ => return err(ln, fc, format!("{f} is not a field. Use .byte, .byte(k), .id, .len, .ack or .counts")),
                    };
                    let arg = if field == Field::Byte && c.is_op("(") {
                        c.next();
                        let e = self.expr(c)?;
                        if !c.is_op(")") {
                            return err(ln, c.col(), "byte(k) is missing its )");
                        }
                        c.next();
                        Some(Box::new(e))
                    } else {
                        None
                    };
                    if let Some(b) = bus {
                        let k = self.prog.buses[b].kind;
                        let ok = match field {
                            Field::Byte => true,
                            Field::Id | Field::Len => k == BusKind::Can,
                            Field::Ack => k == BusKind::I2c || k == BusKind::Can,
                            Field::Counts => false,
                        };
                        if !ok {
                            return err(ln, fc, format!("{w} is a {} bus. It has no .{f}", k.word()));
                        }
                        return Ok(Expr::Field(b, true, field, arg));
                    }
                    if let Some(p) = pin {
                        if field != Field::Counts || !matches!(self.prog.pins[p].kind, PinKind::Analog { .. }) {
                            return err(ln, fc, format!("only analog pins have a field (.counts). {w} has no .{f}"));
                        }
                        return Ok(Expr::Field(p, false, field, None));
                    }
                    return err(ln, col, format!("{w} is not a pin or bus"));
                }
                if let Some(p) = pin {
                    if let PinKind::Bus { bus, .. } = self.prog.pins[p].kind {
                        return err(ln, col, format!("{w} is a line of bus {}. Read data with {}.byte", self.prog.buses[bus].name, self.prog.buses[bus].name));
                    }
                    return Ok(Expr::Pin(p));
                }
                if bus.is_some() {
                    return err(ln, col, format!("{w} is a bus. Read a field like {w}.byte"));
                }
                if KEYWORDS.contains(&w.as_str()) {
                    return err(ln, col, format!("{w} cannot be used as a value here"));
                }
                if !is_ident(&w) {
                    return err(ln, col, format!("{w} is not a name"));
                }
                let v = self.var(&w);
                if self.first_read[v].is_none() {
                    self.first_read[v] = Some((ln, col));
                }
                Ok(Expr::Var(v))
            }
            Some(t) => err(ln, col, format!("expected a value, got {}", tk_text(t))),
            None => err(ln, col, "the line ends where a value is expected"),
        }
    }

    /// print / send items up to `into` or the end of the line.
    fn items(&mut self, c: &mut Cur) -> Result<Vec<Item>, LangErr> {
        let mut v = Vec::new();
        while !c.done() && !c.is_word("into") && !c.is_word("nonl") {
            if let Some(Tk::Str(s)) = c.peek() {
                v.push(Item::Str(s.clone()));
                c.next();
            } else if c.is_word("font") {
                c.next();
                let sc = c.col();
                match c.next() {
                    Some(Tk::Str(s)) => v.push(Item::Font(s.clone())),
                    _ => return err(c.ln, sc, "font takes a text: font \"HELLO\""),
                }
            } else {
                if c.is_op(",") {
                    c.next();
                    continue;
                }
                v.push(Item::Expr(self.expr(c)?));
            }
        }
        Ok(v)
    }

    fn into_var(&mut self, c: &mut Cur, need: bool, what: &str) -> Result<Option<usize>, LangErr> {
        if c.is_word("into") {
            c.next();
            let vc = c.col();
            let n = c.word("a variable name after into")?;
            if self.pin(&n).is_some() || self.bus(&n).is_some() || KEYWORDS.contains(&n.as_str()) || func_of(&n).is_some() {
                return err(c.ln, vc, format!("{n} cannot hold a value. Use a variable name like x"));
            }
            let v = self.var(&n);
            self.assigned[v] = true;
            c.end_of_line("the variable")?;
            Ok(Some(v))
        } else if need {
            err(c.ln, c.col(), format!("{what} needs into and a variable, e.g. {what} into x"))
        } else {
            c.end_of_line("the values")?;
            Ok(None)
        }
    }

    // ---------------------------------------------------------- statements

    fn emit(seg: &mut Thread, ins: Ins, ln: usize) -> usize {
        seg.code.push(ins);
        seg.lines.push(ln);
        seg.code.len() - 1
    }

    fn patch(seg: &mut Thread, at: usize, to: usize) {
        match &mut seg.code[at] {
            Ins::Jmp(t) | Ins::Jz(_, t) | Ins::RepTest(_, t) => *t = to,
            _ => {}
        }
    }

    /// Statements until `end` / `else` / end of text.
    fn stmts(&mut self, seg: &mut Thread, ctx: Ctx, opener: &str) -> Result<Term, LangErr> {
        let mut after_loop: Option<usize> = None;
        while self.li < self.lines.len() {
            let li = self.li;
            self.li += 1;
            let ln = self.lines[li].n;
            let toks = std::mem::take(&mut self.lines[li].toks);
            let r = self.stmt(seg, ctx, &toks, ln, &mut after_loop);
            self.lines[li].toks = toks;
            match r? {
                Some(t) => {
                    if ctx == Ctx::Top {
                        let what = match t {
                            Term::End => "end",
                            _ => "else",
                        };
                        return err(ln, 1, format!("{what} without an open block (loop, every, when, if, while, repeat)"));
                    }
                    return Ok(t);
                }
                None => {}
            }
        }
        if ctx != Ctx::Top {
            let ln = self.lines.last().map_or(1, |l| l.n);
            return err(ln, 1, format!("the {opener} block has no end. Close it with end"));
        }
        Ok(Term::Eof)
    }

    fn block(&mut self, seg: &mut Thread, opener: &str, ln: usize) -> Result<(), LangErr> {
        match self.stmts(seg, Ctx::Block, opener)? {
            Term::End => Ok(()),
            Term::Else(_) => err(ln, 1, format!("else belongs to an if, not to {opener}")),
            Term::Eof => err(ln, 1, format!("the {opener} block has no end")),
        }
    }

    fn if_chain(&mut self, seg: &mut Thread, cond: Expr, ln: usize) -> Result<(), LangErr> {
        let jz = Self::emit(seg, Ins::Jz(cond, 0), ln);
        match self.stmts(seg, Ctx::Block, "if")? {
            Term::End => {
                let here = seg.code.len();
                Self::patch(seg, jz, here);
            }
            Term::Else(None) => {
                let j = Self::emit(seg, Ins::Jmp(0), ln);
                let here = seg.code.len();
                Self::patch(seg, jz, here);
                match self.stmts(seg, Ctx::Block, "else")? {
                    Term::End => {}
                    _ => return err(self.lines[self.li - 1].n, 1, "an if has only one else. Close it with end"),
                }
                let here = seg.code.len();
                Self::patch(seg, j, here);
            }
            Term::Else(Some(c2)) => {
                let j = Self::emit(seg, Ins::Jmp(0), ln);
                let here = seg.code.len();
                Self::patch(seg, jz, here);
                let l2 = self.lines[self.li - 1].n;
                self.if_chain(seg, c2, l2)?;
                let here = seg.code.len();
                Self::patch(seg, j, here);
            }
            Term::Eof => return err(ln, 1, "the if block has no end"),
        }
        Ok(())
    }

    fn time_expr(&mut self, c: &mut Cur, what: &str) -> Result<Expr, LangErr> {
        let col = c.col();
        if let (Some(Tk::Num(v, u)), true) = (c.peek(), c.t.len() == c.k + 1) {
            if *u == 'H' {
                return err(c.ln, col, format!("{what} takes a time like 10ms, not a frequency"));
            }
            if *u != 's' && *v != 0.0 {
                return err(c.ln, col, format!("{what} {} needs a unit: write {what} {}ms or {what} {}s", tk_text(c.peek().unwrap()), tk_text(c.peek().unwrap()), tk_text(c.peek().unwrap())));
            }
        }
        if c.done() {
            return err(c.ln, col, format!("{what} needs a time, e.g. {what} 10ms"));
        }
        self.expr(c)
    }

    fn stmt(&mut self, seg: &mut Thread, ctx: Ctx, toks: &[Tok], ln: usize, after_loop: &mut Option<usize>) -> Result<Option<Term>, LangErr> {
        if toks.is_empty() {
            return Ok(None);
        }
        let mut c = Cur { t: toks, k: 0, ln };
        let col0 = c.col();
        let w = match c.peek() {
            Some(Tk::Id(s)) => s.clone(),
            Some(t) => return err(ln, col0, format!("a line starts with a statement or a name, not {}", tk_text(t))),
            None => return Ok(None),
        };
        let top_only = |what: &str| -> Result<(), LangErr> {
            if ctx == Ctx::Top {
                Ok(())
            } else {
                err(ln, col0, format!("{what} only works at the top of the program, outside other blocks"))
            }
        };
        // statements after `loop ... end` never run
        let is_decl = matches!(w.as_str(), "pin" | "bus" | "every" | "when");
        if ctx == Ctx::Top && !is_decl {
            if let Some(l) = *after_loop {
                return err(ln, col0, format!("this never runs: the loop on line {l} repeats forever. Move it above the loop or into every / when"));
            }
        }
        match w.as_str() {
            "pin" | "bus" => {
                top_only(&w)?;
                c.next();
                if w == "pin" {
                    self.decl_pin(&mut c)?;
                } else {
                    self.decl_bus(&mut c)?;
                }
            }
            "loop" => {
                top_only("loop")?;
                c.next();
                c.end_of_line("loop")?;
                if after_loop.is_some() {
                    return err(ln, col0, "a program has one loop. Use every for other periodic work");
                }
                let start = seg.code.len();
                self.block(seg, "loop", ln)?;
                Self::emit(seg, Ins::LoopBack(start), ln);
                *after_loop = Some(ln);
            }
            "every" => {
                top_only("every")?;
                c.next();
                let pc = c.col();
                let per = match (c.next(), c.done()) {
                    (Some(Tk::Num(v, 's')), true) if *v > 0.0 => *v,
                    (Some(Tk::Num(v, 'H')), true) if *v > 0.0 => 1.0 / *v,
                    _ => return err(ln, pc, "every takes a fixed time like every 1ms (or a rate like every 1kHz)"),
                };
                let mut t = Thread { trig: Trig::Every(per), code: Vec::new(), lines: Vec::new() };
                self.block(&mut t, "every", ln)?;
                Self::emit(&mut t, Ins::End, ln);
                self.prog.threads.push(t);
            }
            "when" => {
                top_only("when")?;
                c.next();
                let nc = c.col();
                let n = c.word("a pin or bus name: when BTN falls, when UART gets")?;
                let ec = c.col();
                let ev = c.word("rises, falls, changes or gets")?;
                c.end_of_line("the event")?;
                let trig = if let Some(b) = self.bus(&n) {
                    if ev != "gets" {
                        return err(ln, ec, format!("a bus event is gets: when {n} gets"));
                    }
                    if !matches!(self.prog.buses[b].kind, BusKind::Uart | BusKind::Can) {
                        return err(ln, nc, format!("{n} is the {} master. Only uart and can buses receive on their own", self.prog.buses[b].kind.word()));
                    }
                    Trig::Gets(b)
                } else if let Some(p) = self.pin(&n) {
                    if !matches!(self.prog.pins[p].kind, PinKind::In { .. }) {
                        return err(ln, nc, format!("{n} is not a digital input. Edge events need pin {n} in"));
                    }
                    match ev.as_str() {
                        "rises" => Trig::Rise(p),
                        "falls" => Trig::Fall(p),
                        "changes" => Trig::Change(p),
                        _ => return err(ln, ec, format!("a pin event is rises, falls or changes: when {n} falls")),
                    }
                } else {
                    return err(ln, nc, format!("{n} is not declared. Declare it first (pin {n} in)"));
                };
                let mut t = Thread { trig, code: Vec::new(), lines: Vec::new() };
                self.block(&mut t, "when", ln)?;
                Self::emit(&mut t, Ins::End, ln);
                self.prog.threads.push(t);
            }
            "end" => {
                c.next();
                c.end_of_line("end")?;
                return Ok(Some(Term::End));
            }
            "else" => {
                c.next();
                if c.is_word("if") {
                    c.next();
                    let e = self.expr(&mut c)?;
                    c.end_of_line("the condition")?;
                    return Ok(Some(Term::Else(Some(e))));
                }
                c.end_of_line("else")?;
                return Ok(Some(Term::Else(None)));
            }
            "if" => {
                c.next();
                if c.done() {
                    return err(ln, c.col(), "if needs a condition, e.g. if BTN is low");
                }
                let e = self.expr(&mut c)?;
                c.end_of_line("the condition")?;
                self.if_chain(seg, e, ln)?;
            }
            "while" => {
                c.next();
                if c.done() {
                    return err(ln, c.col(), "while needs a condition, e.g. while BTN is high");
                }
                let e = self.expr(&mut c)?;
                c.end_of_line("the condition")?;
                let start = seg.code.len();
                let jz = Self::emit(seg, Ins::Jz(e, 0), ln);
                self.block(seg, "while", ln)?;
                Self::emit(seg, Ins::Back(start), ln);
                let here = seg.code.len();
                Self::patch(seg, jz, here);
            }
            "repeat" => {
                c.next();
                if c.done() {
                    return err(ln, c.col(), "repeat needs a count, e.g. repeat 8");
                }
                let e = self.expr(&mut c)?;
                c.end_of_line("the count")?;
                let slot = self.prog.nslots;
                self.prog.nslots += 1;
                Self::emit(seg, Ins::RepInit(slot, e), ln);
                let test = Self::emit(seg, Ins::RepTest(slot, 0), ln);
                self.block(seg, "repeat", ln)?;
                Self::emit(seg, Ins::Back(test), ln);
                let here = seg.code.len();
                Self::patch(seg, test, here);
            }
            "wait" => {
                c.next();
                let e = self.time_expr(&mut c, "wait")?;
                c.end_of_line("the time")?;
                Self::emit(seg, Ins::Wait(e), ln);
            }
            "print" => {
                c.next();
                let it = self.items(&mut c)?;
                if c.is_word("into") {
                    return err(ln, c.col(), "print shows values. It has no into");
                }
                let nonl = c.is_word("nonl");
                if nonl {
                    c.next();
                }
                c.end_of_line("the values")?;
                Self::emit(seg, Ins::Print(it, nonl), ln);
            }
            "send" | "read" => {
                c.next();
                let bc = c.col();
                let n = c.word(&format!("a bus name after {w}"))?;
                let Some(b) = self.bus(&n) else {
                    return err(ln, bc, format!("{n} is not a bus. Declare it, e.g. bus {n} uart TX RX 9600"));
                };
                let kind = self.prog.buses[b].kind;
                if w == "send" {
                    let it = self.items(&mut c)?;
                    if it.is_empty() {
                        return err(ln, c.col(), format!("send {n} needs something to send"));
                    }
                    let into = self.into_var(&mut c, false, "send")?;
                    match kind {
                        BusKind::I2c | BusKind::Can => {
                            if !matches!(it[0], Item::Expr(_)) {
                                return err(ln, bc, format!("the first value after send {n} is the {}", if kind == BusKind::I2c { "address, e.g. send OLED 0x3C 0x00 0xAF" } else { "frame id, e.g. send CAN 0x123 1 2 3" }));
                            }
                            if into.is_some() {
                                return err(ln, bc, format!("send on {} has no into. Read the answer with {}", kind.word(), if kind == BusKind::I2c { "read" } else { "when ... gets" }));
                            }
                        }
                        BusKind::Uart if into.is_some() => return err(ln, bc, "a uart send has no into. Receive with read or when ... gets"),
                        _ => {}
                    }
                    Self::emit(seg, Ins::Send(b, it, into), ln);
                } else {
                    let (addr, cnt) = match kind {
                        BusKind::I2c => {
                            if c.done() || c.is_word("into") {
                                return err(ln, c.col(), format!("write read {n} ADDRESS COUNT into x, e.g. read {n} 0x48 2 into t"));
                            }
                            let a = self.bor_e(&mut c)?;
                            let k = if c.is_word("into") { Expr::Num(1.0) } else { self.bor_e(&mut c)? };
                            (Some(a), Some(k))
                        }
                        BusKind::Spi => {
                            let k = if c.is_word("into") || c.done() { Expr::Num(1.0) } else { self.bor_e(&mut c)? };
                            (None, Some(k))
                        }
                        BusKind::Uart => (None, None),
                        BusKind::Can => return err(ln, bc, format!("receive CAN frames with when {n} gets")),
                    };
                    let v = self.into_var(&mut c, true, &format!("read {n}"))?.unwrap();
                    Self::emit(seg, Ins::Read(b, addr, cnt, v), ln);
                }
            }
            _ => {
                // NAME on / off / toggle, NAME = expr
                c.next();
                if let Some(p) = self.pin(&w) {
                    let kind = self.prog.pins[p].kind;
                    let kw = match c.peek() {
                        Some(Tk::Id(s)) => Some(s.clone()),
                        _ => None,
                    };
                    if let Some(kw) = kw.as_deref().filter(|k| matches!(*k, "on" | "off" | "toggle" | "high" | "low")) {
                        if !matches!(kind, PinKind::Out { .. }) {
                            return err(ln, col0, pin_hint(&w, kind, true));
                        }
                        c.next();
                        c.end_of_line(kw)?;
                        Self::emit(seg, Ins::Level(p, match kw { "on" | "high" => 1, "off" | "low" => 0, _ => 2 }), ln);
                    } else if c.is_op("=") {
                        c.next();
                        if matches!(kind, PinKind::In { .. } | PinKind::Analog { .. } | PinKind::Bus { .. } | PinKind::Comp { .. }) {
                            return err(ln, col0, pin_hint(&w, kind, false));
                        }
                        let e = self.expr(&mut c)?;
                        c.end_of_line("the value")?;
                        Self::emit(seg, Ins::Set(p, e), ln);
                    } else {
                        return err(ln, c.col(), pin_hint(&w, kind, false));
                    }
                } else if self.bus(&w).is_some() {
                    return err(ln, col0, format!("{w} is a bus. Use send {w} ... or read {w} ..."));
                } else if c.is_op("=") {
                    if KEYWORDS.contains(&w.as_str()) || func_of(&w).is_some() {
                        return err(ln, col0, format!("{w} is a word of the language. Pick another variable name"));
                    }
                    c.next();
                    let e = self.expr(&mut c)?;
                    c.end_of_line("the value")?;
                    let v = self.var(&w);
                    self.assigned[v] = true;
                    Self::emit(seg, Ins::Var(v, e), ln);
                } else if matches!(c.peek(), Some(Tk::Id(s)) if matches!(s.as_str(), "on" | "off" | "toggle" | "high" | "low")) {
                    let cands: Vec<&str> = self.prog.pins.iter().map(|x| x.name.as_str()).collect();
                    let dm = did_you_mean(&w, &cands);
                    return err(ln, col0, format!("{w} is not declared. Declare it first: pin {w} out.{dm}"));
                } else {
                    let dm = did_you_mean(&w, KEYWORDS);
                    return err(ln, col0, format!("{w} is not a statement. See the syntax list (pin, loop, wait, if, NAME on, NAME = value ...).{dm}"));
                }
            }
        }
        Ok(None)
    }
}

fn pin_hint(n: &str, kind: PinKind, level: bool) -> String {
    match kind {
        PinKind::Out { .. } => format!("write {n} on, {n} off, {n} toggle or {n} = 1"),
        PinKind::Pwm { .. } => format!("{n} is a pwm pin. Write {n} = 0.5 for 50 % duty"),
        PinKind::Dac { .. } => format!("{n} is a dac pin. Write {n} = 1.2V"),
        PinKind::In { .. } => format!("{n} is an input. It cannot be set{}. Declare it pin {n} out to drive it", if level { " on or off" } else { "" }),
        PinKind::Analog { .. } => format!("{n} is an analog input. It cannot be set. Read it: x = {n}"),
        PinKind::Bus { .. } => format!("{n} is a bus line. The bus drives it. Use send / read on the bus"),
        PinKind::Comp { .. } => format!("{n} is a complementary pwm pin. It follows its pwm pin. Set the duty on that pin"),
    }
}

/// The tokens of one piece of text (numbers with units become values), for mcu_syntax.rs.
pub fn tokenize_for_syntax(s: &str) -> Option<Vec<Tk>> {
    tokenize(s, 1).ok().map(|v| v.into_iter().map(|t| t.t).collect())
}

/// Compile a program. Errors name the line and say what to write. A program in the Arduino-flavoured
/// surface (braces, `setup()` / `loop()`, `digitalWrite(...)`, `fn`) is lowered to the line-based language first
/// (mcu_syntax.rs); its errors and run-time messages still name the line the user wrote.
pub fn compile(code: &str) -> Result<Program, LangErr> {
    if super::mcu_syntax::needs_lowering(code) {
        let lo = super::mcu_syntax::lower(code)?;
        let mut p = match compile_plain(&lo.text()) {
            Ok(p) => p,
            Err(e) => return Err(lo.remap(e)),
        };
        for t in p.threads.iter_mut() {
            for l in t.lines.iter_mut() {
                *l = lo.src_line(*l);
            }
        }
        for d in p.pins.iter_mut() {
            d.line = lo.src_line(d.line);
        }
        for b in p.buses.iter_mut() {
            b.line = lo.src_line(b.line);
        }
        return Ok(p);
    }
    compile_plain(code)
}

fn compile_plain(code: &str) -> Result<Program, LangErr> {
    let mut lines = Vec::new();
    for (k, l) in code.lines().enumerate() {
        let toks = tokenize(l, k + 1)?;
        if !toks.is_empty() {
            lines.push(Line { n: k + 1, toks });
        }
    }
    let mut p = Parser { lines, li: 0, prog: Program::default(), assigned: Vec::new(), first_read: Vec::new() };
    let mut main = Thread { trig: Trig::Main, code: Vec::new(), lines: Vec::new() };
    p.stmts(&mut main, Ctx::Top, "program")?;
    let last = main.lines.last().copied().unwrap_or(1);
    Parser::emit(&mut main, Ins::End, last);
    p.prog.threads.insert(0, main);
    for (k, v) in p.prog.vars.iter().enumerate() {
        if !p.assigned[k] {
            let (l, c) = p.first_read[k].unwrap_or((1, 1));
            let mut cands: Vec<&str> = p.prog.pins.iter().map(|x| x.name.as_str()).collect();
            cands.extend(p.prog.vars.iter().enumerate().filter(|(i, _)| p.assigned[*i]).map(|(_, x)| x.as_str()));
            let dm = did_you_mean(v, &cands);
            return err(l, c, format!("{v} has no value: set it first (e.g. {v} = 0) or declare it as a pin (pin {v} in).{dm}"));
        }
    }
    let n_main_bus = p.prog.buses.iter().filter(|b| b.kind == BusKind::Can).count();
    let _ = n_main_bus;
    Ok(p.prog)
}

/// "line 4 col 7: message" (the format the code tab parses).
pub fn format_err(id: &str, e: &LangErr) -> String {
    let mut s = String::new();
    let _ = write!(s, "{id} line {} col {}: {}", e.line, e.col, e.msg);
    s
}

/// 5x7 font, ASCII 0x20..0x5A, 5 column bytes each (bit 0 = top row).
pub const FONT5X7: [[u8; 5]; 59] = [
    [0x00, 0x00, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x5F, 0x00, 0x00],
    [0x00, 0x07, 0x00, 0x07, 0x00],
    [0x14, 0x7F, 0x14, 0x7F, 0x14],
    [0x24, 0x2A, 0x7F, 0x2A, 0x12],
    [0x23, 0x13, 0x08, 0x64, 0x62],
    [0x36, 0x49, 0x55, 0x22, 0x50],
    [0x00, 0x05, 0x03, 0x00, 0x00],
    [0x00, 0x1C, 0x22, 0x41, 0x00],
    [0x00, 0x41, 0x22, 0x1C, 0x00],
    [0x08, 0x2A, 0x1C, 0x2A, 0x08],
    [0x08, 0x08, 0x3E, 0x08, 0x08],
    [0x00, 0x50, 0x30, 0x00, 0x00],
    [0x08, 0x08, 0x08, 0x08, 0x08],
    [0x00, 0x60, 0x60, 0x00, 0x00],
    [0x20, 0x10, 0x08, 0x04, 0x02],
    [0x3E, 0x51, 0x49, 0x45, 0x3E],
    [0x00, 0x42, 0x7F, 0x40, 0x00],
    [0x42, 0x61, 0x51, 0x49, 0x46],
    [0x21, 0x41, 0x45, 0x4B, 0x31],
    [0x18, 0x14, 0x12, 0x7F, 0x10],
    [0x27, 0x45, 0x45, 0x45, 0x39],
    [0x3C, 0x4A, 0x49, 0x49, 0x30],
    [0x01, 0x71, 0x09, 0x05, 0x03],
    [0x36, 0x49, 0x49, 0x49, 0x36],
    [0x06, 0x49, 0x49, 0x29, 0x1E],
    [0x00, 0x36, 0x36, 0x00, 0x00],
    [0x00, 0x56, 0x36, 0x00, 0x00],
    [0x00, 0x08, 0x14, 0x22, 0x41],
    [0x14, 0x14, 0x14, 0x14, 0x14],
    [0x41, 0x22, 0x14, 0x08, 0x00],
    [0x02, 0x01, 0x51, 0x09, 0x06],
    [0x32, 0x49, 0x79, 0x41, 0x3E],
    [0x7E, 0x11, 0x11, 0x11, 0x7E],
    [0x7F, 0x49, 0x49, 0x49, 0x36],
    [0x3E, 0x41, 0x41, 0x41, 0x22],
    [0x7F, 0x41, 0x41, 0x22, 0x1C],
    [0x7F, 0x49, 0x49, 0x49, 0x41],
    [0x7F, 0x09, 0x09, 0x01, 0x01],
    [0x3E, 0x41, 0x41, 0x51, 0x32],
    [0x7F, 0x08, 0x08, 0x08, 0x7F],
    [0x00, 0x41, 0x7F, 0x41, 0x00],
    [0x20, 0x40, 0x41, 0x3F, 0x01],
    [0x7F, 0x08, 0x14, 0x22, 0x41],
    [0x7F, 0x40, 0x40, 0x40, 0x40],
    [0x7F, 0x02, 0x04, 0x02, 0x7F],
    [0x7F, 0x04, 0x08, 0x10, 0x7F],
    [0x3E, 0x41, 0x41, 0x41, 0x3E],
    [0x7F, 0x09, 0x09, 0x09, 0x06],
    [0x3E, 0x41, 0x51, 0x21, 0x5E],
    [0x7F, 0x09, 0x19, 0x29, 0x46],
    [0x46, 0x49, 0x49, 0x49, 0x31],
    [0x01, 0x01, 0x7F, 0x01, 0x01],
    [0x3F, 0x40, 0x40, 0x40, 0x3F],
    [0x1F, 0x20, 0x40, 0x20, 0x1F],
    [0x7F, 0x20, 0x18, 0x20, 0x7F],
    [0x63, 0x14, 0x08, 0x14, 0x63],
    [0x03, 0x04, 0x78, 0x04, 0x03],
    [0x61, 0x51, 0x49, 0x45, 0x43],
];

/// Column bytes of a text in the 5x7 font (one blank column after each character).
pub fn font_bytes(s: &str, out: &mut Vec<u8>) {
    for ch in s.chars() {
        let u = ch.to_ascii_uppercase() as u32;
        let g = if (0x20..=0x5A).contains(&u) { FONT5X7[(u - 0x20) as usize] } else { FONT5X7[31] };
        out.extend_from_slice(&g);
        out.push(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn units_and_numbers() {
        let t = tokenize("x = 10ms + 25kHz + 4k7 + 3.3V + 0x3C + 50% + 1e-3 + 115200 + 1MHz + 100us", 1).unwrap();
        let nums: Vec<f64> = t.iter().filter_map(|x| if let Tk::Num(v, _) = x.t { Some(v) } else { None }).collect();
        let want = [0.01, 25e3, 4700.0, 3.3, 60.0, 0.5, 1e-3, 115200.0, 1e6, 100e-6];
        for (a, b) in nums.iter().zip(want) {
            assert!((a - b).abs() <= 1e-12 * b.abs().max(1.0), "{a} vs {b}");
        }
        assert!(tokenize("wait 10xs", 3).unwrap_err().msg.contains("10xs"));
    }

    #[test]
    fn pins_in_order() {
        let code = "pin LED out\npin BTN in pullup # c\nbus U uart TX RX 9600\nbus S spi SCK MOSI MISO CS\n";
        assert_eq!(pin_names(code), ["VDD", "GND", "LED", "BTN", "TX", "RX", "SCK", "MOSI", "MISO", "CS"]);
        assert!(!is_rhai(code));
        assert!(is_rhai("fn step(s, t, ain) { }"));
    }

    #[test]
    fn errors_name_the_line() {
        let e = compile("pin FAN pwm 25kHz\nloop\n  FAN on\nend").unwrap_err();
        assert_eq!(e.line, 3);
        assert!(e.msg.contains("FAN = 0.5"), "{}", e.msg);
        let e = compile("pin LED out\nloop\n  LED on\n  wait 10\nend").unwrap_err();
        assert!(e.line == 4 && e.msg.contains("10ms"), "{e:?}");
        let e = compile("loop\n  wait 1ms\n").unwrap_err();
        assert!(e.msg.contains("no end"), "{e:?}");
        let e = compile("pin A in\nloop\n  x = y + 1\n  wait 1ms\nend").unwrap_err();
        assert!(e.line == 3 && e.msg.contains("y has no value"), "{e:?}");
        let e = compile("pin A in\nloop\n wait 1ms\nend\nA = 1").unwrap_err();
        assert!(e.line == 5, "{e:?}");
    }

    #[test]
    fn compiles_a_full_program() {
        let p = compile(
            "pin LED out\npin BTN in pullup\npin POT analog\npin FAN pwm 25kHz\nbus OLED i2c SDA SCL 400kHz\nn = 0\nloop\n  FAN = POT / 3.3V\n  if BTN is low\n    LED on\n  else if n > 3\n    LED toggle\n  else\n    LED off\n  end\n  repeat 3\n    n = n + 1\n  end\n  send OLED 0x3C 0x00 0xAF\n  read OLED 0x3C 2 into x\n  wait 10ms\nend\nevery 1ms\n  print \"n =\" n\nend\nwhen BTN falls\n  n = 0\nend\n",
        )
        .unwrap();
        assert_eq!(p.pins.len(), 6);
        assert_eq!(p.threads.len(), 3);
        assert_eq!(p.threads[1].trig, Trig::Every(1e-3));
    }
}
