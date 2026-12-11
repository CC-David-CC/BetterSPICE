//! P17 reference: the flat deck and the hierarchical deck of the same `.bsc` run in ngspice and give the same
//! vectors, **bit for bit**.
//!
//! The decks come from the two public exporters of this crate: [`bs_engine::export::to_spice`] (the flat deck the
//! CLI writes by default) and [`bs_engine::export_hier::to_spice_hier`] (`bspice export-spice --hier`). Both are
//! loaded into the vendored ngspice and run at `.op`; two fixtures also run at `.tran`, so the time grid and every
//! sample are compared as well.
//!
//! # The equality, precisely
//!
//! The vectors are matched through the name map documented in `src/export_hier.rs` ("Flat deck / hierarchical deck
//! node mapping", D9): a top-level net keeps its name; a net or part inside a placement `S1` becomes `XS1.` at the
//! hierarchical deck (a nested placement `S1_S2_` becomes `XS1.XS2.`). The match is by normalized vector name
//! (`V(...)` / `I(...)`, case-insensitive), and **every compared value must have the same IEEE-754 bits**
//! (`f64::to_bits`), with no tolerance at all. A transient's time column is compared the same way, and every
//! `V(...)` / `I(...)` vector of either deck must be matched by the other deck, so a dropped or extra signal fails.
//! An `.op` value is one point per signal; a `.tran` value is every point of every signal.
//!
//! # Cases
//!
//! * the fixtures in `tests/circuits/p17/` (a sheet file placed twice, two embedded sheets with one name, globals
//!   and power flags inside a sheet, an open input tied inside a sheet, and the three-level `three-level.bsc`);
//! * four real examples with sheets (`examples/combinational-logic/*.bsc`) at `.op`, the multi-sheet circuits the
//!   exporter was written for;
//! * the two refusal fixtures: `--hier` refuses them (vendor model part; a sheet pin that shadows a global) and
//!   writes no deck, while the flat export still runs.
//!
//! A missing ngspice is a loud `SKIPPED` line (`bs_ngspice::require_ngspice!`), and `BS_REQUIRE_ALL=1` turns that
//! skip into a failure, so the reference cannot silently disappear from a release run.
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use bs_engine::circuit::{self, BscFile};
use bs_engine::diag::codes;
use bs_engine::export::to_spice;
use bs_engine::export_hier::to_spice_hier;
use bs_ngspice::NgWaves;

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/circuits/p17")
}

