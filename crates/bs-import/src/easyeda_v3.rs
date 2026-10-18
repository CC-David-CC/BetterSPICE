//! EasyEDA (JLCEDA) Pro V3 projects (`.epro2`): a zip of `project2.json` and `.epru` documents. Each `.epru`
//! is an append-only log: one record per line, `{"type","id","ticket"}||{fields}`; a `DOCHEAD` record starts a
//! document (`docType` SCH, SCH_PAGE, SYMBOL, DEVICE, FOOTPRINT...). Replaying keeps, per id, the record with the
//! highest ticket; an empty field object is a deletion.
//!
//! V3 coordinates are y down (V2 is y up). The rows are converted into the V2 model ([`crate::easyeda`]) with y
//! negated, so both versions share one reader, one transform and one netlister.

use std::collections::{BTreeMap, HashMap};

use serde_json::{json, Value};

use crate::easyeda::{EPin, ESym, Project};

#[derive(Clone, Debug, Default)]
pub struct Row {
    pub ty: String,
    pub id: String,
    pub ticket: i64,
    pub inner: Value,
}

#[derive(Clone, Debug, Default)]
pub struct Doc {
    pub doc_type: String,
    pub uuid: String,
    pub head: Value,
    pub rows: Vec<Row>,
}

impl Doc {
    pub fn meta(&self) -> Option<&Value> {
        self.rows.iter().find(|r| r.ty == "META").map(|r| &r.inner)
    }
    fn meta_str(&self, k: &str) -> String {
        self.meta().and_then(|m| m.get(k)).map(vs).filter(|s| !s.is_empty()).or_else(|| self.head.get(k).map(vs)).unwrap_or_default()
    }
}

fn vs(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => String::new(),
        x => x.to_string(),
    }
}
fn vf(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}
fn vb(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0) != 0.0,
        Some(Value::String(s)) => s == "1" || s == "true",
        _ => false,
    }
}

/// Replay one `.epru` stream into documents.
pub fn parse_epru(text: &str) -> Result<Vec<Doc>, String> {
    let mut docs: Vec<Doc> = Vec::new();
    let mut cur: Option<(Doc, HashMap<String, usize>)> = None;
    let flush = |cur: &mut Option<(Doc, HashMap<String, usize>)>, docs: &mut Vec<Doc>| {
        if let Some((mut d, _)) = cur.take() {
            d.rows.retain(|r| !r.inner.is_null() && r.inner.as_object().map(|o| !o.is_empty()).unwrap_or(true));
            docs.push(d);
        }
    };
    for (ln, raw) in text.lines().enumerate() {
        let line = raw.trim_end_matches('\r');
        let Some(sep) = line.find("||") else { continue };
        let outer: Value = serde_json::from_str(&line[..sep]).map_err(|e| format!("line {}: bad record header: {e}", ln + 1))?;
        // records may end with one '|' terminator
        let mut inner_s = &line[sep + 2..];
        if let Some(x) = inner_s.strip_suffix('|') {
            inner_s = x;
        }
        let inner: Value = if inner_s.trim().is_empty() { Value::Null } else { serde_json::from_str(inner_s).map_err(|e| format!("line {}: bad record fields: {e}", ln + 1))? };
        let ty = outer.get("type").map(vs).unwrap_or_default();
        if ty == "DOCHEAD" {
            flush(&mut cur, &mut docs);
            let d = Doc { doc_type: inner.get("docType").map(vs).unwrap_or_default(), uuid: inner.get("uuid").map(vs).unwrap_or_default(), head: inner, rows: vec![] };
            cur = Some((d, HashMap::new()));
            continue;
        }
        let Some((d, idx)) = cur.as_mut() else { return Err(format!("line {}: record before the first DOCHEAD", ln + 1)) };
        let id = outer.get("id").map(vs).unwrap_or_default();
        let ticket = outer.get("ticket").and_then(|t| t.as_i64()).unwrap_or(0);
        let key = if id.is_empty() { format!("__line_{ln}") } else { id.clone() };
        let row = Row { ty, id, ticket, inner };
        match idx.get(&key) {
            Some(&i) => {
                if row.ticket >= d.rows[i].ticket {
                    d.rows[i] = row;
                }
            }
            None => {
                idx.insert(key, d.rows.len());
                d.rows.push(row);
            }
        }
    }
    flush(&mut cur, &mut docs);
    Ok(docs)
}

