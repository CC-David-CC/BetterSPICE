//! Self-contained HTML verification report (`bspice verify --html`): summary first, then per
//! circuit overlay plots (ours solid, ngspice dashed) with the error trace.

use std::path::Path;

use crate::plot::{chart, Axes, Trace};
use crate::{err_tol_text, fmt, summarize, AnalysisResult, CircuitResult, SignalResult};

/// Shared page head: design tokens of the app (ui/src/styles/tokens.css), Barlow, print rules.
pub fn page_head(title: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>{}</style></head><body>
"#,
        esc(title),
        CSS
    )
}

pub const CSS: &str = r#"
:root{--ground:#0D0D0D;--surface:#1A1A1A;--raised:#222222;--rule:#2A2A2A;--text:#FFFFFF;--muted:#888888;--faint:#555555;
--accent:#FF6B00;--accent-text:#FF6B00;--ok:#22C55E;--warn:#F59E0B;--danger:#EF4444;--info:#3B82F6;--scope-bg:#0D0D0D;
--tr1:#FF6B00;--tr2:#FFE14D;--tr3:#22C55E;--tr4:#3B82F6;--tr5:#8B5CF6;--tr6:#EF4444;--ng:#FFFFFF;--err:#EF4444}
*{box-sizing:border-box}
html,body{margin:0;background:var(--ground);color:var(--text);font-family:Barlow,sans-serif;font-size:14px;line-height:1.45;
font-variant-numeric:tabular-nums}
main{max-width:1240px;margin:0 auto;padding:24px 28px 64px}
h1{font-size:26px;font-weight:600;margin:0 0 4px}h2{font-size:19px;font-weight:600;margin:36px 0 8px;padding-top:14px;border-top:1px solid var(--rule)}
h3{font-size:15px;font-weight:600;margin:20px 0 6px;color:var(--text)}h4{font-size:13px;font-weight:600;margin:14px 0 4px;color:var(--muted)}
.sub{color:var(--muted)}.accent{color:var(--accent-text)}
.tiles{display:flex;flex-wrap:wrap;gap:12px;margin:18px 0}
.tile{background:var(--surface);border:1px solid var(--rule);border-radius:2px;padding:10px 16px;min-width:150px}
.tile b{display:block;font-size:24px;font-weight:600}.tile span{color:var(--muted);font-size:12px}
table{border-collapse:collapse;width:100%;margin:8px 0 12px}
th,td{text-align:left;padding:4px 10px 4px 0;border-bottom:1px solid var(--rule);vertical-align:top}
th{color:var(--muted);font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
td.n,th.n{text-align:right;padding-right:14px;white-space:nowrap}
.pass{color:var(--ok);font-weight:600}.fail{color:var(--danger);font-weight:600}.warn{color:var(--warn);font-weight:600}
.pill{display:inline-block;border-radius:999px;padding:0 9px;font-size:12px;font-weight:600;border:1px solid currentColor}
.plots{display:flex;flex-wrap:wrap;gap:14px}
.plot{background:var(--surface);border:1px solid var(--rule);border-radius:2px;padding:8px}
.plot .cap{font-size:12px;color:var(--muted);margin:2px 0 4px;max-width:640px}
svg.chart text{font-family:Barlow,sans-serif;fill:var(--muted)}svg.chart .tk{font-size:10px}svg.chart .lg{font-size:11px;fill:var(--text)}
svg.chart .ct{font-size:12px;fill:var(--text);font-weight:600}
pre{background:var(--surface);border:1px solid var(--rule);border-radius:2px;padding:10px;overflow-x:auto;font-size:12px;
font-family:"JetBrains Mono",Consolas,monospace;color:var(--text)}
details summary{cursor:pointer;color:var(--muted)}
a{color:var(--accent-text)}
div.schsvg svg{max-width:100%;height:auto;border:1px solid var(--rule);border-radius:2px}
img.sch{max-width:100%;border:1px solid var(--rule);border-radius:2px}
.kv{display:grid;grid-template-columns:max-content 1fr;gap:2px 18px}
.kv div:nth-child(odd){color:var(--muted)}
@media print{
:root{--ground:#FFFFFF;--surface:#FFFFFF;--raised:#FAFAFA;--rule:#D8D8D8;--text:#1A1A1A;--muted:#555555;--faint:#888888;
--accent-text:#BA4E00;--scope-bg:#FFFFFF;--tr2:#B08900;--ng:#1A1A1A;--ok:#15803D;--danger:#C62828}
main{max-width:none;padding:0}h2{break-before:auto;break-after:avoid}.plot,table,.tile{break-inside:avoid}
details{display:block}details>summary{display:none}details>*{display:block}
a{color:inherit;text-decoration:none}
}
"#;

pub fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// "2026-10-18 06:30 UTC" without external crates.
pub fn now_utc() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    // civil from days (Howard Hinnant)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02} UTC", rem / 3600, (rem % 3600) / 60)
}

fn pfs(s: &SignalResult) -> &'static str {
    match crate::result_word(s) {
        "PASS*" => "<span class=\"pass\" title=\"passes against ngspice at reltol 1e-10\">PASS*</span>",
        "PASS~" => "<span class=\"pass\" title=\"passes the edge-aware comparison (window integrals and settled values)\">PASS~</span>",
        "PASS!" => "<span class=\"pass\" title=\"a known difference: ngspice is wrong on this signal (see the diagnosis); ours is within the listed bound\">PASS!</span>",
        "PASS" => "<span class=\"pass\">PASS</span>",
        _ => "<span class=\"fail\">FAIL</span>",
    }
}

fn pf(pass: bool) -> &'static str {
    if pass {
        "<span class=\"pass\">PASS</span>"
    } else {
        "<span class=\"fail\">FAIL</span>"
    }
}

