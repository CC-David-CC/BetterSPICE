//! Counter and shift-register units (`gate` variants `cnt<N>`, `sr<N>`) as the `equiv` of a subcircuit, as `bspice models equiv` stores them.
use crate::common;
use bs_engine::analysis;
use common::*;

const CK: &str = r#"{"v1":0,"v2":5,"delay":1e-6,"rise":5e-9,"fall":5e-9,"width":0.5e-6,"period":1e-6}"#;

/// A subckt `X1` with the pins `names` (one net each, named after the pin), the `equiv` JSON, sources and 1 Meg loads on the output nets.
fn pkg(names: &[&str], equiv: &str, drive: &[(&str, &str, &str)], loads: &[&str]) -> bs_engine::Circuit {
    let pinout = names.iter().map(|n| format!("{n}:l")).collect::<Vec<_>>().join(" ");
    let nets: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let xp = format!(r#"{{"pinout":"{pinout}","model":"TEST","equiv":{equiv}}}"#);
    let mut parts: Vec<(String, String, Vec<String>, String)> = vec![("X1".into(), "subckt".into(), nets, xp)];
    for (pin, ty, p) in drive {
        parts.push((format!("V_{pin}"), ty.to_string(), vec![pin.to_lowercase(), "0".into()], p.to_string()));
    }
    for l in loads {
        parts.push((format!("R_{l}"), "res".into(), vec![l.to_lowercase(), "0".into()], r#"{"r":1e6}"#.into()));
    }
    let pv: Vec<Vec<&str>> = parts.iter().map(|p| p.2.iter().map(|s| s.as_str()).collect()).collect();
    let list: Vec<(&str, &str, &[&str], &str)> = parts.iter().zip(&pv).map(|(p, v)| (p.0.as_str(), p.1.as_str(), v.as_slice(), p.3.as_str())).collect();
    net(&list)
}

fn count(w: &bs_engine::types::Waves, names: &[&str], t: f64) -> u32 {
    names.iter().enumerate().map(|(k, n)| ((wave_at(w, &format!("V({n})"), t) > 2.5) as u32) << k).sum()
}

#[test]
fn decade_counter_with_synchronous_active_low_clear_and_open_carry() {
    // subckt pins CLRBAR CLK QA QB QC QD RCO; engine pins clk clr q0..q3
    let equiv = r#"{"type":"gate","variant":"cnt4_clr","p":{"mod":10,"inv":8,"sclr":1},"pins":[1,0,2,3,4,5]}"#;
    let clr = r#"{"points":[[0,5],[12.2e-6,5],[12.21e-6,0],[13.4e-6,0],[13.41e-6,5]]}"#;
    let c = pkg(&["CLRBAR", "CLK", "QA", "QB", "QC", "QD", "RCO"], equiv, &[("CLRBAR", "vpwl", clr), ("CLK", "vpulse", CK)], &["QA", "QB", "QC", "QD", "RCO"]);
    let w = analysis::tran(&c, 15.9e-6, 1e-8).unwrap();
    let q = ["qa", "qb", "qc", "qd"];
    // rising edges at 1, 2, 3 ... us: the count after edge k is k mod 10
    let after = |k: usize| count(&w, &q, k as f64 * 1e-6 + 0.3e-6);
    assert_eq!((after(1), after(9), after(10), after(11), after(12)), (1, 9, 0, 1, 2));
    // clear low from 12.2 us: nothing before the next edge (13 us), then 0
    assert_eq!(count(&w, &q, 12.9e-6), 2);
    assert_eq!(after(13), 0);
    // released at 13.41 us: counting again
    assert_eq!((after(14), after(15)), (1, 2));
}

#[test]
fn up_down_counter_with_inverted_enable_counts_down_below_zero() {
    // pins UD ENBAR CLK QA QB QC QD; engine clk ud en q0..q3, ENBAR active low (inv bit 1)
    let equiv = r#"{"type":"gate","variant":"cnt4_ud_en","p":{"inv":2},"pins":[2,0,1,3,4,5,6]}"#;
    // UD high (up) until 4.5 us, then low (down); ENBAR low (enabled) except from 7.2 to 8.8 us
    let ud = r#"{"points":[[0,5],[4.5e-6,5],[4.51e-6,0]]}"#;
    let en = r#"{"points":[[0,0],[7.2e-6,0],[7.21e-6,5],[8.8e-6,5],[8.81e-6,0]]}"#;
    let c = pkg(&["UD", "ENBAR", "CLK", "QA", "QB", "QC", "QD"], equiv, &[("UD", "vpwl", ud), ("ENBAR", "vpwl", en), ("CLK", "vpulse", CK)], &["QA", "QB", "QC", "QD"]);
    let w = analysis::tran(&c, 12.9e-6, 1e-8).unwrap();
    let q = ["qa", "qb", "qc", "qd"];
    let after = |k: usize| count(&w, &q, k as f64 * 1e-6 + 0.3e-6);
    // up: 1, 2, 3, 4 at edges 1..4; down from edge 5: 3, 2 (6), 1 (7); disabled for the edges at 8 (7.2 .. 8.8 us); down again from 9: 0, 15
    assert_eq!((after(1), after(4), after(5), after(6), after(7)), (1, 4, 3, 2, 1));
    assert_eq!(after(8), 1, "disabled");
    assert_eq!((after(9), after(10), after(11)), (0, 15, 14));
}

#[test]
fn shift_register_with_serial_inputs_anded_and_last_stage_outputs() {
    // pins A B CLK QH QHBAR; engine clk ser ser2 q qn of an 8-stage register (last)
    let equiv = r#"{"type":"gate","variant":"sr8_ser2_last","p":{},"pins":[2,0,1,3,4]}"#;
    // A high throughout, B high only for the edges at 1 and 3 us (so ones enter at edges 1 and 3), 8 stages: QH sees the first one at edge 8
    let b = r#"{"points":[[0,5],[1.7e-6,5],[1.71e-6,0],[2.7e-6,0],[2.71e-6,5],[3.7e-6,5],[3.71e-6,0]]}"#;
    let c = pkg(&["A", "B", "CLK", "QH", "QHBAR"], equiv, &[("A", "vdc", r#"{"v":5}"#), ("B", "vpwl", b), ("CLK", "vpulse", CK)], &["QH", "QHBAR"]);
    let w = analysis::tran(&c, 13.9e-6, 1e-8).unwrap();
    let hi = |n: &str, k: usize| wave_at(&w, &format!("V({n})"), k as f64 * 1e-6 + 0.3e-6) > 2.5;
    // a one enters stage 0 at edge 1 and reaches stage 7 at edge 8; the second one (edge 3) at edge 10; QHBAR is the complement
    let seq: Vec<bool> = (7..=12).map(|k| hi("qh", k)).collect();
    assert_eq!(seq, vec![false, true, false, true, false, false], "{seq:?}");
    assert!((7..=12).all(|k| hi("qh", k) != hi("qhbar", k)));
}

#[test]
fn jk_with_three_j_and_three_k_inputs_anded_one_of_them_inverted() {
    // 7470-like: pins J1 J2 JBAR K1 K2 K3 CLK Q QBAR; engine ff_jk3: j j2 j3 k k2 k3 clk q qn; the third J input is active low (jmask bit 2)
    let equiv = r#"{"type":"gate","variant":"ff_jk3","p":{"jmask":4},"pins":[0,1,2,3,4,5,6,7,8]}"#;
    let j2 = r#"{"points":[[0,5],[1.5e-6,5],[1.51e-6,0],[4.6e-6,0],[4.61e-6,5]]}"#;
    let k12 = r#"{"points":[[0,0],[3.5e-6,0],[3.51e-6,5]]}"#;
    let k3 = r#"{"points":[[0,0],[3.5e-6,0],[3.51e-6,5],[4.5e-6,5],[4.51e-6,0]]}"#;
    let c = pkg(
        &["J1", "J2", "JBAR", "K1", "K2", "K3", "CLK", "Q", "QBAR"],
        equiv,
        &[("J1", "vdc", r#"{"v":5}"#), ("J2", "vpwl", j2), ("JBAR", "vdc", r#"{"v":0}"#), ("K1", "vpwl", k12), ("K2", "vpwl", k12), ("K3", "vpwl", k3), ("CLK", "vpulse", CK)],
        &["Q", "QBAR"],
    );
    let w = analysis::tran(&c, 6.0e-6, 1e-8).unwrap();
    let q = |k: usize| wave_at(&w, "V(q)", k as f64 * 1e-6 + 0.3e-6) > 2.5;
    // J = J1 & J2 & !JBAR, K = K1 & K2 & K3; edges at 1 .. 5 us
    assert_eq!((q(1), q(2), q(3), q(4), q(5)), (true, true, true, false, true));
}

#[test]
fn shift_register_with_storage_register_and_output_enable_595() {
    // pins SER SRCLK RCLK OEBAR QA QB QC QD QS; engine clk ser lclk oe q0..q3 qs, OEBAR active low (inv bit 4)
    let equiv = r#"{"type":"gate","variant":"sr4_lat_oe_qs","p":{"inv":16},"pins":[1,0,2,3,4,5,6,7,8]}"#;
    // ones shifted in at every edge; the storage clock pulses once at 5.2 us; the outputs are released at 7 us
    let rclk = r#"{"points":[[0,0],[5.2e-6,0],[5.21e-6,5],[5.4e-6,5],[5.41e-6,0]]}"#;
    let oe = r#"{"points":[[0,5],[7e-6,5],[7.01e-6,0]]}"#;
    let c = pkg(&["SER", "SRCLK", "RCLK", "OEBAR", "QA", "QB", "QC", "QD", "QS"], equiv, &[("SER", "vdc", r#"{"v":5}"#), ("SRCLK", "vpulse", CK), ("RCLK", "vpwl", rclk), ("OEBAR", "vpwl", oe)], &["QA", "QB", "QC", "QD", "QS"]);
    let w = analysis::tran(&c, 9.9e-6, 1e-8).unwrap();
    let q = ["qa", "qb", "qc", "qd"];
    // stages full after the fourth edge: QS (the last stage) is high, the storage register still empty
    assert!(wave_at(&w, "V(qs)", 4.3e-6) > 2.5);
    assert_eq!(count(&w, &q, 4.3e-6), 0);
    // stored at 5.2 us, but the outputs stay open (low through the load) while OEBAR is high
    assert_eq!(count(&w, &q, 6.5e-6), 0);
    assert_eq!(count(&w, &q, 8.5e-6), 15);
}
