//! Engine adapter: one JSON-in / JSON-out surface over `bs-engine` used by the CLI, MCP server
//! and the desktop app's `simulate` command.
use crate::diag::DiagJson;
use serde_json::Value;

/// A transient or DC sweep as `serde_json::to_value` gives it. Inside a `bs_cols::Scope` (the desktop app's packed
/// results, the CLI and MCP hub) the columns move into the scope's store instead of being copied there, so a run of
/// gigabytes is held once, not twice; the value and its markers are the ones `to_value` gives in the scope.
pub fn waves_value(mut w: bs_engine::Waves) -> Value {
    if !bs_cols::active() {
        return serde_json::to_value(&w).unwrap_or(Value::Null);
    }
    let t = bs_cols::put(std::mem::take(&mut w.t));
    let cols: Vec<Result<usize, Vec<f64>>> = w.series.iter_mut().map(|s| bs_cols::put(std::mem::take(&mut s.values))).collect();
    let mut v = serde_json::to_value(&w).unwrap_or(Value::Null);
    let mark = |c: Result<usize, Vec<f64>>| match c {
        Ok(k) => bs_cols::marker(k),
        Err(short) => serde_json::to_value(short).unwrap_or(Value::Null),
    };
    v["t"] = mark(t);
    if let Some(series) = v.get_mut("series").and_then(|s| s.as_array_mut()) {
        for (s, c) in series.iter_mut().zip(cols) {
            s["values"] = mark(c);
        }
    }
    v
}

/// Validate a `.bsc` document. Returns every Diag (errors and warnings).
pub fn validate(json: &str) -> Vec<DiagJson> {
    let json = json.strip_prefix('\u{feff}').unwrap_or(json);
    if let Err(e) = serde_json::from_str::<Value>(json) {
        return vec![DiagJson::error(
            "E_PARSE",
            format!("The circuit is not valid JSON: {e}."),
            "Fix the JSON syntax at that line and column, or re-save the file from BetterSPICE.",
        )];
    }
    let d = format_diags(json);
    if !d.is_empty() {
        return d;
    }
    imp::validate(json)
}

/// The checks the app makes when it opens a file (ui/src/editor/docops.ts `normalizeDoc`) that the engine's loader
/// does not (D31): the format version is the number 1, and every part has an id, used once. Without them validate
/// passed a file the app refuses to open. Empty when the text is not a JSON object (other checks report that).
pub fn format_diags(json: &str) -> Vec<DiagJson> {
    let json = json.strip_prefix('\u{feff}').unwrap_or(json);
    let Ok(Value::Object(o)) = serde_json::from_str::<Value>(json) else { return Vec::new() };
    let mut out = Vec::new();
    match o.get("bsc") {
        Some(v) if v.as_f64() == Some(1.0) => {}
        v => out.push(DiagJson::error(
            "E_PARSE",
            match v {
                None => "Unsupported .bsc file: the \"bsc\" format version is missing, expected 1.".to_string(),
                Some(v) => format!("Unsupported .bsc version: \"bsc\" is {}, expected 1.", crate::mcp::clip_text(&v.to_string(), 40)),
            },
            "Set \"bsc\": 1 at the top of the file, or re-save the file from BetterSPICE.",
        )),
    }
    let mut seen = std::collections::HashSet::new();
    for (i, p) in o.get("parts").and_then(|p| p.as_array()).into_iter().flatten().enumerate() {
        match p.get("id").and_then(|v| v.as_str()) {
            Some(id) if !id.is_empty() => {
                if !seen.insert(id.to_string()) {
                    out.push(DiagJson::error("E_PARSE", format!("Part id {} is used twice.", crate::mcp::clip_text(id, 60)), "Give every part its own id (R1, R2, ...)."));
                }
            }
            _ => out.push(DiagJson::error("E_PARSE", format!("parts[{i}] has no \"id\"."), "Give every part a unique id, a string such as R1 or C2.")),
        }
    }
    out
}

/// A `.bsc` document read and parsed once for a command-line run (`bspice op`, `tran`, `ac`, `dc`): the file model (when
/// the text parses) and the diagnostics the run reports before loading it, in the order the two old paths reported them.
pub struct RunDocument {
    /// The text the run was given (the vendor route needs it; the model and the diagnostics came from it).
    pub text: String,
    /// The parsed document; `None` when the text does not parse (then `diags` says why).
    pub file: Option<bs_engine::BscFile>,
    /// The diagnostics `format_diags` + `load_in` report for this text, in their order.
    pub diags: Vec<DiagJson>,
}

/// A finished simulation as the command line writes it.
pub enum SimOutput {
    /// The result as a JSON value (the CSV path, and the analyses without a typed result).
    Value(Value),
    /// The result as JSON text, plus its diagnostics as the compact JSON lines printed on stderr. For `op`, `tran`, `ac`
    /// and `dc` the text is written straight from the typed result: the same bytes, without a `serde_json::Value` tree.
    Json { text: String, diags: Vec<String> },
}

/// Whether the text states the format version, i.e. the top level object has a `"bsc"` key: the run's format check needs
/// that, and a missing `bsc` is accepted by the parser (it defaults to 1) but refused by the app's check. Reads only the
/// top level. `None` when the scan cannot follow the text (then the caller asks `format_diags`, which is exact); the
/// scan only walks valid JSON, which the caller has just parsed.
fn format_version_stated(json: &str) -> Option<bool> {
    fn ws(b: &[u8], mut i: usize) -> usize {
        while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
        }
        i
    }
    /// The index after the string that starts at `i` (an opening quote), escapes included.
    fn string(b: &[u8], mut i: usize) -> Option<usize> {
        debug_assert_eq!(b.get(i), Some(&b'"'));
        i += 1;
        while i < b.len() {
            match b[i] {
                b'\\' => i += 2,
                b'"' => return Some(i + 1),
                _ => i += 1,
            }
        }
        None
    }
    /// The index after the container that starts at `i` (an opening bracket); a string is skipped whole.
    fn container(b: &[u8], mut i: usize, open: u8, close: u8) -> Option<usize> {
        let mut depth = 0usize;
        while i < b.len() {
            match b[i] {
                b'"' => i = string(b, i)?,
                c if c == open => {
                    depth += 1;
                    i += 1;
                }
                c if c == close => {
                    depth -= 1;
                    i += 1;
                    if depth == 0 {
                        return Some(i);
                    }
                }
                _ => i += 1,
            }
        }
        None
    }
    /// The index after the value that starts at `i`.
    fn value(b: &[u8], i: usize) -> Option<usize> {
        let i = ws(b, i);
        match *b.get(i)? {
            b'"' => string(b, i),
            b'{' => container(b, i, b'{', b'}'),
            b'[' => container(b, i, b'[', b']'),
            _ => {
                let mut j = i;
                while j < b.len() && !matches!(b[j], b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r') {
                    j += 1;
                }
                (j > i).then_some(j)
            }
        }
    }
    let b = json.as_bytes();
    let i = ws(b, 0);
    if *b.get(i)? != b'{' {
        return Some(false);
    }
    let mut i = ws(b, i + 1);
    loop {
        match *b.get(i)? {
            b'}' => return Some(false),
            b'"' => {
                let end = string(b, i)?;
                let key: String = serde_json::from_str(&json[i..end]).ok()?;
                if key == "bsc" {
                    return Some(true);
                }
                i = ws(b, end);
                if *b.get(i)? != b':' {
                    return None;
                }
                i = ws(b, value(b, i + 1)?);
                match *b.get(i)? {
                    b',' => i = ws(b, i + 1),
                    b'}' => return Some(false),
                    _ => return None,
                }
            }
            _ => return None,
        }
    }
}

/// The `format_diags` checks on the model `parse_file` just built: the format version (only a missing `bsc` can be wrong
/// once the text parses: any other value fails the parse itself) and the part ids. A text whose `bsc` key the scan cannot
/// place is checked by `format_diags` itself, so the diagnostics are the ones the old path gave.
fn format_diags_parsed(text: &str, f: &bs_engine::BscFile) -> Vec<DiagJson> {
    let Some(stated) = format_version_stated(text) else { return format_diags(text) };
    let mut out = Vec::new();
    if !stated {
        out.push(DiagJson::error(
            "E_PARSE",
            "Unsupported .bsc file: the \"bsc\" format version is missing, expected 1.",
            "Set \"bsc\": 1 at the top of the file, or re-save the file from BetterSPICE.",
        ));
    }
    let mut seen = std::collections::HashSet::new();
    for (i, p) in f.parts.iter().enumerate() {
        let id = p.id.as_str();
        if id.is_empty() {
            out.push(DiagJson::error("E_PARSE", format!("parts[{i}] has no \"id\"."), "Give every part a unique id, a string such as R1 or C2."));
        } else if !seen.insert(id.to_string()) {
            out.push(DiagJson::error("E_PARSE", format!("Part id {} is used twice.", crate::mcp::clip_text(id, 60)), "Give every part its own id (R1, R2, ...)."));
        }
    }
    out
}

/// Parse a `.bsc` document once for a command-line run. `simulate_path` used to parse it three times: `accurate_needed`
/// asked the vendor question with a whole `bs_engine::parse`, `format_diags` built a `serde_json::Value` for the `bsc` and
/// part-id checks, and `load_in` parsed and netlisted again. This is the one parse: the format checks read the same model,
/// and the vendor question does too ([`vendor_needed`]). The diagnostics are the same ones, in the same order: the format
/// checks first (from the model, or from `format_diags` on a text that does not parse) and then the loader's.
pub fn parse_run(text: String) -> RunDocument {
    #[cfg(feature = "engine")]
    {
        match bs_engine::circuit::parse_file(&text) {
            Ok(f) => {
                let diags = format_diags_parsed(&text, &f);
                RunDocument { text, file: Some(f), diags }
            }
            Err(e) => {
                // a text that does not parse: `format_diags` reported its own findings first (a wrong or missing `bsc`,
                // a part without an id) and the loader's parse error came only when it found none
                let d = format_diags(&text);
                RunDocument { text, file: None, diags: if d.is_empty() { imp::conv(e) } else { d } }
            }
        }
    }
    #[cfg(not(feature = "engine"))]
    {
        let diags = format_diags(&text);
        RunDocument { text, file: None, diags }
    }
}

/// Does the document need the vendor (ngspice) route? `accurate_needed` answered this with a second full parse; the answer
/// is the same on the model this run parsed (`needs_accurate_file`), with the parts netlisting keeps and the inline sheets.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn vendor_needed(doc: &RunDocument) -> bool {
    #[cfg(feature = "engine")]
    {
        doc.file.as_ref().is_some_and(crate::models_cmd::bs_models::accurate::needs_accurate_file)
    }
    #[cfg(not(feature = "engine"))]
    {
        false
    }
}

/// The native run of a document [`parse_run`] read: the format checks, then the sheet files, the netlist, the checks and
/// the analysis. `as_text`: the result as JSON text (the command line's JSON output) instead of a value.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn simulate_document(doc: RunDocument, base: &std::path::Path, analysis: &str, params: &Value, as_text: bool) -> Result<SimOutput, Vec<DiagJson>> {
    if !doc.diags.is_empty() {
        return Err(doc.diags);
    }
    #[cfg(feature = "engine")]
    {
        let Some(f) = doc.file else {
            return Err(doc.diags);
        };
        let c = imp::load_parsed(f, base)?;
        imp::simulate_circuit_out(&c, analysis, params, as_text && !bs_cols::active())
    }
    #[cfg(not(feature = "engine"))]
    {
        imp::simulate(&doc.text, analysis, params).map(SimOutput::Value)
    }
}

/// Run an analysis. `analysis` is one of `op`, `tran`, `ac`, `dc` (alias `dc_sweep`), `noise`, `pz`, `loopgain`, `tf`,
/// `four`.
/// `params`: tran `{stop, maxStep}`, ac `{source, fStart, fStop, ptsPerDec}`,
/// dc `{source, start, stop, step}`, tf `{source, output}`, sens `{output, param}`
/// four `{freq, output, harmonics, grid, periods, settle, stop, maxStep}`.
/// Numbers may be strings with SI suffixes ("10m", "1u", "1meg").
/// Missing tran params fall back to `sim.simulate` in the file; missing four settings fall back to `sim.four`, then to
/// the ngspice-47 defaults (`freq`: the first source's frequency).
/// The result is the engine's result object with an extra `"analysis"` key.
pub fn simulate(json: &str, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
    imp::simulate(json, analysis, params)
}

/// Validate a `.bsc` file from disk, resolving its child sheet files (`bs_engine::load_path`).
pub fn validate_path(path: &std::path::Path) -> Vec<DiagJson> {
    match read_file(path) {
        Err(d) => d,
        Ok(t) => {
            let d = validate(&t);
            if d.iter().any(|x| x.code == "E_PARSE") {
                return d;
            }
            #[cfg(feature = "engine")]
            {
                match imp::load_in(&t, &base_of(path)) {
                    Ok(c) => imp::conv(imp::validate_files(&c, &base_of(path))),
                    Err(d) => d,
                }
            }
            #[cfg(not(feature = "engine"))]
            {
                d
            }
        }
    }
}

/// Engine Diags in the CLI's JSON shape.
#[cfg(feature = "engine")]
pub fn conv_diags(d: Vec<bs_engine::Diag>) -> Vec<DiagJson> {
    imp::conv(d)
}

/// `simulate` for an in-memory document saved at `path` (sheet files resolve next to it); falls back
/// to `simulate` when there is no path.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn simulate_in(json: &str, path: Option<&std::path::Path>, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        if let Some(base) = path.and_then(|p| p.parent()) {
            let c = imp::load_in(json, base)?;
            return imp::simulate_circuit(&c, analysis, params);
        }
    }
    simulate(json, analysis, params)
}

/// `validate` for an in-memory document saved at `path` (sheet files resolve next to it).
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn validate_in(json: &str, path: Option<&std::path::Path>) -> Vec<DiagJson> {
    #[cfg(feature = "engine")]
    {
        if let Some(base) = path.and_then(|p| p.parent()) {
            if serde_json::from_str::<Value>(json).is_ok() {
                return match imp::load_in(json, base) {
                    Ok(c) => imp::conv(imp::validate_files(&c, base)),
                    Err(d) => d,
                };
            }
        }
    }
    validate(json)
}

/// The diagnostics of an operating point: its run-time warnings (a diode across a source, a part over a rating it carries,
/// the convergence doctor's note) or, if it fails, the errors. Empty without the engine or when the circuit does not load.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn op_diags(json: &str, path: Option<&std::path::Path>) -> Vec<DiagJson> {
    #[cfg(feature = "engine")]
    {
        let loaded = match path.and_then(|p| p.parent()) {
            Some(base) => imp::load_in(json, base).ok(),
            None => bs_engine::load(json).ok(),
        };
        if let Some(c) = loaded {
            return match bs_engine::analysis::op(&c) {
                Ok(r) => imp::conv(r.diags),
                Err(d) => imp::conv(d),
            };
        }
    }
    Vec::new()
}

/// A `.bsc` file's text (bs_cli::fsx::read_text: BOM dropped, folders / binary / non-UTF-8 files named), as a Diag.
pub fn read_file(path: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    crate::fsx::read_text(path).map_err(|m| vec![DiagJson::error("E_FILE", m, "Pass an existing .bsc file.")])
}

/// The base folder for a file's sheet / model references: its parent, `.` for a bare file name.
#[allow(dead_code)]
fn base_of(path: &std::path::Path) -> std::path::PathBuf {
    match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => std::path::PathBuf::from("."),
    }
}

/// `simulate` for a file on disk (child sheets resolved).
pub fn simulate_path(path: &std::path::Path, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
    let t = read_file(path)?;
    // a file the app would not open does not run here either (D31)
    let d = format_diags(&t);
    if !d.is_empty() {
        return Err(d);
    }
    #[cfg(feature = "engine")]
    {
        let c = imp::load_in(&t, &base_of(path))?;
        imp::simulate_circuit(&c, analysis, params)
    }
    #[cfg(not(feature = "engine"))]
    {
        imp::simulate(&t, analysis, params)
    }
}

/// A derating and smoke report (`bspice derate`, MCP `get_derating`): every non-ground part against every rating its
/// kind carries, as the percent of the rating, with the PASS / DERATE / SMOKE verdict on the worst peak over the run and
/// the derating limit. Returns the report object (`file`, `limit`, `analysis`, `summary`, `rows`), the shape the CLI's
/// `--json`, the MCP tool and the report section all use.
#[cfg(feature = "engine")]
pub fn derate_path(path: &std::path::Path, params: &Value) -> Result<Value, Vec<DiagJson>> {
    let t = read_file(path)?;
    let d = format_diags(&t);
    if !d.is_empty() {
        return Err(d);
    }
    imp::derate(&t, Some(path), params)
}

/// [`derate_path`] for an in-memory document (the MCP server's open circuit); sheet references resolve against `path`.
#[cfg(feature = "engine")]
pub fn derate_in(json: &str, path: Option<&std::path::Path>, params: &Value) -> Result<Value, Vec<DiagJson>> {
    let d = format_diags(json);
    if !d.is_empty() {
        return Err(d);
    }
    imp::derate(json, path, params)
}

#[cfg(not(feature = "engine"))]
pub fn derate_path(_path: &std::path::Path, _params: &Value) -> Result<Value, Vec<DiagJson>> {
    Err(vec![DiagJson::error(
        "E_ENGINE_MISSING",
        "The derating report needs the simulation engine. This build does not include it.",
        "Rebuild with `cargo build -p bs-cli --features engine` once crates/bs-engine is merged.",
    )])
}

#[cfg(not(feature = "engine"))]
pub fn derate_in(_json: &str, _path: Option<&std::path::Path>, _params: &Value) -> Result<Value, Vec<DiagJson>> {
    Err(vec![DiagJson::error(
        "E_ENGINE_MISSING",
        "The derating report needs the simulation engine. This build does not include it.",
        "Rebuild with `cargo build -p bs-cli --features engine` once crates/bs-engine is merged.",
    )])
}

/// The per-part verdicts of a derating report (P4): the report's and the HTML page's verdict tiles count parts, never
/// rows. A part's state is the worst of its rows, so a part with two PASS rows counts once and a part with a SMOKE row
/// and a PASS row counts as a smoke. `rated` counts the parts with a rating (a `NOT_CHECKED` row with no rating is not
/// one), `checked` the rated parts that have at least one judged row (PASS, DERATE or SMOKE).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DeratePartCounts {
    pub rated: usize,
    pub checked: usize,
    pub pass: usize,
    pub derate: usize,
    pub smoke: usize,
    pub no_rating: usize,
    pub not_checked: usize,
}

/// The per-part counts of the derating JSON object (`file`, `limit`, `analysis`, `summary`, `rows`), see
/// [`DeratePartCounts`]: the caller reads the parts, so the tiles and `--fail-on` agree with each other and never mix a
/// row count with a part count.
pub fn derate_part_counts(v: &Value) -> DeratePartCounts {
    // report order is worst first, so a part's first row is its worst; rank explicitly so the counts never depend on it
    fn rank(state: &str) -> u8 {
        match state {
            "SMOKE" => 0,
            "DERATE" => 1,
            "PASS" => 2,
            "NOT_CHECKED" => 3,
            _ => 4,
        }
    }
    let mut parts: Vec<(&str, u8, bool)> = Vec::new();
    for r in v["rows"].as_array().into_iter().flatten() {
        let Some(part) = r["part"].as_str() else { continue };
        let state = rank(r["state"].as_str().unwrap_or(""));
        let rated = r["key"].as_str().is_some_and(|k| k != "none");
        match parts.iter_mut().find(|(p, _, _)| *p == part) {
            Some((_, worst, has_rating)) => {
                if state < *worst {
                    *worst = state;
                }
                *has_rating |= rated;
            }
            None => parts.push((part, state, rated)),
        }
    }
    let mut c = DeratePartCounts::default();
    for (_, state, rated) in &parts {
        if *rated {
            c.rated += 1;
        }
        match state {
            0 => c.smoke += 1,
            1 => c.derate += 1,
            2 => c.pass += 1,
            3 => c.not_checked += 1,
            _ => c.no_rating += 1,
        }
    }
    c.checked = c.pass + c.derate + c.smoke;
    c
}

/// The line that says which analysis the report judged (P4): the operating point, a transient, or both.
fn derate_analysis(v: &Value) -> String {
    let q = bs_verify::report_html::q;
    let op = v["analysis"]["op"].as_bool().unwrap_or(false);
    let tran = &v["analysis"]["tran"];
    let failed = v["note"].as_str().is_some_and(|n| n.starts_with("The transient failed"));
    let tran_line = |t: &Value| {
        let stop = t["stop"].as_f64().unwrap_or(f64::NAN);
        let step = t["maxStep"].as_f64().unwrap_or(f64::NAN);
        format!("a transient 0 to {} (max step {})", q(stop, "s"), q(step, "s"))
    };
    match (op, tran.is_object(), failed) {
        (_, true, true) => "Analysis: the operating point alone (the transient failed, the note says why).".to_string(),
        (true, true, false) => format!("Analysis: the operating point and {}; the worse of the two is judged.", tran_line(tran)),
        (true, false, _) => "Analysis: the operating point alone.".to_string(),
        (false, true, false) => format!("Analysis: {} alone.", tran_line(tran)),
        _ => "Analysis: no result was recorded.".to_string(),
    }
}

