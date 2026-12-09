//! The declared input bracket over the mission time (failure analysis stage 3, E4b): the tests-first contract for
//! `rateSpread`, the low and high figures at `lambda / spread` and `lambda * spread`, and the wording that keeps it an
//! input bracket, never a confidence interval.
//!
//! The feature does not exist on the base tree: [`bs_engine::fmea::FmeaOptions`] has no `rate_spread` field,
//! [`bs_engine::probability::ProbabilityReport`] has no `rate_spread`/`lambda_fit_low`/`lambda_fit_high`/`p_fail_low`/
//! `p_fail_high`, and the `probability` block has no `rateSpread`/`lambdaFitLow`/`lambdaFitHigh`/`pFailLow`/`pFailHigh`
//! keys, so this file does not compile there. The tests were written first and are not edited to fit the build.
//!
//! # The model
//!
//! The rates are our rounded generic class values, so the honest range is an **input bracket**: hold everything else
//! fixed, move every part's rate by one declared factor, and recompute the same model at both corners.
//!
//! * `rateSpread` is the factor: 1 (the default) is **off**, over 1 gives `lambda_low = lambda / spread` and
//!   `lambda_high = lambda * spread` for every part.
//! * Temperature is inside the bracket: the part's rate is `fit * share * AF` (E4b), so both corners use the
//!   accelerated rate, and the declared structure is applied to each part's scaled probability (a parallel group's low
//!   figure is the product of the parts' low probabilities, a k-of-n group's the Poisson-binomial tail at the low
//!   probabilities). The corner figures are never the nominal structure formula applied to the scaled system figure.
//! * The nominal `pFail`, `lambdaFit`, the per-part probabilities and `pFailSeries` do not move: the bracket adds the
//!   low/high figures beside them.
//! * It is **not** a confidence interval, a percentile, a tolerance interval or a guarantee: it is the same model at
//!   another input rate. Output, docs and the report say "input bracket", never "confidence interval".
//! * A `rateSpread` that is not a finite number from 1 up is refused before the run with `E_PARAM` and a fix.
//!
//! # The API contract this file fixes
//!
//! ```text
//! bs_engine::fmea::FmeaOptions
//!     pub rate_spread: f64                     // default 1.0 = off
//! bs_engine::probability::ProbabilityReport
//!     pub rate_spread: f64
//!     pub lambda_fit_low: Option<f64>          // Some only when rate_spread > 1
//!     pub lambda_fit_high: Option<f64>
//!     pub p_fail_low: Option<f64>
//!     pub p_fail_high: Option<f64>
//! ```
//!
//! The `probability` block of the tool JSON gains exactly these keys, and only when `rate_spread` is over 1 (so a
//! default result is E4's block):
//!
//! ```json
//! "probability": {
//!   "missionHours": 100000,
//!   "rateSpread": 2,
//!   "lambdaFit": 1000,
//!   "pFail": 0.09516258196404048,
//!   "lambdaFitLow": 500,
//!   "lambdaFitHigh": 2000,
//!   "pFailLow": 0.048770575499285984,
//!   "pFailHigh": 0.18126924692201818
//! }
//! ```
//!
//! `lambdaFitLow`/`lambdaFitHigh` are the sums of the scaled part rates, and `pFailLow`/`pFailHigh` are the system
//! figures at those rates through the declared structure and temperature. With a structure the block also carries
//! `pFailSeries`/`structure` (the structure step's keys), unchanged by the bracket.
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, all new in E4b)
//!
//! | file | circuit | hand values |
//! |---|---|---|
//! | `interval_one` | 10 V across R1 1 k, fit 1000, one open mode, `I(V1)` limited -11..-9 mA | 1000 FIT over 100000 h = 9.5162581964 %; spread 2 gives 1 - exp(-0.05) = 4.8770575499 % to 1 - exp(-0.2) = 18.1269246922 % |
//! | `interval_series` | the divider, R1/R2 fit 1000 each, one open mode each, `V(OUT)` limited 4.9..5.1 V | 2000 FIT = 18.1269246922 %; spread 2 gives 1 - exp(-0.1) = 9.5162581964 % to 1 - exp(-0.4) = 32.9679953964 % |
//! | `interval_structure` | 10 V - R1 1 k - OUT - R2 1 k || R3 1 k - ground, fit 100 each, one open mode each, `V(OUT)` limited 3.2..3.45 V | p = 1 - exp(-0.01) = 0.009950166250831893; R2 || R3 = p^2; system = 1 - (1-p)(1-p^2) = 1.0048186935 %; at the declared 55 C block the same parts give 1.6752465927 % and the spread 2 bracket 0.8344784564 % to 3.3732845632 % |
//!
//! `interval_structure` declares the structure `{"groups": [{"parts": ["R2", "R3"]}]}` in the tests (the engine takes
//! it through `FmeaOptions.structure`; the circuit's `sim.failure` block is the report/CLI/MCP entry point).

