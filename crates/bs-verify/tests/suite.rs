//! Runs part of the verification suite against ngspice (skipped when the ngspice DLL is missing)
//! and builds a report.
use std::path::PathBuf;

fn suite(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../verification/circuits").join(name)
}

#[test]
fn linear_circuits_match_ngspice() {
    if bs_ngspice::find_library().is_none() {
        eprintln!("skipping: ngspice DLL not found (run scripts/fetch-ngspice.ps1)");
        return;
    }
    for c in ["divider.bsc", "rc_step.bsc", "rlc_step.bsc", "controlled_sources.bsc", "rc_ladder50.bsc"] {
        let r = bs_verify::verify_file(&suite(c));
        assert!(r.pass, "{c} fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    }
}

#[test]
fn html_and_report_build() {
    if bs_ngspice::find_library().is_none() {
        return;
    }
    let r = bs_verify::verify_file(&suite("rc_sine.bsc"));
    let page = bs_verify::html::verify_report(&[r], "test");
    assert!(page.contains("<svg") && page.contains("rc_sine"));
    let json = std::fs::read_to_string(suite("bjt_ce.bsc")).unwrap();
    let f = suite("bjt_ce.bsc").to_string_lossy().to_string();
    let rep = bs_verify::report::build(&json, &f, &Default::default()).unwrap();
    assert!(rep.contains("Operating point") && rep.contains("AC analysis") && rep.contains("FFT of V out"), "report misses sections");
}

#[test]
fn vendor_path_catches_a_wrong_pin_map() {
    if bs_ngspice::find_library().is_none() {
        return;
    }
    let Some(lib) = bs_verify::vendor::default_library() else {
        eprintln!("skipping: KiCad-Spice-Library not found");
        return;
    };
    let mut fx = bs_verify::vendor::fixtures();
    let ok = bs_verify::vendor::run_fixture(&lib, &fx[4]); // 2N2222
    assert!(ok.pass, "{:?}", ok.error);
    fx[4].node_order = &["b", "c", "e"]; // swapped collector / base
    let bad = bs_verify::vendor::run_fixture(&lib, &fx[4]);
    assert!(!bad.pass, "a swapped pin map must not match the direct run");
    // subckt part (`.bsc` model / lib / pinmap): LM358 with in+ and in- swapped
    let k = fx.iter().position(|f| f.model == "LM358/NS").unwrap();
    let ok = bs_verify::vendor::run_fixture(&lib, &fx[k]);
    assert!(ok.pass, "{:?}", ok.error);
    assert!(ok.ours_line.starts_with("XU1 "), "{}", ok.ours_line);
    fx[k].node_order = &["in-", "in+", "v+", "v-", "out"];
    let bad = bs_verify::vendor::run_fixture(&lib, &fx[k]);
    assert!(!bad.pass, "a swapped subckt pinmap must not match the direct run");
}

#[test]
fn approximate_closed_form_fixtures_run() {
    // fixtures with a closed-form reference need neither ngspice nor the model library
    // (example-file fixtures are long transients; they run in `bspice verify-approx`)
    for f in bs_verify::approx::fixtures().iter().filter(|f| f.file.is_none() && matches!(f.reference, bs_verify::approx::Reference::Analytic(..))) {
        let r = bs_verify::approx::run_fixture(None, f);
        assert!(r.error.is_none(), "{}: {:?}", f.name, r.error);
        for m in &r.metrics {
            assert!(m.error.is_none(), "{} / {}: {:?}", f.name, m.label, m.error);
            assert!(m.err_pct.is_finite(), "{} / {}", f.name, m.label);
        }
    }
}