/// The text table `bspice derate` prints: the rated rows, the parts with no rating, and the counts.
pub fn derate_text(v: &Value) -> String {
    let q = bs_verify::report_html::q;
    let file = v["file"].as_str().unwrap_or("circuit");
    let limit = v["limit"].as_f64().unwrap_or(80.0);
    let mut out = format!(
        "Derating and smoke report: {file}\n{}\nLimit {limit:.0} % of every rating; the verdict is on the worst peak over the run.\n\n",
        derate_analysis(v)
    );
    if let Some(note) = v["note"].as_str() {
        out.push_str(&format!("Note: {note}\n\n"));
    }
    out.push_str(&format!(
        "{:<10} {:<8} {:<21} {:<19} {:>13} {:>13} {:>8} {:>6} {:>11}  {}\n",
        "PART", "KIND", "RATING", "WHAT", "WORST", "RATING", "%", "LIMIT", "TIME", "STATE"
    ));
    let (mut no_rating, mut not_checked) = (Vec::new(), Vec::new());
    let mut rated = 0;
    for r in v["rows"].as_array().into_iter().flatten() {
        let part = r["part"].as_str().unwrap_or("");
        let kind = r["kind"].as_str().unwrap_or("");
        match r["state"].as_str().unwrap_or("") {
            "NO_RATING" => {
                no_rating.push(format!("{part} ({kind})"));
                continue;
            }
            "NOT_CHECKED" => {
                not_checked.push(match r["note"].as_str() {
                    Some(n) => format!("{part} ({kind}): {n}"),
                    None => format!("{part} ({kind})"),
                });
                continue;
            }
            state => {
                rated += 1;
                let unit = r["unit"].as_str().unwrap_or("");
                let time = match r["time"].as_f64() {
                    Some(t) => q(t, "s"),
                    None => "-".into(),
                };
                out.push_str(&format!(
                    "{:<10} {:<8} {:<21} {:<19} {:>13} {:>13} {:>8} {:>6} {:>11}  {}\n",
                    part,
                    kind,
                    r["key"].as_str().unwrap_or(""),
                    r["what"].as_str().unwrap_or(""),
                    q(r["value"].as_f64().unwrap_or(f64::NAN), unit),
                    q(r["rating"].as_f64().unwrap_or(f64::NAN), unit),
                    format!("{:.1}", r["percent"].as_f64().unwrap_or(f64::NAN)),
                    format!("{limit:.0}"),
                    time,
                    state
                ));
            }
        }
    }
    if rated == 0 {
        out.push_str("(no part has a rating set)\n");
    }
    if !no_rating.is_empty() {
        out.push_str(&format!("\nParts with no rating ({}): {}\n", no_rating.len(), no_rating.join(", ")));
    }
    if !not_checked.is_empty() {
        out.push_str(&format!("Not checked ({}): {}\n", not_checked.len(), not_checked.join(", ")));
    }
    let s = &v["summary"];
    let n = |k: &str| s[k].as_u64().unwrap_or(0);
    let p = derate_part_counts(v);
    // the counts are labelled for what they are: the parts are the verdicts (a part with two rows counts once), the
    // summary's pass/derate/smoke/noRating/notChecked are rows of the table
    out.push_str(&format!(
        "\n{} parts: {} with a rating ({} checked). Parts: {} over a rating, {} over the {} % limit, {} under it. Rows: {} pass, {} derate, {} smoke, {} no rating, {} not checked.\n",
        n("parts"),
        n("rated"),
        p.checked,
        p.smoke,
        p.derate,
        limit,
        p.pass,
        n("pass"),
        n("derate"),
        n("smoke"),
        n("noRating"),
        n("notChecked")
    ));
    out
}

/// The self-contained HTML page `bspice derate --html out.html` writes: the same table as [`derate_text`], with the
/// report's own stylesheet and the smoke rows first.
pub fn derate_html(v: &Value) -> String {
    use bs_verify::html::esc;
    use bs_verify::report_html::{head, pct_fine, q, th, verdict_tile};
    let file = v["file"].as_str().unwrap_or("circuit");
    let limit = v["limit"].as_f64().unwrap_or(80.0);
    let mut b = format!("<h1>Derating and smoke report</h1><p class=\"sub\">{}</p>", esc(file));
    // the tiles count parts, never rows (a part with two PASS rows is one part under the limit)
    let p = derate_part_counts(v);
    let mut tiles = String::new();
    tiles.push_str(&verdict_tile(
        "Smoke",
        if p.smoke > 0 { "fail" } else { "pass" },
        &format!("{} over a rating", p.smoke),
        "A part over 100 % of a rating. The derating verdict is on the worst peak over the run, the figure the live view flags.",
    ));
    tiles.push_str(&verdict_tile(
        "Derating",
        if p.derate > 0 { "warn" } else { "pass" },
        &format!("{} over the {limit:.0} % limit", p.derate),
        "A part over the derating limit but not over its rating.",
    ));
    // a green Pass tile only when every part with a rating was checked and none is over the limit: a not-checked part
    // must never sit beside a "pass" claim
    let all_checked = p.rated > 0 && p.checked == p.rated;
    let pass_ok = all_checked && p.smoke == 0 && p.derate == 0;
    tiles.push_str(&verdict_tile(
        "Pass",
        if pass_ok { "pass" } else { "na" },
        &format!("{} under the limit", p.pass),
        &if p.rated == 0 {
            "No part has a rating set.".to_string()
        } else if all_checked {
            format!("{} parts with a rating were checked.", p.rated)
        } else {
            format!("{} of {} parts with a rating were checked.", p.checked, p.rated)
        },
    ));
    tiles.push_str(&verdict_tile(
        "No rating",
        "na",
        &format!("{} not listed as rated", p.no_rating),
        "Every part with no rating its kind uses is listed below, never left out.",
    ));
    tiles.push_str(&verdict_tile("Not checked", "na", &format!("{} not checked", p.not_checked), "A bypassed part, or one no result could be read for."));
    b.push_str(&format!("<h3>Verdicts</h3><div class=\"verdicts\">{tiles}</div>"));
    b.push_str(&format!(
        "<div class=\"kv\"><div>derating limit</div><div>{limit:.0} % of every rating</div><div>analysis</div><div>{}</div></div>",
        esc(match (v["analysis"]["op"].as_bool().unwrap_or(false), v["analysis"]["tran"].is_object()) {
            (true, true) => "the operating point and a recorded transient, the worse of the two is reported",
            (true, false) => "the operating point alone",
            (false, true) => "a recorded transient alone",
            _ => "no result",
        })
    ));
    b.push_str("<h3>Every rated part</h3><table>");
    b.push_str(&th(&["Part", "Type", "Rating", "What", ">Worst", ">Rating", ">% of rating", ">Limit", ">Time", "State", "Note"]));
    let (mut no_rating, mut not_checked) = (Vec::new(), Vec::new());
    let mut rated = 0;
    for r in v["rows"].as_array().into_iter().flatten() {
        let part = r["part"].as_str().unwrap_or("");
        let kind = r["kind"].as_str().unwrap_or("");
        let state = r["state"].as_str().unwrap_or("");
        let note = r["note"].as_str().unwrap_or("");
        if state == "NO_RATING" {
            no_rating.push(format!("{part} ({kind})"));
            continue;
        }
        if state == "NOT_CHECKED" {
            not_checked.push(if note.is_empty() { format!("{part} ({kind})") } else { format!("{part} ({kind}): {note}") });
            continue;
        }
        rated += 1;
        let unit = r["unit"].as_str().unwrap_or("");
        let time = match r["time"].as_f64() {
            Some(t) => q(t, "s"),
            None => "\u{2013}".into(),
        };
        let (cls, word) = match state {
            "SMOKE" => ("fail", "SMOKE"),
            "DERATE" => ("warn", "DERATE"),
            _ => ("pass", "PASS"),
        };
        b.push_str(&format!(
            "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{limit:.0} %</td><td class=\"n\">{}</td><td><span class=\"{cls}\">{word}</span></td><td class=\"sub\">{}</td></tr>",
            esc(part),
            esc(kind),
            esc(r["key"].as_str().unwrap_or("")),
            esc(r["what"].as_str().unwrap_or("")),
            q(r["value"].as_f64().unwrap_or(f64::NAN), unit),
            q(r["rating"].as_f64().unwrap_or(f64::NAN), unit),
            pct_fine(r["percent"].as_f64().unwrap_or(f64::NAN)),
            time,
            esc(note)
        ));
    }
    if rated == 0 {
        b.push_str("<tr><td colspan=\"11\" class=\"sub\">No part has a rating set, so there is nothing to compare.</td></tr>");
    }
    b.push_str("</table>");
    b.push_str("<p class=\"sub\">The worst figure is the peak over the run for voltage and current, and the peak power. A power row also carries the average over 1 % of the run in the JSON. A percent over 100 % of the rating is a smoke, over the derating limit a derate, exactly 100 % a derate. A polarised capacitor also gets its 0.5 V reverse margin as a rating row.</p>");
    b.push_str(&format!("<h3>Parts with no rating ({})</h3>", no_rating.len()));
    b.push_str(&format!("<p class=\"sub\">{}</p>", if no_rating.is_empty() { "Every part has a rating its kind uses.".to_string() } else { esc(&no_rating.join(", ")) }));
    if !not_checked.is_empty() {
        b.push_str(&format!("<h3>Not checked ({})</h3><p class=\"sub\">{}</p>", not_checked.len(), esc(&not_checked.join(", "))));
    }
    if let Some(note) = v["note"].as_str() {
        b.push_str(&format!("<div class=\"note\">{}</div>", esc(note)));
    }
    let body = format!("<main>{b}<footer class=\"end\">Generated by BetterSPICE. Print this page to PDF from the browser for a paper copy.</footer></main></body></html>\n");
    format!("{}{}", head(&format!("{file}: derating and smoke"), "auto"), body)
}

/// ngspice netlist of a `.bsc` file on disk (child sheets resolved). It is the deck Simulate runs: the lines the run
/// leaves out of model text (`.control` blocks and the rest, `bs_ngspice::without_deck_scripts`) are comments here too.
pub fn export_spice_path(path: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    export_spice_path_with(path, false)
}

/// [`export_spice_path`] with the P17 hierarchical option: `hier: true` writes one `.subckt` per sheet definition and
/// one `X` line per placement instead of the flat deck. The shape stays the flat CLI deck's (no analysis lines, no
/// `.end`); flat stays the default and byte-identical. A circuit Simulate runs on the accurate (vendor-model) deck is
/// refused with the parts named: the accurate deck is flat, so there is no hierarchical form of it to write.
pub fn export_spice_path_with(path: &std::path::Path, hier: bool) -> Result<String, Vec<DiagJson>> {
    #[cfg(feature = "spice-export")]
    {
        spice_deck_of(path, hier).map(|d| bs_ngspice::without_deck_scripts(&d))
    }
    #[cfg(not(feature = "spice-export"))]
    {
        // without the exporter the flat call says why; `hier` cannot do better
        drop(hier);
        export_spice(&read_file(path)?)
    }
}

#[cfg(feature = "spice-export")]
fn spice_deck_of(path: &std::path::Path, hier: bool) -> Result<String, Vec<DiagJson>> {
    let text = read_file(path)?;
    let base = base_of(path);
    if hier {
        // the hierarchical writer needs the raw document: loading flattens the sheets away
        return hier_deck_of(&text, &base);
    }
    let c = imp::load_in(&text, &base)?;
    let subckt = c.parts.iter().any(|p| p.kind == "subckt" && p.str("model").map(|m| !m.is_empty()).unwrap_or(false));
    // a built-in part with a vendor model (an op-amp with a catalog modelId) runs that model in Simulate, so the
    // export is the deck Simulate runs too: it wrote the behavioural stand-in before, which is not what Simulate runs
    if !subckt && bs_models::accurate::needs_accurate(&c) {
        if let Ok((deck, _)) = bs_models::accurate::accurate_deck(&c, &base_of(path), &[]) {
            return Ok(deck);
        }
    }
    if subckt {
        // the deck Simulate runs, as File > Export SPICE netlist writes it (bs_models::accurate::export_deck_json):
        // each p.lib / modelId found as Simulate and verify find it (bs_models::accurate::resolve_vendor). Only a
        // model that lookup does not know falls back to the KiCad-Spice-Library lookup, and when neither finds it
        // the error is verify's (bs_verify::vendor::simulate_deck): the file and every place both lookups tried
        let dir = base_of(path);
        return match bs_models::accurate::accurate_deck(&c, &dir, &[]) {
            Ok((deck, _)) => Ok(deck),
            Err(_) => {
                let lib = bs_verify::vendor::default_library();
                bs_verify::vendor::simulate_deck(&c, Some(&dir), lib.as_deref(), None)
                    .map_err(|m| vec![DiagJson::error("E_MODEL", m, "Check the part's model, lib and pinmap, or set BSPICE_MODELS to the Model library folder.")])
            }
        };
    }
    Ok(bs_engine::export::to_spice(&c))
}

/// The hierarchical deck of a raw `.bsc` text whose sheet `file`s are relative to `base` (P17). The flat circuit is
/// built first: it runs the same checks the flat export runs and decides whether Simulate would run the accurate
/// (vendor-model) deck. Then the engine's writer reads the raw document itself, because loading flattens the sheets
/// away.
#[cfg(feature = "spice-export")]
fn hier_deck_of(src: &str, base: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    let c = imp::load_in(src, base)?;
    if bs_models::accurate::needs_accurate(&c) {
        return Err(hier_needs_accurate(&c));
    }
    bs_engine::export_hier::to_spice_hier(src, base).map_err(imp::conv)
}

/// The `--hier` / `hier: true` refusal for a circuit Simulate runs on the accurate (vendor-model) deck: the accurate
/// deck is flat, so there is no hierarchical form of it to write. The parts are named with their model (and their
/// sheet, in the flat id prefix); a flat or behavioural deck under this option would be a silent lie.
#[cfg(feature = "spice-export")]
fn hier_needs_accurate(c: &bs_engine::Circuit) -> Vec<DiagJson> {
    let mut parts = Vec::new();
    for p in &c.parts {
        if p.kind != "subckt" && !bs_models::accurate::has_vendor_model(p) {
            continue;
        }
        let model = ["model", "modelId"].iter().find_map(|k| p.str(k)).map(str::trim).filter(|s| !s.is_empty());
        parts.push(match model {
            Some(m) => format!("{} ({m})", p.id),
            None => p.id.clone(),
        });
    }
    let list = if parts.is_empty() { "This circuit".to_string() } else { parts.join(", ") };
    vec![DiagJson::error(
        "E_MODEL",
        format!("{list}: hierarchical export does not write vendor models."),
        "Export the flat netlist without --hier, or remove the vendor models.",
    )]
}

/// Faust program of a `.bsc` file on disk (`bspice export-faust`, bs_engine::export_faust) with the export's notes. Empty
/// lists take the circuit's own inputs and outputs, fmax 0 the default.
/// The options of `bspice export-faust` (bs_engine::export_faust::FaustOpts without the engine types).
#[derive(Clone, Debug, Default)]
pub struct FaustCli {
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    /// 0: the default
    pub fmax: f64,
    /// `auto`, `sos` or `dk` (checked by the caller)
    pub method: String,
    /// empty: the default rates
    pub srs: Vec<f64>,
    /// 0: the default
    pub iters: usize,
    /// None: every control the dk method can make live; Some(empty): all frozen (`--controls none`)
    pub controls: Option<Vec<String>>,
    /// dk oversampling factor, 1: none
    pub oversample: usize,
    /// dk: op-amps clip at their rails (`--opamps rails`)
    pub opamp_rails: bool,
    /// dk port solver: newton (or empty), table, omega
    pub solver: String,
}

#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn export_faust_path(path: &std::path::Path, f: FaustCli) -> Result<(String, Vec<DiagJson>), Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        use bs_engine::export_faust::{FaustOpts, Method};
        let c = imp::load_in(&read_file(path)?, &base_of(path))?;
        let o = FaustOpts {
            inputs: f.inputs,
            outputs: f.outputs,
            fmax: f.fmax,
            source_name: path.file_name().map(|n| n.to_string_lossy().into_owned()),
            method: Method::parse(&f.method).unwrap_or_default(),
            srs: f.srs,
            iters: f.iters,
            controls: f.controls,
            oversample: f.oversample,
            opamp_rails: f.opamp_rails,
            solver: bs_engine::export_faust::PortSolver::parse(&f.solver).unwrap_or_default(),
        };
        let x = bs_engine::export_faust::to_faust(&c, &o).map_err(imp::conv)?;
        Ok((x.text, imp::conv(x.notes)))
    }
    #[cfg(not(feature = "engine"))]
    {
        Err(vec![faust_engine_missing()])
    }
}

/// The Faust export of an in-memory document saved at `path` (sheet files resolve next to it), for the MCP
/// `export_faust`: `opts` as bs_engine::export_faust::FaustOpts::from_json reads them (an `out` key is the caller's).
/// Returns `{text, method, notes, controls}`.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn export_faust_doc(json: &str, path: Option<&std::path::Path>, opts: &Value) -> Result<Value, Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        use bs_engine::export_faust::{to_faust, FaustOpts};
        let base = path.map(base_of).unwrap_or_else(|| std::path::PathBuf::from("."));
        let c = imp::load_in(json, &base)?;
        let mut o = FaustOpts::from_json(opts).map_err(imp::conv)?;
        if o.source_name.is_none() {
            o.source_name = path.and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned());
        }
        let x = to_faust(&c, &o).map_err(imp::conv)?;
        let controls: Vec<String> = x.controls().into_iter().map(String::from).collect();
        Ok(serde_json::json!({"text": x.text, "method": x.method, "notes": imp::conv(x.notes), "controls": controls}))
    }
    #[cfg(not(feature = "engine"))]
    {
        Err(vec![faust_engine_missing()])
    }
}

/// One circuit of `bspice verify-faust`: its sidecar (`<name>.faust.json`, if any), then the checks of
/// bs_engine::export_faust::verify. Ok(None) when the sidecar skips it, with the reason.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn verify_faust_path(path: &std::path::Path) -> Result<Result<Vec<(String, String, f64, f64, bool, String)>, String>, Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        use bs_engine::export_faust::verify::{verify, Spec};
        let side = path.with_extension("faust.json");
        let spec = match std::fs::read_to_string(&side) {
            Ok(t) => Spec::parse(&t).map_err(|e| vec![DiagJson::error("E_FILE", format!("{}: {e}.", side.display()), "Fix the sidecar: keys method, source, output, sr, stop, tol, skip, note.")])?,
            Err(_) => Spec::default(),
        };
        if let Some(why) = &spec.skip {
            return Ok(Err(why.clone()));
        }
        let c = imp::load_in(&read_file(path)?, &base_of(path))?;
        let checks = verify(&c, &spec).map_err(imp::conv)?;
        Ok(Ok(checks.into_iter().map(|k| (k.method.to_string(), k.what, k.value, k.tol, k.pass, k.how)).collect()))
    }
    #[cfg(not(feature = "engine"))]
    {
        Err(vec![faust_engine_missing()])
    }
}

/// What `bspice export-faust --list` prints: the inputs, outputs and controls the export can take, `*` on the ones it
/// takes when none is named.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn faust_interface_path(path: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        // `writeln!` into the String: the same bytes, no Result to drop (a String always takes the text)
        macro_rules! wln {
            ($t:expr, $($arg:tt)*) => {{
                $t.push_str(&format!($($arg)*));
                $t.push('\n');
            }};
        }
        let c = imp::load_in(&read_file(path)?, &base_of(path))?;
        let io = bs_engine::export_faust::interface(&c);
        let mut t = String::new();
        let mark = |d: bool| if d { "*" } else { " " };
        wln!(t, "inputs (* taken when none is named):");
        if io.inputs.is_empty() {
            wln!(t, "    none: the circuit has no voltage source");
        }
        for p in &io.inputs {
            wln!(t, "  {} {}  ({})", mark(p.default), p.name, p.why);
        }
        wln!(t, "outputs:");
        if io.outputs.is_empty() {
            wln!(t, "    none: place a voltage probe on the output, or name the net with --output");
        }
        for p in &io.outputs {
            wln!(t, "  {} {}  ({})", mark(p.default), p.name, p.why);
        }
        wln!(t, "controls (* live in the dk program, the others frozen at their value in the file):");
        if io.controls.is_empty() {
            wln!(t, "    none");
        }
        for k in &io.controls {
            let taper = k.taper.as_deref().map(|x| format!(", {x} taper")).unwrap_or_default();
            let log = if k.log { ", log" } else { "" };
            wln!(t, "  {} {}.{} = {}  ({}{}, {} to {}{})", mark(k.live), k.part, k.key, k.value, k.kind, taper, k.min, k.max, log);
        }
        let ports: Vec<&str> = io.ports.iter().map(|s| s.as_str()).collect();
        let method = io.method.as_str();
        wln!(t, "method (default): {method}");
        if !ports.is_empty() {
            wln!(t, "kept nonlinear by the dk method: {}", ports.join(", "));
        }
        let rest: Vec<&str> = io.linearized.iter().map(|s| s.as_str()).filter(|s| !ports.contains(s)).collect();
        if !rest.is_empty() {
            wln!(t, "linearized at the operating point: {}", rest.join(", "));
        }
        Ok(t)
    }
    #[cfg(not(feature = "engine"))]
    {
        Err(vec![faust_engine_missing()])
    }
}

#[cfg(not(feature = "engine"))]
fn faust_engine_missing() -> DiagJson {
    DiagJson::error("E_ENGINE_MISSING", "export-faust needs the engine. This build does not include it.", "Rebuild bs-cli with the `engine` feature.")
}

pub fn engine_available() -> bool {
    cfg!(feature = "engine")
}

