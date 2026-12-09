//! Temperature acceleration over the mission time (failure analysis stage 3, E4b): the tests-first contract for the
//! Arrhenius factor per part kind, the mission temperature and its precedence, and the accelerated probability.
//!
//! The feature does not exist on the base tree: [`bs_engine::fmea::FmeaOptions`] has no `temperature` field,
//! [`bs_engine::probability::PartProbability`] has no `temperature`/`acceleration_factor`/`lambda_fit_ref`, and
//! `probability` has no `BOLTZMANN_EV_PER_K`, `FIT_REFERENCE_C`, `fit_reference_c` or `acceleration`, so this file does
//! not compile there (the red evidence is the missing fields and functions). The tests were written first and are not
//! edited to fit the build.
//!
//! # The model
//!
//! * The failure-mode table's rates are given at a reference temperature `T_ref` (the table's `arrhenius.referenceC`,
//!   40 degC). A part's rate at a mission temperature `T` is `lambda(T) = lambda_ref * AF` with the Arrhenius factor
//!   `AF = exp((Ea / k) * (1 / T_ref - 1 / T))`, `Ea` in eV per part kind, `k = 8.617333262e-5` eV/K, and both
//!   temperatures in kelvin (`degC + 273.15`).
//! * `Ea` is the kind's table value (a `kind:variant` entry may override a kind): 0.3 eV for the passives and the
//!   connector/switch/relay kinds, 0.7 eV for the semiconductors and ICs. Every value is an own estimate and carries
//!   its source in the table. `Ea = 0` is a temperature-independent kind and gives 1 everywhere. `AF` is exactly 1 at
//!   `T_ref`, below 1 under it and above 1 over it.
//! * `lambda_ref = fit * sum(share of the counted rows)` is E4's counted rate at the reference; the probability is
//!   `P = 1 - exp(-lambda(T) * mission_hours * 1e-9)` as in part 1, with the accelerated rate.
//! * The mission temperature resolves per part, in this order: the block/argument `temperature` (an explicit what-if
//!   that wins for every part), else the part's own model temperature (`p.temp`, which `sim.temp` wrote for every part
//!   whose model reads it), else the circuit temperature (`sim.temp`), else `T_ref`. A plain resistor has no `p.temp`,
//!   so it follows `sim.temp`; a diode without an own `temp` gets `p.temp` from `sim.temp`; a part that sets its own
//!   `temp` keeps it. It scales the estimate's rates only: the fault runs keep the circuit's temperature.
//!
//! # The API contract this file fixes
//!
//! ```text
//! bs_engine::probability::BOLTZMANN_EV_PER_K: f64 = 8.617333262e-5
//! bs_engine::probability::FIT_REFERENCE_C: f64 = 40.0
//! bs_engine::probability::fit_reference_c() -> f64
//! bs_engine::probability::acceleration(activation_ev: f64, temperature_c: f64, reference_c: f64) -> f64
//! bs_engine::failure_modes::Table
//!     pub fn reference_c(&self) -> f64
//!     pub fn ea_for(&self, kind: &str, variant: Option<&str>) -> Option<f64>
//! bs_engine::fmea::FmeaOptions
//!     pub temperature: Option<f64>            // default None = resolve per part
//! bs_engine::probability::PartProbability
//!     pub temperature: f64                    // the resolved mission temperature, degC
//!     pub acceleration_factor: f64            // AF at that temperature, exactly 1 at the reference
//!     pub lambda_fit_ref: f64                 // the counted rate at the reference, FIT
//! bs_engine::probability::ProbabilityReport
//!     pub temperature: Option<f64>            // the declared mission temperature, None when not declared
//!     pub reference_c: f64                    // the table's fit reference (40)
//! ```
//!
//! The `probability` block of the tool JSON gains these keys (every existing part-1 key keeps its meaning):
//!
//! ```json
//! "probability": {
//!   "missionHours": 100000,
//!   "temperature": 55,
//!   "referenceC": 40,
//!   "part": [
//!     {"part": "R1", "kind": "res", "temperature": 55, "accelerationFactor": 1.6622577361115798,
//!      "lambdaFitRef": 1000, "lambdaFit": 1662.2577361115798, "pFail": 0.15314498491078543}
//!   ],
//!   "lambdaFit": 1662.2577361115798,
//!   "pFail": 0.15314498491078543
//! }
//! ```
//!
//! * `temperature` (top level) is present only when the block/argument declared one; it is not the resolved per-part
//!   temperature of a `sim.temp` circuit.
//! * `referenceC` is the table's fit reference, 40.
//! * every `part` entry carries its resolved `temperature`, its `accelerationFactor` and the reference rate
//!   `lambdaFitRef`; `lambdaFit == lambdaFitRef * accelerationFactor` and `pFail` uses `lambdaFit`. All three are
//!   present even when no temperature is modelled (`temperature` 40, factor 1, the two rates equal).
//! * a non-finite or out-of-range block temperature is refused before the run with `E_PARAM`, the accepted range and a
//!   fix. A bad activation energy is refused when the table is parsed (an `arrhenius.ea` value outside 0..2 eV, a
//!   reference outside the engine's temperature range, a missing source, or a kind with a `fit` and no `Ea`).
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, all new in E4b)
//!
//! | file | circuit | hand values |
//! |---|---|---|
//! | `temperature_mixed` | 10 V - R1 1 k - OUT1 - D1 - MID - D2 - ground, `sim.temp` 85, D1 sets `temp` 60, one open mode each, `V(OUT1)` limited 1.15..1.4 V | R1 at 85 (Ea 0.3, AF 4.042364740273003), D1 at 60 (Ea 0.7, AF 4.745830293053648), D2 at 85 (Ea 0.7, AF 26.030518959803985); 1000 FIT each, so `lambdaFit` 4042.36, 4745.83, 26030.52 FIT and the system 34818.71399313063 FIT = 96.92501880228663 % |
//! | `temperature_plain` | the same chain with no `sim.temp` and no part temperature, `V(OUT1)` limited 1.3..1.55 V | every part at the 40 C reference: AF 1, `lambdaFit` 1000 FIT each, system 3000 FIT = 25.9181779318 % |
//!
//! The two fixtures share a topology, so a block temperature run on either gives the same part entries: 25/55/85/105/-40 C
//! lock the two class factors of the table to 1e-12.

