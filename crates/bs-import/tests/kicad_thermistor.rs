//! NTC thermistors import as the engine's `ntc` part with R25 and B read from the value (10 Dec 2026: the MF52B
//! 103F3950-100 thermistors R37 and R39 of the HPM6280Foc reference design came in unmatched).

use bs_import::{import, MemFiles, Options};

const LIBS: &str = r##"(lib_symbols
  (symbol "power:GND" (power) (property "Reference" "#PWR" (at 0 0 0)) (property "Value" "GND" (at 0 0 0))
    (symbol "GND_0_1" (pin power_in line (at 0 0 0) (length 0) hide (name "GND") (number "1"))))
  (symbol "HPM6280Foc:MF52B 103F3950-100" (property "Reference" "R" (at 0 0 0)) (property "Value" "MF52B 103F3950-100" (at 0 0 0))
    (property "Description" "NTC热敏电阻" (at 0 0 0))
    (symbol "MF52B 103F3950-100_0_1" (pin unspecified line (at -5.08 0 0) (length 2.54) (name "1") (number "1"))
                                     (pin unspecified line (at 5.08 0 180) (length 2.54) (name "2") (number "2"))))
  (symbol "Device:Thermistor_NTC" (property "Reference" "TH" (at 0 0 0)) (property "Value" "Thermistor_NTC" (at 0 0 0))
    (property "ki_keywords" "thermistor NTC resistor sensor RTD" (at 0 0 0))
    (symbol "Thermistor_NTC_1_1" (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
                                 (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2")))))"##;

fn sym(lib: &str, r: &str, value: &str, x: f64, uuid: &str) -> String {
    format!(r#"(symbol (lib_id "{lib}") (at {x} 50 0) (unit 1) (uuid "{uuid}") (property "Reference" "{r}" (at {x} 50 0)) (property "Value" "{value}" (at {x} 50 0)))"#)
}

#[test]
fn ntc_thermistors_import_with_r25_and_b() {
    let body = format!(
        "{} {} {} {}",
        r##"(symbol (lib_id "power:GND") (at 94.92 50 0) (unit 1) (uuid "g1") (property "Reference" "#PWR01" (at 94.92 50 0)) (property "Value" "GND" (at 94.92 50 0)))"##,
        sym("HPM6280Foc:MF52B 103F3950-100", "R37", "MF52B 103F3950-100", 100.0, "a1"),
        sym("Device:Thermistor_NTC", "TH1", "100k B3950", 140.0, "a2"),
        sym("Device:Thermistor_NTC", "TH2", "10k", 180.0, "a3"),
    );
    let text = format!(r#"(kicad_sch (version 20231120) (generator "eeschema") (uuid "00000000-0000-0000-0000-000000000001") (paper "A4") {LIBS} {body} (sheet_instances (path "/" (page "1"))))"#);
    let r = import("t.kicad_sch", text.as_bytes(), &MemFiles::default(), &Options { add_supplies: false, flat: true, schematic: None }).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    assert_eq!(r.report["unmatchedCount"], 0, "{}", r.report["unmatched"]);
    let part = |id: &str| r.doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).cloned().unwrap_or_else(|| panic!("{id} missing"));
    for (id, r25, beta) in [("R37", Some(10e3), Some(3950.0)), ("TH1", Some(100e3), Some(3950.0)), ("TH2", Some(10e3), None)] {
        let p = part(id);
        assert_eq!(p["type"], "ntc", "{id}: {p}");
        assert_eq!(p["p"]["r25"].as_f64(), r25, "{id}: {p}");
        assert_eq!(p["p"]["beta"].as_f64(), beta, "{id}: {p}");
    }
    // the circuit opens in the engine (R37 pin 1 on ground)
    bs_engine::load(&r.doc.to_string()).unwrap_or_else(|d| panic!("engine load failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
}
