//! First-order failure probability over a mission time (failure analysis stage 3, plan 3.4), with a declared
//! reliability structure, an Arrhenius temperature factor, an input rate bracket and Birnbaum importance.
//!
//! The model is the first-order, constant-rate one:
//!
//! * **FIT** is one failure per 1e9 part-hours, so a rate `lambda_fit` in FIT is `lambda_fit * 1e-9` failures per hour;
//! * **mission time `T`** is in hours (not seconds, not years);
//! * a part's rate at the table's reference temperature is `lambda_i = fit_i * sum(share of the counted rows of that
//!   part)`, where a row is counted when a run proved a failure: severity 2 (a measured limit left its limits) or
//!   severity 3 (destructive, stage 2). Severity 0 (no effect), 1 (degraded but passing), 4 (could not be judged) and
//!   `None` (the mode does not apply) are not counted;
//! * **temperature**: `lambda_i(T) = lambda_i * AF` with the Arrhenius factor
//!   `AF = exp((Ea / k) * (1/T_ref - 1/T))`, `Ea` in eV from the failure-mode table per kind (optionally per
//!   `kind:variant`), `k = `[`BOLTZMANN_EV_PER_K`], `T` and `T_ref` in kelvin (`degC + 273.15`), and `T_ref` the table's
//!   fit reference (40 C, [`FIT_REFERENCE_C`]). The factor is exactly 1 at the reference and `Ea = 0` gives 1
//!   everywhere;
//! * a part's probability is [`p_fail`]: `P_i = 1 - exp(-lambda_i * T * 1e-9)`;
//! * **structure**: without a declared structure the parts are independent and in series, so
//!   `P_system = 1 - product(1 - P_i)`, which is algebraically `1 - exp(-T * 1e-9 * sum(lambda_i))` (computed in that
//!   sum form, one `exp`, the same bits on every platform through [`crate::math::exp`]). With a [`Structure`] the parts
//!   named in a group fail together (parallel `k = n`, or at least `k` of `n`), the groups stand in series with each
//!   other and with every part no group names, and the system figure is the product of those blocks;
//! * **input bracket**: `rateSpread` (1 = off) moves every part rate by the factor, `lambda / spread` and
//!   `lambda * spread`, and the same structure and temperature are recomputed at both corners. It is an input bracket,
//!   never a confidence interval or a percentile;
//! * **importance**: the Birnbaum importance `dP_system/dp_i` of every part, computed with the closed forms of the
//!   declared structure (for a group: the probability that exactly `k - 1` of the other parts fail, times the other
//!   blocks' reliabilities).
//!
//! **A severity-3 row is counted once, for the part whose fault caused it.** The parts a cascade destroys are not added
//! a second time: their own possible failures are already in the sum through their own rows, and the cascade is a
//! consequence of the root part's failure, not an independent failure event. This keeps one entry per part and
//! `sum(part.lambda_fit) == lambda_fit`.
//!
//! **What the number is, and is not.** It is a first-order estimate from generic class rates (the table's rounded
//! values at 40 C), not a standard, a vendor figure or a certification. There is no repair, no wear-out and no
//! confidence interval. The input bracket is a declared factor on every rate, not a statistical interval. The parts with
//! no failure data, the parts with modes but no rate, and the fault rows that could not be judged are left out, so the
//! figure is a **lower bound** for the modes the run covered. A part with `fit: 0` is a declaration that it does not
//! fail: it stays in the list with `lambda 0` and `P 0`.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::diag::{codes, Diag};
use crate::failure_modes::PartModes;
use crate::fmea::FmeaRow;

/// One FIT is one failure per 1e9 part-hours.
pub const FIT_PER_HOUR: f64 = 1e-9;

/// Boltzmann constant in eV per kelvin (CODATA 2018 rounded to 10 significant digits).
pub const BOLTZMANN_EV_PER_K: f64 = 8.617333262e-5;

/// The temperature the failure-mode table's rates are given at (degC): the fixed reference of the Arrhenius factor.
pub const FIT_REFERENCE_C: f64 = 40.0;

/// Kelvin at 0 degC.
const CTOK: f64 = 273.15;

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

