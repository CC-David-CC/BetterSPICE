//! Private namespaces for the vendor libraries of one deck.
//!
//! A circuit with parts from two vendor libraries gets both extracted definitions ([`crate::deck::closure_full`]) in one
//! ngspice deck. Vendors reuse helper names with different definitions: TI's OPA2990 and TLV9061 macromodels both define
//! `.subckt VNSE_0`, `VOS_SRC_0`, `VCCS_LIM_ZO_0` ... with other parameters and other pins. ngspice keeps the first
//! definition ("redefinition of .subckt vnse_0, ignored") and the second part then calls the wrong body: "Mismatch: 5
//! formal but 0 actual params", "Undefined parameter [flw]". A `.model`, `.param` or `.func` of the same name is worse:
//! ngspice runs one of them for both parts without a word.
//!
//! [`Namespaces::add`] takes each library's lines in turn and renames, consistently through that library's lines only,
//! every top-level `.subckt`, `.model`, `.param` and `.func` name that an earlier library (or the circuit's own export,
//! [`Namespaces::seed`]) already defines differently: the header, every reference (X cards, device model tokens, `ako:`
//! bases, `PARAMS:` keys, expressions) and nested definitions of the same name. A name defined the same way twice (two
//! models from one file share their helpers) is emitted once. A deck without a clash comes back unchanged, line for line.

use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Kind {
    Subckt,
    Model,
    Param,
}

/// The names defined so far in one deck.
#[derive(Default, Debug)]
pub struct Namespaces {
    /// (kind, lower-case name) -> the text of the definition as emitted
    defined: BTreeMap<(Kind, String), String>,
    /// every word of the deck so far (lower case): a new name must be none of them
    taken: BTreeSet<String>,
}

/// One library's lines after [`Namespaces::add`].
#[derive(Debug, Clone, PartialEq)]
pub struct Added {
    pub lines: Vec<String>,
    /// The name the instance line has to call (the root's own name unless it clashed).
    pub root: String,
    /// (kind, old name, new name) of every rename, in name order.
    pub renamed: Vec<(Kind, String, String)>,
    /// Definitions left out because an earlier library emitted the same text.
    pub dropped: usize,
}

/// A top-level item of a library's lines: the lines `start..end`, defining `keys` of `kind` (none for other lines).
struct Item {
    start: usize,
    end: usize,
    kind: Option<Kind>,
    keys: Vec<String>,
}

impl Namespaces {
    pub fn new() -> Self {
        Self::default()
    }

    /// Note the definitions and words of deck text that is already there (the circuit's own export): a library that
    /// defines one of its names differently is renamed, never the circuit.
    pub fn seed(&mut self, text: &str) {
        let cards = join_continuations(&text.lines().map(|s| s.to_string()).collect::<Vec<_>>());
        for it in items(&cards) {
            if let Some(k) = it.kind {
                let t = cards[it.start..it.end].join("\n");
                for key in &it.keys {
                    self.defined.entry((k, key.clone())).or_insert_with(|| t.clone());
                }
            }
        }
        for c in &cards {
            words(c, &mut self.taken);
        }
    }

