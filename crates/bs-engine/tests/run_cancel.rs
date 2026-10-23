// Progress and cancel of a batch transient / DC sweep (the desktop app's progress bar and Cancel for plain circuits):
// progress rises while it runs, cancel() stops it with "Simulation cancelled.", the next run works. Own test binary:
// cancel() stops every run of the process.
use bs_engine::analysis::run_state;
use std::time::{Duration, Instant};

const RC: &str = r#"{"bsc":1,"name":"rc","parts":[
  {"id":"V1","type":"vpulse","pins":[[0,0],[0,4]],"p":{"v1":0,"v2":1,"period":1e-5}},
  {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1000}},
  {"id":"C1","type":"cap","pins":[[4,0],[4,4]],"p":{"c":1e-9}},
  {"id":"G","type":"gnd","pins":[[0,4]]}],"wires":[[0,4,4,4]],"labels":[]}"#;

fn wait_progress() -> (f64, u64) {
    let t0 = Instant::now();
    loop {
        if let Some((f, ms)) = run_state::progress() {
            if f > 0.0 {
                return (f, ms);
            }
        }
        assert!(t0.elapsed() < Duration::from_secs(20), "no progress");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn tran_and_dc_sweep_report_progress_and_cancel() {
    assert!(run_state::progress().is_none() && !run_state::cancel(), "idle");
    let c = bs_engine::load(RC).unwrap();
    // a transient of 2 M steps
    let c2 = c.clone();
    let h = std::thread::spawn(move || bs_engine::analysis::tran(&c2, 2.0, 1e-6));
    let (f, _) = wait_progress();
    assert!(f > 0.0 && f < 1.0, "{f}");
    assert!(run_state::cancel());
    let t0 = Instant::now();
    let e = h.join().unwrap().expect_err("cancelled");
    assert_eq!(e[0].message, "Simulation cancelled.");
    assert!(t0.elapsed() < Duration::from_secs(2));
    assert!(run_state::progress().is_none() && !run_state::cancel(), "idle after the cancel");
    // the next run is not cancelled
    let w = bs_engine::analysis::tran(&c, 1e-4, 1e-6).expect("run after a cancel");
    assert!(w.t.len() > 50);
    // a DC sweep of many points
    let c3 = c.clone();
    let h = std::thread::spawn(move || bs_engine::analysis::dc_sweep(&c3, "V1", 0.0, 1.0, 1e-6));
    wait_progress();
    assert!(run_state::cancel());
    assert_eq!(h.join().unwrap().expect_err("cancelled sweep")[0].message, "Simulation cancelled.");
}
