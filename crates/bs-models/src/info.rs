//! Key figures of a vendor model (`bspice models info`, the `model_info` tool, the desktop app's bench on demand).
//!
//! The same table as the UI (`ui/src/panels/library/key-figures.json`, read by `keyfigures.ts`) says which figures a kind has
//! and where each number comes from: a stored bench result (`model-status` `m`), a model parameter (`model-params`), a
//! calculation on the bench results, or the maker's datasheet (`datasheet-figures.json`). `ui/tests/keyfigures.test.mjs`
//! writes golden lines from the TypeScript reader, `info::tests` checks that this reader writes the same ones.
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

use crate::catalog::Catalog;

const SPEC: &str = include_str!("../../../ui/src/panels/library/key-figures.json");
const SHEETS: &str = include_str!("../../../ui/src/panels/library/datasheet-figures.json");

fn spec() -> &'static Value {
    static S: OnceLock<Value> = OnceLock::new();
    S.get_or_init(|| serde_json::from_str(SPEC).expect("key-figures.json"))
}
fn sheets() -> &'static Value {
    static S: OnceLock<Value> = OnceLock::new();
    S.get_or_init(|| serde_json::from_str(SHEETS).expect("datasheet-figures.json"))
}

/// Kinds that have key figures.
pub fn figure_kinds() -> Vec<String> {
    spec()["kinds"].as_object().map(|o| o.keys().filter(|k| !["mosfet", "bjt", "diodes"].contains(&k.as_str())).cloned().collect()).unwrap_or_default()
}

// ---------- writing numbers (as ui/src/shell/format.ts eng) ----------
const PREFIX: [(f64, &str); 10] = [(1e12, "T"), (1e9, "G"), (1e6, "M"), (1e3, "k"), (1.0, ""), (1e-3, "m"), (1e-6, "\u{b5}"), (1e-9, "n"), (1e-12, "p"), (1e-15, "f")];
const NO_PREFIX: [&str; 9] = ["dB", "dBV", "dBA", "dBm", "\u{b0}", "deg", "%", "\u{b0}C", "\u{b0}C/W"];

/// JavaScript `Number.prototype.toPrecision(d)` for the ranges used here (a value that would print in exponent form is written
/// without decimals, as the callers do), with trailing zeros kept (the callers trim them).
fn to_precision(x: f64, d: usize) -> String {
    if x == 0.0 {
        return format!("{:.*}", d - 1, 0.0);
    }
    let r = format!("{:.*e}", d - 1, x);
    // rounding may have carried into the next decade (9.996 -> 1.00e1)
    let e = r.split('e').nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(0);
    if e >= d as i32 {
        return format!("{:.0}", x);
    }
    let dec = (d as i32 - 1 - e).max(0) as usize;
    format!("{:.*}", dec, x)
}

fn trim_zeros(s: &str) -> String {
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s.to_string()
    }
}

/// `String(Number(x.toPrecision(3)))`
fn plain(x: f64, digits: usize) -> String {
    let s = trim_zeros(&to_precision(x, digits));
    if s == "-0" {
        "0".into()
    } else {
        s
    }
}

/// A value with its SI prefix and unit, three significant digits.
pub fn eng(v: f64, unit: &str, digits: usize) -> String {
    if !v.is_finite() {
        return "\u{2013}".into();
    }
    if NO_PREFIX.contains(&unit) {
        let a = v.abs();
        let d = if a >= 100.0 { 0 } else if a >= 10.0 { 1 } else { 2 };
        let s = trim_zeros(&format!("{:.*}", d, v));
        let s = if s == "-0" { "0".to_string() } else { s };
        return format!("{s}{}{unit}", if unit == "\u{b0}" || unit == "%" { "" } else { " " });
    }
    let a = v.abs();
    if a < 1e-15 {
        return format!("0 {unit}");
    }
    for (m, p) in PREFIX {
        if a >= m * 0.9995 {
            return format!("{} {p}{unit}", trim_zeros(&to_precision(v / m, digits)));
        }
    }
    format!("{} f{unit}", to_precision(v / 1e-15, digits))
}

