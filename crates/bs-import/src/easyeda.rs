//! EasyEDA Pro readers: V2 projects (`.epro` = zip of project.json + JSON-lines `.esch` / `.esym`), local
//! projects (`.eprj` = SQLite with the same JSON-lines documents, base64 + gzip), and V3 (`.epro2`, see
//! [`crate::easyeda_v3`]). All produce the neutral [`Ir`].
//!
//! Geometry (checked against wire endpoints of real projects): 1 unit = 10 mil, y up. A symbol pin at local
//! (x, y) on a component at (X, Y) with rotation r (degrees, counter-clockwise) and mirror lands at
//! (X, Y) + mirror_x(rotate_r(x, y)); the IR stores y down, in 0.01-unit integers.
//!
//! Connectivity: wires carry their net name in a `NET` attribute (written on every wire, visible or not);
//! net names join across all pages of one schematic, like net ports (symbol type 19) and power ports (18).

use std::collections::{BTreeMap, HashMap};

use serde_json::Value;

use crate::diag::{codes, Diag};
use crate::ir::*;

/// IR integer units per EasyEDA unit.
pub const SCALE: f64 = 100.0;
/// EasyEDA unit = 10 mil = 0.254 mm.
pub const IU_PER_MM: f64 = SCALE / 0.254;

fn iu(v: f64) -> i64 {
    (v * SCALE).round() as i64
}

#[derive(Clone, Debug, Default)]
pub struct EPin {
    pub number: String,
    pub name: String,
    pub etype: String,
    pub x: f64,
    pub y: f64,
    pub rot: i32,
    pub unit: i32,
    pub nc: bool,
}

#[derive(Clone, Debug, Default)]
pub struct ESym {
    pub title: String,
    pub stype: i64,
    pub pins: Vec<EPin>,
    /// unit names ("PART" lines) -> unit index (1-based)
    pub units: HashMap<String, i32>,
    pub attrs: BTreeMap<String, String>,
    pub unit_count: i32,
}

/// A project: symbols, devices, schematics (each with ordered pages of JSON-lines text).
#[derive(Default)]
pub struct Project {
    pub name: String,
    pub symbols: HashMap<String, ESym>,
    pub symbol_titles: HashMap<String, (String, i64)>,
    pub devices: HashMap<String, (String, BTreeMap<String, String>, String)>,
    pub footprints: HashMap<String, String>,
    /// (schematic uuid, name, pages: (page name, text))
    pub schematics: Vec<(String, String, Vec<(String, String)>)>,
    pub notes: Vec<Diag>,
}

fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}
fn f(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(x) => x.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
        Value::String(x) => x == "1" || x == "true",
        _ => false,
    }
}

pub fn lines(text: &str) -> Vec<Value> {
    text.lines().filter(|l| l.trim_start().starts_with('[')).filter_map(|l| serde_json::from_str::<Value>(l).ok()).collect()
}

