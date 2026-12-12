//! `model_symbol`: the symbol of a library model (trackers P13, P23), for the desktop app's library, the Assign-model dialog
//! and `bspice mcp` add_part (one code path: [`lookup`]). The app asks with the catalog id of the model it is about to place or
//! assign; the answer is the symbol and `symPins` (docs/SYMBOL_FORMAT.md), read from the `.asy` on this computer (next to the
//! model file, `BSPICE_LTSPICE_LIB`, the installed LTspice), else `res`: the internal resistors of a passive network (a
//! subcircuit of nothing but resistors and capacitors between its pins) for the generated box, or `None`.

use std::path::{Path, PathBuf};

use bs_models::catalog::{Catalog, Entry};
use serde_json::{json, Value};

/// What a library model draws: the symbol of its `.asy` (the `symbol` document, `symPins`, the file it was read from), or for the
/// generated box the resistors between its pins (`res`, `"1-8 2-7"`: 1-based pins of the `.subckt` line).
pub fn lookup(cat: &Catalog, id: &str, sym_dirs: &[PathBuf]) -> Option<Value> {
    let (entry, _) = cat.find_id(id)?;
    lookup_entry(cat, &entry, sym_dirs)
}

/// [`lookup`] for a catalog entry already found.
pub fn lookup_entry(cat: &Catalog, entry: &Entry, sym_dirs: &[PathBuf]) -> Option<Value> {
    if !entry.is_subckt() {
        return None;
    }
    // a `*` word on the `.subckt` line is a comment, not a pin (ui/src/panels/library/pinclean.ts)
    let pins: Vec<String> = entry.pins.iter().take_while(|p| !p.starts_with('*')).cloned().collect();
    let file = cat.path_of(&entry);
    let res = passive_res(entry, file.as_deref(), &pins);
    if let Some(s) = bs_import::modelsym::model_symbol_in(&entry.mpn, file.as_deref(), sym_dirs, &pins) {
        // `matched`: how many resistors the symbol draws for a passive network (the Assign model and library previews say it)
        return Some(json!({ "symbol": s.symbol, "symPins": s.sym_pins, "source": s.source.to_string_lossy(), "matched": res.len() }));
    }
    (!res.is_empty()).then(|| json!({ "res": res.iter().map(|(a, b)| format!("{}-{}", a + 1, b + 1)).collect::<Vec<_>>().join(" ") }))
}

/// The symbol document and `symPins` (or `res`) for catalog entry `id`, or `None` when the entry has nothing to draw but its box.
pub fn for_id(id: &str) -> Result<Option<Value>, String> {
    let dir = Catalog::find_default().ok_or("The model catalog is not installed with this copy of BetterSPICE.")?;
    let cat = Catalog::open(&dir)?;
    Ok(lookup(&cat, id, &bs_import::ltspice::ltspice_sym_dirs()))
}

/// Resistors between two pins of the subcircuit, when it is a passive network: every element line is a resistor or a capacitor
/// (the capacitors are the package, not drawn), every resistor joins two different pins, and there are at least two of them.
/// 0-based pin indexes, in file order. Empty for anything else (a model with internal nodes, sources, devices, an `.include`).
pub fn passive_res(entry: &Entry, file: Option<&Path>, pins: &[String]) -> Vec<(usize, usize)> {
    let Some(raw) = file.and_then(|f| std::fs::read(f).ok()) else { return Vec::new() };
    let (text, _) = bs_models::text::decode(&raw);
    let lines: Vec<&str> = text.lines().skip(entry.line.saturating_sub(1)).collect();
    parse_res(&lines, pins)
}

