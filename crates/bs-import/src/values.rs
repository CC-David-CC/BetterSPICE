//! Component value parsing: "4.7k", "4k7", "0.1uF,16V_0402", "10µ", "1R0", "100nF 50V", "2.2Ω", EIA codes
//! ("104" = 100 nF on a capacitor; a bare resistor value is ohms, "472" = 472 Ω) and manufacturer part numbers with an embedded
//! code (Samsung CL05A105KA5NQNC = 1 µF, Murata GRM033R61A104KE15D = 100 nF, Yageo RC0402FR-0710KL = 10 kΩ).

fn mult(c: char) -> Option<f64> {
    Some(match c {
        'f' => 1e-15,
        'p' => 1e-12,
        'n' => 1e-9,
        'u' | 'µ' | 'μ' => 1e-6,
        'm' => 1e-3,
        'k' | 'K' => 1e3,
        'M' => 1e6,
        'G' => 1e9,
        'T' => 1e12,
        'R' | 'r' | 'E' | 'Ω' => 1.0,
        _ => return None,
    })
}

/// What the value is for: changes how a bare "M" and 3-digit codes are read.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Res,
    Cap,
    Ind,
    Volt,
    Other,
}

/// Parse a component value, skipping ratings: "100V 100uF" -> 100 µF, "4.7uH_1.4A" -> 4.7 µH, "10k 1%" -> 10 kΩ.
pub fn parse(s: &str, kind: Kind) -> Option<f64> {
    let raw: Vec<&str> = s.split(|c: char| c.is_whitespace() || c == ',' || c == '/' || c == '_' || c == ';' || c == '，' || c == '@' || c == '(' || c == ')').filter(|t| !t.is_empty()).collect();
    // a number and its unit written apart ("10 uF", "4.7 kΩ", "22 µH", Altium libraries do): one value
    let unit_word = |t: &str| -> bool {
        // one prefix letter (u, n and p in either case: "10 UF", "22 pf") and the unit; "10 uf" and "100 nf" were read as 10 and 100 F
        let ch: Vec<char> = t.chars().collect();
        let had_prefix = ch.first().is_some_and(|c| "fpnuµμmkKMGTUNP".contains(*c));
        let rest: String = if had_prefix { ch[1..].iter().collect() } else { t.to_string() };
        let u = rest.to_ascii_lowercase();
        matches!(u.as_str(), "f" | "h" | "Ω" | "ω" | "ohm" | "ohms") || (had_prefix && u.is_empty() && t.chars().count() == 1) || t.eq_ignore_ascii_case("meg") || (had_prefix && t.to_ascii_lowercase().starts_with("meg") && matches!(&t.to_ascii_lowercase()[3..], "" | "ohm" | "ohms" | "Ω"))
    };
    let mut merged: Vec<String> = Vec::new();
    let mut i = 0;
    while i < raw.len() {
        let t = raw[i];
        if i + 1 < raw.len() && !t.is_empty() && t.chars().all(|c| c.is_ascii_digit() || c == '.') && unit_word(raw[i + 1]) {
            merged.push(format!("{t}{}", raw[i + 1]));
            i += 2;
        } else {
            merged.push(t.to_string());
            i += 1;
        }
    }
    let toks: Vec<&str> = merged.iter().map(|x| x.as_str()).collect();
    if toks.len() == 1 && raw.len() > 1 {
        return parse_one(toks[0], kind);
    }
    if toks.len() <= 1 {
        return parse_one(s, kind);
    }
    let mut first: Option<f64> = None;
    for t in &toks {
        let low = t.to_ascii_lowercase();
        let unit: String = low.trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == '+' || c == '-').to_string();
        let rating = |u: &str| -> bool {
            let u = u.trim_start_matches(|c: char| "fpnuµμmkgt".contains(c));
            (u.starts_with('v') && kind != Kind::Volt) || (u.starts_with('a') && !u.starts_with("ad")) || u.starts_with('%') || u.starts_with('w') || u.starts_with("hz") || u.starts_with("ppm") || u.starts_with('°') || u.starts_with("deg")
        };
        if unit.is_empty() && !t.chars().next().map(|c| c.is_ascii_digit() || c == '.').unwrap_or(false) {
            continue;
        }
        if rating(&unit) {
            continue;
        }
        let Some(v) = parse_one(t, kind) else { continue };
        let matches_kind = match kind {
            Kind::Cap => unit.contains('f'),
            Kind::Ind => unit.contains('h'),
            Kind::Res => unit.contains('Ω') || unit.contains("ohm") || unit.contains('r') || unit.ends_with('k') || unit.ends_with('m'),
            _ => false,
        };
        if matches_kind {
            return Some(v);
        }
        if first.is_none() {
            first = Some(v);
        }
    }
    first.or_else(|| parse_one(s, kind))
}