    /// Add one library's lines (`lines`, whose root definition is `root` of kind `root_kind`).
    pub fn add(&mut self, lines: &[String], root_kind: Kind, root: &str) -> Added {
        let cards = join_continuations(lines);
        let its = items(&cards);
        let mut own: BTreeSet<String> = BTreeSet::new();
        for c in &cards {
            words(c, &mut own);
        }
        let tag: String = root.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
        let mut ren = Renames::default();
        let mut chosen: BTreeSet<String> = BTreeSet::new();
        // fixpoint: a definition that uses a renamed name reads differently from the earlier one of its name too
        loop {
            let mut changed = false;
            for it in &its {
                let Some(k) = it.kind else { continue };
                let text = render_range(&cards[it.start..it.end], &ren);
                for key in &it.keys {
                    if ren.get(k, key).is_some() {
                        continue;
                    }
                    // ngspice keeps one name space for `.param` and `.subckt` names: a parameter named like a subcircuit of
                    // another library is "Undefined parameter" (`.subckt GAIN` from one library, `.param GAIN=3` and
                    // `{GAIN}` in another), so a name the other kind already has clashes whatever its text
                    let cross = match k {
                        Kind::Param => Some(Kind::Subckt),
                        Kind::Subckt => Some(Kind::Param),
                        Kind::Model => None,
                    };
                    let other_kind = cross.is_some_and(|ck| self.defined.contains_key(&(ck, key.clone())));
                    let same_kind_differs = self.defined.get(&(k, key.clone())).map(|prev| *prev != text);
                    if same_kind_differs == Some(true) || other_kind {
                        let base = if key.eq_ignore_ascii_case(root) { "2".to_string() } else { tag.clone() };
                        let mut n = format!("{key}__{base}");
                        let mut i = 2;
                        while self.taken.contains(&n) || own.contains(&n) || chosen.contains(&n) {
                            n = format!("{key}__{base}_{i}");
                            i += 1;
                        }
                        chosen.insert(n.clone());
                        ren.insert(k, key, n);
                        changed = true;
                    }
                }
            }
            if !changed {
                break;
            }
        }
        let mut out: Vec<String> = Vec::with_capacity(cards.len());
        let mut dropped = 0;
        for it in &its {
            let range = &cards[it.start..it.end];
            let rendered: Vec<String> = range.iter().map(|c| render(c, &ren)).collect();
            if let Some(k) = it.kind {
                let text = rendered.join("\n");
                let all_same = !it.keys.is_empty() && it.keys.iter().all(|key| ren.get(k, key).is_none() && self.defined.get(&(k, key.clone())) == Some(&text));
                if all_same {
                    dropped += 1;
                    continue;
                }
                for key in &it.keys {
                    let name = ren.get(k, key).map(|s| s.to_string()).unwrap_or_else(|| key.clone());
                    self.defined.entry((k, name)).or_insert_with(|| text.clone());
                }
            }
            out.extend(rendered);
        }
        for c in &out {
            words(c, &mut self.taken);
        }
        let root_new = ren.get(root_kind, &root.to_ascii_lowercase()).map(|n| new_case(root, n)).unwrap_or_else(|| root.to_string());
        let renamed: Vec<(Kind, String, String)> = ren.map.iter().map(|((k, o), n)| (*k, o.clone(), n.clone())).collect();
        if renamed.is_empty() && dropped == 0 {
            // nothing clashed: the library's own lines, as they came
            return Added { lines: lines.to_vec(), root: root.to_string(), renamed, dropped };
        }
        Added { lines: out, root: root_new, renamed, dropped }
    }
}

#[derive(Default)]
struct Renames {
    /// (kind, old lower) -> new lower
    map: BTreeMap<(Kind, String), String>,
}

impl Renames {
    fn get(&self, k: Kind, key: &str) -> Option<&str> {
        self.map.get(&(k, key.to_string())).map(|s| s.as_str())
    }
    fn insert(&mut self, k: Kind, key: &str, n: String) {
        self.map.insert((k, key.to_string()), n);
    }
    fn any(&self, k: Kind) -> bool {
        self.map.keys().any(|(kk, _)| *kk == k)
    }
}

/// The new name in the spelling of the old one (`VNSE_0` -> `VNSE_0__TLV9061`): the new name is the old lower-case
/// name plus a suffix, so the old token's own letters are kept in front.
fn new_case(old: &str, new_lower: &str) -> String {
    if new_lower.len() >= old.len() && new_lower[..old.len()].eq_ignore_ascii_case(old) {
        format!("{old}{}", &new_lower[old.len()..])
    } else {
        new_lower.to_string()
    }
}

/// `+` continuation lines joined to their card (vendor decks already come as one card per line).
fn join_continuations(lines: &[String]) -> Vec<String> {
    if !lines.iter().any(|l| l.trim_start().starts_with('+')) {
        return lines.to_vec();
    }
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    for l in lines {
        match l.trim_start().strip_prefix('+') {
            Some(rest) if !out.is_empty() => {
                let prev = out.last_mut().unwrap();
                prev.push(' ');
                prev.push_str(rest.trim());
            }
            _ => out.push(l.clone()),
        }
    }
    out
}

