//! The SPICE netlist layout of the medium netlist-golden decks (12-17 KB, 89-260 parts) stays byte for byte what it
//! was, and its import stays in the seconds class on a release build. The biggest deck (`combinational-logic.cir`,
//! 52 KB, 528 parts) keeps its best routing attempt and stops retrying after the first attempt that does not improve.
//!
//! The hashes are FNV-1a over the whole emitted `.bsc` document, recorded from the tree before the router's state
//! storage changed. They are the drawing contract for these decks the same way `small_netlists_lay_out_as_before` is
//! for the synthetic chains in `big_netlist_hx3.rs`: a change that reorders equal-cost paths or moves a wire changes
//! them. All three tests are `#[ignore]`d for their run time and run together in the weekly tier (entry
//! `ignored-layout-medium-goldens` in `tools/test/tiers.d/ib3.json`, a release build because the budget is wall
//! clock). Run them by hand the same way:
//!
//!   cargo test --release -p bs-import --test layout_time -- --ignored --nocapture
//!
//! `tools/netlist-golden/*.cir` are legal decks the importer is expected to read (`tools/README.md`); the folder is
//! part of the repository, not user data.

use std::path::PathBuf;
use std::time::Instant;

use bs_import::{import, ImportResult, MemFiles, Options};

fn fnv(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

fn golden(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tools/netlist-golden").join(name)
}

fn import_once(name: &str) -> (f64, ImportResult) {
    let path = golden(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    let t = Instant::now();
    let r = import(name, text.as_bytes(), &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{name}: {d:?}"));
    (t.elapsed().as_secs_f64(), r)
}

/// Whole-document FNV-1a of each deck as it was drawn before the router's state storage changed.
const HASHES: [(&str, u64); 8] = [
    ("timing.cir", 0x987804a67f8dde1e),
    ("mixed-signal.cir", 0x30a6c5a7b6175943),
    ("control-systems.cir", 0x0a9432abc7e23a3b),
    ("rf.cir", 0x20bb1f616cfb56a4),
    ("basics.cir", 0x9870f4303ed3a068),
    ("logic-families.cir", 0xa86e81d5db9e1356),
    ("led-drivers.cir", 0x1ae9d3bf451c38d1),
    ("pll-and-clocking.cir", 0x2e07f083b398e9fc),
];

#[test]
#[ignore = "imports eight medium decks (seconds each in release, slow in debug)"]
fn medium_netlists_lay_out_as_before() {
    for (name, want) in HASHES {
        let (_, r) = import_once(name);
        let doc = r.doc.to_string();
        assert_eq!(fnv(&doc), want, "{name}: the layout changed");
        // the drawing is only useful if the import still joins the nets it says it does
        let errors: Vec<&str> = r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.as_str()).collect();
        assert!(errors.is_empty(), "{name}: import errors: {errors:?}");
        assert_eq!(r.report["nets"]["merged"].as_u64(), Some(0), "{name}: the import merged nets");
        assert_eq!(r.report["unmatchedCount"].as_u64(), Some(0), "{name}: parts were left unmatched");
    }
}

#[test]
#[ignore = "wall-clock budget, release build only"]
fn medium_netlists_import_in_seconds() {
    // The best of three release runs on the fixed router is about 0.51 / 1.49 / 1.67 s for timing / basics / rf, so
    // the budgets keep a margin on a loaded shared machine. The router before the dense state arrays is over every
    // one of them: its release test best for timing was about 1.22 s on a quiet machine (1.92 s under load), and a
    // release import harness measured about 6.0 / 5.3 s for basics / rf.
    let budgets = [("timing.cir", 1.0), ("basics.cir", 3.0), ("rf.cir", 3.0)];
    for (name, budget) in budgets {
        let mut best = f64::MAX;
        let mut last = None;
        for _ in 0..3 {
            let (dt, r) = import_once(name);
            best = best.min(dt);
            last = Some(r);
        }
        let r = last.unwrap();
        assert_eq!(r.report["nets"]["merged"].as_u64(), Some(0), "{name}: the import merged nets");
        let errors: Vec<&str> = r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.as_str()).collect();
        println!("{name}: best {best:.3} s of 3, budget {budget:.1} s, {} import errors", errors.len());
        assert!(errors.is_empty(), "{name}: import errors: {errors:?}");
        assert!(best < budget, "{name}: {best:.3} s is over the {budget:.1} s budget");
    }
}

/// The biggest netlist deck leaves 58 nets unrouted on its first routing attempt and more on every retry, so the
/// drawing kept is attempt 0 and one retry is enough to know that. The loop must stop after that retry, keep the best
/// attempt and never keep more failed nets than attempt 0. The six-attempt loop takes over 300 s on this deck in
/// release, the bound below.
#[test]
#[ignore = "imports the biggest netlist deck (about 1.5 min in release)"]
fn combinational_logic_keeps_the_best_attempt() {
    let name = "combinational-logic.cir";
    let path = golden(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    let c = bs_import::read_circuit(name, text.as_bytes(), &MemFiles::default())
        .unwrap_or_else(|| panic!("{name}: not read as a netlist"))
        .unwrap_or_else(|d| panic!("{name}: {d:?}"));
    let t = Instant::now();
    let (_, diags, attempts) = bs_import::layout::draw_with_attempts(&c);
    let dt = t.elapsed().as_secs_f64();
    println!("{name}: attempt {} of {} emitted, failed nets per attempt {:?}, drawing {dt:.1} s", attempts.emitted, attempts.failed.len(), attempts.failed);
    assert!(dt < 300.0, "{name}: the drawing took {dt:.1} s, so the retry loop did not stop");
    assert!(!attempts.failed.is_empty(), "{name}: no routing attempt recorded");
    assert!(attempts.failed[0] > 0, "{name}: attempt 0 left no net unrouted, so this deck no longer exercises the retry loop");
    assert_eq!(attempts.failed.len(), 2, "{name}: the loop must stop at the first retry that does not improve, {} attempt(s): {:?}", attempts.failed.len(), attempts.failed);
    let best = *attempts.failed.iter().min().unwrap();
    assert_eq!(attempts.emitted, 0, "{name}: the drawing kept is attempt {}, but attempt 0 has the fewest failed nets: {:?}", attempts.emitted, attempts.failed);
    assert_eq!(attempts.failed[attempts.emitted], best, "{name}: the drawing kept is not the best attempt: {:?}", attempts.failed);
    assert!(attempts.failed[attempts.emitted] <= attempts.failed[0], "{name}: the drawing kept has more failed nets than attempt 0");
    let want = format!("{} connection(s) found no free path", attempts.failed[attempts.emitted]);
    assert!(diags.iter().any(|d| d.message.starts_with(&want)), "{name}: the drawing kept does not report {} failed nets; diagnostics: {:?}", attempts.failed[attempts.emitted], diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>());
}
