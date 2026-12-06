//! Newton robustness edge cases the reviewers suspected (ldo, crd, solenoid, reg).
use crate::common;
use bs_engine::*;
use common::*;

fn tran_ok(c: &Circuit, stop: f64, max_step: f64) -> Waves {
    analysis::tran(c, stop, max_step).unwrap_or_else(|d| panic!("{d:#?}"))
}

/// iq = 0 and OUT driven by a pulse up to IN's own level: the pass element sits exactly at
/// zero dropout with no quiescent current to steady it.
#[test]
fn ldo_iq0_out_pulsed_to_vin() {
    for r in ["1e-3", "1", "100"] {
        let c = net_var(
            &[
                ("V1", "vdc", &["in", "0"], r#"{"v":5}"#),
                ("U1", "ldo", &["in", "0", "out"], r#"{"iq":0}"#),
                ("VP", "vpulse", &["p", "0"], r#"{"v1":0,"v2":5,"delay":1e-4,"rise":1e-6,"fall":1e-6,"width":2e-4,"period":5e-4}"#),
                ("RP", "res", &["p", "out"], &format!(r#"{{"r":{r}}}"#)),
            ],
            &[("U1", "fixed3")],
        );
        tran_ok(&c, 1e-3, 1e-6);
    }
}

/// A 79xx with a 1 Mohm output resistance (a nearly open output stage).
#[test]
fn ldo_neg3_high_rout() {
    let c = net_var(
        &[("V1", "vdc", &["in", "0"], r#"{"v":-9}"#), ("U1", "ldo", &["0", "in", "out"], r#"{"rout":1e6}"#), ("RL", "res", &["out", "0"], r#"{"r":100}"#)],
        &[("U1", "neg3")],
    );
    let t0 = std::time::Instant::now();
    analysis::op(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    tran_ok(&c, 1e-3, 1e-5);
    let mut l = Live::new(&c).unwrap();
    let r = l.advance(1e-3, 1e4);
    assert!(!r.stopped, "{:#?}", r.diags);
    assert!(t0.elapsed().as_secs_f64() < 20.0, "took {:?}", t0.elapsed());
}

/// Jumping the regulated current of a CRD while running.
#[test]
fn crd_ip_jump_live() {
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":12}"#), ("D1", "crd", &["in", "k"], r#"{"ip":1e-3}"#), ("R1", "res", &["k", "0"], r#"{"r":1000}"#)]);
    let mut l = Live::new(&c).unwrap();
    l.advance(1e-4, 1e4);
    for ip in [0.5, 1e-6, 0.02, 10.0, 1e-3] {
        l.set_param("D1", "ip", ip).unwrap_or_else(|d| panic!("ip {ip}: {d:#?}"));
        let r = l.advance(1e-4, 1e4);
        assert!(!r.stopped, "ip {ip}: {:#?}", r.diags);
    }
}

/// A 1 ns stroke time must not drag the whole circuit to 1e-11 s steps.
#[test]
fn solenoid_fast_t_move_step() {
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":12}"#), ("K1", "solenoid", &["in", "0"], r#"{"t_move":1e-9}"#)]);
    let w = tran_ok(&c, 1e-3, 1e-4);
    assert!(w.t.len() < 20_000, "{} points for 1 ms", w.t.len());
}

/// Ripple amplitude at or above what the output resistance and current limit can carry.
#[test]
fn reg_ripple_above_rout_ilim() {
    for ripple in ["0.05", "0.5", "5"] {
        let c = net(&[
            ("V1", "vdc", &["in", "0"], r#"{"v":12}"#),
            ("U1", "reg", &["in", "out", "0"], &format!(r#"{{"kind":"buck","vset":5,"rout":0.05,"ilim":1,"ripple":{ripple},"fsw":1e5}}"#)),
            ("RL", "res", &["out", "0"], r#"{"r":10}"#),
            ("C1", "cap", &["out", "0"], r#"{"c":1e-6}"#),
        ]);
        tran_ok(&c, 2e-4, 5e-7);
    }
    // unloaded: the first ripple step moves the target 1 V while rout * ilim = 50 mV; the output
    // current is flat there and Newton jumped OUT to -1 GV (E_TIMESTEP at t = 0)
    let c = net(&[("V1", "vdc", &["in", "0"], r#"{"v":12}"#), ("U1", "reg", &["in", "out", "0"], r#"{"kind":"buck","vset":5,"rout":0.05,"ilim":1,"ripple":1,"fsw":1e5}"#)]);
    let w = tran_ok(&c, 1e-4, 5e-7);
    let hi = wave(&w, "V(out)").iter().cloned().fold(f64::MIN, f64::max);
    assert!((hi - 6.0).abs() < 0.05, "ripple peak {hi}");
}
