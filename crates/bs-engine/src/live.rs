//! Live transient for the interactive view.

use crate::circuit::Circuit;
use crate::diag::{codes, Diag};
use crate::types::{Frame, Report};

fn not_impl() -> Diag {
    Diag::error(codes::E_MODEL, "The live engine is not implemented yet.", "Wait for the next engine build.")
}

/// Live transient simulation. Call `advance` every UI frame.
pub struct Live {
    circuit: Circuit,
    frame: Frame,
}

impl Live {
    /// Build the simulator and solve the DC operating point.
    pub fn new(c: &Circuit) -> Result<Live, Vec<Diag>> {
        let _ = (&c.parts, Live { circuit: c.clone(), frame: Frame::default() });
        Err(vec![not_impl()])
    }
    /// Step until `sim_seconds` of simulated time passed or `max_wall_ms` elapsed.
    pub fn advance(&mut self, _sim_seconds: f64, _max_wall_ms: f64) -> Report {
        Report { diags: vec![not_impl()], stopped: true, ..Report::default() }
    }
    pub fn frame(&self) -> &Frame {
        &self.frame
    }
    pub fn circuit(&self) -> &Circuit {
        &self.circuit
    }
    pub fn set_param(&mut self, _part: &str, _key: &str, _value: f64) -> Result<(), Diag> {
        Err(not_impl())
    }
    pub fn edit(&mut self, c: &Circuit) -> Result<(), Vec<Diag>> {
        self.circuit = c.clone();
        Err(vec![not_impl()])
    }
}
