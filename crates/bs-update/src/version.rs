//! Version order: `0.2.10` > `0.2.9`, a fourth number counts (`0.2.1.1` > `0.2.1`, the update tests' builds), `0.3.0-rc1` sorts
//! below `0.3.0`, a `+commit` tail is ignored.
use std::cmp::Ordering;

/// A pre-release tail in pieces: `rc10` is ("rc", 10); numbers compare as numbers, text as text, a number below text.
fn pre_key(p: &str) -> Vec<(u8, u64, String)> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut digit: Option<bool> = None;
    let piece = |s: &str, d: bool| if d { (0u8, s.parse::<u64>().unwrap_or(u64::MAX), String::new()) } else { (1u8, 0u64, s.to_string()) };
    for c in p.chars() {
        let d = c.is_ascii_digit();
        if let Some(prev) = digit {
            if prev != d {
                out.push(piece(&cur, prev));
                cur.clear();
            }
        }
        digit = Some(d);
        cur.push(c);
    }
    if let Some(d) = digit {
        out.push(piece(&cur, d));
    }
    out
}

fn key(v: &str) -> (Vec<u64>, Option<String>) {
    let core = v.trim().trim_start_matches(['v', 'V']).split('+').next().unwrap_or("");
    let (main, pre) = match core.split_once('-') {
        Some((m, p)) => (m, Some(p.to_string())),
        None => (core, None),
    };
    let mut n: Vec<u64> = main.split('.').map(|part| part.parse().unwrap_or(0)).collect();
    while n.len() < 4 {
        n.push(0);
    }
    while n.len() > 4 && n.last() == Some(&0) {
        n.pop();
    }
    (n, pre)
}

pub fn compare(a: &str, b: &str) -> Ordering {
    let (na, pa) = key(a);
    let (nb, pb) = key(b);
    na.cmp(&nb).then_with(|| match (pa, pb) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) => pre_key(&x).cmp(&pre_key(&y)),
    })
}

pub fn newer(a: &str, b: &str) -> bool {
    compare(a, b) == Ordering::Greater
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order() {
        assert!(newer("0.2.10", "0.2.9"));
        assert!(newer("0.2.1.1", "0.2.1"));
        assert!(newer("0.3.0", "0.3.0-rc1"));
        assert!(newer("v0.2.1", "0.2.0"));
        assert!(!newer("0.2.1+abc", "0.2.1"));
        assert!(!newer("0.2.0", "0.2.1"));
        // F10: pre-release numbers count as numbers, and a fifth number counts
        assert!(newer("0.9.0-rc10", "0.9.0-rc9"));
        assert!(!newer("0.9.0-rc9", "0.9.0-rc10"));
        assert!(newer("0.9.0-rc2", "0.9.0-rc1"));
        assert!(newer("0.9.0.5.1", "0.9.0.5"));
        assert!(newer("1.0.0.0.9", "1.0.0"));
        assert!(!newer("1.0.0", "1.0.0.0.9"));
        assert!(!newer("1.0.0.0.0", "1.0.0"));
        assert!(newer("0.9.0", "0.9.0-rc10"));
    }
}