/// The Arrhenius acceleration factor `AF = exp((Ea / k) * (1/T_ref - 1/T))` with `Ea` in eV and the two temperatures
/// in degC. Exactly 1 at `temperature_c == reference_c` and for `Ea = 0`; a temperature at or below absolute zero or a
/// non-finite argument gives 1 (nothing physical to accelerate).
pub fn acceleration(activation_ev: f64, temperature_c: f64, reference_c: f64) -> f64 {
    if !(activation_ev.is_finite() && temperature_c.is_finite() && reference_c.is_finite()) || activation_ev == 0.0 {
        return 1.0;
    }
    let t = temperature_c + CTOK;
    let t_ref = reference_c + CTOK;
    if t <= 0.0 || t_ref <= 0.0 {
        return 1.0;
    }
    crate::math::exp((activation_ev / BOLTZMANN_EV_PER_K) * (1.0 / t_ref - 1.0 / t))
}

/// The fit reference temperature from the failure-mode table (40 C for the built-in one).
pub fn fit_reference_c() -> f64 {
    crate::failure_modes::Table::builtin().reference_c()
}

/// Whether a fault row with this severity counts as a failure in the probability: severity 2 (fails spec) and 3
/// (destructive) do, 0, 1, 4 and `None` (unsupported) do not. One function so the engine, the CSV and the report cannot
/// drift.
pub fn is_counted(severity: Option<u8>) -> bool {
    matches!(severity, Some(2) | Some(3))
}

// ------------------------------------------------------------------------------------------------ the structure

/// One group of a declared reliability structure: the parts that share a block, and `k`, how many of them must fail for
/// the group to fail. `k = parts.len()` (the default when the block leaves `k` out) is parallel; `k = 1` is series.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// The part ids as the FMEA reports them, in declaration order.
    pub parts: Vec<String>,
    /// How many of the group's parts must fail for the group to fail, from 1 to `parts.len()`.
    pub k: usize,
}

/// A declared reliability structure: one level of groups, in series with each other and with every part no group names.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Structure {
    /// The groups, in declaration order.
    pub groups: Vec<Group>,
}

impl Structure {
    /// Parse `sim.failure.structure` / the `fmea` tool's `structure` object: `{"groups": [{"parts": [...], "k"?}]}`.
    /// `k` omitted means parallel (`k = parts.len()`). Shape and the part/k checks are refused with `E_PARAM` and a fix;
    /// the circuit-dependent checks (the part exists, has data and a rate) are [`crate::fmea::run`]'s.
    pub fn from_json(v: &Value) -> Result<Structure, Diag> {
        let Some(obj) = v.as_object() else {
            return Err(bad(
                "The reliability structure must be an object with a `groups` list of {parts, k?} groups.",
                "Write {\"groups\": [{\"parts\": [\"R1\", \"R2\"]}]}.",
            ));
        };
        let Some(groups) = obj.get("groups") else {
            return Err(bad(
                "The reliability structure must be an object with a `groups` list of {parts, k?} groups.",
                "Write {\"groups\": [{\"parts\": [\"R1\", \"R2\"]}]}.",
            ));
        };
        let Some(list) = groups.as_array() else {
            return Err(bad(
                "The reliability structure's `groups` must be a list of {parts, k?} groups.",
                "Write {\"groups\": [{\"parts\": [\"R1\", \"R2\"]}]}.",
            ));
        };
        let mut out = Vec::new();
        for (i, g) in list.iter().enumerate() {
            let n = i + 1;
            let Some(go) = g.as_object() else {
                return Err(bad(
                    format!("The reliability structure's group {n} must be an object with a `parts` list, got {g}."),
                    "Write the group as {\"parts\": [\"R1\", \"R2\"]} or {\"parts\": [\"R1\", \"R2\"], \"k\": 2}.",
                ));
            };
            let Some(parts_v) = go.get("parts") else {
                return Err(bad(
                    format!("The reliability structure's group {n} has no `parts` list."),
                    "Write the group as {\"parts\": [\"R1\", \"R2\"]}.",
                ));
            };
            let Some(parts_a) = parts_v.as_array() else {
                return Err(bad(
                    format!("The reliability structure's group {n} has a `parts` that is not a list of part ids."),
                    "List the part ids as strings: {\"parts\": [\"R1\", \"R2\"]}.",
                ));
            };
            let mut parts = Vec::new();
            for p in parts_a {
                let Some(s) = p.as_str().filter(|s| !s.trim().is_empty()) else {
                    return Err(bad(
                        format!("The reliability structure's group {n} has a `parts` entry that is not a part id: {p}."),
                        "List the part ids as strings: {\"parts\": [\"R1\", \"R2\"]}.",
                    ));
                };
                parts.push(s.to_string());
            }
            let k = match go.get("k") {
                None | Some(Value::Null) => parts.len(),
                Some(v) => match v.as_u64() {
                    Some(k) => k as usize,
                    None => {
                        return Err(bad(
                            format!("The reliability structure's group {n} has a `k` that is not a whole number from 1 up: {v}."),
                            "`k` is how many of the group's parts must fail, a whole number: 2 for a 2-of-3 group, or leave it out for a parallel group.",
                        ))
                    }
                },
            };
            out.push(Group { parts, k });
        }
        let s = Structure { groups: out };
        s.validate()?;
        Ok(s)
    }