/// [`passive_res`] on the lines from the `.subckt` line on.
pub fn parse_res(lines: &[&str], pins: &[String]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    // logical lines: a `+` line continues the one before; comments (`*`, and what follows `;` or `$`) are dropped
    let mut logical: Vec<String> = Vec::new();
    for raw in lines {
        let l = raw.split([';', '$']).next().unwrap_or("").trim();
        if l.is_empty() || l.starts_with('*') {
            continue;
        }
        if let Some(rest) = l.strip_prefix('+') {
            if let Some(last) = logical.last_mut() {
                last.push(' ');
                last.push_str(rest.trim());
            }
            continue;
        }
        logical.push(l.to_string());
    }
    let mut started = false;
    for l in &logical {
        let low = l.to_ascii_lowercase();
        if low.starts_with(".subckt") {
            if started {
                return Vec::new();
            }
            started = true;
            continue;
        }
        if !started {
            return Vec::new();
        }
        if low.starts_with(".ends") {
            break;
        }
        if low.starts_with(".param") || low.starts_with(".model") {
            continue;
        }
        let toks: Vec<&str> = l.split_whitespace().collect();
        match low.chars().next() {
            Some('c') => {}
            Some('r') if toks.len() >= 3 => {
                let find = |n: &str| pins.iter().position(|p| p.eq_ignore_ascii_case(n));
                match (find(toks[1]), find(toks[2])) {
                    (Some(a), Some(b)) if a != b => out.push((a.min(b), a.max(b))),
                    _ => return Vec::new(),
                }
            }
            _ => return Vec::new(),
        }
    }
    if out.len() < 2 {
        return Vec::new();
    }
    out
}