fn first_word(card: &str) -> String {
    card.split_whitespace().next().unwrap_or("").to_ascii_lowercase()
}

/// The defined name of a `.subckt` / `.model` card (lower case; a binned `.model x.3` answers to `x`).
fn def_name(card: &str, model: bool) -> Option<String> {
    let t = card.split_whitespace().nth(1)?;
    let t = t.split('(').next().unwrap_or(t).to_ascii_lowercase();
    if t.is_empty() {
        return None;
    }
    if model {
        if let Some((b, k)) = t.rsplit_once('.') {
            if !b.is_empty() && !k.is_empty() && k.chars().all(|c| c.is_ascii_digit()) {
                return Some(b.to_string());
            }
        }
    }
    Some(t)
}

/// The top-level items of a library's cards.
fn items(cards: &[String]) -> Vec<Item> {
    let mut out = vec![];
    let mut i = 0;
    while i < cards.len() {
        let w = first_word(&cards[i]);
        match w.as_str() {
            ".subckt" | ".subcircuit" => {
                let mut depth = 0usize;
                let mut j = i;
                while j < cards.len() {
                    match first_word(&cards[j]).as_str() {
                        ".subckt" | ".subcircuit" => depth += 1,
                        ".ends" => {
                            depth = depth.saturating_sub(1);
                            if depth == 0 {
                                break;
                            }
                        }
                        _ => {}
                    }
                    j += 1;
                }
                let end = (j + 1).min(cards.len());
                out.push(Item { start: i, end, kind: Some(Kind::Subckt), keys: def_name(&cards[i], false).into_iter().collect() });
                i = end;
            }
            ".model" => {
                out.push(Item { start: i, end: i + 1, kind: Some(Kind::Model), keys: def_name(&cards[i], true).into_iter().collect() });
                i += 1;
            }
            ".param" | ".func" | ".csparam" => {
                let keys = crate::deck::defined_names(&cards[i]);
                out.push(Item { start: i, end: i + 1, kind: if keys.is_empty() { None } else { Some(Kind::Param) }, keys });
                i += 1;
            }
            _ => {
                out.push(Item { start: i, end: i + 1, kind: None, keys: vec![] });
                i += 1;
            }
        }
    }
    out
}

fn render_range(cards: &[String], ren: &Renames) -> String {
    cards.iter().map(|c| render(c, ren)).collect::<Vec<_>>().join("\n")
}

/// Every word (identifier or name token) of a card, lower case.
fn words(card: &str, out: &mut BTreeSet<String>) {
    for (a, b) in spans(card) {
        let t = card[a..b].to_ascii_lowercase();
        let mut cur = String::new();
        for c in t.chars().chain(std::iter::once(' ')) {
            if c.is_ascii_alphanumeric() || c == '_' {
                cur.push(c);
            } else if !cur.is_empty() {
                out.insert(std::mem::take(&mut cur));
            }
        }
        out.insert(t);
    }
}

/// Byte spans of the whitespace-separated tokens of a card at bracket depth 0 (outside `()`, `{}`, `[]`, quotes).
fn spans(s: &str) -> Vec<(usize, usize)> {
    let mut out = vec![];
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut start: Option<usize> = None;
    for (i, c) in s.char_indices() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '\'' | '"' => {
                quote = Some(c);
                start.get_or_insert(i);
            }
            '(' | '{' | '[' => {
                depth += 1;
                start.get_or_insert(i);
            }
            ')' | '}' | ']' => {
                depth -= 1;
                start.get_or_insert(i);
            }
            c if c.is_whitespace() && depth <= 0 => {
                if let Some(a) = start.take() {
                    out.push((a, i));
                }
            }
            _ => {
                start.get_or_insert(i);
            }
        }
    }
    if let Some(a) = start {
        out.push((a, s.len()));
    }
    out
}

