//! Failure analysis, stage 2 (item E3, `notes/BRIEF-E3.md` sections 1-3): the tests-first contract for the cascade
//! from overstress and severity 3. Stage 1 (E2, `it/failure.rs`) runs one fault at a time and judges its measurements;
//! stage 2 follows the damage: a fault that pushes a second part over a rating destroys it, its overstress failure
//! mode is applied on top of the fault, and the circuit is run again until nothing new smokes or `maxDepth` steps.
//!
//! At the base commit `7355e20f2` none of the stage-2 API exists, so this file is deliberately red at compile:
//! `FmeaOptions` has no `max_depth`, `FmeaRow` no `cascade`, `FmeaSummary` no `level_3`, and no `W_CASCADE_DEPTH`
//! warning exists. The exact command and the error is in `agents/W137-e3-tests/REPORT.md`.
//!
//! # API this file fixes
//!
//! ```text
//! bs_engine::fmea
//!     pub struct FmeaOptions {
//!         pub base: tolerance::Base,      // unchanged: the analysis every run repeats (op, tran, ac, dc)
//!         pub seed: u64,
//!         pub band: f64,
//!         pub max_faults: Option<usize>,
//!         pub modes: Vec<String>,
//!         pub force: bool,
//!         pub max_depth: usize,           // NEW: cascade steps after the first fault; Default = 3; 0 = stage 1 only
//!     }
//!     pub struct FmeaRow {
//!         // ... every stage-1 field unchanged ...
//!         pub cascade: Vec<CascadeStep>,  // NEW: empty when nothing was destroyed. The item type's name is free;
//!                                         // the field names below are not.
//!     }
//!     // One destroyed part and the overstress failure applied for it.
//!     pub struct CascadeStep {
//!         pub step: usize,                // 1-based: step 1 is the first overstress failure after the first fault
//!         pub part: String,               // "R2"
//!         pub kind: String,               // "res"
//!         pub rating: String,             // the rating key the run went over: "prated", "vwork", "vmax", ...
//!         pub value: f64,                 // the figure reached, in that rating's unit (W, V or A)
//!         pub rating_value: f64,          // the rating itself (tool JSON: "ratingValue")
//!         pub pct: f64,                   // 100 * value / rating_value (the derating report's percent)
//!         pub mode: String,               // the overstress transform applied: "open", "short", "pin_short", ...
//!     }
//!     pub struct FmeaSummary {
//!         // ... level_0, level_1, level_2, level_4, unsupported, not_judged, warnings, failed_runs ...
//!         pub level_3: usize,             // NEW: destructive rows (severity 3)
//!     }
//!     pub fn report_json(r: &FmeaReport) -> serde_json::Value;
//!         // rows[k].cascade is always present: [{step, part, kind, rating, value, ratingValue, pct, mode}]
//!         // (an empty array when nothing smoked); summary.severity gains "3"
//!     pub fn csv_report(r: &FmeaReport) -> String;
//!         // a "cascade" column: the row's "part:mode" chain, e.g. "R2:open" or "R2:open;R3:open"
//! ```
//!
//! The table side (`crates/bs-engine/data/failure-modes.json` or a sibling file, one loader): an `overstress` entry
//! for every rating key P4's `crates/bs-engine/src/stress.rs` `limits()` reads per kind (and variant), each with the
//! transform a part takes when that rating is exceeded and a `source`. The resistor over `prated` is `open`
//! (BRIEF-E3 section 4: "R2 open (its overstress mode)"); the per-part override is `"overstress": {...}` on the part,
//! the same way `fm` overrides a part's mode list. The tests below only depend on `res` + `prated` -> `open` and on
//! the rating key names P4 already documents.
//!
//! # The cascade (BRIEF-E3 section 2)
//!
//! 1. Run the nominal analysis once and derate it (`stress::derate`, the same `base` analysis window, the same rating
//!    keys and the same 80 % limit). A part that is `SMOKE` there is already destroyed and can never be a cascade
//!    candidate (`a_part_already_smoking_in_the_nominal_run_is_not_destroyed_by_the_fault`).
//! 2. Apply the stage-1 fault as E2 does, run it, measure it, and derate it. Every part that is `SMOKE` in this run
//!    and was not `SMOKE` at nominal is destroyed; step 1 applies each one's overstress mode together, in one step.
//! 3. Repeat: run, measure, derate, and if a part that is not yet destroyed is `SMOKE`, apply its overstress mode in
//!    the next step. Stop when nothing new reaches `SMOKE`, or after `maxDepth` steps (`0` = stage 1: no derating,
//!    no cascade). A part never fails twice, and every part that reaches `SMOKE` in one run fails in the same step.
//! 4. The row's measurements and its severity are judged on the last circuit of the chain (after the last applied
//!    step), never on the step that spotted the next part.
//! 5. Severity 3 "destructive": at least one more part was destroyed and the last run was judged. It overrides 0/1/2:
//!    a chain whose final circuit still passes every limit is still 3, because the destruction happened.
//! 6. The chain cut at `maxDepth` while a new part is still smoking is still 3, and the row's `warnings` gets one
//!    `W_CASCADE_DEPTH` line that starts with the code, names the next part and names the argument to raise
//!    (`maxDepth`) -- the same string list `W_OVER_*` warnings use, so `report_json` carries it to the UI.
//! 7. Severity 4 stays "could not be judged": a first fault or a cascade step whose circuit cannot be loaded or
//!    solved keeps its stage-1 meaning, with the step and the diagnostic in `diagnostic`, and no values. A stage-1
//!    transform the part cannot carry stays unsupported (`severity: None`) as in E2 and never starts a cascade.
//! 8. A circuit with no ratings can never cascade: every cascade is empty and the row's severity and values are
//!    exactly E2's (no false chain can be invented from a warning alone). A cascade needs a rating note on the part.
//! 9. Determinism: the destroyed parts within one step are applied in a fixed order, the `cascade` vector is stable,
//!    and the same seed gives byte-identical `report_json` on one thread and on six (E2's rule, plan 3.6 E).
//!
//! # Fixtures and hand values (`crates/bs-engine/tests/fixtures/failure/`)
//!
//! Every value is closed form; the engine probe (`agents/W137-e3-tests/REPORT.md` section 6) settled the same
//! numbers at the base commit through `analysis::op` and `stress::derate`. Each fixture puts every pin on its own
//! grid point with a net label and adds one `gnd` part (the layout `tests/common/mod.rs::net` builds).
//!
//! | file | circuit | nominal | stage-1 fault | destroyed | last circuit |
//! |---|---|---|---|---|---|
//! | `cascade_divider.bsc` | 10 V, R1 = R2 = 1 k, both `prated` 0.05 W, OUT at the junction | V(OUT) = 5 V, I(V1) = -5 mA | R1 short: V(OUT) = 10 V, R2 = 0.1 W = 200 % | step 1 R2 `prated` 200 % -> open | V(OUT) = 10 V, I(V1) = 0 |
//! | | | | R2 short: OUT is ground, R1 = 0.1 W = 200 % | step 1 R1 `prated` 200 % -> open | V(OUT) no signal, I(V1) = 0 |
//! | `cascade_two.bsc` | 10 V, R1 1 k series, R2 = R3 = 1 k to ground, all `prated` 0.05 W | V(OUT) = 3.3333 V, I = -6.667 mA | R1 short: V(OUT) = 10 V, R2 and R3 both 0.1 W = 200 % | step 1 R2 **and** R3 -> open, one step | V(OUT) = 10 V, I = 0 |
//! | `cascade_depth.bsc` | 10 V, RS 1 k series, R2 100, R3 1 k, R4 1 k, R5 100 k from X to ground (ratings in the file) | V(X) = 0.768640 V, I = -9.2314 mA | R2 open: V(X) = 3.322259 V, R3 = 11.0374 mW = 110.374 % | step 1 R3 -> open, then step 2 R4 = 24.7519 mW = 123.759 % -> open | V(X) = 9.900990 V, I = -99.010 uA |
//! | `cascade_opamp.bsc` | 1 V follower on +-5 V rails, R1 1 k `prated` 0.01 W from OUT to ground | V(OUT) = 0.99999 V | U1 stuck_hi: OUT joins +5 V through 10 ohm, R1 sees 4.950495 V = 24.5074 mW = 245.074 % | step 1 R1 -> open | V(OUT) = 5 V exactly (no load on the 10 ohm) |
//! | `cascade_nominal_smoke.bsc` | 10 V, R1 = R2 = 1 k `prated` 0.05 W divider, R0 10 k `prated` 0.005 W across the source | V(OUT) = 5 V; R0 = 10 mW = 200 % **SMOKE at nominal** | R1 open: V(OUT) = 0 V, nothing new smokes | none | V(OUT) = 0 V, I = -1 mA (R0 only) |
//! | | | | R1 short: V(OUT) = 10 V, R2 = 200 % | step 1 R2 -> open (R0 never counted) | V(OUT) = 10 V, I = -1 mA |
//! | `divider.bsc` (E2, no ratings) | 10 V, R1 = R2 = 1 k, no rating notes | V(OUT) = 5 V | R1 short: V(OUT) = 10 V, R2 `NO_RATING` | none (a cascade needs ratings) | V(OUT) = 10 V (stage 1) |

