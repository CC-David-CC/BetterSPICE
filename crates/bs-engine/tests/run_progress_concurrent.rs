//! Two runs at once keep their own progress: the share reported is the mean, never one run's last tick.
use bs_engine::analysis::run_state;

#[test]
fn concurrent_runs_have_their_own_fraction() {
    assert!(run_state::progress().is_none());
    let a = run_state::begin();
    let b = run_state::begin();
    a.tick(0.2);
    b.tick(0.8);
    let (f, _) = run_state::progress().unwrap();
    assert!((f - 0.5).abs() < 1e-9, "mean of 0.2 and 0.8, got {f}");
    // the short run writing again does not move the long one
    b.tick(0.99);
    let (f, _) = run_state::progress().unwrap();
    assert!((f - 0.595).abs() < 1e-9, "got {f}");
    drop(b);
    // a finished run counts as done: (0.2 + 1) / 2
    let (f, _) = run_state::progress().unwrap();
    assert!((f - 0.6).abs() < 1e-9, "got {f}");
    a.tick(1.0);
    drop(a);
    assert!(run_state::progress().is_none());
}
