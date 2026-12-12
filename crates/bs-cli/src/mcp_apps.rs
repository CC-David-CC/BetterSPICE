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
use crate::diag::ToolError;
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

/// The tools whose result the page shows: opening, importing, batch editing, simulating a circuit and reading a signal.
/// Single-part edits are left out on purpose: a host draws one panel per call, and a circuit built part by part would
/// fill the chat with panels.
pub const LINKED: [&str; 10] = ["open_circuit", "open_example", "import_file", "import_model", "get_circuit", "apply", "simulate", "run_analysis", "tolerance", "get_waveform"];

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

/// Added to a linked tool's description when the client shows the page.
pub const SHOWN: &str = "The chat shows the result as a BetterSPICE card.";

pub fn linked(tool: &str) -> bool {
    LINKED.contains(&tool)
}

/// The tool `_meta` that links the page: `ui.resourceUri`, plus the flat key older hosts read.
pub fn tool_meta() -> Value {
    json!({"ui": {"resourceUri": URI}, "ui/resourceUri": URI})
}

/// `tools/list` with the page linked on the [`LINKED`] tools, plus the card's app-only tools ([`OPEN_TOOL`] and the
/// background-run ones).
pub fn link_tools(mut tools: Vec<Value>) -> Vec<Value> {
    for t in &mut tools {
        if t["name"].as_str().is_some_and(linked) {
            t["_meta"] = tool_meta();
            // steer the model to the tools whose result the chat shows
            if let Some(d) = t["description"].as_str() {
                t["description"] = json!(format!("{d} {SHOWN}"));
            }
        }
    }
    tools.push(open_tool());
    tools.extend(task_tools());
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
        "_meta": {"ui": {"csp": {"connectDomains": [], "resourceDomains": []}, "prefersBorder": false}},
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

/// Which probe of the circuit reads `name`: the engine signal it reads (`V(OUT)`, `I(R1)`, through its net or part,
/// as `get_waveform` resolves it) or one of its own names ("Output ripple", "V OUT"). None: not probed.
fn probe_rank(name: &str, probes: &[(Vec<String>, String)]) -> Option<usize> {
    let n = name.trim();
    probes.iter().position(|(names, sig)| sig.eq_ignore_ascii_case(n) || names.iter().any(|p| p.trim().eq_ignore_ascii_case(n)))
}

/// Signal names in plot order: the probed ones first, in probe order, then the rest as the run gives them.
pub fn plot_order(names: &[String], doc: Option<&Value>) -> Vec<String> {
    let probes = doc.map(crate::probenames::probe_signals).unwrap_or_default();
    let mut first: Vec<(usize, &String)> = names.iter().filter_map(|n| probe_rank(n, &probes).map(|k| (k, n))).collect();
    first.sort_by_key(|f| f.0);
    let mut o: Vec<String> = first.into_iter().map(|f| f.1.clone()).collect();
    o.extend(names.iter().filter(|n| probe_rank(n, &probes).is_none()).cloned());
    o
}

/// How many of the plot's signals (in plot order) are probed on the schematic: the card draws the first and the last.
pub fn probed_count(names: &[String], doc: Option<&Value>) -> usize {
    let probes = doc.map(crate::probenames::probe_signals).unwrap_or_default();
    names.iter().filter(|n| probe_rank(n, &probes).is_some()).count()
}

/// The unit of a DC sweep's x axis: amps when the swept part is a current source, else volts.
pub fn sweep_unit(doc: Option<&Value>, source: &str) -> &'static str {
    let ty = doc.and_then(|d| d["parts"].as_array()).and_then(|ps| ps.iter().find(|p| p["id"].as_str().is_some_and(|id| id.eq_ignore_ascii_case(source.trim())))).and_then(|p| p["type"].as_str());
    if matches!(ty, Some("idc" | "isin" | "ifunc")) {
        "A"
    } else {
        "V"
    }
}

/// A falling DC sweep (negative step) turned to ascending x, each trace with it: the plot searches x as ascending, as
/// the app's own Analysis view does after `ascendingX`.
fn ascending(plot: &mut Value) {
    let ends = plot["x"].as_array().map(|x| (x.first().and_then(Value::as_f64), x.last().and_then(Value::as_f64)));
    if !matches!(ends, Some((Some(a), Some(b))) if a > b) {
        return;
    }
    if let Some(x) = plot["x"].as_array_mut() {
        x.reverse();
    }
    for s in plot["series"].as_array_mut().into_iter().flatten() {
        if let Some(y) = s["y"].as_array_mut() {
            y.reverse();
        }
    }
}