use std::collections::BTreeSet;

use crate::common::close_rel;
use bs_engine::fmea::{self, FmeaMeasure, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::{self, Data, MeasureDef, MeasureResult};
use bs_engine::threads;
use bs_engine::Circuit;

/// The failure fixtures' folder (`CARGO_MANIFEST_DIR/tests/fixtures/failure`).
fn read_fixture(name: &str) -> String {
    let path = format!("{}/tests/fixtures/failure/{name}.bsc", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("Cannot read {path}: {e}"))
}

fn load_fixture(name: &str) -> Circuit {
    match bs_engine::load(&read_fixture(name)) {
        Ok(c) => c,
        Err(d) => panic!("{name}: {d:#?}"),
    }
}

/// A measurement on an operating point: `kind: "value"`, `signal` is `V(NET)` or `I(ID)`.
fn def(name: &str, signal: &str, min: Option<f64>, max: Option<f64>) -> MeasureDef {
    MeasureDef { name: name.into(), kind: "value".into(), signal: signal.into(), min, max, ..Default::default() }
}

fn options(modes: Option<&[&str]>) -> FmeaOptions {
    FmeaOptions { modes: modes.map(|m| m.iter().map(|s| s.to_string()).collect()).unwrap_or_default(), ..Default::default() }
}

/// Stage-2 options: the same as [`options`] with an explicit `max_depth`.
fn options_depth(modes: Option<&[&str]>, max_depth: usize) -> FmeaOptions {
    FmeaOptions { max_depth, ..options(modes) }
}

fn fmea_run(c: &Circuit, measurements: &[MeasureDef], modes: Option<&[&str]>) -> FmeaReport {
    run_with(c, options(modes), measurements)
}

fn run_with(c: &Circuit, opts: FmeaOptions, measurements: &[MeasureDef]) -> FmeaReport {
    fmea::run(c, &opts, measurements).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn row<'a>(report: &'a FmeaReport, part: &str, mode: &str) -> &'a FmeaRow {
    report
        .rows
        .iter()
        .find(|r| r.part == part && r.mode == mode)
        .unwrap_or_else(|| panic!("no {part} {mode} row; the rows are {:?}", report.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str())).collect::<Vec<_>>()))
}

