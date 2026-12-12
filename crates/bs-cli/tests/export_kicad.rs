//! `bspice export-kicad`: the exported schematic read back with KiCad's own command line (`kicad-cli sch export
//! netlist`, `kicad-cli sch erc`, KiCad 10).
//!
//! The five reviewed examples are exported, read back and compared with the circuit's netlist on every `cargo test
//! -p bs-cli` (the test skips loudly when `kicad-cli` is not installed, and fails under `BS_REQUIRE_ALL=1`). Every
//! example runs with `BSPICE_KICAD_ALL=1`; that is the corpus proof, not a test a normal run should wait for (about
//! six minutes with four workers).
//!
//! The netlist comparison is `bs_cli::kicad_export::Exported::compare`: every exported part (reference, value) and
//! every pin (the net it is on, by KiCad's net name), against KiCad's own netlist, with every KiCad component
//! attributed to its `.bsc` designator through the export's reference mapping. Every reference the export writes ends
//! in a digit (the suffix rule), so `kicad-cli` must not report annotation errors; the tests check both the command's
//! stdout and its stderr, because `kicad-cli 10.0.3` writes that warning on stdout, and assert neither has the line.
//! The geometric check reads the written file with the KiCad S-expression reader and the importer's own
//! transform (`bs_import::kicad::xform`): a stub wire must start on the pin the symbol table puts it on and end on a
//! label (or, for a pin on ground, on a ground symbol), so a misplaced pin cannot pass by accident.
//!
//! ERC: the export carries no ERC error (an error names a broken drawing: a dangling label or wire, a duplicated
//! reference, a power net without a source). One warning kind is expected: `lib_symbol_issues`, one per part drawn
//! with a generated symbol (the generated symbols' library `BetterSPICE` is embedded in the file, not installed).
//! Any other warning kind, or a different count, fails the test.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The examples the reviewer opens (analog, power, digital, MCU, one with sheets).
const REVIEWED: &[&str] = &[
    "op-amp-circuits/inverting-amplifier.bsc",
    "switching-converters/buck-12v-to-5v.bsc",
    "gate-level-logic/cmos-aoi21-gate.bsc",
    "digital-control/mcu-blink.bsc",
    "combinational-logic/alu-slice-1bit.bsc",
];

fn examples() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples")
}

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// A test that cannot run for `reason`: print it, and fail under `BS_REQUIRE_ALL=1` (the release tiers set it), so a
/// missing tool never passes as green.
fn skip(reason: &str) {
    if std::env::var("BS_REQUIRE_ALL").is_ok_and(|v| {
        let v = v.trim();
        !(v.is_empty() || v == "0" || v.eq_ignore_ascii_case("false"))
    }) {
        panic!("BS_REQUIRE_ALL=1: test cannot run and a skip counts as a failure: {reason}");
    }
    eprintln!("SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): {reason}");
}

/// `kicad-cli` from `BSPICE_KICAD_CLI`, else from `PATH`, else the newest KiCad under the Windows program folders
/// (`%ProgramFiles%\KiCad`, from the environment, not a fixed drive).
fn kicad_cli() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("BSPICE_KICAD_CLI") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    if Command::new("kicad-cli").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success()) {
        return Some(PathBuf::from("kicad-cli"));
    }
    let mut found: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        let Ok(base) = std::env::var(var) else { continue };
        let Ok(entries) = std::fs::read_dir(Path::new(&base).join("KiCad")) else { continue };
        for e in entries.flatten() {
            let p = e.path().join("bin").join("kicad-cli.exe");
            if p.is_file() {
                found.push(p);
            }
        }
    }
    found.sort();
    found.pop()
}

/// Run `kicad-cli` with a time limit; its output is collected when it ends (the netlist of a large example is a few
/// hundred kilobytes, far from filling the pipe buffer).
fn run_cli(cli: &Path, args: &[&str], dir: &Path, limit: Duration) -> Result<std::process::Output, String> {
    let started = Instant::now();
    let mut child = Command::new(cli)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start {}: {e}", cli.display()))?;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > limit {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{} {:?} did not finish within {} s", cli.display(), args, limit.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("waiting for {}: {e}", cli.display())),
        }
    }
    child.wait_with_output().map_err(|e| format!("reading the output of {}: {e}", cli.display()))
}

