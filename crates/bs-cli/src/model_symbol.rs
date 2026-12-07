//! `model_symbol`: the LTspice symbol of a library model (tracker P13), for the desktop app's library. The app asks with the
//! catalog id of the model it is about to place; the answer is the symbol and `symPins` (docs/SYMBOL_FORMAT.md), read from
//! the `.asy` on this computer (next to the model file, `BSPICE_LTSPICE_LIB`, the installed LTspice), or `None`.

use serde_json::{json, Value};

/// The symbol document and `symPins` for catalog entry `id`, or `None` when the entry has no `.asy` that fits its pins.
pub fn for_id(id: &str) -> Result<Option<Value>, String> {
    let dir = bs_models::catalog::Catalog::find_default().ok_or("The model catalog is not installed with this copy of BetterSPICE.")?;
    let cat = bs_models::catalog::Catalog::open(&dir)?;
    let Some((entry, _)) = cat.find_id(id) else { return Ok(None) };
    if !entry.is_subckt() {
        return Ok(None);
    }
    // a `*` word on the `.subckt` line is a comment, not a pin (ui/src/panels/library/pinclean.ts)
    let pins: Vec<String> = entry.pins.iter().take_while(|p| !p.starts_with('*')).cloned().collect();
    let file = cat.path_of(&entry);
    Ok(bs_import::modelsym::model_symbol(&entry.mpn, file.as_deref(), &pins).map(|s| json!({ "symbol": s.symbol, "symPins": s.sym_pins, "source": s.source.to_string_lossy() })))
}
