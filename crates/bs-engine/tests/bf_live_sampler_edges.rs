//! Odd calls on the live sampler (BF hunt): none may panic, hang, or leave rows that are out of step.
use bs_engine::Live;

fn rc(extra_part: bool) -> String {
    let more = if extra_part { r#",{"id":"R2","type":"res","pins":[[8,0],[8,4]],"p":{"r":1000}},{"id":"G3","type":"gnd","pins":[[8,4]]}"# } else { "" };
    let lab = if extra_part { r#"{"name":"X","at":[4,0]},{"name":"X","at":[8,0]}"# } else { "" };
    format!(
        r#"{{"bsc":1,"name":"t","sim":{{"dt":1e-6,"speed":1e-3,"vRange":10}},
      "parts":[{{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{{"amp":5,"freq":1000}}}},
               {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1000}}}},
               {{"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{{"c":1e-7}}}},
               {{"id":"G","type":"gnd","pins":[[0,4]]}},{{"id":"G2","type":"gnd","pins":[[4,4]]}}{more}],
      "wires":[],"labels":[{lab}],"probes":[]}}"#
    )
}

fn live(extra: bool) -> Live {
    Live::new(&bs_engine::load(&rc(extra)).unwrap()).unwrap()
}

fn drain(l: &mut Live) -> Vec<f64> {
    let mut out = vec![0.0; l.sampled_len()];
    l.take_samples(&mut out);
    out
}

#[test]
fn odd_bins_and_indices_do_not_panic() {
    for bin in [0.0, -1.0, f64::NAN, f64::INFINITY, 1e-300, 1e300] {
        let mut l = live(false);
        l.set_sampler(&[i32::MIN, -1, 0, 1, i32::MAX], &[0, 1, 4_000_000_000, u32::MAX], bin);
        l.advance(2e-4, 1e6);
        let rows = drain(&mut l);
        assert_eq!(rows.len() % 10, 0, "bin {bin}: rows are whole ({} floats)", rows.len());
    }
}

#[test]
fn set_dt_while_sampling_and_empty_lists() {
    let mut l = live(false);
    l.set_sampler(&[1], &[], 1e-12);
    l.advance(1e-4, 1e6);
    l.set_dt(0.0);
    l.set_dt(f64::NAN);
    l.set_dt(-1.0);
    l.set_dt(1e-300);
    l.advance(1e-9, 1e6);
    l.set_dt(1e-6);
    l.advance(1e-4, 1e6);
    let rows = drain(&mut l);
    assert_eq!(rows.len() % 2, 0);
    assert!(rows.chunks(2).zip(rows.chunks(2).skip(1)).all(|(a, b)| b[0] >= a[0]), "times do not go back");
    l.set_sampler(&[], &[], 1.0);
    assert_eq!(l.sampled_len(), 0);
    l.advance(1e-4, 1e6);
    assert_eq!(l.sampled_len(), 0);
    let mut out = [0.0; 4];
    assert_eq!(l.take_samples(&mut out), 0);
    l.set_sampler_bin(1.0);
}

#[test]
fn edit_that_removes_a_part_keeps_the_sampler_safe() {
    let mut l = live(true);
    let r2 = l.circuit().parts.iter().position(|p| p.id == "R2").unwrap() as u32;
    let last_net = l.frame().node_v.len() as i32 - 1;
    l.set_sampler(&[last_net], &[r2], 1e-12);
    l.advance(1e-4, 1e6);
    let _ = drain(&mut l);
    // R2 is gone and the nets are fewer: the old indices point past the end
    l.edit(&bs_engine::load(&rc(false)).unwrap()).unwrap();
    l.advance(1e-4, 1e6);
    let rows = drain(&mut l);
    assert_eq!(rows.len() % 3, 0);
    // a column whose part or net no longer exists reads NaN, not another part's value
    for r in rows.chunks(3) {
        assert!(r[2].is_nan(), "a removed part's column must be NaN, got {}", r[2]);
    }
}

/// A winding list or a curve table edited while the live view runs: the new device must start from a state that
/// fits it, never from the old device's numbers, and nothing may panic.
#[test]
fn live_edit_of_windings_and_curve_tables_while_running() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../verification/circuits");
    let text = std::fs::read_to_string(root.join("xfmr_wdg_taps.bsc")).unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(&text).unwrap();
    let mut l = Live::new(&bs_engine::load(&text).unwrap()).unwrap();
    l.advance(5e-4, 1e6);
    let idx = doc["parts"].as_array().unwrap().iter().position(|p| p["type"] == "xfmr_wdg").unwrap();
    // one more section on the secondary (a pin is needed too: the part keeps 5 pins here, so the edit must be refused or
    // rebuilt, not panic)
    let variants: Vec<serde_json::Value> = vec![
        serde_json::json!([{"name":"Pri","pins":["P1","P2"],"turns":[100.0],"r":0.5},{"name":"Sec","pins":["SA","SC","SB"],"turns":[10.0,10.0],"r":0.2}]),
        serde_json::json!([{"name":"Pri","pins":["P1","P2"],"turns":[100.0]},{"name":"Sec","pins":["SA","SC","SB"],"turns":[20.0,40.0],"rev":[true,false]}]),
        serde_json::json!([{"name":"Pri","pins":["P1","P2"],"turns":[100.0]},{"name":"Sec","pins":["SA","SC","SB"],"turns":[20.0,40.0],"flip":true}]),
        serde_json::json!([{"name":"Pri","pins":["P1","P2"],"turns":[50.0,50.0]},{"name":"Sec","pins":["SA","SC"],"turns":[20.0]}]),
    ];
    for v in variants {
        doc["parts"][idx]["p"]["windings"] = v;
        let c = bs_engine::load(&doc.to_string());
        match c {
            Ok(c) => {
                let _ = l.edit(&c);
                l.advance(2e-4, 1e6);
                for x in &l.frame().node_v {
                    assert!(x.is_finite(), "non-finite node voltage after the edit");
                }
            }
            Err(_) => {}
        }
    }
    // param changes of every kind the inspector sends
    for (k, v) in [("lp", 1e-3), ("k", 0.9), ("rc", 5e3), ("cw", 1e-10), ("bsat", 0.3), ("ae", 1e-4), ("sat", 1.0), ("lsat", 0.05), ("knee", 8.0), ("temp", 80.0)] {
        let _ = l.set_param("T1", k, v);
        l.advance(1e-4, 1e6);
        assert!(l.frame().node_v.iter().all(|x| x.is_finite()), "{k}");
    }
    // cmc: replace the table while running
    let cm = std::fs::read_to_string(root.join("cmc_curve_sat.bsc")).unwrap();
    let mut cd: serde_json::Value = serde_json::from_str(&cm).unwrap();
    let mut lc = Live::new(&bs_engine::load(&cm).unwrap()).unwrap();
    lc.advance(2e-5, 1e6);
    let ci = cd["parts"].as_array().unwrap().iter().position(|p| p["type"] == "cmc").unwrap();
    let full = cd["parts"][ci]["p"]["zcm"].clone();
    for z in [full.as_array().unwrap()[..6].to_vec(), full.as_array().unwrap()[3..20].to_vec(), full.as_array().unwrap().clone()] {
        cd["parts"][ci]["p"]["zcm"] = serde_json::Value::Array(z);
        if let Ok(c) = bs_engine::load(&cd.to_string()) {
            let _ = lc.edit(&c);
            lc.advance(2e-5, 1e6);
            assert!(lc.frame().node_v.iter().all(|x| x.is_finite()));
        }
    }
}
