//! Temperature sweep and corners for the analysis commands (`bspice tran x.bsc --temp -40,25,85`, `--corners VIN`) and
//! the agent API (MCP `temp_sweep`): the same analysis once per circuit temperature (`sim.temp`, bs_engine
//! temperature.rs; `.temp` in the ngspice netlist of a vendor-model circuit), or once per corner of supply value and
//! temperature, side by side on the Threads setting's cores. Every run is labelled as the app labels it ("85 °C",
//! "VIN 10.8 V, -40 °C").
use serde_json::{json, Map, Value};
use std::path::Path;

/// Most runs one sweep makes (the app's parameter step takes the same number).
pub const RUNS_MAX: usize = 12;
/// The usual worst-case temperatures: industrial cold, room, hot.
pub const DEFAULT_TEMPS: &str = "-40,25,85";

/// One run of a sweep: its label, circuit temperature and (corners) the supply value.
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub label: String,
    pub temp: f64,
    /// (part id, key, value) of a corner run
    pub supply: Option<(String, String, f64)>,
}

/// A number as a label shows it (up to 4 significant digits, as the app's stepRuns.ts numText). An extreme value keeps the
/// exponent form: its plain decimal expansion runs to hundreds of digits (D32: a message number is at most 20 digits).
pub fn num_text(v: f64) -> String {
    let s = format!("{:.3e}", v);
    let x: f64 = s.parse().unwrap_or(v);
    let mut t = format!("{x}");
    let digits = t.trim_start_matches('-').chars().filter(|c| c.is_ascii_digit()).count();
    if t.contains('e') || digits > 20 {
        t = format!("{x:e}");
    }
    t
}

fn temp_label(t: f64) -> String {
    format!("{} °C", num_text(t))
}

/// A list ("-40,25,85", "-40 25 85") or a range ("-40 to 125 step 25"), with SI suffixes; `what` names the values in
/// the messages.
pub fn parse_list(text: &str, what: &str) -> Result<Vec<f64>, String> {
    let t = text.trim();
    let words: Vec<&str> = t.split_whitespace().collect();
    let low: Vec<String> = words.iter().map(|w| w.to_ascii_lowercase()).collect();
    let val = |s: &str| crate::sim::parse_si(s.trim_end_matches("°C").trim_end_matches('C').trim_end_matches('°')).ok_or_else(|| format!("\"{s}\" is not a {what}. Write a list such as -40,25,85 or a range such as \"-40 to 125 step 25\"."));
    if low.len() >= 3 && low[1] == "to" {
        let (a, b) = (val(words[0])?, val(words[2])?);
        let s = if low.len() == 5 && low[3] == "step" { val(words[4])? } else { return Err(format!("Give the step of the range, for example \"{} to {} step 25\".", words[0], words[2])) };
        if !(s > 0.0) {
            return Err("The step of a range must be greater than zero.".into());
        }
        let n = ((b - a).abs() / s + 1e-9).floor() as usize + 1;
        if n > RUNS_MAX {
            return Err(format!("At most {RUNS_MAX} values at a time: this range has {n}. Use a larger step."));
        }
        let dir = if b >= a { 1.0 } else { -1.0 };
        return Ok((0..n).map(|k| a + dir * k as f64 * s).collect());
    }
    let toks: Vec<&str> = t.split([',', ';', ' ', '\t']).filter(|x| !x.is_empty()).collect();
    if toks.is_empty() {
        return Err(format!("Give at least one {what}, for example -40,25,85."));
    }
    if toks.len() > RUNS_MAX {
        return Err(format!("At most {RUNS_MAX} values at a time: this list has {}.", toks.len()));
    }
    toks.iter().map(|x| val(x)).collect()
}

/// The temperatures of a sweep, each from -273 to 1000 degC.
pub fn parse_temps(text: &str) -> Result<Vec<f64>, String> {
    let v = parse_list(text, "temperature")?;
    if let Some(t) = v.iter().find(|t| !(-273.0..=1000.0).contains(*t)) {
        return Err(format!("{} °C is outside -273 to 1000 °C.", num_text(*t)));
    }
    Ok(v)
}

