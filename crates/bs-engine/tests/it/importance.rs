//! Birnbaum importance over the mission time (tracker item E4b, failure analysis stage 3): the tests-first contract
//! for the per-part sensitivity `dP_system/dp_part`, the ranked top-contributor list in the tool JSON and the two new
//! CSV columns before the last `pFail`.
//!
//! The feature does not exist on the base tree: [`bs_engine::fmea::FmeaOptions`] has no `structure` field, there is no
//! `Structure`/`Group`/`Importance` type, [`bs_engine::probability::ProbabilityReport`] has no `importance` and
//! [`bs_engine::fmea::csv_report`] has 21 columns, so this file does not compile there (the red evidence is the
//! missing fields and the 21-column header). The tests were written first and are not edited to fit the build.
//!
//! # The model
//!
//! The part probabilities are part-1/E4's: a part's counted rate is `fit * sum(share of its rows with severity 2 or
//! 3)`, `p_i = 1 - exp(-lambda_i * T * 1e-9)`, `T` in hours, the rates in FIT (1e-9/h); the parts are independent. The
//! system figure is the declared reliability structure (E4b structure step): groups in parallel or k-of-n, series
//! between the groups and with every part no group names; without a declared structure the parts are a flat series.
//!
//! **Birnbaum importance** of part `i` is the derivative of the system failure probability with respect to that part's
//! failure probability: `I_B(i) = dP_system/dp_i`. `P_system` is multilinear in the `p_i` (a sum of products of switch
//! variables), so the derivative is exactly `P_system(p_i = 1) - P_system(p_i = 0)`: the probability that the system is
//! critical for part `i`. It is a **local sensitivity at the computed point**, not the part's share of the system
//! figure (for a parallel pair both parts have Birnbaum `p` even though each contributes `p^2` to `P`), and it is not
//! a decomposition of `pFail`.
//!
//! # Closed forms (values at 1e-12)
//!
//! With `p = 1 - exp(-1000 * 100000 * 1e-9) = 0.09516258196404048` (the 1000 FIT / 100000 h part):
//!
//! | structure | `dP_system/dp_i` | value |
//! |---|---|---|
//! | a single part (series element) | `1` | 1.0 |
//! | series of parts | `product over j != i of (1 - p_j)` | two equal: `1 - p` = **0.9048374180359595** |
//! | a parallel group of n (P = product p) | `product over j != i of p_j` | two equal: `p` = **0.09516258196404048** |
//! | a k-of-n group, equal p | `C(n-1, k-1) p^(k-1) (1-p)^(n-k)` | 2-of-3: `2p(1-p)` = **0.17221332991595553**; 3-of-5: `6p^2(1-p)^2` = **0.04448614650111261** |
//! | a k-of-n group, unequal p | `P(exactly k-1 of the other n-1 parts fail)` (Poisson-binomial) | 2-of-3 at 1000/500/250 FIT: **0.07105236387194093 / 0.11515352489510153 / 0.134650889686558** |
//! | series of blocks | `(product over the other blocks of (1 - P_block)) x dP_block/dp_i` | parallel pair + single: single `1 - p^2` = **0.9909440829939373**, each pair part `(1-p)p` = **0.08610666495797777** |
//!
//! The implementation can compute the derivative with the same distribution as the block probability: for a group,
//! build the distribution of the other parts (`P(exactly j failures)`) and take `dist[k-1]`; for a series part,
//! multiply the other blocks' reliabilities. The values above pin the numbers; the numeric-derivative test below pins
//! that the implementation really is the derivative of the engine's own system figure.
//!
//! # The API contract this file fixes
//!
//! ```text
//! bs_engine::probability::Importance
//!     pub part: String,
//!     pub rank: usize,          // 1-based, sorted by birnbaum descending, ties by part id
//!     pub birnbaum: f64,        // dP_system/dp_part at the computed point
//!     pub rate_share: f64,      // lambda_i / sum(lambdaFit), 0 when the sum is 0
//! bs_engine::probability::ProbabilityReport
//!     pub importance: Vec<Importance>   // one entry per part in `parts` (see below)
//! ```
//!
//! The `importance` list is **always** present in a `ProbabilityReport` (the report exists only when the mission time
//! is over 0): with no declared structure the flat series is the model (`dP/dp_i = product of the other parts'
//! reliabilities`), so a mission-time result carries the list and the CSV columns with or without a structure. It
//! holds one entry per part in `parts`, with or without a counted rate, and never a part that is not in `parts` (no
//! failure data, or modes but no rate: those are not in the sum and have no probability to differentiate).
//!
//! The tool JSON gains **exactly** this key inside the existing `probability` block, next to `part`:
//!
//! ```json
//! "importance": [
//!   {"part": "R3", "rank": 1, "birnbaum": 0.9909440829939373, "rateShare": 0.3333333333333333},
//!   {"part": "R1", "rank": 2, "birnbaum": 0.08610666495797777, "rateShare": 0.3333333333333333},
//!   {"part": "R2", "rank": 3, "birnbaum": 0.08610666495797777, "rateShare": 0.3333333333333333}
//! ]
//! ```
//!
//! * sorted by `birnbaum` descending, **ties by part id** ascending, so the order never depends on a hash map or the
//!   run order; `rank` is 1-based and runs 1..n;
//! * every part of the `part` array appears exactly once, including a part at `p = 0` (a series part with no counted
//!   rows still has `dP/dp_i = product of the others' reliabilities > 0`, because if it failed with certainty the
//!   system would fail: mathematically correct and easily misread, which is why the report labels the column);
//! * `rateShare` is `lambdaFit / sum(lambdaFit)` (0 when the sum is 0) for the "top contributors" reading; it is a
//!   share of the rate, not of the figure. `sum(rateShare) = 1` over the parts when the total rate is over 0, which
//!   is the coherent check; raw Birnbaum does **not** sum to 1 for a series of more than one part (it sums to 2(1-p)
//!   for two equal parts: the expected number of critical parts), so the "sum = 1" check applies to the rate share
//!   (and raw Birnbaum sums to 1 only for a one-part system);
//! * a part that is not in `part` (no failure data, or no rate) has no entry.
//!
//! # CSV
//!
//! [`bs_engine::fmea::csv_report`] gains two columns **before** the last `pFail`, which stays the last column (the
//! E4/mission "last cell is the row's pFail" reading survives). The header is 23 columns:
//!
//! ```text
//! part,kind,mode,pins,rateFit,share,severity,detected,diagnostic,measurement,measurementKind,unit,nominal,value,min,max,pass,delta,deltaPct,cascade,birnbaum,importanceRank,pFail
//! ```
//!
//! * `birnbaum` is the row's **part's** Birnbaum value at full round-trip precision (the same `{}` formatting as
//!   `pFail`), repeated on every row of that part; the column is not summable and does not describe the row's mode.
//! * `importanceRank` is the part's integer rank (1 is the top contributor), repeated on every row of that part.
//! * Both are empty when there is no mission time, and empty on the rows of a part with no known rate (a part not in
//!   `importance`). A row that does not count (severity 0/1/4/unsupported) still carries its part's Birnbaum and rank;
//!   only its `pFail` cell is empty (the row adds no failure event to the mission).
//!
//! # The report section
//!
//! The failure report section (`crates/bs-verify/src/report_sec.rs`, section `failure`) renders a **Top contributors**
//! table after its per-part table: one row per ranked entry among the first five (rank, part, `P(part)`, `dP/dp
//! (sensitivity)`, rate share) and, when the list is longer, one line "and N more parts"; one sentence names the first
//! contributor, and the section calls the number "Birnbaum importance (sensitivity), not a share of the figure". Its
//! data is exactly this `importance` array plus the matching `part[]` entries, so the data contract is tested here
//! (the HTML wording is the report section's own unit test: `bs-engine` cannot depend on `bs-verify`).
//!
//! # Refusals
//!
//! Importance has no refusals of its own: it is computed from the same resolved parts and the same declared structure
//! the probability uses, so a structure the structure step refuses (`E_PARAM` with a fix) refuses the run before any
//! importance exists. A mission time of 0 keeps the feature off (no probability block, no importance).
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, all new names)
//!
//! | file | circuit and structure | hand values at 100000 h |
//! |---|---|---|
//! | `importance_series` | the divider, R1/R2 fit 1000, one open each; no structure (flat series) | each Birnbaum `1 - p` = 0.9048374180359595; system 0.18126924692201818 |
//! | `importance_parallel2` | the same divider; group {R1,R2} with no k (parallel) | each Birnbaum `p` = 0.09516258196404048; system `p^2` = 0.009055917006062723 |
//! | `importance_2of3` | the 3-part chain, all fit 1000; group {R1,R2,R3} k = 2 | each `2p(1-p)` = 0.17221332991595553; system 0.025444182129490185 |
//! | `importance_3of5` | the 5-part chain, all fit 1000; group {R1..R5} k = 3 | each `6p^2(1-p)^2` = 0.04448614650111261; system 0.007434525441610321 |
//! | `importance_series_parallel` | the 3-part chain, all fit 1000; group {R1,R2} parallel, R3 unnamed | R3 `1 - p^2` = 0.9909440829939373; R1 = R2 `(1-p)p` = 0.08610666495797777; system 0.10335671452575412 |
//! | `importance_2of3_unequal` | the 3-part chain, fits 1000/500/250; group k = 2 | 0.07105236387194093 / 0.11515352489510153 / 0.134650889686558; system 0.007965676200208624 |
//! | `importance_zero_rate` | the divider, R1 fit 1000, R2 fit 0, one open each; no structure | R1 1.0; R2 `1 - p` = 0.9048374180359595, rate share 0; system 0.09516258196404048 |
//!
//! Every part has one `open` mode with share 1, so its counted rate is its own `fit`; every open leaves V(OUT) outside
//! its measurement window (4.9..5.1 V for the twofold divider, 6.5..6.8 V for the three-part chain, 7.9..8.1 V for the
//! five-part chain), so every row is severity 2 and counts. The fixtures carry `sim.failure.missionHours` for the
//! report shape; the engine's mission time is [`bs_engine::fmea::FmeaOptions::mission_hours`] (part 1), and the test
//! helper parses the fixture's `structure` block into `FmeaOptions.structure` exactly as the report reader does.
//!
//! # Red first
//!
//! At the base commit `598c042c6` the feature does not exist: there is no `Structure`, `Group` or `Importance` type,
//! `FmeaOptions` has no `structure`, `ProbabilityReport` has no `importance` and the CSV header is the E4 21-column
//! one. `cargo test -p bs-engine --test it --no-run` therefore fails with `E0432` (unresolved imports) and `E0560`/
//! `E0609` (unknown fields).

