//! How often the app asks (M3): at most once a day. The time and result of the last check are kept in a small file
//! (`update-check.json` in the settings folder); a start inside the day shows what that check found, with no request.
//! A failed check (offline, rate limit) is tried again after an hour, never at every start. The manual "Check now" always
//! asks and records its answer. The off switch of the settings is the caller's: when it is off, `quiet` is never called.
use crate::net::CheckResult;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// A good answer is kept this long.
pub const DAY_SECS: u64 = 24 * 3600;
/// A check that failed is repeated after this long.
pub const RETRY_SECS: u64 = 3600;

#[derive(Serialize, Deserialize)]
struct Saved {
    /// unix seconds of the check
    at: u64,
    /// the version that asked: a new version asks again
    current: String,
    result: CheckResult,
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn load(file: &Path) -> Option<Saved> {
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

fn save(file: &Path, at: u64, current: &str, result: &CheckResult) {
    let s = Saved { at, current: current.into(), result: result.clone() };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(b) = serde_json::to_vec(&s) {
        let tmp = file.with_extension("tmp");
        if std::fs::write(&tmp, b).is_ok() {
            let _ = std::fs::rename(&tmp, file);
        }
    }
}

/// The saved answer when it is still good at `now`.
pub fn saved_if_fresh(file: &Path, current: &str, now: u64) -> Option<CheckResult> {
    let s = load(file)?;
    let age = now.saturating_sub(s.at);
    let ttl = if s.result.ok { DAY_SECS } else { RETRY_SECS };
    // a clock set back is not a reason to wait: only a time that lies ahead of `now` by more than a day is distrusted
    (s.current == current && age < ttl && s.at <= now + DAY_SECS).then_some(s.result)
}

/// The quiet check at the start: the saved answer inside the day, else `ask()`, which is then saved.
pub fn quiet(file: &Path, current: &str, now: u64, ask: impl FnOnce() -> CheckResult) -> CheckResult {
    if let Some(r) = saved_if_fresh(file, current, now) {
        return r;
    }
    forced(file, current, now, ask)
}

/// "Check now": always asks, and records the answer.
pub fn forced(file: &Path, current: &str, now: u64, ask: impl FnOnce() -> CheckResult) -> CheckResult {
    let r = ask();
    save(file, now, current, &r);
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("bs-update-sched-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d.join("update-check.json")
    }
    fn good(latest: &str) -> CheckResult {
        CheckResult { ok: true, latest: latest.into(), source: "site".into(), ..Default::default() }
    }
    #[test]
    fn asks_once_a_day_and_keeps_the_answer() {
        let f = tmp("day");
        let n = Cell::new(0);
        let ask = || { n.set(n.get() + 1); good("1.0.1") };
        assert_eq!(quiet(&f, "1.0.0", 1000, ask).latest, "1.0.1");
        assert_eq!(quiet(&f, "1.0.0", 1000 + DAY_SECS - 1, ask).latest, "1.0.1");
        assert_eq!(n.get(), 1, "the second start inside the day asks nobody");
        quiet(&f, "1.0.0", 1000 + DAY_SECS, ask);
        assert_eq!(n.get(), 2, "a day later it asks again");
        // the manual check always asks
        forced(&f, "1.0.0", 1000 + DAY_SECS + 5, ask);
        assert_eq!(n.get(), 3);
        // a new version of the app asks again at once
        quiet(&f, "1.0.1", 1000 + DAY_SECS + 6, ask);
        assert_eq!(n.get(), 4);
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }
    #[test]
    fn a_failed_check_is_repeated_after_an_hour_not_at_every_start() {
        let f = tmp("fail");
        let n = Cell::new(0);
        let ask = || { n.set(n.get() + 1); CheckResult { ok: false, rate_limited: true, error: "limit".into(), ..Default::default() } };
        quiet(&f, "1.0.0", 5000, ask);
        let r = quiet(&f, "1.0.0", 5000 + RETRY_SECS - 1, ask);
        assert!(r.rate_limited);
        assert_eq!(n.get(), 1);
        quiet(&f, "1.0.0", 5000 + RETRY_SECS, ask);
        assert_eq!(n.get(), 2);
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }
    #[test]
    fn a_broken_file_is_no_reason_to_stop_asking() {
        let f = tmp("broken");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(&f, "{not json").unwrap();
        assert!(saved_if_fresh(&f, "1.0.0", 10).is_none());
        assert_eq!(quiet(&f, "1.0.0", 10, || good("1.0.0")).latest, "1.0.0");
        assert!(saved_if_fresh(&f, "1.0.0", 11).is_some());
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }

    /// A clock that was set back a little is no reason to ask again; a saved time more than a day ahead of the clock
    /// is not trusted (the file is wrong or stale in a way no wait can fix).
    #[test]
    fn a_saved_time_from_the_future_is_not_trusted() {
        let f = tmp("future");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        save(&f, 10_000 + DAY_SECS, "1.0.0", &good("1.0.1"));
        assert!(saved_if_fresh(&f, "1.0.0", 10_000).is_some(), "a small clock difference is used");
        save(&f, 10_000 + 2 * DAY_SECS, "1.0.0", &good("1.0.1"));
        assert!(saved_if_fresh(&f, "1.0.0", 10_000).is_none(), "a time more than a day ahead is not trusted");
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }
}
