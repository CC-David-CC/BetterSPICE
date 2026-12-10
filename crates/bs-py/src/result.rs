//! `Result`: one finished run and its numpy arrays.
//!
//! The engine's columns stay the source of truth in an `Arc<RunData>` (a later `tran` on the circuit never touches an
//! older `Result`, and `measure` never goes through the arrays). A signal is copied into a numpy array once, on the
//! first read, and cached; every later read returns the same object. The arrays are flagged not writeable so an
//! in-place edit raises instead of changing the run (see `numpy.rs`).
//!
//! Name resolution is the CLI's: an exact series name first (case-insensitive), then the engine's waveform math
//! (`bs_engine::wavemath`, so `ddt(V(OUT))`, `V(A,B)`, `rms(...)`, `xy(...)` mean what `--probes` and `get_waveform`
//! mean). On an AC result the expression sees each series' magnitude in dB, as the CLI's `get_waveform` does
//! (`db(V(OUT))` is the identity); the time operators (`ddt`, `integ`, `avg`, `rms`) need a time axis and are refused
//! with `E_PARAM` on an AC result. The complex response itself is what `r["V(OUT)"]` returns.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use bs_engine::measure::Data;
use bs_engine::{AcResult, OpResult, Series, Waves};
use crate::numpy::Complex64;
use pyo3::exceptions::PyKeyError;
use pyo3::prelude::*;
use pyo3::types::PyTuple;
use pyo3::IntoPyObjectExt;
use serde_json::{json, Value};

use crate::diag::{diag_list, EngineError};
use crate::json;
use crate::measure::{evaluate, parse_defs, PyMeasurements};
use crate::numpy;

/// What a result holds: the operating point, a transient, a DC sweep, or an AC sweep.
pub(crate) enum RunKind {
    Op(OpResult),
    Tran(Waves),
    Dc(Waves),
    Ac(AcResult),
}

/// One finished run plus the circuit's saved measurement definitions, for `measure()` without a definitions list.
pub(crate) struct RunData {
    pub(crate) kind: RunKind,
    pub(crate) saved: Option<Value>,
}

impl RunData {
    pub(crate) fn analysis(&self) -> &'static str {
        match &self.kind {
            RunKind::Op(_) => "op",
            RunKind::Tran(_) => "tran",
            RunKind::Dc(_) => "dc",
            RunKind::Ac(_) => "ac",
        }
    }

    fn diags(&self) -> &[bs_engine::Diag] {
        match &self.kind {
            RunKind::Op(o) => &o.diags,
            RunKind::Tran(w) | RunKind::Dc(w) => &w.diags,
            RunKind::Ac(a) => &a.diags,
        }
    }

    /// The engine's signal names, in the order the engine gives them.
    fn names(&self) -> Vec<String> {
        match &self.kind {
            RunKind::Op(o) => {
                let mut out = Vec::new();
                for (k, n) in o.net_names.iter().enumerate() {
                    if k > 0 && k < o.node_v.len() {
                        out.push(format!("V({n})"));
                    }
                }
                for id in &o.part_ids {
                    out.push(format!("I({id})"));
                }
                for r in &o.readouts {
                    out.push(r.name.clone());
                }
                out
            }
            RunKind::Tran(w) | RunKind::Dc(w) => w.series.iter().map(|s| s.name.clone()).collect(),
            RunKind::Ac(a) => a.series.iter().map(|s| s.name.clone()).collect(),
        }
    }

    pub(crate) fn data(&self) -> Data<'_> {
        match &self.kind {
            RunKind::Op(o) => Data::Op(o),
            RunKind::Tran(w) | RunKind::Dc(w) => Data::Waves(w),
            RunKind::Ac(a) => Data::Ac(a),
        }
    }
}

/// One finished run as a Python object.
#[pyclass(frozen, name = "Result")]
pub(crate) struct PyRunResult {
    run: Arc<RunData>,
    /// One numpy array per signal or expression, built on first read (see the module doc).
    cache: Mutex<HashMap<String, Py<PyAny>>>,
}

impl PyRunResult {
    pub(crate) fn new(run: Arc<RunData>) -> PyRunResult {
        PyRunResult { run, cache: Mutex::new(HashMap::new()) }
    }

