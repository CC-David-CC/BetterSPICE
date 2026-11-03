//! ngspice-compatibility fixes of vendor text that ngspice *runs* but reads differently from LTspice / PSpice, so the
//! raw deck simulates the wrong device without any error (model audit 2026-10-31, agent A). Applied to every extracted
//! deck ([`crate::deck::closure`]), so the raw path, the converter and validation all see the same text. Rule ids
//! are recorded in [`crate::deck::Deck::compat`].
//!
//! - `ideal D Roff`: an LTspice ideal-diode card that sets `Ron` (or `Vfwd` / `Vrev` / `Epsilon`) but not `Roff` (Diotec TVS / zener macros:
//!   `.model DIObl D(Ron=.1m)`). LTspice's off resistance defaults to 1/Gmin; ngspice takes it as Ron, so the
//!   "blocking" diode conducts both ways (P4SMAJ10CA broke down at 0.48 V instead of 11.1 V). `Roff=1e12` is added.
//! - `D (area)`: PSpice area factor in parentheses on a D / Q / J instance (`D1 ANO 1 DMOD (0.24404)`, Vishay / IR
//!   microcap macros); ngspice misreads it (80CPQ020: 1.25 V at 1 mA). Written plainly.
//! - `A unit letter`: a current parameter with the unit letter `A` (`IS=1.94E-04A`). PSpice and LTspice ignore
//!   unit letters; ngspice reads `a` as atto (1e-18). Dropped on current parameters of `.model` cards, except in
//!   HSPICE files (where `a` is atto too).
//! - `source A unit`: a number with the unit letter `A` in a V / I source value (`I1 0 AOUT DC 1Adc`, Vishay NTC
//!   macros). LTspice and PSpice ignore the letter, ngspice reads `1A` as 1e-18 and the macro's 1 A drive vanishes.
//!   The letter is dropped (`DC 1`), except in HSPICE files.
//! - `Diotec Vz offset`: Diotec zener macros (`params: Vznom=.. Iztest=.. Rzj=..`) set `Bv={Vznom*..}` with
//!   `Rs={Rzj}`, so V(Iztest) = Vznom + Iztest*Rzj in every simulator (MM3Z3V3: 3.73 V instead of 3.3 V at 5 mA,
//!   datasheet 3.1-3.5 V). The breakdown becomes `Bv={(Vznom-Iztest*Rzj)*..}`.

use crate::deck::Deck;

const CURRENT_KEYS: &[&str] = &["is", "isr", "ibv", "ibvl", "ikf", "ikr", "ise", "isc", "iss", "js", "jsw", "itf", "irb"];

/// Apply every rule to `deck` (dialect of the root file: "pspice", "ltspice", "hspice" or "generic").
pub fn apply(deck: &mut Deck, dialect: &str) {
    let mut in_diotec = false;
    for i in 0..deck.lines.len() {
        let low = deck.lines[i].trim_start().to_ascii_lowercase();
        if low.starts_with(".subckt") {
            in_diotec = has_key(&low, "vznom") && has_key(&low, "iztest") && has_key(&low, "rzj") && diotec_offset_small(&low);
            continue;
        }
        if low.starts_with(".ends") {
            in_diotec = false;
            continue;
        }
        let mut line = deck.lines[i].clone();
        let mut hit: Vec<&'static str> = vec![];
        if low.starts_with(".model") {
            if let Some(l) = ideal_roff(&line) {
                line = l;
                hit.push("ideal D Roff");
            }
            if dialect != "hspice" {
                if let Some(l) = amp_unit(&line) {
                    line = l;
                    hit.push("A unit letter");
                }
            }
            if in_diotec {
                if let Some(l) = diotec_vz(&line) {
                    line = l;
                    hit.push("Diotec Vz offset");
                }
            }
        } else if dialect != "hspice" && matches!(low.as_bytes().first(), Some(b'v' | b'i')) && source_amp_unit(&line).is_some() {
            line = source_amp_unit(&line).unwrap();
            hit.push("source A unit");
        } else if let Some(l) = table_value(&line) {
            line = l;
            hit.push("TABLE smoothing");
        } else if let Some(l) = paren_area(&line) {
            line = l;
            hit.push("D (area)");
        }
        if !hit.is_empty() {
            deck.lines[i] = line;
            for h in hit {
                *deck.compat.entry(h.to_string()).or_insert(0) += 1;
            }
        }
    }
}

