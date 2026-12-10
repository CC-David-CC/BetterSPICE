//! `Circuit`: the `.bsc` document, the engine's analyses and the document ops.
//!
//! The document is held in memory (`Arc<serde_json::Value>`); `Circuit.save` is the only write. `apply` runs the same
//! op layer `bspice app apply` runs (`bs_doc::doc::apply_ops`): one call is one atomic batch, so a refused op leaves
//! the document unchanged and the exception names the op index. There is no drawing gate and no file lock here: this
//! API is headless and never draws, and the caller decides when to save.
//!
//! The GIL is released for the whole of every analysis (`Python::detach`); the document and the path are cheap clones,
//! so a long transient does not block other Python threads.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use bs_engine::analysis::{self, Method, SimOptions};
use bs_engine::{Circuit, Diag};
use pyo3::exceptions::PyTypeError;
use pyo3::prelude::*;
use pyo3::types::PyDict;
use serde_json::Value;

use crate::build::{ensure_native, load_circuit, read_text};
use crate::diag::{diag_list, EngineError};
use crate::json;
use crate::measure::{evaluate, parse_defs, PyMeasurements};
use crate::result::{PyRunResult, RunData, RunKind};

/// The document, the file it came from, its current diagnostics and the last run.
struct State {
    doc: Arc<Value>,
    path: Option<PathBuf>,
    diags: Vec<Diag>,
    last: Option<Arc<RunData>>,
}

/// A `.bsc` circuit.
#[pyclass(frozen, name = "Circuit")]
pub(crate) struct PyCircuit {
    state: Arc<Mutex<State>>,
}

/// What one analysis call asks the engine for.
enum Request {
    Op,
    Tran { stop: Option<f64>, step: Option<f64>, method: Option<String>, predictor: bool },
    Ac { source: Option<String>, fstart: f64, fstop: f64, ppd: f64 },
    Dc { source: Option<String>, start: Option<f64>, stop: Option<f64>, step: Option<f64> },
}

/// The `measurements` array a circuit carries (the `.bsc` top-level key), for `measure()` without definitions.
fn saved_measurements(c: &Circuit) -> Option<Value> {
    match c.file.extra.get("measurements") {
        Some(v) if !v.is_null() => Some(v.clone()),
        _ => None,
    }
}

/// A blank sheet: no part and no sheet instance, so there is no circuit to load yet (`Circuit.from_json` of the app's
/// empty document, before `apply` puts the first part on it). The engine's checks refuse a circuit without ground,
/// which an empty sheet by definition has none of, so the load is skipped until there is something to check.
fn empty_document(doc: &Value) -> bool {
    let none = |key: &str| doc.get(key).and_then(|v| v.as_array()).map(|a| a.is_empty()).unwrap_or(true);
    none("parts") && none("sheets")
}

/// The first part of one of `kinds` in document order: the CLI's default source for AC and DC.
fn first_source(c: &Circuit, kinds: &[&str]) -> Option<String> {
    c.parts.iter().find(|p| kinds.contains(&p.kind.as_str())).map(|p| p.id.clone())
}

impl PyCircuit {
    fn guard(&self) -> std::sync::MutexGuard<'_, State> {
        match self.state.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    fn snapshot(&self) -> (Arc<Value>, Option<PathBuf>) {
        let g = self.guard();
        (Arc::clone(&g.doc), g.path.clone())
    }

    /// Store the run as the circuit's last one and hand it to the `Result`.
    fn finish(&self, kind: RunKind, saved: Option<Value>) -> Arc<RunData> {
        let run = Arc::new(RunData { kind, saved });
        self.guard().last = Some(Arc::clone(&run));
        run
    }

