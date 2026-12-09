//! First-order failure probability over a mission time (failure analysis stage 3, plan 3.4): turn the FMEA's generic
//! rates into the chance that the circuit fails in a stated time.
//!
//! The model is the first-order, constant-rate one:
//!
//! * **FIT** is one failure per 1e9 part-hours, so a rate `lambda_fit` in FIT is `lambda_fit * 1e-9` failures per hour;
//! * **mission time `T`** is in hours (not seconds, not years);
//! * a part's rate is `lambda_i = fit_i * sum(share of the counted rows of that part)`, where a row is counted when a
//!   run proved a failure: severity 2 (a measured limit left its limits) or severity 3 (destructive, stage 2). Severity
//!   0 (no effect), 1 (degraded but passing), 4 (could not be judged) and `None` (the mode does not apply) are not
//!   counted;
//! * a part's probability is [`p_fail`]: `P_i = 1 - exp(-lambda_i * T * 1e-9)`;
//! * the parts are independent and in series, so `P_system = 1 - product(1 - P_i)`, which is algebraically
//!   `1 - exp(-T * 1e-9 * sum(lambda_i))`. The system figure is computed in that sum form (one `exp`, the same bits on
//!   every platform through [`crate::math::exp`]); [`crate::probability::tests`] pins that it equals the product form.
//!
//! **A severity-3 row is counted once, for the part whose fault caused it.** The parts a cascade destroys are not added
//! a second time: their own possible failures are already in the sum through their own rows, and the cascade is a
//! consequence of the root part's failure, not an independent failure event. This keeps one entry per part and
//! `sum(part.lambda_fit) == system.lambda_fit`.
//!
//! **What the number is, and is not.** It is a first-order estimate from generic class rates (the table's rounded
//! values at 40 C), not a standard, a vendor figure or a certification. There is no temperature model in this release
//! (`fit_ref_t` and an Arrhenius factor are not implemented), no repair, no wear-out and no confidence interval. The
//! parts with no failure data, the parts with modes but no rate, and the fault rows that could not be judged are left
//! out, so the figure is a **lower bound** for the modes the run covered. A part with `fit: 0` is a declaration that it
//! does not fail: it stays in the list with `lambda 0` and `P 0`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::failure_modes::PartModes;
use crate::fmea::FmeaRow;

/// One FIT is one failure per 1e9 part-hours.
pub const FIT_PER_HOUR: f64 = 1e-9;

/// `1 - exp(-lambda_fit * mission_hours * 1e-9)`: the chance that one part with a constant rate `lambda_fit` fails in
/// `mission_hours` hours. Zero for a zero (or negative) rate or a zero mission time, so a part that never fails and a
/// circuit with no mission time both give 0.
pub fn p_fail(lambda_fit: f64, mission_hours: f64) -> f64 {
    if !(lambda_fit.is_finite() && lambda_fit > 0.0 && mission_hours.is_finite() && mission_hours > 0.0) {
        return 0.0;
    }
    let x = lambda_fit * mission_hours * FIT_PER_HOUR;
    // x is finite and positive; exp(-x) is in (0, 1), so the result is in (0, 1). A huge x underflows exp to 0 and
    // the result is 1: certain failure, never above it.
    1.0 - crate::math::exp(-x)
}

/// Whether a fault row with this severity counts as a failure in the probability: severity 2 (fails spec) and 3
/// (destructive) do, 0, 1, 4 and `None` (unsupported) do not. One function so the engine, the CSV and the report cannot
/// drift.
pub fn is_counted(severity: Option<u8>) -> bool {
    matches!(severity, Some(2) | Some(3))
}

/// One part's contribution: its summed counted rate and probability.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartProbability {
    pub part: String,
    pub kind: String,
    /// The part's counted rate in FIT: `fit * sum(share of its counted rows)`.
    pub lambda_fit: f64,
    /// `1 - exp(-lambda_fit * mission_hours * 1e-9)`.
    pub p_fail: f64,
}

/// The fault rows that count (severity 2 and 3), for the result note and the report.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountedRows {
    pub rows: usize,
    pub level_2: usize,
    pub level_3: usize,
}