/// `key` appears as a parameter name (`key=` / `key =`) in a lower-case card.
fn has_key(low: &str, key: &str) -> bool {
    key_pos(low, key).is_some()
}

/// Byte offset of `key` used as `key=` (preceded by a non-identifier character).
fn key_pos(low: &str, key: &str) -> Option<usize> {
    let b = low.as_bytes();
    let mut from = 0;
    while let Some(off) = low[from..].find(key) {
        let s = from + off;
        let e = s + key.len();
        let before_ok = s == 0 || !(b[s - 1].is_ascii_alphanumeric() || b[s - 1] == b'_');
        let mut j = e;
        while j < b.len() && b[j] == b' ' {
            j += 1;
        }
        if before_ok && j < b.len() && b[j] == b'=' {
            return Some(s);
        }
        from = e;
    }
    None
}

/// PSpice `E/G name n+ n- TABLE {expr} [=] (x1,y1) (x2,y2) ...` -> `E/G name n+ n- VALUE={pwl(min(max(expr, x1), xn),
/// x1,y1, ...)}`. ngspice turns a native TABLE into a B source whose `pwl()` corners are rounded over about 10 % of the
/// adjacent segment, ends included, so an input near a breakpoint reads wrong: `{V(a)*2}` over (0,0) (10,10) at
/// V(a) = 10 mV gives 0.26 instead of 0.02 (CNY17 CTR 33,900 % instead of 59 %), and three points (0,0) (5,5) (10,10)
/// give 0.135. A clamped `pwl()` in a VALUE expression is exact in ngspice (and the converter keeps it). The LTspice
/// 4-node form (`E1 out 0 in 0 table(0 0 10 10)`) is read exactly and is left alone; tables with expression points
/// become a chain of ternaries ([`crate::expr::table_expr`]).
fn table_value(line: &str) -> Option<String> {
    let t = line.trim_start();
    let c0 = t.chars().next()?.to_ascii_lowercase();
    if c0 != 'e' && c0 != 'g' {
        return None;
    }
    let low = t.to_ascii_lowercase();
    if ["value", "laplace", "poly", "freq", "chebyshev"].iter().any(|k| has_word(&low, k)) || !has_word(&low, "table") {
        return None;
    }
    let tc = crate::convert::table_parts(t).ok()?;
    if tc.four_node || tc.head.len() != 3 || tc.pts.len() < 4 {
        return None;
    }
    // more than two points: only a straight line (collinear points). A curved table (`(-100,-1f) (0,0) (1m,1u)
    // (2m,1m)`, the diode-like tables of Microchip macros) approximates a smooth curve, and ngspice's rounding of its
    // corners is what lets those macros converge; written exactly they fail their benches (MCP6471: swing bench)
    if tc.pts.len() > 4 && !collinear(&tc.pts) {
        return None;
    }
    Some(format!("{} {} {} VALUE={{{}}}", tc.head[0], tc.head[1], tc.head[2], crate::expr::table_expr(tc.expr.trim(), &tc.pts)))
}

/// All points numeric and on one straight line.
fn collinear(pts: &[String]) -> bool {
    let v: Vec<f64> = pts.iter().filter_map(|p| crate::text::spice_num(p.trim_matches(|c| c == '(' || c == ')'))).collect();
    if v.len() != pts.len() || v.len() < 6 {
        return false;
    }
    let (x0, y0, x1, y1) = (v[0], v[1], v[v.len() - 2], v[v.len() - 1]);
    if x1 == x0 {
        return false;
    }
    let slope = (y1 - y0) / (x1 - x0);
    let scale = y0.abs().max(y1.abs()).max(1e-30);
    v.chunks(2).all(|p| (y0 + slope * (p[0] - x0) - p[1]).abs() <= 1e-6 * scale)
}

