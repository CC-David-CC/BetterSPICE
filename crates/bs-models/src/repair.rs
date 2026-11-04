//! Repairs of vendor model text that PSpice / Micro-Cap tolerate and ngspice does not, applied to the
//! converter's ngspice-native deck (hook at the end of `convert::convert`). Owned by the bench /
//! validation side (agent BENCH): each repair is a measured cause of bench failures.
//!
//! - `BV=0` on a diode `.model`: Micro-Cap and PSpice listings write `BV=0` for "no breakdown";
//!   ngspice takes it literally, and its breakdown-current fit at 0 V never finishes (the reverse
//!   bench hung: Skyworks SMV varactors, 78 entries). Dropped.
//! - `NSUB=0` on a MOS `.model` (Spice-complete / Micro-Cap listings write every parameter, 0 for
//!   "not given"): ngspice stops with "Nsub < Ni" (IRF644, Toshiba 2SK cards). Dropped.
//! - Division by a parameter that is exactly zero (Infineon CoolMOS charge models: `cdsa3={0p*act}`,
//!   `cdsC3_0={1/2*cdsa3*...}`, then `V = ... - cdsQges3(U)/cdsC3_0` = 0/0): PSpice's ABM division
//!   returns a finite value, ngspice's NaN made every operating point fail ("timestep too small").
//!   The divisor becomes `(P+1e-30)`, so 0/0 is 0 and a non-zero numerator stays finite.
//! - Binned MOS models (`.model NAME.0`, `NAME.1` ... with `lmin lmax wmin wmax`: SkyWater sky130, GlobalFoundries
//!   gf180, IHP): every bin is a few-percent window around one drawn size, so a size between two bins ("could not
//!   find a valid modelname") has no model. The RF cells of the sky130 PDK use 1.65 / 3.01 / 5.05 um widths while the
//!   standard device has bins at 1.68 / 3.0 / 5.0 um (~65 entries). The windows grow to the midpoint between
//!   neighbouring bin sizes, so a size picks the nearest bin; a size inside a bin keeps its bin.

use crate::convert::{param_assignments, Converted};
use std::collections::{HashMap, HashSet};

pub fn repair(c: &mut Converted) {
    drop_zero_bv(c);
    guard_zero_divisors(c);
    close_bin_gaps(c);
}

fn rule(c: &mut Converted, r: &str) {
    *c.rules.entry(r.to_string()).or_insert(0) += 1;
}

fn drop_zero_bv(c: &mut Converted) {
    let mut n = 0;
    let mut nsub = 0;
    let mut small_n: Vec<f64> = vec![];
    for l in c.deck.lines.iter_mut() {
        let low = l.to_ascii_lowercase();
        if !low.starts_with(".model") {
            continue;
        }
        let toks: Vec<&str> = low.split(|ch: char| ch.is_whitespace() || ch == '(').filter(|t| !t.is_empty()).collect();
        match toks.get(2).copied() {
            Some("d") => {
                let mut new = remove_zero_param(l, &["bv", "vb", "vrb"]);
                if new != *l {
                    n += 1;
                }
                // ideal clamp diodes written with a tiny emission coefficient (Maxim macros:
                // `D(n=0.1M)` = 1e-4): ngspice's junction limiting cannot follow a 2.6 µV/e-fold
                // knee and every operating point failed; N = 0.05 (1.3 mV/e-fold) is still an
                // ideal clamp at the bench currents
                if let Some(v) = param_value(&new, "n").filter(|v| *v > 0.0 && *v < 0.05) {
                    new = set_param(&new, "n", "0.05");
                    small_n.push(v);
                }
                *l = new;
            }
            // NSUB=0 is "not given" in PSpice / Micro-Cap listings; ngspice stops with "Nsub < Ni"
            Some("nmos") | Some("pmos") => {
                let new = remove_zero_param(l, &["nsub"]);
                if new != *l {
                    *l = new;
                    nsub += 1;
                }
            }
            _ => {}
        }
    }
    for _ in 0..n {
        rule(c, "diode BV=0 (no breakdown) removed");
    }
    for _ in 0..nsub {
        rule(c, "MOS NSUB=0 (not given) removed");
    }
    for _ in small_n {
        rule(c, "diode N < 0.05 (ideal clamp) raised to 0.05");
    }
}

