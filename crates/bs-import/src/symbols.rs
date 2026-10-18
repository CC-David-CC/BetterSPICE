//! Our symbol pin geometry: generated from the editor pin tables (`data/symbols.json`, see
//! `tools/gen-symbols.mjs`) plus a port of the editor's generic IC box layout (`ui/src/editor/symbols/iclayout.ts`)
//! for types whose pins come from parameters (`subckt`, `chip` / `mcu` generic, `conn` 1xN / 2xN).

use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::Value;

pub type Gp = (i32, i32);

#[derive(Clone, Debug)]
pub struct Layout {
    /// Pin names in DEVICES.md order.
    pub names: Vec<String>,
    /// Local pin offsets (rotation 0).
    pub pins: Vec<Gp>,
    /// Two-pin stretchable part.
    pub two: bool,
    pub vertical: bool,
}

struct Db {
    types: HashMap<String, Value>,
}

fn db() -> &'static Db {
    static DB: OnceLock<Db> = OnceLock::new();
    DB.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("../data/symbols.json")).unwrap_or(Value::Null);
        let mut types = HashMap::new();
        if let Some(m) = v.get("types").and_then(|t| t.as_object()) {
            for (k, x) in m {
                types.insert(k.clone(), x.clone());
            }
        }
        Db { types }
    })
}

pub fn known_type(t: &str) -> bool {
    db().types.contains_key(t)
}

/// True when `variant` exists for `t` (or `t` has no variants).
pub fn known_variant(t: &str, variant: &str) -> bool {
    match db().types.get(t) {
        Some(x) => x.get("variants").and_then(|v| v.as_object()).map(|m| m.is_empty() || m.contains_key(variant)).unwrap_or(true),
        None => false,
    }
}

/// Pin names (DEVICES.md order) of a type / variant from the generated table.
pub fn pin_names(t: &str, variant: Option<&str>) -> Option<Vec<String>> {
    layout_static(t, variant).map(|l| l.names)
}

fn layout_static(t: &str, variant: Option<&str>) -> Option<Layout> {
    let x = db().types.get(t)?;
    if x.get("kind").and_then(|k| k.as_str()) == Some("two") {
        let names: Vec<String> = x.get("names")?.as_array()?.iter().filter_map(|n| n.as_str().map(|s| s.to_string())).collect();
        let vertical = x.get("vertical").and_then(|v| v.as_bool()).unwrap_or(false);
        let pins = if vertical { vec![(0, -2), (0, 2)] } else { vec![(-2, 0), (2, 0)] };
        return Some(Layout { names, pins, two: true, vertical });
    }
    let vs = x.get("variants")?.as_object()?;
    let v = variant.and_then(|v| vs.get(v)).or_else(|| vs.get("*")).or_else(|| vs.values().next())?;
    let names: Vec<String> = v.get("names")?.as_array()?.iter().filter_map(|n| n.as_str().map(|s| s.to_string())).collect();
    let pins: Vec<Gp> = v.get("pins")?.as_array()?.iter().filter_map(|p| Some((p.get(0)?.as_i64()? as i32, p.get(1)?.as_i64()? as i32))).collect();
    Some(Layout { names, pins, two: false, vertical: false })
}

/// Pin table entry of a generic IC box.
#[derive(Clone, Debug)]
pub struct IcPin {
    pub name: String,
    pub side: char,
}

const G: f64 = 20.0;
const LABEL_CH: f64 = 6.5;
const TITLE_CH: f64 = 8.0;