use crate::common::close_rel;
use bs_engine::fmea::{self, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::MeasureDef;
use bs_engine::probability;
use bs_engine::threads;
use bs_engine::Circuit;
use serde_json::{json, Value};

// The closed forms and hand values (f64, see the module doc and REPORT.md section 2).
const P_1000_1E5: f64 = 0.09516258196404048; // 1 - e^(-0.1)
const P_500_1E5: f64 = 0.048770575499285984; // 1 - e^(-0.05)
const P_250_1E5: f64 = 0.024690087971667385; // 1 - e^(-0.025)
const P_2000_1E5: f64 = 0.18126924692201818; // 1 - e^(-0.2)
const SERIES_2: f64 = 0.9048374180359595; // 1 - p
const SERIES_2_IMPORTANCE_SUM: f64 = 1.809674836071919; // 2(1 - p), the expected critical-part count
const TWO_OF_THREE: f64 = 0.17221332991595553; // 2p(1-p)
const THREE_OF_FIVE: f64 = 0.04448614650111261; // 6p^2(1-p)^2
const SERIES_PARALLEL_SINGLE: f64 = 0.9909440829939373; // 1 - p^2
const SERIES_PARALLEL_PAIR: f64 = 0.08610666495797777; // (1-p)p
const UNEQUAL_2OF3_R1: f64 = 0.07105236387194093; // p2 + p3 - 2 p2 p3
const UNEQUAL_2OF3_R2: f64 = 0.11515352489510153; // p1 + p3 - 2 p1 p3
const UNEQUAL_2OF3_R3: f64 = 0.134650889686558; // p1 + p2 - 2 p1 p2
const FLAT_3_R1: f64 = 0.9277434863285529; // (1-p2)(1-p3)
const FLAT_3_R2: f64 = 0.8824969025845953; // (1-p1)(1-p3)
const FLAT_3_R3: f64 = 0.8607079764250578; // (1-p1)(1-p2)
const SERIES_BLOCKS_R1: f64 = 0.047566425699779764; // (1-p3) p2
const SERIES_BLOCKS_R2: f64 = 0.09281300944373731; // (1-p3) p1
const SERIES_BLOCKS_R3: f64 = 0.9953588661116157; // 1 - p1 p2 (the pair's reliability)
const TWO_GROUPS_PART: f64 = 0.08532689014644947; // (1-p^2)(1-p)p
const TWO_GROUPS_SERIES: f64 = 0.9819701756206953; // (1-p^2)^2
const MISSION_SEVERITY_R1: f64 = 0.9685065820791976; // 1 - p2 (320 FIT)
const MISSION_SEVERITY_R2: f64 = 0.9380049995307295; // 1 - p1 (640 FIT)
const MISSION_SEVERITY_R4: f64 = 0.9084640160687062; // (1-p1)(1-p2), lambda 0

// The system figures the importance is the derivative of (pinned by the structure tests too; here for the pairing).
const SYSTEM_SERIES_2: f64 = P_2000_1E5;
const SYSTEM_PARALLEL_2: f64 = 0.009055917006062723;
const SYSTEM_TWO_OF_THREE: f64 = 0.025444182129490185;
const SYSTEM_THREE_OF_FIVE: f64 = 0.007434525441610321;
const SYSTEM_SERIES_PARALLEL: f64 = 0.10335671452575412;
const SYSTEM_TWO_OF_THREE_UNEQUAL: f64 = 0.007965676200208624;
const SYSTEM_FLAT_3: f64 = 0.16054297923079264; // 1 - e^(-0.175)
const SYSTEM_SERIES_BLOCKS_UNEQUAL: f64 = 0.02921663185605916;
const SYSTEM_TWO_GROUPS: f64 = 0.11147664170305227;

/// The tests' tolerance for a closed form: the engine computes `exp` with `crate::math::exp` (correctly rounded), the
/// constants above with the platform `f64`; one part per 1e11 is far inside 1e-12 relative.
const CLOSED: f64 = 1e-12;

/// The exact CSV header after this step: the E4 21 columns with `birnbaum` and `importanceRank` inserted before the
/// last `pFail`, which stays last.
const CSV_HEADER: &str = "part,kind,mode,pins,rateFit,share,severity,detected,diagnostic,measurement,measurementKind,unit,nominal,value,min,max,pass,delta,deltaPct,cascade,birnbaum,importanceRank,pFail";

// ------------------------------------------------------------------------------------------------- the fixtures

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

/// The circuit's declared structure JSON, exactly as the report reader finds it in `sim.failure.structure`; `None`
/// when the fixture declares no structure (the part-1 flat series model).
fn declared(c: &Circuit) -> Option<Value> {
    c.file.sim.extra.get("failure").and_then(|f| f.get("structure")).cloned()
}

fn parse(v: &Value) -> probability::Structure {
    match probability::Structure::from_json(v) {
        Ok(s) => s,
        Err(d) => panic!("the structure does not parse: {:#?}", d),
    }
}

/// The request of a test: the default analysis, seed and band, the mission time, and the fixture's declared structure
/// parsed the way the report reads the block (`None` for the flat series). `FmeaOptions.mission_hours` is the switch
/// and the time the engine uses (part 1); the fixture's `sim.failure.missionHours` does not decide it.
fn at(c: &Circuit, hours: f64) -> FmeaOptions {
    FmeaOptions { mission_hours: hours, structure: declared(c).as_ref().map(parse), ..Default::default() }
}

/// The request for a structure value written in the test (a replaced block).
fn with(hours: f64, structure: &Value) -> FmeaOptions {
    FmeaOptions { mission_hours: hours, structure: Some(parse(structure)), ..Default::default() }
}

/// The request without a structure: E4's flat series model.
fn series_only(hours: f64) -> FmeaOptions {
    FmeaOptions { mission_hours: hours, ..Default::default() }
}

/// Replace the circuit's `sim.failure.structure` with `structure` (the block's mission time stays).
fn replace_structure(c: &mut Circuit, structure: Value) {
    c.file.sim.extra.insert("failure".into(), json!({"missionHours": 100000, "structure": structure}));
}

/// Set a part's own rate note on the loaded circuit (the numeric-derivative test perturbs it); `resolve` reads the
/// top-level `fit` note from the file part, so a rerun sees the new rate.
fn set_fit(c: &mut Circuit, part: &str, fit: f64) {
    let p = c.file.parts.iter_mut().find(|p| p.id == part).unwrap_or_else(|| panic!("no part {part} in the fixture"));
    p.extra.insert("fit".into(), json!(fit));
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

// --------------------------------------------------------------------------------------------- the JSON surface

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

/// The `importance` array of the probability block; fails with the whole block when the key is missing.
fn importance(block: &Value) -> &Vec<Value> {
    block
        .get("importance")
        .and_then(Value::as_array)
        .unwrap_or_else(|| panic!("no importance array in {block}"))
}

/// One part's importance entry (the JSON object).
fn importance_entry<'a>(block: &'a Value, part: &str) -> &'a Value {
    importance(block)
        .iter()
        .find(|e| e.get("part").and_then(Value::as_str) == Some(part))
        .unwrap_or_else(|| panic!("no `{part}` entry in the importance array: {block}"))
}

