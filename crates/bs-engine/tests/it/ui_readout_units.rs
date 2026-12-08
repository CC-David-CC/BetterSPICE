//! Item 3.7: the units of a part's readouts (`@ID[key]`) are the engine's own (`crates/bs-engine/src/readouts.rs`).
//!
//! A quantity probe ("kind": "q") is labelled with the unit of the engine signal it plots, so the Inspector's table and the
//! engine's `readouts::unit` must give the same unit for every key: a mismatch mislabels every measurement the user reads.
//! The old test parsed `readouts.rs` as text (match arms through a regex); this one calls the real `readouts::unit` for
//! every `type/key` the UI names and for every readout a real live part reports.
//!
//! The UI table (`ui/src/panels/inspector/ext-readouts.ts`: GENERIC, BY_TYPE, PHYSICAL) is the **input data** here, as it
//! was for the old test's engine side: the test reads it to know which type/key pairs the Inspector offers, then asks the
//! engine for each unit. The UI table has no engine code to run, and the shared table is product code that this test-only
//! item may not move; the two sides can only be compared by reading the table. What changed is the side under test: the
//! engine unit is now called, never grepped.
use std::collections::BTreeMap;
use std::path::PathBuf;

use bs_engine::readouts;

const UI: &str = "../../ui/src/panels/inspector/ext-readouts.ts";

fn ui_text() -> String {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(UI);
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))
}

/// The text between `marker` and the first `\n};` after it (a `const X = { ... };` block).
fn block<'a>(text: &'a str, marker: &str) -> &'a str {
    let start = text.find(marker).unwrap_or_else(|| panic!("{marker:?} not in {UI}")) + marker.len();
    let rest = &text[start..];
    let end = rest.find("\n};").unwrap_or_else(|| panic!("no end of the {marker:?} block"));
    &rest[..end]
}

/// One `key: { label: ..., unit: '...' }` entry.
struct Entry {
    key: String,
    unit: String,
}

/// Scan a table block for its entries. `with_types` parses BY_TYPE (`type: { key: {...}, ... }`), else GENERIC
/// (`key: {...}, ...`). Key entries are the objects directly inside the table, never the `{ label: ... }` bodies.
/// Spaces and line breaks do not matter (`\n`/`\r\n`/one line), so a reformat of the table does not change what is read.
fn entries(block: &str, with_types: bool) -> Vec<(Option<String>, Entry)> {
    let b = block.as_bytes();
    let mut out = Vec::new();
    // the block text starts after the table's own `{`
    let mut depth = 1i32;
    let mut cur_type: Option<String> = None;
    let mut i = 0usize;
    let ws = |j: &mut usize| {
        while *j < b.len() && (b[*j] as char).is_ascii_whitespace() {
            *j += 1;
        }
    };
    while i < b.len() {
        match b[i] {
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                depth -= 1;
                if depth <= 1 {
                    cur_type = None;
                }
                i += 1;
            }
            c if c.is_ascii_alphabetic() || c == b'_' => {
                let start = i;
                while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                    i += 1;
                }
                let word = &block[start..i];
                // `word: {` opens an object (a type in BY_TYPE, or a key entry)
                let mut j = i;
                ws(&mut j);
                let mut open = 0usize;
                let mut is_obj = false;
                if j < b.len() && b[j] == b':' {
                    j += 1;
                    ws(&mut j);
                    if j < b.len() && b[j] == b'{' {
                        is_obj = true;
                        open = j;
                    }
                }
                if !is_obj {
                    continue;
                }
                let at_type = with_types && depth == 1;
                let at_key = depth == 1 || (with_types && depth == 2);
                if !at_key || at_type {
                    if at_type {
                        cur_type = Some(word.to_string());
                    }
                    continue;
                }
                // the key entry: take its body up to the matching `}` (the bodies hold no nested braces)
                let mut close = open + 1;
                let mut d = 1i32;
                while close < b.len() && d > 0 {
                    match b[close] {
                        b'{' => d += 1,
                        b'}' => d -= 1,
                        _ => {}
                    }
                    if d > 0 {
                        close += 1;
                    }
                }
                assert!(d == 0, "unterminated entry for {word} in {UI}");
                let body = &block[open + 1..close];
                let unit = match body.find("unit:") {
                    Some(u) => {
                        let after = &body[u + 5..];
                        let q1 = after.find('\'').unwrap_or_else(|| panic!("unit without a quote for {word}"));
                        let q2 = after[q1 + 1..].find('\'').unwrap_or_else(|| panic!("unterminated unit for {word}"));
                        after[q1 + 1..q1 + 1 + q2].to_string()
                    }
                    None => String::new(),
                };
                out.push((cur_type.clone(), Entry { key: word.to_string(), unit }));
                i = close + 1;
            }
            _ => i += 1,
        }
    }
    out
}

/// The PHYSICAL table: type -> the readout keys a probe can offer before the live view has run. Several types share a
/// line, so the block is scanned, not split by lines.
fn physical(text: &str) -> Vec<(String, Vec<String>)> {
    let block = block(text, "export const PHYSICAL: Record<string, string[]> = {");
    let b = block.as_bytes();
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < b.len() {
        if !(b[i].is_ascii_alphabetic() || b[i] == b'_') {
            i += 1;
            continue;
        }
        let start = i;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
            i += 1;
        }
        let ty = &block[start..i];
        let mut j = i;
        while j < b.len() && (b[j] as char).is_ascii_whitespace() {
            j += 1;
        }
        if j >= b.len() || b[j] != b':' {
            continue;
        }
        j += 1;
        while j < b.len() && (b[j] as char).is_ascii_whitespace() {
            j += 1;
        }
        if j >= b.len() || b[j] != b'[' {
            continue;
        }
        let close = block[j..].find(']').map(|x| j + x).unwrap_or_else(|| panic!("no end of the {ty} key list"));
        let mut keys = Vec::new();
        let mut rest = &block[j + 1..close];
        while let Some(q1) = rest.find('\'') {
            let after = &rest[q1 + 1..];
            let Some(q2) = after.find('\'') else { break };
            keys.push(after[..q2].to_string());
            rest = &after[q2 + 1..];
        }
        if !keys.is_empty() {
            out.push((ty.to_string(), keys));
        }
        i = close + 1;
    }
    out
}