/// `.model NAME.N type lmin= lmax= wmin= wmax=` bins of one family: (line index, family, centres of l and w).
fn bin_cards(c: &Converted) -> HashMap<String, Vec<(usize, f64, f64)>> {
    let mut fam: HashMap<String, Vec<(usize, f64, f64)>> = HashMap::new();
    for (i, l) in c.deck.lines.iter().enumerate() {
        let t = l.trim_start();
        // get: a line may start with a multi-byte letter (`é` in a vendor file panicked here)
        if t.len() < 8 || !t.get(..6).is_some_and(|h| h.eq_ignore_ascii_case(".model")) {
            continue;
        }
        let Some(name) = t.split_whitespace().nth(1) else { continue };
        let Some((base, idx)) = name.rsplit_once('.') else { continue };
        if idx.is_empty() || !idx.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let v = |k: &str| param_value(l, k);
        let (Some(l0), Some(l1), Some(w0), Some(w1)) = (v("lmin"), v("lmax"), v("wmin"), v("wmax")) else { continue };
        if l1 > l0 && w1 > w0 {
            fam.entry(base.to_ascii_lowercase()).or_default().push((i, (l0 + l1) / 2.0, (w0 + w1) / 2.0));
        }
    }
    fam
}

/// Sorted distinct centres (relative tolerance 1e-6).
fn distinct(v: impl Iterator<Item = f64>) -> Vec<f64> {
    let mut x: Vec<f64> = v.collect();
    x.sort_by(|a, b| a.partial_cmp(b).unwrap());
    x.dedup_by(|a, b| (*a - *b).abs() <= 1e-6 * b.abs());
    x
}

/// Window of the centre `c` among the sorted `cs`: up to the midpoints to its neighbours (0 / 1e3 beyond the ends).
fn window(cs: &[f64], c: f64) -> (f64, f64) {
    let i = cs.iter().position(|x| (*x - c).abs() <= 1e-6 * c.abs()).unwrap_or(0);
    let lo = if i == 0 { 0.0 } else { (cs[i - 1] + cs[i]) / 2.0 };
    let hi = if i + 1 >= cs.len() { 1e3 } else { (cs[i] + cs[i + 1]) / 2.0 };
    (lo, hi)
}

fn close_bin_gaps(c: &mut Converted) {
    let fam = bin_cards(c);
    let mut fams: Vec<_> = fam.into_iter().filter(|(_, v)| v.len() >= 2).collect();
    fams.sort_by_key(|(_, v)| v[0].0);
    for (_, bins) in fams {
        let wc = distinct(bins.iter().map(|b| b.2));
        // two bins with the same centres (a duplicate) would overlap: leave the family alone
        let mut seen: Vec<(f64, f64)> = vec![];
        if bins.iter().any(|b| {
            let dup = seen.iter().any(|s| (s.0 - b.1).abs() <= 1e-6 * b.1.abs() && (s.1 - b.2).abs() <= 1e-6 * b.2.abs());
            seen.push((b.1, b.2));
            dup
        }) {
            continue;
        }
        let mut changed = false;
        for (i, l, w) in &bins {
            // rows by width: the length windows come from the bins of the same row only, so a row that lacks a length
            // (the lvt RF cells need 0.18 um at 1.65 um, where only 0.15 um exists) lets its neighbour cover it
            let lc = distinct(bins.iter().filter(|b| (b.2 - *w).abs() <= 1e-6 * w.abs()).map(|b| b.1));
            let ((l0, l1), (w0, w1)) = (window(&lc, *l), window(&wc, *w));
            let mut line = c.deck.lines[*i].clone();
            for (k, v) in [("lmin", l0), ("lmax", l1), ("wmin", w0), ("wmax", w1)] {
                line = set_param(&line, k, &format!("{v:e}"));
            }
            if line != c.deck.lines[*i] {
                c.deck.lines[*i] = line;
                changed = true;
            }
        }
        if changed {
            rule(c, "binned model: gaps between bins closed (nearest bin)");
        }
    }
}

