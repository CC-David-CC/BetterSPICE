//! A plain part number finds the vendor models of the catalog.
//!
//! The catalog lists models under the names their vendors gave them: `DI_1N5819HW`, `M_1N5819`, `AMS1117-3.3`,
//! `LM1117_N_3P3_TRANS`, `TPS54331_TRANS`, `Q2N3906X`, `2N3904-springer`. A user or an agent asks for `1N5819`,
//! `LM1117`, `2N3904`. [`find_part`] is the one function every by-name lookup falls back to when there is no exact
//! match (`bspice models info|show|smoke`, the MCP `model_info` tool); the library search of the app applies the same
//! rules (`ui/src/panels/library/partname.ts`, both checked against `tests/fixtures/part-names.json`).
//!
//! Rules (all on lower-case names):
//! 1. [`part_core`] strips a vendor prefix (`di_`, `d_`, `m_`, `x_`, `u_`, or `q` before a digit, with the `x` that
//!    SPICE decks append after it) and any run of vendor suffixes (`_trans`, `_c`, `_ca`, `_cordell`, `-springer`,
//!    `_npn`, `_pnp`, `_model`, `_spice`, `_subckt`).
//! 2. Level 1: the core of the entry equals the core of the query (`M_1N5819`, `TPS54331_TRANS`, `2N3904_C`).
//! 3. Level 2: the core of the entry is the query plus a variant tail (`DI_1N5819HW`: package letters; `AMS1117-3.3`,
//!    `LM1117_N_3P3_TRANS`: output voltage). Letters glued to the query are at most two; after a `_` or `-` every
//!    token must be a known word (`n`, `adj`, ...), a voltage (`3.3`, `3p3`, `5v`), or at most two letters. A glued
//!    digit means another part (`1N58190`), a long word another family (`2n3904_avalanche`).
//! 4. Models that validated (`works`, `converted`) beat the rest. When what is left differs only by output voltage the
//!    answer is a list to choose from, never a guess; otherwise the best entry (maker known, shortest name) is picked
//!    and the others are named.

use crate::catalog::{Catalog, Entry};
use serde_json::{json, Value};

const PREFIXES: [&str; 5] = ["di_", "d_", "m_", "x_", "u_"];
const SUFFIXES: [&str; 10] = ["_trans", "-trans", "_ca", "_c", "_cordell", "-springer", "_npn", "_pnp", "_model", "_spice"];
const WORDS: [&str; 14] = ["n", "p", "adj", "fixed", "trans", "c", "ca", "cordell", "springer", "x", "t", "hw", "ts", "ev"];

/// The part a vendor name stands for, lower case: vendor prefixes and suffixes removed (rule 1).
pub fn part_core(s: &str) -> String {
    let mut t = s.trim().to_ascii_lowercase();
    if let Some(p) = PREFIXES.iter().find(|p| t.starts_with(**p) && t.len() > p.len() + 2) {
        t = t[p.len()..].to_string();
    } else if t.len() > 4 && t.starts_with('q') && t.as_bytes()[1].is_ascii_digit() {
        t = t[1..].to_string();
        if t.ends_with('x') && t.len() > 4 {
            t.pop();
        }
    }
    loop {
        let before = t.len();
        for s in SUFFIXES {
            if t.len() > s.len() + 3 && t.ends_with(s) {
                t.truncate(t.len() - s.len());
            }
        }
        if t.len() == before {
            break;
        }
    }
    t.trim_matches(|c| c == '_' || c == '-').to_string()
}

fn is_voltage(tok: &str) -> bool {
    if tok == "adj" {
        return true;
    }
    let b = tok.strip_suffix('v').unwrap_or(tok);
    let digits = |x: &str| !x.is_empty() && x.bytes().all(|c| c.is_ascii_digit());
    match b.split_once(|c| c == '.' || c == 'p') {
        Some((a, c)) => digits(a) && digits(c),
        None => digits(b),
    }
}

