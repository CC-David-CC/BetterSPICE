//! HX4-12: a part value stored as text is read as ngspice reads it. ngspice reads RKM values ("4k7" = 4.7 k, "2R2" = 2.2,
//! "1.5k7" = 1.57 k) on R, C and L lines only; every other parameter takes its first number and one scale letter ("4k7"
//! is 4 k). bs-engine read "4k7" as 4 k for a resistor too, so a value written by an agent, the CLI or a hand-edited file
//! simulated 4000 ohm where ngspice and the Inspector take 4700. The table (ui/tests/value-text-table.json, shared with
//! the UI's test) holds ngspice-47's reading of every text.
use bs_engine::params::{parse_value, part_value};

fn close(a: f64, b: f64) -> bool {
    a == b || (a - b).abs() <= 1e-9 * a.abs().max(b.abs())
}

#[test]
fn value_text_reads_as_ngspice_reads_it() {
    let path = format!("{}/../../ui/tests/value-text-table.json", env!("CARGO_MANIFEST_DIR"));
    let t: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let rows = t["rows"].as_array().unwrap();
    assert!(rows.len() >= 30);
    let mut bad = vec![];
    for r in rows {
        let text = r["text"].as_str().unwrap();
        let refused: Vec<&str> = r["refused"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
        for (col, kind, key) in [("res", "res", "r"), ("cap", "cap", "c"), ("ind", "ind", "l"), ("other", "vdc", "v")] {
            let want = if refused.contains(&col) { None } else { r[col].as_f64() };
            let got = part_value(kind, key, text).filter(|v| v.is_finite());
            let ok = match (want, got) {
                (Some(w), Some(g)) => close(w, g),
                (None, None) => true,
                _ => false,
            };
            if !ok {
                bad.push(format!("{text:?} as {col}: ngspice {want:?}, ours {got:?}"));
            }
        }
        // a key other than the value of a resistor, capacitor or inductor reads by the general rules, on every part
        assert_eq!(part_value("res", "tc1", text).map(|v| v.to_bits()), parse_value(text).map(|v| v.to_bits()), "{text}");
    }
    assert!(bad.is_empty(), "{} differences:\n{}", bad.len(), bad.join("\n"));
}

#[test]
fn a_resistor_written_4k7_simulates_4700_ohm() {
    let doc = r#"{"bsc": 1, "name": "rkm", "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 4.7}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {"r": "4k7"}},
        {"id": "C1", "type": "cap", "pins": [[4, 0], [4, 4]], "p": {"c": "4n7"}},
        {"id": "G", "type": "gnd", "pins": [[0, 4]]}],
        "wires": [[0, 4, 4, 4]], "labels": [], "probes": []}"#;
    let c = bs_engine::load(doc).unwrap();
    assert_eq!(c.parts[1].num("r", 0.0), 4700.0);
    assert!(close(c.parts[2].num("c", 0.0), 4.7e-9));
    // 4.7 V across R1 alone: 1 mA
    let doc2 = r#"{"bsc": 1, "name": "rkm", "parts": [
        {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 4.7}},
        {"id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": {"r": "4k7"}},
        {"id": "G", "type": "gnd", "pins": [[0, 4]]}],
        "wires": [[0, 4, 4, 4], [4, 0, 4, 4]], "labels": [], "probes": []}"#;
    let c2 = bs_engine::load(doc2).unwrap();
    let r = bs_engine::analysis::op(&c2).unwrap();
    let k = r.part_ids.iter().position(|p| p == "R1").unwrap();
    assert!(close(r.pin_i[k][0].abs(), 1e-3), "{:?}", r.pin_i[k]);
}