fn symbol_from_doc(d: &Doc) -> ESym {
    let mut sym = ESym { title: d.meta_str("title"), stype: d.meta().and_then(|m| m.get("docType")).and_then(|x| x.as_i64()).unwrap_or(2), ..Default::default() };
    let mut unit = 0;
    for r in d.rows.iter().filter(|r| r.ty == "PART") {
        unit += 1;
        sym.units.insert(r.id.clone(), unit);
        let t = r.inner.get("title").map(vs).unwrap_or_default();
        if !t.is_empty() {
            sym.units.insert(t, unit);
        }
    }
    sym.unit_count = unit.max(1);
    let mut pins: HashMap<String, usize> = HashMap::new();
    for r in d.rows.iter().filter(|r| r.ty == "PIN") {
        let pid = r.inner.get("partId").map(vs).unwrap_or_default();
        let u = sym.units.get(&pid).copied().unwrap_or(1);
        pins.insert(r.id.clone(), sym.pins.len());
        sym.pins.push(EPin { x: vf(r.inner.get("x")), y: -vf(r.inner.get("y")), rot: vf(r.inner.get("rotation")).round() as i32, unit: u, etype: "passive".into(), ..Default::default() });
    }
    for r in d.rows.iter().filter(|r| r.ty == "ATTR") {
        let parent = r.inner.get("parentId").map(vs).unwrap_or_default();
        let key = r.inner.get("key").map(vs).unwrap_or_default();
        let val = r.inner.get("value").map(vs).unwrap_or_default();
        if let Some(&pi) = pins.get(&parent) {
            let p = &mut sym.pins[pi];
            match key.as_str() {
                "NAME" | "Pin Name" => p.name = val,
                "NUMBER" | "Pin Number" => p.number = val,
                "Pin Type" => {
                    p.etype = match val.as_str() {
                        "IN" => "input",
                        "OUT" => "output",
                        "BI" => "bidirectional",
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
    sym
}

/// A page as V2 JSON lines (y negated) so the V2 reader handles it.
fn page_to_v2(d: &Doc) -> String {
    let mut out = String::new();
    let mut lines_by_group: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for r in d.rows.iter().filter(|r| r.ty == "LINE") {
        let g = r.inner.get("lineGroup").map(vs).unwrap_or_default();
        if g.is_empty() {
            continue;
        }
        let e = lines_by_group.entry(g).or_default();
        e.extend([vf(r.inner.get("startX")), -vf(r.inner.get("startY")), vf(r.inner.get("endX")), -vf(r.inner.get("endY"))]);
    }
    for r in &d.rows {
        let v = match r.ty.as_str() {
            "COMPONENT" => json!(["COMPONENT", r.id, r.inner.get("partId").map(vs).unwrap_or_default(), vf(r.inner.get("x")), -vf(r.inner.get("y")), vf(r.inner.get("rotation")), vb(r.inner.get("isMirror")), {}, 0]),
            "ATTR" => json!(["ATTR", r.id, r.inner.get("parentId").map(vs).unwrap_or_default(), r.inner.get("key").map(vs).unwrap_or_default(), r.inner.get("value").cloned().unwrap_or(Value::Null), vb(r.inner.get("keyVisible")), vb(r.inner.get("valueVisible")), vf(r.inner.get("x")), -vf(r.inner.get("y")), vf(r.inner.get("rotation")), Value::Null, 0]),
            "WIRE" => {
                let pts = lines_by_group.get(&r.id).cloned().unwrap_or_default();
                // each LINE row is its own segment: emit them as separate polylines
                let segs: Vec<Value> = pts.chunks(4).map(|c| json!(c)).collect();
                json!(["WIRE", r.id, segs, Value::Null, 0])
            }
            "TEXT" => json!(["TEXT", r.id, vf(r.inner.get("x")), -vf(r.inner.get("y")), vf(r.inner.get("rotation")), r.inner.get("content").map(vs).unwrap_or_default(), Value::Null]),
            _ => continue,
        };
        out.push_str(&v.to_string());
        out.push('\n');
    }
    out
}

/// `.epro2` zip entries -> project.
pub fn project_from_zip(entries: &[(String, Vec<u8>)]) -> Result<Project, String> {
    let mut docs: Vec<Doc> = Vec::new();
    for (n, b) in entries {
        if n.to_ascii_lowercase().ends_with(".epru") {
            docs.extend(parse_epru(&String::from_utf8_lossy(b)).map_err(|e| format!("{n}: {e}"))?);
        }
    }
    if docs.is_empty() {
        return Err("no .epru documents in the archive (not an EasyEDA Pro V3 project)".into());
    }
    let mut p = Project::default();
    for d in docs.iter().filter(|d| d.doc_type == "SYMBOL") {
        let s = symbol_from_doc(d);
        p.symbol_titles.insert(d.uuid.clone(), (s.title.clone(), s.stype));
        p.symbols.insert(d.uuid.clone(), s);
    }
    for d in docs.iter().filter(|d| d.doc_type == "DEVICE") {
        let mut attrs = BTreeMap::new();
        if let Some(a) = d.meta().and_then(|m| m.get("attributes")).and_then(|a| a.as_object()) {
            for (k, v) in a {
                attrs.insert(k.clone(), vs(v));
            }
        }
        p.devices.insert(d.uuid.clone(), (d.meta_str("title"), attrs, d.meta_str("description")));
    }
    for d in docs.iter().filter(|d| d.doc_type == "FOOTPRINT") {
        p.footprints.insert(d.uuid.clone(), d.meta_str("title"));
    }
    // devices may also live in project2.json
    if let Some((_, b)) = entries.iter().find(|(n, _)| n.rsplit('/').next().unwrap_or(n).eq_ignore_ascii_case("project2.json")) {
        if let Ok(v) = serde_json::from_slice::<Value>(b) {
            if let Some(dv) = v.get("devices").and_then(|x| x.as_object()) {
                for (k, x) in dv {
                    if p.devices.contains_key(k) {
                        continue;
                    }
                    let mut attrs = BTreeMap::new();
                    if let Some(a) = x.get("attributes").and_then(|a| a.as_object()) {
                        for (ak, av) in a {
                            attrs.insert(ak.clone(), vs(av));
                        }
                    }
                    p.devices.insert(k.clone(), (x.get("title").map(vs).unwrap_or_default(), attrs, x.get("description").map(vs).unwrap_or_default()));
                }
            }
        }
    }
    // schematics and their pages (ordered by zIndex, then file order)
    let mut pages: BTreeMap<String, Vec<(i64, usize, String, String)>> = BTreeMap::new();
    for (k, d) in docs.iter().enumerate().filter(|(_, d)| d.doc_type == "SCH_PAGE") {
        let sch = d.meta_str("schematic");
        let z = d.meta().and_then(|m| m.get("zIndex")).and_then(|x| x.as_i64()).unwrap_or(0);
        pages.entry(sch).or_default().push((z, k, d.meta_str("title"), page_to_v2(d)));
    }
    let mut names: HashMap<String, String> = HashMap::new();
    for d in docs.iter().filter(|d| d.doc_type == "SCH") {
        names.insert(d.uuid.clone(), d.meta_str("title"));
    }
    for (sch, mut pg) in pages {
        pg.sort_by_key(|x| (x.0, x.1));
        let name = names.get(&sch).cloned().unwrap_or_else(|| sch.clone());
        p.schematics.push((sch, name, pg.into_iter().map(|(_, _, n, t)| (n, t)).collect()));
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replay_keeps_highest_ticket_and_drops_deleted() {
        let log = "{\"type\":\"DOCHEAD\"}||{\"docType\":\"SCH_PAGE\",\"uuid\":\"p1\"}\n\
                   {\"type\":\"META\",\"id\":\"m\",\"ticket\":1}||{\"title\":\"Page 1\",\"schematic\":\"s1\"}\n\
                   {\"type\":\"COMPONENT\",\"id\":\"c1\",\"ticket\":1}||{\"partId\":\"R.1\",\"x\":10,\"y\":20}\n\
                   {\"type\":\"COMPONENT\",\"id\":\"c1\",\"ticket\":3}||{\"partId\":\"R.1\",\"x\":30,\"y\":20}\n\
                   {\"type\":\"COMPONENT\",\"id\":\"c2\",\"ticket\":1}||{\"partId\":\"R.1\",\"x\":0,\"y\":0}\n\
                   {\"type\":\"COMPONENT\",\"id\":\"c2\",\"ticket\":2}||\n";
        let docs = parse_epru(log).unwrap();
        assert_eq!(docs.len(), 1);
        let comps: Vec<&Row> = docs[0].rows.iter().filter(|r| r.ty == "COMPONENT").collect();
        assert_eq!(comps.len(), 1);
        assert_eq!(comps[0].inner["x"], 30);
        assert_eq!(docs[0].meta_str("title"), "Page 1");
    }
}
