//! The time a plain operating point of a large linear deck takes: a generated 20 000-resistor chain is loaded, checked
//! and solved once, and the whole release run stays well under the 390 ms it took before the duplicated load work (three
//! parses, two netlists, two check suites, a whole-circuit copy) and the `serde_json::Value` result tree were removed.
//! Release build, because the budget is wall clock, and `#[ignore]`d for its size; the weekly tier entry
//! `large-linear-op-budget` runs it.

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The `bspice` binary of this test build.
fn bin() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// The wall-clock budget of one release run of the deck below. A tenth of the previous 390 ms is the duplicated work the
/// run no longer does; the rest is the process start, the one parse and netlist, the checks, the solve and the write.
const BUDGET_MS: u64 = 300;

/// `n` resistors of 1 k in a chain from a 5 V source: `n + 2` parts and `n + 2` nets (the same shape the large-deck
/// measurement used). The label `OUT` names the far end.
fn chain(n: usize) -> String {
    let mut s = String::with_capacity(n * 96 + 512);
    s.push_str(r#"{"bsc":1,"name":"chain","parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,-4]],"p":{"v":5}}"#);
    for i in 0..n {
        let (a, b) = (4 * i, 4 * i + 4);
        s.push_str(&format!(r#",{{"id":"R{i}","type":"res","pins":[[{a},0],[{b},0]],"p":{{"r":1000}}}}"#));
    }
    s.push_str(r#",{"id":"GND","type":"gnd","pins":[[0,-4]]}],"wires":[],"labels":[{"name":"OUT","at":"#);
    s.push_str(&format!("[{}", 4 * n));
    s.push_str(",0]}]}");
    s
}

/// The budget test: a 20 000-resistor chain's operating point through `bspice op` finishes under 300 ms (median of three
/// release runs) and carries every node. Before the load work was made single, the same run took about 390 ms, of which
/// the duplicated parse, netlist and check work was 180 ms; the deck's 20 002 nets are the case that made that visible.
#[test]
#[ignore = "release budget: a 20 000-resistor deck and a few hundred milliseconds per run; the weekly tier entry runs it"]
fn a_chain_of_20000_resistors_operating_point_finishes_under_the_budget() {
    let dir = std::env::temp_dir().join(format!("bs-large-deck-budget-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let deck = dir.join("chain-20000.bsc");
    std::fs::write(&deck, chain(20_000)).unwrap();
    let deck_arg = deck.to_string_lossy().into_owned();
    let run = || Command::new(bin()).args(["op", &deck_arg]).env("BSPICE_PORT", "1").stdin(Stdio::null()).output().unwrap();
    let _ = run(); // warm-up: the first run reads the binary from disk
    let mut times = Vec::with_capacity(3);
    let mut text = String::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        let out = run();
        times.push(t0.elapsed());
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(out.status.success(), "bspice op exited {:?}: {stderr}", out.status.code());
        text = String::from_utf8_lossy(&out.stdout).into_owned();
    }
    let _ = std::fs::remove_dir_all(&dir);
    let result: serde_json::Value = serde_json::from_str(&text).expect("the result is JSON");
    assert_eq!(result["analysis"], "op");
    // every node is still there: the budget is not met by leaving work out
    for key in ["net_names", "node_v", "pin_i"] {
        assert_eq!(result[key].as_array().map(Vec::len), Some(20_002), "the op result carries every net and part in {key}");
    }
    times.sort();
    let median = times[1];
    assert!(median < Duration::from_millis(BUDGET_MS), "chain-20000 op took {median:?} (runs {times:?}), over the {BUDGET_MS} ms budget");
    println!("chain-20000 op: {median:?} (runs {times:?}, budget {BUDGET_MS} ms)");
}
