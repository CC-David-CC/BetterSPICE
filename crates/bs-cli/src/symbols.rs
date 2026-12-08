//! Default pin positions for a part added headless without `pins` (`bspice mcp` add_part, op `add`): what the app's
//! symbol catalog (`ui/src/editor/symbols/pins.ts`) would place.
//!
//! Two sources, both generated or specified from the TypeScript so there is one table, not a copy that drifts:
//! * `docs/SYMBOLS.md` (generated from `pins.ts`): the fixed layouts per type and variant, and the generic IC boxes
//!   at their default parameters. Embedded and read here.
//! * a `subckt` (vendor IC) box is laid out from its `p.pinout` and `p.title` by the formula of
//!   `ui/src/editor/symbols/iclayout.ts` (ported in [`ic_box_pins`]; `symbols_golden.json` holds cases produced by the
//!   TypeScript, which `ic_box_matches_the_typescript` reproduces).
//!
//! Offsets are for rotation 0, in grid units; [`place`] turns them into absolute pins (`pin = origin + T(offset)`,
//! docs/SYMBOLS.md, "Coordinates").

use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

const DOC: &str = include_str!("../../../docs/SYMBOLS.md");

pub type Pt = [i64; 2];

struct Row {
    ty: String,
    variants: Vec<String>,
    two_pin: bool,
    pins: Option<Vec<Pt>>,
}

fn rows() -> &'static Vec<Row> {
    static ROWS: OnceLock<Vec<Row>> = OnceLock::new();
    ROWS.get_or_init(|| {
        let num = Regex::new(r"\((-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\)").unwrap();
        let mut out = Vec::new();
        let mut section = 0; // 1 = fixed and two-pin, 2 = generic IC defaults
        for line in DOC.lines() {
            if line.starts_with("## Fixed and two-pin layouts") {
                section = 1;
                continue;
            }
            if line.starts_with("### All IC types") {
                section = 2;
                continue;
            }
            if line.starts_with("## ") && section == 1 {
                section = 0;
            }
            if section == 0 || !line.starts_with("| `") {
                continue;
            }
            let cells: Vec<&str> = line.trim().trim_matches('|').split('|').map(|c| c.trim()).collect();
            let want = if section == 1 { 4 } else { 5 };
            if cells.len() < want {
                continue;
            }
            let ty = cells[0].trim_matches('`').to_string();
            let variants: Vec<String> = cells[1].split(',').map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
            let pin_cell = if section == 1 { cells[2] } else { cells[3] };
            let two_pin = pin_cell.contains("two-pin");
            let mut pins = Vec::new();
            let mut grid = !two_pin;
            for c in num.captures_iter(pin_cell) {
                let (x, y): (f64, f64) = (c[1].parse().unwrap_or(f64::NAN), c[2].parse().unwrap_or(f64::NAN));
                if !x.is_finite() || !y.is_finite() || x.fract() != 0.0 || y.fract() != 0.0 {
                    grid = false;
                }
                pins.push([x as i64, y as i64]);
            }
            out.push(Row { ty, variants, two_pin, pins: if grid && !pins.is_empty() { Some(pins) } else { None } });
        }
        out
    })
}

fn pick(ty: &str, variant: Option<&str>) -> Option<&'static Row> {
    let all: Vec<&'static Row> = rows().iter().filter(|r| r.ty == ty).collect();
    let first = all.first().copied()?;
    if let Some(v) = variant {
        if let Some(r) = all.iter().find(|r| r.variants.iter().any(|x| x == v)) {
            return Some(r);
        }
    }
    Some(first)
}

/// A type the symbol catalog draws as a stretchable two-pin part.
pub fn is_two_pin(ty: &str) -> bool {
    pick(ty, None).is_some_and(|r| r.two_pin)
}

/// The pins (rotation 0) of a part: a `subckt` from its `p.pinout`, any other type from the symbol table.
pub fn layout(ty: &str, variant: Option<&str>, p: &Value) -> Option<Vec<Pt>> {
    if ty == "subckt" {
        let text = |k: &str| p.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty());
        let title: String = text("title").or_else(|| text("model")).unwrap_or("X").chars().take(12).collect();
        let pins = parse_pinout(text("pinout").unwrap_or("1:l 2:l 3:r 4:r"));
        if pins.is_empty() {
            return None;
        }
        let res = parse_res(text("res").unwrap_or(""), pins.len());
        return Some(ic_box_pins(&title, &pins, 2, 4, &res));
    }
    pick(ty, variant).and_then(|r| r.pins.clone())
}