/// Port of `icLayout` (iclayout.ts): pin grid points for a pin table, pitch 2.
pub fn ic_layout(title: &str, pins: &[IcPin], min_w: i32) -> Vec<Gp> {
    let pitch = 2.0;
    let mut by: HashMap<char, Vec<usize>> = HashMap::new();
    for s in ['l', 'r', 't', 'b'] {
        by.insert(s, Vec::new());
    }
    for (i, p) in pins.iter().enumerate() {
        by.get_mut(&p.side).map(|v| v.push(i));
    }
    let n = |s: char| by[&s].len();
    let rows = n('l').max(n('r')).max(1) as f64;
    let cols = n('t').max(n('b')) as f64;
    let chars = |s: &str| s.chars().count() as f64;
    let lw = |side: char| by[&side].iter().map(|&i| LABEL_CH * chars(&pins[i].name)).fold(0.0f64, f64::max);
    let title_w = TITLE_CH * chars(title);
    let (pad, gap) = (6.0, 10.0);
    let cl = if n('l') % 2 == 1 { lw('l') } else { 0.0 };
    let cr = if n('r') % 2 == 1 { lw('r') } else { 0.0 };
    let center_taken = cl > 0.0 || cr > 0.0;
    let title_top = center_taken && n('t') == 0 && rows > 1.0;
    let share_row = center_taken && !title_top;
    let need = (pad + lw('l') + gap + lw('r') + pad).max(if share_row { pad + cl + gap + title_w + gap + cr + pad } else { title_w + 2.0 * pad });
    let top_w = if cols > 0.0 {
        by[&'t'].iter().chain(by[&'b'].iter()).map(|&i| LABEL_CH * chars(&pins[i].name) + 6.0).fold(f64::MIN, f64::max)
    } else {
        0.0
    };
    let mut w = (min_w as f64)
        .max((need / (2.0 * G)).ceil() * 2.0)
        .max(if cols > 0.0 { (cols - 1.0) * pitch + 2.0 } else { 0.0 })
        .max(if cols > 0.0 { ((top_w * cols) / (2.0 * G)).ceil() * 2.0 } else { 0.0 });
    if (w as i64) % 2 != 0 {
        w += 1.0;
    }
    let mut hy = (pitch * (rows - 1.0) / 2.0 + 1.0) * G;
    if n('t') > 0 {
        hy += 12.0;
    }
    if n('b') > 0 {
        hy += 12.0;
    }
    if title_top {
        hy += 16.0;
    }
    if !center_taken && rows > 1.0 && (rows as i64) % 2 == 0 {
        hy = hy.max((pitch * (rows - 1.0) / 2.0) * G + 22.0);
    }
    hy = (hy / 2.0).ceil() * 2.0;
    let xg = (w / 2.0 + 1.0) as i32;
    let yg = ((hy / G).ceil() + 1.0) as i32;
    let mut out = vec![(0, 0); pins.len()];
    let place = |list: &Vec<usize>, out: &mut Vec<Gp>, f: &dyn Fn(i32) -> Gp| {
        let nn = list.len() as f64;
        for (k, &i) in list.iter().enumerate() {
            // Math.round(pitch*k - pitch*(n-1)/2): values are integers or .5 multiples of 2 -> exact
            let o = (pitch * k as f64 - (pitch * (nn - 1.0)) / 2.0 + 0.5).floor() as i32;
            out[i] = f(o);
        }
    };
    place(&by[&'l'], &mut out, &|o| (-xg, o));
    place(&by[&'r'], &mut out, &|o| (xg, o));
    place(&by[&'t'], &mut out, &|o| (o, -yg));
    place(&by[&'b'], &mut out, &|o| (o, yg));
    out
}

