//! The `thd` and `thd+n` measurements against ngspice's own `.four` tables on the reference decks: a square wave, a
//! triangle, a pure sine and a diode-clipped sine. ngspice runs the same exported deck and the same `.tran` card; its
//! `fourier` command prints the harmonic table and the THD, which is the outside reference (the shared-library build
//! does not execute the `.four` card itself, so the routine the card calls is used, as `suite.rs` does).
//!
//! Values (see the printed table with `-- --nocapture`):
//!
//! - a square wave's THD over harmonics 2..9 is about 42.9 %, over 2..49 about 47.5 % (the harmonic sum is finite: the
//!   textbook 48.34 % is the infinite odd series); its whole-band THD+N is the 48.33 % the plan names ("square ~48.3 %")
//! - a triangle's THD over 2..9 and 2..49 is about 12.05 % and 12.10 %; its whole-band THD+N is 12.11 %
//! - a pure sine reads the Fourier floor on both sides
//! - the clipped sine reads its real harmonics from the diode
//!
//! The measurement finds the fundamental itself when the definition names none (the run's dominant tone): every deck
//! is measured with `f0` absent here, so the test also proves the fundamental comes from the run.
use bs_engine::analysis::{tran_with, SimOptions};
use bs_engine::measure::{self, Data, MeasureDef};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

/// A unique suffix per ngspice run: the test binary runs its tests in parallel.
static RUN: AtomicUsize = AtomicUsize::new(0);

/// The transient the four sidecars run: 4 ms (four 1 kHz periods) at 0.5 us, fine enough for 49 harmonics.
const STOP: f64 = 0.004;
const MAX_STEP: f64 = 5e-7;

fn suite(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../verification/circuits").join(name)
}

fn deck(name: &str) -> bs_engine::Circuit {
    let path = suite(name);
    bs_engine::load_path(&path).unwrap_or_else(|d| panic!("{} does not load: {d:#?}", path.display()))
}

/// The deck's own transient, as the verification suite runs it (the suite's reltol 1e-6, so the measurement sees the
/// same waveform `verify_file` compared with ngspice).
fn run(name: &str) -> bs_engine::Waves {
    let c = deck(name);
    let mut o = SimOptions::for_circuit(&c);
    o.reltol = 1e-6;
    tran_with(&c, STOP, MAX_STEP, &o).unwrap_or_else(|d| panic!("{name}: {d:#?}"))
}

/// A measurement as the tools define it: kind, signal `V(OUT)`, optional harmonics and (absent here) f0.
fn def(kind: &str, harmonics: Option<usize>) -> MeasureDef {
    MeasureDef { name: "out".into(), kind: kind.into(), signal: "V(OUT)".into(), harmonics, ..Default::default() }
}

/// The measurement's value in percent (or the note, which is why a missing value must be loud).
fn value(d: &MeasureDef, w: &bs_engine::Waves) -> f64 {
    let r = measure::eval(d, &Data::Waves(w));
    r.value.unwrap_or_else(|| panic!("{} gave no value: {:?}", d.kind, r.note))
}