fn importance_parts(block: &Value) -> Vec<&str> {
    importance(block).iter().map(|e| e.get("part").and_then(Value::as_str).unwrap_or_else(|| panic!("no part in {e}"))).collect()
}

fn rank_of(block: &Value, part: &str) -> u64 {
    importance_entry(block, part).get("rank").and_then(Value::as_u64).unwrap_or_else(|| panic!("no rank for {part}: {block}"))
}

fn birnbaum(block: &Value, part: &str) -> f64 {
    number(importance_entry(block, part), "birnbaum")
}

fn rate_share(block: &Value, part: &str) -> f64 {
    number(importance_entry(block, part), "rateShare")
}

/// The whole ranked list as (part, rank, birnbaum, rateShare), for an order-and-values assertion.
fn ranked(block: &Value) -> Vec<(String, u64, f64, f64)> {
    importance(block)
        .iter()
        .map(|e| {
            (
                e.get("part").and_then(Value::as_str).unwrap_or_else(|| panic!("no part in {e}")).to_string(),
                e.get("rank").and_then(Value::as_u64).unwrap_or_else(|| panic!("no rank in {e}")),
                number(e, "birnbaum"),
                number(e, "rateShare"),
            )
        })
        .collect()
}

/// The ranked part ids, the order the top-contributor list must have.
fn ranked_parts(block: &Value) -> Vec<&str> {
    importance(block).iter().map(|e| e.get("part").and_then(Value::as_str).unwrap_or_else(|| panic!("no part in {e}"))).collect()
}

// ------------------------------------------------------------------------------------------------------ the CSV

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

fn csv_header(csv: &str) -> &str {
    csv.lines().next().unwrap_or_default()
}

fn csv_cols(line: &str) -> Vec<&str> {
    line.split(',').collect()
}

/// The `birnbaum` cell of a row as a number (None when empty).
fn csv_birnbaum(line: &str) -> Option<f64> {
    let cell = *csv_cols(line).get(20).unwrap_or_else(|| panic!("no column 20 in {line:?}"));
    if cell.is_empty() {
        None
    } else {
        Some(cell.parse::<f64>().unwrap_or_else(|e| panic!("birnbaum cell {cell:?} of {line:?} is not a number: {e}")))
    }
}