fn anchor(file: &str) -> String {
    let stem = Path::new(file).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    stem.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn stem(file: &str) -> String {
    Path::new(file).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| file.to_string())
}

/// Signals worth a plot: failing first, then the largest relative errors; at most `n`.
fn plot_pick<'a>(a: &'a AnalysisResult, n: usize) -> Vec<&'a SignalResult> {
    let mut v: Vec<&SignalResult> = a.signals.iter().filter(|s| s.plot.is_some()).collect();
    v.sort_by(|x, y| {
        let kx = (!x.pass as u8, x.max_abs / x.tol.max(f64::MIN_POSITIVE));
        let ky = (!y.pass as u8, y.max_abs / y.tol.max(f64::MIN_POSITIVE));
        ky.partial_cmp(&kx).unwrap_or(std::cmp::Ordering::Equal)
    });
    v.truncate(n);
    v
}

pub fn signal_plots(kind: &str, s: &SignalResult) -> String {
    let Some(p) = &s.plot else { return String::new() };
    let mut out = String::new();
    let err: Vec<f64> = p.ours.iter().zip(p.ngspice.iter()).map(|(a, b)| a - b).collect();
    let diag = if s.diagnosis.is_empty() { String::new() } else { format!("<br>{}", esc(&s.diagnosis)) };
    let cap = format!("<div class=\"cap\">{} {}: {}{}</div>", pfs(s), esc(&s.name), esc(&s.detail), diag);
    if kind == "ac" {
        let mag = chart(
            &[
                Trace { x: &p.x, y: &p.ours, color: "var(--tr1)", dashed: false, width: 2.0, label: "ours" },
                Trace { x: &p.x, y: &p.ngspice, color: "var(--ng)", dashed: true, width: 1.2, label: "ngspice" },
            ],
            &Axes { log_x: true, x_unit: "Hz", y_unit: "dB", title: &format!("{} magnitude", s.name), ..Axes::default() },
        );
        let ph = chart(
            &[
                Trace { x: &p.x, y: &p.ours_phase, color: "var(--tr1)", dashed: false, width: 2.0, label: "ours" },
                Trace { x: &p.x, y: &p.ngspice_phase, color: "var(--ng)", dashed: true, width: 1.2, label: "ngspice" },
            ],
            &Axes { log_x: true, x_unit: "Hz", y_unit: "°", title: &format!("{} phase", s.name), ..Axes::default() },
        );
        let eph: Vec<f64> = p.ours_phase.iter().zip(p.ngspice_phase.iter()).map(|(a, b)| crate::compare::wrap_deg(a - b)).collect();
        let e = chart(
            &[
                Trace { x: &p.x, y: &err, color: "var(--err)", dashed: false, width: 1.4, label: "ours - ngspice (dB)" },
                Trace { x: &p.x, y: &eph, color: "var(--tr4)", dashed: false, width: 1.2, label: "phase (deg)" },
            ],
            &Axes { log_x: true, x_unit: "Hz", y_unit: "", height: 150.0, title: "error", ..Axes::default() },
        );
        out.push_str(&format!("<div class=\"plot\">{cap}{mag}{ph}{e}</div>"));
    } else {
        let (xu, yu) = (if kind == "tran" { "s" } else { "V" }, s.unit.as_str());
        let ov = chart(
            &[
                Trace { x: &p.x, y: &p.ours, color: "var(--tr1)", dashed: false, width: 2.0, label: "ours" },
                Trace { x: &p.x, y: &p.ngspice, color: "var(--ng)", dashed: true, width: 1.2, label: "ngspice" },
            ],
            &Axes { x_unit: xu, y_unit: yu, title: &s.name, ..Axes::default() },
        );
        let e = chart(
            &[Trace { x: &p.x, y: &err, color: "var(--err)", dashed: false, width: 1.4, label: "ours - ngspice" }],
            &Axes { x_unit: xu, y_unit: yu, height: 140.0, title: "error", ..Axes::default() },
        );
        out.push_str(&format!("<div class=\"plot\">{cap}{ov}{e}</div>"));
    }
    out
}

