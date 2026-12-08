//! Single-fault FMEA (failure analysis stage 1, plan 3.2): run the base circuit, then every mode the failure-mode
//! table gives for every part, one fault at a time, on a copy of the circuit, and judge each run through the same
//! measurements and PASS/FAIL limits the Tolerance analysis uses.
//!
//! The runner is a sibling of [`crate::tolerance::run`], not a caller of it: the tolerance `Spec` cannot express "a
//! different transform per run". It reuses the same building blocks and the same guarantees:
//!
//! * the thread pool of [`crate::threads`], capped at [`crate::tolerance::MAX_JOBS`] (6), results collected in plan
//!   order, so one thread and six threads give the same report;
//! * `SplitMix64` seeds (`seed`, default 1) are carried and echoed; the fixed transforms and factors make the result
//!   seed-independent, and the field is where a randomised factor would draw from;
//! * the plan is ordered by `rate x share` (descending, stable tie-break part id then mode) before it runs, so a
//!   cancelled run keeps the likely faults (the window cancels by terminating its workers and keeps every finished
//!   run);
//! * the base run comes first: a nominal failure is a refusal for the whole call, never thousands of identical rows;
//! * the circuit and its document are never written: every fault is applied to a copy by
//!   [`crate::failure_modes::apply`].
//!
//! Severity, from the faulted run only (plan 3.2; level 3, destructive cascade, is stage 2 and never produced here):
//!
//! * 0 no effect: every limited measurement PASSes and every measurement moved at most `band` % of nominal;
//! * 1 degraded: all PASS, a measurement moved more than `band` %, or a new `W_OVER_*` warning appeared;
//! * 2 fails spec: any measurement `pass == Some(false)` (a limit on a missing value FAILs);
//! * 4 no solution / unphysical: the faulted circuit cannot be loaded or solved, or a new `W_UNPHYSICAL` warning
//!   appeared. The row keeps `diagnostic`; a run that could not be judged has no values.
//!
//! A mode the part cannot carry (a pin the part does not have, a parameter it does not set, no ESR to raise) is not a
//! severity: the transform never runs, so the row has `severity: None`, keeps the refusal in `diagnostic`, has no
//! measurements, and is counted in [`FmeaSummary::unsupported`]. It is not severity 4 and not a failed run, and it
//! stays in the report so nothing is silently dropped (survey 8.2). Level 4 is kept for a fault that was applied but
//! could not be solved or judged.
//!
//! A measurement without `min`/`max` is reported as "not judged" (`pass: None`); the row still gets its severity from
//! the limited ones. Detector measurements are stage-3 data: `MeasureDef` has no `detector` field in this release, so
//! `detected` is `None` and `detector` is false for every measurement (docs/AGENT_API.md says so).

use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::circuit::{Circuit, Part};
use crate::diag::{codes, Diag, Severity};
use crate::failure_modes::{self, Fault, ModeRow, PartModes};
use crate::measure::{self, MeasureDef, MeasureResult};
use crate::stress;
use crate::threads;
use crate::tolerance::{self, Base, Out, RunResult};

/// Most failure runs one call accepts (the nominal run is one more). A larger plan is refused unless `force`.
pub const MAX_RUNS: usize = 2000;

/// The rating notes the stress module reads (top-level part fields, never `p`: `stress::rating`).
pub const RATING_KEYS: &[&str] = &["prated", "vwork", "iwork", "ifmax", "vrmax", "vmax", "imax", "pmax"];

/// The request of one FMEA run.
#[derive(Clone, Debug)]
pub struct FmeaOptions {
    /// The analysis each run repeats (op, tran, ac, dc).
    pub base: Base,
    /// Random seed, echoed. The shipped transforms are fixed, so it does not move a result today; a randomised drift
    /// factor would draw from it.
    pub seed: u64,
    /// Severity 0/1 threshold: a measurement that moved more than this percent of nominal is "degraded".
    pub band: f64,
    /// Run at most this many faults (the plan is already ordered by rate x share). `None` runs the whole plan.
    pub max_faults: Option<usize>,
    /// Only these transform names ("open", "short", "pin_open", ...); empty = every mode the table gives.
    pub modes: Vec<String>,
    /// Allow a plan over [`MAX_RUNS`].
    pub force: bool,
}

impl Default for FmeaOptions {
    fn default() -> FmeaOptions {
        FmeaOptions { base: Base::Op, seed: 1, band: 1.0, max_faults: None, modes: Vec::new(), force: false }
    }
}

/// Counts over the rows, for the summary line.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct FmeaSummary {
    pub level_0: usize,
    pub level_1: usize,
    pub level_2: usize,
    pub level_4: usize,
    /// Rows whose transform does not apply to the part (no run, no severity): "unsupported", never level 4.
    pub unsupported: usize,
    /// Measurements with no limits (reported as "not judged") over all rows.
    pub not_judged: usize,
    /// New stress warnings (`W_OVER_*`, `W_UNPHYSICAL`) over all rows.
    pub warnings: usize,
    /// Rows whose run could not be judged (severity 4: load error, engine error or a new `W_UNPHYSICAL`).
    pub failed_runs: usize,
}

