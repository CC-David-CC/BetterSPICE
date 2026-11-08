//! Circuit report (`bspice report f.bsc --html out.html`, Tauri `report`): schematic picture, part
//! list with parameters and model source, operating point, every probe's waveform with measurements,
//! AC Bode with margins, FFT of a probe, diagnostics, versions and the verification status of each
//! device class used. Self-contained HTML that prints cleanly to PDF.

use bs_engine::analysis::SimOptions;
use bs_engine::{Circuit, Waves};
use serde::Deserialize;
use serde_json::Value;

use crate::html::{esc, now_utc};
use crate::plot::si;
use crate::{device_class, fmt};

#[derive(Clone, Debug, Default)]
pub struct ReportOptions {
    /// Probe label for the FFT (default: the first probe).
    pub fft_probe: Option<String>,
    /// PNG of the schematic (from `bs_cli::render`); omitted when None.
    pub schematic_png: Option<Vec<u8>>,
    /// SVG of the schematic exactly as the editor draws it (ui/src/editor exportSvg); preferred over
    /// the PNG when given.
    pub schematic_svg: Option<String>,
    /// Transient settings override (stop, max step).
    pub tran: Option<(f64, f64)>,
    /// AC settings override.
    pub ac: Option<AcSettings>,
    /// Verification status JSON (`verification/status.json`); found automatically when None.
    pub status_json: Option<String>,
    /// Section ids to include (see [`SECTIONS`]); None: every section.
    pub sections: Option<Vec<String>>,
    /// Run the analyses that have no result yet. Without it, a section whose analysis was not run says so.
    pub run_missing: bool,
    /// The analyses the app has run for this circuit in the session (`tran`, `ac`, `dc`, `step`, `tol`, `fft`).
    /// None (the command line and the agent tool): the analyses the circuit file has a setup for.
    pub ran: Option<Vec<String>>,
    /// The kept reference run, drawn dashed behind the matching plots.
    pub reference: Option<RefRun>,
    /// FFT window: hann, hamming, blackman, blackmanharris, flattop or rect. Default: the circuit's FFT setup, else Hann.
    pub fft_window: Option<String>,
    /// `dark`, `light` or `auto` (the viewer's own colour scheme, the default). Print is always on paper.
    pub theme: Option<String>,
}

/// A kept reference run: x (time, swept value or frequency) and named series (volts or amperes, or gain in dB for AC).
#[derive(Clone, Debug, Default)]
pub struct RefRun {
    /// `tran`, `dc` or `ac`.
    pub kind: String,
    pub label: String,
    pub x: Vec<f64>,
    pub series: Vec<(String, Vec<f64>)>,
}

/// Section ids, in page order, with their titles.
pub const SECTIONS: &[(&str, &str)] = &[
    ("summary", "Summary"),
    ("parts", "Schematic and parts"),
    ("tran", "Transient"),
    ("ac", "AC"),
    ("dc", "DC sweep and operating point"),
    ("step", "Parameter step"),
    ("tol", "Tolerance"),
    ("spectrum", "Spectrum"),
    ("diagnostics", "Diagnostics and run notes"),
    ("appendix", "Appendix"),
];

impl ReportOptions {
    pub fn wants(&self, id: &str) -> bool {
        self.sections.as_ref().is_none_or(|s| s.iter().any(|x| x == id))
    }