/// One exported example: its temporary folder (held so the files stay while KiCad reads them) and the export.
struct Case {
    #[allow(dead_code)]
    dir: tempfile::TempDir,
    exported: bs_cli::kicad_export::Exported,
}

fn export(rel: &str) -> Case {
    let path = examples().join(rel);
    let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
    let exported = bs_cli::kicad_export::from_path(&path, &stem).unwrap_or_else(|d| panic!("{rel}: {d:?}"));
    // the reference mapping: one entry per drawn part, unique references, every one annotated for KiCad
    let references: std::collections::BTreeSet<&str> = exported.references.iter().map(|(r, _)| r.as_str()).collect();
    assert_eq!(references.len(), exported.references.len(), "{rel}: the reference mapping is not one-to-one");
    for (reference, designator) in &exported.references {
        assert!(
            reference.ends_with(|c: char| c.is_ascii_digit()),
            "{rel}: reference {reference} (designator {designator}) does not end in a digit: KiCad would report annotation errors"
        );
    }
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(format!("{stem}.kicad_sch")), &exported.sch).unwrap();
    std::fs::write(dir.path().join(format!("{stem}.kicad_pro")), &exported.pro).unwrap();
    Case { dir, exported }
}

/// The netlist KiCad writes for the schematic, the comparison with the circuit's netlist, and how many references the
/// designator rule changed. Fails when KiCad reports annotation errors: the exported file must be annotated.
fn round_trip(cli: &Path, rel: &str) -> (bs_cli::kicad_export::Compare, usize) {
    let case = export(rel);
    let stem = Path::new(rel).file_stem().unwrap().to_string_lossy().into_owned();
    let out = format!("{stem}.net");
    let r = run_cli(cli, &["sch", "export", "netlist", "--format", "kicadsexpr", "-o", &out, &format!("{stem}.kicad_sch")], case.dir.path(), Duration::from_secs(120));
    let r = r.unwrap_or_else(|e| panic!("{rel}: {e}"));
    assert!(r.status.success(), "{rel}: kicad-cli netlist failed: {}", String::from_utf8_lossy(&r.stderr));
    // kicad-cli 10.0.3 writes the annotation warning on stdout, not on stderr: both streams are checked
    let output = format!("{}{}", String::from_utf8_lossy(&r.stdout), String::from_utf8_lossy(&r.stderr));
    assert!(
        !output.to_ascii_lowercase().contains("annotation errors"),
        "{rel}: kicad-cli reports annotation errors for the exported schematic: {output}"
    );
    let netlist = std::fs::read_to_string(case.dir.path().join(&out)).unwrap_or_else(|e| panic!("{rel}: no netlist: {e}"));
    let cmp = case.exported.compare(&netlist).unwrap_or_else(|e| panic!("{rel}: {e}"));
    let changed = case.exported.references.iter().filter(|(reference, designator)| reference != designator).count();
    (cmp, changed)
}

#[test]
fn the_five_reviewed_examples_round_trip_through_kicad_cli() {
    let Some(cli) = kicad_cli() else {
        skip("kicad-cli is not installed (set BSPICE_KICAD_CLI to its path)");
        return;
    };
    let mut total = (0usize, 0usize, 0usize, 0usize, 0usize);
    for rel in REVIEWED {
        let (cmp, changed) = round_trip(&cli, rel);
        eprintln!(
            "{rel}: {} components, {} pins, {} nets, {} differences, {} references changed from the designator",
            cmp.components, cmp.pins, cmp.nets, cmp.diffs.len(), changed
        );
        assert_eq!(cmp.designators, cmp.components, "{rel}: every KiCad component must map to a circuit designator");
        for d in &cmp.diffs {
            eprintln!("  DIFFERENCE {rel}: {d}");
        }
        for r in &cmp.renamed {
            eprintln!("  net name {rel}: {r}");
        }
        assert!(cmp.diffs.is_empty(), "{rel}: {} differences (first: {:?})", cmp.diffs.len(), cmp.diffs.first());
        total.0 += cmp.components;
        total.1 += cmp.pins;
        total.2 += cmp.nets;
        total.3 += cmp.diffs.len();
        total.4 += changed;
    }
    eprintln!("five examples: {} parts, {} pins, {} nets, {} differences, {} references mapped", total.0, total.1, total.2, total.3, total.4);
}

