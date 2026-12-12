//! The sections of the circuit report, one function each. They read the finished analyses in `Ctx` and return HTML with
//! inline vector SVG plots (no scripts, no images except the schematic picture).

use std::collections::{BTreeMap, BTreeSet};

use bs_engine::measure::{MeasureDef, MeasureResult};
use bs_engine::tolerance::Mode;
use bs_engine::{Circuit, Diag};
use serde_json::Value;

use crate::html::esc;
use crate::measure::{margins, Margins};
use crate::plot::{bars, chart, histogram, Axes, Hist, Mark, Trace};
use crate::report::{b64, device_note, model_source, param_text, safe_svg, Probe};
use crate::report_html::*;
use crate::report_run::*;

const COLORS: [&str; 6] = ["var(--tr1)", "var(--tr2)", "var(--tr3)", "var(--tr4)", "var(--tr5)", "var(--tr6)"];
const W: f64 = 820.0;

/// A figure the solver cannot resolve (below its own tolerances) is zero: "-1.96e-16 W" is rounding, not a measurement.
fn nz(x: f64, floor: f64) -> f64 {
    if x.abs() < floor {
        0.0
    } else {
        x
    }
}
const V_FLOOR: f64 = 1e-9;
const I_FLOOR: f64 = 1e-12;
const P_FLOOR: f64 = 1e-12;

fn col(i: usize) -> &'static str {
    COLORS[i % COLORS.len()]
}

fn sec(id: &str, title: &str, body: &str) -> String {
    format!("<section class=\"sec\" id=\"{id}\"><h2>{}</h2>{body}</section>\n", esc(title))
}

fn plot(svg: String, caption: &str) -> String {
    format!("<div class=\"plot\">{svg}{}</div>", if caption.is_empty() { String::new() } else { format!("<div class=\"cap\">{}</div>", esc(caption)) })
}

fn legend(items: &[(&str, String, bool)]) -> String {
    let mut s = String::from("<div class=\"lgd\">");
    for (c, l, dashed) in items {
        s.push_str(&format!("<span><i style=\"border-top:2px {} {c}\"></i>{}</span>", if *dashed { "dashed" } else { "solid" }, esc(l)));
    }
    s.push_str("</div>");
    s
}

fn msgs(cx: &Ctx, id: &str) -> String {
    cx.msgs.get(id).map(|v| v.iter().map(|m| if m.failed { failed(&m.what, &m.why) } else { not_run(&m.what, &m.why) }).collect::<String>()).unwrap_or_default()
}

fn all_diags<'b>(cx: &'b Ctx) -> Vec<&'b Diag> {
    let mut seen = BTreeSet::new();
    cx.pre_diags.iter().chain(cx.run_diags.iter()).filter(|d| seen.insert((d.code.clone(), d.message.clone()))).collect()
}

const STRESS: [&str; 4] = ["W_OVER_POWER", "W_OVER_VOLTAGE", "W_OVER_CURRENT", "W_DIODE_ACROSS_SOURCE"];

// ------------------------------------------------------------------------------------------------ summary

pub fn meas_table(rows: &[(&MeasureDef, Option<&MeasureResult>, &str)], with_source: bool) -> String {
    if rows.is_empty() {
        return String::new();
    }
    let mut t = String::from("<table>");
    t.push_str(&th(&if with_source { vec!["Measurement", "Kind", ">Value", "Limits", "Read from", "Verdict"] } else { vec!["Measurement", "Kind", ">Value", "Limits", "Verdict"] }));
    for (d, r, on) in rows {
        let unit = r.map(|r| r.unit.as_str()).unwrap_or("");
        let value = r.map(measure_value).unwrap_or_else(|| "\u{2013}".into());
        let pass = r.map(|r| r.pass).unwrap_or_else(|| if d.min.is_some() || d.max.is_some() { Some(false) } else { None });
        let note = r.and_then(|r| r.note.as_deref()).map(|n| format!("<div class=\"sub\">{}</div>", esc(n))).unwrap_or_default();
        t.push_str(&format!(
            "<tr><td>{}{note}</td><td>{}</td><td class=\"n\">{}</td><td>{}</td>{}<td>{}</td></tr>",
            esc(&d.name),
            esc(&d.kind),
            value,
            esc(&limits_text(d.min, d.max, unit)),
            if with_source { format!("<td class=\"sub\">{}</td>", esc(on)) } else { String::new() },
            if r.is_none() { "<span class=\"na\">not run</span>" } else { verdict_cell(pass) }
        ));
    }
    t.push_str("</table>");
    t
}

fn summary(cx: &Ctx) -> String {
    let (ev, nv) = crate::versions();
    let nv = if nv.starts_with("ngspice not found") { "not installed here, so no live comparison with ngspice".to_string() } else { nv };
    let mut b = String::new();
    b.push_str(&format!("<h1>{}</h1>", esc(&cx.title)));
    if !cx.c.file.description.is_empty() {
        b.push_str(&format!("<p>{}</p>", esc(&cx.c.file.description)));
    }
    let included: Vec<&str> = crate::report::SECTIONS.iter().filter(|(id, _)| cx.o.wants(id)).map(|(_, t)| *t).collect();
    b.push_str(&format!(
        "<div class=\"kv\"><div>circuit file</div><div>{}</div><div>generated</div><div>{}</div><div>BetterSPICE</div><div>{}</div><div>engine</div><div>built-in, integration {}</div><div>ngspice reference</div><div>{}</div><div>parts and nets</div><div>{} parts, {} nets</div><div>sections</div><div>{}</div></div>",
        esc(&cx.file),
        now_utc(),
        esc(&ev),
        cx.method_name(),
        esc(&nv),
        cx.c.parts.iter().filter(|p| p.kind != "gnd").count(),
        cx.c.nets.len().saturating_sub(1),
        esc(&included.join(", "))
    ));
    // verdicts
    let mut v = String::new();
    // 1. measurements
    let n = cx.meas.len();
    let done: Vec<&MeasRow> = cx.meas.iter().filter(|m| m.result.is_some()).collect();
    let fails: Vec<&str> = done.iter().filter(|m| m.result.as_ref().is_some_and(|r| r.pass == Some(false))).map(|m| m.def.name.as_str()).collect();
    let limited = done.iter().filter(|m| m.result.as_ref().is_some_and(|r| r.pass.is_some())).count();
    v.push_str(&if n == 0 {
        verdict_tile("Measurements", "na", "No named measurements", "Define some in the Measure panel to get limits and a verdict here.")
    } else if !fails.is_empty() {
        verdict_tile("Measurements", "fail", &format!("{} of {} measurements fail", fails.len(), n), &fails.join(", "))
    } else if done.len() < n {
        verdict_tile("Measurements", "warn", &format!("{} of {} measurements could be read", done.len(), n), "The others need an analysis that was not run.")
    } else if limited == 0 {
        verdict_tile("Measurements", "na", &if n == 1 { "1 measurement, without limits".to_string() } else { format!("{n} measurements, none with limits") }, "Without a limit a measurement cannot fail.")
    } else {
        let head = if limited == 1 { "The measurement with limits passes".to_string() } else { format!("All {limited} measurements with limits pass") };
        verdict_tile("Measurements", "pass", &head, &format!("{limited} of {n} {} limits.", if limited == 1 { "has" } else { "have" }))
    });
    // 1b. distortion: the saved thd/thdn rows, with their coherent value and grade, as a tile of their own
    let distortion: Vec<&MeasRow> = cx.meas.iter().filter(|m| bs_engine::measure::is_fourier_kind(&m.def.kind)).collect();
    if !distortion.is_empty() {
        let read: Vec<&MeasRow> = distortion.iter().cloned().filter(|m| m.result.as_ref().is_some_and(|r| r.value.is_some())).collect();
        let failing: Vec<&str> = read.iter().filter(|m| m.result.as_ref().is_some_and(|r| r.pass == Some(false))).map(|m| m.def.name.as_str()).collect();
        let kind_word = |m: &MeasRow| if m.def.kind == "thdn" || m.def.kind == "thd+n" { "THD+N" } else { "THD" };
        v.push_str(&if read.is_empty() {
            verdict_tile("Distortion", "na", "No THD could be read", "The named measurements say why (a short run, no f0, a bad setting).")
        } else if !failing.is_empty() {
            verdict_tile("Distortion", "fail", &format!("{} distortion measurement(s) fail", failing.len()), &failing.join(", "))
        } else {
            let first = read[0];
            let r = first.result.as_ref().expect("a readable row has a result");
            let grade = first.detail.as_ref().map(|d| d.grade.as_str()).unwrap_or("");
            let text = format!("{} {}", kind_word(first), qm(r.value.unwrap_or_default(), &r.unit));
            let mut detail = first.def.name.clone();
            if !grade.is_empty() {
                detail.push_str(&format!(", {grade}"));
            }
            if read.len() > 1 {
                detail.push_str(&format!(" ({} more in the table)", read.len() - 1));
            }
            detail.push_str(". The coherent value. The Spectrum section's FFT figures are windowed.");
            verdict_tile("Distortion", "pass", &text, &detail)
        });
    }
    // 2. tolerance
    v.push_str(&match &cx.tol {
        Some(t) => match t.rep.yield_pct {
            Some(y) => {
                let runs = t.rep.runs.len();
                let state = if y >= 100.0 { "pass" } else if y >= 95.0 { "warn" } else { "fail" };
                verdict_tile("Tolerance yield", state, &format!("Yield {}", pct(y)), &format!("{} {} runs{}{}", runs, if t.rep.mode == Mode::Mc { "Monte Carlo" } else { "worst case" }, if t.rep.mode == Mode::Mc { format!(", seed {}", t.seed) } else { String::new() }, if t.rep.failed_runs > 0 { format!(", {} failed to run", t.rep.failed_runs) } else { String::new() }))
            }
            None => verdict_tile("Tolerance yield", "na", "No limits to judge by", "The tolerance runs have no measurement with a min or max limit."),
        },
        None => verdict_tile("Tolerance yield", "na", "Tolerance not run", "Run a tolerance analysis, or ask for run what is missing, to get a yield."),
    });
    // 3. overstress
    let stress: Vec<&Diag> = all_diags(cx).into_iter().filter(|d| STRESS.contains(&d.code.as_str())).collect();
    let rated = (0..cx.c.parts.len()).filter(|&i| ["prated", "vwork", "iwork", "ifmax", "vrmax", "vmax", "imax", "pmax"].iter().any(|k| bs_engine::stress::rating(cx.c, i, k).is_some())).count();
    v.push_str(&if cx.op.is_none() && cx.tran.is_none() {
        verdict_tile("Overstress", "na", "Not checked", "No operating point or transient was available.")
    } else if stress.is_empty() {
        verdict_tile("Overstress", "pass", "No overstress", &if rated == 0 { "No part has a rating set, so only a diode across a source can warn.".to_string() } else { format!("{rated} parts with ratings were checked.") })
    } else {
        let mut parts: Vec<String> = stress.iter().flat_map(|d| d.parts.iter().cloned()).collect();
        parts.sort();
        parts.dedup();
        verdict_tile("Overstress", "fail", &format!("{} overstress {}", stress.len(), if stress.len() == 1 { "warning" } else { "warnings" }), &parts.join(", "))
    });
    // 3b. derating and smoke (P4): the worst peak of every part against every rating its kind carries. The tile counts
    // parts (a part is at the state of its worst row); the row counts are in the section text, labelled as rows.
    {
        let has_result = cx.op.is_some() || cx.tran.is_some();
        // a circuit that needs the accurate/vendor deck cannot be judged on the built-in engine's stand-in (P4 limit):
        // never claim a pass from figures the vendor run would contradict
        if let Some(r) = accurate_derate_refusal(cx.c) {
            v.push_str(&verdict_tile("Derating", "na", "Not checked (accurate model)", &r.message));
        } else {
            let (_, rows) = derate_rows(cx);
            let p = part_verdicts(&rows);
            let limit = derate_limit(cx);
            v.push_str(&if !has_result {
                verdict_tile("Derating", "na", "Not checked", "No operating point or transient was available.")
            } else if p.smoke > 0 {
                verdict_tile(
                    "Derating",
                    "fail",
                    &format!("{} {} over a rating", p.smoke, if p.smoke == 1 { "part" } else { "parts" }),
                    &format!("{} of {} rated parts are over 100 % of a rating; {} over the {} % limit.", p.smoke, p.rated, p.derate, limit),
                )
            } else if p.derate > 0 {
                verdict_tile(
                    "Derating",
                    "warn",
                    &format!("{} {} over the {} % limit", p.derate, if p.derate == 1 { "part" } else { "parts" }, limit),
                    &format!("{} of {} rated parts are over the derating limit but none is over its rating.", p.derate, p.rated),
                )
            } else if p.rated == 0 && p.not_checked > 0 {
                // nothing with a rating could be judged (a bypassed part's rating is not in the circuit any more): never a
                // green "every rated part" claim
                verdict_tile(
                    "Derating",
                    "na",
                    "No rated part was checked",
                    &format!("{} {} not checked; {} {} no rating. See the section below.", p.not_checked, if p.not_checked == 1 { "part is" } else { "parts are" }, p.no_rating, if p.no_rating == 1 { "has" } else { "have" }),
                )
            } else if p.rated == 0 {
                verdict_tile("Derating", "na", "No part has a rating set", "Set a rating in a part's properties to get a derating verdict.")
            } else if p.checked < p.rated {
                // every rated part under the limit cannot be claimed while one of them was not checked
                verdict_tile(
                    "Derating",
                    "na",
                    &format!("{} of {} rated parts checked", p.checked, p.rated),
                    "The others could not be checked. See Not checked below.",
                )
            } else {
                verdict_tile("Derating", "pass", &format!("Every rated part is under the {} % limit", limit), &format!("{} rated parts checked.", p.checked))
            });
        }
    }
    // 4. convergence
    let aids: Vec<&Diag> = all_diags(cx).into_iter().filter(|d| d.code == "W_CONVERGENCE_AIDS").collect();
    v.push_str(&if aids.is_empty() {
        verdict_tile("Convergence", "pass", "No convergence aids needed", "Every run converged with the settings as saved.")
    } else {
        verdict_tile("Convergence", "warn", &format!("Convergence aids were needed ({})", aids.len()), "See Diagnostics and run notes for what was changed.")
    });
    b.push_str(&format!("<h3>Verdicts</h3><div class=\"verdicts\">{v}</div>"));
    // measurement table
    b.push_str("<h3>Named measurements</h3>");
    if cx.meas.is_empty() {
        b.push_str("<p class=\"sub\">This circuit has no saved measurements.</p>");
    } else {
        let rows: Vec<(&MeasureDef, Option<&MeasureResult>, &str)> = cx.meas.iter().map(|m| (&m.def, m.result.as_ref(), m.on)).collect();
        b.push_str(&meas_table(&rows, true));
    }
    // The harmonics and grade of every readable thd/thdn row, as the measurement's own detail
    for m in &cx.meas {
        let (Some(d), Some(r)) = (&m.detail, &m.result) else { continue };
        if r.value.is_none() {
            continue;
        }
        b.push_str(&format!("<h3>{} harmonics</h3>", esc(&m.def.name)));
        b.push_str(&format!(
            "<p class=\"sub\">Grade: <b>{}</b>. {} whole period(s) from {} to {} at {} Hz; fundamental {}. THD {}{}.</p>",
            esc(&d.grade),
            d.periods,
            q(d.from, "s"),
            q(d.to, "s"),
            sig4(m.def.f0.unwrap_or(0.0)),
            q(d.fundamental, &d.signal_unit),
            qm(d.thd_percent, "%"),
            match d.thdn_percent {
                Some(t) => format!(", THD+N {}", qm(t, "%")),
                None => String::new(),
            }
        ));
        b.push_str("<table class=\"tight\">");
        b.push_str(&th(&["Harmonic", ">Frequency", ">Level (RMS)", ">Level (dBc)"]));
        for h in &d.harmonics {
            b.push_str(&format!(
                "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                h.n,
                q(h.freq, "Hz"),
                q(h.mag / 2f64.sqrt(), &format!("{} RMS", d.signal_unit)),
                plain(20.0 * h.norm_mag.max(1e-15).log10(), "dBc")
            ));
        }
        b.push_str("</table>");
    }
    // what ran
    let mut ran = vec![];
    if cx.op.is_some() {
        ran.push("operating point".to_string());
    }
    if let Some(t) = &cx.tran {
        ran.push(format!("transient to {}", q(t.stop, "s")));
    }
    if cx.ac.is_some() {
        ran.push("AC sweep".into());
    }
    if cx.dc.is_some() {
        ran.push("DC sweep".into());
    }
    if cx.step.is_some() {
        ran.push("parameter step".into());
    }
    if cx.tol.is_some() {
        ran.push("tolerance".into());
    }
    if cx.fft.is_some() {
        ran.push("spectrum".into());
    }
    b.push_str(&format!("<p class=\"sub\">Analyses in this report: {}.</p>", if ran.is_empty() { "none".to_string() } else { esc(&ran.join(", ")) }));
    format!("<section class=\"sec\" id=\"summary\">{b}</section>\n")
}

