//! P17 hierarchical SPICE export: deck shapes and refusals on the `tests/circuits/p17/` fixtures.
//!
//! Characterisation tests of the seeded `bs_engine::export_hier` module: each test pins one rule (a sheet
//! definition placed twice, two levels of nested sheets, three levels of nested sheets, a global inside a sheet, power
//! flags inside a sheet, two same-name sheets, a vendor part in a sheet, a pin that shadows a global) and the flat
//! export's byte identity. They read the fixture decks only; a failure is a finding against `src/export_hier.rs`,
//! never a test to loosen.
use std::path::{Path, PathBuf};

use bs_engine::diag::codes;
use bs_engine::export_hier::to_spice_hier;

/// The fixture folder. `sheet-twice.bsc` reads `amp.bsc` from here, so the exporter gets this folder as `base`.
fn dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/circuits/p17")
}

fn p17(name: &str) -> PathBuf {
    dir().join(name)
}

/// The hierarchical deck of a fixture; a diag fails the test with every diagnostic.
fn deck(name: &str, src: &str) -> String {
    to_spice_hier(src, &dir()).unwrap_or_else(|d| panic!("{name} was refused:\n{d:#?}"))
}

/// Every `X` line of the deck, in deck order.
fn x_lines(deck: &str) -> Vec<&str> {
    deck.lines().filter(|l| l.starts_with('X')).collect()
}

/// The text of one `.subckt` definition: its `.subckt` line and body, without the closing `.ends`.
fn subckt<'a>(deck: &'a str, head: &str) -> &'a str {
    let start = deck.find(head).unwrap_or_else(|| panic!("no `{head}`:\n{deck}"));
    let end = deck[start..].find("\n.ends").unwrap_or_else(|| panic!("`{head}` is not closed:\n{deck}"));
    &deck[start..start + end]
}

/// SPICE does not nest `.subckt` blocks: every definition opens at depth 0 and every `.ends` closes one.
fn assert_balanced(deck: &str) {
    let mut depth = 0i32;
    for l in deck.lines() {
        let t = l.trim_start();
        if t.starts_with(".subckt ") {
            assert_eq!(depth, 0, "a .subckt inside a .subckt:\n{deck}");
            depth += 1;
        } else if t == ".ends" {
            depth -= 1;
            assert_eq!(depth, 0, "a .ends without its .subckt:\n{deck}");
        }
    }
    assert_eq!(depth, 0, "a .subckt without its .ends:\n{deck}");
}

/// The module writes a deck body only: no analysis card and no `.end` (the flat CLI deck has neither).
fn assert_no_analysis(deck: &str) {
    for l in deck.lines() {
        let t = l.trim_start().to_ascii_lowercase();
        for card in [".end", ".op", ".tran", ".ac", ".dc", ".global"] {
            assert!(!(t == card || t.starts_with(&format!("{card} "))), "unexpected `{card}` card `{l}`:\n{deck}");
        }
    }
}

