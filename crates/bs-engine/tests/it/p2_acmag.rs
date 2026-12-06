//! P2 (0.7.0): `ac_mag` / `ac_phase` on a source drive the AC analysis only. Noise (input-referred), pole-zero and loop gain
//! are per unit of the source (ngspice does the same: `.noise` and `.pz` ignore `AC mag phase`), so setting them must change
//! nothing there; crates/bs-cli/tests/p2_ngspice.rs shows ngspice agrees. The AC analysis itself scales and rotates.
use crate::common;
use bs_engine::analysis::{self, SimOptions};
use common::*;

fn rc(extra: &str) -> bs_engine::Circuit {
    net(&[("V1", "vdc", &["in", "0"], &format!(r#"{{"v":1{extra}}}"#)), ("R1", "res", &["in", "out"], r#"{"r":10000,"tol":0}"#), ("C1", "cap", &["out", "0"], r#"{"c":1e-9,"tol":0}"#)])
}

#[test]
fn noise_and_pz_ignore_the_source_ac_drive() {
    let (a, b) = (rc(""), rc(r#","ac_mag":3,"ac_phase":40"#));
    let (oa, ob) = (SimOptions::for_circuit(&a), SimOptions::for_circuit(&b));
    let na = bs_engine::noise::noise(&a, "out", "V1", 100.0, 1e6, 5, &oa).unwrap();
    let nb = bs_engine::noise::noise(&b, "out", "V1", 100.0, 1e6, 5, &ob).unwrap();
    assert_eq!(na.onoise.len(), nb.onoise.len());
    for k in 0..na.onoise.len() {
        assert_eq!(na.onoise[k].to_bits(), nb.onoise[k].to_bits());
        assert_eq!(na.inoise[k].to_bits(), nb.inoise[k].to_bits());
    }
    assert_eq!(na.inoise_total.to_bits(), nb.inoise_total.to_bits());
    let pa = bs_engine::pz::pz(&a, "out", "V1", &oa).unwrap();
    let pb = bs_engine::pz::pz(&b, "out", "V1", &ob).unwrap();
    assert_eq!(pa.poles.len(), 1);
    assert_eq!(pa.poles[0].re.to_bits(), pb.poles[0].re.to_bits());
    assert_eq!(pa.gain.to_bits(), pb.gain.to_bits());
    assert!((pa.poles[0].re + 1.0 / (10e3 * 1e-9)).abs() < 1.0);
}

#[test]
fn ac_analysis_scales_and_rotates() {
    let (a, b) = (rc(""), rc(r#","ac_mag":3,"ac_phase":40"#));
    let ra = analysis::ac(&a, "V1", 100.0, 1e6, 5).unwrap();
    let rb = analysis::ac(&b, "V1", 100.0, 1e6, 5).unwrap();
    let sa = ra.series.iter().find(|s| s.name == "V(out)").unwrap();
    let sb = rb.series.iter().find(|s| s.name == "V(out)").unwrap();
    for k in 0..sa.mag_db.len() {
        assert!((sb.mag_db[k] - sa.mag_db[k] - 20.0 * 3f64.log10()).abs() < 1e-9);
        assert!((sb.phase_deg[k] - sa.phase_deg[k] - 40.0).abs() < 1e-9);
    }
}
