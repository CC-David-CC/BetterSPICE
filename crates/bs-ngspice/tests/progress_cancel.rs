// run_ngspice reports progress while it runs, stops on cancel(), and the simulator works again right after.
use std::time::{Duration, Instant};

const LONG: &str = "* long rc\nV1 in 0 PULSE(0 1 0 1n 1n 5u 10u)\nR1 in out 1k\nC1 out 0 1n\n.tran 1n 200m\n.end\n";
const SHORT: &str = "* short rc\nV1 in 0 DC 1\nR1 in out 1k\nC1 out 0 1u\n.tran 10u 5m\n.end\n";

#[test]
fn progress_then_cancel_then_run_again() {
    if bs_ngspice::NgSpice::get(None).is_err() {
        eprintln!("ngspice not found; skipped");
        return;
    }
    let h = std::thread::spawn(|| bs_ngspice::run_ngspice(LONG, None));
    // progress appears while it runs
    let t0 = Instant::now();
    let mut seen = None;
    while t0.elapsed() < Duration::from_secs(20) {
        let p = bs_ngspice::progress();
        if p.busy && p.percent.is_some() {
            seen = Some(p);
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let p = seen.expect("progress with a percentage while the run is going");
    assert!(p.elapsed_ms > 0, "{p:?}");
    assert!(bs_ngspice::cancel());
    let r = h.join().unwrap();
    assert_eq!(r.err().map(|e| e.code), Some("NG_CANCELLED"));
    assert!(!bs_ngspice::progress().busy);
    assert!(!bs_ngspice::cancel(), "nothing left to cancel");
    // the next run works normally
    let w = bs_ngspice::run_ngspice(SHORT, None).expect("run after a cancel");
    assert!(w.x.len() > 10 && w.series.iter().any(|s| s.name.eq_ignore_ascii_case("v(out)")), "{:?}", w.series.iter().map(|s| &s.name).collect::<Vec<_>>());
    let t1 = Instant::now();
    let w2 = bs_ngspice::run_ngspice(SHORT, None).expect("second run after a cancel");
    assert!(w2.x.len() > 10 && t1.elapsed() < Duration::from_secs(10));
}
