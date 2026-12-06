//! Agent FX3, 20 November (findings of the device review OR1): device derivatives and charges checked against an
//! independent reference, the device's own DC curve.
//!
//! - OR1-1: the BJT's Kull quasi-saturation charges were set only for a positive epi-layer voltage and jumped by
//!   qco (K - 1) whenever the collector current reversed in saturation, so the transient current spiked to +-0.12 A
//!   from step to step around every zero crossing (ngspice, which has the same step, stops with "timestep too small").
//! - OR1-2: MOS level 3 with VMAX: gm, gds and gmbs missed the dependence through vdsat, so the AC gain of a
//!   saturated stage was 6-8 % below the slope of its own DC transfer curve (as in ngspice's mos3load.c).
//! - OR1-3 and FX4: MOS level 2 gds and gmbs (FX3), then gm (FX4), are the derivatives of the drain current.
use crate::common;
use bs_engine::analysis::{ac, dc_sweep, op_with, tran, SimOptions};
use common::*;

/// The reviewer's circuit: an NPN with RCO, base held at 0.85 V (B-C forward-biased whenever the collector is
/// below about 0.5 V), collector driven by a 0.3 V 10 kHz sine, so the collector current reverses twice a period.
#[test]
fn quasi_saturation_collector_current_is_smooth_through_its_zero_crossings() {
    let c = net(&[
        ("Q1", "npn", &["c", "b", "0"], r#"{"is":1e-15,"bf":200,"vaf":80,"rco":20,"qco":1e-10,"vo":5,"gamma":1e-11,"rc":1}"#),
        ("VB", "vdc", &["b", "0"], r#"{"v":0.85}"#),
        ("VC", "vsin", &["c", "0"], r#"{"amp":0.3,"freq":10000,"offset":0.0}"#),
    ]);
    let w = tran(&c, 2e-4, 1e-7).unwrap();
    let ic = wave(&w, "I(Q1.c)");
    let ib = wave(&w, "I(Q1.b)");
    let mut worst: f64 = 0.0;
    let mut worst_b: f64 = 0.0;
    let mut sign_changes = 0;
    for i in 1..ic.len() {
        worst = worst.max((ic[i] - ic[i - 1]).abs());
        worst_b = worst_b.max((ib[i] - ib[i - 1]).abs());
        if ic[i].signum() != ic[i - 1].signum() {
            sign_changes += 1;
        }
    }
    eprintln!("Ic sign changes {sign_changes}, largest step-to-step change of Ic {worst:e} A, of Ib {worst_b:e} A");
    // the collector current really does reverse (4 times in 2 periods, and no more: no step-to-step ringing)
    assert!((4..=6).contains(&sign_changes), "Ic changes sign {sign_changes} times");
    // the sine moves the collector by at most 1.9 mV per 0.1 us step: a few mA of Ic; before the fix 0.24 A
    assert!(worst < 5e-3, "largest step-to-step change of Ic {worst:e} A");
    assert!(worst_b < 5e-3, "largest step-to-step change of Ib {worst_b:e} A");
}

/// AC gain at 1 Hz against the central-difference slope of the DC transfer curve from a DC sweep of the same circuit.
fn ac_over_dc_slope(c: &bs_engine::Circuit, src: &str, v0: f64, dv: f64, out: &str) -> f64 {
    let w = dc_sweep(c, src, v0 - dv, v0 + dv, dv).unwrap();
    let so = wave(&w, out);
    let gdc = (so[2] - so[0]) / (2.0 * dv);
    let a = ac(c, src, 1.0, 10.0, 1).unwrap();
    let sa = a.series.iter().find(|q| q.name.eq_ignore_ascii_case(out)).unwrap();
    let gac = 10f64.powf(sa.mag_db[0] / 20.0);
    gac / gdc.abs()
}

/// AC gain at 1 Hz against the slope of the DC transfer curve from three operating points solved to reltol 1e-12
/// (the DC sweep at the default tolerances is only good to about 1e-3 of the slope on a stiff stage).
fn ac_over_tight_slope(mk: &dyn Fn(f64) -> bs_engine::Circuit, src: &str, v0: f64, dv: f64, out: &str) -> f64 {
    let o = SimOptions { reltol: 1e-12, vntol: 1e-15, abstol: 1e-18, ..SimOptions::default() };
    let vo = |x: f64| v(&op_with(&mk(x), &o).unwrap(), out);
    let gdc = (vo(v0 + dv) - vo(v0 - dv)) / (2.0 * dv);
    let a = ac(&mk(v0), src, 1.0, 10.0, 1).unwrap();
    let sa = a.series.iter().find(|q| q.name.eq_ignore_ascii_case(&format!("V({out})"))).unwrap();
    10f64.powf(sa.mag_db[0] / 20.0) / gdc.abs()
}

fn cs_stage(card: &str, vg: f64) -> bs_engine::Circuit {
    net(&[
        ("M1", "nmos:4pin", &["out", "g", "0", "bb"], card),
        ("RL", "res", &["vdd", "out"], r#"{"r":100000}"#),
        ("VDD", "vdc", &["vdd", "0"], r#"{"v":15}"#),
        ("VB", "vdc", &["bb", "0"], r#"{"v":-1}"#),
        ("VG", "vdc", &["g", "0"], &format!(r#"{{"v":{vg}}}"#)),
    ])
}

/// The reviewer's level-3 card (every parameter group on, VMAX 5e4): common-source stage, 100 k load, bulk at -1 V.
const L3: &str = r#"{"level":3,"theta":0.1,"eta":0.05,"kappa":0.2,"delta":0.5,"vto":0.7,"kp":5e-5,"gamma":0.5,"phi":0.7,"lambda":0.02,"tox":2e-8,"w":10e-6,"l":1e-6,"nsub":1e16,"uo":600,"ucrit":1e4,"uexp":0.1,"vmax":5e4,"neff":1,"xj":0.3e-6,"nfs":1e11,"bodyDiode":0}"#;

#[test]
fn mos3_vmax_ac_gain_equals_the_dc_slope() {
    for &vg in &[1.2, 1.5, 1.8, 2.5] {
        let r = ac_over_dc_slope(&cs_stage(L3, vg), "VG", vg, 1e-4, "V(out)");
        eprintln!("level 3, Vgs {vg}: AC gain / DC slope {r:.6}");
        assert!((r - 1.0).abs() < 0.01, "level 3, Vgs {vg}: AC gain / DC slope {r}");
    }
}

/// OR1-3 / FX4: the reviewer's level-2 card (VMAX, NFS, XJ, UCRIT): gds and gmbs (FX3) and gm (FX4) are exact (unit
/// test in mos.rs). Before FX3 the AC gain was 1.3 % below the DC slope, after FX3 0.4 % (gm); now within 1e-5 of the
/// slope from operating points solved to reltol 1e-12 (the DC sweep at default tolerances gives 1.001 at Vgs 2.5 V).
const L2: &str = r#"{"level":2,"vto":0.7,"kp":5e-5,"gamma":0.5,"phi":0.7,"lambda":0.02,"tox":2e-8,"nsub":1e16,"uo":600,"ucrit":1e4,"uexp":0.1,"vmax":5e4,"neff":1,"xj":0.3e-6,"nfs":1e11,"w":10e-6,"l":2e-6,"bodyDiode":0}"#;

#[test]
fn mos2_ac_gain_against_the_dc_slope() {
    for &vg in &[1.2, 1.8, 2.5] {
        let r = ac_over_dc_slope(&cs_stage(L2, vg), "VG", vg, 1e-4, "V(out)");
        let rt = ac_over_tight_slope(&|x| cs_stage(L2, x), "VG", vg, 1e-4, "out");
        eprintln!("level 2, Vgs {vg}: AC gain / DC slope {r:.6} (DC sweep), {rt:.7} (operating points at reltol 1e-12)");
        assert!((r - 1.0).abs() < 2e-3, "level 2, Vgs {vg}: AC gain / DC slope {r}");
        assert!((rt - 1.0).abs() < 1e-5, "level 2, Vgs {vg}: AC gain / tight DC slope {rt}");
    }
}

/// OR1-3 / FX4: the CD4069-style level-2 inverter of the verification suite at VIN 2.5 V. Its DC transfer slope is
/// -2.5898; ngspice's AC gives 2.208 (14.7 % low), the engine 2.499 after the gds / gmbs fix (3.5 % low: gm), and
/// the DC slope since gm is exact too (FX4). The verify sidecar lists the AC difference with ngspice as a
/// knownDifference.
#[test]
fn cmos_l2_inverter_ac_gain_against_the_dc_slope() {
    let c = bs_engine::load_path(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../verification/circuits/semi/mos_cmos_l2_inverter.bsc"))).unwrap();
    let r = ac_over_dc_slope(&c, "VIN", 2.5, 1e-4, "V(OUT)");
    eprintln!("CMOS level-2 inverter at 2.5 V: AC gain / DC slope {r:.6}");
    assert!((r - 1.0).abs() < 1e-3, "AC gain / DC slope {r}");
}
