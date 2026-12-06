//! vpwl time offset (`td`, SPICE td=) and repeat (`r`, SPICE r=): values, breakpoints, a transient run, the
//! parameter check and the SPICE export.
use crate::common;
use bs_engine::analysis;
use bs_engine::devices::sources::Wave;
use common::*;

fn w(pts: &[(f64, f64)], td: f64, rep: Option<f64>) -> Wave {
    Wave::Pwl { pts: pts.to_vec(), td, rep }
}

#[test]
fn offset_shifts_the_list() {
    let p = w(&[(0.0, 0.0), (1e-3, 2.0)], 0.5e-3, None);
    assert_eq!(p.value(0.2e-3), 0.0);
    assert!((p.value(1.0e-3) - 1.0).abs() < 1e-12);
    assert_eq!(p.value(2e-3), 2.0);
    assert!((p.next_breakpoint(0.1e-3) - 0.5e-3).abs() < 1e-15);
    assert!((p.next_breakpoint(0.6e-3) - 1.5e-3).abs() < 1e-15);
    assert_eq!(p.next_breakpoint(1.6e-3), f64::INFINITY);
}

#[test]
fn repeat_from_a_point_folds_time_back() {
    // 0 -> 1 V at 1 ms, 1 V until 2 ms, down to 0 at 3 ms; repeat from 1 ms: period 2 ms (1 V .. 1 V .. 0 then jump to 1 V)
    let pts = [(0.0, 0.0), (1e-3, 1.0), (2e-3, 1.0), (3e-3, 0.0)];
    let p = w(&pts, 0.0, Some(1e-3));
    assert!((p.value(0.5e-3) - 0.5).abs() < 1e-12);
    assert!((p.value(2.5e-3) - 0.5).abs() < 1e-12);
    // 3.5 ms -> 1.5 ms of the list (1 V); 4.5 ms -> 2.5 ms (0.5 V); 6.5 ms -> 2.5 ms again
    assert!((p.value(3.5e-3) - 1.0).abs() < 1e-12);
    assert!((p.value(4.5e-3) - 0.5).abs() < 1e-12);
    assert!((p.value(6.5e-3) - 0.5).abs() < 1e-12);
    // repeat from 0: a triangle-ish wave forever
    let q = w(&[(0.0, 0.0), (1e-3, 1.0), (2e-3, 0.0)], 0.0, Some(0.0));
    assert!((q.value(10.5e-3) - 0.5).abs() < 1e-9, "{}", q.value(10.5e-3));
    assert!((q.value(11.5e-3) - 0.5).abs() < 1e-9);
    // breakpoints land on every corner of every pass
    assert!((p.next_breakpoint(3.2e-3) - 4e-3).abs() < 1e-15, "{}", p.next_breakpoint(3.2e-3));
    assert!((p.next_breakpoint(4.1e-3) - 5e-3).abs() < 1e-15);
    assert!((p.next_breakpoint(2.9e-3) - 3e-3).abs() < 1e-15);
    // with an offset as well
    let s = w(&pts, 1e-3, Some(1e-3));
    assert!((s.value(5.5e-3) - 0.5).abs() < 1e-12, "{}", s.value(5.5e-3));
    assert!((s.next_breakpoint(4.2e-3) - 5e-3).abs() < 1e-15);
}

/// HG-2: at the exact end of every pass the value is the last point's (the value before the jump back to `r`), as at the
/// end of the first pass and in ngspice; from the second pass on it was the value at `r`.
#[test]
fn every_pass_ends_on_the_last_point() {
    let pts = [(0.0, 0.0), (1e-4, 1.0), (2e-4, -0.5), (3e-4, 0.2)];
    let p = w(&pts, 5e-5, Some(1e-4));
    // ends of the passes: 0.35, 0.55, 0.75, 0.95, 1.15 ms
    for k in 0..5 {
        let t = 3.5e-4 + k as f64 * 2e-4;
        let v = p.value(t);
        assert!((v - 0.2).abs() < 1e-9, "end of pass {k} at {t}: {v}");
        assert!((p.value(t + 1e-10) - 1.0).abs() < 1e-5, "just after the end of pass {k}");
    }
    // repeat from 0 (a sawtooth): 1 V before each fall, 0 at the start of the next pass
    let q = w(&[(0.0, 0.0), (0.9e-3, 1.0), (1e-3, 0.0)], 0.0, Some(0.0));
    assert_eq!(q.value(2e-3), 0.0);
}