fn measurement<'a>(row: &'a FmeaRow, name: &str) -> &'a FmeaMeasure {
    row.measurements
        .iter()
        .find(|m| m.name == name)
        .unwrap_or_else(|| panic!("{} {} has no measurement {name}; it has {:?}", row.part, row.mode, row.measurements.iter().map(|m| m.name.as_str()).collect::<Vec<_>>()))
}

fn value(m: &FmeaMeasure) -> f64 {
    m.value.unwrap_or_else(|| panic!("measurement {} has no value", m.name))
}

/// A value of `report.nominal.measures` (a `measure::MeasureResult`, not a `FmeaMeasure`).
fn nominal_value(m: &MeasureResult) -> f64 {
    m.value.unwrap_or_else(|| panic!("nominal {} has no value", m.name))
}

/// The overstress chain of one row as (part, kind, rating, mode), in the order the steps were applied. Building a
/// tuple of owned strings keeps the step type out of this file: only the field *names* are part of the contract.
fn cascade_of(row: &FmeaRow) -> Vec<(String, String, String, String)> {
    row.cascade.iter().map(|s| (s.part.clone(), s.kind.clone(), s.rating.clone(), s.mode.clone())).collect()
}

/// A row of the tool JSON, found by part and mode.
fn json_row<'a>(json: &'a serde_json::Value, part: &str, mode: &str) -> &'a serde_json::Value {
    json["rows"]
        .as_array()
        .unwrap_or_else(|| panic!("the report JSON has no rows array: {json}"))
        .iter()
        .find(|r| r["part"] == part && r["mode"] == mode)
        .unwrap_or_else(|| panic!("no {part} {mode} row in the report JSON: {json}"))
}

/// Puts the process-wide thread setting back even when an assertion below panics, so a failed test cannot leave the
/// other tests in this binary running with a different thread count.
struct ThreadsReset(Option<usize>);

impl Drop for ThreadsReset {
    fn drop(&mut self) {
        threads::set(self.0);
    }
}

// ---------------------------------------------------------------------------------- the closed-form cascade

