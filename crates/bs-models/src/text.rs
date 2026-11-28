//! Byte decoding (UTF-16 with or without BOM, UTF-8, Latin-1 / CP1252) and SPICE numbers.

/// Text encoding a model file was read with.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Latin1,
}

impl Encoding {
    pub fn name(self) -> &'static str {
        match self {
            Encoding::Utf8 => "utf-8",
            Encoding::Utf8Bom => "utf-8-bom",
            Encoding::Utf16Le => "utf-16le",
            Encoding::Utf16Be => "utf-16be",
            Encoding::Latin1 => "latin-1",
        }
    }
}

/// Decode a model file. UTF-16 is detected by BOM or by the NUL-byte pattern (LTspice writes
/// UTF-16LE without BOM); invalid UTF-8 falls back to Latin-1 (CP1252 vendor headers with µ / ©).
/// CR-only line endings are normalised to LF.
pub fn decode(raw: &[u8]) -> (String, Encoding) {
    let (text, enc) = decode_raw(raw);
    let text = if text.contains('\r') { text.replace("\r\n", "\n").replace('\r', "\n") } else { text };
    (text, enc)
}

fn decode_raw(raw: &[u8]) -> (String, Encoding) {
    if raw.starts_with(&[0xFF, 0xFE]) {
        return (utf16(&raw[2..], true), Encoding::Utf16Le);
    }
    if raw.starts_with(&[0xFE, 0xFF]) {
        return (utf16(&raw[2..], false), Encoding::Utf16Be);
    }
    if raw.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (String::from_utf8_lossy(&raw[3..]).into_owned(), Encoding::Utf8Bom);
    }
    let sample = &raw[..raw.len().min(4096)];
    if sample.len() >= 4 {
        let odd_nul = sample.iter().skip(1).step_by(2).filter(|b| **b == 0).count();
        let even_nul = sample.iter().step_by(2).filter(|b| **b == 0).count();
        let half = sample.len() / 2;
        if odd_nul * 10 > half * 6 && even_nul * 10 < half {
            return (utf16(raw, true), Encoding::Utf16Le);
        }
        if even_nul * 10 > half * 6 && odd_nul * 10 < half {
            return (utf16(raw, false), Encoding::Utf16Be);
        }
    }
    match std::str::from_utf8(raw) {
        Ok(s) => (s.to_string(), Encoding::Utf8),
        Err(_) => (raw.iter().map(|&b| b as char).collect(), Encoding::Latin1),
    }
}

fn utf16(b: &[u8], le: bool) -> String {
    let units: Vec<u16> = b
        .chunks_exact(2)
        .map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
        .collect();
    String::from_utf16_lossy(&units)
}

/// Fraction of bytes that are binary junk (control characters other than tab / CR / LF / FF).
pub fn binary_ratio(raw: &[u8]) -> f64 {
    let s = &raw[..raw.len().min(8192)];
    if s.is_empty() {
        return 0.0;
    }
    let bad = s.iter().filter(|&&b| b < 0x09 || (b > 0x0D && b < 0x20) || b == 0x7F).count();
    bad as f64 / s.len() as f64
}

/// Parse a SPICE number: `1e-14`, `.5`, `4.7k`, `10meg`, `2.2u`, `5mil`, `10uF` (unit tail ignored),
/// `4k7` (RKM), `1µ`; an `x` after the number is no scale (HSPICE's mega comes as `meg` from ngcompat). Returns None for
/// expressions / names.
pub fn spice_num(s: &str) -> Option<f64> {
    let t = s.trim();
    let t = t.strip_prefix('+').unwrap_or(t);
    if t.is_empty() {
        return None;
    }
    let b = t.as_bytes();
    let mut i = 0;
    let neg = b[0] == b'-';
    if neg {
        i = 1;
    }
    let start = i;
    while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
        i += 1;
    }
    if i == start || (i == start + 1 && b[start] == b'.') {
        return None;
    }
    // exponent
    let mut j = i;
    if j < b.len() && (b[j] == b'e' || b[j] == b'E') {
        let mut k = j + 1;
        if k < b.len() && (b[k] == b'+' || b[k] == b'-') {
            k += 1;
        }
        let ds = k;
        while k < b.len() && b[k].is_ascii_digit() {
            k += 1;
        }
        if k > ds {
            j = k;
        } else if k == j + 1 && b.get(k).map(|c| c.is_ascii_alphabetic()).unwrap_or(false) {
            // ngspice INPevaluate: `58.841Em` is an empty exponent (0), then the `m` scale
            j = k;
        }
    }
    let mtext = t[start..j].trim_end_matches(['e', 'E']);
    let mantissa: f64 = mtext.parse().ok()?;
    let rest = &t[j..];
    let lower = rest.to_ascii_lowercase();
    let (mult, used) = scale(&lower);
    let tail = &lower[used..];
    // decimal scale factors are applied in the exponent so 10u is exactly 1e-5
    let mut v = match pow10(mult) {
        Some(p) => {
            let (m, e) = match mtext.find(['e', 'E']) {
                // (a `1e2147483647m` in a vendor file overflowed the sum below)
                Some(k) => (&mtext[..k], mtext[k + 1..].parse::<i32>().unwrap_or(0).clamp(-100_000, 100_000)),
                None => (mtext, 0),
            };
            format!("{m}e{}", e + p).parse::<f64>().unwrap_or(mantissa * mult)
        }
        None => mantissa * mult,
    };
    // RKM: 4k7 = 4.7k (only directly after an integer mantissa and a scale letter)
    if used > 0 && !tail.is_empty() && tail.bytes().all(|c| c.is_ascii_digit()) && !t[start..j].contains(['.', 'e', 'E']) {
        let frac: f64 = format!("0.{tail}").parse().ok()?;
        v = (mantissa + frac) * mult;
    } else if !tail.is_empty() && !tail.chars().all(|c| c.is_ascii_alphabetic() || c == 'µ' || c == 'Ω' || c == '%') {
        return None;
    }
    Some(if neg { -v } else { v })
}

