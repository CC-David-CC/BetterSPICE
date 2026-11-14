//! Test hook for the native file dialogs (Open, Save, Import, CSV, picture). Built only with the cargo feature
//! `test-dialogs`, which no release, installer or CI build turns on: without it `take` is a constant `None`, the
//! environment variable below is not even a string in the binary, and the dialogs are the system's own.
//!
//! With the feature AND the environment variable `BSPICE_TEST_DIALOG_FILE` set, a dialog does not open. The next line of
//! that queue file is its answer (a path, or `cancel`), removed from the file when taken. An empty or missing queue
//! answers "cancelled", so a test can never hang on a dialog. Every dialog is also appended to `<queue file>.log` as
//! `kind<TAB>title<TAB>suggested name` (the test reads what the app asked for).

#[cfg(feature = "test-dialogs")]
pub fn take(kind: &str, title: &str, suggested: Option<&str>) -> Option<Option<std::path::PathBuf>> {
    use std::io::Write;
    let q = std::env::var_os("BSPICE_TEST_DIALOG_FILE")?;
    let q = std::path::PathBuf::from(q);
    let mut log = q.clone().into_os_string();
    log.push(".log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log) {
        let _ = writeln!(f, "{kind}\t{title}\t{}", suggested.unwrap_or(""));
    }
    let text = std::fs::read_to_string(&q).unwrap_or_default();
    let mut lines = text.lines();
    let first = lines.next().map(|s| s.trim().to_string()).unwrap_or_default();
    let rest: Vec<&str> = lines.collect();
    let _ = std::fs::write(&q, rest.join("\n"));
    if first.is_empty() || first.eq_ignore_ascii_case("cancel") {
        return Some(None);
    }
    Some(Some(std::path::PathBuf::from(first)))
}

/// Release and every other build: no hook.
#[cfg(not(feature = "test-dialogs"))]
#[inline(always)]
pub fn take(_kind: &str, _title: &str, _suggested: Option<&str>) -> Option<Option<std::path::PathBuf>> {
    None
}

#[cfg(test)]
mod tests {
    #[cfg(not(feature = "test-dialogs"))]
    #[test]
    fn without_the_feature_the_hook_never_answers() {
        std::env::set_var("BSPICE_TEST_DIALOG_FILE", "C:/nowhere/q.txt");
        assert!(super::take("open", "t", None).is_none());
    }

    #[cfg(feature = "test-dialogs")]
    #[test]
    fn queue_answers_in_order_and_cancels_when_empty() {
        let d = std::env::temp_dir().join(format!("bs-td-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let q = d.join("q.txt");
        std::fs::write(&q, "C:/a.bsc\ncancel\nC:/b.bsc").unwrap();
        std::env::set_var("BSPICE_TEST_DIALOG_FILE", &q);
        assert_eq!(super::take("open", "t", None), Some(Some("C:/a.bsc".into())));
        assert_eq!(super::take("save", "t", Some("x.bsc")), Some(None));
        assert_eq!(super::take("open", "t", None), Some(Some("C:/b.bsc".into())));
        assert_eq!(super::take("open", "t", None), Some(None));
        std::env::remove_var("BSPICE_TEST_DIALOG_FILE");
        assert_eq!(super::take("open", "t", None), None);
    }
}