/// The `importanceRank` cell of a row (None when empty).
fn csv_rank(line: &str) -> Option<u64> {
    let cell = *csv_cols(line).get(21).unwrap_or_else(|| panic!("no column 21 in {line:?}"));
    if cell.is_empty() {
        None
    } else {
        Some(cell.parse::<u64>().unwrap_or_else(|e| panic!("importanceRank cell {cell:?} of {line:?} is not a whole number: {e}")))
    }
}

/// The last CSV column of a line (the pFail cell).
fn csv_p_fail(line: &str) -> Option<f64> {
    let cell = *csv_cols(line).last().unwrap_or(&"");
    if cell.is_empty() {
        None
    } else {
        Some(cell.parse::<f64>().unwrap_or_else(|e| panic!("pFail cell {cell:?} of {line:?} is not a number: {e}")))
    }
}

// ---------------------------------------------------------------------------------------- the series closed form

/// Flat series (no declared structure): each part's Birnbaum is the other part's reliability.
/// `p = 0.09516258196404048`, so each is `1 - p = 0.9048374180359595`; the two values tie and the tie is broken by
/// part id (R1 rank 1, R2 rank 2), both rate shares are 0.5, and the system figure stays E4's
/// `1 - (1-p)^2 = 0.18126924692201818` (the list is additive and changes no E4 number). The Rust `Importance` fields
/// are part of the contract too.
#[test]
fn the_series_birnbaum_is_the_other_parts_reliability() {
    let c = load_fixture("importance_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    assert_eq!(row(&report, "R1", "open").severity, Some(2), "R1 open leaves 0 V");
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "R2 open leaves 10 V");
    let p = report.probability.as_ref().expect("a positive mission time must produce the probability");
    assert!(p.structure.is_none(), "the fixture declares no structure: the flat series model");

    let b = block(&report);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "the part array stays circuit order");
    assert_close("the system figure stays E4's series product", number(&b, "pFail"), SYSTEM_SERIES_2, CLOSED);
    for part in ["R1", "R2"] {
        assert_close(&format!("{part} Birnbaum"), birnbaum(&b, part), SERIES_2, CLOSED);
        assert_close(&format!("{part} rate share"), rate_share(&b, part), 0.5, CLOSED);
    }
    assert_eq!(ranked_parts(&b), vec!["R1", "R2"], "equal Birnbaum values tie and the tie is broken by part id");
    assert_eq!((rank_of(&b, "R1"), rank_of(&b, "R2")), (1, 2));

    // the Rust type the report section reads
    let entries: &Vec<probability::Importance> = &p.importance;
    assert_eq!(entries.len(), 2, "one entry per part in the sum");
    let r1 = &entries[0];
    assert_eq!((r1.part.as_str(), r1.rank), ("R1", 1));
    assert_close("R1.importance.birnbaum", r1.birnbaum, SERIES_2, CLOSED);
    assert_close("R1.importance.rate_share", r1.rate_share, 0.5, CLOSED);
    assert_close("the part's own probability is unchanged", number(part_entry(&b, "R1"), "pFail"), P_1000_1E5, CLOSED);
}

// -------------------------------------------------------------------------------------- the parallel closed form

/// A parallel pair: the group fails only when both parts fail, so `dP_system/dp_i` is the **other** part's probability,
/// `p = 0.09516258196404048` (not `1 - p`: the sign of what matters flips with the structure). Both values tie and the
/// tie is broken by part id; the system figure is `p^2 = 0.009055917006062723`. The part entries keep their own `p`.
#[test]
fn the_parallel_group_birnbaum_is_the_other_parts_probability() {
    let c = load_fixture("importance_parallel2");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    assert_close("the parallel system figure", number(&b, "pFail"), SYSTEM_PARALLEL_2, CLOSED);
    for part in ["R1", "R2"] {
        assert_close(&format!("{part} Birnbaum"), birnbaum(&b, part), P_1000_1E5, CLOSED);
        assert_close(&format!("{part} Birnbaum is the other part's p"), birnbaum(&b, part), number(part_entry(&b, "R2"), "pFail"), CLOSED);
        assert_close(&format!("{part} rate share"), rate_share(&b, part), 0.5, CLOSED);
    }
    assert_eq!(ranked_parts(&b), vec!["R1", "R2"]);
    assert_ne!(birnbaum(&b, "R1"), SERIES_2, "a parallel part's Birnbaum is not the series one");
}

// ----------------------------------------------------------------------------------------------- the k-of-n forms

/// 2-of-3 equal parts: the group fails when at least two fail, so `dP/dp_i = 2 p (1-p) = 0.17221332991595553`. The test
/// recomputes the same number from the report's own part `p` as well as from the hand constant, so a wrong k or a wrong
/// group probability fails. The system figure is `3p^2(1-p) + p^3 = 0.025444182129490185`.
#[test]
fn two_of_three_birnbaum_is_two_p_one_minus_p() {
    let c = load_fixture("importance_2of3");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let p = number(part_entry(&b, "R1"), "pFail");
    assert_close("the part probability", p, P_1000_1E5, CLOSED);
    assert_close("the system figure", number(&b, "pFail"), SYSTEM_TWO_OF_THREE, CLOSED);
    assert_close("2p(1-p) from the report's own p", birnbaum(&b, "R1"), 2.0 * p * (1.0 - p), CLOSED);
    for part in ["R1", "R2", "R3"] {
        assert_close(&format!("{part} Birnbaum"), birnbaum(&b, part), TWO_OF_THREE, CLOSED);
    }
    assert_eq!(ranked_parts(&b), vec!["R1", "R2", "R3"], "equal values: ties by part id");
    assert_eq!((rank_of(&b, "R1"), rank_of(&b, "R2"), rank_of(&b, "R3")), (1, 2, 3));
}

/// 3-of-5 equal parts: `dP/dp_i = C(4,2) p^2 (1-p)^2 = 6 p^2 (1-p)^2 = 0.04448614650111261`; recomputed from the
/// report's own `p` too. The system figure is the binomial tail `10p^3(1-p)^2 + 5p^4(1-p) + p^5 = 0.007434525441610321`.
#[test]
fn three_of_five_birnbaum_is_the_binomial_weight() {
    let c = load_fixture("importance_3of5");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let p = number(part_entry(&b, "R1"), "pFail");
    assert_close("the part probability", p, P_1000_1E5, CLOSED);
    assert_close("the system figure", number(&b, "pFail"), SYSTEM_THREE_OF_FIVE, CLOSED);
    let hand = 6.0 * p * p * (1.0 - p) * (1.0 - p);
    for part in ["R1", "R2", "R3", "R4", "R5"] {
        assert_close(&format!("{part} Birnbaum"), birnbaum(&b, part), THREE_OF_FIVE, CLOSED);
        assert_close(&format!("{part} Birnbaum from the report's own p"), birnbaum(&b, part), hand, CLOSED);
    }
    assert_eq!(ranked_parts(&b), vec!["R1", "R2", "R3", "R4", "R5"]);
    assert_eq!(importance_parts(&b).len(), part_names(&b).len(), "one importance entry per part");
}