/// What placing a library part gives a `subckt` part on top of its box (trackers P13, P23), from the model's [`lookup`] `found`: the
/// LTspice symbol (`symbol`, `symPins`, and the pin points `pins` of that symbol when the part has none yet, for `at` / `rot` /
/// `mirror`). (`p.res` of a passive network is set by the caller before the pinout, which it shapes.) Returns the symbol document to
/// put into the circuit's `symbols`.
pub fn attach(part: &mut Value, found: &Value) -> Option<Value> {
    if part.get("type").and_then(|v| v.as_str()) != Some("subckt") || part.get("symbol").is_some() {
        return None;
    }
    let (sym, sym_pins) = (found.get("symbol").filter(|v| v.is_object())?, found["symPins"].as_array()?);
    let sid = sym["id"].as_str()?;
    if part.get("pins").is_none() {
        // the symbol's pin points (grid units, rotation 0) in the part's pin order, turned and moved like the app does
        let local: Option<Vec<crate::symbols::Pt>> = sym_pins
            .iter()
            .map(|n| {
                let at = sym["pins"].as_array()?.iter().find(|p| p["number"] == *n)?["at"].as_array()?.clone();
                let (x, y) = (at.first()?.as_f64()?, at.get(1)?.as_f64()?);
                (x.fract() == 0.0 && y.fract() == 0.0).then_some([x as i64, y as i64])
            })
            .collect();
        let local = local?;
        let at = part.get("at").and_then(|v| v.as_array()).and_then(|a| Some([a.first()?.as_i64()?, a.get(1)?.as_i64()?])).unwrap_or([0, 0]);
        let (rot, mirror) = (part.get("rot").and_then(|v| v.as_i64()).unwrap_or(0), part.get("mirror").and_then(|v| v.as_bool()).unwrap_or(false));
        part["pins"] = json!(crate::symbols::place(&local, at, rot, mirror));
    }
    part["symbol"] = json!(sid);
    part["symPins"] = Value::Array(sym_pins.clone());
    Some(sym.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The LT5400-2 model of LTspice's library in shape: resistors from pin k to pin 9 - k, capacitors as the package.
    const NET: &str = ".subckt LT5400-2 1 2 3 4 5 6 7 8 9\nC1 1 9 2.75p\nC9 1 2 .7p\nR1 8 1 100K\nR2 7 2 100K\nR3 6 3 100K\nR4 5 4 100K\n.ends LT5400-2\n";

    fn pins(n: usize) -> Vec<String> {
        (1..=n).map(|k| k.to_string()).collect()
    }

    #[test]
    fn a_passive_network_gives_its_resistors_and_nothing_else_does() {
        let lines: Vec<&str> = NET.lines().collect();
        assert_eq!(parse_res(&lines, &pins(9)), vec![(0, 7), (1, 6), (2, 5), (3, 4)]);
        // an internal node, a source, a device, or one resistor: not a network the box can draw
        for bad in [".subckt X 1 2 3\nR1 1 n1 1k\nR2 n1 2 1k\n.ends\n", ".subckt X 1 2 3\nR1 1 2 1k\nV1 2 3 1\nR2 2 3 1k\n.ends\n", ".subckt X 1 2 3\nR1 1 2 1k\n.ends\n", ".subckt X 1 2 3\nR1 1 2 1k\nQ1 1 2 3 npn\nR2 2 3 1k\n.ends\n"] {
            let l: Vec<&str> = bad.lines().collect();
            assert!(parse_res(&l, &pins(3)).is_empty(), "{bad}");
        }
    }

    /// A catalog of two parts in a temp folder: LT5400-2 (its .asy is in the symbol folder) and RNET8 (no symbol anywhere).
    fn catalog(tag: &str) -> (Catalog, PathBuf) {
        let root = std::env::temp_dir().join(format!("bs-p23-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for d in ["lib", "catalog", "symdir"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
        }
        std::fs::write(root.join("lib/LT5400.lib"), format!("* test\n*\n{NET}")).unwrap();
        std::fs::write(root.join("lib/RNET.lib"), ".subckt RNET8 A B C D E F G H\nR1 A E 10k\nR2 B F 10k\nR3 C G 10k\nR4 D H 10k\n.ends\n").unwrap();
        std::fs::write(root.join("symdir/LT5400.asy"), include_str!("../../bs-import/tests/fixtures/ltspice-sym/LT5400.asy")).unwrap();
        let row = |id: &str, mpn: &str, pins: Vec<String>, file: &str, line: usize| json!({"id": id, "mpn": mpn, "kind": "other", "dialect": "ltspice", "encrypted": false, "pins": pins, "file": file, "line": line, "source": "t", "type": "subckt"});
        let shard = json!([row("t1", "LT5400-2", pins(9), "LT5400.lib", 4), row("t2", "RNET8", "ABCDEFGH".chars().map(|c| c.to_string()).collect(), "RNET.lib", 1)]);
        std::fs::write(root.join("catalog/models-other.json"), shard.to_string()).unwrap();
        let cats = json!({"sources": {"t": {"count": 2, "root": root.join("lib").to_string_lossy().replace('\\', "/")}}, "files": {"other": ["models-other.json"]}});
        std::fs::write(root.join("catalog/categories.json"), cats.to_string()).unwrap();
        (Catalog::open(&root.join("catalog")).unwrap(), root.join("symdir"))
    }

    /// P23: a part added headless with a library model that has an LTspice symbol takes it (symbol, symPins, the pin points of the
    /// symbol), and one that is a passive network without a symbol takes its resistors (`p.res`).
    #[test]
    fn add_part_attaches_the_ltspice_symbol_or_the_resistors() {
        let (cat, symdir) = catalog("attach");
        let mut part = json!({"type": "subckt", "at": [10, 10], "p": {"modelId": "t1"}});
        let sym = crate::placement::complete_part_in(&mut part, &cat, &[symdir.clone()]).expect("the symbol document");
        assert_eq!(part["symbol"], "ltspice-lt5400");
        assert_eq!(sym["id"], "ltspice-lt5400");
        assert_eq!(part["symPins"], json!(["1", "2", "3", "4", "5", "6", "7", "8", "9"]));
        // pin 1 upper left, pin 5 lower right, the pad (9) below the body, around `at`
        assert_eq!(part["pins"][0], json!([7, 7]));
        assert_eq!(part["pins"][4], json!([13, 13]));
        assert_eq!(part["pins"][8], json!([10, 15]));
        assert!(part["p"].get("res").is_none(), "a part with a real symbol needs no generated resistors");
        // the previews say how many resistors the symbol draws
        let found = lookup(&cat, "t1", &[symdir.clone()]).expect("the lookup");
        assert!(found["matched"].is_number(), "the resistor count is there (0 when the model is no passive network)");

        let mut net = json!({"type": "subckt", "at": [0, 0], "p": {"modelId": "t2"}});
        assert!(crate::placement::complete_part_in(&mut net, &cat, &[symdir]).is_none());
        assert!(net.get("symbol").is_none());
        assert_eq!(net["p"]["res"], "1-5 2-6 3-7 4-8");
        // the generated box lays the partners on one row: every resistor is level
        let pins = crate::symbols::layout("subckt", None, &net["p"]).unwrap();
        for (a, b) in [(0, 4), (1, 5), (2, 6), (3, 7)] {
            assert_eq!(pins[a][1], pins[b][1], "pin {} and {} share a row", a + 1, b + 1);
        }
    }
}
