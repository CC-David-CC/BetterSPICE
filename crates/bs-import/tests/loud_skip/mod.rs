//! Loud skips for the corpus tests (audit item 1.2). Same behaviour as `bs_ngspice::testing::skip`, which bs-import
//! cannot use (no dependency on bs-ngspice): a missing corpus prints the standard SKIPPED line, or panics when
//! `BS_REQUIRE_ALL=1` (the release tiers set it), so a missing LTspice, KiCad or EasyEDA folder never passes as green.
//! Use it with `mod loud_skip;` at the top of a test file (this folder is not a test crate of its own).
#![allow(dead_code)]

/// A test (or a part of one) that cannot run for `reason`. Call it, then return or continue.
pub fn skip(reason: &str) {
    if std::env::var("BS_REQUIRE_ALL").is_ok_and(|v| {
        let v = v.trim();
        !(v.is_empty() || v == "0" || v.eq_ignore_ascii_case("false"))
    }) {
        panic!("BS_REQUIRE_ALL=1: test cannot run and a skip counts as a failure: {reason}");
    }
    eprintln!("SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): {reason}");
}
