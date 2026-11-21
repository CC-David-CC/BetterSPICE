//! LTspice's standard symbols without LTspice: our own table (ltspice_std_table.rs, written by
//! tools/import/ltspice_std_table.py) of the pin positions, SPICE order, pin names, prefix and default values of the
//! symbols LTspice ships in its root folder, Misc and the generic op-amps (opamp, opamp2, UniversalOpAmp*), 104 in all.
//! It is the fallback when a schematic's symbol is not next to it and no LTspice library is installed (the web app,
//! a desktop without LTspice), so an ordinary .asc imports anywhere. No LTspice drawing is in it: a part drawn from the
//! table gets a plain box with the pins where LTspice has them. A symbol that is not in the table (a vendor part, a
//! custom symbol) is still reported as not found.

use crate::ltspice::Asy;

pub(crate) struct StdSym {
    pub name: &'static str,
    pub block: bool,
    pub attrs: &'static [(&'static str, &'static str)],
    /// x, y (LTspice units), pin name, SPICE order
    pub pins: &'static [(i64, i64, &'static str, &'static str)],
}

include!("ltspice_std_table.rs");

/// The standard symbol `name` (as a schematic names it: `res`, `Opamps\opamp2`, `misc/NE555`, any case), or None.
pub fn builtin(name: &str) -> Option<Asy> {
    let want = name.replace('\\', "/").to_ascii_lowercase();
    let base = want.rsplit('/').next().unwrap_or(&want).to_string();
    let hit = TABLE.iter().find(|s| s.name.to_ascii_lowercase() == want).or_else(|| {
        // a bare name (`opamp2`) or another folder spelling: by the file name, when only one symbol has it
        let by_base: Vec<&StdSym> = TABLE.iter().filter(|s| s.name.rsplit('/').next().unwrap_or(s.name).to_ascii_lowercase() == base).collect();
        if by_base.len() == 1 { Some(by_base[0]) } else { None }
    })?;
    let mut a = Asy { block: hit.block, ..Default::default() };
    for &(x, y, n, o) in hit.pins {
        a.pins.push((x, y, n.to_string(), o.to_string()));
    }
    for &(k, v) in hit.attrs {
        a.attrs.insert(k.to_string(), v.to_string());
    }
    Some(a)
}

/// Every standard symbol's name (tests).
pub fn names() -> Vec<&'static str> {
    TABLE.iter().map(|s| s.name).collect()
}