/// Parse an `.esym` document.
pub fn parse_symbol(text: &str, title: &str, stype_hint: i64) -> ESym {
    let mut sym = ESym { title: title.to_string(), stype: stype_hint, ..Default::default() };
    let mut unit = 1;
    let mut cur_unit_seen = false;
    let mut pin_idx: HashMap<String, usize> = HashMap::new();
    for l in lines(text) {
        let a = l.as_array().cloned().unwrap_or_default();
        match a.first().and_then(|x| x.as_str()) {
            Some("HEAD") => {
                if let Some(t) = a.get(1).and_then(|h| h.get("symbolType")).and_then(|x| x.as_i64()) {
                    sym.stype = t;
                }
            }
            Some("PART") => {
                let name = a.get(1).map(s).unwrap_or_default();
                if cur_unit_seen {
                    unit += 1;
                }
                cur_unit_seen = true;
                sym.units.insert(name, unit);
            }
            Some("PIN") => {
                let id = a.get(1).map(s).unwrap_or_default();
                let p = EPin { x: a.get(4).map(f).unwrap_or(0.0), y: a.get(5).map(f).unwrap_or(0.0), rot: a.get(7).map(f).unwrap_or(0.0).round() as i32, unit, etype: "passive".into(), ..Default::default() };
                pin_idx.insert(id, sym.pins.len());
                sym.pins.push(p);
            }
            Some("ATTR") => {
                let parent = a.get(2).map(s).unwrap_or_default();
                let key = a.get(3).map(s).unwrap_or_default();
                let val = a.get(4).map(s).unwrap_or_default();
                if let Some(&pi) = pin_idx.get(&parent) {
                    let p = &mut sym.pins[pi];
                    match key.as_str() {
                        "NAME" | "Pin Name" => p.name = val,
                        "NUMBER" | "Pin Number" => p.number = val,
                        "Pin Type" => {
                            p.etype = match val.as_str() {
                                "IN" => "input",
                                "OUT" => "output",
                                "BI" => "bidirectional",
                                "PWR" | "POWER" => "power_in",
                                _ => "passive",
                            }
                            .into()
                        }
                        "NO_CONNECT" => p.nc = true,
                        _ => {}
                    }
                } else if parent.is_empty() {
                    sym.attrs.insert(key, val);
                }
            }
            _ => {}
        }
    }
    sym.unit_count = unit;
    sym
}

/// Transform a symbol-local point (y up) by rotation (degrees CCW) and mirror; result y up.
pub fn xform(x: f64, y: f64, rot: i32, mirror: bool) -> (f64, f64) {
    let (mut rx, ry) = match rot.rem_euclid(360) {
        90 => (-y, x),
        180 => (-x, -y),
        270 => (y, -x),
        _ => (x, y),
    };
    if mirror {
        rx = -rx;
    }
    (rx, ry)
}

fn pin_side(rot: i32, crot: i32, mirror: bool) -> char {
    let (dx, dy) = match rot.rem_euclid(360) {
        90 => (0.0, 1.0),
        180 => (-1.0, 0.0),
        270 => (0.0, -1.0),
        _ => (1.0, 0.0),
    };
    let (sx, sy) = xform(dx, dy, crot, mirror);
    if sx > 0.5 {
        'l'
    } else if sx < -0.5 {
        'r'
    } else if sy > 0.5 {
        'b'
    } else {
        't'
    }
}

fn ls_max_y(comps: &[(String, Vec<Value>)]) -> f64 {
    comps.iter().map(|(_, c)| c.get(4).map(f).unwrap_or(0.0)).fold(f64::MIN, f64::max).max(0.0)
}

fn nearest_on_seg(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let l2 = dx * dx + dy * dy;
    if l2 == 0.0 {
        return a;
    }
    let t = (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / l2).clamp(0.0, 1.0);
    (a.0 + t * dx, a.1 + t * dy)
}

/// Resolve "={Manufacturer Part}" style references.
fn resolve(v: &str, attrs: &BTreeMap<String, String>) -> String {
    let t = v.trim();
    if let Some(inner) = t.strip_prefix("={").and_then(|x| x.strip_suffix('}')) {
        return attrs.get(inner).cloned().unwrap_or_default();
    }
    v.to_string()
}

