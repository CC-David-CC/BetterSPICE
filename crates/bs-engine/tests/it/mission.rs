//! Mission-time failure probability (tracker item E4, failure analysis stage 3): the tests-first contract for the
//! probability a part failure takes the circuit out of its limits over a mission time, from the FMEA rows and the
//! table's generic rates.
//!
//! The feature does not exist on the base tree: [`bs_engine::fmea::FmeaOptions`] has no `mission_hours` and
//! [`bs_engine::fmea::FmeaReport`] has no `probability`, so this file does not compile there. The tests were written
//! first and are not edited to fit the build.
//!
//! # The model
//!
//! * FIT is one failure per 1e9 part-hours, so a rate `lambda` in FIT is `lambda * 1e-9` failures per hour.
//! * Mission time `T` is **hours**, never seconds or years.
//! * A part's counted rate is `fit * sum(share of its rows whose severity is 2 or 3)`, in FIT.
//! * One part: `P = 1 - exp(-lambda * T * 1e-9)`; the parts are independent and in series, so the system figure is
//!   `P_sys = 1 - product(1 - P_part) = 1 - exp(-lambda_sys * T * 1e-9)`.
//! * No repair, no wear-out, constant rate, independence: a first-order estimate. The rates are the table's generic
//!   40 C class values, not a standard or a vendor figure; no confidence interval is claimed. The temperature is not
//!   part of v1 and nothing here reads or needs a rating note (a rating only matters to the cascade).
//!
//! # The API contract this file fixes
//!
//! ```text
//! bs_engine::fmea::FmeaOptions
//!     pub mission_hours: f64,                 // default 0.0 = off; > 0 adds the probability
//! bs_engine::fmea::FmeaReport
//!     pub probability: Option<...>,           // None when mission_hours is 0
//! ```
//!
//! `mission_hours` 0.0 (the default) means **off**: no probability block, no probability refusal, and the report is
//! the E2/E3 report (P at T = 0 is 0, so there is nothing to print). A value above 0 turns the feature on. The refusal
//! rules that apply while it is on are below.
//!
//! [`bs_engine::fmea::report_json`] gains exactly this block when `mission_hours > 0` (and no `probability` key at
//! all when it is 0):
//!
//! ```json
//! "probability": {
//!   "missionHours": 100000,
//!   "part": [
//!     {"part": "R1", "kind": "res", "lambdaFit": 1000, "pFail": 0.09516258196404048}
//!   ],
//!   "lambdaFit": 1000,
//!   "pFail": 0.09516258196404048,
//!   "system": {"parts": 1, "lambdaFit": 1000, "pFail": 0.09516258196404048},
//!   "noRate": []
//! }
//! ```
//!
//! * `missionHours` echoes the request, in hours.
//! * `part` is the per-part list in circuit order: one entry per part that resolves to a known rate (its own `fit`
//!   note, else its family's, else its kind's) **and has at least one failure mode**, including parts whose counted
//!   rate is 0 (a `fit` of 0, or every row 0/1/4/unsupported), so "this part has no effect on the property" is
//!   visible rather than a missing entry. `lambdaFit` is the part's counted rate (FIT) and `pFail` its exponential.
//!   A part with no failure data is not in the list (it is named by the existing top-level `noFailureData`).
//! * `noRate` names, in circuit order, the parts that have failure modes but no rate note and therefore no family or
//!   kind rate to borrow (a part's own `fm` list with no `fit`). They are excluded from the sum and named, never
//!   estimated from the row's 1.0 ordering fallback. `lambdaFit`/`pFail` are the system's sum and probability;
//!   `system` repeats them with `parts` (the number of parts in the product, i.e. `part.len()`).
//! * Numbers are fractions (0..1), not percent; a reader multiplies by 100 for a percentage.
//!
//! # What counts (the one semantic rule)
//!
//! A row counts as a failure when its `severity` is `Some(2)` (a measured limit left its range) or `Some(3)` (the
//! cascade destroyed at least one further part). A row with severity 0 (no effect), 1 (degraded but inside the limits),
//! 4 (could not be judged), or `None` (the transform does not apply: unsupported) does **not** count. The figure is
//! therefore the probability that the circuit fails by "a measured limit leaves its range, or a fault destroys a part";
//! it is a **lower bound** for the modes that ran, because the severity-4 and unsupported rows and the parts without
//! data or rate are left out, and the docs/notes must say so.
//!
//! A severity-3 row counts **once**, for the part whose fault caused the destruction. The parts the cascade destroyed
//! are not added a second time: their own rates are already in the series sum through their own rows, and adding the
//! destruction again would count the same part-hour twice. Stage 2 can turn a stage-1 row that was 0 or 1 into
//! severity 3, so the probability **can rise when `maxDepth` > 0**; that is pinned by
//! `a_cascade_can_add_a_counted_failure`.
//!
//! A part's own `fit: 0` is allowed and means "declared not to fail": it stays in `part` with `lambdaFit: 0` and
//! `pFail: 0` (the kind's rate must not be used instead). A part with modes but no rate at all goes to `noRate`; the
//! row's `rateFit` is the build plan's 1.0 ordering fallback and is never a probability input.
//!
//! # Refusals and the modes filter
//!
//! While `mission_hours > 0`, `run` refuses with `E_PARAM` when the request has no measurement at all (nothing can be
//! judged) and when no part of the circuit has failure data (a 0 probability would read as safety); the messages name
//! the missing measurement / failure data. A `modes` filter is allowed: the block then covers those modes only, and
//! the MCP/CLI note says so. Without a mission time every refusal above is absent (the feature is off).
//!
//! # CSV
//!
//! [`bs_engine::fmea::csv_report`] gains a `pFail` column as the new **last** column, after `cascade` (the header
//! becomes `part,...,cascade,birnbaum,importanceRank,pFail` since E4b added the importance columns; the existing
//! `header.ends_with(",cascade")` assertion in `fmea.rs` moves to the new last column, not weaker). A counted row's cell
//! is `1 - exp(-rateFit * share * T * 1e-9)` when the part has a known rate; it is empty when the row does not count,
//! when the part has no known rate (never the row's 1.0 fallback), and when no mission time was given (the column
//! exists, but every cell is empty).
//!
//! # CLI and MCP
//!
//! The `fmea` tool gains the number argument `missionHours` (hours, above 0; 0 is off), the schema-derived CLI flag
//! `--mission-hours`, and the plain-language notes (the system figure and FIT sum, the counted set and the
//! severity-3 rule, the lower-bound line and the generic-rates/no-CI caution). The engine surface is what this file
//! tests; the CLI/MCP plumbing is covered by the builder's `bspice app fmea --mission-hours` and MCP tests.
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, all new in E4)
//!
//! | file | circuit | hand value |
//! |---|---|---|
//! | `mission_one_load` | 10 V across R1 1 k, R1 fit 1000, one open mode (share 1), `I(V1)` limited -11..-9 mA | R1 open 0 A FAIL (2); 1000 FIT at 1e5 h = 0.09516258196404048 |
//! | `mission_series` | the divider, R1/R2 fit 1000 each, one open mode each, V(OUT) 4.9..5.1 V | 2000 FIT at 1e5 h = 0.18126924692201818 = 1 - (1-p)^2 |
//! | `mission_mockup` | the same divider with the approved design's 9.5 FIT and 28 FIT | 0.00083185381761763377 (0.0832 %), 0.0024497943440066061 (0.2450 %), system 0.0032796102908467795 at 87600 h |
//! | `mission_zero_fit` | the divider, R1 fit 1000, R2 fit 0, one open mode each | lambda 1000 FIT; R2 in `part` with 0 and 0 |
//! | `mission_no_rate` | the divider, R1 fit 1000, R2 one open mode and no fit | lambda 1000 FIT; `noRate: ["R2"]` |
//! | `mission_severity` | the E2 severity circuit with fits R1 1000, R2 500, R4 100 | counted .59 + .05 per divider part: lambda 640 + 320 = 960 FIT, P(1e5 h) = 0.091535983931293807 |
//! | `mission_cascade_hold` | two 10 V sources, R2 1 k (prated 1 W) and R3 1 k (prated 50 mW) on one branch, V(REF) limited 9..11 V, fits 1000, one short mode each | maxDepth 0: lambda 0; maxDepth 3: R2 short destroys R3, lambda 1000 FIT, P(87600 h) = 0.083872745655345859 |
//! | `mission_cascade_count` | the E3 rated divider, fits 1000 and one short mode each, V(OUT) 3..7 V | both short rows severity 3: lambda 2000 FIT, P(1e5 h) = 0.18126924692201818 |
//! | `mission_no_data` | one ideal source | refused: no failure data |
//!
//! The existing `opamp_follower` fixture supplies the unsupported row (U1's `drift` needs a `vos` the part does not
//! set).