#[test]
fn repeating_source_in_transient_and_check() {
    // a 1 kHz sawtooth from three points, repeated from 0: 0 V at 0, 1 V at 0.9 ms, 0 V at 1 ms
    let c = net(&[("V1", "vpwl", &["a", "0"], r#"{"points":[[0,0],[0.9e-3,1],[1e-3,0]],"r":0}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let wv = analysis::tran(&c, 5e-3, 1e-5).unwrap();
    for k in 0..5 {
        let t = k as f64 * 1e-3 + 0.45e-3;
        assert!((wave_at(&wv, "V(a)", t) - 0.5).abs() < 1e-3, "pass {k}: {}", wave_at(&wv, "V(a)", t));
    }
    // the sharp fall of every pass is resolved (a breakpoint at each corner)
    assert!(wave_at(&wv, "V(a)", 3.95e-3) < 0.55);
    // a repeat time outside the list warns and plays once
    let c = net(&[("V1", "vpwl", &["a", "0"], r#"{"points":[[0,0],[1e-3,1]],"r":2e-3}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let op = analysis::op(&c).unwrap();
    assert!(c.diags.iter().chain(op.diags.iter()).any(|d| d.code == "W_PARAM" && d.message.contains("play once")), "{:?} {:?}", c.diags, op.diags);
    // export: PWL(...) r= td=
    let c = net(&[("V1", "vpwl", &["a", "0"], r#"{"points":[[0,0],[1e-3,1]],"r":0,"td":2e-3}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let s = bs_engine::export::to_spice(&c);
    assert!(s.contains("PWL(0 0 1e-3 1e0) r=0 td=2e-3"), "{s}");
}

#[test]
fn pulse_that_does_not_fit_its_period_warns() {
    let warn = |p: &str| {
        let c = net(&[("V1", "vpulse", &["a", "0"], p), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
        c.diags.into_iter().filter(|d| d.code == "W_PARAM").collect::<Vec<_>>()
    };
    // 1 us + 9 us + 1 us = 11 us > 10 us: says to make the width at most 8 us or the period at least 11 us
    let d = warn(r#"{"rise":1e-6,"fall":1e-6,"width":9e-6,"period":1e-5}"#);
    assert_eq!(d.len(), 1, "{d:?}");
    assert!(d[0].message.contains("longer than the period") && d[0].fix.contains("8 µs") && d[0].fix.contains("11 µs"), "{:?}", d[0]);
    // edges alone longer than the period
    let d = warn(r#"{"rise":6e-6,"fall":6e-6,"width":0,"period":1e-5}"#);
    assert!(d[0].fix.contains("Rise + fall"), "{:?}", d[0]);
    // a pulse that fits, and the defaults: no warning
    assert!(warn(r#"{"rise":1e-6,"fall":1e-6,"width":8e-6,"period":1e-5}"#).is_empty());
    assert!(warn("{}").is_empty());
    // negative times are errors that name the key and the allowed range
    let c = net_unchecked(&[("V1", "vpulse", &["a", "0"], r#"{"delay":-1e-6}"#), ("R1", "res", &["a", "0"], r#"{"r":1000}"#)]);
    let ds = match c { Ok(c) => c.diags, Err(d) => d };
    assert!(ds.iter().any(|d| d.code == "E_PARAM" && d.message.contains("delay") && d.fix.contains(">= 0")), "{ds:?}");
}
