//! Agent FX4, 20 November: the BJT's bias-dependent base resistance (RBM, IRB) has its derivative in the matrix, so
//! the small-signal gain is the derivative of the large-signal transfer curve (checked against the DC sweep).
use crate::common;
use bs_engine::analysis::{ac, op_with, SimOptions};
use common::*;

/// AC gain at 1 Hz against the slope of the DC transfer curve from three operating points solved to reltol 1e-12
/// (a DC sweep at the default tolerances is only good to about 1e-4 of the slope here).
fn ac_over_tight_slope(mk: &dyn Fn(f64) -> bs_engine::Circuit, src: &str, v0: f64, dv: f64, out: &str) -> f64 {
    let o = SimOptions { reltol: 1e-12, vntol: 1e-15, abstol: 1e-18, ..SimOptions::default() };
    let vo = |x: f64| v(&op_with(&mk(x), &o).unwrap(), out);
    let gdc = (vo(v0 + dv) - vo(v0 - dv)) / (2.0 * dv);
    let a = ac(&mk(v0), src, 1.0, 10.0, 1).unwrap();
    let sa = a.series.iter().find(|q| q.name.eq_ignore_ascii_case(&format!("V({out})"))).unwrap();
    let gac = 10f64.powf(sa.mag_db[0] / 20.0);
    eprintln!("  {src} {v0}: AC gain {gac:.7}, DC slope {:.7}", gdc.abs());
    gac / gdc.abs()
}

/// FX4: a common-emitter stage whose base resistance is bias-dependent (RB 200, RBM 20, IRB 1e-4, IKF): the AC gain
/// equals the slope of its own DC transfer curve. ngspice's bjtload.c stamps gx as a plain conductance (no d gx / d v),
/// so its AC gain, and BetterSPICE's before 1.0.0, is low by the base resistance's modulation (1.2 % on the review's
/// amp/npn stage). Also the RBM-only card (gx through qb) and a stage driven through a source resistance.
#[test]
fn bjt_bias_dependent_base_resistance_ac_gain_equals_the_dc_slope() {
    let cards = [
        r#"{"is":1e-14,"bf":150,"vaf":60,"ikf":0.05,"rb":200,"rbm":20,"irb":1e-4,"cje":1e-12,"cjc":5e-13}"#,
        r#"{"is":1e-14,"bf":150,"vaf":60,"ikf":0.05,"ikr":0.01,"var":15,"rb":300,"rbm":10}"#,
        r#"{"is":1e-14,"bf":100,"rb":500,"rbm":50,"irb":1e-5,"re":1,"rc":5}"#,
    ];
    for card in cards {
        for &(vb, rs) in &[(0.66, 1.0), (0.72, 1.0), (0.76, 1.0), (1.5, 20000.0)] {
            let mk = |x: f64| {
                net(&[
                    ("Q1", "npn", &["out", "b", "0"], card),
                    ("RS", "res", &["in", "b"], &format!(r#"{{"r":{rs}}}"#)),
                    ("RL", "res", &["vcc", "out"], r#"{"r":100}"#),
                    ("VCC", "vdc", &["vcc", "0"], r#"{"v":12}"#),
                    ("VIN", "vdc", &["in", "0"], &format!(r#"{{"v":{x}}}"#)),
                ])
            };
            let r = ac_over_tight_slope(&mk, "VIN", vb, 1e-5, "out");
            eprintln!("CE stage, VIN {vb} V, RS {rs}: AC gain / DC slope {r:.7} ({card})");
            assert!((r - 1.0).abs() < 1e-4, "VIN {vb}, RS {rs}: AC gain / DC slope {r} ({card})");
        }
    }
}

/// FX4: the TIP31C card of the verification suite (RB 164.8, RBM 0.1, IRB 124 nA: rbb falls from 165 to a few ohms
/// over the base current) in `verification/circuits/semi/bjt_temp_100` and `bjt_temp_m40`, VB 1 V through 1 k:
/// the AC gain at V(B3) and V(C3) equals the slope of the circuit's own DC transfer curve. ngspice (and BetterSPICE
/// before 1.0.0) gives an AC gain off by up to 0.1 dB there (V(B3) at -40 C); both sidecars list it.
#[test]
fn tip31c_ac_gain_equals_the_dc_slope_in_the_temperature_circuits() {
    for f in ["bjt_temp_100", "bjt_temp_m40"] {
        let path = format!("{}/../../verification/circuits/semi/{f}.bsc", env!("CARGO_MANIFEST_DIR"));
        let base = bs_engine::load_path(std::path::Path::new(&path)).unwrap();
        let mk = |x: f64| {
            let mut c = base.clone();
            let i = c.part_index("VB").unwrap();
            c.parts[i].p.insert("v".into(), serde_json::json!(x));
            c
        };
        for out in ["B3", "C3"] {
            let r = ac_over_tight_slope(&mk, "VB", 1.0, 1e-5, out);
            eprintln!("{f} V({out}): AC gain / DC slope {r:.7}");
            assert!((r - 1.0).abs() < 1e-5, "{f} V({out}): AC gain / DC slope {r}");
        }
    }
}