use crate::common::close_rel;
use bs_engine::diag::codes;
use bs_engine::fmea::{self, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::MeasureDef;
use bs_engine::threads;
use bs_engine::Circuit;
use serde_json::Value;

// Hand values of the closed forms, computed with f64 (see the module doc and REPORT.md section 2).
const P_1000_1E5: f64 = 0.09516258196404048;
const P_2000_1E5: f64 = 0.18126924692201818;
const P_9_5_87600: f64 = 0.00083185381761763377;
const P_28_87600: f64 = 0.0024497943440066061;
const P_37_5_87600: f64 = 0.0032796102908467795;
const P_1000_87600: f64 = 0.083872745655345859;
const P_960_1E5: f64 = 0.091535983931293807;
const P_640_1E5: f64 = 0.061995000469270534;
const P_320_1E5: f64 = 0.0314934179208024;
const P_590_1E5: f64 = 0.057293230842900278;
const P_295_1E5: f64 = 0.029069122358805766;
const P_885_1E5: f64 = 0.084696889264002428;

/// A test's tolerance for one of the closed forms: the engine computes `exp` with `crate::math::exp` (correctly
/// rounded), the constants above with the platform `f64`; one part per 1e11 is far inside 1e-12 relative.
const CLOSED: f64 = 1e-12;

/// The failure fixtures' folder (`CARGO_MANIFEST_DIR/tests/fixtures/failure`), the E2/E3 layout.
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

/// The request of every test: the default analysis, seed and band, with the mission time set.
fn at(hours: f64) -> FmeaOptions {
    FmeaOptions { mission_hours: hours, ..Default::default() }
}

fn run_with(c: &Circuit, options: FmeaOptions, defs: &[MeasureDef]) -> FmeaReport {
    fmea::run(c, &options, defs).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn row<'a>(report: &'a FmeaReport, part: &str, mode: &str) -> &'a FmeaRow {
    report
        .rows
        .iter()
        .find(|r| r.part == part && r.mode == mode)
        .unwrap_or_else(|| panic!("no {part} {mode} row; the rows are {:?}", report.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str())).collect::<Vec<_>>()))
}