fn unit_text(u: &str) -> String {
    u.replace("Ohm", "\u{3a9}")
}

/// A value with its unit (`scale` applied first), as `fmtValue` in keyfigures.ts.
pub fn fmt_value(v: f64, unit: &str, scale: Option<f64>, digits: usize) -> String {
    if !v.is_finite() {
        return "\u{2013}".into();
    }
    if (unit == "V" && v.abs() < 1e-9) || (unit == "A" && v.abs() < 1e-14) {
        return format!("0 {unit}");
    }
    if let Some(s) = scale {
        return format!("{} {}", plain(v * s, digits), unit_text(unit));
    }
    if unit.is_empty() || unit.starts_with("ppm") {
        return if unit.is_empty() { plain(v, digits) } else { format!("{} {unit}", plain(v, digits)) };
    }
    eng(v, &unit_text(unit), digits)
}

// ---------- datasheet ----------
fn norm_mpn(s: &str) -> String {
    s.to_ascii_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

/// The datasheet entry for a model name: the whole name, then the part before a separator.
pub fn sheet_of(mpn: &str) -> Option<&'static Value> {
    if mpn.is_empty() {
        return None;
    }
    let parts = sheets()["parts"].as_object()?;
    if let Some(e) = parts.get(&norm_mpn(mpn)) {
        return Some(e);
    }
    let head = mpn.split(|c: char| matches!(c, '_' | '-' | '.' | '/' | ' ')).next().unwrap_or("");
    if !head.is_empty() && head != mpn {
        return parts.get(&norm_mpn(head));
    }
    None
}

fn sheet_value(row: &Value, e: &Value, model_value: Option<f64>) -> Option<Value> {
    let ds = row["ds"].as_str()?;
    let f = e["fig"].get(ds)?.as_object()?;
    let unit = row["unit"].as_str().unwrap_or("");
    let scale = row["scale"].as_f64();
    let digits = row["digits"].as_u64().unwrap_or(3) as usize;
    let w = |x: f64| fmt_value(x, unit, scale, digits);
    let (mut typ, mut min, mut max) = (f.get("typ").and_then(|x| x.as_f64()), f.get("min").and_then(|x| x.as_f64()), f.get("max").and_then(|x| x.as_f64()));
    // a table of magnitudes beside a model number below zero (Vgs(off) of an N-channel JFET): the sheet's range gets the model's sign
    if row["dsSign"] == "model" && model_value.is_some_and(|v| v < 0.0) {
        (typ, min, max) = (typ.map(|x| -x), max.map(|x| -x), min.map(|x| -x));
    }
    let mut parts: Vec<String> = vec![];
    if min.is_some() && max.is_some() && typ.is_none() {
        parts.push(format!("{} to {}", w(min.unwrap()), w(max.unwrap())));
    } else {
        if let Some(t) = typ {
            parts.push(format!("typ {}", w(t)));
        }
        if let Some(x) = min {
            parts.push(format!("min {}", w(x)));
        }
        if let Some(x) = max {
            parts.push(format!("max {}", w(x)));
        }
    }
    if parts.len() == 1 && typ.is_some() && min.is_none() && max.is_none() {
        parts[0] = w(typ.unwrap());
    }
    let read = e["reads"].get(ds).and_then(|x| x.as_str()).or(e["read"].as_str()).unwrap_or("remembered");
    Some(json!({
        "label": row["dsLabel"], "text": parts.join(" \u{b7} "), "read": read, "doc": e["doc"], "url": e["url"],
        "cond": e["note"].get(ds).and_then(|x| x.as_str()).map(|s| s.replace("Ohm", "\u{3a9}")),
        "typ": typ, "min": min, "max": max,
    }))
}

// ---------- calculations ----------
struct Calc {
    value: Option<f64>,
    text: Option<String>,
    cond: Option<String>,
}

fn num(m: &Map<String, Value>, k: &str) -> Option<f64> {
    m.get(k).and_then(|v| v.as_f64()).filter(|v| v.is_finite())
}