/// Read a number from `params` under any of `keys` (camelCase and snake_case accepted).
pub fn num(params: &Value, keys: &[&str]) -> Option<f64> {
    keys.iter().find_map(|k| params.get(*k)).and_then(|v| match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => parse_si(s),
        _ => None,
    })
}

/// `num`, but a value that is given and is not a number is an error instead of silently running with the default
/// (`--stop abc` used to run a transient to the file's stop time and exit 0). `null` / `""` count as not given.
pub fn num_strict(params: &Value, keys: &[&str], analysis: &str) -> Result<Option<f64>, Vec<DiagJson>> {
    let Some((k, v)) = keys.iter().find_map(|k| params.get(*k).map(|v| (*k, v))) else { return Ok(None) };
    match v {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        _ => num(params, &[k]).map(Some).ok_or_else(|| {
            vec![DiagJson::error(
                "E_PARAM",
                format!("The {analysis} parameter `{k}` is {v}, which is not a number."),
                "Use a number, optionally with an SI suffix: 10m, 1u, 4.7k, 1meg.",
            )]
        }),
    }
}

pub fn text<'a>(params: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|k| params.get(*k)).and_then(|v| v.as_str())
}

/// `text`, but a value that is given and is not a name is an error instead of falling back to the default (the 3.6
/// rule: a malformed call is named, not answered with a different output). `null` / `""` count as not given.
pub fn text_strict<'a>(params: &'a Value, keys: &[&str], analysis: &str) -> Result<Option<&'a str>, Vec<DiagJson>> {
    let Some((k, v)) = keys.iter().find_map(|k| params.get(*k).map(|v| (*k, v))) else { return Ok(None) };
    match v {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        Value::String(s) => Ok(Some(s)),
        _ => Err(vec![DiagJson::error(
            "E_PARAM",
            format!("The {analysis} parameter `{k}` is {v}, which is not a name."),
            "Write the name as a string, for example OUT or V(OUT,REF).",
        )]),
    }
}

/// A number and the text after it (`5min` -> 5, "min"), from the longest prefix that parses; None without a number.
fn number_and_unit(s: &str) -> Option<(f64, String)> {
    let t = s.trim();
    if let Ok(v) = t.parse::<f64>() {
        return Some((v, String::new()));
    }
    let lower = t.to_ascii_lowercase();
    let mut best: Option<(usize, f64)> = None;
    for end in 1..=lower.len() {
        if lower.is_char_boundary(end) {
            if let Ok(v) = lower[..end].parse::<f64>() {
                best = Some((end, v));
            }
        }
    }
    let (end, v) = best?;
    Some((v, lower[end..].trim().to_string()))
}

/// A time limit (`--timeout`, the MCP `timeout`) in seconds: a plain number of seconds, or with `s`, `min` or `h`. The
/// SPICE suffixes of simulation values do not apply: `2m` was read as 2 ms (milli) and `5min` as 5 ms, so a run meant for
/// minutes stopped at once, and `2h` read as 2 s. A bare `m` is refused with the spelling for minutes.
pub fn parse_duration(s: &str) -> Result<f64, String> {
    let shown = crate::mcp::clip_text(s.trim(), 40);
    let Some((v, unit)) = number_and_unit(s) else {
        return Err(format!("{shown} is not a time. Give seconds (30 or 30s), minutes (5min) or hours (2h)."));
    };
    match unit.as_str() {
        "" | "s" => Ok(v),
        "min" => Ok(v * 60.0),
        "h" => Ok(v * 3600.0),
        "m" => Err(format!("{shown} is ambiguous: m is milli in SPICE values, not minutes. Write {}min for minutes, or {} for seconds.", fmt_plain(v), fmt_plain(v * 60.0))),
        _ => Err(format!("{shown} is not a time. Give seconds (30 or 30s), minutes (5min) or hours (2h).")),
    }
}

/// A memory size (`--max-memory`, `maxMemory`, `BSPICE_MAX_MEMORY`) in bytes: a plain number, or with `k`, `meg`, `G` or
/// `T` (powers of 1000), an optional `B` after it (`8GB`). A bare `m` (or `M`, `MB`) is milli in SPICE values: 500m was
/// half a byte, so it is refused with the spelling for megabytes.
pub fn parse_size(s: &str) -> Result<f64, String> {
    let shown = crate::mcp::clip_text(s.trim(), 40);
    let bad = || format!("{shown} is not a memory size. Give bytes with k, meg, G or T, for example 8G or 500meg.");
    let Some((v, unit)) = number_and_unit(s) else { return Err(bad()) };
    let unit = unit.strip_suffix('b').unwrap_or(&unit);
    match unit {
        "" => Ok(v),
        "k" => Ok(v * 1e3),
        "meg" => Ok(v * 1e6),
        "g" => Ok(v * 1e9),
        "t" => Ok(v * 1e12),
        "m" => Err(format!("{shown} is ambiguous: m is milli in SPICE values. Write {}meg for megabytes, or {}G.", fmt_plain(v), fmt_plain(v / 1000.0))),
        _ => Err(bad()),
    }
}

/// A number as short plain text (120, 0.5, 2.5e-5).
fn fmt_plain(v: f64) -> String {
    let t = format!("{v}");
    if t.len() > 12 {
        format!("{v:e}")
    } else {
        t
    }
}

/// Parse a number with an optional SPICE/SI suffix: `10m`, `1u`, `4.7k`, `2meg`, `1e-6`, `100n`, `5ms`.
pub fn parse_si(s: &str) -> Option<f64> {
    let t = s.trim();
    if let Ok(v) = t.parse::<f64>() {
        return Some(v);
    }
    let lower = t.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    // longest numeric prefix that parses as f64
    let mut best: Option<(usize, f64)> = None;
    for end in 1..=bytes.len() {
        if !lower.is_char_boundary(end) {
            continue;
        }
        if let Ok(v) = lower[..end].parse::<f64>() {
            best = Some((end, v));
        }
    }
    let (end, base) = best?;
    let suf = &lower[end..];
    let mult = if suf.starts_with("meg") {
        1e6
    } else if suf.starts_with("mil") {
        25.4e-6
    } else {
        match suf.chars().next() {
            None => 1.0,
            Some('f') => 1e-15,
            Some('p') => 1e-12,
            Some('n') => 1e-9,
            Some('u') | Some('µ') => 1e-6,
            Some('m') => 1e-3,
            Some('k') => 1e3,
            Some('g') => 1e9,
            Some('t') => 1e12,
            Some('s') | Some('v') | Some('a') | Some('h') | Some('o') => 1.0,
            _ => return None,
        }
    };
    Some(base * mult)
}

#[cfg(feature = "engine")]
/// The `--probes` names of a transient as written: the raw string split against the circuit's signal names (a comma
/// may belong to `V(A,B)`, a readout or an `xy(V(A),V(B))`), or the array the app sends.
fn probe_names(c: &bs_engine::Circuit, params: &Value) -> Vec<String> {
    match params.get("probes") {
        Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
        Some(Value::String(s)) => budget::split_signals(s, &bs_engine::analysis::series_names(c)),
        _ => Vec::new(),
    }
}

#[cfg(feature = "engine")]
/// Whether a `--probes` name is a plain signal of the circuit: an exact series name, or a bare net with its `V(net)`
/// series. Those are recorded as their own column; everything else that parses is waveform math.
fn plain_signal(c: &bs_engine::Circuit, name: &str) -> bool {
    let names = bs_engine::analysis::series_names(c);
    let w = name.trim();
    if names.iter().any(|n| n.eq_ignore_ascii_case(w)) {
        return true;
    }
    !w.contains('(') && !w.starts_with('@') && names.iter().any(|n| n.eq_ignore_ascii_case(&format!("V({w})")))
}

#[cfg(feature = "engine")]
mod imp {
    use super::*;
    use bs_engine as e;
    use serde_json::json;

    pub fn conv(d: Vec<e::Diag>) -> Vec<DiagJson> {
        d.into_iter()
            .map(|x| DiagJson {
                severity: match x.severity {
                    e::Severity::Error => "Error".into(),
                    e::Severity::Warning => "Warning".into(),
                },
                code: x.code.to_string(),
                message: x.message,
                fix: x.fix,
                parts: x.parts,
                at: x.at,
                time: x.time,
                apply: x.apply,
            })
            .collect()
    }

    /// `bs_engine::validate`, plus the vendor model files that are not on this computer as errors (D05: validate only
    /// warned "runs in Simulate", and the run then failed late). The "accurate-only" warning of such a part goes.
    pub fn validate_files(c: &e::Circuit, base: &std::path::Path) -> Vec<e::Diag> {
        let mut d = e::validate(c);
        let missing = crate::models_cmd::bs_models::accurate::missing_model_files(c, base);
        if !missing.is_empty() {
            let gone: Vec<&String> = missing.iter().flat_map(|m| m.parts.iter()).collect();
            d.retain(|x| !(x.code == e::codes::E_MODEL && x.severity == e::Severity::Warning && x.parts.iter().any(|p| gone.contains(&p))));
            d.extend(missing);
        }
        d
    }

    pub fn validate(json: &str) -> Vec<DiagJson> {
        match e::parse(json) {
            Err(d) => conv(d),
            Ok(c) => conv(e::validate(&c)),
        }
    }

    fn bad(key: &str, analysis: &str, fix: &str) -> Vec<DiagJson> {
        // `source`, `output` and `at` are names (a source id, a net, a break point), not numbers
        let what = if matches!(key, "source" | "output" | "at") { "is missing" } else { "is missing or not a number" };
        vec![DiagJson::error(
            "E_PARAM",
            format!("The {analysis} analysis needs parameter `{key}`, which {what}."),
            fix.to_string(),
        )]
    }

    fn first_source(c: &e::Circuit, kinds: &[&str]) -> Option<String> {
        c.parts.iter().find(|p| kinds.contains(&p.kind.as_str())).map(|p| p.id.clone())
    }