/// `sheet-twice.bsc` places `amp.bsc` twice and on different parent nets. One definition (one canonical
/// content) must become **one** `.subckt` and **two** `X` lines, in the sheet-pin order `IN OUT`.
#[test]
fn a_sheet_placed_twice_is_one_subckt_and_two_x_lines() {
    let s = deck("sheet-twice.bsc", include_str!("../circuits/p17/sheet-twice.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 1, "{s}");
    assert_eq!(s.matches(".ends").count(), 1, "{s}");
    assert_eq!(s.matches(".subckt Amp IN OUT").count(), 1, "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 VIN MID Amp", "XS2 MID OUT Amp"], "{s}");
    // one body for the two placements, with the sheet's own ids and the interface nodes (no flat S1_ prefixes)
    let body = subckt(&s, ".subckt Amp IN OUT");
    assert!(body.contains("R1 IN OUT 2e3"), "{s}");
    assert!(body.contains("R2 OUT 0 1e3"), "{s}");
    assert_eq!(s.matches("R1 IN OUT 2e3").count(), 1, "one definition, one body: {s}");
    assert!(!s.contains("RS1_R1"), "{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `nested.bsc` has a sheet inside a sheet: two definitions stand side by side (SPICE does not nest
/// `.subckt` blocks), the inner `X` line sits in the outer definition's body and the top level has one `X`.
#[test]
fn nested_sheets_become_side_by_side_definitions_with_the_inner_x_inside_its_parent() {
    let s = deck("nested.bsc", include_str!("../circuits/p17/nested.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 2, "{s}");
    assert_eq!(s.matches(".ends").count(), 2, "{s}");
    assert!(s.contains(".subckt Stage IN OUT"), "{s}");
    assert!(s.contains(".subckt Cell IN OUT"), "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 IN OUT Stage", "XS2 MID OUT Cell"], "{s}");
    let stage = subckt(&s, ".subckt Stage IN OUT");
    assert!(stage.contains("R1 IN MID 1e3"), "{s}");
    assert!(stage.contains("XS2 MID OUT Cell"), "the inner X line is in the Stage body:\n{s}");
    assert!(!stage.contains("XS1"), "the top-level X line is not in a definition:\n{s}");
    // definitions come after the top level: the only X line before the first .subckt is XS1
    let first_def = s.find(".subckt ").unwrap();
    assert!(s.find("XS1 IN OUT Stage").unwrap() < first_def, "{s}");
    assert_eq!(s.matches("XS1 IN OUT Stage").count(), 1, "{s}");
    assert_eq!(s.matches("XS2 MID OUT Cell").count(), 1, "{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `three-level.bsc` has a sheet inside a sheet inside a sheet: three definitions stand side by side, the inner
/// `X` lines sit in their own parent's body, the top level has one `X`, and the values are the flat deck's cards
/// (1k, 2k, 4k, 1k and a 1 nF capacitor). The names of the three definitions are distinct (`StageA`, `StageB`,
/// `Leaf`), so the deck also proves the sheet names/instances of every level.
#[test]
fn three_sheet_levels_become_three_definitions_with_the_x_lines_at_their_level() {
    let s = deck("three-level.bsc", include_str!("../circuits/p17/three-level.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 3, "{s}");
    assert_eq!(s.matches(".ends").count(), 3, "{s}");
    assert!(s.contains(".subckt StageA IN OUT"), "{s}");
    assert!(s.contains(".subckt StageB IN OUT"), "{s}");
    assert!(s.contains(".subckt Leaf IN OUT"), "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 IN OUT StageA", "XS2 MIDA OUT StageB", "XS3 MIDB OUT Leaf"], "{s}");
    let stage_a = subckt(&s, ".subckt StageA IN OUT");
    assert!(stage_a.contains("R1 IN MIDA 1e3"), "{s}");
    assert!(stage_a.contains("XS2 MIDA OUT StageB"), "the second level's X line is in the StageA body:\n{s}");
    assert!(!stage_a.contains("XS1") && !stage_a.contains("XS3"), "only its own level:\n{s}");
    let stage_b = subckt(&s, ".subckt StageB IN OUT");
    assert!(stage_b.contains("R2 IN MIDB 2e3"), "{s}");
    assert!(stage_b.contains("XS3 MIDB OUT Leaf"), "the third level's X line is in the StageB body:\n{s}");
    assert!(!stage_b.contains("XS1") && !stage_b.contains("XS2"), "only its own level:\n{s}");
    let leaf = subckt(&s, ".subckt Leaf IN OUT");
    assert!(leaf.contains("R3 IN OUT 4e3"), "{s}");
    assert!(leaf.contains("R4 OUT 0 1e3"), "{s}");
    assert!(leaf.contains("C1 OUT 0 1e-9"), "{s}");
    let top = &s[..s.find(".subckt ").unwrap()];
    assert!(top.contains("XS1 IN OUT StageA"), "{s}");
    assert!(!top.contains("XS2") && !top.contains("XS3"), "a nested placement is not a top-level X line:\n{s}");
    // the flat deck carries the same devices and values; only the names and the deck shape differ
    let f = flat_deck("three-level.bsc");
    assert!(f.contains("RS1_R1 IN S1_MIDA 1e3"), "{f}");
    assert!(f.contains("RS1_S2_R2 S1_MIDA S1_S2_MIDB 2e3"), "{f}");
    assert!(f.contains("RS1_S2_S3_R3 S1_S2_MIDB OUT 4e3"), "{f}");
    assert!(f.contains("RS1_S2_S3_R4 OUT 0 1e3"), "{f}");
    assert!(f.contains("CS1_S2_S3_C1 OUT 0 1e-9"), "{f}");
    // the hierarchical deck's ids are subcircuit-local: no flat `RS1_` / `CS1_` prefix reaches it
    assert!(!s.contains("RS1_") && !s.contains("CS1_") && !s.contains("S1_MIDA"), "{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `file-nested.bsc`: the same three levels, but every level is a sheet **file** (`files/stage-a.bsc`, then
/// `b/stage-b.bsc` relative to it, then `leaf.bsc` beside that one), so the exporter's recursive file resolution is
/// proven at depth three and across a subfolder. Same definitions, `X` lines and values as the embedded fixture.
#[test]
fn three_sheet_levels_from_sheet_files_in_subfolders_export_the_same_shape() {
    let s = deck("file-nested.bsc", include_str!("../circuits/p17/file-nested.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 3, "{s}");
    assert_eq!(s.matches(".ends").count(), 3, "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 IN OUT StageA", "XS2 MIDA OUT StageB", "XS3 MIDB OUT Leaf"], "{s}");
    let stage_a = subckt(&s, ".subckt StageA IN OUT");
    assert!(stage_a.contains("R1 IN MIDA 1e3") && stage_a.contains("XS2 MIDA OUT StageB"), "{s}");
    let stage_b = subckt(&s, ".subckt StageB IN OUT");
    assert!(stage_b.contains("R2 IN MIDB 2e3") && stage_b.contains("XS3 MIDB OUT Leaf"), "{s}");
    let leaf = subckt(&s, ".subckt Leaf IN OUT");
    assert!(leaf.contains("R3 IN OUT 4e3") && leaf.contains("R4 OUT 0 1e3") && leaf.contains("C1 OUT 0 1e-9"), "{s}");
    assert!(!s.contains("RS1_") && !s.contains("S1_MIDA"), "no flat prefix in the hierarchical deck:\n{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `global-in-sheet.bsc`: the global `SDA` inside the sheet is one net with the parent's `SDA`. The module's
/// chosen shape (D5) is an **extra port** `G_<name>` and no `.global` declaration.
#[test]
fn a_global_inside_a_sheet_is_an_extra_port_and_one_net() {
    let s = deck("global-in-sheet.bsc", include_str!("../circuits/p17/global-in-sheet.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 1, "{s}");
    assert_eq!(s.matches(".subckt Gain OUT G_SDA").count(), 1, "extra port shape:\n{s}");
    assert!(!s.contains(".global"), "D5 chose extra ports:\n{s}");
    assert_eq!(x_lines(&s), vec!["XS1 S1_OUT SDA Gain"], "{s}");
    let body = subckt(&s, ".subckt Gain");
    assert!(body.contains("R1 G_SDA OUT 2e3"), "the global's formal is G_SDA:\n{s}");
    assert!(body.contains("R2 OUT 0 1e3"), "{s}");
    // SDA is one net: the source card and the X line use the same top-level name
    assert!(s.contains("V1 SDA 0 DC 5e0"), "{s}");
    assert_no_analysis(&s);
}

/// `power-in-sheet.bsc`: the child's `VCC` flag is one net with the root `VCC`, so it is an extra port
/// `G_VCC`; the child's `GND` flag is node 0 in every SPICE subcircuit and is not an extra port.
#[test]
fn power_flags_inside_a_sheet_keep_vcc_one_net_and_gnd_ground() {
    let s = deck("power-in-sheet.bsc", include_str!("../circuits/p17/power-in-sheet.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 1, "{s}");
    assert_eq!(s.matches(".subckt Supply OUT G_VCC").count(), 1, "extra port shape:\n{s}");
    assert!(!s.contains("G_GND"), "GND is ground, not an extra port:\n{s}");
    assert!(!s.contains(".global"), "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 S1_OUT VCC Supply"], "{s}");
    let body = subckt(&s, ".subckt Supply");
    assert!(body.contains("R1 G_VCC OUT 2e3"), "{s}");
    assert!(body.contains("R2 OUT 0 1e3"), "the child GND flag is node 0:\n{s}");
    // VCC and S1/OUT are one net each across the boundary
    assert!(s.contains("V1 VCC 0 DC 5e0"), "{s}");
    assert_no_analysis(&s);
}

/// `same-name-twice.bsc`: two embedded sheets both named `Stage` with different content. Identity is the
/// canonical content (D2), not the display name, so they must be two definitions with distinct names
/// (`Stage`, `Stage_2`, case-insensitively unique) and each X line must reference its own.
#[test]
fn two_sheets_with_the_same_name_get_distinct_definitions() {
    let s = deck("same-name-twice.bsc", include_str!("../circuits/p17/same-name-twice.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 2, "{s}");
    assert_eq!(s.matches(".ends").count(), 2, "{s}");
    let stage = subckt(&s, ".subckt Stage IN OUT");
    assert!(stage.contains("R1 IN OUT 2e3"), "{s}");
    assert!(stage.contains("R2 OUT 0 1e3"), "{s}");
    let stage2 = subckt(&s, ".subckt Stage_2 IN OUT");
    assert!(stage2.contains("R3 IN OUT 4e3"), "{s}");
    assert!(stage2.contains("C1 OUT 0 1e-7"), "{s}");
    assert_eq!(x_lines(&s), vec!["XS1 IN MID Stage", "XS2 MID OUT Stage_2"], "{s}");
    let names: Vec<&str> = x_lines(&s).iter().map(|l| l.rsplit(' ').next().unwrap()).collect();
    assert_ne!(names[0].to_ascii_lowercase(), names[1].to_ascii_lowercase(), "{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `vendor-in-sheet.bsc` (D10): a `subckt` (vendor model) part inside a sheet is refused with `E_MODEL`,
/// naming the part and its sheet, and pointing at the flat export. The flat accurate deck stays the fallback.
///
/// The module names the part by its sheet-local id (`U1`: the flattened id is `S1/U1`) plus the sheet label
/// `S1 (Vendor)`; that is the exact diag this test pins.
#[test]
fn a_vendor_part_inside_a_sheet_is_refused() {
    let err = to_spice_hier(include_str!("../circuits/p17/vendor-in-sheet.bsc"), &dir()).unwrap_err();
    let d = err.iter().find(|d| d.parts.iter().any(|p| p == "U1")).unwrap_or_else(|| panic!("{err:#?}"));
    assert_eq!(d.code, codes::E_MODEL, "{d:#?}");
    assert_eq!(d.severity, bs_engine::Severity::Error, "{d:#?}");
    assert!(d.message.contains("Sheet S1 (Vendor)"), "the sheet is named:\n{d:#?}");
    assert!(d.message.contains("vendor model part U1 (BUF)"), "the part and its model are named:\n{d:#?}");
    assert!(d.message.contains("Hierarchical export does not write vendor models"), "{d:#?}");
    assert!(d.fix.contains("without --hier"), "the fix points at the flat deck:\n{d:#?}");
}

/// `port-name-collides.bsc` (the D4 shadowing hazard): the sheet has a pin `SDA` while the child document
/// also has a global label (and a port) named `SDA`. In the flat circuit those are one net - which is why a
/// `.subckt` formal with that name would silently unify with the global - so the export must refuse, naming
/// the sheet and the pin, instead of renaming or emitting a `.global`.
#[test]
fn a_pin_that_shadows_a_global_is_refused() {
    let src = include_str!("../circuits/p17/port-name-collides.bsc");
    // the fixture is a valid flat circuit: the pin, the child's port and the child's global are one net SDA
    let flat = bs_engine::load_path(&p17("port-name-collides.bsc")).unwrap_or_else(|d| panic!("the fixture loads flat:\n{d:#?}"));
    let n = flat.net_at([20, 2]).expect("a net at the sheet's SDA pin");
    assert_eq!(flat.net_name(n), "SDA");
    let mut pins: Vec<String> = flat.nets[n].pins.iter().map(|r| format!("{}.{}", flat.parts[r.part].id, r.pin + 1)).collect();
    pins.sort();
    assert!(pins.contains(&"V1.1".to_string()), "the source is on SDA: {pins:?}");
    assert!(pins.contains(&"S1/R1.1".to_string()), "the child's global is on the same SDA: {pins:?}");
    // the flat deck is the fallback the refusal points at: one SDA net, no .subckt
    let want_flat = concat!(
        "* p17: a sheet pin named like a global label inside the sheet (D4 shadowing refusal case)\n",
        "* exported by bs-engine for ngspice\n",
        "V1 SDA 0 DC 5e0\n",
        "RLOAD S1_OUT 0 1e3\n",
        "RS1_R1 SDA S1_OUT 2e3\n",
        "RS1_R2 S1_OUT 0 1e3\n",
    );
    assert_eq!(bs_engine::export::to_spice(&flat), want_flat);
    // the hierarchical export refuses; it must not rename the pin or emit a .global
    let err = to_spice_hier(src, &dir()).unwrap_err();
    assert_eq!(err.len(), 1, "one refusal:\n{err:#?}");
    let d = &err[0];
    assert_eq!(d.code, codes::E_MODEL, "{d:#?}");
    assert_eq!(d.severity, bs_engine::Severity::Error, "{d:#?}");
    assert!(d.message.contains("Sheet S1 (Shadow) has the pin SDA"), "the sheet and pin are named:\n{d:#?}");
    assert!(d.message.contains("global label or power flag inside the sheet"), "{d:#?}");
    assert!(d.fix.contains("Rename the pin or the global label SDA"), "{d:#?}");
}

/// `flat-plain.bsc` has no sheets: the flat export must stay byte-identical (P17 adds an opt-in hierarchical
/// function, not a change of `to_spice`). The expected text is the deck W37 recorded for this fixture, 167
/// bytes: SHA256 `432FC77A2C40757310C1123DF57536FCF693B3D5FDD430E3334100AD36931CA0`.
#[test]
fn a_plain_circuit_keeps_the_flat_deck_byte_for_byte() {
    let c = bs_engine::load(include_str!("../circuits/p17/flat-plain.bsc")).unwrap_or_else(|d| panic!("the fixture loads:\n{d:#?}"));
    let want = concat!(
        "* p17: plain non-hierarchical circuit (flat export stays byte-identical)\n",
        "* exported by bs-engine for ngspice\n",
        "V1 VIN 0 DC 5e0\n",
        "R1 VIN OUT 1e3\n",
        "R2 OUT 0 2e3\n",
        "C1 OUT 0 1e-7\n",
    );
    assert_eq!(bs_engine::export::to_spice(&c), want);
    assert_eq!(want.len(), 167, "W37 measured 167 bytes for this deck");
    assert!(!bs_engine::export::to_spice(&c).contains(".subckt"));
}

/// The flat deck of a fixture: the deck the hierarchical one must agree with (the tie set is decided on the
/// flat circuit, as in `export::to_spice`).
fn flat_deck(name: &str) -> String {
    let src = std::fs::read_to_string(p17(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
    let c = bs_engine::load(&src).unwrap_or_else(|d| panic!("{name} does not load flat:\n{d:#?}"));
    bs_engine::export::to_spice(&c)
}

/// `sheet-dangling-local.bsc`: the `not` gate's input `A` is a net local to sheet `S1` that nothing but that
/// logic input touches, so the flat deck ties it low with a 1 GOhm resistor. The hierarchical deck must carry the
/// same tie **inside** `.subckt Inverter`: node 0 is global, so one body tie is right for every placement, and
/// because `A` crosses no port each placement expands to its own net - exactly one tie per flat net.
#[test]
fn a_dangling_input_local_to_a_sheet_is_tied_inside_its_subckt() {
    let f = flat_deck("sheet-dangling-local.bsc");
    assert_eq!(f.matches("R_LOGIC_OPEN_").count(), 1, "the flat deck ties the dangling local input once:\n{f}");
    assert!(f.contains("R_LOGIC_OPEN_S1_A S1_A 0 1e9"), "the flat tie's node is the flattened local net:\n{f}");
    let s = deck("sheet-dangling-local.bsc", include_str!("../circuits/p17/sheet-dangling-local.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 1, "{s}");
    assert_eq!(s.matches("R_LOGIC_OPEN_").count(), 1, "the same one tie, written once:\n{s}");
    let body = subckt(&s, ".subckt Inverter OUT");
    assert!(body.contains("R_LOGIC_OPEN_A A 0 1e9\n"), "the tie is inside the body, on the body's node A:\n{s}");
    let top = &s[..s.find(".subckt ").unwrap()];
    assert!(!top.contains("R_LOGIC_OPEN_"), "a net local to a sheet is not tied at the top level:\n{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}

/// `sheet-dangling-port.bsc`: the same dangling logic input, but its net reaches the sheet port `FLOAT` and the
/// top-level net on the `X` line, so the net is complete at the top. The deck must tie it **once, at the top
/// level**, on the `X` line's node (`FLOAT`) - never inside the definition, where two placements of one
/// definition could put two 1 GOhm ties in parallel on a net the flat deck ties once.
#[test]
fn a_dangling_input_on_a_sheet_port_is_tied_once_at_the_top() {
    let f = flat_deck("sheet-dangling-port.bsc");
    assert_eq!(f.matches("R_LOGIC_OPEN_").count(), 1, "the flat deck ties the port net once:\n{f}");
    assert!(f.contains("R_LOGIC_OPEN_FLOAT FLOAT 0 1e9"), "the flat tie's node is the flattened port net:\n{f}");
    let s = deck("sheet-dangling-port.bsc", include_str!("../circuits/p17/sheet-dangling-port.bsc"));
    assert_eq!(s.matches(".subckt ").count(), 1, "{s}");
    assert_eq!(s.matches("R_LOGIC_OPEN_").count(), 1, "the same one tie, written once:\n{s}");
    assert_eq!(x_lines(&s), vec!["XS1 OUT FLOAT Gate"], "{s}");
    let first_def = s.find(".subckt ").unwrap();
    assert!(
        s[..first_def].contains("R_LOGIC_OPEN_FLOAT FLOAT 0 1e9"),
        "the tie is at the top level, on the X line's FLOAT node:\n{s}"
    );
    let body = subckt(&s, ".subckt Gate OUT FLOAT");
    assert!(!body.contains("R_LOGIC_OPEN_"), "a net that reaches a port is not tied inside the definition:\n{s}");
    assert_balanced(&s);
    assert_no_analysis(&s);
}
