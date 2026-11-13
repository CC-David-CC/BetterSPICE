//! Stop in the middle of a wide transient that records on its second thread (analysis.rs `Sink`): the run ends with
//! "Simulation cancelled." at once, a look waiting at that moment does not hang it, and the next run gives the same
//! bits as a run made before. Own test binary: cancel() stops every run of the process.
mod common;
use bs_engine::analysis::run_state;
use bs_engine::*;
use common::*;
use std::time::{Duration, Instant};

fn ladder(n: usize) -> Circuit {
    let names: Vec<String> = (0..=n).map(|k| format!("n{k}")).collect();
    let mut parts: Vec<(String, &str, Vec<&str>, &str)> =
        vec![("V1".into(), "vpulse", vec![names[0].as_str(), "0"], r#"{"v1":0,"v2":5,"delay":1e-6,"rise":1e-7,"fall":1e-7,"width":2e-5,"period":4e-5}"#)];
    for k in 1..=n {
        parts.push((format!("R{k}"), "res", vec![names[k - 1].as_str(), names[k].as_str()], r#"{"r":1000}"#));
        parts.push((format!("C{k}"), "cap", vec![names[k].as_str(), "0"], r#"{"c":1e-9}"#));
    }
    let p: Vec<(&str, &str, &[&str], &str)> = parts.iter().map(|(id, t, pins, v)| (id.as_str(), *t, pins.as_slice(), *v)).collect();
    net(&p)
}

fn same(a: &[f64], b: &[f64]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits())
}

#[test]
fn stop_mid_run_with_the_recording_thread() {
    let c = ladder(40);
    let o = analysis::SimOptions::for_circuit(&c);
    let before = analysis::tran_with(&c, 2e-4, 1e-7, &o).unwrap();
    assert!(analysis::series_names(&c).len() > 100);
    for with_look in [false, true] {
        let (c2, o2) = (c.clone(), o.clone());
        let h = std::thread::spawn(move || analysis::tran_with(&c2, 5.0, 1e-7, &o2));
        let t0 = Instant::now();
        loop {
            if matches!(run_state::progress(), Some((f, _)) if f > 0.0) {
                break;
            }
            assert!(t0.elapsed() < Duration::from_secs(30), "no progress");
            std::thread::sleep(Duration::from_millis(2));
        }
        if with_look {
            run_state::look(Box::new(|_, _| {}));
        }
        assert!(run_state::cancel());
        let t1 = Instant::now();
        let e = h.join().unwrap().expect_err("cancelled");
        assert_eq!(e[0].message, "Simulation cancelled.");
        assert!(t1.elapsed() < Duration::from_secs(3), "stopped in {:?}", t1.elapsed());
        run_state::unlook();
        let after = analysis::tran_with(&c, 2e-4, 1e-7, &o).unwrap();
        assert!(same(&before.t, &after.t));
        for (a, b) in before.series.iter().zip(&after.series) {
            assert!(same(&a.values, &b.values), "{}", a.name);
        }
    }
}
