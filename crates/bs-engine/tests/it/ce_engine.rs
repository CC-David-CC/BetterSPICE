//! Agent CE, 6 November (third run): regressions from the engine bug hunt.
use crate::common;
use bs_engine::analysis::{op, tran_with, SimOptions};
use common::*;

/// W_TRAP_RINGING: the trapezoidal rule leaves a stiff switching node's point-to-point oscillation undamped; the run now says so
/// (ngspice rings the same way, which is why the engine does not damp it: 3 examples then differ from ngspice).
#[test]
fn trapezoidal_ringing_is_warned_and_plain_circuits_are_not() {
    let json = std::fs::read_to_string(format!("{}/../../examples/oscillators/joule-thief.bsc", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let c = bs_engine::load(&json).unwrap();
    let s = c.file.sim.simulate.clone().unwrap();
    let w = bs_engine::analysis::tran(&c, s.stop.unwrap(), s.max_step.unwrap_or(0.0)).unwrap();
    let d = w.diags.iter().find(|d| d.code == "W_TRAP_RINGING").unwrap_or_else(|| panic!("no warning: {:?}", w.diags));
    assert!(d.message.contains("numerical oscillation") && d.message.contains("not ringing in the real circuit") && d.fix.contains("Backward Euler"), "{d:?}");
    // backward Euler is damped: no ringing, no warning
    let o = SimOptions { method: bs_engine::analysis::Method::Euler, ..SimOptions::default() };
    let w = tran_with(&c, s.stop.unwrap(), s.max_step.unwrap_or(0.0), &o).unwrap();
    assert!(!w.diags.iter().any(|d| d.code == "W_TRAP_RINGING"), "{:?}", w.diags);
    // an RC step and a sine do not reverse at every point
    let c = net(&[("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-7,"fall":1e-7,"width":5e-5,"period":1e-4}"#), ("R1", "res", &["a", "b"], r#"{"r":1000}"#), ("C1", "cap", &["b", "0"], r#"{"c":1e-8}"#)]);
    let w = bs_engine::analysis::tran(&c, 2e-4, 1e-7).unwrap();
    assert!(!w.diags.iter().any(|d| d.code == "W_TRAP_RINGING"), "{:?}", w.diags);
}

/// A diode whose junction potential (VJ 0.35 V, a Schottky) has vanished at 147 degC: the depletion capacitance used pow() of
/// a negative base (NaN). ngspice stops in a transient ("Timestep too small"); here every DC sweep point was E_SINGULAR. The
/// potential is now kept at 10 mV and the part says so.
#[test]
fn diode_whose_junction_potential_vanishes_with_temperature_still_solves() {
    let c = net(&[
        ("V1", "vdc", &["a", "0"], r#"{"v":-5}"#),
        ("R1", "res", &["a", "k"], r#"{"r":10}"#),
        ("D1", "diode", &["k", "0"], r#"{"is":1.3e-9,"n":1.43,"cjo":8.7e-11,"vj":0.3526,"isr":2.9e-11,"temp":147.0,"area":0.11}"#),
    ]);
    assert!(c.diags.iter().any(|d| d.code == "W_PARAM" && d.message.contains("D1") && d.message.contains("junction potential")), "{:?}", c.diags);
    let r = op(&c).unwrap_or_else(|d| panic!("{} {}", d[0].code, d[0].message));
    assert!(v(&r, "k").is_finite() && v(&r, "k") < -4.9, "{}", v(&r, "k"));
    let w = bs_engine::analysis::tran(&c, 1e-6, 1e-8).unwrap_or_else(|d| panic!("{} {}", d[0].code, d[0].message));
    assert!(w.get("V(k)").unwrap().values.iter().all(|x| x.is_finite()));
    // a cold or capacitance-free diode gets no warning
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":-5}"#), ("R1", "res", &["a", "k"], r#"{"r":10}"#), ("D1", "diode", &["k", "0"], r#"{"is":1.3e-9,"cjo":8.7e-11,"vj":0.3526,"temp":27.0}"#)]);
    assert!(!c.diags.iter().any(|d| d.message.contains("junction potential")), "{:?}", c.diags);
}

/// Complex impedance of the winding seen from net p (R1 = 100 ohm from the AC source): Z = 100 H / (1 - H), H = V(p)/V(in).
fn z_at(c: &bs_engine::Circuit, f: f64) -> (f64, f64) {
    let a = bs_engine::analysis::ac(c, "V1", f, f, 1).unwrap();
    let s = a.get("V(p)").unwrap();
    let m = 10f64.powf(s.mag_db[0] / 20.0);
    let ph = s.phase_deg[0].to_radians();
    let (hr, hi) = (m * ph.cos(), m * ph.sin());
    let (nr, ni) = (100.0 * hr, 100.0 * hi);
    let (dr, di) = (1.0 - hr, -hi);
    let d = dr * dr + di * di;
    ((nr * dr + ni * di) / d, (ni * dr - nr * di) / d)
}

fn winding_part(extra: &str) -> bs_engine::Circuit {
    let p = format!(r#"{{"windings":[{{"name":"Pri","pins":["P1","P2"],"turns":[20],"r":1}}],"lp":1e-3,"k":1{extra}}}"#);
    net(&[("V1", "vdc", &["in", "0"], r#"{"v":0}"#), ("R1", "res", &["in", "p"], r#"{"r":100}"#), ("T1", "xfmr_wdg", &["p", "0"], &p)])
}

/// Skin / proximity effect (docs/TRANSFORMER.md): R_ac(f) = R (1 + rsk x^2 / (1 + x^2)), x = f / fsk. Hand calculation; the
/// real part of the impedance of a one-winding part with no leakage is exactly the series resistance.
#[test]
fn winding_resistance_rises_with_frequency_as_the_skin_branch_says() {
    let c = winding_part(r#","rsk":2,"fsk":1e4"#);
    for f in [100.0, 1e4, 1e6] {
        let x = f / 1e4;
        let want = 1.0 * (1.0 + 2.0 * x * x / (1.0 + x * x));
        let (re, _) = z_at(&c, f);
        assert!((re - want).abs() < 2e-3 * want, "f {f}: Re Z = {re}, hand {want}");
    }
    // off by default: flat 1 ohm
    let c0 = winding_part("");
    assert!((z_at(&c0, 1e6).0 - 1.0).abs() < 2e-3);
    // rsk without fsk is refused with the reason
    let e = net_unchecked(&[("V1", "vdc", &["in", "0"], r#"{"v":0}"#), ("T1", "xfmr_wdg", &["in", "0"], r#"{"windings":[{"name":"Pri","pins":["P1","P2"],"turns":[20]}],"lp":1e-3,"rsk":1}"#)]);
    let msg = match e { Ok(c) => c.diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join(";"), Err(d) => d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(";") };
    assert!(msg.contains("fsk"), "{msg}");
}

/// Eddy-current loss branch: its conductance is (1/rce) / (1 + (f/fce)^2); the magnetising inductance adds only a susceptance.
#[test]
fn eddy_loss_conductance_falls_above_its_corner() {
    let c = winding_part(r#","rce":200,"fce":1e4"#);
    for f in [100.0, 1e4, 1e5] {
        let (zr, zi) = z_at(&c, f);
        // winding resistance 1 ohm in series is real; remove it, then Y = 1 / (Z - 1)
        let (ar, ai) = (zr - 1.0, zi);
        let gre = ar / (ar * ar + ai * ai);
        let x = f / 1e4;
        let want = (1.0 / 200.0) / (1.0 + x * x);
        assert!((gre - want).abs() < 0.02 * want + 1e-7, "f {f}: Re Y = {gre}, hand {want}");
    }
}

/// A sampled block with an absurd `fs` (the damaged-file sweep wrote 1.8e19): the clock ends a step every 1/fs, but the transient
/// only noticed after a million steps, about 40 s. The block now reports 1/fs as its step limit, so the run is refused at once.
#[test]
fn sampled_block_with_absurd_sample_rate_is_refused_at_once() {
    for (ty, p, nets) in [("filter", r#"{"kind":"fir","fs":1.8e19,"coeffs":[0.2,0.2,0.2,0.2,0.2]}"#, vec!["in", "out", "0"]), ("pid", r#"{"fs":1e19}"#, vec!["in", "in", "out", "0"])] {
        let c = net(&[("V1", "vsin", &["in", "0"], r#"{"amp":0.5,"freq":300}"#), ("U1", ty, &nets, p), ("RL", "res", &["out", "0"], r#"{"r":1000}"#)]);
        let t0 = std::time::Instant::now();
        let e = bs_engine::analysis::tran(&c, 2e-5, 1e-6).err().unwrap_or_else(|| panic!("{ty}: ran"));
        assert!(t0.elapsed().as_secs_f64() < 5.0 && e[0].code == "E_PARAM" && e[0].message.contains("U1"), "{ty}: {:?} after {:?}", e[0], t0.elapsed());
    }
    // a normal sample rate is untouched
    let c = net(&[("V1", "vsin", &["in", "0"], r#"{"amp":0.5,"freq":300}"#), ("U1", "filter", &["in", "out", "0"], r#"{"kind":"fir","fs":1000,"coeffs":[0.2,0.2,0.2,0.2,0.2]}"#), ("RL", "res", &["out", "0"], r#"{"r":1000}"#)]);
    assert!(bs_engine::analysis::tran(&c, 5e-3, 1e-5).is_ok());
}

/// A periodic source with an absurd frequency (the sweep wrote 1e15 Hz into a function source) ran for minutes before the progress watch
/// refused it. Its period is now its step limit, so the run is refused at once, like a sine source always was.
#[test]
fn periodic_source_with_absurd_frequency_is_refused_at_once() {
    for (ty, p) in [("vfunc", r#"{"wave":"square","freq":1e15,"vpp":10,"levels":"from0"}"#), ("vsquare", r#"{"freq":1e15,"vhi":3,"vlo":1}"#), ("vpulse", r#"{"v1":0,"v2":5,"period":1e-15,"width":5e-16}"#)] {
        let c = net(&[("V1", ty, &["in", "0"], p), ("R1", "res", &["in", "0"], r#"{"r":1000}"#)]);
        let t0 = std::time::Instant::now();
        let e = bs_engine::analysis::tran(&c, 2e-5, 1e-6).err().unwrap_or_else(|| panic!("{ty}: ran"));
        assert!(t0.elapsed().as_secs_f64() < 5.0 && e[0].code == "E_PARAM", "{ty}: {:?} after {:?}", e[0], t0.elapsed());
    }
}