// ------------------------------------------------------------------------------------------------ series of blocks

/// A parallel pair in series with a single part: the block derivative is scaled by the other blocks' reliability.
/// R3 (the unnamed series part) has `1 - p^2 = 0.9909440829939373`; each pair part has `(1 - p) p =
/// 0.08610666495797777`. The ranked order is R3 first, then the tied pair by part id; each rate share is 1/3.
#[test]
fn a_series_of_blocks_multiplies_the_other_blocks_reliability() {
    let c = load_fixture("importance_series_parallel");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    assert_close("the series-of-blocks system figure", number(&b, "pFail"), SYSTEM_SERIES_PARALLEL, CLOSED);
    assert_close("R3 (the single series part)", birnbaum(&b, "R3"), SERIES_PARALLEL_SINGLE, CLOSED);
    assert_close("R1 (a parallel part)", birnbaum(&b, "R1"), SERIES_PARALLEL_PAIR, CLOSED);
    assert_close("R2 (the other parallel part)", birnbaum(&b, "R2"), SERIES_PARALLEL_PAIR, CLOSED);
    let third = 1.0 / 3.0;
    for part in ["R1", "R2", "R3"] {
        assert_close(&format!("{part} rate share"), rate_share(&b, part), third, CLOSED);
    }
    assert_eq!(ranked_parts(&b), vec!["R3", "R1", "R2"], "the series part outranks the pair; the pair ties by part id");
    assert_eq!((rank_of(&b, "R3"), rank_of(&b, "R1"), rank_of(&b, "R2")), (1, 2, 3));
}

// ------------------------------------------------------------------------------------------------ unequal rates

/// Unequal 2-of-3 (fits 1000, 500, 250): `dP/dp_1 = p2 + p3 - 2 p2 p3`, and its mirror for the others. The rarest part
/// (R3) is the **most** important, because the other two failing is the likelier path to the group failing:
/// 0.07105236387194093 (R1), 0.11515352489510153 (R2), 0.134650889686558 (R3); the ranked order is R3, R2, R1. The
/// rate shares are 1000/1750, 500/1750 and 250/1750. The same fixture without a structure is a flat series of three
/// unequal parts: `dP/dp_i = product over the others' reliabilities` = 0.9277434863285529 / 0.8824969025845953 /
/// 0.8607079764250578, ranked R1, R2, R3 (the most reliable part has the largest reliability product), system
/// 0.16054297923079264.
#[test]
fn unequal_rates_rank_the_rarest_part_first_in_a_two_of_three_group() {
    let c = load_fixture("importance_2of3_unequal");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    assert_close("the unequal 2-of-3 system figure", number(&b, "pFail"), SYSTEM_TWO_OF_THREE_UNEQUAL, CLOSED);
    assert_close("R1 (1000 FIT)", birnbaum(&b, "R1"), UNEQUAL_2OF3_R1, CLOSED);
    assert_close("R2 (500 FIT)", birnbaum(&b, "R2"), UNEQUAL_2OF3_R2, CLOSED);
    assert_close("R3 (250 FIT)", birnbaum(&b, "R3"), UNEQUAL_2OF3_R3, CLOSED);
    // the same three numbers from the report's own part probabilities: dP/dp1 = p2 + p3 - 2 p2 p3
    let (p1, p2, p3) = (number(part_entry(&b, "R1"), "pFail"), number(part_entry(&b, "R2"), "pFail"), number(part_entry(&b, "R3"), "pFail"));
    assert_close("R1 from the report's own ps", birnbaum(&b, "R1"), p2 + p3 - 2.0 * p2 * p3, CLOSED);
    assert_close("R2 from the report's own ps", birnbaum(&b, "R2"), p1 + p3 - 2.0 * p1 * p3, CLOSED);
    assert_close("R3 from the report's own ps", birnbaum(&b, "R3"), p1 + p2 - 2.0 * p1 * p2, CLOSED);
    assert_eq!(ranked_parts(&b), vec!["R3", "R2", "R1"], "the rarest part is the top contributor");
    assert_eq!((rank_of(&b, "R3"), rank_of(&b, "R2"), rank_of(&b, "R1")), (1, 2, 3));
    assert_close("R1 rate share", rate_share(&b, "R1"), 1000.0 / 1750.0, CLOSED);
    assert_close("R2 rate share", rate_share(&b, "R2"), 500.0 / 1750.0, CLOSED);
    assert_close("R3 rate share", rate_share(&b, "R3"), 250.0 / 1750.0, CLOSED);
    assert!(rate_share(&b, "R3") < rate_share(&b, "R1"), "the top contributor is not the biggest rate share: Birnbaum is a sensitivity, not a share");

    // the same fixture as a flat series (no structure): the series closed form on unequal rates
    let series = run_with(&c, series_only(100_000.0), &defs);
    let sb = block(&series);
    assert_close("the flat series system figure of the unequal parts", number(&sb, "pFail"), SYSTEM_FLAT_3, CLOSED);
    assert_close("series R1", birnbaum(&sb, "R1"), FLAT_3_R1, CLOSED);
    assert_close("series R2", birnbaum(&sb, "R2"), FLAT_3_R2, CLOSED);
    assert_close("series R3", birnbaum(&sb, "R3"), FLAT_3_R3, CLOSED);
    assert_eq!(ranked_parts(&sb), vec!["R1", "R2", "R3"], "in a series of unequal rates the most reliable part ranks first");
}