use crate::common::close_rel;
use bs_engine::diag::codes;
use bs_engine::failure_modes::{self, Table};
use bs_engine::fmea::{self, FmeaOptions, FmeaReport, FmeaRow};
use bs_engine::measure::MeasureDef;
use bs_engine::probability;
use bs_engine::Circuit;
use serde_json::Value;

// Hand values of the closed forms, computed with f64 (see REPORT.md section 2; the same numbers the tables in the
// docs quote).
const K_BOLTZMANN: f64 = 8.617333262e-5;
const T_REF: f64 = 40.0;
const CTOK: f64 = 273.15;

/// `AF` at 25/55/85/105/-40 C for the passives class (`Ea = 0.3 eV`); the factor is exactly 1 at 40 C.
const AF_03: [(f64, f64); 5] = [
    (25.0, 0.5716034733178055),
    (55.0, 1.6622577361115798),
    (85.0, 4.042364740273003),
    (105.0, 6.759384676637553),
    (-40.0, 0.022046238415462688),
];
/// `AF` at the same temperatures for the semiconductors and ICs class (`Ea = 0.7 eV`).
const AF_07: [(f64, f64); 5] = [
    (25.0, 0.2711573231240805),
    (55.0, 3.273126924459146),
    (85.0, 26.030518959803985),
    (105.0, 86.38732906719882),
    (-40.0, 0.0001362847199214491),
];
/// D1's own model temperature in `temperature_mixed`, 60 C, with its kind's 0.7 eV.
const AF_07_60: f64 = 4.745830293053648;

/// `p(1000 FIT over 100000 h) = 1 - exp(-0.1)`, E4's one-part figure.
const P_1000_1E5: f64 = 0.09516258196404048;
/// `p(3000 FIT over 100000 h) = 1 - exp(-0.3)`, the three 1000 FIT parts in series.
const P_3000_1E5: f64 = 0.2591817793182821;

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