    /// Every analysis: build the engine circuit from a snapshot, release the GIL for the run, then wrap the result.
    fn run_request(&self, py: Python<'_>, request: Request) -> PyResult<Py<PyRunResult>> {
        let (doc, path) = self.snapshot();
        let run = py
            .detach(move || -> Result<(RunKind, Option<Value>), EngineError> {
                let c = load_circuit(&doc, path.as_deref())?;
                ensure_native(&c)?;
                let saved = saved_measurements(&c);
                let kind = match request {
                    Request::Op => {
                        let o = SimOptions::for_circuit(&c);
                        RunKind::Op(analysis::op_with(&c, &o).map_err(EngineError::from_diags)?)
                    }
                    Request::Tran { stop, step, method, predictor } => {
                        let sim = c.file.sim.simulate.clone().unwrap_or_default();
                        let stop = stop.or(sim.stop).ok_or_else(|| {
                            EngineError::param(
                                "The transient analysis needs a stop time: pass stop, or set sim.simulate.stop in the .bsc file.".to_string(),
                                "Pass stop (for example c.tran(stop=10e-3)).",
                            )
                        })?;
                        // the CLI's rule: the call, then sim.simulate.maxStep, then the app's Auto step, then stop/1000
                        let typed = step.or(sim.max_step);
                        let auto = if typed.is_none() {
                            bs_engine::autostep::auto_max_step(&c, stop).filter(|a| a.value > 0.0 && a.value.is_finite())
                        } else {
                            None
                        };
                        let max_step = typed.unwrap_or_else(|| auto.as_ref().map(|a| a.value).unwrap_or(stop / bs_engine::autostep::PTS_PER_RUN));
                        if !(stop > 0.0 && stop.is_finite()) || !(max_step > 0.0 && max_step.is_finite()) {
                            return Err(EngineError::param(
                                format!(
                                    "Transient stop ({}) and step ({}) must both be positive and finite.",
                                    bs_engine::diag::eng(stop, "s"),
                                    bs_engine::diag::eng(max_step, "s")
                                ),
                                "Use a positive stop time and step, for example stop=10e-3, step=1e-6.",
                            ));
                        }
                        let mut o = SimOptions::for_circuit(&c);
                        if let Some(m) = &method {
                            o.method = Method::from_setup(m).ok_or_else(|| {
                                EngineError::param(
                                    format!("The integration method `{m}` is not one of trap, gear, be."),
                                    "Use method trap, gear (second-order Gear) or be (backward Euler).",
                                )
                            })?;
                        }
                        o.predictor = predictor;
                        RunKind::Tran(analysis::tran_with(&c, stop, max_step, &o).map_err(EngineError::from_diags)?)
                    }
                    Request::Ac { source, fstart, fstop, ppd } => {
                        let source = source
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .or_else(|| first_source(&c, &["vsin", "vdc", "vpulse", "isin", "idc"]))
                            .ok_or_else(|| {
                                EngineError::param(
                                    "The AC analysis needs a source: none was named and the circuit has no voltage or current source.".to_string(),
                                    "Name the input source (for example c.ac(\"V1\")).",
                                )
                            })?;
                        if !(ppd.is_finite() && ppd >= 1.0) {
                            return Err(EngineError::param(
                                format!("An AC sweep needs at least 1 point per decade. You passed {ppd}."),
                                "Use for example ppd=20.",
                            ));
                        }
                        if !(fstart > 0.0 && fstop > fstart && fstop.is_finite()) {
                            return Err(EngineError::param(
                                format!(
                                    "An AC sweep needs 0 < fstart < fstop (both finite), not fstart {} and fstop {}.",
                                    bs_engine::diag::eng(fstart, "Hz"),
                                    bs_engine::diag::eng(fstop, "Hz")
                                ),
                                "Use for example c.ac(\"V1\", 1, 1e6).",
                            ));
                        }
                        let o = SimOptions::for_circuit(&c);
                        let ppd = ppd.min(u32::MAX as f64) as u32;
                        RunKind::Ac(analysis::ac_with(&c, &source, fstart, fstop, ppd, &o).map_err(EngineError::from_diags)?)
                    }
                    Request::Dc { source, start, stop, step } => {
                        let source = source
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .or_else(|| first_source(&c, &["vdc", "idc"]))
                            .ok_or_else(|| {
                                EngineError::param(
                                    "The DC sweep needs a source: none was named and the circuit has no DC voltage or current source.".to_string(),
                                    "Name the swept source (for example c.dc(start=0, stop=5, source=\"V1\")).",
                                )
                            })?;
                        let start = start.ok_or_else(|| {
                            EngineError::param(
                                "The DC sweep needs a start value.".to_string(),
                                "Pass start (for example c.dc(start=0, stop=5, step=0.1)).",
                            )
                        })?;
                        let stop = stop.ok_or_else(|| {
                            EngineError::param(
                                "The DC sweep needs a stop value.".to_string(),
                                "Pass stop (for example c.dc(start=0, stop=5, step=0.1)).",
                            )
                        })?;
                        let step = step.unwrap_or((stop - start) / 100.0);
                        if !(start.is_finite() && stop.is_finite() && step.is_finite()) || step == 0.0 || (stop - start) / step < 0.0 {
                            return Err(EngineError::param(
                                format!("The DC sweep step {step} does not move from {start} to {stop}. Use finite numbers for the three."),
                                "Use a non-zero step with the same sign as stop - start.",
                            ));
                        }
                        let o = SimOptions::for_circuit(&c);
                        RunKind::Dc(analysis::dc_sweep_with(&c, &source, start, stop, step, &o).map_err(EngineError::from_diags)?)
                    }
                };
                Ok((kind, saved))
            })
            .map_err(|e| e.to_pyerr(py))?;
        let (kind, saved) = run;
        let run = self.finish(kind, saved);
        Py::new(py, PyRunResult::new(run))
    }
}

