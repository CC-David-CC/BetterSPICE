//! The Faust export (`bs_engine::export_faust`, method sos) against the AC analysis, on the audio examples and on small
//! circuits with a known answer. When the `faust` compiler is on the PATH, every program written (sos or dk, the
//! default method of each circuit) must also compile (the compiler: `BSPICE_FAUST`, see `faust_tools/mod.rs`). The dk method has its own tests in `export_faust_dk.rs`.

#[macro_use]
mod faust_tools;

use bs_engine::analysis;
use bs_engine::export_faust::{fnum, to_faust, FaustOpts, Method, Sos};
use bs_engine::num::C64;

fn example_files() -> Vec<std::path::PathBuf> {
    let root = format!("{}/../../examples", env!("CARGO_MANIFEST_DIR"));
    let mut v: Vec<_> = std::fs::read_dir(format!("{root}/audio")).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "bsc")).collect();
    v.push(format!("{root}/op-amp-circuits/guitar-overdrive-diode-clipper-in-feedback-loop.bsc").into());
    v.sort();
    v
}

fn load(p: &std::path::Path) -> bs_engine::Circuit {
    bs_engine::load(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// An example circuit by its path in `examples/`.
fn example(rel: &str) -> bs_engine::Circuit {
    load(std::path::Path::new(&format!("{}/../../examples/{rel}", env!("CARGO_MANIFEST_DIR"))))
}

/// The AC analysis' response from `s.input` to `s.output`, as complex values, with its frequencies.
fn ac_response(c: &bs_engine::Circuit, s: &Sos) -> Vec<(f64, C64)> {
    let r = analysis::ac(c, &s.input, 20.0, 20_000.0, 10).unwrap();
    let name = format!("V({})", s.output);
    let ser = r.series.iter().find(|x| x.name == name).unwrap_or_else(|| panic!("no AC series {name}"));
    r.f.iter()
        .zip(ser.mag_db.iter().zip(&ser.phase_deg))
        .map(|(&f, (&m, &ph))| {
            let a = 10f64.powf(m / 20.0);
            let t = ph.to_radians();
            (f, C64::new(a * t.cos(), a * t.sin()))
        })
        .collect()
}

fn at(f: f64) -> C64 {
    C64::new(0.0, 2.0 * std::f64::consts::PI * f)
}

/// The circuit has no input source an export can take (a beeper driven by a pulse source).
const NO_AUDIO_INPUT: &[&str] = &["active-buzzer-driver.bsc"];

#[test]
fn every_cascade_rebuilds_the_ac_response_when_no_root_is_dropped() {
    let mut paths = 0;
    for f in example_files() {
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        let c = load(&f);
        let o = FaustOpts { fmax: 1e15, method: Method::Sos, ..Default::default() };
        let x = match to_faust(&c, &o) {
            Ok(x) => x,
            Err(d) if NO_AUDIO_INPUT.contains(&name.as_str()) => {
                assert!(d[0].message.contains("no input voltage source"), "{name}: {:?}", d);
                continue;
            }
            Err(d) => panic!("{name}: {d:?}"),
        };
        for s in &x.sos {
            assert_eq!(s.dropped_poles + s.dropped_zeros, 0, "{name} {}", s.transfer);
            let ac = ac_response(&c, s);
            let peak = ac.iter().map(|(_, h)| h.norm()).fold(0.0, f64::max);
            for (fq, h) in &ac {
                let e = s.eval(at(*fq));
                let d = (e - *h).norm() / h.norm().max(1e-6 * peak);
                assert!(d < 1e-5, "{name} {} at {fq} Hz: cascade {e:?}, AC {h:?}, relative difference {d:.2e}", s.transfer);
            }
            paths += 1;
        }
    }
    assert!(paths >= 30, "only {paths} transfers compared");
}

#[test]
fn the_default_cut_changes_the_response_by_at_most_its_error_at_fmax() {
    for f in example_files() {
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        if NO_AUDIO_INPUT.contains(&name.as_str()) {
            continue;
        }
        let c = load(&f);
        let x = to_faust(&c, &FaustOpts { method: Method::Sos, ..Default::default() }).unwrap();
        for s in &x.sos {
            let tol = s.drop_error_db.abs() + 1e-3;
            for (fq, h) in ac_response(&c, s) {
                if h.norm() < 1e-9 {
                    continue;
                }
                let d = 20.0 * (s.eval(at(fq)).norm() / h.norm()).log10();
                assert!(d.abs() <= tol, "{name} {} at {fq} Hz: {d:.4} dB off, the export reports {:.4} dB at fmax", s.transfer, s.drop_error_db);
            }
        }
    }
}

const RC: &str = r#"{"bsc":1,"name":"RC low-pass","parts":[
    {"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},{"id":"G1","type":"gnd","pins":[[0,4]]},
    {"id":"R1","type":"res","pins":[[0,0],[10,0]],"p":{"r":1000}},
    {"id":"C1","type":"cap","pins":[[10,0],[10,4]],"p":{"c":1e-7}},{"id":"G2","type":"gnd","pins":[[10,4]]}],
    "wires":[],"labels":[{"name":"IN","at":[0,0]},{"name":"OUT","at":[10,0]}],
    "probes":[{"label":"IN","kind":"v","at":[0,0]},{"label":"OUT","kind":"v","at":[10,0]}]}"#;

#[test]
fn an_rc_low_pass_is_one_first_order_section_at_its_corner() {
    let c = bs_engine::load(RC).unwrap();
    let x = to_faust(&c, &FaustOpts::default()).unwrap();
    // IN sits on the source, so the only default output is OUT
    assert_eq!(x.sos.len(), 1, "{:?}", x.sos);
    let s = &x.sos[0];
    assert_eq!((s.input.as_str(), s.output.as_str()), ("V1", "OUT"));
    assert_eq!(s.sections.len(), 1);
    let sec = &s.sections[0];
    assert_eq!(sec.order, 1);
    // pole at 1 / RC = 1e4 rad/s: the prewarp frequency, and a0 / wn = 1 in the file
    assert!((sec.wn - 1e4).abs() < 1e-6, "{}", sec.wn);
    assert!((s.eval(at(0.0)).re - 1.0).abs() < 1e-9);
    assert!(x.text.contains("process = h_V1_OUT;"), "{}", x.text);
    assert!(x.text.contains("fi.tf1s("), "{}", x.text);
    assert!(x.notes.is_empty(), "{:?}", x.notes);
}

#[test]
fn a_mixer_has_one_faust_input_per_source() {
    let f = format!("{}/../../examples/audio/audio-mixer-three-inputs.bsc", env!("CARGO_MANIFEST_DIR"));
    let x = to_faust(&load(std::path::Path::new(&f)), &FaustOpts::default()).unwrap();
    assert!(x.text.contains("process(x_V1, x_V2, x_V3) = "), "{}", x.text);
}

#[test]
fn a_named_input_must_be_a_voltage_source() {
    let c = bs_engine::load(RC).unwrap();
    let e = to_faust(&c, &FaustOpts { inputs: vec!["R1".into()], ..Default::default() }).unwrap_err();
    assert!(e[0].message.contains("not a voltage source"), "{e:?}");
    let e = to_faust(&c, &FaustOpts { inputs: vec!["V9".into()], ..Default::default() }).unwrap_err();
    assert!(e[0].message.contains("no source V9"), "{e:?}");
}

#[test]
fn numbers_are_written_with_a_point_and_read_back_exactly() {
    for x in [1.0, -2.5, 1e5, 1.2345678901234567e-12, 3.0e300, -7.0e-300, 0.1 + 0.2] {
        let s = fnum(x);
        assert!(s.contains('.'), "{s}");
        assert_eq!(s.parse::<f64>().unwrap(), x, "{s}");
    }
    assert_eq!(fnum(0.0), "0.0");
}

/// Every program written compiles with `faust -double` (a loud skip when the compiler is not found).
#[test]
fn every_program_compiles_with_faust() {
    let faust = require_faust!();
    let dir = std::env::temp_dir().join(format!("bs-faust-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for f in example_files() {
        let name = f.file_name().unwrap().to_string_lossy().into_owned();
        let Ok(x) = to_faust(&load(&f), &FaustOpts::default()) else { continue };
        let dsp = dir.join(name.replace(".bsc", ".dsp"));
        std::fs::write(&dsp, &x.text).unwrap();
        let out = std::process::Command::new(&faust).arg("-double").arg(&dsp).arg("-o").arg(dir.join("out.cpp")).output().unwrap();
        assert!(out.status.success(), "{name}: {}\n{}", String::from_utf8_lossy(&out.stderr), x.text);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// F3: an error never carries a long user input back in full (a 200,000-character name came back twice in a 400 kB error).
#[test]
fn a_huge_option_name_or_value_gives_a_short_error_that_names_the_problem() {
    let big = "x".repeat(200_000);
    let c = bs_engine::load(RC).unwrap();
    let short = |e: Vec<bs_engine::diag::Diag>, needle: &str| {
        let all: String = e.iter().map(|d| format!("{} {}", d.message, d.fix)).collect::<Vec<_>>().join(" ");
        assert!(all.len() < 1000, "error is {} bytes", all.len());
        assert!(all.contains(needle), "{all}");
    };
    // An unknown option name.
    short(FaustOpts::from_json(&serde_json::json!({ big.clone(): 1 })).unwrap_err(), "is not a Faust export option");
    // A method that does not exist.
    short(FaustOpts::from_json(&serde_json::json!({ "method": big })).unwrap_err(), "is not a method");
    // A sample rate, an iteration count, an oversampling factor, a solver, a frequency, op-amp model.
    short(FaustOpts::from_json(&serde_json::json!({ "sr": [big.clone()] })).unwrap_err(), "is not a sample rate");
    short(FaustOpts::from_json(&serde_json::json!({ "sr": big.clone() })).unwrap_err(), "is not a sample rate");
    short(FaustOpts::from_json(&serde_json::json!({ "iters": big.clone() })).unwrap_err(), "is not a number of Newton iterations");
    short(FaustOpts::from_json(&serde_json::json!({ "oversample": big.clone() })).unwrap_err(), "is not an oversampling factor");
    short(FaustOpts::from_json(&serde_json::json!({ "solver": big.clone() })).unwrap_err(), "is not a port solver");
    short(FaustOpts::from_json(&serde_json::json!({ "fmax": big.clone() })).unwrap_err(), "is not a frequency");
    short(FaustOpts::from_json(&serde_json::json!({ "opamps": big.clone() })).unwrap_err(), "is not an op-amp model");
    // A list that holds something other than names, or is no list.
    short(FaustOpts::from_json(&serde_json::json!({ "outputs": { big.clone(): 1 } })).unwrap_err(), "is neither a name list");
    // An input source that does not exist.
    short(to_faust(&c, &FaustOpts { inputs: vec![big.clone()], ..Default::default() }).unwrap_err(), "There is no source");
    // A control that does not exist.
    short(to_faust(&c, &FaustOpts { inputs: vec!["V1".into()], controls: Some(vec![big]), ..Default::default() }).unwrap_err(), "is not a control");
}

/// F5: a `dk` program with 6 or more port voltages gets a `W_FAUST` note naming the count and the compiler version the
/// export is tested with, and the `sos` fallback only where the export offers one. A warning either way, never a
/// refusal (Faust 2.95.5 compiles all of them): `docs/FAUST_EXPORT.md`.
#[test]
fn a_dk_program_with_many_port_voltages_gets_the_compile_time_note() {
    // 6 port voltages (the class-AB push-pull output stage): the note names the count and 2.95.5, and offers sos
    let c = example("transistor-amplifiers/class-ab-push-pull.bsc");
    let x = to_faust(&c, &FaustOpts { method: Method::Dk, ..Default::default() }).unwrap_or_else(|d| panic!("{d:?}"));
    assert_eq!(x.method, "dk");
    assert_eq!(x.dk.as_ref().unwrap().nv, 6);
    let n = x.notes.iter().find(|n| n.message.contains("port voltages")).unwrap_or_else(|| panic!("no compile-time note: {:?}", x.notes));
    assert_eq!((n.code.as_str(), n.severity), ("W_FAUST", bs_engine::diag::Severity::Warning), "{n:?}");
    assert!(n.message.contains("6 port voltages"), "{}", n.message);
    assert!(n.message.contains("2.95.5"), "{}", n.message);
    assert!(n.fix.contains("--method sos"), "{}", n.fix);

    // a small dk program (one diode port) gets no such note
    let c = example("audio/diode-soft-limiter.bsc");
    let x = to_faust(&c, &FaustOpts { method: Method::Dk, ..Default::default() }).unwrap_or_else(|d| panic!("{d:?}"));
    assert!(x.dk.as_ref().unwrap().nv < 6, "{}", x.dk.as_ref().unwrap().nv);
    assert!(!x.notes.iter().any(|n| n.message.contains("port voltages")), "{:?}", x.notes);

    // 8 port voltages and no sos alternative (its AC rebuild is refused): the note says so and names no fallback program
    let c = example("diode-circuits/bulk-capacitor-ripple-current-esr-heating.bsc");
    let x = to_faust(&c, &FaustOpts { method: Method::Dk, ..Default::default() }).unwrap_or_else(|d| panic!("{d:?}"));
    assert_eq!(x.method, "dk");
    assert_eq!(x.dk.as_ref().unwrap().nv, 8);
    let n = x.notes.iter().find(|n| n.message.contains("port voltages")).unwrap_or_else(|| panic!("no compile-time note: {:?}", x.notes));
    assert!(n.message.contains("8 port voltages"), "{}", n.message);
    assert!(!n.fix.contains("--method sos"), "{}", n.fix);
    assert!(n.fix.contains("no sos program is offered"), "{}", n.fix);
}

/// The golden texts in `tests/data/faust`: the example, the method, and the prefix of the file names. They were
/// written by `bspice export-faust <example> --method <method> --sr <rate> -o ...`; see `tests/data/faust/README.md`.
const GOLDENS: &[(&str, Method, &str)] = &[
    ("audio/overdrive-diode-clipping-stage.bsc", Method::Dk, "dk-overdrive"),
    ("audio/audio-mixer-three-inputs.bsc", Method::Sos, "sos-mixer"),
    ("audio/diode-soft-limiter.bsc", Method::Wdf, "wdf-soft-limiter"),
];

/// The four rates the golden files exist for.
const GOLDEN_RATES: [u32; 4] = [44_100, 48_000, 96_000, 192_000];

/// F2: the export at the rates people use writes exactly the text it wrote before the size limit, for all three
/// methods.
#[test]
fn the_normal_rates_produce_the_same_text_as_before() {
    let dir = format!("{}/tests/data/faust", env!("CARGO_MANIFEST_DIR"));
    for &(rel, method, prefix) in GOLDENS {
        let c = example(rel);
        let file = rel.rsplit('/').next().unwrap_or(rel);
        for rate in GOLDEN_RATES {
            let o = FaustOpts { source_name: Some(file.to_string()), method, srs: vec![rate as f64], ..Default::default() };
            let x = to_faust(&c, &o).unwrap_or_else(|d| panic!("{prefix} at {rate} Hz: {d:?}"));
            let path = format!("{dir}/{prefix}-{rate}.dsp");
            let want = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {path}: {e}"));
            assert_eq!(x.text, want, "{prefix} at {rate} Hz is not the text in {path}");
        }
    }
}

/// F2: a sample rate the dk method cannot run at is refused before any rate-sized allocation, in under a second, and
/// the error names the limit. Without the limit this test hangs or aborts (sr 1e12 asks for about 80 GB), so it is the
/// proof the check runs first.
#[test]
fn a_huge_sample_rate_is_refused_quickly() {
    let c = example("audio/overdrive-diode-clipping-stage.bsc");
    for sr in [1e12, 1e10] {
        let o = FaustOpts { source_name: Some("overdrive-diode-clipping-stage.bsc".to_string()), method: Method::Dk, srs: vec![sr], ..Default::default() };
        let start = std::time::Instant::now();
        let d = match to_faust(&c, &o) {
            Ok(_) => panic!("the export took sr = {sr} Hz"),
            Err(d) => d,
        };
        let took = start.elapsed();
        assert!(took < std::time::Duration::from_secs(1), "sr = {sr} Hz took {took:?} to be refused");
        assert!(d.iter().any(|d| d.message.contains("768 kHz")), "sr = {sr} Hz: no message names the 768 kHz limit: {d:?}");
        assert!(d.iter().any(|d| d.fix.contains("1 kHz")), "sr = {sr} Hz: no fix gives the range from 1 kHz: {d:?}");
    }
}

/// The app version in `src-tauri/tauri.conf.json`, the one the About box and the installers show.
fn app_version() -> String {
    let p = format!("{}/../../src-tauri/tauri.conf.json", env!("CARGO_MANIFEST_DIR"));
    let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    j["version"].as_str().unwrap().to_string()
}

/// Every method writes the app's version in the header and in `declare bspice_version`, never a fixed number: the
/// version comes from the workspace, which the release sweep moves with tauri.conf.json and ui/package.json.
#[test]
fn every_method_writes_the_app_version() {
    let v = app_version();
    assert_eq!(env!("CARGO_PKG_VERSION"), v, "the workspace version and tauri.conf.json differ");
    let ui: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/../../ui/package.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    assert_eq!(ui["version"].as_str().unwrap(), v, "ui/package.json and tauri.conf.json differ");
    let runs = [
        (bs_engine::load(RC).unwrap(), Method::Sos, "sos"),
        (example("audio/overdrive-diode-clipping-stage.bsc"), Method::Dk, "dk"),
        (example("filters/rc-high-pass.bsc"), Method::Wdf, "wdf"),
    ];
    for (c, method, name) in runs {
        let x = to_faust(&c, &FaustOpts { method, ..Default::default() }).unwrap();
        assert!(x.text.contains(&format!("// Faust model written by BetterSPICE {v} (bspice export-faust, method {name}).")), "{name}: {}", &x.text[..300.min(x.text.len())]);
        assert!(x.text.contains(&format!("declare bspice_version \"{v}\";")), "{name}");
        // no other version-like number in the header lines
        for l in x.text.lines().filter(|l| l.contains("BetterSPICE") || l.contains("bspice_version")) {
            for w in l.split(|ch: char| !(ch.is_ascii_digit() || ch == '.')).filter(|w| w.matches('.').count() == 2 && !w.starts_with('.')) {
                assert_eq!(w.trim_end_matches('.'), v, "{name}: {l}");
            }
        }
    }
}
