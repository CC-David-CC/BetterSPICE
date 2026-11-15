//! Validate and message checks fixed in the beta Phase 3 (F1): D06 lone net labels, D33 the E_SINGULAR advice for a
//! connected net, D35 absurd model values, D32 numbers in messages.
use bs_engine::{analysis, diag::eng, load, validate};

fn doc(parts: &str, labels: &str) -> String {
    format!(r#"{{"bsc":1,"name":"t","parts":[{parts}],"wires":[],"labels":[{labels}],"probes":[]}}"#)
}

const VR: &str = r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"G0","type":"gnd","pins":[[0,4]]},{"id":"R1","type":"res","pins":[[10,0],[10,4]],"p":{"r":1000}},{"id":"G1","type":"gnd","pins":[[10,4]]}"#;

/// D06: a misspelt label (VCX for VCC) leaves both pins open; validate said nothing, check_drawing did.
#[test]
fn a_lone_or_misspelt_label_leaves_its_pin_open() {
    let c = load(&doc(VR, r#"{"name":"VCC","at":[0,0]},{"name":"VCX","at":[10,0]}"#)).unwrap();
    let d = validate(&c);
    for (id, name) in [("R1", "VCX")] {
        assert!(d.iter().any(|x| x.code == "E_UNCONNECTED_PIN" && x.parts.contains(&id.to_string()) && x.message.contains(name)), "{id}: {d:?}");
    }
    // labels that name signals to probe (a family Q1, Q2 on outputs nothing reads) are not slips
    let c = load(&doc(VR, r#"{"name":"Q1","at":[0,0]},{"name":"Q2","at":[10,0]}"#)).unwrap();
    assert!(!validate(&c).iter().any(|x| x.code == "E_UNCONNECTED_PIN"), "{:?}", validate(&c));
    // a resistor whose pins reach nothing but two labels nothing else carries (fl3)
    let c = load(&doc(r#"{"id":"V1","type":"vdc","pins":[[10,0],[0,0]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[10,0],[0,0]],"p":{"r":1}},{"id":"R2","type":"res","pins":[[20,0],[30,0]],"p":{"r":1}},{"id":"G0","type":"gnd","pins":[[0,0]]}"#, r#"{"name":"X","at":[20,0]},{"name":"Y","at":[30,0]}"#)).unwrap();
    assert_eq!(validate(&c).iter().filter(|x| x.code == "E_UNCONNECTED_PIN" && x.parts.contains(&"R2".to_string())).count(), 2, "{:?}", validate(&c));
    // the same label on both pins joins them: nothing to say
    let c = load(&doc(VR, r#"{"name":"VCC","at":[0,0]},{"name":"VCC","at":[10,0]}"#)).unwrap();
    assert!(!validate(&c).iter().any(|x| x.code == "E_UNCONNECTED_PIN"), "{:?}", validate(&c));
}

/// D35: IS = 1e18 A passed validate (the operating point then failed with E_NEWTON). Real diodes: 1e-15 to 1e-4 A.
#[test]
fn absurd_diode_values_are_errors_at_validate() {
    let base = r#"{"id":"V1","type":"vdc","pins":[[10,0],[0,0]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[10,0],[20,0]],"p":{"r":1000}},{"id":"G0","type":"gnd","pins":[[0,0]]},"#;
    for (p, bad) in [(r#"{"is":1e18}"#, true), (r#"{"is":1e3}"#, true), (r#"{"n":1e6}"#, true), (r#"{"is":1e-14,"n":1.8}"#, false), (r#"{"is":2e-4,"n":40}"#, false)] {
        let c = load(&doc(&format!(r#"{base}{{"id":"D1","type":"diode","pins":[[20,0],[0,0]],"p":{p}}}"#), "")).unwrap();
        let errs: Vec<_> = validate(&c).into_iter().filter(|d| d.is_error()).collect();
        assert_eq!(!errs.is_empty(), bad, "{p}: {errs:?}");
        if bad {
            assert!(errs[0].parts.contains(&"D1".to_string()) && errs[0].message.len() < 300, "{:?}", errs[0]);
        }
    }
}

/// D33: net b is wired to R1, C1, R2 and through L1 to ground; the matrix spans 30 decades. The advice was "Connect net
/// b to ground".
#[test]
fn a_singular_matrix_on_a_connected_net_does_not_advise_a_ground() {
    let c = load(r#"{"bsc":1,"name":"t","parts":[{"id":"V1","type":"vdc","pins":[[10,0],[0,0]],"p":{"v":1e15}},{"id":"R1","type":"res","pins":[[10,0],[20,0]],"p":{"r":1e15}},{"id":"C1","type":"cap","pins":[[20,0],[0,0]],"p":{"c":1e-15}},{"id":"R2","type":"res","pins":[[20,0],[30,0]],"p":{"r":1e-15}},{"id":"L1","type":"ind","pins":[[30,0],[0,0]],"p":{"l":1e15}},{"id":"G0","type":"gnd","pins":[[0,0]]}],"wires":[],"labels":[{"name":"a","at":[10,0]},{"name":"b","at":[20,0]},{"name":"c","at":[30,0]}],"probes":[]}"#).unwrap();
    let d = analysis::tran(&c, 1e-3, bs_engine::autostep::default_max_step(&c, 1e-3)).expect_err("singular");
    let at_net: Vec<_> = d.iter().filter(|x| x.code == "E_SINGULAR" && x.message.contains("at net")).collect();
    assert!(!at_net.is_empty(), "{d:?}");
    {
        for x in at_net {
            assert!(!x.fix.contains("to ground"), "{x:?}");
            assert!(x.message.contains("DC path to ground"), "{x:?}");
        }
    }
    // a truly floating net is refused before any matrix (E_FLOATING_NET), so the rewording never meets one
}

/// D32: numbers past tera are written with an exponent (1e300 s was 289 digits).
#[test]
fn huge_and_tiny_numbers_stay_short() {
    assert_eq!(eng(1e300, "s"), "1.000e300 s");
    assert_eq!(eng(2.5e12, "Hz"), "2.5 THz");
    assert!(eng(1e-300, "Hz").len() < 15);
}
