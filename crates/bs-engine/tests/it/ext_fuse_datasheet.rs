//! Fuses, breakers and the PPTC against published datasheets (DEVICES_EXT A8 / A9).
//!
//! References (opening-time tables and average time-current curves, read 2026-11-13):
//! - Littelfuse 0217 5x20 fast-acting (IEC 60127-2 sheet 2): 150 % >= 60 min, 210 % <= 30 min, 275 % 50 ms - 2 s,
//!   400 % 10 ms - 300 ms, 1000 % <= 20 ms; 1 A: melting I2t 1.045 A2s; average curve 1 A (digitised): 1.92 A 731 s,
//!   2.12 A 0.454 s, 2.34 A 0.301 s, 2.7 A 0.2 s, 3.09 A 0.133 s, 3.64 A 0.088 s, 5.36 A 38.7 ms, 9.68 A 11.3 ms.
//! - Littelfuse 0218 5x20 time-lag (IEC 60127-2 sheet 3): 150 % >= 60 min, 210 % <= 120 s, 275 % 600 ms - 10 s,
//!   400 % 150 ms - 3 s, 1000 % 20 ms - 300 ms; 1 A: melting I2t 6.73 A2s; average curve 1 A: 2.0 A 1402 s, 2.1 A
//!   124 s, 2.28 A 11 s, 2.57 A 2 s, 3.17 A 0.97 s.
//! - Schurter SA 5x20 super-quick-acting FF: 1.2 In >= 60 min, 2 In 10 ms - 2 s, 2.75 In 4 - 50 ms, 4 In 2 - 15 ms,
//!   10 In <= 2 ms; melting I2t at 10 In 0.07 - 0.17 In^2.
//! - IEC 60898-1 breaker: 1.13 In no trip for 1 h, 1.45 In trips within 1 h, 2.55 In 1 - 60 s (In <= 32 A).
//! - UL 248-14: 100 % carries, 135 % opens within 1 h, 200 % within 2 min (set itrip = 1.25 In for a UL fuse).
//! - Bourns MF-R050 PPTC: Ihold 0.5 A / Itrip 1.0 A at 23 C, Vmax 60 V, Rmin 0.41, Rmax 0.77, R1max 1.17 ohm, max
//!   time to trip 4.0 s at 2.5 A, tripped dissipation 0.75 W typ; derating 60 C 0.32 / 0.64 A, 85 C 0.20 / 0.40 A.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

