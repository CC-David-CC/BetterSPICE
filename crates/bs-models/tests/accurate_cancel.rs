// Cancel during an accurate-mode (ngspice) Simulate: the run stops with "Simulation cancelled." (the UI's cue for a
// cancel, shown as a toast rather than an error banner) and the next run works. Own test binary: ngspice is one
// global instance and cancel() would stop any other test's run.
use std::time::{Duration, Instant};

/// The cancel's own latency is bounded as a multiple of a same-run calibration: one short accurate run, timed here,
/// is what one unit of this work costs on this machine right now. The cancel returns after a flag check, not after a
/// run, so it must be a small multiple of that unit; the multiple is set from the measurements of this case (the
/// short run is ~0.1-0.3 s, the joined cancel runs in tens of milliseconds, and the old clock this replaces allowed
/// the whole wait plus cancel 15 s). A machine faster or more loaded than this one moves the calibration and the
/// cancel together, so neither direction of machine speed changes the verdict.
const CANCEL_MULTIPLE: u32 = 10;
/// The most the cancel may take whatever the calibration says: a stuck stop fails here instead of hanging the suite.
/// It is far above the multiple (the calibration would have to be over it), so it only ends a genuinely stuck case.
const CANCEL_CEILING: Duration = Duration::from_secs(10);

/// The short run every wait in this case is a wait for: a 0.1 ms transient through the same accurate path. It also
/// proves a run works before the long one is started, and again after the cancels.
const SHORT_STOP: &str = "1e-4";

#[test]
fn cancel_accurate_run_then_run_again() {
    bs_ngspice::require_ngspice!();
    let dir = std::env::temp_dir().join(format!("bs-models-cancel-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("v.lib"), "* vendor\n.subckt BUF in out vcc vee\nE1 out 0 in 0 1\nR1 vcc vee 10k\n.ends\n").unwrap();
    let json = r#"{"bsc":1,"name":"acc","sim":{"simulate":{"stop":20,"maxStep":1e-6}},"parts":[
      {"id":"V1","type":"vpulse","pins":[[0,0],[0,4]],"p":{"v1":0,"v2":1,"period":1e-5}},
      {"id":"U1","type":"subckt","pins":[[0,0],[8,0],[0,4],[0,4]],"p":{"model":"BUF","lib":"v.lib","pinmap":[0,1,2,3]}},
      {"id":"R2","type":"res","pins":[[8,0],[0,4]],"p":{"r":1000}},
      {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[],"labels":[{"name":"OUT","at":[8,0]}]}"#;
    let short = json.replace("\"stop\":20", &format!("\"stop\":{SHORT_STOP}"));
    // Same-run calibration: what one short accurate run costs here and now. Both waits below are judged against it,
    // so a faster machine (smaller calibration) or a loaded one (larger calibration) keeps the proof's width.
    let cal_start = Instant::now();
    let first = bs_models::accurate::simulate_accurate(&short, "tran", &serde_json::json!({}), &dir).unwrap_or_else(|e| panic!("a short accurate run before the cancel: {e:?}"));
    let calibration = cal_start.elapsed();
    assert!(first["waves"]["x"].as_array().is_some_and(|x| x.len() > 10), "the calibration run kept its samples");
    let bound = calibration * CANCEL_MULTIPLE;
    // D61: the run is a scoped job, as the app's Simulate is (src-tauri commands.rs simulate_blocking). `busy` comes on with
    // the preparation (finding the model, writing the deck, loading ngspice), and an unscoped run has nothing to stop
    // until ngspice itself starts: the old fixed 300 ms wait for that failed whenever the preparation took longer (a cold
    // catalog read on a loaded PC), with cancel() false. A scoped job is stopped wherever it is
    let d2 = dir.clone();
    let h = std::thread::spawn(move || bs_ngspice::scoped(None, || bs_models::accurate::simulate_accurate(json, "tran", &serde_json::json!({}), &d2)));
    let ready = Instant::now();
    while !bs_ngspice::progress().busy && ready.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let prepared = ready.elapsed();
    std::thread::sleep(Duration::from_millis(300));
    assert!(bs_ngspice::progress().busy, "the 20 s transient is still running");
    // The clock starts where the cancel's latency starts: at the cancel itself, not before a busy-wait the case allows
    // up to 20 s for (the old clock here ran from before that wait, so a slow preparation failed a cancel that was
    // instant). The wait is the preparation the run had to do, kept for the message only.
    let cancel_at = Instant::now();
    assert!(bs_ngspice::cancel(), "a run to cancel");
    let e = h.join().unwrap().expect_err("cancelled run");
    let stopped = cancel_at.elapsed();
    assert_eq!(e[0].message, "Simulation cancelled.", "{e:?}");
    assert!(
        stopped <= bound,
        "the cancel of a running 20 s transient took {stopped:?}, over {CANCEL_MULTIPLE} short runs ({bound:?}, the \
         calibration run took {calibration:?}; the preparation before the 300 ms wait took {prepared:?}): the stop must \
         return in a small multiple of one run's work, not wait for the run"
    );
    assert!(stopped <= CANCEL_CEILING, "the cancel took {stopped:?}, over the {CANCEL_CEILING:?} ceiling: the run did not stop");
    println!("cancel a running accurate run: calibration {calibration:?}, preparation {prepared:?}, stopped in {stopped:?} (bound {bound:?})");
    // the next run works (a cancelled run must leave ngspice usable)
    let again_start = Instant::now();
    let again = bs_models::accurate::simulate_accurate(&short, "tran", &serde_json::json!({}), &dir).unwrap_or_else(|e| panic!("run after cancel: {e:?}"));
    assert!(again["waves"]["x"].as_array().is_some_and(|x| x.len() > 10));
    println!("the run after the cancel took {:?}", again_start.elapsed());
    // a Cancel while the bar already shows the run but ngspice has not started (the preparation) stops the job as well
    let d3 = dir.clone();
    let h = std::thread::spawn(move || bs_ngspice::scoped(None, || bs_models::accurate::simulate_accurate(json, "tran", &serde_json::json!({}), &d3)));
    let ready = Instant::now();
    while !bs_ngspice::progress().busy && ready.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(1));
    }
    let prepared = ready.elapsed();
    let cancel_at = Instant::now();
    assert!(bs_ngspice::cancel(), "a job in its preparation can be cancelled");
    let e = h.join().unwrap().expect_err("cancelled in the preparation");
    let stopped = cancel_at.elapsed();
    assert_eq!(e[0].message, "Simulation cancelled.", "{e:?}");
    assert!(
        stopped <= bound,
        "the cancel of a job in its preparation took {stopped:?}, over {CANCEL_MULTIPLE} short runs ({bound:?}, the \
         calibration run took {calibration:?}; the preparation took {prepared:?}): the stop must not wait for the job"
    );
    assert!(stopped <= CANCEL_CEILING, "the preparation cancel took {stopped:?}, over the {CANCEL_CEILING:?} ceiling");
    println!("cancel a job in its preparation: preparation {prepared:?}, stopped in {stopped:?} (bound {bound:?})");
    let _ = std::fs::remove_dir_all(&dir);
}