fn assert_close(what: &str, got: f64, want: f64, rel: f64) {
    assert!(close_rel(got, want, rel), "{what}: got {got:?}, want {want:?} (relative tolerance {rel})");
}

// ------------------------------------------------------------------------------------------- the probability block

/// The `probability` block of the tool JSON; fails loudly (with the whole JSON) when the feature did not produce one.
fn block(report: &FmeaReport) -> Value {
    let json = fmea::report_json(report);
    match json.get("probability") {
        Some(v) if !v.is_null() => v.clone(),
        _ => panic!("no probability block in the report JSON: {json}"),
    }
}

fn number(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or_else(|| panic!("`{key}` is not a number in {value}"))
}

fn part_names(block: &Value) -> Vec<&str> {
    block
        .get("part")
        .and_then(Value::as_array)
        .map(|parts| parts.iter().filter_map(|p| p.get("part").and_then(Value::as_str)).collect())
        .unwrap_or_else(|| panic!("no part array in {block}"))
}

fn part_entry<'a>(block: &'a Value, part: &str) -> &'a Value {
    block
        .get("part")
        .and_then(Value::as_array)
        .and_then(|parts| parts.iter().find(|p| p.get("part").and_then(Value::as_str) == Some(part)))
        .unwrap_or_else(|| panic!("no `{part}` entry in {block}"))
}

fn system(block: &Value) -> &Value {
    block.get("system").unwrap_or_else(|| panic!("no system object in {block}"))
}

// ----------------------------------------------------------------------------------------------------- the CSV

/// The CSV data row of one (part, mode) — the first three columns are never quoted, so they can be split off.
fn csv_row<'a>(csv: &'a str, part: &str, mode: &str) -> &'a str {
    csv.lines()
        .skip(1)
        .find(|line| {
            let mut fields = line.split(',');
            fields.next() == Some(part) && fields.next().is_some() && fields.next() == Some(mode)
        })
        .unwrap_or_else(|| panic!("no CSV row for {part} {mode} in:\n{csv}"))
}

/// The last CSV column of a line (the pFail cell).
fn csv_last(line: &str) -> &str {
    line.rsplit(',').next().unwrap_or_default()
}

fn csv_cell(line: &str) -> Option<f64> {
    let cell = csv_last(line);
    if cell.is_empty() {
        None
    } else {
        Some(cell.parse::<f64>().unwrap_or_else(|e| panic!("pFail cell {cell:?} of {line:?} is not a number: {e}")))
    }
}

// ----------------------------------------------------------------------------------------------- determinism

/// Puts the process-wide thread setting back even when an assertion below panics, so a failed test cannot leave the
/// other tests in this binary running with a different thread count (the E2/E3 pattern).
struct ThreadsReset(Option<usize>);

impl Drop for ThreadsReset {
    fn drop(&mut self) {
        threads::set(self.0);
    }
}

// ----------------------------------------------------------------------------------------------- the closed forms

