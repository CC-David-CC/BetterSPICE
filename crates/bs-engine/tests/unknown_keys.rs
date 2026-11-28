//! A mistyped part parameter key used to be ignored without a word (ENG-09: `temp` on an `ntc`, whose key is `t_amb`).
use bs_engine::*;

fn circ(part: &str) -> Circuit {
    let json = format!(
        r#"{{"bsc":1,"name":"t","parts":[{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":5}}}},{{"id":"GND1","type":"gnd","pins":[[0,4]]}},{part}],"wires":[[0,0,10,0],[0,4,10,4]],"labels":[]}}"#
    );
    load(&json).unwrap_or_else(|d| panic!("{d:#?}"))
}

fn key_notes(c: &Circuit) -> Vec<Diag> {
    validate(c).into_iter().filter(|d| d.code == "W_PARAM_KEY").collect()
}

#[test]
fn temp_on_an_ntc_names_the_part_the_key_and_t_amb() {
    let c = circ(r#"{"id":"RT1","type":"ntc","pins":[[10,0],[10,4]],"p":{"r25":10000,"beta":3950,"temp":85}}"#);
    let d = key_notes(&c);
    assert_eq!(d.len(), 1, "{d:?}");
    assert!(d[0].message.contains("RT1") && d[0].message.contains("\"temp\"") && d[0].message.contains("\"t_amb\""), "{}", d[0].message);
    assert_eq!(d[0].parts, vec!["RT1".to_string()]);
}

#[test]
fn the_right_key_and_the_editor_notes_stay_silent() {
    let c = circ(r#"{"id":"RT1","type":"ntc","pins":[[10,0],[10,4]],"p":{"r25":10000,"beta":3950,"t_amb":85}}"#);
    assert!(key_notes(&c).is_empty());
    let c = circ(r#"{"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000,"tol":5,"ref":"R1","value":"1k","color":"red"}}"#);
    assert!(key_notes(&c).is_empty(), "{:?}", key_notes(&c));
}

/// FZ5 (F2, 28 Nov): a 1 MB parameter key (set_param with a huge key) made every validation compare it in full with each
/// valid key, about 1.7 s per load in a release build, and the MCP `tolerance` validates once per run (200 runs: 65 s, no
/// answer within the fuzzer's 30 s). A key far longer than every valid key cannot be a typing slip of one.
#[test]
fn a_huge_unknown_key_is_checked_at_once() {
    let big = "A".repeat(1_000_000);
    let c = circ(&format!(r#"{{"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{{"r":1000,"{big}":"R1"}}}}"#));
    let t = std::time::Instant::now();
    for _ in 0..5 {
        assert!(key_notes(&c).is_empty());
    }
    let ms = t.elapsed().as_millis();
    assert!(ms < 2000, "5 validations of a part with a 1 MB key took {ms} ms");
}

#[test]
fn a_slip_of_one_or_two_characters_is_still_named() {
    let c = circ(r#"{"id":"RT1","type":"ntc","pins":[[10,0],[10,4]],"p":{"r25":10000,"betaa":3950}}"#);
    let d = key_notes(&c);
    assert_eq!(d.len(), 1, "{d:?}");
    assert!(d[0].message.contains("\"beta\""), "{}", d[0].message);
}