    /// The `.sens` row filter of a call and the circuit's `sim.sens`: a name (`R1.r`, or a comma-separated list) or a
    /// list of names. The call wins over the file; a present value of another shape is an `E_PARAM` naming it, not a
    /// silently empty table.
    fn sens_filter(call: Option<&Value>, saved: Option<&Value>) -> Result<Vec<String>, Vec<DiagJson>> {
        let mut out: Vec<String> = Vec::new();
        let add = |v: &Value, key: &str, out: &mut Vec<String>| -> Result<(), Vec<DiagJson>> {
            match v {
                Value::Null => Ok(()),
                Value::String(s) => {
                    out.extend(s.split(',').map(str::trim).filter(|x| !x.is_empty()).map(str::to_string));
                    Ok(())
                }
                Value::Array(a) => {
                    for x in a {
                        match x.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            Some(s) => out.push(s.to_string()),
                            None => {
                                return Err(vec![DiagJson::error(
                                    "E_PARAM",
                                    format!("{key} holds {x}, not a name."),
                                    "Name a part (R1), a part and a parameter (R1.r) or a parameter name (r).",
                                )])
                            }
                        }
                    }
                    Ok(())
                }
                other => Err(vec![DiagJson::error(
                    "E_PARAM",
                    format!("{key} is {}, not a name or a list of names.", crate::mcp::clip_text(&other.to_string(), 40)),
                    "Write --param R1.r, or \"param\": [\"R1.r\", \"R2.r\"] in sim.sens.",
                )]),
            }
        };
        match call {
            Some(v) if !v.is_null() => add(v, "param", &mut out)?,
            _ => {
                if let Some(v) = saved {
                    add(v, "sim.sens.param", &mut out)?;
                }
            }
        }
        Ok(out)
    }

    fn ser<T: serde::Serialize>(v: &T, analysis: &str) -> Result<Value, Vec<DiagJson>> {
        let mut v = serde_json::to_value(v).map_err(|err| ser_err(analysis, err))?;
        if let Value::Object(m) = &mut v {
            m.insert("analysis".into(), Value::String(analysis.into()));
        }
        Ok(v)
    }

    /// [`ser`] for a transient or DC sweep, its columns moved into an open `bs_cols::Scope` ([`super::waves_value`]).
    fn ser_waves(w: e::Waves, analysis: &str) -> Result<Value, Vec<DiagJson>> {
        if !bs_cols::active() {
            return ser(&w, analysis);
        }
        let mut v = super::waves_value(w);
        if let Value::Object(m) = &mut v {
            m.insert("analysis".into(), Value::String(analysis.into()));
        }
        Ok(v)
    }

    /// The waveform math of a transient that carries it in `--probes`: `ddt(V(OUT))`, `avg(I(R1))`, `db(...)`, a
    /// difference (`V(A,B)`) and `xy(V(A),V(B))` are evaluated on the finished run and become one more column, or the
    /// result's `curves` entry for a curve (`{"name","xName","yName","xUnit","yUnit","x","y"}`, no time axis). A plain
    /// signal name is already a column and is left alone; the pre-run [`keep_mask`](super::budget::keep_mask) kept the
    /// series an expression reads so the run could record them. The columns come back separately so every expression reads
    /// the run it was written for (the caller appends them after the walk).
    fn tran_math(r: &e::Waves, c: &e::Circuit, params: &Value) -> Result<(Vec<e::Series>, Vec<Value>), Vec<DiagJson>> {
        let mut columns: Vec<e::Series> = Vec::new();
        let mut curves: Vec<Value> = Vec::new();
        for w in super::probe_names(c, params) {
            if super::plain_signal(c, &w) {
                continue;
            }
            if e::wavemath::parse(&w).is_err() {
                continue;
            }
            match e::wavemath::eval(r, &w).map_err(conv)? {
                e::wavemath::Wave::Series { name, unit, y } => columns.push(e::Series { name, unit, values: y.into_owned() }),
                e::wavemath::Wave::Xy { name, x_name, y_name, x_unit, y_unit, x, y } => {
                    curves.push(serde_json::json!({"name": name, "xName": x_name, "yName": y_name, "xUnit": x_unit, "yUnit": y_unit, "x": x, "y": y}));
                }
            }
        }
        Ok((columns, curves))
    }

    /// The serialize error `ser` reports (the same diagnostic).
    fn ser_err(analysis: &str, err: serde_json::Error) -> Vec<DiagJson> {
        vec![DiagJson::error(
            "E_INTERNAL",
            format!("Could not serialize the {analysis} result: {err}."),
            "Report this with the circuit attached.",
        )]
    }

    pub fn simulate(json: &str, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
        let c = e::load(json).map_err(conv)?;
        simulate_circuit(&c, analysis, params)
    }

    /// A document whose text is already parsed: its sheet `file` references resolved against `base`, then the netlist and
    /// the checks (`load_in` without the parse).
    pub fn load_parsed(mut f: e::BscFile, base: &std::path::Path) -> Result<e::Circuit, Vec<DiagJson>> {
        let d = e::hier::resolve_sheet_files(&mut f, base, 0);
        if e::diag::has_errors(&d) {
            return Err(conv(d));
        }
        e::from_file(f).map_err(conv)
    }

    /// In-memory document whose sheet `file` references resolve against `base`.
    pub fn load_in(json: &str, base: &std::path::Path) -> Result<e::Circuit, Vec<DiagJson>> {
        load_parsed(e::circuit::parse_file(json).map_err(conv)?, base)
    }

    /// The file's options, with `reltol` from the call when given (`--reltol 1e-6`, used by tools/robustness).
    fn sim_options(c: &e::Circuit, params: &Value) -> Result<e::analysis::SimOptions, Vec<DiagJson>> {
        let mut o = e::analysis::SimOptions::for_circuit(c);
        if let Some(r) = num_strict(params, &["reltol"], "simulation")? {
            if !(r > 0.0 && r < 1.0) {
                return Err(vec![DiagJson::error("E_PARAM", format!("reltol {r} must be between 0 and 1."), "Use for example --reltol 1e-3.")]);
            }
            o.reltol = r;
        }
        if let Some(r) = text(params, &["rescue"]) {
            o.rescue = match r.to_ascii_lowercase().as_str() {
                "on" | "true" | "1" => true,
                "off" | "false" | "0" => false,
                _ => return Err(vec![DiagJson::error("E_PARAM", format!("rescue `{r}` is not on or off."), "Use --rescue off to switch the convergence doctor off.")]),
            };
        }
        // `predictor` (a transient): the Newton predictor (`--predictor`, the app's Simulate menu). Off unless asked for
        match params.get("predictor") {
            None | Some(Value::Null) => {}
            Some(Value::Bool(b)) => o.predictor = *b,
            Some(v) => {
                o.predictor = match v.as_str().map(|s| s.to_ascii_lowercase()).as_deref() {
                    Some("on" | "true" | "1") => true,
                    Some("off" | "false" | "0") => false,
                    _ => return Err(vec![DiagJson::error("E_PARAM", format!("predictor `{v}` is not on or off."), "Use --predictor to switch the Newton predictor on.")]),
                };
            }
        }
        Ok(o)
    }

    // ---------------------------------------------------------------- .four: the Fourier analysis (P2)

    /// The `.four` setup of a call and the circuit's `sim.four`: the signal, the Fourier options and the transient
    /// behind the window. The native arm below and the vendor-model path in `mcp.rs` resolve it the same way.
    pub struct FourSetup {
        /// What to analyse: a series name, a bare net, or `V(OUT,REF)` for a difference.
        pub signal: String,
        /// The ngspice-default options at the resolved frequency.
        pub options: e::fourier::FourOptions,
        /// Transient stop time, s.
        pub stop: f64,
        /// Transient maximum step, s.
        pub max_step: f64,
    }

    /// `sim.four` as an object; `Null` when the file has none. A present but bad block is an `E_PARAM` (the 3.6 rule).
    fn four_saved(c: &e::Circuit) -> Result<Value, Vec<DiagJson>> {
        match c.file.sim.extra.get("four") {
            None | Some(Value::Null) => Ok(Value::Null),
            Some(v @ Value::Object(_)) => Ok(v.clone()),
            Some(v) => Err(vec![DiagJson::error(
                "E_PARAM",
                format!("sim.four is {}, not an object.", crate::mcp::clip_text(&v.to_string(), 40)),
                "Write for example \"four\": {\"freq\": 1000, \"node\": \"OUT\", \"harmonics\": 9}.",
            )]),
        }
    }

    /// The first of `keys` present in `src` as a number; `None` when none is. A key that is present but is not a number
    /// is an `E_PARAM` naming it: absent means the default, present but bad is a diagnostic (the 3.6 rule).
    fn four_num(src: &Value, keys: &[&str], saved: bool) -> Result<Option<f64>, Vec<DiagJson>> {
        let Some((k, v)) = keys.iter().find_map(|k| src.get(*k).map(|v| (*k, v))) else { return Ok(None) };
        if v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) {
            return Ok(None);
        }
        // a JSON number, or SI text ("10m", "1u", "1meg"), as everywhere else in this module
        let x = match v {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => parse_si(s),
            _ => None,
        };
        match x {
            Some(x) => Ok(Some(x)),
            None => {
                let what = if saved { format!("sim.four.{k}") } else { format!("The four parameter `{k}`") };
                Err(vec![DiagJson::error(
                    "E_PARAM",
                    format!("{what} is {v}, which is not a number."),
                    "Use a number, optionally with an SI suffix: 10m, 1u, 4.7k, 1meg.",
                )])
            }
        }
    }

    /// A count of `keys` (harmonics, grid, periods): a number that is not a whole one is named, never truncated.
    fn four_count(src: &Value, keys: &[&str], saved: bool) -> Result<Option<usize>, Vec<DiagJson>> {
        let Some((k, v)) = keys.iter().find_map(|k| src.get(*k).map(|v| (*k, v))) else { return Ok(None) };
        let Some(x) = four_num(src, &[k], saved)? else { return Ok(None) };
        if x >= 1.0 && x.fract() == 0.0 && x <= usize::MAX as f64 {
            return Ok(Some(x as usize));
        }
        let what = if saved { format!("sim.four.{k}") } else { format!("The four parameter `{k}`") };
        Err(vec![DiagJson::error(
            "E_PARAM",
            format!("{what} is {v}, not a whole number of at least 1."),
            "Give a whole number: harmonics 1 to 50, grid 8 to 1048576, periods 1 or more.",
        )])
    }

    /// A signal name of `keys`: a string that is not empty, or an `E_PARAM` naming the key.
    fn four_text(src: &Value, keys: &[&str], saved: bool) -> Result<Option<String>, Vec<DiagJson>> {
        let Some((k, v)) = keys.iter().find_map(|k| src.get(*k).map(|v| (*k, v))) else { return Ok(None) };
        if v.is_null() {
            return Ok(None);
        }
        match v.as_str() {
            Some(s) if !s.trim().is_empty() => Ok(Some(s.trim().to_string())),
            _ => {
                let what = if saved { format!("sim.four.{k}") } else { format!("The four parameter `{k}`") };
                Err(vec![DiagJson::error(
                    "E_PARAM",
                    format!("{what} is {v}, not a signal name."),
                    "Name a signal as a string: OUT, V(OUT) or V(OUT,REF).",
                )])
            }
        }
    }

    /// The frequency of the first source that sets one: a vsin/isin/vsquare/vfunc/ifunc `freq`, or a vpulse's
    /// `period` (1/period). `None` when no source sets one: a frequency is not a value to guess silently.
    fn first_frequency(c: &e::Circuit) -> Option<f64> {
        for p in &c.parts {
            let f = match p.kind.as_str() {
                "vsin" | "isin" | "vsquare" | "vfunc" | "ifunc" => p.num("freq", 0.0),
                "vpulse" => 1.0 / p.num("period", 0.0),
                _ => continue,
            };
            if f.is_finite() && f > 0.0 {
                return Some(f);
            }
        }
        None
    }

    /// The signal a `.four` analyses when none is named: the net `OUT`, else the first probe's net, else the only net of
    /// the circuit (the `.tf` default).
    fn default_signal(c: &e::Circuit) -> Option<String> {
        c.nets
            .iter()
            .find(|n| n.id != 0 && n.name.eq_ignore_ascii_case("out"))
            .map(|n| n.name.clone())
            .or_else(|| c.file.probes.iter().find_map(|p| p.at.and_then(|at| c.net_at(at)).filter(|n| *n != 0).map(|n| c.nets[n].name.clone())))
            .or_else(|| if c.nets.len() == 2 { Some(c.nets[1].name.clone()) } else { None })
    }

    /// The `.four` analysis' settings: the call's (`--freq`, `--output`, `--harmonics`, `--grid`, `--periods`,
    /// `--settle`, `--stop`, `--max-step`), else the file's `sim.four`, else the documented defaults (the first source's
    /// frequency; the net `OUT`, else the first probe's net, else the only net). A present but bad setting is one
    /// `E_PARAM` with the fix (the 3.6 rule), and the Fourier options are checked by the engine's plan before any
    /// transient runs.
    pub fn four_setup(c: &e::Circuit, params: &Value) -> Result<FourSetup, Vec<DiagJson>> {
        let saved = four_saved(c)?;
        // a number of the call wins over the file's value, and a present but bad one is a diagnostic, not a default
        let num_setting = |call: &[&str], file: &[&str]| -> Result<Option<f64>, Vec<DiagJson>> {
            Ok(four_num(params, call, false)?.or(four_num(&saved, file, true)?))
        };
        let f0 = num_setting(&["freq", "f0"], &["freq", "f0"])?.or_else(|| first_frequency(c)).ok_or_else(|| {
            vec![DiagJson::error(
                "E_PARAM",
                "The four analysis needs a fundamental frequency. None is given and no source has one.",
                "Pass --freq 1k, set sim.four.freq, or use a sine or pulse source.",
            )]
        })?;
        let mut o = e::fourier::FourOptions::at(f0);
        if let Some(h) = four_count(params, &["harmonics"], false)?.or(four_count(&saved, &["harmonics"], true)?) {
            o.harmonics = h;
        }
        if let Some(g) = four_count(params, &["grid"], false)?.or(four_count(&saved, &["grid"], true)?) {
            o.grid = g;
        }
        if let Some(p) = four_count(params, &["periods"], false)?.or(four_count(&saved, &["periods"], true)?) {
            o.periods = p;
        }
        o.settle = num_setting(&["settle"], &["settle"])?;
        // the option checks the plan needs, before a transient is spent on options the core will refuse
        let plan = e::four::four_plan(&o).map_err(conv)?;
        // the transient: the call's, else sim.four's, else sim.simulate's, else the plan's
        let sim = c.file.sim.simulate.clone().unwrap_or_default();
        let stop = num_setting(&["stop", "tstop"], &["stop", "tstop"])?.or(sim.stop).unwrap_or(plan.stop);
        let max_step = num_setting(&["maxStep", "max_step", "tstep"], &["maxStep", "max_step", "tstep"])?.or(sim.max_step).unwrap_or(plan.max_step);
        if !(stop > 0.0 && stop.is_finite()) {
            return Err(vec![DiagJson::error(
                "E_PARAM",
                format!("The four transient stop time is {}, not a positive number of seconds.", e::diag::eng(stop, "s")),
                "Pass a positive --stop, or leave it out.",
            )]);
        }
        if !(max_step > 0.0 && max_step.is_finite()) {
            return Err(vec![DiagJson::error(
                "E_PARAM",
                format!("The four transient maximum step is {}, not a positive number of seconds.", e::diag::eng(max_step, "s")),
                "Pass a positive --max-step, or leave it out.",
            )]);
        }
        let signal = four_text(params, &["output", "out", "node", "signal"], false)?
            .or(four_text(&saved, &["node", "output", "signal"], true)?)
            .or_else(|| default_signal(c))
            .ok_or_else(|| {
                vec![DiagJson::error(
                    "E_PARAM",
                    "The four analysis needs a signal to analyse.",
                    "Name the output net: --output OUT, or V(OUT,REF) for a difference.",
                )]
            })?;
        Ok(FourSetup { signal, options: o, stop, max_step })
    }

    /// [`ser_waves`] for a transient or DC sweep: the same value, or (`as_text`) the result's JSON text with its diagnostic
    /// lines. The text is `textout::waves_text` (the typed result written straight), the value is [`ser_waves`].
    fn finish_waves(as_text: bool, r: e::Waves, analysis: &str, curves: &[Value]) -> Result<SimRaw, Vec<DiagJson>> {
        if !as_text {
            let mut v = ser_waves(r, analysis)?;
            if !curves.is_empty() {
                if let Value::Object(m) = &mut v {
                    m.insert("curves".into(), Value::Array(curves.to_vec()));
                }
            }
            return Ok(SimRaw::Value(v));
        }
        let t = crate::textout::waves_text(&r, analysis, curves).map_err(|e| ser_err(analysis, e))?;
        Ok(SimRaw::Text { text: t, diags: r.diags.iter().map(crate::textout::diag_line).collect() })
    }

    /// The finished run as the CLI's value or as its JSON text (the text is the bytes of the value).
    fn finish(as_text: bool, r: &impl ResultText, analysis: &str) -> Result<SimRaw, Vec<DiagJson>> {
        if !as_text {
            return Ok(SimRaw::Value(ser(r, analysis)?));
        }
        let t = r.result_text(analysis).map_err(|e| ser_err(analysis, e))?;
        Ok(SimRaw::Text { text: t, diags: r.diags().iter().map(crate::textout::diag_line).collect() })
    }

    /// A result that can be written as JSON text straight from its typed fields ([`crate::textout`]): the same bytes as the
    /// `pretty_json_parts` of its `Value`, without the tree.
    trait ResultText: serde::Serialize {
        fn diags(&self) -> &[e::Diag];
        fn result_text(&self, analysis: &str) -> Result<String, serde_json::Error>;
    }

    impl ResultText for e::OpResult {
        fn diags(&self) -> &[e::Diag] {
            &self.diags
        }
        fn result_text(&self, analysis: &str) -> Result<String, serde_json::Error> {
            crate::textout::op_text(self, analysis)
        }
    }

    impl ResultText for e::AcResult {
        fn diags(&self) -> &[e::Diag] {
            &self.diags
        }
        fn result_text(&self, analysis: &str) -> Result<String, serde_json::Error> {
            crate::textout::ac_text(self, analysis)
        }
    }

    /// A finished run: a value (`--out csv`, the MCP server, the analyses without a typed result) or JSON text.
    enum SimRaw {
        Value(Value),
        Text { text: String, diags: Vec<String> },
    }

    /// [`simulate_circuit`] for the command line: `text` asks for the JSON text of the four analyses that have a typed
    /// result (`op`, `tran`, `ac`, `dc`), so their numbers are never put into a `serde_json::Value` tree. Every other
    /// analysis comes back as the value and is turned into its text here.
    pub fn simulate_circuit_out(c: &e::Circuit, analysis: &str, params: &Value, as_text: bool) -> Result<SimOutput, Vec<DiagJson>> {
        match run_circuit(c, analysis, params, as_text)? {
            SimRaw::Text { text, diags } => Ok(SimOutput::Json { text, diags }),
            SimRaw::Value(v) if as_text => {
                let diags = v.get("diags").and_then(|d| d.as_array()).map(|a| a.iter().map(|d| d.to_string()).collect()).unwrap_or_default();
                Ok(SimOutput::Json { text: crate::textout::pretty_json_parts(&v).concat(), diags })
            }
            SimRaw::Value(v) => Ok(SimOutput::Value(v)),
        }
    }

    pub fn simulate_circuit(c: &e::Circuit, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
        match run_circuit(c, analysis, params, false)? {
            SimRaw::Value(v) => Ok(v),
            SimRaw::Text { .. } => Err(vec![DiagJson::error(
                "E_INTERNAL",
                "The run produced JSON text where a value was expected.",
                "Report this with the circuit attached.",
            )]),
        }
    }

    fn run_circuit(c: &e::Circuit, analysis: &str, params: &Value, as_text: bool) -> Result<SimRaw, Vec<DiagJson>> {
        match analysis.to_ascii_lowercase().as_str() {
            "op" | "dc_op" => {
                let o = sim_options(&c, params)?;
                let r = e::analysis::op_with(&c, &o).map_err(conv)?;
                finish(as_text, &r, "op")
            }
            "tran" | "transient" => {
                let sim = c.file.sim.simulate.clone().unwrap_or_default();
                let stop = num_strict(params, &["stop", "tstop"], "transient")?.or(sim.stop).ok_or_else(|| {
                    bad("stop", "transient", "Pass a stop time (for example --stop 10m) or set sim.simulate.stop in the .bsc file.")
                })?;
                // no step in the call or the file: the app's Auto maximum step, from the circuit (bs_engine::autostep)
                // (once: on a 40,000-part board the Auto step takes seconds; its reason goes into a refusal, D03)
                let typed = num_strict(params, &["maxStep", "max_step", "tstep"], "transient")?.or(sim.max_step);
                let auto = if typed.is_none() { e::autostep::auto_max_step(&c, stop).filter(|a| a.value > 0.0 && a.value.is_finite()) } else { None };
                let max_step = typed.unwrap_or_else(|| auto.as_ref().map(|a| a.value).unwrap_or(stop / e::autostep::PTS_PER_RUN));
                if !(stop > 0.0 && stop.is_finite()) || !(max_step > 0.0 && max_step.is_finite()) {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("Transient stop ({}) and max step ({}) must both be positive and finite.", e::diag::eng(stop, "s"), e::diag::eng(max_step, "s")),
                        "Use a positive stop time and max step.",
                    )]);
                }
                // the integration method of Setup (F6): `method` in the call, else the file's sim.simulate.method (trap | gear | be)
                let mut o = sim_options(&c, params)?;
                if let Some(m) = text(params, &["method"]) {
                    o.method = e::analysis::Method::from_setup(m).ok_or_else(|| {
                        vec![DiagJson::error("E_PARAM", format!("The integration method `{m}` is not one of trap, gear, be."), "Use method trap, gear (second-order Gear) or be (backward Euler).")]
                    })?;
                }
                // the CLI and MCP paths (D03): an estimate before the run, a refusal that names the options, and a
                // memory watchdog during it. The desktop app has its own notice before a big run and does not come here.
                let run = if super::budget::active() {
                    let keep = super::budget::keep_mask(&c, params)?;
                    // the Auto step's reason when the call and the file give none (the step the refusal is about)
                    let why = auto.map(|a| a.reason);
                    super::budget::check_tran(&c, stop, max_step, keep.as_deref(), params, why.as_deref())?;
                    let mut r = super::budget::watch(params, || e::analysis::tran_keep(&c, stop, max_step, &o, keep.as_deref())).map_err(conv)?;
                    if let Some(k) = &keep {
                        // the signals left out of `--probes` were not recorded: they are not in the result either
                        let mut i = 0;
                        r.series.retain(|_| {
                            i += 1;
                            k.get(i - 1).copied().unwrap_or(false)
                        });
                    }
                    r
                } else {
                    e::analysis::tran_with(&c, stop, max_step, &o).map_err(conv)?
                };
                let mut r = run;
                let (columns, curves) = tran_math(&r, &c, params)?;
                r.series.extend(columns);
                finish_waves(as_text, r, "tran", &curves)
            }
            "ac" => {
                let source = text(params, &["source", "src"])
                    .map(|s| s.to_string())
                    .or_else(|| first_source(&c, &["vsin", "vdc", "vpulse", "isin", "idc"]))
                    .ok_or_else(|| {
                        bad("source", "AC", "Name the input source id (for example --source V1). The circuit has no voltage or current source.")
                    })?;
                let f_start = num_strict(params, &["fStart", "f_start", "fstart"], "AC")?.unwrap_or(1.0);
                let f_stop = num_strict(params, &["fStop", "f_stop", "fstop"], "AC")?.unwrap_or(1e6);
                let ppd = num_strict(params, &["ptsPerDec", "pts_per_dec", "points"], "AC")?.unwrap_or(20.0);
                if !(ppd >= 1.0 && ppd.is_finite()) {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("AC points per decade must be at least 1, got {ppd}."),
                        "Use for example --ppd 20.",
                    )]);
                }
                let ppd = ppd.min(u32::MAX as f64) as u32;
                if !(f_start > 0.0 && f_stop > f_start && f_stop.is_finite()) {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("AC sweep needs 0 < fStart < fStop (both finite), got fStart {}, fStop {}.", e::diag::eng(f_start, "Hz"), e::diag::eng(f_stop, "Hz")),
                        "Use for example --fstart 1 --fstop 1meg.",
                    )]);
                }
                let o = sim_options(&c, params)?;
                let r = e::analysis::ac_with(&c, &source, f_start, f_stop, ppd, &o).map_err(conv)?;
                finish(as_text, &r, "ac")
            }
            "dc" | "dc_sweep" | "dcsweep" => {
                let source = text(params, &["source", "src"])
                    .map(|s| s.to_string())
                    .or_else(|| first_source(&c, &["vdc", "idc"]))
                    .ok_or_else(|| bad("source", "DC sweep", "Name the swept source id (for example --source V1)."))?;
                let start = num_strict(params, &["start"], "DC sweep")?.ok_or_else(|| bad("start", "DC sweep", "Pass --start <value>."))?;
                let stop = num_strict(params, &["stop"], "DC sweep")?.ok_or_else(|| bad("stop", "DC sweep", "Pass --stop <value>."))?;
                let step = num_strict(params, &["step"], "DC sweep")?.unwrap_or((stop - start) / 100.0);
                if !(start.is_finite() && stop.is_finite() && step.is_finite()) || step == 0.0 || (stop - start) / step < 0.0 {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("DC sweep step {step} does not move from {start} to {stop} (all three must be finite numbers)."),
                        "Use a non-zero step with the same sign as stop - start.",
                    )]);
                }
                let o = sim_options(&c, params)?;
                let r = e::analysis::dc_sweep_with(&c, &source, start, stop, step, &o).map_err(conv)?;
                finish_waves(as_text, r, "dc", &[])
            }
            "noise" => {
                // the call's values, else the file's sim.noise, else defaults (the first source, 1 Hz to 1 MHz, 20 per decade)
                let saved = c.file.sim.extra.get("noise").cloned().unwrap_or(Value::Null);
                let pick = |keys: &[&str]| -> Value { keys.iter().find_map(|k| params.get(*k).filter(|v| !v.is_null())).or_else(|| keys.iter().find_map(|k| saved.get(*k))).cloned().unwrap_or(Value::Null) };
                let p = serde_json::json!({
                    "source": pick(&["source", "src"]), "output": pick(&["output", "out", "node"]),
                    "fStart": pick(&["fStart", "f_start", "fstart"]), "fStop": pick(&["fStop", "f_stop", "fstop"]), "ptsPerDec": pick(&["ptsPerDec", "pts_per_dec", "points", "ppd"]),
                });
                let source = text(&p, &["source"]).map(|s| s.to_string()).or_else(|| first_source(&c, &["vsin", "vdc", "vpulse", "isin", "idc"])).ok_or_else(|| {
                    bad("source", "noise", "Name the input source id (for example --source V1). The circuit has no voltage or current source.")
                })?;
                let output = text(&p, &["output"]).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()).ok_or_else(|| {
                    bad("output", "noise", "Name the output net (for example --output OUT, or V(OUT,REF) for a difference).")
                })?;
                let f_start = num_strict(&p, &["fStart"], "noise")?.unwrap_or(1.0);
                let f_stop = num_strict(&p, &["fStop"], "noise")?.unwrap_or(1e6);
                let ppd = num_strict(&p, &["ptsPerDec"], "noise")?.unwrap_or(20.0);
                if !(ppd >= 1.0 && ppd.is_finite()) {
                    return Err(vec![DiagJson::error("E_PARAM", format!("Noise points per decade must be at least 1, got {ppd}."), "Use for example --ppd 20.")]);
                }
                if !(f_start > 0.0 && f_stop > f_start && f_stop.is_finite()) {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("A noise sweep needs 0 < fStart < fStop (both finite), got fStart {}, fStop {}.", e::diag::eng(f_start, "Hz"), e::diag::eng(f_stop, "Hz")),
                        "Use for example --fstart 1 --fstop 1meg.",
                    )]);
                }
                let o = sim_options(&c, params)?;
                let r = e::noise::noise(&c, &output, &source, f_start, f_stop, ppd.min(u32::MAX as f64) as u32, &o).map_err(conv)?;
                Ok(SimRaw::Value(ser(&r, "noise")?))
            }
            "pz" | "pole_zero" | "polezero" => {
                let saved = c.file.sim.extra.get("pz").cloned().unwrap_or(Value::Null);
                let pick = |keys: &[&str]| -> Option<String> {
                    keys.iter().find_map(|k| params.get(*k).and_then(|v| v.as_str())).or_else(|| keys.iter().find_map(|k| saved.get(*k).and_then(|v| v.as_str()))).map(|s| s.to_string()).filter(|s| !s.trim().is_empty())
                };
                let source = pick(&["source", "src"]).or_else(|| first_source(&c, &["vsin", "vdc", "vpulse", "isin", "idc"])).ok_or_else(|| {
                    bad("source", "pole-zero", "Name the input source id (for example --source V1). The circuit has no voltage or current source.")
                })?;
                let output = pick(&["output", "out", "node"]).ok_or_else(|| bad("output", "pole-zero", "Name the output net (for example --output OUT)."))?;
                let o = sim_options(&c, params)?;
                let r = e::pz::pz(&c, &output, &source, &o).map_err(conv)?;
                Ok(SimRaw::Value(ser(&r, "pz")?))
            }
            "loopgain" | "loop" | "loop_gain" => {
                // the call's values, else the file's sim.loopgain, else defaults (10 Hz to 10 MHz, 20 per decade)
                let saved = c.file.sim.extra.get("loopgain").cloned().unwrap_or(Value::Null);
                let pick = |keys: &[&str]| -> Value { keys.iter().find_map(|k| params.get(*k).filter(|v| !v.is_null())).or_else(|| keys.iter().find_map(|k| saved.get(*k))).cloned().unwrap_or(Value::Null) };
                let p = serde_json::json!({
                    "at": pick(&["at", "break", "probe"]),
                    "fStart": pick(&["fStart", "f_start", "fstart"]), "fStop": pick(&["fStop", "f_stop", "fstop"]), "ptsPerDec": pick(&["ptsPerDec", "pts_per_dec", "points", "ppd"]),
                });
                let at = text(&p, &["at"]).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()).ok_or_else(|| {
                    bad("at", "loop-gain", "Name the break point in the loop: a 0 V source in series (--at VINJ), a pin (--at U1.in-), a net joining two pins, or a wire (--at wire:x,y).")
                })?;
                let f_start = num_strict(&p, &["fStart"], "loop-gain")?.unwrap_or(10.0);
                let f_stop = num_strict(&p, &["fStop"], "loop-gain")?.unwrap_or(1e7);
                let ppd = num_strict(&p, &["ptsPerDec"], "loop-gain")?.unwrap_or(20.0);
                if !(ppd >= 1.0 && ppd.is_finite()) {
                    return Err(vec![DiagJson::error("E_PARAM", format!("Loop-gain points per decade must be at least 1, got {ppd}."), "Use for example --ppd 20.")]);
                }
                let o = sim_options(&c, params)?;
                let r = e::loopgain::loopgain(&c, &at, f_start, f_stop, ppd.min(u32::MAX as f64) as u32, &o).map_err(conv)?;
                Ok(SimRaw::Value(ser(&r, "loopgain")?))
            }
            "tf" | "transfer" | "transfer_function" => {
                // the call's values, else the file's sim.tf, else the documented defaults (the first independent
                // source; the net OUT, else the first probe's net, else the only net of the circuit)
                let saved = match c.file.sim.extra.get("tf") {
                    None | Some(Value::Null) => Value::Null,
                    Some(v @ Value::Object(_)) => v.clone(),
                    Some(v) => {
                        return Err(vec![DiagJson::error(
                            "E_PARAM",
                            format!("sim.tf is {}, not an object. It takes the source and the output net.", crate::mcp::clip_text(&v.to_string(), 40)),
                            "Write for example \"tf\": {\"source\": \"V1\", \"output\": \"OUT\"}.",
                        )])
                    }
                };
                // a present key that is not a name is a diagnostic (the 3.6 rule), not a silent default
                // (`out` is the app's own key for the output net: empty there means not set)
                for k in ["source", "output", "out"] {
                    match saved.get(k) {
                        None => {}
                        Some(Value::String(s)) if !s.trim().is_empty() => {}
                        Some(Value::String(_)) if k == "out" => {}
                        Some(v) => {
                            return Err(vec![DiagJson::error(
                                "E_PARAM",
                                format!("sim.tf.{k} is {}, not a name.", crate::mcp::clip_text(&v.to_string(), 40)),
                                "Name the input source id (\"V1\") or the output net (\"OUT\") as a string.",
                            )])
                        }
                    }
                }
                let pick = |keys: &[&str], saved_key: &str| -> Option<String> {
                    text(params, keys).map(|s| s.to_string()).or_else(|| saved.get(saved_key).and_then(|v| v.as_str()).map(|s| s.to_string())).filter(|s| !s.trim().is_empty())
                };
                let source = pick(&["source", "src"], "source")
                    .or_else(|| first_source(&c, &["vsin", "vdc", "vpulse", "vpwl", "vfunc", "vsquare", "isin", "idc", "ifunc", "battery"]))
                    .ok_or_else(|| bad("source", "transfer function", "Name the input source id (for example --source V1). The circuit has no voltage or current source."))?;
                let output = text_strict(params, &["output", "out", "node"], "transfer function")?
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| ["output", "out"].iter().find_map(|k| saved.get(*k).and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()).map(|s| s.to_string())))
                    .or_else(|| c.nets.iter().find(|n| n.id != 0 && n.name.eq_ignore_ascii_case("out")).map(|n| n.name.clone()))
                    .or_else(|| c.file.probes.iter().find_map(|p| p.at.and_then(|at| c.net_at(at)).filter(|n| *n != 0).map(|n| c.nets[n].name.clone())))
                    .or_else(|| if c.nets.len() == 2 { Some(c.nets[1].name.clone()) } else { None })
                    .ok_or_else(|| bad("output", "transfer function", "Name the output net (for example --output OUT, or V(OUT,REF) for a difference)."))?;
                let o = sim_options(&c, params)?;
                let r = e::tf::tf(&c, &output, &source, &o).map_err(conv)?;
                Ok(SimRaw::Value(ser(&r, "tf")?))
            }
            "sens" | "sensitivity" | "dc_sensitivity" => {
                // the call's values, else the file's sim.sens, else the documented defaults (the net OUT, else the
                // first probe's net, else the only net of the circuit)
                let saved = match c.file.sim.extra.get("sens") {
                    None | Some(Value::Null) => Value::Null,
                    Some(v @ Value::Object(_)) => v.clone(),
                    Some(v) => {
                        return Err(vec![DiagJson::error(
                            "E_PARAM",
                            format!("sim.sens is {}, not an object.", crate::mcp::clip_text(&v.to_string(), 40)),
                            "Write for example \"sens\": {\"output\": \"OUT\", \"param\": [\"R1.r\"]}.",
                        )])
                    }
                };
                // a present key that is not a name is a diagnostic (the 3.6 rule), not a silent default
                match saved.get("output") {
                    None | Some(Value::Null) => {}
                    Some(Value::String(s)) if !s.trim().is_empty() => {}
                    Some(v) => {
                        return Err(vec![DiagJson::error(
                            "E_PARAM",
                            format!("sim.sens.output is {}, not a name.", crate::mcp::clip_text(&v.to_string(), 40)),
                            "Name the output as a string: \"OUT\", \"V(OUT,REF)\" or \"I(V1)\".",
                        )])
                    }
                }
                let output = text_strict(params, &["output", "out", "node"], "sensitivity")?
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| saved.get("output").and_then(|v| v.as_str()).map(|s| s.to_string()))
                    .or_else(|| c.nets.iter().find(|n| n.id != 0 && n.name.eq_ignore_ascii_case("out")).map(|n| n.name.clone()))
                    .or_else(|| c.file.probes.iter().find_map(|p| p.at.and_then(|at| c.net_at(at)).filter(|n| *n != 0).map(|n| c.nets[n].name.clone())))
                    .or_else(|| if c.nets.len() == 2 { Some(c.nets[1].name.clone()) } else { None })
                    .ok_or_else(|| bad("output", "sensitivity", "Name the output (for example --output OUT, V(OUT,REF) for a difference, or I(V1) for a source current)."))?;
                let filter = sens_filter(params.get("param"), saved.get("param"))?;
                let o = sim_options(&c, params)?;
                let r = e::sens::sens(&c, &output, &filter, &o).map_err(conv)?;
                Ok(SimRaw::Value(ser(&r, "sens")?))
            }
            "four" | "fourier" => {
                // the call's settings, else sim.four, else the ngspice-47 defaults; the transient's stop and step
                // are resolved with them, and the memory budget of a long run is the transient's (D03)
                let s = four_setup(&c, params)?;
                let o = sim_options(&c, params)?;
                if super::budget::active() {
                    super::budget::check_tran(&c, s.stop, s.max_step, None, params, None)?;
                    let r = super::budget::watch(params, || e::four::four(&c, &s.signal, &s.options, s.stop, s.max_step, &o)).map_err(conv)?;
                    Ok(SimRaw::Value(ser(&r, "four")?))
                } else {
                    let r = e::four::four(&c, &s.signal, &s.options, s.stop, s.max_step, &o).map_err(conv)?;
                    Ok(SimRaw::Value(ser(&r, "four")?))
                }
            }
            other => Err(vec![DiagJson::error("E_PARAM", format!("Unknown analysis `{}`.", crate::mcp::clip_text(other, 80)), "Use one of: op, tran, ac, dc, noise, pz, loopgain, tf, sens, four.")]),
        }
    }

    /// One row of the derating report as the JSON the CLI and MCP return: the engine's figures in base units, the state
    /// spelled `PASS` / `DERATE` / `SMOKE` / `NO_RATING` / `NOT_CHECKED`, `null` for the numbers a part with no rating
    /// has none of, and the note of a row that could not be checked.
    fn derate_row(r: &e::stress::DeratingRow) -> Value {
        let rated = !matches!(r.state, e::stress::DeratingState::NoRating | e::stress::DeratingState::NotChecked);
        let text = |s: &'static str| if s.is_empty() { Value::Null } else { json!(s) };
        let num = |x: f64| if rated { json!(x) } else { Value::Null };
        let mut v = json!({
            "part": r.part,
            "kind": r.kind,
            "key": r.key,
            "what": text(r.what),
            "unit": text(r.unit),
            "value": num(r.value),
            // a part with no rating has none to report, and a bypassed part's rating is not in the circuit any more:
            // both are null; a rated part that could not be checked still carries the rating it was judged against
            "rating": if r.key == "none" { Value::Null } else { json!(r.rating) },
            "percent": num(r.percent),
            "time": if rated { json!(r.time) } else { Value::Null },
            "rms": if rated { json!(r.rms) } else { Value::Null },
            "avg": if rated { json!(r.avg) } else { Value::Null },
            "avgPercent": if rated { json!(r.avg_percent) } else { Value::Null },
            "statistic": text(r.statistic),
            "state": r.state.as_str(),
        });
        if let Some(n) = &r.note {
            v["note"] = json!(n);
        }
        v
    }

    /// `bspice derate` / MCP `get_derating` on a document: the operating point, a transient unless `op` is set, then
    /// `stress::derate`. A transient that fails is a note, not an error: the report is then the operating point alone.
    pub fn derate(json: &str, path: Option<&std::path::Path>, params: &Value) -> Result<Value, Vec<DiagJson>> {
        let base = path.map(super::base_of).unwrap_or_else(|| std::path::PathBuf::from("."));
        let c = load_in(json, &base)?;
        let limit = num_strict(params, &["limit"], "derating")?.unwrap_or(80.0);
        if !(limit > 0.0 && limit <= 1000.0) {
            return Err(vec![DiagJson::error(
                "E_PARAM",
                format!("The derating limit must be over 0 and at most 1000 percent, got {limit}."),
                "Use --limit 80, the default: 80 % of every rating. Suffixes apply, so 8m is 0.008 %.",
            )]);
        }
        // P4 limit (notes\REPORT-P4.md 6.5): a circuit that needs the accurate/vendor deck cannot be judged on the
        // built-in engine's stand-in, which leaves a vendor part's pins open: the rows would read 0 W / 0 % and could say
        // PASS on a part the vendor run shows over its rating. Refuse instead, naming the part (the report's Derating
        // section makes the same refusal from the same function). The CLI and MCP both come through here.
        if let Some(r) = bs_verify::report_sec::accurate_derate_refusal(&c) {
            let mut d = DiagJson::error("E_MODEL", r.message, r.fix);
            d.parts.push(r.part);
            return Err(vec![d]);
        }
        let o = sim_options(&c, params)?;
        let op = e::analysis::op_with(&c, &o).map_err(conv)?;
        let op_only = params.get("op").and_then(|v| v.as_bool()).unwrap_or(false);
        let mut tran: Option<(f64, f64)> = None;
        let mut waves: Option<e::Waves> = None;
        let mut note: Option<String> = None;
        if !op_only {
            let sim = c.file.sim.simulate.clone().unwrap_or_default();
            let stop = num_strict(params, &["stop", "tstop"], "derating")?.or(sim.stop).unwrap_or(10e-3);
            let typed = num_strict(params, &["maxStep", "max_step", "tstep"], "derating")?.or(sim.max_step);
            let auto = if typed.is_none() { e::autostep::auto_max_step(&c, stop).filter(|a| a.value > 0.0 && a.value.is_finite()) } else { None };
            let max_step = typed.unwrap_or_else(|| auto.as_ref().map(|a| a.value).unwrap_or_else(|| e::autostep::default_max_step(&c, stop)));
            if !(stop > 0.0 && stop.is_finite()) || !(max_step > 0.0 && max_step.is_finite()) {
                return Err(vec![DiagJson::error(
                    "E_PARAM",
                    format!("Transient stop ({}) and max step ({}) must both be positive and finite.", e::diag::eng(stop, "s"), e::diag::eng(max_step, "s")),
                    "Use a positive --stop and --max-step.",
                )]);
            }
            tran = Some((stop, max_step));
            // the D03 memory and time budget of every CLI transient: a run that will not fit is refused with the ways out
            let keep = if super::budget::active() { super::budget::keep_mask(&c, params)? } else { None };
            if super::budget::active() {
                super::budget::check_tran(&c, stop, max_step, keep.as_deref(), params, auto.map(|a| a.reason).as_deref())?;
            }
            match super::budget::watch(params, || e::analysis::tran_with(&c, stop, max_step, &o)) {
                Ok(mut w) => {
                    if let Some(k) = &keep {
                        let mut i = 0;
                        w.series.retain(|_| {
                            i += 1;
                            k.get(i - 1).copied().unwrap_or(false)
                        });
                    }
                    waves = Some(w);
                }
                Err(d) => {
                    let why = d.first().map(|x| x.message.clone()).unwrap_or_default();
                    note = Some(format!("The transient failed, so the report is the operating point alone. {why}"));
                }
            }
        }
        // `start` (the app's Derating window): only the run from this time on is judged, so the operating point and
        // the start-up before it are left out
        let start = num_strict(params, &["start"], "derating")?.filter(|s| *s > 0.0 && s.is_finite());
        if let (Some(t0), Some(w)) = (start, waves.as_mut()) {
            let keep: Vec<bool> = w.t.iter().map(|&t| t >= t0).collect();
            let cut = |v: &mut Vec<f64>| {
                let mut i = 0;
                v.retain(|_| {
                    i += 1;
                    keep.get(i - 1).copied().unwrap_or(false)
                });
            };
            cut(&mut w.t);
            for s in &mut w.series {
                cut(&mut s.values);
            }
        }
        let judged_op = if start.is_some() && waves.as_ref().is_some_and(|w| !w.t.is_empty()) { None } else { Some(&op) };
        let (summary, rows) = e::stress::derate(&c, judged_op, waves.as_ref(), limit);
        let file = path.map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_else(|| "untitled.bsc".into());
        let mut out = json!({
            "file": file,
            "limit": limit,
            "analysis": {
                "op": true,
                "tran": tran.map(|(stop, max_step)| json!({"stop": stop, "maxStep": max_step, "start": start.unwrap_or(0.0)})),
            },
            "summary": {
                "parts": summary.parts,
                "rated": summary.rated,
                "pass": summary.pass,
                "derate": summary.derate,
                "smoke": summary.smoke,
                "noRating": summary.no_rating,
                "notChecked": summary.not_checked,
            },
            "rows": rows.iter().map(derate_row).collect::<Vec<Value>>(),
        });
        if let Some(n) = note {
            out["note"] = json!(n);
        }
        Ok(out)
    }
}

