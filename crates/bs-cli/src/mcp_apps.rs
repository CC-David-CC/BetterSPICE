//! MCP Apps (`io.modelcontextprotocol/ui`, spec 2026-01-26): a host that supports the extension (Claude) shows the
//! schematic and the plot of a tool result in the chat, as an interactive panel.
//!
//! The page is `ui://betterspice/view`: the viewer's canvas and the Analysis plot in one self-contained HTML file
//! (`ui/src/viewer/mcp`, built by `npm run build:mcp-app` into `crates/bs-cli/assets/mcp-app.html` and compiled in). It
//! loads nothing from the network and runs no engine: the server sends the circuit and the decimated run in the tool
//! result's `_meta["betterspice/view"]`, which the model does not read.
//!
//! Only a client that declares the extension (`capabilities.extensions["io.modelcontextprotocol/ui"]`, old era in
//! `initialize`, modern era on each request) gets the tool `_meta.ui`, the resource and the view data: every other
//! client keeps today's output byte for byte. `BSPICE_MCP_APPS=1` turns it on for any client, `0` turns it off.
use crate::mcp::Last;
use serde_json::{json, Map, Value};

/// The extension's identifier in `capabilities.extensions`.
pub const EXTENSION: &str = "io.modelcontextprotocol/ui";
/// The MIME type of an MCP App page.
pub const MIME: &str = "text/html;profile=mcp-app";
/// The page's resource.
pub const URI: &str = "ui://betterspice/view";
/// The key of the view data in a tool result's `_meta`.
pub const META_KEY: &str = "betterspice/view";
/// The page, built from `ui/src/viewer/mcp` (no network, no engine).
pub const PAGE: &str = include_str!("../assets/mcp-app.html");

/// The tools whose result the page shows: opening, batch editing and simulating a circuit. Single-part edits are left
/// out on purpose: a host draws one panel per call, and a circuit built part by part would fill the chat with panels.
pub const LINKED: [&str; 6] = ["open_circuit", "open_example", "import_file", "get_circuit", "apply", "simulate"];

/// Most signals the plot carries (the probed ones first), and the sample budget of the shared x axis.
const MAX_SERIES: usize = 8;
const MAX_POINTS: usize = 6000;
/// Most operating-point values listed.
const MAX_VALUES: usize = 40;

/// `BSPICE_MCP_APPS`: "0" off, "1" on, anything else (or unset) follows the client's declaration.
pub fn env_mode() -> Option<bool> {
    env_mode_from(std::env::var("BSPICE_MCP_APPS").ok().as_deref())
}

pub fn env_mode_from(v: Option<&str>) -> Option<bool> {
    match v.map(str::trim) {
        Some("0") => Some(false),
        Some("1") => Some(true),
        _ => None,
    }
}

/// Does a client `capabilities` object declare the extension? An object under `extensions[EXTENSION]`; when it lists
/// `mimeTypes`, ours must be among them.
pub fn declared(caps: &Value) -> bool {
    let Some(ext) = caps.get("extensions").and_then(|e| e.get(EXTENSION)).and_then(Value::as_object) else { return false };
    match ext.get("mimeTypes").and_then(Value::as_array) {
        Some(m) => m.iter().any(|t| t.as_str() == Some(MIME)),
        None => true,
    }
}

/// The view is on: the environment switch, else the client's declaration.
pub fn on(declared: bool) -> bool {
    env_mode().unwrap_or(declared)
}

/// May the page be read at all (only `BSPICE_MCP_APPS=0` hides it).
pub fn served() -> bool {
    env_mode() != Some(false)
}

pub fn linked(tool: &str) -> bool {
    LINKED.contains(&tool)
}

/// The tool `_meta` that links the page: `ui.resourceUri`, plus the flat key older hosts read.
pub fn tool_meta() -> Value {
    json!({"ui": {"resourceUri": URI}, "ui/resourceUri": URI})
}