/// BRIEF-E3 section 4, the divider against the closed form. 10 V, R1 = R2 = 1 k, both `prated` 0.05 W (50 % at
/// nominal). R1 short puts the whole 10 V across R2:
///
/// | stage | V(OUT) | R2 | I(V1) |
/// |---|---|---|---|
/// | nominal | 10 * R2 / (R1 + R2) = 5 V | 5^2 / 1 k = 25 mW = 50 % | -5 mA |
/// | R1 short | OUT = IN = 10 V | 10^2 / 1 k = **0.1 W = 200 %** -> SMOKE, overstress mode open | -10 mA |
/// | + R2 open (step 1) | **10 V** (the shorted R1 holds OUT at IN; R2 was the only path to ground) | gone | **0** |
///
/// R2 short is the mirror: the OUT net is ground, R1 takes 0.1 W = 200 %, its overstress mode (open) is applied, and
/// the last circuit has no current. A row whose cascade destroyed a part is severity 3 even where stage 1 was 2.
#[test]
fn divider_cascade_destroys_r2_and_the_final_circuit_is_judged() {
    let c = load_fixture("cascade_divider");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0)), def("I(V1)", "I(V1)", None, None)];
    let report = fmea_run(&c, &defs, Some(&["short"]));
    assert!(report.nominal.error.is_none(), "the nominal run must succeed: {:?}", report.nominal.error);
    assert!(close_rel(nominal_value(&report.nominal.measures[0]), 5.0, 1e-12), "nominal OUT {}", nominal_value(&report.nominal.measures[0]));
    assert!(close_rel(nominal_value(&report.nominal.measures[1]), -5e-3, 1e-12), "nominal I(V1)");
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    let r1 = row(&report, "R1", "short");
    assert_eq!(r1.severity, Some(3), "R1 short destroys R2: destructive, not the stage-1 fails-spec level 2");
    assert_eq!(cascade_of(r1), vec![("R2".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())]);
    let step = &r1.cascade[0];
    assert_eq!(step.step, 1, "the first overstress failure applied is step 1");
    assert!(close_rel(step.value, 0.1, 1e-9), "R2 sees the whole 10 V: 10^2 / 1 k = 0.1 W, got {}", step.value);
    assert!(close_rel(step.rating_value, 0.05, 1e-12), "the rating is R2's prated 0.05 W, got {}", step.rating_value);
    assert!(close_rel(step.pct, 200.0, 1e-9), "0.1 W is 200 % of 0.05 W, got {}", step.pct);
    assert!(close_rel(value(measurement(r1, "V(OUT)")), 10.0, 1e-9), "R1 short + R2 open: V(OUT) = IN = 10 V, got {}", value(measurement(r1, "V(OUT)")));
    assert!(value(measurement(r1, "I(V1)")).abs() < 1e-12, "R2 open: no current, got {}", value(measurement(r1, "I(V1)")));
    assert_eq!(measurement(r1, "V(OUT)").pass, Some(false), "10 V leaves 3..7 V, but severity 3 is the destruction, not the final spec");

    let r2 = row(&report, "R2", "short");
    assert_eq!(r2.severity, Some(3));
    assert_eq!(cascade_of(r2), vec![("R1".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())]);
    let step = &r2.cascade[0];
    assert_eq!(step.step, 1);
    assert!(close_rel(step.value, 0.1, 1e-9), "R1 alone on 10 V: 0.1 W, got {}", step.value);
    assert!(close_rel(step.pct, 200.0, 1e-9));
    assert_eq!(measurement(r2, "V(OUT)").value, None, "OUT is the ground net after the R2 short, so there is no V(OUT) signal");
    assert_eq!(measurement(r2, "V(OUT)").pass, Some(false));
    assert!(value(measurement(r2, "I(V1)")).abs() < 1e-12, "R1 open after the cascade: no current");

    assert_eq!(report.summary.level_3, 2, "both rows are destructive");
    assert_eq!(report.summary.level_2, 0, "a destructive row is not counted as fails-spec");
    assert_eq!(report.failed_runs, 0);

    // the tool JSON: the cascade column the UI reads is always there, with the camelCase ratingValue
    let json = fmea::report_json(&report);
    assert_eq!(json["summary"]["severity"]["3"].as_u64(), Some(2), "{json}");
    assert_eq!(json["summary"]["severity"]["2"].as_u64(), Some(0), "{json}");
    let jr = json_row(&json, "R1", "short");
    let chain = jr["cascade"].as_array().unwrap_or_else(|| panic!("no cascade array in {jr}"));
    assert_eq!(chain.len(), 1, "{jr}");
    let jstep = &chain[0];
    assert_eq!(
        (jstep["step"].as_u64(), jstep["part"].as_str(), jstep["kind"].as_str(), jstep["rating"].as_str(), jstep["mode"].as_str()),
        (Some(1), Some("R2"), Some("res"), Some("prated"), Some("open")),
        "{jstep}"
    );
    assert!(close_rel(jstep["value"].as_f64().unwrap_or(f64::NAN), 0.1, 1e-9), "{jstep}");
    assert!(close_rel(jstep["ratingValue"].as_f64().unwrap_or(f64::NAN), 0.05, 1e-12), "{jstep}");
    assert!(close_rel(jstep["pct"].as_f64().unwrap_or(f64::NAN), 200.0, 1e-9), "{jstep}");
    assert!(jstep.get("rating_value").is_none(), "the JSON key is camelCase ratingValue: {jstep}");
}

// --------------------------------------------------------------------------------------- the op-amp stage

/// A second stage, an op-amp one. A 1 V follower on +-5 V rails drives R1 1 k to ground (`prated` 0.01 W): nominal
/// V(OUT) = 0.99999 V, 1.000 mW = 10.0 % of the rating. `stuck_hi` moves the output pin off OUT and joins OUT to +5 V
/// through 10 ohm, so R1 sees 5 * 1 k / 1.010 k = 4.950495 V = 24.5074 mW = **245.074 %** -> SMOKE -> R1 open. With no
/// load the 10 ohm carries nothing and the last circuit is exactly 5 V.
///
/// `maxDepth` 0 is the same row at stage 1: 4.950495 V, severity 2 (it leaves 0.9..1.0 V), no cascade.
#[test]
fn opamp_stuck_high_destroys_the_rated_load_and_the_final_grade_is_five_volts() {
    let c = load_fixture("cascade_opamp");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(0.9), Some(1.0))];

    let stage1 = run_with(&c, options_depth(Some(&["stuck_hi"]), 0), &defs);
    let nominal = nominal_value(&stage1.nominal.measures[0]);
    assert!((0.9999..1.0).contains(&nominal), "nominal follower V(OUT) = {nominal}");
    assert_eq!(stage1.nominal.measures[0].pass, Some(true));
    let s1 = row(&stage1, "U1", "stuck_hi");
    assert_eq!(s1.severity, Some(2), "stage 1: 4.950495 V leaves 0.9..1.0 V");
    assert!(cascade_of(s1).is_empty());
    assert!(close_rel(value(measurement(s1, "V(OUT)")), 4.9504950495049505, 1e-9), "the 10 ohm from +5 V into the 1 k load: 5 * 1 k / 1.010 k V, got {}", value(measurement(s1, "V(OUT)")));

    let report = fmea_run(&c, &defs, Some(&["stuck_hi"]));
    let r = row(&report, "U1", "stuck_hi");
    assert_eq!(r.severity, Some(3));
    assert_eq!(cascade_of(r), vec![("R1".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())]);
    let step = &r.cascade[0];
    assert_eq!(step.step, 1);
    assert!(close_rel(step.value, 0.024507401235173022, 1e-9), "P = 4.950495^2 / 1 k = 24.507401 mW, got {}", step.value);
    assert!(close_rel(step.rating_value, 0.01, 1e-12));
    assert!(close_rel(step.pct, 245.07401235173023, 1e-9), "got {} %", step.pct);
    assert!(close_rel(value(measurement(r, "V(OUT)")), 5.0, 1e-9), "without the load the 10 ohm carries nothing: V(OUT) = +5 V, got {}", value(measurement(r, "V(OUT)")));
    assert_eq!(measurement(r, "V(OUT)").pass, Some(false));
    assert_eq!(report.summary.level_3, 1);
    assert_eq!(report.failed_runs, 0);
}