/// Ground is 0 V by definition: the operating point lists no row for it.
fn ground(net: &str) -> bool {
    matches!(net.trim().to_ascii_lowercase().as_str(), "0" | "gnd")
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
    let all: Vec<String> = series.iter().filter_map(|s| s["name"].as_str().map(String::from)).collect();
    let mut order: Vec<&Value> = plot_order(&all, doc).iter().filter_map(|n| series.iter().find(|s| s["name"].as_str() == Some(n.as_str()))).collect();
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
        _ if ac => "Hz".into(),
        _ => r.get("x_unit").and_then(Value::as_str).map(String::from).unwrap_or_else(|| sweep_unit(doc, x_name.as_deref().unwrap_or("")).to_string()),
    };
    let names: Vec<String> = order.iter().filter_map(|s| s["name"].as_str().map(String::from)).collect();
    let mut plot = json!({"analysis": analysis, "xName": x_name, "xUnit": x_unit, "xLog": ac, "x": x, "series": out, "more": more, "probed": probed_count(&names, doc)});
    ascending(&mut plot);
    Some(plot)
}

/// The operating point of a headless run as name, value and unit rows.
pub fn values_of(last: &Last) -> Option<Value> {
    let r = &last.v;
    let names = r.get("net_names").and_then(Value::as_array)?;
    let v = r.get("node_v").and_then(Value::as_array)?;
    let rows: Vec<Value> = names.iter().zip(v.iter()).filter(|(n, _)| !n.as_str().is_some_and(ground)).take(MAX_VALUES).map(|(n, v)| json!({"name": format!("V({})", n.as_str().unwrap_or("?")), "value": v.as_f64().map(|x| num(x, 6)).unwrap_or(Value::Null), "unit": "V"})).collect();
    (!rows.is_empty()).then(|| json!(rows))
}

/// The operating point of an app-mode `simulate` answer: its `measurements` (name -> number).
pub fn values_from_answer(v: &Value) -> Option<Value> {
    let m = v.get("nodeVoltages").or(v.get("measurements")).and_then(Value::as_object)?;
    let rows: Vec<Value> = m.iter().filter(|(k, _)| !k.strip_prefix("V(").and_then(|r| r.strip_suffix(')')).is_some_and(ground)).filter_map(|(k, x)| x.as_f64().map(|x| json!({"name": k, "value": num(x, 6), "unit": if k.starts_with("I(") { "A" } else { "V" }}))).take(MAX_VALUES).collect();
    (!rows.is_empty()).then(|| json!(rows))
}

/// The plot from `get_waveform` answers of the app (each `{name, unit, x, y}` or `{name, f, magDb, phaseDeg}` on the
/// same picks, so they share one x axis). `sweep_unit`: the x unit of a DC sweep ([`sweep_unit`]).
pub fn plot_from_waveforms(analysis: &str, sweep_unit: &str, waves: &[Value], more: usize) -> Option<Value> {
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
    let x_unit = if ac { "Hz" } else if analysis == "tran" { "s" } else { sweep_unit };
    let mut plot = json!({"analysis": analysis, "xUnit": x_unit, "xLog": ac, "x": x, "series": series, "more": more});
    ascending(&mut plot);
    Some(plot)
}

/// Net voltages of a run for the schematic: the operating point, else each `V(net)` signal's last sample.
pub fn volts_of_last(last: &Last) -> Vec<(String, f64)> {
    let r = &last.v;
    if let (Some(n), Some(v)) = (r.get("net_names").and_then(Value::as_array), r.get("node_v").and_then(Value::as_array)) {
        return n.iter().zip(v).filter_map(|(n, v)| Some((n.as_str()?.to_string(), v.as_f64()?))).collect();
    }
    let mut out = Vec::new();
    for s in r.get("series").and_then(Value::as_array).into_iter().flatten() {
        let Some(net) = s["name"].as_str().and_then(|n| n.strip_prefix("V(")).and_then(|n| n.strip_suffix(')')).filter(|n| !n.contains(',')) else { continue };
        if s.get("values").is_none() {
            continue; // an AC run has no one voltage per net
        }
        if let Some(x) = last.col(s.get("values")).iter().rev().find(|x| x.is_finite()) {
            out.push((net.to_string(), *x));
        }
    }
    out
}

/// Net voltages from the page data of an app run: the operating point rows, else each `V(net)` trace's last point.
pub fn volts_of(plot: Option<&Value>, values: Option<&Value>) -> Vec<(String, f64)> {
    let net = |n: &str| n.strip_prefix("V(").and_then(|n| n.strip_suffix(')')).filter(|n| !n.contains(',')).map(String::from);
    if let Some(rows) = values.and_then(Value::as_array) {
        return rows.iter().filter_map(|r| Some((net(r["name"].as_str()?)?, r["value"].as_f64()?))).collect();
    }
    let Some(p) = plot.filter(|p| p["xLog"] != json!(true)) else { return vec![] };
    p["series"].as_array().into_iter().flatten().filter_map(|s| Some((net(s["name"].as_str()?)?, s["y"].as_array()?.iter().rev().find_map(Value::as_f64)?))).collect()
}

