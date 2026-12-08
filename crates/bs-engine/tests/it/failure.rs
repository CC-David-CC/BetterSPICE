//! Failure analysis, stage 1 (item E2; plan 3.2 and 3.6 B, E, F): the tests-first contract for the failure-mode
//! table, the fault transforms and the single-fault runner. None of the modules exists at base commit
//! `6986b9900`, so this file is deliberately red at compile there (the exact error is in
//! `agents/W109-e2-tests/REPORT.md`).
//!
//! # API this file fixes
//!
//! The API below is the final one: W108's `failure_modes.rs` (table and transforms) and W112's `fmea.rs`
//! (runner), both as of 8 Dec.
//!
//! ```text
//! bs_engine::failure_modes                        (W108: the table and the transforms)
//!     pub const FAILURE_MODES: &str;              // crates/bs-engine/data/failure-modes.json, include_str!
//!     pub struct Table;
//!     impl Table {
//!         pub fn builtin() -> &'static Table;     // parsed and validated once
//!         pub fn rows_for(&self, kind: &str, variant: Option<&str>) -> Option<(&[ModeRow], Option<f64>)>;
//!             // the kind's (or the variant's) rows and their table rate; None = "no failure data". The
//!             // part `fm` note -> family -> kind order is `failure_modes::resolve(&Circuit)`, not needed here.
//!     }
//!     pub fn parse_table(text: &str) -> Result<Table, TableError>;
//!     pub struct ModeRow {
//!         pub mode: String,          // "open" "short" "pin_open" "pin_short" "drift" "stuck_hi" "stuck_lo"
//!                                    // "leak" "esr_up" (the survey's transform names)
//!         pub share: f64,            // the shares of one mode list sum to 1
//!         pub source: String,        // never empty
//!         pub param: Option<String>, // drift: the parameter, e.g. "r"
//!         pub factor: Option<f64>,   // drift: the multiplier, e.g. Some(1.5) for a resistor
//!         pub pin: Option<String>,   // stuck_hi / stuck_lo / leak
//!         pub pins: Option<Vec<String>>, // pin_open (one run per pin) / pin_short (exactly two)
//!         pub ohm: Option<f64>,      // leak
//!         pub split: Option<String>, // pin_open: "even" splits the row's share across its pins
//!     }
//!     pub enum Fault { Open{part}, Short{part}, PinOpen{part,pin}, PinShort{part,a,b},
//!                      Drift{part,key,factor}, StuckHi{part,pin}, StuckLo{part,pin},
//!                      Leak{part,pin,ohm}, EsrUp{part,factor} }   // constructors Fault::open(part), ...
//!     pub fn faults_for_row(p: &Part, row: &ModeRow) -> Result<Vec<Fault>, Diag>;
//!     pub fn apply(c: &Circuit, fault: &Fault) -> Result<Circuit, Diag>;   // reads `c`, returns the copy
//!         // open / short      the two-pin part bypass (`circuit.rs` "bypass": "open" | "short")
//!         // pin_open          100 Mohm from the moved pin to its old net
//!         // pin_short         10 mohm between the two pins
//!         // drift             the parameter (a row's `param`, else the tolerance key) times `factor`
//!         // stuck_hi/_lo      the output net joins the part's rail / ground through 10 ohm (the op-amp test
//!         //                   explains why the pin itself must come off that net)
//!         // leak / esr_up     10 kohm across the part / `esr` times the factor
//!         // an error is "this mode does not apply to this part"; the runner turns it into a row
//!         // diagnostic, not into a failed run
//!
//! bs_engine::fmea                                 (W112, the runner, BRIEF-E2 step 5)
//!     pub const MAX_RUNS: usize = 2000;
//!     pub struct FmeaOptions {
//!         pub base: tolerance::Base,      // default Base::Op
//!         pub seed: u64,                  // default 1
//!         pub band: f64,                  // severity 0/1 threshold, default 1.0
//!         pub max_faults: Option<usize>,  // default None (every planned fault)
//!         pub modes: Vec<String>,         // empty = every mode the table gives
//!         pub force: bool,                // default false: allow more than MAX_RUNS
//!     }
//!     impl Default for FmeaOptions;       // Op, seed 1, 1 %, no cap, no filter, force false
//!     pub fn run(c: &Circuit, opts: &FmeaOptions, defs: &[MeasureDef]) -> Result<FmeaReport, Vec<Diag>>;
//!         // nominal run first (a nominal failure is an Err); then the plan at most tolerance::MAX_JOBS at
//!         // once, results in plan order. Never writes into `c`.
//!     pub struct FmeaReport {
//!         pub rows: Vec<FmeaRow>,                 // one row per (part, mode, pin expansion)
//!         pub nominal: tolerance::RunResult,      // the normal run; .measures in `defs` order
//!         pub seed: u64,
//!         pub faults_planned: usize,
//!         pub faults_run: usize,
//!         pub failed_runs: usize,                 // severity-4 rows only (a run that could not be judged)
//!         pub unsupported: usize,                 // rows whose transform does not apply (no run), not a failed run
//!         pub parts_total: usize,
//!         pub parts_with_data: usize,
//!         pub no_failure_data: Vec<String>,
//!         pub summary: FmeaSummary,               // plus additive fields (defaults, no_rating, nominal_sec)
//!     }
//!     pub fn report_json(r: &FmeaReport) -> serde_json::Value;   // the tool JSON; seed echoed, no timing or
//!                                                                // thread count, so one and six threads give
//!                                                                // byte-identical JSON at the same seed
//!     pub struct FmeaRow {
//!         pub part: String,
//!         pub kind: String,
//!         pub mode: String,
//!         pub pins: Vec<String>,                  // one row per pin_open pin (["b"]), pin_short two (["c","e"]),
//!                                                 // empty for the other modes
//!         pub share: f64,
//!         pub rate_fit: f64,
//!         pub source: String,
//!         pub severity: Option<u8>,               // Some(0), Some(1), Some(2) or Some(4) (3 is stage 2, never
//!                                                 // produced); None = unsupported, with `diagnostic` saying why
//!         pub detected: Option<bool>,
//!         pub measurements: Vec<FmeaMeasure>,
//!         pub warnings: Vec<String>,
//!         pub diagnostic: Option<String>,         // why there is no severity: transform refusal (unsupported) or
//!                                                 // run error (severity 4)
//!     }
//!     pub struct FmeaMeasure {
//!         pub name: String,
//!         pub kind: String,
//!         pub nominal: Option<f64>,               // the normal run's value of the same measurement
//!         pub value: Option<f64>,                 // the faulted value
//!         pub unit: String,
//!         pub min: Option<f64>,
//!         pub max: Option<f64>,
//!         pub pass: Option<bool>,                 // Some(true) PASS, Some(false) FAIL, None not judged
//!         pub delta: Option<f64>,                 // value - nominal
//!         pub delta_pct: Option<f64>,             // 100 * delta / nominal
//!         pub detector: bool,
//!     }
//! ```
//!
//! Only `rows_for` and `fmea::run` are called directly by the tests below. `faults` is named here so that W108
//! (table + transforms) and the runner worker agree on one interface; the transforms are covered by W108's own
//! unit tests (their brief, step 3), the integration and severity behaviour by this file.
//!
//! # Severity the runner gives (plan 3.2, survey section 8.4)
//!
//! * 0 no effect: every limited measurement PASSes and every measurement moved at most `band` % of nominal.
//! * 1 degraded: all PASS, some measurement moved more than `band` % (or a new `W_OVER_*` warning; the
//!   fixtures carry no rating note, so that half of the rule is not exercised here).
//! * 2 fails spec: any measurement `pass == Some(false)`. A measurement with a limit and no value FAILs
//!   (`measure::verdict`, `measure.rs:179-185`), which is why an OUT net that becomes ground is a FAIL row.
//! * 4 no solution / unphysical: the faulted circuit cannot be loaded or solved. The row keeps `diagnostic` and its
//!   measurements have `value: None` (the plan's "could not be judged").
//! * unsupported: a transform the part cannot carry (a pin it has not, no value to drift, no ESR to raise).
//!   `severity` is `None`, the row keeps `diagnostic` and has no measurements, it is counted in
//!   `summary.unsupported`, and it is **not** a failed run (plan 3.2 keeps level 4 for a run that could not be
//!   judged; survey section 8.2 asks for the unsupported bucket).
//! * 3 destructive / cascade is stage 2 (E3); it must never appear.
//!
//! # Fixtures (`crates/bs-engine/tests/fixtures/failure/`, test fixtures, not `examples/`)
//!
//! Every fixture puts each pin on its own grid point with a net label and adds one `gnd` part (the layout
//! `tests/common/mod.rs::net` builds), so there is no geometry to get wrong. The expected values are the hand
//! calculations in each test; `agents/W109-e2-tests/REPORT.md` carries them with the engine probe numbers.
//!
//! | file | circuit |
//! |---|---|
//! | `divider.bsc` | 10 V, R1 1 k, R2 1 k, OUT at the junction (plan 3.6 B) |
//! | `bjt_switch.bsc` | 5 V, RC 1 k, RB 100 k, generic npn Q1, nodes C and B |
//! | `opamp_follower.bsc` | 1 V in, op-amp U1 unity follower, rails +-5 V, no load on OUT |
//! | `severity.bsc` | 10 V, R1 1 k, R2 1 k to OUT, R4 10 k across the source (levels 0/1/2/4) |