/// Index of the first token that is not part of an instance's or header's node / name list: `params:`, a token with
/// `=`, or a token followed by one that starts with `=` (`GAIN = 1`).
fn head_end(s: &str, sp: &[(usize, usize)], from: usize) -> usize {
    for k in from..sp.len() {
        let t = &s[sp[k].0..sp[k].1];
        if t.eq_ignore_ascii_case("params:") || t.contains('=') || sp.get(k + 1).is_some_and(|n| s[n.0..n.1].starts_with('=')) {
            return k;
        }
    }
    sp.len()
}

/// Lowest token index the model name of a device card can have (`D1 a k MODEL`: 3), by its letter.
fn model_min_index(letter: char) -> Option<usize> {
    Some(match letter {
        'd' | 'r' | 'c' | 'l' => 3,
        'q' | 'm' | 'j' | 'z' | 'w' | 'u' | 'p' | 'n' | 'y' => 4,
        's' | 'o' => 5,
        'a' => 2,
        _ => return None,
    })
}

/// A token after a device's model name that is a value, not the model: a number, `OFF`, or an expression (`{x3}`, `'w*2'`).
/// TI's OPA2674 writes `Q_Q1 $N_0005 Vbias $N_0006 PNP8 {x3}`: the area as an expression, the model name before it.
fn is_device_value(t: &str) -> bool {
    crate::text::spice_num(t).is_some() || t.eq_ignore_ascii_case("off") || t.starts_with(['{', '\'', '"'])
}

/// Replace `old` (lower case) at the start of `tok` with its new name, keeping the rest of the token.
fn rename_prefix(tok: &str, ren: &Renames, k: Kind) -> Option<String> {
    let end = tok.find(['(', '{']).unwrap_or(tok.len());
    let name = &tok[..end];
    let (base, bin) = match (k, name.rsplit_once('.')) {
        (Kind::Model, Some((b, d))) if !b.is_empty() && !d.is_empty() && d.chars().all(|c| c.is_ascii_digit()) => (b, &name[b.len()..]),
        _ => (name, ""),
    };
    let n = ren.get(k, &base.to_ascii_lowercase())?;
    Some(format!("{}{bin}{}", new_case(base, n), &tok[end..]))
}

/// One card with the renames applied. Cards that use none of the renamed names come back as they were.
fn render(card: &str, ren: &Renames) -> String {
    if ren.map.is_empty() {
        return card.to_string();
    }
    let t = card.trim_start();
    if t.is_empty() || t.starts_with('*') {
        return card.to_string();
    }
    let sp = spans(card);
    if sp.is_empty() {
        return card.to_string();
    }
    let tok = |k: usize| &card[sp[k].0..sp[k].1];
    let w = tok(0).to_ascii_lowercase();
    // (token index, replacement) of the name tokens
    let mut repl: Vec<(usize, String)> = vec![];
    // byte offset from which identifiers are parameter names and expressions (keys too), and whether keys count
    let mut param_from: Option<(usize, bool)> = None;
    match w.as_str() {
        ".subckt" | ".subcircuit" => {
            if sp.len() > 1 {
                if let Some(r) = rename_prefix(tok(1), ren, Kind::Subckt) {
                    repl.push((1, r));
                }
                let h = head_end(card, &sp, 2);
                if h < sp.len() {
                    param_from = Some((sp[h].0, true));
                }
            }
        }
        ".ends" => {
            if sp.len() > 1 {
                if let Some(r) = rename_prefix(tok(1), ren, Kind::Subckt) {
                    repl.push((1, r));
                }
            }
        }
        ".model" => {
            if sp.len() > 1 {
                if let Some(r) = rename_prefix(tok(1), ren, Kind::Model) {
                    repl.push((1, r));
                }
                for k in 2..sp.len() {
                    let x = tok(k);
                    if x.len() > 4 && x[..4].eq_ignore_ascii_case("ako:") {
                        if let Some(r) = rename_prefix(&x[4..], ren, Kind::Model) {
                            repl.push((k, format!("{}{r}", &x[..4])));
                        }
                    }
                }
                if sp.len() > 2 {
                    param_from = Some((sp[2].0, false));
                }
            }
        }
        ".param" | ".func" | ".csparam" => param_from = Some((sp[0].1, true)),
        _ if w.starts_with('.') => {}
        _ => {
            let letter = w.chars().next().unwrap_or(' ');
            if letter == 'x' {
                let h = head_end(card, &sp, 1);
                if h >= 2 {
                    if let Some(r) = rename_prefix(tok(h - 1), ren, Kind::Subckt) {
                        repl.push((h - 1, r));
                    }
                }
                if h < sp.len() {
                    param_from = Some((sp[h].0, true));
                }
            } else {
                if let Some(min) = model_min_index(letter) {
                    let h = head_end(card, &sp, 1);
                    if letter == 'u' {
                        for k in 2..h {
                            if let Some(r) = rename_prefix(tok(k), ren, Kind::Model) {
                                repl.push((k, r));
                            }
                        }
                    } else if let Some(k) = (1..h).rev().find(|&k| !is_device_value(tok(k))) {
                        if k >= min {
                            if let Some(r) = rename_prefix(tok(k), ren, Kind::Model) {
                                repl.push((k, r));
                            }
                        }
                    }
                }
                param_from = Some((sp[0].1, false));
            }
        }
    }
    let mut s = String::with_capacity(card.len() + 16);
    let mut last = 0;
    let mut shift: isize = 0;
    let mut pf = param_from;
    for (k, r) in &repl {
        let (a, b) = sp[*k];
        s.push_str(&card[last..a]);
        s.push_str(r);
        if let Some((p, keys)) = pf {
            if p >= b {
                pf = Some(((p as isize + shift + r.len() as isize - (b - a) as isize) as usize, keys));
            }
        }
        shift += r.len() as isize - (b - a) as isize;
        last = b;
    }
    s.push_str(&card[last..]);
    if !ren.any(Kind::Param) {
        return s;
    }
    let Some((from, keys)) = pf else { return s };
    let b_source = matches!(w.chars().next(), Some('b'));
    let mut out = s[..from].to_string();
    out.push_str(&rename_params(&s[from..], ren, keys, b_source));
    out
}