fn part_entry<'a>(block: &'a Value, part: &str) -> &'a Value {
    block
        .get("part")
        .and_then(Value::as_array)
        .and_then(|parts| parts.iter().find(|p| p.get("part").and_then(Value::as_str) == Some(part)))
        .unwrap_or_else(|| panic!("no `{part}` entry in {block}"))
}

/// The mixed fixture's measurement: `V(OUT1)` is the sum of the two diode drops (about 1.276 V at the circuit
/// temperature), and every open takes it to 0 V or 10 V.
fn mixed_defs() -> Vec<MeasureDef> {
    vec![def("V out1", "V(OUT1)", Some(1.15), Some(1.4))]
}

/// The plain fixture's measurement: the same chain at the engine's default 27 C (about 1.421 V).
fn plain_defs() -> Vec<MeasureDef> {
    vec![def("V out1", "V(OUT1)", Some(1.3), Some(1.55))]
}

// ------------------------------------------------------------------------------------------- the factor itself

/// The constant is the table's Boltzmann constant (CODATA 2018 rounded to ten digits), the reference is the table's
/// 40 C, and the factor is exactly 1 at the reference and exactly 1 for a temperature-independent kind (`Ea = 0`). At
/// the five temperatures in the hand table the factor matches `exp((Ea/k)(1/T_ref - 1/T))` to 1e-12: one part per
/// 1e11, far inside it.
#[test]
fn the_factor_is_the_closed_form_and_exactly_one_at_the_reference() {
    assert_eq!(probability::BOLTZMANN_EV_PER_K, K_BOLTZMANN, "the Boltzmann constant is the table's 8.617333262e-5 eV/K");
    assert_eq!(probability::FIT_REFERENCE_C, T_REF, "the fit reference is the table's 40 C");
    assert_eq!(probability::fit_reference_c(), T_REF, "fit_reference_c reads the built-in table's reference");
    assert_eq!(Table::builtin().reference_c(), T_REF, "the table says its rates are given at 40 C");
    // the closed form in the module doc, with the survey's f64 constants
    let hand = |ea: f64, t: f64| (ea / K_BOLTZMANN * (1.0 / (T_REF + CTOK) - 1.0 / (t + CTOK))).exp();
    assert_eq!(probability::acceleration(0.3, 40.0, T_REF), 1.0, "1/T_ref - 1/T_ref = 0 and exp(0) = 1");
    assert_eq!(probability::acceleration(0.7, 40.0, T_REF), 1.0);
    assert_eq!(probability::acceleration(0.0, 200.0, T_REF), 1.0, "Ea = 0 is temperature-independent");
    for (t, a03) in AF_03 {
        assert_close(&format!("Ea 0.3 at {t} C"), probability::acceleration(0.3, t, T_REF), a03, CLOSED);
        assert_close(&format!("Ea 0.3 at {t} C, the formula with the platform exp"), probability::acceleration(0.3, t, T_REF), hand(0.3, t), CLOSED);
    }
    for (t, a07) in AF_07 {
        assert_close(&format!("Ea 0.7 at {t} C"), probability::acceleration(0.7, t, T_REF), a07, CLOSED);
        assert_close(&format!("Ea 0.7 at {t} C, the formula with the platform exp"), probability::acceleration(0.7, t, T_REF), hand(0.7, t), CLOSED);
    }
    // monotone over temperature for a positive Ea, and below/above 1 under/over the reference
    assert!(probability::acceleration(0.3, 105.0, T_REF) > probability::acceleration(0.3, 85.0, T_REF));
    assert!(probability::acceleration(0.3, 85.0, T_REF) > probability::acceleration(0.3, 55.0, T_REF));
    assert!(probability::acceleration(0.3, 55.0, T_REF) > 1.0);
    assert!(probability::acceleration(0.3, 25.0, T_REF) < 1.0);
}

