//! Truth-table units (`gate` variant `lut<NI>x<NO>[_p]`, string parameters `tt` and `zt`) as a subcircuit equivalent.
use crate::common;
use bs_engine::analysis;
use common::*;

fn dcs(v: f64) -> String {
    format!(r#"{{"v":{v}}}"#)
}

fn run(equiv: &str, a: f64, b: f64) -> bs_engine::types::Waves {
    let xp = format!(r#"{{"pinout":"A:l B:l S:l C:l","model":"TEST","equiv":{equiv}}}"#);
    let (da, db) = (dcs(a), dcs(b));
    let c = net(&[
        ("X1", "subckt", &["a", "b", "s", "c"], xp.as_str()),
        ("VA", "vdc", &["a", "0"], da.as_str()),
        ("VB", "vdc", &["b", "0"], db.as_str()),
        ("RS", "res", &["s", "0"], r#"{"r":1e4}"#),
        ("RC", "res", &["c", "0"], r#"{"r":1e6}"#),
        ("RU", "res", &["c", "vp"], r#"{"r":1e4}"#),
        ("VP", "vdc", &["vp", "0"], r#"{"v":5}"#),
    ]);
    analysis::tran(&c, 2e-7, 1e-9).unwrap()
}

/// Two inputs, two outputs. out1 = a xor b (sum), out2 = a and b (carry) but released when a and b are both high...
/// entry e = a + 2 b; bit e*2 + o. Sum: e=1,2 -> 1; carry: e=3 -> 1 (released at e=3, so the pull-up wins).
#[test]
fn half_adder_table_with_a_released_output() {
    // bits (e*2+o): e0: 00, e1: o0=1 -> bit 2, e2: o0=1 -> bit 4, e3: o0=0,o1=1 -> bit 7
    let tt = 0b1001_0100u32; // bits 2, 4, 7
    let zt = 0b1000_0000u32; // out2 released at e=3
    // the string is little-endian: digit c carries bits 4c..4c+3
    let hex = |v: u32| format!("{:x}{:x}", v & 15, v >> 4);
    let equiv = format!(r#"{{"type":"gate","variant":"lut2x2","p":{{"tt":"{}","zt":"{}"}},"pins":[0,1,2,3]}}"#, hex(tt), hex(zt));
    for (a, b, sum, c) in [(0.0, 0.0, false, false), (5.0, 0.0, true, false), (0.0, 5.0, true, false), (5.0, 5.0, false, true)] {
        let w = run(&equiv, a, b);
        let t = 1.9e-7;
        assert_eq!(wave_at(&w, "V(s)", t) > 2.5, sum, "sum at {a} {b}");
        // c is pulled to 5 V by RU when released, driven low when driven low (RU 10k vs a ~100 Ohm driver)
        assert_eq!(wave_at(&w, "V(c)", t) > 2.5, c || (a > 2.5 && b > 2.5) || false, "carry node at {a} {b}");
    }
}
