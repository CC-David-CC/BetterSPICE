//! Package pin tables from `ui/public/catalog/pinouts.json` (docs/PINOUTS.md, written by AG7): value / symbol /
//! footprint regexes -> pin number -> our pin, with per-unit roles ("A:out") and "pin k = type pin k" rows.
//! Rows marked `verify` are only used when the pin names do not decide.

use std::sync::OnceLock;

use regex::{Regex, RegexBuilder};
use serde_json::Value;

pub struct Row {
    pub id: String,
    pub ty: String,
    pub variant: Option<String>,
    pub symbol: Vec<Regex>,
    pub value: Vec<Regex>,
    pub package: Vec<Regex>,
    pub units: Vec<i64>,
    /// (pin number or "*", target expression)
    pub pins: Vec<(String, String)>,
    pub verify: bool,
    pub note: String,
}

pub struct Tables {
    pub rows: Vec<Row>,
    /// type -> our pin -> full-match regexes on the normalised name
    pub roles: Vec<(String, Vec<(String, Vec<Regex>)>)>,
    pub supply: Option<Regex>,
    pub ground: Option<Regex>,
}

fn re(s: &str) -> Option<Regex> {
    RegexBuilder::new(s).case_insensitive(true).build().ok()
}

fn list(v: Option<&Value>) -> Vec<Regex> {
    match v {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str()).filter_map(re).collect(),
        Some(Value::String(s)) => re(s).into_iter().collect(),
        _ => vec![],
    }
}

pub fn tables() -> &'static Tables {
    static T: OnceLock<Tables> = OnceLock::new();
    T.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("../../../ui/public/catalog/pinouts.json")).unwrap_or(Value::Null);
        let mut rows = Vec::new();
        for p in v.get("packages").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
            let m = p.get("match").cloned().unwrap_or(Value::Null);
            let pins: Vec<(String, String)> = p.get("pins").and_then(|x| x.as_object()).map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string())).collect()).unwrap_or_default();
            rows.push(Row {
                id: p.get("id").and_then(|x| x.as_str()).unwrap_or("").into(),
                ty: p.get("type").and_then(|x| x.as_str()).unwrap_or("").into(),
                variant: p.get("variant").and_then(|x| x.as_str()).map(|s| s.to_string()),
                symbol: list(m.get("symbol")),
                value: list(m.get("value")),
                package: list(m.get("package")),
                units: m.get("units").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default(),
                pins,
                verify: p.get("confidence").and_then(|x| x.as_str()) == Some("verify"),
                note: p.get("note").and_then(|x| x.as_str()).unwrap_or("").into(),
            });
        }
        let mut roles = Vec::new();
        if let Some(o) = v.get("roles").and_then(|x| x.as_object()) {
            for (t, rr) in o {
                let mut v2 = Vec::new();
                if let Some(rr) = rr.as_object() {
                    for (pin, pats) in rr {
                        v2.push((pin.clone(), list(Some(pats))));
                    }
                }
                roles.push((t.clone(), v2));
            }
        }
        let first = |k: &str| v.get(k).and_then(|x| x.as_array()).and_then(|a| a.first()).and_then(|x| x.as_str()).and_then(re);
        Tables { rows, roles, supply: first("supply_names"), ground: first("ground_names") }
    })
}

/// PINOUTS.md §2 normalisation (for the role regexes): lower case, active-low markers removed, unicode minus.
pub fn normalise(name: &str) -> String {
    let mut s = crate::ir::clean_name(name).replace('−', "-").replace("{slash}", "/");
    while s.starts_with(['~', '/', '!', '#']) {
        s.remove(0);
    }
    s.to_ascii_lowercase()
}

/// Our pin (of type `ty`) that the source pin name means, if any.
pub fn role_of(ty: &str, name: &str) -> Option<String> {
    let n = normalise(name);
    let t = tables();
    let rr = t.roles.iter().find(|(k, _)| k == ty)?;
    for (pin, pats) in &rr.1 {
        if pats.iter().any(|r| r.find(&n).map(|m| m.start() == 0 && m.end() == n.len()).unwrap_or(false)) {
            return Some(pin.clone());
        }
    }
    None
}

pub fn is_supply(name: &str) -> bool {
    tables().supply.as_ref().map(|r| r.is_match(&normalise(name))).unwrap_or(false)
}
pub fn is_ground(name: &str) -> bool {
    tables().ground.as_ref().map(|r| r.is_match(&normalise(name))).unwrap_or(false)
}

/// Same family for package-only rows ("the part is already known to be a diode").
pub fn same_family(a: &str, b: &str) -> bool {
    fn fam(t: &str) -> &str {
        match t {
        "npn" | "pnp" => "bjt",
        "nmos" | "pmos" | "njf" | "pjf" => "fet",
        "diode" | "led" => "diode",
        x => x,
        }
    }
    fam(a) == fam(b) || a == b
}

pub struct Hit<'a> {
    pub row: &'a Row,
    /// Captures of the matching symbol regex (for "$k" and header n).
    pub caps: Vec<String>,
}

/// Find the first row that matches. `lib_id` (KiCad "Device:R" / EasyEDA symbol title), `values` (value, MPN,
/// LCSC part name), `footprint`, number of units, and a type already decided by other rules (package-only rows
/// only apply then).
pub fn find<'a>(lib_id: &str, values: &[&str], footprint: &str, units: i64, type_hint: Option<&str>) -> Option<Hit<'a>> {
    for row in &tables().rows {
        let mut caps: Vec<String> = Vec::new();
        if !row.symbol.is_empty() {
            let mut ok = false;
            for r in &row.symbol {
                if let Some(c) = r.captures(lib_id) {
                    caps = c.iter().skip(1).filter_map(|m| m.map(|m| m.as_str().to_string())).collect();
                    ok = true;
                    break;
                }
            }
            if !ok {
                continue;
            }
        }
        if !row.value.is_empty() && !values.iter().any(|v| !v.is_empty() && row.value.iter().any(|r| r.is_match(v.trim()))) {
            continue;
        }
        if !row.package.is_empty() {
            let mut ok = false;
            for r in &row.package {
                if let Some(c) = r.captures(footprint) {
                    if caps.is_empty() {
                        caps = c.iter().skip(1).filter_map(|m| m.map(|m| m.as_str().to_string())).collect();
                    }
                    ok = true;
                    break;
                }
            }
            if !ok {
                continue;
            }
        }
        if !row.units.is_empty() && !row.units.contains(&units) {
            continue;
        }
        if row.symbol.is_empty() && row.value.is_empty() {
            // package-only rows give the numbering of a type decided elsewhere
            match type_hint {
                Some(t) if same_family(t, &row.ty) => {}
                _ => continue,
            }
        } else if let Some(t) = type_hint {
            if !same_family(t, &row.ty) {
                continue;
            }
        }
        return Some(Hit { row, caps });
    }
    None
}