/// The data file carries the table's `arrhenius` block: the 40 C reference, one activation energy per kind (0.3 eV for
/// the passives and connectors, 0.7 eV for the semiconductors and ICs), and an own-estimate source beside every value.
/// A variant inherits its kind's value (`cap:tantalum` -> cap -> 0.3, `diode:zener` -> diode -> 0.7), and the parsed
/// table exposes the same values through `ea_for`.
#[test]
fn the_twenty_kinds_carry_their_class_activation_energy_and_a_source() {
    const DATA: &str = include_str!("../../data/failure-modes.json");
    let data: Value = serde_json::from_str(DATA).unwrap_or_else(|e| panic!("failure-modes.json is not JSON: {e}"));
    let arr = &data["arrhenius"];
    assert_eq!(arr["referenceC"].as_f64(), Some(T_REF), "the table states its 40 C fit reference");
    let ea = arr["ea"].as_object().unwrap_or_else(|| panic!("no arrhenius.ea object: {arr}"));
    let source = arr["source"].as_object().unwrap_or_else(|| panic!("no arrhenius.source object: {arr}"));
    let expected: [(&str, f64); 20] = [
        ("res", 0.3),
        ("pot", 0.3),
        ("cap", 0.3),
        ("ind", 0.3),
        ("fuse", 0.3),
        ("conn", 0.3),
        ("switch", 0.3),
        ("relay", 0.3),
        ("diode", 0.7),
        ("led", 0.7),
        ("npn", 0.7),
        ("pnp", 0.7),
        ("nmos", 0.7),
        ("pmos", 0.7),
        ("opamp", 0.7),
        ("comparator", 0.7),
        ("reg", 0.7),
        ("ldo", 0.7),
        ("timer555", 0.7),
        ("gate", 0.7),
    ];
    assert_eq!(ea.len(), expected.len(), "one Ea per kind, no kind skipped: {ea:?}");
    for (kind, want) in expected {
        assert_eq!(ea.get(kind).and_then(Value::as_f64), Some(want), "{kind} carries its class Ea");
        assert!(source.get(kind).and_then(Value::as_str).map(str::trim).is_some_and(|s| !s.is_empty()), "{kind} carries a source: {source:?}");
        let text = source.get(kind).and_then(Value::as_str).unwrap_or_default().to_ascii_lowercase();
        assert!(text.contains("own estimate"), "{kind}: every value is an own estimate: {text}");
        assert!(text.contains("published activation energy not yet checked"), "{kind}: the not-yet-checked note is beside the value: {text}");
        for handbook in ["mil-", "mil-hdbk", "dsiac", "nswc", "navsea", "crane", "handbook"] {
            assert!(!text.contains(handbook), "{kind}: an own estimate must not name {handbook:?}: {text}");
        }
        assert_eq!(Table::builtin().ea_for(kind, None), Some(want), "the parsed table resolves {kind}'s Ea");
    }
    // a variant without its own entry inherits the kind's
    assert_eq!(Table::builtin().ea_for("cap", Some("tantalum")), Some(0.3), "a tantalum capacitor is a passive");
    assert_eq!(Table::builtin().ea_for("cap", Some("polarized")), Some(0.3));
    assert_eq!(Table::builtin().ea_for("diode", Some("zener")), Some(0.7), "a zener is a semiconductor");
    assert_eq!(Table::builtin().ea_for("no_such_kind", None), None, "a kind the table does not list has no Ea");
}