/// The value key of a supply: `v` of a voltage source or battery, `i` of a current source, `dc` of a sine source.
fn supply_key(kind: &str) -> &'static str {
    match kind {
        "idc" => "i",
        "vsin" | "isin" => "dc",
        _ => "v",
    }
}

/// The corners' supply: "VIN", "VIN.v", "VIN=10.8,12,13.2" or empty (the first DC source); the values default to the
/// source's own value and 10 % either side. Returns (id, key, values).
pub fn parse_supply(doc: &Value, spec: &str) -> Result<(String, String, Vec<f64>), String> {
    let parts = doc.get("parts").and_then(|p| p.as_array()).cloned().unwrap_or_default();
    let (name, values) = match spec.split_once('=') {
        Some((n, v)) => (n.trim(), Some(v.trim())),
        None => (spec.trim(), None),
    };
    let ty = |p: &Value| p.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string();
    let part = if name.is_empty() {
        parts.iter().find(|p| matches!(ty(p).as_str(), "vdc" | "battery")).or_else(|| parts.iter().find(|p| matches!(ty(p).as_str(), "idc" | "vsin" | "isin")))
            .ok_or("Corners vary a supply, and this circuit has no DC source. Add one, or name the source: --corners VIN=10.8,12,13.2.")?
    } else {
        let id = name.split('.').next().unwrap_or(name);
        parts.iter().find(|p| p["id"].as_str() == Some(id)).or_else(|| parts.iter().find(|p| p["id"].as_str().is_some_and(|x| x.eq_ignore_ascii_case(id))))
            .ok_or_else(|| format!("There is no part {id} in this circuit to use as the supply."))?
    };
    let id = part["id"].as_str().unwrap_or("").to_string();
    let key = name.split_once('.').map(|(_, k)| k.to_string()).unwrap_or_else(|| supply_key(&ty(part)).to_string());
    let values = match values {
        Some(v) => parse_list(v, "supply value")?,
        None => {
            let own = match part.get("p").and_then(|p| p.get(&key)) {
                Some(Value::Number(n)) => n.as_f64(),
                Some(Value::String(s)) => crate::sim::parse_si(s),
                _ => (key == "v" && matches!(ty(part).as_str(), "vdc" | "battery")).then_some(5.0),
            };
            match own.filter(|v| v.is_finite() && *v != 0.0) {
                Some(v) => vec![0.9 * v, v, 1.1 * v],
                None => return Err(format!("{id} has no value {key} to take 10 % either side of: give the supply values, for example --corners {id}=10.8,12,13.2.")),
            }
        }
    };
    Ok((id, key, values))
}

/// An agent's list argument as the text `parse_list` reads: [-40, 25, 85], "-40, 25, 85" or a single number.
pub fn spec_text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::Array(a) => Some(a.iter().map(|x| x.as_f64().map(|f| f.to_string()).unwrap_or_else(|| x.as_str().unwrap_or("?").to_string())).collect::<Vec<_>>().join(",")),
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// An agent's `corners` argument as the `--corners` text: {supply, values} ("VIN=10.8,12,13.2"), "VIN=...", or true
/// (the first DC source, 10 % either side). None: no corners.
pub fn corners_spec(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::Bool(true) => Some(String::new()),
        Value::String(s) => Some(s.clone()),
        Value::Object(o) => {
            let sup = o.get("supply").and_then(|x| x.as_str()).unwrap_or("").to_string();
            match spec_text(o.get("values")) {
                Some(vals) => Some(format!("{sup}={vals}")),
                None => Some(sup),
            }
        }
        _ => None,
    }
}

/// The runs: one per temperature, or (corners) one per supply value and temperature, supply first.
pub fn plan(doc: &Value, temps: &str, corners: Option<&str>) -> Result<Vec<Run>, String> {
    let ts = parse_temps(temps)?;
    let Some(spec) = corners else {
        return Ok(ts.iter().map(|&t| Run { label: temp_label(t), temp: t, supply: None }).collect());
    };
    let (id, key, vs) = parse_supply(doc, spec)?;
    if vs.len() * ts.len() > RUNS_MAX {
        return Err(format!("At most {RUNS_MAX} runs: {} supply values times {} temperatures make {}.", vs.len(), ts.len(), vs.len() * ts.len()));
    }
    let unit = if key == "i" { "A" } else { "V" };
    let mut out = vec![];
    for &v in &vs {
        for &t in &ts {
            out.push(Run { label: format!("{id} {} {unit}, {}", num_text(v), temp_label(t)), temp: t, supply: Some((id.clone(), key.clone(), v)) });
        }
    }
    Ok(out)
}