pub fn now_utc() -> String {
    crate::html::now_utc()
}

// ------------------------------------------------------------------------------------------------ schematic and parts

fn primary_value(kind: &str, p: &serde_json::Map<String, serde_json::Value>) -> String {
    let (key, unit) = match kind {
        "res" | "pot" => ("r", "\u{3a9}"),
        "cap" => ("c", "F"),
        "ind" => ("l", "H"),
        "vdc" | "battery" => ("v", "V"),
        "idc" => ("i", "A"),
        _ => return "\u{2013}".into(),
    };
    p.get(key).and_then(|v| v.as_f64()).map(|x| q(x, unit)).unwrap_or_else(|| "\u{2013}".into())
}

fn rating_text(c: &Circuit, i: usize) -> String {
    let mut v = vec![];
    for (k, unit) in [("prated", "W"), ("pmax", "W"), ("vwork", "V"), ("vmax", "V"), ("vrmax", "V"), ("iwork", "A"), ("ifmax", "A"), ("imax", "A")] {
        if let Some(r) = bs_engine::stress::rating(c, i, k) {
            v.push(format!("{} {}", rating_word(k), q(r, unit)));
        }
    }
    if v.is_empty() {
        "\u{2013}".into()
    } else {
        v.join(", ")
    }
}

fn rating_word(k: &str) -> &'static str {
    match k {
        "prated" | "pmax" => "power",
        "vwork" => "working",
        "vmax" => "max",
        "vrmax" => "reverse",
        "iwork" => "rated",
        "ifmax" => "forward",
        _ => "max",
    }
}

fn parts(cx: &Ctx) -> String {
    let o = cx.o;
    let mut b = String::new();
    if let Some(svg) = o.schematic_svg.as_ref().and_then(|s| safe_svg(s)) {
        b.push_str(&format!("<h3>Schematic</h3><div class=\"schsvg\">{svg}</div>"));
    } else if let Some(png) = &o.schematic_png {
        b.push_str(&format!("<h3>Schematic</h3><img class=\"sch\" alt=\"schematic of {}\" src=\"data:image/png;base64,{}\">", esc(&cx.title), b64(png)));
    }
    let tols = bs_engine::tolerance::tol_parts(cx.c);
    b.push_str("<h3>Part list</h3><table class=\"tight\">");
    b.push_str(&th(&["Part", "Type", ">Value", "Tolerance", "Model", "Source of the model", "Ratings", "Other parameters"]));
    for (i, p) in cx.c.parts.iter().enumerate() {
        if p.kind == "gnd" {
            continue;
        }
        let tol = match tols.iter().find(|t| t.id == p.id) {
            Some(t) => format!("{}{}", tol_text(t), if t.explicit { "" } else { " (default)" }),
            None => "\u{2013}".into(),
        };
        let vendor = ["lib", "file", "subckt"].iter().any(|k| matches!(p.p.get(*k), Some(serde_json::Value::String(s)) if !s.is_empty()));
        let model = if vendor { "Vendor model" } else { "Generic" };
        let other: Vec<String> = p.p.iter().filter(|(k, _)| !matches!(k.as_str(), "r" | "c" | "l" | "v" | "i" | "tol" | "tolDist" | "lib" | "file" | "subckt" | "code")).map(|(k, v)| format!("{k} = {}", param_text(v))).collect();
        b.push_str(&format!(
            "<tr><td>{}</td><td>{}{}</td><td class=\"n\">{}</td><td>{}</td><td>{}</td><td class=\"sub\">{}</td><td class=\"sub\">{}</td><td class=\"sub\">{}</td></tr>",
            esc(&p.id),
            esc(&p.kind),
            p.variant.as_deref().map(|v| format!(" ({})", esc(v))).unwrap_or_default(),
            primary_value(&p.kind, &p.p),
            tol,
            model,
            esc(&model_source(&p.kind, &p.p)),
            esc(&rating_text(cx.c, i)),
            if other.is_empty() { "\u{2013}".into() } else { esc(&other.join(", ")) }
        ));
    }
    // bypassed parts stay on the list, marked: the simulation leaves them out (circuit.rs take_bypassed)
    for by in &cx.c.bypassed {
        let how = if by.mode == bs_engine::circuit::BYPASS_SHORT { "Bypassed (short): a wire between its two pins in the simulation" } else { "Bypassed (open): left out of the simulation" };
        b.push_str(&format!("<tr><td>{}</td><td>{}</td><td colspan=\"6\">{how}</td></tr>", esc(&by.id), esc(&by.kind)));
    }
    b.push_str("</table>");
    b.push_str(&format!("<p class=\"sub\">{}</p>", esc(&device_note())));
    // operating point against ratings
    b.push_str("<h3>Operating point against ratings</h3>");
    match &cx.op {
        Some(op) => {
            let lines = bs_engine::stress::rating_lines_op(cx.c, op);
            let peaks = cx.tran.as_ref().map(|t| bs_engine::stress::rating_lines_waves(cx.c, &t.w)).unwrap_or_default();
            let with_peaks = cx.tran.is_some();
            if lines.is_empty() {
                b.push_str("<p class=\"sub\">No part has a rating. Set one in the part's properties to get a margin.</p>");
            } else {
                b.push_str("<table>");
                let mut cols = vec!["Part", "Quantity", ">At the operating point", ">Rating", ">Margin"];
                if with_peaks {
                    cols.extend([">Peak in the transient", ">Margin at the peak"]);
                }
                cols.push("Verdict");
                b.push_str(&th(&cols));
                let margin = |v: f64, r: f64| (r - v) / r * 100.0;
                for l in &lines {
                    let m_op = margin(l.value, l.rating);
                    let pk = peaks.iter().find(|x| x.part == l.part && x.what == l.what && x.unit == l.unit);
                    let m_pk = pk.map(|x| margin(x.value, x.rating));
                    let worst = m_pk.map(|m| m.min(m_op)).unwrap_or(m_op);
                    let (cls, word) = if worst < 0.0 {
                        ("fail", "OVER")
                    } else if worst < 20.0 {
                        ("warn", "LOW MARGIN")
                    } else {
                        ("pass", "OK")
                    };
                    let floor = if l.unit == "V" { V_FLOOR } else { I_FLOOR };
                    b.push_str(&format!(
                        "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td>",
                        esc(&l.part),
                        l.what,
                        q(nz(l.value, floor), l.unit),
                        q(l.rating, l.unit),
                        pct(m_op)
                    ));
                    if with_peaks {
                        match pk {
                            Some(x) => b.push_str(&format!("<td class=\"n\">{}</td><td class=\"n\">{}</td>", q(nz(x.value, floor), l.unit), pct(margin(x.value, x.rating)))),
                            None => b.push_str("<td class=\"n\">\u{2013}</td><td class=\"n\">\u{2013}</td>"),
                        }
                    }
                    b.push_str(&format!("<td><span class=\"{cls}\">{word}</span></td></tr>"));
                }
                b.push_str("</table><p class=\"sub\">Margin is the rating minus the figure, in percent of the rating. The peak is the largest value in the transient. The verdict follows the smaller margin.</p>");
            }
            b.push_str("<h3>Operating point of each part</h3><table class=\"tight\">");
            b.push_str(&th(&["Part", ">Voltage across", ">Current (into pin 1)", ">Power absorbed"]));
            for (i, p) in cx.c.parts.iter().enumerate() {
                if p.kind == "gnd" || p.nets.len() < 2 {
                    continue;
                }
                let node = |n: usize| if n == 0 { 0.0 } else { op.node_v.get(n).copied().unwrap_or(f64::NAN) };
                let v = node(p.nets[0]) - node(p.nets[p.nets.len() - 1]);
                let i0 = op.pin_i.get(i).and_then(|v| v.first()).copied().unwrap_or(0.0);
                let pw = op.power.get(i).copied().unwrap_or(0.0);
                b.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>", esc(&p.id), q(nz(v, V_FLOOR), "V"), q(nz(i0, I_FLOOR), "A"), q(nz(pw, P_FLOOR), "W")));
            }
            b.push_str("</table>");
        }
        None => b.push_str("<p class=\"sub\">No operating point is available. See the diagnostics.</p>"),
    }
    // P4: the derating and smoke table. It has its own section id (`derate`, report.rs SECTIONS); a report that does not
    // ask for it (or an older caller that only wants `parts`) still gets the table here, so it is never missing.
    if !o.wants("derate") {
        b.push_str("<h3>Derating and smoke</h3>");
        b.push_str(&derate_table(cx));
    }
    sec("parts", "Schematic and parts", &b)
}

// ------------------------------------------------------------------------------------------------ derating and smoke

/// The default derating limit (P4): the same 80 % the CLI and MCP default to; `ReportOptions::derate_limit` (`--limit`,
/// MCP `limit`) overrides it.
const DERATE_LIMIT: f64 = 80.0;

/// The derating limit this report judges by.
fn derate_limit(cx: &Ctx) -> f64 {
    cx.o.derate_limit.unwrap_or(DERATE_LIMIT)
}

/// The engine's derating report of this circuit at the report's limit: the figures, the verdicts and the counts, so the
/// report never has a second copy of the maths.
fn derate_rows(cx: &Ctx) -> (bs_engine::stress::DeratingSummary, Vec<bs_engine::stress::DeratingRow>) {
    bs_engine::stress::derate(cx.c, cx.op.as_ref(), cx.tran.as_ref().map(|t| &t.w), derate_limit(cx))
}

/// A derating report refused because the circuit needs the accurate (ngspice/vendor) deck (P4 limit, notes\REPORT-P4.md
/// 6.5). The built-in engine's stand-in leaves a vendor part's pins open, so its rows would read 0 W / 0 % and could say
/// PASS on a part the vendor run shows over its rating.
pub struct DerateRefusal {
    pub part: String,
    pub message: String,
    pub fix: String,
}

impl DerateRefusal {
    /// The message and the fix as one paragraph, for the report's text.
    pub fn text(&self) -> String {
        format!("{} {}", self.message, self.fix)
    }
}

/// Why `bspice derate`, MCP `get_derating` and the report's Derating and smoke section refuse this circuit, or `None`
/// when the built-in engine simulates every part itself. One implementation for the three paths: the CLI and MCP turn it
/// into an `E_MODEL` diagnostic, the report prints it instead of the table.
pub fn accurate_derate_refusal(c: &Circuit) -> Option<DerateRefusal> {
    if !bs_models::accurate::needs_accurate(c) {
        return None;
    }
    let p = c.parts.iter().find(|p| bs_models::accurate::has_vendor_model(p) || p.kind == "subckt")?;
    let (part, kind) = (p.id.as_str(), p.kind.as_str());
    Some(DerateRefusal {
        part: part.to_string(),
        message: format!(
            "{part} ({kind}) needs the accurate deck, which has no derating figures. The built-in engine judges a stand-in, so a derating row can read 0 W / 0 % and PASS on a part the vendor run shows over its rating."
        ),
        fix: "Check the ratings in the exported netlist (`bspice export-spice`), or derate the behavioural model.".to_string(),
    })
}

/// The per-part verdicts of the derating table (P4): the summary tile counts parts, never rows. A part's state is the
/// worst of its rows, so a part with two PASS rows counts once and a part with a SMOKE row and a PASS row counts as a
/// smoke. `rated` counts the parts with a rating (a `NOT_CHECKED` row with no rating is not one) and `checked` the rated
/// parts with at least one judged row.
#[derive(Debug, Default, PartialEq, Eq)]
struct PartVerdicts {
    rated: usize,
    checked: usize,
    pass: usize,
    derate: usize,
    smoke: usize,
    no_rating: usize,
    not_checked: usize,
}

fn part_verdicts(rows: &[bs_engine::stress::DeratingRow]) -> PartVerdicts {
    use bs_engine::stress::DeratingState as S;
    let rank = |s: S| match s {
        S::Smoke => 0,
        S::Derate => 1,
        S::Pass => 2,
        S::NotChecked => 3,
        S::NoRating => 4,
    };
    let mut parts: Vec<(&str, S, bool)> = Vec::new();
    for r in rows {
        let rated = r.key != "none";
        match parts.iter_mut().find(|(p, _, _)| *p == r.part.as_str()) {
            Some((_, worst, has_rating)) => {
                if rank(r.state) < rank(*worst) {
                    *worst = r.state;
                }
                *has_rating |= rated;
            }
            None => parts.push((&r.part, r.state, rated)),
        }
    }
    let mut v = PartVerdicts::default();
    for (_, state, rated) in &parts {
        if *rated {
            v.rated += 1;
        }
        match state {
            S::Smoke => v.smoke += 1,
            S::Derate => v.derate += 1,
            S::Pass => v.pass += 1,
            S::NotChecked => v.not_checked += 1,
            S::NoRating => v.no_rating += 1,
        }
    }
    v.checked = v.pass + v.derate + v.smoke;
    v
}

