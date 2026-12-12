//! The symbol a library part is drawn with (tracker P13): the LTspice `.asy` of a vendor model, read at run time from
//! the files on this computer (never bundled, so the vendor's art is not redistributed), as a BetterSPICE symbol whose
//! pins sit exactly where LTspice has them. The pin number of the symbol is the SPICE order, so symbol pin `k + 1`
//! belongs to node `k` of the `.subckt` line and the part's pin order never changes.
//!
//! A part with no `.asy` gets `None` here; the app then draws the generated box (pins from the model, ui/src/panels/library/pinroles.ts).

use crate::pile::ImportError;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::ltspice::{asy_symbol, decode, ltspice_sym_dirs, parse_asy};

/// A found symbol: the symbol document (docs/SYMBOL_FORMAT.md) and `symPins`, the symbol pin number of each device pin.
#[derive(Clone, Debug)]
pub struct ModelSymbol {
    pub symbol: Value,
    pub sym_pins: Vec<String>,
    /// the `.asy` it was read from
    pub source: PathBuf,
}

/// Names a model's symbol may carry: the definition name, that name without a trailing `-1` / `_2` variant number
/// (`LT5400-1` is drawn by `LT5400.asy`), and the model file's own name.
fn stems(mpn: &str, model_file: Option<&Path>) -> Vec<String> {
    let mut v: Vec<String> = vec![mpn.to_string()];
    let b = mpn.trim_end_matches(|c: char| c.is_ascii_digit());
    if b.len() < mpn.len() && (b.ends_with('-') || b.ends_with('_')) && b.len() > 1 {
        v.push(b[..b.len() - 1].to_string());
    }
    if let Some(s) = model_file.and_then(|f| f.file_stem()).and_then(|s| s.to_str()) {
        v.push(s.to_string());
    }
    v.dedup();
    v
}

fn find_in(dir: &Path, stem: &str, depth: usize, out: &mut Option<PathBuf>) {
    if out.is_some() {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut subs = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            subs.push(p);
        } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("asy")) && p.file_stem().and_then(|s| s.to_str()).is_some_and(|s| s.eq_ignore_ascii_case(stem)) {
            *out = Some(p);
            return;
        }
    }
    if depth < 6 {
        for s in subs {
            find_in(&s, stem, depth + 1, out);
        }
    }
}

/// The `.asy` of a model: next to its file (also in a `sym` folder beside it), then in the LTspice symbol folders `sym_dirs`.
pub fn find_model_asy(mpn: &str, model_file: Option<&Path>, sym_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for stem in stems(mpn, model_file) {
        let mut near: Vec<PathBuf> = Vec::new();
        if let Some(d) = model_file.and_then(|f| f.parent()) {
            near.push(d.to_path_buf());
            if let Some(pd) = d.parent() {
                near.push(pd.join("sym"));
            }
        }
        for d in near.iter().filter(|d| d.is_dir()).chain(sym_dirs.iter()) {
            let mut hit = None;
            find_in(d, &stem, 0, &mut hit);
            if let Some(h) = hit {
                if !found.contains(&h) {
                    found.push(h);
                }
            }
        }
    }
    found
}

/// The symbol of a model whose `.subckt` line has `pins`, from the first `.asy` whose pins are the model's pins in SPICE
/// order (one symbol pin per node, no number missing or doubled). `None`: no `.asy`, or it does not fit this model.
pub fn model_symbol_in(mpn: &str, model_file: Option<&Path>, sym_dirs: &[PathBuf], pins: &[String]) -> Option<ModelSymbol> {
    if pins.is_empty() {
        return None;
    }
    for path in find_model_asy(mpn, model_file, sym_dirs) {
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let asy = parse_asy(&decode(&bytes));
        if asy.pins.len() != pins.len() {
            continue;
        }
        let mut order: Vec<usize> = asy.pins.iter().enumerate().map(|(k, p)| p.3.trim().parse::<usize>().unwrap_or(k + 1)).collect();
        order.sort_unstable();
        if order != (1..=pins.len()).collect::<Vec<_>>() {
            continue;
        }
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or(mpn);
        let id: String = format!("ltspice-{stem}").to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '-' }).collect();
        let Some(mut sym) = asy_symbol(&asy, &id, stem) else { continue };
        // the package numbers stay on the leads (LTspice hides them; a library part shows which pin is which)
        if let Some(o) = sym.as_object_mut() {
            o.remove("pinNumbers");
            o.insert("description".into(), Value::String(format!("LTspice symbol {stem}.asy, read from this computer")));
        }
        return Some(ModelSymbol { symbol: sym, sym_pins: (1..=pins.len()).map(|k| k.to_string()).collect(), source: path });
    }
    None
}