use crate::common::close_rel;
use bs_engine::failure_modes;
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

fn fmea_run(c: &Circuit, measurements: &[MeasureDef], modes: Option<&[&str]>) -> FmeaReport {
    fmea::run(c, &options(modes), measurements).unwrap_or_else(|d| panic!("{d:#?}"))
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

/// Puts the process-wide thread setting back even when an assertion below panics, so a failed test cannot leave the
/// other tests in this binary running with a different thread count.
struct ThreadsReset(Option<usize>);

impl Drop for ThreadsReset {
    fn drop(&mut self) {
        threads::set(self.0);
    }
}

// ---------------------------------------------------------------------------------------------------- the divider

/// Plan 3.6 B, the divider against the closed form. Hand values with ideal parts (verified against the
/// prebuilt engine, REPORT.md section 3):
///
/// | fault | V(OUT) | I(V1) |
/// |---|---|---|
/// | none (nominal) | 10 * R2 / (R1 + R2) = 5 V | -5 mA |
/// | R1 open | 0 V (R2 is the only path) | 0 |
/// | R1 short | OUT = IN = 10 V (R2 alone across the source) | -10 mA |
/// | R2 open | 10 V (no current through R1) | 0 |
/// | R2 short | OUT is the ground net: no V(OUT) signal, closed form 0 V | -10 mA |
///
/// A measurement with a 4.9..5.1 V limit and no value is a FAIL (`measure::verdict`), so the R2 short row
/// FAILs twice over; `I(V1)` is the second measurement that still pins the closed form on that row.
#[test]
fn divider_open_and_short_match_the_closed_form() {
    let c = load_fixture("divider");
    let defs = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1)), def("I(V1)", "I(V1)", None, None)];
    let report = fmea_run(&c, &defs, Some(&["open", "short"]));
    assert!(report.nominal.error.is_none(), "the nominal run must succeed: {:?}", report.nominal.error);
    assert_eq!(report.nominal.measures.len(), 2, "one result per measurement, in order");
    assert!(close_rel(nominal_value(&report.nominal.measures[0]), 5.0, 1e-12), "nominal OUT {}", nominal_value(&report.nominal.measures[0]));
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    let r1_open = row(&report, "R1", "open");
    assert!(value(measurement(r1_open, "V(OUT)")).abs() < 1e-12, "R1 open: OUT must be 0 V, got {}", value(measurement(r1_open, "V(OUT)")));
    assert!(value(measurement(r1_open, "I(V1)")).abs() < 1e-12, "R1 open: no current");

    let r1_short = row(&report, "R1", "short");
    assert!(close_rel(value(measurement(r1_short, "V(OUT)")), 10.0, 1e-12), "R1 short: OUT = 10 V");
    assert!(close_rel(value(measurement(r1_short, "I(V1)")), -10e-3, 1e-12), "R1 short: R2 alone on 10 V");

    let r2_open = row(&report, "R2", "open");
    assert!(close_rel(value(measurement(r2_open, "V(OUT)")), 10.0, 1e-12), "R2 open: OUT = 10 V");
    assert!(value(measurement(r2_open, "I(V1)")).abs() < 1e-12, "R2 open: no current");

    let r2_short = row(&report, "R2", "short");
    let vout = measurement(r2_short, "V(OUT)");
    assert_eq!(vout.value, None, "OUT is the ground net after the R2 short, so there is no V(OUT) signal");
    assert_eq!(vout.pass, Some(false), "a limit on a missing value FAILs (measure::verdict)");
    assert!(close_rel(value(measurement(r2_short, "I(V1)")), -10e-3, 1e-12), "R2 short: R1 alone on 10 V");

    // every one of the four leaves the 4.9..5.1 V window: one FAIL measurement, so severity 2 (plan 3.2)
    for r in [r1_open, r1_short, r2_open, r2_short] {
        assert_eq!(r.severity, Some(2), "{} {} must be a fails-spec row", r.part, r.mode);
        assert_eq!(measurement(r, "V(OUT)").pass, Some(false), "{} {} must carry a FAIL measurement", r.part, r.mode);
    }
}