/// A parallel pair in series with an unequal part (fits 1000/500 in the pair, R3 = 250 FIT in series): the block
/// derivative is scaled by the other blocks' reliabilities, `dP/dp_1 = (1 - p3) p2 = 0.047566425699779764`,
/// `dP/dp_2 = (1 - p3) p1 = 0.09281300944373731` and `dP/dp_3 = 1 - p1 p2 = 0.9953588661116157`. The series part with
/// the smallest rate is the **most** important here; the order is R3, R2, R1, and the system figure is
/// 0.02921663185605916.
#[test]
fn the_series_of_blocks_with_unequal_rates_is_the_block_product() {
    let c = load_fixture("importance_2of3_unequal");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, with(100_000.0, &json!({"groups": [{"parts": ["R1", "R2"]}]})), &defs);
    let b = block(&report);
    assert_close("the unequal series-of-blocks system figure", number(&b, "pFail"), SYSTEM_SERIES_BLOCKS_UNEQUAL, CLOSED);
    assert_close("R1 ((1-p3) p2)", birnbaum(&b, "R1"), SERIES_BLOCKS_R1, CLOSED);
    assert_close("R2 ((1-p3) p1)", birnbaum(&b, "R2"), SERIES_BLOCKS_R2, CLOSED);
    assert_close("R3 (1 - p1 p2)", birnbaum(&b, "R3"), SERIES_BLOCKS_R3, CLOSED);
    // from the report's own ps: the block derivative of a parallel pair times the series part's reliability
    let (p1, p2, p3) = (number(part_entry(&b, "R1"), "pFail"), number(part_entry(&b, "R2"), "pFail"), number(part_entry(&b, "R3"), "pFail"));
    assert_close("R1 from the report's own ps", birnbaum(&b, "R1"), (1.0 - p3) * p2, CLOSED);
    assert_close("R2 from the report's own ps", birnbaum(&b, "R2"), (1.0 - p3) * p1, CLOSED);
    assert_close("R3 from the report's own ps", birnbaum(&b, "R3"), 1.0 - p1 * p2, CLOSED);
    assert_eq!(ranked_parts(&b), vec!["R3", "R2", "R1"]);
    assert!(birnbaum(&b, "R3") > birnbaum(&b, "R1") && birnbaum(&b, "R3") > birnbaum(&b, "R2"), "the series part outranks the parallel pair");

    // two parallel groups in series with an unnamed part: each group's term is scaled by the other blocks
    let mut c5 = load_fixture("importance_3of5");
    replace_structure(&mut c5, json!({"groups": [{"parts": ["R1", "R2"]}, {"parts": ["R3", "R4"]}]}));
    let defs5 = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let two = run_with(&c5, at(&c5, 100_000.0), &defs5);
    let tb = block(&two);
    assert_close("the two-groups system figure", number(&tb, "pFail"), SYSTEM_TWO_GROUPS, CLOSED);
    for part in ["R1", "R2", "R3", "R4"] {
        assert_close(&format!("{part} ((1-p^2)(1-p)p)"), birnbaum(&tb, part), TWO_GROUPS_PART, CLOSED);
    }
    assert_close("R5 ((1-p^2)^2)", birnbaum(&tb, "R5"), TWO_GROUPS_SERIES, CLOSED);
    assert_eq!(ranked_parts(&tb), vec!["R5", "R1", "R2", "R3", "R4"], "the single series part outranks the group parts");
}

// ---------------------------------------------------------------------------------------- the derivative itself

/// The Birnbaum value is the derivative of the engine's own system figure, not a second closed-form implementation:
/// perturb one part's rate by +-1 %, read the system `pFail` and that part's `pFail` from each run, and compare the
/// central difference `(P_hi - P_lo) / (p_hi - p_lo)` with the reported Birnbaum. `P_system` is multilinear in each
/// `p_i` with the other parts fixed, so the secant is the derivative exactly; 1e-9 relative leaves room for the
/// rounded `exp` only. Checked for a k-of-n group (2-of-3) and for a series block (the single part of the
/// series-of-blocks fixture).
#[test]
fn the_birnbaum_value_is_the_derivative_of_the_system_figure() {
    let c = load_fixture("importance_2of3");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let nominal = run_with(&c, at(&c, 100_000.0), &defs);
    let nb = block(&nominal);
    for part in ["R1", "R2", "R3"] {
        let p0 = number(part_entry(&nb, part), "pFail");
        let b0 = birnbaum(&nb, part);
        let mut hi = c.clone();
        set_fit(&mut hi, part, 1000.0 * 1.01);
        let mut lo = c.clone();
        set_fit(&mut lo, part, 1000.0 * 0.99);
        let hb = block(&run_with(&hi, at(&hi, 100_000.0), &defs));
        let lb = block(&run_with(&lo, at(&lo, 100_000.0), &defs));
        let p_hi = number(part_entry(&hb, part), "pFail");
        let p_lo = number(part_entry(&lb, part), "pFail");
        let secant = (number(&hb, "pFail") - number(&lb, "pFail")) / (p_hi - p_lo);
        assert!(p_hi > p0 && p_lo < p0, "{part}: the perturbation moves its own probability ({p_lo} < {p0} < {p_hi})");
        assert_close(&format!("the numeric derivative for {part}"), secant, b0, 1e-9);
    }

    let c = load_fixture("importance_series_parallel");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let nominal = run_with(&c, at(&c, 100_000.0), &defs);
    let nb = block(&nominal);
    for part in ["R3", "R1"] {
        let b0 = birnbaum(&nb, part);
        let mut hi = c.clone();
        set_fit(&mut hi, part, 1000.0 * 1.01);
        let mut lo = c.clone();
        set_fit(&mut lo, part, 1000.0 * 0.99);
        let hb = block(&run_with(&hi, at(&hi, 100_000.0), &defs));
        let lb = block(&run_with(&lo, at(&lo, 100_000.0), &defs));
        let p_hi = number(part_entry(&hb, part), "pFail");
        let p_lo = number(part_entry(&lb, part), "pFail");
        let secant = (number(&hb, "pFail") - number(&lb, "pFail")) / (p_hi - p_lo);
        assert_close(&format!("the numeric derivative for {part}"), secant, b0, 1e-9);
    }
}

// ------------------------------------------------------------------------------------------------ zero-rate parts

/// A declared-safe part (`fit: 0`) is in the `part` array with `lambdaFit 0` and `pFail 0`, so it is in the importance
/// list too: in a series its Birnbaum is the other part's reliability, `0.9048374180359595`, while the 1000 FIT part's
/// is `1`. It ranks **last** (every rated part outranks it in a series) and its rate share is exactly 0 — but its
/// Birnbaum is not 0, the easily misread number the report labels "dP/dp (sensitivity)". The system figure is R1's
/// `0.09516258196404048`.
#[test]
fn a_zero_rate_part_is_ranked_last_and_keeps_a_positive_importance() {
    let c = load_fixture("importance_zero_rate");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "R2 open still FAILs 4.9..5.1 V; only its rate is 0");
    let b = block(&report);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "the zero-rate part stays listed");
    assert_eq!(number(part_entry(&b, "R2"), "lambdaFit"), 0.0);
    assert_close("the system figure is R1's", number(&b, "pFail"), P_1000_1E5, CLOSED);
    assert_eq!(birnbaum(&b, "R1"), 1.0, "1 - p_R2 = 1 exactly");
    assert_close("R2's Birnbaum is the other part's reliability", birnbaum(&b, "R2"), SERIES_2, CLOSED);
    assert!(birnbaum(&b, "R2") > 0.0, "a zero rate is not a zero sensitivity");
    assert!(birnbaum(&b, "R2") < birnbaum(&b, "R1"), "but in a series every rated part outranks it");
    assert_eq!((rank_of(&b, "R1"), rank_of(&b, "R2")), (1, 2), "the zero-rate part is ranked last");
    assert_eq!(rate_share(&b, "R2"), 0.0, "its share of the rate is exactly 0");
    assert_eq!(rate_share(&b, "R1"), 1.0);
}