use crate::common::close_rel;
use bs_engine::diag::codes;
use bs_engine::fmea::{self, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::MeasureDef;
use bs_engine::probability::{self, Structure};
use bs_engine::Circuit;
use serde_json::Value;

// Hand values of the closed forms, computed with f64 (see REPORT.md section 2).
const P_1000_1E5: f64 = 0.09516258196404048;
const P_2000_1E5: f64 = 0.18126924692201818;
const P_LOW_500_1E5: f64 = 0.048770575499285984;
const P_HIGH_2000_1E5: f64 = 0.18126924692201818;
const P_LOW_1000_1E5: f64 = 0.09516258196404048;
const P_HIGH_4000_1E5: f64 = 0.3296799539643607;
const X1_2_LOW: f64 = 0.07995558537067671;
const X1_2_HIGH: f64 = 0.11307956328284252;
const LAMBDA_1000_OVER_1_2: f64 = 833.3333333333334;

// The 100 FIT structure fixture, no temperature: p, the R2 || R3 group and the system.
const P_100FIT_1E5: f64 = 0.009950166250831893;
const GROUP_100FIT: f64 = 9.900580841919402e-05;
const SYSTEM_100FIT: f64 = 0.010048186934997427;
const SERIES_100FIT: f64 = 0.029554466451491623;
const LOW_100FIT: f64 = 0.005012272104726545;
const HIGH_100FIT: f64 = 0.020185655279602255;
// The same structure at the declared 55 C block (Ea 0.3): the worked hand calculation.
const P_100FIT_55C: f64 = 0.01648518464907156;
const GROUP_100FIT_55C: f64 = 0.00027176131291398463;
const SYSTEM_100FIT_55C: f64 = 0.016752465926561655;
const SERIES_100FIT_55C: f64 = 0.04864475004389657;
const LOW_100FIT_55C: f64 = 0.008344784564456975;
const HIGH_100FIT_55C: f64 = 0.03373284563161316;
const LAMBDA_100FIT_55C: f64 = 498.67732083347397;
const LAMBDA_LOW_55C: f64 = 249.33866041673699;
const LAMBDA_HIGH_55C: f64 = 997.3546416669479;
const AF_03_55C: f64 = 1.6622577361115798;
// A one-part bracket at the declared 55 C block.
const LAMBDA_1000_55C: f64 = 1662.2577361115798;
const LAMBDA_1000_LOW_55C: f64 = 831.1288680557899;
const LAMBDA_1000_HIGH_55C: f64 = 3324.5154722231596;
const P_1000_LOW_55C: f64 = 0.079752742416901;
const P_1000_HIGH_55C: f64 = 0.28283658341824613;
// The flat series figures at the structure bracket's system rates: the bracket is not these.
const P_FAIL_150_1E5: f64 = 0.014888060396937353;
const P_FAIL_600_1E5: f64 = 0.05823546641575128;

/// A test's tolerance for a closed form: the engine computes `exp` with `crate::math::exp` (correctly rounded), the
/// constants here with the platform `f64`; one part per 1e11 is far inside 1e-12 relative.
const CLOSED: f64 = 1e-12;

/// The failure fixtures' folder (`CARGO_MANIFEST_DIR/tests/fixtures/failure`), the E2/E3/E4 layout.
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

fn part_entry<'a>(block: &'a Value, part: &str) -> &'a Value {
    block
        .get("part")
        .and_then(Value::as_array)
        .and_then(|parts| parts.iter().find(|p| p.get("part").and_then(Value::as_str) == Some(part)))
        .unwrap_or_else(|| panic!("no `{part}` entry in {block}"))
}

