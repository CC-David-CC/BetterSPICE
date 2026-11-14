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
    imp::validate(json)
}

/// Run an analysis. `analysis` is one of `op`, `tran`, `ac`, `dc` (alias `dc_sweep`).
/// `params`: tran `{stop, maxStep}`, ac `{source, fStart, fStop, ptsPerDec}`,
/// dc `{source, start, stop, step}`. Numbers may be strings with SI suffixes ("10m", "1u", "1meg").
/// Missing tran params fall back to `sim.simulate` in the file.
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
                    Ok(c) => imp::conv(bs_engine::validate(&c)),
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
pub fn simulate_in(json: &str, path: Option<&std::path::Path>, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
    #[cfg(feature = "engine")]
    {
        if let Some(base) = path.and_then(|p| p.parent()) {
            let c = imp::load_in(json, base)?;
            return imp::simulate_circuit(&c, analysis, params);
        }
    }
    let _ = path;
    simulate(json, analysis, params)
}

/// `validate` for an in-memory document saved at `path` (sheet files resolve next to it).
pub fn validate_in(json: &str, path: Option<&std::path::Path>) -> Vec<DiagJson> {
    #[cfg(feature = "engine")]
    {
        if let Some(base) = path.and_then(|p| p.parent()) {
            if serde_json::from_str::<Value>(json).is_ok() {
                return match imp::load_in(json, base) {
                    Ok(c) => imp::conv(bs_engine::validate(&c)),
                    Err(d) => d,
                };
            }
        }
    }
    let _ = path;
    validate(json)
}

/// The diagnostics of an operating point: its run-time warnings (a diode across a source, a part over a rating it carries,
/// the convergence doctor's note) or, if it fails, the errors. Empty without the engine or when the circuit does not load.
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
    let _ = (json, path);
    Vec::new()
}