/// The one-part closed form: R1 has fit 1000, one open mode with share 1, and its open leaves 0 A outside
/// -11..-9 mA, so the row is severity 2 and counts. 1000 FIT over 100000 h is `1 - exp(-0.1)` =
/// **0.09516258196404048** (9.5162581964 %). The block echoes the mission time, the FIT sum and the per-part entry,
/// and `system` repeats the same numbers for the one part in the product.
#[test]
fn one_part_1000_fit_over_100000_hours() {
    let c = load_fixture("mission_one_load");
    let defs = vec![def("I(V1)", "I(V1)", Some(-11e-3), Some(-9e-3))];
    let report = run_with(&c, at(100_000.0), &defs);
    assert!(report.probability.is_some(), "a positive mission time must produce the probability");

    let open = row(&report, "R1", "open");
    assert_eq!(open.severity, Some(2), "R1 open leaves 0 A, outside the -11..-9 mA limit");
    assert_eq!(open.share, 1.0, "the fixture's one open mode has share 1");
    assert_eq!(open.rate_fit, 1000.0, "the row carries the part's own fit");

    let b = block(&report);
    assert_close("missionHours", number(&b, "missionHours"), 100_000.0, 1e-15);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1"], "only R1 has modes and a rate; V1 has no failure data");
    let r1 = part_entry(&b, "R1");
    assert_eq!(r1.get("kind").and_then(Value::as_str), Some("res"));
    assert_close("R1 lambdaFit", number(r1, "lambdaFit"), 1000.0, CLOSED);
    assert_close("R1 pFail", number(r1, "pFail"), P_1000_1E5, CLOSED);
    let sys = system(&b);
    assert_eq!(sys.get("parts").and_then(Value::as_u64), Some(1), "one part in the product");
    assert_close("system lambdaFit", number(sys, "lambdaFit"), 1000.0, CLOSED);
    assert_close("system pFail", number(sys, "pFail"), P_1000_1E5, CLOSED);
    assert!(b.get("noRate").and_then(Value::as_array).is_some_and(Vec::is_empty), "no part lacks a rate here: {b}");
}

/// Two parts in series: R1 and R2 both have fit 1000 and one open mode (share 1); both opens FAIL the 4.9..5.1 V
/// limit, so both count. 2000 FIT over 100000 h is `1 - exp(-0.2)` = **0.18126924692201818** (18.1269246922 %), the
/// same as the product `1 - (1 - p)^2`, and the per-part entries carry the one-part number.
#[test]
fn two_parts_in_series_follow_the_product_form() {
    let c = load_fixture("mission_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(100_000.0), &defs);
    assert_eq!(row(&report, "R1", "open").severity, Some(2), "R1 open leaves OUT at 0 V");
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "R2 open leaves OUT at 10 V");

    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 2000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_2000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "circuit order, one entry per part");
    let p1 = number(part_entry(&b, "R1"), "pFail");
    let p2 = number(part_entry(&b, "R2"), "pFail");
    assert_close("R1 pFail", p1, P_1000_1E5, CLOSED);
    assert_close("R2 pFail", p2, P_1000_1E5, CLOSED);
    assert_close("the series product 1 - (1-p1)(1-p2)", number(&b, "pFail"), 1.0 - (1.0 - p1) * (1.0 - p2), CLOSED);
    let sys = system(&b);
    assert_eq!(sys.get("parts").and_then(Value::as_u64), Some(2));
    assert_close("system lambdaFit", number(sys, "lambdaFit"), 2000.0, CLOSED);
    assert_close("system pFail", number(sys, "pFail"), P_2000_1E5, CLOSED);
}

/// The approved design's cross-check (`docs/design-120/failure-estimate.md`): 9.5 FIT over 87600 h (10 years) is
/// `1 - exp(-0.0008322)` = **0.0008318538** (0.0832 %), 28 FIT is `1 - exp(-0.0024528)` = **0.0024497943**
/// (0.2450 %), and the 37.5 FIT system is **0.0032796103**, the serial product of the two.
#[test]
fn the_mockup_rates_over_ten_years() {
    let c = load_fixture("mission_mockup");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(87_600.0), &defs);
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 37.5, CLOSED);
    let supply = number(part_entry(&b, "R1"), "pFail");
    let reading = number(part_entry(&b, "R2"), "pFail");
    assert_close("9.5 FIT over 87600 h", supply, P_9_5_87600, CLOSED);
    assert_close("28 FIT over 87600 h", reading, P_28_87600, CLOSED);
    assert_close("system 37.5 FIT over 87600 h", number(&b, "pFail"), P_37_5_87600, CLOSED);
    assert_close("the system is the serial product", number(&b, "pFail"), 1.0 - (1.0 - supply) * (1.0 - reading), CLOSED);
    assert_close("system.pFail is the system figure", number(system(&b), "pFail"), P_37_5_87600, CLOSED);
}

