//! Headless schematic picture (`bspice render f.bsc --png out.png`, MCP `screenshot` without the app).
//! v1: wires, junction dots, pins, part boxes with ids, ground symbols, net labels; tiny-skia raster.
use serde_json::Value;
use tiny_skia::{Color, FillRule, Paint, PathBuilder, Pixmap, Rect, Stroke, Transform};

pub struct RenderOptions {
    /// Pixels per grid unit.
    pub scale: f32,
    /// Margin around the drawing, in grid units.
    pub margin: f32,
    /// Light theme (white ground) for printed reports.
    pub light: bool,
}

impl Default for RenderOptions {
    fn default() -> Self {
        RenderOptions { scale: 20.0, margin: 3.0, light: false }
    }
}

const BG: (u8, u8, u8) = (0x0d, 0x0d, 0x0d);
const GRID: (u8, u8, u8) = (0x26, 0x26, 0x26);
const WIRE: (u8, u8, u8) = (0x3d, 0xd6, 0x8c);
const PART: (u8, u8, u8) = (0xd8, 0xd8, 0xd8);
const PIN: (u8, u8, u8) = (0xff, 0xb3, 0x47);
const TEXT: (u8, u8, u8) = (0xf0, 0xf0, 0xf0);
const LABEL: (u8, u8, u8) = (0x6c, 0xb4, 0xff);

struct Pal {
    bg: (u8, u8, u8),
    grid: (u8, u8, u8),
    wire: (u8, u8, u8),
    part: (u8, u8, u8),
    pin: (u8, u8, u8),
    text: (u8, u8, u8),
    label: (u8, u8, u8),
}

fn pal(light: bool) -> Pal {
    if light {
        // print palette (tokens.css data-ground="light")
        Pal { bg: (0xfa, 0xfa, 0xfa), grid: (0xe0, 0xe0, 0xe0), wire: (0x15, 0x80, 0x3d), part: (0x33, 0x33, 0x33), pin: (0xba, 0x4e, 0x00), text: (0x1a, 0x1a, 0x1a), label: (0x1d, 0x4e, 0xd8) }
    } else {
        Pal { bg: BG, grid: GRID, wire: WIRE, part: PART, pin: PIN, text: TEXT, label: LABEL }
    }
}

fn paint(c: (u8, u8, u8)) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color(Color::from_rgba8(c.0, c.1, c.2, 255));
    p.anti_alias = true;
    p
}

fn pt(v: &Value) -> Option<[f32; 2]> {
    let a = v.as_array()?;
    Some([a.first()?.as_f64()? as f32, a.get(1)?.as_f64()? as f32])
}