/// `"VIN:l GND:b FB:l"` -> (name, side) per pin (side `n`: a pin the symbol leaves out, parked inside the box); a token without a known side goes on the left.
pub fn parse_pinout(s: &str) -> Vec<(String, char)> {
    s.split_whitespace()
        .map(|t| match t.rfind(':') {
            Some(i) if t[i + 1..].len() == 1 && "lrtbnLRTBN".contains(&t[i + 1..]) => (t[..i].to_string(), t[i + 1..].to_ascii_lowercase().chars().next().unwrap()),
            _ => (t.to_string(), 'l'),
        })
        .collect()
}

/// `p.res` of a subcircuit box, `"1-8 2-7"`: a resistor between pin 1 and pin 8, pin 2 and pin 7 (1-based, pinout order) as 0-based
/// pairs (`parseRes` in pins.ts).
pub fn parse_res(s: &str, n: usize) -> Vec<(usize, usize)> {
    s.split_whitespace()
        .filter_map(|t| {
            let (a, b) = t.split_once('-')?;
            let (a, b): (usize, usize) = (a.parse().ok()?, b.parse().ok()?);
            (a >= 1 && b >= 1 && a <= n && b <= n && a != b).then_some((a - 1, b - 1))
        })
        .collect()
}

/// The right-hand pins in the order that puts each on the row of its left-hand resistor partner; unchanged unless every left
/// pin has its own partner on the right (`alignRows` in iclayout.ts).
fn align_rows(l: &[usize], r: &[usize], res: &[(usize, usize)]) -> Vec<usize> {
    if res.is_empty() || l.len() != r.len() {
        return r.to_vec();
    }
    let mut out: Vec<usize> = Vec::new();
    for &i in l {
        let hit = res.iter().filter_map(|&(a, b)| if a == i { Some(b) } else if b == i { Some(a) } else { None }).find(|q| r.contains(q) && !out.contains(q));
        match hit {
            Some(q) => out.push(q),
            None => return r.to_vec(),
        }
    }
    out
}

/// Pin grid points of a generic IC box (`iclayout.ts`, `icLayout`): pins keep their order; widths come from character
/// counts only, so the answer is the same on every machine.
pub fn ic_box_pins(title: &str, pins: &[(String, char)], pitch: i64, min_w: i64, res: &[(usize, usize)]) -> Vec<Pt> {
    let g = 20.0;
    let by = |s: char| -> Vec<usize> { pins.iter().enumerate().filter(|(_, p)| p.1 == s).map(|(i, _)| i).collect() };
    let (l, r, t, b, hidden) = (by('l'), by('r'), by('t'), by('b'), by('n'));
    let r = align_rows(&l, &r, res);
    let rows = l.len().max(r.len()).max(1);
    let cols = t.len().max(b.len());
    let chars = |i: usize| pins[i].0.chars().count() as f64;
    let lw = |v: &Vec<usize>| v.iter().map(|&i| 6.5 * chars(i)).fold(0.0, f64::max);
    let title_w = 8.0 * title.chars().count() as f64;
    let (pad, gap) = (6.0, 10.0);
    let cl = if l.len() % 2 == 1 { lw(&l) } else { 0.0 };
    let cr = if r.len() % 2 == 1 { lw(&r) } else { 0.0 };
    let center_taken = cl > 0.0 || cr > 0.0;
    let title_top = center_taken && t.is_empty() && rows > 1;
    let share_row = center_taken && !title_top;
    let need = (pad + lw(&l) + gap + lw(&r) + pad).max(if share_row { pad + cl + gap + title_w + gap + cr + pad } else { title_w + 2.0 * pad });
    let top_w = if cols > 0 { t.iter().chain(b.iter()).map(|&i| 6.5 * chars(i) + 6.0).fold(0.0, f64::max) } else { 0.0 };
    let pitch_f = pitch as f64;
    let mut w = (min_w as f64)
        .max((need / (2.0 * g)).ceil() * 2.0)
        .max(if cols > 0 { (cols as f64 - 1.0) * pitch_f + 2.0 } else { 0.0 })
        .max(if cols > 0 { (top_w * cols as f64 / (2.0 * g)).ceil() * 2.0 } else { 0.0 });
    if w % 2.0 != 0.0 {
        w += 1.0;
    }
    let mut hy = (pitch_f * (rows as f64 - 1.0) / 2.0 + 1.0) * g;
    if !t.is_empty() {
        hy += 12.0;
    }
    if !b.is_empty() {
        hy += 12.0;
    }
    if title_top {
        hy += 16.0;
    }
    if !center_taken && rows > 1 && rows % 2 == 0 {
        hy = hy.max(pitch_f * (rows as f64 - 1.0) / 2.0 * g + 22.0);
    }
    hy = (hy / 2.0).ceil() * 2.0;
    let xg = (w / 2.0 + 1.0) as i64;
    let yg = (hy / g).ceil() as i64 + 1;
    let mut out = vec![[0, 0]; pins.len()];
    // JavaScript Math.round: halves go up
    let off = |k: usize, n: usize| (pitch_f * k as f64 - pitch_f * (n as f64 - 1.0) / 2.0 + 0.5).floor() as i64;
    for (k, &i) in l.iter().enumerate() {
        out[i] = [-xg, off(k, l.len())];
    }
    for (k, &i) in r.iter().enumerate() {
        out[i] = [xg, off(k, r.len())];
    }
    for (k, &i) in t.iter().enumerate() {
        out[i] = [off(k, t.len()), -yg];
    }
    for (k, &i) in b.iter().enumerate() {
        out[i] = [off(k, b.len()), yg];
    }
    // left-out pins: free grid points inside the box (columns 0, 1, -1, 2, ... top to bottom); with none left, below the left column
    let ymax = ((hy - 1.0) / g).floor() as i64;
    let mut cells: Vec<Pt> = Vec::new();
    for xi in 0..(w as i64) {
        let x = if xi == 0 { 0 } else if xi % 2 == 1 { (xi + 1) / 2 } else { -xi / 2 };
        if (x.abs() as f64) * g >= (w / 2.0) * g {
            continue;
        }
        for y in -ymax..=ymax {
            cells.push([x, y]);
        }
    }
    let mut spill = 0;
    for (k, &i) in hidden.iter().enumerate() {
        if k < cells.len() {
            out[i] = cells[k];
        } else {
            out[i] = [-xg, (pitch_f * (l.len() as i64 + spill) as f64 - (pitch_f * (l.len() as f64 - 1.0) / 2.0 + 0.5).floor()) as i64];
            spill += 1;
        }
    }
    out
}