/// Byte span of the value of `key=value` (key on an identifier boundary), ASCII scan.
fn param_span(line: &str, key: &str) -> Option<(usize, usize)> {
    let b = line.as_bytes();
    let low = line.to_ascii_lowercase();
    let lb = low.as_bytes();
    let mut i = 0;
    while i + key.len() <= b.len() {
        if lb[i..].starts_with(key.as_bytes()) && (i == 0 || !is_ident(b[i - 1] as char)) && !b.get(i + key.len()).map(|c| is_ident(*c as char)).unwrap_or(false) {
            let mut j = i + key.len();
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            if j < b.len() && b[j] == b'=' {
                j += 1;
                while j < b.len() && b[j] == b' ' {
                    j += 1;
                }
                let s = j;
                while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'.' || b[j] == b'+' || b[j] == b'-') {
                    j += 1;
                }
                if j > s {
                    return Some((s, j));
                }
            }
        }
        i += 1;
    }
    None
}

fn param_value(line: &str, key: &str) -> Option<f64> {
    let (s, e) = param_span(line, key)?;
    crate::text::spice_num(&line[s..e])
}

fn set_param(line: &str, key: &str, val: &str) -> String {
    match param_span(line, key) {
        Some((s, e)) => format!("{}{}{}", &line[..s], val, &line[e..]),
        None => line.to_string(),
    }
}

/// Remove `key=0` (any spacing around `=`, value 0 / 0.0 / 0e0) for the given keys.
fn remove_zero_param(line: &str, keys: &[&str]) -> String {
    // byte scan: keys, '=', spaces and the number are ASCII, so every cut is a char boundary
    let b = line.as_bytes();
    let low = line.to_ascii_lowercase();
    let lb = low.as_bytes();
    let mut cuts: Vec<(usize, usize)> = vec![];
    let mut i = 0;
    'outer: while i < b.len() {
        for k in keys {
            if lb[i..].starts_with(k.as_bytes()) && (i == 0 || !is_ident(b[i - 1] as char)) {
                let mut j = i + k.len();
                while j < b.len() && b[j] == b' ' {
                    j += 1;
                }
                if j < b.len() && b[j] == b'=' {
                    j += 1;
                    while j < b.len() && b[j] == b' ' {
                        j += 1;
                    }
                    let s = j;
                    while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'.' || b[j] == b'+' || b[j] == b'-') {
                        j += 1;
                    }
                    let v = &line[s..j];
                    if !v.is_empty() && crate::text::spice_num(v).map(|x| x == 0.0).unwrap_or(false) {
                        cuts.push((i, j));
                        i = j;
                        continue 'outer;
                    }
                }
            }
        }
        i += 1;
    }
    let mut out = String::with_capacity(line.len());
    let mut last = 0;
    for (a, z) in cuts {
        out.push_str(&line[last..a]);
        last = z;
    }
    out.push_str(&line[last..]);
    out
}

fn is_ident(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Split an expression at its top-level `*` / `/` (outside parentheses): (op before the factor, factor).
fn top_factors(e: &str) -> Option<Vec<(char, String)>> {
    let mut out = vec![];
    let mut depth = 0i32;
    let mut cur = String::new();
    let mut op = '*';
    let chars: Vec<char> = e.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        match ch {
            '(' => depth += 1,
            ')' => depth -= 1,
            '+' | '-' if depth == 0 => {
                // a sign after e/E in a number, or a leading sign, is not a sum
                let prev = cur.trim_end().chars().last();
                let is_exp = prev.map(|p| p == 'e' || p == 'E').unwrap_or(false) && cur.trim().chars().next().map(|c| c.is_ascii_digit() || c == '.').unwrap_or(false);
                if !(cur.trim().is_empty() || is_exp) {
                    return None;
                }
            }
            '*' if depth == 0 => {
                if chars.get(i + 1) == Some(&'*') {
                    return None; // power
                }
                out.push((op, std::mem::take(&mut cur)));
                op = '*';
                i += 1;
                continue;
            }
            '/' if depth == 0 => {
                out.push((op, std::mem::take(&mut cur)));
                op = '/';
                i += 1;
                continue;
            }
            _ => {}
        }
        cur.push(ch);
        i += 1;
    }
    out.push((op, cur));
    Some(out)
}

