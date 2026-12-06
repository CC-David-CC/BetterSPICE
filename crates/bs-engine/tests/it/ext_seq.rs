//! Flip-flop and latch units (`gate` variants `ff_d`, `ff_jk`, `latch_d` with `_s _r _oe _nq _p`) and the `multi`
//! equivalent of a subcircuit (several units in one package), as `bspice models equiv` stores them.
use crate::common;
use bs_engine::analysis;
use common::*;

const CK: &str = r#"{"v1":0,"v2":5,"delay":1e-6,"rise":5e-9,"fall":5e-9,"width":0.5e-6,"period":1e-6}"#;

fn dcs(v: f64) -> String {
    format!(r#"{{"v":{v}}}"#)
}

/// A subckt `X1` with the pins `names` (one net each, named after the pin), the `equiv` JSON, sources and 1 Meg loads on the
/// output nets. `drive` = (pin, source type, params).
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

fn hi(w: &bs_engine::types::Waves, n: &str, t: f64) -> bool {
    wave_at(w, &format!("V({n})"), t) > 2.5
}

#[test]
fn jk_falling_edge_with_active_low_reset() {
    // clock falls at 1.5, 2.5, 3.5 us ...; J = K = 1 toggles; CLRBAR low from 4.2 to 4.8 us clears Q
    let equiv = r#"{"type":"gate","variant":"ff_jk_r","p":{"neg":1,"slow":1},"pins":[0,1,2,3,4,5]}"#;
    let clr = r#"{"points":[[0,5],[4.2e-6,5],[4.21e-6,0],[4.8e-6,0],[4.81e-6,5]]}"#;
    let (h, k) = (dcs(5.0), dcs(5.0));
    let c = pkg(
        &["J", "K", "CLK", "CLRBAR", "Q", "QBAR"],
        equiv,
        &[("J", "vdc", h.as_str()), ("K", "vdc", k.as_str()), ("CLK", "vpulse", CK), ("CLRBAR", "vpwl", clr)],
        &["Q", "QBAR"],
    );
    let w = analysis::tran(&c, 6.5e-6, 1e-8).unwrap();
    // before the first falling edge: Q low (reset by the DC state), nothing happens at the rising edge
    assert!(!hi(&w, "q", 1.4e-6) && hi(&w, "qbar", 1.4e-6));
    // toggles at each falling edge: 1.5 -> high, 2.5 -> low, 3.5 -> high
    assert!(hi(&w, "q", 1.8e-6) && !hi(&w, "qbar", 1.8e-6));
    assert!(!hi(&w, "q", 2.8e-6));
    assert!(hi(&w, "q", 3.8e-6));
    // the asynchronous clear (no clock edge) pulls Q low and QBAR high
    assert!(!hi(&w, "q", 4.4e-6) && hi(&w, "qbar", 4.4e-6));
    // after it the next falling edge (4.5 us was during the clear; 5.5 us) toggles from low
    assert!(hi(&w, "q", 5.8e-6));
}

#[test]
fn jk_all_four_input_combinations_on_the_rising_edge() {
    // J K per clock period: 01 (clear), 10 (set), 00 (hold), 11 (toggle -> clear), 11 (toggle -> set)
    let equiv = r#"{"type":"gate","variant":"ff_jk","p":{},"pins":[0,1,2,3,4]}"#;
    let j = r#"{"points":[[0,0],[1.7e-6,0],[1.71e-6,5],[2.7e-6,5],[2.71e-6,0],[3.7e-6,0],[3.71e-6,5]]}"#;
    let k = r#"{"points":[[0,5],[1.7e-6,5],[1.71e-6,0],[3.7e-6,0],[3.71e-6,5]]}"#;
    let c = pkg(&["J", "K", "CLK", "Q", "QN"], equiv, &[("J", "vpwl", j), ("K", "vpwl", k), ("CLK", "vpulse", CK)], &["Q", "QN"]);
    let w = analysis::tran(&c, 5.9e-6, 1e-8).unwrap();
    // rising edges at 1, 2, 3, 4, 5 us
    let q = |t: f64| hi(&w, "q", t);
    assert!(!q(1.3e-6)); // K=1: clear
    assert!(q(2.3e-6)); // J=1: set
    assert!(q(3.3e-6)); // hold (J = K = 0 from 2.7 to 3.7 us)
    assert!(!q(4.3e-6)); // J = K = 1: toggle
    assert!(q(5.3e-6)); // toggle again
    assert!(hi(&w, "q", 5.3e-6) != hi(&w, "qn", 5.3e-6));
}

#[test]
fn inverted_k_and_set_reset_together() {
    // JK with KBAR (kinv) and active-high set + reset; both high -> both outputs high
    let equiv = r#"{"type":"gate","variant":"ff_jk_s_r","p":{"kinv":1},"pins":[0,1,2,3,4,5,6]}"#;
    let set = r#"{"points":[[0,0],[1e-6,0],[1.01e-6,5],[2e-6,5],[2.01e-6,0]]}"#;
    let rst = r#"{"points":[[0,0],[1.5e-6,0],[1.51e-6,5],[2.5e-6,5],[2.51e-6,0]]}"#;
    let z = dcs(0.0);
    let c = pkg(&["J", "KBAR", "CLK", "SET", "RST", "Q", "QN"], equiv, &[("J", "vdc", z.as_str()), ("KBAR", "vdc", z.as_str()), ("CLK", "vpulse", CK), ("SET", "vpwl", set), ("RST", "vpwl", rst)], &["Q", "QN"]);
    let w = analysis::tran(&c, 4e-6, 1e-8).unwrap();
    assert!(!hi(&w, "q", 0.5e-6));
    assert!(hi(&w, "q", 1.3e-6) && !hi(&w, "qn", 1.3e-6)); // set
    assert!(hi(&w, "q", 1.8e-6) && hi(&w, "qn", 1.8e-6)); // set and reset
    assert!(!hi(&w, "q", 2.3e-6) && hi(&w, "qn", 2.3e-6)); // reset only
    // KBAR = 0 means K = 1: the rising edge at 3 us keeps it cleared (J = 0)
    assert!(!hi(&w, "q", 3.3e-6));
}

#[test]
fn latch_follows_while_open_and_holds() {
    let equiv = r#"{"type":"gate","variant":"latch_d","p":{},"pins":[0,1,2,3]}"#;
    // D high from 0.5 to 1.7 us; the enable is open from 1 to 1.5 us and from 2 to 2.5 us
    let d = r#"{"points":[[0,0],[0.5e-6,0],[0.51e-6,5],[1.7e-6,5],[1.71e-6,0]]}"#;
    let c = pkg(&["D", "EN", "Q", "QN"], equiv, &[("D", "vpwl", d), ("EN", "vpulse", CK)], &["Q", "QN"]);
    let w = analysis::tran(&c, 4e-6, 1e-8).unwrap();
    assert!(!hi(&w, "q", 0.8e-6)); // closed
    assert!(hi(&w, "q", 1.3e-6)); // open: follows D
    assert!(hi(&w, "q", 1.8e-6) && !hi(&w, "qn", 1.8e-6)); // closed at 1.5 us: holds the 1 although D fell at 1.7
    assert!(!hi(&w, "q", 2.3e-6) && hi(&w, "qn", 2.3e-6)); // open again at 2 us: follows D = 0
}

#[test]
fn output_enable_releases_the_output() {
    // D flip-flop with OE (active low); the output is read through 1 Meg: released -> pulled to ground
    let equiv = r#"{"type":"gate","variant":"ff_d_oe_nq","p":{},"pins":[0,1,2,3]}"#;
    let oe = r#"{"points":[[0,0],[2.5e-6,0],[2.51e-6,5]]}"#;
    let h = dcs(5.0);
    let c = pkg(&["D", "CLK", "OE", "Q"], equiv, &[("D", "vdc", h.as_str()), ("CLK", "vpulse", CK), ("OE", "vpwl", oe)], &["Q"]);
    let w = analysis::tran(&c, 4e-6, 1e-8).unwrap();
    assert!(hi(&w, "q", 2.2e-6));
    // with OE high the output is released: a 1 Meg load alone, no drive
    assert!(wave_at(&w, "V(q)", 3.8e-6) < 0.5, "{}", wave_at(&w, "V(q)", 3.8e-6));
}

#[test]
fn multi_unit_register_shares_clock_and_clear() {
    // 2-bit register: D1 D2 CLK CLRBAR Q1 Q2 (two ff_d_r_nq units sharing CLK and CLRBAR)
    let equiv = r#"{"type":"multi","units":[
        {"type":"gate","variant":"ff_d_r_nq","p":{"slow":1},"pins":[0,2,3,4]},
        {"type":"gate","variant":"ff_d_r_nq","p":{"slow":1},"pins":[1,2,3,5]}]}"#;
    let clr = r#"{"points":[[0,5],[2.2e-6,5],[2.21e-6,0],[2.8e-6,0],[2.81e-6,5]]}"#;
    let (h, z) = (dcs(5.0), dcs(0.0));
    let c = pkg(&["D1", "D2", "CLK", "CLRBAR", "Q1", "Q2"], equiv, &[("D1", "vdc", h.as_str()), ("D2", "vdc", z.as_str()), ("CLK", "vpulse", CK), ("CLRBAR", "vpwl", clr)], &["Q1", "Q2"]);
    assert!(!c.diags.iter().any(|d| d.severity == bs_engine::diag::Severity::Error), "{:#?}", c.diags);
    let w = analysis::tran(&c, 3.9e-6, 1e-8).unwrap();
    assert!(!hi(&w, "q1", 0.8e-6)); // before the first edge
    assert!(hi(&w, "q1", 1.3e-6) && !hi(&w, "q2", 1.3e-6)); // captured D1 = 1, D2 = 0
    assert!(!hi(&w, "q1", 2.4e-6)); // cleared asynchronously
    assert!(hi(&w, "q1", 3.3e-6)); // captured again at 3 us
    // the package draws no more than its pins: KCL over the pins (all inputs and outputs of both units)
    let op = analysis::op(&c).unwrap();
    let k = op.part_ids.iter().position(|p| p == "X1").unwrap();
    assert_eq!(op.pin_i[k].len(), 6);
}

