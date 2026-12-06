//! Behavioural device state across a topology edit while running (`Live::edit` rebuilds the engine).
//! A rebuild must not change what the circuit does: integrated state (state of charge, absorbed energy,
//! armature position, warm-up) carries over and the first step after it integrates over that step only.
use crate::common;
use bs_engine::*;
use common::*;

/// Same circuit plus a 1 Mohm resistor from a new, isolated point to ground: forces the slow
/// `edit` path (new net, new part) without touching anything the device under test sees.
fn with_bleeder(c: &Circuit) -> Circuit {
    let mut f = c.file.clone();
    let g = c.parts.iter().find(|p| p.kind == "gnd").expect("ground").pins[0];
    f.parts.push(PartDef { id: "RZZ".into(), kind: "res".into(), pins: vec![[9001, 9001], g], p: serde_json::from_str(r#"{"r":1e6}"#).unwrap(), ..PartDef::default() });
    from_file(f).unwrap()
}

fn readout(l: &Live, part: &str, name: &str) -> f64 {
    let k = l.circuit().part_index(part).unwrap();
    let j = l.frame().extra_names[k].iter().position(|n| n == name).unwrap_or_else(|| panic!("{part} has no readout {name}: {:?}", l.frame().extra_names[k]));
    l.frame().extra[k][j]
}

fn run(c: &Circuit, t1: f64, t2: f64, edit: bool) -> Live {
    let mut l = Live::new(c).unwrap();
    for _ in 0..1000 {
        if l.frame().t >= t1 * (1.0 - 1e-9) {
            break;
        }
        let r = l.advance(t1 - l.frame().t, 1e6);
        assert!(!r.stopped, "{:#?}", r.diags);
    }
    if edit {
        l.edit(&with_bleeder(c)).unwrap();
    }
    for _ in 0..1000 {
        if l.frame().t >= (t1 + t2) * (1.0 - 1e-9) {
            break;
        }
        let r = l.advance(t1 + t2 - l.frame().t, 1e6);
        assert!(!r.stopped, "{:#?}", r.diags);
    }
    l
}

/// Readout `name` of `part` after t1 + t2, with and without a rebuild at t1.
fn compare(c: &Circuit, part: &str, name: &str, t1: f64, t2: f64) -> (f64, f64) {
    let a = run(c, t1, t2, false);
    let b = run(c, t1, t2, true);
    (readout(&a, part, name), readout(&b, part, name))
}

fn assert_kept(c: &Circuit, part: &str, name: &str, t1: f64, t2: f64, tol: f64) {
    let (a, b) = compare(c, part, name, t1, t2);
    assert!((a - b).abs() <= tol * a.abs().max(1e-12), "{part}.{name}: {a} without edit, {b} after a rebuild");
}

#[test]
fn battery_soc_survives_a_rebuild() {
    // 1 A out of a 0.01 Ah cell: soc falls 2.8 %/s
    let c = net_var(&[("B1", "battery", &["p", "0"], r#"{"soc":0.9,"capacity_ah":0.01}"#), ("R1", "res", &["p", "0"], r#"{"r":3.7}"#)], &[("B1", "liion")]);
    assert_kept(&c, "B1", "soc", 2.0, 0.5, 1e-3);
}

fn collect(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                if !p.ends_with("_src") {
                    collect(&p, out);
                }
            } else if p.extension().is_some_and(|x| x == "bsc") {
                out.push(p);
            }
        }
    }
}

/// Survey (run with --ignored --nocapture): every example with and without a rebuild half way;
/// prints readouts that differ by more than 5 %.
#[test]
#[ignore]
fn survey_examples_rebuild() {
    let mut files = Vec::new();
    collect(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples"), &mut files);
    files.sort();
    for f in files {
        let Ok(c) = load(&std::fs::read_to_string(&f).unwrap()) else { continue };
        if !c.parts.iter().any(|p| p.kind == "gnd") {
            continue;
        }
        let stop = c.file.sim.simulate.as_ref().and_then(|s| s.stop).unwrap_or(1e-3).min(0.02);
        eprintln!("# {}", f.display());
        let res = std::panic::catch_unwind(|| {
            let a = run(&c, stop / 2.0, stop / 2.0, false);
            let b = run(&c, stop / 2.0, stop / 2.0, true);
            let mut out = Vec::new();
            for (k, names) in a.frame().extra_names.iter().enumerate() {
                for (j, n) in names.iter().enumerate() {
                    let (x, y) = (a.frame().extra[k][j], b.frame().extra[k][j]);
                    if (x - y).abs() > 0.05 * x.abs().max(y.abs()).max(1e-9) {
                        out.push(format!("  {} {} {}: {x} vs {y}", c.parts[k].id, c.parts[k].kind, n));
                    }
                }
            }
            out
        });
        match res {
            Ok(o) if !o.is_empty() => eprintln!("{}\n{}", f.display(), o.join("\n")),
            Ok(_) => {}
            Err(_) => eprintln!("{}: panicked", f.display()),
        }
    }
}

fn example(path: &str) -> Circuit {
    let p = format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path);
    load(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// What the survey above found in the shipped examples: a rebuild restarted the soft start of a
/// controller, cleared counters, dropped a Schmitt gate's state.
#[test]
fn examples_keep_controller_and_logic_state() {
    for (file, part, name, t) in [
        ("power-management/llc-half-bridge-resonance.bsc", "U1", "vref", 2e-3),
        ("timing/cd4060-rc-oscillator-divider.bsc", "U1", "out", 2e-3),
        ("sensors/slot-interrupter-schmitt.bsc", "U2", "out", 2e-3),
    ] {
        let c = example(file);
        let (a, b) = compare(&c, part, name, t, t);
        assert!((a - b).abs() <= 0.02 * a.abs().max(1.0), "{file} {part}.{name}: {a} without edit, {b} after a rebuild");
    }
}

#[test]
fn scr_stays_latched_across_a_rebuild() {
    let c = net(&[
        ("VA", "vdc", &["va", "0"], r#"{"v":12}"#),
        ("RA", "res", &["va", "a"], r#"{"r":100}"#),
        ("VG", "vpulse", &["vg", "0"], r#"{"v1":0,"v2":5,"delay":1e-3,"rise":1e-6,"fall":1e-6,"width":1e-4,"period":1}"#),
        ("RG", "res", &["vg", "g"], r#"{"r":1000}"#),
        ("X1", "scr", &["a", "0", "g"], "{}"),
    ]);
    let (a, b) = compare(&c, "X1", "state", 2e-3, 1e-3);
    assert_eq!((a, b), (1.0, 1.0));
}

#[test]
fn supervisor_does_not_pulse_reset_on_a_rebuild() {
    let c = net_var(
        &[("V1", "vdc", &["vin", "0"], r#"{"v":3.3}"#), ("U1", "supervisor", &["vin", "0", "out"], r#"{"vth":2.93,"delay":2e-4}"#), ("RL", "res", &["out", "0"], r#"{"r":1e5}"#)],
        &[("U1", "reset")],
    );
    let l = run(&c, 1e-3, 5e-5, true);
    let n = l.circuit().nets.iter().position(|n| n.name == "out").unwrap();
    assert!(l.frame().node_v[n] > 2.9, "RESET went low after the edit: {}", l.frame().node_v[n]);
}

#[test]
fn mov_energy_survives_a_rebuild() {
    let c = net(&[
        ("V1", "vpulse", &["s", "0"], r#"{"v1":0,"v2":600,"delay":1e-4,"rise":1e-6,"fall":1e-6,"width":1e-4,"period":1}"#),
        ("R1", "res", &["s", "a"], r#"{"r":10}"#),
        ("M1", "mov", &["a", "0"], "{}"),
    ]);
    assert_kept(&c, "M1", "energy", 5e-4, 5e-4, 1e-3);
}