fn is_zero_expr(e: &str, zero: &HashSet<String>, env: &HashMap<String, f64>) -> bool {
    let e = e.trim().trim_matches(|c| c == '{' || c == '}' || c == '\'').trim();
    if let Ok(x) = crate::expr::eval_const(e, env) {
        return x == 0.0;
    }
    let Some(f) = top_factors(e) else { return false };
    f.iter().any(|(op, t)| {
        let t = t.trim();
        *op == '*' && (zero.contains(&t.to_ascii_lowercase()) || crate::text::spice_num(t).map(|x| x == 0.0).unwrap_or(false))
    })
}

fn guard_zero_divisors(c: &mut Converted) {
    // numeric values and zero-valued names of every .param and subckt default (scopes merged: a
    // name is guarded only where it is used as a divisor, and guarding a non-zero divisor by
    // 1e-30 changes nothing measurable)
    let mut env: HashMap<String, f64> = HashMap::new();
    let mut zero: HashSet<String> = HashSet::new();
    let mut assigns: Vec<(String, String)> = vec![];
    for l in &c.deck.lines {
        let low = l.to_ascii_lowercase();
        if low.starts_with(".param") {
            assigns.extend(param_assignments(l));
        } else if low.starts_with(".subckt") {
            if let Some(p) = low.find("params:") {
                assigns.extend(param_assignments(&format!(".param {}", &l[p + 7..])));
            }
        }
    }
    for _ in 0..4 {
        for (k, v) in &assigns {
            let kl = k.to_ascii_lowercase();
            if let Ok(x) = crate::expr::eval_const(v, &env) {
                env.entry(kl.clone()).or_insert(x);
            }
            if is_zero_expr(v, &zero, &env) {
                zero.insert(kl);
            }
        }
    }
    // a name assigned both zero and non-zero somewhere is still guarded (harmless)
    if zero.is_empty() {
        return;
    }
    let mut n = 0;
    for l in c.deck.lines.iter_mut() {
        let first = l.trim_start().chars().next().map(|x| x.to_ascii_lowercase()).unwrap_or(' ');
        let low = l.to_ascii_lowercase();
        if !(first == 'b' || first == 'e' || first == 'g' || low.starts_with(".func")) || !l.contains('/') {
            continue;
        }
        let new = guard_line(l, &zero);
        if new != *l {
            *l = new;
            n += 1;
        }
    }
    for _ in 0..n {
        rule(c, "x/0 guard (divisor parameter is 0)");
    }
}