/// Parse the first engineering number in `s`. Returns the value in SI units.
fn parse_one(s: &str, kind: Kind) -> Option<f64> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    // SPICE "meg"
    let low = s.to_ascii_lowercase();
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    // skip leading non-digit noise like "R=" or "C "
    while i < chars.len() && !(chars[i].is_ascii_digit() || (chars[i] == '.' && i + 1 < chars.len() && chars[i + 1].is_ascii_digit())) {
        i += 1;
    }
    if i >= chars.len() {
        return None;
    }
    let st = i;
    while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
        i += 1;
    }
    let num_s: String = chars[st..i].iter().collect();
    let neg = st > 0 && chars[st - 1] == '-' && (st == 1 || !chars[st - 2].is_ascii_alphanumeric());
    let mut v: f64 = num_s.trim_end_matches('.').parse().ok()?;
    if neg {
        v = -v;
    }
    // exponent e.g. 1e-6
    if i + 1 < chars.len() && (chars[i] == 'e' || chars[i] == 'E') && (chars[i + 1].is_ascii_digit() || chars[i + 1] == '-' || chars[i + 1] == '+') {
        let st2 = i + 1;
        let mut j = st2 + 1;
        while j < chars.len() && chars[j].is_ascii_digit() {
            j += 1;
        }
        let e: String = chars[st2..j].iter().collect();
        if let Ok(e) = e.parse::<i32>() {
            v *= 10f64.powi(e);
            i = j;
        }
    }
    let rest: String = chars[i..].iter().collect();
    let rest_low = rest.to_ascii_lowercase();
    if rest_low.starts_with("meg") {
        return Some(v * 1e6);
    }
    // an upper-case U, N or P is the same prefix as in SPICE ("10UF", "100NF", "22PF", "4N7"); not in a part number
    // ("2N3904": more than two digits follow)
    let first = rest.chars().next().map(|c| {
        let tail: String = rest.chars().skip(1).collect();
        let ok = tail.is_empty() || matches!(tail.to_ascii_lowercase().as_str(), "f" | "h" | "ohm") || (tail.len() <= 2 && tail.chars().all(|d| d.is_ascii_digit()));
        if matches!(c, 'U' | 'N' | 'P') && ok { c.to_ascii_lowercase() } else { c }
    });
    if let Some(c) = first {
        if let Some(m) = mult(c) {
            let mut m = m;
            // "1M" on a capacitor or inductor is milli: nobody has a megafarad or a megahenry (it read as mega before)
            if c == 'M' && (kind == Kind::Cap || kind == Kind::Ind) {
                m = 1e-3;
            }
            if c == 'm' && kind == Kind::Res && rest_low.starts_with("mohm") {
                m = 1e-3;
            }
            // "4k7", "1R0", "2u2": digits after the multiplier are decimals
            let tail: String = rest.chars().skip(1).take_while(|c| c.is_ascii_digit()).collect();
            if !tail.is_empty() && !num_s.contains('.') {
                let d: f64 = format!("0.{tail}").parse().unwrap_or(0.0);
                v += d;
            }
            return Some(v * m);
        }
    }
    // bare number: an EIA 3-digit code on a capacitor only (a bare 104 is not 104 F). On a resistor a bare number is
    // ohms, as in SPICE: "500" is 500 ohm, not the 50 ohm of the marking code (D53)
    let only_digits = low.chars().all(|c| c.is_ascii_digit());
    if only_digits && s.len() == 3 && kind == Kind::Cap {
        if let Some(x) = eia(s, kind) {
            return Some(x);
        }
    }
    Some(v)
}