// ----------------------------------------------------------------------------------------- the two-step chain

/// The chain of two steps, judged on its last circuit. Nominal V(X) = 0.768640 V. R2 open raises X: R3 is
/// 3.322259^2 / 1 k = 11.0374 mW = 110.374 % of 10 mW (step 1, open), which lifts X to 4.975124 V; R4 is then
/// 4.975124^2 / 1 k = 24.7519 mW = 123.759 % of 20 mW (step 2, open); with only R5 100 k left, X = 9.900990 V and the
/// chain stops by itself (no W_CASCADE_DEPTH).
#[test]
fn a_two_step_chain_is_judged_on_its_last_circuit() {
    let c = load_fixture("cascade_depth");
    let defs = vec![def("V(X)", "V(X)", Some(4.0), Some(6.0)), def("I(V1)", "I(V1)", None, None)];
    assert_eq!(FmeaOptions::default().max_depth, 3, "the default cascade depth is 3 (BRIEF-E3 section 2.3)");
    let report = fmea_run(&c, &defs, Some(&["open"]));
    assert!(close_rel(nominal_value(&report.nominal.measures[0]), 0.76863950807071491, 1e-9));
    assert!(close_rel(nominal_value(&report.nominal.measures[1]), -0.0092313604919292847, 1e-9));

    let r = row(&report, "R2", "open");
    assert_eq!(r.severity, Some(3));
    assert_eq!(
        cascade_of(r),
        vec![
            ("R3".to_string(), "res".to_string(), "prated".to_string(), "open".to_string()),
            ("R4".to_string(), "res".to_string(), "prated".to_string(), "open".to_string()),
        ]
    );
    let first = &r.cascade[0];
    assert_eq!(first.step, 1);
    assert!(close_rel(first.value, 0.011037405768148252, 1e-9), "step 1: 3.322259^2 / 1 k = 11.037406 mW, got {}", first.value);
    assert!(close_rel(first.rating_value, 0.01, 1e-12));
    assert!(close_rel(first.pct, 110.37405768148251, 1e-9), "got {} %", first.pct);
    let second = &r.cascade[1];
    assert_eq!(second.step, 2);
    assert!(close_rel(second.value, 0.024751862577658972, 1e-9), "step 2: 4.975124^2 / 1 k = 24.751863 mW, got {}", second.value);
    assert!(close_rel(second.rating_value, 0.02, 1e-12));
    assert!(close_rel(second.pct, 123.75931288829487, 1e-9), "got {} %", second.pct);
    assert!(close_rel(value(measurement(r, "V(X)")), 9.9009900990099009, 1e-9), "the last circuit is after both steps: R5 only, got {}", value(measurement(r, "V(X)")));
    assert!(close_rel(value(measurement(r, "I(V1)")), -9.9009900990099017e-5, 1e-9));
    assert_eq!(measurement(r, "V(X)").pass, Some(false));
    assert!(r.warnings.iter().all(|w| !w.contains("W_CASCADE_DEPTH")), "the chain stopped by itself, so no depth warning: {:?}", r.warnings);

    // the other open rows have no cascade: stage 1 only, no W_CASCADE_DEPTH, no severity 3
    for other in report.rows.iter().filter(|x| !(x.part == "R2" && x.mode == "open")) {
        assert!(cascade_of(other).is_empty(), "{} {} must have no cascade", other.part, other.mode);
        assert_ne!(other.severity, Some(3), "{} {}", other.part, other.mode);
        assert!(other.warnings.iter().all(|w| !w.contains("W_CASCADE_DEPTH")), "{} {}", other.part, other.mode);
    }
    assert_eq!(report.summary.level_3, 1);
}