/// How `core` extends the query core `q`: `None` when it is another part, `Some(true)` when the tail names an output
/// voltage (or `adj`), `Some(false)` for package / vendor letters.
fn tail_of(core: &str, q: &str) -> Option<bool> {
    let rest = core.strip_prefix(q)?;
    if rest.is_empty() {
        return None;
    }
    let first_sep = rest.find(|c| c == '_' || c == '-');
    let (glued, tokens) = match first_sep {
        Some(0) => ("", rest),
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    if !glued.is_empty() && !(glued.len() <= 2 && glued.bytes().all(|c| c.is_ascii_alphabetic())) {
        return None;
    }
    let mut volt = false;
    for tok in tokens.split(|c| c == '_' || c == '-').filter(|t| !t.is_empty()) {
        if is_voltage(tok) {
            volt = true;
        } else if !(WORDS.contains(&tok) || (tok.len() <= 2 && tok.bytes().all(|c| c.is_ascii_alphabetic()))) {
            return None;
        }
    }
    Some(volt)
}

/// What a by-name lookup found when the query is not an exact name.
#[derive(Debug, Clone)]
pub struct PartHits {
    /// 0 exact (id, definition name or audited part number), 1 vendor-wrapped name, 2 variant of the part.
    pub level: u8,
    /// The entries to use: the one picked, or every candidate when `choose`.
    pub hits: Vec<Entry>,
    /// Several models differ only by output voltage: the user picks.
    pub choose: bool,
    /// Matches that were not picked (empty when `choose`).
    pub others: Vec<Entry>,
    /// One sentence: what matched, which was picked and why.
    pub note: String,
}

impl PartHits {
    /// The sentence plus the list, for an agent or a command line.
    pub fn json(&self) -> Value {
        let row = |e: &Entry| json!({ "id": e.id, "mpn": e.mpn, "kind": e.kind, "manufacturer": e.manufacturer });
        json!({ "level": self.level, "needsChoice": self.choose, "message": self.note,
            "candidates": self.hits.iter().map(row).collect::<Vec<_>>(), "alsoMatched": self.others.iter().map(row).collect::<Vec<_>>() })
    }
}

/// Entries named like `q`, searched in the kinds `want` accepts. An exact name (level 0) wins over a vendor-wrapped
/// one, that over a variant; see the module doc for the picking rules. `None` when nothing matches.
pub fn find_part(cat: &Catalog, q: &str, want: &dyn Fn(&str) -> bool) -> Option<PartHits> {
    let q = q.trim();
    let qc = part_core(q);
    if qc.len() < 4 {
        return None;
    }
    // (level, valid, voltage tail, entry)
    let mut all: Vec<(u8, bool, bool, Entry)> = vec![];
    for k in cat.kinds() {
        if !want(&k) {
            continue;
        }
        let Ok(es) = cat.entries(&k) else { continue };
        let st = crate::pool::load_status(&cat.dir.join("model-status"), &k);
        for e in es {
            let (level, volt) = if e.id == q || e.named(q) {
                (0, false)
            } else {
                let c = part_core(&e.mpn);
                let pc = e.part.as_deref().map(part_core);
                if c == qc || pc.as_deref() == Some(qc.as_str()) {
                    (1, false)
                } else if let Some(v) = tail_of(&c, &qc) {
                    (2, v)
                } else {
                    continue;
                }
            };
            let s = st.get(&e.id).and_then(|v| v.get("s")).and_then(|s| s.as_str()).unwrap_or("?");
            all.push((level, matches!(s, "works" | "converted"), volt, e));
        }
    }
    if all.is_empty() {
        return None;
    }
    if all.iter().any(|a| a.1) {
        all.retain(|a| a.1);
    }
    let level = all.iter().map(|a| a.0).min()?;
    let mut lower: Vec<(u8, bool, bool, Entry)> = all.iter().filter(|a| a.0 != level).cloned().collect();
    all.retain(|a| a.0 == level);
    all.sort_by(|a, b| (a.3.manufacturer.is_none(), a.3.mpn.len(), &a.3.mpn).cmp(&(b.3.manufacturer.is_none(), b.3.mpn.len(), &b.3.mpn)));
    let names = |v: &[(u8, bool, bool, Entry)]| v.iter().map(|a| a.3.mpn.clone()).collect::<Vec<_>>().join(", ");
    if level == 0 {
        let hits: Vec<Entry> = all.into_iter().map(|a| a.3).collect();
        return Some(PartHits { level, hits, choose: false, others: vec![], note: String::new() });
    }
    let how = if level == 1 { "under its vendor name" } else { "as variants of it" };
    if all.len() > 1 && all.iter().filter(|a| a.2).count() >= 2 {
        let note = format!("`{q}` is in the catalog {how}, one model per output voltage: {}. Pick one by its exact name or id.", names(&all));
        return Some(PartHits { level, hits: all.into_iter().map(|a| a.3).collect(), choose: true, others: vec![], note });
    }
    let picked = all.remove(0);
    all.append(&mut lower);
    let why = if all.is_empty() { String::new() } else { format!(" It is the best of {} matches (validated first, then maker known, then shortest name). Also matched: {}.", all.len() + 1, names(&all)) };
    let note = format!("`{q}` is in the catalog {how}: using {} ({}, {}).{why}", picked.3.mpn, picked.3.kind, picked.3.id);
    Some(PartHits { level, hits: vec![picked.3], choose: false, others: all.into_iter().map(|a| a.3).collect(), note })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// tests/fixtures/part-names.json: `{ "core": [[name, core]], "variant": [[query, name, "yes"|"voltage"|"no"]] }`, shared with the UI test.
    fn fixture() -> Value {
        serde_json::from_str(include_str!("../../../tests/fixtures/part-names.json")).unwrap()
    }

    #[test]
    fn core_strips_what_the_catalog_really_adds() {
        for r in fixture()["core"].as_array().unwrap() {
            let (n, c) = (r[0].as_str().unwrap(), r[1].as_str().unwrap());
            assert_eq!(part_core(n), c, "{n}");
        }
    }

    #[test]
    fn variants_of_real_catalog_names() {
        for r in fixture()["variant"].as_array().unwrap() {
            let (q, n, want) = (r[0].as_str().unwrap(), r[1].as_str().unwrap(), r[2].as_str().unwrap());
            let (qc, c) = (part_core(q), part_core(n));
            let got = if c == qc { "yes" } else { match tail_of(&c, &qc) { Some(true) => "voltage", Some(false) => "yes", None => "no" } };
            assert_eq!(got, want, "{q} vs {n}");
        }
    }
}