#[pymethods]
impl PyCircuit {
    /// Load a `.bsc` file. Runs the app's document checks and then the engine's load, with sheet files resolved next to
    /// the file; the warnings stay on `.diags`. A read failure is `E_FILE`, a bad document `E_PARSE`, an invalid
    /// circuit its engine code (`E_NO_GROUND`, ...).
    #[staticmethod]
    #[pyo3(name = "load", signature = (path))]
    fn load(py: Python<'_>, path: PathBuf) -> PyResult<PyCircuit> {
        let text = read_text(&path).map_err(|e| e.to_pyerr(py))?;
        let mut doc: Value = serde_json::from_str(&text)
            .map_err(|e| EngineError::parse(format!("The circuit is not valid JSON: {e}.")).to_pyerr(py))?;
        bs_doc::doc::normalize(&mut doc).map_err(|m| EngineError::parse(m).to_pyerr(py))?;
        let diags = if empty_document(&doc) {
            Vec::new()
        } else {
            let c = load_circuit(&doc, Some(&path)).map_err(|e| e.to_pyerr(py))?;
            c.diags.clone()
        };
        Ok(PyCircuit { state: Arc::new(Mutex::new(State { doc: Arc::new(doc), path: Some(path), diags, last: None })) })
    }

    /// Build a circuit from the `.bsc` JSON as text or as a dict. Same checks as `load`; without a path, a sheet file
    /// named by a relative `file` cannot be read (the engine reports `E_PARSE`).
    #[staticmethod]
    #[pyo3(name = "from_json", signature = (text))]
    fn from_json(py: Python<'_>, text: &Bound<'_, PyAny>) -> PyResult<PyCircuit> {
        let mut doc = if let Ok(s) = text.extract::<String>() {
            serde_json::from_str::<Value>(&s)
                .map_err(|e| EngineError::parse(format!("The circuit is not valid JSON: {e}.")).to_pyerr(py))?
        } else if text.is_instance_of::<PyDict>() {
            json::to_json(text)?
        } else {
            return Err(PyTypeError::new_err("from_json() takes the .bsc document as text or as a dict."));
        };
        bs_doc::doc::normalize(&mut doc).map_err(|m| EngineError::parse(m).to_pyerr(py))?;
        let diags = if empty_document(&doc) {
            Vec::new()
        } else {
            let c = load_circuit(&doc, None).map_err(|e| e.to_pyerr(py))?;
            c.diags.clone()
        };
        Ok(PyCircuit { state: Arc::new(Mutex::new(State { doc: Arc::new(doc), path: None, diags, last: None })) })
    }