/// The circuit of one run: `sim.temp` set, and the corner's supply value.
pub fn doc_for(doc: &Value, run: &Run) -> Value {
    let mut d = doc.clone();
    if !d.get("sim").is_some_and(|s| s.is_object()) {
        d["sim"] = json!({});
    }
    d["sim"]["temp"] = json!(run.temp);
    if let Some((id, key, v)) = &run.supply {
        if let Some(p) = d.get_mut("parts").and_then(|p| p.as_array_mut()).and_then(|a| a.iter_mut().find(|p| p["id"].as_str() == Some(id))) {
            if !p.get("p").is_some_and(|x| x.is_object()) {
                p["p"] = json!({});
            }
            p["p"][key] = json!(v);
        }
    }
    d
}

/// One run's analysis: the vendor files in ngspice when the circuit has vendor models (as `bspice tran` does), else the
/// built-in engine. Err: the run's diagnostics as JSON.
pub fn run_one(text: &str, path: Option<&Path>, analysis: &str, params: &Value) -> Result<Value, Value> {
    if crate::mcp::accurate_needed(text) {
        let base = path.and_then(|p| p.parent()).map(|p| p.to_path_buf()).filter(|p| !p.as_os_str().is_empty()).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
        return crate::mcp::accurate_simulate(text, analysis, params, &base);
    }
    crate::sim::simulate_in(text, path, analysis, params).map_err(|d| serde_json::to_value(d).unwrap_or(Value::Null))
}

/// Run every run of the sweep, side by side up to the Threads setting. The result: `{analysis, sweep, runs: [{label,
/// temp, supply?, result}], threads}`; Err when a run fails (its label and its diagnostics).
pub fn run_all(text: &str, path: Option<&Path>, analysis: &str, params: &Value, runs: &[Run], corners: bool) -> Result<Value, Value> {
    let doc: Value = serde_json::from_str(text).map_err(|e| json!([{"severity": "Error", "code": "E_PARSE", "message": format!("The circuit is not valid JSON: {e}."), "fix": "Check the file.", "parts": [], "at": []}]))?;
    let threads = bs_engine::threads::for_jobs(runs.len()).max(1);
    // Every run belongs to the caller's run_state owner, so the task that began the sweep stops all of them (`cancel_of`),
    // not only a run on its own thread. A task's ngspice group is its owner (one id for both): a vendor run of the sweep
    // takes the same id as its job scope, so the task's cancel reaches it wherever it runs. Owner 0 (the CLI, a plain
    // call) keeps today's behaviour: no owner and no scope.
    let owner = bs_engine::analysis::run_state::owner_on_this_thread();
    let group = (owner != 0).then_some(owner);
    let results = bs_engine::threads::map_n_owned(owner, runs, threads, |r| {
        let body = || run_one(&doc_for(&doc, r).to_string(), path, analysis, params);
        match group {
            Some(g) => bs_ngspice::scoped(Some(g), body),
            None => body(),
        }
    });
    let mut out = vec![];
    for (r, res) in runs.iter().zip(results) {
        match res {
            Ok(v) => {
                let mut o = Map::new();
                o.insert("label".into(), json!(r.label));
                o.insert("temp".into(), json!(r.temp));
                if let Some((id, key, v)) = &r.supply {
                    o.insert("supply".into(), json!({"id": id, "key": key, "value": v}));
                }
                o.insert("result".into(), v);
                out.push(Value::Object(o));
            }
            Err(d) => {
                // the run that failed is named in every diagnostic
                let mut ds = d.as_array().cloned().unwrap_or_default();
                for x in &mut ds {
                    if let Some(m) = x.get("message").and_then(|m| m.as_str()).map(|m| format!("Run {}: {m}", r.label)) {
                        x["message"] = json!(m);
                    }
                }
                return Err(Value::Array(ds));
            }
        }
    }
    Ok(json!({"analysis": analysis, "sweep": if corners { "corners" } else { "temperature" }, "runs": out, "threads": threads.min(runs.len())}))
}