fn calc(name: &str, m: &Map<String, Value>, adjustable: bool) -> Option<Calc> {
    let v = |x: f64| Some(Calc { value: Some(x), text: None, cond: None });
    let t = |s: String| Some(Calc { value: None, text: Some(s), cond: None });
    match name {
        "opamp_hi" => v((num(m, "vs")? - num(m, "vout_max")?).max(0.0)),
        "opamp_lo" => v((num(m, "vs")? + num(m, "vout_min")?).max(0.0)),
        "opamp_r2r" => {
            let (vs, hi, lo) = (num(m, "vs")?, num(m, "vout_max")?, num(m, "vout_min")?);
            t(if vs - hi <= 0.25 && vs + lo <= 0.25 { "Yes" } else { "No" }.into())
        }
        "opamp_tested" => {
            let vs = num(m, "vs")?;
            // `input_bias` is the input level the follower was biased at when it does not work at mid-supply (not a current)
            let base = if num(m, "single_supply").is_some_and(|x| x != 0.0) { format!("{} V single supply", plain(2.0 * vs, 3)) } else { format!("\u{b1}{} V supply", plain(vs, 3)) };
            t(match num(m, "input_bias") {
                Some(cm) => format!("{base}, input held at {} V", plain(cm, 3)),
                None => base,
            })
        }
        "cmp_vos" => {
            let th = num(m, "vth")?;
            let vref = if num(m, "vn").is_some() { 0.0 } else { num(m, "vp").unwrap_or(5.0) / 2.0 };
            v(th - vref)
        }
        "cmp_tested" => {
            let vp = num(m, "vp").unwrap_or(5.0);
            t(match num(m, "vn") {
                Some(n) => format!("{} V and {} V supply", plain(vp, 3), plain(n, 3)),
                None => format!("{} V supply", plain(vp, 3)),
            })
        }
        "reg_vdo" => {
            let d = num(m, "vdo")?;
            let cond = match num(m, "vout") {
                // an adjustable part also feeds the bench divider (240 + 720 Ohm)
                Some(vo) if vo > 0.0 => format!("at {} load, Vout drops 2 %", eng(vo / 500.0 + if adjustable { vo / 960.0 } else { 0.0 }, "A", 3)),
                _ => "Vout drops 2 %".into(),
            };
            Some(Calc { value: Some(d), text: None, cond: Some(cond) })
        }
        "reg_ilim" => num(m, "ilim_below_100m").filter(|x| *x != 0.0).and_then(|_| t("below 100 mA".into())),
        "logic_tt" => num(m, "tt").and_then(|x| t(if x >= 1.0 { "matches the gate function" } else { "does not match" }.into())),
        "logic_io" => {
            let (a, b) = (num(m, "n_in")?, num(m, "n_out")?);
            t(format!("{} in, {} out", a as i64, b as i64))
        }
        _ => None,
    }
}

/// LM117 / 317, LM137 / 337, LM138 / 338, LM150 / 350 and LT1083 to LT1086 name an adjustable part (their pins are often just 1, 2, 3).
fn adjustable_name(mpn: &str) -> bool {
    let u = mpn.to_ascii_uppercase();
    let rest = ["LM117", "LM217", "LM317", "LM137", "LM237", "LM337", "LM138", "LM238", "LM338", "LM150", "LM250", "LM350", "LT1083", "LT1084", "LT1085", "LT1086"].iter().find_map(|p| u.strip_prefix(p));
    rest.is_some_and(|r| !r.chars().next().is_some_and(|c| c.is_ascii_digit()))
}

/// Everything `build` needs about one model.
#[derive(Default)]
pub struct Input<'a> {
    pub kind: &'a str,
    pub mpn: &'a str,
    pub m: Map<String, Value>,
    pub params: Option<&'a Map<String, Value>>,
    pub cls: Option<&'a str>,
    pub pins: &'a [String],
    /// measured now, not read from the catalog
    pub measured: bool,
}

