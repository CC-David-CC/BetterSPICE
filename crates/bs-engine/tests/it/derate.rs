//! Derating and smoke report (P4), engine side: `bs_engine::stress::derate`.
//!
//! The function does not exist at the base commit (the engine has `stress::check_op` / `check_waves`, the warnings,
//! but no per-rating percentage report); this file is the test target the build worker fills in. It is written
//! against this exact shape, which follows `notes\baseline-P4\survey.md` plan 4.1:
//!
//! ```rust,ignore
//! #[derive(Debug, Clone, Copy, PartialEq, Eq)]
//! pub enum DeratingState { Pass, Derate, Smoke, NoRating, NotChecked }
//!
//! #[derive(Debug, Clone)]
//! pub struct DeratingRow {
//!     pub part: String,             // "R1"
//!     pub kind: String,             // "res"
//!     pub key: &'static str,        // "prated" | "vwork" | "vrmax" | "ifmax" | "imax" | ... ; "vreverse" (derived)
//!     pub what: &'static str,       // "power", "working voltage", "reverse voltage", "maximum current", ...
//!     pub unit: &'static str,       // "W" | "V" | "A"
//!     pub value: f64,               // worst figure over the run (peak; sign as the check's Sense; power = peak |P|)
//!     pub rating: f64,              // the note (0.5 for the polarised-cap reverse margin)
//!     pub percent: f64,             // 100 * value / rating
//!     pub time: Option<f64>,        // sample time of the worst figure (op: Some(0.0); no figure: None)
//!     pub rms: Option<f64>,         // time-weighted RMS, informational only
//!     pub avg: Option<f64>,         // power only: the 1 %-window average the W_OVER_POWER warning judges
//!     pub avg_percent: Option<f64>, // power only: 100 * avg / rating
//!     pub statistic: &'static str,  // "peak" (the verdict uses the peak) | "average"
//!     pub continuous: Option<bool>, // power only: is the 1 % average itself over the rating
//!     pub state: DeratingState,
//!     pub note: Option<String>,     // "bypassed", "no transient recorded", ...
//! }
//!
//! #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
//! pub struct DeratingSummary {
//!     pub parts: usize, pub rated: usize, pub pass: usize, pub derate: usize,
//!     pub smoke: usize, pub no_rating: usize, pub not_checked: usize,
//! }
//!
//! pub fn derate(c: &Circuit, op: Option<&OpResult>, waves: Option<&Waves>, limit_pct: f64)
//!     -> (DeratingSummary, Vec<DeratingRow>);
//! ```
//!
//! Rules this file pins: the verdict is on the peak (`percent > 100` = SMOKE, `> limit` = DERATE, else PASS, with the
//! same 1e-9 epsilon the warnings use); every part of the circuit is in the table (a part with no rating is a
//! `NoRating` row, a ground symbol is not a part); rows are ordered SMOKE, DERATE, PASS, NOT_CHECKED, NO_RATING; the
//! worst figure of the op and the transient wins when both are given; power rows also carry the 1 %-window average
//! (`avg`, `avg_percent`) beside the peak the live view flags.
//!
//! Fixtures: `crates/bs-engine/tests/circuits/p4/` (loaded by name with `common::load_file`). Every figure is closed
//! form or exact by KCL; the engine value is quoted where the solver settles a few ulp off.
//!
//! | file | circuit | rating | closed form | expected |
//! |---|---|---|---|---|
//! | `r_pass.bsc` | V1 10 V across R1 1 kOhm | `prated` 0.2 W | P = V^2/R = 10^2/1000 = 0.1 W; 100 * 0.1/0.2 | 0.1 W, 50.000 %, PASS |
//! | `r_derate.bsc` | V1 8.5 V across R1 1 kOhm | `prated` 0.085 W | P = 8.5^2/1000 = 0.07225 W; 100 * 0.07225/0.085 | 0.07225 W, 85.000 %, DERATE at limit 80, PASS at limit 90 |
//! | `r_smoke.bsc` | V1 10 V across R1 1 kOhm | `prated` 0.05 W | 0.1 W; 100 * 0.1/0.05 | 0.1 W, 200.000 %, SMOKE |
//! | `r_edge.bsc` | V1 10 V across R1 1 kOhm | `prated` 0.1 W | 0.1 W; 100 * 0.1/0.1 | 0.1 W, 100.000 %, DERATE at 80 (not SMOKE: the over test is `>`) |
//! | `c_over.bsc` | V1 12 V across C1 1 uF | `vwork` 6.3 V | 12 V; 100 * 12/6.3 | 12 V, 190.476190 %, SMOKE |
//! | `d_forward.bsc` | I1 0.5 A through D1 (KCL forces 0.5 A) | `ifmax` 0.2 A | 0.5 A; 100 * 0.5/0.2 | 0.5 A, 250.000 %, SMOKE |
//! | `led_over.bsc` | I1 0.05 A through D1 LED | `ifmax` 0.025 A | 0.05 A; 100 * 0.05/0.025 | 0.05 A, 200.000 %, SMOKE |
//! | `d_reverse.bsc` | V1 5 V with D1 backwards | `vrmax` 3 V | 5 V reverse; 100 * 5/3 | 5 V, 166.666667 %, SMOKE |
//! | `q_imax.bsc` | I1 forces 0.25 A into Q1's drain | `imax` 0.2 A | 0.25 A; 100 * 0.25/0.2 | 0.25 A (solver 0.2499999906 A), 125.000 %, SMOKE |
//! | `unrated.bsc` | V1 5 V, R1 1 kOhm, C1 1 uF, no notes | none | - | C1, R1, V1 each a NoRating row; no rated row |
//! | `rc_step.bsc` | V1 10 V, R1 1 kOhm, C1 1 uF `ic` 0, tran 10 ms / 1e-5 | R1 `prated` 0.2 W, C1 `vwork` 6.3 V | tau = RC = 1 ms; R peak at the first sample t0 = 1e-7 s: P = 0.1 e^(-2 t0/tau) = 0.099980 W; C peak at the last sample t = 10 ms: V = 10 (1 - e^(-10)) = 9.999546 V | R 49.990 %, PASS at t0; C 158.723 %, SMOKE at 10 ms |
//!
//! `bspice derate <file> [--limit 80] [--json|--html out]` is the CLI the build worker wires next (P4 step 3; the CLI
//! test comes after the wiring, this file stays engine-level). Expected `--json` keys:
//!
//! ```json
//! {
//!   "file": "r_smoke.bsc",
//!   "limit": 80.0,
//!   "analysis": { "op": true, "tran": null },
//!   "summary": { "parts": 2, "rated": 1, "pass": 0, "derate": 0, "smoke": 1, "noRating": 1, "notChecked": 0 },
//!   "rows": [
//!     { "part": "R1", "kind": "res", "key": "prated", "what": "power", "unit": "W", "value": 0.1,
//!       "rating": 0.05, "percent": 200.0, "time": 0.0, "rms": 0.1, "avg": 0.1, "avgPercent": 200.0,
//!       "statistic": "peak", "state": "SMOKE" },
//!     { "part": "V1", "kind": "vdc", "key": "none", "what": null, "unit": null, "value": null,
//!       "rating": null, "percent": null, "time": null, "rms": null, "avg": null, "avgPercent": null,
//!       "statistic": null, "state": "NO_RATING" }
//!   ]
//! }
//! ```
//! SI floats in base units, percentages as percent numbers, `null` for a part with no rating; `state` is one of
//! `PASS` / `DERATE` / `SMOKE` / `NO_RATING` / `NOT_CHECKED`; exit 0 even with SMOKE (the counts are the result).
//!
//! Red state at the base commit: the file does not compile because `bs_engine::stress::derate` and its row types do not
//! exist yet (recorded in `agents\W75-p4-tests\REPORT.md`).