/// The `.four` setup (signal, options, transient) of a call and the circuit's `sim.four`, for the vendor-model path in
/// `mcp.rs` too: both resolve `--freq`/`--harmonics`/... and the file the same way.
#[cfg(feature = "engine")]
pub use imp::{four_setup, FourSetup};

#[cfg(not(feature = "engine"))]
mod imp {
    use super::*;
    fn missing() -> DiagJson {
        DiagJson::error(
            "E_ENGINE_MISSING",
            "This build was compiled without the simulation engine.",
            "Rebuild with `cargo build -p bs-cli --features engine` once crates/bs-engine is merged.",
        )
    }
    pub fn validate(_json: &str) -> Vec<DiagJson> {
        vec![missing()]
    }
    pub fn simulate(_json: &str, _analysis: &str, _params: &Value) -> Result<Value, Vec<DiagJson>> {
        Err(vec![missing()])
    }
}

#[cfg(all(test, feature = "engine"))]
mod pf2_r1 {
    use super::*;

    /// The diagnostics a run reports before its analysis: the old pair (`format_diags` on a JSON `Value`, then `load_in`'s
    /// own parse) and the single parse (`parse_run`, then `load_parsed`) give the same list, in the same order, for a valid
    /// deck and for every bad shape (a missing or wrong `bsc`, malformed JSON, a bad graphics entry, ids, a check error).
    #[test]
    fn one_parse_reports_the_same_diagnostics_as_the_old_two() {
        let cases = [
            r#"{"bsc":1,"parts":[]}"#,
            "{ \"bsc\" : 1 ,\n \"parts\" : [] }",
            r#"{"\u0062sc":1,"parts":[]}"#,
            r#"{"parts":[]}"#,
            r#"{"bsc":2,"parts":[]}"#,
            r#"{"bsc":1.5,"parts":[]}"#,
            r#"{"bsc":"1","parts":[]}"#,
            r#"{"bsc":null,"parts":[]}"#,
            r#"{"bsc":true,"parts":[]}"#,
            r#"{"bsc":1,"parts":[{"type":"res","pins":[]}]}"#,
            r#"{"bsc":1,"parts":[{"id":"","type":"res","pins":[]}]}"#,
            r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[]},{"id":"R1","type":"res","pins":[]}]}"#,
            r#"{"bsc":1,"parts":[{"id":"R1","type":"res"}"#,
            r#"{"bsc":1,"parts":[1,2]}"#,
            r#"[]"#,
            r#"{"bsc":1,"graphics":[1,2],"parts":[]}"#,
            r#"{"bsc":1,"name":"a nested \"bsc\" text","parts":[]}"#,
            // a `bsc` key inside another object is not the format version (it is kept in that block's extra fields)
            r#"{"name":"x","sim":{"bsc":1},"parts":[]}"#,
            r#"{"extra":{"bsc":2},"bsc":1,"parts":[]}"#,
            r#"{"bsc":1,"power":[{"net":"VCC","at":[0,0]}],"parts":[]}"#,
            // a deck the loader refuses at the checks (no ground) and one the loader accepts
            r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[8,0]],"p":{"r":1000}}]}"#,
            r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},{"id":"G","type":"gnd","pins":[[0,4]]}]}"#,
        ];
        let base = std::path::Path::new(".");
        let old = |text: &str| -> Vec<DiagJson> {
            let d = format_diags(text);
            if !d.is_empty() {
                return d;
            }
            match imp::load_in(text, base) {
                Ok(_) => Vec::new(),
                Err(d) => d,
            }
        };
        let new = |text: &str| -> Vec<DiagJson> {
            let doc = parse_run(text.to_string());
            if !doc.diags.is_empty() {
                return doc.diags;
            }
            match doc.file.map(|f| imp::load_parsed(f, base)) {
                Some(Err(d)) => d,
                _ => Vec::new(),
            }
        };
        for text in cases {
            assert_eq!(old(text), new(text), "{text}");
        }
    }

    /// The vendor question answered on the parsed model is the one the second full parse answered (`accurate_needed`), for
    /// decks with and without vendor parts, a bypassed vendor part and an inline sheet. `bs-models` tests cover the part
    /// shapes; this covers the two steps the command line takes.
    #[test]
    fn the_vendor_question_needs_no_second_parse() {
        for (text, want) in [
            (r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},{"id":"G","type":"gnd","pins":[[0,4]]}]}"#, false),
            (r#"{"bsc":1,"parts":[{"id":"U1","type":"subckt","pins":[[0,0]],"p":{"model":"BUF","lib":"v.lib"}}]}"#, true),
            (r#"{"bsc":1,"parts":[{"id":"U1","type":"subckt","pins":[[0,0]],"p":{"model":"BUF","lib":"v.lib"},"bypass":"open"}]}"#, false),
            (r#"{"bsc":1,"parts":[],"sheets":[{"id":"S1","name":"s","at":[0,0],"size":[8,6],"pins":[],"doc":{"bsc":1,"parts":[{"id":"U1","type":"subckt","pins":[[0,0]],"p":{"model":"BUF","lib":"v.lib"}}]}}]}"#, true),
        ] {
            let doc = parse_run(text.to_string());
            assert!(doc.file.is_some(), "{text}");
            assert_eq!(vendor_needed(&doc), want, "{text}");
        }
        // a text that does not parse is left to the native path, which reports it (as the second parse did)
        assert!(!vendor_needed(&parse_run("{".into())));
    }
}

#[cfg(test)]
mod beta_f1 {
    use serde_json::json;

    /// D31: the format version and part ids are checked as the app's normalizeDoc does.
    #[test]
    fn files_the_app_refuses_are_refused() {
        let ok = r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1}}]}"#;
        assert!(super::format_diags(ok).is_empty());
        // HO8: 1.0 is the number 1, as in the app; the engine's loader takes it too (validate ran clean, op refused it)
        let float_one = ok.replacen("\"bsc\":1", "\"bsc\":1.0", 1);
        assert!(super::format_diags(&float_one).is_empty() && super::validate(&float_one).iter().all(|d| d.code != "E_PARSE"), "{:?}", super::validate(&float_one));
        for (bad, what) in [
            (r#"{"bsc":1.5,"parts":[]}"#, "is 1.5"),
            (r#"{"bsc":2,"parts":[]}"#, "is 2,"),
            (r#"{"bsc":99,"parts":[]}"#, "is 99"),
            (r#"{"bsc":0,"parts":[]}"#, "is 0"),
            (r#"{"parts":[]}"#, "missing"),
            (r#"{"bsc":"1","parts":[]}"#, "\"1\""),
            (r#"{"bsc":1,"parts":[{"type":"res","pins":[]}]}"#, "parts[0] has no"),
            (r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[]},{"id":"R1","type":"res","pins":[]}]}"#, "used twice"),
        ] {
            let d = super::format_diags(bad);
            assert!(d.iter().any(|x| x.code == "E_PARSE" && x.message.contains(what)), "{bad}: {d:?}");
        }
    }

    const RC: &str = include_str!("../tests/fixtures/rc.bsc");

    /// ENG-05: `--probes` could not name an auto-named net (`N@8,0` holds a comma): the list is read against the
    /// circuit's own signal names.
    #[cfg(feature = "engine")]
    #[test]
    fn probes_with_commas_in_their_names_stay_whole() {
        let names: Vec<String> = ["V(N@8,0)", "V(OUT)", "I(L1)", "V(A,B)"].iter().map(|s| s.to_string()).collect();
        let got = super::budget::split_signals("V(N@8,0),V(OUT), I(L1)", &names);
        assert_eq!(got, vec!["V(N@8,0)", "V(OUT)", "I(L1)"]);
        assert_eq!(super::budget::split_signals("N@8,0,OUT", &names), vec!["N@8,0", "OUT"]);
        assert_eq!(super::budget::split_signals("V(A,B)", &names), vec!["V(A,B)"]);
        // a name the circuit does not have still splits the old way, so the error names the piece
        assert_eq!(super::budget::split_signals("X1,Y2", &names), vec!["X1", "Y2"]);
    }

    /// D03: over the limit, a transient is refused before it starts with the limit and the ways out; under it, the
    /// run is the plain run; `--probes` keeps only the signals named, at every step.
    #[test]
    fn a_transient_over_the_memory_limit_is_refused_with_the_options() {
        let p = json!({"stop": "10m", "maxStep": "1n", "maxMemory": "100meg"});
        let e = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &p)).unwrap_err();
        assert!(e[0].code == "E_MEMORY" && e[0].message.contains("--max-memory") && e[0].fix.contains("--max-step") && e[0].fix.contains("--probes"), "{e:?}");
        let small = json!({"stop": "1m", "maxStep": "10u"});
        let a = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &small)).unwrap();
        let b = super::simulate(RC, "tran", &small).unwrap();
        assert_eq!(a, b, "a run within the limit is the plain run");
        // the same run without the budget (the desktop app) is not refused
        assert!(super::simulate(RC, "tran", &json!({"stop": "1m", "maxStep": "10n", "maxMemory": "1k"})).is_ok());
        let names: Vec<String> = b["series"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
        let keep = json!({"stop": "1m", "maxStep": "10u", "probes": [names[0].clone()]});
        let k = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &keep)).unwrap();
        assert_eq!(k["series"].as_array().unwrap().len(), 1);
        assert_eq!(k["series"][0], b["series"][0], "every step of the kept signal");
        let e = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &json!({"stop": "1m", "probes": ["V(NOPE)"]}))).unwrap_err();
        assert!(e[0].message.contains("NOPE"), "{e:?}");
    }

    /// FX1: --timeout and --max-memory take their own units, not the SPICE suffixes of circuit values: `2m` read as 2 ms
    /// and `5min` as 5 ms (a run meant for minutes stopped at once), `2h` as 2 s, `500M` as half a byte. A bare m is
    /// refused with the spelling that was meant.
    #[test]
    fn timeouts_and_memory_sizes_take_their_own_units() {
        use super::{parse_duration, parse_size};
        for (t, s) in [("30", 30.0), ("30s", 30.0), (" 1.5min ", 90.0), ("5min", 300.0), ("2h", 7200.0), ("2H", 7200.0), ("1e3", 1000.0)] {
            assert_eq!(parse_duration(t).unwrap(), s, "{t}");
        }
        let e = parse_duration("2m").unwrap_err();
        assert!(e.contains("2min") && e.contains("120") && e.contains("milli"), "{e}");
        for bad in ["5ms", "1d", "x", "", "2 minutes"] {
            assert!(parse_duration(bad).is_err(), "{bad}");
        }
        for (t, b) in [("4096", 4096.0), ("1k", 1e3), ("500meg", 5e8), ("500MEG", 5e8), ("8G", 8e9), ("8GB", 8e9), ("1.5g", 1.5e9), ("1T", 1e12), ("64kB", 64e3)] {
            assert_eq!(parse_size(t).unwrap(), b, "{t}");
        }
        for bad in ["500m", "50M", "50MB"] {
            let e = parse_size(bad).unwrap_err();
            assert!(e.contains("meg for megabytes"), "{bad}: {e}");
        }
        assert!(parse_size("8GiB").is_err() && parse_size("8u").is_err());
        // through the run's parameters: E_PARAM with the message
        let e = super::budget::timeout_secs(&json!({"timeout": "2m"})).unwrap_err();
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("2min"), "{e:?}");
        assert_eq!(super::budget::timeout_secs(&json!({"timeout": "5min"})).unwrap(), Some(300.0));
        let e = super::budget::limit(&json!({"maxMemory": "500M"})).unwrap_err();
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("500meg"), "{e:?}");
        assert_eq!(super::budget::limit(&json!({"maxMemory": "500meg"})).unwrap().0, 5e8);
    }

    /// HO4: a timeout that is not a positive number of seconds is an E_PARAM (it was taken as no limit at all).
    #[test]
    fn a_timeout_that_is_not_a_positive_number_of_seconds_is_refused() {
        use super::budget::timeout_secs;
        assert_eq!(timeout_secs(&json!({})).unwrap(), None);
        assert_eq!(timeout_secs(&json!({"timeout": 30})).unwrap(), Some(30.0));
        assert_eq!(timeout_secs(&json!({"timeout": "2s"})).unwrap(), Some(2.0));
        for bad in [json!(-1), json!("-1"), json!("nan"), json!("inf"), json!(0), json!(true)] {
            let e = timeout_secs(&json!({"timeout": bad.clone()})).err().unwrap_or_else(|| panic!("{bad} accepted"));
            assert_eq!(e[0].code, "E_PARAM", "{bad}");
        }
        // and the run refuses it before it starts
        let e = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &json!({"stop": "1m", "maxStep": "10u", "timeout": "-1"}))).unwrap_err();
        assert!(e.iter().any(|x| x.code == "E_PARAM" && x.message.contains("timeout")), "{e:?}");
    }

    /// D03: --timeout stops a run that goes on too long and says so.
    #[test]
    fn a_transient_past_its_timeout_is_stopped_with_the_reason() {
        let p = json!({"stop": "2", "maxStep": "1u", "timeout": 0.3, "maxMemory": "1T"});
        let t0 = std::time::Instant::now();
        let e = super::budget::budgeted(11.0, || super::simulate(RC, "tran", &p)).unwrap_err();
        assert!(t0.elapsed().as_secs_f64() < 10.0);
        assert!(e[0].code == "E_TIMEOUT" && e[0].message.contains("--timeout"), "{e:?}");
    }
}