/// The fault rows that do not count, split by severity (0, 1, 4 and unsupported).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotCountedRows {
    pub rows: usize,
    pub level_0: usize,
    pub level_1: usize,
    pub level_4: usize,
    pub unsupported: usize,
}

/// The first-order failure probability of one FMEA result over a mission time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbabilityReport {
    /// The mission time the probabilities use, hours.
    pub mission_hours: f64,
    /// One entry per part that resolves to failure modes and a known rate, in circuit order, `lambda 0` included.
    pub parts: Vec<PartProbability>,
    /// The system rate in FIT: the sum of the part rates.
    pub lambda_fit: f64,
    /// The system probability, `1 - exp(-lambda_fit * mission_hours * 1e-9)` (the series product, in sum form).
    pub p_fail: f64,
    /// The counted rows (severity 2 and 3).
    pub counted: CountedRows,
    /// The rows that are not counted, split by severity.
    pub not_counted: NotCountedRows,
    /// Parts with failure modes but no rate (an own `fm` list without a `fit` note): left out of the sum, named here.
    pub no_rate: Vec<String>,
}

impl ProbabilityReport {
    /// The `probability` block of the tool JSON (the brief's `{missionHours, part, lambdaFit, pFail, system}` plus the
    /// named no-rate parts). Numbers are fractions, not percent.
    pub fn json(&self) -> Value {
        json!({
            "missionHours": num(self.mission_hours),
            "part": self.parts.iter().map(|p| json!({
                "part": p.part, "kind": p.kind, "lambdaFit": num(p.lambda_fit), "pFail": num(p.p_fail),
            })).collect::<Vec<_>>(),
            "lambdaFit": num(self.lambda_fit),
            "pFail": num(self.p_fail),
            "system": {"parts": self.parts.len(), "lambdaFit": num(self.lambda_fit), "pFail": num(self.p_fail)},
            "noRate": self.no_rate,
        })
    }
}

fn num(v: f64) -> Value {
    if v.is_finite() {
        json!(v)
    } else {
        Value::Null
    }
}