#[test]
fn a_multi_without_units_leaves_the_box_open() {
    // a record whose units were lost (an older front end copying only type / variant / p / pins) must not fail the circuit
    let c = pkg(&["D", "CLK", "Q"], r#"{"type":"multi","p":{}}"#, &[], &["D", "CLK", "Q"]);
    assert!(!c.diags.iter().any(|d| d.severity == bs_engine::diag::Severity::Error), "{:#?}", c.diags);
}

#[test]
fn an_equivalent_with_too_few_pins_is_refused_not_a_crash() {
    // a hand-edited (or stale) equiv whose pin map is shorter than its unit needs: an error naming the part, no panic
    // (a panic in the WASM build stops the live view)
    for equiv in [
        r#"{"type":"gate","variant":"cnt4","pins":[0,1]}"#,
        r#"{"type":"multi","units":[{"type":"gate","variant":"ff_d_nq","p":{},"pins":[0,1,2]},{"type":"gate","variant":"ff_d_nq","p":{},"pins":[0,1]}]}"#,
        r#"{"type":"res","p":{"r":100},"pins":[0]}"#,
        r#"{"type":"nosuchpart","p":{},"pins":[0,1]}"#,
    ] {
        let c = pkg(&["D", "CLK", "Q"], equiv, &[("CLK", "vpulse", CK)], &["Q"]);
        let errs = analysis::tran(&c, 2e-6, 1e-8).err().unwrap_or_else(|| panic!("{equiv} ran"));
        assert!(errs.iter().any(|d| d.message.starts_with("X1 (subckt) equiv")), "{equiv}: {errs:#?}");
    }
    // without a pin map every subckt pin is passed on: a two-terminal fit on a box with a spare pin still runs
    let c = pkg(&["D", "CLK", "Q"], r#"{"type":"cap","p":{"c":1e-9}}"#, &[("CLK", "vpulse", CK)], &["Q"]);
    assert!(analysis::tran(&c, 2e-6, 1e-8).is_ok());
}
