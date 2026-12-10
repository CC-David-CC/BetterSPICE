//! Python objects <-> `serde_json::Value`: the document, the ops, the measurement definitions and the `Diag.apply`
//! setup changes. The shapes are the CLI's and the app's JSON shapes, so `docs/AGENT_API.md` and
//! `docs/ARCHITECTURE.md` describe them.

use pyo3::exceptions::{PyTypeError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::{PyBool, PyDict, PyList, PyString, PyTuple};
use pyo3::IntoPyObjectExt;
use serde_json::Value;

/// A Python object as JSON. Dict keys must be strings; a NaN or an infinite float is refused (JSON has no such
/// number).
pub(crate) fn to_json(obj: &Bound<'_, PyAny>) -> PyResult<Value> {
    if obj.is_none() {
        return Ok(Value::Null);
    }
    if obj.is_instance_of::<PyBool>() {
        return Ok(Value::Bool(obj.is_truthy()?));
    }
    if let Ok(i) = obj.extract::<i64>() {
        return Ok(Value::from(i));
    }
    if let Ok(u) = obj.extract::<u64>() {
        return Ok(Value::from(u));
    }
    if let Ok(f) = obj.extract::<f64>() {
        return match serde_json::Number::from_f64(f) {
            Some(n) => Ok(Value::Number(n)),
            None => Err(PyValueError::new_err("NaN and infinity are not circuit values: pass a finite float.")),
        };
    }
    if let Ok(s) = obj.extract::<String>() {
        return Ok(Value::String(s));
    }
    if obj.is_instance_of::<PyList>() || obj.is_instance_of::<PyTuple>() {
        let mut out = Vec::new();
        for item in obj.try_iter()? {
            out.push(to_json(&item?)?);
        }
        return Ok(Value::Array(out));
    }
    if obj.is_instance_of::<PyDict>() {
        let d = match obj.cast::<PyDict>() {
            Ok(d) => d,
            Err(_) => return Err(PyTypeError::new_err("Expected a dict.")),
        };
        let mut out = serde_json::Map::new();
        for (k, v) in d.iter() {
            if !k.is_instance_of::<PyString>() {
                return Err(PyTypeError::new_err(format!("Circuit keys are strings, not {}.", type_name(&k))));
            }
            out.insert(k.extract::<String>()?, to_json(&v)?);
        }
        return Ok(Value::Object(out));
    }
    Err(PyTypeError::new_err(format!(
        "Expected a JSON value (dict, list, tuple, str, int, float, bool or None), not {}.",
        type_name(obj)
    )))
}

/// JSON as the Python objects `json.loads` gives: dict, list, str, int, float, bool, None.
pub(crate) fn to_py(py: Python<'_>, v: &Value) -> PyResult<Py<PyAny>> {
    match v {
        Value::Null => Ok(py.None()),
        Value::Bool(b) => b.into_py_any(py),
        Value::Number(n) => match (n.as_i64(), n.as_u64(), n.as_f64()) {
            (Some(i), _, _) => i.into_py_any(py),
            (_, Some(u), _) => u.into_py_any(py),
            (_, _, Some(f)) => f.into_py_any(py),
            _ => Err(PyValueError::new_err("A stored number could not be read.")),
        },
        Value::String(s) => s.into_py_any(py),
        Value::Array(a) => {
            let list = PyList::empty(py);
            for x in a {
                list.append(to_py(py, x)?)?;
            }
            Ok(list.into_any().unbind())
        }
        Value::Object(m) => {
            let d = PyDict::new(py);
            for (k, x) in m {
                d.set_item(k, to_py(py, x)?)?;
            }
            Ok(d.into_any().unbind())
        }
    }
}

/// The Python type name, for a message that names what the caller passed.
pub(crate) fn type_name(obj: &Bound<'_, PyAny>) -> String {
    match obj.get_type().name() {
        Ok(n) => n.to_string(),
        Err(_) => "object".to_string(),
    }
}

/// The Python type name of a JSON value (for a message about an argument that is not an op list).
pub(crate) fn type_name_of_value(v: &Value) -> &'static str {
    match v {
        Value::Null => "None",
        Value::Bool(_) => "bool",
        Value::Number(_) => "number",
        Value::String(_) => "str",
        Value::Array(_) => "list",
        Value::Object(_) => "dict",
    }
}