/// A `.bsc` file's text (bs_cli::fsx::read_text: BOM dropped, folders / binary / non-UTF-8 files named), as a Diag.
pub fn read_file(path: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    crate::fsx::read_text(path).map_err(|m| vec![DiagJson::error("E_FILE", m, "Pass an existing .bsc file (paths are relative to the current directory).")])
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

/// ngspice netlist of a `.bsc` file on disk (child sheets resolved).
pub fn export_spice_path(path: &std::path::Path) -> Result<String, Vec<DiagJson>> {
    #[cfg(feature = "spice-export")]
    {
        let c = imp::load_in(&read_file(path)?, &base_of(path))?;
        if c.parts.iter().any(|p| p.kind == "subckt" && p.str("model").map(|m| !m.is_empty()).unwrap_or(false)) {
            let lib = bs_verify::vendor::default_library();
            // a model the KiCad-library lookup does not know (the catalog's library/raw files, PSpice dialects): the
            // deck Simulate runs, as File > Export SPICE netlist writes it (bs_models::accurate::export_deck_json).
            // Every vendor-chip-regulator example failed here with E_MODEL "not found" on a full install (HJ2).
            return bs_verify::vendor::export_with_vendor(&c, path.parent(), lib.as_deref(), None).or_else(|m| {
                bs_models::accurate::accurate_deck(&c, &base_of(path), &[])
                    .map(|(deck, _)| deck)
                    .map_err(|_| vec![DiagJson::error("E_MODEL", m, "Check the part's model / lib / pinmap, or convert the model file by hand.")])
            });
        }
        Ok(bs_engine::export::to_spice(&c))
    }
    #[cfg(not(feature = "spice-export"))]
    {
        export_spice(&read_file(path)?)
    }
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
mod imp {
    use super::*;
    use bs_engine as e;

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

    fn ser<T: serde::Serialize>(v: &T, analysis: &str) -> Result<Value, Vec<DiagJson>> {
        let mut v = serde_json::to_value(v).map_err(|err| {
            vec![DiagJson::error(
                "E_INTERNAL",
                format!("Could not serialize the {analysis} result: {err}."),
                "Report this with the circuit attached.",
            )]
        })?;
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

    pub fn simulate(json: &str, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
        let c = e::load(json).map_err(conv)?;
        simulate_circuit(&c, analysis, params)
    }

    /// In-memory document whose sheet `file` references resolve against `base`.
    pub fn load_in(json: &str, base: &std::path::Path) -> Result<e::Circuit, Vec<DiagJson>> {
        let mut f = e::circuit::parse_file(json).map_err(conv)?;
        let d = e::hier::resolve_sheet_files(&mut f, base, 0);
        if e::diag::has_errors(&d) {
            return Err(conv(d));
        }
        e::from_file(f).map_err(conv)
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

    pub fn simulate_circuit(c: &e::Circuit, analysis: &str, params: &Value) -> Result<Value, Vec<DiagJson>> {
        let c = c.clone();
        match analysis.to_ascii_lowercase().as_str() {
            "op" | "dc_op" => {
                let o = sim_options(&c, params)?;
                let r = e::analysis::op_with(&c, &o).map_err(conv)?;
                ser(&r, "op")
            }
            "tran" | "transient" => {
                let sim = c.file.sim.simulate.clone().unwrap_or_default();
                let stop = num_strict(params, &["stop", "tstop"], "transient")?.or(sim.stop).ok_or_else(|| {
                    bad("stop", "transient", "Pass a stop time (for example --stop 10m) or set sim.simulate.stop in the .bsc file.")
                })?;
                // no step in the call or the file: the app's Auto maximum step, from the circuit (bs_engine::autostep)
                let max_step = num_strict(params, &["maxStep", "max_step", "tstep"], "transient")?.or(sim.max_step).unwrap_or_else(|| e::autostep::default_max_step(&c, stop));
                if !(stop > 0.0 && stop.is_finite()) || !(max_step > 0.0 && max_step.is_finite()) {
                    return Err(vec![DiagJson::error(
                        "E_PARAM",
                        format!("Transient stop ({stop} s) and max step ({max_step} s) must both be positive and finite."),
                        "Use a positive stop time and max step, for example stop 10m, max step 1u.",
                    )]);
                }
                // the integration method of Setup (F6): `method` in the call, else the file's sim.simulate.method (trap | gear | be)
                let mut o = sim_options(&c, params)?;
                if let Some(m) = text(params, &["method"]) {
                    o.method = e::analysis::Method::from_setup(m).ok_or_else(|| {
                        vec![DiagJson::error("E_PARAM", format!("The integration method `{m}` is not one of trap, gear, be."), "Use method trap, gear (second-order Gear) or be (backward Euler).")]
                    })?;
                }
                let r = e::analysis::tran_with(&c, stop, max_step, &o).map_err(conv)?;
                ser_waves(r, "tran")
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
                        format!("AC sweep needs 0 < fStart < fStop (both finite), got fStart {f_start} Hz, fStop {f_stop} Hz."),
                        "Use for example --fstart 1 --fstop 1meg.",
                    )]);
                }
                let o = sim_options(&c, params)?;
                let r = e::analysis::ac_with(&c, &source, f_start, f_stop, ppd, &o).map_err(conv)?;
                ser(&r, "ac")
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
                ser_waves(r, "dc")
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
                        format!("A noise sweep needs 0 < fStart < fStop (both finite), got fStart {f_start} Hz, fStop {f_stop} Hz."),
                        "Use for example --fstart 1 --fstop 1meg.",
                    )]);
                }
                let o = sim_options(&c, params)?;
                let r = e::noise::noise(&c, &output, &source, f_start, f_stop, ppd.min(u32::MAX as f64) as u32, &o).map_err(conv)?;
                ser(&r, "noise")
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
                ser(&r, "pz")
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
                ser(&r, "loopgain")
            }
            other => Err(vec![DiagJson::error("E_PARAM", format!("Unknown analysis `{other}`."), "Use one of: op, tran, ac, dc, noise, pz, loopgain.")]),
        }
    }
}

#[cfg(not(feature = "engine"))]
mod imp {
    use super::*;
    fn missing() -> DiagJson {
        DiagJson::error(
            "E_ENGINE_MISSING",
            "This build was compiled without the simulation engine (cargo feature `engine` of crate bs-cli is off).",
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
}

/// ngspice netlist of a `.bsc` circuit (`bspice export-spice`). Uses `bs_engine::export::to_spice`
/// (cargo feature `spice-export`, on once AG1 lands the exporter).
pub fn export_spice(json: &str) -> Result<String, Vec<DiagJson>> {
    #[cfg(feature = "spice-export")]
    {
        let c = bs_engine::load(json).map_err(imp::conv)?;
        Ok(bs_engine::export::to_spice(&c))
    }
    #[cfg(not(feature = "spice-export"))]
    {
        let _ = json;
        Err(vec![DiagJson::error(
            "E_ENGINE_MISSING",
            "export-spice needs bs_engine::export::to_spice, which this build does not include (cargo feature `spice-export` of bs-cli is off).",
            "Rebuild with `cargo build -p bs-cli --features spice-export` once the engine's SPICE exporter is merged.",
        )])
    }
}