    /// The checks that need no circuit: no empty group, no part named twice, `1 <= k <= parts.len()`.
    pub fn validate(&self) -> Result<(), Diag> {
        let mut seen: BTreeMap<&str, usize> = BTreeMap::new();
        for (gi, g) in self.groups.iter().enumerate() {
            let n = gi + 1;
            if g.parts.is_empty() {
                return Err(bad(
                    format!("The reliability structure's group {n} is empty; a group needs at least one part."),
                    "Add the parts that must fail together, or remove the group.",
                ));
            }
            for part in &g.parts {
                if part.trim().is_empty() {
                    return Err(bad(
                        format!("The reliability structure's group {n} has an empty part id."),
                        "Name a part of the circuit, for example \"R1\".",
                    ));
                }
                if let Some(&first) = seen.get(part.as_str()) {
                    let (message, fix) = if first == gi {
                        (
                            format!(
                                "The reliability structure names {part} twice in the group {}. A part is one block; name it once.",
                                bracket(&g.parts)
                            ),
                            format!("Remove one {part} entry from the group."),
                        )
                    } else {
                        (
                            format!("The reliability structure names {part} twice (in the group {} and in the group {n}). A part is one block; name it once.", first + 1),
                            format!("Remove {part} from one group, or merge the groups."),
                        )
                    };
                    return Err(bad(message, fix));
                }
                seen.insert(part.as_str(), gi);
            }
            if g.k == 0 {
                return Err(bad(
                    format!("A reliability group needs k from 1 up, got 0 (group {n})."),
                    "Use k = 1 for a series group, or leave k out for a parallel group.",
                ));
            }
            if g.k > g.parts.len() {
                return Err(bad(
                    format!(
                        "The reliability structure's group {} says k = {}, more than its {} parts. k is how many must fail for the group to fail, 1 to {}.",
                        bracket(&g.parts),
                        g.k,
                        g.parts.len(),
                        g.parts.len()
                    ),
                    "Lower k to the number of parts (parallel) or less, or add a part to the group.",
                ));
            }
        }
        Ok(())
    }
}

fn bad(message: impl Into<String>, fix: impl Into<String>) -> Diag {
    Diag::error(codes::E_PARAM, message, fix)
}

/// `[R1, R2]` for an error message.
fn bracket(parts: &[String]) -> String {
    format!("[{}]", parts.join(", "))
}

/// The failure probability of one group: the Poisson-binomial tail, the chance that at least `k` of its parts fail.
/// Parallel is `k = parts.len()` (the product), a series group is `k = 1` (`1 - product(1 - p)`).
pub fn group_p(ps: &[f64], k: usize) -> f64 {
    if ps.is_empty() || k == 0 {
        return 0.0;
    }
    let k = k.min(ps.len());
    if k == ps.len() {
        return ps.iter().product();
    }
    let dist = poisson_binomial(ps);
    dist[k..].iter().sum()
}

/// The failure probability of blocks in series: `1 - product(1 - P_block)`.
pub fn series_p(blocks: &[f64]) -> f64 {
    1.0 - blocks.iter().map(|p| 1.0 - p).product::<f64>()
}

/// The distribution of the number of failures among independent parts: `dist[j]` = P(exactly `j` fail).
fn poisson_binomial(ps: &[f64]) -> Vec<f64> {
    let mut dist = vec![1.0];
    for &p in ps {
        let mut next = vec![0.0; dist.len() + 1];
        for (j, d) in dist.iter().enumerate() {
            next[j] += d * (1.0 - p);
            next[j + 1] += d * p;
        }
        dist = next;
    }
    dist
}

/// `dP_group/dp_i` for a k-of-n group: the chance exactly `k - 1` of the other parts fail.
fn group_derivative(others: &[f64], k: usize) -> f64 {
    if k == 0 || k - 1 > others.len() {
        return 0.0;
    }
    poisson_binomial(others)[k - 1]
}

