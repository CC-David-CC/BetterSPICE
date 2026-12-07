//! P13: the LTspice symbol of a library model, read from an `.asy` folder (a hand-written LT5400 fixture), with the pins where
//! the `.asy` has them and the part's pin order untouched.
use bs_import::modelsym::{model_symbol_in, find_model_asy};
use std::path::PathBuf;

fn fixture_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("ltspice-sym")
}
fn nine() -> Vec<String> {
    (1..=9).map(|k| k.to_string()).collect()
}

#[test]
fn lt5400_gets_its_ltspice_symbol_with_the_pins_where_the_asy_has_them() {
    // LT5400-1 is drawn by LT5400.asy (the variant number is dropped)
    let s = model_symbol_in("LT5400-1", None, &[fixture_dir()], &nine()).expect("symbol for LT5400-1");
    assert_eq!(s.sym_pins, nine());
    let pins = s.symbol["pins"].as_array().unwrap();
    assert_eq!(pins.len(), 9);
    let at = |n: &str| -> (i64, i64) {
        let p = pins.iter().find(|p| p["number"] == n).unwrap();
        (p["at"][0].as_i64().unwrap(), p["at"][1].as_i64().unwrap())
    };
    // LTspice units / 16: pin 1 at (-48, -48) -> (-3, -3); pin 5 at (48, 48) -> (3, 3); the pad at (0, 80) -> (0, 5)
    assert_eq!(at("1"), (-3, -3));
    assert_eq!(at("4"), (-3, 3));
    assert_eq!(at("5"), (3, 3));
    assert_eq!(at("8"), (3, -3));
    assert_eq!(at("9"), (0, 5));
    assert_eq!(pins.iter().find(|p| p["number"] == "9").unwrap()["side"], "b");
    assert!(s.symbol.get("pinNumbers").is_none(), "package numbers are shown");
    assert!(s.symbol["graphics"].as_array().unwrap().len() >= 20, "the resistors are drawn");
    assert_eq!(s.symbol["id"], "ltspice-lt5400");
}

#[test]
fn a_symbol_whose_pin_count_is_not_the_models_is_not_used() {
    let eight: Vec<String> = (1..=8).map(|k| k.to_string()).collect();
    assert!(model_symbol_in("LT5400-1", None, &[fixture_dir()], &eight).is_none());
    assert!(model_symbol_in("LT5400-1", None, &[], &nine()).is_none(), "no folder, no symbol");
    assert!(model_symbol_in("OTHERPART", None, &[fixture_dir()], &nine()).is_none(), "the name decides which file");
}

#[test]
fn the_asy_next_to_the_model_file_is_found() {
    let model = fixture_dir().join("LT5400.lib");
    let hits = find_model_asy("LT5400-2", Some(&model), &[]);
    assert_eq!(hits.len(), 1);
}

/// Writes the LT5400 symbol the app would get to the file named by `P13_DUMP` (for the screenshots of the UI); does nothing otherwise.
#[test]
fn dump_for_the_screenshots() {
    let Some(path) = std::env::var_os("P13_DUMP") else { return };
    let s = model_symbol_in("LT5400-1", None, &[fixture_dir()], &nine()).unwrap();
    std::fs::write(path, serde_json::to_string(&serde_json::json!({ "symbol": s.symbol, "symPins": s.sym_pins })).unwrap()).unwrap();
}
