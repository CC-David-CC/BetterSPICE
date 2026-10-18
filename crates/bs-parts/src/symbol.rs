//! The `symbol` section of a `.bspart` (and standalone `.bssym` files): docs/SYMBOL_FORMAT.md.
//! Parsed into serde types; [`validate_symbol`] gives the exact messages of SYMBOL_FORMAT.md §9
//! (the same text the editor's `auditSymbol` produces), with paths relative to the symbol object.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

use crate::Issue;

pub const SIDES: &[&str] = &["l", "r", "t", "b"];
pub const ROLES: &[&str] =
    &["in", "out", "bidir", "tristate", "passive", "power_in", "power_out", "open_collector", "open_emitter", "nc", "unspecified"];
pub const SHAPES: &[&str] = &["line", "inverted", "clock", "inverted_clock"];
pub const GRAPHIC_KINDS: &[&str] = &["line", "polyline", "rect", "circle", "arc", "text"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct SymPin {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub number: String,
    /// Connection point in grid units (must be whole numbers).
    #[serde(default)]
    pub at: Vec<f64>,
    #[serde(default)]
    pub side: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    #[serde(default, rename = "hideName", skip_serializing_if = "Option::is_none")]
    pub hide_name: Option<bool>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct SymVariant {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pins: Option<Vec<SymPin>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub graphics: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<Value>,
}

/// One schematic symbol (docs/SYMBOL_FORMAT.md). Graphics stay JSON values (checked by kind and fill).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Symbol {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bssym: Option<u32>,
    /// Defaults to the MPN in lowercase inside a `.bspart`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub body: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<Value>,
    #[serde(default, rename = "titleAt", skip_serializing_if = "Option::is_none")]
    pub title_at: Option<Vec<f64>>,
    #[serde(default, rename = "pinNames", skip_serializing_if = "Option::is_none")]
    pub pin_names: Option<String>,
    #[serde(default, rename = "pinNumbers", skip_serializing_if = "Option::is_none")]
    pub pin_numbers: Option<String>,
    #[serde(default)]
    pub pins: Vec<SymPin>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub graphics: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Value>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variants: BTreeMap<String, SymVariant>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn fmt_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 { format!("{}", v as i64) } else { format!("{}", v) }
}
fn fmt_pt(p: &[f64]) -> String {
    format!("[{}]", p.iter().map(|v| fmt_num(*v)).collect::<Vec<_>>().join(", "))
}
fn fmt_box(b: &[f64]) -> String {
    format!("[{}]", b.iter().map(|v| fmt_num(*v)).collect::<Vec<_>>().join(","))
}

/// `[a-z0-9][a-z0-9._-]*`
pub fn valid_id(id: &str) -> bool {
    let mut cs = id.chars();
    matches!(cs.next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit())
        && cs.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// Validates a symbol. `prefix` is prepended to every path (`"symbol."` inside a `.bspart`, `""` for a `.bssym`);
/// `package_pins`, when given, are the package pin numbers every symbol pin number must be one of.
pub fn validate_symbol(sym: &Symbol, prefix: &str, package_pins: Option<&[String]>) -> Vec<Issue> {
    let mut out = Vec::new();
    let p = |s: &str| format!("{}{}", prefix, s);
    if let Some(v) = sym.bssym {
        if v != 1 {
            out.push(Issue::err(p("bssym"), format!("version {} is not supported; this reader handles 1", v)));
        }
    }
    if let Some(id) = &sym.id {
        if !valid_id(id) {
            let sug: String = id.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')).collect();
            out.push(Issue::err(p("id"), format!(
                "\"{}\" is not a valid symbol id; use lowercase letters, digits, \".\", \"_\" and \"-\" (e.g. \"{}\")", id,
                if sug.is_empty() { "lm5116".to_string() } else { sug })));
        }
    }
    let body_ok = sym.body.len() == 4 && sym.body.iter().all(|v| v.is_finite()) && sym.body[2] > sym.body[0] && sym.body[3] > sym.body[1];
    if !body_ok {
        out.push(Issue::err(p("body"), format!(
            "expected [x0, y0, x1, y1] in grid units with x1 > x0 and y1 > y0, got {}", fmt_pt(&sym.body))));
    }
    check_pins(&mut out, &sym.pins, if body_ok { Some(&sym.body[..]) } else { None }, prefix, "pins", package_pins);
    check_graphics(&mut out, &sym.graphics, prefix, "graphics");
    for (vid, v) in sym.variants.iter() {
        let base = format!("variants.{}.", vid);
        let body = v.body.as_deref().unwrap_or(&sym.body);
        let vbody_ok = body.len() == 4 && body[2] > body[0] && body[3] > body[1];
        if let Some(b) = &v.body {
            if !vbody_ok {
                out.push(Issue::err(format!("{}{}body", prefix, base), format!(
                    "expected [x0, y0, x1, y1] in grid units with x1 > x0 and y1 > y0, got {}", fmt_pt(b))));
            }
        }
        if let Some(pins) = &v.pins {
            check_pins(&mut out, pins, if vbody_ok { Some(body) } else { None }, prefix, &format!("{}pins", base), package_pins);
        }
        if let Some(g) = &v.graphics {
            check_graphics(&mut out, g, prefix, &format!("{}graphics", base));
        }
    }
    out
}

fn check_pins(out: &mut Vec<Issue>, pins: &[SymPin], body: Option<&[f64]>, prefix: &str, key: &str, package_pins: Option<&[String]>) {
    if pins.is_empty() {
        out.push(Issue::err(format!("{}{}", prefix, key), "missing; a symbol needs at least one pin"));
        return;
    }
    let mut numbers: Vec<(String, usize)> = Vec::new();
    let mut points: Vec<((i64, i64), usize)> = Vec::new();
    for (i, pin) in pins.iter().enumerate() {
        let path = |f: &str| format!("{}{}[{}] \"{}\".{}", prefix, key, i, pin.name, f);
        // number
        if pin.number.is_empty() {
            out.push(Issue::err(path("number"), "missing; every pin needs its package pin number"));
        } else if let Some((_, j)) = numbers.iter().find(|(n, _)| *n == pin.number) {
            out.push(Issue::err(path("number"), format!("duplicate pin number \"{}\" (also {}[{}])", pin.number, key, j)));
        } else {
            numbers.push((pin.number.clone(), i));
            if let Some(pk) = package_pins {
                if !pk.is_empty() && !pk.iter().any(|n| *n == pin.number) {
                    out.push(Issue::err(path("number"), format!(
                        "\"{}\" is not a package pin; package pins are {}", pin.number, pk.join(", "))));
                }
            }
        }
        // position
        if pin.at.len() != 2 || pin.at.iter().any(|v| !v.is_finite()) {
            out.push(Issue::err(path("at"), format!("expected [x, y] in whole grid units, got {}", fmt_pt(&pin.at))));
        } else if pin.at.iter().any(|v| v.fract() != 0.0) {
            out.push(Issue::err(path("at"), format!(
                "{} is off the 20 px grid; pin positions must be whole grid units", fmt_pt(&pin.at))));
        } else {
            let pt = (pin.at[0] as i64, pin.at[1] as i64);
            if let Some((_, j)) = points.iter().find(|(q, _)| *q == pt) {
                out.push(Issue::err(path("at"), format!(
                    "{} is already used by {}[{}]; two pins cannot share a point", fmt_pt(&pin.at), key, j)));
            } else {
                points.push((pt, i));
            }
            if let (Some(b), true) = (body, SIDES.contains(&pin.side.as_str())) {
                let (x, y) = (pin.at[0], pin.at[1]);
                let (x0, y0, x1, y1) = (b[0], b[1], b[2], b[3]);
                let (ok, word, need) = match pin.side.as_str() {
                    "l" => (x <= x0 && y >= y0 && y <= y1, "left", format!("x ≤ {} and {} ≤ y ≤ {}", fmt_num(x0), fmt_num(y0), fmt_num(y1))),
                    "r" => (x >= x1 && y >= y0 && y <= y1, "right", format!("x ≥ {} and {} ≤ y ≤ {}", fmt_num(x1), fmt_num(y0), fmt_num(y1))),
                    "t" => (y <= y0 && x >= x0 && x <= x1, "top", format!("y ≤ {} and {} ≤ x ≤ {}", fmt_num(y0), fmt_num(x0), fmt_num(x1))),
                    _ => (y >= y1 && x >= x0 && x <= x1, "bottom", format!("y ≥ {} and {} ≤ x ≤ {}", fmt_num(y1), fmt_num(x0), fmt_num(x1))),
                };
                if !ok {
                    let article = if word == "left" || word == "right" { word.to_string() } else { word.to_string() };
                    out.push(Issue::err(path("at"), format!(
                        "{} is not on the {} side of the body {}; a {} pin needs {}", fmt_pt(&pin.at), article, fmt_box(b), word, need)));
                } else {
                    let on_edge = match pin.side.as_str() { "l" => x == x0, "r" => x == x1, "t" => y == y0, _ => y == y1 };
                    if on_edge && pin.role.as_deref() != Some("nc") {
                        out.push(Issue::warn(format!("{}{}[{}] \"{}\"", prefix, key, i, pin.name),
                            "the pin sits on the body edge, so it has no lead; move it one grid unit out"));
                    }
                }
            }
        }
        // enums
        if !SIDES.contains(&pin.side.as_str()) {
            out.push(Issue::err(path("side"), format!("\"{}\" is not a side; use one of l, r, t, b", pin.side)));
        }
        if let Some(r) = &pin.role {
            if !ROLES.contains(&r.as_str()) {
                out.push(Issue::err(path("role"), format!("\"{}\" is not a role; use one of {}", r, ROLES.join(", "))));
            }
        }
        if let Some(s) = &pin.shape {
            if !SHAPES.contains(&s.as_str()) {
                out.push(Issue::err(path("shape"), format!("\"{}\" is not a shape; use one of {}", s, SHAPES.join(", "))));
            }
        }
        if let Some(l) = pin.length {
            if !(l >= 0.0 && l.is_finite()) {
                out.push(Issue::err(path("length"), format!("{} is not a length; use a number ≥ 0", fmt_num(l))));
            }
        }
    }
}

fn check_graphics(out: &mut Vec<Issue>, gs: &[Value], prefix: &str, key: &str) {
    for (i, g) in gs.iter().enumerate() {
        let kind = g.get("kind").and_then(Value::as_str).unwrap_or("");
        if !GRAPHIC_KINDS.contains(&kind) {
            out.push(Issue::err(format!("{}{}[{}].kind", prefix, key, i), format!(
                "\"{}\" is not a graphic kind; use line, polyline, rect, circle, arc or text", kind)));
        }
        if let Some(f) = g.get("fill") {
            let s = f.as_str().map(str::to_string).unwrap_or_else(|| f.to_string());
            if s != "none" {
                out.push(Issue::err(format!("{}{}[{}].fill", prefix, key, i), format!(
                    "\"{}\" is not allowed; symbols are outline only (fill \"none\")", s)));
            }
        }
    }
}

/// The symbol id a `.bspart` symbol gets when it has none: the MPN in lowercase.
pub fn default_id(mpn: &str) -> String {
    mpn.to_lowercase()
}