/// Build the IR of schematic `which` (index into project.schematics; None = the one with most components).
pub fn to_ir(p: &Project, file: &str, format: &str, which: Option<usize>) -> Result<Ir, Vec<Diag>> {
    if p.schematics.is_empty() {
        return Err(vec![Diag::error(codes::E_IMPORT_FORMAT, format!("{file}: the EasyEDA project has no schematic."), "Open the project in EasyEDA Pro, check it has a schematic, and export it again.")]);
    }
    let idx = which.unwrap_or_else(|| {
        // the schematic with the most components
        let mut best = (0, 0usize);
        for (i, (_, _, pages)) in p.schematics.iter().enumerate() {
            let n: usize = pages.iter().map(|(_, t)| t.matches("[\"COMPONENT\"").count()).sum();
            if n > best.1 {
                best = (i, n);
            }
        }
        best.0
    });
    let (_, sch_name, pages) = &p.schematics[idx];
    let mut ir = Ir { format: format.into(), file: file.into(), title: sch_name.clone(), iu_per_mm: IU_PER_MM, iu_per_grid: iu(5.0), ..Default::default() };
    ir.notes.extend(p.notes.iter().cloned());
    if p.schematics.len() > 1 {
        let others: Vec<String> = p.schematics.iter().enumerate().filter(|(i, _)| *i != idx).map(|(_, x)| x.1.clone()).collect();
        ir.notes.push(Diag::warning(codes::W_NET, format!("{file}: the project has {} schematics. Imported '{sch_name}'. Others: {}.", p.schematics.len(), others.join(", ")), "Import again and pick another schematic if you need it (bspice import --schematic <name>)."));
    }
    // one IR sheet; pages side by side (EasyEDA net names join across pages)
    ir.sheets.push(SheetInst { path: "/".into(), file: file.into(), name: sch_name.clone(), parent: None, bbox: None });
    let mut x_off: i64 = 0;
    let mut canon: HashMap<String, String> = HashMap::new();
    let mut short_k = 0;
    for (page_name, text) in pages {
        let ls = lines(text);
        // group by parent
        let mut comps: Vec<(String, Vec<Value>)> = Vec::new();
        let mut attrs: HashMap<String, Vec<Vec<Value>>> = HashMap::new();
        let mut wires: Vec<(String, Vec<Value>)> = Vec::new();
        let mut texts: Vec<Vec<Value>> = Vec::new();
        for l in &ls {
            let a = l.as_array().cloned().unwrap_or_default();
            match a.first().and_then(|x| x.as_str()) {
                Some("COMPONENT") => comps.push((a.get(1).map(s).unwrap_or_default(), a)),
                Some("WIRE") => wires.push((a.get(1).map(s).unwrap_or_default(), a)),
                Some("ATTR") => attrs.entry(a.get(2).map(s).unwrap_or_default()).or_default().push(a),
                Some("TEXT") => texts.push(a),
                _ => {}
            }
        }
        // page extent for the side-by-side layout
        let mut minx = f64::MAX;
        let mut maxx = f64::MIN;
        for (_, c) in &comps {
            let x = c.get(3).map(f).unwrap_or(0.0);
            minx = minx.min(x);
            maxx = maxx.max(x);
        }
        for (_, w) in &wires {
            for poly in w.get(2).and_then(|g| g.as_array()).cloned().unwrap_or_default() {
                for (k, v) in poly.as_array().cloned().unwrap_or_default().iter().enumerate() {
                    if k % 2 == 0 {
                        minx = minx.min(f(v));
                        maxx = maxx.max(f(v));
                    }
                }
            }
        }
        if minx == f64::MAX {
            continue;
        }
        let dx = x_off as f64 - minx;
        // snap the page offset to the 5-unit grid
        let dx = (dx / 5.0).round() * 5.0;
        x_off = (maxx + dx + 100.0) as i64;
        ir.meta.entry("pages".into()).or_default().push_str(&format!("{page_name};"));
        let pt = |x: f64, y: f64| -> Pt { (iu(x + dx), iu(-y)) };
        // drawing: text, rectangles, polylines, circles (page name as a caption)
        ir.graphics.push((0, Graphic { kind: "text".into(), pts: vec![(iu(minx + dx) as f64, iu(-(ls_max_y(&comps) + 40.0)) as f64)], text: format!("Page: {page_name}"), size: iu(12.0) as f64 }));
        for l in &ls {
            let a = l.as_array().cloned().unwrap_or_default();
            let gpt = |x: f64, y: f64| -> (f64, f64) { (iu(x + dx) as f64, iu(-y) as f64) };
            let g = match a.first().and_then(|x| x.as_str()) {
                Some("TEXT") => {
                    let txt = a.get(5).map(s).unwrap_or_default();
                    if txt.trim().is_empty() {
                        None
                    } else {
                        Some(Graphic { kind: "text".into(), pts: vec![gpt(a.get(2).map(f).unwrap_or(0.0), a.get(3).map(f).unwrap_or(0.0))], text: txt, size: iu(8.0) as f64 })
                    }
                }
                Some("RECT") => Some(Graphic { kind: "rect".into(), pts: vec![gpt(a.get(2).map(f).unwrap_or(0.0), a.get(3).map(f).unwrap_or(0.0)), gpt(a.get(4).map(f).unwrap_or(0.0), a.get(5).map(f).unwrap_or(0.0))], text: String::new(), size: 0.0 }),
                Some("CIRCLE") => Some(Graphic { kind: "circle".into(), pts: vec![gpt(a.get(2).map(f).unwrap_or(0.0), a.get(3).map(f).unwrap_or(0.0))], text: String::new(), size: iu(a.get(4).map(f).unwrap_or(0.0)) as f64 }),
                Some("POLY") => {
                    let v: Vec<f64> = a.get(2).and_then(|x| x.as_array()).cloned().unwrap_or_default().iter().map(f).collect();
                    let pts: Vec<(f64, f64)> = v.chunks(2).filter(|c| c.len() == 2).map(|c| gpt(c[0], c[1])).collect();
                    if pts.len() >= 2 {
                        Some(Graphic { kind: "polyline".into(), pts, text: String::new(), size: 0.0 })
                    } else {
                        None
                    }
                }
                _ => None,
            };
            if let Some(g) = g {
                ir.graphics.push((0, g));
            }
        }
        for t in &texts {
            let txt = t.get(5).map(s).unwrap_or_default();
            if !txt.trim().is_empty() && txt.trim_start().starts_with('.') {
                let e = ir.meta.entry("spice_directives".into()).or_default();
                e.push_str(txt.trim());
                e.push('\n');
            }
        }
        ir.meta.entry(format!("page_label:{}", page_name)).or_insert_with(|| format!("{},{}", iu(dx + minx), 0));
        // wires and their nets
        for (wid, w) in &wires {
            let net_attr = attrs.get(wid).and_then(|v| v.iter().find(|a| a.get(3).map(s).as_deref() == Some("NET")).cloned());
            let net = net_attr.as_ref().map(|a| a.get(4).map(s).unwrap_or_default());
            let net = net.filter(|n| !n.trim().is_empty() && !n.starts_with('$')).map(|n| {
                // one spelling per name (EasyEDA names are case-insensitive)
                canon.entry(n.to_lowercase()).or_insert(n).clone()
            });
            // a visible NET attribute is the user's net label: keep it as a label on the nearest wire point
            if let (Some(n), Some(a)) = (&net, &net_attr) {
                if a.get(6).map(truthy).unwrap_or(false) {
                    let (ax, ay) = (a.get(7).map(f).unwrap_or(0.0), a.get(8).map(f).unwrap_or(0.0));
                    let mut best: Option<(f64, (f64, f64))> = None;
                    for poly in w.get(2).and_then(|g| g.as_array()).cloned().unwrap_or_default() {
                        let v: Vec<f64> = poly.as_array().cloned().unwrap_or_default().iter().map(f).collect();
                        let pts: Vec<(f64, f64)> = v.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0], c[1])).collect();
                        for seg in pts.windows(2) {
                            let q = nearest_on_seg((ax, ay), seg[0], seg[1]);
                            let d = (q.0 - ax).powi(2) + (q.1 - ay).powi(2);
                            if best.map(|b| d < b.0).unwrap_or(true) {
                                best = Some((d, q));
                            }
                        }
                        if pts.len() == 1 {
                            best = Some((0.0, pts[0]));
                        }
                    }
                    if let Some((_, q)) = best {
                        // snap to the 5-unit grid along the wire
                        let q = ((q.0 / 5.0).round() * 5.0, (q.1 / 5.0).round() * 5.0);
                        ir.labels.push(Label { sheet: 0, name: n.clone(), kind: LabelKind::Local, at: pt(q.0, q.1) });
                    }
                }
            }
            for poly in w.get(2).and_then(|g| g.as_array()).cloned().unwrap_or_default() {
                let v: Vec<f64> = poly.as_array().cloned().unwrap_or_default().iter().map(f).collect();
                let pts: Vec<Pt> = v.chunks(2).filter(|c| c.len() == 2).map(|c| pt(c[0], c[1])).collect();
                if pts.len() == 1 {
                    ir.wires.push(Wire { sheet: 0, a: pts[0], b: pts[0], net: net.clone() });
                }
                for seg in pts.windows(2) {
                    ir.wires.push(Wire { sheet: 0, a: seg[0], b: seg[1], net: net.clone() });
                }
            }
        }
        // components
        for (cid, c) in &comps {
            let unit_name = c.get(2).map(s).unwrap_or_default();
            let x = c.get(3).map(f).unwrap_or(0.0);
            let y = c.get(4).map(f).unwrap_or(0.0);
            let rot = c.get(5).map(f).unwrap_or(0.0).round() as i32;
            let mirror = c.get(6).map(truthy).unwrap_or(false);
            let mut cattr: BTreeMap<String, String> = BTreeMap::new();
            for a in attrs.get(cid).cloned().unwrap_or_default() {
                cattr.insert(a.get(3).map(s).unwrap_or_default(), a.get(4).map(s).unwrap_or_default());
            }
            let dev_id = cattr.get("Device").cloned().unwrap_or_default();
            let (dev_title, dev_attrs, dev_desc) = p.devices.get(&dev_id).cloned().unwrap_or_default();
            let sym_id = cattr.get("Symbol").filter(|v| !v.is_empty()).cloned().or_else(|| dev_attrs.get("Symbol").cloned()).unwrap_or_default();
            let Some(sym) = p.symbols.get(&sym_id) else {
                if !sym_id.is_empty() {
                    ir.notes.push(Diag::warning(codes::E_IMPORT_MISSING, format!("{file} page '{page_name}': component {} uses symbol {sym_id}, which is not in the project. Skipped.", cattr.get("Designator").cloned().unwrap_or(cid.clone())), "Save the project in EasyEDA Pro (it embeds used symbols) and export again."));
                }
                continue;
            };
            if sym.pins.is_empty() {
                continue; // frames, logos
            }
            let mut fields: BTreeMap<String, String> = sym.attrs.clone();
            for (k, v) in &dev_attrs {
                fields.insert(k.clone(), v.clone());
            }
            for (k, v) in &cattr {
                if !v.is_empty() {
                    fields.insert(k.clone(), v.clone());
                }
            }
            let resolved: BTreeMap<String, String> = fields.iter().map(|(k, v)| (k.clone(), resolve(v, &fields))).collect();
            let fields = resolved;
            let unit = sym.units.get(&unit_name).copied().unwrap_or(1);
            let mut reference = fields.get("Designator").cloned().unwrap_or_default();
            if sym.stype == 22 && reference.is_empty() {
                short_k += 1;
                reference = format!("SH{short_k}");
            }
            let mut pins = Vec::new();
            let mut lib_pins = Vec::new();
            for ep in &sym.pins {
                lib_pins.push(LibPin { number: ep.number.clone(), name: ep.name.clone(), unit: ep.unit, etype: ep.etype.clone() });
                if ep.unit != unit && sym.unit_count > 1 {
                    continue;
                }
                let (ox, oy) = xform(ep.x, ep.y, rot, mirror);
                pins.push(SymPin { number: ep.number.clone(), name: ep.name.clone(), etype: if sym.stype == 18 { "power_in".into() } else { ep.etype.clone() }, at: pt(x + ox, y + oy), hidden: false, side: pin_side(ep.rot, rot, mirror) });
            }
            let value = fields.get("Value").cloned().filter(|v| !v.is_empty()).or_else(|| fields.get("Name").cloned().filter(|v| !v.is_empty())).or_else(|| fields.get("Manufacturer Part").cloned()).unwrap_or_default();
            let footprint = fields.get("Supplier Footprint").cloned().or_else(|| fields.get("Footprint").and_then(|f| p.footprints.get(f).cloned())).unwrap_or_default();
            match sym.stype {
                18 => {
                    // power port: global net
                    let net = cattr.get("Global Net Name").filter(|v| !v.is_empty()).cloned().or_else(|| dev_attrs.get("Global Net Name").filter(|v| !v.is_empty()).cloned()).or_else(|| sym.attrs.get("Global Net Name").cloned()).unwrap_or_else(|| sym.title.clone());
                    let mut fl = fields.clone();
                    fl.insert("BS.PowerNet".into(), net.clone());
                    ir.syms.push(Sym { sheet: 0, reference: format!("#PWR_{cid}"), unit: 1, unit_count: 1, lib_id: format!("EasyEDA:{}", sym.title), value: net, fields: fl, at: pt(x, y), rot, pins, lib_pins, power: Some(PowerKind::Global), in_sim: true, src_id: cid.clone(), ..Default::default() });
                }
                19 => {
                    // net port: global label at each pin
                    let net = cattr.get("Name").filter(|v| !v.is_empty()).cloned().or_else(|| dev_attrs.get("Name").cloned()).unwrap_or_default();
                    if !net.is_empty() {
                        for pn in &pins {
                            ir.labels.push(Label { sheet: 0, name: net.clone(), kind: LabelKind::Global, at: pn.at });
                        }
                    }
                }
                20 => {
                    ir.notes.push(Diag::warning(codes::W_NET, format!("{file} page '{page_name}': hierarchical sheet symbol {} is not imported (EasyEDA Pro hierarchy is not supported yet). Nets through it rely on matching net names.", fields.get("Designator").cloned().unwrap_or(cid.clone())), "Use net ports with the same names on both levels."));
                }
                _ => {
                    let lib_id = if !dev_title.is_empty() { dev_title.clone() } else { sym.title.clone() };
                    let in_sim = fields.get("Add into BOM").map(|v| v != "no").unwrap_or(true) || true;
                    let mut fl = fields.clone();
                    if !dev_desc.is_empty() {
                        fl.entry("Description".into()).or_insert(dev_desc.clone());
                    }
                    if sym.stype == 22 {
                        fl.insert("BS.Short".into(), "1".into());
                    }
                    ir.syms.push(Sym {
                        sheet: 0,
                        reference,
                        unit,
                        unit_count: sym.unit_count.max(1),
                        lib_id: if sym.stype == 22 { format!("NetTie:{lib_id}") } else { lib_id },
                        value,
                        footprint,
                        description: fl.get("Description").cloned().unwrap_or_default(),
                        keywords: String::new(),
                        fields: fl,
                        at: pt(x, y),
                        rot,
                        mirror_x: false,
                        mirror_y: mirror,
                        pins,
                        lib_pins,
                        power: None,
                        in_sim,
                        dnp: false,
                        src_id: cid.clone(),
                    });
                }
            }
        }
    }
    Ok(ir)
}