/// A part's own `fit: 0` is a declaration that it never fails: R2 stays in `part` with `lambdaFit: 0` and
/// `pFail: 0`, its open row is still a severity-2 FAIL (so the report does not hide it), and the system keeps R1's
/// 1000 FIT and 9.5162581964 %. A 0 must not fall back to the resistor kind's 2.0 FIT.
#[test]
fn a_zero_fit_part_is_declared_safe() {
    let c = load_fixture("mission_zero_fit");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(100_000.0), &defs);
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "R2 open leaves OUT at 10 V, so the row is still listed");

    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "the zero-fit part stays visible");
    let safe = part_entry(&b, "R2");
    assert_eq!(number(safe, "lambdaFit"), 0.0, "fit 0 means lambda 0, not the kind's 2.0 FIT");
    assert_eq!(number(safe, "pFail"), 0.0);
    assert_close("R1 lambdaFit", number(part_entry(&b, "R1"), "lambdaFit"), 1000.0, CLOSED);
    let sys = system(&b);
    assert_eq!(sys.get("parts").and_then(Value::as_u64), Some(2));
    assert_close("system lambdaFit", number(sys, "lambdaFit"), 1000.0, CLOSED);
    assert_close("system pFail", number(sys, "pFail"), P_1000_1E5, CLOSED);
}

/// A mission time of 0 (the default) is off: `P(T = 0) = 0`, so there is no probability block, no refusal for a
/// measurement-less or data-less request, and the JSON is exactly the no-mission JSON. A mission time above 0 turns
/// the feature on (the neighbouring tests), so this is the "0 -> 0" boundary, not a refusal.
#[test]
fn a_zero_mission_time_turns_the_probability_off() {
    assert_eq!(FmeaOptions::default().mission_hours, 0.0, "the default is off");
    let c = load_fixture("mission_one_load");
    let defs = vec![def("I(V1)", "I(V1)", Some(-11e-3), Some(-9e-3))];
    let default = run_with(&c, FmeaOptions::default(), &defs);
    let zero = run_with(&c, at(0.0), &defs);
    assert!(default.probability.is_none(), "no mission time means no probability");
    assert!(zero.probability.is_none(), "missionHours 0 means P = 0 and no block");
    let j = fmea::report_json(&default);
    assert!(j.get("probability").is_none(), "the JSON has no probability key without a mission time: {j}");
    assert_eq!(serde_json::to_string(&j).unwrap_or_else(|e| panic!("report JSON: {e}")), serde_json::to_string(&fmea::report_json(&zero)).unwrap_or_else(|e| panic!("report JSON: {e}")), "0.0 is the default request");
    // the refusals below belong to a positive mission time only
    let nodata = load_fixture("mission_no_data");
    let v_in = vec![def("V(IN)", "V(IN)", Some(9.0), Some(11.0))];
    assert!(fmea::run(&nodata, &at(0.0), &v_in).is_ok(), "missionHours 0 is off, not a data-less refusal");
    assert!(fmea::run(&c, &at(0.0), &[]).is_ok(), "missionHours 0 is off, not a measurement-less refusal");
}

// ----------------------------------------------------------------------------------------------- what counts

/// From one fixture, every severity class with its rate: R4 open is severity 0 and R4 drift 0 (a part across the ideal
/// source moves nothing), R1/R2 drift are 1 (inside 3..7 V but moved 20 %), R1/R2 open and short are 2 (a FAIL), R4
/// short is 4 (the source crowbar cannot be judged). Only the 2s count: lambda = 1000 * (.59 + .05) + 500 * (.59 +
/// .05) + 100 * 0 = **960 FIT**, `P = 1 - exp(-0.096)` = **0.091535983931293807** at 100000 h. The expected sum is
/// also recomputed from `report.rows` and each row's own severity, so the test fails if any other class slips in.
#[test]
fn only_severity_two_and_three_rows_count() {
    let c = load_fixture("mission_severity");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let report = run_with(&c, at(100_000.0), &defs);
    // The fixture's severity classes (the E2 fixture with rates; the measurement is the same 3..7 V window).
    assert_eq!(row(&report, "R4", "open").severity, Some(0), "R4 open changes nothing: level 0");
    assert_eq!(row(&report, "R4", "drift").severity, Some(0), "R4 drift changes nothing: level 0");
    assert_eq!(row(&report, "R1", "drift").severity, Some(1), "R1 x1.5 gives 4 V: inside 3..7 V but -20 %");
    assert_eq!(row(&report, "R2", "drift").severity, Some(1));
    assert_eq!(row(&report, "R1", "open").severity, Some(2));
    assert_eq!(row(&report, "R1", "short").severity, Some(2));
    assert_eq!(row(&report, "R2", "open").severity, Some(2));
    assert_eq!(row(&report, "R2", "short").severity, Some(2));
    assert_eq!(row(&report, "R4", "short").severity, Some(4), "R4 short crowbars the 10 V source");

    let fit = |part: &str| match part {
        "R1" => 1000.0,
        "R2" => 500.0,
        "R4" => 100.0,
        other => panic!("unexpected part {other}"),
    };
    let mut counted = 0.0;
    for r in &report.rows {
        if matches!(r.severity, Some(2) | Some(3)) {
            counted += fit(r.part.as_str()) * r.share;
        }
    }
    assert_close("the counted rows' own sum", counted, 960.0, CLOSED);

    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), counted, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_960_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2", "R4"], "circuit order; R4 has modes and a rate even at lambda 0");
    assert_close("R1 lambdaFit (open .59 + short .05)", number(part_entry(&b, "R1"), "lambdaFit"), 640.0, CLOSED);
    assert_close("R1 pFail", number(part_entry(&b, "R1"), "pFail"), P_640_1E5, CLOSED);
    assert_close("R2 lambdaFit", number(part_entry(&b, "R2"), "lambdaFit"), 320.0, CLOSED);
    assert_close("R2 pFail", number(part_entry(&b, "R2"), "pFail"), P_320_1E5, CLOSED);
    assert_eq!(number(part_entry(&b, "R4"), "lambdaFit"), 0.0, "R4's 0 and 4 rows do not count");
    assert_eq!(number(part_entry(&b, "R4"), "pFail"), 0.0);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(3));
}