/// `tools/list` with the page linked on the [`LINKED`] tools.
pub fn link_tools(mut tools: Vec<Value>) -> Vec<Value> {
    for t in &mut tools {
        if t["name"].as_str().is_some_and(linked) {
            t["_meta"] = tool_meta();
        }
    }
    tools
}

/// The page's `resources/list` entry.
pub fn resource() -> Value {
    json!({
        "uri": URI,
        "name": "betterspice-view",
        "title": "BetterSPICE view",
        "description": "Schematic and plot of a circuit.",
        "mimeType": MIME,
        "size": PAGE.len(),
    })
}

/// `resources/read` of the page: the HTML with the strictest sandbox (no network, no outside scripts or styles).
pub fn read(uri: &str) -> Option<Value> {
    if uri != URI || !served() {
        return None;
    }
    Some(json!({"contents": [{
        "uri": URI,
        "mimeType": MIME,
        "text": PAGE,
        "_meta": {"ui": {"csp": {"connectDomains": [], "resourceDomains": []}, "prefersBorder": true}},
    }]}))
}

/// A number for the page: rounded to `digits` significant digits (the JSON stays small), NaN and infinities as null.
fn num(v: f64, digits: usize) -> Value {
    if !v.is_finite() {
        return Value::Null;
    }
    let r: f64 = format!("{:.*e}", digits.saturating_sub(1), v).parse().unwrap_or(v);
    json!(r)
}

/// One x axis for every trace: the samples of `cols` kept where any trace has its lowest or highest value of a column,
/// plus each column's first sample, so edges and peaks survive. All samples when there are few.
pub fn shared_picks(n: usize, cols: &[&[f64]], max: usize) -> Vec<usize> {
    if n <= max {
        return (0..n).collect();
    }
    let mut buckets = (max / (1 + 2 * cols.len().max(1))).max(64);
    loop {
        let mut picks: Vec<usize> = Vec::with_capacity(max);
        for b in 0..buckets {
            let (lo, hi) = (b * n / buckets, ((b + 1) * n / buckets).max(b * n / buckets + 1).min(n));
            picks.push(lo);
            for c in cols {
                let (mut imin, mut imax): (Option<usize>, Option<usize>) = (None, None);
                for i in lo..hi.min(c.len()) {
                    let v = c[i];
                    if v.is_nan() {
                        continue;
                    }
                    if imin.is_none_or(|j| v < c[j]) {
                        imin = Some(i);
                    }
                    if imax.is_none_or(|j| v > c[j]) {
                        imax = Some(i);
                    }
                }
                picks.extend(imin);
                picks.extend(imax);
            }
        }
        picks.push(n - 1);
        picks.sort_unstable();
        picks.dedup();
        if picks.len() <= max || buckets <= 64 {
            return picks;
        }
        buckets /= 2;
    }
}

/// The circuit's probe names, upper case: a series that reads one of them is plotted first.
fn probe_names(doc: Option<&Value>) -> Vec<String> {
    doc.and_then(|d| d.get("probes")).and_then(Value::as_array).map(|a| a.iter().filter_map(|p| p.get("label").and_then(Value::as_str)).map(|s| s.to_ascii_uppercase()).collect()).unwrap_or_default()
}

fn probed(name: &str, probes: &[String]) -> bool {
    let n = name.to_ascii_uppercase();
    probes.iter().any(|p| n == *p || n == format!("V({p})") || n == format!("I({p})"))
}