/// EIA 3-digit code: two significant digits and a power of ten (pF for capacitors, Ω for resistors).
pub fn eia(code: &str, kind: Kind) -> Option<f64> {
    let b = code.as_bytes();
    if b.len() != 3 || !b.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let sig = ((b[0] - b'0') as f64) * 10.0 + (b[1] - b'0') as f64;
    let e = (b[2] - b'0') as i32;
    if e > 9 {
        return None;
    }
    Some(match kind {
        Kind::Cap => sig * 10f64.powi(e) * 1e-12,
        _ => sig * 10f64.powi(e),
    })
}

/// Value encoded in common capacitor / resistor part numbers. `None` when the pattern is not recognised.
pub fn from_mpn(mpn: &str, kind: Kind) -> Option<f64> {
    let u = mpn.trim().to_ascii_uppercase();
    // the patterns below slice by byte offset: a part number with a non-ASCII character (a Chinese
    // description in the MPN field, a µ) is no known pattern, and slicing it would panic
    if !u.is_ascii() {
        return None;
    }
    match kind {
        Kind::Cap => {
            // Samsung CL05A105KA5NQNC: CL + size(2) + dielectric(1) + code(3)
            if let Some(r) = u.strip_prefix("CL") {
                if r.len() >= 6 {
                    return eia(&r[3..6], Kind::Cap);
                }
            }
            // Murata GRM033R61A104KE15D: GRM + 3 size + 2 dielectric + 2 voltage + code(3)
            for pre in ["GRM", "GCM", "GRT", "GJM"] {
                if let Some(r) = u.strip_prefix(pre) {
                    if r.len() >= 10 {
                        return eia(&r[7..10], Kind::Cap);
                    }
                }
            }
            // Yageo CC0402KRX7R7BB104 / AC0603KRX7R0BB473: code is the 3 digits before the end
            if u.starts_with("CC0") || u.starts_with("AC0") || u.starts_with("CQ0") {
                let t = &u[u.len().saturating_sub(3)..];
                return eia(t, Kind::Cap);
            }
            // TDK C1005X7R1C104K050BC: C + 4 size + 3 dielectric + 2 voltage + code
            if u.starts_with('C') && u.len() > 12 && u[1..5].chars().all(|c| c.is_ascii_digit()) {
                return eia(&u[10..13], Kind::Cap);
            }
            // Kemet tantalum T491D107K016AT
            if u.starts_with("T49") && u.len() >= 8 {
                return eia(&u[5..8], Kind::Cap);
            }
            None
        }
        Kind::Res => {
            // Yageo RC0402FR-0710KL, RC0201FR-0733RL, AC0402...: value between "-07" (or "-13") and the final letter
            if (u.starts_with("RC") || u.starts_with("AC") || u.starts_with("RT")) && u.contains('-') {
                let after = u.split('-').nth(1)?;
                let core = &after[2.min(after.len())..];
                let core = core.trim_end_matches('L');
                return parse(core, Kind::Res);
            }
            // Uniroyal 0402WGF1002TCE: 4-digit code (3 significant + exponent)
            if u.len() >= 11 && u[..4].chars().all(|c| c.is_ascii_digit()) && &u[4..5] == "W" {
                let code = &u[7..11];
                if code.chars().all(|c| c.is_ascii_digit()) {
                    let sig: f64 = code[..3].parse().ok()?;
                    let e: i32 = code[3..].parse().ok()?;
                    return Some(sig * 10f64.powi(e));
                }
                if code.contains('R') {
                    return parse(code, Kind::Res);
                }
            }
            None
        }
        _ => None,
    }
}

