//! Placement rules for a catalog model added headless (`bspice mcp` add_part), the same ones the app applies when a
//! model is placed from its library (ui/src/panels/library/fits.ts, pinroles.ts, and bridge.ts `add_part`).
//!
//! The pin-role tables are data, `ui/src/panels/library/placement.json`, read by the TypeScript and embedded here, with
//! golden cases both sides test (`ui/tests/placement.test.mjs`, `placement_matches_the_golden_cases` below). What is
//! shared: role pin maps and the generic IC box pinout. Applied here: the fitted values and pin map of the model's
//! `model-params` record, the symbol variant of the fit, a subcircuit's own pins and title, the role pin map when there
//! is no fit. Not applied (the app does it from `model-equiv` and `aliases`): the stored live-view equivalent of a
//! vendor subcircuit.

use regex::Regex;
use serde_json::{json, Value};

const JSON: &str = include_str!("../../../ui/src/panels/library/placement.json");

fn rules() -> Value {
    serde_json::from_str(JSON).unwrap_or(Value::Null)
}

fn rx(s: &str) -> Option<Regex> {
    Regex::new(&format!("(?i){s}")).ok()
}

/// `pinmap[k]` = index of the subcircuit pin for our pin `k`, or `None` when the names do not give a one-to-one match.
pub fn role_pinmap(ty: &str, variant: Option<&str>, pins: &[String]) -> Option<Vec<usize>> {
    let r = rules();
    let full = format!("{ty}|{}", variant.unwrap_or(""));
    // the table is looked up by "type|variant", then by type, each also through its `same` alias (pnp -> npn)
    let find = |k: &str| -> Option<&Value> { r["roles"].get(k).or_else(|| r["same"][k].as_str().and_then(|a| r["roles"].get(a))) };
    let roles = find(&full).or_else(|| find(ty))?.as_array()?;
    if roles.len() != pins.len() {
        return None;
    }
    let mut used = vec![false; pins.len()];
    let mut map = Vec::new();
    for role in roles {
        let re = rx(role[1].as_str()?)?;
        let hits: Vec<usize> = (0..pins.len()).filter(|&i| !used[i] && re.is_match(pins[i].trim())).collect();
        if hits.len() != 1 {
            return None;
        }
        used[hits[0]] = true;
        map.push(hits[0]);
    }
    Some(map)
}

/// `name:side ...` for the generic IC box: supplies on top, grounds at the bottom, outputs on the right, the rest on the left.
pub fn ic_pinout(pins: &[String]) -> String {
    ic_pinout_res(pins, &[])
}