/// Absolute pins: `origin + T(offset)`, T = optional mirror `(x, y) -> (-x, y)` then `rot` clockwise quarter turns
/// `(x, y) -> (-y, x)`.
pub fn place(offsets: &[Pt], at: Pt, rot: i64, mirror: bool) -> Vec<Pt> {
    offsets
        .iter()
        .map(|&[x, y]| {
            let (mut x, mut y) = if mirror { (-x, y) } else { (x, y) };
            for _ in 0..rot.rem_euclid(4) {
                (x, y) = (-y, x);
            }
            [at[0] + x, at[1] + y]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ic_box_matches_the_typescript() {
        let golden: Vec<Value> = serde_json::from_str(include_str!("symbols_golden.json")).unwrap();
        assert!(golden.len() >= 7);
        for g in golden {
            let pins = parse_pinout(g["pinout"].as_str().unwrap());
            let res = parse_res(g["res"].as_str().unwrap_or(""), pins.len());
            let got = ic_box_pins(g["title"].as_str().unwrap(), &pins, 2, 4, &res);
            let want: Vec<Pt> = g["pins"].as_array().unwrap().iter().map(|p| [p[0].as_i64().unwrap(), p[1].as_i64().unwrap()]).collect();
            assert_eq!(got, want, "{} {}", g["title"], g["pinout"]);
        }
    }

    #[test]
    fn the_table_gives_fixed_layouts_by_variant() {
        assert_eq!(layout("npn", None, &json!({})).unwrap(), vec![[1, -2], [-2, 0], [1, 2]]);
        assert_eq!(layout("nmos", Some("4pin"), &json!({})).unwrap().len(), 4);
        assert_eq!(layout("nmos", Some("nonsense"), &json!({})).unwrap().len(), 3);
        assert_eq!(layout("opamp", Some("5pin"), &json!({})).unwrap().len(), 5);
        assert_eq!(layout("relay", Some("dpdt"), &json!({})).unwrap().len(), 8);
        assert_eq!(layout("timer555", None, &json!({})).unwrap().len(), 8);
        assert!(layout("res", None, &json!({})).is_none(), "two-pin parts are stretched, not tabled");
        assert!(is_two_pin("res") && is_two_pin("tcouple") && !is_two_pin("npn"));
        assert!(layout("nosuchtype", None, &json!({})).is_none());
    }

    #[test]
    fn placement_turns_and_mirrors_like_the_editor() {
        let q = layout("npn", None, &json!({})).unwrap();
        assert_eq!(place(&q, [10, 10], 0, false), vec![[11, 8], [8, 10], [11, 12]]);
        assert_eq!(place(&q, [0, 0], 1, false), vec![[2, 1], [0, -2], [-2, 1]]);
        assert_eq!(place(&q, [0, 0], 0, true), vec![[-1, -2], [2, 0], [-1, 2]]);
    }
}
