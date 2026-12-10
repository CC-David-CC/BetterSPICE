//! Diagnostics and the one exception: `Diag` carries what the engine found, `BspiceError` carries the engine's code,
//! message, fix and every diagnostic that came with it. The mapping is the design's: a failing engine call is one
//! `BspiceError`, a successful one keeps its warnings on `.diags`.

use bs_engine::diag::Severity;
use bs_engine::Diag;
use pyo3::prelude::*;
use pyo3::types::PyList;

/// The Python module's `BspiceError` class (declared in `lib.rs`).
pub(crate) use crate::BspiceError;

/// One engine diagnostic as a Python object.
#[pyclass(frozen, name = "Diag")]
pub(crate) struct PyDiag {
    pub(crate) d: Diag,
}

#[pymethods]
impl PyDiag {
    #[getter]
    fn severity(&self) -> &'static str {
        match self.d.severity {
            Severity::Error => "Error",
            Severity::Warning => "Warning",
        }
    }

    #[getter]
    fn code(&self) -> &str {
        &self.d.code
    }

    #[getter]
    fn message(&self) -> &str {
        &self.d.message
    }

    #[getter]
    fn fix(&self) -> &str {
        &self.d.fix
    }

    #[getter]
    fn parts(&self) -> Vec<String> {
        self.d.parts.clone()
    }

    #[getter]
    fn at(&self) -> Vec<(i32, i32)> {
        self.d.at.iter().map(|p| (p[0], p[1])).collect()
    }

    #[getter]
    fn time(&self) -> Option<f64> {
        self.d.time
    }

    #[getter]
    fn apply(&self, py: Python<'_>) -> PyResult<Option<Py<PyAny>>> {
        match &self.d.apply {
            Some(v) => Ok(Some(crate::json::to_py(py, v)?)),
            None => Ok(None),
        }
    }

    fn to_json(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        crate::json::to_py(py, &serde_json::to_value(&self.d).unwrap_or(serde_json::Value::Null))
    }

    fn __repr__(&self) -> String {
        format!("Diag(severity='{}', code='{}', message={:?})", self.severity(), self.d.code, self.d.message)
    }
}

/// Every diagnostic as a Python list.
pub(crate) fn diag_list(py: Python<'_>, diags: &[Diag]) -> PyResult<Py<PyAny>> {
    let mut items = Vec::with_capacity(diags.len());
    for d in diags {
        items.push(Py::new(py, PyDiag { d: d.clone() })?);
    }
    Ok(PyList::new(py, items)?.into_any().unbind())
}

/// A BetterSPICE failure on its way to `BspiceError`: the engine's first error, its fix, and every diagnostic the call
/// produced (warnings that came with the error included). The constructors below keep the code and the sentence the
/// CLI gives for the same class of failure.
pub(crate) struct EngineError {
    pub code: String,
    pub message: String,
    pub fix: String,
    pub diags: Vec<Diag>,
}

impl EngineError {
    /// One code, one sentence, one fix, and a matching synthetic diagnostic so `.diags` never lies about the counts.
    fn one(code: &str, message: String, fix: &str) -> EngineError {
        let fix = fix.to_string();
        let d = Diag::error(code, message.clone(), fix.clone());
        EngineError { code: code.to_string(), message, fix, diags: vec![d] }
    }

    /// The engine's `Err(Vec<Diag>)`: the first Error gives the code, message and fix; every diag is kept.
    pub(crate) fn from_diags(d: Vec<Diag>) -> EngineError {
        match d.iter().find(|x| x.is_error()) {
            Some(x) => EngineError { code: x.code.clone(), message: x.message.clone(), fix: x.fix.clone(), diags: d },
            None => EngineError {
                code: "E_INTERNAL".to_string(),
                message: "The engine stopped without a diagnostic.".to_string(),
                fix: "Report this with the circuit attached.".to_string(),
                diags: d,
            },
        }
    }

    /// The app's document checks (`bs_doc::doc::normalize`) name the element but carry no code: E_PARSE at the boundary.
    pub(crate) fn parse(message: String) -> EngineError {
        EngineError::one("E_PARSE", message, "Fix the element the message names, or re-save the file from BetterSPICE.")
    }

    /// A file that cannot be read as UTF-8 JSON text.
    pub(crate) fn file(message: String) -> EngineError {
        EngineError::one("E_FILE", message, "Pass an existing .bsc file (paths are relative to the current directory).")
    }

    /// A file that cannot be written (`save`).
    pub(crate) fn write(message: String) -> EngineError {
        EngineError::one("E_FILE", message, "Check that the folder exists and that you may write the file.")
    }

    /// A parameter Problem the binding itself checks (the CLI's E_PARAM shape).
    pub(crate) fn param(message: String, fix: &str) -> EngineError {
        EngineError::one("E_PARAM", message, fix)
    }

    /// A refused op batch: the document layer's sentence already says what was rejected and that nothing changed.
    pub(crate) fn op_refused(message: String) -> EngineError {
        EngineError::one("E_PARAM", message, "Fix the op and apply the batch again; nothing was changed.")
    }

    /// A failure that is not the engine's and not the caller's (a serialization or an invariant break).
    pub(crate) fn internal(message: String) -> EngineError {
        EngineError::one("E_INTERNAL", message, "Report this with the circuit attached.")
    }

    /// The `BspiceError` instance: `args` is the message (so `str(e)` is the message) and the four attributes carry the
    /// code, the message, the fix and the diagnostics.
    pub(crate) fn to_pyerr(self, py: Python<'_>) -> PyErr {
        match self.build(py) {
            Ok(e) => e,
            Err(e) => e,
        }
    }

    fn build(self, py: Python<'_>) -> PyResult<PyErr> {
        let diags = diag_list(py, &self.diags)?;
        let err = BspiceError::new_err(self.message.clone());
        {
            let exc = err.value(py);
            exc.setattr("code", &self.code)?;
            exc.setattr("message", &self.message)?;
            exc.setattr("fix", &self.fix)?;
            exc.setattr("diags", diags)?;
        }
        Ok(err)
    }
}