/// One measurement of one faulted run against the nominal run.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FmeaMeasure {
    pub name: String,
    pub kind: String,
    /// The normal run's value of the same measurement.
    pub nominal: Option<f64>,
    /// The faulted value (`None` when it cannot be measured or the run failed).
    pub value: Option<f64>,
    pub unit: String,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// Some(true) PASS, Some(false) FAIL, None no limits ("not judged").
    pub pass: Option<bool>,
    /// `value - nominal` when both exist.
    pub delta: Option<f64>,
    /// `100 * delta / nominal` when both exist and nominal is not 0.
    pub delta_pct: Option<f64>,
    /// A detector measurement (stage 3). Always false today: `MeasureDef` carries no detector field yet.
    pub detector: bool,
}

/// Why a table row does not fit one part: the `E_PARAM` diagnostic text. A small Display type (not a bare `String`)
/// so the plan keeps a typed error and the lint ratchet stays flat.
#[derive(Clone, Debug)]
struct Refusal(String);

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// One fault of the plan, after a fault row was expanded and ordered.
#[derive(Clone, Debug)]
struct PlannedFault {
    part: String,
    kind: String,
    mode: String,
    pins: Vec<String>,
    share: f64,
    rate_fit: f64,
    source: String,
    /// The transform, or why this row does not fit the part (a refusal row).
    fault: Result<Fault, Refusal>,
}

impl PlannedFault {
    /// Ordering weight: generic rate x share of the kind's failures. Higher runs first.
    fn prior(&self) -> f64 {
        self.rate_fit * self.share
    }
}

/// One row of the FMEA table.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FmeaRow {
    pub part: String,
    pub kind: String,
    pub mode: String,
    /// The expanded pin names of a `pin_open` / `pin_short` row, else empty.
    pub pins: Vec<String>,
    pub share: f64,
    /// Generic rate of the part (FIT, 1e-9/h), the table's when the part sets none. Ordering only.
    pub rate_fit: f64,
    pub source: String,
    /// `Some(0)`, `Some(1)`, `Some(2)` or `Some(4)` (3 is stage 2, never produced); `None` when the transform does
    /// not apply to this part ("unsupported"), with `diagnostic` saying why.
    pub severity: Option<u8>,
    /// Detector measurements: stage 3; `None` ("not set") until `MeasureDef` has the field.
    pub detected: Option<bool>,
    pub measurements: Vec<FmeaMeasure>,
    /// New stress warnings, as "W_OVER_POWER R2" strings.
    pub warnings: Vec<String>,
    /// Why the row has no severity: the transform refusal (unsupported) or the load/engine error (severity 4).
    pub diagnostic: Option<String>,
}

/// The result of one FMEA call.
#[derive(Clone, Debug)]
pub struct FmeaReport {
    pub rows: Vec<FmeaRow>,
    /// The normal run (no fault): the reference values of every measurement.
    pub nominal: RunResult,
    /// Faults the table's rows give for this circuit (before `max_faults`).
    pub faults_planned: usize,
    /// Faults this call attempted (after `max_faults`); one row each, unsupported rows included.
    pub faults_run: usize,
    /// Rows whose run could not be judged (severity 4).
    pub failed_runs: usize,
    /// Rows whose transform does not apply to the part (no run): counted in `summary.unsupported`, not a failed run.
    pub unsupported: usize,
    /// Parts that are not drawing aids (ground symbols, probes, labels).
    pub parts_total: usize,
    /// Parts with at least one failure-mode row.
    pub parts_with_data: usize,
    /// Parts with no failure data, in circuit order (the summary lists them).
    pub no_failure_data: Vec<String>,
    /// Where the failure data came from: "part", "family" or "kind" (a part's own `fm` note wins over its family,
    /// which wins over its kind), and "none" for no failure data.
    pub defaults: BTreeMap<String, usize>,
    /// Parts without any rating note (top-level `prated`, `vmax`, ...): the stress half of severity 1 cannot fire
    /// for them, so a green FMEA of an unrated circuit is not "no risk".
    pub no_rating: Vec<String>,
    pub summary: FmeaSummary,
    /// Seed echoed from the request.
    pub seed: u64,
    /// Wall seconds of the nominal run (for the pre-run estimate; not part of [`report_json`]).
    pub nominal_sec: f64,
}

// ------------------------------------------------------------------------------------------------ the plan

fn diag_text(d: &Diag) -> String {
    let text = format!("{} {}", d.message, d.fix);
    text.trim().to_string()
}

fn first_error(d: &[Diag]) -> Option<String> {
    d.iter().find(|x| x.severity == Severity::Error).map(diag_text)
}

/// The failure-mode rows that do not fit their part still get a row: the diagnostic is the row's reason.
fn row_pins(row: &ModeRow) -> Vec<String> {
    let mut pins = row.pins.clone().unwrap_or_default();
    if pins.is_empty() {
        if let Some(pin) = row.pin.as_ref().filter(|p| !p.trim().is_empty()) {
            pins.push(pin.clone());
        }
    }
    pins
}

fn pin_name(p: &Part, index: usize) -> String {
    crate::params::pin_name_of(p, index)
}

/// The faults of one table row, each with its own pins (a `pin_open` row with three pins gives three runs).
fn expand_row(p: &Part, row: &ModeRow) -> Result<Vec<(Fault, Vec<String>)>, Diag> {
    let faults = failure_modes::faults_for_row(p, row)?;
    Ok(faults
        .into_iter()
        .map(|f| {
            let pins = match &f {
                Fault::PinOpen { pin, .. } => vec![pin_name(p, *pin)],
                Fault::PinShort { a, b, .. } => vec![pin_name(p, *a), pin_name(p, *b)],
                _ => Vec::new(),
            };
            (f, pins)
        })
        .collect())
}