/// The schematic's points with their net's voltage, for wires coloured by value: `{at: [[x, y, k]], v: [volts]}`
/// (`k` indexes `v`). None when the circuit cannot be read or no net has a value.
pub fn net_view(doc: &Value, volts: &[(String, f64)]) -> Option<Value> {
    let circ = bs_engine::circuit::netlist(bs_engine::circuit::parse_file(&doc.to_string()).ok()?);
    let mut pts: Vec<[i32; 2]> = Vec::new();
    for w in doc["wires"].as_array().into_iter().flatten() {
        let c: Vec<i32> = w.as_array().into_iter().flatten().filter_map(|x| x.as_f64()).map(|x| x.round() as i32).collect();
        if c.len() >= 4 {
            pts.push([c[0], c[1]]);
            pts.push([c[2], c[3]]);
        }
    }
    for p in doc["parts"].as_array().into_iter().flatten() {
        for q in p["pins"].as_array().into_iter().flatten() {
            if let (Some(x), Some(y)) = (q.get(0).and_then(Value::as_f64), q.get(1).and_then(Value::as_f64)) {
                pts.push([x.round() as i32, y.round() as i32]);
            }
        }
    }
    pts.sort_unstable();
    pts.dedup();
    let mut index: std::collections::HashMap<usize, usize> = Default::default();
    let (mut at, mut vs) = (Vec::new(), Vec::new());
    for p in pts {
        let Some(n) = circ.net_at(p) else { continue };
        let v = if n == 0 { Some(0.0) } else { volts.iter().find(|(k, _)| k.eq_ignore_ascii_case(circ.net_name(n))).map(|x| x.1) };
        let Some(v) = v.filter(|v| v.is_finite()) else { continue };
        let k = *index.entry(n).or_insert_with(|| {
            vs.push(num(v, 6));
            vs.len() - 1
        });
        at.push(json!([p[0], p[1], k]));
    }
    (index.keys().any(|&n| n != 0)).then(|| json!({"at": at, "v": vs}))
}

/// A circuit's parts and wires as one number: runs kept for the card belong to the circuit with the same one.
pub fn fingerprint(doc: &Value) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    doc["parts"].to_string().hash(&mut h);
    doc["wires"].to_string().hash(&mut h);
    h.finish()
}

/// The circuit's file name for the card: the upload's or the path's, else the circuit's own name.
pub fn file_name(args: &Value, v: &Value, open: Option<&std::path::Path>, doc: Option<&Value>) -> Option<String> {
    let base = |p: &str| p.rsplit(['/', '\\']).next().unwrap_or(p).to_string();
    args.get("name").and_then(Value::as_str).map(base)
        .or_else(|| args.get("path").and_then(Value::as_str).map(base))
        .or_else(|| v.get("path").and_then(Value::as_str).map(base))
        .or_else(|| open.map(|p| p.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default()))
        .or_else(|| doc.and_then(|d| d["name"].as_str()).map(String::from))
        .filter(|s| !s.is_empty())
}

/// The summary rows of an import (`[{k, v, tone}]`, tone "ok" or "warn"): what the card's table shows.
pub fn rows_of(tool: &str, v: &Value) -> Option<Value> {
    let row = |k: &str, v: String, tone: &str| json!({"k": k, "v": v, "tone": tone});
    let mut rows = Vec::new();
    match tool {
        "import_file" => {
            let r = &v["report"];
            let (m, u) = (r["matchedCount"].as_u64().unwrap_or(0), r["unmatchedCount"].as_u64().unwrap_or(0));
            rows.push(row("Parts", if u > 0 { format!("{m} matched, {u} without a model") } else { format!("{m} matched") }, ""));
            if let Some(n) = r["nets"]["bsc"].as_u64().or(r["nets"]["source"].as_u64()) {
                rows.push(row("Nets", n.to_string(), ""));
            }
            let all = r["sheets"].as_array().map(Vec::len).unwrap_or(0);
            let named: Vec<String> = r["sheets"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|p| p.rsplit(['/', '\\']).next().unwrap_or(p).split('.').next().unwrap_or(p).to_string()).filter(|n| !n.is_empty()).collect();
            if all > 1 && named.len() == all {
                rows.push(row("Sheets", format!("{all} ({})", named.join(", ")), ""));
            } else if all > 0 {
                rows.push(row("Sheets", all.to_string(), ""));
            }
            let e = r["errors"].as_array().map(Vec::len).unwrap_or(0);
            rows.push(if e == 0 { row("Check", "no errors".into(), "ok") } else { row("Check", format!("{e} error{}", if e == 1 { "" } else { "s" }), "warn") });
            let left: Vec<String> = r["skipped"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from).or_else(|| ["ref", "id", "name"].iter().find_map(|k| x[*k].as_str().map(String::from)))).collect();
            if !left.is_empty() {
                rows.push(row("Left out", left.join(", "), "warn"));
            }
        }
        "import_model" => {
            let s = &v["summary"];
            let pins = s["pins"].as_array().map(Vec::len).unwrap_or(0);
            let mt = s["modelType"].as_str().unwrap_or("");
            let kind = if mt.is_empty() || mt.eq_ignore_ascii_case("subckt") || mt.eq_ignore_ascii_case("x") { ".subckt".to_string() } else { format!(".model {mt}") };
            rows.push(row("Model", format!("{} ({kind}, {pins} pins)", s["mpn"].as_str().unwrap_or("?")), ""));
            rows.push(match s["symbol"].as_object() {
                Some(y) => row("Symbol", format!("from {}, {} pins", y.get("source").and_then(Value::as_str).unwrap_or("the file"), y.get("pins").and_then(Value::as_u64).unwrap_or(0)), ""),
                None => row("Symbol", "generic".into(), ""),
            });
            let live = &s["live"];
            rows.push(match live["device"].as_str() {
                Some(d) => row("Live view", format!("runs as {}", [d, live["variant"].as_str().unwrap_or("")].join(" ").trim()), "ok"),
                None => row("Live view", "simulate only".into(), "warn"),
            });
            if let Some(f) = v["written"]["library"].as_str() {
                rows.push(row("Saved", f.rsplit(['/', '\\']).next().unwrap_or(f).to_string(), "ok"));
            }
        }
        _ => return None,
    }
    Some(json!(rows))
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