// ------------------------------------------------------------------------------------------------ the report types

/// One part's contribution: its summed counted rate at the reference and at the mission temperature, the Arrhenius
/// factor and its probability.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartProbability {
    pub part: String,
    pub kind: String,
    /// The temperature the part's rate is scaled to, degC (the reference when no temperature is modelled).
    #[serde(default)]
    pub temperature: f64,
    /// `exp((Ea / k) * (1/T_ref - 1/T))`; exactly 1 at the reference and 1 when the kind has no `Ea` (or `Ea = 0`).
    #[serde(default)]
    pub acceleration_factor: f64,
    /// The part's counted rate in FIT at the table's reference: `fit * sum(share of its counted rows)`.
    #[serde(default)]
    pub lambda_fit_ref: f64,
    /// The same rate with the Arrhenius factor: `lambda_fit_ref * acceleration_factor`.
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

/// One group of the structure echo: its parts, its `k` (always written out) and the group's failure probability.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupProbability {
    pub parts: Vec<String>,
    /// How many of the parts must fail for the group to fail; `k == parts.len()` for a parallel group.
    pub k: usize,
    pub p_fail: f64,
}

/// The structure echo of the probability block: the groups in declaration order and the unnamed parts in circuit order.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructureReport {
    pub groups: Vec<GroupProbability>,
    /// The parts no group names, in circuit order; each is a one-part series block.
    pub series: Vec<String>,
}

/// One part's Birnbaum importance, ranked.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Importance {
    pub part: String,
    /// 1-based rank by `birnbaum` descending, ties by part id.
    pub rank: usize,
    /// `dP_system / dp_part`, the system sensitivity at the computed point.
    pub birnbaum: f64,
    /// `lambdaFit / sum(lambdaFit)` at the part's temperature (0 when the sum is 0); context, not a share of `pFail`.
    pub rate_share: f64,
}

/// What one probability call models beyond the mission time: the mission temperature (when the caller set one), the
/// declared input bracket factor and the declared structure.
#[derive(Clone, Debug, PartialEq)]
pub struct ProbabilityOptions {
    /// The mission time, hours.
    pub mission_hours: f64,
    /// The mission temperature (degC) the caller declared; `None` resolves per part from its own model temperature, else
    /// the circuit temperature, else the table's reference.
    pub temperature: Option<f64>,
    /// The declared input bracket factor: 1 (the default) is off; over 1 scales every rate by 1/spread and by spread.
    pub rate_spread: f64,
    /// The declared reliability structure; `None` is the flat series model.
    pub structure: Option<Structure>,
}

impl Default for ProbabilityOptions {
    fn default() -> ProbabilityOptions {
        ProbabilityOptions { mission_hours: 0.0, temperature: None, rate_spread: 1.0, structure: None }
    }
}

/// The first-order failure probability of one FMEA result over a mission time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbabilityReport {
    /// The mission time the probabilities use, hours.
    pub mission_hours: f64,
    /// The mission temperature the caller declared, when it did.
    #[serde(default)]
    pub temperature: Option<f64>,
    /// The table's fit reference, degC (40 for the built-in table).
    #[serde(default = "default_reference")]
    pub reference_c: f64,
    /// The declared input bracket factor, 1 = off.
    #[serde(default = "default_spread")]
    pub rate_spread: f64,
    /// One entry per part that resolves to failure modes and a known rate, in circuit order, `lambda 0` included.
    pub parts: Vec<PartProbability>,
    /// The system rate in FIT: the sum of the part rates at the mission temperature.
    pub lambda_fit: f64,
    /// The system probability: the structure's figure when one is declared, else `1 - exp(-lambda_fit * T * 1e-9)`.
    pub p_fail: f64,
    /// The flat series figure `1 - product(1 - P_i)`, for comparison; present only with a declared structure.
    #[serde(default)]
    pub p_fail_series: Option<f64>,
    /// The bracket's low rate: `lambda_fit / rate_spread`; present only when `rate_spread > 1`.
    #[serde(default)]
    pub lambda_fit_low: Option<f64>,
    /// The bracket's high rate: `lambda_fit * rate_spread`; present only when `rate_spread > 1`.
    #[serde(default)]
    pub lambda_fit_high: Option<f64>,
    /// The system figure at every part's rate divided by `rate_spread`; present only when `rate_spread > 1`.
    #[serde(default)]
    pub p_fail_low: Option<f64>,
    /// The system figure at every part's rate multiplied by `rate_spread`; present only when `rate_spread > 1`.
    #[serde(default)]
    pub p_fail_high: Option<f64>,
    /// The structure echo; `None` without a declared structure.
    #[serde(default)]
    pub structure: Option<StructureReport>,
    /// Every part's Birnbaum importance, ranked by importance (ties by part id).
    #[serde(default)]
    pub importance: Vec<Importance>,
    /// The counted rows (severity 2 and 3).
    pub counted: CountedRows,
    /// The rows that are not counted, split by severity.
    pub not_counted: NotCountedRows,
    /// Parts with failure modes but no rate (an own `fm` list without a `fit` note): left out of the sum, named here.
    pub no_rate: Vec<String>,
}