/// The ordered plan: every part the table resolves, each row expanded to its faults, sorted by rate x share.
fn build_plan(c: &Circuit, opts: &FmeaOptions) -> Result<(Vec<PlannedFault>, Vec<PartModes>), Vec<Diag>> {
    if !(opts.band.is_finite() && opts.band >= 0.0) {
        return Err(vec![Diag::error(codes::E_PARAM, format!("The severity band must be a number of percent from 0 up, got {}.", opts.band), "Use for example 1 (1 % of nominal).")]);
    }
    for m in &opts.modes {
        if !failure_modes::KNOWN_TRANSFORMS.contains(&m.as_str()) {
            return Err(vec![Diag::error(
                codes::E_PARAM,
                format!("`{m}` is not a failure mode this engine has."),
                format!("Use one of: {}.", failure_modes::KNOWN_TRANSFORMS.join(", ")),
            )]);
        }
    }
    let resolved = failure_modes::resolve(c);
    let mut plan: Vec<PlannedFault> = Vec::new();
    for pm in &resolved {
        let Some(p) = c.part(&pm.part) else { continue };
        for row in &pm.modes {
            if !opts.modes.is_empty() && !opts.modes.iter().any(|m| m == &row.mode) {
                continue;
            }
            let rate = pm.fit.unwrap_or(1.0);
            match expand_row(p, row) {
                Ok(faults) => {
                    let n = faults.len().max(1) as f64;
                    for (fault, pins) in faults {
                        plan.push(PlannedFault {
                            part: pm.part.clone(),
                            kind: pm.kind.clone(),
                            // the expanded row's mode is the fault's own mode (the table row and the fault agree)
                            mode: fault.mode().to_string(),
                            pins,
                            share: row.share / n,
                            rate_fit: rate,
                            source: row.source.clone(),
                            fault: Ok(fault),
                        });
                    }
                }
                Err(d) => plan.push(PlannedFault {
                    part: pm.part.clone(),
                    kind: pm.kind.clone(),
                    mode: row.mode.clone(),
                    pins: row_pins(row),
                    share: row.share,
                    rate_fit: rate,
                    source: row.source.clone(),
                    fault: Err(Refusal(diag_text(&d))),
                }),
            }
        }
    }
    // rate x share, then a fixed tie-break so one thread and six threads build the same plan. The stable tie-break
    // also makes a cancelled run keep the likely faults in a repeatable order.
    plan.sort_by(|a, b| {
        b.prior()
            .total_cmp(&a.prior())
            .then_with(|| a.part.cmp(&b.part))
            .then_with(|| a.mode.cmp(&b.mode))
            .then_with(|| a.pins.cmp(&b.pins))
    });
    Ok((plan, resolved))
}

// ------------------------------------------------------------------------------------------------ warnings

fn stress_warnings(c: &Circuit, out: &Out) -> Vec<Diag> {
    match out {
        Out::Op(o) => crate::stress::check_op(c, o),
        Out::Waves(w) => crate::stress::check_waves(c, w),
        Out::Ac(_) => Vec::new(),
    }
}

fn warning_key(d: &Diag) -> String {
    let mut parts = d.parts.clone();
    parts.sort();
    format!("{}|{}", d.code, parts.join(","))
}

fn warning_text(d: &Diag) -> String {
    if d.parts.is_empty() {
        d.code.clone()
    } else {
        format!("{} {}", d.code, d.parts.join(","))
    }
}

fn relevant_warning(code: &str) -> bool {
    code.starts_with("W_OVER") || code == codes::W_UNPHYSICAL
}

// ------------------------------------------------------------------------------------------------ one run

struct Outcome {
    measurements: Vec<FmeaMeasure>,
    /// `Some(0|1|2|4)` for a judged or failed run, `None` for a transform that does not apply (unsupported).
    severity: Option<u8>,
    warnings: Vec<String>,
    diagnostic: Option<String>,
}

fn measure_row(def: &MeasureDef, nominal: Option<f64>, r: &MeasureResult) -> FmeaMeasure {
    let delta = match (r.value, nominal) {
        (Some(v), Some(n)) => Some(v - n),
        _ => None,
    };
    let delta_pct = match (delta, nominal) {
        (Some(d), Some(n)) if n != 0.0 && n.is_finite() => Some(100.0 * d / n),
        _ => None,
    };
    FmeaMeasure { name: def.name.clone(), kind: def.kind.clone(), nominal, value: r.value, unit: r.unit.clone(), min: r.min, max: r.max, pass: r.pass, delta, delta_pct, detector: false }
}

/// A measurement that moved more than `band` % of nominal.
fn moved(m: &FmeaMeasure, band: f64) -> bool {
    match (m.value, m.nominal) {
        (Some(v), Some(n)) if n != 0.0 && n.is_finite() => ((v - n) / n * 100.0).abs() > band,
        // a nominal 0 that moved at all has no percentage; count it as moved
        (Some(v), Some(n)) => v != n,
        _ => false,
    }
}

