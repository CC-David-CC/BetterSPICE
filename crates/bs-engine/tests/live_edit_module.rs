//! A topology edit that moves parts into a module starts its transient from node voltages carried over by grid point; the
//! parts that moved have new ids and places, so for a transistor stage that guess can give a singular matrix at the first
//! step although the circuit is fine (and loads fine). The live engine retries that first step from the document's own start.
use bs_engine::*;

#[test]
fn a_stage_grouped_into_a_module_keeps_running_after_the_edit() {
    let dir = format!("{}/tests/circuits", env!("CARGO_MANIFEST_DIR"));
    // the example before, and the same circuit after two of its stages were made into a module (the document the editor
    // hands the engine: flattened, the module's parts named "S1/...")
    let before = load_path(&std::path::PathBuf::from(format!("{}/../../examples/transistor-amplifiers/bjt-bias-fixed-vs-divider.bsc", env!("CARGO_MANIFEST_DIR")))).unwrap();
    let after = load_path(&std::path::PathBuf::from(format!("{dir}/live_edit_module.bsc"))).unwrap();
    for t0 in [0.0, 0.002] {
        let mut l = Live::new(&before).unwrap();
        if t0 > 0.0 {
            assert!(l.advance(t0, 500.0).diags.is_empty());
        }
        l.edit(&after).unwrap();
        let r = l.advance(0.004, 500.0);
        assert!(r.diags.is_empty(), "t0 {t0}: {:?}", r.diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>());
        assert!(r.t >= t0 + 0.004 - 1e-9, "time kept and reached: {}", r.t);
        // the module's transistor sits at its operating point (collector near 9 V, as in the example's fixed row)
        let k = l.frame().net_names.iter().position(|n| n == "S1/DIVIDER_300").expect("net");
        assert!((l.frame().node_v[k] - 9.0).abs() < 0.5, "{}", l.frame().node_v[k]);
    }
}