use crate::common::load_file;
use bs_engine::analysis;
use bs_engine::stress::{DeratingRow, DeratingState};
use bs_engine::*;

/// Load `file`, run its operating point, and derate it at `limit` (the usual engine entry: op only).
macro_rules! derate_op {
    ($file:expr, $limit:expr) => {{
        let c = load_file($file);
        let op = analysis::op(&c).unwrap_or_else(|d| panic!("{}: {d:#?}", $file));
        bs_engine::stress::derate(&c, Some(&op), None, $limit)
    }};
}

fn find<'a, T: std::fmt::Debug>(rows: &'a [T], what: &str, pred: impl Fn(&T) -> bool) -> &'a T {
    rows.iter().find(|r| pred(r)).unwrap_or_else(|| panic!("no {what}: {rows:#?}"))
}

/// Relative closeness for a figure the solver may settle a few ulp off (exact DC values can use 1e-12).
fn close(a: f64, want: f64, rel: f64) -> bool {
    a.is_finite() && (a - want).abs() <= rel * want.abs() + 1e-15
}

fn check_row(r: &DeratingRow, part: &str, kind: &str, key: &str, what: &str, unit: &str) {
    assert_eq!(r.part.as_str(), part, "{r:#?}");
    assert_eq!(r.kind.as_str(), kind, "{r:#?}");
    assert_eq!(r.key, key, "{r:#?}");
    assert_eq!(r.what, what, "{r:#?}");
    assert_eq!(r.unit, unit, "{r:#?}");
    assert_eq!(r.statistic, "peak", "{r:#?}");
}