/// A part with failure modes but no rate (its own `fm` list and no `fit` note) is excluded from the sum and named in
/// `noRate`; the row's 1.0 ordering fallback never becomes a probability. R2 open still FAILs the 4.9..5.1 V limit
/// (severity 2) but adds nothing: lambda = R1's **1000 FIT**, P = **9.5162581964 %** at 100000 h, and the part list
/// holds R1 only.
#[test]
fn a_part_without_a_rate_is_excluded_and_named() {
    let c = load_fixture("mission_no_rate");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(100_000.0), &defs);
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "the mode runs and FAILs; only its rate is unknown");

    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1"], "a no-rate part is not in the per-part list");
    let no_rate: Vec<&str> = b.get("noRate").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    assert_eq!(no_rate, vec!["R2"], "the excluded part is named: {b}");
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(1));
}

/// A severity-3 row counts once, for the part whose fault caused the destruction. Both short rows of the rated
/// divider destroy the other resistor (R1 short -> R2 open, R2 short -> R1 open); each row counts its own 1000 FIT,
/// the destroyed part is not added again (that would give 3000 FIT), and every part appears once: lambda = **2000
/// FIT**, P = **18.1269246922 %** at 100000 h.
#[test]
fn a_destructive_row_counts_once_and_not_its_destroyed_part() {
    let c = load_fixture("mission_cascade_count");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let report = run_with(&c, FmeaOptions { modes: vec!["short".into()], ..at(100_000.0) }, &defs);

    let r1 = row(&report, "R1", "short");
    let r2 = row(&report, "R2", "short");
    assert_eq!(r1.severity, Some(3), "R1 short destroys R2");
    assert_eq!(r2.severity, Some(3), "R2 short destroys R1");
    assert_eq!((r1.cascade.len(), r1.cascade[0].part.as_str(), r1.cascade[0].mode.as_str()), (1, "R2", "open"), "{r1:#?}");
    assert_eq!((r2.cascade.len(), r2.cascade[0].part.as_str(), r2.cascade[0].mode.as_str()), (1, "R1", "open"), "{r2:#?}");
    assert_eq!(report.summary.level_3, 2);

    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 2000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_2000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "one entry per part, never one per destruction");
    let lambda_r1 = number(part_entry(&b, "R1"), "lambdaFit");
    let lambda_r2 = number(part_entry(&b, "R2"), "lambdaFit");
    assert_close("R1 lambdaFit", lambda_r1, 1000.0, CLOSED);
    assert_close("R2 lambdaFit", lambda_r2, 1000.0, CLOSED);
    assert_close("sum of the part rates is the system rate", lambda_r1 + lambda_r2, number(&b, "lambdaFit"), CLOSED);
    assert_close("system lambdaFit", number(system(&b), "lambdaFit"), 2000.0, CLOSED);
}