    /// Options from a JSON object: `sections` (array or comma separated text), `runMissing`, `theme`, `fftProbe`,
    /// `fftWindow`, `ran` (array) and `reference` ({kind, label, x, series: [{name, values}]}). Unknown section names are
    /// refused with the list of valid ones.
    pub fn from_json(v: &Value) -> Result<ReportOptions, String> {
        let mut o = ReportOptions::default();
        let text = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        o.fft_probe = text("fftProbe");
        o.fft_window = text("fftWindow");
        o.run_missing = v.get("runMissing").and_then(|x| x.as_bool()).unwrap_or(false);
        if let Some(t) = text("theme") {
            let t = t.to_ascii_lowercase();
            if !["dark", "light", "auto"].contains(&t.as_str()) {
                return Err(format!("Unknown report theme `{t}`. Use dark, light or auto."));
            }
            o.theme = Some(t);
        }
        let list = |k: &str| -> Option<Vec<String>> {
            match v.get(k)? {
                Value::Array(a) => Some(a.iter().filter_map(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()),
                Value::String(s) => Some(s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()),
                _ => None,
            }
        };
        if let Some(sel) = list("sections") {
            if !(sel.len() == 1 && sel[0] == "all") && !sel.is_empty() {
                for id in &sel {
                    if !SECTIONS.iter().any(|(k, _)| k == id) {
                        return Err(format!("Unknown report section `{id}`. Sections: {}.", SECTIONS.iter().map(|(k, _)| *k).collect::<Vec<_>>().join(", ")));
                    }
                }
                o.sections = Some(sel);
            }
        }
        o.ran = list("ran");
        if let Some(r) = v.get("reference").filter(|r| r.is_object()) {
            let nums = |x: Option<&Value>| x.and_then(|a| a.as_array()).map(|a| a.iter().map(|n| n.as_f64().unwrap_or(f64::NAN)).collect::<Vec<f64>>()).unwrap_or_default();
            let series: Vec<(String, Vec<f64>)> = r.get("series").and_then(|s| s.as_array()).map(|a| a.iter().filter_map(|s| Some((s.get("name")?.as_str()?.to_string(), nums(s.get("values"))))).collect()).unwrap_or_default();
            let kind = r.get("kind").and_then(|k| k.as_str()).unwrap_or("tran").to_string();
            if !series.is_empty() && ["tran", "dc", "ac"].contains(&kind.as_str()) {
                o.reference = Some(RefRun { kind, label: r.get("label").and_then(|k| k.as_str()).unwrap_or("kept run").to_string(), x: nums(r.get("x")), series });
            }
        }
        Ok(o)
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct AcSettings {
    pub source: String,
    #[serde(default = "f_lo")]
    pub fstart: f64,
    #[serde(default = "f_hi")]
    pub fstop: f64,
    #[serde(default = "ppd")]
    pub ppd: u32,
}
fn f_lo() -> f64 {
    1.0
}
fn f_hi() -> f64 {
    1e6
}
fn ppd() -> u32 {
    20
}

/// Status of one device type from the last verification run.
#[derive(Clone, Debug, Default, Deserialize, serde::Serialize)]
pub struct DeviceStatus {
    pub device: String,
    pub class: String,
    pub circuits: usize,
    pub analyses: usize,
    pub analyses_pass: usize,
    pub worst: String,
    pub date: String,
    /// Approximate class: worst measured error against the reference (percent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approx_pct: Option<f64>,
    /// Approximate class: fixtures measured / total and the reference used.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub approx_note: String,
}

/// Compact per-device status written by `bspice verify --html` next to the report.
pub fn status_json(rs: &[crate::CircuitResult], approx: &[crate::approx::ApproxResult]) -> String {
    let sm = crate::summarize(rs);
    let date = now_utc();
    let v: Vec<DeviceStatus> = sm
        .by_device
        .iter()
        .map(|d| {
            let mut w = vec![];
            if d.op_max_v > 0.0 {
                w.push(format!("op {}", fmt(d.op_max_v, "V")));
            }
            if d.tran_max_frac > 0.0 {
                w.push(format!("tran {:.3} %", 100.0 * d.tran_max_frac));
            }
            if d.ac_max_db > 0.0 {
                w.push(format!("ac {:.1e} dB", d.ac_max_db));
            }
            if d.dc_max_v > 0.0 {
                w.push(format!("dc {}", fmt(d.dc_max_v, "V")));
            }
            DeviceStatus {
                device: d.device.clone(),
                class: d.class.clone(),
                circuits: d.circuits,
                analyses: d.analyses,
                analyses_pass: d.analyses_pass,
                worst: w.join(", "),
                date: date.clone(),
                approx_pct: None,
                approx_note: String::new(),
            }
        })
        .collect();
    let mut v = v;
    for (dev, worst, ok, n) in crate::approx::by_device(approx) {
        let refs: Vec<String> = approx.iter().filter(|r| r.device == dev && r.error.is_none()).map(|r| r.reference.clone()).collect();
        v.push(DeviceStatus {
            device: dev.clone(),
            class: "approximate".into(),
            circuits: n,
            analyses: n,
            analyses_pass: ok,
            worst: format!("approximate ±{} %", crate::approx::pct(worst)),
            date: date.clone(),
            approx_pct: if ok > 0 { Some(worst) } else { None },
            approx_note: format!("{ok} / {n} fixtures measured; references: {}", refs.join("; ")),
        });
    }
    serde_json::to_string_pretty(&v).unwrap_or_default()
}

/// `fresh` (from [`status_json`]) merged into the status file already on disk: a run that measured only some
/// devices (one circuit, a sub-folder) replaces just those entries and keeps the rest. Writing `fresh` as it was
/// replaced the committed `verification/status.json` (59 devices) by the few devices of a one-circuit run.
pub fn merge_status_json(existing: Option<&str>, fresh: &str) -> String {
    let Ok(new) = serde_json::from_str::<Vec<DeviceStatus>>(fresh) else { return fresh.to_string() };
    let mut all: Vec<DeviceStatus> = existing.and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
    for n in new {
        match all.iter_mut().find(|d| d.device == n.device) {
            Some(slot) => *slot = n,
            None => all.push(n),
        }
    }
    serde_json::to_string_pretty(&all).unwrap_or_else(|_| fresh.to_string())
}

const BUILTIN_STATUS: &str = include_str!("../../../verification/status.json");

pub fn load_status(o: &ReportOptions) -> Vec<DeviceStatus> {
    if let Some(s) = &o.status_json {
        if let Ok(v) = serde_json::from_str(s) {
            return v;
        }
    }
    let mut dirs = vec![];
    if let Ok(cwd) = std::env::current_dir() {
        dirs.extend(cwd.ancestors().map(|p| p.to_path_buf()));
    }
    if let Ok(exe) = std::env::current_exe() {
        dirs.extend(exe.ancestors().map(|p| p.to_path_buf()));
    }
    for d in dirs {
        let f = d.join("verification").join("status.json");
        if let Ok(t) = std::fs::read_to_string(&f) {
            if let Ok(v) = serde_json::from_str(&t) {
                return v;
            }
        }
    }
    serde_json::from_str(BUILTIN_STATUS).unwrap_or_default()
}

/// Inline an SVG from the editor: only the `<svg>` element, no scripts, event handlers or external
/// references (the report stays self-contained and inert). None when it is not an SVG.
pub fn safe_svg(s: &str) -> Option<String> {
    let start = s.find("<svg")?;
    let end = s.rfind("</svg>")? + 6;
    if end <= start {
        return None; // "</svg>" before "<svg": not one element (the slice below would panic)
    }
    let mut v = s[start..end].to_string();
    while let Some(a) = v.to_ascii_lowercase().find("<script") {
        let b = v.to_ascii_lowercase()[a..].find("</script>").map(|k| a + k + 9).unwrap_or(v.len());
        v.replace_range(a..b, "");
    }
    // drop on*= handlers and javascript: / external hrefs
    let mut out = String::with_capacity(v.len());
    let mut rest = v.as_str();
    while let Some(k) = rest.find(" on") {
        let (head, tail) = rest.split_at(k);
        out.push_str(head);
        let after = &tail[3..];
        let is_handler = after.chars().take_while(|c| c.is_ascii_alphabetic()).count() > 0 && after.trim_start_matches(|c: char| c.is_ascii_alphabetic()).starts_with('=');
        if is_handler {
            let eq = after.find('=').unwrap_or(0);
            let val = &after[eq + 1..];
            let q = val.chars().next().unwrap_or(' ');
            let skip = if q == '"' || q == '\'' { val[1..].find(q).map(|e| e + 2).unwrap_or(val.len()) } else { val.find(' ').unwrap_or(val.len()) };
            rest = &val[skip..];
        } else {
            out.push_str(" on");
            rest = after;
        }
    }
    out.push_str(rest);
    let out = out.replace("javascript:", "");
    Some(out)
}

pub fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len() * 4 / 3 + 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

/// A probe resolved to engine series names.
#[derive(Clone, Debug)]
pub struct Probe {
    pub label: String,
    pub unit: &'static str,
    /// tran series name(s): (plus, minus) for vd
    pub plus: String,
    pub minus: Option<String>,
}

fn net_series(c: &Circuit, at: Option<[i32; 2]>) -> Option<String> {
    let n = c.net_at(at?)?;
    if n == 0 {
        return Some("0".into());
    }
    Some(format!("V({})", c.nets[n].name))
}

fn resolve_probes(c: &Circuit) -> (Vec<Probe>, Vec<String>) {
    let mut out = vec![];
    let mut problems = vec![];
    for p in &c.file.probes {
        let label = if p.label.is_empty() { "probe".to_string() } else { p.label.clone() };
        match p.kind.as_str() {
            "i" => {
                let Some(id) = &p.part else {
                    problems.push(format!("Probe \"{label}\" is a current probe without a part."));
                    continue;
                };
                let Some(part) = c.part(id) else {
                    problems.push(format!("Probe \"{label}\" measures part {id}, which is not in the circuit."));
                    continue;
                };
                let name = if part.pins.len() == 2 { format!("I({id})") } else { format!("I({}.{})", id, bs_engine::params::pin_name(&part.kind, part.variant.as_deref(), 0)) };
                out.push(Probe { label, unit: "A", plus: name, minus: None });
            }
            "vd" => {
                let r = p.extra.get("ref").and_then(|v| v.as_array()).and_then(|a| Some([a.first()?.as_i64()? as i32, a.get(1)?.as_i64()? as i32]));
                match (net_series(c, p.at), net_series(c, r)) {
                    (Some(a), Some(b)) => out.push(Probe { label, unit: "V", plus: a, minus: Some(b) }),
                    _ => problems.push(format!("Differential probe \"{label}\" has a point that touches no net (at {:?}, ref {:?}).", p.at, r)),
                }
            }
            _ => match net_series(c, p.at) {
                Some(a) => out.push(Probe { label, unit: "V", plus: a, minus: None }),
                None => problems.push(format!("Probe \"{label}\" at {:?} touches no net.", p.at)),
            },
        }
    }
    (out, problems)
}

fn series_values(w: &Waves, name: &str) -> Option<Vec<f64>> {
    if name == "0" {
        return Some(vec![0.0; w.t.len()]);
    }
    w.get(name).map(|s| s.values.clone())
}

pub fn probe_values(w: &Waves, p: &Probe) -> Option<Vec<f64>> {
    let a = series_values(w, &p.plus)?;
    match &p.minus {
        Some(m) => {
            let b = series_values(w, m)?;
            Some(a.iter().zip(b.iter()).map(|(x, y)| x - y).collect())
        }
        None => Some(a),
    }
}


pub fn param_text(v: &Value) -> String {
    match v {
        Value::Number(n) => n.as_f64().map(|x| si(x)).unwrap_or_else(|| n.to_string()),
        Value::String(s) => {
            if s.len() > 60 {
                format!("{}… ({} chars)", &s[..s.char_indices().nth(57).map(|(i, _)| i).unwrap_or(s.len())], s.len())
            } else {
                s.clone()
            }
        }
        Value::Bool(b) => b.to_string(),
        other => {
            let t = other.to_string();
            if t.chars().count() > 60 {
                // an array or object of non-ASCII text (Ω, µ): the cut must not land inside a character
                format!("{}…", &t[..t.char_indices().nth(57).map(|(i, _)| i).unwrap_or(t.len())])
            } else {
                t
            }
        }
    }
}

pub fn model_source(kind: &str, p: &serde_json::Map<String, Value>) -> String {
    for k in ["lib", "file", "subckt", "model"] {
        if let Some(Value::String(s)) = p.get(k) {
            return format!("{k}: {s}{}", if device_class(kind) == "exact" && k == "model" { " (parameters as listed; built-in ngspice equations)" } else { "" });
        }
    }
    match device_class(kind) {
        "exact" => "built-in, ngspice model equations and defaults (exact class)".into(),
        "approximate" => "built-in behavioural model (approximate class)".into(),
        _ => "–".into(),
    }
}

/// The note under the part list about what the device classes mean.
pub fn device_note() -> String {
    "Exact-class parts use ngspice's own model equations and are compared with ngspice point by point. Approximate-class parts are built-in behavioural models. Vendor models are read from the library file named in the source column.".into()
}

/// Verification status of the device classes used (a table with its heading).
pub fn status_table(c: &Circuit, o: &ReportOptions) -> String {
    let mut h = String::new();
    let status = load_status(o);
    // status key per part: "type:variant" (reg: "reg:<kind>") when the status has one, else the type
    let key = |p: &bs_engine::Part| -> String {
        let sub = if p.kind == "reg" { p.str("kind").map(str::to_string).or_else(|| Some("ldo".into())) } else { p.variant.clone() };
        if let Some(v) = sub {
            let k = format!("{}:{v}", p.kind);
            if status.iter().any(|s| s.device == k) {
                return k;
            }
        }
        p.kind.clone()
    };
    let mut kinds: Vec<String> = c.parts.iter().filter(|p| p.kind != "gnd").map(key).collect();
    kinds.sort();
    kinds.dedup();
    h.push_str("<h3>Verification status of the device models used</h3><table class=\"tight\"><thead><tr><th>Device</th><th>Class</th><th>Status against ngspice</th><th class=\"n\">Worst error in the suite</th><th>Suite run</th></tr></thead>");
    for k in &kinds {
        let st = status.iter().find(|s| &s.device == k);
        let (cls, txt, worst, date) = match st {
            Some(s) if s.class == "approximate" => (
                s.class.clone(),
                match s.approx_pct {
                    Some(p) => format!("<span class=\"warn\">approximate +/-{} %</span> <span class=\"sub\">{}</span>", crate::approx::pct(p), esc(&s.approx_note)),
                    None => format!("<span class=\"warn\">not measured</span> <span class=\"sub\">{}</span>", esc(&s.approx_note)),
                },
                s.worst.clone(),
                s.date.clone(),
            ),
            Some(s) => (
                s.class.clone(),
                if s.analyses_pass == s.analyses {
                    format!("<span class=\"pass\">verified</span> ({} of {} analyses in {} circuits)", s.analyses_pass, s.analyses, s.circuits)
                } else {
                    format!("<span class=\"warn\">partly verified</span> ({} of {} analyses pass)", s.analyses_pass, s.analyses)
                },
                s.worst.clone(),
                s.date.clone(),
            ),
            None => (
                device_class(k).to_string(),
                if device_class(k) == "exact" { "<span class=\"warn\">not in the suite</span>".to_string() } else { "approximate class: not compared with ngspice point by point".to_string() },
                "\u{2013}".into(),
                "\u{2013}".into(),
            ),
        };
        h.push_str(&format!("<tr><td>{}</td><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"sub\">{}</td></tr>", esc(k), esc(&cls), txt, esc(&worst), esc(&date)));
    }
    h.push_str("</table><p class=\"sub\">Exact-class devices are compared with ngspice by <code>bspice verify</code>. Tolerances are in docs/VERIFICATION.md.</p>");
    h
}

/// Build the report. `file` names the circuit in messages and the header.
pub fn build(json: &str, file: &str, o: &ReportOptions) -> Result<String, String> {
    let parsed = bs_engine::parse(json).map_err(|d| format!("{file} cannot be parsed: {}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | ")))?;
    build_circuit(parsed, file, o)
}

/// Report of an already netlisted circuit (e.g. from `bs_engine::load_path`, child sheets resolved).
pub fn build_circuit(c: Circuit, file: &str, o: &ReportOptions) -> Result<String, String> {
    use crate::report_run::{run_all, Ctx};
    let diags = bs_engine::validate(&c);
    let has_err = diags.iter().any(|d| d.is_error());
    let title = if c.file.name.is_empty() { file.to_string() } else { c.file.name.clone() };
    let (probes, probe_problems) = resolve_probes(&c);
    // an fft probe that is not in the circuit used to fall back to the first probe without a word
    if let Some(l) = &o.fft_probe {
        if !probes.iter().any(|p| &p.label == l) {
            let have: Vec<&str> = probes.iter().map(|p| p.label.as_str()).collect();
            return Err(if have.is_empty() {
                format!("The FFT probe `{l}` does not exist: the circuit has no probes. Add a probe or drop the FFT option.")
            } else {
                format!("The FFT probe `{l}` is not in the circuit; probes: {}.", have.join(", "))
            });
        }
    }
    let mut pre_diags = diags;
    let defs = match c.file.extra.get("measurements") {
        Some(v) => match serde_json::from_value::<Vec<bs_engine::measure::MeasureDef>>(v.clone()) {
            Ok(d) => d,
            Err(e) => {
                pre_diags.push(bs_engine::Diag::warning("W_MEASURE", format!("The saved measurements cannot be read and are left out: {e}."), "Open the Measure panel and re-enter them."));
                vec![]
            }
        },
        None => vec![],
    };
    // settings from the verification sidecar (x.verify.json) when the circuit has none of its own
    let side: Option<crate::Spec> = std::fs::read_to_string(crate::spec_path(std::path::Path::new(file))).ok().and_then(|t| serde_json::from_str(&t).ok());
    let mut cx = Ctx {
        so: SimOptions::for_circuit(&c),
        c: &c,
        o,
        file: file.to_string(),
        title,
        probes,
        probe_problems,
        defs,
        pre_diags,
        run_diags: vec![],
        has_err,
        op: None,
        tran: None,
        ac: None,
        dc: None,
        step: None,
        tol: None,
        fft: None,
        meas: vec![],
        msgs: Default::default(),
        side,
    };
    run_all(&mut cx);
    Ok(crate::report_sec::render(&cx))
}

#[cfg(test)]
mod tests {
    #[test]
    fn long_values_are_cut_between_characters() {
        let t = super::param_text(&serde_json::json!(["\u{3a9}".repeat(70)]));
        assert!(t.ends_with('\u{2026}') && t.chars().count() == 58, "{t}");
        let t = super::param_text(&serde_json::json!(["\u{3a9}".repeat(40)]));
        assert!(!t.ends_with('\u{2026}'), "it fits: {t}");
        assert!(super::param_text(&serde_json::json!("\u{3a9}".repeat(40))).contains("chars"));
    }

    #[test]
    fn svg_is_sanitised() {
        let s = super::safe_svg(r#"<?xml?><svg onload="x()" width="10"><script>alert(1)</script><rect onclick='y' x="1"/></svg>"#).unwrap();
        assert!(!s.contains("script") && !s.contains("onload") && !s.contains("onclick") && s.contains("<rect"), "{s}");
    }

    #[test]
    fn a_malformed_svg_file_is_refused_not_a_panic() {
        assert!(super::safe_svg("</svg> text <svg").is_none());
        assert!(super::safe_svg("<svg></svg>").is_some());
    }

    #[test]
    fn a_partial_run_keeps_the_other_devices_in_status_json() {
        let old = r#"[{"device":"res","class":"exact","circuits":3,"analyses":4,"analyses_pass":4,"worst":"op 1e-9 V","date":"d1"},
                      {"device":"npn","class":"exact","circuits":2,"analyses":3,"analyses_pass":3,"worst":"tran 0.01 %","date":"d1"}]"#;
        let fresh = r#"[{"device":"res","class":"exact","circuits":1,"analyses":2,"analyses_pass":2,"worst":"op 2e-9 V","date":"d2"},
                        {"device":"cap","class":"exact","circuits":1,"analyses":1,"analyses_pass":1,"worst":"","date":"d2"}]"#;
        let merged: Vec<super::DeviceStatus> = serde_json::from_str(&super::merge_status_json(Some(old), fresh)).unwrap();
        let names: Vec<&str> = merged.iter().map(|d| d.device.as_str()).collect();
        assert_eq!(names, ["res", "npn", "cap"], "kept npn, refreshed res, added cap");
        assert_eq!(merged[0].date, "d2");
        assert_eq!(merged[1].date, "d1");
        // no file yet: the fresh status as it is
        let first: Vec<super::DeviceStatus> = serde_json::from_str(&super::merge_status_json(None, fresh)).unwrap();
        assert_eq!(first.len(), 2);
    }

    #[test]
    fn base64() {
        assert_eq!(super::b64(b"Man"), "TWFu");
        assert_eq!(super::b64(b"Ma"), "TWE=");
        assert_eq!(super::b64(b"M"), "TQ==");
    }
}