/// The UI's unit for a readout, as `readoutUnit` gives it: the type's own entry, else the generic one, else the
/// `..._duty` / `..._period` / `reg_xx` shapes (which have no unit or seconds), else "" for an unknown key.
fn ui_unit(by_type: &BTreeMap<String, BTreeMap<String, String>>, generic: &BTreeMap<String, String>, ty: &str, key: &str) -> String {
    if let Some(u) = by_type.get(ty).and_then(|m| m.get(key)) {
        return u.clone();
    }
    if let Some(u) = generic.get(key) {
        return u.clone();
    }
    if key.starts_with("reg_") && key.len() == 6 && key[4..].chars().all(|c| c.is_ascii_hexdigit()) {
        return String::new();
    }
    if let Some((_, tail)) = key.rsplit_once('_') {
        if tail == "duty" {
            return String::new();
        }
        if tail == "period" {
            return "s".to_string();
        }
    }
    String::new()
}

fn tables() -> (BTreeMap<String, String>, BTreeMap<String, BTreeMap<String, String>>) {
    let text = ui_text();
    let mut generic = BTreeMap::new();
    for (t, e) in entries(block(&text, "const GENERIC: Record<string, R> = {"), false) {
        assert!(t.is_none());
        generic.insert(e.key, e.unit);
    }
    let mut by_type: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    for (t, e) in entries(block(&text, "const BY_TYPE: Record<string, Record<string, R>> = {"), true) {
        let t = t.expect("a BY_TYPE entry outside a type");
        by_type.entry(t).or_default().insert(e.key, e.unit);
    }
    (generic, by_type)
}

#[test]
fn every_unit_in_the_ui_table_is_the_engines_unit() {
    let (generic, by_type) = tables();
    assert!(generic.len() > 60, "the GENERIC table parsed to {} entries", generic.len());
    assert!(by_type.len() > 15, "the BY_TYPE table parsed to {} types", by_type.len());
    let mut bad = Vec::new();
    for (key, want) in &generic {
        // a type with no override of its own: the engine's key table is what the generic entry mirrors
        let got = readouts::unit("xtest", key);
        if got != want {
            bad.push(format!("*/{key}: UI {want:?}, engine {got:?}"));
        }
    }
    for (ty, keys) in &by_type {
        for (key, want) in keys {
            let got = readouts::unit(ty, key);
            if got != want {
                bad.push(format!("{ty}/{key}: UI {want:?}, engine {got:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "the Inspector's units and the engine's differ:\n{}", bad.join("\n"));
}

#[test]
fn every_physical_quantity_of_the_type_menu_is_the_engines_unit() {
    let text = ui_text();
    let (generic, by_type) = tables();
    let cases = physical(&text);
    assert!(cases.len() > 15, "PHYSICAL parsed to {} types", cases.len());
    let mut bad = Vec::new();
    for (ty, keys) in &cases {
        for key in keys {
            let want = ui_unit(&by_type, &generic, ty, key);
            let got = readouts::unit(ty, key);
            if got != want {
                bad.push(format!("{ty}/{key}: UI {want:?}, engine {got:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "the physical quantities the type menu offers do not carry the engine's unit:\n{}", bad.join("\n"));
}

#[test]
fn every_readout_a_live_part_reports_is_named_in_the_ui_with_the_engines_unit() {
    use crate::common::net;
    let (generic, by_type) = tables();
    let mut types: Vec<String> = physical(&ui_text()).into_iter().map(|(t, _)| t).collect();
    for t in by_type.keys() {
        if !types.contains(t) {
            types.push(t.clone());
        }
    }
    types.sort();
    let mut built = Vec::new();
    let mut bad = Vec::new();
    for ty in &types {
        // the pins the engine gives the type; an empty (dynamic) or unknown list has no plain part to build here
        let Some(names) = bs_engine::params::pin_names(ty, None) else { continue };
        if names.is_empty() {
            continue;
        }
        let mut labels: Vec<&str> = Vec::with_capacity(names.len());
        labels.push("0"); // ground on the first pin
        for _ in 1..names.len() {
            labels.push("n");
        }
        let c = net(&[("X1", ty.as_str(), &labels, "{}")]);
        let Some(names) = bs_engine::engine::Engine::readout_names_of(&c) else {
            bad.push(format!("{ty}: the engine cannot build a plain part of this type"));
            continue;
        };
        let ro = readouts::from_names(&c, &names);
        built.push(ty.clone());
        for (_, _, sig, unit) in ro {
            let (id, key) = readouts::parse(&sig).unwrap_or_else(|| panic!("{ty}: bad signal {sig}"));
            if id != "X1" {
                continue; // the ground part the circuit helper adds
            }
            let want = ui_unit(&by_type, &generic, ty, key);
            if unit != want {
                bad.push(format!("{ty}/{key}: the live part reports unit {unit:?}, the UI names {want:?}"));
            }
        }
    }
    assert!(built.len() > 20, "only {} live part types were built: {built:?}", built.len());
    assert!(bad.is_empty(), "live readouts and the Inspector's table disagree:\n{}", bad.join("\n"));
}