/// The `arrhenius` block is validated when the table is parsed: an activation energy outside 0..2 eV, a reference
/// outside the engine's temperature range, a missing source and a kind with a `fit` and no `Ea` are each refused with a
/// message that names the problem (the table's typed error, the same policy the mode rows use).
#[test]
fn a_bad_activation_energy_in_the_table_is_refused() {
    const DATA: &str = include_str!("../../data/failure-modes.json");
    let base: Value = serde_json::from_str(DATA).expect("the built-in table is JSON");
    let patch = |path: &[&str], value: Option<Value>, remove: bool| {
        let mut v = base.clone();
        let mut at = &mut v;
        for key in &path[..path.len() - 1] {
            at = at.get_mut(*key).unwrap_or_else(|| panic!("no {key} in the table"));
        }
        let last = path[path.len() - 1];
        if remove {
            at.as_object_mut().unwrap_or_else(|| panic!("{path:?} is not an object")).remove(last);
        } else {
            at[last] = value.expect("a value to set");
        }
        serde_json::to_string(&v).expect("the patched table serializes")
    };
    let err = |text: &str, what: &str| {
        let e = failure_modes::parse_table(text).expect_err(what);
        e.to_string()
    };
    let m = err(&patch(&["arrhenius", "ea", "res"], Some(Value::from(3.0)), false), "Ea 3 eV is over the 2 eV limit");
    assert!(m.contains("activation energy") && m.contains("res"), "the refusal names the activation energy and the kind: {m}");
    let m = err(&patch(&["arrhenius", "ea", "res"], Some(Value::from(-0.1)), false), "a negative Ea is not an activation energy");
    assert!(m.contains("activation energy") && m.contains("res"), "{m}");
    let m = err(&patch(&["arrhenius", "referenceC"], Some(Value::from(1200.0)), false), "a reference over 1000 C is not a temperature");
    assert!(m.contains("referenceC") && m.contains("temperature"), "the refusal names the reference: {m}");
    let m = err(&patch(&["arrhenius", "source", "res"], None, true), "every value needs a source");
    assert!(m.contains("source") && m.contains("res"), "the refusal names the missing source: {m}");
    let m = err(&patch(&["arrhenius", "ea", "diode"], None, true), "a kind with a fit needs an Ea");
    assert!(m.contains("diode") && m.contains("arrhenius.ea"), "the refusal names the kind without an Ea: {m}");
}

// ------------------------------------------------------------------------------------------- the run

/// A declared mission temperature scales every part's rate by its kind's factor: with block 55 C the mixed fixture's
/// resistor runs at 55 C (Ea 0.3, AF 1.6622577361115798) and both diodes at 55 C too (Ea 0.7, AF 3.273126924459146),
/// even though `sim.temp` is 85 and D1 sets its own 60: the block wins. 1000 FIT each gives `lambdaFit` 1662.26,
/// 3273.13 and 3273.13 FIT, the system 8208.511585029872 FIT and `pFail` = 55.9943063147 % at 100000 h. The JSON
/// carries the declared temperature, the 40 reference and each part's temperature, factor and reference rate.
#[test]
fn the_block_temperature_scales_the_rate_by_the_kinds_factor() {
    let c = load_fixture("temperature_mixed");
    let defs = mixed_defs();
    let report = run_with(&c, FmeaOptions { temperature: Some(55.0), ..at(100_000.0) }, &defs);
    for (part, mode) in [("R1", "open"), ("D1", "open"), ("D2", "open")] {
        assert_eq!(row(&report, part, mode).severity, Some(2), "{part} {mode} leaves V(OUT1) outside 1.15..1.4 V");
    }

    let b = block(&report);
    assert_eq!(number(&b, "temperature"), 55.0, "the declared mission temperature is echoed");
    assert_eq!(number(&b, "referenceC"), T_REF, "the table's fit reference");
    for (part, af, lambda) in [
        ("R1", AF_03[1].1, 1000.0 * AF_03[1].1),
        ("D1", AF_07[1].1, 1000.0 * AF_07[1].1),
        ("D2", AF_07[1].1, 1000.0 * AF_07[1].1),
    ] {
        let e = part_entry(&b, part);
        assert_eq!(number(e, "temperature"), 55.0, "{part} runs at the block temperature (the block wins over p.temp and sim.temp)");
        assert_close(&format!("{part} accelerationFactor"), number(e, "accelerationFactor"), af, CLOSED);
        assert_close(&format!("{part} lambdaFitRef"), number(e, "lambdaFitRef"), 1000.0, CLOSED);
        assert_close(&format!("{part} lambdaFit"), number(e, "lambdaFit"), lambda, CLOSED);
        assert_close(&format!("{part} pFail"), number(e, "pFail"), probability::p_fail(lambda, 100_000.0), CLOSED);
    }
    let system = 1000.0 * (AF_03[1].1 + 2.0 * AF_07[1].1);
    assert_close("lambdaFit", number(&b, "lambdaFit"), system, CLOSED);
    assert_close("pFail", number(&b, "pFail"), probability::p_fail(system, 100_000.0), CLOSED);
    // the probability is not the reference one: the temperature moved it
    assert!(number(&b, "pFail") > P_3000_1E5, "the accelerated figure is over the 40 C one");
}