/// The declared structure of `interval_structure`: R2 and R3 in parallel (k omitted = k = n), in series with R1.
fn parallel_pair() -> Structure {
    match Structure::from_json(&serde_json::json!({"groups": [{"parts": ["R2", "R3"]}]})) {
        Ok(s) => s,
        Err(d) => panic!("the test structure must parse: {d:#?}"),
    }
}

/// `interval_one`'s measurement: the source current is -10 mA at the nominal and 0 mA with R1 open.
fn one_defs() -> Vec<MeasureDef> {
    vec![def("I V1", "I(V1)", Some(-11e-3), Some(-9e-3))]
}

/// `interval_series`'s measurement: the junction of the two 1 k resistors is at 5 V.
fn series_defs() -> Vec<MeasureDef> {
    vec![def("V out", "V(OUT)", Some(4.9), Some(5.1))]
}

/// `interval_structure`'s measurement: OUT is R1 against R2 || R3, 3.333 V at the nominal; R1 open leaves 0 V and a
/// single load open leaves 5 V.
fn structure_defs() -> Vec<MeasureDef> {
    vec![def("V out", "V(OUT)", Some(3.2), Some(3.45))]
}

fn spread2() -> FmeaOptions {
    FmeaOptions { rate_spread: 2.0, ..at(100_000.0) }
}

// ------------------------------------------------------------------------------------------- the point figure

/// `rateSpread` 1 (the default) is off: the JSON is the point figure with no bracket key at all, the struct fields are
/// `None`, and an explicit 1.0 is byte-identical to the default. The nominal figure is E4's.
#[test]
fn spread_one_is_off_and_the_point_figure_is_unchanged() {
    assert_eq!(FmeaOptions::default().rate_spread, 1.0, "the default is off");
    let c = load_fixture("interval_one");
    let defs = one_defs();
    let default = run_with(&c, at(100_000.0), &defs);
    let explicit = run_with(&c, FmeaOptions { rate_spread: 1.0, ..at(100_000.0) }, &defs);
    assert_eq!(
        serde_json::to_string(&fmea::report_json(&default)).unwrap_or_else(|e| panic!("JSON: {e}")),
        serde_json::to_string(&fmea::report_json(&explicit)).unwrap_or_else(|e| panic!("JSON: {e}")),
        "rateSpread 1.0 is the default request"
    );
    let b = block(&default);
    for key in ["rateSpread", "lambdaFitLow", "lambdaFitHigh", "pFailLow", "pFailHigh"] {
        assert!(b.get(key).is_none(), "spread 1 is off, so no {key}: {b}");
    }
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
    let p = default.probability.as_ref().unwrap_or_else(|| panic!("no probability"));
    assert_eq!(p.rate_spread, 1.0);
    assert_eq!((p.lambda_fit_low, p.lambda_fit_high, p.p_fail_low, p.p_fail_high), (None, None, None, None));
}

// ------------------------------------------------------------------------------------------- the bracket

/// One 1000 FIT part with a factor-of-two rate bracket: the low rate is 500 FIT (`1 - exp(-0.05)` = 4.8770575499 %)
/// and the high rate 2000 FIT (`1 - exp(-0.2)` = 18.1269246922 %), while the nominal stays 9.5162581964 %. The JSON
/// carries `rateSpread`, both rate sums and both figures; `system.pFail` stays the nominal one.
#[test]
fn the_one_part_bracket_at_rate_factor_two() {
    let c = load_fixture("interval_one");
    let report = run_with(&c, spread2(), &one_defs());
    assert_eq!(row(&report, "R1", "open").severity, Some(2), "R1 open leaves 0 A, outside -11..-9 mA");

    let b = block(&report);
    assert_eq!(number(&b, "rateSpread"), 2.0);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 1000.0, CLOSED);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), 500.0, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), 2000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), P_LOW_500_1E5, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), P_HIGH_2000_1E5, CLOSED);
    assert_close("system.pFail stays the nominal", number(b.get("system").unwrap_or_else(|| panic!("no system: {b}")), "pFail"), P_1000_1E5, CLOSED);
    let p = report.probability.as_ref().unwrap_or_else(|| panic!("no probability"));
    assert_eq!(p.rate_spread, 2.0);
    assert_close("struct lambda_fit_low", p.lambda_fit_low.unwrap_or_else(|| panic!("no low rate")), 500.0, CLOSED);
    assert_close("struct p_fail_high", p.p_fail_high.unwrap_or_else(|| panic!("no high figure")), P_HIGH_2000_1E5, CLOSED);
}

