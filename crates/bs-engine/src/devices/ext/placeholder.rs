//! Placeholder models (DEVICES_EXT 0.2 "placeholder") for every remaining
//! DEVICES_EXT type that has no functional model yet: supply pins draw idd
//! to the ground pins, every other pin is a high-impedance input with ESD
//! clamps and a 1 GOhm leak, W_NO_MODEL once. Pin tables come from
//! `tables.rs` (the editor's ext-pins.ts), so imported designs always load
//! and simulate. Types move out of this list as they get real physics.

use super::common::*;
use super::{ic, tables};
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::Device;
use crate::diag::Diag;

/// Types handled here (a type is removed when it gets a real model).
pub const PLACEHOLDER_TYPES: &[&str] = &[
    "mcu", "display", "darr", "boostic", "charger", "batprot", "timer556", "digipot", "asensor", "bridge_sensor", "mic", "touch", "pir", "ultrasonic",
    "irrx", "inamp", "mult", "ota", "audioamp", "isense_hall", "hbridge2", "stepdrv", "psu_module", "offline", "antenna", "saw", "balun", "rfamp",
    "attenuator", "pot_dual", "xfmr_multi", "peltier", "gas",
];

pub fn owns(kind: &str) -> bool {
    PLACEHOLDER_TYPES.contains(&kind)
}

fn any_count(kind: &str, variant: Option<&str>) -> bool {
    kind == "mcu" && matches!(variant, None | Some("generic"))
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    if !owns(kind) {
        return None;
    }
    if any_count(kind, variant) {
        return ic::pin_names("chip", None);
    }
    tables::names(kind, variant)
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    if !owns(kind) {
        return None;
    }
    if any_count(kind, variant) {
        return ic::pin_counts("chip", None);
    }
    let n = tables::names(kind, variant)?.len();
    ic::pin_counts("chip", None).map(|c| &c[n - 1..n])
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    owns(kind).then(|| vec![ge0("idd")])
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    if let Some(v) = p.variant.as_deref() {
        let vs: Vec<&str> = tables::variants(&p.kind).collect();
        if !vs.is_empty() && !vs.contains(&v) {
            out.push(variant_err(p, &vs));
        }
    }
}

pub fn names_of(p: &Part) -> Vec<String> {
    if any_count(&p.kind, p.variant.as_deref()) {
        if let Some(po) = p.str("pinout") {
            let v: Vec<String> = po.split_whitespace().map(|t| t.rsplit_once(':').map_or(t, |x| x.0).to_string()).collect();
            if v.len() == p.pins.len() {
                return v;
            }
        }
        if p.pins.len() == 6 {
            return tables::names("mcu", None).unwrap().iter().map(|s| s.to_string()).collect();
        }
        return (1..=p.pins.len()).map(|k| k.to_string()).collect();
    }
    let t = tables::names(&p.kind, p.variant.as_deref()).unwrap_or(&[]);
    (0..p.pins.len()).map(|k| t.get(k).map_or_else(|| (k + 1).to_string(), |s| s.to_string())).collect()
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    owns(&p.kind).then(|| ic::placeholder_dc(p, &names_of(p)))
}

pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
    ic::Chip::build_with(p, names_of(p))
}