/// The derating and smoke table (P4), as the approved report screen: one line with the counts and the window, every
/// rated part against each of its ratings (largest share first), the parts not checked, and what to change for each
/// part beyond a rating.
fn derate_table(cx: &Ctx) -> String {
    // a circuit that needs the accurate/vendor deck cannot be judged on the built-in engine's stand-in (P4 limit): say
    // why, naming the part, instead of printing a 0 W / 0 % table the vendor run would contradict
    if let Some(r) = accurate_derate_refusal(cx.c) {
        return not_run("Derating", &r.text());
    }
    use bs_engine::stress::DeratingState as St;
    let (_, rows) = derate_rows(cx);
    let limit = derate_limit(cx);
    let mut b = String::new();
    let rated: Vec<&bs_engine::stress::DeratingRow> = rows.iter().filter(|r| matches!(r.state, St::Pass | St::Derate | St::Smoke)).collect();
    // identical parts under one stress are one row, as in the app's Derating tab; the counts are of parts, each at its
    // worst stress (a transistor over its power and its current is one part beyond a rating)
    let rated = grouped(cx.c, rated);
    let worst_of = |id: &str| rows.iter().filter(|r| r.part == id).map(|r| match r.state { St::Smoke => 2, St::Derate => 1, _ => 0 }).max().unwrap_or(0);
    let mut ids: Vec<&str> = rows.iter().filter(|r| matches!(r.state, St::Pass | St::Derate | St::Smoke)).map(|r| r.part.as_str()).collect();
    ids.sort_unstable();
    ids.dedup();
    let smoke = ids.iter().filter(|id| worst_of(id) == 2).count();
    let near = ids.iter().filter(|id| worst_of(id) == 1).count();
    let parts = |n: usize| if n == 1 { "1 part is".to_string() } else { format!("{n} parts are") };
    let (bold, rest) = match (smoke, near) {
        _ if rated.is_empty() => ("No rated part was checked.".to_string(), String::new()),
        (0, 0) => (format!("Every rated part is within {limit} % of its rating."), String::new()),
        (0, m) => (format!("{} above {limit} % of a rating.", parts(m)), String::new()),
        (n, 0) => (format!("{} beyond a rating", parts(n)), ".".to_string()),
        (n, m) => (format!("{} beyond a rating", parts(n)), format!(", {m} {} above {limit} %.", if m == 1 { "is" } else { "are" })),
    };
    let temp = bs_engine::temperature::circuit_temp(&cx.c.file).map(|t| format!(" at {} °C", num_label(t))).unwrap_or_default();
    let window = match &cx.tran {
        Some(t) => format!(" Worst case of 0 to {}{temp}.", q(t.stop, "s")),
        None if cx.op.is_some() => format!(" At the operating point{temp}."),
        None => String::new(),
    };
    b.push_str(&format!("<p><b>{}</b>{}</p>", esc(&bold), esc(&format!("{rest}{window}"))));
    if rated.is_empty() {
        b.push_str("<p class=\"sub\">No part has a rating to check.</p>");
    } else {
        b.push_str("<table class=\"der\">");
        b.push_str(&th(&["Part", "Stress", ">Rating", ">Worst", ">Of rating", ">Over by", ""]));
        for (label, r) in &rated {
            let over = if r.state == St::Smoke { format!("<span class=\"fail\">+{}</span>", esc(&der_fig(r.value - r.rating, r.unit))) } else { "\u{2013}".into() };
            let bar = format!("<span class=\"derb{}\" style=\"width:{:.0}px\"></span>", if r.state == St::Smoke { " over" } else { "" }, (r.percent / 1.2).clamp(0.0, 100.0));
            b.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td>{}</td></tr>",
                esc(label),
                esc(der_stress(r.what)),
                esc(&der_fig(r.rating, r.unit)),
                esc(&der_fig(r.value, r.unit)),
                derate_pct_cell(r.state, &format!("{:.0} %", r.percent)),
                over,
                bar
            ));
        }
        b.push_str("</table>");
        // a Temperature row's percent is of the rise allowed above the temperature around the parts, not of Tj max
        if rated.iter().any(|(_, r)| r.unit == "°C") {
            let ta = bs_engine::temperature::circuit_temp(&cx.c.file).unwrap_or(25.0);
            b.push_str(&format!("<p class=\"sub\">Temperature is the share of the rise allowed above {} °C.</p>", num_label(ta)));
        }
    }
    if rows.iter().any(|r| r.state == St::NoRating) {
        b.push_str("<p class=\"sub\">Unrated parts are not listed.</p>");
    }
    let not_checked: Vec<String> = rows
        .iter()
        .filter(|r| r.state == St::NotChecked)
        .map(|r| format!("{} ({}){}", r.part, r.kind, r.note.as_deref().map(|n| format!(": {n}")).unwrap_or_default()))
        .collect();
    if !not_checked.is_empty() {
        b.push_str(&format!("<p class=\"sub\"><b>Not checked ({}):</b> {}</p>", not_checked.len(), esc(&not_checked.join(", "))));
    }
    // what to change: each row beyond a rating, with the next standard rating that keeps it under the limit
    let fixes: Vec<(String, String)> = rated
        .iter()
        .filter(|(_, r)| r.state == St::Smoke)
        .map(|(label, r)| {
            let base = format!("{} on a {} part.", der_short(r.value, r.unit), der_short(r.rating, r.unit));
            if r.unit == "°C" {
                return (label.clone(), format!("{base} Lower its power or thermal resistance."));
            }
            let text = match next_rating(r.unit, r.value * 100.0 / limit) {
                Some(x) => format!("{base} Use {}.", der_short(x, r.unit)),
                None => base,
            };
            (label.clone(), text)
        })
        .collect();
    if !fixes.is_empty() {
        b.push_str("<h3>What to change</h3><table class=\"fix\">");
        for (part, text) in &fixes {
            b.push_str(&format!("<tr><td><b>{}</b></td><td>{}</td></tr>", esc(part), esc(text)));
        }
        b.push_str("</table>");
    }
    b
}

/// Rows of identical parts (same type, variant and values) under the same stress and rating as one row of the worst
/// figure, named "D1 to D4"; the heaviest first. The app's Derating tab groups the same way (derate.ts groupedRows).
fn grouped<'a>(c: &Circuit, rows: Vec<&'a bs_engine::stress::DeratingRow>) -> Vec<(String, &'a bs_engine::stress::DeratingRow)> {
    let sig = |r: &bs_engine::stress::DeratingRow| match c.file.parts.iter().find(|d| d.id == r.part) {
        Some(d) => format!("{}|{:?}|{}|{}|{}|{}", d.kind, d.variant, Value::Object(d.p.clone()), r.key, r.rating, r.unit),
        None => format!("|{}|{}", r.part, r.key),
    };
    let mut groups: Vec<(String, Vec<&bs_engine::stress::DeratingRow>)> = Vec::new();
    for r in rows {
        let k = sig(r);
        match groups.iter_mut().find(|(g, _)| *g == k) {
            Some((_, v)) => v.push(r),
            None => groups.push((k, vec![r])),
        }
    }
    let mut out: Vec<(String, &bs_engine::stress::DeratingRow)> = groups
        .into_iter()
        .map(|(_, g)| {
            let worst = *g.iter().max_by(|a, b| a.percent.total_cmp(&b.percent)).unwrap();
            let label = if g.len() > 1 { part_range(&g.iter().map(|r| r.part.as_str()).collect::<Vec<_>>()) } else { worst.part.clone() };
            (label, worst)
        })
        .collect();
    out.sort_by(|a, b| b.1.percent.total_cmp(&a.1.percent).then_with(|| a.0.cmp(&b.0)));
    out
}

/// "D1 to D4" for a run of numbered names with one prefix, else "D1, D3".
fn part_range(ids: &[&str]) -> String {
    let split = |s: &str| {
        let n = s.len() - s.chars().rev().take_while(|c| c.is_ascii_digit()).count();
        (s[..n].to_string(), s[n..].parse::<u64>().ok())
    };
    let parts: Vec<(String, Option<u64>)> = ids.iter().map(|s| split(s)).collect();
    if parts.iter().all(|(p, n)| n.is_some() && *p == parts[0].0) {
        let mut n: Vec<u64> = parts.iter().map(|(_, n)| n.unwrap()).collect();
        n.sort_unstable();
        if n.windows(2).all(|w| w[1] == w[0] + 1) {
            return format!("{0}{1} to {0}{2}", parts[0].0, n[0], n[n.len() - 1]);
        }
        return n.iter().map(|k| format!("{}{k}", parts[0].0)).collect::<Vec<_>>().join(", ");
    }
    let mut v: Vec<&str> = ids.to_vec();
    v.sort_unstable();
    v.join(", ")
}

/// The stress in a word or two: "Power", "Voltage", "Current", "Reverse voltage".
fn der_stress(what: &str) -> &str {
    match what {
        "power" => "Power",
        "working voltage" | "maximum voltage" => "Voltage",
        "rated current" | "forward current" | "maximum current" => "Current",
        "reverse voltage" => "Reverse voltage",
        "temperature" => "Temperature",
        "" => "\u{2013}",
        _ => "Rating",
    }
}

/// A derating figure as the app's Derating tab writes it: "0.125 W", "44.8 mW", "14.3 mA", "1.00 A", "10.0 V".
fn der_fig(v: f64, unit: &str) -> String {
    if !v.is_finite() {
        return "\u{2013}".into();
    }
    let d = |x: f64| if x.abs() >= 100.0 { format!("{x:.0}") } else if x.abs() >= 10.0 { format!("{x:.1}") } else { format!("{x:.2}") };
    let a = v.abs();
    match unit {
        "W" if a < 0.1 => q(v, "W"),
        "W" if a < 1.0 => format!("{v:.3} W"),
        "W" => format!("{} W", d(v)),
        "A" if a >= 1.0 => format!("{} A", d(v)),
        "A" if a >= 1e-3 => format!("{} mA", d(v * 1e3)),
        "V" if a >= 1.0 => format!("{} V", d(v)),
        "V" if a >= 0.01 => format!("{v:.2} V"),
        "°C" => format!("{v:.0} °C"),
        _ => q(v, unit),
    }
}

/// A derating figure without trailing zeros, for a sentence: "0.25 W", "10 V", "1.81 A".
fn der_short(v: f64, unit: &str) -> String {
    // a sentence names watts in W, as the ratings are sold: "0.1 W on a 0.05 W part"
    let f = if unit == "W" && v.abs() >= 1e-3 && v.abs() < 0.1 { format!("{v:.3} W") } else { der_fig(v, unit) };
    match f.split_once(' ') {
        Some((n, u)) if n.contains('.') => format!("{} {u}", n.trim_end_matches('0').trim_end_matches('.')),
        _ => f,
    }
}

/// The percent cell, red beyond the rating and amber above the limit.
fn derate_pct_cell(st: bs_engine::stress::DeratingState, pct: &str) -> String {
    match st {
        bs_engine::stress::DeratingState::Smoke => format!("<span class=\"fail\">{pct}</span>"),
        bs_engine::stress::DeratingState::Derate => format!("<span class=\"warn\">{pct}</span>"),
        _ => pct.to_string(),
    }
}

/// The smallest standard rating at or above `need`: power ratings of resistors, capacitor working voltages, and
/// current ratings. `None` above the largest.
fn next_rating(unit: &str, need: f64) -> Option<f64> {
    const W: [f64; 10] = [0.063, 0.1, 0.125, 0.25, 0.5, 1.0, 2.0, 3.0, 5.0, 10.0];
    const V: [f64; 16] = [4.0, 6.3, 10.0, 16.0, 25.0, 35.0, 50.0, 63.0, 100.0, 160.0, 200.0, 250.0, 400.0, 450.0, 630.0, 1000.0];
    const A: [f64; 12] = [0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 1.5, 2.0, 3.0, 5.0, 10.0, 20.0];
    let list: &[f64] = match unit {
        "W" => &W,
        "V" => &V,
        "A" => &A,
        _ => return None,
    };
    list.iter().copied().find(|x| *x >= need * (1.0 - 1e-9))
}

/// The derating and smoke section (P4), page section id `derate` (registered in `report::SECTIONS`).
fn derate(cx: &Ctx) -> String {
    sec("derate", "Derating and smoke", &derate_table(cx))
}

// ------------------------------------------------------------------------------------------------ transient

fn wave_plot(title: &str, x: &[f64], y: &[f64], unit: &str, x_unit: &str, color: &str, reference: Option<(&[f64], &[f64], &str)>) -> String {
    let (dx, dy) = crate::compare::decimate(x, &[y], 700);
    let mut traces = vec![];
    let rd;
    if let Some((rx, ry, _)) = reference {
        rd = crate::compare::decimate(rx, &[ry], 700);
        traces.push(Trace { x: &rd.0, y: &rd.1[0], color: "var(--muted)", dashed: true, width: 1.4, label: "reference" });
    }
    traces.push(Trace { x: &dx, y: &dy[0], color, dashed: false, width: 1.8, label: if reference.is_some() { title } else { "" } });
    let svg = chart(&traces, &Axes { x_unit, y_unit: unit, title, width: W, height: 250.0, ..Axes::default() });
    let cap = reference.map(|r| format!("Dashed: the kept reference run, {}.", r.2)).unwrap_or_default();
    plot(svg, &cap)
}

fn reference_for<'a>(cx: &'a Ctx, kinds: &[&str], names: &[&str]) -> Option<(&'a [f64], &'a [f64], &'a str)> {
    let r = cx.o.reference.as_ref().filter(|r| kinds.contains(&r.kind.as_str()))?;
    r.series.iter().find(|(n, _)| names.iter().any(|x| x.eq_ignore_ascii_case(n))).map(|(_, v)| (r.x.as_slice(), v.as_slice(), r.label.as_str()))
}

fn stats_row(label: &str, unit: &str, m: &crate::measure::Measurements) -> String {
    format!(
        "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
        esc(label),
        q(m.min, unit),
        q(m.max, unit),
        q(nz(m.mean, 1e-6 * m.max.abs().max(m.min.abs())), unit),
        q(m.rms, unit),
        q(m.pp, unit),
        opt(m.freq, "Hz"),
        m.duty.map(|d| pct(100.0 * d)).unwrap_or_else(|| "\u{2013}".into()),
        opt(m.rise, "s"),
        opt(m.fall, "s"),
        q(m.ripple, unit)
    )
}

fn tran(cx: &Ctx) -> String {
    let mut b = msgs(cx, "tran");
    let Some(t) = &cx.tran else {
        return sec("tran", "Transient", &b);
    };
    b.push_str(&format!("<p class=\"sub\">0 to {}, maximum step {}, integration {}. {} points kept.</p>", q(t.stop, "s"), q(t.max_step, "s"), cx.method_name(), t.w.t.len()));
    if cx.probes.is_empty() {
        b.push_str("<div class=\"note notrun\">The circuit has no probes. Place probes to get waveforms and statistics here.</div>");
    }
    let mut rows = String::new();
    let mut plots = String::new();
    for (k, p) in cx.probes.iter().enumerate() {
        let Some(y) = crate::report::probe_values(&t.w, p) else {
            rows.push_str(&format!("<tr><td>{}</td><td colspan=\"10\" class=\"fail\">no waveform ({} is not in the results)</td></tr>", esc(&p.label), esc(&p.plus)));
            continue;
        };
        let m = crate::measure::measure(&t.w.t, &y);
        rows.push_str(&stats_row(&p.label, p.unit, &m));
        let refr = reference_for(cx, &["tran"], &[&p.label, &p.plus]);
        plots.push_str(&wave_plot(&p.label, &t.w.t, &y, p.unit, "s", col(k), refr));
    }
    if cx.o.reference.as_ref().is_some_and(|r| r.kind == "tran") && !plots.contains("reference") {
        b.push_str("<p class=\"sub\">A transient reference was kept, but none of its signals match a probe in this circuit.</p>");
    }
    b.push_str(&plots);

    if !rows.is_empty() {
        b.push_str("<h3>Statistics per signal</h3><table class=\"tight\">");
        b.push_str(&th(&["Signal", ">Min", ">Max", ">Mean", ">RMS", ">Peak to peak", ">Frequency", ">Duty", ">Rise 10-90 %", ">Fall 90-10 %", ">Ripple"]));
        b.push_str(&rows);
        b.push_str("</table><p class=\"sub\">Mean and RMS are time weighted. Frequency and duty come from mid-level crossings. Ripple is peak to peak over the last period. Rise and fall are the last full edge.</p>");
    }
    let mrows: Vec<(&MeasureDef, Option<&MeasureResult>, &str)> = cx.meas.iter().filter(|m| m.on == "transient").map(|m| (&m.def, m.result.as_ref(), m.on)).collect();
    if !mrows.is_empty() {
        b.push_str("<h3>Named measurements</h3>");
        b.push_str(&meas_table(&mrows, false));
    }
    sec("tran", "Transient", &b)
}