/// The plot of a headless run: tran and dc as values over x, ac as magnitude and phase over frequency. None for an
/// analysis with no series (op, pz, tf, ...).
pub fn plot_of(last: &Last, doc: Option<&Value>) -> Option<Value> {
    let r = &last.v;
    let series = r.get("series").and_then(Value::as_array)?;
    let analysis = r.get("analysis").and_then(Value::as_str).unwrap_or("tran").to_string();
    let xv = last.col(r.get("t").or(r.get("f")));
    if xv.len() < 2 || series.is_empty() {
        return None;
    }
    let probes = probe_names(doc);
    let mut order: Vec<&Value> = series.iter().filter(|s| s["name"].as_str().is_some_and(|n| probed(n, &probes))).collect();
    order.extend(series.iter().filter(|s| !s["name"].as_str().is_some_and(|n| probed(n, &probes))));
    let more = order.len().saturating_sub(MAX_SERIES);
    order.truncate(MAX_SERIES);
    let ac = order.iter().any(|s| s.get("mag_db").is_some()) && r.get("t").is_none();
    // (name, unit, column)
    let mut cols: Vec<(String, String, std::borrow::Cow<[f64]>)> = Vec::new();
    for s in &order {
        let name = s["name"].as_str().unwrap_or("?").to_string();
        if s.get("values").is_some() {
            cols.push((name, s["unit"].as_str().unwrap_or("").to_string(), last.col(s.get("values"))));
        } else if s.get("mag_db").is_some() {
            cols.push((format!("{name} dB"), "dB".into(), last.col(s.get("mag_db"))));
            cols.push((format!("{name} phase"), "°".into(), last.col(s.get("phase_deg"))));
        }
    }
    let refs: Vec<&[f64]> = cols.iter().map(|c| c.2.as_ref()).collect();
    let picks = shared_picks(xv.len(), &refs, MAX_POINTS);
    let x: Vec<Value> = picks.iter().map(|&i| num(xv[i], 9)).collect();
    let out: Vec<Value> = cols.iter().map(|(n, u, c)| json!({"name": n, "unit": u, "y": picks.iter().map(|&i| num(c.get(i).copied().unwrap_or(f64::NAN), 6)).collect::<Vec<_>>()})).collect();
    let x_name = r.get("x_name").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    let x_unit = match analysis.as_str() {
        "tran" => "s".to_string(),
        "ac" | "noise" => "Hz".to_string(),
        _ => if ac { "Hz".into() } else { r.get("x_unit").and_then(Value::as_str).unwrap_or("V").to_string() },
    };
    Some(json!({"analysis": analysis, "xName": x_name, "xUnit": x_unit, "xLog": ac, "x": x, "series": out, "more": more}))
}

/// The operating point of a headless run as name, value and unit rows.
pub fn values_of(last: &Last) -> Option<Value> {
    let r = &last.v;
    let names = r.get("net_names").and_then(Value::as_array)?;
    let v = r.get("node_v").and_then(Value::as_array)?;
    // ground is 0 V by definition: no row for it
    let rows: Vec<Value> = names.iter().zip(v.iter()).filter(|(n, _)| !matches!(n.as_str(), Some("0") | Some("gnd") | Some("GND"))).take(MAX_VALUES).map(|(n, v)| json!({"name": format!("V({})", n.as_str().unwrap_or("?")), "value": v.as_f64().map(|x| num(x, 6)).unwrap_or(Value::Null), "unit": "V"})).collect();
    (!rows.is_empty()).then(|| json!(rows))
}

/// The operating point of an app-mode `simulate` answer: its `measurements` (name -> number).
pub fn values_from_answer(v: &Value) -> Option<Value> {
    let m = v.get("nodeVoltages").or(v.get("measurements")).and_then(Value::as_object)?;
    let rows: Vec<Value> = m.iter().filter_map(|(k, x)| x.as_f64().map(|x| json!({"name": k, "value": num(x, 6), "unit": if k.starts_with("I(") { "A" } else { "V" }}))).take(MAX_VALUES).collect();
    (!rows.is_empty()).then(|| json!(rows))
}

