//! Bug hunt HX3 round 2: a SPICE netlist laid out as one long chain did not open: the flow layout put the chain in one
//! row, about 11 grid units a part, and from about 9 000 parts on the drawing passed the engine's +/-100 000 limit
//! ("Part R9090 is outside the drawing area ([100001,2])"). The layout now wraps such a row into bands.
//! The big cases are heavy (seconds in release, minutes in debug):
//!   cargo test --release -p bs-import --test big_netlist_hx3 -- --ignored --nocapture
//! Small netlists are not touched (`small_netlists_lay_out_as_before`, which runs always).
use bs_import::{import, MemFiles, Options};
use serde_json::Value;
use std::time::Instant;

fn chain(n: usize) -> String {
    let mut s = String::from("* chain\nV1 n0 0 5\n");
    for i in 0..n {
        s.push_str(&format!("R{i} n{i} n{} 1k\n", i + 1));
    }
    s.push_str(&format!("RL n{n} 0 1k\n.end\n"));
    s
}
fn parallel(n: usize) -> String {
    let mut s = String::from("* parallel\nV1 a 0 5\n");
    for i in 0..n {
        s.push_str(&format!("R{i} a 0 1meg\n"));
    }
    s.push_str(".end\n");
    s
}

/// an RC ladder: n series resistors with a capacitor to ground at every node (2 n parts, many small nets)
fn ladder(n: usize) -> String {
    let mut s = String::from("* ladder
V1 n0 0 5
");
    for i in 0..n {
        s.push_str(&format!("R{i} n{i} n{} 1k
C{i} n{} 0 1n
", i + 1, i + 1));
    }
    s.push_str(".end
");
    s
}

/// Every coordinate of the document (part `at`, pins, wires, labels, power flags) inside the engine's limit, and the
/// engine loads it.
fn opens(doc: &Value) -> (i64, i64) {
    let mut mx = 0i64;
    let mut walk = |v: &Value| {
        fn rec(v: &Value, mx: &mut i64) {
            match v {
                Value::Array(a) if a.len() == 2 && a.iter().all(|x| x.is_i64()) => {
                    for x in a {
                        *mx = (*mx).max(x.as_i64().unwrap().abs());
                    }
                }
                Value::Array(a) => a.iter().for_each(|x| rec(x, mx)),
                Value::Object(o) => o.values().for_each(|x| rec(x, mx)),
                _ => {}
            }
        }
        rec(v, &mut mx);
    };
    for k in ["parts", "wires", "labels", "power"] {
        walk(&doc[k]);
    }
    let parts = doc["parts"].as_array().map(|a| a.len()).unwrap_or(0) as i64;
    assert!(mx < 100_000, "a coordinate {mx} is outside the drawing area");
    bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("the engine does not load it: {:?}", d.iter().take(2).collect::<Vec<_>>()));
    (parts, mx)
}

fn run(name: &str, text: &str) -> (i64, i64) {
    let t0 = Instant::now();
    let r = import(name, text.as_bytes(), &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{name}: {d:?}"));
    let (p, mx) = opens(&r.doc);
    // HX3_WRITE=<dir>: keep the document, to look at the drawing in the app
    if let Ok(d) = std::env::var("HX3_WRITE") {
        std::fs::write(std::path::Path::new(&d).join(name.replace(".cir", ".bsc")), r.doc.to_string()).unwrap();
    }
    println!("{name}: {p} parts, largest coordinate {mx}, {:.1} s", t0.elapsed().as_secs_f64());
    (p, mx)
}

fn fnv(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

#[test]
fn small_netlists_lay_out_as_before() {
    // the whole document of small and mid-size netlists is byte for byte what the layout gave before the wrap was added
    // (hashes taken with the old layout.rs); print them with HX3_PRINT=1
    let cases: [(&str, String, u64); 4] = [("c40.cir", chain(40), GOLD[0]), ("c1500.cir", chain(1500), GOLD[1]), ("p300.cir", parallel(300), GOLD[2]), ("c2500.cir", chain(2500), GOLD[3])];
    for (name, text, want) in cases {
        let r = import(name, text.as_bytes(), &MemFiles::default(), &Options::default()).unwrap();
        let h = fnv(&r.doc.to_string());
        if std::env::var("HX3_PRINT").is_ok() {
            println!("{name} {h:#x}");
            continue;
        }
        assert_eq!(h, want, "{name}: the layout changed");
        opens(&r.doc);
    }
}
const GOLD: [u64; 4] = [0xbb59ce883cd12e83, 0x7bcaf379d293ecef, 0x2fdb5cc9971be39c, 0xe0203928d044abe1];

#[test]
#[ignore]
fn chain_of_9000_opens() {
    assert!(run("chain9000.cir", &chain(9000)).0 >= 9002);
}
#[test]
#[ignore]
fn chain_of_20000_opens() {
    assert!(run("chain20000.cir", &chain(20000)).0 >= 20002);
}
#[test]
#[ignore]
fn chain_of_50000_opens() {
    assert!(run("chain50000.cir", &chain(50000)).0 >= 50002);
}
#[test]
#[ignore]
fn rc_ladder_of_20000_parts_opens() {
    assert!(run("ladder10000.cir", &ladder(10000)).0 >= 20001);
}

/// HX3 round 3: one net with very many pins (20 000 resistors in parallel) took over 7 minutes to route (the nearest-pin
/// order re-sorted every pin against every drawn point); now seconds. The drawing must still join exactly the source
/// nets: the operating point has 5 V on every resistor (an import check error or a short would show here).
#[test]
#[ignore]
fn parallel_net_of_20000_pins_imports_fast_and_solves() {
    for n in [5000usize, 10000, 20000] {
        let t0 = Instant::now();
        let r = import(&format!("par{n}.cir"), parallel(n).as_bytes(), &MemFiles::default(), &Options::default()).unwrap();
        let dt = t0.elapsed().as_secs_f64();
        assert!(r.diags.iter().all(|d| !d.is_error()), "{n}: {:?}", r.diags.iter().filter(|d| d.is_error()).map(|d| d.message.clone()).take(3).collect::<Vec<_>>());
        opens(&r.doc);
        let c = bs_engine::load(&r.doc.to_string()).unwrap();
        let op = bs_engine::analysis::op(&c).unwrap();
        let hi = op.node_v.iter().filter(|v| (**v - 5.0).abs() < 1e-6).count();
        println!("par{n}: {:.1} s, {} nets at 5 V of {}", dt, hi, op.node_v.len());
        assert!(dt < 60.0, "{n} pins on one net: {dt:.1} s");
        assert!(op.net_names.iter().zip(&op.node_v).any(|(nm, v)| nm.ends_with('a') && (v - 5.0).abs() < 1e-6), "{:?}", op.net_names.iter().take(5).collect::<Vec<_>>());
    }
}
