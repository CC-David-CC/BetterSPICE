//! A capacitor edited while the live view runs keeps its voltage, an inductor keeps its current (0.6.1): the part's
//! stored charge or flux is rescaled with the new value, so the node does not jump. Same for typed values (`edit`),
//! set values (`set_param`) and dragged ones (`ramp_param`).
use bs_engine::*;

fn doc(kind: &str, r: f64, p: &str) -> Circuit {
    doc_pins(kind, r, p, "[[4,0],[4,4]]", "")
}

fn doc_pins(kind: &str, r: f64, p: &str, pins: &str, variant: &str) -> Circuit {
    let json = format!(
        r#"{{"bsc":1,"sim":{{"start":"rest"}},"parts":[{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":5}}}},
          {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":{r}}}}},{{"id":"X1","type":"{kind}"{variant},"pins":{pins},"p":{p}}},
          {{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[[0,4,4,4]]}}"#
    );
    bs_engine::load(&json).unwrap()
}

fn rc() -> Circuit {
    doc("cap", 1000.0, r#"{"c":1e-6}"#)
}

fn rl() -> Circuit {
    doc("ind", 10.0, r#"{"l":1e-2}"#)
}

fn v(l: &Live, name: &str) -> f64 {
    let c = l.circuit();
    let n = c.net_at(if name == "in" { [0, 0] } else { [4, 0] }).unwrap();
    l.frame().node_v[n]
}

/// Current through R1 (the capacitor's or inductor's own current in these circuits).
fn i_r(l: &Live) -> f64 {
    (v(l, "in") - v(l, "out")) / l.circuit().parts[l.circuit().part_index("R1").unwrap()].p["r"].as_f64().unwrap()
}

fn run_to(c: &Circuit, until: f64) -> Live {
    let mut l = Live::new(c).unwrap();
    l.set_dt(1e-5);
    while l.frame().t < until {
        l.advance(1e-4, 1e4);
    }
    l
}

fn one_step(l: &mut Live) {
    let t = l.frame().t;
    while l.frame().t <= t {
        l.advance(1e-9, 1e4);
    }
}

#[test]
fn cap_set_param_keeps_its_voltage() {
    let mut l = run_to(&rc(), 2.6e-3);
    let before = v(&l, "out");
    assert!(before > 4.4 && before < 4.8, "{before}");
    l.set_param("X1", "c", 0.5e-6).unwrap();
    one_step(&mut l);
    let after = v(&l, "out");
    assert!((after - before).abs() < 0.06, "node jumped from {before} to {after}");
    // and it goes on towards the supply, never above it
    for _ in 0..200 {
        l.advance(1e-4, 1e4);
        assert!(v(&l, "out") <= 5.0 + 1e-6);
    }
}

#[test]
fn cap_edit_keeps_its_voltage() {
    let mut l = run_to(&rc(), 2.6e-3);
    let before = v(&l, "out");
    let c = doc("cap", 1000.0, r#"{"c":0.5e-6}"#);
    l.edit(&c).unwrap();
    one_step(&mut l);
    let after = v(&l, "out");
    assert!((after - before).abs() < 0.06, "node jumped from {before} to {after}");
}

#[test]
fn cap_ramp_is_smooth() {
    let mut l = run_to(&rc(), 2.6e-3);
    l.ramp_param("X1", "c", 0.2e-6, 1e-3, 1e-2).unwrap();
    let mut prev = v(&l, "out");
    for _ in 0..400 {
        l.advance(1e-5, 1e4);
        let x = v(&l, "out");
        assert!((x - prev).abs() < 0.1, "step from {prev} to {x}");
        prev = x;
    }
}

#[test]
fn inductor_set_param_keeps_its_current() {
    let mut l = run_to(&rl(), 6e-4);
    let before = i_r(&l);
    assert!(before > 0.1, "{before}");
    l.set_param("X1", "l", 0.5e-2).unwrap();
    one_step(&mut l);
    let after = i_r(&l);
    assert!((after - before).abs() < 0.02 * before.abs() + 1e-3, "current jumped from {before} to {after}");
}

#[test]
fn no_edit_no_change() {
    // a run without edits is what it was: the same frames twice
    let a = run_to(&rc(), 1e-3);
    let b = run_to(&rc(), 1e-3);
    assert_eq!(v(&a, "out").to_bits(), v(&b, "out").to_bits());
}

/// Voltage of the node before and one step after setting `key` of X1 to `to` at `t_edit`.
fn jump(c: &Circuit, t_edit: f64, key: &str, to: f64) -> (f64, f64) {
    let mut l = run_to(c, t_edit);
    let before = v(&l, "out");
    l.set_param("X1", key, to).unwrap();
    one_step(&mut l);
    (before, v(&l, "out"))
}

#[test]
fn other_charge_parts_keep_their_voltage_or_current() {
    let cases: Vec<(&str, Circuit, f64, &str, f64)> = vec![
        ("cap with esr", doc("cap", 1000.0, r#"{"c":1e-6,"esr":10}"#), 2.6e-3, "c", 0.5e-6),
        ("cap with ic", doc("cap", 1000.0, r#"{"c":1e-6,"ic":0}"#), 2.6e-3, "c", 0.5e-6),
        ("cap with esl", doc("cap", 1000.0, r#"{"c":1e-6,"esl":1e-6}"#), 2.6e-3, "c", 0.5e-6),
        ("supercap", doc_pins("cap", 1000.0, r#"{"c":1e-6,"esr":1}"#, "[[4,0],[4,4]]", r#","variant":"supercap""#), 2.6e-3, "c", 0.5e-6),
        ("diode cj0", doc_pins("diode", 1000.0, r#"{"cj0":1e-6}"#, "[[4,4],[4,0]]", ""), 2.6e-3, "cj0", 0.5e-6),
        ("varactor cj0", doc_pins("diode", 1000.0, r#"{"cj0":1e-6}"#, "[[4,4],[4,0]]", r#","variant":"varactor""#), 2.6e-3, "cj0", 0.5e-6),
        ("ind cp", doc("ind", 10.0, r#"{"l":1e-2,"cp":1e-6}"#), 6e-4, "cp", 0.5e-6),
        ("ind dcr", doc("ind", 10.0, r#"{"l":1e-2,"dcr":1}"#), 6e-4, "l", 0.5e-2),
    ];
    for (name, c, t, key, to) in cases {
        let (a, b) = jump(&c, t, key, to);
        // one engine step of ordinary dynamics may move it a little; the unfixed jumps were volts (diode 4.98 -> 13.49 V)
        assert!((b - a).abs() < 0.06, "{name}: {a} -> {b}");
    }
}

fn json_doc(parts: &str, wires: &str) -> Circuit {
    bs_engine::load(&format!(r#"{{"bsc":1,"sim":{{"start":"rest"}},"parts":[{parts},{{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[{wires}]}}"#)).unwrap()
}

/// How far an edit of `key` of `id` moves node `at` in one step compared with the same run without the edit.
fn jump_vs_control(c: &Circuit, t_edit: f64, id: &str, key: &str, to: f64, at: [i32; 2]) -> (f64, f64) {
    let mut a = run_to(c, t_edit);
    let mut b = run_to(c, t_edit);
    a.set_param(id, key, to).unwrap();
    one_step(&mut a);
    one_step(&mut b);
    let n = |l: &Live| l.frame().node_v[l.circuit().net_at(at).unwrap()];
    (n(&a), n(&b))
}

#[test]
fn transformer_bjt_jfet_mos_edits_keep_voltages_and_currents() {
    // transformer: primary driven through 10 ohm, secondary loaded by 10 ohm
    let x = json_doc(
        r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":10}},
           {"id":"X1","type":"xfmr","pins":[[4,0],[4,4],[8,0],[12,4]],"p":{"lp":1e-2,"ratio":1,"k":0.9}},{"id":"R2","type":"res","pins":[[8,0],[8,4]],"p":{"r":10}}"#,
        "[0,4,4,4],[4,4,8,4],[8,4,12,4]",
    );
    for (name, key, to) in [("xfmr lp", "lp", 0.5e-2), ("xfmr ratio", "ratio", 1.5), ("xfmr k", "k", 0.7)] {
        let (a, b) = jump_vs_control(&x, 3e-4, "X1", key, to, [4, 0]);
        assert!((a - b).abs() < 0.15, "{name}: edited {a} control {b} (unfixed: xfmr lp -0.156 vs 2.22, bjt cjc 2.88 vs 1.68, jfet cgs 0.70 vs 0.46, mos cgs 2.71 vs 1.62)");
    }
    // BJT: collector through 1k from 5 V, base through 10k, junction capacitances large enough to matter
    let q = json_doc(
        r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
           {"id":"R2","type":"res","pins":[[0,0],[8,0]],"p":{"r":100000}},{"id":"Q1","type":"npn","pins":[[4,0],[8,0],[4,4]],"p":{"cjc":1e-6,"cje":1e-6}}"#,
        "[0,4,4,4]",
    );
    for (name, key, to) in [("bjt cjc", "cjc", 0.5e-6), ("bjt cje", "cje", 0.5e-6)] {
        let (a, b) = jump_vs_control(&q, 5e-4, "Q1", key, to, [4, 0]);
        assert!((a - b).abs() < 0.15, "{name}: edited {a} control {b} (unfixed: xfmr lp -0.156 vs 2.22, bjt cjc 2.88 vs 1.68, jfet cgs 0.70 vs 0.46, mos cgs 2.71 vs 1.62)");
        let (a, b) = jump_vs_control(&q, 5e-4, "Q1", key, to, [8, 0]);
        println!("{name} base: edited {a} control {b}");
    }
    let j = json_doc(
        r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
           {"id":"R2","type":"res","pins":[[0,0],[8,0]],"p":{"r":100000}},{"id":"J1","type":"njf","pins":[[4,0],[8,0],[4,4]],"p":{"cgs":1e-6,"cgd":1e-6}}"#,
        "[0,4,4,4]",
    );
    for (name, key, to) in [("jfet cgs", "cgs", 0.5e-6), ("jfet cgd", "cgd", 0.5e-6)] {
        let (a, b) = jump_vs_control(&j, 5e-4, "J1", key, to, [8, 0]);
        assert!((a - b).abs() < 0.15, "{name}: edited {a} control {b} (unfixed: xfmr lp -0.156 vs 2.22, bjt cjc 2.88 vs 1.68, jfet cgs 0.70 vs 0.46, mos cgs 2.71 vs 1.62)");
    }
    let m = json_doc(
        r#"{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
           {"id":"R2","type":"res","pins":[[0,0],[8,0]],"p":{"r":100000}},{"id":"M1","type":"nmos","pins":[[4,0],[8,0],[4,4]],"p":{"cgs":1e-6,"cgd":1e-6}}"#,
        "[0,4,4,4]",
    );
    for (name, key, to) in [("mos cgs", "cgs", 0.5e-6), ("mos cgd", "cgd", 0.5e-6)] {
        let (a, b) = jump_vs_control(&m, 5e-4, "M1", key, to, [8, 0]);
        assert!((a - b).abs() < 0.15, "{name}: edited {a} control {b} (unfixed: xfmr lp -0.156 vs 2.22, bjt cjc 2.88 vs 1.68, jfet cgs 0.70 vs 0.46, mos cgs 2.71 vs 1.62)");
    }
}
