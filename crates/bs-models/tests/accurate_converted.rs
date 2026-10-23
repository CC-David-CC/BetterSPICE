//! Simulate (accurate mode) must run models whose raw vendor text ngspice rejects but whose conversion runs
//! (model-status `converted`: 36 k catalog entries). Before the fallback every one of them failed in Simulate.

#[test]
fn converted_models_run_in_simulate() {
    if bs_ngspice::find_library().is_none() {
        eprintln!("ngspice not installed; skipped");
        return;
    }
    let dir = std::env::temp_dir().join(format!("bs-acc-conv-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // Murata / TDK style LTspice inductor: `Rser=` on L inside a subcircuit, which ngspice rejects as written
    std::fs::write(dir.join("ind.lib"), "* vendor\n.subckt INDR a b\nL1 a n1 1u Rser=0 Rpar=0\nR1 n1 b 10 tc=0.001,0\n.ends INDR\n").unwrap();
    let json = r#"{"bsc":1,"name":"conv","parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},
      {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":990}},
      {"id":"U1","type":"subckt","pins":[[4,0],[0,4]],"p":{"model":"INDR","lib":"ind.lib","pinout":"a:l b:r"}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"A","at":[4,0]}]}"#;
    let r = bs_models::accurate::simulate_accurate(json, "op", &serde_json::json!({}), &dir).unwrap_or_else(|e| panic!("{e:?}"));
    let w: bs_ngspice::NgWaves = serde_json::from_value(r["waves"].clone()).unwrap();
    let v = w.get("V(A)").unwrap_or_else(|| panic!("no V(A): {r}")).values[0];
    // 1 V across 990 Ω + 10 Ω
    assert!((v - 0.01).abs() < 1e-4, "{v}");
    assert!(r["diags"].to_string().contains("conversion"), "the raw text should have failed and the conversion run: {}", r["diags"]);
    let _ = std::fs::remove_dir_all(&dir);
}