/// The only ERC warning the export produces: `lib_symbol_issues`, one per part drawn with a generated symbol (the
/// library `BetterSPICE` is embedded in the file, not installed). Another kind, or another count, is a regression.
const EXPECTED_WARNINGS: &[(&str, &str)] = &[(
    "lib_symbol_issues",
    "the generated symbols' library BetterSPICE is embedded in the file, not installed: one per generated symbol",
)];

#[test]
fn erc_reports_no_error_on_the_five_reviewed_examples() {
    let Some(cli) = kicad_cli() else {
        skip("kicad-cli is not installed (set BSPICE_KICAD_CLI to its path)");
        return;
    };
    let mut errors = 0usize;
    let mut warnings = 0usize;
    let mut generated_total = 0usize;
    for rel in REVIEWED {
        let case = export(rel);
        let stem = Path::new(rel).file_stem().unwrap().to_string_lossy().into_owned();
        let out = format!("{stem}-erc.json");
        let r = run_cli(&cli, &["sch", "erc", "--format", "json", "-o", &out, &format!("{stem}.kicad_sch")], case.dir.path(), Duration::from_secs(120)).unwrap_or_else(|e| panic!("{rel}: {e}"));
        assert!(r.status.success(), "{rel}: kicad-cli erc failed: {}", String::from_utf8_lossy(&r.stderr));
        let text = std::fs::read_to_string(case.dir.path().join(&out)).unwrap_or_else(|e| panic!("{rel}: no ERC report: {e}"));
        let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{rel}: ERC report is not JSON: {e}"));
        let (mut e, mut w) = (0usize, 0usize);
        for sheet in v["sheets"].as_array().into_iter().flatten() {
            for violation in sheet["violations"].as_array().into_iter().flatten() {
                let severity = violation["severity"].as_str().unwrap_or("?");
                let kind = violation["type"].as_str().unwrap_or("?");
                if severity == "error" {
                    e += 1;
                    eprintln!("  ERC ERROR {rel}: {kind}: {}", violation["description"].as_str().unwrap_or("?"));
                } else {
                    w += 1;
                    assert!(
                        EXPECTED_WARNINGS.iter().any(|(k, _)| *k == kind),
                        "{rel}: ERC warning {kind} is not in the expected set: {}",
                        violation["description"].as_str().unwrap_or("?")
                    );
                }
            }
        }
        // exactly one lib_symbol_issues per generated symbol: the count follows the drawing, not a fixed number
        let generated = case.exported.stats.generated;
        assert_eq!(w, generated, "{rel}: {w} ERC warnings, but {generated} generated symbols are the only expected warning source");
        eprintln!("{rel}: {e} ERC errors, {w} warnings (generated symbols: {generated})");
        errors += e;
        warnings += w;
        generated_total += generated;
    }
    eprintln!("five examples: {errors} ERC errors, {warnings} warnings (generated symbols: {generated_total})");
    assert_eq!(warnings, generated_total, "every warning is one generated symbol");
    assert_eq!(errors, 0, "{errors} ERC errors on the five reviewed examples");
}