/// The factor is exactly 1 at the 40 C reference, so E4's numbers are bit-identical: with a declared 40 C every part
/// keeps its 1000 FIT reference rate, its AF is 1.0 exactly, `lambdaFit` is its reference rate and the system is
/// E4's 3000 FIT figure. A circuit with no temperature at all resolves to the same 40 C part entries, so the two
/// JSON part arrays are equal; the only new top-level key is the declared `temperature`.
#[test]
fn the_factor_is_one_at_the_reference_and_e4_is_unchanged() {
    let mixed = load_fixture("temperature_mixed");
    let forty = run_with(&mixed, FmeaOptions { temperature: Some(40.0), ..at(100_000.0) }, &mixed_defs());
    let plain = load_fixture("temperature_plain");
    let none = run_with(&plain, at(100_000.0), &plain_defs());

    let b40 = block(&forty);
    assert_eq!(number(&b40, "temperature"), 40.0);
    assert_eq!(number(&b40, "referenceC"), 40.0);
    for part in ["R1", "D1", "D2"] {
        let e = part_entry(&b40, part);
        assert_eq!(number(e, "temperature"), 40.0);
        assert_eq!(number(e, "accelerationFactor"), 1.0, "{part}: exp(0) is exactly 1");
        assert_eq!(number(e, "lambdaFitRef"), 1000.0);
        assert_eq!(number(e, "lambdaFit"), 1000.0, "{part}: the factor 1 leaves the E4 rate exactly");
        assert_close(&format!("{part} pFail"), number(e, "pFail"), P_1000_1E5, CLOSED);
    }
    assert_eq!(number(&b40, "lambdaFit"), 3000.0);
    assert_close("pFail", number(&b40, "pFail"), P_3000_1E5, CLOSED);

    let b0 = block(&none);
    assert!(b0.get("temperature").is_none(), "no declared temperature means no top-level temperature key: {b0}");
    assert_eq!(number(&b0, "referenceC"), 40.0);
    assert_eq!(b0["part"], b40["part"], "a circuit with no temperature resolves to the same 40 C part entries");
    assert_eq!(number(&b0, "lambdaFit"), number(&b40, "lambdaFit"));
    assert_eq!(number(&b0, "pFail"), number(&b40, "pFail"));
}

/// The two class factors at 25, 55, 85, 105 and -40 C, through the full run: block temperature T makes the resistor
/// use 0.3 eV and both diodes 0.7 eV, and the per-part `accelerationFactor` matches the hand table to 1e-12, with
/// `lambdaFit = 1000 FIT x AF` and `pFail` from the accelerated rate.
#[test]
fn the_survey_factors_at_the_five_temperatures() {
    let c = load_fixture("temperature_mixed");
    let defs = mixed_defs();
    for ((t, a03), (_, a07)) in AF_03.iter().zip(AF_07.iter()) {
        let report = run_with(&c, FmeaOptions { temperature: Some(*t), ..at(100_000.0) }, &defs);
        let b = block(&report);
        assert_eq!(number(&b, "temperature"), *t);
        let r1 = part_entry(&b, "R1");
        let d1 = part_entry(&b, "D1");
        assert_close(&format!("R1 AF at {t} C"), number(r1, "accelerationFactor"), *a03, CLOSED);
        assert_close(&format!("D1 AF at {t} C"), number(d1, "accelerationFactor"), *a07, CLOSED);
        assert_close(&format!("R1 lambdaFit at {t} C"), number(r1, "lambdaFit"), 1000.0 * a03, CLOSED);
        assert_close(&format!("D1 lambdaFit at {t} C"), number(d1, "lambdaFit"), 1000.0 * a07, CLOSED);
        assert_close(&format!("R1 pFail at {t} C"), number(r1, "pFail"), probability::p_fail(1000.0 * a03, 100_000.0), CLOSED);
        assert_close(&format!("D1 pFail at {t} C"), number(d1, "pFail"), probability::p_fail(1000.0 * a07, 100_000.0), CLOSED);
    }
}

