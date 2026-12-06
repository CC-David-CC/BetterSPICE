//! Text parameters (catalog ids, model names) are not numbers: an id like "3e2024c1..." must not be read as 3e2024.

#[test]
fn catalog_id_that_looks_like_an_exponent_is_not_a_parameter_error() {
    let json = r#"{"bsc":1,"name":"t","parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":1}},
      {"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000,"modelId":"3e2024c1d5f0a9b8","model":"X3E2024"}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[]}"#;
    let c = bs_engine::parse(json).unwrap();
    let diags = bs_engine::validate(&c);
    assert!(!diags.iter().any(|d| d.code == "E_PARAM"), "{diags:?}");
}