/// [`ic_pinout`] for a passive network (`res`: 0-based pin pairs joined by a resistor): the first pin of a resistor on the left, the
/// other on the right, a pin on no resistor (the package node the capacitors share) at the bottom, so every resistor is a level line
/// across the box (`icPinout` in pinroles.ts).
pub fn ic_pinout_res(pins: &[String], res: &[(usize, usize)]) -> String {
    let r = rules();
    let (out, pwr, gnd) = (rx(r["pinout"]["out"].as_str().unwrap_or("$^")), rx(r["pinout"]["pwr"].as_str().unwrap_or("$^")), rx(r["pinout"]["gnd"].as_str().unwrap_or("$^")));
    let nc = rx(r["pinout"]["nc"].as_str().unwrap_or("$^"));
    let max_tb = r["pinout"]["maxTopBottom"].as_u64().unwrap_or(3) as usize;
    let is = |re: &Option<Regex>, p: &str| re.as_ref().is_some_and(|x| x.is_match(p));
    let mut side: Vec<char> = pins.iter().map(|p| if is(&nc, p.trim()) { 'n' } else if is(&gnd, p) { 'b' } else if is(&pwr, p) { 't' } else if is(&out, p) { 'r' } else { 'l' }).collect();
    for s in ['t', 'b'] {
        let mut n = 0;
        for x in side.iter_mut() {
            if *x == s {
                n += 1;
                if n > max_tb {
                    *x = if s == 't' { 'l' } else { 'r' };
                }
            }
        }
    }
    let net = !res.is_empty();
    if net {
        let mut set = vec![false; pins.len()];
        for &(a, b) in res {
            match (set[a], set[b]) {
                (false, false) => (side[a], side[b]) = ('l', 'r'),
                (true, false) => side[b] = if side[a] == 'l' { 'r' } else { 'l' },
                (false, true) => side[a] = if side[b] == 'l' { 'r' } else { 'l' },
                (true, true) => {}
            }
            set[a] = true;
            set[b] = true;
        }
        for (i, x) in side.iter_mut().enumerate() {
            if !set[i] && *x != 'n' {
                *x = 'b';
            }
        }
    }
    let lr = side.iter().filter(|s| **s == 'l' || **s == 'r').count();
    let cap = if net { pins.len() } else { lr.div_ceil(2) + 1 };
    let mut l = side.iter().filter(|s| **s == 'l').count();
    let mut rr = side.iter().filter(|s| **s == 'r').count();
    let mut i = side.len();
    while i > 0 && l > cap {
        i -= 1;
        if side[i] == 'l' {
            side[i] = 'r';
            l -= 1;
            rr += 1;
        }
    }
    let mut i = 0;
    while i < side.len() && rr > cap {
        if side[i] == 'r' {
            side[i] = 'l';
            rr -= 1;
        }
        i += 1;
    }
    let ws = Regex::new(r"[:\s]+").unwrap();
    let mut seen: std::collections::HashMap<String, usize> = Default::default();
    pins.iter()
        .enumerate()
        .map(|(i, p)| {
            let mut n = ws.replace_all(p, "_").to_string();
            if n.is_empty() {
                n = (i + 1).to_string();
            }
            let k = seen.entry(n.clone()).or_insert(0);
            *k += 1;
            if *k > 1 {
                n = format!("{n}_{k}");
            }
            format!("{n}:{}", side[i])
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Give a part with `p.modelId` what placing that model from the library gives it (values in `p` win). Returns the symbol document
/// of a part that now draws an LTspice symbol (to go into the circuit's `symbols`), P23.
pub fn complete_part(part: &mut Value, cat: &bs_models::catalog::Catalog) -> Option<Value> {
    complete_part_in(part, cat, &bs_import::ltspice::ltspice_sym_dirs())
}

/// [`complete_part`] with the LTspice symbol folders given.
pub fn complete_part_in(part: &mut Value, cat: &bs_models::catalog::Catalog, sym_dirs: &[std::path::PathBuf]) -> Option<Value> {
    let (Some(ty), Some(id)) = (part.get("type").and_then(|v| v.as_str()).map(String::from), part.pointer("/p/modelId").and_then(|v| v.as_str()).map(String::from)) else { return None };
    let (entry, _) = cat.find_id(&id)?;
    let mut params = bs_models::pool::load_shards(&cat.dir.join("model-params"), &entry.kind);
    if !params.contains_key(&entry.id) {
        // an entry taken out of the library as a non-part keeps its fit in fragment-params/<kind>.json
        // (tools/model-index/nonparts_apply.py): a circuit saved with its id gets the same values as before
        params = bs_models::pool::load_shards(&cat.dir.join("fragment-params"), &entry.kind);
    }
    let fit = params.get(&entry.id).filter(|f| f["class"] != "accurate-only" && f["type"].as_str().is_some_and(|t| !t.is_empty()) && f["params"].is_object());
    if let Some(f) = fit {
        let mut p = f["params"].clone();
        if let Some(pm) = f["pinmap"].as_array() {
            p["pinmap"] = json!(pm);
        }
        if let (Some(po), Some(mine)) = (p.as_object_mut(), part["p"].as_object()) {
            for (k, v) in mine {
                po.insert(k.clone(), v.clone());
            }
        }
        part["p"] = p;
    }
    if part.get("variant").is_none() && ty != "subckt" {
        if let Some(f) = fit.filter(|f| f["type"] == ty.as_str()) {
            // a VDMOS card is drawn as the power MOSFET
            let v = if f["variant"] == "vdmos" { Some("power") } else { f["variant"].as_str() };
            if let Some(v) = v {
                part["variant"] = json!(v);
            }
        }
    }
    let is_sub = entry.ty == "subckt" && !entry.pins.is_empty();
    // what the model draws beyond its box: an LTspice symbol, or the resistors of a passive network (P13, P23)
    let found = if ty == "subckt" && is_sub { crate::model_symbol::lookup_entry(cat, &entry, sym_dirs) } else { None };
    if let (Some(res), true) = (found.as_ref().and_then(|f| f["res"].as_str()), part.pointer("/p/res").is_none()) {
        part["p"]["res"] = json!(res);
    }
    if ty == "subckt" && is_sub && part.pointer("/p/pinout").is_none() {
        let have_title = part.pointer("/p/title").is_some();
        let res = part.pointer("/p/res").and_then(|v| v.as_str()).map(|r| crate::symbols::parse_res(r, entry.pins.len())).unwrap_or_default();
        part["p"]["pinout"] = json!(ic_pinout_res(&entry.pins, &res));
        if !have_title {
            part["p"]["title"] = json!(entry.mpn);
        }
    }
    // the live-view equivalent of a vendor subcircuit (model-equiv/<kind>.json, stored as `p.equiv` like the app does)
    if ty == "subckt" && is_sub && part.pointer("/p/equiv").is_none() {
        let recs = bs_models::pool::load_shards(&cat.dir.join("model-equiv"), &entry.kind);
        if let Some(rec) = recs.get(&entry.id) {
            if let Some(e) = rec["equiv"].as_object().filter(|e| e.get("type").and_then(|t| t.as_str()).is_some_and(|t| !t.is_empty())) {
                let mut out = e.clone();
                out.insert("approx".into(), json!(true));
                for k in ["err", "how"] {
                    if let Some(v) = rec.get(k).filter(|v| !v.is_null()) {
                        out.insert(k.into(), v.clone());
                    }
                }
                part["p"]["equiv"] = Value::Object(out);
            }
        }
    }
    if ty != "subckt" && is_sub && part.pointer("/p/pinmap").is_none() {
        let variant = part.get("variant").and_then(|v| v.as_str()).map(String::from);
        if let Some(m) = role_pinmap(&ty, variant.as_deref(), &entry.pins) {
            part["p"]["pinmap"] = json!(m);
        }
    }
    // the LTspice symbol of the model, else the resistors of a passive network for the generated box (the placement of the app, P13)
    found.and_then(|f| crate::model_symbol::attach(part, &f))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pins(v: &Value) -> Vec<String> {
        v.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect()
    }

    /// The cases in placement.json come from the TypeScript (pinroles.ts); the Rust copy must give the same answers.
    #[test]
    fn placement_matches_the_golden_cases() {
        let r = rules();
        for c in r["roleCases"].as_array().unwrap() {
            let got = role_pinmap(c["type"].as_str().unwrap(), c["variant"].as_str(), &pins(&c["pins"]));
            let want: Option<Vec<usize>> = c["pinmap"].as_array().map(|a| a.iter().map(|x| x.as_u64().unwrap() as usize).collect());
            assert_eq!(got, want, "{c}");
        }
        for c in r["pinoutCases"].as_array().unwrap() {
            let res = crate::symbols::parse_res(c["res"].as_str().unwrap_or(""), c["pins"].as_array().map_or(0, |a| a.len()));
            assert_eq!(ic_pinout_res(&pins(&c["pins"]), &res), c["pinout"].as_str().unwrap(), "{c}");
        }
    }
}
