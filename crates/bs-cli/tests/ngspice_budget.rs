//! The time `bspice ngspice` takes to read a result must not grow with the square of the number of result vectors: a
//! generated 20 000-node chain's operating point (20 002 vectors of one point each) is read and printed in seconds.
//! Release build, because the budget is wall clock, and `#[ignore]`d for its run time and memory; the weekly tier entry
//! `ngspice-chain-20000-budget` runs it.

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The `bspice` binary of this test build.
fn bin() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

/// `n` resistors of 1 k in a chain from a 5 V source: `n + 1` nodes and, with the source's branch current, `n + 2`
/// result vectors. The same shape the 20 000-node chain regression was measured on.
fn chain(n: usize) -> String {
    let mut s = String::with_capacity(n * 32 + 64);
    s.push_str("* chain\n* exported for the ngspice wrapper budget\nV1 N_0_0 0 DC 5e0\n");
    for i in 0..n {
        s.push_str(&format!("R{i} N_{a}_0 N_{b}_0 1e3\n", a = i * 4, b = (i + 1) * 4));
    }
    s
}

/// The budget test: a 20 000-resistor chain's `.op` through `bspice ngspice` finishes under 3 s and writes every vector.
/// Before the fix the same run took about a minute (each one-point vector was freed with an ngspice `unlet` of its own);
/// the deck's 20 002 vectors are the case that made that cost visible.
#[test]
#[ignore = "release budget: a 20 000-node deck and about a second of a release run; the weekly tier entry runs it"]
fn a_chain_of_20000_resistors_operating_point_finishes_under_3_s() {
    bs_ngspice::require_ngspice!();
    let dir = std::env::temp_dir().join(format!("bs-ngspice-budget-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let deck = dir.join("chain-20000.cir");
    std::fs::write(&deck, chain(20_000)).unwrap();
    // the timeout ends a regression that runs away in 20 s instead of waiting for it: the 3 s assert is the budget
    let t0 = Instant::now();
    let out = Command::new(bin())
        .args(["ngspice", &deck.to_string_lossy(), "--analysis", ".op", "--timeout", "20"])
        .env("BSPICE_PORT", "1")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    let took = t0.elapsed();
    let _ = std::fs::remove_dir_all(&dir);
    let text = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "bspice ngspice exited {:?}: {stderr}", out.status.code());
    assert!(text.contains("\"analysis\": \"op\""), "the result is not an operating point: {}", text.chars().take(200).collect::<String>());
    // every vector is still there: the budget is not met by leaving vectors out
    assert_eq!(text.matches("\"raw\":").count(), 20_002, "the op result carries the 20 001 node voltages and V1's current");
    assert!(took < Duration::from_secs(3), "chain-20000 .op took {took:?}, over the 3 s budget");
    println!("chain-20000 .op through bspice ngspice: {took:?}");
}
