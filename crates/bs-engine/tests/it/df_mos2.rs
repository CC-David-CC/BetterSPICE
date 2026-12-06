//! Agent DF, 7 November: MOSFET level 2 with `vmax` below the threshold.
//!
//! ngspice's quartic for `vdsat` has a negative root between `vbin` and `von`; the channel then conducts a falling
//! current with no inversion charge in it, and with `rs` in series the Newton iteration has no fixed point. The
//! engine holds `vdsat` at zero there (what ngspice itself does without `vmax`). The expected currents below come
//! from a charge-sheet integration written here (Grove-Frohman: Id = beta (J(vd) with the velocity-saturation
//! point), independent of the engine's port of `mos2load.c`).
use crate::common;
use bs_engine::analysis::{op, op_with, tran_with, SimOptions};
use common::*;

const EPS0: f64 = 8.854187817e-12;

/// The NMOS card of the CD4069-style `HC_N` (verification/circuits/semi), without `rs`, `rd` and `xj` so that the
/// channel is alone and the reference needs no narrow-channel correction; lambda is tiny so that no channel-length
/// modulation is computed from `nsub`.
const CARD: &str = r#"{"level":2,"kp":4.53e-5,"vto":0.72,"tox":5.15e-8,"nsub":2.8e15,"gamma":0.94,"phi":0.65,"vmax":150000,"delta":0.315,"ld":5.2e-7,"lambda":1e-9,"l":5e-6,"w":5e-5}"#;

/// Drain current at vbs = 0 from the physics: inversion charge q(V) = (vgs - vbin)/eta - V - g sqrt(phi + V) at channel
/// potential V; J(V) = integral of q; the velocity-saturated end of the channel is where J(V) = xv q(V); no inversion
/// charge at the source end (q(0) <= 0) means no current at all.
fn charge_sheet(vgs: f64, vds: f64) -> f64 {
    let (tox, l, ld, w, kp, vto, gamma, phi, vmax, delta) = (5.15e-8, 5e-6, 5.2e-7, 5e-5, 4.53e-5, 0.72, 0.94, 0.65f64, 1.5e5, 0.315);
    let leff = l - 2.0 * ld;
    let cox = 3.9 * EPS0 / tox;
    let beta = kp * w / leff;
    let ueff = 600e-4;
    let factor = 0.125 * delta * 2.0 * std::f64::consts::PI * 11.7 * EPS0 / (cox * leff * w) * leff;
    let eta = 1.0 + factor;
    let vbin = vto - gamma * phi.sqrt() + factor * phi;
    let a = (vgs - vbin) / eta;
    let g = gamma / eta;
    let q = |v: f64| a - v - g * (phi + v).sqrt();
    let j = |v: f64| a * v - v * v / 2.0 - g * 2.0 / 3.0 * ((phi + v).powf(1.5) - phi.powf(1.5));
    if q(0.0) <= 0.0 {
        return 0.0;
    }
    let xv = vmax * leff / ueff;
    let bisect = |f: &dyn Fn(f64) -> f64, mut lo: f64, mut hi: f64| {
        for _ in 0..200 {
            let m = 0.5 * (lo + hi);
            if f(lo) * f(m) <= 0.0 { hi = m } else { lo = m }
        }
        0.5 * (lo + hi)
    };
    let vstar = bisect(&q, 0.0, a + 1.0);
    let vdsat = bisect(&|v| j(v) - xv * q(v), 0.0, vstar);
    beta * eta * j(vds.min(vdsat))
}

fn nmos_id(vgs: f64) -> f64 {
    let c = net(&[("VD", "vdc", &["d", "0"], r#"{"v":2.5}"#), ("VG", "vdc", &["g", "0"], &format!("{{\"v\":{vgs}}}")), ("M1", "nmos", &["d", "g", "0", "0"], CARD)]);
    let r = op(&c).unwrap();
    let k = r.part_ids.iter().position(|p| p == "VD").unwrap();
    r.pin_i[k][0].abs()
}

/// Above the threshold the engine and the charge-sheet integral agree to 4 digits; below it (vbin < vgs < von) the
/// channel is off: ngspice conducts 47 uA at vgs = 0 there, falling to zero at the threshold.
#[test]
fn level2_vmax_channel_is_off_below_threshold_and_exact_above() {
    for vgs in [-0.2, -0.04, 0.0, 0.1, 0.3, 0.5, 0.7, 0.719] {
        let id = nmos_id(vgs);
        assert!(id < 1e-10, "vgs {vgs}: {id:e} A below the threshold (only the 2.5 pA of gmin may flow)");
        assert_eq!(charge_sheet(vgs, 2.5), 0.0);
    }
    for vgs in [0.75, 0.8, 1.0, 1.4, 2.5, 4.0] {
        let (id, want) = (nmos_id(vgs), charge_sheet(vgs, 2.5));
        assert!((id - want).abs() < 3e-4 * want + 3e-12, "vgs {vgs}: engine {id:e} charge sheet {want:e}");
    }
}

/// The op-point of the verification inverter with its NMOS off: the output sits on the rail. (ngspice: 4.964 V.)
#[test]
fn level2_cmos_output_reaches_the_rail_with_the_nmos_off() {
    let c = load_file("semi/mos_cmos_l2_tran.bsc");
    let r = op_with(&c, &SimOptions { reltol: 1e-6, ..SimOptions::default() }).unwrap();
    assert!((v(&r, "OUT") - 5.0).abs() < 1e-6, "OUT {}", v(&r, "OUT"));
}

/// Two fuzz circuits (a P-channel level 2 with vmax and a source resistance, switching a 100 ohm load) stopped with
/// E_TIMESTEP at reltol 1e-6: with `rs` in series the falling sub-threshold current has no Newton fixed point.
#[test]
fn level2_vmax_rs_switching_runs_at_tight_reltol() {
    let o = SimOptions { reltol: 1e-6, ..SimOptions::default() };
    let c = load_file("df_l2_vmax_rs_pmos.bsc");
    let w = tran_with(&c, 5e-6, 1e-8, &o).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(w.t.last().unwrap() >= &4.99e-6);
    let c = load_file("df_l2_vmax_rs_pmos2.bsc");
    let w = tran_with(&c, 5e-6, 1e-8, &o).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(w.t.last().unwrap() >= &4.99e-6);
}