// --------------------------------------------------------------------------------------------- containers

/// V2 `.epro`: zip entries -> project.
pub fn project_from_zip(entries: &[(String, Vec<u8>)]) -> Result<Project, String> {
    let get = |n: &str| entries.iter().find(|(k, _)| k == n).map(|(_, v)| v);
    let pj = get("project.json").ok_or("no project.json")?;
    let v: Value = serde_json::from_slice(pj).map_err(|e| format!("project.json is not valid JSON: {e}"))?;
    let mut p = Project::default();
    fill_project_meta(&mut p, &v);
    for (uuid, (title, stype)) in p.symbol_titles.clone() {
        if let Some(b) = get(&format!("SYMBOL/{uuid}.esym")) {
            p.symbols.insert(uuid.clone(), parse_symbol(&String::from_utf8_lossy(b), &title, stype));
        }
    }
    if let Some(sch) = v.get("schematics").and_then(|x| x.as_object()) {
        for (suuid, sv) in sch {
            let name = sv.get("name").map(s).unwrap_or_default();
            let mut pages = Vec::new();
            for sh in sv.get("sheets").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
                let id = sh.get("id").map(s).unwrap_or_default();
                let pname = sh.get("name").map(s).unwrap_or_default();
                if let Some(b) = get(&format!("SHEET/{suuid}/{id}.esch")) {
                    pages.push((pname, String::from_utf8_lossy(b).into_owned()));
                }
            }
            p.schematics.push((suuid.clone(), name, pages));
        }
    }
    Ok(p)
}