/// Full verification report.
pub fn verify_report(rs: &[CircuitResult], title: &str) -> String {
    verify_report_with(rs, &[], title)
}

/// Approximate-class section: every fixture's metrics against its reference.
pub fn approx_section(ap: &[crate::approx::ApproxResult]) -> String {
    let mut h = String::from("<h2 id=\"approximate\">Approximate class</h2><p>Behavioural blocks are not expected to match ngspice point by point. Each block runs in a small circuit and the figures a designer reads off it are compared with a reference: a vendor model run in ngspice, a transistor-level circuit run in ngspice, or a closed form. The error is shown as \"approximate ±x %\" in the inspector and in reports.</p>");
    h.push_str("<table><tr><th>device</th><th>worst error</th><th>fixtures measured</th></tr>");
    for (d, w, ok, n) in crate::approx::by_device(ap) {
        h.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{ok} / {n}</td></tr>", esc(&d), if ok > 0 { format!("approximate ±{} %", crate::approx::pct(w)) } else { "–".into() }));
    }
    h.push_str("</table><table><tr><th>fixture</th><th>reference</th><th>metric</th><th class=\"n\">ours</th><th class=\"n\">reference</th><th class=\"n\">error</th></tr>");
    for r in ap {
        if let Some(e) = &r.error {
            h.push_str(&format!("<tr><td>{}</td><td class=\"sub\">{}</td><td colspan=\"4\" class=\"warn\">{}</td></tr>", esc(&r.name), esc(&r.reference), esc(e)));
            continue;
        }
        for (k, m) in r.metrics.iter().enumerate() {
            let (o, rf, e) = match &m.error {
                Some(err) => ("–".to_string(), "–".to_string(), esc(err)),
                None => (crate::approx::fmt_metric(m.ours, &m.unit), crate::approx::fmt_metric(m.reference, &m.unit), format!("{:.2} %", m.err_pct)),
            };
            h.push_str(&format!(
                "<tr><td>{}</td><td class=\"sub\">{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                if k == 0 { esc(&r.name) } else { String::new() },
                if k == 0 { esc(&r.reference) } else { String::new() },
                esc(&m.label),
                esc(&o),
                esc(&rf),
                e
            ));
        }
    }
    h.push_str("</table>");
    h
}