/// Voltage in a string like "AMS1117-3.3", "LP5907MFX-3.3", "+3V3", "3.3V", "VCC_5V", "12V".
pub fn voltage_in(s: &str) -> Option<f64> {
    let u = s.to_ascii_uppercase();
    let b: Vec<char> = u.chars().collect();
    // "3V3" style
    for i in 1..b.len().saturating_sub(1) {
        if b[i] == 'V' && b[i - 1].is_ascii_digit() && b[i + 1].is_ascii_digit() {
            let mut st = i - 1;
            while st > 0 && b[st - 1].is_ascii_digit() {
                st -= 1;
            }
            let mut en = i + 1;
            while en < b.len() && b[en].is_ascii_digit() {
                en += 1;
            }
            let a: String = b[st..i].iter().collect();
            let c: String = b[i + 1..en].iter().collect();
            if let Ok(v) = format!("{a}.{c}").parse::<f64>() {
                return Some(if u.trim_start().starts_with('-') { -v } else { v });
            }
        }
    }
    // "3.3V", "+5V", "12V"
    for i in 0..b.len() {
        if b[i] == 'V' && i > 0 && b[i - 1].is_ascii_digit() {
            let mut st = i;
            while st > 0 && (b[st - 1].is_ascii_digit() || b[st - 1] == '.') {
                st -= 1;
            }
            let n: String = b[st..i].iter().collect();
            if let Ok(v) = n.parse::<f64>() {
                let neg = st > 0 && b[st - 1] == '-';
                return Some(if neg { -v } else { v });
            }
        }
    }
    // "-3.3" suffix after a dash (regulator part numbers)
    if let Some(pos) = u.rfind('-') {
        let t: String = u[pos + 1..].chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        if !t.is_empty() && t.contains('.') {
            return t.parse().ok();
        }
        if !t.is_empty() && t.len() <= 2 {
            let v: f64 = t.parse().ok()?;
            if (1.0..=24.0).contains(&v) {
                return Some(v);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    fn close(a: Option<f64>, b: f64) -> bool {
        a.map(|a| ((a - b) / b).abs() < 1e-9).unwrap_or(false)
    }
    #[test]
    fn values() {
        assert!(close(parse("4.7k", Kind::Res), 4700.0));
        assert!(close(parse("4k7", Kind::Res), 4700.0));
        assert!(close(parse("1R0", Kind::Res), 1.0));
        assert!(close(parse("0.1uF,16V_0402", Kind::Cap), 1e-7));
        assert!(close(parse("10µF", Kind::Cap), 1e-5));
        assert!(close(parse("2.2Ω", Kind::Res), 2.2));
        assert!(close(parse("1M", Kind::Res), 1e6));
        assert!(close(parse("1meg", Kind::Res), 1e6));
        assert!(close(parse("104", Kind::Cap), 1e-7));
        assert!(close(parse("472", Kind::Res), 472.0));
        assert!(close(parse("500", Kind::Res), 500.0));
        assert!(close(parse("100nF 50V", Kind::Cap), 1e-7));
        assert!(close(parse("4.7uH_1.4A", Kind::Ind), 4.7e-6));
        assert!(close(parse("33R", Kind::Res), 33.0));
        assert!(close(parse("2u2", Kind::Cap), 2.2e-6));
        assert!(close(parse("100V 100uF", Kind::Cap), 100e-6));
        assert!(close(parse("10k 1%", Kind::Res), 10e3));
        assert!(close(parse("4.7uH，1.6A", Kind::Ind), 4.7e-6));
        assert!(close(parse("600Ω@100MHz", Kind::Res), 600.0));
    }
    #[test]
    fn number_and_unit_apart() {
        // Altium libraries write a space between the number and the unit
        assert!(close(parse("10 uF", Kind::Cap), 10e-6));
        assert!(close(parse("22 µF", Kind::Cap), 22e-6));
        assert!(close(parse("100 nF", Kind::Cap), 100e-9));
        assert!(close(parse("5.6 uH", Kind::Ind), 5.6e-6));
        assert!(close(parse("4.7 kΩ", Kind::Res), 4700.0));
        assert!(close(parse("4.7 k", Kind::Res), 4700.0));
        assert!(close(parse("50 V 10 uF", Kind::Cap), 10e-6));
        assert!(close(parse("10 uF 16V", Kind::Cap), 10e-6));
    }

    #[test]
    fn mpns() {
        assert!(close(from_mpn("CL05A105KA5NQNC", Kind::Cap), 1e-6));
        assert!(close(from_mpn("GRM033R61A104KE15D", Kind::Cap), 1e-7));
        assert!(close(from_mpn("CC0402KRX7R7BB104", Kind::Cap), 1e-7));
        assert!(close(from_mpn("RC0402FR-0710KL", Kind::Res), 10e3));
        assert!(close(from_mpn("RC0201FR-0733RL", Kind::Res), 33.0));
        assert!(close(from_mpn("0402WGF1002TCE", Kind::Res), 10e3));
        assert!(close(from_mpn("T491D107K016AT", Kind::Cap), 100e-6));
    }
    #[test]
    fn non_ascii_part_numbers_do_not_panic() {
        for s in ["CL0123é45", "GRM033R6é1A104", "CC0402KRX7R7BΩ", "C1005X7R1é104K050BC", "T49é1D107", "RC0402FR-é7", "0402WGF1é02TCE", "贴片电阻 10K", "CLµµµµµµµ"] {
            for k in [Kind::Cap, Kind::Res, Kind::Ind, Kind::Other] {
                let _ = from_mpn(s, k);
                let _ = parse(s, k);
            }
        }
    }
    #[test]
    fn volts() {
        assert_eq!(voltage_in("+3V3"), Some(3.3));
        assert_eq!(voltage_in("AMS1117-3.3"), Some(3.3));
        assert_eq!(voltage_in("+5V"), Some(5.0));
        assert_eq!(voltage_in("VCC_12V"), Some(12.0));
        assert_eq!(voltage_in("-12V"), Some(-12.0));
        assert_eq!(voltage_in("LP5907MFX-3.3/NOPB"), Some(3.3));
    }

    /// HU1: Altium and Multisim value fields in upper case or with the unit apart ("10UF", "100 nf", "1 Meg") were read as
    /// 10 F, 10 pF, 1 ohm.
    #[test]
    fn upper_case_prefixes_and_lower_case_units() {
        assert!(close(parse("10UF", Kind::Cap), 10e-6));
        assert!(close(parse("100NF", Kind::Cap), 100e-9));
        assert!(close(parse("22PF", Kind::Cap), 22e-12));
        assert!(close(parse("4N7", Kind::Cap), 4.7e-9));
        assert!(close(parse("4U7", Kind::Cap), 4.7e-6));
        assert!(close(parse("10UF/16V", Kind::Cap), 10e-6));
        assert!(close(parse("10UH", Kind::Ind), 10e-6));
        assert!(close(parse("10 uf", Kind::Cap), 10e-6));
        assert!(close(parse("22 pf", Kind::Cap), 22e-12));
        assert!(close(parse("100 nf", Kind::Cap), 100e-9));
        assert!(close(parse("100 NF", Kind::Cap), 100e-9));
        assert!(close(parse("10 uh", Kind::Ind), 10e-6));
        assert!(close(parse("1 Meg", Kind::Res), 1e6));
        assert!(close(parse("1 Mohm", Kind::Res), 1e6));
        // a megafarad does not exist: M is milli on a capacitor and an inductor
        assert!(close(parse("1MF", Kind::Cap), 1e-3));
        assert!(close(parse("1MH", Kind::Ind), 1e-3));
        // part numbers are not values
        assert!(close(parse("2N3904", Kind::Other), 2.0));
        assert!(close(parse("1 M", Kind::Res), 1e6));
    }
}
