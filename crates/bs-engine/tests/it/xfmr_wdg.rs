//! `xfmr_wdg` (transformer with any windings and taps): every number is checked against a hand calculation,
//! see docs/TRANSFORMER.md for the formulas.
use crate::common;
use bs_engine::*;
use common::*;
use std::f64::consts::PI;

const MU0: f64 = 4e-7 * PI;

fn s<'a>(w: &'a Waves, name: &str) -> &'a [f64] {
    wave(w, name)
}

/// peak |x| of a series over [t0, t1]
fn peak(w: &Waves, name: &str, t0: f64, t1: f64) -> f64 {
    let v = s(w, name);
    w.t.iter().zip(v).filter(|(t, _)| **t >= t0 && **t <= t1).fold(0.0f64, |a, (_, x)| a.max(x.abs()))
}

/// mean of f(k) over [t0, t1] (trapezoid on the time grid)
fn mean_of(w: &Waves, t0: f64, t1: f64, f: impl Fn(usize) -> f64) -> f64 {
    let mut acc = 0.0;
    for k in 1..w.t.len() {
        let (a, b) = (w.t[k - 1].max(t0), w.t[k].min(t1));
        if b > a {
            acc += 0.5 * (f(k - 1) + f(k)) * (b - a);
        }
    }
    acc / (t1 - t0)
}

fn wdg(name: &str, pins: &[&str], turns: &[f64], extra: &str) -> String {
    let p: Vec<String> = pins.iter().map(|x| format!("\"{x}\"")).collect();
    let t: Vec<String> = turns.iter().map(|x| format!("{x}")).collect();
    format!("{{\"name\":\"{name}\",\"pins\":[{}],\"turns\":[{}]{}{}}}", p.join(","), t.join(","), if extra.is_empty() { "" } else { "," }, extra)
}
fn params(windings: &[String], extra: &str) -> String {
    format!("{{\"windings\":[{}]{}{}}}", windings.join(","), if extra.is_empty() { "" } else { "," }, extra)
}

