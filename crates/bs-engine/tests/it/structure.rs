//! Reliability structure over the mission time (tracker item E4b, failure analysis stage 3): the tests-first contract
//! for a declared structure of parallel and k-of-n groups in the circuit's `sim.failure` block, and the closed-form
//! proof of the tracker's "parallel and k-of-n test systems" claim.
//!
//! The feature does not exist on the base tree: [`bs_engine::fmea::FmeaOptions`] has no `structure` field, there is no
//! `Structure`/`Group`/`StructureReport` type, the `probability` block has no `structure`/`pFailSeries` keys and
//! `fmea::run` combines the parts in series only, so this file does not compile there (the red evidence is the missing
//! fields). The tests were written first and are not edited to fit the build.
//!
//! # The model
//!
//! Part probabilities are the part-1 model unchanged: a part's counted rate is `fit * sum(share of its rows with
//! severity 2 or 3)`, `P_i = 1 - exp(-lambda_i * T * 1e-9)`, T in **hours**, the rates in FIT (1e-9/h). See
//! `tests/it/mission.rs` for the part and series rules; this file only changes how the parts are combined.
//!
//! A **reliability structure** is declared in the circuit's `sim.failure` block:
//!
//! ```json
//! "sim": {
//!   "failure": {
//!     "missionHours": 100000,
//!     "structure": {
//!       "groups": [
//!         {"parts": ["R1", "R2"]},
//!         {"parts": ["R3", "R4", "R5"], "k": 2}
//!       ]
//!     }
//!   }
//! }
//! ```
//!
//! * `groups` is an ordered list, one level (no nesting). Each group is a set of part ids and `k`, the **number of the
//!   group's parts that must fail for the group to fail**. `k` omitted means `k = parts.len()`, i.e. **parallel**: the
//!   group fails only when every part fails. `1 < k < n` is **k-of-n**: the group fails when at least `k` of its `n`
//!   parts fail. `k = 1` is a **series** group: the first failure fails it. The brief's cases are therefore `k = n`
//!   (parallel), `k = 2` for 2-of-3 (`P = 3p^2(1-p) + p^3`, at least two must fail) and `k = 3` for 3-of-5. The echo
//!   always writes `k` out (`k == parts.len()` for a parallel group).
//! * The declared groups stand in **series**: `P_system = 1 - product(1 - P_group)`.
//! * A part no group names **stays in series** with the rest, one by one, in circuit order. A part may appear once in
//!   the whole structure; every part with a counted rate is either in exactly one group or a one-part series block.
//! * The group figures are the textbook ones: parallel `product(p_i)`, k-of-n with distinct parts the
//!   Poisson-binomial tail `P(at least k fail)`, k-of-n with equal parts `sum_{j=k..n} C(n,j) p^j (1-p)^(n-j)`.
//!
//! The structure is parsed by one parser, [`bs_engine::probability::Structure::from_json`], from the circuit's
//! `sim.failure.structure` object; the report section parses the block and passes it to the engine, and the `fmea`
//! CLI/MCP takes the same object as its `structure` argument (both call the same parser; this slice tests the engine
//! side). The engine reads it from `FmeaOptions.structure: Option<Structure>`: `None` is E4's flat series model, so
//! every part-1 result is unchanged.
//!
//! The structure composes with the same part probabilities over the same mission time: one pass over the `part` array.
//! A mission time of 0 turns the feature **off** (part-1 contract): no probability block, and the structure is inert,
//! not validated and not computed.
//!
//! # The API contract this file fixes
//!
//! ```text
//! bs_engine::probability::Structure
//!     pub groups: Vec<Group>
//! bs_engine::probability::Group
//!     pub parts: Vec<String>
//!     pub k: usize                     // how many must FAIL; from_json defaults it to parts.len()
//! impl Structure
//!     pub fn from_json(v: &serde_json::Value) -> Result<Structure, diag::Diag>
//! bs_engine::fmea::FmeaOptions
//!     pub structure: Option<Structure> // default None = E4's flat series model
//! bs_engine::probability::ProbabilityReport
//!     pub structure: Option<StructureReport>   // None when no structure was declared
//! bs_engine::probability::StructureReport
//!     pub groups: Vec<...>             // the JSON echo's groups, declaration order
//!     pub series: Vec<String>          // parts no group names, circuit order
//! ```
//!
//! `Structure::from_json` refuses a duplicate part, `k > n`, `k = 0` and an empty group, and a shape that is not an
//! object with a `groups` array of `{parts, k?}` objects, with `E_PARAM` and a fix. `fmea::run` re-validates a directly
//! built `Structure` and refuses a part that is not in the circuit, a drawing aid (ground, probe, label, net tie) and
//! a part with no failure data or with modes but no rate: those checks need the circuit and are `E_PARAM` too.
//!
//! The report JSON gains **exactly** these keys inside the existing `probability` block, and only when a structure was
//! declared (so every part-1 result is unchanged):
//!
//! ```json
//! "probability": {
//!   "missionHours": 100000,
//!   "part": [
//!     {"part": "R1", "kind": "res", "lambdaFit": 1000, "pFail": 0.09516258196404048},
//!     {"part": "R2", "kind": "res", "lambdaFit": 1000, "pFail": 0.09516258196404048},
//!     {"part": "R3", "kind": "res", "lambdaFit": 1000, "pFail": 0.09516258196404048}
//!   ],
//!   "lambdaFit": 3000,
//!   "pFail": 0.10335671452575412,
//!   "pFailSeries": 0.25918177931828223,
//!   "structure": {
//!     "groups": [{"parts": ["R1", "R2"], "k": 2, "pFail": 0.009055917006062723}],
//!     "series": ["R3"]
//!   },
//!   "system": {"parts": 3, "lambdaFit": 3000, "pFail": 0.10335671452575412},
//!   "noRate": []
//! }
//! ```
//!
//! * `structure.groups` is the declaration order; `parts` the declaration order inside a group; `k` always written
//!   (`k == parts.len()` for a parallel group); `pFail` the group's failure probability over the mission.
//! * `structure.series` names, in circuit order, the parts with a counted rate that no group names; each is a one-part
//!   series block. A part with no failure data or no rate is not in the structure (it is not in `part` either): the
//!   existing `noFailureData` / `noRate` lists name it.
//! * `pFail` and `system.pFail` are the structure's system probability; `pFailSeries` is the series product over every
//!   part (`1 - product(1 - p_i)`, E4's figure for comparison) and is present only with a structure. Without one,
//!   `pFail` keeps E4's meaning exactly (`1 - exp(-lambdaFit * T * 1e-9)`) and neither `structure` nor `pFailSeries`
//!   exists.
//! * `system.parts` counts the parts in the sum (`part.len()`), `system.lambdaFit` and the top-level `lambdaFit` stay
//!   the sum of the counted part rates. With a structure `pFail` is no longer that exponential; the docs say so.
//! * `part[]` is unchanged from part 1: one entry per part with modes and a known rate, circuit order, each carrying
//!   its **own** probability, never the group's.
//!
//! # The report, CSV and docs surfaces (contract)
//!
//! * The failure **report section** (`crates/bs-verify/src/report_sec.rs`, section `failure`) reads the same
//!   `sim.failure` object: it parses `structure` with `Structure::from_json` and passes it in `FmeaOptions.structure`
//!   (one parser for the report and the CLI/MCP, no second shape). Its system tile is `probability.pFail`, its series
//!   comparison `probability.pFailSeries`, its rate tile `lambdaFit`, and its per-part table stays the `part` array.
//!   Its words say that a declared structure was used, list the groups with their `k` and the series parts, and give
//!   the series-only figure for comparison; without a structure the plain series sentence stays.
//! * The **CSV** is unchanged in this step: one row per fault and measurement, the last column is the row's own
//!   `pFail = 1 - exp(-rateFit * share * T * 1e-9)` for a counted row (empty otherwise). The structure moves only the
//!   JSON `pFail`; there is no group column and the column must not be summed. (The importance step later inserts its
//!   columns before this one, keeping `pFail` last.)
//! * The **docs names** that must be updated with the feature: `docs/AGENT_API.md` (the `structure` argument and
//!   object, the `pFail`/`pFailSeries` meaning, the refusals, the `sim.failure.structure` example),
//!   `docs/USER_GUIDE.md` (the FMEA section: how to declare a parallel or k-of-n group), `docs/ARCHITECTURE.md` (the
//!   `sim.failure` fields), `crates/bs-engine/src/README.md` (the `probability.rs` row), and the failure-section
//!   paragraph of `crates/bs-verify/src/report_sec.rs`.
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, all new)
//!
//! | file | circuit and structure | hand value at 100000 h |
//! |---|---|---|
//! | `structure_parallel2` | the divider, R1/R2 fit 1000, one open each; group {R1,R2} with no k (parallel) | p^2 = 0.009055917006062723 |
//! | `structure_parallel3` | V1-R1-R2-R3-ground, V(OUT) at the R1/R2 junction, all fit 1000; group of 3, no k | p^3 = 0.000861784444348992 |
//! | `structure_2of3` | the same three-part chain; group of 3 with k = 2 | 3p^2(1-p)+p^3 = 0.025444182129490185 |
//! | `structure_2of3_distinct` | the same, fits 1000 / 2000 / 500; group of 3 with k = 2 | p1p2(1-p3)+p1p3(1-p2)+p2p3(1-p1)+p1p2p3 = 0.029049199259246344 |
//! | `structure_3of5` | V1-R1..R5-ground, V(OUT) at the R1/R2 junction, all fit 1000; group of 5 with k = 3 | 10p^3(1-p)^2+5p^4(1-p)+p^5 = 0.007434525441610321 |
//! | `structure_series_parallel` | the three-part chain; group {R1,R2} with no k, R3 unnamed | 1-(1-p^2)(1-p) = 0.10335671452575412 |
//!
//! Every part has one `open` mode with share 1, so its counted rate is its own `fit`; every open leaves V(OUT) outside
//! the measurement window (4.9..5.1 V for the twofold divider, 6.5..6.8 V for the three-part chain, 7.9..8.1 V for the
//! five-part chain), so every row is severity 2 and counts. The probability of one 1000 FIT part over 100000 h is
//! p = 0.09516258196404048. The fixtures carry `sim.failure.missionHours` = 100000 for the report shape; the engine's
//! mission time is `FmeaOptions.mission_hours` (part 1), and the test helper parses the fixture's block into
//! `FmeaOptions.structure` exactly as the report reader does.

