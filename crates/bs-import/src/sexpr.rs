//! Minimal S-expression reader for KiCad files (`.kicad_sch`, `.kicad_sym`).
//!
//! Atoms keep their text; quoted strings are unescaped (`\"`, `\\`, `\n`, `\t`).
//! Errors name the file, line and column.

#[derive(Clone, Debug, PartialEq)]
pub enum Sexp {
    /// Bare word or number: `wire`, `1.27`, `yes`.
    Atom(String),
    /// Quoted string, unescaped.
    Str(String),
    List(Vec<Sexp>),
}

impl Sexp {
    /// Head word of a list: `(wire ...)` -> `"wire"`.
    pub fn head(&self) -> Option<&str> {
        match self {
            Sexp::List(v) => match v.first() {
                Some(Sexp::Atom(s)) => Some(s.as_str()),
                _ => None,
            },
            _ => None,
        }
    }
    pub fn items(&self) -> &[Sexp] {
        match self {
            Sexp::List(v) => v,
            _ => &[],
        }
    }
    /// Arguments after the head.
    pub fn args(&self) -> &[Sexp] {
        let v = self.items();
        if v.is_empty() {
            v
        } else {
            &v[1..]
        }
    }
    /// Text of an atom or string.
    pub fn text(&self) -> Option<&str> {
        match self {
            Sexp::Atom(s) | Sexp::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }
    pub fn num(&self) -> Option<f64> {
        self.text().and_then(|s| s.parse::<f64>().ok())
    }
    /// First child list with this head.
    pub fn get(&self, head: &str) -> Option<&Sexp> {
        self.args().iter().find(|c| c.head() == Some(head))
    }
    /// All child lists with this head.
    pub fn all<'a>(&'a self, head: &'a str) -> impl Iterator<Item = &'a Sexp> + 'a {
        self.args().iter().filter(move |c| c.head() == Some(head))
    }
    /// Text of the n-th argument (0 = first after head).
    pub fn arg_text(&self, n: usize) -> Option<&str> {
        self.args().get(n).and_then(|s| s.text())
    }
    pub fn arg_num(&self, n: usize) -> Option<f64> {
        self.args().get(n).and_then(|s| s.num())
    }
    /// `(head x)` child -> text of x.
    pub fn child_text(&self, head: &str) -> Option<&str> {
        self.get(head).and_then(|c| c.arg_text(0))
    }
    /// True when a bare atom `word` is among the arguments, e.g. `(pin_names hide)` or `(power)`.
    pub fn has_atom(&self, word: &str) -> bool {
        self.args().iter().any(|a| matches!(a, Sexp::Atom(s) if s == word))
    }
    /// KiCad booleans: `(hide yes)`, `(hide)`, `hide` atom.
    pub fn flag(&self, head: &str) -> bool {
        if self.has_atom(head) {
            return true;
        }
        match self.get(head) {
            Some(c) => match c.arg_text(0) {
                None => true,
                Some(v) => v == "yes" || v == "true",
            },
            None => false,
        }
    }
}

/// Deepest list nesting the reader accepts (a corrupt file with 100 000 "(" would overflow the stack
/// when the tree is walked or dropped).
const MAX_DEPTH: usize = 256;

pub struct ParseError {
    pub line: usize,
    pub col: usize,
    pub message: String,
}

/// Parse one top-level expression (the whole file).
pub fn parse(src: &str) -> Result<Sexp, ParseError> {
    let b = src.as_bytes();
    let mut i = 0usize;
    let mut line = 1usize;
    let mut line_start = 0usize;
    let mut stack: Vec<Vec<Sexp>> = Vec::new();
    let mut result: Option<Sexp> = None;
    let err = |i: usize, line: usize, ls: usize, m: &str| ParseError { line, col: i - ls + 1, message: m.to_string() };
    // skip BOM
    if b.starts_with(&[0xEF, 0xBB, 0xBF]) {
        i = 3;
    }
    while i < b.len() {
        let c = b[i];
        match c {
            b'\n' => {
                line += 1;
                i += 1;
                line_start = i;
            }
            b' ' | b'\t' | b'\r' => i += 1,
            b'(' => {
                // real schematics nest a dozen levels; dropping or walking a deeper tree recurses
                if stack.len() >= MAX_DEPTH {
                    return Err(err(i, line, line_start, &format!("nested more than {MAX_DEPTH} levels deep")));
                }
                stack.push(Vec::new());
                i += 1;
            }
            b')' => {
                let Some(top) = stack.pop() else {
                    return Err(err(i, line, line_start, "unexpected ')'"));
                };
                let v = Sexp::List(top);
                match stack.last_mut() {
                    Some(p) => p.push(v),
                    None => {
                        if result.is_none() {
                            result = Some(v);
                        }
                    }
                }
                i += 1;
            }
            b'"' => {
                i += 1;
                let mut s: Vec<u8> = Vec::new();
                loop {
                    if i >= b.len() {
                        return Err(err(i, line, line_start, "unterminated string"));
                    }
                    let ch = b[i];
                    if ch == b'\\' && i + 1 < b.len() {
                        let n = b[i + 1];
                        match n {
                            b'n' => s.push(b'\n'),
                            b't' => s.push(b'\t'),
                            b'r' => s.push(b'\r'),
                            _ => s.push(n),
                        }
                        i += 2;
                        continue;
                    }
                    if ch == b'"' {
                        i += 1;
                        break;
                    }
                    if ch == b'\n' {
                        line += 1;
                        line_start = i + 1;
                    }
                    s.push(ch);
                    i += 1;
                }
                let v = Sexp::Str(String::from_utf8_lossy(&s).into_owned());
                match stack.last_mut() {
                    Some(p) => p.push(v),
                    None => return Err(err(i, line, line_start, "string outside any list")),
                }
            }
            _ => {
                let st = i;
                while i < b.len() && !matches!(b[i], b' ' | b'\t' | b'\r' | b'\n' | b'(' | b')' | b'"') {
                    i += 1;
                }
                let v = Sexp::Atom(String::from_utf8_lossy(&b[st..i]).into_owned());
                match stack.last_mut() {
                    Some(p) => p.push(v),
                    None => return Err(err(st, line, line_start, "text outside any list")),
                }
            }
        }
    }
    if !stack.is_empty() {
        return Err(err(i, line, line_start, &format!("file ends with {} unclosed '('", stack.len())));
    }
    result.ok_or(ParseError { line: 1, col: 1, message: "no S-expression found".into() })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_nested_and_strings() {
        let s = parse("(kicad_sch (version 2023) (property \"Ref\" \"R\\\"1\") (pin_names hide))").ok().unwrap();
        assert_eq!(s.head(), Some("kicad_sch"));
        assert_eq!(s.get("version").and_then(|v| v.arg_num(0)), Some(2023.0));
        let p = s.get("property").unwrap();
        assert_eq!(p.arg_text(1), Some("R\"1"));
        assert!(s.get("pin_names").unwrap().has_atom("hide"));
    }
    #[test]
    fn absurd_nesting_is_an_error_not_a_stack_overflow() {
        let deep = format!("(kicad_sch {}{})", "(a ".repeat(200_000), ")".repeat(200_000));
        let e = parse(&deep).err().unwrap();
        assert!(e.message.contains("nested more than"), "{}", e.message);
        let ok = format!("(kicad_sch {}{})", "(a ".repeat(100), ")".repeat(100));
        assert!(parse(&ok).is_ok());
    }
    #[test]
    fn reports_unclosed() {
        let e = parse("(a (b c)").err().unwrap();
        assert!(e.message.contains("unclosed"));
    }
}