// ------------------------------------------------------------------------------------------------------- drift

/// Drift is the table's factor applied to the tolerance key, not a hardcoded x1.5: the table row is read
/// through `failure_modes::Table::rows_for` and the analysis then shows exactly that factor on `r`
/// (`tol_key("res") == "r"`, `tolerance.rs:132-143`).
///
/// Divider with R1 * 1.5 = 1.5 k:  V(OUT) = 10 * R2 / (1.5 R1 + R2) = 10 * 1 / 2.5 = 4 V.
/// Divider with R2 * 1.5 = 1.5 k:  V(OUT) = 10 * 1.5 R2 / (R1 + 1.5 R2) = 10 * 1.5 / 2.5 = 6 V.
#[test]
fn divider_drift_x1_5_goes_through_the_tolerance_key_table() {
    let c = load_fixture("divider");
    let table = failure_modes::Table::builtin();
    let r1 = c.part("R1").unwrap_or_else(|| panic!("no R1 in the divider fixture"));
    let rows = match table.rows_for(&r1.kind, r1.variant.as_deref()) {
        Some((rows, _rate)) => rows,
        None => panic!("no failure data for R1 (kind {})", r1.kind),
    };
    let drift = rows.iter().find(|r| r.mode == "drift").unwrap_or_else(|| panic!("no drift row for R1; rows: {:?}", rows.iter().map(|r| r.mode.as_str()).collect::<Vec<_>>()));
    assert_eq!(drift.factor, Some(1.5), "the resistor drift row is x1.5 high (plan 3.1)");
    assert!(drift.share > 0.0 && drift.share < 1.0, "drift share {}", drift.share);
    assert!(!drift.source.trim().is_empty(), "every row carries its source");

    let report = fmea_run(&c, &[def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))], Some(&["drift"]));
    let r1_drift = row(&report, "R1", "drift");
    assert!(close_rel(value(measurement(r1_drift, "V(OUT)")), 4.0, 1e-12), "R1 x1.5: OUT = 4 V, got {}", value(measurement(r1_drift, "V(OUT)")));
    let r2_drift = row(&report, "R2", "drift");
    assert!(close_rel(value(measurement(r2_drift, "V(OUT)")), 6.0, 1e-12), "R2 x1.5: OUT = 6 V, got {}", value(measurement(r2_drift, "V(OUT)")));
}