/// [`model_symbol_in`] with the LTspice folders of this computer (`BSPICE_LTSPICE_LIB`, the installed LTspice).
pub fn model_symbol(mpn: &str, model_file: Option<&Path>, pins: &[String]) -> Option<ModelSymbol> {
    model_symbol_in(mpn, model_file, &ltspice_sym_dirs(), pins)
}

/// The `.asy` of a maker's model read in memory : the symbol document, `symPins` (the symbol pin
/// number of each model pin, in node order), the file name it came from, and what to tell the user. `model_pins` is
/// the model's pin list in node order (the engine's pin order for a plain `.model` card). `id_hint` is the symbol id
/// (`ltspice-<stem>`), `name` the `.asy`'s plain file name.
#[derive(Clone, Debug)]
pub struct ImportedSymbol {
    pub symbol: Value,
    /// Symbol pin number of each model pin, in node order.
    pub sym_pins: Vec<String>,
    /// The `.asy` the symbol was read from (a plain file name).
    pub source: String,
    /// Plain sentences for the import's diagnostics (the on-edge pins of a drawing whose leads are in the art).
    pub warnings: Vec<String>,
}

/// Read a maker's `.asy` in memory and convert it to a BetterSPICE symbol (docs/SYMBOL_FORMAT.md). `Err` is the reason
/// it cannot be used, one plain sentence. [`model_symbol_in`] is the disk lookup for catalog models; this is the byte
/// form the import needs (a zip member never sits on the disk).
pub fn symbol_from_asy(bytes: &[u8], model_pins: &[String], id_hint: &str, name: &str) -> Result<ImportedSymbol, ImportError> {
    let text = decode(bytes);
    let asy = parse_asy(&text);
    if asy.pins.is_empty() {
        return Err("it has no PIN lines".into());
    }
    if asy.pins.len() != model_pins.len() {
        return Err(format!("it has {} pins and the model has {}", asy.pins.len(), model_pins.len()).into());
    }
    let mut order: Vec<usize> = asy.pins.iter().enumerate().map(|(k, p)| p.3.trim().parse::<usize>().unwrap_or(k + 1)).collect();
    order.sort_unstable();
    if order != (1..=model_pins.len()).collect::<Vec<_>>() {
        return Err("its SpiceOrder numbers are not 1, 2, ... once each, so the symbol pins do not name the model nodes".into());
    }
    let stem = Path::new(name).file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let Some(mut symbol) = asy_symbol(&asy, id_hint, stem) else {
        return Err("a pin is off the 16-unit grid, or the pins cannot all sit outside one body box".into());
    };
    let mut warnings = Vec::new();
    // the Diotec corner pins sit exactly on the edge of the art: the symbol is right, the LTspice drawing holds the
    // lead. Count them for one warning instead of failing.
    let body = symbol.get("body").and_then(|b| b.as_array()).cloned().unwrap_or_default();
    let num = |v: &Value| v.as_f64().unwrap_or(0.0);
    let (x0, y0, x1, y1) = (num(&body.first().cloned().unwrap_or_default()), num(&body.get(1).cloned().unwrap_or_default()), num(&body.get(2).cloned().unwrap_or_default()), num(&body.get(3).cloned().unwrap_or_default()));
    let mut on_edge = 0usize;
    for p in symbol.get("pins").and_then(|p| p.as_array()).into_iter().flatten() {
        let at = p.get("at").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        let (x, y) = (num(&at.first().cloned().unwrap_or_default()), num(&at.get(1).cloned().unwrap_or_default()));
        let vertical = (x == x0 || x == x1) && y >= y0 && y <= y1;
        let horizontal = (y == y0 || y == y1) && x >= x0 && x <= x1;
        if vertical || horizontal {
            on_edge += 1;
        }
    }
    if on_edge > 0 {
        warnings.push(format!("{on_edge} pins sit on the body box edge. The LTspice drawing has the leads there."));
    }
    if let Some(o) = symbol.as_object_mut() {
        // the package numbers stay on the leads (LTspice hides them; a library part shows which pin is which)
        o.remove("pinNumbers");
        o.insert("description".into(), Value::String(format!("LTspice symbol {stem}.asy, from the maker's file")));
        o.insert("name".into(), Value::String(stem.to_string()));
    }
    Ok(ImportedSymbol { symbol, sym_pins: (1..=model_pins.len()).map(|k| k.to_string()).collect(), source: name.to_string(), warnings })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shape of a maker's `.asy`: a body box drawn with lines, pins on its corners, `SpiceOrder` 1..3.
    const ASY: &str = "Version 4\nSymbolType BLOCK\nLINE Normal -32 -48 32 -48\nLINE Normal 0 -48 0 48\nLINE Normal -32 48 32 48\nLINE Normal 32 -48 32 48\nSYMATTR Value QDEMO\nSYMATTR Prefix X\nPIN 32 -48 LEFT 8\nPINATTR PinName C\nPINATTR SpiceOrder 1\nPIN -32 0 RIGHT 8\nPINATTR PinName B\nPINATTR SpiceOrder 2\nPIN 32 48 LEFT 8\nPINATTR PinName E\nPINATTR SpiceOrder 3\n";

    fn pins(n: usize) -> Vec<String> {
        (1..=n).map(|k| k.to_string()).collect()
    }

    #[test]
    fn corner_pins_on_the_body_box_convert() {
        let s = symbol_from_asy(ASY.as_bytes(), &pins(3), "ltspice-qdemo", "QDEMO.asy").expect("the symbol");
        assert_eq!(s.symbol["id"], "ltspice-qdemo");
        assert_eq!(s.symbol["body"], serde_json::json!([-2.0, -3.0, 2.0, 3.0]));
        let p = s.symbol["pins"].as_array().unwrap();
        assert_eq!(p.len(), 3);
        assert_eq!(p[0]["at"], serde_json::json!([2, -3]));
        assert_eq!(p[0]["side"], "r");
        assert_eq!(p[1]["at"], serde_json::json!([-2, 0]));
        assert_eq!(p[1]["side"], "l");
        assert_eq!(p[2]["at"], serde_json::json!([2, 3]));
        assert_eq!(p[2]["side"], "r");
        assert_eq!(s.sym_pins, vec!["1", "2", "3"]);
        assert!(s.symbol.get("pinNumbers").is_none(), "the package numbers stay visible");
        assert_eq!(s.warnings.len(), 1);
        assert!(s.warnings[0].starts_with("3 pins sit on the body box edge"), "{:?}", s.warnings);
    }

    #[test]
    fn pin_off_grid_falls_back() {
        let a = ASY.replace("PIN -32 0 RIGHT 8", "PIN -24 0 RIGHT 8").replace("PINATTR PinName B", "PINATTR PinName B");
        let e = symbol_from_asy(a.as_bytes(), &pins(3), "ltspice-qdemo", "QDEMO.asy").unwrap_err();
        assert!(e.contains("16-unit grid"), "{e}");
    }

    #[test]
    fn pin_count_mismatch_is_not_used() {
        let e = symbol_from_asy(ASY.as_bytes(), &pins(4), "ltspice-qdemo", "QDEMO.asy").unwrap_err();
        assert!(e.contains("3 pins") && e.contains("4"), "{e}");
    }

    #[test]
    fn spice_order_must_be_1_to_n() {
        let dup = ASY.replace("PINATTR SpiceOrder 2", "PINATTR SpiceOrder 1");
        let e = symbol_from_asy(dup.as_bytes(), &pins(3), "ltspice-qdemo", "QDEMO.asy").unwrap_err();
        assert!(e.contains("SpiceOrder"), "{e}");
    }

    #[test]
    fn asy_is_renumbered_to_node_order() {
        // the pins written in the file in E C B order: their SpiceOrder still names the node, so symPins stay 1..n
        let reordered = "Version 4\nSymbolType BLOCK\nLINE Normal -32 -48 32 -48\nLINE Normal 0 -48 0 48\nLINE Normal -32 48 32 48\nLINE Normal 32 -48 32 48\nPIN 32 48 LEFT 8\nPINATTR PinName E\nPINATTR SpiceOrder 3\nPIN 32 -48 LEFT 8\nPINATTR PinName C\nPINATTR SpiceOrder 1\nPIN -32 0 RIGHT 8\nPINATTR PinName B\nPINATTR SpiceOrder 2\n";
        let s = symbol_from_asy(reordered.as_bytes(), &pins(3), "ltspice-qdemo", "QDEMO.asy").expect("the symbol");
        assert_eq!(s.sym_pins, vec!["1", "2", "3"]);
        let num = |i: usize| s.symbol["pins"][i]["number"].as_str().unwrap_or("").to_string();
        assert_eq!(num(0), "3");
        assert_eq!(num(1), "1");
        assert_eq!(num(2), "2");
    }
}