use crate::common::close_rel;
use bs_engine::diag::{codes, Diag};
use bs_engine::fmea::{self, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::MeasureDef;
use bs_engine::probability;
use bs_engine::threads;
use bs_engine::Circuit;
use serde_json::{json, Value};

// The closed forms and hand values (f64; the module doc explains each one).
const P_1000_1E5: f64 = 0.09516258196404048; // 1 - e^(-0.1)
const P_2000_1E5: f64 = 0.18126924692201818; // 1 - e^(-0.2)
const P_500_1E5: f64 = 0.048770575499285984; // 1 - e^(-0.05)
const PARALLEL_2: f64 = 0.009055917006062723; // p^2 (k = n = 2)
const PARALLEL_3: f64 = 0.000861784444348992; // p^3 (k = n = 3)
const PARALLEL_3_DISTINCT: f64 = 0.0008412948448116668; // p1 p2 p3
const TWO_OF_THREE: f64 = 0.025444182129490185; // 3p^2(1-p)+p^3 (k = 2)
const TWO_OF_THREE_DISTINCT: f64 = 0.029049199259246344; // the Poisson-binomial tail, fits 1000/2000/500
const THREE_OF_FIVE: f64 = 0.007434525441610321; // 10p^3(1-p)^2+5p^4(1-p)+p^5 (k = 3)
const SERIES_PARALLEL_SINGLE: f64 = 0.10335671452575412; // 1-(1-p^2)(1-p)
const TWO_GROUPS_AND_A_SINGLE: f64 = 0.11147664170305227; // 1-(1-p^2)^2(1-p)
const GROUP_K_ONE: f64 = 0.25918177931828223; // k = 1 of 3: 1-(1-p)^3
const SERIES_3: f64 = 0.25918177931828223; // 1-(1-p)^3, the series comparison
const SERIES_3_DISTINCT: f64 = 0.29531191028128667; // 1-(1-p1)(1-p2)(1-p3)
const SERIES_5: f64 = 0.3934693402873668; // 1-(1-p)^5, the series comparison of the 3-of-5 fixture
const P_1000_28000: f64 = 0.02761163319875315; // 1 - e^(-0.028)
const PARALLEL_2_28000: f64 = 0.000762402287902487; // p(28000)^2

/// The tests' tolerance for a closed form: the engine computes `exp` with `crate::math::exp` (correctly rounded),
/// the constants above with the platform `f64`; one part per 1e11 is far inside 1e-12 relative.
const CLOSED: f64 = 1e-12;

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

/// The circuit's declared structure JSON, exactly as the report reader finds it in `sim.failure.structure`.
fn declared(c: &Circuit) -> Value {
    c.file
        .sim
        .extra
        .get("failure")
        .and_then(|f| f.get("structure"))
        .cloned()
        .unwrap_or_else(|| panic!("the fixture has no sim.failure.structure: {:#?}", c.file.sim.extra))
}

fn parse(v: &Value) -> probability::Structure {
    match probability::Structure::from_json(v) {
        Ok(s) => s,
        Err(d) => panic!("the structure does not parse: {:#?}", d),
    }
}

/// The request of the closed-form tests: the default analysis, seed and band, the mission time, and the fixture's
/// declared structure parsed the way the report reads the block. `FmeaOptions.mission_hours` is the switch and the
/// time the engine uses (part 1); the fixture's `sim.failure.missionHours` does not decide it.
fn at(c: &Circuit, hours: f64) -> FmeaOptions {
    FmeaOptions { mission_hours: hours, structure: Some(parse(&declared(c))), ..Default::default() }
}

/// The request for a structure value written in the test (a replaced block or an invalid one).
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

// --------------------------------------------------------------------------------------------- the report contract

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

/// The `structure` object of the probability block; fails with the whole block when the JSON key is missing.
fn structure_json(block: &Value) -> &Value {
    block.get("structure").unwrap_or_else(|| panic!("no structure object in {block}"))
}

fn string_list(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_else(|| panic!("`{key}` is not a string array in {value}"))
}

/// The JSON `structure.groups[i]`.
fn group<'a>(structure: &'a Value, i: usize) -> &'a Value {
    structure
        .get("groups")
        .and_then(Value::as_array)
        .and_then(|groups| groups.get(i))
        .unwrap_or_else(|| panic!("no group {i} in {structure}"))
}