/// Linear interpolation of `(x, y)` at `at` (x ascending or descending).
fn interp(x: &[f64], y: &[f64], at: f64) -> f64 {
    let n = x.len().min(y.len());
    if n == 0 {
        return f64::NAN;
    }
    if n == 1 {
        return y[0];
    }
    let asc = x[n - 1] >= x[0];
    let i = x[..n].partition_point(|&v| if asc { v < at } else { v > at }).clamp(1, n - 1);
    let (x0, x1) = (x[i - 1], x[i]);
    let f = if x1 != x0 { ((at - x0) / (x1 - x0)).clamp(0.0, 1.0) } else { 0.0 };
    y[i - 1] + (y[i] - y[i - 1]) * f
}

fn nums(v: &Value) -> Vec<f64> {
    v.as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default()
}

/// The runs as one result of the analysis' own shape, every signal once per run ("V(OUT) · 85 °C"), on the first
/// run's x axis (a transient's other runs interpolated onto it): what the CSV export writes. An operating point
/// becomes a table: one row per signal, one column per run. None for a result with nothing to tabulate.
pub fn merged(v: &Value) -> Option<Value> {
    let runs = v.get("runs")?.as_array()?;
    let first = runs.first()?.get("result")?;
    let label = |r: &Value| r["label"].as_str().unwrap_or("").to_string();
    if first.get("node_v").is_some() {
        // operating point: V(net) and I(part) rows
        let mut rows: Vec<(String, Vec<f64>)> = vec![];
        for (k, r) in runs.iter().enumerate() {
            let res = &r["result"];
            let names: Vec<String> = res["net_names"].as_array().map(|a| a.iter().map(|x| format!("V({})", x.as_str().unwrap_or("?"))).collect()).unwrap_or_default();
            let mut put = |name: String, val: f64| {
                if let Some(row) = rows.iter_mut().find(|r| r.0 == name) {
                    row.1[k] = val;
                } else {
                    let mut vals = vec![f64::NAN; runs.len()];
                    vals[k] = val;
                    rows.push((name, vals));
                }
            };
            for (n, x) in names.iter().zip(nums(&res["node_v"])).skip(1) {
                put(n.clone(), x);
            }
            let ids: Vec<String> = res["part_ids"].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap_or("?").to_string()).collect()).unwrap_or_default();
            for (id, pi) in ids.iter().zip(res["pin_i"].as_array().cloned().unwrap_or_default()) {
                if let Some(i) = pi.get(0).and_then(|x| x.as_f64()) {
                    put(format!("I({id})"), i);
                }
            }
        }
        return Some(json!({"op_table": {"runs": runs.iter().map(label).collect::<Vec<_>>(), "rows": rows.iter().map(|(n, v)| json!({"name": n, "values": v})).collect::<Vec<_>>()}}));
    }
    if let (Some(f), Some(_)) = (first.get("f").and_then(|x| x.as_array()), first.get("onoise")) {
        // noise: the densities of every run on the first run's frequencies
        let mut series = vec![];
        for r in runs {
            let res = &r["result"];
            for (key, name) in [("onoise", "onoise V/rtHz"), ("inoise", "inoise /rtHz")] {
                series.push(json!({"name": format!("{name} · {}", label(r)), "values": res[key]}));
            }
        }
        return Some(json!({"t": f, "x_name": "frequency", "series": series}));
    }
    if let Some(f) = first.get("f").and_then(|x| x.as_array()) {
        let mut series = vec![];
        for r in runs {
            for s in r["result"]["series"].as_array().into_iter().flatten() {
                series.push(json!({"name": format!("{} · {}", s["name"].as_str().unwrap_or("?"), label(r)), "mag_db": s["mag_db"], "phase_deg": s["phase_deg"]}));
            }
        }
        return Some(json!({"f": f, "series": series}));
    }
    let t0 = nums(first.get("t")?);
    let mut series = vec![];
    for r in runs {
        let res = &r["result"];
        let t = nums(&res["t"]);
        for s in res["series"].as_array().into_iter().flatten() {
            let y = nums(&s["values"]);
            let vals: Vec<f64> = if t.len() == t0.len() && t == t0 { y } else { t0.iter().map(|&x| interp(&t, &y, x)).collect() };
            series.push(json!({"name": format!("{} · {}", s["name"].as_str().unwrap_or("?"), label(r)), "values": vals}));
        }
    }
    let mut o = json!({"t": t0, "series": series});
    if let Some(x) = first.get("x_name") {
        o["x_name"] = x.clone();
    }
    Some(o)
}