fn default_reference() -> f64 {
    FIT_REFERENCE_C
}

fn default_spread() -> f64 {
    1.0
}

impl ProbabilityReport {
    /// The `probability` block of the tool JSON. Numbers are fractions, not percent. The bracket keys appear only when
    /// `rateSpread` is over 1 and `structure`/`pFailSeries` only with a declared structure, so a run without either is
    /// the E4 block plus the temperature and importance keys.
    pub fn json(&self) -> Value {
        let mut out = json!({
            "missionHours": num(self.mission_hours),
            "referenceC": num(self.reference_c),
            "part": self.parts.iter().map(|p| json!({
                "part": p.part, "kind": p.kind,
                "temperature": num(p.temperature),
                "accelerationFactor": num(p.acceleration_factor),
                "lambdaFitRef": num(p.lambda_fit_ref),
                "lambdaFit": num(p.lambda_fit),
                "pFail": num(p.p_fail),
            })).collect::<Vec<_>>(),
            "lambdaFit": num(self.lambda_fit),
            "pFail": num(self.p_fail),
            "importance": self.importance.iter().map(|i| json!({
                "part": i.part, "rank": i.rank, "birnbaum": num(i.birnbaum), "rateShare": num(i.rate_share),
            })).collect::<Vec<_>>(),
            "system": {"parts": self.parts.len(), "lambdaFit": num(self.lambda_fit), "pFail": num(self.p_fail)},
            "noRate": self.no_rate,
        });
        if let Some(t) = self.temperature {
            out["temperature"] = num(t);
        }
        if self.rate_spread > 1.0 {
            out["rateSpread"] = num(self.rate_spread);
            if let Some(v) = self.lambda_fit_low {
                out["lambdaFitLow"] = num(v);
            }
            if let Some(v) = self.lambda_fit_high {
                out["lambdaFitHigh"] = num(v);
            }
            if let Some(v) = self.p_fail_low {
                out["pFailLow"] = num(v);
            }
            if let Some(v) = self.p_fail_high {
                out["pFailHigh"] = num(v);
            }
        }
        if let Some(s) = &self.structure {
            out["pFailSeries"] = num(self.p_fail_series.unwrap_or(0.0));
            out["structure"] = json!({
                "groups": s.groups.iter().map(|g| json!({"parts": g.parts, "k": g.k, "pFail": num(g.p_fail)})).collect::<Vec<_>>(),
                "series": s.series,
            });
        }
        out
    }
}

fn num(v: f64) -> Value {
    if v.is_finite() {
        json!(v)
    } else {
        Value::Null
    }
}

// ------------------------------------------------------------------------------------------------ the estimate

/// Build the probability of one FMEA result with E4's flat series model: `rows` are the fault rows of the run (the full
/// plan: a mission time refuses `maxFaults`), `resolved` the parts with their real rate (never the rows' 1.0 ordering
/// fallback), and `mission_hours` the mission time. Every part resolves to the table's reference temperature.
pub fn from_rows(rows: &[FmeaRow], resolved: &[PartModes], mission_hours: f64) -> ProbabilityReport {
    from_rows_with(rows, resolved, &ProbabilityOptions { mission_hours, ..Default::default() })
}

