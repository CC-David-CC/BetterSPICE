//! Python API for the BetterSPICE engine (pyo3, abi3-py39).
//!
//! `import betterspice as bs` loads a `.bsc` circuit (or builds one with the document ops), runs `op`, `tran`, `ac`
//! and `dc` on the native engine, and returns the results as numpy arrays (float64, complex128 for AC). Waveform
//! math (`ddt(V(OUT))`, `V(A,B)`, `xy(...)`) is the engine's own, and the measurements, the diagnostics and the
//! ngspice deck are the CLI's.
//!
//! This API runs the native engine only: a circuit with a vendor model (`subckt`, `lib`, `modelId`) is refused with
//! `E_MODEL` and the fix (run it with `bspice` or the app's Simulate, which use ngspice).

#![deny(unsafe_op_in_unsafe_fn)]

mod build;
mod circuit;
mod diag;
mod json;
mod measure;
mod numpy;
mod result;

use pyo3::create_exception;
use pyo3::prelude::*;

create_exception!(
    betterspice,
    BspiceError,
    pyo3::exceptions::PyException,
    "A BetterSPICE failure: code, message, fix and the diagnostics that came with it."
);

/// Python API for the BetterSPICE circuit simulator.
///
/// A `.bsc` circuit (Circuit.load / Circuit.from_json / the document ops through Circuit.apply), the native engine's
/// op, tran, ac and dc analyses, numpy results, waveform math, measurements, diagnostics and the ngspice deck.
///
/// The API runs the native engine only. A circuit with a vendor model (a subckt, or a part with `lib` / `modelId`) is
/// refused with E_MODEL; run it with bspice or the app's Simulate, which run vendor models in ngspice.
///
/// The result arrays are read-only: an in-place edit raises ValueError instead of changing the run.
#[pymodule]
fn betterspice(m: &Bound<'_, PyModule>) -> PyResult<()> {
    let py = m.py();
    m.add("__version__", env!("CARGO_PKG_VERSION"))?;
    m.add("BspiceError", py.get_type::<BspiceError>())?;
    m.add_class::<circuit::PyCircuit>()?;
    m.add_class::<result::PyRunResult>()?;
    m.add_class::<measure::PyMeasurements>()?;
    m.add_class::<measure::PyMeasurement>()?;
    m.add_class::<diag::PyDiag>()?;
    m.add_class::<circuit::PyApplyResult>()?;
    Ok(())
}
