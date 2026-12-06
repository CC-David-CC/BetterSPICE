//! Sequential logic parts: jkff, tff, dlatch, srlatch (truth tables, edges, asynchronous inputs, the SR forbidden
//! state) and their electrical model against the dff (same levels, drive and propagation delay).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

const VDD: f64 = 5.0;

/// A PWL logic stimulus: level `v0` from t = 0, then each (t, level) change with a 1 ns edge.
fn pwl(v0: u8, changes: &[(f64, u8)]) -> String {
    let mut pts = vec![format!("[0,{}]", v0 as f64 * VDD)];
    let mut prev = v0;
    for &(t, l) in changes {
        pts.push(format!("[{t:e},{}]", prev as f64 * VDD));
        pts.push(format!("[{:e},{}]", t + 1e-9, l as f64 * VDD));
        prev = l;
    }
    format!(r#"{{"points":[{}]}}"#, pts.join(","))
}

fn hi(w: &Waves, net: &str, t: f64) -> bool {
    wave_at(w, &format!("V({net})"), t) > 0.5 * VDD
}

/// Logic level with a check that the output is a clean rail (not mid-way).
fn level(w: &Waves, net: &str, t: f64) -> u8 {
    let v = wave_at(w, &format!("V({net})"), t);
    assert!(v < 0.05 * VDD || v > 0.95 * VDD, "{net} at {t:e}: {v} V is not a logic level");
    hi(w, net, t) as u8
}

/// Clock: rising edge at slot k * `slot` + 3 us, falling at + 6 us, for `n` slots.
fn clock(n: usize, slot: f64) -> String {
    let mut ch = vec![];
    for k in 0..n {
        let t0 = k as f64 * slot;
        ch.push((t0 + 3e-6, 1));
        ch.push((t0 + 6e-6, 0));
    }
    pwl(0, &ch)
}

#[test]
fn jk_flip_flop_truth_table_on_the_rising_edge() {
    // (J, K) per slot, every combination from both stored states; J and K also flip to 1 1 while the clock is low
    // between edges (no edge: Q must not move)
    let jk: [(u8, u8); 10] = [(0, 0), (1, 0), (0, 0), (1, 1), (1, 1), (0, 1), (0, 1), (1, 0), (1, 0), (1, 1)];
    let slot = 10e-6;
    let (mut jc, mut kc) = (vec![], vec![]);
    for (k, &(j, kk)) in jk.iter().enumerate() {
        let t0 = k as f64 * slot;
        if k > 0 {
            jc.push((t0, j));
            kc.push((t0, kk));
        }
        jc.push((t0 + 7e-6, 1));
        kc.push((t0 + 7e-6, 1));
        jc.push((t0 + 8e-6, j));
        kc.push((t0 + 8e-6, kk));
    }
    let (pj, pk, pc) = (pwl(jk[0].0, &jc), pwl(jk[0].1, &kc), clock(jk.len(), slot));
    // set and reset left open: they read low
    let c = net(&[
        ("VJ", "vpwl", &["j", "0"], &pj),
        ("VK", "vpwl", &["k", "0"], &pk),
        ("VC", "vpwl", &["clk", "0"], &pc),
        ("U1", "jkff", &["j", "clk", "k", "s_open", "r_open", "q", "qn"], "{}"),
    ]);
    let w = analysis::tran(&c, jk.len() as f64 * slot, 1e-7).unwrap();
    let mut q = 0u8;
    assert_eq!(level(&w, "q", 2e-6), 0, "power-up state");
    for (k, &(j, kk)) in jk.iter().enumerate() {
        let t0 = k as f64 * slot;
        let before = q;
        q = match (j, kk) {
            (0, 0) => q,
            (1, 0) => 1,
            (0, 1) => 0,
            _ => 1 - q,
        };
        assert_eq!(level(&w, "q", t0 + 2.9e-6), before, "slot {k}: Q before the edge");
        for t in [t0 + 4e-6, t0 + 6.5e-6, t0 + 7.5e-6, t0 + 9.9e-6] {
            assert_eq!(level(&w, "q", t), q, "slot {k} J={j} K={kk}: Q at {t:e}");
            assert_eq!(level(&w, "qn", t), 1 - q, "slot {k}: QN at {t:e}");
        }
    }
}

#[test]
fn jk_flip_flop_asynchronous_set_and_reset() {
    // J = K = 1 (toggles on every edge at 3, 13, 23 .. 73 us); SET 12-18 us (over the edge at 13 us), RST 35-45 us
    // (over the edge at 43 us), both 62-68 us (over the edge at 63 us)
    let slot = 10e-6;
    let c = net(&[
        ("VH", "vdc", &["h", "0"], r#"{"v":5}"#),
        ("VC", "vpwl", &["clk", "0"], &clock(8, slot)),
        ("VS", "vpwl", &["set", "0"], &pwl(0, &[(12e-6, 1), (18e-6, 0), (62e-6, 1), (68e-6, 0)])),
        ("VR", "vpwl", &["rst", "0"], &pwl(0, &[(35e-6, 1), (45e-6, 0), (62e-6, 1), (68e-6, 0)])),
        ("U1", "jkff", &["h", "clk", "h", "set", "rst", "q", "qn"], "{}"),
    ]);
    let w = analysis::tran(&c, 80e-6, 1e-7).unwrap();
    let at = |t: f64| (level(&w, "q", t), level(&w, "qn", t));
    assert_eq!(at(5e-6), (1, 0), "toggled at 3 us");
    assert_eq!(at(12.5e-6), (1, 0), "set while already high");
    assert_eq!(at(14e-6), (1, 0), "set holds Q over the clock edge at 13 us");
    assert_eq!(at(21e-6), (1, 0), "set released, no edge yet");
    assert_eq!(at(24e-6), (0, 1), "toggled at 23 us");
    assert_eq!(at(34e-6), (1, 0), "toggled at 33 us");
    assert_eq!(at(35.5e-6), (0, 1), "reset acts at once");
    assert_eq!(at(44e-6), (0, 1), "reset holds Q over the edge at 43 us");
    assert_eq!(at(54e-6), (1, 0), "toggled at 53 us");
    assert_eq!(at(62.5e-6), (1, 1), "set and reset together: both outputs high");
    assert_eq!(at(64e-6), (1, 1), "both held over the edge at 63 us");
    assert_eq!(at(69e-6), (1, 0), "released together: the stored bit returns");
    assert_eq!(at(74e-6), (0, 1), "toggled at 73 us");
    // the asynchronous reset acts within the propagation delay, not on the next edge
    let t = rising_crossings(&w, "V(qn)", 2.5);
    assert!(t.iter().any(|&x| x > 35e-6 && x < 35.1e-6), "{t:?}");
}

#[test]
fn t_flip_flop_toggles_while_t_is_high() {
    let t_in: [u8; 8] = [1, 1, 0, 0, 1, 0, 1, 1];
    let slot = 10e-6;
    let ch: Vec<(f64, u8)> = t_in.iter().enumerate().skip(1).map(|(k, &l)| (k as f64 * slot, l)).collect();
    let c = net(&[
        ("VT", "vpwl", &["t", "0"], &pwl(t_in[0], &ch)),
        ("VC", "vpwl", &["clk", "0"], &clock(t_in.len(), slot)),
        ("VR", "vpwl", &["rst", "0"], &pwl(0, &[(88e-6, 1), (89e-6, 0)])),
        ("U1", "tff", &["t", "clk", "s_open", "rst", "q", "qn"], r#"{"tpd":2e-8}"#),
    ]);
    let w = analysis::tran(&c, 90e-6, 1e-7).unwrap();
    let mut q = 0;
    for (k, &t) in t_in.iter().enumerate() {
        q ^= t;
        let t0 = k as f64 * slot;
        assert_eq!((level(&w, "q", t0 + 5e-6), level(&w, "qn", t0 + 5e-6)), (q, 1 - q), "slot {k} T={t}");
        assert_eq!(level(&w, "q", t0 + 9.9e-6), q, "slot {k}: no change on the falling edge");
    }
    assert_eq!(q, 1);
    assert_eq!(level(&w, "q", 89.5e-6), 0, "asynchronous reset");
}

#[test]
fn d_latch_is_transparent_while_enabled() {
    // EN high 10-30 us and 50-60 us; D changes while enabled (Q follows) and while disabled (Q holds)
    let c = net(&[
        ("VD", "vpwl", &["d", "0"], &pwl(1, &[(15e-6, 0), (20e-6, 1), (25e-6, 0), (35e-6, 1), (40e-6, 0), (45e-6, 1), (55e-6, 0), (65e-6, 1)])),
        ("VE", "vpwl", &["en", "0"], &pwl(0, &[(10e-6, 1), (30e-6, 0), (50e-6, 1), (60e-6, 0)])),
        ("U1", "dlatch", &["d", "en", "q", "qn"], "{}"),
    ]);
    let w = analysis::tran(&c, 70e-6, 1e-7).unwrap();
    let want: &[(f64, u8)] = &[
        (5e-6, 0),  // disabled from the start: power-up 0 although D = 1
        (12e-6, 1), // enabled: follows D = 1
        (17e-6, 0),
        (22e-6, 1),
        (27e-6, 0),
        (37e-6, 0), // disabled at 30 us with D = 0: D = 1 at 35 us does not pass
        (47e-6, 0),
        (52e-6, 1), // enabled again with D = 1
        (57e-6, 0),
        (67e-6, 0), // disabled: D = 1 at 65 us does not pass
    ];
    for &(t, q) in want {
        assert_eq!((level(&w, "q", t), level(&w, "qn", t)), (q, 1 - q), "at {t:e}");
    }
}

#[test]
fn sr_latch_truth_table_and_forbidden_state() {
    // slots of 10 us: S R = 00 hold, 10 set, 00 hold, 01 reset, 00 hold, 11 forbidden, R released first (set wins),
    // 00, 11, S released first (reset wins), 11, both released together
    let s = pwl(0, &[(10e-6, 1), (20e-6, 0), (50e-6, 1), (70e-6, 0), (80e-6, 1), (90e-6, 0), (100e-6, 1), (110e-6, 0)]);
    let r = pwl(0, &[(30e-6, 1), (40e-6, 0), (50e-6, 1), (60e-6, 0), (80e-6, 1), (100e-6, 1), (110e-6, 0)]);
    let c = net(&[("VS", "vpwl", &["s", "0"], &s), ("VR", "vpwl", &["r", "0"], &r), ("U1", "srlatch", &["s", "r", "q", "qn"], "{}")]);
    let w = analysis::tran(&c, 120e-6, 1e-7).unwrap();
    let want: &[(f64, (u8, u8), &str)] = &[
        (5e-6, (0, 1), "power-up reset, hold"),
        (15e-6, (1, 0), "S sets"),
        (25e-6, (1, 0), "hold 1"),
        (35e-6, (0, 1), "R resets"),
        (45e-6, (0, 1), "hold 0"),
        (55e-6, (0, 0), "S = R = 1: both outputs low"),
        (65e-6, (1, 0), "R released first: S wins"),
        (75e-6, (1, 0), "hold"),
        (85e-6, (0, 0), "forbidden again"),
        (95e-6, (0, 1), "S released first: R wins"),
        (105e-6, (0, 0), "forbidden"),
        (115e-6, (0, 1), "both released together: settles reset"),
    ];
    for &(t, qq, what) in want {
        assert_eq!((level(&w, "q", t), level(&w, "qn", t)), qq, "{what} at {t:e}");
    }
}

#[test]
fn sequential_parts_share_the_dff_levels_drive_and_delay() {
    // same clock / data edge into a dff, a jkff (J = d, K = not d), a tff (T = 1) and a dlatch (en = clk), with vdd
    // 3.3 V, tpd 100 ns, rout 200 ohm into 1 k: Q of each crosses vdd/2 tpd after the input edge, at the same divider level
    let p = r#"{"vdd":3.3,"tpd":1e-7,"rout":200}"#;
    let c = net(&[
        ("VC", "vpwl", &["clk", "0"], r#"{"points":[[0,0],[1e-6,0],[1.001e-6,5],[3e-6,5],[3.001e-6,0]]}"#),
        ("VD", "vdc", &["d", "0"], r#"{"v":5}"#),
        ("VN", "vdc", &["nd", "0"], r#"{"v":0}"#),
        ("U1", "dff", &["d", "clk", "q1", "qn1"], p),
        ("U2", "jkff", &["d", "clk", "nd", "s2", "r2", "q2", "qn2"], p),
        ("U3", "tff", &["d", "clk", "s3", "r3", "q3", "qn3"], p),
        ("U4", "dlatch", &["d", "clk", "q4", "qn4"], p),
        ("U5", "srlatch", &["clk", "nd", "q5", "qn5"], p),
        ("R1", "res", &["q1", "0"], r#"{"r":1000}"#),
        ("R2", "res", &["q2", "0"], r#"{"r":1000}"#),
        ("R3", "res", &["q3", "0"], r#"{"r":1000}"#),
        ("R4", "res", &["q4", "0"], r#"{"r":1000}"#),
        ("R5", "res", &["q5", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::tran(&c, 4e-6, 1e-8).unwrap();
    let vhi = 3.3 * 1000.0 / 1200.0;
    let t1 = rising_crossings(&w, "V(q1)", vhi / 2.0);
    assert_eq!(t1.len(), 1, "{t1:?}");
    assert!((t1[0] - 1.0005e-6 - 1e-7).abs() < 5e-9, "dff delay: {t1:?}");
    for q in ["q2", "q3", "q4", "q5"] {
        let t = rising_crossings(&w, &format!("V({q})"), vhi / 2.0);
        assert_eq!(t.len(), 1, "{q}: {t:?}");
        assert!((t[0] - t1[0]).abs() < 2e-9, "{q} switches with the dff: {} vs {}", t[0], t1[0]);
        assert!((wave_at(&w, &format!("V({q})"), 2e-6) - vhi).abs() < 1e-3, "{q} high level");
    }
}

#[test]
fn jk_ripple_counter_counts_up() {
    // four JK flip-flops with J = K = 1, each clocked by QN of the one before: Q3..Q0 count up once per clock
    let c = net(&[
        ("VH", "vdc", &["h", "0"], r#"{"v":5}"#),
        ("VC", "vpulse", &["clk", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":5e-6,"period":10e-6}"#),
        ("F0", "jkff", &["h", "clk", "h", "s0", "r0", "q0", "n0"], "{}"),
        ("F1", "jkff", &["h", "n0", "h", "s1", "r1", "q1", "n1"], "{}"),
        ("F2", "jkff", &["h", "n1", "h", "s2", "r2", "q2", "n2"], "{}"),
        ("F3", "jkff", &["h", "n2", "h", "s3", "r3", "q3", "n3"], "{}"),
    ]);
    let w = analysis::tran(&c, 200e-6, 1e-7).unwrap();
    for k in 0..19 {
        let t = 1e-6 + k as f64 * 10e-6 + 4e-6;
        let n: u32 = (0..4).map(|b| (level(&w, &format!("q{b}"), t) as u32) << b).sum();
        assert_eq!(n, (k as u32 + 1) % 16, "after clock {}", k + 1);
    }
}