#[cfg(test)]
mod tests {
    use super::parse_si;
    #[test]
    fn si() {
        assert_eq!(parse_si("10m"), Some(10e-3));
        assert_eq!(parse_si("1u"), Some(1e-6));
        assert_eq!(parse_si("4.7k"), Some(4700.0));
        assert_eq!(parse_si("2meg"), Some(2e6));
        assert_eq!(parse_si("1e-6"), Some(1e-6));
        assert_eq!(parse_si("5ms"), Some(5e-3));
        assert_eq!(parse_si("100"), Some(100.0));
        assert_eq!(parse_si("abc"), None);
    }

    const RC: &str = include_str!("../tests/fixtures/rc.bsc");

    /// `--fstop inf` used to reach bs-engine, which overflowed (`attempt to add with overflow`) and panicked.
    #[test]
    fn non_finite_sweep_limits_are_rejected_not_passed_to_the_engine() {
        use serde_json::json;
        for (an, p) in [
            ("ac", json!({"source": "V1", "fStart": "1", "fStop": "inf"})),
            ("tran", json!({"stop": "inf", "maxStep": "1u"})),
            ("tran", json!({"stop": "1m", "maxStep": "inf"})),
            ("dc", json!({"source": "V1", "start": "0", "stop": "inf", "step": "1"})),
            ("dc", json!({"source": "V1", "start": "nan", "stop": "1", "step": "0.1"})),
        ] {
            let e = super::simulate(RC, an, &p).expect_err(&format!("{an} {p} must be rejected"));
            assert_eq!(e[0].code, "E_PARAM", "{an} {p}: {:?}", e[0]);
        }
    }

    /// Setup's integration method (`method`: trap, gear, be) reaches the engine; an unknown name is refused.
    #[test]
    fn transient_takes_the_setup_integration_method() {
        use serde_json::json;
        for m in ["trap", "gear", "be"] {
            let r = super::simulate(RC, "tran", &json!({"stop": "1m", "maxStep": "10u", "method": m})).unwrap_or_else(|d| panic!("{m}: {d:?}"));
            assert!(r.get("t").is_some(), "{m}");
        }
        let e = super::simulate(RC, "tran", &json!({"stop": "1m", "maxStep": "10u", "method": "rk4"})).expect_err("unknown method");
        assert_eq!(e[0].code, "E_PARAM");
        assert!(e[0].message.contains("rk4"), "{:?}", e[0]);
        assert!(!e[0].fix.contains("as backward Euler"), "gear is second-order Gear now: {:?}", e[0]);
    }

    /// `reltol` reaches the engine in every analysis (tools/robustness runs the suite at 1e-6), and a value outside (0, 1) is refused.
    #[test]
    fn reltol_is_taken_and_checked() {
        use serde_json::json;
        for (an, p) in [
            ("op", json!({"reltol": "1e-6"})),
            ("tran", json!({"stop": "1m", "maxStep": "10u", "reltol": "1e-6"})),
            ("ac", json!({"source": "V1", "reltol": "1e-6"})),
            ("dc", json!({"source": "V1", "start": "0", "stop": "1", "step": "0.5", "reltol": "1e-6"})),
        ] {
            super::simulate(RC, an, &p).unwrap_or_else(|d| panic!("{an}: {d:?}"));
        }
        // `rescue` switches the convergence doctor off (tools/robustness runs BetterSPICE both ways)
        for r in ["off", "on"] {
            super::simulate(RC, "op", &json!({ "rescue": r })).unwrap_or_else(|d| panic!("rescue {r}: {d:?}"));
        }
        // a missing name parameter is not "not a number" (output, at); a missing number parameter still says so
        let e = super::simulate(RC, "pz", &json!({})).expect_err("pz without output");
        assert!(e[0].message.contains("`output`, which is missing.") && !e[0].message.contains("number"), "{}", e[0].message);
        let e = super::simulate(RC, "dc", &json!({ "source": "V1" })).expect_err("dc without start");
        assert!(e[0].message.contains("`start`, which is missing or not a number"), "{}", e[0].message);
        let e = super::simulate(RC, "op", &json!({ "rescue": "maybe" })).expect_err("rescue maybe");
        assert_eq!(e[0].code, "E_PARAM");
        // `predictor` (`--predictor`, the app's Simulate menu): the Newton predictor, true / false or on / off
        for p in [json!(true), json!(false), json!("on"), json!("off")] {
            super::simulate(RC, "tran", &json!({ "stop": "1m", "maxStep": "10u", "predictor": p })).unwrap_or_else(|d| panic!("predictor {p}: {d:?}"));
        }
        let e = super::simulate(RC, "tran", &json!({ "stop": "1m", "maxStep": "10u", "predictor": "maybe" })).expect_err("predictor maybe");
        assert_eq!(e[0].code, "E_PARAM");
        for bad in ["0", "1", "-1e-3", "inf", "x"] {
            let e = super::simulate(RC, "op", &json!({ "reltol": bad })).expect_err(bad);
            assert_eq!(e[0].code, "E_PARAM", "{bad}: {:?}", e[0]);
        }
    }

    /// P17: an embedded sheet placed twice is one `.subckt` and two `X` lines; without `hier` the deck is the flat deck
    /// (the two placements prefixed, no `.subckt`), so the option is opt-in only.
    #[test]
    fn a_hierarchical_deck_is_opt_in_and_one_definition_for_two_placements() {
        let amp = r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[8,0]],"p":{"r":2000}},
                        {"id":"R2","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000}},
                        {"id":"G","type":"gnd","pins":[[8,4]]}],
                    "ports":[{"name":"IN","at":[0,0]},{"name":"OUT","at":[8,0]}]}"#;
        let doc = r#"{"bsc":1,"name":"t",
              "parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
                       {"id":"RL","type":"res","pins":[[46,2],[46,6]],"p":{"r":1000}},
                       {"id":"G1","type":"gnd","pins":[[0,4]]},{"id":"G2","type":"gnd","pins":[[46,6]]}],
              "labels":[{"name":"VIN","at":[0,0]},{"name":"VIN","at":[20,2]},{"name":"MID","at":[26,2]},
                        {"name":"MID","at":[40,2]},{"name":"OUT","at":[46,2]}],
              "sheets":[
                {"id":"S1","name":"Amp","at":[20,0],"size":[6,4],
                 "pins":[{"name":"IN","side":"l","offset":2},{"name":"OUT","side":"r","offset":2}],"doc":__AMP__},
                {"id":"S2","name":"Amp","at":[40,0],"size":[6,4],
                 "pins":[{"name":"IN","side":"l","offset":2},{"name":"OUT","side":"r","offset":2}],"doc":__AMP__}]}"#
            .replace("__AMP__", amp);
        let flat = super::export_spice_with(&doc, false).unwrap();
        assert!(!flat.contains(".subckt"), "{flat}");
        assert!(flat.contains("RS1_R1 VIN MID 2e3") && flat.contains("RS2_R1 MID OUT 2e3"), "{flat}");
        // the default call is that same flat deck
        assert_eq!(super::export_spice(&doc).unwrap(), flat);
        let hier = super::export_spice_with(&doc, true).unwrap();
        assert_eq!(hier.matches(".subckt ").count(), 1, "{hier}");
        assert_eq!(hier.matches(".ends").count(), 1, "{hier}");
        assert_eq!(hier.lines().filter(|l| l.starts_with("XS")).count(), 2, "{hier}");
        assert!(hier.contains(".subckt Amp IN OUT"), "{hier}");
        assert!(!hier.contains(".end\n"), "no .end on this path: {hier}");
    }

    /// P17: a circuit Simulate runs on the accurate (vendor) deck has no hierarchical form; the export says so and
    /// names the parts instead of writing the flat or a behavioural deck. The flat default still exports.
    #[test]
    fn a_vendor_circuit_is_refused_with_hier_and_names_the_parts() {
        let doc = r#"{"bsc":1,"name":"vendor",
          "parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
                   {"id":"U1","type":"subckt","pins":[[0,0],[6,0]],
                    "p":{"model":"LM358","pinmap":[0,1],"modelText":".subckt LM358 in out\nE1 out 0 in 0 1\n.ends\n"}},
                   {"id":"G","type":"gnd","pins":[[0,4]]}],
          "labels":[{"name":"IN","at":[0,0]}]}"#;
        let e = super::export_spice_with(doc, true).expect_err("hier must refuse the accurate deck");
        let all = format!("{e:?}");
        assert!(all.contains("U1 (LM358)"), "{all}");
        assert!(all.contains("hierarchical export does not write vendor models"), "{all}");
        assert!(all.contains("without --hier"), "{all}");
        let flat = super::export_spice_with(doc, false).unwrap();
        assert!(flat.contains("U1") && !flat.contains(".subckt LM358"), "{flat}");
    }
}

/// P2: `bspice tf <file>` / the MCP `simulate {analysis: "tf"}`: the JSON has the three `.tf` numbers, the defaults
/// and `sim.tf` are taken, and a bad setting is a diagnostic, not a silent default.
#[cfg(all(test, feature = "engine"))]
mod tf {
    use serde_json::json;

