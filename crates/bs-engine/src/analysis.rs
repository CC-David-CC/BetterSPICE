//! Batch analyses used by Simulate (native) and the WASM build.

use crate::circuit::Circuit;
use crate::diag::{codes, Diag};
use crate::types::{AcResult, OpResult, Waves};

fn not_impl(what: &str) -> Vec<Diag> {
    vec![Diag::error(codes::E_MODEL, format!("The {what} analysis is not implemented yet."), "Wait for the next engine build.")]
}

/// DC operating point.
pub fn op(_c: &Circuit) -> Result<OpResult, Vec<Diag>> {
    Err(not_impl("operating point"))
}

/// Transient from 0 to `stop` with steps no larger than `max_step`.
pub fn tran(_c: &Circuit, _stop: f64, _max_step: f64) -> Result<Waves, Vec<Diag>> {
    Err(not_impl("transient"))
}

/// Small-signal AC: `source` is the id of a vsin/vdc used as the 1 V AC source.
pub fn ac(_c: &Circuit, _source: &str, _f_start: f64, _f_stop: f64, _pts_per_dec: u32) -> Result<AcResult, Vec<Diag>> {
    Err(not_impl("AC"))
}

/// DC sweep of a source value (`v` of a voltage source, `i` of a current source).
pub fn dc_sweep(_c: &Circuit, _source: &str, _start: f64, _stop: f64, _step: f64) -> Result<Waves, Vec<Diag>> {
    Err(not_impl("DC sweep"))
}
