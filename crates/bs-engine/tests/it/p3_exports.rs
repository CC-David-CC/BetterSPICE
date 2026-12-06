//! 0.7.0: the datasheet curves of the VDMOS (Rds(on) against temperature, gate charge) fitted to the model's own parameters,
//! and the ngspice export of the comparator, the 555 / 556, the power blocks and the extension networks. The expected numbers
//! are hand calculations written next to each check; the proof that ngspice gives the same waveforms is the verification
//! suite (`bspice verify verification/params`, the p3_* circuits).
use crate::common;
use bs_engine::*;
use common::*;

fn deck(parts: &[(&str, &str, &[&str], &str)]) -> String {
    bs_engine::export::to_spice(&net(parts))
}

fn card_value(s: &str, key: &str) -> f64 {
    let k = format!("{key}=");
    let at = s.find(&k).unwrap_or_else(|| panic!("no {key} in {s}")) + k.len();
    let end = s[at..].find(|c: char| c == ' ' || c == ')').unwrap() + at;
    s[at..end].parse().unwrap()
}

// ------------------------------------------------------------------------------------------------ Rds(on) against temperature

const RDS_CURVE: &str = "[[-50,0.65],[0,0.82],[25,1.0],[50,1.22],[75,1.46],[100,1.72],[125,1.99],[150,2.27]]";