/// The cascade can add a counted failure: at `maxDepth` 0 the R2 short row is a severity-1 row (V(REF) is held at
/// 10 V by a second source, so nothing moves, but the new `W_OVER_POWER` warning for R3 keeps it out of level 0) and
/// lambda is 0. With the default cascade, R2 short puts 10 V across R3 (200 % of its 50 mW rating), R3 is destroyed
/// open and the row becomes severity 3: lambda = R2's short-mode rate = **1000 FIT**, P = **8.3872745655 %** at
/// 87600 h. R3's own short row stays severity 0 (R2 is only at 10 % of its 1 W rating), so the destroyed R3 is not
/// added a second time (that would give 2000 FIT).
#[test]
fn a_cascade_can_add_a_counted_failure() {
    let c = load_fixture("mission_cascade_hold");
    let defs = vec![def("V(REF)", "V(REF)", Some(9.0), Some(11.0))];

    let stage_one = run_with(&c, FmeaOptions { max_depth: 0, ..at(87_600.0) }, &defs);
    assert_eq!(row(&stage_one, "R2", "short").severity, Some(1), "V(REF) does not move, but the new W_OVER_POWER for R3 makes the row level 1");
    assert_eq!(row(&stage_one, "R3", "short").severity, Some(0));
    let b1 = block(&stage_one);
    assert_eq!(number(&b1, "lambdaFit"), 0.0, "no counted row at stage 1");
    assert_eq!(number(&b1, "pFail"), 0.0);

    let full = run_with(&c, at(87_600.0), &defs);
    let r2 = row(&full, "R2", "short");
    assert_eq!(r2.severity, Some(3), "R2 short destroys R3 through the cascade");
    assert_eq!((r2.cascade.len(), r2.cascade[0].part.as_str(), r2.cascade[0].mode.as_str()), (1, "R3", "open"));
    assert_eq!(row(&full, "R3", "short").severity, Some(0), "R3 short leaves R2 at 10 % of its rating, no cascade");

    let b = block(&full);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_87600, CLOSED);
    assert_close("R2's short-mode rate is the whole rise", number(&b, "lambdaFit") - number(&b1, "lambdaFit"), r2.rate_fit * r2.share, CLOSED);
    assert_close("R2 lambdaFit", number(part_entry(&b, "R2"), "lambdaFit"), 1000.0, CLOSED);
    assert_eq!(number(part_entry(&b, "R3"), "lambdaFit"), 0.0, "the destroyed R3 adds nothing of its own");
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(2));
}

/// Mission time is hours, not seconds: the same 1000 FIT part at 100000 h gives 9.5162581964 %, at
/// 100000 / 3600 = 27.77777777777778 h it gives `1 - exp(-2.77777777777778e-5)` = **0.0027777392 %**
/// (2.777739197890039e-5) and the block echoes the hours value it was given.
#[test]
fn the_mission_time_is_hours_not_seconds() {
    let c = load_fixture("mission_one_load");
    let defs = vec![def("I(V1)", "I(V1)", Some(-11e-3), Some(-9e-3))];
    let hours = run_with(&c, at(100_000.0), &defs);
    let short = run_with(&c, at(100_000.0 / 3600.0), &defs);
    let p_hours = number(&block(&hours), "pFail");
    let p_short = number(&block(&short), "pFail");
    assert_close("100000 h", p_hours, P_1000_1E5, CLOSED);
    // x = 2.78e-5: `1 - exp(-x)` loses about 11 significant digits to cancellation, so a 1-ulp difference between
    // the platform exp that computed this constant and the engine's correctly rounded exp is ~4e-12 relative here;
    // the units claim (0.00278 %, not 9.52 %) is many orders away, so 1e-10 relative is the right tolerance.
    assert_close("100000 / 3600 h", p_short, 2.777739197890039e-5, 1e-10);
    assert!(p_short < p_hours / 1000.0, "seconds interpreted as hours would be 9.516 %, not this small");
    assert_close("the short mission echoes its hours", number(&block(&short), "missionHours"), 100_000.0 / 3600.0, 1e-15);
}

/// The same seed gives byte-identical tool JSON on one thread and six; the probability is inside that JSON, and it
/// has no wall-time or thread-count field of its own.
#[test]
fn the_probability_is_deterministic_on_one_or_six_threads() {
    let c = load_fixture("mission_severity");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let _reset = ThreadsReset(threads::setting());
    threads::set(Some(1));
    let one = run_with(&c, at(100_000.0), &defs);
    threads::set(Some(6));
    let six = run_with(&c, at(100_000.0), &defs);
    let j1 = fmea::report_json(&one);
    let j6 = fmea::report_json(&six);
    assert_eq!(serde_json::to_string(&j1).unwrap_or_else(|e| panic!("one-thread JSON: {e}")), serde_json::to_string(&j6).unwrap_or_else(|e| panic!("six-thread JSON: {e}")), "the report JSON (probability included) must not depend on the thread count");
    assert_eq!(block(&one), block(&six));
}