// ------------------------------------------------------------------------------------------------ the closed forms

/// Parallel of 2: R1 and R2 are one group with no `k`, i.e. parallel (k = n = 2), so the group fails only when both
/// fail. Both opens are severity-2 rows, each part is 1000 FIT over 100000 h (p = 0.09516258196404048), and the system
/// is the product **P = p^2 = 0.009055917006062723**. The echo writes k = 2, `pFailSeries` is the series figure
/// 0.18126924692201818, and `part[]` keeps each part's own p. Without the structure the same circuit is the part-1
/// series model, which is how the test proves the declaration drives it.
#[test]
fn parallel_of_two_is_the_product() {
    let c = load_fixture("structure_parallel2");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    assert_eq!(row(&report, "R1", "open").severity, Some(2), "R1 open leaves 0 V");
    assert_eq!(row(&report, "R2", "open").severity, Some(2), "R2 open leaves 10 V");

    // the parsed declaration is the model: an omitted k means parallel, so it is written out as k = n
    let model = parse(&declared(&c));
    assert_eq!(model.groups.len(), 1);
    assert_eq!(model.groups[0].parts, vec!["R1".to_string(), "R2".to_string()], "declaration order");
    assert_eq!(model.groups[0].k, 2, "k omitted = parallel = every part must fail");

    // the Rust report carries the structure's JSON echo (the type is part of the contract)
    let p = report.probability.as_ref().expect("a positive mission time must produce the probability");
    let st: &probability::StructureReport = p.structure.as_ref().expect("the declared structure must be in the report");
    assert_eq!(st.groups.len(), 1);
    assert!(st.series.is_empty(), "every part is in the declared group: {:?}", st.series);

    let b = block(&report);
    assert_close("missionHours", number(&b, "missionHours"), 100_000.0, 1e-15);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 2000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), PARALLEL_2, CLOSED);
    assert_close("pFailSeries is the series comparison", number(&b, "pFailSeries"), P_2000_1E5, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2"], "one entry per part, circuit order");
    for part in ["R1", "R2"] {
        assert_close(&format!("{part} pFail is its own probability, not the group's"), number(part_entry(&b, part), "pFail"), P_1000_1E5, CLOSED);
        assert_close(&format!("{part} lambdaFit"), number(part_entry(&b, part), "lambdaFit"), 1000.0, CLOSED);
    }
    let sys = system(&b);
    assert_eq!(sys.get("parts").and_then(Value::as_u64), Some(2), "system.parts is the number of parts in the sum");
    assert_close("system lambdaFit is the sum of the part rates", number(sys, "lambdaFit"), 2000.0, CLOSED);
    assert_close("system pFail is the structure's figure", number(sys, "pFail"), PARALLEL_2, CLOSED);

    let s = structure_json(&b);
    assert_eq!(string_list(group(s, 0), "parts"), vec!["R1".to_string(), "R2".to_string()]);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(2), "the echo writes k out, k = n for parallel");
    assert_close("the JSON group pFail", number(group(s, 0), "pFail"), PARALLEL_2, CLOSED);
    assert!(string_list(s, "series").is_empty(), "no unnamed part: {s}");

    // without the structure (None) the same parts are the part-1 series model: no structure/pFailSeries keys
    let series = run_with(&c, series_only(100_000.0), &defs);
    assert!(series.probability.as_ref().is_some_and(|p| p.structure.is_none()), "no structure passed, no structure");
    let plain_block = block(&series);
    assert!(plain_block.get("structure").is_none(), "no structure key without a declaration: {plain_block}");
    assert!(plain_block.get("pFailSeries").is_none(), "no pFailSeries without a declaration: {plain_block}");
    assert_close("the plain series model of the same two parts", number(&plain_block, "pFail"), P_2000_1E5, CLOSED);
}