/// ngspice's `.four` THD as a fraction for `name` at `harmonics`, through a temporary copy of the deck with a sidecar of
/// its own (the deck and its sidecar are not changed).
fn ngspice_thd(name: &str, harmonics: usize) -> f64 {
    let n = RUN.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("bs-p22-{}-{harmonics}-{}-{n}", name.trim_end_matches(".bsc"), std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let bsc = dir.join(name);
    std::fs::copy(suite(name), &bsc).unwrap();
    let stem = name.trim_end_matches(".bsc");
    let sidecar = format!(
        r#"{{"analyses":[{{"type":"four","freq":1000,"output":"V(OUT)","harmonics":{harmonics},"grid":200,"periods":1,"stop":{STOP},"maxStep":{MAX_STEP}}}]}}"#
    );
    std::fs::write(dir.join(format!("{stem}.verify.json")), sidecar).unwrap();
    let r = bs_verify::verify_file(&bsc);
    assert!(r.pass, "{name} at {harmonics} harmonics fails against ngspice:\n{}", bs_verify::text_table(&[r.clone()], true));
    let a = r.analyses.iter().find(|a| a.kind == "four").unwrap_or_else(|| panic!("no four analysis for {name}"));
    let row = a.signals.iter().find(|s| s.name == "THD").unwrap_or_else(|| panic!("no THD row for {name}"));
    assert!(a.ng_points >= harmonics, "{name}: ngspice's table was parsed into {} rows", a.ng_points);
    let ng = row.ref_at;
    let _ = std::fs::remove_dir_all(&dir);
    ng
}

/// The four decks against ngspice's `.four`: the measurement (fundamental from the run, THD over 2..N) is compared with
/// ngspice's THD row at the same harmonic count, 1e-4 relative with the suite's 1e-6 absolute floor.
#[test]
fn the_measurement_matches_ngspices_four_on_the_reference_decks() {
    bs_ngspice::require_ngspice!();
    for (name, harmonics) in [
        ("four_square.bsc", 9),
        ("four_square.bsc", 49),
        ("four_triangle.bsc", 9),
        ("four_triangle.bsc", 49),
        ("four_sine.bsc", 9),
        ("four_clipped.bsc", 9),
    ] {
        let w = run(name);
        let pct = value(&def("thd", Some(harmonics)), &w);
        let ng = 100.0 * ngspice_thd(name, harmonics);
        let tol = (ng.abs() * 1e-4).max(1e-4);
        println!("{name} N = {harmonics}: measurement {pct:.9} %, ngspice .four {ng:.9} %");
        assert!(
            (pct - ng).abs() <= tol,
            "{name} N = {harmonics}: measurement {pct:.9} % against ngspice's {ng:.9} % (tolerance {tol:.3e} pp)"
        );
        // the named fundamental gives the same number: the run's dominant tone is that 1 kHz tone
        let mut named = def("thd", Some(harmonics));
        named.f0 = Some(1000.0);
        let named = value(&named, &w);
        assert!((pct - named).abs() <= shown(0.002, named), "{name}: no f0 {pct:.9} % against f0 1 kHz {named:.9} %");
    }
}

/// The sine's distortion rows stay at the numerical floor: THD and THD+N are far below the 1e-4 % a real measurement
/// would show (ngspice's own table reads its floor too, above).
#[test]
fn a_pure_sine_reads_zero_distortion() {
    bs_ngspice::require_ngspice!();
    let w = run("four_sine.bsc");
    for kind in ["thd", "thdn", "thd+n"] {
        let v = value(&def(kind, Some(9)), &w);
        println!("four_sine.bsc {kind}: {v:.3e} %");
        assert!(v.abs() < 1e-4, "a pure sine's {kind} is {v:.3e} %, not the floor");
    }
}

/// THD+N counts the whole window, so it adds the harmonics above N and the noise: on the square that is the infinite
/// odd series' 48.3426 % (the "square ~48.3 %" reference), and on the triangle 12.115 % ("triangle ~12.1 %"). The value
/// is read off the engine's 200-point grid, so it sits a few 1e-4 relative from the continuous series.
#[test]
fn thdn_reads_the_reference_full_band_values() {
    bs_ngspice::require_ngspice!();
    // the textbook full-band THD+N of an ideal square and triangle: sqrt(pi^2/8 - 1) and sqrt(pi^4/96 - 1)
    let square_want = 100.0 * ((std::f64::consts::PI * std::f64::consts::PI / 8.0 - 1.0).sqrt());
    let triangle_want = 100.0 * ((std::f64::consts::PI.powi(4) / 96.0 - 1.0).sqrt());
    for (name, want) in [("four_square.bsc", square_want), ("four_triangle.bsc", triangle_want)] {
        let w = run(name);
        let got = value(&def("thdn", Some(9)), &w);
        println!("{name} THD+N: {got:.9} % against the full series {want:.9} %");
        assert!(
            (got - want).abs() <= 0.005 * want,
            "{name}: whole-band THD+N {got:.9} % against the full harmonic series {want:.9} % (0.5 %)"
        );
        // the same value under the `thd+n` spelling
        let spelled = value(&def("thd+n", Some(9)), &w);
        assert!((spelled - got).abs() <= 1e-9, "{name}: thd+n {spelled} against thdn {got}");
    }
}

/// The bandwidth bounds the noise part: a square's THD+N with `bw` 20 kHz leaves out its harmonics above 20 kHz, so it
/// reads less than the whole band; a pure sine in a 20 kHz..22 kHz band stays at the floor.
#[test]
fn the_bandwidth_bounds_the_thdn_noise() {
    bs_ngspice::require_ngspice!();
    let w = run("four_square.bsc");
    let full = value(&def("thdn", Some(9)), &w);
    let mut band = def("thdn", Some(9));
    band.bw = Some(20_000.0);
    band.high_pass = Some(20.0);
    let bounded = value(&band, &w);
    println!("four_square.bsc THD+N: whole {full:.9} %, 20 Hz..20 kHz {bounded:.9} %");
    // a 20 kHz band keeps harmonics 3, 5, .., 19: their odd 1/n^2 series over the fundamental
    let want = 100.0 * (3..=19).step_by(2).map(|n| 1.0 / (n * n) as f64).sum::<f64>().sqrt();
    assert!((bounded - want).abs() <= 0.01 * want, "20 kHz band {bounded:.9} % against the odd series {want:.9} %");
    assert!(bounded < full - 1.0, "the band must leave the 11 kHz..49 kHz harmonics out: {bounded} against {full}");
    // a plain sine: nothing in the audio band but the fundamental, whose power the band formula subtracts as the
    // core's grid H1; the raw window's bin power and that grid value differ by about 1e-3, the band formula's floor
    let s = run("four_sine.bsc");
    let mut band = def("thdn", None);
    band.bw = Some(22_000.0);
    band.high_pass = Some(20.0);
    let v = value(&band, &s);
    println!("four_sine.bsc THD+N 20 Hz..22 kHz: {v:.3e} %");
    assert!(v.abs() < 0.5, "a pure sine in the audio band reads {v:.3e} %, above the band formula's floor");
}

/// The comparison tolerance for two values that must agree: 0.2 % relative, and never below a printed-value floor.
fn shown(rel: f64, value: f64) -> f64 {
    (value.abs() * rel).max(1e-12)
}
