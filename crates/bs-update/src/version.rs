//! Version order: `0.2.10` > `0.2.9`, a fourth number counts (`0.2.1.1` > `0.2.1`, the update tests' builds), `0.3.0-rc1` sorts
//! below `0.3.0`, a `+commit` tail is ignored.
use std::cmp::Ordering;

fn key(v: &str) -> ([u64; 4], Option<String>) {
    let core = v.trim().trim_start_matches(['v', 'V']).split('+').next().unwrap_or("");
    let (main, pre) = match core.split_once('-') {
        Some((m, p)) => (m, Some(p.to_string())),
        None => (core, None),
    };
    let mut n = [0u64; 4];
    for (i, part) in main.split('.').take(4).enumerate() {
        n[i] = part.parse().unwrap_or(0);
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
        (Some(x), Some(y)) => x.cmp(&y),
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
    }
}