/// The key figures of a model as JSON: `{kind, title, mpn, figures: [..], noModelFigures, notMeasured, sheet?}`.
/// None for a kind with no table.
pub fn build(inp: &Input) -> Option<Value> {
    let kinds = spec()["kinds"].as_object()?;
    let k = kinds.get(inp.kind)?;
    let base = k.get("same").and_then(|s| s.as_str()).and_then(|s| kinds.get(s)).unwrap_or(k);
    let title = k["title"].as_str().or(base["title"].as_str()).unwrap_or(inp.kind);
    let vbr_label = k["vbrLabel"].as_str().unwrap_or("Breakdown voltage");
    let m = &inp.m;
    let have_bench = m.keys().any(|k| !k.starts_with('_'));
    let sheet = sheet_of(inp.mpn);
    let adjustable = inp.kind == "regulator" && (inp.pins.iter().any(|p| matches!(p.to_ascii_lowercase().as_str(), "adj" | "adjust" | "vadj" | "fb" | "feedback")) || adjustable_name(inp.mpn));
    let pspice = m.get("_sim").and_then(|s| s.as_str()) == Some("pspice");
    let mut not_measured: Vec<Value> = base["notMeasured"].as_array().cloned().unwrap_or_default();
    let mut figures: Vec<Value> = vec![];
    for row in base["rows"].as_array()? {
        let id = row["id"].as_str().unwrap_or("");
        if let Some(only) = row["onlyKinds"].as_array() {
            if !only.iter().any(|x| x.as_str() == Some(inp.kind)) {
                continue;
            }
        }
        if adjustable && id == "iq" {
            if m.contains_key("iq") {
                not_measured.insert(0, json!("quiescent current (the 5 mA of the bench divider is in the bench result)"));
            }
            continue;
        }
        if id == "ir" && num(m, "vbr_1m").unwrap_or(99.0) <= 5.5 {
            continue;
        }
        let unit = row["unit"].as_str().unwrap_or("");
        let scale = row["scale"].as_f64();
        let mut label = if row["label"] == "@vbrLabel" { vbr_label.to_string() } else { row["label"].as_str().unwrap_or("").to_string() };
        let mut value: Option<f64> = None;
        let mut text = String::new();
        let mut source = if inp.measured { "measured" } else { "bench" };
        let mut cond = row["cond"].as_str().map(|s| s.to_string());
        let mut have = false;
        if let Some(cn) = row["calc"].as_str() {
            if have_bench {
                if let Some(c) = calc(cn, m, adjustable) {
                    have = true;
                    match c.value {
                        Some(x) => {
                            value = Some(x);
                            text = fmt_value(x, unit, scale, row["digits"].as_u64().unwrap_or(3) as usize);
                        }
                        None => text = c.text.unwrap_or_default(),
                    }
                    if c.cond.is_some() {
                        cond = c.cond;
                    }
                }
            }
        } else if let Some(keys) = row["m"].as_array() {
            for key in keys.iter().filter_map(|x| x.as_str()) {
                if let Some(x) = num(m, key) {
                    let x = if row["abs"].as_bool() == Some(true) { x.abs() } else { x };
                    value = Some(x);
                    text = fmt_value(x, unit, scale, row["digits"].as_u64().unwrap_or(3) as usize);
                    have = true;
                    if let Some(c) = row["condBy"].get(key).and_then(|c| c.as_str()) {
                        cond = Some(c.to_string());
                    }
                    break;
                }
            }
        }
        if !have {
            if let (Some(pk), Some(params)) = (row["p"].as_str(), inp.params) {
                if let Some(x) = params.get(pk).and_then(|x| x.as_f64()).filter(|x| x.is_finite()) {
                    if !(pk == "cjo" && x == 0.0) {
                        let x = if row["pcalc"] == "db" { 20.0 * x.max(1e-30).log10() } else { x };
                        value = Some(x);
                        text = fmt_value(x, unit, scale, row["digits"].as_u64().unwrap_or(3) as usize);
                        have = true;
                        source = if inp.cls == Some("exact") { "card" } else { "fit" };
                        cond = if source == "fit" { row["cond"].as_str().map(|s| s.to_string()) } else { None };
                    }
                }
            }
        }
        let sv = sheet.and_then(|e| sheet_value(row, e, if have { value } else { None }));
        let sword = row["ds"].as_str().and_then(|d| sheet.and_then(|e| e["text"].get(d)).and_then(|x| x.as_str()));
        if !have && sv.is_none() && sword.is_none() {
            continue;
        }
        if !have {
            source = "datasheet";
            if let Some(dl) = row["dsLabel"].as_str() {
                let mut c = dl.chars();
                label = c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default();
            }
            value = None;
            text = sword.map(|s| s.to_string()).unwrap_or_else(|| sv.as_ref().and_then(|s| s["text"].as_str()).unwrap_or("").to_string());
            if let Some(c) = sv.as_ref().and_then(|s| s["cond"].as_str()) {
                cond = Some(c.to_string());
            }
        }
        if adjustable && id == "vout" {
            label = "Output voltage with the bench divider".into();
            cond = Some("the divider sets about 5 V".into());
            if sv.is_some() {
                continue;
            }
        }
        if pspice && source == "bench" {
            cond = Some(match cond {
                Some(c) => format!("{c}, measured in PSpice"),
                None => "measured in PSpice".into(),
            });
        }
        let mut f = json!({ "id": id, "label": label, "value": value, "text": text, "unit": unit_text(unit), "source": source, "cond": cond.map(|c| c.replace("Ohm", "\u{3a9}")) });
        if have {
            if let Some(s) = sv {
                f["sheet"] = s;
            }
        }
        figures.push(f);
    }
    let no_model = !figures.iter().any(|f| f["source"] != "datasheet");
    let mut out = json!({
        "kind": inp.kind, "title": title, "mpn": inp.mpn, "figures": figures, "noModelFigures": no_model,
        "notMeasured": not_measured,
    });
    if let Some(e) = sheet {
        out["sheet"] = json!({ "doc": e["doc"], "url": e["url"], "read": e["read"] });
    }
    Some(out)
}

