//! Bug hunt HX3 round 2: an EasyEDA Pro local project (.eprj, and the V3 .eprj2) lost every power port (ground, +5V,
//! VCC: symbol docType 18) and net port (docType 19): the reader loaded only part symbols (docType 2), so each port was
//! reported "uses symbol ..., which is not in the project. Skipped." although it is in the project, the ground was gone
//! (a real project then failed SPICE export: "The circuit has no ground") and nets joined by net ports fell apart.
//! The fixture is the synthetic divider of end_to_end.rs written as .eprj (fixtures/easyeda/make_divider_eprj.py).
//! Run: cargo test -p bs-import --test eprj_ports_hx3
use bs_import::{import, MemFiles, Options};
use std::path::PathBuf;

fn op_net(doc: &serde_json::Value, net: &str) -> f64 {
    let c = bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("engine load failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let r = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("op failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let i = r.net_names.iter().position(|n| n == net || n.ends_with(&format!("/{net}")) || n.ends_with(&format!(":{net}")) || *n == format!("~{net}")).unwrap_or_else(|| panic!("net {net} not in {:?}", r.net_names));
    r.node_v[i]
}

#[test]
fn eprj_keeps_power_ports_and_solves_like_the_epro() {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/easyeda/divider.eprj");
    let bytes = std::fs::read(&p).unwrap();
    for name in ["divider.eprj", "divider.eprj2"] {
        let r = import(name, &bytes, &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{name}: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        let notes: Vec<String> = r.diags.iter().map(|d| d.message.clone()).collect();
        assert!(!notes.iter().any(|m| m.contains("which is not in the project")), "{name}: {notes:?}");
        assert_eq!(r.report["matchedCount"], 3, "{name}: {}", r.report["summary"]);
        // a ground part where the schematic has its GND ports
        assert!(r.doc["parts"].as_array().unwrap().iter().any(|q| q["type"] == "gnd"), "{name}: no ground in the drawing");
        // 12 V over R1 into R2 || R3: 4 V, the same as the .epro and .epro2 of end_to_end.rs
        let v = op_net(&r.doc, "MID");
        assert!((v - 4.0).abs() < 1e-3, "{name}: MID = {v}");
    }
}
