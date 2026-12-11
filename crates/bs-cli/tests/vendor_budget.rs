//! The accurate (vendor-model) deck build must stay linear in the number of parts: a generated 2 000-stage vendor board
//! (8 000 parts, 4 000 nets, one library model shared by 2 000 instances) runs its operating point inside a budget well
//! under the 9.3 s the measured base run took, 82 % of which was one net-name vector rebuilt per pin. Release build,
//! `#[ignore]`d for its run time; the weekly tier entry `vendor-board-2000-op-budget` runs it.

use std::io::Read;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// The `bspice` binary of this test build.
fn bin() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// The library every vendor instance shares: one unity buffer.
const LIB: &str = "* simple unity buffer\n.subckt BUF in out\nE1 out 0 in 0 1\n.ends\n";

/// A board of `n` stages, the shape of the generated vendor boards: a 1 V source, a vendor subcircuit, a 1 k load and
/// a ground per stage (4 parts, 2 nets).
fn board(n: usize) -> String {
    use serde_json::json;
    let mut parts: Vec<serde_json::Value> = Vec::with_capacity(n * 4);
    for k in 0..n {
        let x = (k * 8) as i64;
        parts.push(json!({"id": format!("V{k}"), "type": "vdc", "pins": [[x, 0], [x, 4]], "p": {"v": 1}}));
        parts.push(json!({"id": format!("X{k}"), "type": "subckt", "pins": [[x, 0], [x + 4, 0]], "p": {"model": "BUF", "lib": "v.lib", "pinmap": [0, 1]}}));
        parts.push(json!({"id": format!("R{k}"), "type": "res", "pins": [[x + 4, 0], [x, 4]], "p": {"r": 1000.0}}));
        parts.push(json!({"id": format!("G{k}"), "type": "gnd", "pins": [[x, 4]]}));
    }
    json!({"bsc": 1, "name": "vendor-board-2000", "parts": parts, "wires": [], "labels": [], "probes": []}).to_string()
}

/// Wait for `child` with a limit, its output read on threads (a full pipe would block it): a regression that runs away
/// fails here in 120 s instead of holding the tier.
fn finish(mut child: Child, limit: Duration) -> (std::process::ExitStatus, Vec<u8>, Vec<u8>, Duration) {
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let read = |mut r: Box<dyn Read + Send>| std::thread::spawn(move || {
        let mut buf = Vec::new();
        r.read_to_end(&mut buf).unwrap();
        buf
    });
    let out_t = read(Box::new(stdout));
    let err_t = read(Box::new(stderr));
    let t0 = Instant::now();
    let status = loop {
        match child.try_wait().unwrap() {
            Some(s) => break s,
            None if t0.elapsed() > limit => {
                let _ = child.kill();
                panic!("bspice op did not finish in {limit:?}");
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let took = t0.elapsed();
    (status, out_t.join().unwrap(), err_t.join().unwrap(), took)
}

/// The budget test: a 2 000-stage vendor board's `.op` through `bspice op` finishes under 4 s and keeps every result
/// vector. On the base tree the same run took about 9 s; most of the deck build rebuilt the whole net-name vector for
/// every pin (6.34 s of a 7.64 s deck build), which is what the fixed deck build and the model-work caches remove.
#[test]
#[ignore = "release budget: a 2 000-stage vendor board and about a second of a release run; the weekly tier entry runs it"]
fn a_2000_stage_vendor_board_operating_point_finishes_under_4_s() {
    bs_ngspice::require_ngspice!();
    let dir = std::env::temp_dir().join(format!("bs-vendor-budget-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("v.lib"), LIB).unwrap();
    let deck = dir.join("vendor-board-2000.bsc");
    std::fs::write(&deck, board(2_000)).unwrap();
    let result = dir.join("result.json");
    let child = Command::new(bin())
        .args(["op", &deck.to_string_lossy(), "--out", &result.to_string_lossy()])
        .env("BSPICE_PORT", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let (status, stdout, stderr, took) = finish(child, Duration::from_secs(120));
    let text = std::fs::read_to_string(&result).unwrap_or_else(|e| {
        let _ = std::fs::remove_dir_all(&dir);
        panic!(
            "no result file ({e}): exit {:?}, stdout {}, stderr {}",
            status.code(),
            String::from_utf8_lossy(&stdout),
            String::from_utf8_lossy(&stderr)
        )
    });
    let _ = std::fs::remove_dir_all(&dir);
    assert!(status.success(), "bspice op exited {:?}: {}", status.code(), String::from_utf8_lossy(&stderr));
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("the result is not JSON ({e}): {}", text.chars().take(300).collect::<String>()));
    assert_eq!(v["engine"], "ngspice", "the board ran in ngspice (accurate mode)");
    // every stage is in the result and the deck: the budget is not met by leaving work out
    assert_eq!(v["net_names"].as_array().map(|a| a.len()), Some(4_001), "4 000 nodes + ground");
    assert_eq!(v["currents"].as_object().map(|o| o.len()), Some(4_000), "one current per part");
    let netlist = v["netlist"].as_str().unwrap_or_default();
    assert_eq!(netlist.lines().filter(|l| l.starts_with('X')).count(), 2_000, "2 000 vendor instances");
    assert!(took < Duration::from_secs(4), "vendor-board-2000 .op took {took:?}, over the 4 s budget");
    println!("vendor-board-2000 .op through bspice op: {took:?}");
}
