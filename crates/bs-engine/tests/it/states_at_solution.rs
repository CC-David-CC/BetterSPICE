//! Audit item 1.8 (W4F): the integration states of a converged non-linear transient solve against a closed form.
//! A current step I into C parallel to a diode (no series resistance, no capacitance of its own):
//! C dV/dt = I - Is (exp(V / a) - 1), a = n Vt. With u = exp(-V / a) the equation is linear,
//! du/dt = -(I + Is) u / (a C) + Is / (a C), so from V(0) = 0: u(t) = u_inf + (1 - u_inf) exp(-(I + Is) t / (a C)),
//! u_inf = Is / (I + Is), V = -a ln u.
//!
//! Item B6 part 2 (W74): the two devices item B6 is about own their integration states in the same way, so the same
//! rule is checked on them: the multiplier's pole node (a charge state tau*Y on an internal node, analog.rs) and the
//! stepper's rotor states J*omega and theta (motors.rs) must be the values the device's own update writes at the
//! accepted solution, not the last Newton load's. A warm operating point (`op_from(true)`, the DC sweep's
//! continuation) must leave the same states as a cold one.
use crate::common;
use bs_engine::analysis;
use bs_engine::engine::Engine;
use common::*;

const C: f64 = 1e-6;
const I: f64 = 1e-3;
const IS: f64 = 1e-14;
const T0: f64 = 2e-12; // the source's 1 ps edge, centred

fn exact(t: f64) -> f64 {
    let a = bs_engine::num::VT;
    let ui = IS / (I + IS);
    let u = ui + (1.0 - ui) * (-(I + IS) * (t - T0).max(0.0) / (a * C)).exp();
    -a * u.ln()
}