/// Current `i` switched on at t = 1 us (vccs driven by a pulse) into the fuse; the fuse's own parameters `params`.
fn fuse_step(variant: &str, params: &str, i: f64) -> Circuit {
    let vp = format!(r#"{{"v1":0,"v2":{i},"delay":1e-6,"rise":1e-7,"width":1e9,"period":2e9}}"#);
    net_var(
        &[("VC", "vpulse", &["c", "0"], &vp), ("G1", "vccs", &["0", "a", "c", "0"], r#"{"gm":1}"#), ("X1", "fuse", &["a", "0"], params)],
        &[("X1", variant)],
    )
}

/// Blow time (s) of the fuse at a constant current, or None when it holds for `stop` seconds.
fn blow_time(variant: &str, params: &str, i: f64, stop: f64) -> Option<f64> {
    let c = fuse_step(variant, params, i);
    let w = analysis::tran(&c, stop, stop / 400.0).unwrap();
    w.diags.iter().find(|d| d.code == "W_FUSE_BLOWN").map(|d| d.time.unwrap() - 1.05e-6)
}

/// IEC / datasheet opening-time limits: (multiple of In, min s, max s); min 0 = none, max inf = must hold.
fn check_limits(name: &str, variant: &str, params: &str, irated: f64, limits: &[(f64, f64, f64)]) {
    println!("{name}: multiple | datasheet min .. max | model");
    for &(x, lo, hi) in limits {
        let i = x * irated;
        if hi.is_infinite() {
            let t = blow_time(variant, params, i, lo);
            println!("  {x:5.2} x In | holds >= {lo} s | {}", t.map_or("holds".into(), |t| format!("blew at {t:.4} s")));
            assert!(t.is_none(), "{name} at {x} In must hold {lo} s, blew at {t:?}");
        } else {
            let t = blow_time(variant, params, i, hi * 1.5 + 1e-3);
            println!("  {x:5.2} x In | {lo} .. {hi} s | {}", t.map_or("holds".into(), |t| format!("{t:.4} s")));
            let t = t.unwrap_or_else(|| panic!("{name} at {x} In did not blow within {hi} s"));
            assert!(t >= lo && t <= hi, "{name} at {x} In: blew at {t} s, datasheet {lo} .. {hi} s");
        }
    }
}

const H: f64 = 3600.0;

#[test]
fn fast_fuse_meets_iec_sheet_2() {
    // 0217 / Bel 5HF / Schurter FST family limits with the defaults (irated 1 and 3.15)
    let lim = [(1.5, H, f64::INFINITY), (2.1, 0.0, 1800.0), (2.75, 0.05, 2.0), (4.0, 0.01, 0.3), (10.0, 0.0, 0.02)];
    check_limits("fast 1 A (defaults)", "fast", r#"{"irated":1}"#, 1.0, &lim);
    check_limits("fast 3.15 A (defaults)", "fast", r#"{"irated":3.15}"#, 3.15, &lim);
    // UL 248-14 with itrip set for a UL fuse: 100 % holds, 135 % within 1 h, 200 % within 2 min
    check_limits("fast UL (itrip 1.25 In)", "fast", r#"{"irated":1,"itrip":1.25}"#, 1.0, &[(1.0, H, f64::INFINITY), (1.35, 0.0, H), (2.0, 0.0, 120.0)]);
}

#[test]
fn fast_fuse_follows_0217_curve() {
    // 0217 1 A average curve; the datasheet's melting I2t 1.045 entered, rest default
    let pts = [(2.12, 0.454), (2.34, 0.301), (2.7, 0.2), (3.09, 0.133), (3.64, 0.088), (5.36, 0.0387), (9.68, 0.0113)];
    println!("0217 1 A: I | datasheet | model");
    for (i, want) in pts {
        let t = blow_time("fast", r#"{"irated":1,"i2t":1.045}"#, i, want * 5.0).unwrap();
        println!("  {i:5.2} A | {want:.4} s | {t:.4} s");
        assert!((t / want).ln().abs() < 1.6f64.ln(), "{i} A: {t} s vs {want} s");
    }
    // the curve holds 1.6 to 1.85 In for more than 10^4 s; the old default itrip 1.5 In blew there in under a second
    assert!(blow_time("fast", r#"{"irated":1}"#, 1.85, 2.0 * H).is_none());
    assert!(blow_time("fast", r#"{"irated":1,"itrip":1.5}"#, 1.85, 2.0).is_some());
}

#[test]
fn slow_fuse_meets_iec_sheet_3_and_0218_curve() {
    let lim = [(1.5, H, f64::INFINITY), (2.1, 0.0, 120.0), (2.75, 0.6, 10.0), (4.0, 0.15, 3.0), (10.0, 0.02, 0.3)];
    check_limits("slow 1 A (defaults)", "slow", r#"{"irated":1}"#, 1.0, &lim);
    check_limits("slow 5 A (defaults)", "slow", r#"{"irated":5}"#, 5.0, &lim);
    // 0218 1 A average curve with its melting I2t 6.73 entered: within a factor 2.5 from 2.1 In up
    let pts = [(2.1, 124.0), (2.28, 11.0), (2.57, 2.0), (3.17, 0.97)];
    println!("0218 1 A: I | datasheet | model");
    for (i, want) in pts {
        let t = blow_time("slow", r#"{"irated":1,"i2t":6.73}"#, i, want * 4.0).unwrap();
        println!("  {i:5.2} A | {want:.4} s | {t:.4} s");
        assert!((t / want).ln().abs() < 2.5f64.ln(), "{i} A: {t} s vs {want} s");
    }
    // 10 In: the melting I2t (6.73 A2s at 10 A = 67 ms)
    let t = blow_time("slow", r#"{"irated":1,"i2t":6.73}"#, 10.0, 0.3).unwrap();
    println!("  10.00 A | 0.0673 s (I2t / I^2) | {t:.4} s");
    assert!((t - 0.0673).abs() < 0.1 * 0.0673, "{t}");
}

#[test]
fn veryfast_fuse_meets_schurter_sa() {
    let lim = [(1.2, H, f64::INFINITY), (2.0, 0.01, 2.0), (2.75, 0.004, 0.05), (4.0, 0.002, 0.015), (10.0, 0.0, 0.002)];
    check_limits("very fast 2 A (defaults)", "veryfast", r#"{"irated":2}"#, 2.0, &lim);
}

#[test]
fn breaker_meets_iec_60898() {
    let lim = [(1.13, H, f64::INFINITY), (1.45, 0.0, H), (2.55, 1.0, 60.0)];
    check_limits("breaker 10 A (defaults)", "breaker", r#"{"irated":10}"#, 10.0, &lim);
}

#[test]
fn ratings_warnings() {
    // vrated is an rms AC rating: a 250 VAC fuse blown on 230 VAC mains (325 V peak) is within it, on 400 VAC not
    for (vrms, warn) in [(230.0, false), (400.0, true)] {
        let vp = format!(r#"{{"amp":{},"freq":50}}"#, vrms * std::f64::consts::SQRT_2);
        let c = net_var(&[("V1", "vsin", &["a", "0"], &vp), ("X1", "fuse", &["a", "b"], r#"{"irated":1,"blown":1}"#), ("RL", "res", &["b", "0"], r#"{"r":100}"#)], &[("X1", "fast")]);
        let w = analysis::tran(&c, 0.04, 1e-4).unwrap();
        let got = w.diags.iter().any(|d| d.code == "W_RATING" && d.message.contains("peak voltage across the open fuse"));
        assert_eq!(got, warn, "{vrms} V rms: {:?}", w.diags);
    }
    // breaking capacity: a 10 A fault (5 V into 0.5 ohm, switched on at 1 ms) on a fuse rated to break 5 A
    let c = net_var(
        &[
            ("V1", "vpulse", &["a", "0"], r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-6,"width":1,"period":2}"#),
            ("X1", "fuse", &["a", "b"], r#"{"irated":1,"ibreak":5}"#),
            ("RL", "res", &["b", "0"], r#"{"r":0.1}"#),
        ],
        &[("X1", "fast")],
    );
    let w = analysis::tran(&c, 0.01, 1e-5).unwrap();
    assert!(w.diags.iter().any(|d| d.code == "W_RATING" && d.message.contains("exceeds ibreak = 5 A")), "{:?}", w.diags);
}

/// Replace fuse (the Inspector button / a click on the blown fuse) counts `replaced` up: a fuse that blew while the
/// circuit ran conducts again, cold, and blows again on the same fault after its melting time.
#[test]
fn replaced_counter_resets_live() {
    let c = net_var(&[("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("RL", "res", &["v", "a"], r#"{"r":1}"#), ("X1", "fuse", &["a", "0"], r#"{"irated":1}"#)], &[("X1", "fast")]);
    let mut l = Live::new(&c).unwrap();
    let a = l.frame().net_names.iter().position(|n| n == "a").unwrap();
    // 5 A into a cold 1 A fast fuse: closed and cold at the operating point (DEVICES_EXT A8), blown after its melting time
    l.advance(0.1, 1e9);
    assert!(l.frame().node_v[a] > 4.99, "{}", l.frame().node_v[a]);
    l.set_param("X1", "replaced", 1.0).unwrap();
    l.advance(1e-3, 1e9);
    assert!(l.frame().node_v[a] < 0.5, "conducts after Replace: {}", l.frame().node_v[a]);
    // melting time at ~5 A: -tau ln(1 - itrip^2 / i^2), tau = 0.7 / 1.9^2
    l.advance(0.1, 1e9);
    assert!(l.frame().node_v[a] > 4.99, "blew again: {}", l.frame().node_v[a]);
}

/// The point at which a blown fuse is replaced was solved with the fuse open: its current there is the open current,
/// not the open fuse's voltage times the new element's conductance (0.6.1 integration: the first frame after Replace
/// read 120 A on a 12 V, 0.5 Ohm supply, with the series resistor at 12 nA).
#[test]
fn replace_point_reads_the_series_current() {
    let c = net_var(&[("V1", "vdc", &["v", "0"], r#"{"v":12}"#), ("RS", "res", &["v", "a"], r#"{"r":0.5}"#), ("X1", "fuse", &["a", "0"], r#"{"irated":1}"#)], &[("X1", "fast")]);
    let ids: Vec<&str> = c.parts.iter().map(|p| p.id.as_str()).collect();
    let (x, rs) = (ids.iter().position(|i| *i == "X1").unwrap(), ids.iter().position(|i| *i == "RS").unwrap());
    let mut l = Live::new(&c).unwrap();
    l.advance(0.01, 1e9);
    assert_eq!(l.frame().extra.get(x).and_then(|e| e.iter().zip(&l.frame().extra_names[x]).find(|(_, n)| *n == "blown").map(|(v, _)| *v)), Some(1.0));
    l.set_param("X1", "replaced", 1.0).unwrap();
    for k in 0..40 {
        l.advance(1e-9, 1e9);
        let f = l.frame();
        let (ix, ir) = (f.pin_i[x][0], f.pin_i[rs][0]);
        assert!(ix.abs() <= 24.0 + 1e-6, "I(X1) = {ix} A at t = {} (at most 12 V / 0.5 Ohm)", f.t);
        if k == 0 {
            // the replace point itself: the series resistor's current
            assert!((ix - ir).abs() <= 1e-6 * ir.abs().max(1.0), "series branch at the replace point: I(X1) = {ix}, I(RS) = {ir}");
        }
    }
    assert!(l.frame().pin_i[x][0] > 15.0, "conducts after Replace: {}", l.frame().pin_i[x][0]);
}

/// Bourns MF-R050 against the PPTC model (the part's datasheet values entered): resistance, hold, trip time, tripped
/// dissipation and trickle current, derating, reset. Prints the table for the report.
#[test]
fn pptc_against_mf_r050() {
    // t_trip: the typical curve's 2.15 s at 2.5 A (the table's 4.0 s is the maximum)
    let pp = r#"{"ihold":0.5,"itrip":1.0,"r_min":0.41,"rmax":0.77,"r1max":1.17,"t_trip":2.15,"i_ttrip":2.5,"vmax":60}"#;
    let with_amb = |amb: f64| pp.replace("\"vmax\":60", &format!("\"vmax\":60,\"t_amb\":{amb}"));
    // initial resistance at a small current
    let op = analysis::op(&net(&[("I1", "idc", &["a", "0"], r#"{"i":0.01}"#), ("X1", "pptc", &["a", "0"], pp)])).unwrap();
    let r0 = v(&op, "a") / 0.01;
    println!("MF-R050 | datasheet | model");
    println!("  initial R | 0.41 .. 0.77 ohm | {r0:.3} ohm");
    // steady state through a current source: holds or trips
    let state = |i: f64, amb: f64| {
        // a 60 V (vmax) supply through the resistance that sets i into a cold part
        let rp = format!(r#"{{"r":{}}}"#, 60.0 / i);
        let op = analysis::op(&net(&[("V1", "vdc", &["v", "0"], r#"{"v":60}"#), ("RL", "res", &["v", "a"], &rp), ("X1", "pptc", &["a", "0"], &with_amb(amb))])).unwrap();
        let va = v(&op, "a");
        va / ((60.0 - va) / (60.0 / i))
    };
    for (amb, ih, it) in [(23.0, 0.5, 1.0), (60.0, 0.32, 0.64), (85.0, 0.20, 0.40), (-40.0, 0.78, 1.56)] {
        let (rh, rt) = (state(ih, amb), state(it, amb));
        println!("  {amb} C: hold {ih} A -> R {rh:.3} ohm ({}), trip {it} A -> R {rt:.3} ohm ({})", if rh < 5.0 { "holds" } else { "tripped" }, if rt > 5.0 { "tripped" } else { "holds" });
    }
    // time to trip at 2.5 A from a 30 V supply through a series resistance (trip = current below 10 % of 2.5 A)
    let vs = 30.0;
    let rs = vs / 2.5 - 0.59;
    let vp = format!(r#"{{"v1":0,"v2":{vs},"delay":1e-3,"rise":1e-6,"width":1e9,"period":2e9}}"#);
    let rp = format!(r#"{{"r":{rs}}}"#);
    let c = net(&[("V1", "vpulse", &["v", "0"], &vp), ("RL", "res", &["v", "a"], &rp), ("X1", "pptc", &["a", "0"], pp)]);
    let w = analysis::tran(&c, 20.0, 5e-3).unwrap();
    let ia: Vec<f64> = wave(&w, "V(a)").iter().zip(wave(&w, "V(v)")).map(|(a, b)| (b - a) / rs).collect();
    let k = ia.iter().zip(&w.t).position(|(&i, &t)| t > 2e-3 && i < 0.25).expect("trips");
    let tt = w.t[k] - 1e-3;
    let n = ia.len() - 1;
    let (it, vt) = (ia[n], wave(&w, "V(a)")[n]);
    println!("  time to trip at 2.5 A | 2.15 s typ, <= 4.0 s max | {tt:.3} s");
    println!("  tripped at 30 V | Pd 0.75 W typ, trickle {:.1} mA | Pd {:.3} W, trickle {:.1} mA", 0.75 / 30.0 * 1e3, it * vt, it * 1e3);
    assert!(tt > 0.0 && tt <= 4.0 && (tt / 2.15).ln().abs() < 1.1f64.ln(), "time to trip {tt}");
    // the typical time-to-trip curve (digitised): 1.93 A 4.39 s, 3.61 A 0.778 s, 6.75 A 0.142 s. The datasheet curve falls as
    // about I^-2.7 (a hot zone forms), faster than the I^-2 of one heat capacity: the model scales the heating power above
    // the calibration current (thermal.rs hot_zone), so every point is within 25 % (0.6.1: 2.3 times too slow at 6.75 A)
    let trip_at = |i: f64, stop: f64| {
        let rs = 30.0 / i - 0.59;
        let rp = format!(r#"{{"r":{rs}}}"#);
        let c = net(&[("V1", "vpulse", &["v", "0"], &vp), ("RL", "res", &["v", "a"], &rp), ("X1", "pptc", &["a", "0"], pp)]);
        let w = analysis::tran(&c, stop, stop / 4000.0).unwrap();
        let ia: Vec<f64> = wave(&w, "V(a)").iter().zip(wave(&w, "V(v)")).map(|(a, b)| (b - a) / rs).collect();
        ia.iter().zip(&w.t).position(|(&x, &t)| t > 2e-3 && x < 0.1 * i).map(|k| w.t[k] - 1e-3)
    };
    for (i, typ) in [(1.93, 4.39), (2.5, 2.15), (3.61, 0.778), (6.75, 0.142)] {
        let t = trip_at(i, typ * 5.0).unwrap_or(f64::INFINITY);
        println!("  time to trip at {i} A | {typ} s typ | {t:.3} s");
        assert!((t / typ).ln().abs() < 1.25f64.ln(), "{i} A: {t} s vs {typ} s");
    }
    // tripped dissipation within 25 % of the 0.75 W typical
    assert!((it * vt - 0.75).abs() < 0.25 * 0.75, "Pd {}", it * vt);
    assert!((0.41..=0.77).contains(&r0), "initial R {r0}");
    // hold and trip at the derating table's temperatures (ihold / itrip are 25 C values: the part derates)
    for (amb, ih, it) in [(23.0, 0.5, 1.0), (60.0, 0.32, 0.64), (85.0, 0.20, 0.40), (-40.0, 0.78, 1.56)] {
        assert!(state(ih, amb) < 5.0 && state(it, amb) > 5.0, "{amb} C");
    }
    // trip, remove the fault after 10 s, cool for 10 min: R at 25 C (10 mA sense) rose but stays under R1max
    let c = net(&[
        ("V1", "vpulse", &["v", "0"], r#"{"v1":0,"v2":30,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":10,"period":1e9}"#),
        ("RL", "res", &["v", "a"], &rp),
        ("I1", "idc", &["0", "a"], r#"{"i":0.01}"#),
        ("X1", "pptc", &["a", "0"], pp),
    ]);
    let w = analysis::tran(&c, 610.0, 0.05).unwrap();
    let va = wave(&w, "V(a)").last().unwrap().abs();
    // 10 mA splits between the part and RL (11.4 ohm) to the grounded source
    let r_after = 1.0 / (0.01 / va - 1.0 / rs);
    println!("  R 10 min after a trip | <= 1.17 ohm (R1max, 1 h) | {r_after:.3} ohm");
    assert!(r_after > r0 && r_after <= 1.17, "{r_after}");
}

/// The ngspice deck carries a fuse / PPTC as the resistance it starts with (it was left out, which opened the
/// circuit there: V(VLOAD) 0 V in ngspice against 11.7 V in the built-in engine for fuse-blow-on-short).
#[test]
fn fuse_and_pptc_export_as_resistors() {
    let json = r#"{"bsc":1,"name":"t","parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":12}},
      {"id":"F1","type":"fuse","variant":"fast","pins":[[0,0],[4,0]],"p":{"irated":2}},
      {"id":"F2","type":"fuse","variant":"slow","pins":[[4,0],[8,0]],"p":{"irated":1,"blown":1}},
      {"id":"F3","type":"fuse","pins":[[8,0],[12,0]],"p":{}},
      {"id":"P1","type":"pptc","pins":[[12,0],[16,0]],"p":{"r_min":0.41,"rmax":0.77}},
      {"id":"R1","type":"res","pins":[[16,0],[16,4]],"p":{"r":10}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],
      "wires":[[0,4,16,4]]}"#;
    let c = bs_engine::parse(json).unwrap();
    let s = bs_engine::export::to_spice_deck(&c, &[".op"]);
    assert!(!s.contains("not exported"), "{s}");
    let line = |id: &str| s.lines().find(|l| l.starts_with(id)).unwrap_or_else(|| panic!("{id}: {s}")).to_string();
    let val = |id: &str| line(id).split_whitespace().last().unwrap().parse::<f64>().unwrap();
    assert!((val("RF1") - 0.1 / 2f64.powf(1.3)).abs() < 1e-9, "{}", line("RF1"));
    assert_eq!(val("RF2"), 1e9);
    assert_eq!(val("RF3"), 0.01);
    assert!((val("RP1") - 0.59).abs() < 1e-12, "{}", line("RP1"));
}