/// Every pin's stub starts on the pin and ends on its label (or, on ground, on a ground symbol). Read with the
/// importer's reader and transform, so a wrong pin position cannot pass.
#[test]
fn every_pin_of_the_exported_file_is_on_its_stub() {
    let mut checked = 0usize;
    for rel in REVIEWED {
        let case = export(rel);
        let stem = Path::new(rel).file_stem().unwrap().to_string_lossy().into_owned();
        let text = std::fs::read_to_string(case.dir.path().join(format!("{stem}.kicad_sch"))).unwrap();
        let root = bs_import::sexpr::parse(&text).unwrap_or_else(|e| panic!("{rel}: line {} column {}: {}", e.line, e.col, e.message));
        // the pins of every embedded symbol, at the placement transform of the importer
        let mut libs: BTreeMap<String, Vec<(String, f64, f64)>> = BTreeMap::new();
        for sym in root.get("lib_symbols").expect("lib_symbols").all("symbol") {
            let name = sym.arg_text(0).unwrap_or("").to_string();
            let mut pins = Vec::new();
            for sub in sym.all("symbol") {
                for pin in sub.all("pin") {
                    let at = pin.get("at").expect("pin at");
                    let number = pin.get("number").and_then(|n| n.arg_text(0)).unwrap_or("").to_string();
                    pins.push((number, at.arg_num(0).unwrap(), at.arg_num(1).unwrap()));
                }
            }
            libs.insert(name, pins);
        }
        let mut signal_pins: BTreeMap<(String, String), (f64, f64)> = BTreeMap::new();
        let mut power_pins: Vec<(f64, f64)> = Vec::new();
        for sym in root.args().iter().filter(|s| s.head() == Some("symbol")) {
            let lib_id = sym.child_text("lib_id").unwrap_or("").to_string();
            let at = sym.get("at").expect("symbol at");
            let (ox, oy) = (at.arg_num(0).unwrap(), at.arg_num(1).unwrap());
            let rot = at.arg_num(2).unwrap_or(0.0) as i32;
            let reference = sym
                .get("instances")
                .and_then(|i| i.get("project"))
                .and_then(|p| p.get("path"))
                .and_then(|p| p.child_text("reference"))
                .unwrap_or("")
                .to_string();
            let power = lib_id.starts_with("power:");
            for (number, x, y) in libs.get(&lib_id).unwrap_or_else(|| panic!("{rel}: no embedded symbol {lib_id}")) {
                let (dx, dy) = bs_import::kicad::xform(*x, *y, rot, false, false);
                if power {
                    power_pins.push((ox + dx, oy + dy));
                } else {
                    signal_pins.insert((reference.clone(), number.clone()), (ox + dx, oy + dy));
                }
            }
        }
        let mut labels: Vec<(f64, f64)> = Vec::new();
        for l in root.args().iter().filter(|s| s.head() == Some("label")) {
            let at = l.get("at").expect("label at");
            labels.push((at.arg_num(0).unwrap(), at.arg_num(1).unwrap()));
        }
        let mut stubbed: BTreeMap<(String, String), ()> = BTreeMap::new();
        for w in root.args().iter().filter(|s| s.head() == Some("wire")) {
            let pts = w.get("pts").expect("wire pts").all("xy").map(|p| (p.arg_num(0).unwrap(), p.arg_num(1).unwrap())).collect::<Vec<_>>();
            assert_eq!(pts.len(), 2, "{rel}: a stub has two points");
            let (a, b) = (pts[0], pts[1]);
            let on_signal = |p: (f64, f64)| signal_pins.iter().find(|(_, &q)| same(q, p)).map(|(k, _)| k.clone());
            let is_end = |p: (f64, f64)| labels.iter().any(|&q| same(q, p)) || power_pins.iter().any(|&q| same(q, p));
            match (on_signal(a), on_signal(b)) {
                (Some(key), None) => {
                    assert!(is_end(b), "{rel}: the stub of {} pin {} ends at ({}, {}), where no label or ground symbol is", key.0, key.1, b.0, b.1);
                    assert!(!stubbed.contains_key(&key), "{rel}: {} pin {} has two stubs", key.0, key.1);
                    stubbed.insert(key, ());
                }
                (None, Some(key)) => {
                    assert!(is_end(a), "{rel}: the stub of {} pin {} ends at ({}, {}), where no label or ground symbol is", key.0, key.1, a.0, a.1);
                    assert!(!stubbed.contains_key(&key), "{rel}: {} pin {} has two stubs", key.0, key.1);
                    stubbed.insert(key, ());
                }
                (Some(_), Some(_)) => panic!("{rel}: a wire joins two pins directly at ({a:?}) ({b:?})"),
                // the PWR_FLAG's own wire to its ground symbol: both ends are power pins
                (None, None) => assert!(is_end(a) && is_end(b), "{rel}: a wire from ({a:?}) to ({b:?}) touches nothing"),
            }
        }
        for (key, &p) in &signal_pins {
            assert!(stubbed.contains_key(key), "{rel}: {} pin {} at ({}, {}) has no stub", key.0, key.1, p.0, p.1);
            checked += 1;
        }
    }
    eprintln!("every pin of the five examples sits on its stub: {checked} pins checked");
}

fn same(a: (f64, f64), b: (f64, f64)) -> bool {
    (a.0 - b.0).abs() < 1e-6 && (a.1 - b.1).abs() < 1e-6
}