/// Every measurement with no value and the diagnostic in its note (a run that could not be judged).
fn unjudged(defs: &[MeasureDef], nominal: &[Option<f64>], diagnostic: String) -> Outcome {
    let measurements = defs
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let r = MeasureResult { name: d.name.clone(), kind: d.kind.clone(), value: None, unit: String::new(), pass: measure::verdict(None, d.min, d.max), min: d.min, max: d.max, note: Some(diagnostic.clone()) };
            measure_row(d, nominal.get(i).copied().flatten(), &r)
        })
        .collect();
    Outcome { measurements, severity: Some(4), warnings: Vec::new(), diagnostic: Some(diagnostic) }
}

/// A transform that does not apply to the part: no run, no measurement, no severity. The diagnostic is the reason and
/// the summary counts the row as unsupported (plan 3.2 keeps level 4 for a run that could not be judged).
fn unsupported(diagnostic: String) -> Outcome {
    Outcome { measurements: Vec::new(), severity: None, warnings: Vec::new(), diagnostic: Some(diagnostic) }
}

/// One fault: transform on a copy, run the base analysis, judge through the measurements and the stress warnings.
fn one(c: &Circuit, pf: &PlannedFault, opts: &FmeaOptions, defs: &[MeasureDef], nominal: &[Option<f64>], base_warnings: &BTreeSet<String>) -> Outcome {
    let fault = match &pf.fault {
        Ok(f) => f,
        // the row does not fit the part (a pin or parameter it has not): unsupported, not a failed run
        Err(d) => return unsupported(d.to_string()),
    };
    let fc = match failure_modes::apply(c, fault) {
        Ok(fc) => fc,
        // the transform itself refuses (no value to drift, no ESR to raise): unsupported, not a failed run
        Err(d) => return unsupported(diag_text(&d)),
    };
    // a fault that leaves the circuit unloadable (a source crowbarred by its own short, a floating net) is a row
    // that could not be judged, not a silent drop
    if let Some(e) = first_error(&fc.diags) {
        return unjudged(defs, nominal, e);
    }
    let out = match tolerance::run_base(&fc, &opts.base) {
        Ok(out) => out,
        Err(d) => return unjudged(defs, nominal, first_error(&d).unwrap_or_else(|| "The faulted run failed.".into())),
    };
    let results = measure::eval_all(defs, &out.data());
    let measurements: Vec<FmeaMeasure> = results.iter().enumerate().map(|(i, r)| measure_row(&defs[i], nominal.get(i).copied().flatten(), r)).collect();
    let new_warnings: Vec<Diag> = stress_warnings(&fc, &out).into_iter().filter(|d| relevant_warning(&d.code) && !base_warnings.contains(&warning_key(d))).collect();
    let warnings: Vec<String> = new_warnings.iter().map(warning_text).collect();
    let unphysical = new_warnings.iter().find(|d| d.code == codes::W_UNPHYSICAL);
    let failed = measurements.iter().any(|m| m.pass == Some(false));
    let moved = measurements.iter().any(|m| moved(m, opts.band));
    let over = new_warnings.iter().any(|d| d.code.starts_with("W_OVER"));
    let (severity, diagnostic) = if let Some(u) = unphysical {
        (Some(4), Some(diag_text(u)))
    } else if failed {
        (Some(2), None)
    } else if moved || over {
        (Some(1), None)
    } else {
        (Some(0), None)
    };
    Outcome { measurements, severity, warnings, diagnostic }
}

// ------------------------------------------------------------------------------------------------ the tool

