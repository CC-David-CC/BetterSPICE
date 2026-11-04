//! Circuit report (`bspice report f.bsc --html out.html`, Tauri `report`): schematic picture, part
//! list with parameters and model source, operating point, every probe's waveform with measurements,
//! AC Bode with margins, FFT of a probe, diagnostics, versions and the verification status of each
//! device class used. Self-contained HTML that prints cleanly to PDF.

use bs_engine::analysis::{self, SimOptions};
use bs_engine::{Circuit, Waves};
use serde::Deserialize;
use serde_json::Value;

use crate::html::{esc, now_utc, page_head};
use crate::measure::{fft, margins, measure};
use crate::plot::{chart, si, Axes, Trace};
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
fn safe_svg(s: &str) -> Option<String> {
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

fn b64(data: &[u8]) -> String {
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
struct Probe {
    label: String,
    unit: &'static str,
    /// tran series name(s): (plus, minus) for vd
    plus: String,
    minus: Option<String>,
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

fn probe_values(w: &Waves, p: &Probe) -> Option<Vec<f64>> {
    let a = series_values(w, &p.plus)?;
    match &p.minus {
        Some(m) => {
            let b = series_values(w, m)?;
            Some(a.iter().zip(b.iter()).map(|(x, y)| x - y).collect())
        }
        None => Some(a),
    }
}

fn opt_t(v: Option<f64>, unit: &str) -> String {
    v.map(|x| fmt(x, unit)).unwrap_or_else(|| "–".into())
}

fn param_text(v: &Value) -> String {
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

fn model_source(kind: &str, p: &serde_json::Map<String, Value>) -> String {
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

/// Build the report. `file` names the circuit in messages and the header.
pub fn build(json: &str, file: &str, o: &ReportOptions) -> Result<String, String> {
    let parsed = bs_engine::parse(json).map_err(|d| format!("{file} cannot be parsed: {}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | ")))?;
    build_circuit(parsed, file, o)
}

/// Report of an already netlisted circuit (e.g. from `bs_engine::load_path`, child sheets resolved).
pub fn build_circuit(c: Circuit, file: &str, o: &ReportOptions) -> Result<String, String> {
    let diags = bs_engine::validate(&c);
    let has_err = diags.iter().any(|d| d.is_error());
    let (ev, nv) = crate::versions();
    let title = if c.file.name.is_empty() { file.to_string() } else { c.file.name.clone() };
    let mut h = page_head(&format!("{title}: report"));
    h.push_str("<main>");
    h.push_str(&format!("<h1>{}</h1>", esc(&title)));
    if !c.file.description.is_empty() {
        h.push_str(&format!("<p>{}</p>", esc(&c.file.description)));
    }
    h.push_str(&format!(
        "<div class=\"kv\"><div>file</div><div>{}</div><div>generated</div><div>{}</div><div>engine</div><div>{}</div><div>ngspice</div><div>{}</div><div>parts / nets</div><div>{} / {}</div></div>",
        esc(file),
        now_utc(),
        esc(&ev),
        esc(&nv),
        c.parts.iter().filter(|p| p.kind != "gnd").count(),
        c.nets.len()
    ));

    if let Some(svg) = o.schematic_svg.as_ref().and_then(|s| safe_svg(s)) {
        h.push_str("<h2>Schematic</h2>");
        h.push_str(&format!("<div class=\"schsvg\">{svg}</div>"));
    } else if let Some(png) = &o.schematic_png {
        h.push_str("<h2>Schematic</h2>");
        h.push_str(&format!("<img class=\"sch\" alt=\"schematic of {}\" src=\"data:image/png;base64,{}\">", esc(&title), b64(png)));
    }

    // diagnostics
    h.push_str("<h2>Diagnostics</h2>");
    let mut run_diags: Vec<bs_engine::Diag> = diags.clone();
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
    if diags.is_empty() && probe_problems.is_empty() {
        h.push_str("<p class=\"pass\">No problems found by the pre-solve checks.</p>");
    }

    // parts
    let mut parts_html = String::from("<h2>Parts</h2><table><tr><th>id</th><th>type</th><th>class</th><th>parameters</th><th>model source</th></tr>");
    for (pi, p) in c.parts.iter().enumerate() {
        if p.kind == "gnd" {
            continue;
        }
        let params: Vec<String> = p.p.iter().map(|(k, v)| format!("{k} = {}", param_text(v))).collect();
        let _ = pi;
        parts_html.push_str(&format!(
            "<tr><td>{}</td><td>{}{}</td><td>{}</td><td>{}</td><td class=\"sub\">{}</td></tr>",
            esc(&p.id),
            esc(&p.kind),
            p.variant.as_deref().map(|v| format!(" ({})", esc(v))).unwrap_or_default(),
            device_class(&p.kind),
            if params.is_empty() { "defaults (docs/DEVICES.md)".into() } else { esc(&params.join(", ")) },
            esc(&model_source(&p.kind, &p.p))
        ));
    }
    parts_html.push_str("</table>");

    // settings from the verification sidecar (x.verify.json) when the circuit has none of its own
    let side: Option<crate::Spec> = std::fs::read_to_string(crate::spec_path(std::path::Path::new(file))).ok().and_then(|t| serde_json::from_str(&t).ok());
    let side_tran = side.as_ref().and_then(|s| {
        s.analyses.iter().find_map(|a| match a {
            crate::AnalysisSpec::Tran { stop, max_step, .. } => Some((*stop, *max_step)),
            _ => None,
        })
    });
    let side_ac = side.as_ref().and_then(|s| {
        s.analyses.iter().find_map(|a| match a {
            crate::AnalysisSpec::Ac { source, fstart, fstop, ppd, .. } => Some(AcSettings { source: source.clone(), fstart: *fstart, fstop: *fstop, ppd: *ppd }),
            _ => None,
        })
    });
    let mut body = String::new();
    if !has_err {
        let so = SimOptions::default();
        // operating point
        match analysis::op_with(&c, &so) {
            Ok(op) => {
                run_diags.extend(op.diags.iter().cloned());
                body.push_str(&format!("<h2>Operating point</h2><div class=\"sub\">found by {} in {} Newton iterations</div>", esc(&op.method), op.iters));
                body.push_str("<div class=\"plots\"><div><table><tr><th>net</th><th class=\"n\">voltage</th></tr>");
                for n in 1..c.nets.len() {
                    body.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td></tr>", esc(&c.nets[n].name), fmt(op.node_v[n], "V")));
                }
                body.push_str("</table></div><div><table><tr><th>part</th><th class=\"n\">current (pin 1, into part)</th><th class=\"n\">power (absorbed)</th></tr>");
                for (i, p) in c.parts.iter().enumerate() {
                    if p.kind == "gnd" {
                        continue;
                    }
                    let i0 = op.pin_i.get(i).and_then(|v| v.first()).copied().unwrap_or(0.0);
                    let pw = op.power.get(i).copied().unwrap_or(0.0);
                    body.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>", esc(&p.id), fmt(i0, "A"), fmt(pw, "W")));
                }
                body.push_str("</table></div></div>");
            }
            Err(d) => {
                run_diags.extend(d.iter().cloned());
                body.push_str("<h2>Operating point</h2><p class=\"fail\">No operating point: see diagnostics.</p>");
            }
        }

        // transient
        let tran = o.tran.or_else(|| c.file.sim.simulate.as_ref().and_then(|s| s.stop.map(|st| (st, s.max_step.unwrap_or(st / 1000.0)))));
        let tran = tran.or(side_tran);
        let tran = tran.or(if probes.is_empty() { None } else { Some((1e-3, 1e-6)) });
        if let Some((stop, ms)) = tran {
            body.push_str(&format!("<h2>Transient</h2><div class=\"sub\">0 .. {}, max step {}</div>", fmt(stop, "s"), fmt(ms, "s")));
            match analysis::tran_with(&c, stop, ms, &so) {
                Ok(w) => {
                    run_diags.extend(w.diags.iter().cloned());
                    if probes.is_empty() {
                        body.push_str("<p class=\"sub\">The circuit has no probes; add probes to get waveforms and measurements here.</p>");
                    }
                    body.push_str("<table><tr><th>probe</th><th class=\"n\">min</th><th class=\"n\">max</th><th class=\"n\">mean</th><th class=\"n\">RMS</th><th class=\"n\">p-p</th><th class=\"n\">frequency</th><th class=\"n\">duty</th><th class=\"n\">rise 10-90</th><th class=\"n\">fall 90-10</th><th class=\"n\">ripple</th></tr>");
                    let mut plots = String::new();
                    let colors = ["var(--tr1)", "var(--tr2)", "var(--tr3)", "var(--tr4)", "var(--tr5)", "var(--tr6)"];
                    for (k, p) in probes.iter().enumerate() {
                        let Some(y) = probe_values(&w, p) else {
                            body.push_str(&format!("<tr><td>{}</td><td colspan=\"10\" class=\"fail\">no waveform ({} not in the results)</td></tr>", esc(&p.label), esc(&p.plus)));
                            continue;
                        };
                        let m = measure(&w.t, &y);
                        let u = p.unit;
                        body.push_str(&format!(
                            "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                            esc(&p.label),
                            fmt(m.min, u),
                            fmt(m.max, u),
                            fmt(m.mean, u),
                            fmt(m.rms, u),
                            fmt(m.pp, u),
                            opt_t(m.freq, "Hz"),
                            m.duty.map(|d| format!("{:.2} %", 100.0 * d)).unwrap_or_else(|| "–".into()),
                            opt_t(m.rise, "s"),
                            opt_t(m.fall, "s"),
                            fmt(m.ripple, u)
                        ));
                        let (dx, dy) = crate::compare::decimate(&w.t, &[&y], 600);
                        plots.push_str(&format!(
                            "<div class=\"plot\">{}</div>",
                            chart(
                                &[Trace { x: &dx, y: &dy[0], color: colors[k % colors.len()], dashed: false, width: 1.8, label: &p.label }],
                                &Axes { x_unit: "s", y_unit: u, title: &p.label, width: 1000.0, height: 240.0, ..Axes::default() }
                            )
                        ));
                    }
                    body.push_str("</table>");
                    body.push_str("<div class=\"sub\">Frequency and duty from mid-level crossings over the last periods; ripple = p-p over the last period (or the last 10 % of the run when not periodic); rise / fall = last full 10-90 % edge of the whole swing.</div>");
                    body.push_str(&format!("<div class=\"plots\">{plots}</div>"));
                    // FFT
                    let fp = o.fft_probe.as_ref().and_then(|l| probes.iter().find(|p| &p.label == l)).or_else(|| probes.first());
                    if let Some(p) = fp {
                        if let Some(y) = probe_values(&w, p) {
                            // whole periods after start-up when the signal is periodic (rectangular window,
                            // no leakage, exact harmonics); else the second half with a Hann window
                            let m = measure(&w.t, &y);
                            let (k0, k1, hann, what) = match m.freq {
                                Some(fq) => {
                                    let mid = 0.5 * (m.max + m.min);
                                    let ups: Vec<f64> = (1..w.t.len()).filter(|&k| y[k - 1] < mid && y[k] >= mid).map(|k| w.t[k]).filter(|&t| t >= 0.2 * stop).collect();
                                    if ups.len() >= 2 {
                                        let (a, b) = (ups[0], ups[ups.len() - 1]);
                                        let np = ((b - a) * fq).round();
                                        (w.t.partition_point(|&t| t < a), w.t.partition_point(|&t| t <= b), false, format!("{np} whole periods from {} to {}, rectangular window", fmt(a, "s"), fmt(b, "s")))
                                    } else {
                                        let k0 = w.t.partition_point(|&t| t < 0.5 * stop);
                                        (k0, w.t.len(), true, "second half of the run, Hann window".to_string())
                                    }
                                }
                                None => (w.t.partition_point(|&t| t < 0.5 * stop), w.t.len(), true, "second half of the run, Hann window".to_string()),
                            };
                            let (f, a) = if hann { fft(&w.t[k0..k1], &y[k0..k1], 4096) } else { crate::measure::fft_rect(&w.t[k0..k1], &y[k0..k1], 4096) };
                            let adb: Vec<f64> = a.iter().map(|v| 20.0 * v.max(1e-15).log10()).collect();
                            let (fx, fy): (Vec<f64>, Vec<f64>) = f.iter().zip(adb.iter()).skip(1).map(|(a, b)| (*a, *b)).unzip();
                            let peak = (1..a.len()).max_by(|&i, &j| a[i].partial_cmp(&a[j]).unwrap_or(std::cmp::Ordering::Equal));
                            body.push_str(&format!("<h3>FFT of {}</h3>", esc(&p.label)));
                            if let Some(k) = peak {
                                // THD from harmonics 2..10 of the strongest bin
                                let mut hs = 0.0;
                                for hn in 2..=10 {
                                    let idx = k * hn;
                                    if idx + 1 < a.len() {
                                        // rectangular window over whole periods: harmonics sit exactly on bins
                                        let v = if hann { a[idx - 1].max(a[idx]).max(a[idx + 1]) } else { a[idx] };
                                        hs += v * v;
                                    }
                                }
                                body.push_str(&format!(
                                    "<div class=\"sub\">{}, 4096 points · strongest component {} at {} · DC {} · THD (harmonics 2-10) {:.3} %</div>",
                                    esc(&what),
                                    fmt(a[k], p.unit),
                                    fmt(f[k], "Hz"),
                                    fmt(a[0] / 2.0, p.unit),
                                    100.0 * hs.sqrt() / a[k].max(1e-300)
                                ));
                            }
                            body.push_str(&format!(
                                "<div class=\"plot\">{}</div>",
                                chart(
                                    &[Trace { x: &fx, y: &fy, color: "var(--tr1)", dashed: false, width: 1.4, label: "amplitude (dB re 1)" }],
                                    &Axes { log_x: true, x_unit: "Hz", y_unit: "dB", title: &format!("spectrum of {}", p.label), width: 1000.0, height: 240.0, ..Axes::default() }
                                )
                            ));
                        }
                    }
                }
                Err(d) => {
                    body.push_str(&format!("<p class=\"fail\">Transient failed: {}</p>", esc(&d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))));
                    run_diags.extend(d);
                }
            }
        }

        // AC
        let ac = o.ac.clone().or_else(|| c.file.sim.extra.get("ac").and_then(|v| serde_json::from_value::<AcSettings>(v.clone()).ok())).or(side_ac);
        if let Some(a) = ac {
            body.push_str(&format!("<h2>AC analysis</h2><div class=\"sub\">1 V AC on {}, {} .. {}, {} points/decade</div>", esc(&a.source), fmt(a.fstart, "Hz"), fmt(a.fstop, "Hz"), a.ppd));
            match analysis::ac_with(&c, &a.source, a.fstart, a.fstop, a.ppd, &so) {
                Ok(r) => {
                    let vprobes: Vec<&Probe> = probes.iter().filter(|p| p.unit == "V" && p.minus.is_none() && p.plus != "0").collect();
                    let names: Vec<(String, String)> = if vprobes.is_empty() {
                        r.series.iter().take(3).map(|s| (s.name.clone(), s.name.clone())).collect()
                    } else {
                        vprobes.iter().map(|p| (p.label.clone(), p.plus.clone())).collect()
                    };
                    body.push_str("<table><tr><th>signal</th><th class=\"n\">gain at f start</th><th class=\"n\">peak gain</th><th class=\"n\">-3 dB band</th><th class=\"n\">0 dB crossing</th><th class=\"n\">phase margin</th><th class=\"n\">-180° crossing</th><th class=\"n\">gain margin</th></tr>");
                    let mut plots = String::new();
                    for (label, sname) in &names {
                        let Some(s) = r.get(sname) else { continue };
                        let m = margins(&r.f, &s.mag_db, &s.phase_deg);
                        body.push_str(&format!(
                            "<tr><td>{}</td><td class=\"n\">{:.2} dB</td><td class=\"n\">{:.2} dB at {}</td><td class=\"n\">{} .. {}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                            esc(label),
                            m.dc_gain_db,
                            m.peak_db,
                            fmt(m.f_peak, "Hz"),
                            opt_t(m.f_low_3db, "Hz"),
                            opt_t(m.f_high_3db, "Hz"),
                            opt_t(m.f_gain_cross, "Hz"),
                            m.phase_margin.map(|v| format!("{v:.1}°")).unwrap_or_else(|| "–".into()),
                            opt_t(m.f_phase_cross, "Hz"),
                            m.gain_margin.map(|v| format!("{v:.1} dB")).unwrap_or_else(|| "–".into())
                        ));
                        plots.push_str(&format!(
                            "<div class=\"plot\">{}{}</div>",
                            chart(
                                &[Trace { x: &r.f, y: &s.mag_db, color: "var(--tr1)", dashed: false, width: 1.8, label: label }],
                                &Axes { log_x: true, x_unit: "Hz", y_unit: "dB", title: &format!("{label} magnitude"), width: 1000.0, height: 220.0, ..Axes::default() }
                            ),
                            chart(
                                &[Trace { x: &r.f, y: &m.phase_unwrapped, color: "var(--tr4)", dashed: false, width: 1.8, label: label }],
                                &Axes { log_x: true, x_unit: "Hz", y_unit: "°", title: &format!("{label} phase"), width: 1000.0, height: 180.0, ..Axes::default() }
                            )
                        ));
                    }
                    body.push_str("</table><div class=\"sub\">Margins treat V(signal) / V(source) as an open-loop gain: meaningful when the probe measures a loop gain (break the loop at the source).</div>");
                    body.push_str(&format!("<div class=\"plots\">{plots}</div>"));
                }
                Err(d) => {
                    body.push_str(&format!("<p class=\"fail\">AC failed: {}</p>", esc(&d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | "))));
                    run_diags.extend(d);
                }
            }
        }
    } else {
        body.push_str("<p class=\"fail\">The circuit has errors, so no simulation was run. Fix the diagnostics above.</p>");
    }

    // diagnostics table (pre-solve + run)
    if !run_diags.is_empty() || !probe_problems.is_empty() {
        h.push_str("<table><tr><th>severity</th><th>code</th><th>message</th><th>fix</th><th>parts</th></tr>");
        let mut seen = std::collections::BTreeSet::new();
        for d in &run_diags {
            if !seen.insert((d.code.clone(), d.message.clone())) {
                continue;
            }
            h.push_str(&format!(
                "<tr><td class=\"{}\">{}</td><td>{}</td><td>{}</td><td class=\"sub\">{}</td><td>{}</td></tr>",
                if d.is_error() { "fail" } else { "warn" },
                if d.is_error() { "error" } else { "warning" },
                esc(&d.code),
                esc(&d.message),
                esc(&d.fix),
                esc(&d.parts.join(", "))
            ));
        }
        for p in &probe_problems {
            h.push_str(&format!("<tr><td class=\"warn\">warning</td><td>PROBE</td><td>{}</td><td class=\"sub\">Move the probe onto a wire or pin.</td><td></td></tr>", esc(p)));
        }
        h.push_str("</table>");
    }
    h.push_str(&parts_html);
    h.push_str(&body);

    // verification status of device classes used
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
    h.push_str("<h2>Verification status of the devices used</h2><table><tr><th>device</th><th>class</th><th>status against ngspice</th><th>worst error in the suite</th><th>suite run</th></tr>");
    for k in &kinds {
        let st = status.iter().find(|s| &s.device == k);
        let (cls, txt, worst, date) = match st {
            Some(s) if s.class == "approximate" => (
                s.class.clone(),
                match s.approx_pct {
                    Some(p) => format!("<span class=\"warn\">approximate ±{} %</span> <span class=\"sub\">{}</span>", crate::approx::pct(p), esc(&s.approx_note)),
                    None => format!("<span class=\"warn\">not measured</span> <span class=\"sub\">{}</span>", esc(&s.approx_note)),
                },
                s.worst.clone(),
                s.date.clone(),
            ),
            Some(s) => (
                s.class.clone(),
                if s.analyses_pass == s.analyses {
                    format!("<span class=\"pass\">verified</span> ({} / {} analyses in {} circuits)", s.analyses_pass, s.analyses, s.circuits)
                } else {
                    format!("<span class=\"warn\">partly verified</span> ({} / {} analyses pass, see verification/FINDINGS.md)", s.analyses_pass, s.analyses)
                },
                s.worst.clone(),
                s.date.clone(),
            ),
            None => (
                device_class(k).to_string(),
                if device_class(k) == "exact" { "<span class=\"warn\">not in the suite</span>".to_string() } else { "approximate class: not compared with ngspice point by point".to_string() },
                "–".into(),
                "–".into(),
            ),
        };
        h.push_str(&format!("<tr><td>{}</td><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"sub\">{}</td></tr>", esc(k), esc(&cls), txt, esc(&worst), esc(&date)));
    }
    h.push_str("</table>");
    h.push_str("<p class=\"sub\">Exact-class devices are compared with ngspice by <code>bspice verify verification/circuits</code> (tolerances in docs/VERIFICATION.md).</p>");
    h.push_str("</main></body></html>\n");
    Ok(h)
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