// --------------------------------------------------------------------------------------------------- BJT switch

/// The BJT switch by hand, from the generic npn model (bf 100, is 1e-14, no rb/re/rc/vaf):
///
/// * nominal forward active: I(B) = (5 - V(B)) / 100 k, I(C) = 100 I(B), and V(C) = 5 - I(C) * 1 k, so
///   V(C) = V(B) (~0.69 V, a diode drop at 4.3 mA) and I(RC) ~= 4.3 mA.
/// * base pin open: the 100 Mohm from the moved base pin to its old point leaves I(B) ~= 45 nA, so
///   I(C) ~= 4.5 uA and V(C) = 5 - 4.5 uA * 1 k = 4.9955 V (a plain open without the 100 Mohm gives exactly
///   5 V). The assertion allows both: V(C) above 4.99 V, I(RC) below 10 uA.
/// * C-E pin short (10 mohm): the short carries the 5 mA, V(C) = 5 mA * 10 mohm = 50 uV and
///   I(RC) = 5 V / (1 k + 10 mohm) = 4.99995 mA.
///
/// The table rows use the survey's transform names `pin_open` and `pin_short`; the FMEA row's `pins` names
/// the expanded pin(s), so the base row is `pins == ["b"]` and the C-E row carries `c` and `e`.
#[test]
fn bjt_switch_pin_open_and_pin_short_by_hand() {
    let c = load_fixture("bjt_switch");
    let defs = vec![def("V(C)", "V(C)", Some(0.5), Some(1.0)), def("V(B)", "V(B)", None, None), def("I(RC)", "I(RC)", None, None)];
    let report = fmea_run(&c, &defs, Some(&["pin_open", "pin_short"]));

    let vc = nominal_value(&report.nominal.measures[0]);
    let vb = nominal_value(&report.nominal.measures[1]);
    let ic = nominal_value(&report.nominal.measures[2]);
    assert!((0.6..0.8).contains(&vc), "nominal V(C) is one diode drop: {vc}");
    assert!((vc - vb).abs() < 1e-5, "forward active without vaf: V(C) = V(B), got {vc} and {vb}");
    assert!((4.0e-3..4.4e-3).contains(&ic), "nominal I(RC) = 100 * (5 - V(B)) / 100 k: {ic}");
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    let base_open = report
        .rows
        .iter()
        .find(|r| r.part == "Q1" && r.mode == "pin_open" && r.pins.len() == 1 && r.pins[0] == "b")
        .unwrap_or_else(|| panic!("no Q1 pin_open row for pin b; rows: {:?}", report.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str(), r.pins.clone())).collect::<Vec<_>>()));
    let v_open = value(measurement(base_open, "V(C)"));
    assert!(v_open > 4.99 && v_open < 5.001, "base open: V(C) ~= 5 V (4.9955 V with the 100 Mohm), got {v_open}");
    assert!(value(measurement(base_open, "I(RC)")) < 1e-5, "base open: I(RC) is the 100 Mohm leakage only, got {}", value(measurement(base_open, "I(RC)")));
    assert_eq!(base_open.severity, Some(2), "5 V leaves the 0.5..1.0 V limit");
    assert_eq!(measurement(base_open, "V(C)").pass, Some(false));

    let ce_short = report
        .rows
        .iter()
        .find(|r| r.part == "Q1" && r.mode == "pin_short" && r.pins.len() == 2 && r.pins.iter().any(|p| p == "c") && r.pins.iter().any(|p| p == "e"))
        .unwrap_or_else(|| panic!("no Q1 pin_short row across c and e; rows: {:?}", report.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str(), r.pins.clone())).collect::<Vec<_>>()));
    let v_short = value(measurement(ce_short, "V(C)"));
    assert!(v_short < 1e-3, "C-E short: V(C) = 5 mA * 10 mohm = 50 uV, got {v_short}");
    assert!(close_rel(value(measurement(ce_short, "I(RC)")), 5e-3, 1e-3), "C-E short: I(RC) = 5 V / 1.00001 k, got {}", value(measurement(ce_short, "I(RC)")));
    assert_eq!(ce_short.severity, Some(2), "50 uV leaves the 0.5..1.0 V limit");
    assert_eq!(measurement(ce_short, "V(C)").pass, Some(false));
}