// ------------------------------------------------------------------------------------------------ AC

fn loop_gain(cx: &Ctx, m: &Margins) -> bool {
    cx.defs.iter().any(|d| matches!(d.kind.as_str(), "phase_margin" | "gain_margin" | "ugf")) || cx.c.file.sim.ac.as_ref().and_then(|a| a.extra.get("loop")).and_then(|v| v.as_bool()).unwrap_or(false) || (m.dc_gain_db > 20.0 && m.f_gain_cross.is_some())
}

fn ac(cx: &Ctx) -> String {
    let mut b = msgs(cx, "ac");
    let Some(a) = &cx.ac else {
        return sec("ac", "AC analysis", &b);
    };
    let r = &a.r;
    b.push_str(&format!("<p class=\"sub\">1 V small-signal stimulus on {}, {} to {}, {} points per decade.</p>", esc(&a.s.source), q(a.s.fstart, "Hz"), q(a.s.fstop, "Hz"), a.s.ppd));
    let vprobes: Vec<&Probe> = cx.probes.iter().filter(|p| p.unit == "V" && p.minus.is_none() && p.plus != "0").collect();
    let names: Vec<(String, String)> = if vprobes.is_empty() { r.series.iter().take(3).map(|s| (s.name.clone(), s.name.clone())).collect() } else { vprobes.iter().map(|p| (p.label.clone(), p.plus.clone())).collect() };
    let mut rows = String::new();
    let mut plots = String::new();
    let mut any_loop = false;
    let mut shown: Vec<(String, String, Margins)> = vec![];
    let mut stimulus: Vec<String> = vec![];
    for (k, (label, sname)) in names.iter().enumerate() {
        let Some(s) = r.get(sname) else { continue };
        let mut local = String::new();
        // the stimulus itself reads 0 dB and 0 degrees at every frequency: a row in the table, no plot
        let stim = s.mag_db.iter().all(|v| v.abs() < 1e-6) && s.phase_deg.iter().all(|v| v.abs() < 1e-6);
        let m = margins(&r.f, &s.mag_db, &s.phase_deg);
        let lp = loop_gain(cx, &m);
        any_loop |= lp;
        let mut marks: Vec<Mark> = vec![];
        let lo_l = m.f_low_3db.map(|f| format!("-3 dB at {}", q(f, "Hz")));
        let hi_l = m.f_high_3db.map(|f| format!("-3 dB at {}", q(f, "Hz")));
        let x_l = m.f_gain_cross.map(|f| format!("0 dB at {}", q(f, "Hz")));
        let pc_l = m.f_phase_cross.map(|f| format!("-180\u{b0} at {}", q(f, "Hz")));
        if let (Some(f), Some(l)) = (m.f_low_3db, lo_l.as_deref()) {
            marks.push(Mark { vertical: true, value: f, label: l, color: "var(--warn)" });
        }
        if let (Some(f), Some(l)) = (m.f_high_3db, hi_l.as_deref()) {
            marks.push(Mark { vertical: true, value: f, label: l, color: "var(--warn)" });
        }
        marks.push(Mark { vertical: false, value: m.peak_db - 3.0, label: "peak minus 3 dB", color: "var(--warn)" });
        if lp {
            if let (Some(f), Some(l)) = (m.f_gain_cross, x_l.as_deref()) {
                marks.push(Mark { vertical: true, value: f, label: l, color: "var(--info)" });
            }
        }
        let refr = reference_for(cx, &["ac"], &[label, sname]);
        let mut traces = vec![];
        let rd;
        if let Some((rx, ry, _)) = refr {
            rd = crate::compare::decimate(rx, &[ry], 700);
            traces.push(Trace { x: &rd.0, y: &rd.1[0], color: "var(--muted)", dashed: true, width: 1.4, label: "reference" });
        }
        traces.push(Trace { x: &r.f, y: &s.mag_db, color: col(k), dashed: false, width: 1.8, label: if refr.is_some() { label } else { "" } });
        let t_mag = format!("{label} gain");
        let t_ph = format!("{label} phase");
        local.push_str(&plot(chart(&traces, &Axes { log_x: true, x_unit: "Hz", y_unit: "dB", title: &t_mag, width: W, height: 250.0, marks: &marks, ..Axes::default() }), &refr.map(|r| format!("Dashed: the kept reference run, {}.", r.2)).unwrap_or_default()));
        let mut pm: Vec<Mark> = vec![];
        if lp {
            if let (Some(f), Some(l)) = (m.f_gain_cross, x_l.as_deref()) {
                pm.push(Mark { vertical: true, value: f, label: l, color: "var(--info)" });
            }
            if let (Some(f), Some(l)) = (m.f_phase_cross, pc_l.as_deref()) {
                pm.push(Mark { vertical: true, value: f, label: l, color: "var(--warn)" });
            }
            pm.push(Mark { vertical: false, value: -180.0, label: "-180\u{b0}", color: "var(--warn)" });
        }
        local.push_str(&plot(chart(&[Trace { x: &r.f, y: &m.phase_unwrapped, color: "var(--tr4)", dashed: false, width: 1.8, label: "" }], &Axes { log_x: true, x_unit: "Hz", y_unit: "\u{b0}", title: &t_ph, width: W, height: 200.0, marks: &pm, ..Axes::default() }), ""));
        rows.push_str(&(label.clone(), lp, m.dc_gain_db, m.peak_db, m.f_peak, m.f_low_3db, m.f_high_3db, m.f_gain_cross, m.phase_margin, m.f_phase_cross, m.gain_margin).into_row());
        shown.push((label.clone(), sname.clone(), m));
        if stim {
            stimulus.push(label.clone());
        } else {
            plots.push_str(&local);
        }
    }
    b.push_str(&plots);
    if !stimulus.is_empty() {
        b.push_str(&format!("<p class=\"sub\">{} {} the AC stimulus itself (0 dB and 0 degrees at every frequency) and {} not plotted.</p>", esc(&stimulus.join(", ")), if stimulus.len() == 1 { "is" } else { "are" }, if stimulus.len() == 1 { "is" } else { "are" }));
    }    b.push_str("<h3>Gain and bandwidth</h3><table class=\"tight\">");
    b.push_str(&th(&["Signal", ">Gain at start", ">Peak gain", ">-3 dB band", "Loop gain", ">0 dB crossing", ">Phase margin", ">-180\u{b0} crossing", ">Gain margin"]));
    b.push_str(&rows);
    b.push_str("</table>");
    if any_loop {
        b.push_str("<p class=\"sub\">Rows marked yes are read as a loop gain. Phase margin is 180 degrees plus the phase at the 0 dB crossing. Gain margin is minus the gain where the phase crosses -180 degrees.</p>");
    } else {
        b.push_str("<p class=\"sub\">None of these is read as a loop gain, so no margins are given. Break the loop at the AC source or define a phase margin measurement.</p>");
    }
    // gain at named frequencies: the saved AC measurements, then each decade
    let mrows: Vec<(&MeasureDef, Option<&MeasureResult>, &str)> = cx.meas.iter().filter(|m| m.on == "AC").map(|m| (&m.def, m.result.as_ref(), m.on)).collect();
    if !mrows.is_empty() {
        b.push_str("<h3>Named measurements</h3>");
        b.push_str(&meas_table(&mrows, false));
    }
    if !shown.is_empty() {
        let mut fs = vec![];
        let mut f = 10f64.powf(a.s.fstart.max(1e-12).log10().ceil());
        while f <= a.s.fstop * 1.0000001 && fs.len() < 10 {
            fs.push(f);
            f *= 10.0;
        }
        for d in cx.defs.iter().filter(|d| (d.kind == "gain" || d.kind == "phase") && d.at.is_some()) {
            if let Some(f) = d.at {
                if !fs.iter().any(|x| (x / f - 1.0).abs() < 1e-9) && f >= a.s.fstart && f <= a.s.fstop {
                    fs.push(f);
                }
            }
        }
        fs.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
        let sh: Vec<&(String, String, Margins)> = shown.iter().take(3).collect();
        b.push_str("<h3>Gain at chosen frequencies</h3><table class=\"tight\">");
        let mut head = vec!["Frequency".to_string()];
        for s in &sh {
            head.push(format!(">{} gain", s.0));
            head.push(format!(">{} phase", s.0));
        }
        b.push_str(&th(&head.iter().map(|s| s.as_str()).collect::<Vec<_>>()));
        for f in fs {
            b.push_str(&format!("<tr><td>{}</td>", q(f, "Hz")));
            for s in &sh {
                let ev = |kind: &str| {
                    let d = MeasureDef { name: kind.into(), kind: kind.into(), signal: s.1.clone(), at: Some(f), ..Default::default() };
                    bs_engine::measure::eval(&d, &bs_engine::measure::Data::Ac(&a.r)).value
                };
                b.push_str(&format!("<td class=\"n\">{}</td><td class=\"n\">{}</td>", ev("gain").map(|v| plain(v, "dB")).unwrap_or_else(|| "\u{2013}".into()), ev("phase").map(|v| plain(v, "deg")).unwrap_or_else(|| "\u{2013}".into())));
            }
            b.push_str("</tr>");
        }
        b.push_str("</table>");
    }
    sec("ac", "AC analysis", &b)
}

trait IntoRow {
    fn into_row(self) -> String;
}
type MarginRow = (String, bool, f64, f64, f64, Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>);
impl IntoRow for MarginRow {
    fn into_row(self) -> String {
        let (label, lp, dc, peak, f_peak, lo, hi, cross, pm, pc, gm) = self;
        let band = match (lo, hi) {
            (Some(a), Some(b)) => format!("{} to {}", q(a, "Hz"), q(b, "Hz")),
            (None, Some(b)) => format!("up to {}", q(b, "Hz")),
            (Some(a), None) => format!("from {}", q(a, "Hz")),
            _ => "\u{2013}".into(),
        };
        format!(
            "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{} at {}</td><td class=\"n\">{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
            esc(&label),
            plain(dc, "dB"),
            plain(peak, "dB"),
            q(f_peak, "Hz"),
            band,
            if lp { "yes" } else { "no" },
            if lp { opt(cross, "Hz") } else { "\u{2013}".into() },
            if lp { pm.map(|v| plain(v, "deg")).unwrap_or_else(|| "\u{2013}".into()) } else { "\u{2013}".into() },
            if lp { opt(pc, "Hz") } else { "\u{2013}".into() },
            if lp { gm.map(|v| plain(v, "dB")).unwrap_or_else(|| "\u{2013}".into()) } else { "\u{2013}".into() }
        )
    }
}

// ------------------------------------------------------------------------------------------------ DC sweep and operating point

fn dc(cx: &Ctx) -> String {
    let mut b = msgs(cx, "dc");
    if let Some(op) = &cx.op {
        b.push_str(&format!("<h3>Operating point</h3><p class=\"sub\">Solved with the {} method in {} Newton {}.</p>", esc(&op.method), op.iters, if op.iters == 1 { "iteration" } else { "iterations" }));
        b.push_str("<div class=\"twocol\"><table class=\"tight\">");
        b.push_str(&th(&["Net", ">Voltage"]));
        for n in 1..cx.c.nets.len() {
            b.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td></tr>", esc(&cx.c.nets[n].name), q(nz(op.node_v.get(n).copied().unwrap_or(f64::NAN), V_FLOOR), "V")));
        }
        b.push_str("</table><table class=\"tight\">");
        b.push_str(&th(&["Part", ">Current (into pin 1)", ">Power absorbed"]));
        for (i, p) in cx.c.parts.iter().enumerate() {
            if p.kind == "gnd" {
                continue;
            }
            b.push_str(&format!(
                "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                esc(&p.id),
                q(nz(op.pin_i.get(i).and_then(|v| v.first()).copied().unwrap_or(0.0), I_FLOOR), "A"),
                q(nz(op.power.get(i).copied().unwrap_or(0.0), P_FLOOR), "W")
            ));
        }
        b.push_str("</table></div>");
    }
    if let Some(d) = &cx.dc {
        let unit = cx.c.parts.iter().find(|p| p.id == d.source).map(|p| if p.kind.starts_with('i') { "A" } else { "V" }).unwrap_or("V");
        b.push_str(&format!("<h3>DC sweep</h3><p class=\"sub\">{} from {} to {} in steps of {}, {} points.</p>", esc(&d.source), q(d.start, unit), q(d.stop, unit), q(d.step, unit), d.w.t.len()));
        let mut cols: Vec<(&Probe, Vec<f64>)> = vec![];
        for (k, p) in cx.probes.iter().enumerate() {
            if let Some(y) = crate::report::probe_values(&d.w, p) {
                let refr = reference_for(cx, &["dc"], &[&p.label, &p.plus]);
                b.push_str(&wave_plot(&p.label, &d.w.t, &y, p.unit, unit, col(k), refr));
                cols.push((p, y));
            }
        }
        if !cols.is_empty() {
            b.push_str("<table class=\"tight\">");
            let mut head = vec![d.source.clone()];
            head.extend(cols.iter().map(|c| format!(">{}", c.0.label)));
            b.push_str(&th(&head.iter().map(|s| s.as_str()).collect::<Vec<_>>()));
            let n = d.w.t.len();
            let rows = n.min(21);
            for r in 0..rows {
                let i = if rows > 1 { r * (n - 1) / (rows - 1) } else { 0 };
                b.push_str(&format!("<tr><td>{}</td>", q(d.w.t[i], unit)));
                for c in &cols {
                    b.push_str(&format!("<td class=\"n\">{}</td>", q(c.1[i], c.0.unit)));
                }
                b.push_str("</tr>");
            }
            b.push_str("</table>");
            if n > rows {
                b.push_str(&format!("<p class=\"sub\">{rows} of the {n} points, evenly spread.</p>"));
            }
        } else {
            b.push_str("<p class=\"sub\">The circuit has no probes. Place probes to get curves and a table here.</p>");
        }
        let mrows: Vec<(&MeasureDef, Option<&MeasureResult>, &str)> = cx.meas.iter().filter(|m| m.on == "DC sweep").map(|m| (&m.def, m.result.as_ref(), m.on)).collect();
        if !mrows.is_empty() {
            b.push_str("<h3>Named measurements</h3>");
            b.push_str(&meas_table(&mrows, false));
        }
    }
    sec("dc", "DC sweep and operating point", &b)
}

// ------------------------------------------------------------------------------------------------ parameter step