/// `word` appears as a whole word in a lower-case card.
fn has_word(low: &str, word: &str) -> bool {
    let b = low.as_bytes();
    let mut from = 0;
    while let Some(off) = low[from..].find(word) {
        let s = from + off;
        let e = s + word.len();
        let before = s == 0 || !(b[s - 1].is_ascii_alphanumeric() || b[s - 1] == b'_');
        let after = e >= b.len() || !(b[e].is_ascii_alphanumeric() || b[e] == b'_');
        if before && after {
            return true;
        }
        from = e;
    }
    false
}

/// `.model X D(... Ron=.. ...)` (or any other ideal-diode key: `Vfwd`, `Vrev`, `Epsilon`, `Revepsilon`) without `Roff`:
/// add `Roff=1e12`. ADI / Maxim op-amp models clamp their input stage with `D(Vfwd=1k Vrev=0 Revepsilon=0.1)` (no `Ron`);
/// ngspice takes the missing off resistance as Ron, the clamp conducts both ways and the follower sits at mid-supply.
fn ideal_roff(line: &str) -> Option<String> {
    let low = line.to_ascii_lowercase();
    let toks: Vec<&str> = low.split(|c: char| c.is_whitespace() || c == '(').filter(|t| !t.is_empty()).collect();
    let ideal = ["ron", "vfwd", "vrev", "epsilon", "revepsilon"].iter().any(|k| has_key(&low, k));
    if toks.get(2).copied() != Some("d") || !ideal || has_key(&low, "roff") {
        return None;
    }
    Some(match line.rfind(')') {
        Some(p) => format!("{} Roff=1e12{}", line[..p].trim_end(), &line[p..]),
        None => format!("{} Roff=1e12", line.trim_end()),
    })
}

/// `KEY=<number>A` on a current parameter (no scale letter before the A): drop the A.
/// `I1 0 n DC 1Adc` -> `I1 0 n DC 1`: the unit letter `A` right after the digits of a source value token (alone, or
/// followed by `dc` / `mp` / `mps`) is dropped. Only tokens that are a plain number plus that suffix are touched.
fn source_amp_unit(line: &str) -> Option<String> {
    let mut changed = false;
    let mut out = String::with_capacity(line.len());
    let mut idx = 0;
    for tok in line.split_inclusive(char::is_whitespace) {
        let word = tok.trim_end();
        let tail = &tok[word.len()..];
        idx += 1;
        let (key, val) = match word.find('=') {
            Some(p) => (&word[..=p], &word[p + 1..]),
            None => ("", word),
        };
        let fixed = if idx > 3 { amp_suffix(val) } else { None };
        match fixed {
            Some(n) => {
                changed = true;
                out.push_str(key);
                out.push_str(&n);
            }
            None => out.push_str(word),
        }
        out.push_str(tail);
    }
    changed.then_some(out)
}

/// `1A`, `0.5Adc`, `-2.5e-3Amp`: the number without the suffix; None for anything else (`1mA`, `1Ameg`, `a1`).
fn amp_suffix(v: &str) -> Option<String> {
    let b = v.as_bytes();
    let mut j = 0;
    if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
        j += 1;
    }
    let ds = j;
    while j < b.len() && (b[j].is_ascii_digit() || b[j] == b'.') {
        j += 1;
    }
    if !b[ds..j].iter().any(|c| c.is_ascii_digit()) {
        return None;
    }
    if j < b.len() && (b[j] == b'e' || b[j] == b'E') && j + 1 < b.len() && (b[j + 1].is_ascii_digit() || ((b[j + 1] == b'-' || b[j + 1] == b'+') && j + 2 < b.len() && b[j + 2].is_ascii_digit())) {
        j += 2;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
    }
    if j >= b.len() || !(b[j] == b'a' || b[j] == b'A') {
        return None;
    }
    let rest = v[j + 1..].to_ascii_lowercase();
    matches!(rest.as_str(), "" | "dc" | "mp" | "mps").then(|| v[..j].to_string())
}

