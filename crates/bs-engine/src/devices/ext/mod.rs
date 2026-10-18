//! Extended devices (owned by the ext-devices track): electromechanical
//! parts, switches, analog muxes, opto parts and the DEVICES_EXT.md set.
//!
//! The engine core asks this module first: every hook returns `None` for a
//! type it does not own, so the core tables stay untouched.

use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::Device;
use crate::diag::Diag;
use crate::params::Spec;

/// Build the model for an ext type (`None` = not an ext type).
pub fn build(_p: &Part) -> Option<Result<Box<dyn Device>, Diag>> {
    None
}

/// Pin names of an ext type in DEVICES.md order.
pub fn pin_names(_kind: &str, _variant: Option<&str>) -> Option<&'static [&'static str]> {
    None
}

/// Allowed pin counts of an ext type.
pub fn pin_counts(_kind: &str, _variant: Option<&str>) -> Option<&'static [usize]> {
    None
}

/// Parameter ranges of an ext type.
pub fn specs(_kind: &str) -> Option<Vec<Spec>> {
    None
}

/// Extra checks (variants, cross-parameter rules) for ext types.
pub fn check_part(_part: &Part, _out: &mut Vec<Diag>) {}

/// DC connectivity of an ext type for the pre-solve graph checks.
pub fn dc_info(_part: &Part) -> Option<DcInfo> {
    None
}