/// The app-only tool behind the card's Open in BetterSPICE: hidden from the model (`visibility: ["app"]`), called by
/// the page through the host.
pub const OPEN_TOOL: &str = "open_in_app";

/// The line the card shows when no app sits beside bspice.
pub const NO_APP: &str = "BetterSPICE app not found";

/// [`OPEN_TOOL`]'s `tools/list` entry.
pub fn open_tool() -> Value {
    json!({
        "name": OPEN_TOOL,
        "title": "Open in BetterSPICE",
        "description": "Opens the card's circuit in the BetterSPICE app. For the card's button only.",
        "inputSchema": {"type": "object", "properties": {
            "circuit": {"type": "object", "description": "The card's circuit (.bsc document)."},
            "name": {"type": "string", "description": "The card's file name."}}},
        "_meta": {"ui": {"visibility": ["app"]}}
    })
}

/// The desktop app beside bspice (`betterspice`, `.exe` on Windows), in `BSPICE_APP_DIR` when set.
pub fn app_exe() -> Option<std::path::PathBuf> {
    let dir = match std::env::var_os("BSPICE_APP_DIR") {
        Some(d) => std::path::PathBuf::from(d),
        None => std::env::current_exe().ok()?.parent()?.to_path_buf(),
    };
    app_in(&dir)
}

/// The app in `dir`, if there is one.
pub fn app_in(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    let exe = dir.join(format!("betterspice{}", std::env::consts::EXE_SUFFIX));
    exe.is_file().then_some(exe)
}

/// A plain `.bsc` name for the card's circuit: `divider.kicad_sch` becomes `divider.bsc`.
fn bsc_name(name: Option<&str>) -> String {
    let base = name.unwrap_or("").rsplit(['/', '\\']).next().unwrap_or("");
    let stem = base.split('.').next().unwrap_or("").trim();
    let ok = !stem.is_empty() && stem.chars().all(|c| c.is_alphanumeric() || " -_()+".contains(c));
    format!("{}.bsc", if ok { stem } else { "circuit" })
}

/// The file to open: the open circuit's own file when it holds the same parts and wires, else a copy of the card's
/// circuit in a new temp folder. `None` without a circuit (the app opens empty).
pub fn file_for(args: &Value, open: Option<&std::path::Path>) -> Result<Option<std::path::PathBuf>, ToolError> {
    let Some(doc) = args.get("circuit").filter(|d| d.is_object()) else { return Ok(None) };
    if let Some(p) = open.filter(|p| p.is_file()) {
        let same = std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).is_some_and(|d| fingerprint(&d) == fingerprint(doc));
        if same {
            return Ok(Some(p.to_path_buf()));
        }
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join("bspice-open").join(format!("{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot write the circuit: {e}"))?;
    let file = dir.join(bsc_name(args.get("name").and_then(Value::as_str)));
    let text = serde_json::to_string_pretty(doc).map_err(|e| format!("Cannot write the circuit: {e}"))?;
    std::fs::write(&file, text).map_err(|e| format!("Cannot write the circuit: {e}"))?;
    Ok(Some(file))
}