/// Parameter and function names renamed in `s`. `keys`: every identifier counts (a `.param` card, `PARAMS:` lists);
/// else only expressions (`{...}`, quotes, a value after `=`; a behavioural source's whole expression after `=`), never
/// a device or model parameter's own name. Node names in `V(...)` / `I(...)` are never touched.
fn rename_params(s: &str, ren: &Renames, keys: bool, b_source: bool) -> String {
    let ch: Vec<(usize, char)> = s.char_indices().collect();
    let mut out = String::with_capacity(s.len() + 16);
    let mut brace = 0i32;
    let mut quote: Option<char> = None;
    let mut after_eq = false; // a bare value right after `=`
    let mut expr_rest = false; // a behavioural source after its `=`
    let mut i = 0;
    while i < ch.len() {
        let (_, c) = ch[i];
        if let Some(q) = quote {
            if c == q {
                quote = None;
                out.push(c);
                i += 1;
                continue;
            }
        } else {
            match c {
                '\'' | '"' => {
                    quote = Some(c);
                    out.push(c);
                    i += 1;
                    continue;
                }
                '{' => brace += 1,
                '}' => brace -= 1,
                '=' => {
                    after_eq = true;
                    if b_source && brace <= 0 {
                        expr_rest = true;
                    }
                    out.push(c);
                    i += 1;
                    continue;
                }
                _ => {}
            }
        }
        if c.is_ascii_digit() || (c == '.' && ch.get(i + 1).is_some_and(|x| x.1.is_ascii_digit())) {
            // a number with its scale and exponent (1E11, 10k, 2.5meg)
            while i < ch.len() && (ch[i].1.is_ascii_alphanumeric() || ch[i].1 == '.' || ((ch[i].1 == '+' || ch[i].1 == '-') && i > 0 && matches!(ch[i - 1].1, 'e' | 'E'))) {
                out.push(ch[i].1);
                i += 1;
            }
            after_eq = false;
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' {
            let a = i;
            while i < ch.len() && (ch[i].1.is_ascii_alphanumeric() || ch[i].1 == '_') {
                i += 1;
            }
            let word: String = ch[a..i].iter().map(|x| x.1).collect();
            let lw = word.to_ascii_lowercase();
            let next = ch[i..].iter().find(|x| !x.1.is_whitespace()).map(|x| x.1);
            let in_expr = brace > 0 || quote.is_some() || expr_rest || after_eq;
            // `V(node)`, `I(Vsrc)`, `VM(a,b)`: the arguments are nodes and devices, copied as they are
            if in_expr && next == Some('(') && matches!(lw.as_str(), "v" | "i" | "vm" | "vr" | "vi" | "vp" | "vdb" | "vph" | "ir" | "ii" | "im" | "ip") {
                out.push_str(&word);
                let mut depth = 0i32;
                while i < ch.len() {
                    let x = ch[i].1;
                    out.push(x);
                    i += 1;
                    if x == '(' {
                        depth += 1;
                    } else if x == ')' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                }
                after_eq = false;
                continue;
            }
            // `k=` (a name being given a value), not `k==`
            let is_key = next == Some('=') && {
                let mut j = i;
                while j < ch.len() && ch[j].1.is_whitespace() {
                    j += 1;
                }
                !(j + 1 < ch.len() && ch[j + 1].1 == '=')
            };
            let counts = if is_key && brace <= 0 && quote.is_none() { keys } else { keys || in_expr };
            match ren.get(Kind::Param, &lw).filter(|_| counts) {
                Some(n) => out.push_str(&new_case(&word, n)),
                None => out.push_str(&word),
            }
            after_eq = false;
            continue;
        }
        if c.is_whitespace() && brace <= 0 && quote.is_none() && !expr_rest {
            // a value ends at the next blank, unless the `=` stood alone (`GAIN = 1`)
            if !out.trim_end().ends_with('=') {
                after_eq = false;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &str) -> Vec<String> {
        s.lines().map(|l| l.to_string()).collect()
    }

    #[test]
    fn two_libraries_with_the_same_helper_stay_separate() {
        let mut ns = Namespaces::new();
        ns.seed("* circuit\nV1 vcc 0 5\nR1 out 0 1k\n");
        let a = v(".subckt NSE_0 1 2\n.PARAM FLW=10\nR1 1 2 {FLW}\n.ends\n.subckt AMPA 1 2 3\nX1 1 2 NSE_0\nS1 1 3 2 0 SW1\nS2 1 3 2 0 SW2\n.MODEL SW2 VSWITCH (RON=1 VOFF=0)\n.ends AMPA\n.MODEL SW1 VSWITCH (RON=50 VOFF=450M)");
        let b = v(".subckt NSE_0 1 2 PARAMS: FLW=1 NLF=2\nR1 1 2 {FLW*NLF}\n.ends\n.subckt AMPB 1 2 3\nX1 1 2 NSE_0 PARAMS: FLW=3 NLF=4\nS1 1 3 2 0 SW1\nS2 1 3 2 0 SW2\n.ends AMPB\n.MODEL SW1 VSWITCH (RON=50 VOFF=100M)\n.MODEL SW2 VSWITCH (RON=2 VOFF=0)");
        let ra = ns.add(&a, Kind::Subckt, "AMPA");
        assert_eq!(ra.lines, a, "the first library is untouched");
        assert_eq!(ra.root, "AMPA");
        let rb = ns.add(&b, Kind::Subckt, "AMPB");
        assert_eq!(rb.root, "AMPB");
        let t = rb.lines.join("\n");
        assert!(t.contains(".subckt NSE_0__AMPB 1 2 PARAMS: FLW=1 NLF=2"), "{t}");
        assert!(t.contains("X1 1 2 NSE_0__AMPB PARAMS: FLW=3 NLF=4"), "{t}");
        // a top-level model of the same name with other values is renamed, and so is its use. A model local to the
        // first library's subcircuit (SW2 inside AMPA) is no top-level name, so the second library's SW2 keeps its name
        assert!(t.contains(".MODEL SW1__AMPB VSWITCH (RON=50 VOFF=100M)") && t.contains("S1 1 3 2 0 SW1__AMPB"), "{t}");
        assert!(t.contains(".MODEL SW2 VSWITCH (RON=2 VOFF=0)") && t.contains("S2 1 3 2 0 SW2\n"), "{t}");
        assert!(!t.contains("NSE_0 ") && !t.contains("NSE_0\n"), "{t}");
        // the first library's text never changes
        assert_eq!(ra.lines.join("\n").matches("NSE_0").count(), 2);
    }

    #[test]
    fn same_definition_twice_is_emitted_once_and_a_root_clash_is_renamed() {
        let mut ns = Namespaces::new();
        let a = v(".model DX D(IS=1n)\n.subckt TOP1 a b\nD1 a b DX\n.ends");
        let b = v(".model DX D(IS=1n)\n.subckt TOP2 a b\nD1 a b DX 2\n.ends");
        ns.add(&a, Kind::Subckt, "TOP1");
        let rb = ns.add(&b, Kind::Subckt, "TOP2");
        assert_eq!(rb.dropped, 1);
        assert!(rb.renamed.is_empty());
        assert_eq!(rb.lines, v(".subckt TOP2 a b\nD1 a b DX 2\n.ends"));
        // an edited copy of TOP1 (another body under the same name): renamed, and the instance calls the new name
        let c = v(".model DX D(IS=2n)\n.subckt TOP1 a b\nD1 a b DX\n.ends");
        let rc = ns.add(&c, Kind::Subckt, "TOP1");
        assert_eq!(rc.root, "TOP1__2");
        let t = rc.lines.join("\n");
        assert!(t.contains(".model DX__TOP1 D(IS=2n)") && t.contains("D1 a b DX__TOP1") && t.contains(".subckt TOP1__2 a b"), "{t}");
    }

    #[test]
    fn a_dependency_of_a_renamed_name_is_renamed_too() {
        // H is the same text in both, but it calls G, which differs: H must follow G or it would call the first G
        let mut ns = Namespaces::new();
        ns.add(&v(".subckt G 1 2\nR1 1 2 1k\n.ends\n.subckt H 1 2\nX1 1 2 G\n.ends\n.subckt T1 1 2\nX1 1 2 H\n.ends"), Kind::Subckt, "T1");
        let r = ns.add(&v(".subckt G 1 2\nR1 1 2 2k\n.ends\n.subckt H 1 2\nX1 1 2 G\n.ends\n.subckt T2 1 2\nX1 1 2 H\n.ends"), Kind::Subckt, "T2");
        let t = r.lines.join("\n");
        assert!(t.contains(".subckt G__T2 1 2") && t.contains(".subckt H__T2 1 2") && t.contains("X1 1 2 G__T2") && t.contains("X1 1 2 H__T2"), "{t}");
    }

    #[test]
    fn global_params_and_funcs_clash_by_value_and_nodes_are_kept() {
        let mut ns = Namespaces::new();
        ns.add(&v(".param K=2\n.func sq(x) {x*x}\n.subckt A 1 2\nB1 1 2 V=V(1,2)*K\nR1 1 2 {sq(K)}\n.ends"), Kind::Subckt, "A");
        let r = ns.add(&v(".param K=3\n.func sq(x) {x*x*x}\n.subckt B k 2\nB1 k 2 I = V(k) * K + sq(2)\nR1 k 2 R={K}\nE1 k 0 VALUE={V(k,2)*K}\n.model DK D(IS={K*1n} N=1)\nD1 k 2 DK\n.ends"), Kind::Subckt, "B");
        let t = r.lines.join("\n");
        assert!(t.contains(".param K__B=3") && t.contains(".func sq__B(x) {x*x*x}"), "{t}");
        // the node `k` keeps its name (pins, V(k)), the parameter K is renamed in every expression
        assert!(t.contains(".subckt B k 2") && t.contains("B1 k 2 I = V(k) * K__B + sq__B(2)"), "{t}");
        assert!(t.contains("R1 k 2 R={K__B}") && t.contains("E1 k 0 VALUE={V(k,2)*K__B}"), "{t}");
        assert!(t.contains(".model DK D(IS={K__B*1n} N=1)"), "{t}");
    }

    #[test]
    fn the_circuit_export_wins_over_a_library() {
        let mut ns = Namespaces::new();
        ns.seed("R1 a 0 1k\n.model DMOD D(IS=1e-14)\nD1 a 0 DMOD\n");
        let r = ns.add(&v(".model DMOD D(IS=5e-9)\n.subckt T a b\nD1 a b DMOD\n.ends"), Kind::Subckt, "T");
        let t = r.lines.join("\n");
        assert!(t.contains(".model DMOD__T D(IS=5e-9)") && t.contains("D1 a b DMOD__T"), "{t}");
    }

    #[test]
    fn device_nodes_named_like_a_model_are_not_renamed() {
        let mut ns = Namespaces::new();
        ns.add(&v(".model q1 NPN(BF=100)\n.subckt A c b e\nQ1 c b e q1\n.ends"), Kind::Subckt, "A");
        let r = ns.add(&v(".model q1 NPN(BF=50)\n.subckt B c q1 e\nQ1 c q1 e q1\nR1 q1 e 1k\n.ends"), Kind::Subckt, "B");
        let t = r.lines.join("\n");
        assert!(t.contains("Q1 c q1 e q1__B") && t.contains("R1 q1 e 1k") && t.contains(".subckt B c q1 e"), "{t}");
    }

    /// HP1: a device whose area (or value) after the model name is an expression: TI's OPA2674 writes
    /// `Q_Q1 $N_0005 Vbias $N_0006 PNP8 {x3}`. The model token before the expression is the one to rename, or the
    /// second library's transistors run the first library's model.
    #[test]
    fn a_model_name_before_an_expression_area_is_renamed() {
        let mut ns = Namespaces::new();
        ns.add(&v(".subckt DA a b\nD1 a b DX {1}\n.ends\n.model DX D(IS=1e-14)"), Kind::Subckt, "DA");
        let r = ns.add(&v(".subckt DB a b\nD1 a b DX {1}\nQ1 a b 0 QX {2*1}\nR1 a b RX 'k*2'\n.ends\n.model DX D(IS=1e-10)\n.model QX NPN(BF=50)\n.model RX R(TC1=0)"), Kind::Subckt, "DB");
        let t = r.lines.join("\n");
        assert!(t.contains("D1 a b DX__DB {1}") && t.contains(".model DX__DB D(IS=1e-10)"), "{t}");
        // models only B defines keep their names
        assert!(t.contains("Q1 a b 0 QX {2*1}") && t.contains("R1 a b RX 'k*2'"), "{t}");
    }

    /// HP2: ngspice has one name space for `.param` and `.subckt` names: `.subckt GAIN` from one library and
    /// `.param GAIN=3` with `{GAIN}` from another stopped the deck with "Undefined parameter [gain]".
    #[test]
    fn a_parameter_named_like_a_subcircuit_of_another_library_is_renamed() {
        let mut ns = Namespaces::new();
        ns.add(&v(".subckt QA a b\nX1 a b GAIN\n.ends\n.subckt GAIN a b\nE1 b 0 a 0 2\n.ends"), Kind::Subckt, "QA");
        let r = ns.add(&v(".param GAIN=3\n.subckt QB a b\nE1 b 0 a 0 {GAIN}\n.ends"), Kind::Subckt, "QB");
        let t = r.lines.join("\n");
        assert!(t.contains(".param GAIN__QB=3") && t.contains("E1 b 0 a 0 {GAIN__QB}"), "{t}");
        // and the other way round: a subcircuit named like an earlier library's parameter
        let mut ns = Namespaces::new();
        ns.add(&v(".param GAIN=3\n.subckt QB a b\nE1 b 0 a 0 {GAIN}\n.ends"), Kind::Subckt, "QB");
        let r = ns.add(&v(".subckt QA a b\nX1 a b GAIN\n.ends\n.subckt GAIN a b\nE1 b 0 a 0 2\n.ends"), Kind::Subckt, "QA");
        let t = r.lines.join("\n");
        assert!(t.contains("X1 a b GAIN__QA") && t.contains(".subckt GAIN__QA a b"), "{t}");
    }
}