/// One figure as a line of text: `Slew rate 0.223 V/\u{b5}s [bench] (cond); datasheet 0.3 V/\u{b5}s`.
pub fn figure_line(f: &Value) -> String {
    let mut s = format!("{} {} [{}]", f["label"].as_str().unwrap_or(""), f["text"].as_str().unwrap_or(""), f["source"].as_str().unwrap_or(""));
    if let Some(c) = f["cond"].as_str() {
        s += &format!(" ({c})");
    }
    if let Some(t) = f["sheet"]["text"].as_str() {
        s += &format!(", datasheet {}{t}", f["sheet"]["label"].as_str().map(|l| format!("{l} ")).unwrap_or_default());
    }
    s
}

/// Key figures for the catalog entries named `q` (an id or a part number, any case; `kind` narrows it).
/// Reads the stored bench results (`model-status`) and the fits (`model-params`) of the catalog.
pub fn model_info(cat: &Catalog, q: &str, kind: Option<&str>) -> Result<Value, String> {
    let q = q.trim();
    let ql = q.to_ascii_lowercase();
    let keeper = cat.resolve_id(&ql);
    let figure_kinds = figure_kinds();
    let out = info_rows(cat, q, kind, &figure_kinds, &|e| e.id == ql || e.id == keeper || e.named(q))?;
    if !out.is_empty() {
        return Ok(json!({ "query": q, "matches": out.len(), "models": out }));
    }
    // no exact name: a plain part number finds the vendor models (`1N5819` -> M_1N5819, `LM1117` -> a list per voltage)
    if let Some(ph) = crate::partname::find_part(cat, q, &|k| kind.is_none_or(|x| x == k) && figure_kinds.iter().any(|f| f == k)) {
        if ph.choose {
            return Ok(json!({ "query": q, "matches": 0, "models": [], "needsChoice": true, "message": ph.note, "candidates": ph.json()["candidates"] }));
        }
        let ids: Vec<&str> = ph.hits.iter().map(|e| e.id.as_str()).collect();
        let out = info_rows(cat, q, kind, &figure_kinds, &|e| ids.contains(&e.id.as_str()))?;
        if !out.is_empty() {
            return Ok(json!({ "query": q, "matches": out.len(), "models": out, "matchedBy": ph.note, "alsoMatched": ph.json()["alsoMatched"] }));
        }
    }
    Err(format!("No model `{q}` of a kind with key figures ({}) in the catalog at {}. The match is on the catalog id or the part number, in any case. A plain part number also finds its vendor-named models.", figure_kinds.join(", "), cat.dir.display()))
}