#[test]
fn voltage_ratio_at_every_tap() {
    // 100 turns primary; secondary of two sections of 20 and 40 turns with three terminals
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":10000}"#),
        ("T1", "xfmr_wdg", &["p", "0", "0", "a", "b"], &params(&[wdg("Pri", &["P1", "P2"], &[100.0], ""), wdg("Sec", &["S1", "S2", "S3"], &[20.0, 40.0], "")], r#""lp":0.05,"k":1"#)),
        ("RA", "res", &["a", "0"], r#"{"r":1e6}"#),
        ("RB", "res", &["b", "0"], r#"{"r":1e6}"#),
    ]);
    let w = analysis::tran(&c, 5e-4, 1e-6).unwrap();
    let (va, vb) = (peak(&w, "V(a)", 3e-4, 5e-4), peak(&w, "V(b)", 3e-4, 5e-4));
    eprintln!("NUM taps: V(20 turns) {va:.4} V (hand 2.0), V(60 turns) {vb:.4} V (hand 6.0)");
    // V(S2) - V(S1) = 10 * 20/100, V(S3) - V(S1) = 10 * 60/100
    assert!((va - 2.0).abs() < 0.01, "tap at 20 turns: {va}");
    assert!((vb - 6.0).abs() < 0.03, "tap at 60 turns: {vb}");
    // in phase with the primary (dot at the first pin of both)
    let k = w.t.partition_point(|&t| t < 4.25e-4);
    // the dot is at S1 (grounded): V(S1) - V(S2) follows V(P1) - V(P2), so the taps are below ground when V(p) is up
    assert!(s(&w, "V(p)")[k] > 9.0 && s(&w, "V(a)")[k] < -1.9 && s(&w, "V(b)")[k] < -5.8);
}

#[test]
fn current_ratio_and_polarity() {
    // 100:20 turns, 5 ohm on the 20-turn winding; Lp 5 H so the magnetising current is 0.3 mA
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":10000}"#),
        ("T1", "xfmr_wdg", &["p", "0", "s", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[100.0], ""), wdg("Sec", &["S1", "S2"], &[20.0], "")], r#""lp":5,"k":1"#)),
        ("RL", "res", &["s", "0"], r#"{"r":5}"#),
    ]);
    let w = analysis::tran(&c, 5e-4, 1e-6).unwrap();
    let vs = peak(&w, "V(s)", 3e-4, 5e-4);
    assert!((vs - 2.0).abs() < 0.01, "{vs}");
    eprintln!("NUM current ratio: Is {:.5} A (hand 0.4), Ip {:.5} A (hand 0.08)", peak(&w, "I(T1.S1)", 3e-4, 5e-4), peak(&w, "I(T1.P1)", 3e-4, 5e-4));
    // secondary current 2 V / 5 ohm = 0.4 A peak, primary current 0.4 * 20/100 = 0.08 A
    let ip = peak(&w, "I(T1.P1)", 3e-4, 5e-4);
    let is = peak(&w, "I(T1.S1)", 3e-4, 5e-4);
    assert!((is - 0.4).abs() < 0.002, "{is}");
    assert!((ip - 0.08).abs() < 0.0008, "{ip}");
    // currents into the two dots cancel (ampere-turns): 100 ip + 20 is = 0 at every instant
    let (a, b) = (s(&w, "I(T1.P1)"), s(&w, "I(T1.S1)"));
    for k in w.t.partition_point(|&t| t < 3e-4)..w.t.len() {
        assert!((100.0 * a[k] + 20.0 * b[k]).abs() < 0.05, "k={k} {} {}", a[k], b[k]);
    }
}

#[test]
fn polarity_dot_flip_and_reversed_section() {
    // three identical secondaries of 50 turns: plain, dot at the end (flip), second section wound back
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":10000}"#),
        (
            "T1",
            "xfmr_wdg",
            &["p", "0", "a", "0", "b", "0", "c", "m", "0"],
            &params(
                &[
                    wdg("Pri", &["P1", "P2"], &[50.0], ""),
                    wdg("Plain", &["A1", "A2"], &[50.0], ""),
                    wdg("Flip", &["B1", "B2"], &[50.0], r#""flip":true"#),
                    wdg("Rev", &["C1", "C2", "C3"], &[30.0, 20.0], r#""rev":[false,true]"#),
                ],
                r#""lp":1,"k":1"#,
            ),
        ),
        ("R1", "res", &["a", "0"], r#"{"r":1e6}"#),
        ("R2", "res", &["b", "0"], r#"{"r":1e6}"#),
        ("R3", "res", &["c", "0"], r#"{"r":1e6}"#),
        ("R4", "res", &["m", "0"], r#"{"r":1e6}"#),
    ]);
    let w = analysis::tran(&c, 5e-4, 1e-6).unwrap();
    let k = w.t.partition_point(|&t| t < 4.25e-4);
    let (p, a, b, cc, m) = (s(&w, "V(p)")[k], s(&w, "V(a)")[k], s(&w, "V(b)")[k], s(&w, "V(c)")[k], s(&w, "V(m)")[k]);
    assert!(p > 9.0, "{p}");
    assert!((a - p).abs() < 0.1, "plain winding in phase: {a} vs {p}");
    // flip: the dot is at the last terminal; with that pin at ground, the first pin B1 is opposite to the primary
    assert!((b + p).abs() < 0.1, "flipped winding out of phase: {b} vs {p}");
    // Rev: terminals C1 (net c), C2 (net 0... wired to m), C3: the section C1-C2 follows the primary, C2-C3 opposes it
    // winding "Rev" pins are nets c, m, 0: V(c) - V(m) = +30/50 p, V(m) - 0 = -20/50 p
    assert!((cc - m - 0.6 * p).abs() < 0.1, "{cc} {m} {p}");
    assert!((m + 0.4 * p).abs() < 0.1, "{m} {p}");
}

fn ac_inductance(c: &Circuit, f: f64, r: f64) -> f64 {
    let a = analysis::ac(c, "V1", f, f, 1).unwrap();
    let h = 10f64.powf(a.get("V(p)").unwrap().mag_db[0] / 20.0);
    // V(p)/V(in) = jwL / (R + jwL), |H|^2 = (wL)^2 / (R^2 + (wL)^2)
    let wl = r * h / (1.0 - h * h).sqrt();
    wl / (2.0 * PI * f)
}

fn single(winding_extra: &str, core: &str, turns: f64) -> Circuit {
    net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":0}"#),
        ("R1", "res", &["in", "p"], r#"{"r":100}"#),
        ("T1", "xfmr_wdg", &["p", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[turns], winding_extra)], core)),
    ])
}

#[test]
fn inductance_from_al_times_n_squared() {
    // AL = 2000 nH, 50 turns -> 2000e-9 * 2500 = 5 mH
    let c = single("", r#""core":"al","al":2e-6,"k":1"#, 50.0);
    let l = ac_inductance(&c, 3183.1, 100.0);
    eprintln!("NUM AL: L = {l:.6e} H (hand 5e-3)");
    assert!((l - 5e-3).abs() / 5e-3 < 1e-3, "{l}");
}

#[test]
fn inductance_of_a_gapped_core_is_n_squared_over_reluctance_sum() {
    // Ae 100 mm2, le 50 mm, mur 2000, gap 1 mm, 30 turns
    let (ae, le, mur, lg, n) = (1e-4, 0.05, 2000.0, 1e-3, 30.0);
    let rel = le / (MU0 * mur * ae) + lg / (MU0 * ae);
    let want = n * n / rel;
    assert!((want - 110.3e-6).abs() < 0.2e-6, "hand value {want}");
    let c = single("", &format!("\"core\":\"geom\",\"ae\":{ae},\"le\":{le},\"mur\":{mur},\"lg\":{lg},\"k\":1"), n);
    let l = ac_inductance(&c, 145000.0, 100.0);
    eprintln!("NUM gap: L = {l:.6e} H (hand {want:.6e})");
    assert!((l - want).abs() / want < 2e-3, "{l} vs {want}");
    // the gap dominates: 97.5 % of the reluctance
    assert!(lg / (MU0 * ae) / rel > 0.97);
    // an ungapped core has the permeability of the material: much more inductance
    let c0 = single("", &format!("\"core\":\"geom\",\"ae\":{ae},\"le\":{le},\"mur\":{mur},\"lg\":0,\"k\":1"), n);
    let l0 = ac_inductance(&c0, 3500.0, 100.0);
    assert!((l0 - n * n * MU0 * mur * ae / le).abs() / l0 < 2e-3, "{l0}");
}

/// Flux linkage curve of the model, written out here independently: lambda = Lsat i + lam_c x / (1 + x^4)^(1/4).
fn lam(i: f64, lm: f64, lsat: f64, lamc: f64) -> f64 {
    let i0 = lamc / (lm - lsat);
    let x = i / i0;
    lsat * i + lamc * x / (1.0 + x.powi(4)).powf(0.25)
}
fn inv_lam(l: f64, lm: f64, lsat: f64, lamc: f64) -> f64 {
    let (mut lo, mut hi) = (0.0, 1e6);
    for _ in 0..200 {
        let mid = 0.5 * (lo + hi);
        if lam(mid, lm, lsat, lamc) < l {
            lo = mid
        } else {
            hi = mid
        }
    }
    0.5 * (lo + hi)
}

fn sat_circuit(extra: &str) -> Circuit {
    // 20 turns, Lp 1 mH, Ae 40 mm2, Bsat 0.3 T: lam_c = 20 * 0.3 * 40e-6 = 2.4e-4 Wb turn, I0 = 0.24 A
    net(&[
        ("V1", "vpulse", &["p", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-9,"fall":1e-9,"width":1,"period":2}"#),
        ("T1", "xfmr_wdg", &["p", "0", "s", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[20.0], ""), wdg("Sec", &["S1", "S2"], &[20.0], "")], &format!("\"lp\":1e-3,\"k\":1,\"ae\":4e-5,\"bsat\":0.3,\"lsat\":0.02{extra}"))),
        ("RS", "res", &["s", "0"], r#"{"r":1e7}"#),
    ])
}

#[test]
fn saturation_current_and_flux_against_bsat_ae_n_over_l() {
    let (lm, lamc) = (1e-3f64, 20.0 * 0.3 * 4e-5);
    let lsat = 0.02 * lm;
    let i0 = lamc / (lm - lsat);
    // the formula of the task: Isat = Bsat Ae N / L (L = Lm - Lsat here)
    assert!((i0 - 0.3 * 4e-5 * 20.0 / (lm - lsat)).abs() < 1e-12);
    let c = sat_circuit("");
    let w = analysis::tran(&c, 2e-4, 1e-7).unwrap();
    // flux linkage after t of a 5 V step: lambda = 5 t (the winding resistance is 1 uOhm)
    for &t in &[6e-6, 21e-6, 41e-6, 60e-6, 100e-6, 150e-6] {
        let lam_t = 5.0 * (t - 1e-6);
        let want_i = inv_lam(lam_t, lm, lsat, lamc);
        let got = wave_at(&w, "I(T1.P1)", t);
        assert!((got - want_i).abs() / want_i < 0.03, "t={t}: i = {got} vs {want_i}");
    }
    // in the linear part: i = V t / L exactly (within the knee's 0.2 %): 5 V * 5 us / 1 mH = 25 mA
    let lin = wave_at(&w, "I(T1.P1)", 6e-6);
    assert!((lin - 0.025).abs() / 0.025 < 0.01, "{lin}");
    // the knee current: where the core flux reaches 2^-1/4 of Bsat Ae N, i.e. at t = lambda(I0) / V
    let t_knee = 1e-6 + lam(i0, lm, lsat, lamc) / 5.0;
    let ik = wave_at(&w, "I(T1.P1)", t_knee);
    eprintln!("NUM saturation: current at the knee {ik:.5} A, Bsat Ae N / L = {i0:.5} A; slope after {:.3e} A/s (V/Lsat = {:.3e})", (wave_at(&w, "I(T1.P1)", 110e-6) - wave_at(&w, "I(T1.P1)", 100e-6)) / 10e-6, 5.0 / lsat);
    assert!((ik - i0).abs() / i0 < 0.03, "knee current {ik} vs Bsat Ae N / L = {i0}");
    // past the flux limit (lam_c / V = 48 us) the current runs away at V / Lsat: the spike
    let (a, b) = (wave_at(&w, "I(T1.P1)", 100e-6), wave_at(&w, "I(T1.P1)", 110e-6));
    let slope = (b - a) / 10e-6;
    assert!((slope - 5.0 / lsat).abs() / (5.0 / lsat) < 0.1, "slope {slope} vs {}", 5.0 / lsat);
    assert!(b > 10.0, "spike {b}");
}

#[test]
fn flux_density_readout_equals_volt_seconds_over_n_ae() {
    let c = sat_circuit(r#","lsat":0.0001"#);
    let mut l = Live::new(&c).expect("live");
    // 1 us delay, then 5 V: B(t) = V t / (N Ae) = 5 * 10 us / (20 * 40e-6) = 0.0625 T at 11 us
    l.set_dt(1e-8);
    l.advance(11e-6, 1e9);
    let names = &l.frame().extra_names;
    let pi = l.circuit().parts.iter().position(|p| p.id == "T1").unwrap();
    let kb = names[pi].iter().position(|n| n == "B").expect("B readout");
    let b = l.frame().extra[pi][kb];
    let t = l.frame().t;
    let want = 5.0 * (t - 1e-6) / (20.0 * 4e-5);
    eprintln!("NUM flux density: B = {b:.5} T at t = {t:.3e} s (V t / N Ae = {want:.5} T)");
    assert!((b - want).abs() / want < 0.02, "B {b} vs {want} at t={t}");
}

#[test]
fn leakage_energy_rings_into_a_capacitor() {
    // primary leakage 2 uH (referred to the primary), secondary shorted through 1 uOhm: L_sc = 2 uH. 2 A in it, then the
    // source is released: the energy 1/2 L I^2 = 4 uJ goes into C = 1 nF: V = I sqrt(L / C) = 89.4 V
    let c = net(&[
        ("V1", "vpulse", &["src", "0"], r#"{"v1":20000,"v2":0,"delay":2e-6,"rise":1e-9,"fall":1e-9,"width":1,"period":2}"#),
        ("RS", "res", &["src", "a"], r#"{"r":10000}"#),
        ("CC", "cap", &["a", "0"], r#"{"c":1e-9}"#),
        ("T1", "xfmr_wdg", &["a", "0", "0", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[10.0], r#""llk":2e-6"#), wdg("Sec", &["S1", "S2"], &[10.0], r#""llk":0"#)], r#""lp":1e-3,"k":1"#)),
    ]);
    // pulse "v1 20000 -> v2 0" starts high at t = 0: the op point has 2 A in the short
    let w = analysis::tran(&c, 6e-6, 1e-9).unwrap();
    let vmax = peak(&w, "V(a)", 2e-6, 6e-6);
    let hand = 2.0 * (2e-6f64 / 1e-9).sqrt();
    eprintln!("NUM leakage: ring peak {vmax:.3} V, hand I sqrt(L/C) = {hand:.3} V");
    assert!((vmax - hand).abs() / hand < 0.03, "{vmax} vs {hand}");
    // energy: 1/2 C V^2 against 1/2 L I^2
    let e_c = 0.5 * 1e-9 * vmax * vmax;
    let e_l = 0.5 * 2e-6 * 4.0;
    assert!((e_c - e_l).abs() / e_l < 0.06, "{e_c} vs {e_l}");
}

#[test]
fn lossless_transformer_conserves_energy_over_a_cycle() {
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":10000}"#),
        ("T1", "xfmr_wdg", &["p", "0", "s", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[40.0], ""), wdg("Sec", &["S1", "S2"], &[20.0], "")], r#""lp":2e-3,"k":0.99"#)),
        ("RL", "res", &["s", "0"], r#"{"r":2}"#),
    ]);
    let w = analysis::tran(&c, 1e-3, 5e-7).unwrap();
    let (t0, t1) = (5e-4, 1e-3);
    let v = s(&w, "V(p)");
    let i = s(&w, "I(T1.P1)");
    let vs = s(&w, "V(s)");
    let pin = mean_of(&w, t0, t1, |k| v[k] * i[k]);
    let pout = mean_of(&w, t0, t1, |k| vs[k] * vs[k] / 2.0);
    eprintln!("NUM energy: Pin {pin:.5} W, Pout {pout:.5} W");
    assert!(pin > 1.0, "{pin}");
    assert!((pin - pout).abs() / pin < 0.004, "in {pin} W, out {pout} W");
}

#[test]
fn saturating_core_stores_and_returns_energy_with_no_net_loss() {
    // driven past its volt-seconds: a big reactive current, but over whole cycles the net energy into a lossless core is 0
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":20,"freq":10000}"#),
        ("RP", "res", &["p", "q"], r#"{"r":0.05}"#),
        ("T1", "xfmr_wdg", &["q", "0", "s", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[20.0], ""), wdg("Sec", &["S1", "S2"], &[20.0], "")], r#""lp":1e-3,"k":1,"ae":4e-5,"bsat":0.3,"lsat":0.05"#)),
        ("RS", "res", &["s", "0"], r#"{"r":1e7}"#),
    ]);
    // volt-seconds of a 20 V / 10 kHz sine: 20 / (2 pi 1e4) = 318 uV s against lam_c = 240 uV s: saturates
    let w = analysis::tran(&c, 6e-4, 2e-7).unwrap();
    let ip = peak(&w, "I(T1.P1)", 4e-4, 6e-4);
    assert!(ip > 1.0, "the core saturates: peak primary current {ip} A");
    let v = s(&w, "V(q)");
    let i = s(&w, "I(T1.P1)");
    let e_net = mean_of(&w, 4e-4, 6e-4, |k| v[k] * i[k]);
    let e_abs = mean_of(&w, 4e-4, 6e-4, |k| (v[k] * i[k]).abs());
    eprintln!("NUM saturated core: peak primary current {ip:.3} A, net power {e_net:.3e} W of {e_abs:.3} W reactive");
    assert!(e_net.abs() < 0.02 * e_abs, "net power {e_net} W against {e_abs} W of reactive power");
}

#[test]
fn winding_resistance_from_wire_and_direct() {
    // 40 turns of AWG 24 (0.511 mm), 50 mm per turn: R = rho N mlt / A = 0.1681 ohm
    let hand = 1.724e-8 * 40.0 * 0.05 / (PI / 4.0 * (0.127e-3f64 * 92f64.powf(12.0 / 39.0)).powi(2));
    assert!((hand - 0.1681).abs() < 1e-3, "{hand}");
    let c = net(&[
        ("V1", "vdc", &["p", "0"], r#"{"v":1}"#),
        ("T1", "xfmr_wdg", &["p", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[40.0], r#""awg":24,"mlt":0.05"#)], "")),
    ]);
    let op = analysis::op(&c).unwrap();
    let pi = op.part_ids.iter().position(|p| p == "T1").unwrap();
    let i = op.pin_i[pi][0];
    eprintln!("NUM DCR from wire: {:.6} ohm (hand {hand:.6})", 1.0 / i);
    assert!((1.0 / i - hand).abs() / hand < 1e-5, "{} vs {hand}", 1.0 / i);
    // direct entry 2 ohm: 10 V -> 5 A, 50 W dissipated
    let c = net(&[
        ("V1", "vdc", &["p", "0"], r#"{"v":10}"#),
        ("T1", "xfmr_wdg", &["p", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[40.0], r#""r":2"#)], "")),
    ]);
    let op = analysis::op(&c).unwrap();
    let pi = op.part_ids.iter().position(|p| p == "T1").unwrap();
    assert!((op.pin_i[pi][0] - 5.0).abs() < 1e-6);
    assert!((op.power[pi] - 50.0).abs() < 1e-4, "{}", op.power[pi]);
}

#[test]
fn core_loss_resistor_burns_v_squared_over_rc() {
    // sine of 10 V peak across the open winding: Vrms^2 / Rc = 50 / 1000 = 50 mW
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":10000}"#),
        ("T1", "xfmr_wdg", &["p", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[40.0], "")], r#""lp":10e-3,"k":1,"rc":1000"#)),
    ]);
    let w = analysis::tran(&c, 1e-3, 5e-7).unwrap();
    let v = s(&w, "V(p)");
    let i = s(&w, "I(T1)");
    let p = mean_of(&w, 5e-4, 1e-3, |k| v[k] * i[k]);
    eprintln!("NUM core loss: {p:.5} W (hand 0.05)");
    assert!((p - 0.05).abs() / 0.05 < 0.01, "{p}");
    // Rc from a datasheet figure: 100 kW/m3 at 100 kHz and 0.1 T in a core of Ae 40 mm2, le 30 mm, N = 20
    let rc = bs_engine::devices::xfmr_wdg::core_loss_resistance(20.0, 40e-6, 0.03, 100e3, 100e3, 0.1);
    let vrms = 2.0 * PI * 1e5 * 20.0 * 40e-6 * 0.1 / 2f64.sqrt();
    assert!((vrms - 35.54).abs() < 0.01);
    assert!((rc - vrms * vrms / (100e3 * 40e-6 * 0.03)).abs() < 1e-6 && (rc - 10526.0).abs() < 5.0, "{rc}");
}

#[test]
fn matches_the_old_xfmr_at_its_values() {
    // xfmr lp 1 mH, ratio 2, k 0.98 == windings of 10 and 20 turns, lp 1 mH, k 0.98, 1 uOhm
    let load = |t: (&str, &str, &[&str], &str)| {
        net(&[
            ("V1", "vsin", &["p", "0"], r#"{"amp":10,"freq":20000}"#),
            ("RS", "res", &["p", "q"], r#"{"r":1}"#),
            t,
            ("RL", "res", &["s", "0"], r#"{"r":20}"#),
            ("CL", "cap", &["s", "0"], r#"{"c":1e-7}"#),
        ])
    };
    let a = load(("T1", "xfmr", &["q", "0", "s", "0"], r#"{"lp":1e-3,"ratio":2,"k":0.98}"#));
    let b = load(("T1", "xfmr_wdg", &["q", "0", "s", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[10.0], r#""r":1e-6"#), wdg("Sec", &["S1", "S2"], &[20.0], r#""r":1e-6"#)], r#""lp":1e-3,"k":0.98"#)));
    let wa = analysis::tran(&a, 3e-4, 2e-7).unwrap();
    let wb = analysis::tran(&b, 3e-4, 2e-7).unwrap();
    let amp = peak(&wa, "V(s)", 0.0, 3e-4);
    let mut worst = 0.0f64;
    for k in 0..200 {
        let t = 1e-4 + k as f64 * 1e-6;
        worst = worst.max((wave_at(&wa, "V(s)", t) - wave_at(&wb, "V(s)", t)).abs());
    }
    eprintln!("NUM vs xfmr: worst difference {worst:.4e} V of {amp:.3} V ({:.4} %)", 100.0 * worst / amp);
    assert!(amp > 10.0, "{amp}");
    assert!(worst / amp < 0.003, "worst difference {worst} V of {amp} V");
    let ia = peak(&wa, "I(T1.p1)", 2e-4, 3e-4);
    let ib = peak(&wb, "I(T1.P1)", 2e-4, 3e-4);
    assert!((ia - ib).abs() / ia < 0.005, "{ia} {ib}");
}

#[test]
fn robust_with_open_floating_and_capacitor_only_windings() {
    // k = 1, secondary open (one end grounded through the isolation barrier of an isolated ground), no DC path
    let c = net(&[
        ("V1", "vsin", &["p", "0"], r#"{"amp":5,"freq":1e5}"#),
        ("T1", "xfmr_wdg", &["p", "0", "s", "0", "o1", "o2"], &params(&[wdg("Pri", &["P1", "P2"], &[10.0], ""), wdg("Sec", &["S1", "S2"], &[10.0], ""), wdg("Open", &["O1", "O2"], &[5.0], "")], r#""lp":1e-4,"k":1"#)),
        ("CS", "cap", &["s", "0"], r#"{"c":1e-6}"#),
        ("RO1", "res", &["o1", "0"], r#"{"r":1e6}"#),
        ("RO2", "res", &["o2", "0"], r#"{"r":1e6}"#),
    ]);
    analysis::op(&c).expect("op");
    let w = analysis::tran(&c, 5e-5, 1e-7).expect("tran");
    assert!(s(&w, "V(s)").iter().all(|v| v.is_finite()));
    // the capacitor-only secondary shorts the core's volts at high C: |V(s)| stays below the 5 V drive and is finite
    assert!(peak(&w, "V(s)", 2e-5, 5e-5) <= 5.01);
}

#[test]
fn hard_switched_flyback_runs_with_fast_diode_and_mosfet() {
    // 12 V, 100 kHz, 40 % duty: Lp 20 uH (N 10), secondary 20 turns to a 5 ohm load behind a Schottky diode
    let c = net(&[
        ("VIN", "vdc", &["in", "0"], r#"{"v":12}"#),
        ("VG", "vpulse", &["g", "0"], r#"{"v1":0,"v2":10,"delay":0,"rise":2e-8,"fall":2e-8,"width":4e-6,"period":1e-5}"#),
        ("M1", "nmos", &["sw", "g", "0"], r#"{"vto":2,"kp":50}"#),
        ("T1", "xfmr_wdg", &["in", "sw", "d", "0"], &params(&[wdg("Pri", &["P1", "P2"], &[10.0], r#""llk":0.5e-6,"r":0.02"#), wdg("Sec", &["S1", "S2"], &[20.0], r#""r":0.05"#)], r#""lp":20e-6,"k":0.99,"ae":4e-5,"bsat":0.35"#)),
        ("D1", "diode", &["d", "out"], r#"{"is":1e-8,"n":1.05,"rs":0.05,"cj0":5e-11,"tt":1e-9}"#),
        ("CO", "cap", &["out", "0"], r#"{"c":47e-6}"#),
        ("RL", "res", &["out", "0"], r#"{"r":5}"#),
    ]);
    let w = analysis::tran(&c, 4e-4, 2e-8).expect("tran");
    assert!(s(&w, "V(out)").iter().all(|v| v.is_finite()));
    let vout = wave_at(&w, "V(out)", 4e-4);
    assert!(vout > 3.0 && vout < 60.0, "{vout}");
}

#[test]
fn bad_definitions_are_refused_with_a_message() {
    let bad = |ws: &[String], extra: &str| {
        let r = net_unchecked(&[("T1", "xfmr_wdg", &["a", "b", "c", "d"], &params(ws, extra)), ("R1", "res", &["a", "0"], "{}"), ("R2", "res", &["b", "0"], "{}"), ("R3", "res", &["c", "0"], "{}"), ("R4", "res", &["d", "0"], "{}")]);
        match r {
            Ok(c) => format!("{:?}", analysis::op(&c).err()),
            Err(d) => format!("{d:?}"),
        }
    };
    let msg = bad(&[wdg("A", &["P1", "P2"], &[0.0], ""), wdg("B", &["S1", "S2"], &[5.0], "")], "");
    assert!(msg.contains("turns"), "{msg}");
    let msg = bad(&[wdg("A", &["P1", "P1"], &[5.0], ""), wdg("B", &["S1", "S2"], &[5.0], "")], "");
    assert!(msg.contains("used twice"), "{msg}");
    let msg = bad(&[wdg("A", &["P1", "P2", "P3"], &[5.0], ""), wdg("B", &["S1", "S2"], &[5.0], "")], "");
    assert!(msg.contains("needs 2 pins") || msg.contains("pins"), "{msg}");
    let msg = bad(&[wdg("A", &["P1", "P2"], &[5.0], r#""llk":2e-3"#), wdg("B", &["S1", "S2"], &[5.0], "")], r#""lp":1e-3"#);
    assert!(msg.contains("leakage"), "{msg}");
}