#[test]
fn resistor_power_50_percent_is_a_pass() {
    // r_pass: P = 10^2 / 1000 = 0.1 W; 0.1 / 0.2 = 50.000 % of prated, under the 80 % limit
    let (summary, rows) = derate_op!("p4/r_pass.bsc", 80.0);
    let r = find(&rows, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    check_row(r, "R1", "res", "prated", "power", "W");
    assert!(close(r.value, 0.1, 1e-12), "{r:#?}");
    assert!(close(r.rating, 0.2, 1e-12), "{r:#?}");
    assert!(close(r.percent, 50.0, 1e-12), "{r:#?}");
    assert_eq!(r.time, Some(0.0), "an op has one sample at t = 0: {r:#?}");
    assert_eq!(r.state, DeratingState::Pass, "{r:#?}");
    // the power row also carries the 1 %-window average the W_OVER_POWER warning judges (equal to the peak in DC)
    let avg = r.avg.unwrap_or_else(|| panic!("power row without avg: {r:#?}"));
    assert!(close(avg, 0.1, 1e-12), "{r:#?}");
    assert!(close(r.avg_percent.unwrap_or(f64::NAN), 50.0, 1e-12), "{r:#?}");
    // V1 has no rating: listed, not dropped (the ground symbol is not a part of the report)
    assert_eq!(summary.parts, 2, "V1 + R1, GND is not reported: {summary:#?}");
    assert_eq!(summary.rated, 1, "{summary:#?}");
    assert_eq!(summary.pass, 1, "{summary:#?}");
    assert_eq!(summary.derate, 0, "{summary:#?}");
    assert_eq!(summary.smoke, 0, "{summary:#?}");
    assert_eq!(summary.no_rating, 1, "{summary:#?}");
    assert_eq!(summary.not_checked, 0, "{summary:#?}");
    let v1 = find(&rows, "V1 no-rating row", |r| r.part == "V1");
    assert_eq!(v1.state, DeratingState::NoRating, "{v1:#?}");
    assert_eq!(v1.kind, "vdc", "{v1:#?}");
}

#[test]
fn resistor_power_85_percent_is_a_derate_at_80_and_a_pass_at_90() {
    // r_derate: P = 8.5^2 / 1000 = 0.07225 W; 0.07225 / 0.085 = 85.000 % of prated
    let (summary, rows) = derate_op!("p4/r_derate.bsc", 80.0);
    let r = find(&rows, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    check_row(r, "R1", "res", "prated", "power", "W");
    assert!(close(r.value, 0.07225, 1e-12), "{r:#?}");
    assert!(close(r.rating, 0.085, 1e-12), "{r:#?}");
    assert!(close(r.percent, 85.0, 1e-12), "{r:#?}");
    assert_eq!(r.state, DeratingState::Derate, "85 % is over the default 80 % limit: {r:#?}");
    assert_eq!(summary.derate, 1, "{summary:#?}");
    assert_eq!(summary.pass, 0, "{summary:#?}");

    // the same circuit with a custom limit: the verdict is the limit's, not a fixed threshold
    let (summary90, rows90) = derate_op!("p4/r_derate.bsc", 90.0);
    let r90 = find(&rows90, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    assert!(close(r90.percent, 85.0, 1e-12), "{r90:#?}");
    assert_eq!(r90.state, DeratingState::Pass, "85 % is under a 90 % limit: {r90:#?}");
    assert_eq!(summary90.pass, 1, "{summary90:#?}");
    assert_eq!(summary90.derate, 0, "{summary90:#?}");
}

#[test]
fn resistor_power_200_percent_is_smoke() {
    // r_smoke: 0.1 W against prated 0.05 W = 200.000 %, over 100 %: smoke, also at a 90 % limit
    let (summary, rows) = derate_op!("p4/r_smoke.bsc", 80.0);
    let r = find(&rows, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    check_row(r, "R1", "res", "prated", "power", "W");
    assert!(close(r.value, 0.1, 1e-12), "{r:#?}");
    assert!(close(r.rating, 0.05, 1e-12), "{r:#?}");
    assert!(close(r.percent, 200.0, 1e-12), "{r:#?}");
    assert_eq!(r.state, DeratingState::Smoke, "{r:#?}");
    assert_eq!(summary.smoke, 1, "{summary:#?}");
    assert_eq!(summary.rated, 1, "{summary:#?}");
    assert_eq!(summary.no_rating, 1, "{summary:#?}");
    // ordering: the smoke row comes before the no-rating row
    assert_eq!(rows[0].state, DeratingState::Smoke, "{rows:#?}");
    assert_eq!(rows[rows.len() - 1].state, DeratingState::NoRating, "{rows:#?}");
    // smoke stays smoke at the 90 % limit
    let (_, rows90) = derate_op!("p4/r_smoke.bsc", 90.0);
    let r90 = find(&rows90, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    assert_eq!(r90.state, DeratingState::Smoke, "{r90:#?}");
}

#[test]
fn exactly_100_percent_is_a_derate_not_smoke() {
    // r_edge: 0.1 W against prated 0.1 W = exactly 100.000 %; the warnings' over test is `>` (with the 1e-9 epsilon),
    // so this is DERATE at the 80 % limit, never SMOKE
    let (summary, rows) = derate_op!("p4/r_edge.bsc", 80.0);
    let r = find(&rows, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    check_row(r, "R1", "res", "prated", "power", "W");
    assert!(close(r.value, 0.1, 1e-12), "{r:#?}");
    assert!(close(r.rating, 0.1, 1e-12), "{r:#?}");
    assert!(close(r.percent, 100.0, 1e-9), "{r:#?}");
    assert_eq!(r.state, DeratingState::Derate, "{r:#?}");
    assert_eq!(summary.smoke, 0, "{summary:#?}");
    assert_eq!(summary.derate, 1, "{summary:#?}");
}

#[test]
fn capacitor_working_voltage_is_exact() {
    // c_over: 12 V across C1 against vwork 6.3 V = 190.476190... %; the peak of a DC op is at t = 0
    let (summary, rows) = derate_op!("p4/c_over.bsc", 80.0);
    let r = find(&rows, "C1 vwork", |r| r.part == "C1" && r.key == "vwork");
    check_row(r, "C1", "cap", "vwork", "working voltage", "V");
    assert!(close(r.value, 12.0, 1e-12), "{r:#?}");
    assert!(close(r.rating, 6.3, 1e-12), "{r:#?}");
    assert!(close(r.percent, 100.0 * 12.0 / 6.3, 1e-12), "{r:#?}");
    assert_eq!(r.time, Some(0.0), "{r:#?}");
    assert_eq!(r.state, DeratingState::Smoke, "{r:#?}");
    assert_eq!(summary.smoke, 1, "{summary:#?}");
    // a non-polarised capacitor has no derived reverse row
    assert!(rows.iter().all(|r| r.key != "vreverse"), "{rows:#?}");
}

#[test]
fn diode_and_led_forward_current_is_exact() {
    // d_forward: the current source forces 0.5 A through D1; 0.5 / 0.2 = 250.000 % of ifmax
    let (_, rows) = derate_op!("p4/d_forward.bsc", 80.0);
    let d = find(&rows, "D1 ifmax", |r| r.part == "D1" && r.key == "ifmax");
    check_row(d, "D1", "diode", "ifmax", "forward current", "A");
    assert!(close(d.value, 0.5, 1e-6), "{d:#?}");
    assert!(close(d.rating, 0.2, 1e-9), "{d:#?}");
    assert!(close(d.percent, 250.0, 1e-6), "{d:#?}");
    assert_eq!(d.state, DeratingState::Smoke, "{d:#?}");
    // a forward-biased diode has no reverse figure: no vrmax row without a vrmax note
    assert!(rows.iter().all(|r| r.key != "vrmax"), "{rows:#?}");

    // led_over: 0.05 A through the LED against ifmax 0.025 A = 200.000 %
    let (_, rows) = derate_op!("p4/led_over.bsc", 80.0);
    let led = find(&rows, "D1 ifmax", |r| r.part == "D1" && r.key == "ifmax");
    check_row(led, "D1", "led", "ifmax", "forward current", "A");
    assert!(close(led.value, 0.05, 1e-6), "{led:#?}");
    assert!(close(led.rating, 0.025, 1e-9), "{led:#?}");
    assert!(close(led.percent, 200.0, 1e-6), "{led:#?}");
    assert_eq!(led.state, DeratingState::Smoke, "{led:#?}");
}

#[test]
fn diode_reverse_voltage_is_exact() {
    // d_reverse: 5 V backwards across D1 against vrmax 3 V = 166.666667 %
    let (_, rows) = derate_op!("p4/d_reverse.bsc", 80.0);
    let r = find(&rows, "D1 vrmax", |r| r.part == "D1" && r.key == "vrmax");
    check_row(r, "D1", "diode", "vrmax", "reverse voltage", "V");
    assert!(close(r.value, 5.0, 1e-12), "{r:#?}");
    assert!(close(r.rating, 3.0, 1e-12), "{r:#?}");
    assert!(close(r.percent, 100.0 * 5.0 / 3.0, 1e-12), "{r:#?}");
    assert_eq!(r.state, DeratingState::Smoke, "{r:#?}");
}

#[test]
fn transistor_imax_is_exact() {
    // q_imax: I1 forces 0.25 A into Q1's drain (KCL: the drain current is the source current); 0.25 / 0.2 = 125 %
    let (_, rows) = derate_op!("p4/q_imax.bsc", 80.0);
    let r = find(&rows, "Q1 imax", |r| r.part == "Q1" && r.key == "imax");
    check_row(r, "Q1", "nmos", "imax", "maximum current", "A");
    assert!(close(r.value, 0.25, 1e-6), "KCL forces 0.25 A: {r:#?}");
    assert!(close(r.rating, 0.2, 1e-9), "{r:#?}");
    assert!(close(r.percent, 125.0, 1e-6), "{r:#?}");
    assert_eq!(r.state, DeratingState::Smoke, "{r:#?}");
}

#[test]
fn parts_without_a_rating_are_listed_not_dropped() {
    // unrated: V1, R1 and C1 carry no rating note; all three must be rows, with the kind, and no rated row
    let (summary, rows) = derate_op!("p4/unrated.bsc", 80.0);
    assert_eq!(summary.parts, 3, "V1 + R1 + C1, GND is not reported: {summary:#?}");
    assert_eq!(summary.rated, 0, "{summary:#?}");
    assert_eq!(summary.no_rating, 3, "{summary:#?}");
    assert_eq!(summary.pass + summary.derate + summary.smoke, 0, "{summary:#?}");
    let unrated: Vec<&DeratingRow> = rows.iter().filter(|r| r.state == DeratingState::NoRating).collect();
    let ids: Vec<&str> = unrated.iter().map(|r| r.part.as_str()).collect();
    assert_eq!(ids, vec!["C1", "R1", "V1"], "every part once, sorted by id: {rows:#?}");
    let kinds: Vec<&str> = unrated.iter().map(|r| r.kind.as_str()).collect();
    assert_eq!(kinds, vec!["cap", "res", "vdc"], "{rows:#?}");
    assert!(rows.iter().all(|r| r.part != "GND"), "the ground symbol is not a part: {rows:#?}");
    assert!(rows.iter().all(|r| r.state == DeratingState::NoRating), "{rows:#?}");
}

#[test]
fn transient_peak_value_and_time() {
    // rc_step: tau = R C = 1000 * 1e-6 = 1 ms, source steps to 10 V with C1 at 0 V (ic), tran 10 ms / 1e-5.
    // The op is the steady state (C1 at 10 V), not the run's first instant, so this call reports the transient alone.
    let c = load_file("p4/rc_step.bsc");
    let w = analysis::tran(&c, 10e-3, 1e-5).unwrap_or_else(|d| panic!("{d:#?}"));
    let (summary, rows) = bs_engine::stress::derate(&c, None, Some(&w), 80.0);
    let t0 = w.t[0];
    let t_last = *w.t.last().unwrap();
    let tau = 1000.0 * 1e-6;
    // C1 charges from 0 V towards 10 V: its peak is the last sample, V = 10 (1 - e^(-t/tau))
    let v_peak = 10.0 * (1.0 - (-t_last / tau).exp());
    let cap = find(&rows, "C1 vwork", |r| r.part == "C1" && r.key == "vwork");
    assert!(close(cap.value, v_peak, 1e-6), "closed form {v_peak} V: {cap:#?}");
    assert!(close(cap.percent, 100.0 * v_peak / 6.3, 1e-6), "{cap:#?}");
    assert_eq!(cap.time, Some(t_last), "the cap peak is the last sample: {cap:#?}");
    assert_eq!(cap.state, DeratingState::Smoke, "{cap:#?}");
    // R1 sees the whole step at t0: P = V^2/R e^(-2t/tau) = 0.1 e^(-2 t0/tau) W (0.099980 W), its peak time is t0
    let p_peak = 0.01f64.powi(2) * 1000.0 * (-2.0 * t0 / tau).exp();
    let res = find(&rows, "R1 prated", |r| r.part == "R1" && r.key == "prated");
    assert!(close(res.value, p_peak, 1e-6), "closed form {p_peak} W: {res:#?}");
    assert_eq!(res.time, Some(t0), "the resistor peak is the first sample: {res:#?}");
    assert_eq!(res.state, DeratingState::Pass, "{res:#?}");
    // the power row carries the 1 %-window average beside the peak (the W_OVER_POWER rule, informational here)
    assert!(res.avg.is_some() && res.avg_percent.is_some(), "{res:#?}");
    assert_eq!(summary.smoke, 1, "{summary:#?}");
    assert_eq!(summary.pass, 1, "{summary:#?}");
    assert_eq!(summary.no_rating, 1, "{summary:#?}");

    // with both results, the worst figure wins: the DC op has C1 at 10 V (over the transient's 9.999546 V)
    let op = analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    let (_, both) = bs_engine::stress::derate(&c, Some(&op), Some(&w), 80.0);
    let cap_both = find(&both, "C1 vwork", |r| r.part == "C1" && r.key == "vwork");
    assert!(close(cap_both.value, 10.0, 1e-12), "{cap_both:#?}");
    assert_eq!(cap_both.time, Some(0.0), "{cap_both:#?}");
}