/// Build the probability of one FMEA result: the counted rate per part, the Arrhenius factor at the part's temperature,
/// the declared structure, the input bracket and the Birnbaum importance.
///
/// A part is in `parts` when it resolves to failure modes and has a rate: its counted rows' shares are summed and
/// multiplied by the rate. A part with modes but no rate is left out and named in `no_rate`. A part with no failure
/// data has no rows and no probability; a part with `fit: 0` keeps `lambda 0` and `P 0`.
pub fn from_rows_with(rows: &[FmeaRow], resolved: &[PartModes], options: &ProbabilityOptions) -> ProbabilityReport {
    let reference_c = fit_reference_c();
    let mission_hours = options.mission_hours;
    let spread = if options.rate_spread.is_finite() && options.rate_spread > 1.0 { options.rate_spread } else { 1.0 };
    let mut counted = CountedRows::default();
    let mut not_counted = NotCountedRows::default();
    // shares of the counted rows per part, in one pass over the rows
    let mut shares: BTreeMap<&str, f64> = BTreeMap::new();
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
        let lambda_fit_ref = fit * share;
        let temperature = options.temperature.or(pm.temperature).unwrap_or(reference_c);
        let acceleration_factor = acceleration(pm.ea.unwrap_or(0.0), temperature, reference_c);
        let lambda_fit = lambda_fit_ref * acceleration_factor;
        parts.push(PartProbability {
            part: pm.part.clone(),
            kind: pm.kind.clone(),
            temperature,
            acceleration_factor,
            lambda_fit_ref,
            lambda_fit,
            p_fail: p_fail(lambda_fit, mission_hours),
        });
    }
    let lambda_fit: f64 = parts.iter().map(|p| p.lambda_fit).sum();
    let ps: Vec<(String, f64)> = parts.iter().map(|p| (p.part.clone(), p.p_fail)).collect();
    let (structure, system_p, importance_map) = match &options.structure {
        Some(s) => {
            let (report, figure, map) = evaluate(s, &ps);
            (Some(report), figure, map)
        }
        // the sum form of the series product: 1 - product(1 - P_i) = 1 - exp(-sum(lambda) * T * 1e-9)
        None => (None, p_fail(lambda_fit, mission_hours), series_importance(&ps)),
    };
    let p_fail_series = if options.structure.is_some() {
        Some(series_p(&parts.iter().map(|p| p.p_fail).collect::<Vec<_>>()))
    } else {
        None
    };
    let (lambda_fit_low, lambda_fit_high, p_fail_low, p_fail_high) = if spread > 1.0 {
        let low: Vec<(String, f64)> = parts
            .iter()
            .map(|p| (p.part.clone(), p_fail(p.lambda_fit_ref * p.acceleration_factor / spread, mission_hours)))
            .collect();
        let high: Vec<(String, f64)> = parts
            .iter()
            .map(|p| (p.part.clone(), p_fail(p.lambda_fit_ref * p.acceleration_factor * spread, mission_hours)))
            .collect();
        let low_figure = match &options.structure {
            Some(s) => evaluate(s, &low).1,
            None => series_p(&low.iter().map(|(_, p)| *p).collect::<Vec<_>>()),
        };
        let high_figure = match &options.structure {
            Some(s) => evaluate(s, &high).1,
            None => series_p(&high.iter().map(|(_, p)| *p).collect::<Vec<_>>()),
        };
        (Some(lambda_fit / spread), Some(lambda_fit * spread), Some(low_figure), Some(high_figure))
    } else {
        (None, None, None, None)
    };
    let importance = rank_importance(&importance_map, &parts);
    ProbabilityReport {
        mission_hours,
        temperature: options.temperature,
        reference_c,
        rate_spread: spread,
        parts,
        lambda_fit,
        p_fail: system_p,
        p_fail_series,
        lambda_fit_low,
        lambda_fit_high,
        p_fail_low,
        p_fail_high,
        structure,
        importance,
        counted,
        not_counted,
        no_rate,
    }
}

