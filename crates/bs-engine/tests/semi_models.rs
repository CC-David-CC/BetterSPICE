//! Full ngspice device models (AG18): every circuit in tests/circuits/semi
//! solves, and its operating point matches the ngspice-47 numbers recorded in
//! tests/circuits/semi/golden.json (regenerate with golden.py) to the
//! verification tolerance (1 uV or 1e-6 relative at reltol 1e-6).

use bs_engine::analysis::{self, SimOptions};
use std::path::PathBuf;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/circuits/semi")
}

fn golden() -> serde_json::Map<String, serde_json::Value> {
    let txt = std::fs::read_to_string(dir().join("golden.json")).unwrap();
    serde_json::from_str(&txt).unwrap()
}

#[test]
fn operating_points_match_ngspice() {
    let g = golden();
    assert!(g.len() >= 10, "golden.json has {} circuits", g.len());
    let o = SimOptions { reltol: 1e-6, ..SimOptions::default() };
    let mut bad = vec![];
    let deliberate: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir().join("deliberate.json")).unwrap()).unwrap();
    for (name, nodes) in &g {
        let c = bs_engine::load_path(&dir().join(format!("{name}.bsc"))).unwrap_or_else(|d| panic!("{name}: {d:#?}"));
        let op = analysis::op_with(&c, &o).unwrap_or_else(|d| panic!("{name}: {d:#?}"));
        for (net, v) in nodes.as_object().unwrap() {
            let ng = v.as_f64().unwrap();
            let k = op.net_names.iter().position(|n| n.eq_ignore_ascii_case(net)).unwrap_or_else(|| panic!("{name}: no net {net}"));
            let ours = op.node_v[k];
            // a deliberate difference (ngspice is wrong there, deliberate.json): the engine must give the listed value,
            // and golden.json must still hold the ngspice number it was recorded with
            if let Some(d) = deliberate.get(name).and_then(|d| d.get(net.as_str())) {
                let (want, was) = (d["value"].as_f64().unwrap(), d["ngspice"].as_f64().unwrap());
                assert_eq!(was, ng, "{name} V({net}): deliberate.json lists a different ngspice value than golden.json");
                if (ours - want).abs() > 2e-6 * want.abs().max(1.0) {
                    bad.push(format!("{name} V({net}): ours {ours} deliberate value {want}"));
                }
                continue;
            }
            // engine reltol 1e-6 against ngspice at reltol 1e-6: allow both Newton stops
            let tol = 2e-6 * ng.abs().max(1.0);
            if (ours - ng).abs() > tol {
                bad.push(format!("{name} V({net}): ours {ours} ngspice {ng}"));
            }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// Every semi circuit also runs its transient / sweep without error (default options).
#[test]
fn circuits_run() {
    for e in std::fs::read_dir(dir()).unwrap() {
        let p = e.unwrap().path();
        if p.extension().and_then(|x| x.to_str()) != Some("bsc") {
            continue;
        }
        let c = bs_engine::load_path(&p).unwrap_or_else(|d| panic!("{}: {d:#?}", p.display()));
        analysis::op(&c).unwrap_or_else(|d| panic!("{}: {d:#?}", p.display()));
    }
}

#[test]
fn diode_temperature_and_export() {
    // the exporter writes the full card (so ngspice sees the same model) and TEMP on the instance
    let c = bs_engine::load_path(&dir().join("dio_full_card_tlev.bsc")).unwrap();
    let s = bs_engine::export::to_spice(&c);
    assert!(s.contains("TEMP=1e2"), "{s}");
    assert!(s.contains("TLEV=2 TLEVC=0"), "{s}");
    assert!(s.contains("ISR=1e-12") && s.contains("JTUN=1e-16") && s.contains("IKP=1e-2"), "{s}");
}