fn rds_at(t: f64, extra: &str) -> f64 {
    // 5 A into the drain at 10 V gate: the drain voltage over 5 A is the on-resistance at that current
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044,"vgs_rds":10,"tnom":25,"temp":{t}{extra}}}"#);
    let op = analysis::op(&net(&[("M1", "nmos", &["d", "g", "0"], &p), ("V1", "vdc", &["g", "0"], r#"{"v":10}"#), ("I1", "idc", &["d", "0"], r#"{"i":5}"#)])).unwrap();
    v(&op, "d") / 5.0
}

#[test]
fn rds_on_follows_the_entered_curve_within_five_percent() {
    let curve = format!(r#","rds_t":{RDS_CURVE}"#);
    let r25 = rds_at(25.0, &curve);
    // the model's own Rds(on) at 25 C is the datasheet figure (the existing rdson solve, finite drain voltage included)
    assert!((r25 - 0.044).abs() < 0.0006, "{r25}");
    let pts = [(-50.0, 0.65), (0.0, 0.82), (25.0, 1.0), (50.0, 1.22), (75.0, 1.46), (100.0, 1.72), (125.0, 1.99), (150.0, 2.27)];
    let mut worst: f64 = 0.0;
    for (t, ratio) in pts {
        let r = rds_at(t, &curve);
        let err = r / (r25 * ratio) - 1.0;
        worst = worst.max(err.abs());
        assert!(err.abs() < 0.05, "{t} C: {r} against {} ({:.2} %)", r25 * ratio, 100.0 * err);
    }
    // the stated error of the fit: a quadratic through a curve that is nearly a straight line
    assert!(worst > 0.0 && worst < 0.05);
    // without the curve the part has no temperature slope of its own in RD: the old arithmetic (the temperature moves only the channel)
    let plain = rds_at(150.0, "");
    assert!(plain < r25 * 2.0, "{plain}");
}

#[test]
fn rds_on_curve_half_goes_into_the_drain_resistance_and_given_parameters_win() {
    let curve = format!(r#","rds_t":{RDS_CURVE}"#);
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044{curve}}}"#);
    let d = deck(&[("M1", "nmos", &["d", "g", "0"], &p)]);
    // RD = (rdson - rs) / 2 = 22 mohm
    assert!((card_value(&d, "RD") - 0.022).abs() < 1e-12, "{d}");
    assert!(card_value(&d, "TRD1") != 0.0);
    // the ratio at 150 C: the sum of the three temperature laws reproduces 2.27 (checked by the simulation above); TRD2 is not zero
    assert!(card_value(&d, "TRD2") != 0.0);
    // an RD of the part's own stays and gets the fit
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044,"rd":0.03{curve}}}"#);
    assert!((card_value(&deck(&[("M1", "nmos", &["d", "g", "0"], &p)]), "RD") - 0.03).abs() < 1e-12);
    // TRD1 / TRD2 / TEXP0 given by the part: no fit
    for given in [r#","trd1":0.004"#, r#","texp0":1.5"#] {
        let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044{given}{curve}}}"#);
        let d = deck(&[("M1", "nmos", &["d", "g", "0"], &p)]);
        if given.contains("trd1") {
            assert!((card_value(&d, "TRD1") - 0.004).abs() < 1e-15 && card_value(&d, "TRD2") == 0.0, "{d}");
            assert!(card_value(&d, "RD") == 0.0, "{d}");
        } else {
            assert!(d.contains("TEXP0=1.5") && card_value(&d, "TRD1") == 0.0, "{d}");
        }
    }
    // no curve, no change: the card of a part with the datasheet figure only
    let d = deck(&[("M1", "nmos", &["d", "g", "0"], r#"{"vdmos":1,"vto":4.0,"rdson":0.044}"#)]);
    assert!(card_value(&d, "RD") == 0.0 && card_value(&d, "TRD1") == 0.0 && card_value(&d, "TRD2") == 0.0);
}

// ------------------------------------------------------------------------------------------------ gate charge

const QG: &str = "[[0,0],[8e-9,3.0],[14e-9,5.2],[35e-9,5.4],[71e-9,10.0]]";

fn qg_run() -> Waves {
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044,"kp":19,"qg":{QG},"qg_vds":80,"qg_id":16,"crss":8e-11,"rg":0}}"#);
    let c = net(&[
        ("M1", "nmos", &["d", "g", "0"], &p),
        ("V1", "vdc", &["vd", "0"], r#"{"v":80}"#),
        ("RLD", "res", &["vd", "d"], r#"{"r":4.9}"#),
        ("I1", "ifunc", &["g", "0"], r#"{"wave":"square","freq":100,"ipp":0.001,"levels":"from0","duty":0.5,"delay":1e-7,"rise":1e-9,"fall":1e-9}"#),
        ("RG1", "res", &["g", "0"], r#"{"r":1e9}"#),
    ]);
    analysis::tran(&c, 8e-5, 5e-8).unwrap()
}

#[test]
fn gate_charge_fit_reproduces_the_entered_chart() {
    // hand calculation of the fitted capacitances: the first slope of the chart is Cgs + Cgdmin = 14 nC / 5.2 V
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"rdson":0.044,"kp":19,"qg":{QG},"qg_vds":80,"qg_id":16,"crss":8e-11}}"#);
    let d = deck(&[("M1", "nmos", &["d", "g", "0"], &p)]);
    let (cgs, cmin, cmax) = (card_value(&d, "CGS"), card_value(&d, "CGDMIN"), card_value(&d, "CGDMAX"));
    assert!((cmin - 8e-11).abs() < 1e-18, "crss is CGDMIN");
    assert!((cgs + cmin - 14e-9 / 5.2).abs() < 1e-15, "{cgs} + {cmin}");
    assert!(cmax > cgs && cmax < 1e-8, "{cmax}");
    // the simulated chart (1 mA into the gate, 80 V and about 16 A): Vgs at the charge of every entered point
    let w = qg_run();
    let vgs_at = |q: f64| wave_at(&w, "V(g)", 1e-7 + q / 1e-3);
    let mut worst: f64 = 0.0;
    for (q, vg) in [(8e-9, 3.0), (14e-9, 5.2), (35e-9, 5.4), (71e-9, 10.0)] {
        let e = (vgs_at(q) - vg).abs();
        worst = worst.max(e);
    }
    // stated error: within 0.6 V (6 % of the 10 V end point) at every entered point; the plateau sits at 5.3 V within 0.15 V
    assert!(worst < 0.6, "{worst}");
    assert!((vgs_at(25e-9) - 5.3).abs() < 0.15, "{}", vgs_at(25e-9));
    // and the drain falls during the plateau: 80 V before, nearly 0 after
    assert!(wave_at(&w, "V(d)", 1e-7 + 8e-9 / 1e-3) > 79.0);
    assert!(wave_at(&w, "V(d)", 1e-7 + 60e-9 / 1e-3) < 1.0);
}

#[test]
fn gate_charge_chart_with_given_capacitances_or_no_plateau_is_left_alone() {
    // CGS given: no fit
    let p = format!(r#"{{"vdmos":1,"vto":4.0,"kp":19,"qg":{QG},"cgs":1e-9}}"#);
    let d = deck(&[("M1", "nmos", &["d", "g", "0"], &p)]);
    assert!((card_value(&d, "CGS") - 1e-9).abs() < 1e-18 && card_value(&d, "CGDMAX") == 2e-9);
    // a chart with no flat run: no fit, the model defaults
    let p = r#"{"vdmos":1,"vto":4.0,"kp":19,"qg":[[0,0],[10e-9,3],[20e-9,6],[30e-9,9]]}"#;
    let d = deck(&[("M1", "nmos", &["d", "g", "0"], p)]);
    assert!((card_value(&d, "CGS") - 1.4e-9).abs() < 1e-18);
}

// ------------------------------------------------------------------------------------------------ export cards

#[test]
fn comparator_exports_its_latch_thresholds_edges_and_output_stage() {
    let d = deck(&[
        ("U1", "comparator", &["ip", "in", "out", "vcc", "0"], r#"{"hyst":0.2,"vos":0.01,"tpd":1e-7,"tpd_f":2e-7,"rout":10,"iq":1e-4}"#),
        ("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#),
    ]);
    assert!(!d.contains("not exported"), "{d}");
    // set above +h/2 = 0.1 V, reset at or below -h/2 on the difference plus the offset
    assert!(d.contains("V(ip) - V(in) + 1e-2") && d.contains("V(au1_vd) - 1e-1") && d.contains("(-1e-1) - V(au1_vd)"), "{d}");
    // rising edge 1e-7, falling 2e-7, output behind 10 ohm
    assert!(d.contains("t_rise=1e-7 t_fall=2e-7") && d.contains("RU1_O au1_oi out 1e1"), "{d}");
    // the latch starts low
    assert!(d.contains("ic=0"));
    // open drain: a conductance to the negative supply, no source
    let od = deck(&[("U1", "comparator", &["ip", "in", "out", "vcc", "0"], r#"{"opendrain":1,"ib":1e-6}"#)]);
    assert!(od.contains("BU1_O out 0 I =") && od.contains("BU1_IBP ip 0 I = 1e-6"), "{od}");
    // the delay curve is the one thing it says it leaves out
    let tp = deck(&[("U1", "comparator", &["ip", "in", "out", "vcc", "0"], r#"{"tpd_od":[[1e-3,8e-7],[1e-1,1e-7]]}"#)]);
    assert!(tp.contains("tpd_od) is not exported"), "{tp}");
}

#[test]
fn timers_export_the_divider_latch_and_both_halves_of_a_556() {
    let pins = ["0", "tr", "out", "vcc", "ct", "th", "dis", "vcc"];
    let d = deck(&[("U1", "timer555", &pins, r#"{"rdiv":4000,"kthr":0.9,"ktrig":0.6,"vreset":0.5,"tpd":5e-6}"#)]);
    assert!(!d.contains("not exported"), "{d}");
    assert!(d.contains("RU1_R1 vcc ct 4e3") && d.contains("t_rise=5e-6 t_fall=5e-6"), "{d}");
    // trigger below 0.6 x control, threshold above 0.9 x control, reset below 0.5 V
    assert!(d.contains("6e-1*(V(ct) - 0) - (V(tr) - 0)") && d.contains("- 9e-1*(V(ct) - 0)") && d.contains("5e-1 - (V(vcc) - 0)"), "{d}");
    let pins6 = ["d1", "th1", "c1", "r1", "o1", "t1", "0", "t2", "o2", "r2", "c2", "th2", "d2", "vcc"];
    let d = deck(&[("U1", "timer556", &pins6, "{}")]);
    assert!(d.contains("U1_1 (555)") && d.contains("U1_2 (555)"), "{d}");
}

#[test]
fn power_blocks_and_the_ldo_export_without_the_not_exported_comment() {
    let d = deck(&[("U1", "reg", &["vin", "out", "0"], r#"{"kind":"buck","vset":3.3,"eff":0.9,"fsw":5e5}"#)]);
    assert!(d.contains("(reg, buck)") && d.contains("the switching ripple is not exported") && !d.contains("approximate-class"), "{d}");
    let d = deck(&[("U1", "reg", &["vin", "out", "0"], r#"{"kind":"ldo","vset":3.3,"fu":1e6,"tss":1e-4,"ifold":0.05}"#)]);
    assert!(d.contains("RU1_P1") && d.contains("RU1_P2") && d.contains("time < 1e-30"), "{d}");
    let d = deck(&[("U1", "ldo", &["vin", "0", "out"], r#"{"vset":3.3}"#)]);
    assert!(d.contains("(ldo, fixed3)") && d.contains("BU1_OUT out 0 I"), "{d}");
}

#[test]
fn extension_networks_export_element_for_element() {
    // supercapacitor: ESR 0.2 + 0.5 F, slow branch 2 ohm + 0.1 F, leakage 10 k
    let d2 = {
        let c = net_var(&[("C1", "cap", &["a", "0"], r#"{"c":0.5,"esr":0.2,"r2":2,"c2":0.1,"rleak":1e4}"#), ("V9", "vdc", &["a", "0"], r#"{"v":1}"#)], &[("C1", "supercap")]);
        bs_engine::export::to_spice(&c)
    };
    assert!(d2.contains("RC1_ESR a xc1_esr 2e-1") && d2.contains("RC1_R2 a xc1_slow 2e0") && d2.contains("C1_C2 xc1_slow 0 1e-1") && d2.contains("RC1_LEAK a 0 1e4"), "{d2}");
    // a ferrite bead of 300 ohm at 100 MHz: L = 300 / (2 pi 100 MHz) = 477.5 nH, Rp = 450 ohm
    let d = deck(&[("FB1", "ferrite", &["a", "b"], r#"{"z100":300,"dcr":0.1,"f_srf":2e9}"#), ("V9", "vdc", &["a", "0"], r#"{"v":1}"#), ("R9", "res", &["b", "0"], r#"{"r":50}"#)]);
    let lv: f64 = d.lines().find(|l| l.starts_with("LFB1_L")).unwrap().split_whitespace().last().unwrap().parse().unwrap();
    assert!((lv - 300.0 / (2.0 * std::f64::consts::PI * 100e6)).abs() < 1e-12, "{d}");
    assert!(d.contains("RFB1_RP xfb1_bead b 4.5e2"), "{d}");
    // a varistor: the power law with 1 mA at v1ma
    let d = deck(&[("RV1", "mov", &["a", "0"], r#"{"v1ma":470,"alpha":30}"#), ("V9", "vdc", &["a", "0"], r#"{"v":1}"#)]);
    // the exponent is cut at 80 as in prot.rs Mov, written as (e^(x/8))^8: ngspice's exp() is linear above 14
    assert!(d.contains("1e-3*(exp(min(3e1*ln(max(abs(") && d.contains("/4.7e2), 8e1)/8)**8)"), "{d}");
}

// ------------------------------------------------------------------------------------------------ gap closures

#[test]
fn inductor_winding_resistance_follows_the_temperature_coefficient() {
    // 10 V through a 1 ohm winding at 0.0039 per kelvin, 100 K above the model temperature, and 9 ohm: I = 10 / (1.39 + 9)
    let go = |extra: &str| {
        let p = format!(r#"{{"l":1e-3,"dcr":1{extra}}}"#);
        let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("L1", "ind", &["a", "b"], &p), ("R1", "res", &["b", "0"], r#"{"r":9}"#)]);
        v(&analysis::op(&c).unwrap(), "b") / 9.0
    };
    let base = go("");
    assert!((base - 1.0).abs() < 1e-9, "{base}");
    assert_eq!(go(r#","dcr_tc":0,"temp":127,"tnom":27"#).to_bits(), base.to_bits());
    let hot = go(r#","dcr_tc":0.0039,"temp":127,"tnom":27"#);
    assert!((hot - 10.0 / 10.39).abs() < 1e-9, "{hot}");
    // the export writes the same resistance
    let c = net(&[("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("L1", "ind", &["a", "b"], r#"{"l":1e-3,"dcr":1,"dcr_tc":0.0039,"temp":127,"tnom":27}"#), ("R1", "res", &["b", "0"], r#"{"r":9}"#)]);
    assert!(bs_engine::export::to_spice(&c).contains("RL1_DCR L1_dcr b 1.39e0"));
}

#[test]
fn relay_coil_resistance_follows_the_copper_coefficient() {
    // 5 V coil of 70 ohm at 85 C, 60 K above the datasheet temperature: R = 70 (1 + 0.0039 * 60) = 86.38 ohm; the coil voltage is read through 10 ohm
    let go = |extra: &str| {
        let p = format!(r#"{{"vcoil":5,"rcoil":70{extra}}}"#);
        let c = net(&[("V1", "vdc", &["s", "0"], r#"{"v":5}"#), ("R1", "res", &["s", "c"], r#"{"r":10}"#), ("K1", "relay", &["c", "0", "com", "no", "nc"], &p)]);
        (5.0 - v(&analysis::op(&c).unwrap(), "c")) / 10.0
    };
    let cold = go("");
    assert!((cold - 5.0 / 80.0).abs() < 1e-6, "{cold}");
    let hot = go(r#","tc_coil":0.0039,"temp":85,"tnom":25"#);
    assert!((hot - 5.0 / (10.0 + 86.38)).abs() < 1e-6, "{hot}");
    assert_eq!(go(r#","tc_coil":0.0039,"temp":25,"tnom":25"#).to_bits(), cold.to_bits());
}

#[test]
fn diode_capacitance_at_a_reverse_voltage_sets_cjo() {
    // 12 pF at 4 V with VJ 0.7 and M 0.4: CJO = 12 pF (1 + 4 / 0.7)^0.4
    let g = ("V9", "vdc", &["k", "0"][..], r#"{"v":0}"#);
    let d = deck(&[("D1", "diode", &["a", "k"], r#"{"cjv":1.2e-11,"vr_cj":4,"vj":0.7,"m":0.4}"#), g]);
    let want = 12e-12 * (1.0 + 4.0 / 0.7f64).powf(0.4);
    assert!((card_value(&d, "CJO") - want).abs() < 1e-18 * 1e3, "{} vs {want}", card_value(&d, "CJO"));
    // a Cjo of the part's own wins, and no key means the old card
    let d = deck(&[("D1", "diode", &["a", "k"], r#"{"cjv":1.2e-11,"vr_cj":4,"cjo":3e-12}"#), g]);
    assert!((card_value(&d, "CJO") - 3e-12).abs() < 1e-24);
    let d = deck(&[("D1", "diode", &["a", "k"], "{}"), g]);
    assert!(card_value(&d, "CJO") == 0.0);
}

#[test]
fn logic_chip_supply_current_and_output_resistance_overrides() {
    // a 74xx inverter with its input low (output high) into 1 kohm: the supply current is icc plus the load current; rout is the output resistance
    let go = |extra: &str| {
        let p = format!(r#"{{"family":"hc"{extra}}}"#);
        let list: Vec<(&str, &str, &[&str], &str)> = vec![
            ("VCC", "vdc", &["vcc", "0"], r#"{"v":5}"#),
            ("U1", "logic", &["nc", "a", "0", "y", "vcc"], &p),
            ("RA", "res", &["a", "0"], r#"{"r":1e3}"#),
            ("RL", "res", &["y", "0"], r#"{"r":1000}"#),
            ("RN", "res", &["nc", "0"], r#"{"r":1e3}"#),
        ];
        let o = analysis::op(&net_var(&list, &[("U1", "1g04")])).unwrap();
        { let k = o.part_ids.iter().position(|p| p == "VCC").unwrap(); (v(&o, "y"), -o.pin_i[k][0]) }
    };
    let (y0, _) = go("");
    let (y1, i1) = go(r#","rout":500,"icc":0.002"#);
    // 5 V behind 500 ohm into 1 k: 3.333 V
    assert!((y1 - 5.0 * 1000.0 / 1500.0).abs() < 2e-3, "{y1} (family value {y0})");
    // supply current: icc (2 mA) plus the 3.33 mA of the load
    assert!((i1 - (0.002 + y1 / 1000.0)).abs() < 2e-4, "{i1}");
}