fn fill_project_meta(p: &mut Project, v: &Value) {
    if let Some(sy) = v.get("symbols").and_then(|x| x.as_object()) {
        for (k, x) in sy {
            p.symbol_titles.insert(k.clone(), (x.get("title").map(s).unwrap_or_default(), x.get("type").and_then(|t| t.as_i64()).unwrap_or(2)));
        }
    }
    if let Some(dv) = v.get("devices").and_then(|x| x.as_object()) {
        for (k, x) in dv {
            let mut attrs = BTreeMap::new();
            if let Some(a) = x.get("attributes").and_then(|a| a.as_object()) {
                for (ak, av) in a {
                    attrs.insert(ak.clone(), s(av));
                }
            }
            p.devices.insert(k.clone(), (x.get("title").map(s).unwrap_or_default(), attrs, x.get("description").map(s).unwrap_or_default()));
        }
    }
    if let Some(fp) = v.get("footprints").and_then(|x| x.as_object()) {
        for (k, x) in fp {
            p.footprints.insert(k.clone(), x.get("title").map(s).unwrap_or_default());
        }
    }
}

fn b64(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut buf = 0u32;
    let mut n = 0;
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        } as u32;
        buf = (buf << 6) | v;
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((buf >> n) as u8);
            buf &= (1 << n) - 1;
        }
    }
    Some(out)
}