/// Two 1000 FIT parts in series: the bracket is the same factor on both, so the summed rate is 1000 FIT low and 4000
/// FIT high: `1 - exp(-0.1)` = 9.5162581964 % and `1 - exp(-0.4)` = 32.9679953964 %. It is not one part's figure
/// applied twice; the series product at each corner gives the same numbers.
#[test]
fn the_two_part_series_bracket_at_rate_factor_two() {
    let c = load_fixture("interval_series");
    let report = run_with(&c, spread2(), &series_defs());
    for (part, mode) in [("R1", "open"), ("R2", "open")] {
        assert_eq!(row(&report, part, mode).severity, Some(2), "{part} {mode} leaves OUT outside 4.9..5.1 V");
    }
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 2000.0, CLOSED);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), 1000.0, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), 4000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_2000_1E5, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), P_LOW_1000_1E5, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), P_HIGH_4000_1E5, CLOSED);
    // the series product at each corner is the same figure, so the bracket is not a per-part shortcut
    assert_close("low series product", 1.0 - (1.0 - P_LOW_500_1E5) * (1.0 - P_LOW_500_1E5), number(&b, "pFailLow"), CLOSED);
    assert_close("high series product", 1.0 - (1.0 - P_HIGH_2000_1E5) * (1.0 - P_HIGH_2000_1E5), number(&b, "pFailHigh"), CLOSED);
}

/// The approved design's rate spread x1.2: one 1000 FIT part gives 1 - exp(-1000/1.2 x 1e-4) = 7.9955585371 % low and
/// 1 - exp(-1200 x 1e-4) = 11.3079563283 % high.
#[test]
fn the_approved_x1_2_bracket() {
    let c = load_fixture("interval_one");
    let report = run_with(&c, FmeaOptions { rate_spread: 1.2, ..at(100_000.0) }, &one_defs());
    let b = block(&report);
    assert_eq!(number(&b, "rateSpread"), 1.2);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), LAMBDA_1000_OVER_1_2, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), 1200.0, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), X1_2_LOW, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), X1_2_HIGH, CLOSED);
    assert_close("pFail", number(&b, "pFail"), P_1000_1E5, CLOSED);
}

/// The bracket goes through the declared structure. `interval_structure` is R1 100 FIT in series with the R2 || R3
/// parallel pair (100 FIT each): the nominal figure is `1 - (1 - p)(1 - p^2)` = 1.0048186935 %, and with factor 2 the
/// low corner scales **each part** to p_low = 1 - exp(-5e-3) and recomputes the same structure, giving
/// `1 - (1 - p_low)(1 - p_low^2)` = 0.5012272105 %; the high corner likewise gives 2.0185655280 %. The flat series
/// figure at the scaled system rate (`1 - exp(-150 x 1e-4)` = 1.4888060397 %) is **not** the bracket figure (nor is
/// `1 - exp(-600 x 1e-4)` = 5.8235466416 % at the high corner).
#[test]
fn the_bracket_is_computed_through_the_declared_structure() {
    let c = load_fixture("interval_structure");
    let report = run_with(&c, FmeaOptions { rate_spread: 2.0, structure: Some(parallel_pair()), ..at(100_000.0) }, &structure_defs());
    for (part, mode) in [("R1", "open"), ("R2", "open"), ("R3", "open")] {
        assert_eq!(row(&report, part, mode).severity, Some(2), "{part} {mode} leaves OUT outside 3.2..3.45 V");
    }
    let b = block(&report);
    assert_close("pFail", number(&b, "pFail"), SYSTEM_100FIT, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_100FIT, CLOSED);
    let group = b.get("structure").and_then(|s| s.get("groups")).and_then(Value::as_array).and_then(|g| g.first()).unwrap_or_else(|| panic!("no structure group in {b}"));
    assert_close("group pFail", number(group, "pFail"), GROUP_100FIT, CLOSED);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 300.0, CLOSED);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), 150.0, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), 600.0, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), LOW_100FIT, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), HIGH_100FIT, CLOSED);
    assert!(number(&b, "pFailLow") < number(&b, "pFail") && number(&b, "pFail") < number(&b, "pFailHigh"));
    // the bracket is the structure at the scaled part probabilities, not the flat series figure at the scaled sum
    assert!(!close_rel(number(&b, "pFailLow"), P_FAIL_150_1E5, 1e-9), "the low figure is not 1 - exp(-150 x 1e-4): {b}");
    assert!(!close_rel(number(&b, "pFailHigh"), P_FAIL_600_1E5, 1e-9), "the high figure is not 1 - exp(-600 x 1e-4): {b}");
}