/// Layout of a part as the editor draws it, including parameter-driven boxes.
pub fn layout(t: &str, variant: Option<&str>, p: &serde_json::Map<String, Value>) -> Option<Layout> {
    let pinout = |d: &str| -> Vec<IcPin> {
        let s = p.get("pinout").and_then(|x| x.as_str()).unwrap_or(d);
        s.split_whitespace()
            .filter_map(|t| {
                let i = t.rfind(':')?;
                Some(IcPin { name: t[..i].to_string(), side: t[i + 1..].chars().next().unwrap_or('l') })
            })
            .collect()
    };
    let title = |key_default: &str, max: usize| -> String {
        let s = p.get("title").and_then(|x| x.as_str()).map(|s| s.to_string()).unwrap_or_else(|| key_default.to_string());
        s.chars().take(max).collect()
    };
    let generic = |ttl: String, pins: Vec<IcPin>| -> Layout {
        let gp = ic_layout(&ttl, &pins, 4);
        Layout { names: pins.iter().map(|x| x.name.clone()).collect(), pins: gp, two: false, vertical: false }
    };
    match (t, variant) {
        ("subckt", _) => {
            let ttl = p.get("title").and_then(|x| x.as_str()).or(p.get("model").and_then(|x| x.as_str())).unwrap_or("X").chars().take(12).collect();
            Some(generic(ttl, pinout("1:l 2:l 3:r 4:r")))
        }
        ("chip", None) | ("chip", Some("generic")) => Some(generic(title("IC", 12), pinout("1:l 2:l 3:r 4:r"))),
        ("mcu", None) | ("mcu", Some("generic")) => Some(generic(title("MCU", 12), pinout("VDD:t GND:b PA0:l PA1:l PB0:r PB1:r"))),
        ("conn", v) if matches!(v, None | Some("1xN") | Some("2xN")) => {
            let n = p.get("n").and_then(|x| x.as_f64()).map(|x| x.round() as i64).unwrap_or(4).clamp(1, 40) as usize;
            let pins: Vec<IcPin> = if v == Some("2xN") {
                (0..2 * n).map(|k| IcPin { name: (k + 1).to_string(), side: if k % 2 == 1 { 'r' } else { 'l' } }).collect()
            } else {
                (0..n).map(|k| IcPin { name: (k + 1).to_string(), side: 'l' }).collect()
            };
            Some(generic(title("J", 10), pins))
        }
        _ => layout_static(t, variant),
    }
}

/// Apply orientation (mirror x then `r` clockwise quarter turns, docs/SYMBOLS.md).
pub fn orient(p: Gp, r: i32, mirror: bool) -> Gp {
    let (mut x, y) = p;
    if mirror {
        x = -x;
    }
    match r.rem_euclid(4) {
        1 => (-y, x),
        2 => (-x, -y),
        3 => (y, -x),
        _ => (x, y),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ic_layout_matches_symbols_doc() {
        // docs/SYMBOLS.md worked example: timer555
        let pins: Vec<IcPin> = "GND:b TRIG:l OUT:r RESET:t CTRL:b THR:l DIS:l VCC:t"
            .split_whitespace()
            .map(|t| {
                let (n, s) = t.split_once(':').unwrap();
                IcPin { name: n.into(), side: s.chars().next().unwrap() }
            })
            .collect();
        let gp = ic_layout("555", &pins, 4);
        assert_eq!(gp, vec![(-1, 6), (-4, -2), (4, 0), (-1, -6), (1, 6), (-4, 0), (-4, 2), (1, -6)]);
        // and the generated table agrees
        let l = layout("timer555", None, &Default::default()).unwrap();
        assert_eq!(l.pins, gp);
    }
    #[test]
    fn ctrl_example() {
        let pins: Vec<IcPin> = ["ain0:l", "ain1:l", "out0:r", "out1:r", "gnd:b"]
            .iter()
            .map(|t| {
                let (n, s) = t.split_once(':').unwrap();
                IcPin { name: n.into(), side: s.chars().next().unwrap() }
            })
            .collect();
        assert_eq!(ic_layout("CTRL", &pins, 4), vec![(-3, -1), (-3, 1), (3, -1), (3, 1), (0, 4)]);
    }
    #[test]
    fn two_pin_and_fixed() {
        let r = layout("res", None, &Default::default()).unwrap();
        assert!(r.two && r.names == vec!["a", "b"]);
        let q = layout("npn", None, &Default::default()).unwrap();
        assert_eq!(q.pins, vec![(1, -2), (-2, 0), (1, 2)]);
    }
}
