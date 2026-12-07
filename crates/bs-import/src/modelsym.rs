//! The symbol a library part is drawn with (tracker P13): the LTspice `.asy` of a vendor model, read at run time from
//! the files on this computer (never bundled, so the vendor's art is not redistributed), as a BetterSPICE symbol whose
//! pins sit exactly where LTspice has them. The pin number of the symbol is the SPICE order, so symbol pin `k + 1`
//! belongs to node `k` of the `.subckt` line and the part's pin order never changes.
//!
//! A part with no `.asy` gets `None` here; the app then draws the generated box (pins from the model, ui/src/panels/library/pinroles.ts).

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