/// Build the probability of one FMEA result: `rows` are the fault rows of the run (the full plan: a mission time
/// refuses `maxFaults`), `resolved` the parts with their real rate (never the rows' 1.0 ordering fallback), and
/// `mission_hours` the mission time.
///
/// A part is in `parts` when it resolves to failure modes and has a rate: its counted rows' shares are summed and
/// multiplied by the rate. A part with modes but no rate is left out and named in `no_rate`. A part with no failure
/// data has no rows and no probability; a part with `fit: 0` keeps `lambda 0` and `P 0`.
pub fn from_rows(rows: &[FmeaRow], resolved: &[PartModes], mission_hours: f64) -> ProbabilityReport {
    let mut counted = CountedRows::default();
    let mut not_counted = NotCountedRows::default();
    // shares of the counted rows per part, in one pass over the rows
    let mut shares: std::collections::BTreeMap<&str, f64> = std::collections::BTreeMap::new();
    for row in rows {
        if is_counted(row.severity) {
            *shares.entry(row.part.as_str()).or_default() += row.share;
            counted.rows += 1;
            match row.severity {
                Some(2) => counted.level_2 += 1,
                _ => counted.level_3 += 1,
            }
        } else {
            not_counted.rows += 1;
            match row.severity {
                Some(0) => not_counted.level_0 += 1,
                Some(1) => not_counted.level_1 += 1,
                Some(4) => not_counted.level_4 += 1,
                _ => not_counted.unsupported += 1,
            }
        }
    }
    let mut parts = Vec::new();
    let mut no_rate = Vec::new();
    for pm in resolved {
        if pm.modes.is_empty() {
            // no failure data: there is no failure event to give a probability to
            continue;
        }
        let Some(fit) = pm.fit else {
            // modes but no rate: never use the row's 1.0 ordering fallback, name the part instead
            no_rate.push(pm.part.clone());
            continue;
        };
        let share = shares.get(pm.part.as_str()).copied().unwrap_or(0.0);
        let lambda_fit = fit * share;
        parts.push(PartProbability { part: pm.part.clone(), kind: pm.kind.clone(), lambda_fit, p_fail: p_fail(lambda_fit, mission_hours) });
    }
    let lambda_fit: f64 = parts.iter().map(|p| p.lambda_fit).sum();
    // the sum form of the series product: 1 - product(1 - P_i) = 1 - exp(-sum(lambda) * T * 1e-9)
    let p_fail = p_fail(lambda_fit, mission_hours);
    ProbabilityReport { mission_hours, parts, lambda_fit, p_fail, counted, not_counted, no_rate }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::failure_modes::{ModeRow, ModeSource};

    /// A fault row as the runner reports it; only the fields the probability reads are meaningful.
    fn row(part: &str, share: f64, severity: Option<u8>) -> FmeaRow {
        FmeaRow {
            part: part.into(),
            kind: "res".into(),
            mode: "open".into(),
            pins: Vec::new(),
            share,
            rate_fit: 1000.0,
            source: "test".into(),
            severity,
            detected: None,
            measurements: Vec::new(),
            warnings: Vec::new(),
            diagnostic: None,
            cascade: Vec::new(),
            cascade_note: None,
        }
    }

    fn part(part: &str, fit: Option<f64>) -> PartModes {
        PartModes {
            part: part.into(),
            kind: "res".into(),
            family: None,
            source: ModeSource::Kind,
            fit,
            modes: vec![ModeRow { mode: "open".into(), share: 1.0, ..ModeRow::default() }],
            note: None,
        }
    }

    /// The brief's closed forms: 1 - e^(-0.1) = 9.5162581964 %, 1 - e^(-0.2) = 18.1269246922 %, the 10-year figure,
    /// the approved mockup's 9.5 FIT and 28 FIT at 87,600 h (0.0832 % and 0.2450 %), and the degenerate zeros.
    #[test]
    fn the_closed_form_is_one_minus_exp() {
        let p = p_fail(1000.0, 1e5);
        assert!((p - 0.09516258196404048).abs() < 1e-15, "1000 FIT over 100000 h: {p}");
        let two = p_fail(2000.0, 1e5);
        assert!((two - 0.18126924692201818).abs() < 1e-15, "2000 FIT over 100000 h: {two}");
        let ten_years = p_fail(1000.0, 87600.0);
        assert!((ten_years - 0.08387274565534586).abs() < 1e-15, "1000 FIT over 10 years: {ten_years}");
        // the approved design's per-property figures, our class rates at 10 years
        let supply = p_fail(9.5, 87600.0);
        assert!((supply - 8.318538e-4).abs() < 1e-10, "9.5 FIT over 10 years: {supply}");
        let reading = p_fail(28.0, 87600.0);
        assert!((reading - 2.449794e-3).abs() < 1e-9, "28 FIT over 10 years: {reading}");
        assert_eq!(p_fail(0.0, 1e5), 0.0, "a part that never fails");
        assert_eq!(p_fail(1000.0, 0.0), 0.0, "no mission time, no probability");
        assert_eq!(p_fail(-1.0, 1e5), 0.0, "a negative rate is not a rate");
        // it rises with both arguments
        assert!(p_fail(1000.0, 2e5) > p_fail(1000.0, 1e5));
        assert!(p_fail(2000.0, 1e5) > p_fail(1000.0, 1e5));
    }

    /// The series identity: the parts are independent and in series, so `1 - product(1 - P_i)` equals the exponential
    /// at the summed rate. This is why the system figure is computed in the sum form.
    #[test]
    fn two_in_series_is_the_sum_of_the_rates() {
        let p = p_fail(1000.0, 1e5);
        let two = p_fail(2000.0, 1e5);
        assert!((two - 0.18126924692201818).abs() < 1e-15, "{two}");
        let product = 1.0 - (1.0 - p) * (1.0 - p);
        assert!((product - two).abs() <= 1e-15, "1 - (1-p)^2 = {product}, the summed rate gives {two}");
        // and with two different rates
        let (a, b) = (p_fail(500.0, 87600.0), p_fail(2500.0, 87600.0));
        let prod = 1.0 - (1.0 - a) * (1.0 - b);
        assert!((prod - p_fail(3000.0, 87600.0)).abs() <= 1e-15, "series product {prod}");
    }

    /// A tiny rate x time stays a small positive number: `1 - exp` loses relative precision there, not the sign.
    #[test]
    fn the_small_argument_does_not_go_negative() {
        let p = p_fail(1.0, 1.0);
        assert!(p.is_finite() && p > 0.0, "1 FIT over 1 h: {p}");
        assert!((p - 1e-9).abs() < 1e-15, "about 1e-9: {p}");
        assert!(p < 1.0);
    }

    /// `fit: 0` is a declaration that the part does not fail: it stays in the list with lambda 0 and P 0, and the system
    /// is the other part's figure.
    #[test]
    fn a_zero_fit_part_contributes_nothing() {
        let rows = vec![row("R1", 1.0, Some(2)), row("R2", 1.0, Some(2))];
        let resolved = vec![part("R1", Some(1000.0)), part("R2", Some(0.0))];
        let report = from_rows(&rows, &resolved, 1e5);
        assert_eq!(report.parts.len(), 2, "a declared-safe part stays visible");
        let r1 = &report.parts[0];
        let r2 = &report.parts[1];
        assert_eq!((r1.part.as_str(), r1.lambda_fit), ("R1", 1000.0));
        assert!((r1.p_fail - 0.09516258196404048).abs() < 1e-15);
        assert_eq!((r2.part.as_str(), r2.lambda_fit, r2.p_fail), ("R2", 0.0, 0.0));
        assert_eq!(report.lambda_fit, 1000.0);
        assert!((report.p_fail - r1.p_fail).abs() < 1e-15);
        assert!(report.no_rate.is_empty());
    }

    /// Only severity 2 and 3 count; 0, 1, 4 and unsupported do not, and the ledger says how many of each.
    #[test]
    fn only_severity_two_and_three_count() {
        let rows = vec![
            row("R1", 0.05, Some(0)),
            row("R1", 0.10, Some(1)),
            row("R1", 0.20, Some(2)),
            row("R1", 0.30, Some(3)),
            row("R1", 0.05, Some(4)),
            row("R1", 0.30, None),
        ];
        let report = from_rows(&rows, &[part("R1", Some(1000.0))], 1e5);
        assert_eq!(report.parts[0].lambda_fit, 500.0, "1000 FIT x (0.20 + 0.30)");
        assert_eq!(report.counted, CountedRows { rows: 2, level_2: 1, level_3: 1 });
        assert_eq!(report.not_counted, NotCountedRows { rows: 4, level_0: 1, level_1: 1, level_4: 1, unsupported: 1 });
        assert_eq!(report.lambda_fit, 500.0);
    }

    /// A part with modes but no rate is left out of the sum and named, never given the rows' 1.0 ordering fallback.
    #[test]
    fn a_part_without_a_rate_is_named_not_counted() {
        let rows = vec![row("R1", 1.0, Some(2)), row("R2", 1.0, Some(2))];
        let resolved = vec![part("R1", Some(1000.0)), part("R2", None)];
        let report = from_rows(&rows, &resolved, 1e5);
        assert_eq!(report.parts.iter().map(|p| p.part.as_str()).collect::<Vec<_>>(), vec!["R1"]);
        assert_eq!(report.no_rate, vec!["R2".to_string()]);
        assert_eq!(report.lambda_fit, 1000.0, "the no-rate part's row is not in the sum");
        assert_eq!(report.counted.rows, 2, "its row still counts in the ledger");
        // a part with no failure data is not listed anywhere in the probability: there is no failure event
        let report = from_rows(&rows, &[part("R1", Some(1000.0)), PartModes { modes: Vec::new(), ..part("V1", Some(2.0)) }], 1e5);
        assert_eq!(report.parts.len(), 1);
        assert!(report.no_rate.is_empty());
    }
}