fn guard_line(l: &str, zero: &HashSet<String>) -> String {
    let chars: Vec<char> = l.chars().collect();
    let mut out = String::with_capacity(l.len() + 16);
    let mut i = 0;
    while i < chars.len() {
        out.push(chars[i]);
        if chars[i] == '/' {
            let mut j = i + 1;
            while j < chars.len() && chars[j] == ' ' {
                j += 1;
            }
            let s = j;
            while j < chars.len() && is_ident(chars[j]) {
                j += 1;
            }
            let name: String = chars[s..j].iter().collect();
            let next = chars.get(j).copied();
            if !name.is_empty() && !name.chars().next().unwrap().is_ascii_digit() && next != Some('(') && zero.contains(&name.to_ascii_lowercase()) {
                out.push_str(&format!("({name}+1e-30)"));
                i = j;
                continue;
            }
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_starting_with_a_multi_byte_letter_is_not_a_model_card() {
        use crate::convert::Converted;
        let mut c = Converted::default();
        c.deck.lines.push("*.mod\u{e9}l x y z".to_string());
        c.deck.lines.push("\u{e9}.model nf.0 nmos lmin=1 lmax=2 wmin=1 wmax=2".to_string());
        c.deck.origin.extend([None, None]);
        assert!(bin_cards(&c).is_empty());
        assert!(crate::text::spice_num("1e2147483647m").is_some_and(|x| x.is_infinite()));
    }

    #[test]
    fn bin_gaps_are_closed_to_the_nearest_bin() {
        use crate::convert::Converted;
        let mut c = Converted::default();
        for (i, (l0, l1, w0, w1)) in [(1.45e-7, 1.55e-7, 1.255e-6, 1.265e-6), (1.45e-7, 1.55e-7, 1.675e-6, 1.685e-6), (1.45e-7, 1.55e-7, 2.995e-6, 3.005e-6), (4.95e-7, 5.05e-7, 1.255e-6, 1.265e-6)].into_iter().enumerate() {
            c.deck.lines.push(format!(".model nf__model.{i} nmos lmin = {l0:e} lmax = {l1:e} wmin = {w0:e} wmax = {w1:e} level = 54"));
            c.deck.origin.push(None);
        }
        close_bin_gaps(&mut c);
        // W = 1.65 u (between the 1.26 and 1.68 bins) and 3.01 u now sit inside the 1.68 and 3.0 bins of L = 0.15 u
        let inside = |l: f64, w: f64| -> Vec<usize> {
            (0..4).filter(|i| {
                let t = &c.deck.lines[*i];
                let g = |k: &str| param_value(t, k).unwrap();
                l >= g("lmin") && l < g("lmax") && w >= g("wmin") && w < g("wmax")
            }).collect()
        };
        assert_eq!(inside(1.5e-7, 1.65e-6), vec![1]);
        assert_eq!(inside(1.5e-7, 3.01e-6), vec![2]);
        assert_eq!(inside(1.5e-7, 1.26e-6), vec![0]);
        assert_eq!(inside(5.0e-7, 1.26e-6), vec![3]);
        assert_eq!(inside(2.0e-7, 1.26e-6), vec![0]);
        // a width row with a single length covers the lengths its neighbours lack
        assert_eq!(inside(1.8e-7, 1.65e-6), vec![1]);
        assert_eq!(c.rules.get("binned model: gaps between bins closed (nearest bin)"), Some(&1));
    }

    #[test]
    fn zero_bv_and_zero_divisors() {
        assert_eq!(remove_zero_param(".model dm D(is=1e-14 bv=0 ibv=1m)", &["bv"]), ".model dm D(is=1e-14  ibv=1m)");
        assert_eq!(remove_zero_param(".model dm D(is=1e-14 bv=5.1 ibv=1m)", &["bv"]), ".model dm D(is=1e-14 bv=5.1 ibv=1m)");
        assert_eq!(remove_zero_param(".model dm D(ibv=0 vb = 0.0)", &["bv", "vb"]), ".model dm D(ibv=0 )");
        assert_eq!(remove_zero_param(".model m NMOS(vto=3 nsub=0 nss=0)", &["nsub"]), ".model m NMOS(vto=3  nss=0)");
        assert_eq!(remove_zero_param(".model dé D(bv=0 is=1)", &["bv"]), ".model dé D( is=1)");
        assert_eq!(param_value(".model DA D(n=0.1M)", "n"), Some(1e-4));
        assert_eq!(set_param(".model DA D(n=0.1M is=1)", "n", "0.05"), ".model DA D(n=0.05 is=1)");
        assert_eq!(param_value(".model DA D(nbv=2 is=1)", "n"), None);
        let z: HashSet<String> = ["c3".to_string()].into_iter().collect();
        assert_eq!(guard_line("BE3 a b V=V(a,b) - q3(V(a,b))/c3", &z), "BE3 a b V=V(a,b) - q3(V(a,b))/(c3+1e-30)");
        assert_eq!(guard_line("BE3 a b V=x/c3x + y/ c3", &z), "BE3 a b V=x/c3x + y/(c3+1e-30)");
        let env = HashMap::new();
        let mut zs = HashSet::new();
        zs.insert("cdsa3".to_string());
        assert!(is_zero_expr("{1/2*cdsa3*(1+TANH((cdsvgg-cdsc3)/cdsb3))}", &zs, &env));
        assert!(is_zero_expr("{0p*act}", &HashSet::new(), &env));
        assert!(!is_zero_expr("{1+cdsa3}", &zs, &env));
    }
}