fn gunzip(b: &[u8]) -> Option<Vec<u8>> {
    if b.len() < 18 || b[0] != 0x1f || b[1] != 0x8b {
        return None;
    }
    let flg = b[3];
    let mut i = 10;
    if flg & 4 != 0 {
        let xlen = b[i] as usize | (b[i + 1] as usize) << 8;
        i += 2 + xlen;
    }
    if flg & 8 != 0 {
        while i < b.len() && b[i] != 0 {
            i += 1;
        }
        i += 1;
    }
    if flg & 16 != 0 {
        while i < b.len() && b[i] != 0 {
            i += 1;
        }
        i += 1;
    }
    if flg & 2 != 0 {
        i += 2;
    }
    miniz_oxide::inflate::decompress_to_vec_with_limit(b.get(i..b.len().saturating_sub(8))?, crate::zip::MAX_ENTRY).ok()
}

/// `dataStr` of an .eprj row: "base64" + base64(gzip(text)), or plain text.
pub fn data_str(v: &str) -> String {
    if let Some(r) = v.strip_prefix("base64") {
        if let Some(bytes) = b64(r) {
            if let Some(t) = gunzip(&bytes) {
                return String::from_utf8_lossy(&t).into_owned();
            }
            return String::from_utf8_lossy(&bytes).into_owned();
        }
    }
    v.to_string()
}

