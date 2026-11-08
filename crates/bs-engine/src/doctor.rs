//! The convergence doctor. A run that stops with E_NEWTON, E_SINGULAR or E_TIMESTEP is retried with a fixed ladder of
//! settings, the first that works is used, and the result carries one W_CONVERGENCE_AIDS note saying which one worked,
//! what it changed, which part is the likely cause and what to set to run that way from the start (`Diag::apply`).
//!
//! The ladder only ever runs after a failure, so a run that converges takes exactly the steps it took before.
//!
//! Rungs, in order (a rung does not carry over to the next one except where it says so):
//! 1. a patient DC solve and more Newton iterations (gmin stepping, source stepping and pseudo-transient continuation
//!    with finer increments: the operating-point solver always runs those three, this lets them run longer),
//! 2. gmin 1e-9 S, then 1e-7 S (the conductance that holds a net with no DC path to ground, and the floor of gmin stepping),
//! 3. Gear (the engine's backward Euler: first order, strongly damped),
//! 4. a maximum step ten times smaller,
//! 5. Gear with the smaller step, then that with gmin 1e-9 S and the patient solve.
//!
//! The first two rungs act on the operating point and on Newton; the rest on the transient only.

use crate::analysis::{Method, SimOptions};
use crate::circuit::Circuit;
use crate::diag::{codes, eng, Diag};
use serde_json::{json, Value};

/// One setting change to try.
pub struct Rung {
    /// Plain words for the settings, "Gear integration and a maximum step of 20 ns".
    pub words: String,
    pub opts: SimOptions,
    pub max_step: f64,
    /// What to write into `sim.simulate` to run this way from the start (null: nothing to set, it is automatic).
    pub apply: Value,
}

/// A failure the ladder can help with: Newton did not converge, the matrix was singular, or the step collapsed.
pub fn is_convergence_failure(ds: &[Diag]) -> bool {
    ds.iter().find(|d| d.is_error()).is_some_and(|d| matches!(d.code.as_str(), codes::E_NEWTON | codes::E_SINGULAR | codes::E_TIMESTEP))
}

/// The ladder for a run with settings `o` and maximum step `ms` (ignored for a DC point, `tran` false).
pub fn rungs(o: &SimOptions, ms: f64, tran: bool) -> Vec<Rung> {
    let mut v = Vec::new();
    let more = |o: &SimOptions| {
        let mut p = o.clone();
        p.patient = true;
        p.itl_dc = o.itl_dc.max(400);
        p.itl_tran = o.itl_tran.max(100);
        p
    };
    let with_gmin = |o: &SimOptions, g: f64| {
        let mut p = o.clone();
        p.gmin = o.gmin.max(g);
        p
    };
    v.push(Rung { words: "a slower, finer DC solve and more Newton iterations".into(), opts: more(o), max_step: ms, apply: Value::Null });
    for g in [1e-9, 1e-7] {
        if o.gmin < g {
            v.push(Rung { words: format!("a gmin of {} (the conductance that holds a net with no DC path to ground)", eng(g, "S")), opts: with_gmin(&more(o), g), max_step: ms, apply: json!({ "gmin": g }) });
        }
    }
    if tran {
        let small = ms / 10.0;
        let gear = |mut p: SimOptions| {
            p.method = Method::Euler;
            p
        };
        let euler_already = o.method == Method::Euler;
        if !euler_already {
            v.push(Rung { words: "Gear integration (first order, strongly damped)".into(), opts: gear(more(o)), max_step: ms, apply: json!({ "method": "gear" }) });
        }
        v.push(Rung { words: format!("a maximum step of {}", eng(small, "s")), opts: more(o), max_step: small, apply: json!({ "maxStep": small }) });
        if !euler_already {
            v.push(Rung { words: format!("Gear integration and a maximum step of {}", eng(small, "s")), opts: gear(more(o)), max_step: small, apply: json!({ "method": "gear", "maxStep": small }) });
        }
        let g = o.gmin.max(1e-9);
        v.push(Rung {
            words: format!("{}a maximum step of {} and gmin of {}", if euler_already { "" } else { "Gear integration, " }, eng(small, "s"), eng(g, "S")),
            opts: gear(with_gmin(&more(o), g)),
            max_step: small,
            apply: if euler_already { json!({ "maxStep": small, "gmin": g }) } else { json!({ "method": "gear", "maxStep": small, "gmin": g }) },
        });
    }
    v
}