pub fn verify_report_with(rs: &[CircuitResult], approx: &[crate::approx::ApproxResult], title: &str) -> String {
    let sm = summarize(rs);
    let (ev, nv) = crate::versions();
    let mut h = page_head(title);
    h.push_str("<main>");
    h.push_str(&format!("<h1>{}</h1>", esc(title)));
    h.push_str(&format!(
        "<div class=\"sub\">Generated {} · {} vs {} · both run with reltol {:e} · tolerances from docs/ARCHITECTURE.md (exact class)</div>",
        now_utc(),
        esc(&ev),
        esc(&nv),
        crate::SUITE_RELTOL
    ));
    let all = sm.circuits_pass == sm.circuits && sm.circuits > 0;
    h.push_str("<div class=\"tiles\">");
    h.push_str(&format!(
        "<div class=\"tile\"><b class=\"{}\">{} / {}</b><span>circuits pass</span></div>",
        if all { "pass" } else { "fail" },
        sm.circuits_pass,
        sm.circuits
    ));
    h.push_str(&format!("<div class=\"tile\"><b>{} / {}</b><span>analyses pass</span></div>", sm.analyses_pass, sm.analyses));
    h.push_str(&format!("<div class=\"tile\"><b>{} / {}</b><span>signals pass</span></div>", sm.signals_pass, sm.signals));
    h.push_str("</div>");

    h.push_str("<h3>Tolerances</h3><table><tr><th>analysis</th><th>pass when</th></tr>");
    h.push_str("<tr><td>op</td><td>every node within 1 uV or 1e-6 relative; source and inductor currents within 1 nA or 1e-6 relative</td></tr>");
    h.push_str("<tr><td>tran</td><td>max |ours − ngspice| ≤ 0.1 % of the ngspice signal range, after linear interpolation of both onto the union of their time points (floor: the op tolerance, for flat signals)</td></tr>");
    h.push_str("<tr><td>ac</td><td>|Δ magnitude| ≤ 0.01 dB and |Δ phase| ≤ 0.1° at every frequency where the ngspice magnitude is within 160 dB of its maximum</td></tr>");
    h.push_str("<tr><td>dc sweep</td><td>every sweep point within the op tolerance</td></tr>");
    h.push_str("<tr><td>PASS*</td><td>op / dc only: ours is within tolerance of ngspice run at reltol 1e-10, while ngspice at the suite reltol 1e-6 is itself further than the tolerance from that converged answer (its Newton loop stopped early). Shown separately so it is never mistaken for a plain pass.</td></tr>");
    h.push_str("<tr><td>PASS~</td><td>tran only: the pointwise check failed, but between consecutive source corners (pulse / PWL breakpoints) the window integral (charge for a current, volt-seconds for a voltage) agrees to 0.1 % of the largest window integral and every settled value just before a corner is within the pointwise tolerance, each simulator evaluated on its own accepted points. The pointwise error is then linear interpolation between differently placed time points across fast edges, not a solution difference.</td></tr></table>");

    h.push_str("<h3>By device type</h3><table><tr><th>device</th><th>class</th><th class=\"n\">circuits</th><th class=\"n\">analyses pass</th><th class=\"n\">worst op</th><th class=\"n\">worst tran (% range)</th><th class=\"n\">worst ac</th><th class=\"n\">worst dc</th><th>status</th></tr>");
    for d in &sm.by_device {
        let ok = d.analyses_pass == d.analyses;
        let opt = |v: f64, f: &dyn Fn(f64) -> String| if v > 0.0 { f(v) } else { "–".into() };
        h.push_str(&format!(
            "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{} / {}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td>{}</td></tr>",
            esc(&d.device),
            d.class,
            d.circuits,
            d.analyses_pass,
            d.analyses,
            opt(d.op_max_v, &|v| fmt(v, "V")),
            opt(d.tran_max_frac, &|v| format!("{:.4} %", 100.0 * v)),
            if d.ac_max_db > 0.0 || d.ac_max_deg > 0.0 { format!("{:.1e} dB / {:.1e}°", d.ac_max_db, d.ac_max_deg) } else { "–".into() },
            opt(d.dc_max_v, &|v| fmt(v, "V")),
            pf(ok)
        ));
    }
    h.push_str("</table>");

    h.push_str("<h3>Results</h3><table><tr><th>circuit</th><th>analysis</th><th>worst signal</th><th class=\"n\">max err</th><th class=\"n\">tolerance</th><th class=\"n\">signals</th><th>result</th></tr>");
    for r in rs.iter().filter(|r| r.skipped.is_none()) {
        let a_id = anchor(&r.file);
        if let Some(a) = r.approximate {
            h.push_str(&format!(
                "<tr><td><a href=\"#{a_id}\">{}</a></td><td>all</td><td colspan=\"4\">vendor model (ngspice) vs behavioural equivalent: {}</td><td><span class=\"warn\">APPROX ±{a:.1} %</span></td></tr>",
                esc(&stem(&r.file)),
                esc(&crate::approx_text(r))
            ));
            continue;
        }
        if let Some(e) = &r.error {
            h.push_str(&format!("<tr><td><a href=\"#{a_id}\">{}</a></td><td>–</td><td colspan=\"4\">{}</td><td>{}</td></tr>", esc(&stem(&r.file)), esc(e), pf(false)));
            continue;
        }
        for a in &r.analyses {
            if let Some(e) = &a.error {
                h.push_str(&format!("<tr><td><a href=\"#{a_id}\">{}</a></td><td>{}</td><td colspan=\"4\">{}</td><td>{}</td></tr>", esc(&stem(&r.file)), esc(&a.kind), esc(e), pf(false)));
                continue;
            }
            let worst = a.signals.iter().max_by(|x, y| {
                let kx = (!x.pass as u8, x.max_abs / x.tol.max(f64::MIN_POSITIVE));
                let ky = (!y.pass as u8, y.max_abs / y.tol.max(f64::MIN_POSITIVE));
                kx.partial_cmp(&ky).unwrap_or(std::cmp::Ordering::Equal)
            });
            let (name, err, tol) = match worst {
                Some(s) => {
                    let (e, t) = err_tol_text(&a.kind, s);
                    (s.name.clone(), e, t)
                }
                None => ("–".into(), "–".into(), "–".into()),
            };
            let np = a.signals.iter().filter(|s| s.pass).count();
            h.push_str(&format!(
                "<tr><td><a href=\"#{a_id}\">{}</a></td><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{} / {}</td><td>{}</td></tr>",
                esc(&stem(&r.file)),
                esc(&a.kind),
                esc(&name),
                esc(&err),
                esc(&tol),
                np,
                a.signals.len(),
                pf(a.pass)
            ));
        }
    }
    h.push_str("</table>");

    if !approx.is_empty() {
        h.push_str(&approx_section(approx));
    }
    let skipped: Vec<&CircuitResult> = rs.iter().filter(|r| r.skipped.is_some()).collect();
    if !skipped.is_empty() {
        h.push_str("<h3>Skipped</h3><table><tr><th>circuit</th><th>reason</th></tr>");
        for r in &skipped {
            h.push_str(&format!("<tr><td>{}</td><td class=\"sub\">{}</td></tr>", esc(&stem(&r.file)), esc(r.skipped.as_deref().unwrap_or(""))));
        }
        h.push_str("</table>");
    }
    for r in rs.iter().filter(|r| r.skipped.is_none()) {
        let badge = match r.approximate {
            Some(a) => format!("<span class=\"warn\">APPROX ±{a:.1} %</span>"),
            None => pf(r.pass).to_string(),
        };
        h.push_str(&format!("<h2 id=\"{}\">{} <span class=\"sub\">{}</span> {}</h2>", anchor(&r.file), esc(&r.name), esc(&stem(&r.file)), badge));
        if r.approximate.is_some() {
            h.push_str("<p class=\"sub\">Vendor subcircuit: ngspice runs the vendor model, bs-engine runs its behavioural equivalent (equiv). The tables below show how far the equivalent is from the vendor model; this is not a pass / fail comparison.</p>");
            h.push_str(&format!("<p class=\"sub\">APPROX figure: {}</p>", esc(&crate::approx_text(r))));
        }
        if !r.note.is_empty() {
            h.push_str(&format!("<p>{}</p>", esc(&r.note)));
        }
        h.push_str(&format!("<div class=\"sub\">{} · devices: {}</div>", esc(&r.file), esc(&r.devices.join(", "))));
        if let Some(e) = &r.error {
            h.push_str(&format!("<p class=\"fail\">{}</p>", esc(e)));
            continue;
        }
        for a in &r.analyses {
            h.push_str(&format!(
                "<h3>{} {}</h3><div class=\"sub\">ours: {} points in {:.1} ms · ngspice: {} points in {:.1} ms</div>",
                esc(&a.label),
                pf(a.pass),
                a.ours_points,
                a.ours_ms,
                a.ng_points,
                a.ng_ms
            ));
            if let Some(e) = &a.error {
                h.push_str(&format!("<p class=\"fail\">{}</p>", esc(e)));
                continue;
            }
            h.push_str("<table><tr><th>signal</th><th class=\"n\">max err</th><th class=\"n\">rms err</th><th class=\"n\">tolerance</th><th>result</th><th>detail</th></tr>");
            for s in &a.signals {
                let (e, t) = err_tol_text(&a.kind, s);
                let rms = if a.kind == "ac" { format!("{:.2e} dB", s.rms) } else { fmt(s.rms, &s.unit) };
                h.push_str(&format!(
                    "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td>{}</td><td class=\"sub\">{}</td></tr>",
                    esc(&s.name),
                    esc(&e),
                    esc(&rms),
                    esc(&t),
                    pfs(s),
                    esc(&if s.diagnosis.is_empty() { s.detail.clone() } else { format!("{} | {}", s.detail, s.diagnosis) })
                ));
            }
            h.push_str("</table>");
            let picks = plot_pick(a, if a.pass { 1 } else if a.kind == "ac" { 2 } else { 4 });
            if !picks.is_empty() {
                h.push_str("<div class=\"plots\">");
                for s in picks {
                    h.push_str(&signal_plots(&a.kind, s));
                }
                h.push_str("</div>");
            }
        }
        h.push_str(&format!("<details><summary>Exported netlist</summary><pre>{}</pre></details>", esc(&r.netlist)));
    }
    h.push_str("</main></body></html>\n");
    h
}