    /// A cached array under `key`, or `None`.
    fn cached(&self, py: Python<'_>, key: &str) -> Option<Py<PyAny>> {
        let guard = match self.cache.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.get(key).map(|v| v.clone_ref(py))
    }

    /// Cache `value` under `key`; when another thread won the race, the cached one is returned (one object per signal).
    fn keep(&self, py: Python<'_>, key: &str, value: Py<PyAny>) -> Py<PyAny> {
        let mut guard = match self.cache.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(old) = guard.get(key) {
            return old.clone_ref(py);
        }
        guard.insert(key.to_string(), value.clone_ref(py));
        value
    }

    fn float_array(&self, py: Python<'_>, key: &str, values: &[f64]) -> PyResult<Py<PyAny>> {
        if let Some(a) = self.cached(py, key) {
            return Ok(a);
        }
        let a = numpy::float64(py, values)?;
        Ok(self.keep(py, key, a))
    }

    fn complex_array(&self, py: Python<'_>, key: &str, series: &bs_engine::AcSeries) -> PyResult<Py<PyAny>> {
        if let Some(a) = self.cached(py, key) {
            return Ok(a);
        }
        // the engine stores magnitude in dB and phase in degrees: z = 10^(mag/20) * exp(i * phase * pi / 180)
        let mut z = Vec::with_capacity(series.mag_db.len());
        for (i, mag_db) in series.mag_db.iter().enumerate() {
            let mag = 10f64.powf(mag_db / 20.0);
            let phase = series.phase_deg.get(i).copied().unwrap_or(0.0);
            let rad = phase * std::f64::consts::PI / 180.0;
            z.push(Complex64::new(mag * rad.cos(), mag * rad.sin()));
        }
        let a = numpy::complex128(py, &z)?;
        Ok(self.keep(py, key, a))
    }

    fn pair(&self, py: Python<'_>, key: &str, x: &[f64], y: &[f64]) -> PyResult<Py<PyAny>> {
        if let Some(a) = self.cached(py, key) {
            return Ok(a);
        }
        let ax = numpy::float64(py, x)?;
        let ay = numpy::float64(py, y)?;
        let tuple = PyTuple::new(py, [ax, ay])?;
        Ok(self.keep(py, key, tuple.into_any().unbind()))
    }

    /// One name against a transient or DC sweep: an exact series, else the engine's waveform math.
    fn wave_value(&self, py: Python<'_>, w: &Waves, asked: &str) -> PyResult<Option<Py<PyAny>>> {
        if let Some(s) = w.series.iter().find(|s| s.name.eq_ignore_ascii_case(asked)) {
            return Ok(Some(self.float_array(py, &s.name, &s.values)?));
        }
        match bs_engine::wavemath::eval(w, asked) {
            Ok(bs_engine::wavemath::Wave::Series { name, y, .. }) => Ok(Some(self.float_array(py, &name, y.as_ref())?)),
            Ok(bs_engine::wavemath::Wave::Xy { x, y, .. }) => Ok(Some(self.pair(py, asked, &x, &y)?)),
            Err(diags) => {
                if plain_ref(asked) {
                    Ok(None)
                } else {
                    Err(EngineError::from_diags(diags).to_pyerr(py))
                }
            }
        }
    }

    /// One name against an AC sweep: an exact series gives the complex response; an expression sees the magnitude in dB,
    /// which is the CLI's rule for waveform math on an AC result. The time operators need a time axis, so the engine
    /// refuses them here and the refusal is the `BspiceError`.
    fn ac_value(&self, py: Python<'_>, a: &AcResult, asked: &str) -> PyResult<Option<Py<PyAny>>> {
        if let Some(s) = a.series.iter().find(|s| s.name.eq_ignore_ascii_case(asked)) {
            return Ok(Some(self.complex_array(py, &s.name, s)?));
        }
        let waves = ac_waves(a);
        match bs_engine::wavemath::eval(&waves, asked) {
            Ok(bs_engine::wavemath::Wave::Series { name, y, .. }) => Ok(Some(self.float_array(py, &name, y.as_ref())?)),
            Ok(bs_engine::wavemath::Wave::Xy { x, y, .. }) => Ok(Some(self.pair(py, asked, &x, &y)?)),
            Err(diags) => {
                if plain_ref(asked) {
                    Ok(None)
                } else {
                    Err(EngineError::from_diags(diags).to_pyerr(py))
                }
            }
        }
    }