/// Starts the app with the file, detached from bspice: a running window takes the file over, as on a second launch.
pub fn launch(exe: &std::path::Path, file: Option<&std::path::Path>) -> std::io::Result<()> {
    use std::process::{Command, Stdio};
    let mut c = Command::new(exe);
    if let Some(f) = file {
        c.arg(f);
    }
    if let Some(d) = exe.parent() {
        c.current_dir(d);
    }
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    let child = {
        use std::os::windows::process::CommandExt;
        // detached, its own group, and out of the host's job when the job allows it, so closing the chat leaves it open
        const DETACHED: u32 = 0x0000_0008;
        const GROUP: u32 = 0x0000_0200;
        const BREAKAWAY: u32 = 0x0100_0000;
        c.creation_flags(DETACHED | GROUP | BREAKAWAY);
        match c.spawn() {
            Ok(ch) => ch,
            Err(_) => {
                c.creation_flags(DETACHED | GROUP);
                c.spawn()?
            }
        }
    };
    #[cfg(unix)]
    let child = {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
        c.spawn()?
    };
    #[cfg(not(any(windows, unix)))]
    let child = c.spawn()?;
    // reap it when it ends (a launch that hands the file to a running window ends at once)
    let mut child = child;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// [`OPEN_TOOL`]: the app's path and the file it was given, or the line the card shows.
pub fn open_in_app(args: &Value, open: Option<&std::path::Path>, exe: Option<std::path::PathBuf>, start: impl FnOnce(&std::path::Path, Option<&std::path::Path>) -> std::io::Result<()>) -> Result<Value, ToolError> {
    let exe = exe.ok_or_else(|| NO_APP.to_string())?;
    let file = file_for(args, open)?;
    start(&exe, file.as_deref()).map_err(|e| format!("BetterSPICE did not start: {e}"))?;
    Ok(json!({"opened": file.map(|f| f.to_string_lossy().to_string()), "app": exe.to_string_lossy()}))
}

/// The CallToolResult of [`OPEN_TOOL`]: one line, `isError` when it did not open.
pub fn open_result(r: Result<Value, ToolError>) -> Value {
    match r {
        Ok(v) => {
            let text = match v["opened"].as_str() {
                Some(f) => format!("Opened {} in BetterSPICE.", std::path::Path::new(f).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()),
                None => "Opened BetterSPICE.".to_string(),
            };
            json!({"content": [{"type": "text", "text": text}], "structuredContent": v})
        }
        Err(e) => json!({"content": [{"type": "text", "text": e.to_string()}], "isError": true}),
    }
}


// ---------------------------------------------------------------- the card of a background run (M2)
//
// A `tolerance` run (a plain call or an MCP task) shows as a Working card (progress, Cancel) and then a Done card (yield,
// the statistics, what moves the corner, Run again), as the board's mcp-background-run-in-claude. The data is
// `_meta["betterspice/view"].task`: the card's state and title, and `.tol` once it is done. A task's creation result, its
// `tasks/result`, the terminal status notification and the card's own polls (the app-only tools below) all carry it.

/// App-only tools of the background card: its poll, its Cancel and its Run again.
pub const TASK_STATE_TOOL: &str = "task_state";
pub const TASK_CANCEL_TOOL: &str = "task_cancel";
pub const TASK_START_TOOL: &str = "task_start";

/// The tools whose runs the card shows.
pub fn card_tool(tool: &str) -> bool {
    tool == "tolerance"
}

pub fn task_tool(name: &str) -> bool {
    matches!(name, TASK_STATE_TOOL | TASK_CANCEL_TOOL | TASK_START_TOOL)
}

/// The three app-only tools' `tools/list` entries.
pub fn task_tools() -> Vec<Value> {
    let id = json!({"type": "object", "properties": {"taskId": {"type": "string", "description": "The task the card shows."}}, "required": ["taskId"]});
    let app = json!({"ui": {"visibility": ["app"]}});
    vec![
        json!({"name": TASK_STATE_TOOL, "title": "Background run state", "description": "The state of the card's background run. For the card only.", "inputSchema": id, "_meta": app}),
        json!({"name": TASK_CANCEL_TOOL, "title": "Cancel background run", "description": "Cancels the card's background run. For the card only.", "inputSchema": id, "_meta": app}),
        json!({"name": TASK_START_TOOL, "title": "Start background run", "description": "Runs the card's tool again in the background. For the card only.",
            "inputSchema": {"type": "object", "properties": {"tool": {"type": "string"}, "arguments": {"type": "object"}}, "required": ["tool"]}, "_meta": app}),
    ]
}

fn as_count(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

/// The measurement a tolerance call reads: the one named by `metric`, else the first, from the call's own list or the
/// circuit's saved one.
fn main_measure(args: &Value, doc: Option<&Value>) -> Option<Value> {
    let list = args.get("measurements").and_then(Value::as_array).or_else(|| doc.and_then(|d| d.get("measurements")).and_then(Value::as_array))?;
    let metric = args.get("metric").and_then(Value::as_str).map(str::trim).filter(|m| !m.is_empty());
    metric.and_then(|m| list.iter().find(|d| d["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(m)))).or_else(|| list.first()).cloned()
}

/// The card's title: how it ran and what it measured, "Monte Carlo · 200 runs · f3db of V(OUT)".
fn card_title(mode: &str, runs: Option<u64>, name: &str, signal: &str) -> String {
    let mut t = vec![if mode == "worst" { "Worst case".to_string() } else { "Monte Carlo".to_string() }];
    if let Some(r) = runs {
        t.push(format!("{r} runs"));
    }
    match (name.is_empty(), signal.is_empty()) {
        (false, false) => t.push(format!("{name} of {signal}")),
        (false, true) => t.push(name.to_string()),
        _ => {}
    }
    t.join(" \u{b7} ")
}

fn tol_mode(args: &Value) -> &'static str {
    match args.get("mode").and_then(Value::as_str).unwrap_or("mc").to_ascii_lowercase().as_str() {
        "worst" | "worstcase" | "worst_case" => "worst",
        _ => "mc",
    }
}

/// The base of a tolerance card, from the call that starts it: the working state (`id` is the task's, null for a plain
/// call). [`card_state`] turns it into the other states.
pub fn task_card(tool: &str, args: &Value, doc: Option<&Value>, id: Option<&str>) -> Value {
    let mode = tol_mode(args);
    let runs = (mode == "mc").then(|| as_count(args.get("runs").or_else(|| args.get("n"))).unwrap_or(200.0).max(1.0) as u64);
    let m = main_measure(args, doc);
    let name = m.as_ref().and_then(|d| d["name"].as_str()).unwrap_or("");
    let signal = m.as_ref().and_then(|d| d["signal"].as_str()).unwrap_or("");
    let mut p = payload(tool, "headless", doc.cloned(), None, None);
    p["task"] = json!({
        "id": id, "state": "working", "title": card_title(mode, runs, name, signal), "runs": runs,
        "fraction": Value::Null, "message": Value::Null, "args": args, "async": id.is_some(),
    });
    p
}

/// The card in one state. `fraction`: the engine's honest share of the runs done, `None` when it cannot count.
pub fn card_state(card: &Value, state: &str, fraction: Option<f64>, message: Option<&str>) -> Value {
    let mut c = card.clone();
    c["task"]["state"] = json!(state);
    c["task"]["fraction"] = fraction.filter(|f| f.is_finite()).map(|f| json!(f.clamp(0.0, 1.0))).unwrap_or(Value::Null);
    c["task"]["message"] = message.map(Value::from).unwrap_or(Value::Null);
    c
}

/// The Done card: the statistics of the measurement the card is about, from the tolerance result. `None` when the result
/// has no statistics (a call without measurements).
pub fn tolerance_done(card: &Value, v: &Value) -> Option<Value> {
    let stats = v.get("measurements").and_then(Value::as_array)?;
    let args = &card["task"]["args"];
    let doc = card.get("circuit").filter(|c| c.is_object());
    let want = main_measure(args, doc).and_then(|d| d["name"].as_str().map(String::from));
    let s = want.as_ref().and_then(|w| stats.iter().find(|s| s["name"].as_str() == Some(w))).or_else(|| stats.first())?;
    let name = s["name"].as_str().unwrap_or("");
    let kind = main_measure(args, doc).and_then(|d| d["kind"].as_str().map(String::from)).unwrap_or_default();
    let mut sens: Vec<Value> = Vec::new();
    if let Some(list) = v["sensitivity"].get(name).and_then(Value::as_array) {
        for x in list.iter().take(6) {
            let part = v["parts"].as_array().and_then(|ps| ps.iter().find(|p| p["id"] == x["id"]));
            sens.push(json!({
                "id": x["id"], "key": x["key"], "share": x["share"],
                "nominal": part.map(|p| p["nominal"].clone()).unwrap_or(Value::Null),
                "tolPct": part.map(|p| p["tolPct"].clone()).unwrap_or(Value::Null),
            }));
        }
    }
    let dists: Vec<&str> = v["parts"].as_array().map(|ps| ps.iter().filter_map(|p| p["dist"].as_str()).collect()).unwrap_or_default();
    let dist = match dists.first() {
        Some(f) if dists.iter().all(|d| d == f) => *f,
        Some(_) => "mixed",
        None => "",
    };
    let runs = v["runs"].as_u64();
    let mode = if v["tolMode"].as_str() == Some("worst") { "worst" } else { "mc" };
    let mut c = card_state(card, "done", Some(1.0), None);
    c["task"]["runs"] = json!(if mode == "mc" { runs } else { None });
    let signal = main_measure(args, doc).and_then(|d| d["signal"].as_str().map(String::from)).unwrap_or_default();
    c["task"]["title"] = json!(card_title(mode, if mode == "mc" { runs } else { None }, name, &signal));
    c["task"]["tol"] = json!({
        "mode": mode, "name": name, "kind": kind, "unit": s["unit"], "runs": runs, "failed": v["failedRuns"], "seed": v["seed"], "dist": dist,
        "yieldPct": s["yieldPct"], "pass": s["pass"], "count": s["count"], "limitMin": s["limitMin"], "limitMax": s["limitMax"],
        "nominal": s["nominal"], "mean": s["mean"], "sigma": s["sigma"], "min": s["min"], "max": s["max"], "minRun": s["minRun"], "maxRun": s["maxRun"],
        "sens": sens,
    });
    Some(c)
}

/// A card-tool call's CallToolResult: the card's one line for the model, and the view in `_meta`.
pub fn task_state_result(view: Value) -> Value {
    let state = view["task"]["state"].as_str().unwrap_or("working");
    let text = match state {
        "done" => "The run is done.",
        "cancelled" => "The run was cancelled.",
        "failed" => view["task"]["message"].as_str().unwrap_or("The run failed."),
        _ => "The run is working.",
    }
    .to_string();
    let mut r = json!({"content": [{"type": "text", "text": text}]});
    attach(&mut r, view);
    r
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

    /// A circuit with OUT and a probe named as in the app: own name "Output ripple", automatic label "V OUT".
    fn probed_rc() -> Value {
        json!({"bsc": 1, "name": "rc", "sim": {}, "parts": [
            {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 5.0}},
            {"id": "I1", "type": "idc", "pins": [[0, 0], [0, 4]], "p": {"i": 1e-3}},
            {"id": "R1", "type": "res", "pins": [[0, 0], [8, 0]], "p": {"r": 1000.0}},
            {"id": "C1", "type": "cap", "pins": [[8, 0], [8, 4]], "p": {"c": 1e-6}},
            {"id": "G1", "type": "gnd", "pins": [[0, 4]]}],
            "wires": [[0, 4, 8, 4]], "labels": [{"name": "OUT", "at": [8, 0]}],
            "probes": [{"label": "V OUT", "kind": "v", "at": [8, 0], "name": "Output ripple"}]})
    }

    fn names(plot: &Value) -> Vec<String> {
        plot["series"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect()
    }

    /// Review F2: the probed signal comes first, found through the probe's net (not its label text), so a run with more
    /// than eight signals still plots it.
    #[test]
    fn the_probed_signal_is_plotted_first() {
        let mut series: Vec<Value> = (1..=8).map(|k| json!({"name": format!("V(N{k})"), "unit": "V", "values": [0.0, 1.0]})).collect();
        series.push(json!({"name": "V(OUT)", "unit": "V", "values": [0.0, 2.0]}));
        let last = Last::from(json!({"analysis": "tran", "t": [0.0, 1.0], "series": series}));
        let plot = plot_of(&last, Some(&probed_rc())).unwrap();
        assert_eq!(names(&plot)[0], "V(OUT)", "{:?}", names(&plot));
        assert_eq!(plot["more"], 1);
        // the app path: its signal names, the same order
        let all: Vec<String> = (1..=8).map(|k| format!("V(N{k})")).chain(["V(OUT)".to_string()]).collect();
        assert_eq!(plot_order(&all, Some(&probed_rc()))[0], "V(OUT)");
        assert_eq!(plot_order(&all, None)[0], "V(N1)");
    }

    /// Review F3: a DC sweep of a current source is in amps.
    #[test]
    fn a_current_sweep_is_in_amps() {
        let s = json!([{"name": "V(OUT)", "unit": "V", "values": [0.0, 1.0, 2.0]}]);
        let i = Last::from(json!({"analysis": "dc", "t": [0.0, 0.5e-3, 1e-3], "x_name": "I1", "series": s}));
        assert_eq!(plot_of(&i, Some(&probed_rc())).unwrap()["xUnit"], "A");
        let v = Last::from(json!({"analysis": "dc", "t": [0.0, 1.0, 2.0], "x_name": "V1", "series": s}));
        assert_eq!(plot_of(&v, Some(&probed_rc())).unwrap()["xUnit"], "V");
        assert_eq!(sweep_unit(Some(&probed_rc()), "I1"), "A");
        assert_eq!(sweep_unit(Some(&probed_rc()), "V1"), "V");
        assert_eq!(sweep_unit(None, "I1"), "V");
    }

    /// Review F4: a DC sweep with a negative step reaches the page with x ascending, each y turned with it.
    #[test]
    fn a_falling_sweep_is_sent_ascending() {
        let last = Last::from(json!({"analysis": "dc", "t": [5.0, 4.0, 3.0, 2.0, 1.0, 0.0], "x_name": "V1", "series": [{"name": "V(OUT)", "unit": "V", "values": [10.0, 8.0, 6.0, 4.0, 2.0, 0.0]}]}));
        let p = plot_of(&last, None).unwrap();
        assert_eq!(p["x"], json!([0.0, 1.0, 2.0, 3.0, 4.0, 5.0]));
        assert_eq!(p["series"][0]["y"], json!([0.0, 2.0, 4.0, 6.0, 8.0, 10.0]));
        let w = json!({"name": "V(OUT)", "unit": "V", "x": [2.0, 1.0, 0.0], "y": [4.0, 2.0, 0.0]});
        let q = plot_from_waveforms("dc", "V", &[w], 0).unwrap();
        assert_eq!((q["x"].clone(), q["series"][0]["y"].clone()), (json!([0.0, 1.0, 2.0]), json!([0.0, 2.0, 4.0])));
    }

    /// Review F8: the app's operating point has no ground row, as the headless one.
    #[test]
    fn the_app_op_has_no_ground_row() {
        let v = values_from_answer(&json!({"analysis": "op", "measurements": {"V(0)": 0.0, "V(GND)": 0.0, "V(OUT)": 5.0}})).unwrap();
        assert_eq!(v, json!([{"name": "V(OUT)", "value": 5.0, "unit": "V"}]));
    }

    #[test]
    fn numbers_are_rounded_and_gaps_are_null() {
        assert_eq!(num(1.23456789, 6), json!(1.23457));
        assert_eq!(num(f64::NAN, 6), Value::Null);
        assert_eq!(num(f64::INFINITY, 6), Value::Null);
    }

    fn tmp(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("bspice-open-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn card() -> Value {
        json!({"bsc": 1, "name": "divider", "parts": [{"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {"r": 1000.0}}], "wires": []})
    }

    #[test]
    fn open_in_app_without_an_app_says_so_and_starts_nothing() {
        let dir = tmp("none");
        assert_eq!(app_in(&dir), None, "an empty folder has no app");
        let mut started = false;
        let r = open_in_app(&json!({"circuit": card(), "name": "divider.bsc"}), None, app_in(&dir), |_, _| {
            started = true;
            Ok(())
        });
        assert_eq!(r, Err(ToolError::from(NO_APP)));
        assert!(!started, "nothing is started");
        let out = open_result(r);
        assert_eq!(out["isError"], json!(true));
        assert_eq!(out["content"][0]["text"], json!("BetterSPICE app not found"));
    }

    #[test]
    fn open_in_app_writes_the_card_circuit_and_starts_the_app_beside_bspice() {
        let dir = tmp("fake");
        // a fake app: never started here, the starter only records its call
        let fake = dir.join(format!("betterspice{}", std::env::consts::EXE_SUFFIX));
        std::fs::write(&fake, b"fake").unwrap();
        assert_eq!(app_in(&dir), Some(fake.clone()));
        let mut got = None;
        let r = open_in_app(&json!({"circuit": card(), "name": "divider.kicad_sch"}), None, app_in(&dir), |exe, file| {
            got = Some((exe.to_path_buf(), file.map(|f| f.to_path_buf())));
            Ok(())
        })
        .unwrap();
        let (exe, file) = got.expect("the app is started");
        assert_eq!(exe, fake);
        let file = file.expect("with the circuit's file");
        assert_eq!(file.file_name().unwrap(), "divider.bsc", "an import opens as its .bsc");
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(written, card(), "the file holds the card's circuit");
        assert_eq!(r["opened"], json!(file.to_string_lossy()));
        assert_eq!(open_result(Ok(r))["content"][0]["text"], json!("Opened divider.bsc in BetterSPICE."));
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }

    #[test]
    fn open_in_app_opens_the_circuit_file_itself_when_it_is_the_same() {
        let dir = tmp("same");
        let own = dir.join("divider.bsc");
        std::fs::write(&own, card().to_string()).unwrap();
        assert_eq!(file_for(&json!({"circuit": card()}), Some(&own)).unwrap(), Some(own.clone()), "the same parts and wires: its own file");
        let mut changed = card();
        changed["parts"][0]["p"]["r"] = json!(2200.0);
        let other = file_for(&json!({"circuit": changed}), Some(&own)).unwrap().unwrap();
        assert_ne!(other, own, "an edited card opens as a copy, the file stays as it is");
        assert_eq!(file_for(&json!({}), Some(&own)).unwrap(), None, "no circuit: the app opens as it is");
        assert_eq!(bsc_name(Some("../x/evil name?.bsc")), "circuit.bsc");
        assert_eq!(bsc_name(Some("chebyshev-3rd-order.bsc")), "chebyshev-3rd-order.bsc");
        let _ = std::fs::remove_dir_all(other.parent().unwrap());
    }

    #[test]
    fn the_open_tool_is_app_only() {
        let t = open_tool();
        assert_eq!(t["_meta"]["ui"]["visibility"], json!(["app"]), "hidden from the model's tool list");
        assert!(link_tools(vec![]).iter().any(|t| t["name"] == OPEN_TOOL), "listed for a client that shows the card");
    }
}
