//! Isolating parts have two grounds (0.7.1): the isolated DC/DC (`reg` kind `iso`, pins in, out, gnd, gnd2) and the
//! isolated gate driver (`gatedrv` variant `isolated`, pins IN, VDD1, GND1, OUT, GND2, VDD2). The output side is
//! referenced to its own ground and the two grounds are joined only by the part's barrier, r_iso in parallel with c_iso.
//! The older forms (a 3-pin iso, a 4-pin isolated driver) keep one ground and simulate as before.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

type P<'a> = (&'a str, &'a str, &'a [&'a str], &'a str);

/// relative closeness (the barrier currents are microamps: `close` has an absolute floor of `tol`)
fn rel(a: f64, b: f64, tol: f64) -> bool {
    (a - b).abs() <= tol * b.abs()
}

/// Parts on named nets plus isolated ground symbols `(id, domain, net)` (as tests/iso_ground.rs).
fn iso(parts: &[P], grounds: &[(&str, &str, &str)]) -> Result<Circuit, Vec<Diag>> {
    let mut labels = Vec::new();
    let mut ps = Vec::new();
    let mut wires = Vec::new();
    let mut first: Vec<(String, [i32; 2])> = Vec::new();
    let mut x = 0;
    for (id, ty, pins, p) in parts {
        let mut pp = Vec::new();
        for pn in pins.iter() {
            x += 1;
            let pt = [x * 2, 0];
            pp.push(format!("[{},{}]", pt[0], pt[1]));
            labels.push(format!(r#"{{"name":"{pn}","at":[{},{}]}}"#, pt[0], pt[1]));
            if !first.iter().any(|(n, _)| n == pn) {
                first.push((pn.to_string(), pt));
            }
        }
        ps.push(format!(r#"{{"id":"{id}","type":"{ty}","pins":[{}],"p":{}}}"#, pp.join(","), if p.is_empty() { "{}" } else { p }));
    }
    for (k, (id, dom, net)) in grounds.iter().enumerate() {
        let at = first.iter().find(|(n, _)| n == net).map(|(_, a)| *a).unwrap_or_else(|| panic!("no net {net}"));
        let g = [at[0], 10 + 2 * k as i32];
        wires.push(format!("[{},{},{},{}]", at[0], at[1], g[0], g[1]));
        ps.push(format!(r#"{{"id":"{id}","type":"gnd","pins":[[{},{}]],"p":{{"net":"{dom}"}}}}"#, g[0], g[1]));
    }
    load(&format!(r#"{{"bsc":1,"name":"t","parts":[{}],"wires":[{}],"labels":[{}]}}"#, ps.join(","), wires.join(","), labels.join(",")))
}

fn pin_i(op: &OpResult, id: &str, k: usize) -> f64 {
    let i = op.part_ids.iter().position(|p| p == id).unwrap_or_else(|| panic!("no part {id}"));
    op.pin_i[i][k]
}

/// 12 V in on the main ground, the output side on node `iso` held `vcm` above it by a source, 10 ohm load.
fn dcdc(vcm: &str, extra: &str) -> Vec<P<'static>> {
    let p: &'static str = Box::leak(format!(r#"{{"kind":"iso","vset":5,"eff":0.9,"rout":0.05,"ilim":100,"iq":1e-3{extra}}}"#).into_boxed_str());
    let vcm: &'static str = Box::leak(vcm.to_string().into_boxed_str());
    vec![
        ("VIN", "vdc", &["vin", "0"], r#"{"v":12}"#),
        ("U1", "reg", &["vin", "out", "0", "iso"], p),
        ("RL", "res", &["out", "iso"], r#"{"r":10}"#),
        ("VCM", "vdc", &["iso", "0"], vcm),
    ]
}

#[test]
fn iso_dcdc_output_is_referenced_to_gnd2() {
    // 1 kV common mode between the two grounds: the output is still 5 V against GND2
    let c = net(&dcdc(r#"{"v":1000}"#, ""));
    let op = analysis::op(&c).unwrap();
    let vout = v(&op, "out") - v(&op, "iso");
    // 5 V behind 0.05 ohm into 10 ohm
    let want = 5.0 * 10.0 / 10.05;
    assert!(close(vout, want, 1e-6), "Vout - GND2 {vout}, want {want}");
    // the input draws Pout / (eff Vin) + Iq from the 12 V side
    let pout = want * want / 10.0;
    let iin = pin_i(&op, "U1", 0);
    assert!(close(iin, pout / (0.9 * 12.0) + 1e-3, 1e-4), "input current {iin}");
    // the input current returns through GND1, the output current through GND2, and between them only the barrier:
    // 1000 V / 1 GOhm = 1 uA flows from the CM source into GND2 and out of GND1
    let (ig1, ig2) = (pin_i(&op, "U1", 2), pin_i(&op, "U1", 3));
    assert!((ig1 + iin + 1e-6).abs() < 1e-12, "GND1 current {ig1}, input {iin}");
    let iout = -pin_i(&op, "U1", 1);
    assert!(close(iout, want / 10.0, 1e-6), "output current {iout}");
    assert!((ig2 - iout - 1e-6).abs() < 1e-12, "GND2 current {ig2}");
    // KCL at the part
    let s: f64 = (0..4).map(|k| pin_i(&op, "U1", k)).sum();
    assert!(s.abs() < 1e-9, "pin currents sum {s}");
}

#[test]
fn iso_dcdc_barrier_leakage_is_r_iso() {
    // the CM source carries the whole barrier current (the load returns to GND2): 1000 V / r_iso
    for (r, extra) in [(1e9, ""), (2e8, r#","r_iso":2e8"#)] {
        let c = net(&dcdc(r#"{"v":1000}"#, extra));
        let op = analysis::op(&c).unwrap();
        let i = pin_i(&op, "VCM", 0);
        assert!(rel(i.abs(), 1000.0 / r, 1e-4), "r_iso {r}: CM current {i}");
    }
}

#[test]
fn iso_dcdc_barrier_capacitance_carries_cm_ac() {
    // 100 V at 1 kHz common mode: |I| = V sqrt(1/R^2 + (2 pi f C)^2), 10 pF -> 6.2840 uA peak
    let c = net(&dcdc(r#"{"amp":100,"freq":1000}"#, "").into_iter().map(|p| if p.0 == "VCM" { ("VCM", "vsin", p.2, p.3) } else { p }).collect::<Vec<_>>());
    let w = analysis::tran(&c, 3e-3, 2e-6).unwrap();
    let t = &w.t;
    let i = wave(&w, "I(VCM)");
    let pk = t.iter().zip(i).filter(|(t, _)| **t > 1e-3).map(|(_, x)| x.abs()).fold(0.0, f64::max);
    let want = 100.0 * ((1e-9f64).powi(2) + (2.0 * std::f64::consts::PI * 1e3 * 1e-11f64).powi(2)).sqrt();
    assert!(rel(pk, want, 0.01), "CM current peak {pk}, want {want}");
    // the output against GND2 does not move with the common mode
    let (o, g) = (wave(&w, "V(out)"), wave(&w, "V(iso)"));
    let dev = t.iter().enumerate().filter(|(_, t)| **t > 1e-3).map(|(k, _)| (o[k] - g[k] - 5.0 * 10.0 / 10.05).abs()).fold(0.0, f64::max);
    assert!(dev < 1e-3, "Vout - GND2 moves by {dev}");
}

#[test]
fn iso_dcdc_on_an_isolated_ground_floats_at_the_barrier() {
    // output side on its own ground ISO1 (rule 3a) and nothing else: no warning, the output is 5 V against ISO1 and
    // ISO1 sits at 0 V against GND (the two barriers in parallel carry no current)
    let parts: Vec<P> = vec![
        ("VIN", "vdc", &["vin", "0"], r#"{"v":12}"#),
        ("U1", "reg", &["vin", "out", "0", "sec"], r#"{"kind":"iso","vset":5,"ilim":100}"#),
        ("RL", "res", &["out", "sec"], r#"{"r":100}"#),
    ];
    let c = iso(&parts, &[("G2", "ISO1", "sec")]).unwrap();
    assert!(!c.diags.iter().any(|d| d.code.contains("FLOAT") || d.code == codes::W_ISO_TIED), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    let vout = v(&op, "out") - v(&op, "ISO1");
    assert!(close(vout, 5.0 * 100.0 / 100.05, 1e-6), "Vout {vout}");
    assert!(v(&op, "ISO1").abs() < 1e-6, "ISO1 against GND {}", v(&op, "ISO1"));
}

#[test]
fn legacy_three_pin_iso_keeps_one_ground() {
    // a file from before 0.7.1: in, out, gnd, the output returns through gnd as before
    let c = net(&[("VIN", "vdc", &["vin", "0"], r#"{"v":12}"#), ("U1", "reg", &["vin", "out", "0"], r#"{"kind":"iso","vset":5,"ilim":100}"#), ("RL", "res", &["out", "0"], r#"{"r":10}"#)]);
    assert!(c.diags.iter().all(|d| d.code != codes::E_MODEL), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "out"), 5.0 * 10.0 / 10.05, 1e-6));
    let s: f64 = (0..3).map(|k| pin_i(&op, "U1", k)).sum();
    assert!(s.abs() < 1e-12);
    // the four-pin form with GND2 wired to GND gives the same output (no barrier current, it is shorted)
    let c4 = net(&[("VIN", "vdc", &["vin", "0"], r#"{"v":12}"#), ("U1", "reg", &["vin", "out", "0", "0"], r#"{"kind":"iso","vset":5,"ilim":100}"#), ("RL", "res", &["out", "0"], r#"{"r":10}"#)]);
    let op4 = analysis::op(&c4).unwrap();
    assert!(close(v(&op4, "out"), v(&op, "out"), 1e-12), "{} vs {}", v(&op4, "out"), v(&op, "out"));
}

#[test]
fn iso_dcdc_export_writes_the_barrier_and_references_gnd2() {
    let c = net(&dcdc(r#"{"v":1000}"#, r#","c_iso":2.2e-11"#));
    let s = export::to_spice(&c);
    let bar: Vec<&str> = s.lines().filter(|l| l.contains("U1_ISO")).collect();
    assert_eq!(bar.len(), 2, "{s}");
    assert!(bar.iter().any(|l| l.starts_with('R') && l.ends_with(" 1e9") || l.ends_with(" 1000000000")), "{bar:?}");
    assert!(bar.iter().any(|l| l.starts_with('C')), "{bar:?}");
    // the output voltage B source is against GND2 (net iso), the output current returns into it
    let vo = s.lines().find(|l| l.contains("_vo 0 V =")).unwrap();
    assert!(vo.contains("V(iso)"), "{vo}");
    // the three-pin form exports no barrier
    let c3 = net(&[("VIN", "vdc", &["vin", "0"], r#"{"v":12}"#), ("U1", "reg", &["vin", "out", "0"], r#"{"kind":"iso","vset":5,"ilim":100}"#), ("RL", "res", &["out", "0"], r#"{"r":10}"#)]);
    assert!(!export::to_spice(&c3).contains("U1_ISO"));
}

#[test]
fn isolated_gate_driver_output_rides_on_gnd2() {
    // input side 5 V on GND, output side 15 V on GND2, GND2 at 400 V (a high-side switch node): OUT - GND2 follows IN
    let parts: Vec<P> = vec![
        ("V1", "vdc", &["vdd1", "0"], r#"{"v":5}"#),
        ("VI", "vpulse", &["in", "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-8,"fall":1e-8,"width":2e-6,"period":5e-6}"#),
        ("U1", "gatedrv:isolated", &["in", "vdd1", "0", "out", "sw", "vdd2"], "{}"),
        ("V2", "vdc", &["vdd2", "sw"], r#"{"v":15}"#),
        ("VSW", "vdc", &["sw", "0"], r#"{"v":400}"#),
        ("CG", "cap", &["out", "sw"], r#"{"c":1e-9}"#),
    ];
    let c = net(&parts);
    assert!(c.diags.iter().all(|d| d.code != codes::E_MODEL && d.code != codes::E_PARAM), "{:#?}", c.diags);
    let w = analysis::tran(&c, 6e-6, 1e-8).unwrap();
    let og = |t: f64| wave_at(&w, "V(out)", t) - wave_at(&w, "V(sw)", t);
    assert!(og(0.5e-6).abs() < 0.05, "off {}", og(0.5e-6));
    assert!(og(2.5e-6) > 14.5, "on {}", og(2.5e-6));
    // the barrier: 400 V / 1e12 ohm = 0.4 nA through the 400 V source, beside the 15 V supply's own current
    let op = analysis::op(&c).unwrap();
    // the input side's pins together pass the barrier current out through GND1
    let ib = pin_i(&op, "U1", 0) + pin_i(&op, "U1", 1) + pin_i(&op, "U1", 2);
    assert!(rel(-ib, 400.0 / 1e12, 1e-3), "barrier current at GND1 {ib}");
}

#[test]
fn legacy_four_pin_isolated_driver_is_the_low_side_one() {
    let parts: Vec<P> = vec![
        ("VD", "vdc", &["vdd", "0"], r#"{"v":12}"#),
        ("VI", "vdc", &["in", "0"], r#"{"v":5}"#),
        ("U1", "gatedrv:isolated", &["in", "vdd", "0", "g"], "{}"),
        ("RG", "res", &["g", "0"], r#"{"r":1000}"#),
    ];
    let op = analysis::op(&net(&parts)).unwrap();
    assert!(v(&op, "g") > 11.5, "{}", v(&op, "g"));
}