/// Parallel of 3: R1, R2 and R3 are one group with no k (k = 3, every part must fail). Each part is 1000 FIT over
/// 100000 h, and the system is **P = p^3 = 0.000861784444348992**; the echo writes k = 3 and `pFailSeries` is
/// 1-(1-p)^3 = 0.25918177931828223. Every open is severity 2.
#[test]
fn parallel_of_three_is_the_product() {
    let c = load_fixture("structure_parallel3");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    for part in ["R1", "R2", "R3"] {
        assert_eq!(row(&report, part, "open").severity, Some(2), "{part} open leaves 0 V or 10 V");
    }
    assert_eq!(parse(&declared(&c)).groups[0].k, 3, "k omitted = parallel = every part must fail");
    let b = block(&report);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 3000.0, CLOSED);
    assert_close("pFail", number(&b, "pFail"), PARALLEL_3, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_3, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2", "R3"]);
    let s = structure_json(&b);
    assert_eq!(string_list(group(s, 0), "parts"), vec!["R1", "R2", "R3"]);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(3));
    assert_close("the group's pFail", number(group(s, 0), "pFail"), PARALLEL_3, CLOSED);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(3));
    assert_close("system pFail", number(system(&b), "pFail"), PARALLEL_3, CLOSED);
    assert!(string_list(s, "series").is_empty());
}

/// 2-of-3 with equal parts: the group declares k = 2, so it fails when at least two of the three fail. Each
/// p = 0.09516258196404048 and **P = 3p^2(1-p) + p^3 = 0.025444182129490185**, recomputed here from the report's own
/// part p as well as from the hand constant, so a wrong tail (for example p^2 alone) fails. `pFailSeries` is
/// 1-(1-p)^3 = 0.25918177931828223.
#[test]
fn two_of_three_is_the_binomial_tail() {
    let c = load_fixture("structure_2of3");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let p = number(part_entry(&b, "R1"), "pFail");
    assert_close("the part probability", p, P_1000_1E5, CLOSED);
    let tail = 3.0 * p * p * (1.0 - p) + p * p * p;
    assert_close("3p^2(1-p)+p^3 from the report's own p", number(&b, "pFail"), tail, CLOSED);
    assert_close("the hand value", number(&b, "pFail"), TWO_OF_THREE, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_3, CLOSED);
    let s = structure_json(&b);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(2), "k = 2: at least two must fail");
    assert_close("the group's pFail is the tail", number(group(s, 0), "pFail"), TWO_OF_THREE, CLOSED);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(3));
    assert_close("system pFail", number(system(&b), "pFail"), TWO_OF_THREE, CLOSED);
    assert!(string_list(s, "series").is_empty());
}

/// 2-of-3 with distinct rates: the same k = 2 group with fits 1000, 2000 and 500 FIT gives p1 = 0.09516258196404048,
/// p2 = 0.18126924692201818 and p3 = 0.048770575499285984. The group fails when at least two fail, so
/// **P = p1p2(1-p3) + p1p3(1-p2) + p2p3(1-p1) + p1p2p3 = 0.029049199259246344**; the test computes the same sum from
/// the report's three part probabilities. A second run with the group {R1,R2} and no k pins the parallel form with
/// distinct rates: p1p2 = 0.017250049567776447. The part list stays circuit order even though the plan runs R2 first.
#[test]
fn two_of_three_with_distinct_rates_sums_the_failing_subsets() {
    let c = load_fixture("structure_2of3_distinct");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let (p1, p2, p3) = (number(part_entry(&b, "R1"), "pFail"), number(part_entry(&b, "R2"), "pFail"), number(part_entry(&b, "R3"), "pFail"));
    assert_close("p1 (1000 FIT)", p1, P_1000_1E5, CLOSED);
    assert_close("p2 (2000 FIT)", p2, P_2000_1E5, CLOSED);
    assert_close("p3 (500 FIT)", p3, P_500_1E5, CLOSED);
    let sum = p1 * p2 * (1.0 - p3) + p1 * p3 * (1.0 - p2) + p2 * p3 * (1.0 - p1) + p1 * p2 * p3;
    assert_close("the Poisson-binomial tail from the report's own ps", number(&b, "pFail"), sum, CLOSED);
    assert_close("the hand value", number(&b, "pFail"), TWO_OF_THREE_DISTINCT, CLOSED);
    assert_close("pFailSeries of the three distinct parts", number(&b, "pFailSeries"), SERIES_3_DISTINCT, CLOSED);
    assert_close("lambdaFit is the sum of the part rates", number(&b, "lambdaFit"), 3500.0, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2", "R3"], "circuit order, not run order");
    let s = structure_json(&b);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(2));
    assert_close("the group's pFail", number(group(s, 0), "pFail"), TWO_OF_THREE_DISTINCT, CLOSED);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(3));

    // the parallel form with distinct rates: all three parts in one group with no k, so the group fails only when
    // all three fail, P = p1 p2 p3
    let mut parallel = load_fixture("structure_2of3_distinct");
    replace_structure(&mut parallel, json!({"groups": [{"parts": ["R1", "R2", "R3"]}]}));
    let all_fail = run_with(&parallel, at(&parallel, 100_000.0), &defs);
    assert_close("a parallel trio of distinct parts", number(&block(&all_fail), "pFail"), PARALLEL_3_DISTINCT, CLOSED);
    assert_close("the parallel trio's pFailSeries", number(&block(&all_fail), "pFailSeries"), SERIES_3_DISTINCT, CLOSED);
}