fn fixture(name: &str) -> PathBuf {
    fixtures().join(name)
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

/// The instance paths below a document, as `(flat prefix, hierarchical prefix)` pairs: a placement `S1` is
/// `("S1", "XS1")`, a placement `S2` inside it `("S1_S2", "XS1.XS2")`. Longest flat prefix first, so a net of a
/// nested sheet is not read as a net of its parent whose name happens to continue the same way.
fn instance_paths(doc: &BscFile) -> Vec<(String, String)> {
    fn walk(doc: &BscFile, flat: &str, hier: &str, out: &mut Vec<(String, String)>) {
        for sh in &doc.sheets {
            let f = if flat.is_empty() { sh.id.clone() } else { format!("{flat}_{}", sh.id) };
            let h = if hier.is_empty() { format!("X{}", sh.id) } else { format!("{hier}.X{}", sh.id) };
            out.push((f.clone(), h.clone()));
            if let Some(child) = &sh.doc {
                walk(child, &f, &h, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(doc, "", "", &mut out);
    out.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then_with(|| a.0.cmp(&b.0)));
    out
}

/// The hierarchical names a flat vector may carry under the D9 map, the direct name first. The forms after the
/// first one cover the two element-internal cases: a branch current of a part inside a sheet (`I(VS1_V1)` is
/// ngspice's `I(V.XS1.V1)`) and an XSPICE element's own internal node (`V(AS1_F0_...)` is
/// `V(A.XS1.AF0_...)`). A name that does not parse as `X(...)` can only match directly.
fn hier_names(flat: &str, paths: &[(String, String)]) -> Vec<String> {
    let mut out = vec![flat.to_string()];
    let (Some(open), Some(close)) = (flat.find('('), flat.rfind(')')) else { return out };
    if close + 1 != flat.len() || close <= open + 1 {
        return out;
    }
    let head = &flat[..open + 1];
    let inner = &flat[open + 1..close];
    let first = inner.chars().next();
    for (fp, hp) in paths {
        let p = format!("{fp}_");
        if let Some(rest) = inner.strip_prefix(&p) {
            out.push(format!("{head}{hp}.{rest})"));
            continue;
        }
        let Some(first) = first else { continue };
        if !first.is_ascii_alphabetic() {
            continue;
        }
        let Some(after) = inner.get(first.len_utf8()..) else { continue };
        let Some(rest) = after.strip_prefix(&p) else { continue };
        // a part inside a sheet: flat `V<prefix><id>` is `V.<prefix>.<id>`; flat `A<prefix>F0_...` is
        // `A.<prefix>.AF0_...` (the element keeps its letter in the node name)
        out.push(format!("{head}{first}.{hp}.{rest})"));
        out.push(format!("{head}{first}.{hp}.{first}{rest})"));
        out.push(format!("{head}{hp}.{first}{rest})"));
    }
    out
}

/// One comparison's counts, for the assertion messages and the report.
#[derive(Debug, Default)]
struct Compared {
    signals: usize,
    points: usize,
}

fn waves(case: &str, what: &str, deck: &str, analysis: &str) -> NgWaves {
    let w = bs_ngspice::run_ngspice(deck, Some(analysis)).unwrap_or_else(|e| {
        panic!("{case}: the {what} deck does not run at `{analysis}`: {}\n{deck}", e.message)
    });
    assert!(w.warnings.is_empty(), "{case}: the {what} deck run at `{analysis}` wrote warnings: {:?}", w.warnings);
    w
}

/// Run both decks and compare every vector under the D9 map, exactly (same `f64` bits, same length, same time
/// grid, no unmatched vector on either side).
fn compare(case: &str, flat: &str, hier: &str, analysis: &str, paths: &[(String, String)]) -> Compared {
    let fw = waves(case, "flat", flat, analysis);
    let hw = waves(case, "hierarchical", hier, analysis);
    assert_eq!(fw.analysis, hw.analysis, "{case}: the two runs are different analyses");
    assert_eq!(fw.x.len(), hw.x.len(), "{case}: the two runs have different point counts");
    for (i, (a, b)) in fw.x.iter().zip(hw.x.iter()).enumerate() {
        assert_eq!(a.to_bits(), b.to_bits(), "{case}: {analysis} x[{i}] differs: {a:?} vs {b:?}");
    }
    let mut used = vec![false; hw.series.len()];
    let mut c = Compared::default();
    for fs in &fw.series {
        let cands = hier_names(&fs.name, paths);
        let at = cands.iter().find_map(|n| hw.series.iter().position(|s| s.name.eq_ignore_ascii_case(n)));
        let at = at.unwrap_or_else(|| {
            panic!(
                "{case}: the flat vector {} has no hierarchical match (tried {:?}; hierarchical has {:?})",
                fs.name,
                cands,
                hw.series.iter().map(|s| s.name.as_str()).collect::<Vec<_>>()
            )
        });
        used[at] = true;
        let hs = &hw.series[at];
        assert_eq!(fs.values.len(), hs.values.len(), "{case}: {} has {} points flat but {} hierarchical", fs.name, fs.values.len(), hs.values.len());
        assert_eq!(fs.imag.is_some(), hs.imag.is_some(), "{case}: {} is complex in one deck only", fs.name);
        for (i, (a, b)) in fs.values.iter().zip(hs.values.iter()).enumerate() {
            assert_eq!(
                a.to_bits(),
                b.to_bits(),
                "{case}: {} sample {i} differs (flat {} vs hierarchical {} at {}): the two decks are not the same circuit",
                fs.name,
                a,
                b,
                hs.name
            );
        }
        c.signals += 1;
        c.points += fs.values.len();
    }
    for (i, s) in hw.series.iter().enumerate() {
        assert!(used[i], "{case}: the hierarchical vector {} has no flat counterpart", s.name);
    }
    assert!(c.signals > 0, "{case}: no signal was compared");
    assert_eq!(fw.series.len(), hw.series.len(), "{case}: different vector counts");
    c
}

/// The flat and hierarchical decks of one `.bsc` file, via the same entry points the CLI uses.
fn decks(path: &Path) -> (String, String, Vec<(String, String)>) {
    let src = read(path);
    let base = path.parent().unwrap_or(Path::new("."));
    let flat = bs_engine::load_path(path).unwrap_or_else(|d| panic!("{} does not load: {d:#?}", path.display()));
    let hier = to_spice_hier(&src, base).unwrap_or_else(|d| panic!("{} is refused by --hier: {d:#?}", path.display()));
    let mut doc = circuit::parse_file(&src).unwrap_or_else(|d| panic!("{} does not parse: {d:#?}", path.display()));
    let diags = bs_engine::hier::resolve_sheet_files(&mut doc, base, 0);
    assert!(diags.is_empty(), "{}: sheet files: {diags:#?}", path.display());
    (to_spice(&flat), hier, instance_paths(&doc))
}

/// The set of `(element, value)` pairs of every resistor, capacitor and inductor card in a deck (`R<id> a b
/// <value>`), so the two decks are also proven to carry the same kinds of device with the same values, not only
/// the same node voltages. Counts are not compared: the flat deck repeats a definition's cards once per placement
/// while the hierarchical deck writes the definition once.
fn rc_devices(deck: &str) -> BTreeSet<String> {
    let mut m = BTreeSet::new();
    for line in deck.lines() {
        let t = line.trim_start();
        if t.starts_with('*') || t.starts_with('.') {
            continue;
        }
        let toks: Vec<&str> = t.split_whitespace().collect();
        let Some(id) = toks.first() else { continue };
        let Some(letter) = id.chars().next() else { continue };
        let letter = letter.to_ascii_uppercase();
        if !matches!(letter, 'R' | 'C' | 'L') || toks.len() < 4 {
            continue;
        }
        m.insert(format!("{letter} {}", toks[3]));
    }
    m
}

fn compare_file(name: &str, analysis: &str) -> Compared {
    let path = fixture(name);
    let (flat, hier, paths) = decks(&path);
    assert_eq!(rc_devices(&flat), rc_devices(&hier), "{name}: the decks do not carry the same R/C/L device values");
    let c = compare(name, &flat, &hier, analysis, &paths);
    eprintln!("{name} {analysis}: {} signals, {} points, 0 deltas", c.signals, c.points);
    c
}

/// Every fixture runs flat and hierarchical at `.op` with bit-identical vectors (the `.op` vector set is the
/// node voltages plus the source branch currents; the exporter's ties and extra ports are exercised by the
/// dangling-input and global/power fixtures).
#[test]
fn every_fixture_has_the_same_operating_point_flat_and_hierarchical() {
    bs_ngspice::require_ngspice!();
    let mut signals = 0;
    let mut points = 0;
    for name in [
        "amp.bsc",
        "file-nested.bsc",
        "flat-plain.bsc",
        "global-in-sheet.bsc",
        "nested.bsc",
        "power-in-sheet.bsc",
        "same-name-twice.bsc",
        "sheet-dangling-local.bsc",
        "sheet-dangling-port.bsc",
        "sheet-twice.bsc",
        "three-level.bsc",
    ] {
        let c = compare_file(name, ".op");
        signals += c.signals;
        points += c.points;
    }
    // the eleven fixtures hold tens of vectors: a comparison that mapped almost nothing is a broken test
    assert!(signals >= 35, "only {signals} signals were compared");
    assert_eq!(signals, points, "an .op has one point per signal");
    eprintln!("fixtures .op: {signals} vectors, {points} values, all bit-identical");
}

/// Two fixtures at `.tran`: the time grid and every sample of every signal must be bit-identical (the three-level
/// sheet tree has a capacitor, so the transient is a real RC charge, not a flat line).
#[test]
fn the_fixtures_have_the_same_transient_flat_and_hierarchical() {
    bs_ngspice::require_ngspice!();
    let mut points = 0;
    for (name, card) in [("three-level.bsc", ".tran 1u 2m"), ("sheet-twice.bsc", ".tran 1u 1m")] {
        let c = compare_file(name, card);
        assert!(c.points > 1000, "{name}: only {} transient values compared", c.points);
        points += c.points;
    }
    eprintln!("fixtures .tran: {points} values, all bit-identical");
}

/// Four real multi-sheet examples at `.op` (the shipped circuits P17 was written for): flat and hierarchical
/// vectors are bit-identical, so the decks are the same circuit on real material too.
#[test]
fn multi_sheet_examples_have_the_same_operating_point_flat_and_hierarchical() {
    bs_ngspice::require_ngspice!();
    let mut signals = 0;
    for name in ["adder-subtractor-4bit", "alu-slice-1bit", "comparator-4bit", "ripple-carry-adder-4bit"] {
        let path = repo().join("examples/combinational-logic").join(format!("{name}.bsc"));
        assert!(path.is_file(), "missing example {}", path.display());
        let (flat, hier, paths) = decks(&path);
        assert_eq!(rc_devices(&flat), rc_devices(&hier), "{name}: the decks do not carry the same R/C/L device values");
        let c = compare(name, &flat, &hier, ".op", &paths);
        eprintln!("example {name} .op: {} signals, {} points, 0 deltas", c.signals, c.points);
        signals += c.signals;
    }
    assert!(signals >= 50, "only {signals} example signals were compared");
}

/// One real multi-sheet example at `.tran`, with the circuit's own Simulate settings: the time grid and every
/// sample of every signal must be bit-identical, so the agreement also holds over a run, not only at one point.
#[test]
fn a_multi_sheet_example_has_the_same_transient_flat_and_hierarchical() {
    bs_ngspice::require_ngspice!();
    let name = "alu-slice-1bit";
    let path = repo().join("examples/combinational-logic").join(format!("{name}.bsc"));
    assert!(path.is_file(), "missing example {}", path.display());
    let (flat, hier, paths) = decks(&path);
    let doc = circuit::parse_file(&read(&path)).unwrap_or_else(|d| panic!("{name} does not parse: {d:#?}"));
    let sim = doc.sim.simulate.as_ref().unwrap_or_else(|| panic!("{name}: no Simulate settings in the example"));
    let (stop, step) = (sim.stop.unwrap_or(0.0), sim.max_step.unwrap_or(0.0));
    assert!(stop > 0.0 && step > 0.0, "{name}: the example has no usable transient settings");
    let card = format!(".tran {step:e} {stop:e}");
    let c = compare(name, &flat, &hier, &card, &paths);
    assert!(c.points > 1000, "{name}: only {} transient values compared", c.points);
    eprintln!("example {name} {card}: {} signals, {} points, 0 deltas", c.signals, c.points);
}

/// The two refusal fixtures: the hierarchical export says no with a diagnostic (never a wrong deck), while the flat
/// export it points at still works. This is the "unsupported construct" surface the CLI prints.
#[test]
fn an_unsupported_construct_is_refused_and_the_flat_export_still_works() {
    for (name, want) in [
        ("vendor-in-sheet.bsc", "vendor model part U1 (BUF)"),
        ("port-name-collides.bsc", "has the pin SDA"),
    ] {
        let path = fixture(name);
        let src = read(&path);
        let err = to_spice_hier(&src, &fixtures()).unwrap_err();
        let d = err.first().unwrap_or_else(|| panic!("{name}: a refusal with no diagnostic"));
        assert_eq!(d.code, codes::E_MODEL, "{name}: {d:#?}");
        assert_eq!(d.severity, bs_engine::Severity::Error, "{name}: {d:#?}");
        assert!(d.message.contains(want), "{name}: the diagnostic names the construct:\n{d:#?}");
        assert!(!d.fix.is_empty(), "{name}: the diagnostic says how to export it instead");
        // the flat export is the fallback and is unchanged: it loads and writes its deck
        let flat = bs_engine::load_path(&path).unwrap_or_else(|e| panic!("{name} does not load flat: {e:#?}"));
        let deck = to_spice(&flat);
        assert!(!deck.is_empty(), "{name}: the flat deck is empty");
        assert!(!deck.contains(".subckt "), "{name}: the flat export writes no .subckt");
        // a fixture without a vendor model runs in ngspice (the vendor fixture's flat deck is the accurate deck the
        // CLI builds around the model text; the CLI test proves that one)
        if name == "port-name-collides.bsc" {
            bs_ngspice::require_ngspice!();
            let w = bs_ngspice::run_ngspice(&deck, Some(".op")).unwrap_or_else(|e| panic!("{name}: the flat deck does not run: {e}"));
            assert!(w.warnings.is_empty(), "{name}: the flat deck run wrote warnings: {:?}", w.warnings);
        }
    }
}