    /// The divider of the engine's `.tf` test, as a `.bsc` file: Vin 10 V, R1 1 k IN→OUT, R2 2 k OUT→ground.
    /// No `sim.tf`: the documented defaults pick the first independent source and the net OUT.
    const DIVIDER: &str = r#"{
  "bsc": 1, "name": "divider",
  "parts": [
    {"id": "V1", "type": "vdc", "pins": [[0,0],[0,4]], "p": {"v": 10}},
    {"id": "R1", "type": "res", "pins": [[0,0],[10,0]], "p": {"r": 1000}},
    {"id": "R2", "type": "res", "pins": [[10,0],[10,4]], "p": {"r": 2000}},
    {"id": "GND", "type": "gnd", "pins": [[0,4]]}
  ],
  "wires": [[0,4,10,4]],
  "labels": [{"name": "OUT", "at": [10,0]}]
}"#;

    fn close(a: f64, want: f64) -> bool {
        a.is_finite() && (a - want).abs() <= 1e-9 * want.abs()
    }

    #[test]
    fn the_json_has_the_three_numbers_and_the_defaults_are_taken() {
        let v = super::simulate(DIVIDER, "tf", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["analysis"], "tf");
        assert_eq!(v["output"], "V(OUT)");
        assert_eq!(v["source"], "V1");
        assert_eq!(v["transfer"], "V(OUT)/V(V1)");
        assert!(close(v["gain"].as_f64().unwrap(), 2.0 / 3.0), "gain {}", v["gain"]);
        assert!(close(v["input_impedance"].as_f64().unwrap(), 3000.0), "Rin {}", v["input_impedance"]);
        assert!(close(v["output_impedance"].as_f64().unwrap(), 2000.0 / 3.0), "Rout {}", v["output_impedance"]);
        assert!(close(v["v_out"].as_f64().unwrap(), 10.0 * 2.0 / 3.0), "v_out {}", v["v_out"]);
        assert_eq!(v["diags"], json!([]));
        // the options as the CLI and the MCP tool pass them
        for p in [json!({"source": "V1", "output": "OUT"}), json!({"source": "V1", "out": "V(OUT)"})] {
            assert_eq!(super::simulate(DIVIDER, "tf", &p).unwrap()["gain"], v["gain"], "{p}");
        }
    }

    /// `sim.tf` sets the source and the output; a bad block or a bad key is an E_PARAM with the fix (the 3.6 rule).
    #[test]
    fn the_file_settings_are_used_and_a_bad_one_is_a_diag() {
        let with = |sim: &str| DIVIDER.replacen("\"name\": \"divider\",", &format!("\"name\": \"divider\", \"sim\": {sim},"), 1);
        let v = super::simulate(&with(r#"{"tf": {"source": "V1", "output": "OUT"}}"#), "tf", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert!(close(v["gain"].as_f64().unwrap(), 2.0 / 3.0), "{v}");
        for (sim, why) in [
            (r#"{"tf": "V1"}"#, "not an object"),
            (r#"{"tf": {"source": 5}}"#, "sim.tf.source is 5"),
            (r#"{"tf": {"output": "  "}}"#, "sim.tf.output is"),
        ] {
            let e = super::simulate(&with(sim), "tf", &json!({})).expect_err(sim);
            assert_eq!(e[0].code, "E_PARAM", "{sim}: {e:?}");
            assert!(e[0].message.contains(why), "{sim}: {}", e[0].message);
        }
        // the app saves the output net as `out`: it is read, never replaced by the net OUT
        let in_net = with(r#"{"tf": {"source": "V1", "out": "IN"}}"#).replacen(r#""labels": [{"name": "OUT", "at": [10,0]}]"#, r#""labels": [{"name": "OUT", "at": [10,0]}, {"name": "IN", "at": [0,0]}]"#, 1);
        let v = super::simulate(&in_net, "tf", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["output"], "V(IN)", "{v}");
        assert!(close(v["gain"].as_f64().unwrap(), 1.0), "{v}");
        let e = super::simulate(&with(r#"{"tf": {"out": 5}}"#), "tf", &json!({})).expect_err("out 5");
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("sim.tf.out is 5"), "{e:?}");
        // a name the engine cannot find is its E_PARAM too, naming the net or the part
        let e = super::simulate(DIVIDER, "tf", &json!({"output": "NOPE"})).unwrap_err();
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("NOPE"), "{e:?}");
        let e = super::simulate(DIVIDER, "tf", &json!({"source": "R1"})).unwrap_err();
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("not an independent source"), "{e:?}");
    }

    /// `--output I(V1)` is a part current, not a net: the CLI carries the engine's `E_PARAM` that names the form
    /// and the analysis that takes a current, not "there is no net I(V1)".
    #[test]
    fn a_part_current_output_is_refused() {
        let e = super::simulate(DIVIDER, "tf", &json!({"output": "I(V1)"})).expect_err("a part current is no net");
        assert_eq!(e[0].code, "E_PARAM", "{e:?}");
        assert!(e[0].message.contains("part current"), "{}", e[0].message);
        assert!(e[0].fix.contains("V(OUT") && e[0].fix.contains("sens"), "{}", e[0].fix);
    }

    /// A source on an insulated input (a VCVS control pin, a MOS gate) draws no DC current: the input resistance
    /// is infinite, which the JSON carries as null, while the gain and the output resistance are still numbers.
    const NONINVERTING: &str = r#"{
  "bsc": 1, "name": "noninverting",
  "parts": [
    {"id": "V1", "type": "vdc", "pins": [[0,0],[0,4]], "p": {"v": 0.5}},
    {"id": "E1", "type": "vcvs", "pins": [[10,0],[10,4],[0,0],[20,0]], "p": {"gain": 100000}},
    {"id": "R1", "type": "res", "pins": [[10,0],[20,0]], "p": {"r": 10000}},
    {"id": "R2", "type": "res", "pins": [[20,0],[20,4]], "p": {"r": 1000}},
    {"id": "GND", "type": "gnd", "pins": [[0,4]]}
  ],
  "wires": [[0,4,10,4],[10,4,20,4]],
  "labels": [{"name": "OUT", "at": [10,0]}]
}"#;

    #[test]
    fn an_insulated_input_gives_a_null_infinite_impedance() {
        let v = super::simulate(NONINVERTING, "tf", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["output"], "V(OUT)");
        assert!(close(v["gain"].as_f64().unwrap(), 10.99879013307509), "gain {}", v["gain"]);
        assert!(v["input_impedance"].is_null(), "the infinite input impedance is {}", v["input_impedance"]);
        assert_eq!(v["output_impedance"], json!(0.0));
        assert!(close(v["v_out"].as_f64().unwrap(), 0.5 * 10.99879013307509), "v_out {}", v["v_out"]);
        assert_eq!(v["diags"], json!([]));
    }
}

/// P2: `bspice sens <file.bsc>` / the MCP `simulate {analysis: "sens"}`: the rows, the output and its operating-point
/// value; `sim.sens` is taken and a bad one is a diagnostic, not a silent default.
#[cfg(all(test, feature = "engine"))]
mod sens {
    use serde_json::json;

    /// The divider of the engine's `.sens` test, as a `.bsc` file: Vin 10 V, R1 1 k IN->OUT, R2 2 k OUT->ground.
    const DIVIDER: &str = r#"{
  "bsc": 1, "name": "divider",
  "parts": [
    {"id": "V1", "type": "vdc", "pins": [[0,0],[0,4]], "p": {"v": 10}},
    {"id": "R1", "type": "res", "pins": [[0,0],[10,0]], "p": {"r": 1000}},
    {"id": "R2", "type": "res", "pins": [[10,0],[10,4]], "p": {"r": 2000}},
    {"id": "GND", "type": "gnd", "pins": [[0,4]]}
  ],
  "wires": [[0,4,10,4]],
  "labels": [{"name": "OUT", "at": [10,0]}]
}"#;

    fn close(a: f64, want: f64) -> bool {
        a.is_finite() && (a - want).abs() <= 1e-12 * want.abs() + 1e-15
    }

    fn names(v: &serde_json::Value) -> Vec<String> {
        v["rows"].as_array().into_iter().flatten().map(|r| r["name"].as_str().unwrap_or("?").to_string()).collect()
    }

    #[test]
    fn the_table_and_the_output_are_reported() {
        let v = super::simulate(DIVIDER, "sens", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["analysis"], "sens");
        assert_eq!(v["output"], "V(OUT)");
        assert_eq!(v["output_unit"], "V");
        assert!(close(v["output_value"].as_f64().unwrap(), 20.0 / 3.0), "V(OUT) {}", v["output_value"]);
        assert_eq!(names(&v), ["V1.v", "R1.r", "R2.r"]);
        let rows = v["rows"].as_array().unwrap();
        assert!(close(rows[1]["sensitivity"].as_f64().unwrap(), -2.0 / 900.0), "dV/dR1 {}", rows[1]["sensitivity"]);
        assert!(close(rows[2]["normalized_relative"].as_f64().unwrap(), 20.0 / 9.0), "R2 relative {}", rows[2]["normalized_relative"]);
        assert_eq!(v["diags"], json!([]));
        // the call's filter: one row, every row of a key, and a current output
        let one = super::simulate(DIVIDER, "sens", &json!({"param": "R1.r"})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(names(&one), ["R1.r"]);
        let r = super::simulate(DIVIDER, "sens", &json!({"out": "I(V1)", "param": "r"})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(r["output"], "I(V1)");
        assert_eq!(r["output_unit"], "A");
        assert!(close(r["output_value"].as_f64().unwrap(), -10.0 / 3000.0), "I(V1) {}", r["output_value"]);
        assert_eq!(names(&r), ["R1.r", "R2.r"]);
        // an analysis name the engine does not know lists sens
        let e = super::simulate(DIVIDER, "nope", &json!({})).expect_err("unknown analysis");
        assert!(e[0].fix.contains("sens"), "{} {}", e[0].message, e[0].fix);
    }

    /// `sim.sens` sets the output and the filter; a bad block or a bad key is an E_PARAM with the fix (the 3.6 rule).
    #[test]
    fn the_file_settings_are_used_and_a_bad_one_is_a_diag() {
        let with = |sim: &str| DIVIDER.replacen("\"name\": \"divider\",", &format!("\"name\": \"divider\", \"sim\": {sim},"), 1);
        let v = super::simulate(&with(r#"{"sens": {"output": "OUT", "param": ["R1.r"]}}"#), "sens", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(names(&v), ["R1.r"]);
        // the call wins over the file
        let v = super::simulate(&with(r#"{"sens": {"param": ["R1.r"]}}"#), "sens", &json!({"param": "R2.r"})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(names(&v), ["R2.r"]);
        for (sim, why) in [
            (r#"{"sens": "OUT"}"#, "not an object"),
            (r#"{"sens": {"output": 5}}"#, "sim.sens.output is 5"),
            (r#"{"sens": {"param": 5}}"#, "sim.sens.param is 5"),
            (r#"{"sens": {"param": ["R1.r", 5]}}"#, "holds 5"),
        ] {
            let e = super::simulate(&with(sim), "sens", &json!({})).expect_err(sim);
            assert_eq!(e[0].code, "E_PARAM", "{sim}: {e:?}");
            assert!(e[0].message.contains(why), "{sim}: {}", e[0].message);
        }
        // a filter that names no row is the engine's E_PARAM, not an empty table
        let e = super::simulate(DIVIDER, "sens", &json!({"param": "V1.ac_mag"})).unwrap_err();
        assert_eq!(e[0].code, "E_PARAM", "{e:?}");
        assert!(e[0].message.contains("ac_mag"), "{}", e[0].message);
        // no output named anywhere: the net OUT is the documented default, so it runs (checked above); a circuit
        // without an OUT net needs one
        let plain = DIVIDER.replace("\"OUT\"", "\"NODE1\"");
        let e = super::simulate(&plain, "sens", &json!({})).expect_err("no output");
        assert!(e[0].message.contains("output"), "{}", e[0].message);
    }

    /// A present but non-string output is named instead of silently falling back to the net OUT (the 3.6 rule): the
    /// old `text` helper returned None for a number and the circuit's own OUT net answered instead.
    #[test]
    fn a_non_string_out_does_not_fall_back_to_the_default() {
        let e = super::simulate(DIVIDER, "sens", &json!({"out": 5})).expect_err("out is a number");
        assert_eq!(e[0].code, "E_PARAM", "{e:?}");
        assert!(e[0].message.contains("out") && e[0].message.contains("not a name"), "{}", e[0].message);
        // an empty string is "not given", as before
        let v = super::simulate(DIVIDER, "sens", &json!({"out": ""})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["output"], "V(OUT)");
    }
}

/// P2: `bspice four <file.bsc>` / the MCP `simulate {analysis: "four"}`: the JSON is ngspice's `.four` table (signal,
/// `f0`, grid, periods, harmonics 1..N, THD, the window) and the `.bsc` `sim.four` settings are taken. A present but
/// bad setting is a diagnostic, not a silent default (the 3.6 rule).
#[cfg(all(test, feature = "engine"))]
mod four {
    use serde_json::json;

    /// A 1 V, 1 kHz sine across a 1 k resistor: V(OUT) is the source itself, so H1 is 1 and every other harmonic is
    /// the analysis' own numerical floor. No `sim.four`: the defaults take the vsin's frequency and the net OUT.
    const SINE: &str = r#"{
  "bsc": 1, "name": "sine",
  "parts": [
    {"id": "V1", "type": "vsin", "pins": [[0,0],[0,4]], "p": {"amp": 1, "freq": 1000}},
    {"id": "R1", "type": "res", "pins": [[0,0],[0,4]], "p": {"r": 1000}},
    {"id": "GND", "type": "gnd", "pins": [[0,4]]}
  ],
  "labels": [{"name": "OUT", "at": [0,0]}]
}"#;

    fn close(a: f64, want: f64, rel: f64) -> bool {
        a.is_finite() && (a - want).abs() <= rel * want.abs()
    }

    #[test]
    fn the_json_is_the_table_and_the_defaults_are_taken() {
        let v = super::simulate(SINE, "four", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["analysis"], "four");
        assert_eq!(v["signal"], "V(OUT)");
        assert_eq!(v["output"], "OUT");
        assert_eq!(v["f0"], 1000.0);
        assert_eq!(v["grid"], 200);
        assert_eq!(v["periods"], 1);
        assert_eq!(v["interp_degree"], 1);
        let h = v["harmonics"].as_array().unwrap();
        assert_eq!(h.len(), 9, "the default is ngspice-47's harmonics 1..9");
        assert_eq!(h[0]["n"], 1);
        assert_eq!(h[0]["freq"], 1000.0);
        assert!(close(h[0]["mag"].as_f64().unwrap(), 1.0, 1e-3), "H1 {}", h[0]["mag"]);
        assert!(h[0]["phase_deg"].as_f64().unwrap().abs() < 0.01, "H1 phase {}", h[0]["phase_deg"]);
        assert!((h[0]["norm_mag"].as_f64().unwrap() - 1.0).abs() < 1e-12, "normalised H1 {}", h[0]["norm_mag"]);
        assert!(v["thd"].as_f64().unwrap() < 1e-4, "THD {}", v["thd"]);
        assert!(v["from"].as_f64().unwrap() >= 2.9e-3 && v["to"].as_f64().unwrap() <= 4.0e-3 + 1e-12, "window {} .. {}", v["from"], v["to"]);
        assert_eq!(v["diags"], json!([]));
        // the options as the CLI and the MCP tool pass them
        let p = json!({"freq": 1000, "output": "V(OUT)", "harmonics": 3, "grid": 100, "periods": 1, "stop": "5m", "maxStep": "5u"});
        let w = super::simulate(SINE, "four", &p).unwrap();
        assert_eq!(w["harmonics"].as_array().unwrap().len(), 3);
        assert_eq!((w["grid"].as_u64(), w["f0"].as_f64()), (Some(100), Some(1000.0)));
    }

    /// `sim.four` sets the frequency, the signal and the options; a bad block or key is an E_PARAM with the fix.
    #[test]
    fn the_file_settings_are_used_and_a_bad_one_is_a_diag() {
        let with = |sim: &str| SINE.replacen("\"name\": \"sine\",", &format!("\"name\": \"sine\", \"sim\": {sim},"), 1);
        let v = super::simulate(&with(r#"{"four": {"freq": 1000, "node": "V(OUT)", "harmonics": 5, "grid": 100}}"#), "four", &json!({})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["harmonics"].as_array().unwrap().len(), 5);
        assert_eq!(v["grid"], 100);
        for (sim, why) in [
            (r#"{"four": "V1"}"#, "not an object"),
            (r#"{"four": {"freq": "abc"}}"#, "not a number"),
            (r#"{"four": {"harmonics": 9.5}}"#, "not a whole number"),
            (r#"{"four": {"node": ""}}"#, "not a signal name"),
            (r#"{"four": {"harmonics": 51}}"#, "1 to 50"),
        ] {
            let e = super::simulate(&with(sim), "four", &json!({})).expect_err(sim);
            assert_eq!(e[0].code, "E_PARAM", "{sim}: {e:?}");
            assert!(e[0].message.contains(why), "{sim}: {}", e[0].message);
        }
        // a frequency with no source to take it from is named, not guessed
        let no_freq = SINE.replace("{\"amp\": 1, \"freq\": 1000}", "{\"amp\": 1}");
        let e = super::simulate(&no_freq, "four", &json!({})).expect_err("no frequency anywhere");
        assert_eq!(e[0].code, "E_PARAM");
        assert!(e[0].message.contains("needs a fundamental frequency"), "{e:?}");
        // a stop shorter than the window: the engine's diagnostic names the stop time needed
        let e = super::simulate(SINE, "four", &json!({"stop": "0.4m"})).expect_err("too short");
        assert_eq!(e[0].code, "E_PARAM");
        assert!(e[0].message.contains("must reach 0.001"), "{e:?}");
        // a signal the circuit does not have is the engine's E_PARAM naming it
        let e = super::simulate(SINE, "four", &json!({"output": "V(NOPE)"})).expect_err("no such signal");
        assert!(e[0].code == "E_PARAM" && e[0].message.contains("NOPE"), "{e:?}");
    }
}

/// ngspice netlist of a `.bsc` circuit (`bspice export-spice`). Uses `bs_engine::export::to_spice`
/// (cargo feature `spice-export`, on once AG1 lands the exporter).
pub fn export_spice(json: &str) -> Result<String, Vec<DiagJson>> {
    export_spice_with(json, false)
}

/// [`export_spice`] with the P17 hierarchical option. The JSON form has no folder, so a sheet `file` cannot be
/// resolved here: use [`export_spice_path_with`] for a circuit with sheet files. An accurate (vendor-model) circuit is
/// refused exactly as on the file path.
#[cfg_attr(not(feature = "spice-export"), allow(unused_variables))]
pub fn export_spice_with(json: &str, hier: bool) -> Result<String, Vec<DiagJson>> {
    #[cfg(feature = "spice-export")]
    {
        if hier {
            return hier_deck_of(json, std::path::Path::new("."));
        }
        let c = bs_engine::load(json).map_err(imp::conv)?;
        Ok(bs_engine::export::to_spice(&c))
    }
    #[cfg(not(feature = "spice-export"))]
    {
        Err(vec![DiagJson::error(
            "E_ENGINE_MISSING",
            "export-spice needs bs_engine::export::to_spice, which this build does not include (cargo feature `spice-export` of bs-cli is off).",
            "Rebuild with `cargo build -p bs-cli --features spice-export` once the engine's SPICE exporter is merged.",
        )])
    }
}

/// The memory and time budget of a transient on the CLI and MCP paths (D03). Before, a long run kept every step until
/// the computer ran out of memory (5 GB in 45 s for a 1 MHz sine over 10 s, 15.9 GB for a 1 s buck run). Every step is
/// still kept (owner rule: a run never thins unless the user asks): a run that will not fit is refused before it starts
/// with what it needs and the ways out, and a run that grows past the limit anyway (more short steps than the estimate)
/// is stopped with the same advice. The desktop app asks the user instead (its pre-run notice) and does not use this.
pub mod budget {
    use crate::diag::DiagJson;
    use serde_json::Value;
    use std::cell::Cell;

    thread_local! {
        /// Bytes of memory a run holds per byte of its result on this path (0: no budget, the desktop app).
        static FACTOR: Cell<f64> = const { Cell::new(0.0) };
        /// Set by the watchdog when it stopped the run: (why, the advice).
        static STOPPED: std::cell::RefCell<Option<(String, String)>> = const { std::cell::RefCell::new(None) };
    }

    /// The CLI's `tran` with `--out x.csv`: the run's columns, their JSON copy and the CSV text. Measured: 861 MB peak
    /// for a 120 MB result (2.5e6 points of 6 columns).
    pub const CLI_CSV_FACTOR: f64 = 7.5;
    /// The CLI's `tran` with JSON out (the default): 1294 MB peak for the same 120 MB result.
    pub const CLI_FACTOR: f64 = 11.0;
    /// The MCP and `bspice app` path (the columns go to a store, bs_cols): the run, the store, a waveform answer.
    pub const MCP_FACTOR: f64 = 3.0;

    /// Run `f` (one simulate call) with the budget on: `factor` bytes of memory per byte of result.
    pub fn budgeted<T>(factor: f64, f: impl FnOnce() -> T) -> T {
        struct Reset(f64);
        impl Drop for Reset {
            fn drop(&mut self) {
                FACTOR.with(|c| c.set(self.0));
            }
        }
        let _r = Reset(FACTOR.with(|c| c.replace(factor)));
        f()
    }

    pub fn active() -> bool {
        FACTOR.with(|c| c.get()) > 0.0
    }

    /// Memory the system can give now (bytes); None where unknown.
    pub fn available_memory() -> Option<u64> {
        sys::available()
    }

    /// Memory this process holds now (bytes); None where unknown.
    pub fn process_memory() -> Option<u64> {
        sys::process()
    }

    /// "2.7 GB", "240 MB", "12 kB".
    pub fn bytes(b: f64) -> String {
        if b >= 1e9 {
            format!("{:.1} GB", b / 1e9)
        } else if b >= 1e6 {
            format!("{:.0} MB", b / 1e6)
        } else {
            format!("{:.0} kB", (b / 1e3).max(1.0))
        }
    }

    /// A size in bytes (None when not given), or why the text is not one ([`super::parse_size`]).
    fn size(v: &Value) -> Option<Result<f64, String>> {
        match v {
            Value::Number(n) => Some(Ok(n.as_f64().unwrap_or(f64::NAN))),
            Value::String(s) => Some(super::parse_size(s)),
            Value::Null => None,
            _ => Some(Ok(f64::NAN)),
        }
    }

    /// The memory limit of a run: `maxMemory` (`--max-memory 8G`), else `BSPICE_MAX_MEMORY`, else 80 % of the memory
    /// free now (8 GB where that is unknown). (limit in bytes, where it came from)
    pub fn limit(params: &Value) -> Result<(f64, &'static str), Vec<DiagJson>> {
        if let Some(v) = params.get("maxMemory").or_else(|| params.get("max_memory")).and_then(size) {
            let fix = "Use for example --max-memory 8G (8 GB) or --max-memory 500meg.";
            let v = v.map_err(|m| vec![DiagJson::error("E_PARAM", format!("maxMemory: {m}"), fix)])?;
            if !(v > 0.0 && v.is_finite()) {
                return Err(vec![DiagJson::error("E_PARAM", "maxMemory must be a positive size in bytes.", fix)]);
            }
            return Ok((v, "--max-memory"));
        }
        if let Some(v) = std::env::var("BSPICE_MAX_MEMORY").ok().and_then(|s| size(&Value::String(s))).and_then(|r| r.ok()).filter(|v| *v > 0.0 && v.is_finite()) {
            return Ok((v, "BSPICE_MAX_MEMORY"));
        }
        Ok(match available_memory() {
            Some(a) => (a as f64 * 0.8, "80 % of the memory free now"),
            None => (8e9, "the default"),
        })
    }

    /// `timeout` (`--timeout 30`, seconds; MCP `timeout`): None when not given. A value that is not a positive number of
    /// seconds is an E_PARAM, as `--max-memory`: `--timeout -1`, `nan` or `inf` were taken as no limit at all (HO4).
    pub fn timeout_secs(params: &Value) -> Result<Option<f64>, Vec<DiagJson>> {
        let fix = "Use for example --timeout 30 (seconds), --timeout 5min or --timeout 2h. Leave it out for no limit.";
        let t = match params.get("timeout") {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
            // seconds, min or h, never the SPICE suffixes: `2m` read as 2 ms
            Some(Value::String(s)) => super::parse_duration(s).map_err(|m| vec![DiagJson::error("E_PARAM", format!("timeout: {m}"), fix)])?,
            Some(_) => f64::NAN,
        };
        if t > 0.0 && t.is_finite() {
            Ok(Some(t))
        } else {
            Err(vec![DiagJson::error("E_PARAM", "timeout must be a positive number of seconds.", fix)])
        }
    }

    fn advice(limit_from: &str) -> String {
        let raise = if limit_from == "--max-memory" { "a larger --max-memory" } else { "--max-memory to change the limit (for example --max-memory 16G)" };
        format!(
            "Raise the maximum step (--max-step) or shorten the stop time (--stop), keep only the signals you need with --probes V(OUT),I(L1) (every step of those is kept), or use {raise}. The run keeps every step: nothing is thinned."
        )
    }

    /// The same limit on an ngspice run of a vendor-model circuit (`bspice tran`, MCP): ngspice's points are known only
    /// while it runs, so the run is stopped as soon as its projected size passes the limit (bs_ngspice::budget,
    /// E_MEMORY). `factor`: this path's bytes per byte of result, as for the built-in engine.
    pub fn ngspice_budget(params: &Value, factor: f64) -> Result<bs_ngspice::budget::Budget, Vec<DiagJson>> {
        timeout_secs(params)?;
        let (limit, from) = limit(params)?;
        let raise = if from == "--max-memory" { "a larger --max-memory" } else { "--max-memory to change the limit (for example --max-memory 16G)" };
        let advice = format!(
            "Keep only the signals you need with --probes V(OUT),I(L1) (every step of those is kept), shorten the stop time (--stop), or use {raise}. The run keeps every step: nothing is thinned."
        );
        Ok(bs_ngspice::budget::Budget { limit, factor, from: from.to_string(), advice })
    }

    #[cfg(feature = "engine")]
    /// A `--probes` list as the names it holds. Commas separate names, but auto-named nets hold one (`N@8,0`), and so
    /// do a difference `V(OUT,REF)` and a waveform-math expression (`xy(V(A),V(B))`): a comma inside brackets belongs
    /// to the name, so the text is split at depth 0 only. At each place the longest run of pieces that is a signal of
    /// the circuit (with or without `V( )`) is then taken as one name, else the piece stands alone.
    pub fn split_signals(text: &str, names: &[String]) -> Vec<String> {
        let low: std::collections::HashSet<String> = names.iter().map(|n| n.to_ascii_lowercase()).collect();
        let known = |s: &str| {
            let l = s.trim().to_ascii_lowercase();
            low.contains(&l) || low.contains(&format!("v({l})"))
        };
        let mut pieces: Vec<String> = Vec::new();
        let mut cur = String::new();
        let mut depth = 0i32;
        for c in text.chars() {
            match c {
                '(' | '[' => {
                    depth += 1;
                    cur.push(c);
                }
                ')' | ']' => {
                    depth = (depth - 1).max(0);
                    cur.push(c);
                }
                ',' if depth == 0 => pieces.push(std::mem::take(&mut cur)),
                _ => cur.push(c),
            }
        }
        pieces.push(cur);
        let mut out = vec![];
        let mut i = 0;
        while i < pieces.len() {
            let mut take = 1;
            for n in (2..=(pieces.len() - i).min(4)).rev() {
                if known(&pieces[i..i + n].join(",")) {
                    take = n;
                    break;
                }
            }
            let w = pieces[i..i + take].join(",").trim().to_string();
            if !w.is_empty() {
                out.push(w);
            }
            i += take;
        }
        out
    }

    #[cfg(feature = "engine")]
    /// The series of the run one `--probes` name reads: the exact name, the two nets of `V(a,b)`, or the `V(net)` of
    /// a bare net name. `None` for a name the circuit does not have (and for an expression, whose refs are resolved
    /// one by one).
    fn signal_refs(name: &str, low: &[String]) -> Option<Vec<usize>> {
        let l = name.trim().to_ascii_lowercase();
        if l.is_empty() {
            return None;
        }
        if let Some(k) = low.iter().position(|n| *n == l) {
            return Some(vec![k]);
        }
        if l.len() > 2 && l.get(..2) == Some("v(") && l.ends_with(')') {
            let inner = &l[2..l.len() - 1];
            for (i, _) in inner.match_indices(',') {
                let (a, b) = (inner[..i].trim(), inner[i + 1..].trim());
                if a.is_empty() || b.is_empty() {
                    continue;
                }
                let ia = low.iter().position(|n| *n == format!("v({a})"));
                let ib = low.iter().position(|n| *n == format!("v({b})"));
                if let (Some(x), Some(y)) = (ia, ib) {
                    return Some(vec![x, y]);
                }
            }
            return None;
        }
        if l.starts_with('@') {
            return None;
        }
        low.iter().position(|n| *n == format!("v({l})")).map(|k| vec![k])
    }

    #[cfg(feature = "engine")]
    /// `--probes V(OUT),I(L1)` (or `probes` as an array) as a mask over the transient's series; None to keep all.
    /// A waveform-math name (`ddt(V(OUT))`, `avg(I(R1))`, `xy(V(A),V(B))`) keeps the series it reads; the expression's
    /// own column is added to the result after the run ([`super::imp`]'s `tran_math`).
    pub fn keep_mask(c: &bs_engine::Circuit, params: &Value) -> Result<Option<Vec<bool>>, Vec<DiagJson>> {
        let want: Vec<String> = match params.get("probes") {
            Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
            Some(Value::String(s)) => split_signals(s, &bs_engine::analysis::series_names(c)),
            _ => return Ok(None),
        };
        if want.is_empty() {
            return Ok(None);
        }
        let names = bs_engine::analysis::series_names(c);
        let low: Vec<String> = names.iter().map(|n| n.to_ascii_lowercase()).collect();
        let mut mask = vec![false; names.len()];
        for w in &want {
            if let Some(idx) = signal_refs(w, &low) {
                for k in idx {
                    mask[k] = true;
                }
                continue;
            }
            // waveform math: keep what the expression reads, and let the post-run evaluation build its column
            if let Ok(expr) = bs_engine::wavemath::parse(w) {
                let mut idx: Vec<usize> = Vec::new();
                let mut all = true;
                for r in expr.refs() {
                    match signal_refs(&r, &low) {
                        Some(k) => idx.extend(k),
                        None => {
                            all = false;
                            break;
                        }
                    }
                }
                if all {
                    for k in idx {
                        mask[k] = true;
                    }
                    continue;
                }
            }
            let some: Vec<&str> = names.iter().take(8).map(|s| s.as_str()).collect();
            return Err(vec![DiagJson::error(
                "E_PARAM",
                format!("--probes names `{}`, which is not a signal of this circuit.", crate::mcp::clip_text(w, 60)),
                format!("Use the signal names of the result, for example {}.", some.join(", ")),
            )]);
        }
        Ok(Some(mask))
    }

    #[cfg(feature = "engine")]
    /// The `--probes` names that become an extra column after the run (the waveform math and the `V(a,b)` differences):
    /// no series of the circuit, and a valid expression.
    fn expression_count(c: &bs_engine::Circuit, params: &Value) -> usize {
        let names = bs_engine::analysis::series_names(c);
        super::probe_names(c, params)
            .into_iter()
            .filter(|w| !names.iter().any(|n| n.eq_ignore_ascii_case(w)) && !super::plain_signal(c, w) && bs_engine::wavemath::parse(w).is_ok())
            .count()
    }

    #[cfg(feature = "engine")]
    /// The estimate before a transient: the points it keeps (the stop time over the smallest step any part or the maximum
    /// step allows, as the engine sizes its recording) times the signals and the time axis times 8 bytes, times this
    /// path's factor.
    pub fn check_tran(c: &bs_engine::Circuit, stop: f64, max_step: f64, keep: Option<&[bool]>, params: &Value, auto: Option<&str>) -> Result<(), Vec<DiagJson>> {
        let factor = FACTOR.with(|f| f.get());
        timeout_secs(params)?;
        let (limit, from) = limit(params)?;
        // the kept series plus one column per waveform-math expression (the result carries both)
        let series = keep.map(|k| k.iter().filter(|b| **b).count()).unwrap_or_else(|| bs_engine::analysis::series_names(c).len()) + expression_count(c, params);
        let result_of = |floor: f64| ((stop / floor).ceil() * 1.05 + 1024.0) * (series + 1) as f64 * 8.0;
        // the maximum step alone gives a lower bound; the parts' own limits (a sine's 20 steps a cycle) only add points
        let mut floor = max_step;
        if result_of(floor) * factor <= limit {
            if let Ok(e) = bs_engine::engine::Engine::new(c) {
                floor = floor.min(e.device_max_step().0);
            }
        }
        let result = result_of(floor);
        let need = result * factor;
        if need <= limit {
            return Ok(());
        }
        let pts = (stop / floor).ceil() * 1.05;
        let free = available_memory().map(|a| format!(", {} is free now", bytes(a as f64))).unwrap_or_default();
        let step = match auto {
            Some(r) => format!(" The maximum step is {} (Auto: {r}).", bs_engine::diag::eng(max_step, "s")),
            None => format!(" The step is {} at most.", bs_engine::diag::eng(floor, "s")),
        };
        Err(vec![DiagJson::error(
            "E_MEMORY",
            format!(
                "This transient keeps about {} points of {series} signals ({} of results, about {} of memory while it runs{free}). The limit is {} ({from}).{step}",
                // the app's number style (HN10): 90,000, 4.9 million
                bs_ngspice::budget::count(pts),
                bytes(result),
                bytes(need),
                bytes(limit)
            ),
            advice(from),
        )])
    }

    #[cfg(feature = "engine")]
    /// Run `f` (the transient) under the watchdog: it stops the run when the process holds more memory than the limit,
    /// or after `timeout` seconds when one is given, and the error says why.
    pub fn watch<T>(params: &Value, f: impl FnOnce() -> Result<T, Vec<bs_engine::Diag>>) -> Result<T, Vec<bs_engine::Diag>> {
        let (limit, from) = limit(params).unwrap_or((f64::INFINITY, ""));
        let timeout = timeout_secs(params).ok().flatten();
        let t0 = std::time::Instant::now();
        let mut last = t0;
        let from = from.to_string();
        STOPPED.with(|s| s.borrow_mut().take());
        let hook = move |frac: f64| -> bool {
            let now = std::time::Instant::now();
            if now.duration_since(last).as_millis() < 100 {
                return false;
            }
            last = now;
            if let Some(t) = timeout {
                if now.duration_since(t0).as_secs_f64() > t {
                    let why = format!("The transient was stopped after {t:.0} s (--timeout), {:.0} % of the way to the stop time.", frac * 100.0);
                    let fix = "Give it longer with a larger --timeout, raise the maximum step (--max-step) or shorten the stop time (--stop).".to_string();
                    STOPPED.with(|s| *s.borrow_mut() = Some((why, fix)));
                    return true;
                }
            }
            if let Some(m) = process_memory() {
                if m as f64 > limit {
                    let why = format!(
                        "The transient was stopped {:.0} % of the way to the stop time: it held {} of memory, over the limit of {} ({from}). It takes more short steps than the estimate made before the run.",
                        frac * 100.0,
                        bytes(m as f64),
                        bytes(limit)
                    );
                    STOPPED.with(|s| *s.borrow_mut() = Some((why, advice(&from))));
                    return true;
                }
            }
            false
        };
        let r = bs_engine::analysis::run_state::with_hook(hook, f);
        match STOPPED.with(|s| s.borrow_mut().take()) {
            Some((why, fix)) if r.is_err() => {
                let code = if why.contains("--timeout") { "E_TIMEOUT" } else { "E_MEMORY" };
                Err(vec![bs_engine::Diag::error(code, why, fix)])
            }
            _ => r,
        }
    }

    #[cfg(windows)]
    mod sys {
        #[repr(C)]
        struct MemoryStatusEx {
            length: u32,
            memory_load: u32,
            total_phys: u64,
            avail_phys: u64,
            total_page_file: u64,
            avail_page_file: u64,
            total_virtual: u64,
            avail_virtual: u64,
            avail_extended_virtual: u64,
        }
        #[repr(C)]
        struct Counters {
            cb: u32,
            page_fault_count: u32,
            peak_working_set: usize,
            working_set: usize,
            quota_peak_paged_pool: usize,
            quota_paged_pool: usize,
            quota_peak_non_paged_pool: usize,
            quota_non_paged_pool: usize,
            pagefile_usage: usize,
            peak_pagefile_usage: usize,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalMemoryStatusEx(buf: *mut MemoryStatusEx) -> i32;
            fn GetCurrentProcess() -> *mut std::ffi::c_void;
            fn K32GetProcessMemoryInfo(p: *mut std::ffi::c_void, c: *mut Counters, cb: u32) -> i32;
        }
        pub fn available() -> Option<u64> {
            let mut m = MemoryStatusEx { length: std::mem::size_of::<MemoryStatusEx>() as u32, memory_load: 0, total_phys: 0, avail_phys: 0, total_page_file: 0, avail_page_file: 0, total_virtual: 0, avail_virtual: 0, avail_extended_virtual: 0 };
            // SAFETY: a MEMORYSTATUSEX of the right size with its length set, as the call requires
            (unsafe { GlobalMemoryStatusEx(&mut m) } != 0).then_some(m.avail_phys)
        }
        pub fn process() -> Option<u64> {
            let mut c = Counters { cb: std::mem::size_of::<Counters>() as u32, page_fault_count: 0, peak_working_set: 0, working_set: 0, quota_peak_paged_pool: 0, quota_paged_pool: 0, quota_peak_non_paged_pool: 0, quota_non_paged_pool: 0, pagefile_usage: 0, peak_pagefile_usage: 0 };
            let cb = c.cb;
            // SAFETY: PROCESS_MEMORY_COUNTERS of the right size, for the current process's pseudo handle
            (unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, cb) } != 0).then_some(c.working_set.max(c.pagefile_usage) as u64)
        }
    }

    #[cfg(target_os = "linux")]
    mod sys {
        fn field(file: &str, key: &str) -> Option<u64> {
            let t = std::fs::read_to_string(file).ok()?;
            let l = t.lines().find(|l| l.starts_with(key))?;
            l.split_whitespace().nth(1)?.parse::<u64>().ok().map(|kb| kb * 1024)
        }
        pub fn available() -> Option<u64> {
            field("/proc/meminfo", "MemAvailable:")
        }
        pub fn process() -> Option<u64> {
            field("/proc/self/status", "VmRSS:")
        }
    }

    #[cfg(not(any(windows, target_os = "linux")))]
    mod sys {
        pub fn available() -> Option<u64> {
            None
        }
        pub fn process() -> Option<u64> {
            None
        }
    }
}

#[cfg(test)]
mod derate_json {
    use serde_json::json;

    /// The CLI's `--json` shape W75's doc block pins: the documented keys, the state spellings, the numbers of a rated
    /// row, and `null` (never a made-up 0) for a part with no rating.
    #[cfg(feature = "engine")]
    #[test]
    fn the_json_keys_are_the_documented_ones() {
        let doc = r#"{"bsc":1,"name":"t","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":10}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,8]],"p":{"r":1000},"prated":0.05}],
            "wires":[[0,0,10,0],[0,8,10,8]],"labels":[]}"#;
        let v = super::derate_in(doc, None, &json!({"op": true})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["limit"], json!(80.0));
        assert_eq!(v["analysis"]["op"], json!(true));
        assert!(v["analysis"]["tran"].is_null());
        assert_eq!(v["summary"]["parts"], json!(2));
        assert_eq!(v["summary"]["smoke"], json!(1));
        assert_eq!(v["summary"]["noRating"], json!(1));
        assert_eq!(v["summary"]["notChecked"], json!(0));
        let rows = v["rows"].as_array().unwrap_or_else(|| panic!("{v:#?}"));
        let r = rows.iter().find(|r| r["part"] == "R1").unwrap_or_else(|| panic!("{v:#?}"));
        assert_eq!(r["kind"], "res");
        assert_eq!(r["key"], "prated");
        assert_eq!(r["what"], "power");
        assert_eq!(r["unit"], "W");
        assert_eq!(r["state"], "SMOKE");
        assert_eq!(r["statistic"], "peak");
        assert!((r["value"].as_f64().unwrap_or(f64::NAN) - 0.1).abs() < 1e-12);
        assert!((r["rating"].as_f64().unwrap_or(f64::NAN) - 0.05).abs() < 1e-15);
        assert!((r["percent"].as_f64().unwrap_or(f64::NAN) - 200.0).abs() < 1e-9);
        assert_eq!(r["time"], json!(0.0));
        assert!(r["rms"].as_f64().is_some() && r["avg"].as_f64().is_some() && r["avgPercent"].as_f64().is_some(), "{r:#?}");
        let v1 = rows.iter().find(|r| r["part"] == "V1").unwrap_or_else(|| panic!("{v:#?}"));
        assert_eq!(v1["state"], "NO_RATING");
        assert_eq!(v1["key"], "none");
        for k in ["what", "unit", "value", "rating", "percent", "time", "rms", "avg", "avgPercent", "statistic"] {
            assert!(v1[k].is_null(), "a no-rating row has no {k}: {v1:#?}");
        }
        // the limit is the caller's
        let v90 = super::derate_in(doc, None, &json!({"op": true, "limit": 90})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v90["limit"], json!(90.0));
        // a limit outside 0 < limit <= 1000 is refused, not silently used
        for bad in [json!({"op": true, "limit": 0}), json!({"op": true, "limit": -5}), json!({"op": true, "limit": "x"})] {
            let e = super::derate_in(doc, None, &bad).expect_err("a bad limit must be refused");
            assert_eq!(e[0].code, "E_PARAM", "{bad}: {e:?}");
        }
    }

    /// The text and HTML renderers say the same rows and states, and the HTML is one self-contained page.
    #[cfg(feature = "engine")]
    #[test]
    fn the_text_and_the_page_carry_the_report() {
        let doc = r#"{"bsc":1,"name":"t","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":10}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,8]],"p":{"r":1000},"prated":0.05}],
            "wires":[[0,0,10,0],[0,8,10,8]],"labels":[]}"#;
        let v = super::derate_in(doc, None, &json!({"op": true, "limit": 80})).unwrap_or_else(|d| panic!("{d:?}"));
        let text = super::derate_text(&v);
        for must in [
            "R1",
            "prated",
            "power",
            "200.0",
            "SMOKE",
            "V1 (vdc)",
            "Analysis: the operating point alone.",
            "2 parts: 1 with a rating (1 checked). Parts: 1 over a rating, 0 over the 80 % limit, 0 under it. Rows: 0 pass, 0 derate, 1 smoke, 1 no rating, 0 not checked.",
        ] {
            assert!(text.contains(must), "{must} missing from:\n{text}");
        }
        let html = super::derate_html(&v);
        assert!(html.starts_with("<!doctype html>") && html.contains("<main>") && !html.contains("<script"), "one inert page");
        for must in ["R1", "SMOKE", "Derating and smoke report", "Parts with no rating"] {
            assert!(html.contains(must), "{must} missing from the page");
        }
        // the tile is a fail, and its count is a part count
        assert!(html.contains("<b>Smoke</b><span>1 over a rating</span>"), "{}", html.lines().next().unwrap_or(""));
    }

    /// The app's Derating window: `start` judges only the run from that time on. A 10 V step at 1 ms into R1 1 kΩ and
    /// C1 1 µF loads R1 as C1 starts to charge; from 6 ms on C1 is charged and R1 is nearly idle.
    #[cfg(feature = "engine")]
    #[test]
    fn the_derating_window_leaves_out_the_run_before_its_start() {
        let doc = r#"{"bsc":1,"name":"rc","parts":[
            {"id":"V1","type":"vpulse","pins":[[0,0],[0,8]],"p":{"vlo":0,"vhi":10,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":1,"period":2}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000},"prated":0.25},
            {"id":"C1","type":"cap","pins":[[10,0],[10,8]],"p":{"c":1e-6}}],
            "wires":[[0,8,10,8]],"labels":[]}"#;
        let pct = |v: &serde_json::Value| v["rows"].as_array().into_iter().flatten().find(|r| r["part"] == "R1" && r["key"] == "prated").and_then(|r| r["percent"].as_f64()).unwrap_or_else(|| panic!("{v:#?}"));
        let whole = super::derate_in(doc, None, &json!({"stop": 10e-3, "maxStep": 10e-6})).unwrap_or_else(|d| panic!("{d:?}"));
        let late = super::derate_in(doc, None, &json!({"stop": 10e-3, "maxStep": 10e-6, "start": 6e-3})).unwrap_or_else(|d| panic!("{d:?}"));
        assert!(pct(&whole) > 5.0, "the charging peak is in the whole run: {}", pct(&whole));
        assert!(pct(&late) < 0.1, "the window from 6 ms leaves the peak out: {} (whole run {})", pct(&late), pct(&whole));
        assert_eq!(late["analysis"]["tran"]["start"], json!(6e-3));
        assert_eq!(whole["analysis"]["tran"]["start"], json!(0.0));
    }

    /// W85 finding 2, reproducer 3: one part with two PASS rows is one part under the limit (used to render the Pass
    /// tile "na" because 2 rows != 1 rated part).
    #[cfg(feature = "engine")]
    #[test]
    fn one_part_with_two_pass_rows_is_one_part_under_the_limit() {
        let doc = r#"{"bsc":1,"name":"multi","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000}},
            {"id":"D1","type":"diode","pins":[[10,4],[10,8]],"p":{},"ifmax":1,"vrmax":50}],
            "wires":[[0,0,10,0],[0,8,10,8]],"labels":[]}"#;
        let v = super::derate_in(doc, None, &json!({"op": true, "limit": 80})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["summary"]["pass"], json!(2), "two rated rows: {v:#?}");
        assert_eq!(v["summary"]["rated"], json!(1), "one rated part: {v:#?}");
        let p = super::derate_part_counts(&v);
        assert_eq!((p.pass, p.rated, p.checked, p.no_rating, p.not_checked), (1, 1, 1, 2, 0), "{p:?}");
        let html = super::derate_html(&v);
        let at = html.find("<b>Pass</b>").unwrap_or_else(|| panic!("no Pass tile"));
        assert!(html[at.saturating_sub(30)..at].ends_with("class=\"v pass\">"), "the Pass tile is green: {}", &html[at.saturating_sub(40)..at]);
        // and the counts line in the text says which numbers are rows and which are parts
        let text = super::derate_text(&v);
        assert!(text.contains("3 parts: 1 with a rating (1 checked). Parts: 0 over a rating, 0 over the 80 % limit, 1 under it. Rows: 2 pass, 0 derate, 0 smoke, 2 no rating, 0 not checked."), "{text}");
    }

    /// W85 finding 2, reproducer 2: a bypassed part has no readable rating, so it is NOT_CHECKED and never rated; its
    /// row reports no rating (null, not a made-up 0).
    #[cfg(feature = "engine")]
    #[test]
    fn a_bypassed_part_is_not_rated_and_has_no_rating_in_the_json() {
        let doc = r#"{"bsc":1,"name":"byu","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,8]],"p":{"r":1000},"bypass":"open"}],
            "wires":[[0,0,10,0],[0,8,10,8]],"labels":[]}"#;
        let v = super::derate_in(doc, None, &json!({"op": true})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["summary"]["rated"], json!(0), "a bypassed part's rating is not in the circuit: {v:#?}");
        assert_eq!(v["summary"]["notChecked"], json!(1));
        assert_eq!(v["summary"]["noRating"], json!(1));
        let r = v["rows"].as_array().into_iter().flatten().find(|r| r["part"] == "R1").unwrap_or_else(|| panic!("{v:#?}"));
        assert_eq!(r["state"], "NOT_CHECKED");
        assert_eq!(r["key"], "none");
        assert_eq!(r["note"], "bypassed");
        assert!(r["rating"].is_null(), "a not-checked row with no rating must not carry 0.0: {r:#?}");
        let html = super::derate_html(&v);
        let at = html.find("<b>Pass</b>").unwrap_or_else(|| panic!("no Pass tile"));
        assert!(html[at.saturating_sub(30)..at].contains("class=\"v na\""), "no green Pass tile for a part that was not checked: {}", &html[at.saturating_sub(40)..at]);
        // the table heading says "Every rated part"; the claim is only in the tile, which is not green here
        assert!(!html[at.saturating_sub(30)..at].contains("class=\"v pass\""), "{}", &html[at.saturating_sub(40)..at]);
    }

    /// P4 limit (W95's notes\REPORT-P4.md 6.5): a circuit that needs the accurate/vendor deck is refused, naming the
    /// part, instead of judging the built-in engine's stand-in (which leaves the vendor part's pins open) as 0 W / 0 %
    /// PASS. The CLI (`derate_path`) and MCP `get_derating` (`derate_in`) share this check; the report's Derating
    /// section has the same refusal (bs-verify report_sec tests). The same circuit with a resistor in place of the vendor
    /// part still reports, so the refusal is the vendor part, not a blanket ban.
    #[cfg(feature = "engine")]
    #[test]
    fn a_vendor_circuit_is_refused_with_the_part_named() {
        // V1 5 V -> U1 (vendor subckt, 1 kOhm) -> R1 1 kOhm -> GND, R1 rated 5 mW. The accurate run puts 2.5 V on R1 =
        // 6.25 mW, 125 % of its rating (SMOKE); the stand-in leaves U1 open, so it would report 0 W and PASS.
        let doc = r#"{"bsc":1,"name":"vend","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
            {"id":"U1","type":"subckt","pins":[[0,0],[8,0]],"p":{"model":"LOAD","pinmap":[0,1],"modelText":".subckt LOAD a b\nR1 a b 1k\n.ends\n"}},
            {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000},"prated":0.005},
            {"id":"G","type":"gnd","pins":[[8,4]]}],"wires":[[0,4,8,4]],"labels":[]}"#;
        // the report the refusal replaces: the engine's stand-in on the same circuit reads 0 W / 0 % PASS (the vendor
        // run has 6.25 mW / 125 %), so the refusal hides a wrong PASS instead of a real one
        let c = bs_engine::load(doc).unwrap_or_else(|d| panic!("{d:?}"));
        let op = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("{d:?}"));
        let (_, rows) = bs_engine::stress::derate(&c, Some(&op), None, 80.0);
        let stand_in = rows.iter().find(|r| r.part == "R1").unwrap_or_else(|| panic!("no R1 row: {rows:#?}"));
        assert!(stand_in.value.abs() < 1e-15 && stand_in.percent.abs() < 1e-12, "the stand-in reads no current: {stand_in:#?}");
        assert_eq!(stand_in.state, bs_engine::stress::DeratingState::Pass, "{stand_in:#?}");
        let d = super::derate_in(doc, None, &json!({"op": true})).expect_err("a vendor circuit must be refused, not judged on the stand-in");
        assert_eq!(d.len(), 1, "{d:?}");
        let x = &d[0];
        assert_eq!(x.code, "E_MODEL", "{x:?}");
        assert_eq!(x.parts, vec!["U1".to_string()], "the diagnostic names the part: {x:?}");
        assert!(x.message.contains("U1 (subckt)") && x.message.contains("accurate deck, which has no derating figures"), "{x:?}");
        assert!(x.message.contains("no derating figures") && x.message.contains("0 W / 0 %") && x.message.contains("PASS"), "{x:?}");
        assert!(x.fix.contains("export-spice") && x.fix.contains("behavioural model"), "the fix text names both ways out: {x:?}");
        // a circuit the built-in engine simulates is still judged: the refusal is the vendor part, not the command
        let plain = r#"{"bsc":1,"name":"t","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":10}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[10,0],[10,8]],"p":{"r":1000},"prated":0.05}],
            "wires":[[0,0,10,0],[0,8,10,8]],"labels":[]}"#;
        let v = super::derate_in(plain, None, &json!({"op": true})).unwrap_or_else(|d| panic!("{d:?}"));
        assert_eq!(v["summary"]["smoke"], json!(1), "{v:#?}");
    }
}