/// 3-of-5: the group declares k = 3, so it fails when at least three of the five 1000 FIT parts fail. Each
/// p = 0.09516258196404048 and **P = 10p^3(1-p)^2 + 5p^4(1-p) + p^5 = 0.007434525441610321** (the binomial tail sum,
/// recomputed here from the report's own p). All five opens are severity 2; `pFailSeries` is 1-(1-p)^5.
#[test]
fn three_of_five_is_the_binomial_tail() {
    let c = load_fixture("structure_3of5");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    for part in ["R1", "R2", "R3", "R4", "R5"] {
        assert_eq!(row(&report, part, "open").severity, Some(2), "{part} open leaves 0 V or 10 V");
    }
    let b = block(&report);
    let p = number(part_entry(&b, "R1"), "pFail");
    assert_close("the part probability", p, P_1000_1E5, CLOSED);
    let tail = 10.0 * p.powi(3) * (1.0 - p).powi(2) + 5.0 * p.powi(4) * (1.0 - p) + p.powi(5);
    assert_close("the binomial tail from the report's own p", number(&b, "pFail"), tail, CLOSED);
    assert_close("the hand value", number(&b, "pFail"), THREE_OF_FIVE, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_5, CLOSED);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 5000.0, CLOSED);
    assert_eq!(part_names(&b), vec!["R1", "R2", "R3", "R4", "R5"]);
    let s = structure_json(&b);
    assert_eq!(string_list(group(s, 0), "parts"), vec!["R1", "R2", "R3", "R4", "R5"]);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(3));
    assert_close("the group's pFail", number(group(s, 0), "pFail"), THREE_OF_FIVE, CLOSED);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(5));
}

/// A parallel group in series with a single part: R1 and R2 are one group with no k (parallel, k = 2: both must
/// fail), and R3 is named by no group, so it stays in series on its own.
/// **P = 1 - (1 - p^2)(1 - p) = 0.10335671452575412** with p = 0.09516258196404048 for all three; the JSON echo writes
/// k = 2 for the group and names R3 in `structure.series`; `pFailSeries` is 1-(1-p)^3.
#[test]
fn a_parallel_group_in_series_with_a_single_part() {
    let c = load_fixture("structure_series_parallel");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let p = number(part_entry(&b, "R3"), "pFail");
    let par = number(part_entry(&b, "R1"), "pFail") * number(part_entry(&b, "R2"), "pFail");
    assert_close("1-(1-p^2)(1-p) from the report's own ps", number(&b, "pFail"), 1.0 - (1.0 - par) * (1.0 - p), CLOSED);
    assert_close("the hand value", number(&b, "pFail"), SERIES_PARALLEL_SINGLE, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_3, CLOSED);
    assert_close("lambdaFit", number(&b, "lambdaFit"), 3000.0, CLOSED);
    let s = structure_json(&b);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(2), "the parallel group is echoed with k = n");
    assert_eq!(string_list(s, "series"), vec!["R3".to_string()], "the unnamed part stays in series: {s}");
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(3), "the parts of the sum, group and series");
    assert_close("system pFail", number(system(&b), "pFail"), SERIES_PARALLEL_SINGLE, CLOSED);
    // the per-part list is still one entry per part with its own probability
    assert_eq!(part_names(&b), vec!["R1", "R2", "R3"]);
}

/// Series between groups and an unnamed part: two declared parallel groups {R1,R2} and {R3,R4} (no k) stand in
/// series, and R5 is unnamed, so **P = 1 - (1 - p^2)^2 (1 - p) = 0.11147664170305227** at p = 0.09516258196404048.
/// The group order is the declaration order, both are echoed with k = 2, and `structure.series` names R5;
/// `pFailSeries` is 1-(1-p)^5.
#[test]
fn declared_groups_stand_in_series_with_an_unnamed_part() {
    let mut c = load_fixture("structure_3of5");
    replace_structure(&mut c, json!({"groups": [{"parts": ["R1", "R2"]}, {"parts": ["R3", "R4"]}]}));
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let s = structure_json(&b);
    assert_eq!(s.get("groups").and_then(Value::as_array).map(Vec::len), Some(2));
    assert_eq!(string_list(group(s, 0), "parts"), vec!["R1".to_string(), "R2".to_string()]);
    assert_eq!(string_list(group(s, 1), "parts"), vec!["R3".to_string(), "R4".to_string()]);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(2));
    assert_eq!(group(s, 1).get("k").and_then(Value::as_u64), Some(2));
    assert_close("group 1 pFail", number(group(s, 0), "pFail"), PARALLEL_2, CLOSED);
    assert_close("group 2 pFail", number(group(s, 1), "pFail"), PARALLEL_2, CLOSED);
    assert_eq!(string_list(s, "series"), vec!["R5".to_string()]);
    assert_close("the two parallel groups in series, plus R5", number(&b, "pFail"), TWO_GROUPS_AND_A_SINGLE, CLOSED);
    assert_close("pFailSeries", number(&b, "pFailSeries"), SERIES_5, CLOSED);
    assert_eq!(system(&b).get("parts").and_then(Value::as_u64), Some(5), "2 + 2 group parts and the series part");
}