fn pow10(m: f64) -> Option<i32> {
    [(1e12, 12), (1e9, 9), (1e6, 6), (1e3, 3), (1.0, 0), (1e-3, -3), (1e-6, -6), (1e-9, -9), (1e-12, -12), (1e-15, -15), (1e-18, -18)]
        .iter()
        .find(|(v, _)| *v == m)
        .map(|(_, p)| *p)
}

fn scale(s: &str) -> (f64, usize) {
    if s.starts_with("meg") {
        return (1e6, 3);
    }
    if s.starts_with("mil") {
        return (25.4e-6, 3);
    }
    match s.chars().next() {
        Some('t') => (1e12, 1),
        Some('g') => (1e9, 1),
        Some('k') => (1e3, 1),
        Some('m') => (1e-3, 1),
        Some('u') => (1e-6, 1),
        Some('µ') => (1e-6, 'µ'.len_utf8()),
        Some('n') => (1e-9, 1),
        Some('p') => (1e-12, 1),
        Some('f') => (1e-15, 1),
        Some('a') => (1e-18, 1),
        // `x` is HSPICE's mega only: ngspice (every compatibility mode), PSpice 23.1 and LTspice read `1X` as 1 (AT1's
        // measurements); an HSPICE file's `X` reaches the readers as `meg` (ngcompat::hspice_x)
        Some('r') => (1.0, 1), // RKM 4r7
        _ => (1.0, 0),
    }
}

/// Shortest exact-ish text for a number in a netlist (`1e-14`, `0.5`).
pub fn fmt_num(x: f64) -> String {
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "1e99".into() } else { "-1e99".into() };
    }
    // 12 significant digits hide binary noise (-11.629999999999999 -> -11.63)
    let x: f64 = format!("{x:.11e}").parse().unwrap_or(x);
    let s = format!("{x:e}");
    let p = format!("{x}");
    if p.len() <= s.len() {
        p
    } else {
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers() {
        assert_eq!(spice_num("58.841Em"), Some(58.841e-3));
        assert_eq!(spice_num("2E"), Some(2.0));
        assert_eq!(spice_num("1e-14"), Some(1e-14));
        assert_eq!(spice_num("4.7k"), Some(4700.0));
        assert_eq!(spice_num("10meg"), Some(1e7));
        assert_eq!(spice_num("10MEG"), Some(1e7));
        assert_eq!(spice_num("1M"), Some(1e-3));
        assert_eq!(spice_num("10uF"), Some(1e-5));
        assert_eq!(spice_num("5Vdc"), Some(5.0));
        assert_eq!(spice_num(".5"), Some(0.5));
        assert_eq!(spice_num("-2.5e+3"), Some(-2500.0));
        assert!((spice_num("4k7").unwrap() - 4700.0).abs() < 1e-9);
        assert!((spice_num("4r7").unwrap() - 4.7).abs() < 1e-12);
        assert_eq!(spice_num("1µ"), Some(1e-6));
        assert_eq!(spice_num("{x}"), None);
        assert_eq!(spice_num("abc"), None);
        assert_eq!(spice_num("1+2"), None);
        assert_eq!(spice_num("e"), None);
    }

    #[test]
    fn decodes_utf16_without_bom_and_latin1() {
        let s = "* hi\n.model D1 D(IS=1n)\n";
        let mut b = vec![];
        for u in s.encode_utf16() {
            b.extend_from_slice(&u.to_le_bytes());
        }
        let (t, e) = decode(&b);
        assert_eq!(e, Encoding::Utf16Le);
        assert_eq!(t, s);
        let (t, e) = decode(b"* \xb5A \xa9 x\r.model a d\r");
        assert_eq!(e, Encoding::Latin1);
        assert_eq!(t, "* µA © x\n.model a d\n");
    }
}