fn circuit() -> bs_engine::Circuit {
    // ifunc square from 0 to 1 mA, 1 ps edges, high for 5 ms
    net(&[
        ("I1", "ifunc", &["v", "0"], r#"{"wave":"square","freq":100,"ipp":1e-3,"rise":1e-12,"fall":1e-12}"#),
        ("C1", "cap", &["v", "0"], r#"{"c":1e-6}"#),
        ("D1", "diode", &["v", "0"], r#"{"is":1e-14,"n":1}"#),
    ])
}

/// worst |V - exact| over the run (at the solver's own time points)
fn worst(max_step: f64) -> (f64, f64) {
    let w = analysis::tran(&circuit(), 2e-3, max_step).unwrap();
    let s = wave(&w, "V(v)");
    let mut e = (0.0f64, 0.0);
    for (k, &t) in w.t.iter().enumerate() {
        let d = (s[k] - exact(t)).abs();
        if d > e.0 {
            e = (d, t);
        }
    }
    e
}

/// The states of each converged step are the solution's (engine.rs load_states_at_solution). With them taken at the last
/// Newton load (the iterate before the solution, the ngspice way) the error against the closed form was 4.27e-6 V at
/// 1 us steps and 4.4e-8 V at 0.1 us (ngspice on the exported netlist: 4.31e-6 V and 4.41e-8 V); at the solution it is
/// 5.6e-7 V and 4.8e-9 V, and it falls 100 times per decade of the step as the trapezoidal rule should.
#[test]
fn a_current_step_into_c_and_a_diode_follows_the_closed_form() {
    let (e1, t1) = worst(1e-6);
    let (e2, t2) = worst(1e-7);
    assert!(e1 < 1.5e-6, "1 us steps: {e1:.3e} V off at {t1:.4e} s");
    assert!(e2 < 1.5e-8, "0.1 us steps: {e2:.3e} V off at {t2:.4e} s");
    assert!(e1 / e2 > 50.0, "second order: {e1:.3e} V at 1 us, {e2:.3e} V at 0.1 us");
}

/// The operating point hands the transient the solution's states too (engine.rs reload_at_solution loads every part that
/// owns states there, not only the capacitors, inductors and FETs). A DC circuit stays at its operating point: 5 V through
/// 1 kOhm into a diode with a diffusion charge (tt 1 us, about 170 uF of small-signal capacitance at 4.3 mA). The
/// reference is the root of (5 - v) / 1 kOhm = Is (exp(v / Vt) - 1), found by bisection.
#[test]
fn a_dc_circuit_with_a_charged_diode_stays_at_its_operating_point() {
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
        ("R1", "res", &["a", "d"], r#"{"r":1000}"#),
        ("D1", "diode", &["d", "0"], r#"{"is":1e-14,"n":1,"tt":1e-6}"#),
    ]);
    let a = bs_engine::num::VT;
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..200 {
        let v = 0.5 * (lo + hi);
        if (5.0 - v) / 1000.0 > IS * ((v / a).exp() - 1.0) {
            lo = v;
        } else {
            hi = v;
        }
    }
    let root = 0.5 * (lo + hi);
    let w = analysis::tran(&c, 1e-3, 1e-6).unwrap();
    let s = wave(&w, "V(d)");
    let (mut e, mut at) = (0.0f64, 0.0);
    for (k, &t) in w.t.iter().enumerate() {
        let d = (s[k] - root).abs();
        if d > e {
            e = d;
            at = t;
        }
    }
    assert!(e < 1e-9, "V(d) {e:.3e} V off its operating point {root:.9} V at {at:.4e} s");
}

// --------------------------------------------------------------- the B6 devices

/// The multiplier's pole time constant from its bandwidth (`mult` `bw`, analog.rs: tau = 1 / (2 pi bw)).
const MULT_BW: f64 = 1e6;
fn mult_tau() -> f64 {
    1.0 / (2.0 * std::f64::consts::PI * MULT_BW)
}

/// `mult` at +/- vp supplies: x1 driven by a square 0 -> vpp, y1 = 1 V, x2 = y2 = z = 0. Its target is
/// (x1 - x2)(y1 - y2)/scale + z = x1 * vpp / scale, and the internal pole node Y follows it through tau.
fn mult_circuit(vp: f64, vpp: f64, scale: f64) -> bs_engine::Circuit {
    let wave = format!(r#"{{"wave":"square","freq":100,"vpp":{vpp},"levels":"from0","rise":1e-12,"fall":1e-12}}"#);
    let params = format!(r#"{{"scale":{scale},"bw":{MULT_BW}}}"#);
    let vps = format!(r#"{{"v":{vp}}}"#);
    let vns = format!(r#"{{"v":{}}}"#, -vp);
    net(&[
        ("V1", "vfunc", &["x1", "0"], &wave),
        ("VY", "vdc", &["y1", "0"], r#"{"v":1}"#),
        ("VP", "vdc", &["vp", "0"], &vps),
        ("VN", "vdc", &["vn", "0"], &vns),
        ("U1", "mult", &["x1", "0", "y1", "0", "0", "w", "vp", "vn"], &params),
    ])
}

/// The index of state `k` owned by part `part` (in allocation order: for the stepper 0 = J*omega, 1 = theta, then the
/// winding fluxes; for the multiplier the only state is the pole charge).
fn state_of(e: &Engine, part: usize, k: usize) -> usize {
    let s: Vec<usize> = (0..e.st.owner.len()).filter(|&i| e.st.owner[i] == part).collect();
    assert!(s.len() > k, "part {part} owns {} states, wanted #{k}", s.len());
    s[k]
}

/// The internal unknown of `part` whose name contains `what` ("omega", "theta", "pole").
fn internal(e: &Engine, part: usize, what: &str) -> usize {
    e.unk.iter().position(|u| u.part == Some(part) && u.name.contains(what)).unwrap_or_else(|| panic!("part {part} has no internal {what} node"))
}

/// The multiplier's pole (`analog.rs` `Pole`: a `Cap2` of capacitance tau on an internal node Y) is a first-order lag,
/// tau dY/dt + Y = target, and the output stage makes W = Y through 1 ohm (no load on W). A 1 V step on x1 with
/// y1 = 1 V, x2 = y2 = z = 0 and scale 10 asks for the target 0.1 V, so W has to follow 0.1 (1 - exp(-t/tau)), and
/// the pole charge state is tau*Y. At bw = 1 MHz tau is 159 ns; the run is 12.6 tau at maxStep 2e-8 (tau/8), where the
/// trapezoidal solution is within 4.3e-5 V of the closed form (measured) - the 2e-4 V below is 0.2 % of the step.
#[test]
fn a_multiplier_pole_follows_its_first_order_lag() {
    let c = mult_circuit(15.0, 1.0, 10.0);
    let tau = mult_tau();
    let w = analysis::tran(&c, 2e-6, 2e-8).unwrap_or_else(|d| panic!("{d:#?}"));
    let s = wave(&w, "V(w)");
    let lag = |t: f64| 0.1 * (1.0 - (-t / tau).exp());
    let mut worst = (0.0f64, 0.0f64);
    for (k, &t) in w.t.iter().enumerate() {
        let d = (s[k] - lag(t)).abs();
        if d > worst.0 {
            worst = (d, t);
        }
    }
    assert!(worst.0 < 2e-4, "the pole is {:.3e} V off the 0.1 V lag at {:.4e} s (12.6 tau, maxStep tau/8)", worst.0, worst.1);
    assert!(s[s.len() - 1] > 0.0998, "the pole has to settle at 0.1 V, not {}", s[s.len() - 1]);
}

/// The multiplier's pole charge state at every accepted point is the charge the device's own update gives there:
/// tau*Y (`Pole::load` -> `Cap2::load` -> `LoadCtx::integrate(st, tau*Y)`). The circuit is driven into the target's
/// soft rail clamp (5 V step on x1 with y1 = 1 V and scale 1 asks for 5 V against +/-5 V supplies, and the clamp holds
/// the target to 4 V), so the solve is nonlinear. Compared with 7651e9c6f^ this held to 8.8e-12 V anyway (the pole's
/// own equation is linear in the accepted solution: a linear capacitor, a linear output stage and a target that
/// depends only on source-held pins), so the test has no before-fail; it pins the invariant for a future nonlinear pole
/// model (before-none, REPORT W74).
#[test]
fn the_multiplier_pole_state_is_the_charge_of_the_accepted_solution() {
    let c = mult_circuit(5.0, 5.0, 1.0);
    let part = c.part_index("U1").unwrap();
    let tau = mult_tau();
    let mut e = Engine::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    e.op().unwrap_or_else(|d| panic!("{d}"));
    e.start_tran_until(2e-8, 8e-7);
    let st = state_of(&e, part, 0);
    let mut buf = Vec::new();
    let (mut n, mut worst) = (0usize, (0.0f64, 0.0f64));
    while e.t < 8e-7 {
        e.step().unwrap_or_else(|d| panic!("{d}"));
        e.readouts_of(part, &mut buf);
        let y = buf[0].1; // the pole node Y, analog.rs Amp::readouts
        let q = e.st.q[0][st];
        let d = (q / tau - y).abs();
        if d > worst.0 {
            worst = (d, e.t);
        }
        n += 1;
    }
    assert!(n > 20, "only {n} accepted points");
    assert!(buf[0].1 > 3.9, "the pole has to reach the clamped target 4 V, not {}", buf[0].1);
    assert!(worst.0 < 1e-9, "at {:.4e} s the pole state is {:.3e} V off tau*Y ({} points)", worst.1, worst.0, n);
}

/// Bipolar stepper on a full-step drive: winding A and winding B each across a 100 Hz, +/-5 V square, B 90 degrees
/// behind A (a vfunc square with `levels: centred`).
fn driven_stepper() -> bs_engine::Circuit {
    net(&[
        ("VA", "vfunc", &["ap", "0"], r#"{"wave":"square","freq":100,"vpp":10,"levels":"centred","rise":1e-12,"fall":1e-12}"#),
        ("VB", "vfunc", &["bp", "0"], r#"{"wave":"square","freq":100,"vpp":10,"levels":"centred","rise":1e-12,"fall":1e-12,"phase":90}"#),
        ("M1", "stepper", &["ap", "0", "bp", "0"], r#"{"i_rated":1,"r_phase":12,"l_phase":0.005}"#),
    ])
}

/// The stepper's rotor owns two charge states (`motors.rs` `Rotor::setup` and `load`): J*omega, whose derivative is the
/// torque (N m), and theta, whose derivative is omega (the state is the unknown itself). The rotor turns through the
/// detent and the back-EMF (sin(4 nr theta) and cos terms), so the last Newton load of a step is not the solution. At
/// every accepted point both states must be the values the device's own update writes there: J*omega and theta.
/// Before 7651e9c6f they were the last load's values: up to 1.3e-8 (J*omega) and 6.1e-8 rad (theta) off at a switching
/// edge (measured on 7651e9c6f^, 668 accepted points), so this test fails on the parent and passes with the commit; the
/// tolerances below are 1e-9 rad.
#[test]
fn the_stepper_rotor_states_are_the_accepted_solutions() {
    const J: f64 = 5.4e-6; // the stepper's j default, motors.rs Rotor::build
    let c = driven_stepper();
    let part = c.part_index("M1").unwrap();
    let mut e = Engine::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    e.op().unwrap_or_else(|d| panic!("{d}"));
    let (w, th) = (internal(&e, part, "omega"), internal(&e, part, "theta"));
    let (st_w, st_th) = (state_of(&e, part, 0), state_of(&e, part, 1));
    e.start_tran_until(5e-5, 20e-3);
    let (mut worst_w, mut worst_th, mut n) = (0.0f64, 0.0f64, 0usize);
    while e.t < 20e-3 {
        e.step().unwrap_or_else(|d| panic!("at {:e} s: {d}", e.t));
        worst_w = worst_w.max((e.st.q[0][st_w] / J - e.x[w]).abs());
        worst_th = worst_th.max((e.st.q[0][st_th] - e.x[th]).abs());
        n += 1;
    }
    let mut buf = Vec::new();
    e.readouts_of(part, &mut buf);
    assert!(n > 600, "only {n} accepted points");
    assert!(buf[0].1.abs() > 1.0, "the rotor has to move, angle {} deg", buf[0].1);
    assert!(worst_w < 1e-9, "J*omega state {worst_w:.3e} rad/s off omega at an accepted point ({n} points)");
    assert!(worst_th < 1e-9, "theta state {worst_th:.3e} rad off theta at an accepted point ({n} points)");
}

/// Bipolar stepper with winding B across a 5 V DC source and winding A in a 1 kOhm loop to ground: at the DC point the
/// rotor is held (`Rotor::lock_dc` stamps omega = theta = 0), and a transient starts it from rest.
fn dc_stepper() -> bs_engine::Circuit {
    net(&[
        ("V1", "vdc", &["b", "0"], r#"{"v":5}"#),
        ("M1", "stepper", &["a", "0", "b", "0"], r#"{"i_rated":1,"r_phase":12,"l_phase":0.005}"#),
        ("R1", "res", &["a", "0"], r#"{"r":1000}"#),
    ])
}

/// A warm operating point (`op_from(true)`, the DC sweep's continuation) must leave the same states as a cold one. For
/// the stepper the rotor is held at the DC point (`Rotor::lock_dc`: the omega and theta rows are the identity), so its
/// momentum state J*omega there is 0. `Rotor::load` did not integrate st_w in the DC lock, so after a transient the stale
/// J*omega survived the warm operating point and the first transient step started with it: at maxStep 2e-4 s the first
/// point after the warm point had rpm -33.28 against 0.0417 for a fresh engine (stale J*omega = -1.88e-5, the speed the
/// rotor had before the operating point), and the two engines' time grids and readouts differed from the first point on.
/// With the momentum re-derived in the DC lock the warm and the cold engine produce the same first points.
#[test]
fn a_warm_operating_point_starts_the_stepper_at_rest() {
    const J: f64 = 5.4e-6;
    let c = dc_stepper();
    let part = c.part_index("M1").unwrap();
    let mut warm = Engine::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    warm.op().unwrap_or_else(|d| panic!("{d}"));
    let (w, th) = (internal(&warm, part, "omega"), internal(&warm, part, "theta"));
    let st_w = state_of(&warm, part, 0);
    // spin the rotor up, then re-solve the operating point from that point (warm)
    warm.start_tran_until(2e-4, 2e-3);
    for _ in 0..40 {
        warm.step().unwrap_or_else(|d| panic!("{d}"));
    }
    assert!(warm.x[w].abs() > 1.0, "the rotor has to be spinning before the warm operating point: {} rad/s", warm.x[w]);
    warm.op_from(true).unwrap_or_else(|d| panic!("{d}"));
    assert!(warm.x[w].abs() <= 1e-12 && warm.x[th].abs() <= 1e-12, "the DC point holds the rotor: omega {} theta {}", warm.x[w], warm.x[th]);
    assert!(warm.st.q[0][st_w].abs() / J <= 1e-12, "the momentum state at the held operating point is {:e} ({} rad/s), not 0", warm.st.q[0][st_w], warm.st.q[0][st_w] / J);
    // the same circuit on a fresh engine, cold
    let mut fresh = Engine::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    fresh.op().unwrap_or_else(|d| panic!("{d}"));
    warm.start_tran_until(2e-4, 2e-3);
    fresh.start_tran_until(2e-4, 2e-3);
    let (mut bw, mut bf) = (Vec::new(), Vec::new());
    for k in 0..6 {
        warm.step().unwrap_or_else(|d| panic!("{d}"));
        fresh.step().unwrap_or_else(|d| panic!("{d}"));
        warm.readouts_of(part, &mut bw);
        fresh.readouts_of(part, &mut bf);
        assert_eq!(warm.t, fresh.t, "point {k}: warm t {:e} s, fresh t {:e} s", warm.t, fresh.t);
        for (i, name) in ["angle", "rpm"].iter().enumerate() {
            assert!(
                (bw[i].1 - bf[i].1).abs() < 1e-9,
                "point {k}: {name} after the warm operating point {} against {} for a fresh engine",
                bw[i].1,
                bf[i].1
            );
        }
    }
}