/// The structure's figure, its JSON echo and every part's Birnbaum importance. `ps` is the part probabilities in circuit
/// order; a named part must be in it (the engine refuses a structure naming a part without a probability).
fn evaluate(structure: &Structure, ps: &[(String, f64)]) -> (StructureReport, f64, BTreeMap<String, f64>) {
    let p_of = |name: &str| ps.iter().find(|(p, _)| p == name).map_or(0.0, |(_, p)| *p);
    let mut groups = Vec::new();
    let mut group_ps = Vec::new();
    let mut named: BTreeSet<&str> = BTreeSet::new();
    for g in &structure.groups {
        let values: Vec<f64> = g.parts.iter().map(|n| p_of(n)).collect();
        let pg = group_p(&values, g.k);
        groups.push(GroupProbability { parts: g.parts.clone(), k: g.k, p_fail: pg });
        group_ps.push(pg);
        for n in &g.parts {
            named.insert(n.as_str());
        }
    }
    let series: Vec<String> = ps.iter().filter(|(n, _)| !named.contains(n.as_str())).map(|(n, _)| n.clone()).collect();
    let series_ps: Vec<f64> = series.iter().map(|n| p_of(n)).collect();
    let mut blocks: Vec<f64> = group_ps.clone();
    blocks.extend(&series_ps);
    let p_system = series_p(&blocks);
    let rels: Vec<f64> = blocks.iter().map(|b| 1.0 - b).collect();
    let mut importance = BTreeMap::new();
    for (gi, g) in structure.groups.iter().enumerate() {
        let others_rel = other_blocks_rel(&rels, gi);
        let values: Vec<f64> = g.parts.iter().map(|n| p_of(n)).collect();
        for (i, n) in g.parts.iter().enumerate() {
            let others: Vec<f64> = values.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, p)| *p).collect();
            importance.insert(n.clone(), others_rel * group_derivative(&others, g.k));
        }
    }
    for (si, n) in series.iter().enumerate() {
        let idx = group_ps.len() + si;
        importance.insert(n.clone(), other_blocks_rel(&rels, idx));
    }
    (StructureReport { groups, series }, p_system, importance)
}

/// The product of every block's reliability but one (recomputed rather than divided when the removed one is 0).
fn other_blocks_rel(rels: &[f64], skip: usize) -> f64 {
    rels.iter().enumerate().filter(|(i, _)| *i != skip).map(|(_, r)| *r).product()
}

/// Birnbaum importance under the flat series model: `dP/dp_i = product over j != i of (1 - p_j)`.
fn series_importance(ps: &[(String, f64)]) -> BTreeMap<String, f64> {
    let mut out = BTreeMap::new();
    for (i, (name, _)) in ps.iter().enumerate() {
        let product = ps.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, (_, p))| 1.0 - p).product::<f64>();
        out.insert(name.clone(), product);
    }
    out
}