fn amp_unit(line: &str) -> Option<String> {
    let low = line.to_ascii_lowercase();
    let b = low.as_bytes();
    let mut cut: Vec<usize> = vec![];
    for key in CURRENT_KEYS {
        let mut from = 0;
        while let Some(off) = low[from..].find(key) {
            let s = from + off;
            from = s + key.len();
            if s > 0 && (b[s - 1].is_ascii_alphanumeric() || b[s - 1] == b'_') {
                continue;
            }
            let mut j = s + key.len();
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            if j >= b.len() || b[j] != b'=' {
                continue;
            }
            j += 1;
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            let start = j;
            if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
                j += 1;
            }
            while j < b.len() && (b[j].is_ascii_digit() || b[j] == b'.') {
                j += 1;
            }
            if j < b.len() && b[j] == b'e' && j + 1 < b.len() && (b[j + 1].is_ascii_digit() || b[j + 1] == b'-' || b[j + 1] == b'+') {
                j += 2;
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
            }
            let digits = j > start && b[start..j].iter().any(|c| c.is_ascii_digit());
            let ends = j + 1 >= b.len() || !(b[j + 1].is_ascii_alphanumeric() || b[j + 1] == b'_');
            if digits && j < b.len() && b[j] == b'a' && ends {
                cut.push(j);
            }
        }
    }
    if cut.is_empty() {
        return None;
    }
    cut.sort_unstable();
    let mut out = line.to_string();
    for &p in cut.iter().rev() {
        out.remove(p);
    }
    Some(out)
}

/// `D1 A K MODEL (0.24404)` -> `D1 A K MODEL 0.24404` (D, Q, J instances).
fn paren_area(line: &str) -> Option<String> {
    let t = line.trim_end();
    let first = t.trim_start().chars().next()?.to_ascii_lowercase();
    // name, nodes (D/J: 2-3, Q: 3-4) and the model come first: the area is the last token, at index 4 or later
    if !matches!(first, 'd' | 'q' | 'j') || t.split_whitespace().count() < 5 {
        return None;
    }
    let last = t.split_whitespace().last()?;
    let inner = last.strip_prefix('(')?.strip_suffix(')')?.trim();
    if inner.is_empty() || crate::text::spice_num(inner).is_none() {
        return None;
    }
    Some(format!("{}{}", &t[..t.len() - last.len()], inner))
}

/// Diotec `Bv={Vznom*...}` (with `Rs={Rzj}` on the same card) -> `Bv={(Vznom-Iztest*Rzj)*...}`.
/// The Diotec header's Iztest*Rzj is a small correction of Vznom. Some vendor files carry a unit slip (`ZMY200B`:
/// `Iztest=2.5` amperes with `Rzj=150`, so Vznom - Iztest*Rzj = -175 V): those are left as written.
fn diotec_offset_small(low: &str) -> bool {
    let val = |k: &str| -> Option<f64> {
        let p = key_pos(low, k)?;
        let rest = low[p + k.len()..].trim_start().trim_start_matches('=').trim_start();
        crate::text::spice_num(rest.split_whitespace().next()?)
    };
    match (val("vznom"), val("iztest"), val("rzj")) {
        (Some(v), Some(i), Some(r)) => v > 0.0 && i * r < 0.25 * v,
        _ => false,
    }
}