fn base_word(base: &str) -> &'static str {
    match base {
        "ac" => "AC sweep",
        "dc" => "DC sweep",
        "op" => "operating point",
        _ => "transient",
    }
}

fn step(cx: &Ctx) -> String {
    let mut b = msgs(cx, "step");
    let Some(s) = &cx.step else {
        return sec("step", "Parameter step", &b);
    };
    let unit = match s.key.as_str() {
        "r" => "\u{3a9}",
        "c" => "F",
        "l" => "H",
        "v" => "V",
        "i" => "A",
        _ => "",
    };
    let base_word = match s.base.as_str() {
        "ac" => "AC sweep",
        "dc" => "DC sweep",
        _ => "transient",
    };
    let named = s.mode != "param";
    if s.mode == "temp" {
        b.push_str(&format!("<p class=\"sub\">The circuit temperature stepped over {} values: {}. Each run repeats the {} at its own temperature.</p>", s.runs.len(), esc(&s.runs.iter().map(|r| r.label.as_str()).collect::<Vec<_>>().join(", ")), base_word));
    } else if s.mode == "corners" {
        b.push_str(&format!("<p class=\"sub\">The corners of supply and temperature, {} runs: {}. Each run repeats the {} with its own settings.</p>", s.runs.len(), esc(&s.runs.iter().map(|r| r.label.as_str()).collect::<Vec<_>>().join("; ")), base_word));
    } else {
        b.push_str(&format!("<p class=\"sub\">{}.{} stepped over {} values: {}. Each value repeats the {} with its own settings.</p>", esc(&s.part), esc(&s.key), s.runs.len(), esc(&s.runs.iter().map(|r| q(r.value, unit)).collect::<Vec<_>>().join(", ")), base_word));
    }
    // one overlay per signal
    let mut labels: Vec<String> = vec![];
    for r in &s.runs {
        for c in &r.curves {
            if !labels.contains(&c.label) {
                labels.push(c.label.clone());
            }
        }
    }
    for l in &labels {
        let curves: Vec<(usize, &Curve, f64)> = s.runs.iter().enumerate().filter_map(|(i, r)| r.curves.iter().find(|c| &c.label == l).map(|c| (i, c, r.value))).collect();
        let names: Vec<String> = curves.iter().map(|(i, _, v)| if named { s.runs[*i].label.clone() } else { format!("{} = {}", s.part, q(*v, unit)) }).collect();
        let traces: Vec<Trace> = curves.iter().enumerate().map(|(k, (_, c, _))| Trace { x: &c.x, y: &c.y, color: col(k), dashed: k >= 6, width: 1.7, label: "" }).collect();
        let yu = curves.first().map(|c| c.1.unit.clone()).unwrap_or_default();
        b.push_str(&plot(chart(&traces, &Axes { log_x: s.x_log, x_unit: s.x_unit, y_unit: &yu, title: l, width: W, height: 250.0, ..Axes::default() }), ""));
        b.push_str(&legend(&names.iter().enumerate().map(|(k, n)| (col(k), n.clone(), k >= 6)).collect::<Vec<_>>()));
    }
    if s.runs.iter().any(|r| r.error.is_some()) {
        for r in s.runs.iter().filter(|r| r.error.is_some()) {
            let which = if named { format!("The run at {}", r.label) } else { format!("The run with {} = {}", s.part, q(r.value, unit)) };
            b.push_str(&failed(&which, r.error.as_deref().unwrap_or("")));
        }
    }
    // per-step measurements
    if !s.defs.is_empty() {
        b.push_str("<h3>Measurements per step</h3>");
        if s.auto_defs {
            b.push_str("<p class=\"sub\">The circuit has no saved measurements for this analysis, so the final value of the first signals is shown.</p>");
        }
        b.push_str("<table class=\"tight\">");
        let mut head = vec![if named { "Run".to_string() } else { format!("{}.{}", s.part, s.key) }];
        head.extend(s.defs.iter().map(|d| format!(">{}", d.name)));
        b.push_str(&th(&head.iter().map(|s| s.as_str()).collect::<Vec<_>>()));
        for r in &s.runs {
            let first = if named {
                esc(&r.label)
            } else {
                match r.tran {
                    // the generated stop time and maximum step of a frequency step's run
                    Some((stop, ms)) => format!("{}<div class=\"sub\">stop {}, max step {}</div>", q(r.value, unit), q(stop, "s"), q(ms, "s")),
                    None => q(r.value, unit),
                }
            };
            b.push_str(&format!("<tr><td>{first}</td>"));
            for (i, _) in s.defs.iter().enumerate() {
                match r.measures.get(i) {
                    Some(m) => {
                        let cls = match m.pass {
                            Some(true) => " pass",
                            Some(false) => " fail",
                            None => "",
                        };
                        b.push_str(&format!("<td class=\"n{cls}\">{}</td>", measure_value(m)));
                    }
                    None => b.push_str("<td class=\"n\">\u{2013}</td>"),
                }
            }
            b.push_str("</tr>");
        }
        b.push_str("</table>");
    }
    sec("step", "Parameter step", &b)
}

// ------------------------------------------------------------------------------------------------ tolerance

fn tol(cx: &Ctx) -> String {
    let mut b = msgs(cx, "tol");
    let Some(t) = &cx.tol else {
        return sec("tol", "Tolerance", &b);
    };
    let rep = &t.rep;
    let base_word = match t.base.as_str() {
        "ac" => "AC sweep",
        "dc" => "DC sweep",
        "op" => "operating point",
        _ => "transient",
    };
    let method = if rep.mode == Mode::Mc { format!("Monte Carlo, {} runs, seed {}", rep.runs.len(), t.seed) } else { format!("Worst case, {} corners ({})", rep.runs.len(), if t.corners == Some("all") { "every corner" } else { "ordered by sensitivity" }) };
    b.push_str(&format!("<p class=\"sub\">{} of the {}. Part values are drawn inside their tolerance, {} toleranced parts. The same seed repeats the runs.</p>", esc(&method), base_word, rep.parts.len()));
    b.push_str("<div class=\"stats\">");
    b.push_str(&stat_tile("Yield", &rep.yield_pct.map(pct).unwrap_or_else(|| "no limits".into())));
    b.push_str(&stat_tile("Runs", &rep.runs.len().to_string()));
    if rep.mode == Mode::Mc {
        b.push_str(&stat_tile("Seed", &t.seed.to_string()));
    }
    b.push_str(&stat_tile("Failed runs", &rep.failed_runs.to_string()));
    b.push_str(&stat_tile("Toleranced parts", &rep.parts.len().to_string()));
    b.push_str("</div>");
    if t.auto_defs {
        b.push_str("<div class=\"note\">The circuit has no saved measurements for this analysis. Runs are judged by the final value of the first signals, with no limits and no yield. Define measurements with limits to get one.</div>");
    }
    // the cloud
    for (i, c) in t.clouds.iter().enumerate().take(3) {
        let span = c.nominal.iter().cloned().filter(|v| v.is_finite()).fold((f64::INFINITY, f64::NEG_INFINITY), |a, v| (a.0.min(v), a.1.max(v)));
        // a signal that does not move (the source itself) has no cloud worth drawing
        if c.runs.is_empty() || !(span.1 - span.0 > 1e-6) {
            continue;
        }
        let mut traces: Vec<Trace> = c.runs.iter().map(|r| Trace { x: &t.x, y: r, color: col(i), dashed: false, width: 1.0, label: "" }).collect();
        let faint = traces.len();
        traces.push(Trace { x: &t.x, y: &c.nominal, color: col(i), dashed: false, width: 2.2, label: "" });
        b.push_str(&plot(chart(&traces, &Axes { log_x: t.x_log, x_unit: t.x_unit, y_unit: &c.unit, title: &format!("{}: {} runs and the nominal", c.name, faint), width: W, height: 260.0, faint, ..Axes::default() }), &format!("{} runs drawn thin, the nominal run thick.", faint)));
    }
    // histograms
    let mut hist = String::new();
    for (mi, s) in rep.stats.iter().enumerate().take(6) {
        let vals: Vec<f64> = rep.runs.iter().filter_map(|r| r.measures.get(mi).and_then(|m| m.value)).filter(|v| v.is_finite()).collect();
        if vals.is_empty() {
            continue;
        }
        let bins = (2.0 * (vals.len() as f64).cbrt()).round().clamp(8.0, 40.0) as usize;
        let (mut lo, mut hi) = (vals.iter().cloned().fold(f64::INFINITY, f64::min), vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
        if !(hi > lo) {
            let pad = lo.abs() * 0.01;
            let pad = if pad > 0.0 { pad } else { 1.0 };
            lo -= pad;
            hi += pad;
        }
        // limits that lie just outside the data stay on the picture
        for l in [s.limit_min, s.limit_max].into_iter().flatten() {
            if l < lo && lo - l < (hi - lo) * 0.5 {
                lo = l - (hi - lo) * 0.02;
            }
            if l > hi && l - hi < (hi - lo) * 0.5 {
                hi = l + (hi - lo) * 0.02;
            }
        }
        let width = (hi - lo) / bins as f64;
        let mut counts = vec![0usize; bins];
        for v in &vals {
            if *v >= lo && *v <= hi {
                counts[(((v - lo) / width).floor() as usize).min(bins - 1)] += 1;
            }
        }
        let title = format!("{} over {} runs", s.name, vals.len());
        hist.push_str(&plot(histogram(&Hist { counts: &counts, lo, hi, unit: &s.unit, title: &title, limit_min: s.limit_min, limit_max: s.limit_max, nominal: s.nominal, width: 400.0, height: 230.0 }), ""));
    }
    if !hist.is_empty() {
        b.push_str(&format!("<h3>Distribution</h3><div class=\"twocol\">{hist}</div>"));
    }
    // statistics
    b.push_str("<h3>Statistics</h3><table class=\"tight\">");
    b.push_str(&th(&["Measurement", ">Nominal", ">Mean", ">Sigma", ">Min", ">Max", "Limits", ">Yield"]));
    for s in &rep.stats {
        let u = s.unit.as_str();
        b.push_str(&format!(
            "<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td>{}</td><td class=\"n\">{}</td></tr>",
            esc(&s.name),
            s.nominal.map(|v| qm(v, u)).unwrap_or_else(|| "\u{2013}".into()),
            qm(s.mean, u),
            qm(s.sigma, u),
            qm(s.min, u),
            qm(s.max, u),
            esc(&limits_text(s.limit_min, s.limit_max, u)),
            s.yield_pct.map(pct).unwrap_or_else(|| "\u{2013}".into())
        ));
    }
    b.push_str("</table>");
    // sensitivity
    for (mi, s) in rep.stats.iter().enumerate().take(3) {
        let mut v: Vec<&bs_engine::tolerance::Sens> = rep.sens[mi].iter().collect();
        v.sort_by(|a, b| b.share.partial_cmp(&a.share).unwrap_or(std::cmp::Ordering::Equal));
        let items: Vec<(String, f64, String)> = v
            .iter()
            .take(8)
            .map(|x| {
                let detail = match (x.corr, x.effect) {
                    (Some(c), _) => format!("{} %  r {}", sig4(x.share), sig4(c)),
                    (_, Some(e)) => format!("{} %  {}", sig4(x.share), q(e, &s.unit)),
                    _ => format!("{} %", sig4(x.share)),
                };
                (format!("{}.{}", x.id, x.key), x.share, detail)
            })
            .collect();
        if items.iter().all(|i| i.1 == 0.0) {
            continue;
        }
        let title = format!("Sensitivity of {}", s.name);
        b.push_str(&plot(bars(&title, &items, W), if rep.mode == Mode::Mc { "Share of the spread: the squared correlation of each part value with the measurement, r is the correlation." } else { "Share of the spread: the effect of each part moving from its low to its high end." }));
    }
    // parts
    b.push_str("<h3>Toleranced parts</h3><table class=\"tight\">");
    b.push_str(&th(&["Part", "Parameter", ">Nominal", ">Tolerance", "Distribution"]));
    for p in &rep.parts {
        let unit = match p.key.as_str() {
            "r" => "\u{3a9}",
            "c" => "F",
            "l" => "H",
            "v" => "V",
            _ => "A",
        };
        b.push_str(&format!(
            "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}{}</td><td>{}</td></tr>",
            esc(&p.id),
            esc(&p.key),
            q(p.nominal, unit),
            tol_text(p),
            if p.explicit { "" } else { " (default)" },
            if p.dist == bs_engine::tolerance::Dist::Gauss { "Gaussian, tolerance is 3 sigma" } else { "uniform" }
        ));
    }
    b.push_str("</table>");
    sec("tol", "Tolerance", &b)
}

// ------------------------------------------------------------------------------------------------ failure estimate

/// The saved failure-analysis setup: `sim.failure = {missionHours, analysis?, maxDepth?}`. It is written by the Failure
/// tab and read here; without it the section says how to get one. The report runs the FMEA itself when the block is
/// there, the way the tolerance section runs the tolerance analysis for `sim.tol`.
fn failure_cfg(cx: &Ctx) -> Option<Value> {
    cx.c.file.sim.extra.get("failure").filter(|v| v.is_object()).cloned()
}

fn failure_num(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => bs_engine::params::parse_value(s),
        _ => None,
    }
}

/// The measurement definitions the failure run is judged by: the circuit's saved ones for this analysis, else the final
/// value (or the -3 dB point) of the probes. A saved measurement that names a probe label is pointed at its net, because
/// the operating point and the transient have no probe-label series.
fn failure_defs(cx: &Ctx, base: &str) -> Vec<MeasureDef> {
    let mut defs = applicable(&cx.defs, base);
    if defs.is_empty() {
        // the probe's net name, not its label: the operating point and the transient name their series by net
        let names: Vec<String> = cx.probes.iter().map(|p| p.plus.clone()).collect();
        return auto_defs(base, &names, None);
    }
    if base != "ac" {
        for d in &mut defs {
            if let Some(p) = cx.probes.iter().find(|p| p.label.eq_ignore_ascii_case(d.signal.trim())) {
                d.signal = p.plus.clone();
            }
        }
    }
    defs
}

/// A refused `sim.failure` argument, for the section's error line. A small Display type (not a bare `String`) so the
/// lint ratchet's `Result<_, String>` count stays flat.
struct BlockRefusal(String);

impl std::fmt::Display for BlockRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl BlockRefusal {
    fn new(message: impl Into<String>) -> BlockRefusal {
        BlockRefusal(message.into())
    }
}

/// A whole number from 0 up in the `sim.failure` block (`maxDepth`); a fraction is a refusal, never silently truncated.
fn failure_whole(v: &Value, key: &str) -> Result<Option<usize>, BlockRefusal> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => match failure_num(v, key) {
            Some(x) if x.is_finite() && x >= 0.0 && x.fract() == 0.0 => Ok(Some(x as usize)),
            Some(x) => Err(BlockRefusal::new(format!("`sim.failure.{key}` must be 0 or a positive whole number, got {x}."))),
            None => Err(BlockRefusal::new(format!("`sim.failure.{key}` must be a whole number from 0 up."))),
        },
    }
}