/// Every part ranked by Birnbaum importance, descending, ties by part id; `rateShare` is `lambdaFit / sum(lambdaFit)`.
fn rank_importance(importance: &BTreeMap<String, f64>, parts: &[PartProbability]) -> Vec<Importance> {
    let total: f64 = parts.iter().map(|p| p.lambda_fit).sum();
    let mut rows: Vec<(&String, f64)> = importance.iter().map(|(k, v)| (k, *v)).collect();
    rows.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    rows.iter()
        .enumerate()
        .map(|(i, (part, birnbaum))| {
            let lambda = parts.iter().find(|p| &p.part == *part).map_or(0.0, |p| p.lambda_fit);
            Importance { part: (*part).clone(), rank: i + 1, birnbaum: *birnbaum, rate_share: if total > 0.0 { lambda / total } else { 0.0 } }
        })
        .collect()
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
            ea: Some(0.3),
            temperature: None,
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

    /// The group closed forms at p = 1 - e^-0.1: parallel 2 = p^2, parallel 3 = p^3, 2-of-3 = 3p^2(1-p)+p^3,
    /// 3-of-5 = 10p^3(1-p)^2 + 5p^4(1-p) + p^5, and a k = 1 group is the series product.
    #[test]
    fn the_group_closed_forms() {
        let p = p_fail(1000.0, 1e5);
        assert!((group_p(&[p, p], 2) - 0.009055917006062723).abs() < 1e-15);
        assert!((group_p(&[p, p, p], 3) - 0.0008617844443489919).abs() < 1e-15);
        assert!((group_p(&[p, p, p], 2) - 0.025444182129490185).abs() < 1e-15);
        assert!((group_p(&[p; 5], 3) - 0.007434525441610321).abs() < 1e-15);
        assert!((group_p(&[p, p, p], 1) - 0.25918177931828223).abs() < 1e-15);
        assert!((series_p(&[p, p * p]) - 0.10335671452575412).abs() < 1e-15);
    }

    /// The Arrhenius factor: exactly 1 at the reference, the two class factors at 55 C, and 1 for Ea = 0.
    #[test]
    fn the_arrhenius_factor() {
        assert_eq!(acceleration(0.3, 40.0, 40.0), 1.0);
        assert_eq!(acceleration(0.7, 40.0, 40.0), 1.0);
        assert!((acceleration(0.3, 55.0, 40.0) - 1.6622577361115798).abs() < 1e-12);
        assert!((acceleration(0.7, 85.0, 40.0) - 26.030518959803985).abs() < 1e-10);
        assert_eq!(acceleration(0.0, 200.0, 40.0), 1.0);
    }

    /// The Birnbaum closed forms: two in series is 1 - p; a parallel pair is p; 2-of-3 is 2p(1-p); 3-of-5 is
    /// 6p^2(1-p)^2; a single part in series with a parallel pair is 1 - p^2, each pair part (1-p)p.
    #[test]
    fn the_birnbaum_closed_forms() {
        let p = p_fail(1000.0, 1e5);
        let series = Structure { groups: vec![Group { parts: vec!["R1".into(), "R2".into()], k: 1 }] };
        let ps = vec![("R1".to_string(), p), ("R2".to_string(), p)];
        let (_, _, imp) = evaluate(&series, &ps);
        assert!((imp["R1"] - (1.0 - p)).abs() < 1e-15);
        let parallel = Structure { groups: vec![Group { parts: vec!["R1".into(), "R2".into()], k: 2 }] };
        let (_, _, imp) = evaluate(&parallel, &ps);
        assert!((imp["R1"] - p).abs() < 1e-15);
        let two_of_three = Structure { groups: vec![Group { parts: vec!["R1".into(), "R2".into(), "R3".into()], k: 2 }] };
        let ps3 = vec![("R1".to_string(), p), ("R2".to_string(), p), ("R3".to_string(), p)];
        let (_, _, imp) = evaluate(&two_of_three, &ps3);
        assert!((imp["R1"] - 2.0 * p * (1.0 - p)).abs() < 1e-15);
        let three_of_five = Structure { groups: vec![Group { parts: ["R1", "R2", "R3", "R4", "R5"].iter().map(|s| s.to_string()).collect(), k: 3 }] };
        let ps5: Vec<(String, f64)> = ["R1", "R2", "R3", "R4", "R5"].iter().map(|s| (s.to_string(), p)).collect();
        let (_, _, imp) = evaluate(&three_of_five, &ps5);
        assert!((imp["R1"] - 6.0 * p * p * (1.0 - p) * (1.0 - p)).abs() < 1e-15);
        let mixed = Structure { groups: vec![Group { parts: vec!["R1".into(), "R2".into()], k: 2 }] };
        let ps3 = vec![("R1".to_string(), p), ("R2".to_string(), p), ("R3".to_string(), p)];
        let (report, figure, imp) = evaluate(&mixed, &ps3);
        assert!((figure - 0.10335671452575412).abs() < 1e-15, "1-(1-p^2)(1-p): {figure}");
        assert_eq!(report.series, vec!["R3".to_string()]);
        assert!((imp["R1"] - (1.0 - p) * p).abs() < 1e-15);
        assert!((imp["R3"] - (1.0 - p * p)).abs() < 1e-15);
    }

    /// The parser: an omitted k is parallel; a part twice, k over n, k = 0, an empty group and a bad shape are refused
    /// with `E_PARAM` and a fix.
    #[test]
    fn the_structure_parser_refuses_the_bad_declarations() {
        let ok = Structure::from_json(&json!({"groups": [{"parts": ["R1", "R2"]}, {"parts": ["R3", "R4", "R5"], "k": 2}]}))
            .unwrap_or_else(|d| panic!("a valid structure must parse: {d:?}"));
        assert_eq!((ok.groups[0].parts.len(), ok.groups[0].k), (2, 2));
        assert_eq!((ok.groups[1].parts.len(), ok.groups[1].k), (3, 2));
        assert!(Structure::from_json(&json!({"groups": []})).is_ok(), "the empty structure is the declared series model");
        for bad in [
            json!({}),
            json!({"groups": 5}),
            json!({"groups": [{"k": 1}]}),
            json!({"groups": [{"parts": []}]}),
            json!({"groups": [{"parts": ["R1", "R1"]}]}),
            json!({"groups": [{"parts": ["R1", "R2"], "k": 3}]}),
            json!({"groups": [{"parts": ["R1"], "k": 0}]}),
        ] {
            let d = Structure::from_json(&bad).expect_err("the structure must be refused");
            assert_eq!(d.code, codes::E_PARAM, "{bad}: {d:?}");
            assert!(!d.message.trim().is_empty() && !d.fix.trim().is_empty(), "{bad}: {d:?}");
        }
    }
}