    /// Apply one atomic batch of document ops (the objects `bspice app apply` takes: `add`, `wire`, `move`, `rotate`,
    /// `mirror`, `set`, `del`, `bypass`, `label`, `probe`, `doc`, `pindir`). On a refused op the document is unchanged
    /// and the exception names the op index.
    #[pyo3(signature = (ops))]
    fn apply(&self, py: Python<'_>, ops: &Bound<'_, PyAny>) -> PyResult<PyApplyResult> {
        let ops_json = json::to_json(ops)?;
        let ops_list = match ops_json {
            Value::Array(a) => a,
            other => {
                return Err(PyTypeError::new_err(format!(
                    "apply() takes a list of ops, not {}.",
                    json::type_name_of_value(&other)
                )))
            }
        };
        let mut state = self.guard();
        let doc = Arc::make_mut(&mut state.doc);
        let outcomes = bs_doc::doc::apply_ops(doc, &ops_list).map_err(|m| EngineError::op_refused(m).to_pyerr(py))?;
        let path = state.path.clone();
        // the circuit may be incomplete while it is being built: the diagnostics show what the load says now, and the
        // next analysis raises them. A refused load does not undo the batch.
        state.diags = if empty_document(&state.doc) {
            Vec::new()
        } else {
            match load_circuit(&state.doc, path.as_deref()) {
                Ok(c) => c.diags,
                Err(e) => e.diags,
            }
        };
        let steps: Vec<String> = outcomes.iter().map(|o| o.summary.clone()).collect();
        let added: Vec<String> = outcomes.iter().flat_map(|o| o.added.clone()).collect();
        let summary = if steps.is_empty() {
            "No change (the ops left the circuit as it was).".to_string()
        } else if steps.len() > 3 {
            format!("{} (+{})", steps[..3].join("; "), steps.len() - 3)
        } else {
            steps.join("; ")
        };
        Ok(PyApplyResult { applied: !steps.is_empty(), summary, added, steps })
    }

    /// The operating point: `bs_engine::analysis::op_with` with the circuit's own `sim.simulate.method` and `gmin`.
    fn op(&self, py: Python<'_>) -> PyResult<Py<PyRunResult>> {
        self.run_request(py, Request::Op)
    }

    /// A transient. `stop` falls back to `sim.simulate.stop`, `step` to `sim.simulate.maxStep`, then the app's Auto
    /// step, then `stop/1000` (the CLI's rule). `method` is `"trap"`, `"gear"` or `"be"`; `predictor=True` switches the
    /// Newton predictor on.
    #[pyo3(signature = (stop=None, step=None, method=None, predictor=false))]
    fn tran(&self, py: Python<'_>, stop: Option<f64>, step: Option<f64>, method: Option<String>, predictor: bool) -> PyResult<Py<PyRunResult>> {
        self.run_request(py, Request::Tran { stop, step, method, predictor })
    }

    /// An AC sweep. `source` defaults to the first source part in the document (one of `vsin`, `vdc`, `vpulse`,
    /// `isin`, `idc`). `0 < fstart < fstop` and `ppd >= 1` are checked with `E_PARAM`.
    #[pyo3(signature = (source=None, fstart=1.0, fstop=1e6, ppd=20.0))]
    fn ac(&self, py: Python<'_>, source: Option<String>, fstart: f64, fstop: f64, ppd: f64) -> PyResult<Py<PyRunResult>> {
        self.run_request(py, Request::Ac { source, fstart, fstop, ppd })
    }

    /// A DC sweep of one source. `source` defaults to the first `vdc`/`idc`; `step` defaults to `(stop-start)/100`.
    #[pyo3(signature = (source=None, start=None, stop=None, step=None))]
    fn dc(&self, py: Python<'_>, source: Option<String>, start: Option<f64>, stop: Option<f64>, step: Option<f64>) -> PyResult<Py<PyRunResult>> {
        self.run_request(py, Request::Dc { source, start, stop, step })
    }

    /// Evaluate measurement definitions on the most recent run. `defs=None` uses the circuit's saved `measurements`
    /// array. The Fourier guard warnings (`W_FOUR_WINDOW`, `W_FOUR_STEP`) come back on `Measurements.diags`.
    #[pyo3(signature = (defs=None))]
    fn measure(&self, py: Python<'_>, defs: Option<&Bound<'_, PyAny>>) -> PyResult<Py<PyMeasurements>> {
        let (run, saved) = {
            let g = self.guard();
            (g.last.clone(), g.doc.get("measurements").cloned())
        };
        let run = run.ok_or_else(|| {
            EngineError::param(
                "Run op(), tran(), ac() or dc() first.".to_string(),
                "Run an analysis on the circuit, then call measure().",
            )
            .to_pyerr(py)
        })?;
        let defs = parse_defs(py, defs, saved.as_ref())?;
        evaluate(py, &run, &defs)
    }