/// Local project `.eprj` (SQLite).
pub fn project_from_eprj(bytes: &[u8]) -> Result<Project, String> {
    use crate::sqlite::Db;
    let db = Db::open(bytes)?;
    let mut p = Project::default();
    // devices + attributes
    let mut dev_attrs: HashMap<String, BTreeMap<String, String>> = HashMap::new();
    if db.tables.contains_key("attributes") {
        for r in db.rows("attributes")? {
            let du = r.get("device_uuid").map(|v| v.as_string()).unwrap_or_default();
            dev_attrs.entry(du).or_default().insert(r.get("key").map(|v| v.as_string()).unwrap_or_default(), r.get("value").map(|v| v.as_string()).unwrap_or_default());
        }
    }
    if db.tables.contains_key("devices") {
        for r in db.rows("devices")? {
            let u = r.get("uuid").map(|v| v.as_string()).unwrap_or_default();
            let t = r.get("title").map(|v| v.as_string()).unwrap_or_default();
            let d = r.get("description").map(|v| v.as_string()).unwrap_or_default();
            p.devices.insert(u.clone(), (t, dev_attrs.remove(&u).unwrap_or_default(), d));
        }
    }
    // symbols and footprint titles (docType 4). A symbol is any other docType: 2 a part, 18 a power port (ground, +5V),
    // 19 a net port, 20 a sheet symbol or a drawing frame, 22 a short; as in an .epro, whose project.json lists them all.
    // Only docType 2 was read here, so every power and net port of an .eprj / .eprj2 was dropped as "not in the
    // project": no ground, and nets joined by ports fell apart (HX3 round 2)
    for r in db.rows("components")? {
        let u = r.get("uuid").map(|v| v.as_string()).unwrap_or_default();
        let dt = r.get("docType").and_then(|v| v.int()).unwrap_or(0);
        let title = r.get("display_title").map(|v| v.as_string()).filter(|s| !s.is_empty()).or_else(|| r.get("title").map(|v| v.as_string())).unwrap_or_default();
        if matches!(dt, 2 | 18 | 19 | 20 | 22) {
            let text = data_str(&r.get("dataStr").map(|v| v.as_string()).unwrap_or_default());
            p.symbols.insert(u.clone(), parse_symbol(&text, &title, dt));
        } else if dt == 4 {
            p.footprints.insert(u, title);
        }
    }
    // schematics and their pages
    let mut sch: Vec<(String, String, String)> = Vec::new();
    if db.tables.contains_key("schematics") {
        for r in db.rows("schematics")? {
            sch.push((r.get("uuid").map(|v| v.as_string()).unwrap_or_default(), r.get("display_name").map(|v| v.as_string()).filter(|s| !s.is_empty()).or_else(|| r.get("name").map(|v| v.as_string())).unwrap_or_default(), r.get("sort").map(|v| v.as_string()).unwrap_or_default()));
        }
    }
    let mut pages: HashMap<String, Vec<(i64, String, String)>> = HashMap::new();
    for r in db.rows("documents")? {
        if r.get("docType").and_then(|v| v.int()) != Some(1) {
            continue;
        }
        let su = r.get("schematic_uuid").map(|v| v.as_string()).unwrap_or_default();
        let id = r.get("sheet_id").and_then(|v| v.int()).unwrap_or(1);
        let name = r.get("display_title").map(|v| v.as_string()).filter(|s| !s.is_empty()).or_else(|| r.get("title").map(|v| v.as_string())).unwrap_or_default();
        let text = data_str(&r.get("dataStr").map(|v| v.as_string()).unwrap_or_default());
        pages.entry(su).or_default().push((id, name, text));
    }
    if sch.is_empty() {
        for k in pages.keys() {
            sch.push((k.clone(), k.clone(), String::new()));
        }
    }
    for (u, name, _) in sch {
        let mut pg = pages.remove(&u).unwrap_or_default();
        pg.sort_by_key(|x| x.0);
        p.schematics.push((u, name, pg.into_iter().map(|(_, n, t)| (n, t)).collect()));
    }
    if let Some(r) = db.rows("projects").ok().and_then(|v| v.into_iter().next()) {
        p.name = r.get("name").map(|v| v.as_string()).unwrap_or_default();
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn base64_gzip_roundtrip_header() {
        assert_eq!(b64("aGVsbG8=").unwrap(), b"hello");
    }
    #[test]
    fn transform() {
        assert_eq!(xform(-20.0, 0.0, 0, false), (-20.0, 0.0));
        assert_eq!(xform(-20.0, 0.0, 90, false), (0.0, -20.0));
        assert_eq!(xform(-20.0, 0.0, 0, true), (20.0, 0.0));
        assert_eq!(pin_side(0, 0, false), 'l');
        assert_eq!(pin_side(270, 0, false), 't');
    }
}
