//! DC transfer function analysis (ngspice `.tf`).
//!
//! For an input source and an output node, at the DC operating point:
//!
//! * `gain`: the small-signal transfer V(out)/V(source) for a voltage source (V(out)/I(source), a transimpedance, for
//!   a current source);
//! * `input_impedance`: the resistance seen by the source. A voltage source is driven with 1 V and the branch current
//!   read back (V/I); a current source is driven with 1 A and the voltage across it read (V/I). For a source with its
//!   own series resistance (`rs`, a battery's `r`) that resistance is part of the number. An insulated input (a MOS
//!   gate, a VCVS control pin) draws no DC current and its resistance is infinite, never an error.
//! * `output_impedance`: the resistance at the output node with every independent source zeroed: a 1 A probe into
//!   `out` (and out of the reference when one is named), V/I. Dependent sources stay live: an ideal op-amp still sets
//!   the output impedance through its feedback.
//!
//! The circuit is linearised at the operating point ([`Engine::linearize`](crate::engine::Engine::linearize));
//! independent sources are zeroed in that matrix already (a voltage source is a short, a current source an open), so
//! one LU factor of G serves both solves: the source drive gives gain and input impedance together, the output probe
//! gives the output impedance. This is ngspice's definition of `.tf` (SPICE2 `TF`).
//!
//! The output is a net (or a net pair). A part current such as `I(V1)` - which ngspice's `.tf` also accepts as its
//! output variable - is refused with `E_PARAM`: a `.tf` reports a voltage ratio and an impedance at a net pair, and
//! the DC sensitivity analysis is the one that takes a part current.
//!
//! The result is [`TfResult`], serialised snake_case like the other analyses: `output`, `source`, `transfer`, `gain`,
//! `input_impedance`, `output_impedance`, `v_out`, `diags`. `v_out` is V(out,ref) at the operating point (the DC bias,
//! not the small-signal gain); an infinite `input_impedance` serialises as JSON `null`, the only non-finite number the
//! result carries.
use crate::analysis::SimOptions;
use crate::circuit::Circuit;
use crate::diag::{codes, Diag};
use crate::matrix::Lu;
use serde::{Deserialize, Serialize};

/// Result of a `.tf` analysis.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TfResult {
    /// "V(OUT)" or "V(OUT,REF)".
    pub output: String,
    /// The input source id.
    pub source: String,
    /// "V(OUT)/V(V1)" (voltage gain) or "V(OUT)/I(I1)" (transimpedance).
    pub transfer: String,
    /// V(out)/V(source), or V(out)/I(source) for a current source.
    pub gain: f64,
    /// Resistance seen by the source, ohm; infinite when the input draws no DC current (a MOS gate, a VCVS control
    /// pin), which the JSON carries as `null`.
    pub input_impedance: f64,
    /// Resistance at the output node with the sources zeroed, ohm.
    pub output_impedance: f64,
    /// V(out,ref) at the operating point, V.
    pub v_out: f64,
    #[serde(default)]
    pub diags: Vec<Diag>,
}

/// A source a `.tf` can drive the circuit from: the independent sources of the AC and noise analyses (a battery too).
fn is_independent_source(kind: &str) -> bool {
    matches!(kind, "vdc" | "vsin" | "vpulse" | "vpwl" | "vfunc" | "vsquare" | "idc" | "isin" | "ifunc" | "battery")
}

/// The `(...)` of a part current `I(V1)`, case-insensitively; None when the text is not that form. ngspice's `.tf`
/// takes it as its output variable, so it is recognised here to refuse it as a part current and not as a net.
fn part_current(s: &str) -> Option<&str> {
    let t = s.trim();
    let b = t.as_bytes();
    if b.len() >= 3 && (b[0] == b'I' || b[0] == b'i') && b[1] == b'(' && t.ends_with(')') {
        Some(t[2..t.len() - 1].trim())
    } else {
        None
    }
}