/// The k = 1 boundary: a group with k = 1 fails on the first failure, so it is the series product of its own parts.
/// {R1,R2,R3} with k = 1 gives `1 - (1-p)^3 = 0.25918177931828223`, the same figure as three one-part series blocks,
/// and the echo writes k = 1 (not n). The group's pFail equals `pFailSeries` here because every part is in the group.
#[test]
fn a_group_with_k_one_is_the_series_product() {
    let mut c = load_fixture("structure_parallel3");
    replace_structure(&mut c, json!({"groups": [{"parts": ["R1", "R2", "R3"], "k": 1}]}));
    let defs = vec![def("V(OUT)", "V(OUT)", Some(6.5), Some(6.8))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    let s = structure_json(&b);
    assert_eq!(group(s, 0).get("k").and_then(Value::as_u64), Some(1));
    assert_close("1-(1-p)^3", number(&b, "pFail"), GROUP_K_ONE, CLOSED);
    assert_close("the group's pFail", number(group(s, 0), "pFail"), GROUP_K_ONE, CLOSED);
    assert_close("pFailSeries is the same when every part is in the group", number(&b, "pFailSeries"), GROUP_K_ONE, CLOSED);
    // the same three parts as three one-part groups: a k = 1 group of one part each is the same series product
    replace_structure(&mut c, json!({"groups": [{"parts": ["R1"]}, {"parts": ["R2"]}, {"parts": ["R3"]}]}));
    let singles = run_with(&c, at(&c, 100_000.0), &defs);
    assert_close("three one-part groups equal one k = 1 group", number(&block(&singles), "pFail"), GROUP_K_ONE, CLOSED);
}

/// The structure composes with the part probabilities over the mission time: the same declared parallel group at
/// 28000 h gives p(28000) = 1 - e^(-0.028) = 0.02761163319875315 per part and **P = p^2 = 0.000762402287902487**,
/// and the echo follows the requested hours. The engine's time is `FmeaOptions.mission_hours` (part 1), so the
/// fixture's saved `missionHours` of 100000 does not decide it.
#[test]
fn the_structure_composes_with_the_mission_time() {
    let c = load_fixture("structure_parallel2");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let long = run_with(&c, at(&c, 100_000.0), &defs);
    let short = run_with(&c, at(&c, 28_000.0), &defs);
    let long_block = block(&long);
    let short_block = block(&short);
    let p_short = number(part_entry(&short_block, "R1"), "pFail");
    assert_close("p(28000)", p_short, P_1000_28000, CLOSED);
    assert_close("p(100000)", number(part_entry(&long_block, "R1"), "pFail"), P_1000_1E5, CLOSED);
    assert_close("p(28000)^2", number(&short_block, "pFail"), PARALLEL_2_28000, CLOSED);
    assert_close("p(28000)^2 from the report's own p", number(&short_block, "pFail"), p_short * p_short, CLOSED);
    assert_close("the short mission echoes its hours", number(&short_block, "missionHours"), 28_000.0, 1e-15);
    assert_close("the long mission echoes its hours", number(&long_block, "missionHours"), 100_000.0, 1e-15);
    assert!(number(&short_block, "pFail") < number(&long_block, "pFail"), "a shorter mission is less probable");
}

/// A mission time of 0 gives 0 and turns the feature off (the part-1 boundary): `P(lambda, 0) = 0`, the report has no
/// `probability` block, and a structure passed at 0 h is inert, not validated and not computed (the part-1 "0 = off"
/// rule, the survey's recommended D13). The default request has no structure at all.
#[test]
fn a_zero_mission_time_gives_zero_and_turns_the_structure_off() {
    assert_eq!(FmeaOptions::default().mission_hours, 0.0, "the default is off");
    assert!(FmeaOptions::default().structure.is_none(), "the default is the flat series model");
    assert_eq!(probability::p_fail(1000.0, 0.0), 0.0, "P(lambda, 0) = 0");
    let c = load_fixture("structure_parallel2");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 0.0), &defs);
    assert!(report.probability.is_none(), "mission hours 0 must give no probability");
    let j = fmea::report_json(&report);
    assert!(j.get("probability").is_none(), "no probability key at 0 h: {j}");
    // off means off: even a directly built invalid structure is ignored at 0 h
    let invalid = probability::Structure { groups: vec![probability::Group { parts: vec!["R1".into(), "R1".into()], k: 2 }] };
    let off = run_with(&c, FmeaOptions { mission_hours: 0.0, structure: Some(invalid), ..Default::default() }, &defs);
    assert!(off.probability.is_none(), "0 h is off and refuses nothing, like part 1");
    assert_eq!(off.rows.len(), 2, "the stage-1 rows still run");
}

// --------------------------------------------------------------------------------------------------- the refusals

/// The parser refuses a malformed or impossible declaration: a part twice, k > n, k = 0, an empty group, and a shape
/// that is not `{groups: [{parts, k?}]}`. Every one is `E_PARAM` with a message and a fix.
fn refusal(v: &Value) -> Diag {
    match probability::Structure::from_json(v) {
        Ok(_) => panic!("the structure must be refused: {v}"),
        Err(d) => {
            assert_eq!(d.code, codes::E_PARAM, "a bad structure is a parameter error: {d:#?}");
            assert!(!d.message.trim().is_empty(), "the refusal needs a message: {d:#?}");
            assert!(!d.fix.trim().is_empty(), "the refusal needs a fix: {d:#?}");
            d
        }
    }
}

