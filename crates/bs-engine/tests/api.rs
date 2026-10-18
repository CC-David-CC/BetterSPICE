use bs_engine::*;

fn read(name: &str) -> String {
    std::fs::read_to_string(format!("{}/tests/circuits/{}", env!("CARGO_MANIFEST_DIR"), name)).unwrap()
}

#[test]
fn load_divider_and_nets() {
    let c = load(&read("divider.bsc")).expect("loads");
    assert_eq!(c.nets.len(), 3);
    assert_eq!(c.net_at([4, 3]).map(|n| c.net_name(n).to_string()), Some("OUT".into()));
    assert_eq!(c.net_at([0, 6]), Some(0));
    let r2 = c.part("R2").unwrap();
    assert_eq!(r2.nets[1], 0);
    // serde round trip of the public types
    let s = serde_json::to_string(&c).unwrap();
    let _c2: Circuit = serde_json::from_str(&s).unwrap();
    let f = Frame::default();
    let _ = serde_json::to_string(&f).unwrap();
}

#[test]
fn parse_error_is_a_diag() {
    let e = load("{ not json").unwrap_err();
    assert_eq!(e[0].code, codes::E_PARSE);
}