/// The same chain cut at `maxDepth` 1. The step-1 circuit is the last judged one: V(X) = 4.975124 V, which PASSes
/// 4..6 V, but R4 is still smoking at 123.759 % and has no step left, so the row stays severity 3 and its `warnings`
/// get exactly one `W_CASCADE_DEPTH` line naming R4 and `maxDepth`. At `maxDepth` 0 the row is stage 1: 3.322259 V,
/// severity 2, empty cascade, no warning.
#[test]
fn max_depth_one_cuts_a_still_smoking_chain_with_severity_three_and_the_warning() {
    let c = load_fixture("cascade_depth");
    let defs = vec![def("V(X)", "V(X)", Some(4.0), Some(6.0)), def("I(V1)", "I(V1)", None, None)];
    let cut = run_with(&c, options_depth(Some(&["open"]), 1), &defs);
    let r = row(&cut, "R2", "open");
    assert_eq!(r.severity, Some(3), "a part was destroyed and the last run was judged");
    assert_eq!(cascade_of(r), vec![("R3".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())]);
    assert_eq!(r.cascade[0].step, 1);
    assert!(close_rel(r.cascade[0].pct, 110.37405768148251, 1e-9));
    assert!(close_rel(value(measurement(r, "V(X)")), 4.9751243781094532, 1e-9), "the last circuit is after step 1 (R3 open, R4 still there): got {}", value(measurement(r, "V(X)")));
    assert!(close_rel(value(measurement(r, "I(V1)")), -0.0050248756218905476, 1e-9));
    assert_eq!(measurement(r, "V(X)").pass, Some(true), "the cut circuit passes 4..6 V: severity 3 is the destroyed part, not the final spec");

    let warnings: Vec<&str> = r.warnings.iter().filter(|w| w.starts_with("W_CASCADE_DEPTH")).map(String::as_str).collect();
    assert_eq!(warnings.len(), 1, "exactly one depth warning on the row: {:?}", r.warnings);
    let warning = warnings[0];
    assert!(warning.contains("R4"), "the warning names the part still over its rating: {warning}");
    assert!(warning.contains("maxDepth"), "the warning names the argument to raise: {warning}");

    let json = fmea::report_json(&cut);
    let jr = json_row(&json, "R2", "open");
    assert!(
        jr["warnings"].as_array().is_some_and(|ws| ws.iter().any(|w| w.as_str().is_some_and(|s| s.starts_with("W_CASCADE_DEPTH") && s.contains("R4") && s.contains("maxDepth")))),
        "the warning must reach the tool JSON: {jr}"
    );

    let zero = run_with(&c, options_depth(Some(&["open"]), 0), &defs);
    let z = row(&zero, "R2", "open");
    assert_eq!(z.severity, Some(2), "stage 1: 3.322259 V leaves 4..6 V");
    assert!(cascade_of(z).is_empty(), "maxDepth 0 runs no cascade step");
    assert!(close_rel(value(measurement(z, "V(X)")), 3.3222591362126241, 1e-9));
    assert!(close_rel(value(measurement(z, "I(V1)")), -0.0066777408637873747, 1e-9));
    assert!(zero.rows.iter().all(|x| x.warnings.iter().all(|w| !w.contains("W_CASCADE_DEPTH"))), "maxDepth 0 never warns");
    assert_eq!(zero.summary.level_3, 0);
}

// -------------------------------------------------------------------------------------------- no rating

/// A part with no rating can never smoke: the cascade needs a rating to compare with. The E2 divider has no
/// rating note at all (`no_rating` names V1, R1 and R2), so every cascade is empty and every row keeps E2's stage-1
/// severity and values, even though R1 short would be 200 % of the rated fixture's 50 mW.
#[test]
fn a_part_with_no_rating_can_never_smoke() {
    let c = load_fixture("divider");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = fmea_run(&c, &defs, Some(&["open", "short"]));
    assert_eq!(
        report.no_rating,
        vec!["V1".to_string(), "R1".to_string(), "R2".to_string()],
        "the parts with no rating note: the source V1 (which has no failure data) and both resistors"
    );
    assert_eq!(report.no_rating.len(), 3, "three of the three resolved parts carry no rating, so no cascade can start");
    assert!(report.no_rating.contains(&"R1".to_string()) && report.no_rating.contains(&"R2".to_string()), "the two parts that could smoke over prated carry no rating");
    assert_eq!(report.rows.len(), 4, "R1 and R2, open and short");
    for r in &report.rows {
        assert!(cascade_of(r).is_empty(), "{} {} cannot smoke: no rating", r.part, r.mode);
        assert_ne!(r.severity, Some(3), "a cascade needs ratings: {} {}", r.part, r.mode);
        assert!(r.warnings.iter().all(|w| !w.contains("W_CASCADE_DEPTH")), "{} {}", r.part, r.mode);
    }
    let r1 = row(&report, "R1", "short");
    assert_eq!(r1.severity, Some(2), "E2's stage-1 result for the unrated divider");
    assert!(close_rel(value(measurement(r1, "V(OUT)")), 10.0, 1e-12));
    assert_eq!(report.summary.level_3, 0);

    let json = fmea::report_json(&report);
    for jr in json["rows"].as_array().unwrap_or_else(|| panic!("no rows in {json}")) {
        assert_eq!(jr["cascade"].as_array().map(Vec::len), Some(0), "the cascade field is present and empty: {jr}");
    }
    assert_eq!(json["summary"]["severity"]["3"].as_u64(), Some(0), "{json}");
}

// ------------------------------------------------------------------------------- several parts in one step

