//! The parallel device load (par.rs: blocks taken by whichever thread is free, added in device order) gives the bits
//! of the serial load at any thread and block count.
use crate::common;
use bs_engine::*;
use common::*;

/// A diode-RC ladder of `n` sections driven by a pulse: resistors, capacitors (integration states) and diodes
/// (limiting, `noncon`), 5 n + 1 devices.
fn ladder(n: usize) -> Circuit {
    let names: Vec<String> = (0..=n).map(|k| format!("n{k}")).collect();
    let mut parts: Vec<(String, &str, Vec<&str>, &str)> =
        vec![("V1".into(), "vpulse", vec![names[0].as_str(), "0"], r#"{"v1":-2,"v2":5,"delay":1e-6,"rise":1e-7,"fall":1e-7,"width":2e-5,"period":4e-5}"#)];
    for k in 1..=n {
        parts.push((format!("R{k}"), "res", vec![names[k - 1].as_str(), names[k].as_str()], r#"{"r":330}"#));
        // several devices on one node, so its entries add three or more terms (an order change would show)
        parts.push((format!("C{k}"), "cap", vec![names[k].as_str(), "0"], r#"{"c":1e-9}"#));
        parts.push((format!("CB{k}"), "cap", vec![names[k].as_str(), "0"], r#"{"c":3.3e-10}"#));
        parts.push((format!("D{k}"), "diode", vec![names[k].as_str(), "0"], r#"{"is":1e-14,"cjo":2e-12}"#));
        parts.push((format!("DB{k}"), "diode", vec!["0", names[k].as_str()], r#"{"is":1e-12,"n":1.8,"cjo":1e-12}"#));
    }
    let p: Vec<(&str, &str, &[&str], &str)> = parts.iter().map(|(id, t, pins, v)| (id.as_str(), *t, pins.as_slice(), *v)).collect();
    net(&p)
}

fn bits(w: &Waves) -> Vec<u64> {
    let mut b: Vec<u64> = w.t.iter().map(|x| x.to_bits()).collect();
    for s in &w.series {
        b.extend(s.values.iter().map(|x| x.to_bits()));
    }
    b
}

#[test]
fn parallel_load_keeps_the_serial_bits() {
    let c = ladder(40);
    // serial: one thread
    threads::set(Some(1));
    let serial = analysis::tran(&c, 1e-4, 1e-7).unwrap();
    assert!(serial.t.len() > 500);
    let want = bits(&serial);
    // parallel from the first load (gate 0), 2..5 threads, 1..9 blocks per thread
    par::configure(0, 8, 1);
    for (threads, blocks) in [(2, 1), (2, 4), (3, 3), (4, 4), (4, 9), (5, 2)] {
        threads::set(Some(threads));
        par::configure_blocks(blocks, 0);
        let before = par::parallel_loads();
        let w = analysis::tran(&c, 1e-4, 1e-7).unwrap();
        assert!(par::parallel_loads() > before, "{threads} threads, {blocks} blocks: no parallel load ran");
        assert!(bits(&w) == want, "{threads} threads, {blocks} blocks per thread: other bits than the serial load");
    }
    threads::set(None);
    par::configure(9_000, 4, 16);
    par::configure_blocks(4, 2_500);
}