// -------------------------------------------------------------------------------------------------- op-amp stuck

/// A unity follower of 1 V on +-5 V rails, nothing else on OUT: nominal V(OUT) = A / (1 + A) ~ 0.99999 V.
/// `stuck_hi` forces OUT to the positive rail, `stuck_lo` to ground, through 10 ohm:
///
/// * the op-amp model's output stage is a 50 ohm source behind its clamped target (`ics.rs`, `rout` default
///   50), so a source behind 10 ohm only wins when the output pin leaves the OUT net; the transform moves the
///   pin away, and the 10 ohm is then OUT's only DC path. With no load, V(OUT) = 5 V / 0 V exactly.
#[test]
fn opamp_follower_stuck_hi_and_stuck_lo() {
    let c = load_fixture("opamp_follower");
    let report = fmea_run(&c, &[def("V(OUT)", "V(OUT)", Some(0.5), Some(2.0))], Some(&["stuck_hi", "stuck_lo"]));
    assert_eq!(report.rows.len(), 2, "only U1 has these modes; rows: {:?}", report.rows.iter().map(|r| (r.part.as_str(), r.mode.as_str())).collect::<Vec<_>>());
    let nominal = nominal_value(&report.nominal.measures[0]);
    assert!((nominal - 1.0).abs() < 1e-4, "nominal follower V(OUT) ~ 1 V, got {nominal}");
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    let hi = row(&report, "U1", "stuck_hi");
    assert!(close_rel(value(measurement(hi, "V(OUT)")), 5.0, 1e-6), "stuck_hi: OUT at the +5 V rail, got {}", value(measurement(hi, "V(OUT)")));
    assert_eq!(hi.severity, Some(2));
    assert_eq!(measurement(hi, "V(OUT)").pass, Some(false));

    let lo = row(&report, "U1", "stuck_lo");
    assert!(value(measurement(lo, "V(OUT)")).abs() < 1e-9, "stuck_lo: OUT at 0 V, got {}", value(measurement(lo, "V(OUT)")));
    assert_eq!(lo.severity, Some(2));
    assert_eq!(measurement(lo, "V(OUT)").pass, Some(false));
}