/// Two parts reach SMOKE in the same run, so they fail in the same step: R1 short puts 10 V across R2 and R3, each
/// 0.1 W = 200 % of 50 mW, and both go open in step 1. The last circuit is V(OUT) = 10 V with no current. No part is
/// ever listed twice in the chain, and the mirror rows (R2 short, R3 short) destroy R1 and end with no current.
#[test]
fn two_parts_that_smoke_in_one_step_fail_together_and_no_part_fails_twice() {
    let c = load_fixture("cascade_two");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0)), def("I(V1)", "I(V1)", None, None)];
    let report = fmea_run(&c, &defs, Some(&["short"]));
    assert!(close_rel(nominal_value(&report.nominal.measures[0]), 3.3333333333333335, 1e-12));
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    let r = row(&report, "R1", "short");
    assert_eq!(r.severity, Some(3));
    assert_eq!(r.cascade.len(), 2, "both loads smoke in one run, so both are applied in one step: {:?}", cascade_of(r));
    let mut parts: Vec<&str> = r.cascade.iter().map(|s| s.part.as_str()).collect();
    parts.sort();
    assert_eq!(parts, vec!["R2", "R3"]);
    for step in &r.cascade {
        assert_eq!(step.step, 1, "{} is a step-1 failure", step.part);
        assert_eq!((step.kind.as_str(), step.rating.as_str(), step.mode.as_str()), ("res", "prated", "open"), "{}", step.part);
        assert!(close_rel(step.value, 0.1, 1e-9), "{}: 10^2 / 1 k = 0.1 W", step.part);
        assert!(close_rel(step.rating_value, 0.05, 1e-12), "{}", step.part);
        assert!(close_rel(step.pct, 200.0, 1e-9), "{}", step.part);
    }
    let mut seen = BTreeSet::new();
    for step in &r.cascade {
        assert!(seen.insert(step.part.clone()), "{} is listed twice in the chain", step.part);
    }
    assert!(close_rel(value(measurement(r, "V(OUT)")), 10.0, 1e-9));
    assert!(value(measurement(r, "I(V1)")).abs() < 1e-12, "both loads open: no current");

    for (part, mode) in [("R2", "short"), ("R3", "short")] {
        let mirror = row(&report, part, mode);
        assert_eq!(mirror.severity, Some(3), "{part} {mode}");
        assert_eq!(cascade_of(mirror), vec![("R1".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())], "{part} {mode}");
        assert!(value(measurement(mirror, "I(V1)")).abs() < 1e-12, "{part} {mode}: R1 open, no current");
    }
    assert_eq!(report.summary.level_3, 3);
}

// ------------------------------------------------------------------------- a part already smoking at nominal

/// R0 is over its rating before any fault (10 k across 10 V = 10 mW = 200 % of 5 mW): it is destroyed at nominal and
/// must never be counted as destroyed by a fault. R1 open creates no new smoke (cascade empty, stage-1 severity 2);
/// R1 short destroys only R2, and the last circuit still carries R0's 1 mA.
#[test]
fn a_part_already_smoking_in_the_nominal_run_is_not_destroyed_by_the_fault() {
    let c = load_fixture("cascade_nominal_smoke");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1)), def("I(V1)", "I(V1)", None, None)];
    // the premise, through P4's own report on the nominal circuit
    let op = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    let (_, lines) = bs_engine::stress::derate(&c, Some(&op), None, 80.0);
    let r0 = lines.iter().find(|l| l.part == "R0" && l.key == "prated").unwrap_or_else(|| panic!("no R0 prated line: {lines:#?}"));
    assert_eq!(r0.state, bs_engine::stress::DeratingState::Smoke, "R0 smokes in the nominal run: {r0:#?}");
    assert!(close_rel(r0.percent, 200.0, 1e-9));

    let report = fmea_run(&c, &defs, Some(&["open", "short"]));
    let open = row(&report, "R1", "open");
    assert!(cascade_of(open).is_empty(), "R0 was already smoke at nominal and is not destroyed by the fault: {:?}", cascade_of(open));
    assert_eq!(open.severity, Some(2), "V(OUT) = 0 V leaves 4.9..5.1 V");
    assert_eq!(measurement(open, "V(OUT)").pass, Some(false));
    assert!(open.warnings.iter().all(|w| !w.contains("W_CASCADE_DEPTH")));

    let short = row(&report, "R1", "short");
    assert_eq!(short.severity, Some(3));
    assert_eq!(cascade_of(short), vec![("R2".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())], "R0 is not in the chain");
    assert!(close_rel(value(measurement(short, "V(OUT)")), 10.0, 1e-9));
    assert!(close_rel(value(measurement(short, "I(V1)")), -1e-3, 1e-9), "R2 open leaves only R0: 10 V / 10 k = 1 mA");

    let mirror = row(&report, "R2", "short");
    assert_eq!(cascade_of(mirror), vec![("R1".to_string(), "res".to_string(), "prated".to_string(), "open".to_string())]);
    assert_eq!(measurement(mirror, "V(OUT)").value, None);
    assert!(close_rel(value(measurement(mirror, "I(V1)")), -1e-3, 1e-9), "R1 open leaves only R0");
    assert_eq!(report.summary.level_3, 2);
    assert_eq!(report.failed_runs, 1, "R0 short crowbars the source: the one severity-4 row stays 4");

    // the normally harmless rows are untouched by R0's nominal smoke; R0 open is severity 1, not 0: V(OUT) does not
    // move but the unlimited I(V1) does (-6 mA -> -5 mA = -16.67 %, over the 1 % band)
    assert_eq!(row(&report, "R0", "open").severity, Some(1), "removing R0 moves I(V1) from -6 mA to -5 mA = -16.67 %, so stage 1 scores it 1; the cascade is empty, so R0 is not destroyed");
    assert_eq!(row(&report, "R0", "short").severity, Some(4), "shorting R0 crowbars the 10 V source");
}

// --------------------------------------------------------------------------------------------- determinism