/// The bracket includes the temperature: with the block at 55 C and the passives' 0.3 eV, every 100 FIT part is
/// 166.225773611158 FIT, p = 1.6485184649 %, the R2 || R3 group 0.0271761313 % and the system 1.6752465927 %; the
/// factor-of-two bracket is 0.8344784564 % to 3.3732845632 %, with the rate sums 249.3386604167 to 997.3546416669 FIT.
/// This is the worked hand calculation, matched to 1e-12.
#[test]
fn the_bracket_includes_the_temperature() {
    let c = load_fixture("interval_structure");
    let report = run_with(&c, FmeaOptions { rate_spread: 2.0, structure: Some(parallel_pair()), temperature: Some(55.0), ..at(100_000.0) }, &structure_defs());
    let b = block(&report);
    for part in ["R1", "R2", "R3"] {
        let e = part_entry(&b, part);
        assert_eq!(number(e, "temperature"), 55.0);
        assert_close(&format!("{part} AF"), number(e, "accelerationFactor"), AF_03_55C, CLOSED);
        assert_close(&format!("{part} pFail"), number(e, "pFail"), P_100FIT_55C, CLOSED);
    }
    assert_close("lambdaFit", number(&b, "lambdaFit"), LAMBDA_100FIT_55C, CLOSED);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), LAMBDA_LOW_55C, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), LAMBDA_HIGH_55C, CLOSED);
    assert_close("pFail", number(&b, "pFail"), SYSTEM_100FIT_55C, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_100FIT_55C, CLOSED);
    let group = b.get("structure").and_then(|s| s.get("groups")).and_then(Value::as_array).and_then(|g| g.first()).unwrap_or_else(|| panic!("no structure group in {b}"));
    assert_close("group pFail", number(group, "pFail"), GROUP_100FIT_55C, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), LOW_100FIT_55C, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), HIGH_100FIT_55C, CLOSED);
}

/// The bracket on one part with a temperature: 1000 FIT at 55 C is 1662.2577361115798 FIT, so factor 2 gives
/// 831.1288680557899 FIT low (`1 - exp(-0.08311288680557899)` = 7.9752742417 %) and 3324.5154722231596 FIT high
/// (`1 - exp(-0.33245154722231596)` = 28.2836583418 %).
#[test]
fn the_temperature_bracket_on_one_part() {
    let c = load_fixture("interval_one");
    let report = run_with(&c, FmeaOptions { rate_spread: 2.0, temperature: Some(55.0), ..at(100_000.0) }, &one_defs());
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), LAMBDA_1000_55C, CLOSED);
    assert_close("lambdaFitLow", number(&b, "lambdaFitLow"), LAMBDA_1000_LOW_55C, CLOSED);
    assert_close("lambdaFitHigh", number(&b, "lambdaFitHigh"), LAMBDA_1000_HIGH_55C, CLOSED);
    assert_close("pFailLow", number(&b, "pFailLow"), P_1000_LOW_55C, CLOSED);
    assert_close("pFailHigh", number(&b, "pFailHigh"), P_1000_HIGH_55C, CLOSED);
    assert_close("pFail", number(&b, "pFail"), probability::p_fail(LAMBDA_1000_55C, 100_000.0), CLOSED);
}