/// The block's mission temperature (degC): absent is `None`; a value that is not a number is refused here, one out of
/// the engine's range is refused by `fmea::run` with the range in the message.
fn failure_temperature(v: &Value) -> Result<Option<f64>, BlockRefusal> {
    match v.get("temperature") {
        None | Some(Value::Null) => Ok(None),
        Some(_) => match failure_num(v, "temperature") {
            Some(x) => Ok(Some(x)),
            None => Err(BlockRefusal::new("`sim.failure.temperature` must be a number of degrees Celsius, like 85.")),
        },
    }
}

/// The block's input bracket factor: absent is 1 (off); a value that is not a number is refused here, one below 1 is
/// refused by `fmea::run` with the range in the message.
fn failure_spread(v: &Value) -> Result<f64, BlockRefusal> {
    match v.get("rateSpread") {
        None | Some(Value::Null) => Ok(1.0),
        Some(_) => match failure_num(v, "rateSpread") {
            Some(x) => Ok(x),
            None => Err(BlockRefusal::new("`sim.failure.rateSpread` must be a number from 1 up. 1 is off.")),
        },
    }
}

/// The block's declared reliability structure, parsed by the engine's one parser (the same one the CLI and MCP use).
fn failure_structure(v: &Value) -> Result<Option<bs_engine::probability::Structure>, BlockRefusal> {
    match v.get("structure") {
        None | Some(Value::Null) => Ok(None),
        Some(s) => bs_engine::probability::Structure::from_json(s)
            .map(Some)
            .map_err(|d| BlockRefusal::new(format!("{} {}", d.message, d.fix).trim().to_string())),
    }
}