/// Same seed, same chain: the report JSON on one thread and on six is byte-identical, and a repeat of the same seed
/// is identical too, including the two-step `cascade` (BRIEF-E2 plan 3.6 E, the rule E3 keeps).
#[test]
fn same_seed_same_cascade_on_one_or_six_threads() {
    let c = load_fixture("cascade_depth");
    let defs = vec![def("V(X)", "V(X)", Some(4.0), Some(6.0)), def("I(V1)", "I(V1)", None, None)];
    let _reset = ThreadsReset(threads::setting());
    threads::set(Some(1));
    let one = run_with(&c, options_depth(Some(&["open"]), 3), &defs);
    threads::set(Some(6));
    let six = run_with(&c, options_depth(Some(&["open"]), 3), &defs);
    assert_eq!(one.seed, 1, "the default seed is 1 and is echoed");
    assert_eq!(six.seed, 1);
    assert_eq!(
        serde_json::to_string(&fmea::report_json(&one)).unwrap_or_else(|e| panic!("one-thread report: {e}")),
        serde_json::to_string(&fmea::report_json(&six)).unwrap_or_else(|e| panic!("six-thread report: {e}")),
        "the cascade report must be identical on 1 and 6 threads at the same seed"
    );
    let again = run_with(&c, options_depth(Some(&["open"]), 3), &defs);
    assert_eq!(
        serde_json::to_string(&fmea::report_json(&again)).unwrap_or_else(|e| panic!("repeat report: {e}")),
        serde_json::to_string(&fmea::report_json(&one)).unwrap_or_else(|e| panic!("one-thread report: {e}")),
        "the same seed must give the same cascade"
    );
    let r = row(&one, "R2", "open");
    assert_eq!(
        cascade_of(r),
        vec![
            ("R3".to_string(), "res".to_string(), "prated".to_string(), "open".to_string()),
            ("R4".to_string(), "res".to_string(), "prated".to_string(), "open".to_string()),
        ]
    );
}

// ------------------------------------------------------------------------------------------ stage-1 identity

/// `maxDepth` 0 is stage 1 exactly: the rated divider shows E2's severities and values (drift 1, open/short 2) with
/// no cascade and no severity 3. And a circuit with no cascade is unchanged whether stage 2 is off or on (default 3):
/// the unrated divider's rows, severities, warnings and measurement bits are identical in both runs.
#[test]
fn max_depth_zero_is_the_stage_one_result() {
    let c = load_fixture("cascade_divider");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0)), def("I(V1)", "I(V1)", None, None)];
    let report = run_with(&c, options_depth(None, 0), &defs);
    assert_eq!(report.rows.len(), 6, "R1 and R2: open, drift, short");
    for r in &report.rows {
        assert!(cascade_of(r).is_empty(), "maxDepth 0 runs no cascade: {} {}", r.part, r.mode);
        assert_ne!(r.severity, Some(3), "{} {}", r.part, r.mode);
    }
    assert_eq!(row(&report, "R1", "open").severity, Some(2), "0 V leaves 3..7 V");
    assert!(close_rel(value(measurement(row(&report, "R1", "open"), "V(OUT)")), 0.0, 1e-12));
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "10 V leaves 3..7 V");
    assert!(close_rel(value(measurement(row(&report, "R2", "open"), "V(OUT)")), 10.0, 1e-12));
    assert_eq!(row(&report, "R1", "drift").severity, Some(1), "4 V passes 3..7 V but moved -20 %");
    assert_eq!(row(&report, "R2", "drift").severity, Some(1), "6 V passes 3..7 V but moved +20 %");
    assert_eq!(row(&report, "R1", "short").severity, Some(2), "stage 1: V(OUT) = 10 V fails 3..7 V");
    assert_eq!(row(&report, "R2", "short").severity, Some(2), "OUT is ground: the missing V(OUT) FAILs");
    assert_eq!(report.summary.level_3, 0);
    let json = fmea::report_json(&report);
    assert_eq!(json["summary"]["severity"]["3"].as_u64(), Some(0), "{json}");
    for jr in json["rows"].as_array().unwrap_or_else(|| panic!("no rows in {json}")) {
        assert_eq!(jr["cascade"].as_array().map(Vec::len), Some(0), "the cascade column is present and empty: {jr}");
    }

    // a circuit that cannot cascade is identical with stage 2 off and with stage 2 on at its default depth
    let unrated = load_fixture("divider");
    let stage1 = run_with(&unrated, options_depth(None, 0), &defs);
    let stage2 = run_with(&unrated, FmeaOptions::default(), &defs);
    assert_eq!(stage1.rows.len(), stage2.rows.len());
    for (a, b) in stage1.rows.iter().zip(&stage2.rows) {
        assert_eq!((a.part.as_str(), a.mode.as_str()), (b.part.as_str(), b.mode.as_str()));
        assert_eq!(a.severity, b.severity, "{} {} severity differs between stage 1 and stage 2", a.part, a.mode);
        assert_eq!(a.warnings, b.warnings, "{} {}", a.part, a.mode);
        assert!(cascade_of(b).is_empty(), "{} {} cannot cascade without a rating", b.part, b.mode);
        assert_eq!(a.measurements.len(), b.measurements.len());
        for (ma, mb) in a.measurements.iter().zip(&b.measurements) {
            assert_eq!(ma.value.map(f64::to_bits), mb.value.map(f64::to_bits), "{} {} measurement {}", a.part, a.mode, ma.name);
            assert_eq!(ma.pass, mb.pass, "{} {} measurement {}", a.part, a.mode, ma.name);
        }
    }
    for (ma, mb) in stage1.nominal.measures.iter().zip(&stage2.nominal.measures) {
        assert_eq!(ma.value.map(f64::to_bits), mb.value.map(f64::to_bits), "nominal {}", ma.name);
        assert_eq!(ma.pass, mb.pass);
    }
}
