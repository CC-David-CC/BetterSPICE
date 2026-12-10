//! KiCad connection rules found by comparing imports of the KiCad 10 demo projects with `kicad-cli sch export
//! netlist` (10 Dec 2026): a bus group whose name carries text markup (jetson-agx-thor-baseboard, `PCIe_{C5x4}{PCIe}`)
//! and a local label that shares its name with a power symbol on the same sheet (One-Air-Max, `BAT-`).

use std::collections::BTreeMap;

use bs_import::{kicad, netlist, MemFiles};

const LIBS: &str = r##"(lib_symbols
  (symbol "power:BAT-" (power) (property "Reference" "#PWR" (at 0 0 0)) (property "Value" "BAT-" (at 0 0 0))
    (symbol "BAT-_0_1" (pin power_in line (at 0 0 0) (length 0) hide (name "BAT-") (number "1"))))
  (symbol "Device:R" (property "Reference" "R" (at 0 0 0)) (property "Value" "R" (at 0 0 0))
    (symbol "R_1_1" (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
                    (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2")))))"##;

/// A resistor at (x, y): pin 1 lands at (x, y - 3.81).
fn res(r: &str, x: f64, y: f64, uuid: &str) -> String {
    format!(r#"(symbol (lib_id "Device:R") (at {x} {y} 0) (unit 1) (uuid "{uuid}") (property "Reference" "{r}" (at {x} {y} 0)) (property "Value" "1k" (at {x} {y} 0)))"#)
}

/// The BAT- power symbol with its pin at (x, y).
fn power(x: f64, y: f64, uuid: &str) -> String {
    format!(r##"(symbol (lib_id "power:BAT-") (at {x} {y} 0) (unit 1) (uuid "{uuid}") (property "Reference" "#PWR01" (at {x} {y} 0)) (property "Value" "BAT-" (at {x} {y} 0)))"##)
}

fn label(name: &str, x: f64, y: f64) -> String {
    format!(r#"(label "{name}" (at {x} {y} 0) (effects (font (size 1.27 1.27))))"#)
}

fn sch(body: &str) -> String {
    format!(r#"(kicad_sch (version 20231120) (generator "eeschema") (uuid "00000000-0000-0000-0000-000000000001") (paper "A4") {LIBS} {body} (sheet_instances (path "/" (page "1"))))"#)
}

/// Net index of pin `p` of symbol `r`.
fn net_of(ir: &bs_import::ir::Ir, nl: &netlist::Netlist, r: &str, p: &str) -> usize {
    for (si, s) in ir.syms.iter().enumerate() {
        if s.reference == r {
            if let Some(pi) = s.pins.iter().position(|x| x.number == p) {
                return nl.pin_net[si][pi];
            }
        }
    }
    panic!("{r}.{p} not found");
}

#[test]
fn local_label_joins_a_power_net_of_the_same_name_on_its_sheet() {
    // R1.1 carries the local label BAT-, R2.1 the BAT- power symbol, both on the root sheet: KiCad makes one net
    let body = format!("{} {} {} {}", res("R1", 100.0, 50.0, "a1"), label("BAT-", 100.0, 46.19), res("R2", 120.0, 50.0, "a2"), power(120.0, 46.19, "p1"));
    let text = sch(&body);
    let ir = kicad::read("t.kicad_sch", &text, &MemFiles::default()).unwrap();
    let nl = netlist::build(&ir);
    assert_eq!(net_of(&ir, &nl, "R1", "1"), net_of(&ir, &nl, "R2", "1"));
    assert_ne!(net_of(&ir, &nl, "R1", "1"), net_of(&ir, &nl, "R1", "2"));
}

#[test]
fn local_label_on_another_sheet_stays_apart_from_the_power_net() {
    // the power symbol is on the root sheet, the label on a child sheet: KiCad keeps two nets
    let sheet = r#"(sheet (at 150 50) (size 20 10) (uuid "40000000-0000-0000-0000-000000000001")
        (property "Sheetname" "Child" (at 150 49 0)) (property "Sheetfile" "child.kicad_sch" (at 150 61 0))
        (instances (project "t" (path "/00000000-0000-0000-0000-000000000001" (page "2")))))"#;
    let root = sch(&format!("{} {} {sheet}", res("R2", 120.0, 50.0, "a2"), power(120.0, 46.19, "p1")));
    let child = format!(
        r#"(kicad_sch (version 20231120) (generator "eeschema") (uuid "40000000-0000-0000-0000-000000000009") (paper "A4") {LIBS} {} {})"#,
        r#"(symbol (lib_id "Device:R") (at 100 50 0) (unit 1) (uuid "c1") (property "Reference" "R1" (at 100 50 0)) (property "Value" "1k" (at 100 50 0)) (instances (project "t" (path "/00000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001" (reference "R1") (unit 1)))))"#,
        label("BAT-", 100.0, 46.19)
    );
    let mut files = MemFiles::default();
    files.insert("child.kicad_sch", child.into_bytes());
    let ir = kicad::read("t.kicad_sch", &root, &files).unwrap();
    let nl = netlist::build(&ir);
    assert_ne!(net_of(&ir, &nl, "R1", "1"), net_of(&ir, &nl, "R2", "1"));
}

#[test]
fn bus_group_name_with_text_markup_expands_its_last_brace_group() {
    let mut aliases = BTreeMap::new();
    aliases.insert("PCIe".to_string(), vec!["TX0+".to_string(), "~{RST}".to_string()]);
    assert_eq!(
        netlist::expand_bus_with("PCIe_{C5x4}{PCIe}", &aliases),
        Some(vec!["PCIe_{C5x4}.TX0+".to_string(), "PCIe_{C5x4}.~{RST}".to_string()])
    );
    assert_eq!(netlist::expand_bus("USB{DP DM}"), Some(vec!["USB.DP".to_string(), "USB.DM".to_string()]));
    // markup alone is a plain net name
    assert_eq!(netlist::expand_bus("~{RST}"), None);
    assert_eq!(netlist::expand_bus("V_{OUT}"), None);
    assert_eq!(netlist::expand_bus("PCIe_{C5x4}.TX0+"), None);
}