/// DC transfer function from `source` to `output` ("OUT", "V(OUT)" or "V(OUT,REF)"), at the operating point.
///
/// `Err` is one or more [`Diag`]s: a source that is missing, bypassed or not an independent source, an output net that
/// does not exist or is the reference itself, an operating point that does not solve, or a singular small-signal
/// matrix.
pub fn tf(c: &Circuit, output: &str, source: &str, o: &SimOptions) -> Result<TfResult, Vec<Diag>> {
    let bad = |m: String, fix: &str| vec![Diag::error(codes::E_PARAM, m, fix.to_string())];
    if output.trim().is_empty() {
        return Err(bad("No transfer-function output net is chosen.".into(), "Name the output net (for example --output OUT, or V(OUT,REF) for a difference)."));
    }
    if let Some(id) = part_current(output) {
        return Err(bad(
            format!("Transfer-function output {output} is a part current, not a net."),
            &format!("Name the output net (for example --output OUT, or V(OUT,REF) for a difference). The DC sensitivity analysis takes a part current: bspice sens --output I({id})."),
        ));
    }
    if source.trim().is_empty() {
        return Err(bad("No transfer-function input source is chosen.".into(), "Name the input source (for example --source V1), or set sim.tf.source in the .bsc file."));
    }
    let Some(si) = c.part_index(source) else {
        if let Some(why) = crate::circuit::bypass_reason(c, source) {
            return Err(bad(format!("Transfer-function input source {why}, so it is not in the simulated circuit."), "Put the source back in the circuit, or name another one."));
        }
        return Err(bad(format!("Transfer-function input source {source} is not in the circuit."), "Name the input source by its id, for example V1."));
    };
    let kind = c.parts[si].kind.as_str();
    if !is_independent_source(kind) {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            format!("Transfer-function input source {source} is a {kind}, not an independent source."),
            "Pick a vdc, vsin, idc or isin part as the input source.",
        )
        .with_parts([source.to_string()])]);
    }
    let (on, oref) = crate::noise::split_output_in(c, output);
    let Some(out_n) = crate::noise::net_index(c, &on) else {
        return Err(bad(format!("There is no net {on} in the circuit for the transfer-function output."), "Label the output net and name it, for example OUT."));
    };
    let ref_n = match &oref {
        Some(r) => crate::noise::net_index(c, r).ok_or_else(|| bad(format!("There is no net {r} in the circuit for the transfer-function reference."), "Name a labelled net, or leave it out for ground."))?,
        None => 0,
    };
    if out_n == ref_n {
        return Err(bad(format!("The transfer-function output {} is the reference node itself.", c.nets[out_n].name), "Pick an output net other than ground or the reference."));
    }
    let mut e = crate::analysis::engine_for(c, o)?;
    e.op().map_err(|d| vec![d])?;
    // the DC bias at the output (the operating point's V(out) - V(ref), not the small-signal gain)
    let v_out = {
        let v = e.node_v();
        v[out_n] - v[ref_n]
    };
    let (g, _c) = e.linearize().map_err(|d| vec![d])?;
    let n = e.n_unknowns();
    let br = e.devs[si].branch();
    let (pa, pb) = (c.parts[si].nets[0], c.parts[si].nets[1]);
    let mut diags = std::mem::take(&mut e.diags);
    let target = if ref_n == 0 { format!("V({})", c.nets[out_n].name) } else { format!("V({},{})", c.nets[out_n].name, c.nets[ref_n].name) };
    let singular = || {
        vec![Diag::error(
            codes::E_SINGULAR,
            format!("The transfer function from {source} to {target} could not be computed: the small-signal matrix is singular at the operating point."),
            "Look for a floating net or a loop of voltage sources; if the operating point needed a shunt to ground (W_GMIN_SHUNT), the node that needed it has no DC path.",
        )
        .with_parts([source.to_string()])]
    };
    let mut lu: Lu<f64> = Lu::new(n, e.pattern());
    lu.factor(&g).map_err(|_| singular())?;
    let mut b = vec![0.0f64; n + 1];
    // 1) the source's unit drive: the output is the gain; the source's branch current (voltage source) or the
    //    voltage across it (current source) is the input impedance
    let (gain, input_impedance) = match br {
        Some(k) => {
            b[k] = 1.0;
            lu.solve(&mut b);
            let i = b[k];
            if !i.is_finite() {
                return Err(vec![Diag::error(
                    codes::E_NUMERIC,
                    format!("The input resistance could not be computed: the branch current with a 1 V drive is {i} A, which is not a finite number."),
                    "Check the circuit for parts with extreme values (a huge or tiny resistance) and run the operating point first.",
                )
                .with_parts([source.to_string()])]);
            }
            // an insulated input (a MOS gate, a VCVS control pin) draws no DC current: the resistance is infinite,
            // which is the answer, not a failed analysis (ngspice prints its 1e20 there)
            (b[out_n] - b[ref_n], if i == 0.0 { f64::INFINITY } else { -1.0 / i })
        }
        None => {
            // a current source drives 1 A out of its + pin into the circuit
            b[pa] += 1.0;
            if pb != 0 {
                b[pb] -= 1.0;
            }
            lu.solve(&mut b);
            (b[out_n] - b[ref_n], b[pa] - if pb == 0 { 0.0 } else { b[pb] })
        }
    };
    // 2) the sources zeroed (they are in G) and 1 A into the output node, out of the reference: V/I = Rout
    b.iter_mut().for_each(|v| *v = 0.0);
    b[out_n] += 1.0;
    if ref_n != 0 {
        b[ref_n] -= 1.0;
    }
    lu.solve(&mut b);
    let output_impedance = b[out_n] - b[ref_n];
    // an infinite input impedance is a result (see above); every other non-finite number is not
    if !(gain.is_finite() && output_impedance.is_finite() && (input_impedance.is_finite() || input_impedance == f64::INFINITY)) {
        return Err(vec![Diag::error(
            codes::E_NUMERIC,
            format!("The transfer function from {source} to {target} is not finite (gain {gain}, input impedance {input_impedance}, output impedance {output_impedance})."),
            "Check the circuit for parts with extreme values (a huge or tiny resistance) and run the operating point first.",
        )]);
    }
    Ok(TfResult {
        transfer: format!("{target}/{}({source})", if br.is_some() { "V" } else { "I" }),
        output: target,
        source: source.to_string(),
        gain,
        input_impedance,
        output_impedance,
        v_out,
        diags: std::mem::take(&mut diags),
    })
}