/// Render to PNG bytes. Errors name what is wrong with the document.
pub fn render_png(doc: &Value, opt: &RenderOptions) -> Result<Vec<u8>, String> {
    let pl = pal(opt.light);
    let parts = doc.get("parts").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let wires = doc.get("wires").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let labels = doc.get("labels").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let mut all: Vec<[f32; 2]> = vec![];
    for p in &parts {
        for q in p.get("pins").and_then(|v| v.as_array()).into_iter().flatten() {
            all.extend(pt(q));
        }
    }
    for w in &wires {
        if let Some(a) = w.as_array().filter(|a| a.len() == 4) {
            let f: Vec<f32> = a.iter().filter_map(|x| x.as_f64()).map(|x| x as f32).collect();
            if f.len() == 4 {
                all.push([f[0], f[1]]);
                all.push([f[2], f[3]]);
            }
        }
    }
    for l in &labels {
        all.extend(l.get("at").and_then(pt));
    }
    if all.is_empty() {
        all.push([0.0, 0.0]);
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for p in &all {
        x0 = x0.min(p[0]);
        y0 = y0.min(p[1]);
        x1 = x1.max(p[0]);
        y1 = y1.max(p[1]);
    }
    let s = opt.scale.max(4.0);
    let m = opt.margin;
    let w_px = (((x1 - x0) + 2.0 * m) * s).ceil().max(64.0) as u32;
    let h_px = (((y1 - y0) + 2.0 * m) * s).ceil().max(64.0) as u32;
    if (w_px as u64) * (h_px as u64) > 80_000_000 {
        return Err(format!("The schematic spans {:.0} x {:.0} grid units, too large to render at {s} px per unit; pass a smaller --scale.", x1 - x0, y1 - y0));
    }
    let mut pm = Pixmap::new(w_px, h_px).ok_or("Could not allocate the image buffer.")?;
    pm.fill(Color::from_rgba8(pl.bg.0, pl.bg.1, pl.bg.2, 255));
    let tx = |p: [f32; 2]| -> (f32, f32) { ((p[0] - x0 + m) * s, (p[1] - y0 + m) * s) };

    // grid dots
    let gp = paint(pl.grid);
    let gx0 = (x0 - m).floor() as i32;
    let gy0 = (y0 - m).floor() as i32;
    for gx in gx0..=(x1 + m).ceil() as i32 {
        for gy in gy0..=(y1 + m).ceil() as i32 {
            let (x, y) = tx([gx as f32, gy as f32]);
            if let Some(r) = Rect::from_xywh(x - 0.75, y - 0.75, 1.5, 1.5) {
                pm.fill_rect(r, &gp, Transform::identity(), None);
            }
        }
    }

    let line = |pm: &mut Pixmap, a: (f32, f32), b: (f32, f32), c: (u8, u8, u8), width: f32| {
        let mut pb = PathBuilder::new();
        pb.move_to(a.0, a.1);
        pb.line_to(b.0, b.1);
        if let Some(path) = pb.finish() {
            let st = Stroke { width, ..Stroke::default() };
            pm.stroke_path(&path, &paint(c), &st, Transform::identity(), None);
        }
    };
    let dot = |pm: &mut Pixmap, c: (f32, f32), r: f32, col: (u8, u8, u8)| {
        if let Some(path) = PathBuilder::from_circle(c.0, c.1, r) {
            pm.fill_path(&path, &paint(col), FillRule::Winding, Transform::identity(), None);
        }
    };

    // wires + junctions
    let mut endpoint_count: std::collections::HashMap<(i64, i64), u32> = Default::default();
    for w in &wires {
        let Some(a) = w.as_array() else { continue };
        let f: Vec<f32> = a.iter().filter_map(|x| x.as_f64()).map(|x| x as f32).collect();
        if f.len() != 4 {
            continue;
        }
        line(&mut pm, tx([f[0], f[1]]), tx([f[2], f[3]]), pl.wire, (s * 0.12).max(1.5));
        *endpoint_count.entry((f[0] as i64, f[1] as i64)).or_default() += 1;
        *endpoint_count.entry((f[2] as i64, f[3] as i64)).or_default() += 1;
    }
    for p in &parts {
        for q in p.get("pins").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(q) = pt(q) {
                *endpoint_count.entry((q[0] as i64, q[1] as i64)).or_default() += 1;
            }
        }
    }
    for ((x, y), n) in &endpoint_count {
        if *n >= 3 {
            dot(&mut pm, tx([*x as f32, *y as f32]), (s * 0.2).max(2.5), pl.wire);
        }
    }

    // parts
    for p in &parts {
        let id = p.get("id").and_then(|v| v.as_str()).unwrap_or("?");
        let ty = p.get("type").and_then(|v| v.as_str()).unwrap_or("?");
        let pins: Vec<[f32; 2]> = p.get("pins").and_then(|v| v.as_array()).into_iter().flatten().filter_map(pt).collect();
        if pins.is_empty() {
            continue;
        }
        if ty == "gnd" {
            let (x, y) = tx(pins[0]);
            let u = s * 0.5;
            line(&mut pm, (x, y), (x, y + u * 0.6), pl.part, 2.0);
            line(&mut pm, (x - u, y + u * 0.6), (x + u, y + u * 0.6), pl.part, 2.0);
            line(&mut pm, (x - u * 0.6, y + u * 0.95), (x + u * 0.6, y + u * 0.95), pl.part, 2.0);
            line(&mut pm, (x - u * 0.25, y + u * 1.3), (x + u * 0.25, y + u * 1.3), pl.part, 2.0);
            continue;
        }
        let (bx0, by0, bx1, by1);
        if pins.len() == 2 {
            // body = middle half of the pin-to-pin segment, leads to the pins
            let a = tx(pins[0]);
            let b = tx(pins[1]);
            let mid = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
            let len = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt().max(1.0);
            let (ux, uy) = ((b.0 - a.0) / len, (b.1 - a.1) / len);
            let half = (len * 0.3).max(s * 0.5);
            let thick = s * 0.45;
            let ca = (mid.0 - ux * half, mid.1 - uy * half);
            let cb = (mid.0 + ux * half, mid.1 + uy * half);
            line(&mut pm, a, ca, pl.part, 2.0);
            line(&mut pm, cb, b, pl.part, 2.0);
            bx0 = ca.0.min(cb.0) - thick * uy.abs();
            bx1 = ca.0.max(cb.0) + thick * uy.abs();
            by0 = ca.1.min(cb.1) - thick * ux.abs();
            by1 = ca.1.max(cb.1) + thick * ux.abs();
        } else {
            let (mut a0, mut b0, mut a1, mut b1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
            for q in &pins {
                let (x, y) = tx(*q);
                a0 = a0.min(x);
                b0 = b0.min(y);
                a1 = a1.max(x);
                b1 = b1.max(y);
            }
            let pad = s * 0.6;
            bx0 = a0 + if a1 - a0 > 2.0 * pad { pad } else { -pad };
            bx1 = a1 - if a1 - a0 > 2.0 * pad { pad } else { -pad };
            by0 = b0 + if b1 - b0 > 2.0 * pad { pad } else { -pad };
            by1 = b1 - if b1 - b0 > 2.0 * pad { pad } else { -pad };
            // leads from each pin to the nearest box edge
            for q in &pins {
                let (x, y) = tx(*q);
                let cx = x.clamp(bx0, bx1);
                let cy = y.clamp(by0, by1);
                line(&mut pm, (x, y), (cx, cy), pl.part, 2.0);
            }
        }
        if let Some(r) = Rect::from_ltrb(bx0, by0, bx1.max(bx0 + 1.0), by1.max(by0 + 1.0)) {
            let path = PathBuilder::from_rect(r);
            pm.fill_path(&path, &paint(if opt.light { (0xff, 0xff, 0xff) } else { (0x1a, 0x1a, 0x1a) }), FillRule::Winding, Transform::identity(), None);
            pm.stroke_path(&path, &paint(pl.part), &Stroke { width: 2.0, ..Stroke::default() }, Transform::identity(), None);
        }
        for q in &pins {
            dot(&mut pm, tx(*q), (s * 0.12).max(2.0), pl.pin);
        }
        let px = (s / 10.0).clamp(1.0, 4.0).round();
        let tw = text_width(id, px);
        draw_text(&mut pm, id, (bx0 + bx1) / 2.0 - tw / 2.0, by0.min(by1) - 7.0 * px, px, pl.text);
        let tyw = text_width(ty, (px - 1.0).max(1.0));
        if (bx1 - bx0) > tyw + 4.0 && (by1 - by0) > 6.0 * (px - 1.0).max(1.0) {
            draw_text(&mut pm, ty, (bx0 + bx1) / 2.0 - tyw / 2.0, (by0 + by1) / 2.0 - 2.5 * (px - 1.0).max(1.0), (px - 1.0).max(1.0), (0x99, 0x99, 0x99));
        }
    }

    // labels
    for l in &labels {
        let (Some(name), Some(at)) = (l.get("name").and_then(|v| v.as_str()), l.get("at").and_then(pt)) else { continue };
        let (x, y) = tx(at);
        dot(&mut pm, (x, y), (s * 0.15).max(2.0), pl.label);
        let px = (s / 10.0).clamp(1.0, 4.0).round();
        draw_text(&mut pm, name, x + s * 0.3, y - 7.0 * px, px, pl.label);
    }

    pm.encode_png().map_err(|e| format!("PNG encoding failed: {e}."))
}

// ---------- 3x5 bitmap font ----------

fn glyph(c: char) -> [u8; 5] {
    match c.to_ascii_uppercase() {
        '0' => [7, 5, 5, 5, 7],
        '1' => [2, 6, 2, 2, 7],
        '2' => [7, 1, 7, 4, 7],
        '3' => [7, 1, 7, 1, 7],
        '4' => [5, 5, 7, 1, 1],
        '5' => [7, 4, 7, 1, 7],
        '6' => [7, 4, 7, 5, 7],
        '7' => [7, 1, 1, 2, 2],
        '8' => [7, 5, 7, 5, 7],
        '9' => [7, 5, 7, 1, 7],
        'A' => [2, 5, 7, 5, 5],
        'B' => [6, 5, 6, 5, 6],
        'C' => [3, 4, 4, 4, 3],
        'D' => [6, 5, 5, 5, 6],
        'E' => [7, 4, 6, 4, 7],
        'F' => [7, 4, 6, 4, 4],
        'G' => [3, 4, 5, 5, 3],
        'H' => [5, 5, 7, 5, 5],
        'I' => [7, 2, 2, 2, 7],
        'J' => [1, 1, 1, 5, 2],
        'K' => [5, 5, 6, 5, 5],
        'L' => [4, 4, 4, 4, 7],
        'M' => [5, 7, 7, 5, 5],
        'N' => [6, 5, 5, 5, 5],
        'O' => [2, 5, 5, 5, 2],
        'P' => [6, 5, 6, 4, 4],
        'Q' => [2, 5, 5, 6, 3],
        'R' => [6, 5, 6, 5, 5],
        'S' => [3, 4, 2, 1, 6],
        'T' => [7, 2, 2, 2, 2],
        'U' => [5, 5, 5, 5, 7],
        'V' => [5, 5, 5, 5, 2],
        'W' => [5, 5, 7, 7, 5],
        'X' => [5, 5, 2, 5, 5],
        'Y' => [5, 5, 2, 2, 2],
        'Z' => [7, 1, 2, 4, 7],
        '-' => [0, 0, 7, 0, 0],
        '+' => [0, 2, 7, 2, 0],
        '_' => [0, 0, 0, 0, 7],
        '.' => [0, 0, 0, 0, 2],
        ':' => [0, 2, 0, 2, 0],
        '/' => [1, 1, 2, 4, 4],
        '(' => [1, 2, 2, 2, 1],
        ')' => [4, 2, 2, 2, 4],
        ' ' => [0, 0, 0, 0, 0],
        _ => [7, 5, 5, 5, 7],
    }
}

fn text_width(s: &str, px: f32) -> f32 {
    s.chars().count() as f32 * 4.0 * px
}

fn draw_text(pm: &mut Pixmap, s: &str, x: f32, y: f32, px: f32, col: (u8, u8, u8)) {
    let p = paint(col);
    for (i, c) in s.chars().enumerate() {
        let g = glyph(c);
        for (row, bits) in g.iter().enumerate() {
            for b in 0..3 {
                if bits & (4 >> b) != 0 {
                    let rx = x + (i as f32 * 4.0 + b as f32) * px;
                    let ry = y + row as f32 * px;
                    if let Some(r) = Rect::from_xywh(rx, ry, px, px) {
                        pm.fill_rect(r, &p, Transform::identity(), None);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn renders_png() {
        let d: Value = serde_json::from_str(
            r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,6]]},{"id":"R1","type":"res","pins":[[4,0],[4,6]]},{"id":"G","type":"gnd","pins":[[2,6]]}],"wires":[[0,0,4,0],[0,6,2,6],[2,6,4,6]],"labels":[{"name":"OUT","at":[4,0]}]}"#,
        )
        .unwrap();
        let png = render_png(&d, &RenderOptions::default()).unwrap();
        assert_eq!(&png[1..4], b"PNG");
        assert!(png.len() > 500);
    }
}