// --------------------------------------------------------------------------------------------------- unsupported

/// A transform the part cannot carry is unsupported: no severity, no failed run, the diagnostic, and it is counted in
/// `summary.unsupported`. The follower's U1 is an opamp with no `vos`, so its `drift` row (the only drift row an opamp
/// gets) cannot run. Plan 3.2 keeps level 4 for a run that could not be judged; survey section 8.2 asks for the
/// unsupported bucket, never a severity 4 and never a silent drop.
#[test]
fn a_transform_the_part_cannot_carry_is_unsupported() {
    let c = load_fixture("opamp_follower");
    let report = fmea_run(&c, &[def("V(OUT)", "V(OUT)", Some(0.5), Some(2.0))], Some(&["drift"]));
    assert_eq!((report.faults_planned, report.faults_run), (1, 1), "U1's drift row is planned and listed");
    let u1 = row(&report, "U1", "drift");
    assert_eq!(u1.severity, None, "an unsupported row has no severity");
    assert!(u1.diagnostic.as_deref().is_some_and(|d| d.contains("vos")), "the diagnostic says why: {:?}", u1.diagnostic);
    assert_eq!(u1.measurements, Vec::new(), "the transform never ran, so there is nothing to measure");
    assert_eq!((report.failed_runs, report.unsupported), (0, 1), "unsupported is not a failed run");
    assert_eq!(report.summary.level_4, 0, "unsupported is not level 4");
    let json = fmea::report_json(&report);
    assert_eq!((json["failedRuns"].as_u64(), json["unsupported"].as_u64()), (Some(0), Some(1)));
    assert_eq!((json["summary"]["severity"]["4"].as_u64(), json["summary"]["unsupported"].as_u64()), (Some(0), Some(1)));
    assert!(json["rows"][0]["severity"].is_null(), "an unsupported row's JSON severity is null: {json}");
}