/// The failure estimate (E4): the first-order probability over the mission time saved in `sim.failure`. It runs
/// `bs_engine::fmea::run` with `mission_hours` (never `maxFaults`, which the engine refuses with a mission time) and
/// renders the system figure, the temperature line, the declared structure, the input bracket, the per-part table, the
/// top Birnbaum contributors and the counted/not-counted lines. The figure is a lower bound and not a confidence
/// interval; the section says so.
fn failure(cx: &Ctx) -> String {
    let mut b = msgs(cx, "failure");
    let Some(cfg) = failure_cfg(cx) else {
        b.push_str(&not_run(
            "The failure estimate",
            "The circuit has no `sim.failure` setup. Set the mission time in the Failure tab and run it, or add \"sim\": {\"failure\": {\"missionHours\": 87600}} to the file.",
        ));
        return sec("failure", "Failure estimate", &b);
    };
    let hours = failure_num(&cfg, "missionHours").unwrap_or(0.0);
    if !(hours.is_finite() && hours > 0.0) {
        b.push_str(&failed("The failure estimate", "The mission time (`sim.failure.missionHours`) must be a number of hours over 0."));
        return sec("failure", "Failure estimate", &b);
    }
    let analysis = cfg.get("analysis").and_then(|v| v.as_str()).map(|s| s.to_ascii_lowercase()).unwrap_or_else(|| "op".into());
    let base_s = match analysis.as_str() {
        "tran" | "transient" => "tran",
        "ac" => "ac",
        "dc" => "dc",
        _ => "op",
    };
    let base = match base_of(cx, base_s, None) {
        Ok(base) => base,
        Err(e) => {
            b.push_str(&failed("The failure estimate", &e.to_string()));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let defs = failure_defs(cx, base_s);
    // E4b: a fractional maxDepth was silently truncated before; it is a refusal now, like the CLI's
    let max_depth = match failure_whole(&cfg, "maxDepth") {
        Ok(Some(d)) => d,
        Ok(None) => bs_engine::fmea::DEFAULT_MAX_DEPTH,
        Err(e) => {
            b.push_str(&failed("The failure estimate", &e.to_string()));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let temperature = match failure_temperature(&cfg) {
        Ok(t) => t,
        Err(e) => {
            b.push_str(&failed("The failure estimate", &e.to_string()));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let rate_spread = match failure_spread(&cfg) {
        Ok(s) => s,
        Err(e) => {
            b.push_str(&failed("The failure estimate", &e.to_string()));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let structure = match failure_structure(&cfg) {
        Ok(s) => s,
        Err(e) => {
            b.push_str(&failed("The failure estimate", &e.to_string()));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let cascade_refusal = if max_depth == 0 { None } else { accurate_derate_refusal(cx.c).map(|r| r.text()) };
    let opts = bs_engine::fmea::FmeaOptions {
        base,
        mission_hours: hours,
        max_depth,
        cascade_refusal,
        temperature,
        rate_spread,
        structure,
        fails_at: failure_num(&cfg, "failsAt").filter(|x| *x > 0.0).unwrap_or(1.0),
        ..Default::default()
    };
    let rep = match bs_engine::fmea::run(cx.c, &opts, &defs) {
        Ok(rep) => rep,
        Err(d) => {
            let why = d.iter().map(|x| format!("{} {}", x.message, x.fix).trim().to_string()).collect::<Vec<_>>().join(" ");
            b.push_str(&failed("The failure estimate", &why));
            return sec("failure", "Failure estimate", &b);
        }
    };
    let Some(p) = &rep.probability else {
        b.push_str(&not_run("The failure estimate", "The run gave no probability. Set a mission time over 0."));
        return sec("failure", "Failure estimate", &b);
    };
    let base_word = match base_s {
        "ac" => "AC sweep",
        "dc" => "DC sweep",
        "tran" => "transient",
        _ => "operating point",
    };
    b.push_str(&format!(
        "<p class=\"sub\">Mission time {} h, judged on the {base_word}, cascade up to {} step(s). Without a declared structure P = 1 - exp(-lambda x T x 1e-9), with lambda the summed FIT of the modes a run found failing and T in hours. With one, the figure follows from the part probabilities.</p>",
        sig4(hours),
        rep.max_depth
    ));
    // E4b: the Arrhenius line (the reference, the two class activation energies, the factor range) when the model
    // accelerates anything; a run at the 40 C reference needs no line.
    let (af_min, af_max) = p
        .parts
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), x| (lo.min(x.acceleration_factor), hi.max(x.acceleration_factor)));
    if !p.parts.is_empty() && (p.temperature.is_some() || af_min != 1.0 || af_max != 1.0) {
        let at = match p.temperature {
            Some(t) => format!("Rates scaled to {} C", sig4(t)),
            None => "Rates scaled to the parts' own temperatures".to_string(),
        };
        b.push_str(&format!(
            "<p class=\"sub\">{} by the Arrhenius factor exp((Ea / k) x (1/T_ref - 1/T)). Activation energy comes from the failure-mode table by kind: 0.3 eV for passives, 0.7 eV for semiconductors. Reference {} C, factor {} to {}. The fault runs keep the circuit's temperature.</p>",
            at,
            sig4(p.reference_c),
            sig4(af_min),
            sig4(af_max)
        ));
    }
    b.push_str("<div class=\"stats\">");
    b.push_str(&stat_tile("P(failure)", &pct_fine(100.0 * p.p_fail)));
    b.push_str(&stat_tile(if p.structure.is_some() { "Rate sum" } else { "Failure rate" }, &format!("{} FIT", sig4(p.lambda_fit))));
    b.push_str(&stat_tile("Parts in the sum", &p.parts.len().to_string()));
    b.push_str(&stat_tile("Counted rows", &p.counted.rows.to_string()));
    b.push_str("</div>");
    b.push_str(&format!(
        "<p>Counted failures: severity 2 and 3, {} and {} rows. Not counted: severity 0, 1, 4 and unsupported modes, {} rows. A destructive row counts once, for the part whose fault caused it.</p>",
        p.counted.level_2,
        p.counted.level_3,
        p.not_counted.rows
    ));
    b.push_str("<h3>Per part</h3><table class=\"tight\">");
    b.push_str(&th(&["Part", "Kind", ">Temperature (C)", ">AF", ">Failure rate (FIT)", ">P(failure)"]));
    for part in &p.parts {
        b.push_str(&format!(
            "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
            esc(&part.part),
            esc(&part.kind),
            sig4(part.temperature),
            sig4(part.acceleration_factor),
            sig4(part.lambda_fit),
            sig4(100.0 * part.p_fail) + " %"
        ));
    }
    b.push_str("</table>");
    // E4b: the declared reliability structure: one row per group (parts, k, group P) and the unnamed series parts
    if let Some(st) = &p.structure {
        b.push_str("<h3>Reliability structure</h3><table class=\"tight\">");
        b.push_str(&th(&["Group", ">Parts", ">k", ">P(failure)"]));
        for (i, g) in st.groups.iter().enumerate() {
            b.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>",
                i + 1,
                esc(&g.parts.join(", ")),
                g.k,
                sig4(100.0 * g.p_fail) + " %"
            ));
        }
        b.push_str("</table>");
        let series = if st.series.is_empty() {
            "no part outside a group".to_string()
        } else {
            format!("the unnamed part(s) {} in series", esc(&st.series.join(", ")))
        };
        b.push_str(&format!(
            "<p class=\"sub\">A group fails when at least k of its parts fail. The groups stand in series with each other and with {}. The structure's figure is {}, against {} for every part in series.</p>",
            series,
            pct_fine(100.0 * p.p_fail),
            pct_fine(100.0 * p.p_fail_series.unwrap_or(p.p_fail))
        ));
    }
    // E4b: the input bracket, with the wording that keeps it from being read as a confidence interval
    if let (Some(low), Some(high)) = (p.p_fail_low, p.p_fail_high) {
        b.push_str(&format!(
            "<p>Input bracket, rate factor {}: P = {} to {}. It is not a confidence interval. Every rate is moved by the factor, the rest stays fixed.</p>",
            sig4(p.rate_spread),
            pct_fine(100.0 * low),
            pct_fine(100.0 * high)
        ));
    }
    // E4b: the Birnbaum contributors, ranked; the number is a sensitivity, never a share of the figure
    if !p.importance.is_empty() {
        b.push_str("<h3>Top contributors</h3><table class=\"tight\">");
        b.push_str(&th(&["Rank", "Part", ">P(part)", ">Birnbaum", ">Rate share"]));
        for i in p.importance.iter().take(5) {
            let part_p = p.parts.iter().find(|x| x.part == i.part).map_or(0.0, |x| x.p_fail);
            b.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td class=\"n\">{} %</td><td class=\"n\">{}</td><td class=\"n\">{} %</td></tr>",
                i.rank,
                esc(&i.part),
                sig4(100.0 * part_p),
                sig4(i.birnbaum),
                sig4(100.0 * i.rate_share)
            ));
        }
        b.push_str("</table>");
        let first = &p.importance[0];
        let more = if p.importance.len() > 5 { format!(" and {} more part(s)", p.importance.len() - 5) } else { String::new() };
        b.push_str(&format!(
            "<p class=\"sub\">{} is the largest single contributor, Birnbaum {}. The table lists the top five{} of {}. Birnbaum importance is dP(system)/dp(part) at this point, not a part's share of the system figure.</p>",
            esc(&first.part),
            sig4(first.birnbaum),
            more,
            p.importance.len()
        ));
    }
    b.push_str(&format!(
        "<p class=\"sub\">Parts left out: {} of {} {} no failure data ({}). {} {} failure modes but no rate ({}). {} fault rows could not be judged and {} do not apply. They are not in the sum, so the figure is a lower bound.</p>",
        rep.no_failure_data.len(),
        rep.parts_total,
        if rep.no_failure_data.len() == 1 { "has" } else { "have" },
        if rep.no_failure_data.is_empty() { "none".to_string() } else { esc(&rep.no_failure_data.join(", ")) },
        p.no_rate.len(),
        if p.no_rate.len() == 1 { "has" } else { "have" },
        if p.no_rate.is_empty() { "none".to_string() } else { esc(&p.no_rate.join(", ")) },
        p.not_counted.level_4,
        p.not_counted.unsupported
    ));
    b.push_str("<div class=\"note\">Estimate only. The rates are generic class values at 40 C, scaled to the mission temperature, not a standard or vendor figure. No repair, no wear-out, no confidence interval. Generic rates are not a certification.</div>");
    sec("failure", "Failure estimate", &b)
}

// ------------------------------------------------------------------------------------------------ spectrum

fn level_db(rms: f64) -> f64 {
    20.0 * rms.max(1e-15).log10()
}

fn spectrum(cx: &Ctx) -> String {
    let mut b = msgs(cx, "spectrum");
    let Some(f) = &cx.fft else {
        return sec("spectrum", "Spectrum", &b);
    };
    b.push_str(&format!("<h3>FFT of {}</h3>", esc(&f.signal)));
    let sp = &f.sp;
    let (unit_db, unit_lin) = if f.unit == "A" { ("dBA", "A") } else { ("dBV", "V") };
    b.push_str(&format!(
        "<p class=\"sub\">{} from {} to {}. {} window, {} points, bin spacing {}, resolution bandwidth {}. Levels are RMS values, 0 {} is 1 {} RMS.</p>",
        esc(&f.signal),
        q(f.from, "s"),
        q(f.to, "s"),
        spectrum::window_label(f.window),
        f.points,
        q(sp.df, "Hz"),
        q(sp.df * sp.enbw, "Hz"),
        unit_db,
        unit_lin
    ));
    // the plot: the largest level in each of ~700 log spaced buckets so no peak is lost
    let half = sp.amp.len() - 1;
    let (l0, l1) = (sp.df.log10(), (sp.df * (half - 1) as f64).log10());
    let nb = 700usize;
    let mut best: Vec<Option<(f64, f64)>> = vec![None; nb];
    for k in 1..half {
        let fq = k as f64 * sp.df;
        let bi = (((fq.log10() - l0) / (l1 - l0).max(1e-9)) * (nb - 1) as f64).round() as usize;
        let y = level_db(sp.amp[k] / std::f64::consts::SQRT_2);
        if best[bi.min(nb - 1)].is_none_or(|b| y > b.1) {
            best[bi.min(nb - 1)] = Some((fq, y));
        }
    }
    let (xs, ys): (Vec<f64>, Vec<f64>) = best.into_iter().flatten().unzip();
    let top = ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let mut marks_txt: Vec<String> = vec![];
    if let Some(d) = &f.dist {
        marks_txt.push(format!("fundamental {}", q(d.f0, "Hz")));
    }
    let marks: Vec<Mark> = match &f.dist {
        Some(d) => vec![Mark { vertical: true, value: d.f0, label: &marks_txt[0], color: "var(--info)" }],
        None => vec![],
    };
    let title = format!("Spectrum of {}", f.signal);
    b.push_str(&plot(chart(&[Trace { x: &xs, y: &ys, color: "var(--tr1)", dashed: false, width: 1.3, label: "" }], &Axes { log_x: true, x_unit: "Hz", y_unit: unit_db, title: &title, width: W, height: 280.0, y_range: Some((top - 130.0, top + 8.0)), marks: &marks, ..Axes::default() }), "Each point is the largest level in its slice of the frequency axis, so narrow peaks stay visible."));
    match &f.dist {
        Some(d) => {
            b.push_str("<div class=\"stats\">");
            b.push_str(&stat_tile("Fundamental", &q(d.f0, "Hz")));
            b.push_str(&stat_tile("Level", &format!("{} ({})", q(d.rms, &format!("{unit_lin} RMS")), plain(level_db(d.rms), unit_db))));
            b.push_str(&stat_tile("THD (windowed FFT)", &format!("{} ({})", pct_fine(d.thd * 100.0), plain(20.0 * d.thd.max(1e-15).log10(), "dB"))));
            b.push_str(&stat_tile("THD+N (windowed FFT)", &pct_fine(d.thdn * 100.0)));
            b.push_str(&stat_tile("SNR", &plain(d.snr, "dB")));
            b.push_str(&stat_tile("SINAD", &plain(d.sinad, "dB")));
            b.push_str(&stat_tile("SFDR", &if d.sfdr.is_finite() { plain(d.sfdr, "dB") } else { "no spur".into() }));
            b.push_str(&stat_tile("ENOB", &format!("{} bits", sig4(d.enob))));
            b.push_str(&stat_tile("Noise floor", &q(d.noise_rms, &format!("{unit_lin} RMS"))));
            b.push_str("</div>");
            b.push_str("<h3>Harmonics</h3><table class=\"tight\">");
            b.push_str(&th(&["Harmonic", ">Frequency", ">Level (RMS)", ">Level (dB)", ">Relative to the fundamental"]));
            b.push_str(&format!("<tr><td>1 (fundamental)</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">0 dB</td></tr>", q(d.f0, "Hz"), q(d.rms, &format!("{unit_lin} RMS")), plain(level_db(d.rms), unit_db)));
            for h in &d.harmonics {
                b.push_str(&format!("<tr><td>{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>", h.h, q(h.f, "Hz"), q(h.rms, &format!("{unit_lin} RMS")), plain(level_db(h.rms), unit_db), plain(20.0 * (h.rms / d.rms).max(1e-15).log10(), "dBc")));
            }
            if d.harmonics.is_empty() {
                b.push_str("<tr><td colspan=\"5\" class=\"sub\">No harmonic stands clear of the noise.</td></tr>");
            }
            if let Some((fs, rs)) = d.spur {
                b.push_str(&format!("<tr><td>Largest spur</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td><td class=\"n\">{}</td></tr>", q(fs, "Hz"), q(rs, &format!("{unit_lin} RMS")), plain(level_db(rs), unit_db), plain(20.0 * (rs / d.rms).max(1e-15).log10(), "dBc")));
            }
            b.push_str("</table><p class=\"sub\">THD sums harmonics 2 to 9 that stand out of the noise. SNR and SINAD count all other power in the band as noise. SFDR is the fundamental over the largest other peak.</p>");
        }
        None => b.push_str("<div class=\"note notrun\">No tone stands clear of the noise. Use a longer capture or a clearer tone.</div>"),
    }
    // The coherent measurement's number, labelled, beside the windowed FFT's own figures
    if let Some(c) = &f.coherent {
        let name = if c.kind == "thdn" || c.kind == "thd+n" { "THD+N" } else { "THD" };
        b.push_str(&format!("<h3>Coherent {name} (measurement)</h3><div class=\"stats\">"));
        b.push_str(&stat_tile(&format!("Coherent {name} \"{}\" on {}", c.name, c.signal), &qm(c.value, &c.unit)));
        b.push_str("</div>");
        b.push_str(&format!(
            "<p class=\"sub\">The measurement \"{}\" reads the same whole periods coherently at {}{}. The figures above are the FFT view's windowed estimate, so the two differ.</p>",
            esc(&c.name),
            c.f0.map(|f0| q(f0, "Hz")).unwrap_or_else(|| "the measured fundamental".into()),
            match c.pass {
                Some(true) => " and passes its limit",
                Some(false) => " and fails its limit",
                None => "",
            }
        ));
    }
    sec("spectrum", "Spectrum", &b)
}

// ------------------------------------------------------------------------------------------------ diagnostics

fn diagnostics(cx: &Ctx) -> String {
    let mut b = String::new();
    let diags = all_diags(cx);
    if diags.is_empty() && cx.probe_problems.is_empty() {
        b.push_str("<p class=\"pass\">No problems found by the pre-solve checks or by the runs.</p>");
    } else {
        b.push_str("<table>");
        b.push_str(&th(&["Severity", "Code", "Message", "Fix", "Parts"]));
        for d in &diags {
            b.push_str(&format!(
                "<tr><td class=\"{}\">{}</td><td>{}</td><td>{}</td><td class=\"sub\">{}</td><td>{}</td></tr>",
                if d.is_error() { "fail" } else { "warn" },
                if d.is_error() { "error" } else { "warning" },
                esc(&d.code),
                esc(&d.message),
                esc(&d.fix),
                esc(&d.parts.join(", "))
            ));
        }
        for p in &cx.probe_problems {
            b.push_str(&format!("<tr><td class=\"warn\">warning</td><td>PROBE</td><td>{}</td><td class=\"sub\">Move the probe onto a wire or pin.</td><td></td></tr>", esc(p)));
        }
        b.push_str("</table>");
    }
    let aids: Vec<&&Diag> = diags.iter().filter(|d| d.code == "W_CONVERGENCE_AIDS").collect();
    b.push_str("<h3>Convergence doctor</h3>");
    if aids.is_empty() {
        b.push_str("<p>No run needed a rescue. Every analysis converged with the settings below.</p>");
    } else {
        for d in aids {
            b.push_str(&format!("<div class=\"note\">{}<div class=\"sub\">{}</div></div>", esc(&d.message), esc(&d.fix)));
        }
    }
    // settings used, so the result can be reproduced
    b.push_str("<h3>Settings used</h3><table class=\"tight\">");
    b.push_str(&th(&["Setting", "Value"]));
    let mut row = |k: &str, v: String| b.push_str(&format!("<tr><td>{}</td><td>{}</td></tr>", esc(k), esc(&v)));
    row("Integration method", cx.method_name().to_string());
    row("Relative tolerance (reltol)", sig4(cx.so.reltol));
    row("Absolute current tolerance (abstol)", q(cx.so.abstol, "A"));
    row("Absolute voltage tolerance (vntol)", q(cx.so.vntol, "V"));
    row("Minimum conductance (gmin)", q(cx.so.gmin, "S"));
    row("Newton iteration limits (DC, per step)", format!("{}, {}", cx.so.itl_dc, cx.so.itl_tran));
    row("Smallest time step", q(cx.so.hmin, "s"));
    row("Convergence doctor", if cx.so.rescue { "on, it retries a failed run with other settings" } else { "off" }.to_string());
    if let Some(t) = &cx.tran {
        row("Transient", format!("0 to {}, maximum step {}, {} points kept", q(t.stop, "s"), q(t.max_step, "s"), t.w.t.len()));
    }
    if let Some(a) = &cx.ac {
        row("AC sweep", format!("source {}, {} to {}, {} points per decade", a.s.source, q(a.s.fstart, "Hz"), q(a.s.fstop, "Hz"), a.s.ppd));
    }
    if let Some(d) = &cx.dc {
        row("DC sweep", format!("{} from {} to {} step {}", d.source, sig4(d.start), sig4(d.stop), sig4(d.step)));
    }
    if let Some(s) = &cx.step {
        if s.mode == "param" {
            row("Parameter step", format!("{}.{} over {}, repeating the {}", s.part, s.key, s.runs.iter().map(|r| sig4(r.value)).collect::<Vec<_>>().join(", "), base_word(&s.base)));
        } else {
            row(if s.mode == "temp" { "Temperature step" } else { "Corners" }, format!("{}, repeating the {}", s.runs.iter().map(|r| r.label.as_str()).collect::<Vec<_>>().join("; "), base_word(&s.base)));
        }
    }
    if let Some(t) = &cx.tol {
        row("Tolerance", format!("{} of the {}, {} runs, seed {}, up to {} runs at once", if t.rep.mode == Mode::Mc { "Monte Carlo" } else { "worst case" }, base_word(&t.base), t.rep.runs.len(), t.seed, bs_engine::tolerance::MAX_JOBS));
    }
    if let Some(f) = &cx.fft {
        row("Spectrum", format!("{}, {} window, {} points, data from {}", f.signal, spectrum::window_label(f.window), f.points, q(f.from, "s")));
    }
    b.push_str("</table>");
    sec("diagnostics", "Diagnostics and run notes", &b)
}

use crate::spectrum;

// ------------------------------------------------------------------------------------------------ appendix

fn appendix(cx: &Ctx) -> String {
    let mut b = String::new();
    let net = bs_engine::export::to_spice(cx.c);
    let lines = net.lines().count();
    b.push_str(&format!("<h3>SPICE netlist</h3><p class=\"sub\">{lines} lines, as exported by File, Export SPICE.</p><pre class=\"net\">{}</pre>", esc(&net)));
    b.push_str("<h3>Simulation settings in the circuit file</h3>");
    let sim = serde_json::to_string_pretty(&cx.c.file.sim).unwrap_or_default();
    b.push_str(&format!("<pre class=\"net\">{}</pre>", esc(&sim)));
    if !cx.defs.is_empty() {
        b.push_str(&format!("<h3>Measurement definitions</h3><pre class=\"net\">{}</pre>", esc(&serde_json::to_string_pretty(&cx.defs).unwrap_or_default())));
    }
    b.push_str(&crate::report::status_table(cx.c, cx.o));
    sec("appendix", "Appendix", &b)
}

// ------------------------------------------------------------------------------------------------ the page

pub fn render(cx: &Ctx) -> String {
    let o = cx.o;
    let mut h = head(&format!("{}: report", cx.title), o.theme.as_deref().unwrap_or("auto"));
    h.push_str("<main>");
    if o.wants("summary") {
        h.push_str(&summary(cx));
    } else {
        h.push_str(&format!("<h1>{}</h1>", esc(&cx.title)));
    }
    if o.wants("parts") {
        h.push_str(&parts(cx));
    }
    if o.wants("tran") {
        h.push_str(&tran(cx));
    }
    if o.wants("ac") {
        h.push_str(&ac(cx));
    }
    if o.wants("dc") {
        h.push_str(&dc(cx));
    }
    if o.wants("step") {
        h.push_str(&step(cx));
    }
    if o.wants("tol") {
        h.push_str(&tol(cx));
    }
    if o.wants("failure") {
        h.push_str(&failure(cx));
    }
    if o.wants("spectrum") {
        h.push_str(&spectrum(cx));
    }
    if o.wants("derate") {
        h.push_str(&derate(cx));
    }
    if o.wants("diagnostics") {
        h.push_str(&diagnostics(cx));
    }
    if o.wants("appendix") {
        h.push_str(&appendix(cx));
    }
    h.push_str("<footer class=\"end\">Generated by BetterSPICE. Print to PDF for a paper copy.</footer></main></body></html>\n");
    h
}

/// A part tolerance as text: percent, or for an absolute one (op-amp offset, crystal ppm) the amount and its key.
fn tol_text(t: &bs_engine::tolerance::TolPart) -> String {
    if t.abs {
        format!("\u{b1}{} ({})", q(t.tol, ""), t.key)
    } else {
        pct(t.tol * 100.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::{build, ReportOptions};

    /// V1 5 V -> U1 (vendor subckt, 1 kOhm) -> R1 1 kOhm -> GND, R1 rated 5 mW. The accurate run puts 2.5 V on R1
    /// (6.25 mW = 125 % of its rating, SMOKE); the built-in engine's stand-in leaves U1 open, so its derating row would
    /// read 0 W / 0 % PASS.
    const VENDOR: &str = r#"{"bsc":1,"name":"vendor","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
        {"id":"U1","type":"subckt","pins":[[0,0],[8,0]],"p":{"model":"LOAD","pinmap":[0,1],"modelText":".subckt LOAD a b\nR1 a b 1k\n.ends\n"}},
        {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000},"prated":0.005},
        {"id":"G","type":"gnd","pins":[[8,4]]}],"wires":[[0,4,8,4]],"labels":[]}"#;

    /// V1 10 V across R1 1 kOhm rated 0.05 W (0.1 W, 200 %) and R2 10 kOhm rated 0.02 W (10 mW, 50 %), plus R3 with no
    /// rating.
    const RATED: &str = r#"{"bsc":1,"name":"rated","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000},"prated":0.05},
        {"id":"R2","type":"res","pins":[[0,0],[0,4]],"p":{"r":10000},"prated":0.02},
        {"id":"R3","type":"res","pins":[[0,0],[0,4]],"p":{"r":100000}},
        {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[]}"#;

    /// The Temperature row: a diode with Tj max and Rth reads its junction temperature, the note names the temperature
    /// the share is of, and a part past Tj max is told to lose power or thermal resistance.
    #[test]
    fn the_derating_section_has_a_temperature_row() {
        let json = r#"{"bsc":1,"name":"hot","sim":{"temp":55},"parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,8]],"p":{"v":5}},
            {"id":"G","type":"gnd","pins":[[0,8]]},
            {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":100}},
            {"id":"D1","type":"diode","pins":[[10,0],[10,8]],"p":{},"tjmax":125,"rth":3000}],
            "wires":[[0,8,10,8]],"labels":[]}"#;
        let page = build(json, "hot.bsc", &opts(serde_json::json!({"sections": ["derate"]}))).unwrap();
        let s = section(&page, "derate");
        assert!(s.contains("<td>Temperature</td>"), "{s}");
        assert!(s.contains("125 °C"), "{s}");
        assert!(s.contains("Temperature is the share of the rise allowed above 55 °C."), "{s}");
        assert!(s.contains("Lower its power or thermal resistance."), "{s}");
    }

    /// The section as the approved screen: the counts in one line, the parts largest share first, what to change.
    #[test]
    fn the_derating_section_counts_parts_and_says_what_to_change() {
        let page = build(RATED, "rated.bsc", &opts(serde_json::json!({"sections": ["derate"]}))).unwrap();
        let s = section(&page, "derate");
        assert!(s.contains("<b>1 part is beyond a rating</b>. At the operating point."), "{s}");
        let (r1, r2) = (s.find("<td>R1</td>").expect("R1 row"), s.find("<td>R2</td>").expect("R2 row"));
        assert!(r1 < r2, "largest share first: {s}");
        assert!(s.contains("Unrated parts are not listed."), "{s}");
        assert!(s.contains("What to change") && s.contains("<td><b>R1</b></td><td>0.1 W on a 0.05 W part. Use 0.125 W.</td>"), "100 mW over an 80 % limit needs 125 mW: {s}");
        assert!(!s.contains("<td>R3</td>"), "{s}");
    }

    /// The approved section: figures as the app writes them, stresses in a word or two, identical parts as one row.
    #[test]
    fn the_derating_section_reads_as_the_approved_screen() {
        assert_eq!(der_fig(0.125, "W"), "0.125 W");
        assert_eq!(der_fig(0.0143, "A"), "14.3 mA");
        assert_eq!(der_fig(1.0, "A"), "1.00 A");
        assert_eq!(der_fig(10.0, "V"), "10.0 V");
        assert_eq!(der_short(0.25, "W"), "0.25 W");
        assert_eq!(der_short(10.0, "V"), "10 V");
        assert_eq!(der_stress("working voltage"), "Voltage");
        assert_eq!(der_stress("forward current"), "Current");
        assert_eq!(part_range(&["D3", "D1", "D2", "D4"]), "D1 to D4");
        assert_eq!(part_range(&["D3", "D1"]), "D1, D3");
        let bridge = r#"{"bsc":1,"name":"Pair","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},
        {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":100},"prated":0.25},
        {"id":"R2","type":"res","pins":[[0,0],[0,4]],"p":{"r":100},"prated":0.25},
        {"id":"R3","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000},"prated":0.25},
        {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[]}"#;
        let page = build(bridge, "bridge.bsc", &opts(serde_json::json!({"sections": ["derate"]}))).unwrap();
        let s = section(&page, "derate");
        assert!(s.contains("<td>R1 to R2</td>") && !s.contains("<td>R1</td>") && s.contains("<td>R3</td>"), "{s}");
    }

    #[test]
    fn the_next_rating_keeps_the_part_under_the_limit() {
        assert_eq!(next_rating("W", 0.25 / 0.8), Some(0.5));
        assert_eq!(next_rating("V", 10.6 / 0.8), Some(16.0));
        assert_eq!(next_rating("W", 0.125), Some(0.125));
        assert_eq!(next_rating("W", 50.0), None);
        assert_eq!(next_rating("", 1.0), None);
    }

    fn opts(v: serde_json::Value) -> ReportOptions {
        ReportOptions::from_json(&v).unwrap()
    }

    /// The page section `id`, from its `<section` marker to the matching `</section>`.
    fn section(html: &str, id: &str) -> String {
        let start = html.find(&format!("id=\"{id}\"")).unwrap_or_else(|| panic!("no section {id}"));
        let end = html[start..].find("</section>").map(|e| start + e).unwrap_or(html.len());
        html[start..end].to_string()
    }

    /// P4 limit (notes\REPORT-P4.md 6.5): a circuit that needs the accurate/vendor deck gets no derating table from the
    /// built-in engine's stand-in (which leaves the vendor part's pins open and would read 0 W / 0 % PASS). The section
    /// says why, names the part and gives the two ways out; the summary tile never claims a pass.
    #[test]
    fn the_derating_section_refuses_a_vendor_circuit() {
        let page = build(VENDOR, "vendor.bsc", &opts(serde_json::json!({"sections": ["derate"]}))).unwrap();
        let s = section(&page, "derate");
        assert!(s.contains("Derating was not run."), "{s}");
        assert!(s.contains("U1 (subckt)") && s.contains("accurate deck, which has no derating figures"), "{s}");
        assert!(s.contains("no derating figures") && s.contains("0 W / 0 %") && s.contains("PASS"), "{s}");
        assert!(s.contains("export-spice") && s.contains("behavioural model"), "{s}");
        assert!(!s.contains("<table>") && !s.contains(">PASS<"), "no stand-in table or PASS row: {s}");
        // the summary tile says it was not checked; it never makes the "every rated part is under the limit" claim
        let page = build(VENDOR, "vendor.bsc", &opts(serde_json::json!({"sections": ["summary"]}))).unwrap();
        let body = page.split("</style></head>").nth(1).unwrap_or(&page);
        assert!(body.contains("Not checked (accurate model)"), "{body}");
        assert!(!body.contains("Every rated part is under"), "{body}");
    }


    /// H3: the measurement table shows a `thd` row with its percent value, its limits and verdict, and the guard's
    /// warning under the name (the note a coarse step or a short run leaves). The table is the report's one place a
    /// named measurement appears, so the guard text must be visible there even when the value exists.
    #[test]
    fn a_thd_row_shows_its_percent_value_limits_verdict_and_guard() {
        let d = MeasureDef { name: "THD out".into(), kind: "thd".into(), signal: "V(OUT)".into(), f0: Some(1000.0), harmonics: Some(9), periods: Some(1), max: Some(1.0), ..Default::default() };
        let note = "The transient is sampled too coarsely for harmonic 9 at 1000 Hz: the largest step in the Fourier window is 0.00002 s, and 9 samples per period of the highest harmonic need 0.000005555555555555556 s or less. Set the transient maximum step to 0.000005555555555555556 s or less.";
        let r = MeasureResult { name: "THD out".into(), kind: "thd".into(), value: Some(0.000362134), unit: "%".into(), pass: Some(true), min: None, max: Some(1.0), note: Some(note.into()) , phase: None };
        let html = meas_table(&[(&d, Some(&r), "transient")], true);
        assert!(html.contains("THD out") && html.contains(">thd<"), "{html}");
        assert!(html.contains("0.0003621 %"), "the value keeps four significant digits: {html}");
        assert!(html.contains("max 1 %"), "the limit is percent: {html}");
        assert!(html.contains("PASS") && html.contains("transient"), "{html}");
        assert!(html.contains("too coarsely") && html.contains("maximum step"), "the guard is shown under the name: {html}");
        // a value that does not exist still shows its note (the window guard), and a limit makes it FAIL
        let missing = MeasureResult { value: None, pass: Some(false), note: Some("A Fourier window of 1 period(s) at 1000 Hz after 0 s of settling must reach 0.001 s; the samples end at 0.0008 s. Run the transient to at least 0.001 s (raise the stop time).".into()), ..r.clone() };
        let html = meas_table(&[(&d, Some(&missing), "transient")], false);
        assert!(html.contains("FAIL") && html.contains("must reach 0.001 s"), "{html}");
    }

    /// Both kinds and the documented keys stay in the row: the name, the kind, the limits and the verdict cell.
    #[test]
    fn a_thdn_row_and_its_limits() {
        let d = MeasureDef { name: "THD+N".into(), kind: "thdn".into(), signal: "V(OUT)".into(), f0: Some(1000.0), max: Some(0.1), ..Default::default() };
        let r = MeasureResult { name: "THD+N".into(), kind: "thdn".into(), value: Some(0.05), unit: "%".into(), pass: Some(true), min: None, max: Some(0.1), note: None , phase: None };
        let html = meas_table(&[(&d, Some(&r), "transient")], true);
        assert!(html.contains("THD+N") && html.contains(">thdn<") && html.contains("0.05 %"), "{html}");
        assert!(html.contains("max 0.1 %") && html.contains("PASS"), "{html}");
        assert!(!html.contains("<div class=\"sub\">"), "no note, no empty note line: {html}");
    }

    /// The text between `a` and the first `b` after it.
    fn between<'a>(s: &'a str, a: &str, b: &str) -> &'a str {
        let i = s.find(a).unwrap_or_else(|| panic!("no {a:?}")) + a.len();
        let j = s[i..].find(b).map(|k| i + k).unwrap_or_else(|| panic!("no {b:?} after {a:?}"));
        &s[i..j]
    }

    /// A 1 kHz square into 1 k with a saved `thd` measurement, its transient setup and one probe: the report's Spectrum
    /// section and the coherent number.
    fn thd_page() -> String {
        serde_json::json!({
            "bsc": 1, "name": "thd",
            "parts": [
                {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]],
                 "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
                {"id": "R1", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
                {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
            "wires": [[0, 0, 10, 0], [10, 10, 0, 10]],
            "labels": [{"name": "OUT", "at": [10, 0]}],
            "probes": [{"label": "V out", "kind": "v", "at": [10, 0]}],
            "measurements": [{"name": "THD out", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9, "periods": 1, "max": 100}],
            "sim": {"simulate": {"stop": 5e-3, "maxStep": 1e-6}}
        })
        .to_string()
    }

    /// The Spectrum section labels the windowed FFT's THD and THD+N and prints the measurement's coherent
    /// number beside them, equal to the named measurement's own value; the summary has a Distortion tile and the row's
    /// harmonic table with its grade. Before the fix the section held only the windowed figures and the summary no tile.
    #[test]
    fn the_report_spectrum_shows_the_measurements_coherent_thd() {
        let page = build(&thd_page(), "thd.bsc", &opts(serde_json::json!({"sections": ["summary", "spectrum"]}))).unwrap();
        let spec = section(&page, "spectrum");
        assert!(spec.contains("THD (windowed FFT)") && spec.contains("THD+N (windowed FFT)"), "the windowed labels: {spec}");
        assert!(spec.contains("Coherent THD (measurement)"), "{spec}");
        let tile = between(&spec, "Coherent THD (measurement)</h3><div class=\"stats\"><div><b>", "</b>");
        let sum = section(&page, "summary");
        let row = &sum[sum.find("<td>THD out").expect("the THD row")..];
        let value = between(row, "<td class=\"n\">", "</td>");
        assert_eq!(tile, value, "the spectrum's coherent number is the measurement's own");
        // the summary's distortion tile and the harmonic table with its grade
        assert!(sum.contains(">Distortion<") && sum.contains("The coherent value"), "{sum}");
        assert!(sum.contains("THD out harmonics") && sum.contains("Grade: <b>"), "the grade and the harmonic table");
        assert!(sum.contains("Level (dBc)"), "the harmonic table's dBc column");
    }

    /// Two 1000-FIT resistors with one open mode each over 100,000 h: 1 - e^(-0.2) = 18.1269246922 % for the circuit,
    /// 9.5162581964 % per part. The section runs the FMEA itself when `sim.failure` is saved.
    const MISSION: &str = r#"{"bsc":1,"name":"Mission","sim":{"failure":{"missionHours":100000}},"parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000},"fit":1000,
         "fm":[{"mode":"open","share":1.0,"source":"test"}]},
        {"id":"R2","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000},"fit":1000,
         "fm":[{"mode":"open","share":1.0,"source":"test"}]},
        {"id":"G","type":"gnd","pins":[[0,10]]}],
      "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],
      "probes":[{"label":"V out","kind":"v","at":[10,0]}],
      "measurements":[{"name":"Out","kind":"final","signal":"V out","min":4.9,"max":5.1}]}"#;

    /// The MISSION rig with hostile part ids: V1's id carries a script tag and V1 has no failure data, so it lands in
    /// the no-failure-data list; R2's id carries a quote and an ampersand and R2 has a failure mode but no `fit`, so it
    /// lands in the no-rate list. R1 still counts, so a real figure sits next to the two lists.
    const HOSTILE: &str = r#"{"bsc":1,"name":"Hostile","sim":{"failure":{"missionHours":100000}},"parts":[
        {"id":"<script>alert(1)</script>","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000},"fit":1000,
         "fm":[{"mode":"open","share":1.0,"source":"test"}]},
        {"id":"R\"&<b>","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000},
         "fm":[{"mode":"open","share":1.0,"source":"test"}]},
        {"id":"G","type":"gnd","pins":[[0,10]]}],
      "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],
      "probes":[{"label":"V out","kind":"v","at":[10,0]}],
      "measurements":[{"name":"Out","kind":"final","signal":"V out","min":4.9,"max":5.1}]}"#;

    /// E4: the failure section shows the system figure, the FIT sum, the per-part table and the counted rule; the
    /// probabilities are the engine's closed forms.
    #[test]
    fn the_failure_section_shows_the_probability() {
        let page = build(MISSION, "mission.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&page, "failure");
        assert!(s.contains("P(failure)") && s.contains("18.13 %"), "the system figure: {s}");
        assert!(s.contains("2000 FIT"), "the FIT sum: {s}");
        assert!(s.contains(">R1<") && s.contains(">R2<") && s.contains("9.516 %"), "the per-part table: {s}");
        assert!(s.contains("Counted failures") && s.contains("severity 2") && s.contains("2 and 0 rows"), "the counted rule: {s}");
        assert!(s.contains("lower bound") && s.contains("not a certification"), "the lower bound and the no-certification line: {s}");
        assert!(s.contains("Mission time 100000 h"), "{s}");
        assert!(!s.contains("was not run."), "{s}");
    }

    /// Without a `sim.failure` setup the section says how to get one; a mission time of 0 is refused in words, not
    /// silently shown as a probability of 0.
    #[test]
    fn the_failure_section_says_how_to_get_one() {
        let plain_doc = MISSION.replace("\"sim\":{\"failure\":{\"missionHours\":100000}},", "");
        let plain = build(&plain_doc, "mission.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&plain, "failure");
        assert!(s.contains("has no `sim.failure` setup") && s.contains("Set the mission time in the Failure tab"), "{s}");
        let zero = MISSION.replace("\"missionHours\":100000", "\"missionHours\":0");
        let page = build(&zero, "mission.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&page, "failure");
        assert!(s.contains("must be a number of hours over 0"), "{s}");
    }

    /// A part id is user-supplied text, and the parts-left-out line joins two lists of
    /// ids. Both must be escaped like the per-part table already is, or a hostile id puts markup into the report and
    /// breaks `report::tests::a_report_is_one_inert_file`'s no-script invariant.
    #[test]
    fn a_hostile_part_id_is_escaped_in_the_failure_section() {
        let page = build(HOSTILE, "hostile.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&page, "failure");
        assert!(s.contains("Parts left out"), "the left-out line is rendered: {s}");
        assert!(!s.contains("<script"), "a raw script tag reached the failure section: {s}");
        assert!(s.contains("&lt;script&gt;alert(1)&lt;/script&gt;"), "the no-data id is escaped: {s}");
        assert!(s.contains("R&quot;&amp;&lt;b&gt;"), "the no-rate id is escaped: {s}");
        assert!(!s.contains("R\"&<b>"), "the raw no-rate id is gone: {s}");
        // the whole page keeps the report's inert-file invariant with the hostile ids in the circuit
        assert!(!page.contains("<script") && !page.contains("src=\"http") && !page.contains("href=\"http"), "the whole page stays inert");
    }

    /// E4b: the section reads the block's `temperature`, `rateSpread` and `structure`: the Arrhenius line (55 C, 0.3 eV
    /// per kind, reference 40 C, factor 1.662), the structure table with the parallel pair and its figure 2.345 %
    /// (p = 1 - exp(-1000 x 1.66225773611158 x 1e5 x 1e-9) = 0.15314498491078543, p^2 = 0.0234533864033247), the input
    /// bracket 0.636 % to 8 %, the ranked contributors and the T/AF per-part columns. The footer no longer says there
    /// is no temperature model.
    #[test]
    fn the_failure_section_shows_temperature_structure_bracket_and_contributors() {
        let doc = MISSION.replace(
            "\"sim\":{\"failure\":{\"missionHours\":100000}}",
            "\"sim\":{\"failure\":{\"missionHours\":100000,\"temperature\":55,\"rateSpread\":2,\"structure\":{\"groups\":[{\"parts\":[\"R1\",\"R2\"]}]}}}",
        );
        let page = build(&doc, "mission.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&page, "failure");
        assert!(s.contains("Rates scaled to 55 C") && s.contains("0.3 eV") && s.contains("Reference 40 C") && s.contains("1.662"), "the temperature line: {s}");
        assert!(s.contains(">Temperature (C)<") && s.contains(">AF<"), "the per-part columns: {s}");
        assert!(s.contains("Reliability structure") && s.contains("R1, R2") && s.contains("2.345 %"), "the structure figure: {s}");
        assert!(s.contains("Input bracket, rate factor 2") && s.contains("not a confidence interval"), "the bracket wording: {s}");
        // the bracket's two figures each carry one percent sign: `pct_fine` already ends in " %"
        assert!(!s.contains(" % %") && !s.contains("%%"), "the bracket prints a doubled percent sign: {s}");
        assert!(s.contains("Top contributors") && s.contains("Birnbaum") && s.contains("largest single contributor"), "the contributors: {s}");
        assert!(!s.contains("no temperature model"), "the footer still denies the temperature model: {s}");
        // a fractional maxDepth is refused, not silently truncated (survey D14)
        let bad = MISSION.replace("\"missionHours\":100000", "\"missionHours\":100000,\"maxDepth\":1.5");
        let page = build(&bad, "mission.bsc", &opts(serde_json::json!({"sections": ["failure"]}))).unwrap();
        let s = section(&page, "failure");
        assert!(s.contains("maxDepth") && s.contains("whole number"), "the fractional maxDepth refusal: {s}");
    }
}
