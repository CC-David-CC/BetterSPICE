//! Loud skips for tests that need ngspice (audit item 1.2).
//!
//! A test that cannot run says so on stderr with the line "SKIPPED", and the reason names the library file that is
//! missing and the environment variable that points at it. When `BS_REQUIRE_ALL=1` is set (the release tiers set it),
//! the same test fails instead, so a missing ngspice, model folder or package can never pass as a green run.

/// True when `BS_REQUIRE_ALL` is set to anything but empty, `0` or `false`.
pub fn require_all() -> bool {
    std::env::var("BS_REQUIRE_ALL").is_ok_and(|v| switch_on(&v))
}

fn switch_on(v: &str) -> bool {
    let v = v.trim();
    !(v.is_empty() || v == "0" || v.eq_ignore_ascii_case("false"))
}

/// The reason a test that needs the ngspice library cannot run: the library's file name on this system and the
/// variable that names its folder.
pub(crate) fn missing_library_reason(what: &str) -> String {
    format!(
        "ngspice library not found: {} is not there (set BSPICE_NGSPICE to the library or its folder, or run scripts/fetch-ngspice.ps1): {what}",
        crate::library_name()
    )
}

/// A test that cannot run for `reason`: panics under `BS_REQUIRE_ALL=1`, otherwise prints a SKIPPED line.
/// Call it, then return from the test.
pub fn skip(reason: &str) {
    skip_with(reason, require_all())
}

/// [`skip`] with the decision given, so a test can check both ways without changing the process environment.
fn skip_with(reason: &str, fail: bool) {
    if fail {
        panic!("BS_REQUIRE_ALL=1: test cannot run and a skip counts as a failure: {reason}");
    }
    eprintln!("SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): {reason}");
}

/// True when the ngspice library is found. When it is not, the skip is reported (see [`skip`]) and false is returned.
/// `what` names the test or file in the message.
pub fn ngspice_present(what: &str) -> bool {
    if crate::find_library().is_some() {
        return true;
    }
    skip(&missing_library_reason(what));
    false
}

/// At the top of a test that needs ngspice: returns from the test with a loud SKIPPED line when the library is
/// missing, and fails the test instead when `BS_REQUIRE_ALL=1`.
#[macro_export]
macro_rules! require_ngspice {
    () => {
        if !$crate::testing::ngspice_present(concat!(file!(), ":", line!())) {
            return;
        }
    };
}

/// A loud skip for any other reason (missing model folder, package, tool): prints SKIPPED, or fails under
/// `BS_REQUIRE_ALL=1`, then returns from the test.
#[macro_export]
macro_rules! skip_test {
    ($($arg:tt)*) => {{
        $crate::testing::skip(&format!("{}:{}: {}", file!(), line!(), format!($($arg)*)));
        return;
    }};
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switch_values() {
        for on in ["1", "true", "yes", " 1 "] {
            assert!(switch_on(on), "{on:?}");
        }
        for off in ["", "0", "false", "FALSE", "  "] {
            assert!(!switch_on(off), "{off:?}");
        }
    }

    #[test]
    fn the_missing_library_reason_names_the_file_and_the_variable() {
        let m = missing_library_reason("a_test.rs:12");
        assert!(m.contains("ngspice library not found"), "{m}");
        assert!(m.contains(crate::library_name()), "{m}");
        assert!(m.contains("BSPICE_NGSPICE"), "{m}");
        assert!(m.contains("a_test.rs:12"), "{m}");
    }

    #[test]
    fn a_skip_is_loud_and_fails_only_under_require_all() {
        assert!(std::panic::catch_unwind(|| skip_with("no model folder", false)).is_ok(), "without the switch a skip returns");
        let failed = std::panic::catch_unwind(|| skip_with("no model folder", true)).expect_err("BS_REQUIRE_ALL=1 must fail the test");
        let msg = failed.downcast_ref::<String>().cloned().or_else(|| failed.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        assert!(msg.contains("BS_REQUIRE_ALL=1"), "{msg}");
        assert!(msg.contains("no model folder"), "{msg}");
    }
}