// ---------------------------------------------------------------------------------------------------- severity

/// Plan 3.2's severity levels from one fixture: the 10 V divider R1/R2 with R4 = 10 k across the source and
/// the measurement V(OUT) limited to 3..7 V (nominal 5 V), band 1 % (the default).
///
/// | fault | V(OUT) | severity | why |
/// |---|---|---|---|
/// | R4 open | 5 V (unchanged; R4 is across the ideal source) | 0 | every measurement PASSes, moved 0 % |
/// | R4 drift | 5 V | 0 | same |
/// | R1 drift x1.5 | 4 V | 1 | PASSes 3..7 V, moved -20 % |
/// | R2 drift x1.5 | 6 V | 1 | PASSes 3..7 V, moved +20 % |
/// | R1 open | 0 V | 2 | below 3 V, FAIL |
/// | R1 short | 10 V | 2 | above 7 V, FAIL |
/// | R2 short | OUT is ground, no V(OUT) value | 2 | a limit on a missing value FAILs |
/// | R4 short | the source is shorted (E_VSRC_SHORT at load) | 4 | diagnostic, could not be judged |
///
/// Level 3 (destructive / cascade) is stage 2 and must never appear.
#[test]
fn severity_levels_follow_the_measured_effect() {
    let c = load_fixture("severity");
    let report = fmea_run(&c, &[def("V(OUT)", "V(OUT)", Some(3.0), Some(7.0))], None);
    assert!(close_rel(nominal_value(&report.nominal.measures[0]), 5.0, 1e-12));
    assert_eq!(report.nominal.measures[0].pass, Some(true));

    // 0 no effect: a part across the ideal source, no movement at all
    let zero = row(&report, "R4", "open");
    assert_eq!(zero.severity, Some(0), "R4 open changes nothing");
    assert_eq!(measurement(zero, "V(OUT)").pass, Some(true));
    assert!(close_rel(value(measurement(zero, "V(OUT)")), 5.0, 1e-12));
    let m = &zero.measurements[0];
    assert_eq!(m.nominal, Some(5.0));
    assert_eq!(m.delta, Some(0.0));

    // 1 degraded: passes the limits but moved 20 % (> the 1 % band)
    let one = row(&report, "R1", "drift");
    assert_eq!(one.severity, Some(1), "R1 x1.5 gives 4 V, inside 3..7 V but -20 %");
    assert_eq!(measurement(one, "V(OUT)").pass, Some(true));
    assert!(close_rel(value(measurement(one, "V(OUT)")), 4.0, 1e-12));
    assert!(close_rel(one.measurements[0].delta_pct.unwrap_or_else(|| panic!("no delta_pct on the drift row")), -20.0, 1e-12));
    let one_r2 = row(&report, "R2", "drift");
    assert_eq!(one_r2.severity, Some(1), "R2 x1.5 gives 6 V, inside 3..7 V but +20 %");

    // 2 fails spec: a FAIL measurement, reported as pass == Some(false)
    let two = row(&report, "R1", "open");
    assert_eq!(two.severity, Some(2));
    assert_eq!(measurement(two, "V(OUT)").pass, Some(false));
    assert!(close_rel(value(measurement(two, "V(OUT)")), 0.0, 1e-12));
    let two_short = row(&report, "R2", "short");
    assert_eq!(two_short.severity, Some(2), "OUT is ground; the missing value is a FAIL");
    assert_eq!(measurement(two_short, "V(OUT)").value, None);
    assert_eq!(measurement(two_short, "V(OUT)").pass, Some(false));

    // 4 no solution: the faulted circuit cannot be loaded (E_VSRC_SHORT), the row says why
    let four = row(&report, "R4", "short");
    assert_eq!(four.severity, Some(4), "shorting R4 crowbars the 10 V source");
    assert!(four.diagnostic.as_deref().map_or(false, |d| !d.is_empty()), "a level-4 row carries the reason: {:?}", four.diagnostic);
    assert_eq!(four.measurements[0].value, None, "a run that could not be judged has no value");
    assert_eq!((report.failed_runs, report.unsupported), (1, 0), "the crowbar row is the one failed run; no row here is unsupported");

    // level 3 stays out (stage 2, E3)
    for r in &report.rows {
        assert!(matches!(r.severity, Some(0) | Some(1) | Some(2) | Some(4)), "level 3 (destructive) is stage 2 and must not appear: {} {} -> {:?}", r.part, r.mode, r.severity);
    }
}