/// The fault runner: nominal run first, then the ordered plan at most [`tolerance::MAX_JOBS`] at once.
///
/// Errors only for a bad request (an unknown mode, a plan over [`MAX_RUNS`] without `force`) or a nominal run that
/// fails; a transform that does not apply is an unsupported row, and a fault that cannot be solved is a severity-4
/// row, each with its diagnostic.
pub fn run(c: &Circuit, opts: &FmeaOptions, defs: &[MeasureDef]) -> Result<FmeaReport, Vec<Diag>> {
    let (full_plan, resolved) = build_plan(c, opts)?;
    let planned = full_plan.len();
    let mut plan = full_plan;
    if let Some(max) = opts.max_faults {
        plan.truncate(max);
    }
    if !opts.force && plan.len() + 1 > MAX_RUNS {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            format!("The failure analysis would run {} analyses (1 nominal and {} faults), over the limit of {MAX_RUNS}.", plan.len() + 1, plan.len()),
            "Lower the fault count (`maxFaults`), pick fewer modes, or pass `force` to run it anyway.",
        )]);
    }
    // the nominal run: the reference values, and the warning set a fault is compared against
    let started = if cfg!(target_arch = "wasm32") { None } else { Some(Instant::now()) };
    let base_out = tolerance::run_base(c, &opts.base).map_err(|d| {
        vec![Diag::error(codes::E_PARAM, format!("The nominal run failed, so there is nothing to compare: {}", first_error(&d).unwrap_or_else(|| "the analysis did not solve".into())), "Fix the circuit first (run the analysis once without a fault).")]
    })?;
    let nominal_measures = measure::eval_all(defs, &base_out.data());
    let nominal_values: Vec<Option<f64>> = nominal_measures.iter().map(|m| m.value).collect();
    let base_warnings: BTreeSet<String> = stress_warnings(c, &base_out).into_iter().filter(|d| relevant_warning(&d.code)).map(|d| warning_key(&d)).collect();
    let nominal_sec = started.map(|t| t.elapsed().as_secs_f64()).unwrap_or(0.0);
    let nominal = RunResult { values: Vec::new(), measures: nominal_measures, out: None, error: None };

    // the pool and the cap of the tolerance runner, results in plan order
    let jobs = threads::for_jobs(plan.len() + 1).min(tolerance::MAX_JOBS);
    let outcomes = threads::map_n(&plan, jobs, |pf| one(c, pf, opts, defs, &nominal_values, &base_warnings));

    let rows: Vec<FmeaRow> = plan
        .iter()
        .zip(outcomes)
        .map(|(pf, o)| FmeaRow {
            part: pf.part.clone(),
            kind: pf.kind.clone(),
            mode: pf.mode.clone(),
            pins: pf.pins.clone(),
            share: pf.share,
            rate_fit: pf.rate_fit,
            source: pf.source.clone(),
            severity: o.severity,
            detected: None,
            measurements: o.measurements,
            warnings: o.warnings,
            diagnostic: o.diagnostic,
        })
        .collect();
    let summary = summarize(&rows);
    let parts_total = resolved.len();
    let no_failure_data: Vec<String> = resolved.iter().filter(|p| p.modes.is_empty()).map(|p| p.part.clone()).collect();
    let parts_with_data = parts_total - no_failure_data.len();
    let mut defaults: BTreeMap<String, usize> = BTreeMap::new();
    for pm in &resolved {
        *defaults.entry(pm.source.as_str().to_string()).or_default() += 1;
    }
    let no_rating = parts_without_ratings(c, &resolved);
    Ok(FmeaReport {
        failed_runs: summary.failed_runs,
        unsupported: summary.unsupported,
        rows,
        nominal,
        faults_planned: planned,
        faults_run: plan.len(),
        parts_total,
        parts_with_data,
        no_failure_data,
        defaults,
        no_rating,
        summary,
        seed: opts.seed,
        nominal_sec,
    })
}

/// Parts of the resolved set that carry no rating note at all (`stress::rating` reads the top-level fields only).
fn parts_without_ratings(c: &Circuit, resolved: &[PartModes]) -> Vec<String> {
    let mut out = Vec::new();
    for pm in resolved {
        let Some(i) = c.parts.iter().position(|p| p.id == pm.part) else { continue };
        if !RATING_KEYS.iter().any(|k| stress::rating(c, i, k).is_some()) {
            out.push(pm.part.clone());
        }
    }
    out
}

fn summarize(rows: &[FmeaRow]) -> FmeaSummary {
    let mut s = FmeaSummary::default();
    for r in rows {
        match r.severity {
            Some(0) => s.level_0 += 1,
            Some(1) => s.level_1 += 1,
            Some(2) => s.level_2 += 1,
            None => s.unsupported += 1,
            // the only value left is 4: a run that was attempted and could not be judged
            Some(_) => {
                s.level_4 += 1;
                s.failed_runs += 1;
            }
        }
        s.not_judged += r.measurements.iter().filter(|m| m.pass.is_none()).count();
        s.warnings += r.warnings.len();
    }
    s
}

fn num(v: f64) -> Value {
    if v.is_finite() {
        json!(v)
    } else {
        Value::Null
    }
}

fn measure_json(m: &FmeaMeasure) -> Value {
    json!({
        "name": m.name, "kind": m.kind, "nominal": m.nominal, "value": m.value, "unit": m.unit,
        "min": m.min, "max": m.max, "pass": m.pass,
        "delta": m.delta, "deltaPct": m.delta_pct, "detector": m.detector,
    })
}

fn row_json(r: &FmeaRow) -> Value {
    json!({
        "part": r.part, "kind": r.kind, "mode": r.mode, "pins": r.pins, "share": r.share,
        "rateFit": r.rate_fit, "source": r.source, "severity": r.severity, "detected": r.detected,
        "measurements": r.measurements.iter().map(measure_json).collect::<Vec<_>>(),
        "warnings": r.warnings, "diagnostic": r.diagnostic,
    })
}

/// The tool JSON (the CLI and the MCP tool print it): the rows, the nominal measurements and the summary. It holds
/// no wall time and no thread count, so the same seed gives the same JSON on one or six threads (plan 3.6 E).
pub fn report_json(r: &FmeaReport) -> Value {
    let source = |k: &str| r.defaults.get(k).copied().unwrap_or(0);
    json!({
        "seed": r.seed,
        "maxRuns": MAX_RUNS,
        "faultsPlanned": r.faults_planned,
        "faultsRun": r.faults_run,
        "failedRuns": r.failed_runs,
        "unsupported": r.unsupported,
        "partsTotal": r.parts_total,
        "partsWithData": r.parts_with_data,
        "noFailureData": r.no_failure_data,
        "defaults": {"parts": r.parts_total, "part": source("part"), "family": source("family"), "kind": source("kind"), "none": source("none")},
        "noRating": r.no_rating,
        "summary": {
            "severity": {"0": r.summary.level_0, "1": r.summary.level_1, "2": r.summary.level_2, "4": r.summary.level_4},
            "notJudged": r.summary.not_judged,
            "warnings": r.summary.warnings,
            "unsupported": r.summary.unsupported,
            "failedRuns": r.summary.failed_runs,
        },
        "nominal": r.nominal.measures,
        "rows": r.rows.iter().map(row_json).collect::<Vec<_>>(),
    })
}

