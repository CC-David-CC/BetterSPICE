//! Engine core items the reviewers suspected: dc_sweep's first point, Live::set_param cost.
use crate::common;
use bs_engine::*;
use common::*;

/// An island held by a 10 Tohm open switch next to a 1 mohm closed one (1e-13 S is under one bit of the 1e3 S entry):
/// the LU calls it singular and
/// op() retries with gmin from every net; the first dc_sweep point must do the same.
#[test]
fn dc_sweep_first_point_gmin_shunt() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":5}"#),
        ("S1", "switch", &["in", "b"], r#"{"closed":0,"roff":1e13}"#),
        ("S2", "switch", &["b", "c"], r#"{"closed":1,"ron":1e-3}"#),
        ("C1", "cap", &["c", "0"], r#"{"c":1e-6}"#),
        ("R1", "res", &["in", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(op.diags.iter().any(|d| d.code == "W_GMIN_SHUNT"));
    let w = analysis::dc_sweep(&c, "V1", 0.0, 5.0, 1.0).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(w.t.len(), 6);
    assert!(w.diags.iter().any(|d| d.code == "W_GMIN_SHUNT"));
    assert!((wave(&w, "V(in)")[5] - 5.0).abs() < 1e-9);
}

/// At 1 Tohm the path is still there in the 1e3 S entry, by a few bits: solved directly (gmin from every net would halve
/// the voltage on the island), to the few percent those bits hold.
#[test]
fn an_island_above_the_last_bit_is_solved_without_a_shunt() {
    let c = net(&[
        ("V1", "vdc", &["in", "0"], r#"{"v":5}"#),
        ("S1", "switch", &["in", "b"], r#"{"closed":0,"roff":1e12}"#),
        ("S2", "switch", &["b", "c"], r#"{"closed":1,"ron":1e-3}"#),
        ("C1", "cap", &["c", "0"], r#"{"c":1e-6}"#),
        ("R1", "res", &["in", "0"], r#"{"r":1000}"#),
    ]);
    let op = analysis::op(&c).unwrap();
    assert!(!op.diags.iter().any(|d| d.code == "W_GMIN_SHUNT"));
    let k = c.nets.iter().position(|n| n.name == "c").unwrap();
    assert!((op.node_v[k] - 5.0).abs() < 1.0, "V(c) = {}", op.node_v[k]);
}

/// A slider drag is hundreds of set_param calls: each must cost the part, not the circuit.
#[test]
fn set_param_is_cheap_on_a_big_circuit() {
    let mut parts: Vec<(String, String, Vec<String>, String)> = vec![("V1".into(), "vdc".into(), vec!["n0".into(), "0".into()], r#"{"v":5}"#.into())];
    for k in 0..2000 {
        parts.push((format!("R{k}"), "res".into(), vec![format!("n{k}"), format!("n{}", k + 1)], r#"{"r":10}"#.into()));
    }
    parts.push(("RL".into(), "res".into(), vec!["n2000".into(), "0".into()], r#"{"r":10}"#.into()));
    let pins: Vec<Vec<&str>> = parts.iter().map(|p| p.2.iter().map(|s| s.as_str()).collect()).collect();
    let spec: Vec<(&str, &str, &[&str], &str)> = parts.iter().zip(&pins).map(|(p, q)| (p.0.as_str(), p.1.as_str(), q.as_slice(), p.3.as_str())).collect();
    let c = net(&spec);
    let mut l = Live::new(&c).unwrap();
    // warm up, then time 200 slider steps against one circuit clone
    l.set_param("RL", "r", 11.0).unwrap();
    let t0 = std::time::Instant::now();
    for _ in 0..20 {
        let _ = std::hint::black_box(l.circuit().clone());
    }
    let clone20 = t0.elapsed();
    let t0 = std::time::Instant::now();
    for k in 0..200 {
        l.set_param("RL", "r", 10.0 + k as f64).unwrap();
    }
    let sp200 = t0.elapsed();
    assert!(sp200 < clone20, "200 set_param took {sp200:?}, 20 circuit clones {clone20:?}");
    assert_eq!(l.circuit().part("RL").unwrap().num("r", 0.0), 209.0);
    // the new value is what runs
    l.advance(1e-6, 1e4);
}
