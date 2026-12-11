//! The time a plain operating point of a large linear deck takes: a generated 20 000-resistor chain is loaded and solved
//! once, and the whole release run stays far below the run a duplicated load took before that work was made single
//! (three parses, two netlists, two check suites, a whole-circuit copy) and the `serde_json::Value` result tree were
//! removed. Release build, because the budget is wall clock, and `#[ignore]`d for its size; the weekly tier entry
//! `large-linear-op-budget` runs it.
//!
//! The budget is not a wall time of its own any more. A shared machine decides an absolute run time, so the case times
//! two things in the same run: the `op` itself, and a calibration workload of the same shape - `bspice export-spice` on
//! the same deck, which reads the file, parses it and builds its netlist once, the work the duplicated path did twice
//! more - and bounds the `op` as a multiple of it. The multiple comes from the two measurements this budget was picked
//! from: before the load work was single the `op` measured 2.0-2.3x the export on this machine (about 390 ms against
//! about 180 ms), after it 1.04-1.27x (about 170 ms against about 160 ms; 1.27 is the worst loaded pair measured). 1.6 sits between the two, about 1.25-1.45x either
//! way, so the pre-fix build still fails while the fixed one passes, and a faster or a loaded machine moves both sides
//! alike. A per-run ceiling (far above the budget and the loaded measurements) kills a stuck run, so a hung binary
//! fails the case instead of hanging the suite.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The `bspice` binary of this test build.
fn bin() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// The `op`'s length as a multiple of the same-run `export-spice` of the same deck. The pre-fix build measured 2.0-2.3x
/// here and the fixed one 1.04-1.27x; a multiple between them keeps the pre-fix build failing and this one passing, and
/// it is a property of the code, not of the machine.
const BUDGET_MULTIPLE: f64 = 1.6;

/// The most one run may take: far above the budget and the measured loaded runs (a stuck run is killed here and fails
/// the case instead of hanging the suite).
const RUN_CEILING: Duration = Duration::from_secs(15);

/// The runs the medians are taken from (an odd count, so one slow run does not decide).
const RUNS: usize = 3;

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

/// One `bspice` run, timed, with a deadline: a run that passes it is killed and fails the case, so a stuck binary fails
/// the suite instead of hanging it. Both streams are drained while it runs (the result is megabytes, more than a pipe
/// holds).
struct Run {
    elapsed: Duration,
    success: bool,
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn run_bounded(args: &[&str]) -> Run {
    let started = Instant::now();
    let mut child = Command::new(bin())
        .args(args)
        .env("BSPICE_PORT", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap_or_else(|e| panic!("bspice {args:?} did not start: {e}"));
    let mut stdout = child.stdout.take().expect("the child's stdout is piped");
    let mut stderr = child.stderr.take().expect("the child's stderr is piped");
    let out = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = stdout.read_to_end(&mut v);
        v
    });
    let err = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = stderr.read_to_end(&mut v);
        v
    });
    let status = loop {
        match child.try_wait().expect("wait on bspice") {
            Some(st) => break st,
            None if started.elapsed() >= RUN_CEILING => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = out.join();
                let _ = err.join();
                panic!("bspice {} ran over the {RUN_CEILING:?} ceiling and was killed: a stuck run must fail, not hang", args.join(" "));
            }
            None => std::thread::sleep(Duration::from_millis(10)),
        }
    };
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    Run {
        elapsed: started.elapsed(),
        success: status.success(),
        code: status.code(),
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
    }
}

/// The budget test: a 20 000-resistor chain's operating point through `bspice op` stays under [`BUDGET_MULTIPLE`] times
/// the `bspice export-spice` run of the same deck (median of three each, the two interleaved so both are measured under
/// the same load), and the result carries every node. Before the load work was made single the same `op` measured
/// 2.0-2.3x the export here; now it is 1.04-1.27x. The deck's 20 002 nets are the case that made the duplicated work
/// visible.
#[test]
#[ignore = "release budget: a 20 000-resistor deck and a few hundred milliseconds per run; the weekly tier entry runs it"]
fn a_chain_of_20000_resistors_operating_point_finishes_under_the_budget() {
    let dir = std::env::temp_dir().join(format!("bs-large-deck-budget-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let deck = dir.join("chain-20000.bsc");
    std::fs::write(&deck, chain(20_000)).unwrap();
    let deck_arg = deck.to_string_lossy().into_owned();
    // warm-up: the first run reads the binary and the deck from disk
    let _ = run_bounded(&["op", deck_arg.as_str()]);
    let _ = run_bounded(&["export-spice", deck_arg.as_str()]);

    let mut op_times = Vec::with_capacity(RUNS);
    let mut cal_times = Vec::with_capacity(RUNS);
    let mut text = String::new();
    for _ in 0..RUNS {
        let op = run_bounded(&["op", deck_arg.as_str()]);
        assert!(op.success, "bspice op exited {:?}: {}", op.code, op.stderr);
        op_times.push(op.elapsed);
        text = op.stdout;
        // the calibration workload: the same deck read, parsed and built into one netlist, the work the duplicated path
        // did twice more
        let cal = run_bounded(&["export-spice", deck_arg.as_str()]);
        assert!(cal.success, "bspice export-spice exited {:?}: {}", cal.code, cal.stderr);
        cal_times.push(cal.elapsed);
    }
    op_times.sort();
    cal_times.sort();
    let op_median = op_times[RUNS / 2];
    let cal_median = cal_times[RUNS / 2];
    let _ = std::fs::remove_dir_all(&dir);
    let result: serde_json::Value = serde_json::from_str(&text).expect("the result is JSON");
    assert_eq!(result["analysis"], "op");
    // every node is still there: the budget is not met by leaving work out
    for key in ["net_names", "node_v", "pin_i"] {
        assert_eq!(result[key].as_array().map(Vec::len), Some(20_002), "the op result carries every net and part in {key}");
    }
    let budget = cal_median.mul_f64(BUDGET_MULTIPLE);
    println!("chain-20000 op: {op_median:?} (runs {op_times:?}), export-spice {cal_median:?} (runs {cal_times:?}), budget {BUDGET_MULTIPLE}x = {budget:?}");
    assert!(
        op_median <= budget,
        "chain-20000 op took {op_median:?} (runs {op_times:?}), over {BUDGET_MULTIPLE} times the same-run export-spice \
         {cal_median:?} (runs {cal_times:?}) = {budget:?}: the duplicated load work is back"
    );
}
