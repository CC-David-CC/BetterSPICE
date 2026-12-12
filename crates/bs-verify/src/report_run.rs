//! The analyses behind a report: which ones are available, running them, and keeping what the sections need. Nothing here
//! writes HTML. Settings come from the circuit file (`sim.simulate`, `sim.ac`, `sim.dc`, `sim.step`, `sim.fft`, `sim.tol`,
//! the same blocks the app saves), so a report reproduces what the app shows for the same circuit.

use std::collections::BTreeMap;

use bs_engine::analysis::{self, Method, SimOptions};
use bs_engine::measure::{self, Data, MeasureDef, MeasureResult};
use bs_engine::tolerance::{self, Base, Mode, Out, RunResult};
use bs_engine::{Circuit, Diag, OpResult, Waves};
use serde_json::Value;

use crate::report::{AcSettings, Probe, ReportOptions};
use crate::spectrum::{self, Distortion, Spectrum};

/// A note on a section: the analysis was not run, or it failed.
pub struct Msg {
    pub failed: bool,
    pub what: String,
    pub why: String,
}

pub struct TranRun {
    pub stop: f64,
    pub max_step: f64,
    pub w: Waves,
}
pub struct AcRun {
    pub s: AcSettings,
    pub r: bs_engine::AcResult,
}
pub struct DcRun {
    pub source: String,
    pub start: f64,
    pub stop: f64,
    pub step: f64,
    pub w: Waves,
}
pub struct Curve {
    pub label: String,
    pub unit: String,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
}
pub struct StepOne {
    pub value: f64,
    /// how the run is named: "R1.r = 1k", "85 °C", "VIN 10.8 V, -40 °C" (the app's labels)
    pub label: String,
    pub curves: Vec<Curve>,
    pub measures: Vec<MeasureResult>,
    pub error: Option<String>,
    /// The transient this run used when the step itself sized it (a frequency step's own stop time and maximum
    /// step), so the report can show the generated values beside the run.
    pub tran: Option<(f64, f64)>,
}
pub struct StepRun {
    /// "param", "temp" (circuit temperature) or "corners" (supply value and temperature)
    pub mode: String,
    pub part: String,
    pub key: String,
    pub base: String,
    pub runs: Vec<StepOne>,
    pub defs: Vec<MeasureDef>,
    pub auto_defs: bool,
    pub x_unit: &'static str,
    pub x_log: bool,
    pub y_unit: &'static str,
}
pub struct Cloud {
    pub name: String,
    pub unit: String,
    pub nominal: Vec<f64>,
    pub runs: Vec<Vec<f64>>,
}
pub struct TolOut {
    pub rep: tolerance::Report,
    pub base: String,
    pub n: usize,
    pub seed: u64,
    pub defs: Vec<MeasureDef>,
    pub auto_defs: bool,
    pub x: Vec<f64>,
    pub x_unit: &'static str,
    pub x_log: bool,
    pub clouds: Vec<Cloud>,
    /// Worst case: "all" corners or "ordered" by sensitivity.
    pub corners: Option<&'static str>,
}
pub struct FftRun {
    pub signal: String,
    pub unit: String,
    pub window: &'static str,
    pub points: usize,
    pub from: f64,
    pub to: f64,
    pub sp: Spectrum,
    pub dist: Option<Distortion>,
    /// The coherent THD / THD+N of a saved measurement on the same run: the windowed FFT's own figures above
    /// and this one are labelled differently, so the two views cannot disagree silently.
    pub coherent: Option<Coherent>,
}

/// One saved `thd` / `thdn` measurement's coherent number, carried into the spectrum section beside the windowed FFT's.
pub struct Coherent {
    pub name: String,
    pub kind: String,
    pub signal: String,
    pub f0: Option<f64>,
    pub value: f64,
    pub unit: String,
    pub pass: Option<bool>,
}

/// One named measurement with the run it was read from.
pub struct MeasRow {
    pub def: MeasureDef,
    pub result: Option<MeasureResult>,
    pub on: &'static str,
    /// The harmonic table and grade of a `thd` / `thdn` row; `None` for every other kind.
    pub detail: Option<measure::FourierDetail>,
}

pub struct Ctx<'a> {
    pub c: &'a Circuit,
    pub o: &'a ReportOptions,
    pub file: String,
    pub title: String,
    pub probes: Vec<Probe>,
    pub probe_problems: Vec<String>,
    pub defs: Vec<MeasureDef>,
    pub so: SimOptions,
    pub pre_diags: Vec<Diag>,
    pub run_diags: Vec<Diag>,
    pub has_err: bool,
    pub op: Option<OpResult>,
    pub tran: Option<TranRun>,
    pub ac: Option<AcRun>,
    pub dc: Option<DcRun>,
    pub step: Option<StepRun>,
    pub tol: Option<TolOut>,
    pub fft: Option<FftRun>,
    pub meas: Vec<MeasRow>,
    pub msgs: BTreeMap<&'static str, Vec<Msg>>,
    pub side: Option<crate::Spec>,
}

impl Ctx<'_> {
    pub fn note(&mut self, sec: &'static str, failed: bool, what: &str, why: impl Into<String>) {
        self.msgs.entry(sec).or_default().push(Msg { failed, what: what.into(), why: why.into() });
    }
    pub fn method_name(&self) -> &'static str {
        match self.so.method {
            Method::Trap => "trapezoidal",
            Method::Gear => "Gear-2",
            Method::Euler => "backward Euler",
        }
    }
}

// ------------------------------------------------------------------------------------------------ settings