/// The plot from `get_waveform` answers of the app (each `{name, unit, x, y}` or `{name, f, magDb, phaseDeg}` on the
/// same picks, so they share one x axis).
pub fn plot_from_waveforms(analysis: &str, waves: &[Value], more: usize) -> Option<Value> {
    let first = waves.first()?;
    let ac = first.get("f").is_some();
    let x = first.get(if ac { "f" } else { "x" }).and_then(Value::as_array)?.clone();
    if x.len() < 2 {
        return None;
    }
    let mut series = Vec::new();
    for w in waves {
        let name = w["name"].as_str().unwrap_or("?");
        if ac {
            series.push(json!({"name": format!("{name} dB"), "unit": "dB", "y": w["magDb"]}));
            series.push(json!({"name": format!("{name} phase"), "unit": "°", "y": w["phaseDeg"]}));
        } else {
            series.push(json!({"name": name, "unit": w["unit"].as_str().unwrap_or(""), "y": w["y"]}));
        }
    }
    let x_unit = if ac { "Hz" } else if analysis == "tran" { "s" } else { "V" };
    Some(json!({"analysis": analysis, "xUnit": x_unit, "xLog": ac, "x": x, "series": series, "more": more}))
}

/// The view data of one tool result.
pub fn payload(tool: &str, mode: &str, circuit: Option<Value>, plot: Option<Value>, values: Option<Value>) -> Value {
    let mut m = Map::new();
    m.insert("v".into(), json!(1));
    m.insert("tool".into(), json!(tool));
    m.insert("mode".into(), json!(mode));
    m.insert("circuit".into(), circuit.unwrap_or(Value::Null));
    m.insert("plot".into(), plot.unwrap_or(Value::Null));
    m.insert("values".into(), values.unwrap_or(Value::Null));
    Value::Object(m)
}

/// Put the view data into a `CallToolResult`'s `_meta` (beside what is there).
pub fn attach(result: &mut Value, view: Value) {
    if let Some(o) = result.as_object_mut() {
        let meta = o.entry("_meta").or_insert_with(|| json!({}));
        if let Some(m) = meta.as_object_mut() {
            m.insert(META_KEY.into(), view);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_extension_is_read_from_the_capabilities() {
        assert!(declared(&json!({"extensions": {EXTENSION: {"mimeTypes": [MIME]}}})));
        assert!(declared(&json!({"extensions": {EXTENSION: {}}})));
        assert!(!declared(&json!({"extensions": {EXTENSION: {"mimeTypes": ["text/html"]}}})));
        assert!(!declared(&json!({"extensions": {"io.modelcontextprotocol/skills": {}}})));
        assert!(!declared(&json!({})) && !declared(&Value::Null));
        assert_eq!((env_mode_from(Some("0")), env_mode_from(Some("1")), env_mode_from(None), env_mode_from(Some("x"))), (Some(false), Some(true), None, None));
    }

    #[test]
    fn the_page_is_self_contained() {
        assert!(PAGE.starts_with("<!doctype html>") || PAGE.starts_with("<!DOCTYPE html>"), "{}", &PAGE[..40]);
        assert!(PAGE.contains("ui/initialize") && PAGE.contains("ui/notifications/tool-result") && PAGE.contains(META_KEY));
        // nothing outside the page: no script, style or font by address
        for bad in ["<script src=", "<link rel=\"stylesheet\" href=", "<link rel=\"modulepreload\"", "url(./", "url(/"] {
            assert!(!PAGE.contains(bad), "the page loads `{bad}`");
        }
    }

    #[test]
    fn shared_picks_keep_peaks_and_ends() {
        let n = 100_000;
        let mut a = vec![0.0; n];
        a[54_321] = 5.0; // a one-sample spike
        let b: Vec<f64> = (0..n).map(|i| -(i as f64)).collect();
        let p = shared_picks(n, &[&a, &b], 2000);
        assert!(p.len() <= 2000 && p.contains(&54_321) && p[0] == 0 && *p.last().unwrap() == n - 1, "{}", p.len());
        assert!(p.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(shared_picks(10, &[&a[..10]], 2000), (0..10).collect::<Vec<_>>());
    }

    #[test]
    fn numbers_are_rounded_and_gaps_are_null() {
        assert_eq!(num(1.23456789, 6), json!(1.23457));
        assert_eq!(num(f64::NAN, 6), Value::Null);
        assert_eq!(num(f64::INFINITY, 6), Value::Null);
    }
}