    /// The engine's load and validation diagnostics of the current document. A document that does not load keeps its
    /// errors here (only `load` and `from_json` raise).
    #[getter]
    fn diags(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let diags = self.guard().diags.clone();
        diag_list(py, &diags)
    }

    /// The flat ngspice deck of the loaded circuit (the bytes `bspice export-spice` writes for a flat circuit). It
    /// returns the text and never writes a file.
    fn export_spice(&self, py: Python<'_>) -> PyResult<String> {
        let (doc, path) = self.snapshot();
        py.detach(move || -> Result<String, EngineError> {
            let c = load_circuit(&doc, path.as_deref())?;
            Ok(bs_engine::export::to_spice(&c))
        })
        .map_err(|e| e.to_pyerr(py))
    }

    /// The current document as the app's pretty-printed `.bsc` text.
    fn to_json(&self, py: Python<'_>) -> PyResult<String> {
        let doc = Arc::clone(&self.guard().doc);
        serde_json::to_string_pretty(&*doc).map_err(|e| EngineError::internal(format!("The circuit could not be written as JSON: {e}.")).to_pyerr(py))
    }

    /// Write the document to `path`, or back to the file it was loaded from. Nothing else is written.
    #[pyo3(signature = (path=None))]
    fn save(&self, py: Python<'_>, path: Option<PathBuf>) -> PyResult<()> {
        let (doc, current) = self.snapshot();
        let target = match path.or(current) {
            Some(p) => p,
            None => {
                return Err(EngineError::param(
                    "This circuit has no path. Pass a path to save().".to_string(),
                    "Call save(\"rc.bsc\") with the file to write.",
                )
                .to_pyerr(py))
            }
        };
        let text = serde_json::to_string_pretty(&*doc)
            .map_err(|e| EngineError::internal(format!("The circuit could not be written as JSON: {e}.")).to_pyerr(py))?;
        std::fs::write(&target, text.as_bytes()).map_err(|e| {
            EngineError::write(format!("Cannot write {}: {e}.", target.display())).to_pyerr(py)
        })?;
        self.guard().path = Some(target);
        Ok(())
    }

    /// The headless `get_circuit` summary: counts, parts, wires, labels, probes and the simulation setup.
    fn summary(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let doc = Arc::clone(&self.guard().doc);
        json::to_py(py, &bs_doc::doc::summary(&doc))
    }

    /// The document's name (`""` when it has none).
    #[getter]
    fn name(&self) -> String {
        self.guard().doc.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string()
    }

    /// The file the circuit was loaded from (`None` for `from_json`).
    #[getter]
    fn path(&self) -> Option<String> {
        self.guard().path.as_ref().map(|p| p.display().to_string())
    }

    fn __repr__(&self) -> String {
        let g = self.guard();
        let name = g.doc.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let parts = g.doc.get("parts").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
        let path = match &g.path {
            Some(p) => format!("{:?}", p.display().to_string()),
            None => "None".to_string(),
        };
        format!("Circuit(name={name:?}, parts={parts}, path={path})")
    }
}

/// What `apply` changed: the MCP `apply` answer without `mode` / `savedTo`.
#[pyclass(frozen, name = "ApplyResult")]
pub(crate) struct PyApplyResult {
    applied: bool,
    summary: String,
    added: Vec<String>,
    steps: Vec<String>,
}

#[pymethods]
impl PyApplyResult {
    /// `False` when the batch was empty (the document did not change).
    #[getter]
    fn applied(&self) -> bool {
        self.applied
    }

    /// One line per op (the first three, then `(+n)`) or the no-change sentence.
    #[getter]
    fn summary(&self) -> &str {
        &self.summary
    }

    /// The ids the batch added.
    #[getter]
    fn added(&self) -> Vec<String> {
        self.added.clone()
    }

    /// One summary line per op.
    #[getter]
    fn steps(&self) -> Vec<String> {
        self.steps.clone()
    }

    /// `{"applied", "summary", "added", "steps"}`, the MCP `apply` answer without the app-only keys.
    fn to_json(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let v = serde_json::json!({
            "applied": self.applied,
            "summary": self.summary,
            "added": self.added,
            "steps": self.steps,
        });
        json::to_py(py, &v)
    }

    fn __repr__(&self) -> String {
        format!("ApplyResult(applied={}, added={:?})", self.applied, self.added)
    }
}