// --------------------------------------------------------------------------------------- coherence of the values

/// The coherence checks: a one-part system's Birnbaum is exactly 1 (the only case raw Birnbaum sums to 1), and for a
/// series of `n` parts `sum(birnbaum) = n (1-p)^(n-1)` (for two equal parts `2(1-p) = 1.809674836071919`, the expected
/// number of critical parts) while the **rate shares** sum to 1. Birnbaum is a sensitivity, not a share of the figure,
/// so the "sum = 1" check belongs to `rateShare`; the test states both so a wrong normalization fails.
#[test]
fn the_series_importance_values_are_coherent_and_the_rate_shares_sum_to_one() {
    // one part alone: dP/dp = 1, rank 1, rate share 1
    let one = load_fixture("mission_one_load");
    let one_defs = vec![def("I(V1)", "I(V1)", Some(-11e-3), Some(-9e-3))];
    let report = run_with(&one, at(&one, 100_000.0), &one_defs);
    let b = block(&report);
    assert_eq!(importance_parts(&b), vec!["R1"]);
    assert_eq!(birnbaum(&b, "R1"), 1.0, "one part in series: dP/dp = 1");
    assert_eq!(rate_share(&b, "R1"), 1.0);
    assert_eq!(rank_of(&b, "R1"), 1);

    // two equal parts in series: the raw Birnbaum values do not sum to 1; the rate shares do
    let two = load_fixture("importance_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&two, at(&two, 100_000.0), &defs);
    let b = block(&report);
    let raw: f64 = importance(&b).iter().map(|e| number(e, "birnbaum")).sum();
    assert_close("the two-part series Birnbaum sum", raw, SERIES_2_IMPORTANCE_SUM, CLOSED);
    assert_ne!(raw, 1.0, "raw Birnbaum is a sensitivity: two parts in series give 2(1-p), not 1");
    let shares: f64 = importance(&b).iter().map(|e| number(e, "rateShare")).sum();
    assert!((shares - 1.0).abs() < 1e-15, "the rate shares partition the rate: {shares}");
}

// ------------------------------------------------------------------------------------------ the JSON surface rules

/// The JSON shape: `importance` is an array of objects with exactly `part`, `rank`, `birnbaum` and `rateShare`, in
/// ranked order, one entry per `part[]` entry, ranks 1..n. The 3-of-5 fixture has five equal values, so the tie rule
/// alone fixes the order (part id); the unequal fixture has no ties and the order is by value. Also the camelCase key
/// (no `rate_share`) and no other key.
#[test]
fn the_importance_array_is_ranked_with_ties_by_part_id() {
    let c = load_fixture("importance_3of5");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let list = importance(&b);
    assert_eq!(list.len(), part_names(&b).len(), "one entry per part in the sum");
    assert_eq!(importance_parts(&b), vec!["R1", "R2", "R3", "R4", "R5"], "equal values: ties by part id");
    assert_eq!(ranked(&b).iter().map(|r| r.1).collect::<Vec<_>>(), vec![1u64, 2, 3, 4, 5], "ranks run 1..n");
    for entry in list {
        let mut keys: Vec<&str> = entry.as_object().unwrap_or_else(|| panic!("not an object: {entry}")).keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, vec!["birnbaum", "part", "rank", "rateShare"], "exactly the four contract keys: {entry}");
        assert!(entry.get("rate_share").is_none(), "no snake_case key: {entry}");
    }
    // a part with a `p = 0` in the same list is legal (the 3-of-5 fixture has none; the series does)
    let zero = load_fixture("importance_zero_rate");
    let zdefs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let z = block(&run_with(&zero, at(&zero, 100_000.0), &zdefs));
    assert_eq!(importance_parts(&z), vec!["R1", "R2"], "the zero-rate part is in the list");
    assert_eq!(importance(&z).len(), 2);
}

/// A part that is not in the probability sum has no importance entry: the no-rate fixture names R2 in `noRate` and its
/// part array is `[R1]`, so the importance list is `[R1]` and its Birnbaum is 1 (the only part in the sum). The CSV
/// rows of R2 carry empty `birnbaum`/`importanceRank` cells (tested with the CSV surface below).
#[test]
fn a_part_out_of_the_sum_has_no_importance_entry() {
    let c = load_fixture("mission_no_rate");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    assert_eq!(part_names(&b), vec!["R1"]);
    assert_eq!(importance_parts(&b), vec!["R1"], "R2 has no rate, so no probability and no importance: {b}");
    assert_eq!(birnbaum(&b, "R1"), 1.0, "R1 is alone in the sum");
}

// ----------------------------------------------------------------------------------------------- the CSV surface