/// The sweep as CSV text: the merged result's columns, or for an operating point one row per signal and one column
/// per run.
pub fn csv(v: &Value) -> Option<String> {
    let m = merged(v)?;
    if let Some(tab) = m.get("op_table") {
        let mut s = String::from("signal");
        for l in tab["runs"].as_array().into_iter().flatten() {
            s.push(',');
            s.push_str(&crate::textout::csv_field(l.as_str().unwrap_or("")));
        }
        s.push('\n');
        for r in tab["rows"].as_array().into_iter().flatten() {
            s.push_str(&crate::textout::csv_field(r["name"].as_str().unwrap_or("")));
            for x in r["values"].as_array().into_iter().flatten() {
                s.push(',');
                s.push_str(&x.as_f64().map(|f| f.to_string()).unwrap_or_default());
            }
            s.push('\n');
        }
        return Some(s);
    }
    crate::textout::csv_parts(&m).map(|p| p.concat())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_ranges() {
        assert_eq!(parse_temps("-40,25,85").unwrap(), vec![-40.0, 25.0, 85.0]);
        assert_eq!(parse_temps("-40 to 85 step 62.5").unwrap(), vec![-40.0, 22.5, 85.0]);
        assert_eq!(parse_temps("85 to -40 step 125").unwrap(), vec![85.0, -40.0]);
        assert!(parse_temps("-40 to 125").unwrap_err().contains("step"));
        assert!(parse_temps("-40 to 125 step 1").unwrap_err().contains("At most 12"));
        assert!(parse_temps("hot").unwrap_err().contains("not a temperature"));
        assert!(parse_temps("-300").unwrap_err().contains("outside"));
    }

    #[test]
    fn corners_cross_supply_and_temperature() {
        let doc = json!({"parts": [{"id": "VIN", "type": "vdc", "p": {"v": 12}}, {"id": "R1", "type": "res", "p": {"r": 1}}]});
        let runs = plan(&doc, "-40,85", Some("")).unwrap();
        assert_eq!(runs.len(), 6);
        assert_eq!(runs[0].label, "VIN 10.8 V, -40 °C");
        assert_eq!(runs[5].label, "VIN 13.2 V, 85 °C");
        let d = doc_for(&doc, &runs[0]);
        assert_eq!(d["sim"]["temp"], json!(-40.0));
        assert_eq!(d["parts"][0]["p"]["v"].as_f64().unwrap(), 0.9 * 12.0);
        let r2 = plan(&doc, "25", Some("VIN=11,12")).unwrap();
        assert_eq!(r2.iter().map(|r| r.label.as_str()).collect::<Vec<_>>(), ["VIN 11 V, 25 °C", "VIN 12 V, 25 °C"]);
        assert!(plan(&doc, "-40,0,25,85,125", Some("VIN=1,2,3")).unwrap_err().contains("15"));
        assert!(plan(&doc, "25", Some("V9")).unwrap_err().contains("no part V9"));
    }

    #[test]
    fn labels_read_like_the_app() {
        assert_eq!(num_text(10.799999999), "10.8");
        assert_eq!(num_text(-40.0), "-40");
        assert_eq!(temp_label(22.5), "22.5 °C");
        // a label never expands an extreme value into a 300-digit decimal (D32: the MCP fuzzer refuses a number of more
        // than 20 digits in a message)
        assert_eq!(num_text(1e-300), "1e-300");
        assert_eq!(num_text(1e300), "1e300");
        assert_eq!(num_text(-1.5e-300), "-1.5e-300");
        assert!(num_text(1e-300).chars().filter(|c| c.is_ascii_digit()).count() <= 20);
    }
}