/// Parts likely to cause the trouble, from their values: a switch that flips in no voltage range, a source edge of zero time.
pub fn suspects(c: &Circuit) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for p in &c.parts {
        match p.kind.as_str() {
            "vswitch" if (p.num("von", 1.0) - p.num("voff", 0.0)).abs() < 0.01 => out.push((
                p.id.clone(),
                format!("{} switches over a control range of only {}: widen von and voff.", p.id, eng((p.num("von", 1.0) - p.num("voff", 0.0)).abs(), "V")),
            )),
            "vpulse" | "vsquare" if (p.has("rise") && p.num("rise", 1.0) <= 0.0) || (p.has("fall") && p.num("fall", 1.0) <= 0.0) => {
                out.push((p.id.clone(), format!("{} has a rise or fall time of 0 s: give it a real edge, for example 1 ns.", p.id)))
            }
            _ => {}
        }
    }
    out
}

/// The note on a run the ladder rescued.
pub fn success(c: &Circuit, first: &[Diag], r: &Rung, _ms: f64) -> Diag {
    note(c, first, &r.words, &r.apply)
}

/// The same note from the words and the setup change alone (the live view builds its own rungs).
pub fn note(c: &Circuit, first: &[Diag], words: &str, apply: &Value) -> Diag {
    let f = first.iter().find(|d| d.is_error()).cloned().unwrap_or_else(|| first[0].clone());
    let why = f.message.trim_end_matches('.').to_string();
    let mut parts: Vec<String> = f.parts.clone();
    let sus = suspects(c);
    let named = sus.iter().find(|(id, _)| parts.contains(id)).or_else(|| sus.first());
    let cause = named.map(|(id, s)| {
        if !parts.contains(id) {
            parts.push(id.clone());
        }
        format!(" Likely cause: {s}")
    });
    let settings = match apply {
        Value::Null => "These settings are automatic and are not saved in the circuit.".to_string(),
        _ => format!("To run this way from the start, press Fix convergence (it writes {} into the simulate setup).", describe_apply(apply)),
    };
    let mut d = Diag::warning(
        codes::W_CONVERGENCE_AIDS,
        format!("The first run stopped ({why}). Simulate ran it again with {words} and that converged. The result shown is from that second run.{}", cause.unwrap_or_default()),
        settings,
    )
    .with_parts(parts)
    .with_at(f.at.clone());
    d.time = f.time;
    if !apply.is_null() {
        d = d.with_apply(apply.clone());
    }
    d
}

/// The note on a run the ladder could not rescue.
pub fn failure(c: &Circuit, first: &[Diag], tried: &[String]) -> Diag {
    let cause = suspects(c).first().map(|(_, s)| format!(" Likely cause: {s}")).unwrap_or_default();
    let mut d = Diag::warning(
        codes::W_CONVERGENCE_AIDS,
        format!("Simulate also tried {} and none of them converged.{cause}", tried.join(", then ")),
        "Fix the part the first error names, or give the nodes it touches a series resistor or a DC path to ground.",
    );
    if let Some(f) = first.iter().find(|d| d.is_error()) {
        d.parts = f.parts.clone();
        d.at = f.at.clone();
        d.time = f.time;
    }
    d
}

fn describe_apply(a: &Value) -> String {
    let Some(m) = a.as_object() else { return String::new() };
    m.iter()
        .map(|(k, v)| match (k.as_str(), v) {
            ("method", Value::String(s)) => format!("method {s}"),
            ("maxStep", v) => format!("maximum step {}", eng(v.as_f64().unwrap_or(0.0), "s")),
            ("gmin", v) => format!("gmin {}", eng(v.as_f64().unwrap_or(0.0), "S")),
            (k, v) => format!("{k} {v}"),
        })
        .collect::<Vec<_>>()
        .join(", ")
}