/// The datasheet-check record of a model (`datasheet-check.json` in the catalog, written by tools/model-index/datasheet_check.py),
/// in the keys an agent reads. `{"checkedAgainstDatasheet": false}` when the catalog holds no result for the model.
pub fn datasheet_check(dir: &std::path::Path, id: &str) -> Value {
    let rec = std::fs::read_to_string(dir.join("datasheet-check.json")).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|j| j["models"].get(id).cloned());
    let Some(c) = rec else { return json!({ "checkedAgainstDatasheet": false }) };
    let label = |i: &str| match i { "vos" => "Input offset voltage", "iq" => "Supply current", "gbw" => "Gain-bandwidth", "sr" => "Slew rate", "hfe" => "DC current gain (hFE)", "vcesat" => "Vce(sat)", "vbesat" => "Vbe(sat)", o => o }.to_string();
    let specs: Vec<Value> = c["s"].as_array().map(|a| a.iter().map(|s| json!({
        "spec": s["i"], "label": label(s["i"].as_str().unwrap_or("")), "verdict": s["r"], "unsureReading": s["q"].as_i64() == Some(1), "unit": s["u"],
        "datasheetMin": s["lo"], "datasheetTyp": s["ty"], "datasheetMax": s["hi"], "datasheetPage": s["p"], "model": s["m"], "row": s["w"], "bias": s["b"],
    })).collect()).unwrap_or_default();
    json!({ "checkedAgainstDatasheet": true, "result": c["o"], "date": c["d"],
        "datasheet": { "title": c["t"], "url": c["u"], "sha256": c["h"], "vendor": c["v"] }, "specs": specs, "specsNotCheckable": c["n"] })
}

fn info_rows(cat: &Catalog, _q: &str, kind: Option<&str>, figure_kinds: &[String], pred: &dyn Fn(&crate::catalog::Entry) -> bool) -> Result<Vec<Value>, String> {
    let mut out: Vec<Value> = vec![];
    for k in cat.kinds() {
        if kind.is_some_and(|x| x != k) || !figure_kinds.contains(&k) {
            continue;
        }
        let es = cat.entries(&k)?;
        let hits: Vec<_> = es.iter().filter(|e| pred(e)).collect();
        if hits.is_empty() {
            continue;
        }
        let st = crate::pool::load_status(&cat.dir.join("model-status"), &k);
        let pa = crate::pool::load_shards(&cat.dir.join("model-params"), &k);
        for e in hits {
            let rec = st.get(&e.id);
            let m = rec.and_then(|r| r.get("m")).and_then(|m| m.as_object()).cloned().unwrap_or_default();
            let mut m = m;
            if let Some(sim) = rec.and_then(|r| r.get("sim")).and_then(|s| s.as_str()) {
                m.insert("_sim".into(), json!(sim));
            }
            let fit = pa.get(&e.id);
            let params = fit.and_then(|f| f.get("params")).and_then(|p| p.as_object());
            let cls = fit.and_then(|f| f.get("class")).and_then(|c| c.as_str());
            let stored = m.keys().any(|k| !k.starts_with('_'));
            let set = build(&Input { kind: &k, mpn: &e.mpn, m, params, cls, pins: &e.pins, measured: false });
            let status = rec.and_then(|r| r.get("s")).and_then(|s| s.as_str());
            let encrypted = e.encrypted || status == Some("encrypted");
            let lines: Vec<String> = set.as_ref().and_then(|s| s["figures"].as_array()).map(|a| a.iter().map(figure_line).collect()).unwrap_or_default();
            out.push(json!({
                "id": e.id, "mpn": e.mpn, "kind": k, "manufacturer": e.manufacturer, "dialect": e.dialect,
                "status": status, "encrypted": encrypted, "storedBenchResults": stored,
                "note": if encrypted && !stored { Some("The model is encrypted: it cannot be run here, so only datasheet figures are shown where the table has them.") } else if !stored { Some("No stored bench result for this model. The desktop app measures it on demand (bspice models measure).") } else { None },
                "keyFigures": set, "lines": lines,
                "datasheetCheck": datasheet_check(&cat.dir, &e.id),
            }));
        }
    }
    Ok(out)
}