/// The corpus proof: every example exports, KiCad reads it back, and the netlists agree. Gated by
/// `BSPICE_KICAD_ALL=1` because it takes minutes; the counts it prints go into the status file.
#[test]
fn every_example_round_trips_through_kicad_cli() {
    if std::env::var("BSPICE_KICAD_ALL").is_err() {
        eprintln!("SKIPPED (set BSPICE_KICAD_ALL=1 to run every example through kicad-cli): the corpus round trip");
        return;
    }
    let Some(cli) = kicad_cli() else {
        // this run explicitly asks for the corpus proof, so a missing tool is a failure, never a quiet pass
        panic!("BSPICE_KICAD_ALL=1 asks for the corpus proof, but kicad-cli is not installed (set BSPICE_KICAD_CLI to its path)");
    };
    let mut files = Vec::new();
    collect(&examples(), &mut files);
    files.sort();
    let total = files.len();
    // four workers by default (four kicad-cli processes); BSPICE_KICAD_JOBS=1 keeps the run small on a busy machine
    let workers = std::env::var("BSPICE_KICAD_JOBS").ok().and_then(|v| v.trim().parse::<usize>().ok()).filter(|n| *n > 0).unwrap_or(4).min(total.max(1));
    eprintln!("{total} examples, {workers} workers");
    let next = std::sync::atomic::AtomicUsize::new(0);
    let results: std::sync::Mutex<Vec<(String, Result<(bs_cli::kicad_export::Compare, usize), String>)>> = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let Some(path) = files.get(i) else { break };
                let rel = path.strip_prefix(examples()).unwrap_or(path).to_string_lossy().replace('\\', "/");
                let out = (|| -> Result<(bs_cli::kicad_export::Compare, usize), String> {
                    let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
                    let exported = bs_cli::kicad_export::from_path(path, &stem).map_err(|d| format!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()))?;
                    // the reference rule and the mapping hold on every example, not only on the five reviewed ones:
                    // every reference is annotated, and each drawn part has its own reference
                    let unique: std::collections::BTreeSet<&str> = exported.references.iter().map(|(reference, _)| reference.as_str()).collect();
                    if unique.len() != exported.references.len() {
                        return Err(format!("the reference mapping is not one-to-one ({} references)", exported.references.len()));
                    }
                    for (reference, designator) in &exported.references {
                        if !reference.ends_with(|c: char| c.is_ascii_digit()) {
                            return Err(format!("reference {reference} (designator {designator}) does not end in a digit: KiCad would report annotation errors"));
                        }
                    }
                    let changed = exported.references.iter().filter(|(reference, designator)| reference != designator).count();
                    let td = tempfile::tempdir().map_err(|e| e.to_string())?;
                    std::fs::write(td.path().join(format!("{stem}.kicad_sch")), &exported.sch).map_err(|e| e.to_string())?;
                    std::fs::write(td.path().join(format!("{stem}.kicad_pro")), &exported.pro).map_err(|e| e.to_string())?;
                    let sch_name = format!("{stem}.kicad_sch");
                    let r = run_cli(&cli, &["sch", "export", "netlist", "--format", "kicadsexpr", "-o", "out.net", sch_name.as_str()], td.path(), Duration::from_secs(120))?;
                    if !r.status.success() {
                        return Err(format!("kicad-cli netlist failed: {}", String::from_utf8_lossy(&r.stderr)));
                    }
                    // the suffix rule must keep KiCad's annotator quiet on every example; kicad-cli 10.0.3 writes the
                    // warning on stdout, so both streams are checked
                    let output = format!("{}{}", String::from_utf8_lossy(&r.stdout), String::from_utf8_lossy(&r.stderr));
                    if output.to_ascii_lowercase().contains("annotation errors") {
                        return Err(format!("kicad-cli reports annotation errors: {output}"));
                    }
                    let netlist = std::fs::read_to_string(td.path().join("out.net")).map_err(|e| e.to_string())?;
                    exported.compare(&netlist).map(|cmp| (cmp, changed)).map_err(String::from)
                })();
                results.lock().unwrap().push((rel, out));
            });
        }
    });
    let results = results.into_inner().unwrap();
    let (mut total_parts, mut total_pins, mut total_nets, mut total_changed, mut bad) = (0usize, 0usize, 0usize, 0usize, 0usize);
    for (rel, r) in &results {
        match r {
            Ok((cmp, changed)) if cmp.diffs.is_empty() => {
                assert_eq!(cmp.designators, cmp.components, "{rel}: every KiCad component maps to a circuit designator");
                total_parts += cmp.components;
                total_pins += cmp.pins;
                total_nets += cmp.nets;
                total_changed += changed;
            }
            Ok((cmp, _)) => {
                bad += 1;
                eprintln!("{rel}: {} differences", cmp.diffs.len());
                for d in &cmp.diffs {
                    eprintln!("  DIFFERENCE {rel}: {d}");
                }
            }
            Err(e) => {
                bad += 1;
                eprintln!("{rel}: EXPORT OR READ BACK FAILED: {e}");
            }
        }
    }
    eprintln!("{total} examples: {total_parts} parts, {total_pins} pins, {total_nets} nets compared; {total_changed} references mapped from designators; {bad} with a difference");
    assert_eq!(results.len(), total, "every example produced a result");
    assert_eq!(bad, 0, "{bad} of {total} examples differ");
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out);
        } else if p.extension().is_some_and(|x| x == "bsc") {
            out.push(p);
        }
    }
}