    fn lookup(&self, py: Python<'_>, name: &str) -> PyResult<Option<Py<PyAny>>> {
        let asked = name.trim();
        if asked.is_empty() {
            return Ok(None);
        }
        match &self.run.kind {
            RunKind::Op(o) => match op_lookup(o, asked) {
                Some(v) => Ok(Some(v.into_py_any(py)?)),
                None => Ok(None),
            },
            RunKind::Tran(w) | RunKind::Dc(w) => self.wave_value(py, w, asked),
            RunKind::Ac(a) => self.ac_value(py, a, asked),
        }
    }
}

#[pymethods]
impl PyRunResult {
    /// `"op"`, `"tran"`, `"dc"` or `"ac"`.
    #[getter]
    fn analysis(&self) -> &'static str {
        self.run.analysis()
    }

    /// The transient time axis (`None` for every other analysis).
    #[getter]
    fn time(&self, py: Python<'_>) -> PyResult<Option<Py<PyAny>>> {
        match &self.run.kind {
            RunKind::Tran(w) => Ok(Some(self.float_array(py, "time", &w.t)?)),
            _ => Ok(None),
        }
    }

    /// The AC frequency axis (`None` for every other analysis).
    #[getter]
    fn freq(&self, py: Python<'_>) -> PyResult<Option<Py<PyAny>>> {
        match &self.run.kind {
            RunKind::Ac(a) => Ok(Some(self.float_array(py, "freq", &a.f)?)),
            _ => Ok(None),
        }
    }

    /// The x axis: time for a transient, the swept value for a DC sweep, frequency for an AC sweep; `None` for an
    /// operating point.
    #[getter]
    fn x(&self, py: Python<'_>) -> PyResult<Option<Py<PyAny>>> {
        match &self.run.kind {
            RunKind::Tran(w) => Ok(Some(self.float_array(py, "time", &w.t)?)),
            RunKind::Dc(w) => Ok(Some(self.float_array(py, "x", &w.t)?)),
            RunKind::Ac(a) => Ok(Some(self.float_array(py, "freq", &a.f)?)),
            RunKind::Op(_) => Ok(None),
        }
    }

    /// `"time"`, the swept source id, `"f"`; empty for an operating point.
    #[getter]
    fn x_name(&self) -> String {
        match &self.run.kind {
            RunKind::Tran(w) => {
                if w.x_name.trim().is_empty() {
                    "time".to_string()
                } else {
                    w.x_name.clone()
                }
            }
            RunKind::Dc(w) => w.x_name.clone(),
            RunKind::Ac(_) => "f".to_string(),
            RunKind::Op(_) => String::new(),
        }
    }

    /// Every signal of the run: `V(net)`, `I(part)`, `@part[readout]` for an operating point; the engine's series names
    /// for the others.
    #[getter]
    fn names(&self) -> Vec<String> {
        self.run.names()
    }

    /// The warnings of the run (empty when it had none).
    #[getter]
    fn diags(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        diag_list(py, self.run.diags())
    }

    /// A signal, a waveform-math expression, or the `(x, y)` tuple of `xy(...)`.
    ///
    /// An operating point: `V(OUT)`, a bare net name, `I(R1)` (the current into the part's first pin), `@M1[rpm]`.
    /// A transient or DC sweep: an exact series name first, then the engine's waveform math (`ddt`, `integ`, `avg`,
    /// `rms`, `db`, `V(A,B)`, arithmetic, `xy`). An AC sweep: an exact series name gives the complex response built
    /// from magnitude and phase; an expression sees each series' magnitude in dB over the frequency axis, so
    /// `db(V(OUT))` is the identity (the CLI's `get_waveform` rule), and a time operator (`ddt`, `integ`, `avg`,
    /// `rms`) is refused with `E_PARAM` because an AC result has no time axis. A name that resolves to nothing is
    /// `KeyError`; an expression the engine refuses is `BspiceError`.
    fn __getitem__(&self, py: Python<'_>, name: &str) -> PyResult<Py<PyAny>> {
        match self.lookup(py, name)? {
            Some(v) => Ok(v),
            None => Err(PyKeyError::new_err(name.to_string())),
        }
    }

    /// [`__getitem__`] without the exception: `None` (or `default`) for a name that resolves to nothing.
    #[pyo3(signature = (name, default=None))]
    fn get(&self, py: Python<'_>, name: &str, default: Option<Py<PyAny>>) -> PyResult<Py<PyAny>> {
        match self.lookup(py, name)? {
            Some(v) => Ok(v),
            None => Ok(default.unwrap_or_else(|| py.None())),
        }
    }

    /// Evaluate measurement definitions on this run. `defs=None` uses the definitions the circuit had when it ran.
    #[pyo3(signature = (defs=None))]
    fn measure(&self, py: Python<'_>, defs: Option<&Bound<'_, PyAny>>) -> PyResult<Py<PyMeasurements>> {
        let defs = parse_defs(py, defs, self.run.saved.as_ref())?;
        evaluate(py, &self.run, &defs)
    }

    /// The run in the CLI's JSON shape (`bspice op`, `bspice tran --out json`, ...) plus `analysis`.
    fn to_json(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let mut v = match &self.run.kind {
            RunKind::Op(o) => serde_json::to_value(o),
            RunKind::Tran(w) | RunKind::Dc(w) => serde_json::to_value(w),
            RunKind::Ac(a) => serde_json::to_value(a),
        }
        .map_err(|e| EngineError::internal(format!("The result could not be written as JSON: {e}.")).to_pyerr(py))?;
        v["analysis"] = json!(self.run.analysis());
        json::to_py(py, &v)
    }

    fn __repr__(&self) -> String {
        let points = match &self.run.kind {
            RunKind::Op(_) => 1,
            RunKind::Tran(w) | RunKind::Dc(w) => w.t.len(),
            RunKind::Ac(a) => a.f.len(),
        };
        format!("Result(analysis='{}', points={points}, names={})", self.run.analysis(), self.run.names().len())
    }
}

