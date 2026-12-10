//! `Measurement` and `Measurements`: the engine's measurement definitions and results as Python objects. The numbers
//! come from `bs_engine::measure::eval_all_with_diags`, exactly as the CLI's `measure` tool gets them, so a value, its
//! unit and its PASS / FAIL follow the `.bsc` measurement rules and `docs/AGENT_API.md`.

use bs_engine::measure::{MeasureDef, MeasureResult};
use pyo3::exceptions::{PyIndexError, PyKeyError, PyTypeError};
use pyo3::prelude::*;
use pyo3::types::{PyList, PyString};
use serde_json::Value;

use crate::diag::{diag_list, EngineError};
use crate::json;
use crate::result::RunData;

/// One measured row: the value, its unit and the verdict.
#[pyclass(frozen, name = "Measurement")]
pub(crate) struct PyMeasurement {
    pub(crate) m: MeasureResult,
}

#[pymethods]
impl PyMeasurement {
    #[getter]
    fn name(&self) -> &str {
        &self.m.name
    }

    #[getter]
    fn kind(&self) -> &str {
        &self.m.kind
    }

    /// `None` when the definition cannot be measured on this run (the note says why).
    #[getter]
    fn value(&self) -> Option<f64> {
        self.m.value
    }

    #[getter]
    fn unit(&self) -> &str {
        &self.m.unit
    }

    /// The JSON `pass` key: `pass` is a Python keyword, so the attribute is `passed`.
    #[getter]
    fn passed(&self) -> Option<bool> {
        self.m.pass
    }

    #[getter]
    fn min(&self) -> Option<f64> {
        self.m.min
    }

    #[getter]
    fn max(&self) -> Option<f64> {
        self.m.max
    }

    #[getter]
    fn note(&self) -> Option<&str> {
        self.m.note.as_deref()
    }

    fn to_json(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        json::to_py(py, &serde_json::to_value(&self.m).unwrap_or(Value::Null))
    }

    fn __repr__(&self) -> String {
        let value = match self.m.value {
            Some(v) => format!("{v}"),
            None => "None".to_string(),
        };
        format!("Measurement(name='{}', kind='{}', value={value}, unit='{}', passed={:?})", self.m.name, self.m.kind, self.m.unit, self.m.pass)
    }
}

/// The answer of one `measure` call: the rows, the overall verdict and the Fourier guard warnings.
#[pyclass(frozen, name = "Measurements")]
pub(crate) struct PyMeasurements {
    rows: Vec<Py<PyMeasurement>>,
    all_pass: bool,
    diags: Vec<bs_engine::Diag>,
}

#[pymethods]
impl PyMeasurements {
    /// The rows, in definition order.
    #[getter]
    fn results(&self, py: Python<'_>) -> Vec<Py<PyMeasurement>> {
        self.rows.iter().map(|r| r.clone_ref(py)).collect()
    }

    /// `False` when any row failed its limits (a row whose value is missing but has a limit counts as failed).
    #[getter]
    fn all_pass(&self) -> bool {
        self.all_pass
    }

    /// `W_FOUR_WINDOW` / `W_FOUR_STEP`, always a list.
    #[getter]
    fn diags(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        diag_list(py, &self.diags)
    }

    fn __len__(&self) -> usize {
        self.rows.len()
    }

    fn __iter__(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let rows: Vec<Py<PyMeasurement>> = self.rows.iter().map(|r| r.clone_ref(py)).collect();
        let list = PyList::new(py, rows)?;
        Ok(list.try_iter()?.into_any().unbind())
    }

    /// By name (a `str`) or by index (an `int`).
    fn __getitem__(&self, key: &Bound<'_, PyAny>) -> PyResult<Py<PyMeasurement>> {
        if key.is_instance_of::<PyString>() {
            let name = key.extract::<String>()?;
            return match self.rows.iter().find(|r| r.get().m.name.eq_ignore_ascii_case(&name)) {
                Some(r) => Ok(r.clone_ref(key.py())),
                None => Err(PyKeyError::new_err(name)),
            };
        }
        if let Ok(i) = key.extract::<isize>() {
            let n = self.rows.len() as isize;
            let at = if i < 0 { i + n } else { i };
            if at < 0 || at >= n {
                return Err(PyIndexError::new_err("Measurement index out of range."));
            }
            return Ok(self.rows[at as usize].clone_ref(key.py()));
        }
        Err(PyTypeError::new_err("Measurements is indexed by a name or an index."))
    }

    /// `{"results": [...], "allPass": bool, "diags": [...]}`, the CLI's `measure` answer.
    fn to_json(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let mut m = serde_json::Map::new();
        let rows: Vec<Value> = self.rows.iter().map(|r| serde_json::to_value(&r.get().m).unwrap_or(Value::Null)).collect();
        m.insert("results".into(), Value::Array(rows));
        m.insert("allPass".into(), Value::Bool(self.all_pass));
        m.insert("diags".into(), serde_json::to_value(&self.diags).unwrap_or(Value::Array(Vec::new())));
        json::to_py(py, &Value::Object(m))
    }

    fn __repr__(&self) -> String {
        format!("Measurements({} row(s), all_pass={})", self.rows.len(), self.all_pass)
    }
}

/// The definitions to evaluate: the call's, else the circuit's saved ones (`None` here when the caller has none).
pub(crate) fn parse_defs(py: Python<'_>, defs: Option<&Bound<'_, PyAny>>, saved: Option<&Value>) -> PyResult<Vec<MeasureDef>> {
    let given = match defs {
        Some(d) if !d.is_none() => Some(json::to_json(d)?),
        _ => None,
    };
    let (value, what) = match given {
        Some(v) => (v, "measurements"),
        None => match saved {
            Some(Value::Null) | None => {
                return Err(EngineError::param(
                    "No measurements: the circuit has no saved definitions and none were passed.".to_string(),
                    "Call measure([{...}]) with the definitions, or save measurements in the .bsc file.",
                )
                .to_pyerr(py))
            }
            Some(v) => (v.clone(), "the saved measurements"),
        },
    };
    let rows = match value {
        Value::Array(a) => a,
        other => {
            return Err(EngineError::param(
                format!("{what} are not a list of definitions: they are {}. Each needs name and kind (see docs/AGENT_API.md, Measurements).", json::type_name_of_value(&other)),
                "Pass a list of measurement objects, each with name and kind.",
            )
            .to_pyerr(py))
        }
    };
    let mut out = Vec::with_capacity(rows.len());
    for (i, row) in rows.into_iter().enumerate() {
        match serde_json::from_value::<MeasureDef>(row) {
            Ok(d) => out.push(d),
            Err(e) => {
                return Err(EngineError::param(
                    format!("{what}[{i}] is not a valid definition: {e}. Each needs name and kind (see docs/AGENT_API.md, Measurements)."),
                    "Pass a list of measurement objects, each with name and kind.",
                )
                .to_pyerr(py))
            }
        }
    }
    Ok(out)
}

/// Run the definitions on one finished run and build the `Measurements` object.
pub(crate) fn evaluate(py: Python<'_>, run: &RunData, defs: &[MeasureDef]) -> PyResult<Py<PyMeasurements>> {
    let (results, diags) = bs_engine::measure::eval_all_with_diags(defs, &run.data());
    let mut rows = Vec::with_capacity(results.len());
    for r in results {
        rows.push(Py::new(py, PyMeasurement { m: r })?);
    }
    let all_pass = !rows.iter().any(|r| r.get().m.pass == Some(false));
    Py::new(py, PyMeasurements { rows, all_pass, diags })
}