/// `Structure::from_json` is the one parser (the report and the CLI/MCP use it): a part named twice, k > n, k = 0, an
/// empty group, a missing/odd groups or parts list and a fractional k are each refused with `E_PARAM` and a fix. A
/// valid declaration, including a parallel group with an omitted k, parses.
#[test]
fn a_broken_structure_is_refused_by_the_parser_with_a_coded_error_and_a_fix() {
    // a part twice in one group
    let d = refusal(&json!({"groups": [{"parts": ["R1", "R1"]}]}));
    assert!(d.message.contains("R1") && (d.message.to_lowercase().contains("twice") || d.message.contains("more than once")), "the message names the repeated part: {}", d.message);

    // a part in two groups
    let d = refusal(&json!({"groups": [{"parts": ["R1"]}, {"parts": ["R1", "R2"]}]}));
    assert!(d.message.contains("R1") && (d.message.to_lowercase().contains("twice") || d.message.contains("more than once")), "the message names the repeated part: {}", d.message);

    // k larger than n
    let d = refusal(&json!({"groups": [{"parts": ["R1", "R2"], "k": 3}]}));
    assert!(d.message.to_lowercase().contains("k") && d.message.contains('3') && d.message.contains('2'), "the message names k and n: {}", d.message);

    // nothing must ever fail: k = 0
    let d = refusal(&json!({"groups": [{"parts": ["R1", "R2"], "k": 0}]}));
    assert!(d.message.to_lowercase().contains("k") && d.message.contains('0'), "the message names k = 0: {}", d.message);

    // an empty group
    let d = refusal(&json!({"groups": [{"parts": []}]}));
    assert!(d.message.to_lowercase().contains("empty") || d.message.to_lowercase().contains("no parts"), "the message says the group is empty: {}", d.message);

    // malformed shapes: groups missing/not a list, a group without parts, parts not a list of ids, k not whole
    for bad in [json!({}), json!({"groups": "R1"}), json!({"groups": [{"k": 1}]}), json!({"groups": [{"parts": [1, 2]}]}), json!({"groups": [{"parts": ["R1"], "k": 1.5}]})] {
        let d = refusal(&bad);
        assert!(d.message.to_lowercase().contains("structure") || d.message.to_lowercase().contains("groups") || d.message.to_lowercase().contains("parts") || d.message.to_lowercase().contains("k"), "the message names the bad key: {}", d.message);
    }

    // a valid declaration parses: the omitted k means parallel and is written out as n
    let ok = parse(&json!({"groups": [{"parts": ["R1", "R2"]}, {"parts": ["R3", "R4", "R5"], "k": 2}]}));
    assert_eq!(ok.groups.len(), 2);
    assert_eq!((ok.groups[0].parts.len(), ok.groups[0].k), (2, 2), "k omitted = parallel = every part must fail");
    assert_eq!((ok.groups[1].parts.len(), ok.groups[1].k), (3, 2), "k = 2 of 3");
}

/// The circuit-dependent refusals are in `fmea::run`, where the resolved parts are known: a name that is not a part of
/// the circuit, a drawing aid (the ground symbol), a part with no failure data and a part with failure modes but no
/// rate are each `E_PARAM` with the part named and a fix, and no report is computed.
fn refusal_run(c: &Circuit, options: FmeaOptions, defs: &[MeasureDef]) -> String {
    match fmea::run(c, &options, defs) {
        Ok(_) => panic!("the structure must be refused; no report may be computed"),
        Err(e) => {
            assert_eq!(e[0].code, codes::E_PARAM, "a bad structure is a parameter error: {e:#?}");
            assert!(!e[0].message.trim().is_empty(), "the refusal needs a message: {e:#?}");
            assert!(!e[0].fix.trim().is_empty(), "the refusal needs a fix: {e:#?}");
            e[0].message.clone()
        }
    }
}

/// A group may name only a part of the circuit that has a probability: the checks live in `run`, not in the parser.
#[test]
fn a_structure_may_not_name_a_part_outside_the_probability() {
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let c = load_fixture("mission_series"); // R1, R2 with data; V1 a source; GND a ground symbol

    let m = refusal_run(&c, with(100_000.0, &json!({"groups": [{"parts": ["R1", "R9"]}]})), &defs);
    assert!(m.contains("R9") && m.to_lowercase().contains("part"), "the message names the unknown part: {m}");

    let m = refusal_run(&c, with(100_000.0, &json!({"groups": [{"parts": ["R1", "GND"]}]})), &defs);
    assert!(m.contains("GND") && (m.to_lowercase().contains("drawing") || m.to_lowercase().contains("ground")), "the message says GND is a drawing aid: {m}");

    let m = refusal_run(&c, with(100_000.0, &json!({"groups": [{"parts": ["V1", "R1"]}]})), &defs);
    assert!(m.contains("V1") && (m.to_lowercase().contains("failure data") || m.to_lowercase().contains("no data")), "the message names V1 and the missing data: {m}");

    let no_rate = load_fixture("mission_no_rate");
    let m = refusal_run(&no_rate, with(100_000.0, &json!({"groups": [{"parts": ["R1", "R2"]}]})), &defs);
    assert!(m.contains("R2") && m.to_lowercase().contains("fit note"), "the message names R2 and the missing rate: {m}");

    // a valid declaration still runs: the refusals are not a blanket refusal of the block
    let ok = run_with(&c, with(100_000.0, &json!({"groups": [{"parts": ["R1", "R2"]}]})), &defs);
    assert!(ok.probability.as_ref().is_some_and(|p| p.structure.is_some()), "a valid structure still computes");
}

