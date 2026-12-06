//! A self-heating part takes its junction temperature straight into its model (`Device::set_temp`) instead of
//! rebuilding the model from the whole part description at every change. The result must be the same bits: for every
//! kind that has the direct setter, a pulsed transient (with and without a thermal capacitance) is run both ways and the
//! operating point and every unknown at every step are compared bit for bit.
use crate::common;
use bs_engine::{analysis, devices::selfheat, engine::Engine, Circuit};
use common::net;

fn pulse(lo: f64, hi: f64) -> String {
    format!(r#"{{"v1":{lo},"v2":{hi},"width":1e-3,"period":2e-3,"delay":1e-4,"rise":2e-5,"fall":2e-5}}"#)
}

const VD: &str = r#""vto":1.5,"kp":20,"vdmos":1,"lambda":0.01,"rd":0.007,"rs":0.003,"rg":1.5,"cgs":1.55e-09,"cgdmin":4e-11,"cgdmax":2.9e-09,"a":0.4,"is":1e-12,"cjo":1.4e-09,"vj":0.8,"m":0.5,"tt":8e-09"#;

/// `{p, heat}` as a JSON object (`p` may be empty).
fn obj(p: &str, heat: &str) -> String {
    if p.is_empty() { format!("{{{heat}}}") } else { format!("{{{p},{heat}}}") }
}

fn circuits(heat: &str) -> Vec<(&'static str, Circuit)> {
    let two = |kind: &str, p: &str| {
        net(&[("V1", "vsin", &["a", "0"], r#"{"amp":5,"freq":1000}"#), ("R1", "res", &["a", "k"], r#"{"r":100,"tol":0}"#), ("X1", kind, &["k", "0"], &obj(p, heat))])
    };
    let low = |kind: &str, pins: &[&str], p: &str, lo: f64, hi: f64, r: f64| {
        net(&[("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#), ("R1", "res", &["vcc", "c"], &format!(r#"{{"r":{r},"tol":0}}"#)), ("VG", "vpulse", &["g", "0"], &pulse(lo, hi)), ("X1", kind, pins, &obj(p, heat))])
    };
    let high_side = |kind: &str, p: &str, lo: f64, hi: f64| {
        net(&[("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#), ("R1", "res", &["c", "0"], r#"{"r":20,"tol":0}"#), ("VG", "vpulse", &["g", "0"], &pulse(lo, hi)), ("X1", kind, &["c", "g", "vcc"], &obj(p, heat))])
    };
    let h = heat;
    vec![
        ("diode", two("diode", r#""is":1e-12,"n":1.5,"rs":0.05"#)),
        ("led", two("led", "")),
        ("npn", net(&[("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#), ("R1", "res", &["vcc", "c"], r#"{"r":20,"tol":0}"#), ("VG", "vpulse", &["g", "0"], &pulse(0.0, 3.0)), ("RB", "res", &["g", "b"], r#"{"r":2000,"tol":0}"#), ("X1", "npn", &["c", "b", "0"], &obj("", h))])),
        ("pnp", net(&[("V1", "vdc", &["vcc", "0"], r#"{"v":10}"#), ("R1", "res", &["c", "0"], r#"{"r":20,"tol":0}"#), ("VG", "vpulse", &["g", "0"], &pulse(10.0, 7.0)), ("RB", "res", &["g", "b"], r#"{"r":2000,"tol":0}"#), ("X1", "pnp", &["vcc", "b", "c"], &obj("", h))])),
        ("nmos", low("nmos", &["c", "g", "0"], r#""vto":2,"kp":0.5"#, 0.0, 5.0, 20.0)),
        ("pmos", high_side("pmos", r#""vto":-2,"kp":0.5"#, 10.0, 5.0)),
        ("njf", low("njf", &["c", "g", "0"], "", -3.0, 0.0, 20.0)),
        ("pjf", high_side("pjf", "", 10.0, 13.0)),
        ("igbt", low("igbt", &["c", "g", "0"], r#""vth":5,"kp":2,"vce_sat":1.5"#, 0.0, 15.0, 8.0)),
        ("vdmos", low("nmos:power", &["c", "g", "0"], VD, 0.0, 4.0, 2.0)),
    ]
}

/// The operating point and `n` steps of a transient: every unknown's bits, the step count and the iteration count.
fn run(c: &Circuit, n: usize) -> (Vec<u64>, u64, u64) {
    let o = analysis::SimOptions::for_circuit(c);
    let mut e = Engine::new(c).unwrap();
    e.opts.gmin = o.gmin;
    e.gear2 = o.method == analysis::Method::Gear;
    e.force_be = o.method == analysis::Method::Euler;
    e.op().unwrap_or_else(|d| panic!("op: {d:?}"));
    let mut bits: Vec<u64> = e.x.iter().map(|v| v.to_bits()).collect();
    let stop = 4e-3;
    e.stop_bp = stop;
    e.start_tran_until(2e-5, stop);
    let mut steps = 0;
    while e.t < stop * (1.0 - 1e-12) && steps < n {
        if e.step().is_err() {
            break;
        }
        steps += 1;
        bits.push(e.t.to_bits());
        bits.extend(e.x.iter().map(|v| v.to_bits()));
    }
    (bits, steps as u64, e.total_iters as u64)
}

#[test]
fn direct_temperature_is_bit_identical_to_the_rebuild() {
    for (tag, heat) in [("cth", r#""rth_ja":300,"tamb":30,"cth":0.001"#), ("quasi-static", r#""rth_ja":60,"tamb":30"#)] {
        for (kind, c) in circuits(heat) {
            selfheat::set_direct_temp(true);
            let direct = run(&c, 3000);
            selfheat::set_direct_temp(false);
            let rebuilt = run(&c, 3000);
            selfheat::set_direct_temp(true);
            assert!(direct.1 > 100, "{kind} {tag}: only {} steps ran", direct.1);
            assert_eq!(direct, rebuilt, "{kind} {tag}: the direct temperature differs from the rebuild");
        }
    }
}
