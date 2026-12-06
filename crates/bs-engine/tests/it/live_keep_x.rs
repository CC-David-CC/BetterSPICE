//! A capacitor with a DC-bias curve, ESL or leakage keeps its voltage, and an inductor with a saturation curve keeps its
//! current, when the value (or the curve) is edited in the live view (passive_x.rs `keep_on_update`; same checks as live_keep.rs).
use bs_engine::*;

fn doc(kind: &str, r: f64, p: &str) -> Circuit {
    let json = format!(
        r#"{{"bsc":1,"sim":{{"start":"rest"}},"parts":[{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":5}}}},
          {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":{r}}}}},{{"id":"X1","type":"{kind}","pins":[[4,0],[4,4]],"p":{p}}},
          {{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[[0,4,4,4]]}}"#
    );
    bs_engine::load(&json).unwrap()
}
fn v(l: &Live, at: [i32; 2]) -> f64 {
    l.frame().node_v[l.circuit().net_at(at).unwrap()]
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
/// (before, one step after) the node voltage, and the same for a control run without the edit.
fn edit_jump(c: &Circuit, t: f64, edit: impl Fn(&mut Live)) -> (f64, f64, f64) {
    let mut a = run_to(c, t);
    let mut ctl = run_to(c, t);
    let before = v(&a, [4, 0]);
    edit(&mut a);
    one_step(&mut a);
    one_step(&mut ctl);
    (before, v(&a, [4, 0]), v(&ctl, [4, 0]))
}

#[test]
fn capacitor_with_bias_esl_or_leak_keeps_its_voltage() {
    let bias = r#"[[0,1],[2,0.8],[5,0.4]]"#;
    for (name, p) in [
        ("cbias", format!(r#"{{"c":1e-6,"cbias":{bias}}}"#)),
        ("esl", r#"{"c":1e-6,"esl":1e-6,"rleak":1e7}"#.to_string()),
        ("rleak", r#"{"c":1e-6,"rleak":1e6}"#.to_string()),
        ("tempco", r#"{"c":1e-6,"tc1":1e-3,"temp":50}"#.to_string()),
        ("ic", format!(r#"{{"c":1e-6,"ic":0,"cbias":{bias}}}"#)),
    ] {
        let c = doc("cap", 1000.0, &p);
        let (before, after, ctl) = edit_jump(&c, 2.6e-3, |l| l.set_param("X1", "c", 0.5e-6).unwrap());
        assert!(before > 3.0, "{name}: {before}");
        // one step of ordinary dynamics may move it a little; an unfixed edit jumps by volts
        assert!((after - before).abs() < 0.2, "{name}: node jumped from {before} to {after} (control {ctl})");
    }
}

#[test]
fn editing_the_bias_curve_itself_keeps_the_voltage() {
    let c = doc("cap", 1000.0, r#"{"c":1e-6,"cbias":[[0,1],[2,0.8],[5,0.4]]}"#);
    let new = doc("cap", 1000.0, r#"{"c":1e-6,"cbias":[[0,1],[2,0.5],[5,0.2]]}"#);
    let (before, after, _) = edit_jump(&c, 2.6e-3, |l| l.edit(&new).unwrap());
    assert!((after - before).abs() < 0.2, "curve edit: {before} -> {after}");
}

#[test]
fn inductor_with_saturation_keeps_its_current() {
    let sat = r#"[[0,1],[0.2,0.9],[0.4,0.5]]"#;
    let cur = |l: &Live| (v(l, [0, 0]) - v(l, [4, 0])) / 10.0;
    let new = doc("ind", 10.0, r#"{"l":1e-2,"lisat":[[0,1],[0.2,0.6],[0.4,0.2]]}"#);
    for name in ["l", "curve"] {
        let c = doc("ind", 10.0, &format!(r#"{{"l":1e-2,"lisat":{sat}}}"#));
        let mut l = run_to(&c, 6e-4);
        let before = cur(&l);
        assert!(before > 0.05, "{name}: {before}");
        if name == "l" { l.set_param("X1", "l", 0.5e-2).unwrap(); } else { l.edit(&new).unwrap(); }
        one_step(&mut l);
        let after = cur(&l);
        assert!((after - before).abs() < 0.05 * before.abs() + 1e-3, "{name}: current jumped from {before} to {after}");
    }
}