fn csv_field(v: &str) -> String {
    if v.contains(',') || v.contains('"') || v.contains('\n') || v.contains('\r') {
        format!("\"{}\"", v.replace('"', "\"\""))
    } else {
        v.to_string()
    }
}

fn csv_num(v: Option<f64>) -> String {
    match v {
        Some(x) if x.is_finite() => {
            let s = format!("{x:.10e}");
            s
        }
        _ => String::new(),
    }
}

/// The rows as CSV, one line per fault and measurement (`csv: true` in the tool, `--csv` in the CLI). A refused
/// transform has one line with its diagnostic and no measurement.
pub fn csv_report(r: &FmeaReport) -> String {
    let mut s = String::from("part,kind,mode,pins,rateFit,share,severity,detected,diagnostic,measurement,measurementKind,unit,nominal,value,min,max,pass,delta,deltaPct\n");
    for row in &r.rows {
        let base = |m: Option<&FmeaMeasure>| {
            let (name, kind, unit) = m.map(|m| (m.name.as_str(), m.kind.as_str(), m.unit.as_str())).unwrap_or(("", "", ""));
            let (nominal, value, min, max) = m.map(|m| (m.nominal, m.value, m.min, m.max)).unwrap_or((None, None, None, None));
            let pass = m.and_then(|m| m.pass).map(|p| if p { "true" } else { "false" }).unwrap_or("");
            let (delta, pct) = m.map(|m| (m.delta, m.delta_pct)).unwrap_or((None, None));
            format!(
                "{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
                csv_field(&row.part), csv_field(&row.kind), csv_field(&row.mode), csv_field(&row.pins.join("+")), row.rate_fit, row.share,
                row.severity.map(|s| s.to_string()).unwrap_or_default(),
                row.detected.map(|d| if d { "true" } else { "false" }).unwrap_or(""), csv_field(row.diagnostic.as_deref().unwrap_or("")),
                csv_field(name), csv_field(kind), csv_field(unit), csv_num(nominal), csv_num(value), csv_num(min), csv_num(max), pass, csv_num(delta), csv_num(pct)
            )
        };
        if row.measurements.is_empty() {
            s.push_str(&base(None));
        }
        for m in &row.measurements {
            s.push_str(&base(Some(m)));
        }
    }
    s
}

/// The pre-run estimate: runs and seconds (the nominal run's measured time times the runs, spread over the pool).
/// The CLI's `estimate` prints this without running a fault.
pub fn estimate_json(r: &FmeaReport, max_parallel: usize) -> Value {
    let runs = r.faults_planned + 1;
    let lanes = max_parallel.max(1) as f64;
    let total = r.nominal_sec * runs as f64 / lanes;
    json!({
        "parts": r.parts_total,
        "faults": r.faults_planned,
        "runs": runs,
        "nominalRunSec": num(r.nominal_sec),
        "totalSec": num(total),
        "maxParallelRuns": max_parallel,
    })
}

// ------------------------------------------------------------------------------------------------ tests

#[cfg(test)]
mod tests {
    use super::*;

    const DIVIDER: &str = r#"{"bsc":1,"name":"div","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
        {"id":"R2","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000}},
        {"id":"G","type":"gnd","pins":[[0,10]]}],
      "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[]}"#;

    const SEVERITY: &str = r#"{"bsc":1,"name":"sev","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":10}},
        {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
        {"id":"R2","type":"res","pins":[[10,0],[10,10]],"p":{"r":1000}},
        {"id":"R4","type":"res","pins":[[0,0],[0,10]],"p":{"r":10000}},
        {"id":"G","type":"gnd","pins":[[0,10]]}],
      "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[]}"#;

