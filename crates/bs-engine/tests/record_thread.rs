//! A wide transient records on a second thread (analysis.rs `Sink`): the same numbers in the same places as the
//! recording in place, and a look at the run in progress sees every point recorded so far.
mod common;
use bs_engine::*;
use common::*;
use std::sync::{Arc, Mutex};

/// An RC ladder of `n` sections driven by a pulse: n + 1 nets and two currents per section, over 64 series.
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
fn threaded_recording_keeps_the_bits_and_serves_looks() {
    let c = ladder(40);
    let o = analysis::SimOptions::for_circuit(&c);
    let names = analysis::series_names(&c);
    assert!(names.len() > 100, "{} series", names.len());
    // every series: recorded on the second thread
    let full = analysis::tran_with(&c, 2e-4, 1e-7, &o).unwrap();
    // 30 series: recorded in place (too narrow for the thread)
    let keep: Vec<bool> = (0..names.len()).map(|k| k % 4 == 0 && k < 120).collect();
    let part = analysis::tran_keep(&c, 2e-4, 1e-7, &o, Some(&keep)).unwrap();
    assert!(full.t.len() > 2000);
    assert!(same(&full.t, &part.t));
    for (k, s) in full.series.iter().enumerate() {
        assert_eq!(s.values.len(), full.t.len(), "{}", s.name);
        if keep[k] {
            assert!(same(&s.values, &part.series[k].values), "{}", s.name);
        } else {
            assert!(part.series[k].values.is_empty());
        }
    }
    // a look while the run goes: answered at a progress tick with every point recorded up to it
    let seen: Arc<Mutex<Option<Waves>>> = Arc::new(Mutex::new(None));
    let s2 = seen.clone();
    analysis::run_state::look(Box::new(move |_, w| *s2.lock().unwrap() = Some(w.clone())));
    let again = analysis::tran_with(&c, 2e-4, 1e-7, &o).unwrap();
    analysis::run_state::unlook();
    assert!(same(&again.t, &full.t));
    let w = seen.lock().unwrap().take().expect("the look was answered");
    let m = w.t.len();
    assert!(m > 100 && m < full.t.len(), "{m} points at the look");
    assert!(same(&w.t, &full.t[..m]));
    for (s, f) in w.series.iter().zip(&full.series) {
        assert!(same(&s.values, &f.values[..m]), "{} at the look", s.name);
    }
}
