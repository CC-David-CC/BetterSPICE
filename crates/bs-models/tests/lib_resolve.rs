//! p.lib from the model library is relative to its catalog source root (here the local LTspice library), not to
//! the circuit file: Simulate must find it from any folder. Skipped when LTspice is not installed.

use std::path::PathBuf;

#[test]
fn library_relative_lib_resolves_from_any_folder() {
    let Some(la) = std::env::var_os("LOCALAPPDATA") else { bs_ngspice::skip_test!("LOCALAPPDATA is not set") };
    if !PathBuf::from(la).join("LTspice/lib/sub/LT1117.lib").is_file() {
        bs_ngspice::skip_test!("LTspice library not installed (LT1117.lib under %LOCALAPPDATA%/LTspice/lib/sub)");
    }
    let json = r#"{"bsc":1,"name":"t","parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":9}},
      {"id":"U1","type":"reg","variant":"ldo","pins":[[0,0],[4,4],[8,0]],"p":{"model":"LT1117-5","lib":"sub/LT1117.lib","libSource":"ltspice"}},
      {"id":"R1","type":"res","pins":[[8,0],[8,4]],"p":{"r":100}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],
      "wires":[[0,4,8,4]]}"#;
    let c = bs_engine::parse(json).unwrap();
    let elsewhere = std::env::temp_dir();
    match bs_models::accurate::prepare_accurate(&c, &elsewhere) {
        Ok((deck, _)) => assert!(deck.to_ascii_lowercase().contains("lt1117-5"), "{deck}"),
        Err(d) => assert!(!d.iter().any(|x| x.message.contains("was not found") || x.message.contains("does not exist")), "{d:?}"),
    }
    // without libSource it is still found (every catalog root and the LTspice folders are searched)
    let json2 = json.replace(r#","libSource":"ltspice""#, "");
    let c2 = bs_engine::parse(&json2).unwrap();
    if let Err(d) = bs_models::accurate::prepare_accurate(&c2, &elsewhere) {
        assert!(!d.iter().any(|x| x.message.contains("was not found")), "{d:?}");
    }
}
