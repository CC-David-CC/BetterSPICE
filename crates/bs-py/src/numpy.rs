//! The numpy arrays: one copy from the engine's `Vec<f64>` (or the AC complex column), then read-only and cached on the
//! `Result`. A cached array is the same object on every read, so an in-place edit would be seen by the next read; the
//! array is therefore flagged not writeable, and Python raises `ValueError` on an in-place edit instead of changing the
//! run.

// The re-export is public inside the crate: `crate::numpy` shadows the external `numpy` crate in modules that import
// it, so `Complex64` is reached through here.
pub(crate) use numpy::Complex64;
use numpy::{PyArray1, PyArrayMethods};
use pyo3::prelude::*;

/// `f64` -> one read-only float64 array.
pub(crate) fn float64(py: Python<'_>, values: &[f64]) -> PyResult<Py<PyAny>> {
    readonly(PyArray1::from_slice(py, values))
}

/// `Complex64` -> one read-only complex128 array (the AC response, rebuilt from magnitude and phase).
pub(crate) fn complex128(py: Python<'_>, values: &[Complex64]) -> PyResult<Py<PyAny>> {
    readonly(PyArray1::from_slice(py, values))
}

/// Clear the writeable flag of a freshly built array and hand it back as a plain Python object.
fn readonly<T: numpy::Element>(array: Bound<'_, PyArray1<T>>) -> PyResult<Py<PyAny>> {
    let view = array.readwrite().make_nonwriteable();
    let array: &Bound<'_, PyArray1<T>> = &view;
    let owned: Bound<'_, PyArray1<T>> = (*array).clone();
    Ok(owned.into_any().unbind())
}