/// The bracket is an addition, not a replacement: on the same structure and temperature the two runs (spread 1 and
/// spread 2) have the same `pFail`, `lambdaFit`, `pFailSeries`, structure group figures, per-part entries and
/// importance ranking; removing the five bracket keys from the spread-2 JSON gives the spread-1 JSON exactly.
#[test]
fn the_bracket_never_moves_the_nominal_figure() {
    let c = load_fixture("interval_structure");
    let defs = structure_defs();
    let point = run_with(&c, FmeaOptions { structure: Some(parallel_pair()), temperature: Some(55.0), ..at(100_000.0) }, &defs);
    let bracket = run_with(&c, FmeaOptions { rate_spread: 2.0, structure: Some(parallel_pair()), temperature: Some(55.0), ..at(100_000.0) }, &defs);
    let mut b = block(&bracket);
    for key in ["rateSpread", "lambdaFitLow", "lambdaFitHigh", "pFailLow", "pFailHigh"] {
        assert!(b.get(key).is_some(), "the spread-2 block has {key}: {b}");
        match b.as_object_mut() {
            Some(o) => {
                o.remove(key);
            }
            None => panic!("the block is an object: {b}"),
        }
    }
    assert_eq!(b, block(&point), "the bracket keys are the only difference between the two blocks");
    let point_p = point.probability.as_ref().unwrap_or_else(|| panic!("no probability"));
    let bracket_p = bracket.probability.as_ref().unwrap_or_else(|| panic!("no probability"));
    assert_eq!(point_p.p_fail, bracket_p.p_fail);
    assert_eq!(point_p.lambda_fit, bracket_p.lambda_fit);
    assert_eq!(point_p.p_fail_series, bracket_p.p_fail_series);
    assert_eq!(point_p.parts, bracket_p.parts);
    assert_eq!(point_p.structure, bracket_p.structure);
    assert_eq!(point_p.importance, bracket_p.importance);
    assert!(bracket_p.p_fail_low.is_some() && bracket_p.p_fail_high.is_some());
}

// ------------------------------------------------------------------------------------------- refusals and wording

/// A `rateSpread` below 1, zero, negative, NaN or infinite is refused before any run with `E_PARAM`, the value in the
/// message and a fix; 1 (off) and a factor over 1 are accepted.
#[test]
fn an_invalid_rate_spread_is_refused_with_a_code_and_a_fix() {
    let c = load_fixture("interval_one");
    let defs = one_defs();
    for bad in [0.5, 0.0, -2.0, f64::NAN, f64::INFINITY] {
        let e = fmea::run(&c, &FmeaOptions { rate_spread: bad, ..at(100_000.0) }, &defs).expect_err("a spread outside 1 up must be refused");
        assert_eq!(e[0].code, codes::E_PARAM, "{bad}: {e:#?}");
        assert!(e[0].message.contains("rateSpread"), "{bad}: the refusal names rateSpread: {e:#?}");
        assert!(!e[0].fix.trim().is_empty(), "{bad}: the refusal carries a fix: {e:#?}");
    }
    assert!(fmea::run(&c, &FmeaOptions { rate_spread: 1.0, ..at(100_000.0) }, &defs).is_ok(), "1 is off");
    assert!(fmea::run(&c, &FmeaOptions { rate_spread: 1.5, ..at(100_000.0) }, &defs).is_ok(), "a factor over 1 is a bracket");
}

/// The wording rule: the result documentation and the user guide call it an **input bracket** and never a confidence
/// interval, and the `probability` JSON carries no key that claims a statistical interval. `docs/AGENT_API.md` also
/// names the `rateSpread` argument and the `pFailLow`/`pFailHigh` result keys, so an agent can find the feature.
#[test]
fn the_bracket_is_an_input_bracket_never_a_confidence_interval() {
    let root = format!("{}/../..", env!("CARGO_MANIFEST_DIR"));
    let read = |name: &str| {
        let path = format!("{root}/docs/{name}");
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("Cannot read {path}: {e}")).to_ascii_lowercase()
    };
    for (name, text) in [("AGENT_API.md", read("AGENT_API.md")), ("USER_GUIDE.md", read("USER_GUIDE.md"))] {
        assert!(text.contains("input bracket"), "{name} must call the rate bracket an input bracket");
        assert!(
            text.contains("not a confidence interval") || text.contains("never a confidence interval"),
            "{name} must say it is not a confidence interval"
        );
    }
    let api = read("AGENT_API.md");
    for key in ["rateSpread", "pFailLow", "pFailHigh"] {
        assert!(api.contains(key.to_ascii_lowercase().as_str()), "AGENT_API.md names the {key} result key");
    }
    // the JSON output has no field that presents the bracket as a statistical interval
    let c = load_fixture("interval_one");
    let b = block(&run_with(&c, spread2(), &one_defs()));
    for key in b.as_object().unwrap_or_else(|| panic!("the block is an object: {b}")).keys() {
        assert!(!key.to_ascii_lowercase().contains("confidence"), "no JSON key claims a confidence interval: {key}");
        assert!(!key.to_ascii_lowercase().contains("percentile"), "no JSON key claims a percentile: {key}");
    }
}