    /// A 1 V follower on +-5 V rails: the review's case (`U1` has no `vos`, so its drift row refuses).
    const FOLLOWER: &str = r#"{"bsc":1,"name":"follower","parts":[
        {"id":"V1","type":"vdc","pins":[[0,0],[0,20]],"p":{"v":1}},
        {"id":"VP","type":"vdc","pins":[[10,0],[10,20]],"p":{"v":5}},
        {"id":"VN","type":"vdc","pins":[[20,0],[20,20]],"p":{"v":-5}},
        {"id":"U1","type":"opamp","pins":[[0,0],[30,0],[30,10],[10,0],[20,0]]},
        {"id":"G","type":"gnd","pins":[[0,20]]}],
      "wires":[[10,20,0,20],[20,20,0,20],[30,10,30,0]],"labels":[{"name":"OUT","at":[30,10]}],"probes":[]}"#;

    /// Puts the process-wide thread setting back even when an assertion panics, so one failed test cannot change what
    /// the other tests in the same binary run with.
    struct ThreadsReset(Option<usize>);

    impl Drop for ThreadsReset {
        fn drop(&mut self) {
            threads::set(self.0);
        }
    }

    fn load(text: &str) -> Circuit {
        crate::load(text).unwrap_or_else(|d| panic!("{d:#?}"))
    }

    fn def(name: &str, signal: &str, min: Option<f64>, max: Option<f64>) -> MeasureDef {
        MeasureDef { name: name.into(), kind: "value".into(), signal: signal.into(), min, max, ..Default::default() }
    }

    fn run_divider(opts: FmeaOptions, defs: &[MeasureDef]) -> FmeaReport {
        run(&load(DIVIDER), &opts, defs).unwrap_or_else(|d| panic!("{d:#?}"))
    }

    /// Plan 3.6 E: the same seed gives byte-identical report JSON, on one thread or six.
    #[test]
    fn same_seed_same_json_on_one_or_six_threads() {
        let defs = vec![def("Vout", "V(OUT)", Some(4.9), Some(5.1))];
        let _reset = ThreadsReset(threads::setting());
        threads::set(Some(1));
        let one = run_divider(FmeaOptions::default(), &defs);
        threads::set(Some(6));
        let six = run_divider(FmeaOptions::default(), &defs);
        assert_eq!(one.seed, 1, "the default seed is 1 and is echoed");
        assert_eq!(report_json(&one), report_json(&six), "the report JSON must not depend on the thread count");
        assert_eq!(report_json(&one), report_json(&run_divider(FmeaOptions::default(), &defs)), "a repeat of the same seed differs");
    }

    /// Plan 3.6 F: the runner never writes into the circuit; its nominal run is a normal run.
    #[test]
    fn the_runner_does_not_change_the_circuit_or_a_normal_run() {
        let c = load(DIVIDER);
        let defs = vec![def("Vout", "V(OUT)", Some(4.9), Some(5.1))];
        let doc_before = serde_json::to_value(&c.file).unwrap();
        let before = crate::analysis::op(&c).unwrap();
        let direct = measure::eval_all(&defs, &measure::Data::Op(&before));
        let rep = run(&c, &FmeaOptions::default(), &defs).unwrap();
        let after = crate::analysis::op(&c).unwrap();
        assert_eq!(serde_json::to_value(&c.file).unwrap(), doc_before, "the fault runner wrote into the circuit document");
        assert_eq!(before.node_v, after.node_v, "a normal run after the FMEA differs from the one before it");
        assert_eq!(rep.nominal.measures, direct, "the nominal run is not a normal run");
    }

    /// The plan is ordered by rate x share, and `max_faults` keeps the likely faults: the two opens come first, then
    /// the two drifts, then the two shorts.
    #[test]
    fn the_plan_is_ordered_and_the_cap_keeps_the_likely_faults() {
        let defs = vec![def("Vout", "V(OUT)", Some(4.9), Some(5.1))];
        let opts = FmeaOptions { max_faults: Some(2), ..Default::default() };
        let rep = run_divider(opts, &defs);
        assert_eq!(rep.faults_planned, 6, "R1 and R2: open, drift and short");
        assert_eq!(rep.faults_run, 2);
        assert_eq!(rep.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str())).collect::<Vec<_>>(), vec![("R1", "open"), ("R2", "open")]);
        let full = run_divider(FmeaOptions::default(), &defs);
        let modes: Vec<&str> = full.rows.iter().map(|r| r.mode.as_str()).collect();
        assert_eq!(modes, vec!["open", "open", "drift", "drift", "short", "short"], "rate x share order: 0.55, 0.40, 0.05");
        assert!(full.rows.iter().all(|r| r.share > 0.0 && r.rate_fit > 0.0 && !r.source.trim().is_empty()));
    }

    /// Plan 3.2's severity levels from the measured effect: 0 no movement, 1 outside the band but inside the limits,
    /// 2 a FAIL measurement, 4 a fault the circuit cannot be loaded with (E_VSRC_SHORT).
    #[test]
    fn severity_counts_the_measured_effect() {
        let c = load(SEVERITY);
        let defs = vec![def("Vout", "V(OUT)", Some(3.0), Some(6.0))];
        let rep = run(&c, &FmeaOptions::default(), &defs).unwrap();
        let row = |part: &str, mode: &str| rep.rows.iter().find(|r| r.part == part && r.mode == mode).unwrap_or_else(|| panic!("no {part} {mode}"));
        assert_eq!(rep.nominal.measures[0].value, Some(5.0));
        assert_eq!(row("R4", "open").severity, Some(0), "a part across the ideal source changes nothing");
        assert_eq!(row("R1", "drift").severity, Some(1), "4 V passes 3..6 V but moved -20 %");
        assert_eq!(row("R1", "open").severity, Some(2), "0 V fails 3..6 V");
        let four = row("R4", "short");
        assert_eq!(four.severity, Some(4), "shorting R4 crowbars the source");
        assert!(four.diagnostic.as_deref().is_some_and(|d| !d.is_empty()));
        assert_eq!((rep.failed_runs, rep.unsupported), (1, 0), "only the crowbar red run is a failure");
        for r in &rep.rows {
            assert!(matches!(r.severity, Some(0) | Some(1) | Some(2) | Some(4)), "level 3 is stage 2: {} {} -> {:?}", r.part, r.mode, r.severity);
            if r.severity != Some(4) {
                assert!(r.diagnostic.is_none() || r.severity == Some(4));
            }
        }
    }

    /// A transform that refuses its part becomes an unsupported row with the diagnostic, never a silent drop and never
    /// a failed run (plan 3.2 keeps level 4 for a run that could not be judged; survey 8.2 wants `summary.unsupported`).
    #[test]
    fn a_refused_transform_is_unsupported_with_the_diagnostic() {
        // a polarized capacitor has an esr_up row, but this one sets no esr, so the transform refuses it
        let rc = r#"{"bsc":1,"name":"rc","parts":[
            {"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":1}},
            {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
            {"id":"C1","type":"cap","variant":"polarized","pins":[[10,0],[10,10]],"p":{"c":1e-6}},
            {"id":"G","type":"gnd","pins":[[0,10]]}],
          "wires":[[10,10,0,10]],"labels":[{"name":"OUT","at":[10,0]}],"probes":[]}"#;
        let c = load(rc);
        let defs = vec![def("Vout", "V(OUT)", Some(0.9), Some(1.1))];
        let opts = FmeaOptions { modes: vec!["esr_up".into()], ..Default::default() };
        let rep = run(&c, &opts, &defs).unwrap();
        let refused = rep.rows.iter().find(|r| r.part == "C1" && r.mode == "esr_up").expect("the refused row");
        assert_eq!(refused.severity, None, "a refused transform is unsupported, not level 4");
        assert!(refused.diagnostic.as_deref().is_some_and(|d| d.contains("ESR")), "{:?}", refused.diagnostic);
        assert_eq!(refused.measurements, Vec::new(), "no measurement list for a transform that never ran");
        assert_eq!((rep.failed_runs, rep.unsupported), (0, 1), "unsupported is not a failed run");
        assert_eq!((rep.summary.level_4, rep.summary.unsupported), (0, 1));
        let j = report_json(&rep);
        assert_eq!((j["failedRuns"].as_u64(), j["unsupported"].as_u64()), (Some(0), Some(1)));
        assert_eq!((j["summary"]["severity"]["4"].as_u64(), j["summary"]["unsupported"].as_u64()), (Some(0), Some(1)));
        assert_eq!(j["rows"][0]["severity"], Value::Null, "an unsupported row has no severity: {j}");
        assert!(j["rows"][0]["diagnostic"].as_str().is_some_and(|d| d.contains("ESR")), "{j}");
    }

    /// The review's case: a generic opamp carries `vos`-drift as its only drift row, but it sets no `vos`, so that row
    /// cannot run. It is unsupported (not severity 4, not `failedRuns`) and still listed with its diagnostic.
    #[test]
    fn a_missing_drift_value_is_unsupported_not_a_failed_run() {
        let c = load(FOLLOWER);
        let defs = vec![def("Vout", "V(OUT)", Some(0.5), Some(2.0))];
        let opts = FmeaOptions { modes: vec!["drift".into()], ..Default::default() };
        let rep = run(&c, &opts, &defs).unwrap();
        assert_eq!((rep.faults_planned, rep.faults_run), (1, 1), "U1's one drift row is attempted and listed");
        let row = rep.rows.iter().find(|r| r.part == "U1").expect("the U1 drift row");
        assert_eq!(row.mode, "drift");
        assert_eq!(row.severity, None);
        assert!(row.diagnostic.as_deref().is_some_and(|d| d.contains("vos")), "{:?}", row.diagnostic);
        assert_eq!(row.measurements, Vec::new());
        assert_eq!((rep.failed_runs, rep.unsupported), (0, 1));
        assert_eq!((rep.summary.level_0, rep.summary.level_1, rep.summary.level_2, rep.summary.level_4, rep.summary.unsupported), (0, 0, 0, 0, 1));
        let j = report_json(&rep);
        assert_eq!((j["failedRuns"].as_u64(), j["unsupported"].as_u64()), (Some(0), Some(1)));
        assert_eq!(j["summary"]["unsupported"].as_u64(), Some(1));
        assert_eq!(j["rows"][0]["severity"], Value::Null);
        assert!(j["rows"][0]["diagnostic"].as_str().is_some_and(|d| d.contains("vos")), "{j}");
    }

    /// A plan over MAX_RUNS is refused without `force`, and the request names the count.
    #[test]
    fn a_plan_over_the_limit_is_refused_unless_forced() {
        // 700 resistors in series across a 1 V source, three modes each: 2100 faults over the 2000-run limit.
        let mut parts = vec![r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,10]],"p":{"v":1}}"#.to_string(), r#"{"id":"G","type":"gnd","pins":[[0,10]]}"#.to_string()];
        for k in 0..700 {
            let (a, b) = (k, k + 1);
            parts.push(format!(r#"{{"id":"R{k}","type":"res","pins":[[{a},0],[{b},0]],"p":{{"r":1000}}}}"#));
        }
        let doc = format!(r#"{{"bsc":1,"name":"many","parts":[{}],"wires":[[700,0,0,10]],"labels":[],"probes":[]}}"#, parts.join(","));
        let c = crate::parse(&doc).unwrap_or_else(|d| panic!("{d:#?}"));
        assert!(failure_modes::resolve(&c).len() >= 700);
        let e = run(&c, &FmeaOptions::default(), &[]).unwrap_err();
        assert!(e[0].message.contains("over the limit"), "{}", e[0].message);
        assert!(e[0].message.contains("2101"), "the count is named: {}", e[0].message);
        // with the cap the plan is inside the limit and runs the first rows
        let capped = run(&c, &FmeaOptions { max_faults: Some(5), ..Default::default() }, &[]).unwrap();
        assert_eq!(capped.faults_planned, 2100);
        assert_eq!(capped.faults_run, 5);
    }
}
