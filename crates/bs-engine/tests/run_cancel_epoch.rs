//! Cancel stops the runs going at that moment, not one that starts right after (its own process: cancel is global).
use bs_engine::analysis::run_state;

#[test]
fn a_run_started_after_cancel_is_not_cancelled() {
    let old = run_state::begin();
    assert!(!old.tick(0.5));
    assert!(run_state::cancel());
    // the cancelled run has not reached its next check yet, and a new run starts beside it
    let new = run_state::begin();
    assert!(!new.tick(0.1), "the new run was cancelled by a Cancel from before it started");
    assert!(old.tick(0.6), "the old run stops");
    drop(old);
    assert!(!new.tick(0.2));
    assert!(run_state::cancel());
    assert!(new.tick(0.3), "a later Cancel stops it");
    drop(new);
    assert!(!run_state::cancel(), "idle");
    assert!(!run_state::begin().tick(0.0), "and the next run is fine");
}