/// The precedence, in one place: the block temperature wins for every part; without it a part's own model temperature
/// wins (D1 at 60); a plain part with no `p.temp` follows the circuit temperature (`sim.temp` 85, R1); a part whose
/// model reads it gets `p.temp` from `sim.temp` (D2 at 85); and a circuit with neither resolves to the 40 C reference.
#[test]
fn the_part_temperature_precedence() {
    // (1) no block: p.temp 60 for D1, sim.temp 85 for R1 (no p.temp) and D2 (p.temp from sim.temp)
    let c = load_fixture("temperature_mixed");
    let r = run_with(&c, at(100_000.0), &mixed_defs());
    let b = block(&r);
    assert!(b.get("temperature").is_none(), "no declared temperature: {b}");
    let want = [("R1", 85.0, AF_03[2].1, AF_07[2].1), ("D1", 60.0, AF_03[2].1, AF_07_60), ("D2", 85.0, AF_03[2].1, AF_07[2].1)];
    for (part, t, a03, a07) in want {
        let e = part_entry(&b, part);
        assert_eq!(number(e, "temperature"), t, "{part} resolves to {t} C");
        let af = if part == "R1" { a03 } else { a07 };
        assert_close(&format!("{part} AF"), number(e, "accelerationFactor"), af, CLOSED);
        assert_close(&format!("{part} lambdaFit"), number(e, "lambdaFit"), 1000.0 * af, CLOSED);
    }

    // (2) the block wins over both a part's own temperature and sim.temp
    let r55 = run_with(&c, FmeaOptions { temperature: Some(55.0), ..at(100_000.0) }, &mixed_defs());
    let b55 = block(&r55);
    for part in ["R1", "D1", "D2"] {
        assert_eq!(number(part_entry(&b55, part), "temperature"), 55.0, "{part} at the block temperature");
    }

    // (3) no sim.temp and no part temperature: the 40 C reference
    let plain = load_fixture("temperature_plain");
    let p = run_with(&plain, at(100_000.0), &plain_defs());
    let bp = block(&p);
    for part in ["R1", "D1", "D2"] {
        assert_eq!(number(part_entry(&bp, part), "temperature"), 40.0, "{part} falls back to the table reference");
        assert_eq!(number(part_entry(&bp, part), "accelerationFactor"), 1.0);
    }

    // (4) a block temperature applies to a circuit with no temperature at all too
    let p55 = run_with(&plain, FmeaOptions { temperature: Some(55.0), ..at(100_000.0) }, &plain_defs());
    let bp55 = block(&p55);
    assert_close("R1 AF", number(part_entry(&bp55, "R1"), "accelerationFactor"), AF_03[1].1, CLOSED);
    assert_close("D1 AF", number(part_entry(&bp55, "D1"), "accelerationFactor"), AF_07[1].1, CLOSED);
}

/// A block temperature that is not a temperature (outside the engine's -273..1000 C range, or not finite) is refused
/// before any run with `E_PARAM`, the accepted range in the message and a fix; the range's ends are accepted.
#[test]
fn an_invalid_mission_temperature_is_refused_with_a_code_and_a_fix() {
    let c = load_fixture("temperature_mixed");
    let defs = mixed_defs();
    for bad in [1200.0, -400.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let e = fmea::run(&c, &FmeaOptions { temperature: Some(bad), ..at(100_000.0) }, &defs)
            .expect_err("a temperature outside the engine range must be refused");
        assert_eq!(e[0].code, codes::E_PARAM, "{bad}: {e:#?}");
        let message = e[0].message.to_lowercase();
        assert!(message.contains("temperature"), "{bad}: the refusal names the temperature: {e:#?}");
        assert!(message.contains("-273") && message.contains("1000"), "{bad}: the refusal gives the accepted range: {e:#?}");
        assert!(!e[0].fix.trim().is_empty(), "{bad}: the refusal carries a fix: {e:#?}");
    }
    // the bounds are temperatures: the run is accepted at both ends of the range
    assert!(fmea::run(&c, &FmeaOptions { temperature: Some(1000.0), ..at(100_000.0) }, &defs).is_ok(), "the top of the range is accepted");
    assert!(fmea::run(&c, &FmeaOptions { temperature: Some(-273.0), ..at(100_000.0) }, &defs).is_ok(), "the bottom of the range is accepted");
}