/// Run the bench on one catalog model now and return its results as `{id, mpn, kind, status, m, ms, cached}`.
///
/// This is what the desktop app's Key figures section asks for when the catalog stores no result for a model. The run
/// uses the same worker processes as `bspice models validate` (`exe models worker`, one job), so a model that hangs or
/// crashes ngspice cannot take the caller down. A result is kept in `cache` (`<cache>/<id>.json`) and read from there
/// the next time, so a model is measured once.
pub fn measure(cat: &Catalog, q: &str, exe: &std::path::Path, timeout_s: u64, cache: Option<&std::path::Path>) -> Result<Value, String> {
    let (e, _) = cat.find_id(&q.to_ascii_lowercase()).or_else(|| cat.find_id(q)).ok_or_else(|| format!("No catalog model with id `{q}`. Give the id (bspice models show <part number> lists it)."))?;
    if !figure_kinds().contains(&e.kind) {
        return Err(format!("Models of kind `{}` have no key-figure bench.", e.kind));
    }
    if e.encrypted {
        return Err("This model is encrypted: it cannot be run here, so there is nothing to measure.".into());
    }
    let cached = cache.map(|c| c.join(format!("{}.json", e.id)));
    if let Some(f) = &cached {
        if let Ok(t) = std::fs::read_to_string(f) {
            if let Ok(mut v) = serde_json::from_str::<Value>(&t) {
                v["cached"] = json!(true);
                return Ok(v);
            }
        }
    }
    let job = crate::validate::Job { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), ty: e.ty.clone(), path: cat.path_of(&e).ok_or("The model file is not installed with this copy of BetterSPICE (the model library is missing).")?, line: e.line, pins: e.pins.clone(), raw_failed: None, relax: 0, skip: vec![] };
    if !job.path.is_file() {
        return Err(format!("The model file {} is not installed with this copy of BetterSPICE.", job.path.display()));
    }
    let po = crate::pool::PoolOpts { workers: 1, job_timeout: std::time::Duration::from_secs(timeout_s), program: exe.to_path_buf(), args: vec!["models".into(), "worker".into()], recycle: 400 };
    let mut got: Option<crate::validate::Outcome> = None;
    crate::pool::run(vec![job], po, |o, _, _| got = Some(o));
    let o = got.ok_or("The bench returned no result.")?;
    // six significant digits, as the stored results
    let mut m: Map<String, Value> = o.m.iter().map(|(k, v)| (k.clone(), json!(format!("{v:.5e}").parse::<f64>().unwrap_or(*v)))).collect();
    if !o.sim.is_empty() {
        m.insert("_sim".into(), json!(o.sim));
    }
    let v = json!({ "id": e.id, "mpn": e.mpn, "kind": e.kind, "status": o.status, "reason": o.reason, "m": m, "ms": o.ms, "cached": false });
    if let (Some(f), false) = (&cached, o.m.is_empty()) {
        if let Some(d) = f.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(f, serde_json::to_string(&v).unwrap_or_default());
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_like_the_ui() {
        assert_eq!(eng(0.0369015, "\u{3a9}", 3), "36.9 m\u{3a9}");
        assert_eq!(eng(810196.0, "Hz", 3), "810 kHz");
        assert_eq!(eng(1.96e-9, "F", 3), "1.96 nF");
        assert_eq!(eng(103.87, "dB", 3), "104 dB");
        assert_eq!(eng(69.7323, "\u{b0}", 3), "69.7\u{b0}");
        assert_eq!(eng(5.0, "V", 3), "5 V");
        assert_eq!(eng(2.49669, "V", 4), "2.497 V");
        assert_eq!(eng(5.00414, "V", 4), "5.004 V");
        assert_eq!(eng(0.9996, "V", 3), "1 V");
        assert_eq!(fmt_value(222550.0, "V/\u{b5}s", Some(1e-6), 3), "0.223 V/\u{b5}s");
        assert_eq!(fmt_value(-5.65495e-12, "V", None, 3), "0 V");
        assert_eq!(fmt_value(25.0, "ppm/\u{b0}C", None, 3), "25 ppm/\u{b0}C");
        assert_eq!(fmt_value(130.2, "", None, 3), "130");
        assert_eq!(fmt_value(f64::NAN, "V", None, 3), "\u{2013}");
    }

    /// Extreme numbers come out as the UI reader writes them (the list is the one printed by `fmtValue` in ui/src/panels/library/keyfigures.ts).
    #[test]
    fn extreme_numbers_are_written_like_the_ui() {
        let cases: [(f64, &str, &str); 14] = [
            (0.0, "V", "0 V"),
            (1e-12, "V", "0 V"),
            (9.99e-10, "V", "0 V"),
            (1e-9, "V", "1 nV"),
            (999.96, "Hz", "1 kHz"),
            (999999.5, "Hz", "1 MHz"),
            (123456789012.0, "Hz", "123 GHz"),
            (1e-20, "A", "0 A"),
            (-3e-9, "A", "-3 nA"),
            (5e-10, "s", "500 ps"),
            (7.5e-13, "F", "750 fF"),
            (0.001, "Ohm", "1 m\u{3a9}"),
            (1e9, "Ohm", "1 G\u{3a9}"),
            (f64::INFINITY, "V", "\u{2013}"),
        ];
        for (v, u, want) in cases {
            let got = fmt_value(v, u, None, 3).replace('\u{2060}', "");
            assert_eq!(got.replace(' ', " "), want, "{v} {u}");
        }
    }

    #[test]
    fn datasheet_names_find_their_entry() {
        assert!(sheet_of("LM358").is_some());
        assert!(sheet_of("2N3904_C").is_some());
        assert!(sheet_of("NOSUCHPART123").is_none());
    }

    /// The lines of ui/tests/fixtures/keyfig-cases.golden.json, written by the TypeScript reader, come out the same here.
    #[test]
    fn the_rust_reader_writes_the_lines_of_the_ui_reader() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/tests/fixtures");
        let input: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("keyfig-cases.input.json")).unwrap()).unwrap();
        let gold: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("keyfig-cases.golden.json")).unwrap()).unwrap();
        for c in input["cases"].as_array().unwrap() {
            let name = c["name"].as_str().unwrap();
            let pins: Vec<String> = c["pins"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
            let m = c["m"].as_object().cloned().unwrap_or_default();
            let set = build(&Input { kind: c["kind"].as_str().unwrap(), mpn: c["mpn"].as_str().unwrap(), m, params: None, cls: None, pins: &pins, measured: false });
            let got: Option<Vec<String>> = set.map(|s| s["figures"].as_array().unwrap().iter().map(figure_line).collect());
            let want: Option<Vec<String>> = gold[name].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect());
            assert_eq!(got, want, "case {name}");
        }
    }

    #[test]
    fn every_catalog_kind_with_a_bench_has_a_table() {
        let k = figure_kinds();
        for want in ["opamp", "comparator", "regulator", "reference", "nmos", "pmos", "npn", "pnp", "diode", "zener", "schottky", "led", "jfet", "timer", "logic"] {
            assert!(k.iter().any(|x| x == want), "{want}");
        }
    }
}