/// The operating point's signals as `bs_engine::measure` builds them: every net, every part current into its first
/// pin, every readout. A bare net name also finds `V(net)`.
fn op_lookup(o: &OpResult, name: &str) -> Option<f64> {
    for (k, net) in o.net_names.iter().enumerate() {
        if k > 0 && k < o.node_v.len() && name.eq_ignore_ascii_case(&format!("V({net})")) {
            return o.node_v.get(k).copied();
        }
    }
    if !name.contains('(') && !name.starts_with('@') {
        for (k, net) in o.net_names.iter().enumerate() {
            if k > 0 && k < o.node_v.len() && name.eq_ignore_ascii_case(net) {
                return o.node_v.get(k).copied();
            }
        }
    }
    for (i, id) in o.part_ids.iter().enumerate() {
        if name.eq_ignore_ascii_case(&format!("I({id})")) {
            return o.pin_i.get(i).and_then(|p| p.first()).copied();
        }
    }
    o.readouts.iter().find(|r| name.eq_ignore_ascii_case(&r.name)).map(|r| r.value)
}

/// An AC result as the columns waveform math reads: each series' magnitude in dB with unit `"dB"` over the frequency
/// axis, the CLI's `get_waveform` rule.
fn ac_waves(a: &AcResult) -> Waves {
    Waves {
        t: a.f.clone(),
        series: a.series.iter().map(|s| Series { name: s.name.clone(), unit: "dB".to_string(), values: s.mag_db.clone() }).collect(),
        x_name: "f".to_string(),
        diags: Vec::new(),
    }
}

/// A name with no expression syntax: a plain signal reference (`V(OUT)`, `I(R1)`, `@M1[rpm]`, a bare net, or a phrase
/// that is no expression at all). A failed lookup of one of these is `KeyError`; a failed expression is `BspiceError`.
/// A minus sign is expression syntax like the other operators, so `-V(NOPE)` and `V(OUT)-V(NOPE)` reach the engine's
/// message and fix instead of a bare `KeyError`.
fn plain_ref(name: &str) -> bool {
    let t = name.trim();
    if t.is_empty() {
        return true;
    }
    let low = t.to_ascii_lowercase();
    const CALLS: [&str; 6] = ["ddt(", "integ(", "avg(", "rms(", "db(", "xy("];
    if CALLS.iter().any(|c| low.starts_with(c)) {
        return false;
    }
    !(t.starts_with('(') || t.contains('+') || t.contains('-') || t.contains('*') || t.contains('/') || t.contains('"'))
}