/// `run` re-validates a directly built `Structure`, so no caller can bypass the parser: a duplicate part is refused
/// with `E_PARAM` even when the struct is passed in `FmeaOptions.structure` without `from_json`.
#[test]
fn a_directly_built_invalid_structure_is_refused_by_the_run() {
    let c = load_fixture("mission_series");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let invalid = probability::Structure { groups: vec![probability::Group { parts: vec!["R1".into(), "R1".into()], k: 2 }] };
    let m = refusal_run(&c, FmeaOptions { mission_hours: 100_000.0, structure: Some(invalid), ..Default::default() }, &defs);
    assert!(m.contains("R1") && (m.to_lowercase().contains("twice") || m.contains("more than once")), "the message names the repeated part: {m}");
}

/// A part with `fit: 0` is a declaration that it never fails, so a parallel group containing it can never fail
/// (`P_group = p_other * 0 = 0`) and the system is 0; this is the documented allowed case, not a refusal. R1 keeps its
/// own 9.5162581964 % and `pFailSeries` is the series figure (0.18126924692201818), so the zero is visibly the
/// structure's, not a missing value.
#[test]
fn a_zero_fit_part_in_a_parallel_group_gives_group_p_zero() {
    let c = load_fixture("mission_zero_fit"); // R1 fit 1000, R2 fit 0, one open each
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, with(100_000.0, &json!({"groups": [{"parts": ["R1", "R2"]}]})), &defs);
    let b = block(&report);
    assert_close("R1 pFail", number(part_entry(&b, "R1"), "pFail"), P_1000_1E5, CLOSED);
    assert_eq!(number(part_entry(&b, "R2"), "pFail"), 0.0, "fit 0 is a declared-safe part");
    assert_eq!(number(&b, "pFail"), 0.0, "the parallel group cannot fail while R2 cannot fail");
    assert_close("pFailSeries is the series figure", number(&b, "pFailSeries"), P_1000_1E5, CLOSED);
    assert_close("the group's pFail", number(group(structure_json(&b), 0), "pFail"), 0.0, 1e-15);
}

// ------------------------------------------------------------------------------------------------ the surfaces

/// Puts the process-wide thread setting back even when an assertion below panics, so a failed test cannot leave the
/// other tests in this binary running with a different thread count (the E2/E3 pattern).
struct ThreadsReset(Option<usize>);

impl Drop for ThreadsReset {
    fn drop(&mut self) {
        threads::set(self.0);
    }
}

/// The same structure and seed give byte-identical tool JSON on one thread and six: the structure math and the
/// `structure`/`pFailSeries` keys are deterministic, and there is no wall-time or thread-count field of their own.
#[test]
fn the_structure_is_deterministic_on_one_or_six_threads() {
    let c = load_fixture("structure_3of5");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(7.9), Some(8.1))];
    let _reset = ThreadsReset(threads::setting());
    threads::set(Some(1));
    let one = run_with(&c, at(&c, 100_000.0), &defs);
    threads::set(Some(6));
    let six = run_with(&c, at(&c, 100_000.0), &defs);
    let j1 = fmea::report_json(&one);
    let j6 = fmea::report_json(&six);
    assert_eq!(serde_json::to_string(&j1).unwrap_or_else(|e| panic!("one-thread JSON: {e}")), serde_json::to_string(&j6).unwrap_or_else(|e| panic!("six-thread JSON: {e}")), "the report JSON (structure included) must not depend on the thread count");
    assert_eq!(block(&one), block(&six));
}

/// The report/CSV contract: the structure moves only the top-level `pFail` (and adds `structure`/`pFailSeries`). The
/// `failure` report section reads `pFail` and `pFailSeries` from this JSON; the CSV is unchanged, so a counted row's
/// `pFail` cell is the row's own `1 - exp(-rateFit * share * T * 1e-9)` (9.5162581964 % here), never the group's or
/// the system's figure, and the header keeps `pFail` as its last column.
#[test]
fn the_report_and_csv_surfaces_keep_the_system_and_row_figures() {
    let c = load_fixture("structure_parallel2");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let report = run_with(&c, at(&c, 100_000.0), &defs);
    let b = block(&report);
    assert_close("the top-level pFail is the structure's system figure", number(&b, "pFail"), PARALLEL_2, CLOSED);
    assert_close("system.pFail, the report section's system tile", number(system(&b), "pFail"), PARALLEL_2, CLOSED);
    assert_close("pFailSeries, the report section's comparison", number(&b, "pFailSeries"), P_2000_1E5, CLOSED);
    assert_close("system.lambdaFit, the report section's rate tile", number(system(&b), "lambdaFit"), 2000.0, CLOSED);

    let csv = fmea::csv_report(&report);
    let header = csv.lines().next().unwrap_or_default();
    assert!(header.ends_with(",pFail"), "the CSV's last column is pFail: {header}");
    assert!(header.contains(",cascade,birnbaum,importanceRank,pFail"), "pFail comes after cascade and the importance columns: {header}");
    for part in ["R1", "R2"] {
        let line = csv.lines().skip(1).find(|l| l.starts_with(&format!("{part},res,open,"))).unwrap_or_else(|| panic!("no {part} open CSV line: {csv}"));
        let cell = line.rsplit(',').next().unwrap_or_default();
        let got: f64 = cell.parse().unwrap_or_else(|e| panic!("{part} pFail cell {cell:?}: {e}"));
        assert_close(&format!("{part}'s CSV cell is its own row probability, not the structure"), got, P_1000_1E5, CLOSED);
    }
    // the part array is unchanged too: the structure never overwrites a part's own probability
    assert_close("R1's part entry", number(part_entry(&b, "R1"), "pFail"), P_1000_1E5, CLOSED);
}
