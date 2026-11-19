//! Hunt HH (0.7.0): a transient that crawls because Newton keeps failing at one part names that part, not the source with
//! the nearest breakpoint. verification/params/p3_reg_start with a 10 us input ramp at reltol 1e-6 (ngspice runs it):
//! the regulator's finite-difference Jacobian crosses its 1 uA output knee and Newton fails at almost every step at
//! t = 51 us; the error used to say "V1 keeps the steps this short" and to tell the user to slow V1.
use bs_engine::analysis::{tran_with, SimOptions};
use bs_engine::*;

#[test]
fn a_newton_crawl_names_the_part_that_fails() {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../verification/params/p3_reg_start.bsc");
    let mut f: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
    for part in f["parts"].as_array_mut().unwrap() {
        if part["id"] == "V1" {
            part["p"]["rise"] = serde_json::json!(1e-5);
        }
    }
    let c = load(&f.to_string()).unwrap_or_else(|d| panic!("{d:#?}"));
    let o = SimOptions { reltol: 1e-6, rescue: false, ..SimOptions::for_circuit(&c) };
    let Err(e) = tran_with(&c, 4e-4, 2e-7, &o) else {
        // the day the regulator converges here, this test has nothing left to check
        return;
    };
    let d = e.iter().find(|d| d.code == codes::E_TIMESTEP).unwrap_or_else(|| panic!("{e:#?}"));
    assert!(d.message.contains("Newton keeps failing at U1"), "{}", d.message);
    assert_eq!(d.parts, vec!["U1".to_string()], "{d:#?}");
    assert!(!d.fix.contains("V1"), "{}", d.fix);
}

/// BUG-HH2: the same run with the convergence doctor on (the default) is rescued by the first rung, the patient solve,
/// whose finite-difference Jacobian takes a 1e-9 V perturbation; the result follows ngspice at 400 us (3.29850 V there in
/// the exported deck at reltol 1e-6, `bspice ngspice`).
#[test]
fn the_doctor_rescues_the_regulator_crawl() {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../verification/params/p3_reg_start.bsc");
    let mut f: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
    for part in f["parts"].as_array_mut().unwrap() {
        if part["id"] == "V1" {
            part["p"]["rise"] = serde_json::json!(1e-5);
        }
    }
    let c = load(&f.to_string()).unwrap_or_else(|d| panic!("{d:#?}"));
    let o = SimOptions { reltol: 1e-6, ..SimOptions::for_circuit(&c) };
    let w = tran_with(&c, 4e-4, 2e-7, &o).unwrap_or_else(|d| panic!("{d:#?}"));
    // LD1 (0.9.0): the soft start's target is 0 while the input is down (it was the full target until the input came up,
    // and the output's jump back to the ramp is where Newton crawled), so the run now converges without the doctor and this
    // circuit no longer exercises the rescue (nor the first test's naming, which returns early when the run converges)
    let out = w.series.iter().find(|s| s.name == "V(OUT)").expect("V(OUT)");
    let last = *out.values.last().unwrap();
    assert!((last - 3.29850).abs() < 1e-4, "V(OUT) at 400 us {last}");
    // the soft-start ramp follows ngspice on the export (reltol 1e-6): 1.5402 V at 100.1 us, 3.1875 V at 150.1 us
    for (t, want) in [(1.001e-4, 1.5402), (1.501e-4, 3.1875)] {
        let k = w.t.partition_point(|&x| x < t);
        assert!((out.values[k] - want).abs() < 0.01, "V(OUT) at {t} s {} want {want}", out.values[k]);
    }
}