fn diotec_vz(line: &str) -> Option<String> {
    let low = line.to_ascii_lowercase().replace(' ', "");
    if !low.contains("rs={rzj}") {
        return None;
    }
    let l2 = line.to_ascii_lowercase();
    let p = l2.find("bv={vznom*").or_else(|| l2.find("bv = {vznom*"))?;
    let brace = p + l2[p..].find('{')?;
    let star = brace + l2[brace..].find('*')?;
    Some(format!("{}{{(Vznom-Iztest*Rzj){}", &line[..brace], &line[star..]))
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

    #[test]
    fn pspice_table_becomes_clamped_pwl() {
        let mut d = deck(concat!(
            "Gpcg C B TABLE {6m*V(T)*REL_CTR/400} (0,0) (10,10)\n",
            "E2 o 0 TABLE {V(a)} = ((0,0) (5,5) (10,10))\n",
            "E3 o 0 a 0 table(0 0 10 10)\n",
            "E4 o 0 VALUE={V(a)}\n",
            "G5 0 o TABLE {V(x)} (0,0) ({vmax},1)\n",
            "GD16 16 1 TABLE { V(16,1) } ((-100,-100E-15)(0,0)(1m,1u)(2m,1m))"
        ));
        apply(&mut d, "pspice");
        assert_eq!(d.lines[0], "Gpcg C B VALUE={pwl(min(max(6m*V(T)*REL_CTR/400, 0), 10), 0, 0, 10, 10)}");
        assert_eq!(d.lines[1], "E2 o 0 VALUE={pwl(min(max(V(a), 0), 10), 0, 0, 5, 5, 10, 10)}");
        assert_eq!(d.lines[2], "E3 o 0 a 0 table(0 0 10 10)", "the 4-node LTspice form is read exactly: unchanged");
        assert_eq!(d.lines[3], "E4 o 0 VALUE={V(a)}");
        assert!(d.lines[4].starts_with("G5 0 o VALUE={") && d.lines[4].contains("?"), "expression points: ternary chain: {}", d.lines[4]);
        assert!(d.lines[5].contains("TABLE"), "a curved table keeps ngspice's rounding: {}", d.lines[5]);
        assert_eq!(d.compat.get("TABLE smoothing"), Some(&3));
    }

    #[test]
    fn ideal_diode_gets_roff() {
        let mut d = deck(".model DIObl D(Ron=.1m)\n.model DI2 D(Ron=1 Roff=1meg Vfwd=0.6)\n.model DN D(IS=1n)");
        apply(&mut d, "ltspice");
        assert_eq!(d.lines[0], ".model DIObl D(Ron=.1m Roff=1e12)");
        assert_eq!(d.lines[1], ".model DI2 D(Ron=1 Roff=1meg Vfwd=0.6)");
        assert_eq!(d.lines[2], ".model DN D(IS=1n)");
        assert_eq!(d.compat.get("ideal D Roff"), Some(&1));
        // ADI / Maxim input-stage clamp: no Ron, forward threshold 1 kV, conducts when reverse biased
        let mut d = deck(".MODEL DI D(Vfwd=1k Vrev=0 Revepsilon=0.1 Noiseless)
.model DOK D(IS=1n BV=5)");
        apply(&mut d, "ltspice");
        assert_eq!(d.lines[0], ".MODEL DI D(Vfwd=1k Vrev=0 Revepsilon=0.1 Noiseless Roff=1e12)");
        assert_eq!(d.lines[1], ".model DOK D(IS=1n BV=5)");
        let mut d = deck(".model SPM d Vfwd=4.9 Ron=5.5 Epsilon=1.05");
        apply(&mut d, "ltspice");
        assert_eq!(d.lines[0], ".model SPM d Vfwd=4.9 Ron=5.5 Epsilon=1.05 Roff=1e12");
    }

    #[test]
    fn area_in_parentheses_is_written_plainly() {
        let mut d = deck("D1 ANO 1 DMOD (0.24404)\nQ1 c b e s QM (2)\nD2 a k DM 0.5\nR1 a b (1k)");
        apply(&mut d, "pspice");
        assert_eq!(d.lines[0], "D1 ANO 1 DMOD 0.24404");
        assert_eq!(d.lines[1], "Q1 c b e s QM 2");
        assert_eq!(d.lines[2], "D2 a k DM 0.5");
        assert_eq!(d.lines[3], "R1 a b (1k)");
    }

    #[test]
    fn amp_unit_letter_is_not_atto() {
        let mut d = deck(".MODEL DMOD D(IS=1.94526715293228E-04A,N=1.08,BV=24V, IBV=0.1805A,RS=0.0003 ISR=10fA)");
        apply(&mut d, "pspice");
        assert_eq!(d.lines[0], ".MODEL DMOD D(IS=1.94526715293228E-04,N=1.08,BV=24V, IBV=0.1805,RS=0.0003 ISR=10fA)");
        let mut h = deck(".model DH D(IS=5a)");
        apply(&mut h, "hspice");
        assert_eq!(h.lines[0], ".model DH D(IS=5a)");
        let mut d = deck(".model DX D(IS=1e-14 AREA=2)");
        apply(&mut d, "pspice");
        assert_eq!(d.lines[0], ".model DX D(IS=1e-14 AREA=2)");
    }

    #[test]
    fn amp_unit_letter_in_a_source_value() {
        let mut d = deck("I_I1         0 AOUT DC 1Adc\nI2 0 n 2.5A\nI3 0 n 1mA\nV1 a 0 DC=3Adc AC 1\nR_R1 0 AOUT 1A\nIbias a b PULSE(0 1A 0 1n)");
        apply(&mut d, "ltspice");
        assert_eq!(d.lines[0], "I_I1         0 AOUT DC 1");
        assert_eq!(d.lines[1], "I2 0 n 2.5");
        assert_eq!(d.lines[2], "I3 0 n 1mA");
        assert_eq!(d.lines[3], "V1 a 0 DC=3 AC 1");
        assert_eq!(d.lines[4], "R_R1 0 AOUT 1A", "only V / I cards");
        assert_eq!(d.lines[5], "Ibias a b PULSE(0 1 0 1n)");
        assert_eq!(d.compat.get("source A unit"), Some(&4));
        let mut h = deck("I1 0 n DC 1A");
        apply(&mut h, "hspice");
        assert_eq!(h.lines[0], "I1 0 n DC 1A");
    }

    #[test]
    fn diotec_zener_breakdown_lands_on_vznom() {
        let text = ".subckt MM3Z3V3  A  K  params: Vznom=3.3 Iztest=5m Vr=1 Ir=20u Rzj=85 Izmax=86m Cjo=270p\n\
                    Dbr  INT  K  Zbr\n\
                    .model  Zbr  D(Is={Ir/10} N=2.0 Rs={Rzj} Bv={Vznom*(1+(temp-25)*0.001)} Ibv={Iztest})\n\
                    .ends\n\
                    .model Other D(Rs={Rzj} Bv={Vznom*2})";
        let mut d = deck(text);
        apply(&mut d, "ltspice");
        assert_eq!(d.lines[2], ".model  Zbr  D(Is={Ir/10} N=2.0 Rs={Rzj} Bv={(Vznom-Iztest*Rzj)*(1+(temp-25)*0.001)} Ibv={Iztest})");
        assert_eq!(d.lines[4], ".model Other D(Rs={Rzj} Bv={Vznom*2})", "outside a Diotec subcircuit: unchanged");
        assert_eq!(d.compat.get("Diotec Vz offset"), Some(&1));
        // a unit slip in the vendor header (ZMY200B: Iztest=2.5 A, Rzj=150): Vznom - Iztest*Rzj would be -175 V
        let slip = ".subckt ZMY200B  A  K  params: Vznom=200 Iztest=2.5 Vr=160 Ir=1u Rzj=150 Izmax=6m Cjo=54p
                    .model  Zbr  D(Is={Ir/10} N=2.0 Rs={Rzj} Bv={Vznom*(1+(temp-25)*0.001)} Ibv={Iztest})
.ends";
        let mut d = deck(slip);
        apply(&mut d, "ltspice");
        assert!(d.lines[1].contains("Bv={Vznom*"), "left as written: {}", d.lines[1]);
    }
}