// ----------------------------------------------------------------------------------------------- determinism

/// Plan 3.6 E: same seed, same result on one thread or six. The runner uses the tolerance runner's pool
/// (`threads::for_jobs(...)` capped at `tolerance::MAX_JOBS` = 6) whose `map_n` collects in plan order
/// (`threads.rs:94-115`), so the six-thread report JSON must be byte-identical to the one-thread report JSON.
#[test]
fn same_seed_same_rows_on_one_or_six_threads() {
    let c = load_fixture("divider");
    let measurements = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];
    let _reset = ThreadsReset(threads::setting());
    threads::set(Some(1));
    let one = fmea_run(&c, &measurements, None);
    threads::set(Some(6));
    let six = fmea_run(&c, &measurements, None);

    let j1 = fmea::report_json(&one);
    let j6 = fmea::report_json(&six);
    assert_eq!(one.seed, 1, "the default seed is 1 and is echoed");
    assert_eq!(six.seed, 1);
    assert_eq!(j1["seed"].as_u64(), Some(1), "the seed is in the tool JSON too: {j1}");
    assert_eq!(j6["seed"].as_u64(), Some(1));
    assert_eq!(
        serde_json::to_string(&j1).unwrap_or_else(|e| panic!("one-thread report to JSON: {e}")),
        serde_json::to_string(&j6).unwrap_or_else(|e| panic!("six-thread report to JSON: {e}")),
        "the report JSON must be identical on 1 and 6 threads at the same seed"
    );
}

// --------------------------------------------------------------------------------------------------- identity

/// Plan 3.6 F: the fault runner works on copies, so a normal run before and after it is bit-identical, the
/// circuit document is unchanged, and the report's nominal run is exactly a normal run's measurements.
#[test]
fn fault_runner_does_not_change_a_normal_run() {
    let text = read_fixture("divider");
    let c = bs_engine::load(&text).unwrap_or_else(|d| panic!("{d:#?}"));
    let measurements = vec![def("V(OUT)", "V(OUT)", Some(4.9), Some(5.1))];

    let file_before = serde_json::to_value(&c.file).unwrap_or_else(|e| panic!("circuit document to JSON: {e}"));
    let before = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    let direct = measure::eval_all(&measurements, &Data::Op(&before));

    let report = fmea::run(&c, &options(None), &measurements).unwrap_or_else(|d| panic!("{d:#?}"));

    let after = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(serde_json::to_value(&c.file).unwrap_or_else(|e| panic!("circuit document to JSON: {e}")), file_before, "the fault runner wrote into the circuit document");
    assert_eq!(before.net_names, after.net_names);
    assert_eq!(before.node_v, after.node_v, "a normal run after the FMEA differs from the one before it");
    assert!(report.nominal.error.is_none());
    assert_eq!(report.nominal.measures.len(), direct.len(), "one nominal result per measurement");
    for (nom, normal) in report.nominal.measures.iter().zip(&direct) {
        assert_eq!(nom.name, normal.name);
        assert_eq!(nom.value.map(f64::to_bits), normal.value.map(f64::to_bits), "nominal {} differs from a normal run", nom.name);
        assert_eq!(nom.pass, normal.pass);
    }
}