/// The tool JSON and the CSV: the block carries the closed form; the CSV's new last column is `pFail`; a counted row
/// carries `1 - exp(-rateFit * share * T * 1e-9)` (R1 open: 1000 * .59 FIT over 100000 h = 0.057293230842900278),
/// and a row that does not count (R1 drift severity 1, R4 open severity 0, R4 short severity 4) has an empty cell.
/// Without a mission time the column is still there and every cell is empty.
#[test]
fn the_probability_is_in_the_json_and_the_csv() {
    let c = load_fixture("mission_severity");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let report = run_with(&c, at(100_000.0), &defs);
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 960.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_960_1E5, CLOSED);
    assert_close("system pFail equals the top-level pFail", number(system(&b), "pFail"), number(&b, "pFail"), 1e-14);

    let csv = fmea::csv_report(&report);
    let header = csv.lines().next().unwrap_or_default();
    assert!(header.ends_with(",pFail"), "the CSV's last column is pFail: {header}");
    assert!(header.contains(",cascade,birnbaum,importanceRank,pFail"), "pFail comes after cascade and the importance columns: {header}");
    // one counted mode row: R1 open has share .59 at 1000 FIT -> 1 - exp(-0.059)
    let r1_open = csv_row(&csv, "R1", "open");
    assert_close("R1 open pFail cell", csv_cell(r1_open).unwrap_or_else(|| panic!("empty pFail on a counted row: {r1_open:?}")), P_590_1E5, CLOSED);
    for (part, mode) in [("R1", "drift"), ("R4", "open"), ("R4", "drift"), ("R4", "short")] {
        assert_eq!(csv_cell(csv_row(&csv, part, mode)), None, "{part} {mode} does not count and must have an empty pFail cell");
    }

    // no mission time: the column exists and every data row's cell is empty
    let off = run_with(&c, FmeaOptions::default(), &defs);
    let off_csv = fmea::csv_report(&off);
    let off_header = off_csv.lines().next().unwrap_or_default();
    assert!(off_header.ends_with(",pFail"), "the pFail column exists without a mission time too: {off_header}");
    for line in off_csv.lines().skip(1) {
        assert_eq!(csv_last(line), "", "no mission time means an empty pFail cell: {line:?}");
    }
}

/// A mission-time request with nothing to judge is refused, and so is one on a circuit with no failure data: a 0
/// would read as safety. Both refusals are `E_PARAM` and name what is missing.
#[test]
fn a_mission_time_without_measurements_or_data_is_refused() {
    let c = load_fixture("mission_one_load");
    let e = fmea::run(&c, &at(100_000.0), &[]).expect_err("no measurement means nothing can be judged");
    assert_eq!(e[0].code, codes::E_PARAM, "{e:#?}");
    assert!(e[0].message.to_lowercase().contains("measurement"), "the refusal names the missing measurement: {e:#?}");

    let nodata = load_fixture("mission_no_data");
    let defs = vec![def("V(IN)", "V(IN)", Some(9.0), Some(11.0))];
    let e = fmea::run(&nodata, &at(100_000.0), &defs).expect_err("a circuit with no failure data has no probability");
    assert_eq!(e[0].code, codes::E_PARAM, "{e:#?}");
    let message = e[0].message.to_lowercase();
    assert!(message.contains("failure") && message.contains("data"), "the refusal names the missing failure data: {e:#?}");
}

/// An unsupported row (the transform does not apply to the part) never counts, even when its part has a known rate.
/// U1's only drift row cannot run (the generic op-amp sets no `vos`), so the op-amp's 10 FIT kind rate contributes
/// nothing: lambda = 0, P = 0, and U1 stays in `part` with 0 and 0 so the report shows why.
#[test]
fn an_unsupported_row_does_not_count() {
    let c = load_fixture("opamp_follower");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(0.5), Some(2.0))];
    let report = run_with(&c, FmeaOptions { modes: vec!["drift".into()], ..at(100_000.0) }, &defs);
    let u1 = row(&report, "U1", "drift");
    assert_eq!(u1.severity, None, "a transform the part cannot carry has no severity: {u1:#?}");
    assert!(u1.diagnostic.as_deref().is_some_and(|d| d.contains("vos")), "{u1:#?}");

    let b = block(&report);
    assert_eq!(number(&b, "lambdaFit"), 0.0);
    assert_eq!(number(&b, "pFail"), 0.0);
    assert_eq!(part_names(&b), vec!["U1"], "U1 has modes and the op-amp kind's rate, so it is listed at lambda 0");
    assert_eq!(number(part_entry(&b, "U1"), "lambdaFit"), 0.0);
    assert_eq!(number(part_entry(&b, "U1"), "pFail"), 0.0);
    assert!(b.get("noRate").and_then(Value::as_array).is_some_and(Vec::is_empty), "U1 has a rate; only its row is unsupported: {b}");
}

/// A `modes` filter is allowed and the block covers those modes only: with `modes: ["open"]` the two divider opens
/// still count (1000 * .59 and 500 * .59 = 590 + 295) but the shorts and drifts are not in the plan, so lambda =
/// **885 FIT** and P at 100000 h = **0.084696889264002428**. The MCP/CLI note says the figure covers only the named
/// modes; the engine's part list is the same shape.
#[test]
fn a_modes_filter_limits_the_block_to_those_modes() {
    let c = load_fixture("mission_severity");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let report = run_with(&c, FmeaOptions { modes: vec!["open".into()], ..at(100_000.0) }, &defs);
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 885.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_885_1E5, CLOSED);
    assert_close("R1 open only", number(part_entry(&b, "R1"), "lambdaFit"), 590.0, CLOSED);
    assert_close("R2 open only", number(part_entry(&b, "R2"), "lambdaFit"), 295.0, CLOSED);
    assert_eq!(number(part_entry(&b, "R4"), "lambdaFit"), 0.0, "R4's open is a severity-0 row");
}