/// A setup value as the app saves it: a number, or text such as "100m".
fn jnum(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => bs_engine::params::parse_value(s),
        _ => None,
    }
}
fn jstr(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn block(c: &Circuit, key: &str) -> Option<Value> {
    c.file.sim.extra.get(key).filter(|v| v.is_object()).cloned()
}

pub fn first_source(c: &Circuit, kinds: &[&str]) -> Option<String> {
    c.parts.iter().find(|p| kinds.contains(&p.kind.as_str())).map(|p| p.id.clone())
}

/// (stop, max step) the circuit saves, from the options or the verification sidecar.
fn saved_tran(cx: &Ctx) -> Option<(f64, f64)> {
    cx.o.tran
        .or_else(|| cx.c.file.sim.simulate.as_ref().and_then(|s| s.stop.map(|st| (st, s.max_step.unwrap_or(st / 1000.0)))))
        .or_else(|| {
            cx.side.as_ref().and_then(|s| {
                s.analyses.iter().find_map(|a| match a {
                    crate::AnalysisSpec::Tran { stop, max_step, .. } => Some((*stop, *max_step)),
                    _ => None,
                })
            })
        })
}

/// The transient the saved `thd` / `thdn` measurements need when the circuit saves no transient setup: the
/// tools' own `measure::fourier_need` rule, so a report and `bspice test` size the same run. A bad Fourier definition is
/// the measurement row's note, not a report error, so an `Err` is treated as "no sizing".
fn fourier_need_of(cx: &Ctx) -> Option<measure::FourierNeed> {
    measure::fourier_need(&cx.defs).ok().flatten()
}

pub fn tran_cfg(cx: &Ctx) -> Option<(f64, f64)> {
    saved_tran(cx)
        .or_else(|| fourier_need_of(cx).map(|n| (n.stop, n.max_step)))
        .or(if cx.probes.is_empty() { None } else { Some((1e-3, 1e-6)) })
        .or(if cx.o.run_missing { Some((10e-3, 10e-6)) } else { None })
}

fn saved_ac(cx: &Ctx) -> Option<AcSettings> {
    if let Some(a) = &cx.o.ac {
        return Some(a.clone());
    }
    if let Some(a) = &cx.c.file.sim.ac {
        let source = a.source.clone().or_else(|| first_source(cx.c, &["vsin", "vdc", "vpulse", "isin", "idc"]))?;
        return Some(AcSettings { source, fstart: a.f_start.unwrap_or(1.0), fstop: a.f_stop.unwrap_or(1e6), ppd: a.ppd.unwrap_or(20) });
    }
    cx.side.as_ref().and_then(|s| {
        s.analyses.iter().find_map(|a| match a {
            crate::AnalysisSpec::Ac { source, fstart, fstop, ppd, .. } => Some(AcSettings { source: source.clone(), fstart: *fstart, fstop: *fstop, ppd: *ppd }),
            _ => None,
        })
    })
}

pub fn ac_cfg(cx: &Ctx) -> Option<AcSettings> {
    saved_ac(cx).or_else(|| {
        if !cx.o.run_missing {
            return None;
        }
        first_source(cx.c, &["vsin", "vdc", "vpulse", "isin", "idc"]).map(|source| AcSettings { source, fstart: 1.0, fstop: 1e6, ppd: 20 })
    })
}

pub struct DcCfg {
    pub source: String,
    pub start: f64,
    pub stop: f64,
    pub step: f64,
}

fn dc_from(cx: &Ctx, v: Option<Value>) -> Option<DcCfg> {
    let source_default = || first_source(cx.c, &["vdc", "idc"]);
    let (source, start, stop, step) = match &v {
        Some(v) => (jstr(v, "source").or_else(source_default)?, jnum(v, "start"), jnum(v, "stop"), jnum(v, "step")),
        None => (source_default()?, None, None, None),
    };
    let nominal = cx.c.parts.iter().find(|p| p.id == source).map(|p| p.num("v", p.num("i", 0.0))).unwrap_or(0.0);
    let start = start.unwrap_or(0.0);
    let stop = stop.unwrap_or(if nominal.abs() > 0.0 { 2.0 * nominal } else { 12.0 });
    let step = step.unwrap_or((stop - start) / 200.0);
    (step != 0.0 && step.is_finite() && (stop - start) / step > 0.0).then_some(DcCfg { source, start, stop, step })
}

pub fn dc_cfg(cx: &Ctx) -> Option<DcCfg> {
    match block(cx.c, "dc") {
        Some(v) => dc_from(cx, Some(v)),
        None if cx.o.run_missing => dc_from(cx, None),
        None => None,
    }
}

/// Whether an analysis counts as run: the app's session when the caller sent one, else a saved setup, else `run_missing`.
pub fn avail(cx: &Ctx, kind: &str) -> bool {
    let saved = match kind {
        "tran" => saved_tran(cx).is_some() || !cx.probes.is_empty() || fourier_need_of(cx).is_some(),
        "ac" => saved_ac(cx).is_some(),
        "dc" => block(cx.c, "dc").is_some(),
        "step" => block(cx.c, "step").is_some(),
        "tol" => block(cx.c, "tol").is_some(),
        "fft" => block(cx.c, "fft").is_some() || saved_tran(cx).is_some() || !cx.probes.is_empty() || fourier_need_of(cx).is_some(),
        _ => false,
    };
    match &cx.o.ran {
        Some(r) => r.iter().any(|k| k == kind) || (kind == "fft" && r.iter().any(|k| k == "tran")) || cx.o.run_missing,
        None => saved || cx.o.run_missing,
    }
}

// ------------------------------------------------------------------------------------------------ measurements

pub fn is_ac_kind(kind: &str) -> bool {
    measure::KINDS.iter().any(|(k, w)| *k == kind && *w == "ac")
}

/// The saved measurements that fit a run of this base kind.
pub fn applicable(defs: &[MeasureDef], base: &str) -> Vec<MeasureDef> {
    defs.iter().filter(|d| is_ac_kind(&d.kind) == (base == "ac")).cloned().collect()
}

/// Measurements for a tolerance or step analysis when the circuit has none: the final value of the first signals, or the
/// -3 dB frequency and a mid-band gain of the first AC signal (as the app does).
pub fn auto_defs(base: &str, names: &[String], f_mid: Option<f64>) -> Vec<MeasureDef> {
    let mk = |name: String, kind: &str, signal: &str, at: Option<f64>| MeasureDef { name, kind: kind.into(), signal: signal.into(), at, ..Default::default() };
    if base == "ac" {
        let Some(s) = names.first() else { return vec![] };
        let mut v = vec![mk(format!("{s} -3 dB frequency"), "bw3db", s, None)];
        if let Some(f) = f_mid {
            v.push(mk(format!("{s} gain at {} Hz", crate::report_html::sig4(f)), "gain", s, Some(f)));
        }
        return v;
    }
    names.iter().take(3).map(|s| mk(if base == "op" { s.clone() } else { format!("{s} final") }, if base == "op" { "value" } else { "final" }, s, None)).collect()
}

/// Series named after the probes, so a measurement can say "V out" as it can in the app.
pub fn add_probe_series(w: &mut Waves, probes: &[Probe]) {
    for p in probes {
        if w.series.iter().any(|s| s.name.eq_ignore_ascii_case(&p.label)) {
            continue;
        }
        if let Some(v) = crate::report::probe_values(w, p) {
            w.series.push(bs_engine::types::Series { name: p.label.clone(), unit: p.unit.into(), values: v });
        }
    }
}

fn defs_for_ac(defs: &[MeasureDef], probes: &[Probe]) -> Vec<MeasureDef> {
    defs.iter()
        .map(|d| {
            let mut d = d.clone();
            if let Some(p) = probes.iter().find(|p| p.minus.is_none() && p.label.eq_ignore_ascii_case(d.signal.trim())) {
                d.signal = p.plus.clone();
            }
            d
        })
        .collect()
}

pub fn eval_out(defs: &[MeasureDef], out: &Out, probes: &[Probe]) -> Vec<MeasureResult> {
    match out {
        Out::Ac(_) => measure::eval_all(&defs_for_ac(defs, probes), &out.data()),
        _ => measure::eval_all(defs, &out.data()),
    }
}

// ------------------------------------------------------------------------------------------------ the runs

fn run_diags_of(d: &[Diag]) -> String {
    d.iter().find(|x| x.is_error()).or(d.first()).map(|x| format!("{} {}", x.message, x.fix).trim().to_string()).unwrap_or_else(|| "The run failed.".into())
}

/// `base` with the transient the step itself sized (a frequency step's own stop time and maximum step). Any
/// other base, and a `None` override, keeps the saved or default settings.
fn base_out(cx: &Ctx, c: &Circuit, base: &str, tran: Option<(f64, f64)>) -> Result<(Out, Base), String> {
    let b = base_of(cx, base, tran)?;
    let mut out = tolerance::run_base(c, &b).map_err(|d| run_diags_of(&d))?;
    if let Out::Waves(w) = &mut out {
        add_probe_series(w, &cx.probes);
    }
    Ok((out, b))
}

/// The analysis a tolerance or step run repeats, with the settings of its own tab; `tran` overrides the transient's
/// stop time and maximum step (a frequency step's own sizing).
pub fn base_of(cx: &Ctx, base: &str, tran: Option<(f64, f64)>) -> Result<Base, String> {
    Ok(match base {
        "op" => Base::Op,
        "ac" => {
            let a = saved_ac(cx).or_else(|| first_source(cx.c, &["vsin", "vdc", "vpulse", "isin", "idc"]).map(|source| AcSettings { source, fstart: 1.0, fstop: 1e6, ppd: 20 })).ok_or("The AC analysis needs an input source and the circuit has none.")?;
            Base::Ac { source: a.source, f_start: a.fstart, f_stop: a.fstop, ppd: a.ppd }
        }
        "dc" => {
            let d = dc_from(cx, block(cx.c, "dc")).ok_or("The DC sweep needs a DC voltage or current source and a step that moves from start to stop.")?;
            Base::Dc { source: d.source, start: d.start, stop: d.stop, step: d.step }
        }
        _ => {
            let (stop, max_step) = tran.unwrap_or_else(|| saved_tran(cx).unwrap_or(if cx.probes.is_empty() { (10e-3, 10e-6) } else { (1e-3, 1e-6) }));
            Base::Tran { stop, max_step }
        }
    })
}

fn base_name(s: Option<String>) -> String {
    match s.as_deref().map(|x| x.to_ascii_lowercase()).as_deref() {
        Some("ac") => "ac".into(),
        Some("dc") => "dc".into(),
        Some("op") => "op".into(),
        _ => "tran".into(),
    }
}

/// Names the automatic measurements read: the probes' labels (or the AC probes' series names).
fn signal_names(cx: &Ctx, base: &str) -> Vec<String> {
    if base == "ac" {
        return cx.probes.iter().filter(|p| p.unit == "V" && p.minus.is_none() && p.plus != "0").map(|p| p.plus.clone()).collect();
    }
    cx.probes.iter().map(|p| p.label.clone()).collect()
}

/// Linear resample of y(x) onto `to` (both ascending); the ends hold.
pub fn resample(x: &[f64], y: &[f64], to: &[f64]) -> Vec<f64> {
    let n = x.len().min(y.len());
    let mut out = Vec::with_capacity(to.len());
    let mut j = 0usize;
    for &t in to {
        if n == 0 {
            out.push(f64::NAN);
        } else if t <= x[0] {
            out.push(y[0]);
        } else if t >= x[n - 1] {
            out.push(y[n - 1]);
        } else {
            while j < n - 2 && x[j + 1] < t {
                j += 1;
            }
            let f = (t - x[j]) / (x[j + 1] - x[j]).max(f64::MIN_POSITIVE);
            out.push(y[j] + (y[j + 1] - y[j]) * f);
        }
    }
    out
}

/// About `m` points evenly spread over [x0, x1] (log spaced for an AC sweep).
pub fn grid_of(x: &[f64], m: usize, log: bool) -> Vec<f64> {
    let n = x.len();
    if n == 0 {
        return vec![];
    }
    if n <= m {
        return x.to_vec();
    }
    let (a, b) = (x[0], x[n - 1]);
    (0..m)
        .map(|i| {
            let f = i as f64 / (m - 1) as f64;
            if log && a > 0.0 {
                (a.ln() + (b.ln() - a.ln()) * f).exp()
            } else {
                a + (b - a) * f
            }
        })
        .collect()
}

/// The (x, y) of the signals a tolerance cloud or a step overlay draws, from one run output.
fn out_curves(cx: &Ctx, out: &Out, only: Option<&str>) -> (Vec<f64>, Vec<(String, String, Vec<f64>)>) {
    match out {
        Out::Waves(w) => {
            let mut v = vec![];
            for p in &cx.probes {
                if only.is_some_and(|o| !p.label.eq_ignore_ascii_case(o)) {
                    continue;
                }
                if let Some(s) = w.get(&p.label) {
                    v.push((p.label.clone(), p.unit.to_string(), s.values.clone()));
                }
            }
            (w.t.clone(), v)
        }
        Out::Ac(a) => {
            let names = signal_names(cx, "ac");
            let mut v = vec![];
            for s in &a.series {
                let label = cx.probes.iter().find(|p| p.plus == s.name).map(|p| p.label.clone()).unwrap_or_else(|| s.name.clone());
                if only.is_some_and(|o| !label.eq_ignore_ascii_case(o) && !s.name.eq_ignore_ascii_case(o)) {
                    continue;
                }
                if (names.is_empty() && v.len() < 2) || names.contains(&s.name) {
                    v.push((label, "dB".to_string(), s.mag_db.clone()));
                }
            }
            (a.f.clone(), v)
        }
        Out::Op(_) => (vec![], vec![]),
    }
}

/// Step labels the app's progress bar shows (report_progress).
pub const STEP_OP: &str = "Operating point";
pub const STEP_TRAN: &str = "Transient";
pub const STEP_AC: &str = "AC analysis";
pub const STEP_DC: &str = "DC sweep";
pub const STEP_STEP: &str = "Parameter step";
pub const STEP_TOL: &str = "Tolerance analysis";
pub const STEP_FFT: &str = "Spectrum";
pub const STEP_WRITE: &str = "Writing the report";

pub fn run_all(cx: &mut Ctx) {
    use crate::report_progress as prog;
    let o = cx.o;
    let want = |id: &str| o.wants(id);
    let need_tran = avail(cx, "tran") && (want("tran") || want("spectrum") || want("summary") || want("derate"));
    let need_ac = avail(cx, "ac") && (want("ac") || want("summary"));
    let need_dc = avail(cx, "dc") && (want("dc") || want("summary"));
    let need_step = want("step") && avail(cx, "step");
    let need_tol = avail(cx, "tol") && (want("tol") || want("summary"));
    let need_fft = want("spectrum") && avail(cx, "fft");
    if prog::active() {
        let mut plan = vec![STEP_OP];
        for (on, l) in [(need_tran, STEP_TRAN), (need_ac, STEP_AC), (need_dc, STEP_DC), (need_step, STEP_STEP), (need_tol, STEP_TOL), (need_fft, STEP_FFT)] {
            if on && !cx.has_err {
                plan.push(l);
            }
        }
        plan.push(STEP_WRITE);
        prog::plan(plan);
    }
    // operating point: the base of the parts table, the DC tables and the overstress check
    prog::stage(STEP_OP);
    if !cx.has_err {
        match analysis::op_with(cx.c, &cx.so) {
            Ok(op) => {
                cx.run_diags.extend(op.diags.iter().cloned());
                cx.op = Some(op);
            }
            Err(d) => {
                cx.run_diags.extend(d.iter().cloned());
                cx.note("dc", true, "The operating point", run_diags_of(&d));
            }
        }
    }
    if cx.has_err {
        return;
    }
    // transient
    if prog::stop_now() {
        return;
    }
    if need_tran {
        prog::stage(STEP_TRAN);
        if let Some((stop, ms)) = tran_cfg(cx) {
            match analysis::tran_with(cx.c, stop, ms, &cx.so) {
                Ok(mut w) => {
                    cx.run_diags.extend(w.diags.iter().cloned());
                    add_probe_series(&mut w, &cx.probes);
                    cx.tran = Some(TranRun { stop, max_step: ms, w });
                }
                Err(d) => {
                    cx.note("tran", true, "The transient", run_diags_of(&d));
                    cx.run_diags.extend(d);
                }
            }
        }
    } else if want("tran") {
        cx.note("tran", false, "The transient", "Run a transient first, or tick \"run what is missing\".");
    }
    // AC
    if prog::stop_now() {
        return;
    }
    if need_ac {
        prog::stage(STEP_AC);
        match ac_cfg(cx) {
            Some(a) => match analysis::ac_with(cx.c, &a.source, a.fstart, a.fstop, a.ppd, &cx.so) {
                Ok(r) => {
                    cx.run_diags.extend(r.diags.iter().cloned());
                    cx.ac = Some(AcRun { s: a, r });
                }
                Err(d) => {
                    cx.note("ac", true, "The AC analysis", run_diags_of(&d));
                    cx.run_diags.extend(d);
                }
            },
            None => cx.note("ac", false, "The AC analysis", "The circuit has no input source. Add one or set the AC input in the simulation setup."),
        }
    } else if want("ac") {
        cx.note("ac", false, "The AC analysis", "Run an AC sweep first, or tick \"run what is missing\".");
    }
    // DC sweep
    if prog::stop_now() {
        return;
    }
    if need_dc {
        prog::stage(STEP_DC);
        match dc_cfg(cx) {
            Some(d) => match analysis::dc_sweep_with(cx.c, &d.source, d.start, d.stop, d.step, &cx.so) {
                Ok(mut w) => {
                    cx.run_diags.extend(w.diags.iter().cloned());
                    add_probe_series(&mut w, &cx.probes);
                    cx.dc = Some(DcRun { source: d.source, start: d.start, stop: d.stop, step: d.step, w });
                }
                Err(dg) => {
                    cx.note("dc", true, "The DC sweep", run_diags_of(&dg));
                    cx.run_diags.extend(dg);
                }
            },
            None => cx.note("dc", false, "The DC sweep", "The circuit has no DC source to sweep, or the sweep range is not valid."),
        }
    } else if want("dc") {
        cx.note("dc", false, "The DC sweep", "Run a DC sweep first, or tick \"run what is missing\". The operating point below needs no sweep.");
    }
    // parameter step
    if prog::stop_now() {
        return;
    }
    if want("step") {
        if need_step {
            prog::stage(STEP_STEP);
            run_step(cx);
        } else {
            cx.note("step", false, "The parameter step", "Run a parameter step first, or tick \"run what is missing\".");
        }
    }
    // tolerance
    if prog::stop_now() {
        return;
    }
    if need_tol {
        prog::stage(STEP_TOL);
        run_tol(cx);
    } else if want("tol") {
        cx.note("tol", false, "The tolerance analysis", "Run a tolerance analysis first, or tick \"run what is missing\".");
    }
    // named measurements on the runs that exist (before the spectrum, so its coherent line reads them)
    let defs = cx.defs.clone();
    for d in defs {
        let (res, on, guards, detail) = if is_ac_kind(&d.kind) {
            (cx.ac.as_ref().map(|a| measure::eval(&defs_for_ac(std::slice::from_ref(&d), &cx.probes)[0], &Data::Ac(&a.r))), "AC", Vec::new(), None)
        } else if let (true, Some(op)) = (d.kind == "value" && d.at.is_none(), &cx.op) {
            // a value with no time is an operating-point value: a transient would only ask for the time
            let (r, ds, det) = measure::eval_with_detail(&d, &Data::Op(op));
            (Some(r), "operating point", ds, det)
        } else if let Some(t) = &cx.tran {
            let (r, ds, det) = measure::eval_with_detail(&d, &Data::Waves(&t.w));
            (Some(r), "transient", ds, det)
        } else if let Some(s) = &cx.dc {
            let (r, ds, det) = measure::eval_with_detail(&d, &Data::Waves(&s.w));
            (Some(r), "DC sweep", ds, det)
        } else if let Some(op) = &cx.op {
            let (r, ds, det) = measure::eval_with_detail(&d, &Data::Op(op));
            (Some(r), "operating point", ds, det)
        } else {
            (None, "not run", Vec::new(), None)
        };
        // The Fourier guards (W_FOUR_WINDOW, W_FOUR_STEP) also go to the Diagnostics section: the measurement table
        // shows the note, and Diagnostics needs the code and the one-click `apply` beside every other run diagnostic.
        cx.run_diags.extend(guards);
        cx.meas.push(MeasRow { def: d, result: res, on, detail });
    }
    // spectrum
    if prog::stop_now() {
        return;
    }
    if want("spectrum") {
        if cx.tran.is_some() && need_fft {
            prog::stage(STEP_FFT);
            run_fft(cx);
        } else if avail(cx, "fft") {
            if !cx.msgs.contains_key("tran") {
                cx.note("spectrum", false, "The spectrum", "It needs a transient result, and none was available.");
            } else {
                cx.note("spectrum", false, "The spectrum", "It needs a transient result, which did not run.");
            }
        } else {
            cx.note("spectrum", false, "The spectrum", "Open the FFT first, or tick \"run what is missing\".");
        }
    }
}

// ------------------------------------------------------------------------------------------------ parameter step

pub fn parse_values(text: &str) -> Vec<f64> {
    text.split(|c: char| c == ',' || c == ';' || c.is_whitespace()).filter(|s| !s.is_empty()).filter_map(bs_engine::params::parse_value).filter(|v| v.is_finite()).take(12).collect()
}

/// A number as the app's step labels show it (up to 4 significant digits).
pub(crate) fn num_label(v: f64) -> String {
    let x: f64 = format!("{v:.3e}").parse().unwrap_or(v);
    format!("{x}")
}

/// The circuits of a temperature step or the corners (the step setup's `mode`), each labelled as the app labels it.
/// Err: why the setup cannot run.
fn temp_runs(cx: &Ctx, get: &dyn Fn(&str) -> Option<String>, corners: bool) -> Result<(Vec<(String, f64, Circuit)>, String, String), String> {
    let temps = parse_values(&get("temps").unwrap_or_else(|| "-40, 25, 85".into()));
    let temps: Vec<f64> = match get("temps") {
        Some(t) if t.to_ascii_lowercase().contains(" to ") => {
            let w: Vec<&str> = t.split_whitespace().collect();
            let n = |s: &str| bs_engine::params::parse_value(s.trim_end_matches("°C"));
            match (w.len(), w.first().and_then(|s| n(s)), w.get(2).and_then(|s| n(s)), w.get(4).and_then(|s| n(s))) {
                (5, Some(a), Some(b), Some(s)) if s > 0.0 => {
                    let k = ((b - a).abs() / s + 1e-9).floor() as usize + 1;
                    (0..k.min(12)).map(|i| a + (if b >= a { 1.0 } else { -1.0 }) * i as f64 * s).collect()
                }
                _ => return Err(format!("The temperatures \"{t}\" are not a list or a range. Write -40 to 125 step 25.")),
            }
        }
        _ => temps,
    };
    if temps.is_empty() || temps.iter().any(|t| !(-273.0..=1000.0).contains(t)) {
        return Err("The step setup has no usable temperatures. Write degrees C: -40, 25, 85.".into());
    }
    if !corners {
        return Ok((temps.iter().map(|&t| (format!("{} °C", num_label(t)), t, bs_engine::temperature::at(cx.c, t))).collect(), String::new(), String::new()));
    }
    let sup = get("supply").filter(|s| !s.trim().is_empty());
    let src = match &sup {
        Some(s) => s.split('.').next().unwrap_or(s).trim().to_string(),
        None => cx.c.parts.iter().find(|p| matches!(p.kind.as_str(), "vdc" | "battery")).map(|p| p.id.clone()).ok_or("Corners vary a supply, and the circuit has no DC source.")?,
    };
    let part = cx.c.parts.iter().find(|p| p.id == src).ok_or_else(|| format!("The supply {src} is not a part of the circuit."))?;
    let key = sup.as_deref().and_then(|s| s.split_once('.')).map(|(_, k)| k.to_string()).unwrap_or_else(|| match part.kind.as_str() {
        "idc" => "i".into(),
        "vsin" | "isin" => "dc".into(),
        _ => "v".into(),
    });
    let nominal = part.num(&key, if key == "v" { 5.0 } else { f64::NAN });
    let mut values = parse_values(&get("supplyValues").unwrap_or_default());
    if values.is_empty() && nominal.is_finite() && nominal != 0.0 {
        values = vec![0.9 * nominal, nominal, 1.1 * nominal];
    }
    if values.is_empty() {
        return Err(format!("Give the supply corners: min, nominal, max of {src}."));
    }
    let unit = if key == "i" { "A" } else { "V" };
    let mut out = vec![];
    for &v in &values {
        for &t in &temps {
            let mut c = bs_engine::temperature::at(cx.c, t);
            if let Some(p) = c.parts.iter_mut().find(|p| p.id == src) {
                p.p.insert(key.clone(), serde_json::json!(v));
            }
            out.push((format!("{src} {} {unit}, {} °C", num_label(v), num_label(t)), v, c));
        }
    }
    out.truncate(12);
    Ok((out, src, key))
}

/// The frequency a stepped parameter sets, hertz: `freq`/`fc` are a frequency, `period`/`per` a period whose frequency
/// is `1/value`. `None` for every other key (an amplitude, a resistance, ...), which does not change the THD settings.
pub fn step_freq(key: &str, v: f64) -> Option<f64> {
    match key.trim().to_ascii_lowercase().as_str() {
        "freq" | "fc" => (v.is_finite() && v > 0.0).then_some(v),
        "period" | "per" => (v.is_finite() && v > 0.0).then_some(1.0 / v),
        _ => None,
    }
}

/// The definitions for one run of a frequency step: every `thd` / `thdn` takes the stepped frequency as its fundamental
/// (in a frequency sweep the source's frequency *is* the measurement's f0). Every other kind is unchanged.
pub fn defs_at(defs: &[MeasureDef], f0: f64) -> Vec<MeasureDef> {
    defs.iter()
        .map(|d| {
            if measure::is_fourier_kind(&d.kind) {
                let mut d = d.clone();
                d.f0 = Some(f0);
                d.fund = None;
                d
            } else {
                d.clone()
            }
        })
        .collect()
}

fn run_step(cx: &mut Ctx) {
    let cfg = block(cx.c, "step");
    let get = |k: &str| cfg.as_ref().and_then(|v| jstr(v, k));
    let mode = get("mode").filter(|m| m == "temp" || m == "corners").unwrap_or_else(|| "param".into());
    if mode != "param" {
        return run_temp_step(cx, &get, mode == "corners");
    }
    let param = get("param").or_else(|| cx.c.parts.iter().find(|p| p.kind == "res").map(|p| format!("{}.r", p.id)));
    let Some(param) = param else {
        cx.note("step", false, "The parameter step", "The circuit has no resistor to vary and the step setup names no parameter.");
        return;
    };
    let Some((part, key)) = param.split_once('.') else {
        cx.note("step", true, "The parameter step", format!("The parameter \"{param}\" must be part.key, like R1.r."));
        return;
    };
    if !cx.c.parts.iter().any(|p| p.id == part) {
        cx.note("step", true, "The parameter step", format!("The parameter \"{param}\" names a part the circuit does not have."));
        return;
    }
    let values = parse_values(&get("values").unwrap_or_else(|| "100, 220, 470, 1k, 2.2k".into()));
    if values.is_empty() {
        cx.note("step", true, "The parameter step", "The step setup has no readable values. Separate them by commas: 1k, 2.2k, 4.7k.");
        return;
    }
    let base = base_name(get("base"));
    let only = get("signal");
    let defs_saved = applicable(&cx.defs, &base);
    let (mut defs, mut auto) = (defs_saved, false);
    if defs.is_empty() {
        defs = auto_defs(&base, &signal_names(cx, &base), None);
        auto = true;
    }
    let mut runs = vec![];
    crate::report_progress::runs(values.len());
    for v in &values {
        if crate::report_progress::stop_now() {
            return;
        }
        let mut c = cx.c.clone();
        if let Some(p) = c.parts.iter_mut().find(|p| p.id == part) {
            p.p.insert(key.to_string(), serde_json::json!(*v));
        }
        // A frequency step gets its own stop time and maximum step per run, and its THD definitions follow the
        // stepped frequency. A saved transient that already serves this value (long enough and fine enough) is kept
        // verbatim. One that cannot serve it keeps its stop time as the settling floor (the circuit settled as far as the
        // base run did; the measurement's 4-period window alone would catch a slow start-up as distortion) and takes the
        // measurement's own maximum step; the report shows the generated values beside the run.
        let stepped = step_freq(key, *v).filter(|_| base == "tran");
        let (run_defs, tran) = match stepped {
            Some(f0) => {
                let ds = defs_at(&defs, f0);
                let sized = measure::fourier_need(&ds).ok().flatten().and_then(|n| {
                    let serves = saved_tran(cx).is_some_and(|(stop, ms)| stop >= n.stop - 1e-12 * n.stop && ms <= n.max_step * (1.0 + 1e-9));
                    if serves {
                        return None;
                    }
                    let stop = saved_tran(cx).map_or(n.stop, |(stop, _)| stop.max(n.stop));
                    Some((stop, n.max_step))
                });
                (ds, sized)
            }
            None => (defs.clone(), None),
        };
        let label = match (stepped, tran) {
            (Some(f0), Some((stop, ms))) => format!("{part}.{key} = {} ({} Hz, stop {}, max step {})", num_label(*v), num_label(f0), crate::report_html::q(stop, "s"), crate::report_html::q(ms, "s")),
            _ => format!("{part}.{key} = {}", num_label(*v)),
        };
        match base_out(cx, &c, &base, tran) {
            Ok((out, _)) => {
                let measures = eval_out(&run_defs, &out, &cx.probes);
                let (x, cs) = out_curves(cx, &out, only.as_deref());
                let curves = cs
                    .into_iter()
                    .map(|(label, unit, y)| {
                        let (dx, dy) = crate::compare::decimate(&x, &[&y], 500);
                        Curve { label, unit, x: dx, y: dy.into_iter().next().unwrap_or_default() }
                    })
                    .collect();
                runs.push(StepOne { value: *v, label, curves, measures, error: None, tran });
            }
            Err(e) => runs.push(StepOne { value: *v, label, curves: vec![], measures: vec![], error: Some(e), tran }),
        }
        if crate::report_progress::active() {
            crate::report_progress::run_done();
        }
    }
    let (x_unit, x_log, y_unit) = match base.as_str() {
        "ac" => ("Hz", true, "dB"),
        "dc" => ("V", false, "V"),
        _ => ("s", false, "V"),
    };
    cx.step = Some(StepRun { mode: "param".into(), part: part.to_string(), key: key.to_string(), base, runs, defs, auto_defs: auto, x_unit, x_log, y_unit });
}

/// A temperature step or the corners of supply and temperature (the step setup's `mode`): one run per circuit, each
/// labelled ("85 °C", "VIN 10.8 V, -40 °C"), drawn and measured as a parameter step's values are.
fn run_temp_step(cx: &mut Ctx, get: &dyn Fn(&str) -> Option<String>, corners: bool) {
    let (plan, part, key) = match temp_runs(cx, get, corners) {
        Ok(p) => p,
        Err(e) => {
            cx.note("step", true, "The temperature step", e);
            return;
        }
    };
    let base = base_name(get("base"));
    let only = get("signal");
    let mut defs = applicable(&cx.defs, &base);
    let mut auto = false;
    if defs.is_empty() {
        defs = auto_defs(&base, &signal_names(cx, &base), None);
        auto = true;
    }
    let mut runs = vec![];
    crate::report_progress::runs(plan.len());
    for (label, v, c) in &plan {
        if crate::report_progress::stop_now() {
            return;
        }
        match base_out(cx, c, &base, None) {
            Ok((out, _)) => {
                let measures = eval_out(&defs, &out, &cx.probes);
                let (x, cs) = out_curves(cx, &out, only.as_deref());
                let curves = cs
                    .into_iter()
                    .map(|(label, unit, y)| {
                        let (dx, dy) = crate::compare::decimate(&x, &[&y], 500);
                        Curve { label, unit, x: dx, y: dy.into_iter().next().unwrap_or_default() }
                    })
                    .collect();
                runs.push(StepOne { value: *v, label: label.clone(), curves, measures, error: None, tran: None });
            }
            Err(e) => runs.push(StepOne { value: *v, label: label.clone(), curves: vec![], measures: vec![], error: Some(e), tran: None }),
        }
        if crate::report_progress::active() {
            crate::report_progress::run_done();
        }
    }
    let (x_unit, x_log, y_unit) = match base.as_str() {
        "ac" => ("Hz", true, "dB"),
        "dc" => ("V", false, "V"),
        _ => ("s", false, "V"),
    };
    cx.step = Some(StepRun { mode: if corners { "corners" } else { "temp" }.into(), part, key, base, runs, defs, auto_defs: auto, x_unit, x_log, y_unit });
}

// ------------------------------------------------------------------------------------------------ tolerance

fn run_tol(cx: &mut Ctx) {
    let cfg = block(cx.c, "tol");
    let get = |k: &str| cfg.as_ref().and_then(|v| jstr(v, k));
    let base_s = base_name(get("base"));
    let mode = match get("mode").as_deref() {
        Some("worst") => Mode::Worst,
        _ => Mode::Mc,
    };
    let n = cfg.as_ref().and_then(|v| jnum(v, "runs")).unwrap_or(200.0).clamp(1.0, tolerance::MAX_RUNS as f64) as usize;
    let seed = cfg.as_ref().and_then(|v| jnum(v, "seed")).unwrap_or(1.0).max(0.0) as u64;
    let parts = tolerance::tol_parts(cx.c);
    if parts.is_empty() {
        cx.note("tol", false, "The tolerance analysis", "No part has a tolerance. Set one in a part's properties.");
        return;
    }
    let base = match base_of(cx, &base_s, None) {
        Ok(b) => b,
        Err(e) => {
            cx.note("tol", true, "The tolerance analysis", e);
            return;
        }
    };
    // what the runs are judged by
    let mut defs = applicable(&cx.defs, &base_s);
    let mut auto = false;
    if defs.is_empty() {
        let f_mid = match &base {
            Base::Ac { f_start, f_stop, .. } => Some((f_start * f_stop).sqrt()),
            _ => None,
        };
        defs = auto_defs(&base_s, &signal_names(cx, &base_s), f_mid);
        auto = true;
    }
    let metric = get("metric").and_then(|m| defs.iter().position(|d| d.name.eq_ignore_ascii_case(&m))).unwrap_or(0);
    let probes = &cx.probes;
    // the app's report: count the runs for its bar, and after Cancel skip the runs not started yet
    let track = crate::report_progress::active();
    let one = |values: Vec<f64>| -> (RunResult, Out) {
        if track && crate::report_progress::cancelled() {
            return (RunResult { values, measures: vec![], out: None, error: Some(crate::report_progress::CANCELLED.into()) }, Out::Op(OpResult::default()));
        }
        let cc = tolerance::apply(cx.c, &parts, &values);
        match tolerance::run_base(&cc, &base) {
            Ok(mut out) => {
                if let Out::Waves(w) = &mut out {
                    add_probe_series(w, probes);
                }
                let measures = eval_out(&defs, &out, probes);
                (RunResult { values, measures, out: None, error: None }, out)
            }
            Err(d) => {
                let msg = run_diags_of(&d);
                let measures = defs.iter().map(|m| MeasureResult { name: m.name.clone(), kind: m.kind.clone(), value: None, unit: String::new(), pass: measure::verdict(None, m.min, m.max), min: m.min, max: m.max, note: Some(msg.clone()) , phase: None }).collect();
                (RunResult { values, measures, out: None, error: Some(msg) }, Out::Op(OpResult::default()))
            }
        }
    };
    let (nominal, nominal_out) = one(parts.iter().map(|p| p.nominal).collect());
    if let Some(e) = &nominal.error {
        cx.note("tol", true, "The tolerance analysis", format!("The nominal run failed, so there is nothing to compare: {e}"));
        return;
    }
    let (x, nom_curves) = out_curves(cx, &nominal_out, None);
    let log = matches!(base, Base::Ac { .. });
    let grid = grid_of(&x, 300, log);
    let nom_on_grid: Vec<(String, String, Vec<f64>)> = nom_curves.iter().map(|(l, u, y)| (l.clone(), u.clone(), resample(&x, y, &grid))).collect();
    let jobs = |len: usize| bs_engine::threads::for_jobs(len).min(tolerance::MAX_JOBS);
    // The pool runs under this builder thread's run_state owner, so a task that began the report (an MCP `get_report`
    // task) stops the runs it spread out with `cancel_of`, not only the step on its own thread. Owner 0 (the CLI, a plain
    // call, the app's untracked build) is `threads::map_n` exactly.
    let owner = analysis::run_state::owner_on_this_thread();
    // every run keeps its measurements; only about 200 keep their curves (the cloud plot)
    let run_plan = |plan: Vec<Vec<f64>>, keep_curves: bool| -> Vec<(RunResult, Vec<Vec<f64>>)> {
        let stride = (plan.len() / 200).max(1);
        let items: Vec<(usize, Vec<f64>)> = plan.into_iter().enumerate().collect();
        crate::report_progress::runs(items.len());
        bs_engine::threads::map_n_owned(owner, &items, jobs(items.len()), |(i, v)| {
            let (r, out) = one(v.clone());
            if track {
                crate::report_progress::run_done();
            }
            let curves = if keep_curves && r.error.is_none() && i % stride == 0 {
                let (rx, cs) = out_curves(cx, &out, None);
                cs.iter().map(|(_, _, y)| resample(&rx, y, &grid)).collect()
            } else {
                vec![]
            };
            (r, curves)
        })
    };
    let mut kept: Vec<Vec<Vec<f64>>> = vec![];
    let mut corners = None;
    let runs: Vec<RunResult> = match mode {
        Mode::Mc => {
            let res = run_plan(tolerance::plan_mc(&parts, n, seed), true);
            res.into_iter().map(|(r, c)| {
                if !c.is_empty() {
                    kept.push(c);
                }
                r
            }).collect()
        }
        Mode::Worst if parts.len() <= tolerance::WC_FULL_MAX => {
            corners = Some("all");
            let res = run_plan(tolerance::plan_corners(&parts), true);
            res.into_iter().map(|(r, c)| {
                if !c.is_empty() {
                    kept.push(c);
                }
                r
            }).collect()
        }
        Mode::Worst => {
            corners = Some("ordered");
            if defs.is_empty() {
                cx.note("tol", true, "The tolerance analysis", format!("Worst case with {} toleranced parts needs a measurement. Add one, like the output's final value.", parts.len()));
                return;
            }
            let m = metric.min(defs.len() - 1);
            let mut runs: Vec<RunResult> = run_plan(tolerance::plan_oat(&parts), false).into_iter().map(|x| x.0).collect();
            // a cancelled run has no measurements to order the corners by
            if crate::report_progress::stop_now() {
                return;
            }
            let effect: Vec<f64> = (0..parts.len())
                .map(|i| match (runs[2 * i + 1].measures[m].value, runs[2 * i].measures[m].value) {
                    (Some(h), Some(l)) => h - l,
                    _ => 0.0,
                })
                .collect();
            for (r, c) in run_plan(tolerance::plan_nested(&parts, &effect), true) {
                if !c.is_empty() {
                    kept.push(c);
                }
                runs.push(r);
            }
            runs
        }
    };
    if crate::report_progress::stop_now() {
        return;
    }
    let rep = tolerance::summarize(parts, mode, nominal, runs, &defs);
    let clouds: Vec<Cloud> = nom_on_grid
        .iter()
        .enumerate()
        .map(|(si, (name, unit, y))| Cloud { name: name.clone(), unit: unit.clone(), nominal: y.clone(), runs: kept.iter().filter_map(|c| c.get(si).cloned()).collect() })
        .collect();
    let (x_unit, x_log) = match base {
        Base::Ac { .. } => ("Hz", true),
        Base::Dc { .. } => ("V", false),
        _ => ("s", false),
    };
    cx.tol = Some(TolOut { rep, base: base_s, n: if mode == Mode::Mc { n } else { 0 }, seed, defs, auto_defs: auto, x: grid, x_unit, x_log, clouds, corners });
}

// ------------------------------------------------------------------------------------------------ spectrum

fn run_fft(cx: &mut Ctx) {
    let cfg = block(cx.c, "fft");
    let get = |k: &str| cfg.as_ref().and_then(|v| jstr(v, k));
    let Some(t) = &cx.tran else { return };
    let want = cx.o.fft_probe.clone().or_else(|| get("signal"));
    let probe = match &want {
        Some(l) => cx.probes.iter().find(|p| p.label.eq_ignore_ascii_case(l)),
        None => cx.probes.first(),
    };
    let Some(p) = probe else {
        let why = if cx.probes.is_empty() { "The circuit has no probes. Place a probe on the signal to analyse.".to_string() } else { format!("There is no probe \"{}\". Probes: {}.", want.unwrap_or_default(), cx.probes.iter().map(|p| p.label.as_str()).collect::<Vec<_>>().join(", ")) };
        cx.note("spectrum", false, "The spectrum", why);
        return;
    };
    let Some(y) = crate::report::probe_values(&t.w, p) else { return };
    let window = spectrum::window_id(&cx.o.fft_window.clone().or_else(|| get("window")).unwrap_or_else(|| "hann".into()));
    let points = cfg.as_ref().and_then(|v| jnum(v, "points")).unwrap_or(65536.0).clamp(16.0, spectrum::FFT_CAP as f64) as usize;
    let from = cfg.as_ref().and_then(|v| jnum(v, "from")).unwrap_or(0.1).min(t.stop * 0.5).max(0.0);
    let k0 = t.w.t.partition_point(|&x| x < from);
    if t.w.t.len() - k0.min(t.w.t.len()) < 16 {
        cx.note("spectrum", true, "The spectrum", "Not enough data for an FFT. Use a longer stop time or an earlier \"use data from\" time.");
        return;
    }
    let (u, dt) = spectrum::uniform_grid(&t.w.t[k0..], &y[k0..], points, spectrum::FFT_CAP);
    let sp = spectrum::spectrum_of(&u, dt, window);
    let dist = spectrum::distortion(&sp.amp, sp.df, sp.enbw, spectrum::lobe_of(window), 9);
    // The coherent measurement beside the windowed FFT. The one on the FFT's own signal wins; else the first
    // readable Fourier measurement, named with its signal, so the two figures are never printed without their labels.
    let same_signal = |s: &str| {
        let n = s.trim();
        n.eq_ignore_ascii_case(&p.label) || n.eq_ignore_ascii_case(&p.plus) || n.eq_ignore_ascii_case(&format!("V({})", p.plus))
    };
    let readable = |m: &&MeasRow| measure::is_fourier_kind(&m.def.kind) && m.result.as_ref().is_some_and(|r| r.value.is_some());
    let pick = cx.meas.iter().filter(readable).find(|m| same_signal(&m.def.signal)).or_else(|| cx.meas.iter().filter(readable).next());
    let coherent = pick.and_then(|m| {
        m.result.as_ref().map(|r| Coherent { name: m.def.name.clone(), kind: m.def.kind.clone(), signal: m.def.signal.clone(), f0: m.def.f0, value: r.value.unwrap_or_default(), unit: r.unit.clone(), pass: r.pass })
    });
    cx.fft = Some(FftRun { signal: p.label.clone(), unit: p.unit.to_string(), window, points: u.len(), from: t.w.t[k0], to: *t.w.t.last().unwrap_or(&0.0), sp, dist, coherent });
}

#[cfg(test)]
mod tests {
    use crate::report::{build, ReportOptions};

    /// A 1 kHz ±1 V square into 1 k with one saved `thd` measurement (`max 100`, so a biased value still passes), and
    /// the transient setup the report runs.
    fn square(stop: f64, max_step: f64) -> String {
        serde_json::json!({
            "bsc": 1, "name": "square",
            "parts": [
                {"id": "V1", "type": "vpulse", "pins": [[0, 0], [0, 10]],
                 "p": {"v1": -1, "v2": 1, "delay": 0, "rise": 20e-9, "fall": 20e-9, "width": 0.5e-3, "period": 1e-3}},
                {"id": "R1", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
                {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
            "wires": [[0, 0, 10, 0], [10, 10, 0, 10]],
            "labels": [{"name": "OUT", "at": [10, 0]}],
            "probes": [],
            "measurements": [{"name": "THD out", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9, "max": 100}],
            "sim": {"simulate": {"stop": stop, "maxStep": max_step}}
        })
        .to_string()
    }

    /// Only the sections this needs: the transient (which evaluates the measurements) and Diagnostics.
    fn opts() -> ReportOptions {
        ReportOptions { sections: Some(vec!["tran".into(), "diagnostics".into()]), ..Default::default() }
    }

    /// H3: the report's Diagnostics section lists the Fourier guards. The measurement table already shows a guard's
    /// text under the row; Diagnostics is where the code, the message and the one-click fix of every run diagnostic
    /// live, so the guard must arrive there too (`run_diags`). Before the fix the page held the note but not the code.
    #[test]
    fn the_report_diagnostics_list_the_fourier_guards() {
        // 5 ms at a 20 µs step: the value exists (about 0.04 %) but the step is over the 5.56 µs bound
        let html = build(&square(5e-3, 2e-5), "coarse.bsc", &opts()).expect("the coarse report builds");
        assert!(html.contains("id=\"diagnostics\""), "the diagnostics section is in the page");
        assert!(html.contains("W_FOUR_STEP"), "the coarse-step guard is listed in Diagnostics");
        assert!(html.contains("Set the transient maximum step to 0.000005555555555555556 s or less."), "with its fix");
        // 0.8 ms cannot reach the 1 ms window: the window guard is listed, and the row says the value is missing
        let html = build(&square(0.8e-3, 2e-5), "short.bsc", &opts()).expect("the short report builds");
        assert!(html.contains("W_FOUR_WINDOW"), "the window guard is listed in Diagnostics");
        assert!(html.contains("must reach 0.001 s") && html.contains("set the Simulate stop to 0.001 s"), "with its fix");
    }

    /// The shipped failure-estimate example measures three operating-point currents with `value` and no time. With a
    /// transient in the report they were read from it and failed "Give the time."; they are operating-point values.
    #[test]
    fn a_value_with_no_time_is_read_from_the_operating_point() {
        let doc = include_str!("../../../examples/power-management/high-side-shunt-failure-estimate.bsc");
        let html = build(doc, "high-side-shunt-failure-estimate.bsc", &ReportOptions::default()).expect("the report builds");
        assert!(!html.contains("Give the time."), "a value with no time asks for one");
        for name in ["I load", "I leg 1", "I leg 2"] {
            let i = html.find(&format!("<td>{name}")).unwrap_or_else(|| panic!("{name} row"));
            let row = &html[i..i + html[i..].find("</tr>").unwrap()];
            assert!(row.contains("operating point") && row.contains("PASS"), "{name}: {row}");
        }
    }

    fn sections(ids: &[&str]) -> ReportOptions {
        ReportOptions { sections: Some(ids.iter().map(|s| s.to_string()).collect()), ..Default::default() }
    }

    /// A square at the frequency the step sets, one saved `thd` measurement (`max 100`) and no saved transient: the step
    /// itself has to size every run.
    fn square_step() -> String {
        serde_json::json!({
            "bsc": 1, "name": "sweep",
            "parts": [
                {"id": "V1", "type": "vsquare", "pins": [[0, 0], [0, 10]], "p": {"vlo": -1, "vhi": 1, "freq": 1000, "rise": 1e-9, "fall": 1e-9}},
                {"id": "R1", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
                {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
            "wires": [[0, 0, 10, 0], [10, 10, 0, 10]],
            "labels": [{"name": "OUT", "at": [10, 0]}],
            "probes": [],
            "measurements": [{"name": "THD out", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9, "max": 100}],
            "sim": {"step": {"mode": "param", "param": "V1.freq", "values": "100, 1k, 10k", "base": "tran"}}
        })
        .to_string()
    }

    /// A frequency step gets its own stop time and maximum step per run, and the report shows the generated
    /// values beside the run. 100 Hz needs 40 ms / 12.5 us, 1 kHz 4 ms / 1.25 us, 10 kHz 400 us / 125 ns; before the fix
    /// one saved transient served every value (the 100 Hz window was not reached and the 10 kHz window was coarse).
    #[test]
    fn a_frequency_step_sizes_each_run() {
        let html = build(&square_step(), "sweep.bsc", &sections(&["step", "diagnostics"])).expect("the step report builds");
        assert!(html.contains("stop 40 ms, max step 12.5 \u{b5}s"), "100 Hz needs its own 40 ms: {html}");
        assert!(html.contains("stop 4 ms, max step 1.25 \u{b5}s"), "1 kHz needs 4 ms");
        assert!(html.contains("stop 400 \u{b5}s, max step 125 ns"), "10 kHz needs 400 us");
        // every run was measured: no dashes in the step table and no Fourier guard in Diagnostics
        let step = html.split("id=\"step\"").nth(1).unwrap_or_default();
        assert!(!step.contains('\u{2013}'), "every stepped run has a THD value");
        assert!(!html.contains("W_FOUR_WINDOW") && !html.contains("W_FOUR_STEP"), "a sized sweep raises no Fourier guard");
    }

    /// With the per-run sizing the same square reads the same THD at every frequency (one fixed transient made
    /// the 100 Hz window unreachable and the 10 kHz window coarse); the closed form is 42.9 % for harmonics 1..9.
    #[test]
    fn a_frequency_step_keeps_the_thd_flat() {
        let html = build(&square_step(), "sweep.bsc", &sections(&["step"])).expect("the step report builds");
        let step = html.split("id=\"step\"").nth(1).expect("the step section");
        let mut vals: Vec<f64> = Vec::new();
        for chunk in step.split("<td class=\"n").skip(1) {
            let cell = chunk.split('>').nth(1).unwrap_or_default();
            let num = cell.split(" %").next().unwrap_or_default().trim();
            if let Ok(v) = num.parse::<f64>() {
                vals.push(v);
            }
        }
        assert_eq!(vals.len(), 3, "one THD per stepped frequency: {vals:?}");
        assert!(vals.iter().all(|v| (40.0..50.0).contains(v)), "the square's THD, not a broken window: {vals:?}");
        let (lo, hi) = vals.iter().fold((f64::INFINITY, 0.0f64), |(a, b), &v| (a.min(v), b.max(v)));
        assert!(hi / lo - 1.0 < 0.02, "the same square at every frequency: {vals:?}");
    }

    /// With a saved `thd` measurement and no transient setup, the report sizes its transient from the
    /// measurement (`measure::fourier_need`: 4 ms at 1.25 us at 1 kHz) instead of saying "not run".
    #[test]
    fn the_report_sizes_a_transient_from_a_thd_measurement() {
        let c = serde_json::json!({
            "bsc": 1, "name": "sine",
            "parts": [
                {"id": "V1", "type": "vsin", "pins": [[0, 0], [0, 10]], "p": {"amp": 1, "freq": 1000}},
                {"id": "R1", "type": "res", "pins": [[10, 0], [10, 10]], "p": {"r": 1000}},
                {"id": "G", "type": "gnd", "pins": [[0, 10]]}],
            "wires": [[0, 0, 10, 0], [10, 10, 0, 10]],
            "labels": [{"name": "OUT", "at": [10, 0]}],
            "probes": [],
            "measurements": [{"name": "THD out", "kind": "thd", "signal": "V(OUT)", "f0": 1000, "harmonics": 9, "max": 1}]
        })
        .to_string();
        let html = build(&c, "sine.bsc", &sections(&["summary", "diagnostics"])).expect("the report builds");
        assert!(html.contains("0 to 4 ms, maximum step 1.25 \u{b5}s"), "the transient is sized from the measurement");
        assert!(html.contains("<td class=\"sub\">transient</td>"), "the THD row was read from that transient");
        assert!(!html.contains("W_FOUR_WINDOW"), "a sized run reaches the window");
    }

    /// A saved transient setup is kept verbatim (never silently loosened); the guard says if it is too short.
    #[test]
    fn the_report_keeps_a_saved_transient_verbatim() {
        let html = build(&square(5e-3, 2e-5), "coarse.bsc", &opts()).expect("the report builds");
        assert!(html.contains("0 to 5 ms, maximum step 20 \u{b5}s"), "the saved setup as saved");
        assert!(html.contains("W_FOUR_STEP"), "and its coarse step is reported");
    }
}