/// The CSV contract: 23 columns with the E4 header's `cascade` still at index 19, then `birnbaum`, `importanceRank`
/// and `pFail` last (the E4/mission last-cell reading survives). A counted row carries its **part's** Birnbaum at
/// full round-trip precision and its integer rank, repeated on each of the part's rows; its `pFail` cell is still the
/// row's own `1 - exp(-rateFit * share * T * 1e-9)`.
#[test]
fn the_csv_carries_birnbaum_and_the_rank_before_the_last_p_fail() {
    let c = load_fixture("importance_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let csv = fmea::csv_report(&report);
    let header = csv_header(&csv);
    assert_eq!(header, CSV_HEADER, "the exact 23-column header: {csv}");
    let cols = csv_cols(header);
    assert_eq!(cols.len(), 23, "23 columns: {header}");
    assert_eq!((cols[19], cols[20], cols[21], cols[22]), ("cascade", "birnbaum", "importanceRank", "pFail"), "the new columns sit between cascade and the last pFail");
    for line in csv.lines().skip(1) {
        assert_eq!(csv_cols(line).len(), 23, "every line keeps the 23 columns: {line}");
    }
    for (part, rank) in [("R1", 1u64), ("R2", 2u64)] {
        let line = csv_row(&csv, part, "open");
        let cell = *csv_cols(line).get(20).unwrap_or_else(|| panic!("no birnbaum cell: {line}"));
        let want = birnbaum(&b, part);
        assert_eq!(cell, format!("{want}"), "the birnbaum cell is the part's value at full round-trip precision: {line}");
        assert_close("the birnbaum cell's value", csv_birnbaum(line).unwrap_or_else(|| panic!("empty birnbaum: {line}")), SERIES_2, CLOSED);
        assert_eq!(csv_rank(line), Some(rank), "the rank is an integer: {line}");
        assert_close("pFail stays the row's own probability", csv_p_fail(line).unwrap_or_else(|| panic!("empty pFail: {line}")), P_1000_1E5, CLOSED);
    }
}

/// The empty-cell rules: both new columns are empty without a mission time and on the rows of a part with no known
/// rate; a row that does not count (severity 0/1/4) still carries its part's Birnbaum and rank, and only its `pFail`
/// cell is empty. The header keeps its 23 columns in every case (never a missing column, so a consumer can split on
/// the comma).
#[test]
fn the_csv_importance_cells_are_empty_without_a_mission_time_or_a_rate() {
    // no mission time: the columns exist and every cell is empty
    let c = load_fixture("importance_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let off = run_with(&c, FmeaOptions::default(), &defs);
    let off_csv = fmea::csv_report(&off);
    assert_eq!(csv_header(&off_csv), CSV_HEADER, "the header exists without a mission time too");
    for line in off_csv.lines().skip(1) {
        let cols = csv_cols(line);
        assert_eq!((cols[20], cols[21], cols[22]), ("", "", ""), "no mission time, three empty cells: {line}");
    }

    // a part with no rate: its rows are in the CSV but not in the probability or the importance
    let nr = load_fixture("mission_no_rate");
    let nr_defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let nr_csv = fmea::csv_report(&run_with(&nr, at(&nr, 100_000.0), &nr_defs));
    let r1 = csv_row(&nr_csv, "R1", "open");
    assert_eq!(csv_birnbaum(r1), Some(1.0), "R1 is alone in the sum: Birnbaum 1");
    assert_eq!(csv_rank(r1), Some(1));
    let r2 = csv_row(&nr_csv, "R2", "open");
    assert_eq!(csv_birnbaum(r2), None, "R2 has modes but no rate: no probability, no Birnbaum: {r2}");
    assert_eq!(csv_rank(r2), None);
    assert_eq!(csv_p_fail(r2), None);

    // a row that does not count still belongs to a rated part: its Birnbaum and rank are filled, its pFail is empty
    let sev = load_fixture("mission_severity");
    let sev_defs = vec![def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))];
    let sev_csv = fmea::csv_report(&run_with(&sev, at(&sev, 100_000.0), &sev_defs));
    for (part, mode, rank) in [("R1", "open", 1u64), ("R2", "open", 2), ("R4", "open", 3)] {
        let line = csv_row(&sev_csv, part, mode);
        assert_eq!(csv_rank(line), Some(rank), "{part} {mode}'s rank is its part's: {line}");
    }
    assert_close("R1's CSV Birnbaum", csv_birnbaum(csv_row(&sev_csv, "R1", "open")).unwrap_or_else(|| panic!("empty R1 birnbaum")), MISSION_SEVERITY_R1, CLOSED);
    assert_close("R2's CSV Birnbaum", csv_birnbaum(csv_row(&sev_csv, "R2", "open")).unwrap_or_else(|| panic!("empty R2 birnbaum")), MISSION_SEVERITY_R2, CLOSED);
    let r4_open = csv_row(&sev_csv, "R4", "open");
    assert_close("R4's CSV Birnbaum", csv_birnbaum(r4_open).unwrap_or_else(|| panic!("empty R4 birnbaum")), MISSION_SEVERITY_R4, CLOSED);
    assert_eq!(csv_p_fail(r4_open), None, "a severity-0 row is not counted: pFail empty");
}

// ----------------------------------------------------------------------------------- the top-contributor table

/// The data the failure report's **Top contributors** table renders: rank, part, `P(part)`, Birnbaum and rate share,
/// five rows plus "and N more parts". The table reads this `importance` array and pairs each entry with the matching
/// `part[]` entry for `P(part)`; every importance part must have its part entry (the table can always fill the
/// P(part) column) and every part entry must be in the list (no part silently left out of the contributors). On the
/// series-of-blocks fixture the table's first row is rank 1 R3, `P(part)` 0.09516258196404048, Birnbaum
/// 0.9909440829939373, rate share 1/3 — the top contributor the report sentence names.
#[test]
fn the_top_contributors_table_data_is_ranked_with_p_and_rate_share() {
    let c = load_fixture("importance_series_parallel");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let rows = ranked(&b);
    assert_eq!(rows.len(), 3, "the fixture has three parts: {rows:?}");
    let top = &rows[0];
    assert_eq!((top.0.as_str(), top.1), ("R3", 1u64), "the top contributor is the single series part: {rows:?}");
    assert_close("the top row's Birnbaum", top.2, SERIES_PARALLEL_SINGLE, CLOSED);
    assert_close("the top row's rate share", top.3, 1.0 / 3.0, CLOSED);
    assert_close("the top row's P(part)", number(part_entry(&b, "R3"), "pFail"), P_1000_1E5, CLOSED);
    for entry in importance(&b) {
        let part = entry.get("part").and_then(Value::as_str).unwrap_or_else(|| panic!("no part in {entry}"));
        let p = part_entry(&b, part);
        let got = number(p, "pFail");
        assert!(got.is_finite() && (0.0..=1.0).contains(&got), "the P(part) column for {part}: {got}");
    }
    let listed: Vec<&str> = importance_parts(&b);
    let parts: Vec<&str> = part_names(&b);
    assert_eq!(listed.len(), parts.len(), "no part is left out of the contributors: {listed:?} vs {parts:?}");
}

// ------------------------------------------------------------------------------------------------ determinism

/// Puts the process-wide thread setting back even when an assertion below panics, so a failed test cannot leave the
/// other tests in this binary running with a different thread count (the E2/E3 pattern).
struct ThreadsReset(Option<usize>);

impl Drop for ThreadsReset {
    fn drop(&mut self) {
        threads::set(self.0);
    }
}

/// The ranked list is deterministic: the same structure and seed give byte-identical tool JSON on one thread and six,
/// including the tie order of the importance array (no hash-map iteration, no run order).
#[test]
fn the_importance_is_deterministic_on_one_or_six_threads() {
    let c = load_fixture("importance_3of5");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let _reset = ThreadsReset(threads::setting());
    threads::set(Some(1));
    let one = run_with(&c, at(&c, 100_000.0), &defs);
    threads::set(Some(6));
    let six = run_with(&c, at(&c, 100_000.0), &defs);
    let j1 = fmea::report_json(&one);
    let j6 = fmea::report_json(&six);
    assert_eq!(serde_json::to_string(&j1).unwrap_or_else(|e| panic!("one-thread JSON: {e}")), serde_json::to_string(&j6).unwrap_or_else(|e| panic!("six-thread JSON: {e}")), "the report JSON (importance included) must not depend on the thread count");
    assert_eq!(block(&one), block(&six));
    assert_eq!(ranked(&block(&one)), ranked(&block(&six)));
}