/// The block temperature scales the estimate's rates only: the fault runs keep the circuit's temperature, so the rows,
/// their severities and the measured values are identical at block 40 C and block 85 C; only the probability differs.
#[test]
fn the_block_temperature_does_not_move_the_fault_runs() {
    let c = load_fixture("temperature_plain");
    let defs = plain_defs();
    let cold = run_with(&c, FmeaOptions { temperature: Some(40.0), ..at(100_000.0) }, &defs);
    let hot = run_with(&c, FmeaOptions { temperature: Some(85.0), ..at(100_000.0) }, &defs);
    let rows = |r: &FmeaReport| serde_json::to_string(&fmea::report_json(r)["rows"]).expect("rows serialize");
    assert_eq!(rows(&cold), rows(&hot), "the fault runs are judged at the circuit temperature, never the estimate's");
    assert_ne!(number(&block(&cold), "pFail"), number(&block(&hot), "pFail"), "the estimate's temperature does move the probability");
}

/// The CSV's last column (the row's `pFail`) uses the accelerated rate: with block 85 C the resistor row's cell is
/// `1 - exp(-1000 * AF(0.3, 85) * T * 1e-9)` and a diode row's is `1 - exp(-1000 * AF(0.7, 85) * T * 1e-9)`. The
/// `rateFit` column stays the table's reference rate (1000 FIT), so the two numbers show the factor separately.
#[test]
fn the_csv_row_cell_uses_the_accelerated_rate() {
    let c = load_fixture("temperature_mixed");
    let report = run_with(&c, FmeaOptions { temperature: Some(85.0), ..at(100_000.0) }, &mixed_defs());
    let csv = fmea::csv_report(&report);
    let header = csv.lines().next().unwrap_or_default();
    assert!(header.ends_with(",pFail"), "the last CSV column is still pFail: {header}");
    let cell = |part: &str, mode: &str| {
        let line = csv
            .lines()
            .skip(1)
            .find(|line| {
                let mut fields = line.split(',');
                fields.next() == Some(part) && fields.next().is_some() && fields.next() == Some(mode)
            })
            .unwrap_or_else(|| panic!("no CSV row for {part} {mode} in:\n{csv}"));
        let last = line.rsplit(',').next().unwrap_or_default();
        last.parse::<f64>().unwrap_or_else(|e| panic!("pFail cell {last:?} of {line:?} is not a number: {e}"))
    };
    assert_close("R1 open pFail", cell("R1", "open"), probability::p_fail(1000.0 * AF_03[2].1, 100_000.0), CLOSED);
    assert_close("D1 open pFail", cell("D1", "open"), probability::p_fail(1000.0 * AF_07[2].1, 100_000.0), CLOSED);
    assert_close("D2 open pFail", cell("D2", "open"), probability::p_fail(1000.0 * AF_07[2].1, 100_000.0), CLOSED);
    // the reference rate is unchanged in its own column: R1's row starts with the part, kind and mode
    let r1 = csv.lines().skip(1).find(|l| l.starts_with("R1,res,open,")).unwrap_or_else(|| panic!("no R1 open line in:\n{csv}"));
    let rate: f64 = r1.split(',').nth(4).and_then(|v| v.parse().ok()).unwrap_or_else(|| panic!("no rateFit in {r1:?}"));
    assert_eq!(rate, 1000.0, "the rateFit column is the table rate at the reference, not the accelerated one");
}