/// The command end to end: both files are written, the answer names them, and a bad call is a usage error.
#[test]
fn the_command_writes_the_schematic_and_the_project() {
    let dir = tempfile::tempdir().unwrap();
    let circuit = dir.path().join("r.bsc");
    std::fs::write(
        &circuit,
        r#"{"bsc":1,"name":"divider","parts":[
            {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},
            {"id":"R2","type":"res","pins":[[0,4],[0,8]],"p":{"r":1000}},
            {"id":"GND1","type":"gnd","pins":[[0,8]]}],
            "wires":[[0,0,0,0]]}"#,
    )
    .unwrap();
    let out = dir.path().join("divider.kicad_sch");
    let r = Command::new(bin())
        .args(["export-kicad", &circuit.to_string_lossy(), "-o", &out.to_string_lossy()])
        .env("BSPICE_PORT", "1")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
    assert!(out.is_file(), "the schematic was written");
    assert!(dir.path().join("divider.kicad_pro").is_file(), "the project was written next to it");
    let v: serde_json::Value = serde_json::from_slice(&r.stdout).unwrap_or_else(|e| panic!("stdout is not JSON: {e}\n{}", String::from_utf8_lossy(&r.stdout)));
    assert_eq!(v["counts"]["parts"], 2);
    // one ground symbol on R2's ground pin and one under the power flag
    assert_eq!(v["counts"]["groundSymbols"], 2);
    assert!(v["skipped"].as_array().unwrap().iter().any(|k| k["type"] == "gnd"));
    let sch = std::fs::read_to_string(&out).unwrap();
    assert!(sch.starts_with("(kicad_sch\n"));
    assert!(sch.contains("(lib_symbols"));
    let pro = std::fs::read_to_string(dir.path().join("divider.kicad_pro")).unwrap();
    let pv: serde_json::Value = serde_json::from_str(&pro).unwrap();
    assert_eq!(pv["erc"]["rule_severities"]["lib_symbol_mismatch"], "ignore");
    // a name that is not a .kicad_sch, no -o, an unknown option and an output that is the circuit itself
    let f = circuit.to_string_lossy().to_string();
    // a circuit whose own name ends in .kicad_sch reaches the overwrite check (the extension check comes first)
    let self_named = dir.path().join("self.kicad_sch");
    std::fs::copy(&circuit, &self_named).unwrap();
    let sn = self_named.to_string_lossy().to_string();
    let cases: Vec<(Vec<String>, &str)> = vec![
        (vec!["export-kicad".into(), f.clone(), "-o".into(), "x.txt".into()], "kicad_sch"),
        (vec!["export-kicad".into(), f.clone()], "-o"),
        (vec!["export-kicad".into(), f.clone(), "-o".into(), out.to_string_lossy().to_string(), "--nope".into()], "--nope"),
        (vec!["export-kicad".into(), sn.clone(), "-o".into(), sn.clone()], "circuit file itself"),
    ];
    for (args, want) in cases {
        let r = Command::new(bin()).args(&args).env("BSPICE_PORT", "1").stdin(Stdio::null()).output().unwrap();
        let text = format!("{}{}", String::from_utf8_lossy(&r.stdout), String::from_utf8_lossy(&r.stderr));
        assert!(!r.status.success(), "{args:?} must fail");
        assert!(text.contains(want), "{args:?}: {text}");
    }
}
