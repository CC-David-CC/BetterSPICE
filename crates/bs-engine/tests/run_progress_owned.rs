//! Runs of two owners at once (the app window and a second browser tab, or an agent's run): each owner reads its own
//! progress and cancels only its own runs; a caller with no owner sees and cancels everything as before (HX2-5).
//! One test function: run_state is process-wide and the test harness runs functions on parallel threads.
use bs_engine::analysis::run_state;

#[test]
fn owners_read_and_cancel_only_their_runs() {
    assert!(run_state::progress().is_none());
    assert!(run_state::progress_of(7).is_none() && !run_state::cancel_of(7), "idle");
    let a = run_state::owned(7, run_state::begin);
    let b = run_state::owned(9, run_state::begin);
    let plain = run_state::begin();
    assert!(!a.tick(0.4) && !b.tick(0.1) && !plain.tick(0.7));
    let (fa, _) = run_state::progress_of(7).unwrap();
    let (fb, _) = run_state::progress_of(9).unwrap();
    assert!((fa - 0.4).abs() < 1e-12 && (fb - 0.1).abs() < 1e-12, "own shares: {fa} {fb}");
    // no owner: the shared mean over every run, as before
    let (f, _) = run_state::progress().unwrap();
    assert!((f - 0.4).abs() < 1e-12, "mean of 0.4, 0.1, 0.7: {f}");
    // a new run of owner 9 does not move owner 7's bar
    let b2 = run_state::owned(9, run_state::begin);
    assert!((run_state::progress_of(7).unwrap().0 - 0.4).abs() < 1e-12);
    assert!((run_state::progress_of(9).unwrap().0 - 0.05).abs() < 1e-12);
    // cancelling owner 9 stops its two runs only
    assert!(run_state::cancel_of(9));
    assert!(b.tick(0.2) && b2.tick(0.0), "owner 9 cancelled");
    assert!(!a.tick(0.5) && !plain.tick(0.8), "owner 7 and the plain run go on");
    drop(b);
    drop(b2);
    assert!(run_state::progress_of(9).is_none() && !run_state::cancel_of(9), "owner 9 idle");
    // a later run of owner 9 is not cancelled by the old request
    let b3 = run_state::owned(9, run_state::begin);
    assert!(!b3.tick(0.3));
    drop(b3);
    // a finished run counts as done for its owner: (0.5 + 1) / 2
    let a2 = run_state::owned(7, run_state::begin);
    a2.tick(1.0);
    drop(a2);
    assert!((run_state::progress_of(7).unwrap().0 - 0.75).abs() < 1e-12);
    // the shared cancel (no owner) still stops every run
    assert!(run_state::cancel());
    assert!(a.tick(0.6) && plain.tick(0.9));
    drop(a);
    drop(plain);
    assert!(run_state::progress().is_none() && run_state::progress_of(7).is_none());
    // owned() puts the thread's owner back
    run_state::owned(3, || run_state::owned(4, || ()));
    let r = run_state::begin();
    assert!(run_state::progress_of(3).is_none() && run_state::progress_of(4).is_none());
    drop(r);
}
