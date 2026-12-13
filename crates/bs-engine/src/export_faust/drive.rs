//! What the app's Faust tab plays and renders a program against (bs-wasm `faustDrive`): the circuit's own input
//! sources over its simulation time, the export's model run in Rust on them, and the transient analysis of the
//! circuit, all at the program's sample rate.
//!
//! The input is [`dk::own_input`], the one [`dk::choose_iters`] runs: each source less its operating-point value, a
//! source that holds still replaced by a 1 kHz sine of 1 V. The model is [`dk::DkModel::run`], [`wdf::WdfModel::run`]
//! or each [`Sos::run`] summed per output, the arithmetic of the program. The transient and the model's difference
//! from it are those of `bspice verify-faust` ([`verify::tran_reference`], [`verify::rel_rms`]).

use super::{dk, to_faust, verify, FaustOpts, Sos};
use crate::analysis;
use crate::circuit::Circuit;
use crate::diag::{codes, Diag};

/// The drive of one program ([`drive`]).
#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    /// `sos`, `dk` or `wdf`.
    pub method: &'static str,
    /// The program's sample rate (Hz).
    pub sr: f64,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    /// Per input, one value per sample: the source less its operating-point value (V).
    pub u: Vec<Vec<f64>>,
    /// Per input: the source holds still, so its `u` is a 1 kHz sine of 1 V.
    pub sine: Vec<bool>,
    /// The inputs' and outputs' operating-point values (V).
    pub u_op: Vec<f64>,
    pub y_op: Vec<f64>,
    /// Per output: the model run in Rust on `u`, less the operating-point value.
    pub model: Vec<Vec<f64>>,
    /// Per output: the transient analysis at the same instants, less the operating-point value (empty without it).
    pub tran: Vec<Vec<f64>>,
    /// The program lags `tran` by this many samples (the oversampling filter), and the comparison starts at `from`.
    pub lag: usize,
    pub from: usize,
    /// Per output: the model's relative RMS difference from `tran`, as `bspice verify-faust` measures it.
    pub model_vs_tran: Vec<f64>,
    /// Why there is no transient.
    pub no_tran: Option<String>,
}

/// A model run: the input channels in, the output channels out.
type Run = Box<dyn Fn(&[Vec<f64>]) -> Vec<Vec<f64>>>;

/// The drive of the program `o` exports from `c`, at the rate `sr`. With `with_tran`, the transient analysis too
/// (its maximum step is a sixteenth of the sample period, so it can take a second).
pub fn drive(c: &Circuit, o: &FaustOpts, sr: f64, with_tran: bool) -> Result<Drive, Vec<Diag>> {
    let mut x = to_faust(c, o)?;
    // a dk program holds matrices per rate: the one played has them at `sr`
    let set_at = |m: &dk::DkModel| (0..m.sets.len()).find(|&k| (m.out_sr(k) - sr).abs() <= 1e-9 * sr);
    if x.dk.as_ref().is_some_and(|m| set_at(m).is_none()) {
        x = to_faust(c, &FaustOpts { srs: vec![sr], ..o.clone() })?;
    }
    let mut d = Drive { method: x.method, sr, ..Default::default() };
    let (os, run): (usize, Run);
    if let Some(m) = &x.wdf {
        d.inputs = m.inputs.clone();
        d.outputs = m.outputs.clone();
        d.u_op = (0..m.inputs.len()).map(|j| m.u_op.get(j).copied().unwrap_or(0.0)).collect();
        d.y_op = m.y_op.clone();
        os = 1;
        let m = m.clone();
        run = Box::new(move |u| m.run(sr, u));
    } else if let Some(m) = &x.dk {
        let set = set_at(m).ok_or_else(|| vec![Diag::error(codes::E_PARAM, format!("The dk program holds no matrices at {sr} Hz."), "Export it at this sample rate.")])?;
        d.inputs = m.inputs.clone();
        d.outputs = m.outputs.clone();
        d.u_op = m.u_op.clone();
        d.y_op = m.y_op.clone();
        os = m.os.max(1);
        let m = m.clone();
        run = Box::new(move |u| m.run(set, u));
    } else {
        // sos: the inputs and outputs of its paths, in the order of the program (o's, or the interface's defaults)
        let io = super::interface(c);
        d.inputs = if o.inputs.is_empty() { io.inputs.iter().filter(|p| p.default).map(|p| p.name.clone()).collect() } else { o.inputs.clone() };
        d.outputs = if o.outputs.is_empty() { io.outputs.iter().filter(|p| p.default).map(|p| p.name.clone()).collect() } else { o.outputs.clone() };
        let op = analysis::op(c)?;
        let v = |net: usize| op.node_v.get(net).copied().unwrap_or(0.0);
        d.u_op = d.inputs.iter().map(|id| c.part(id).map_or(0.0, |p| v(p.nets[0]) - v(p.nets[1]))).collect();
        d.y_op = d
            .outputs
            .iter()
            .map(|name| {
                let (on, oref) = crate::noise::split_output_in(c, name);
                let at = |n: &str| crate::noise::net_index(c, n).map_or(0.0, v);
                at(&on) - oref.as_deref().map_or(0.0, at)
            })
            .collect();
        os = 1;
        let paths: Vec<Sos> = x.sos.clone();
        let (inputs, outputs) = (d.inputs.clone(), d.outputs.clone());
        run = Box::new(move |u| sos_run(&paths, &inputs, &outputs, sr, u));
    }
    let (u, sine) = dk::own_input(c, &d.inputs, &d.u_op, sr);
    d.model = run(&u);
    d.u = u;
    d.sine = sine;
    if !with_tran {
        d.no_tran = Some("The transient analysis was not asked for.".into());
    } else if let Some(j) = d.sine.iter().position(|&s| s) {
        d.no_tran = Some(format!("{} holds still in the circuit, so the drive is a 1 kHz sine of 1 V that the transient analysis does not have.", d.inputs[j]));
    } else {
        match verify::tran_reference(c, &d.inputs, &d.outputs, &d.y_op, sr, os, 0.0) {
            Ok(r) => {
                d.model_vs_tran = (0..d.outputs.len()).map(|o| verify::rel_rms(&d.model[o], &r.y[o], r.lag, r.from)).collect();
                d.tran = r.y;
                d.lag = r.lag;
                d.from = r.from;
            }
            Err(ds) => d.no_tran = Some(ds.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" ")),
        }
    }
    Ok(d)
}

/// The `sos` program run in Rust: each output the sum of its paths' cascades on their inputs.
pub fn sos_run(paths: &[Sos], inputs: &[String], outputs: &[String], sr: f64, u: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let n = u.first().map_or(0, |x| x.len());
    outputs
        .iter()
        .map(|out| {
            let mut y = vec![0.0; n];
            for s in paths.iter().filter(|s| s.output == *out) {
                if let Some(j) = inputs.iter().position(|i| *i == s.input) {
                    for (a, b) in y.iter_mut().zip(s.run(sr, &u[j])) {
                        *a += b;
                    }
                }
            }
            y
        })
        .collect()
}
