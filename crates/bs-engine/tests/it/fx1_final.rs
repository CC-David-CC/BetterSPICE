//! 0.8.0 hunt, final fixes (FX1): engine regressions found by the hunters and fixed by the lead's fix agent.
use crate::common;
use bs_engine::*;

const PARTS: &str = r#""parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}},{"id":"G1","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[],"probes":[]"#;

/// HO8: the app opens a file whose format version is the number 1 in any spelling (`raw.bsc !== 1` in
/// ui/src/editor/docops.ts, and 1.0 === 1 in JavaScript): Python's json writes `1.0`. The engine refused it with
/// "invalid type: floating point 1.0, expected u32". Any other version is refused with the value and the one there is.
#[test]
fn a_format_version_written_as_a_float_one_opens_as_in_the_app() {
    for ok in ["1", "1.0", "1e0", "10e-1"] {
        let c = load(&format!(r#"{{"bsc":{ok},"name":"t",{PARTS}}}"#));
        assert!(c.is_ok(), "bsc {ok}: {:?}", c.err());
    }
    // a file with no version keeps loading as version 1 (bs-cli's validate reports the missing key, as before)
    assert!(load(&format!(r#"{{"name":"t",{PARTS}}}"#)).is_ok());
    for (bad, shown) in [("1.5", "1.5"), ("2", "2"), ("0", "0"), ("-1", "-1"), ("\"1\"", "\"1\""), ("true", "true"), ("null", "null")] {
        let d = load(&format!(r#"{{"bsc":{bad},"name":"t",{PARTS}}}"#)).err().unwrap_or_else(|| panic!("bsc {bad} loaded"));
        assert_eq!(d.len(), 1, "{d:?}");
        assert_eq!(d[0].code, "E_PARSE");
        assert_eq!(d[0].message, format!("Unsupported .bsc version: \"bsc\" is {shown}, expected 1."), "bsc {bad}");
        assert!(d[0].fix.contains("\"bsc\": 1"), "{:?}", d[0].fix);
    }
    // a syntax error is still reported with its position
    let d = load(r#"{"bsc":1,"name":"t","parts":[}"#).err().unwrap();
    assert!(d[0].message.contains("line 1, column"), "{:?}", d[0].message);
}

/// HK3: a bare uc384x below its UVLO threshold draws the start-up current `iq_off`, by default the 0.5 mA typical of TI
/// SLUS223 6.5 (IVCC start-up current 0.5 mA typ, 1 mA max). It was 0.3 mA.
#[test]
fn a_bare_uc384x_draws_the_datasheet_start_up_current_below_uvlo() {
    // VCC 6 V, under the 8.4 V UVLO: VREF and the output are off; every other pin through 10 kohm to GND. The supply
    // current of the default part less that of the same part with iq_off 0 is the default start-up current (the rest
    // is the output stage's off resistance into its load).
    let supply = |p: &str| {
        let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![("U1", "uc384x", &["comp", "fb", "cs", "rtct", "0", "out", "vcc", "vref"], p), ("VS", "vdc", &["vcc", "0"], r#"{"v":6}"#)];
        let loads = [("R1", "comp"), ("R2", "fb"), ("R3", "cs"), ("R4", "rtct"), ("R5", "out"), ("R6", "vref")];
        let pins: Vec<[&str; 2]> = loads.iter().map(|(_, n)| [*n, "0"]).collect();
        for (k, (id, _)) in loads.iter().enumerate() {
            parts.push((id, "res", &pins[k], r#"{"r":10000}"#));
        }
        let op = analysis::op(&common::net(&parts)).unwrap();
        let k = op.part_ids.iter().position(|p| p == "VS").unwrap();
        // the current into the source's + pin is minus the current it delivers
        -op.pin_i[k][0]
    };
    let iq = supply("") - supply(r#"{"iq_off":0}"#);
    assert!((iq - 5e-4).abs() < 1e-6, "the default start-up current is {iq} A, the datasheet's 0.5 mA");
}
