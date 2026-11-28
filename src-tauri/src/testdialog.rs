//! Test hook for the native file dialogs (Open, Save, Import, CSV, picture). Built only with the cargo feature
//! `test-dialogs`, which no release, installer or CI build turns on: without it `take` is a constant `None`, the
//! environment variable below is not even a string in the binary, and the dialogs are the system's own.
//!
//! With the feature AND the environment variable `BSPICE_TEST_DIALOG_FILE` set, a dialog does not open. The next line of
//! that queue file is its answer (a path, or `cancel`), removed from the file when taken. An empty or missing queue
//! answers "cancelled", so a test can never hang on a dialog. Every dialog is also appended to `<queue file>.log` as
//! `kind<TAB>title<TAB>suggested name` (the test reads what the app asked for).
//!
//! The same feature carries the other hooks the real-exe tests need: `answer` (the Save / Don't save / Cancel box),
//! `update_keys` (a test signing key for the update test) and `scale_webview` (125 % and 150 % display scaling).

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

/// The native message boxes that ask a question (Save / Don't save / Cancel when the window closes with unsaved work).
/// With the feature AND `BSPICE_TEST_MESSAGE_FILE` set, the box does not open: the next line of that queue file is the
/// button pressed, taken by its label (`Save`, `Don't save`, `Cancel`). An empty or missing queue, or a label the box
/// does not have, presses the last button (Cancel), so a test can never hang on a box and never loses work by accident.
/// Every box is appended to `<queue file>.log` as `title<TAB>message<TAB>buttons` (newlines in the message written as
/// the two characters `\n`, buttons separated by `|`).
#[cfg(feature = "test-dialogs")]
pub fn answer(title: &str, message: &str, buttons: &[&str]) -> Option<String> {
    use std::io::Write;
    let q = std::path::PathBuf::from(std::env::var_os("BSPICE_TEST_MESSAGE_FILE")?);
    let mut log = q.clone().into_os_string();
    log.push(".log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log) {
        let _ = writeln!(f, "{title}\t{}\t{}", message.replace('\n', "\\n"), buttons.join("|"));
    }
    let text = std::fs::read_to_string(&q).unwrap_or_default();
    let mut lines = text.lines();
    let first = lines.next().map(|s| s.trim().to_string()).unwrap_or_default();
    let rest: Vec<&str> = lines.collect();
    let _ = std::fs::write(&q, rest.join("\n"));
    let last = buttons.last().map(|b| b.to_string()).unwrap_or_default();
    Some(buttons.iter().find(|b| b.eq_ignore_ascii_case(&first)).map(|b| b.to_string()).unwrap_or(last))
}

#[cfg(not(feature = "test-dialogs"))]
#[inline(always)]
pub fn answer(_title: &str, _message: &str, _buttons: &[&str]) -> Option<String> {
    None
}

/// The keys an update or a patch must be signed with. Release builds: the release key only. Test builds (the feature)
/// also trust the public key in `BSPICE_TEST_UPDATE_KEY` (64 hex digits), so the update test can sign a patch with a key
/// it made for the run and serve it from a local test server. The real signing key never leaves the build PC.
#[cfg(feature = "test-dialogs")]
pub fn update_keys(release: &str) -> String {
    match std::env::var("BSPICE_TEST_UPDATE_KEY") {
        Ok(k) if k.trim().len() == 64 && k.trim().bytes().all(|b| b.is_ascii_hexdigit()) => format!("{release},{}", k.trim()),
        _ => release.to_string(),
    }
}

#[cfg(not(feature = "test-dialogs"))]
#[inline(always)]
pub fn update_keys(release: &str) -> String {
    release.to_string()
}

/// Display scaling in test builds: `BSPICE_TEST_SCALE=1.25` (0.5 to 4) gives the window's WebView2 that rasterization
/// scale, the one Windows gives it on a 125 % display, and stops it following the monitor. The hidden test desktop is
/// always at 100 %, and this makes the page come up as on a 125 % or 150 % screen: `devicePixelRatio` 1.25, CSS pixels
/// = window pixels / 1.25. Release builds: nothing.
#[cfg(all(feature = "test-dialogs", windows))]
pub fn scale_webview<R: tauri::Runtime>(w: &tauri::WebviewWindow<R>) {
    let Some(scale) = std::env::var("BSPICE_TEST_SCALE").ok().and_then(|s| s.trim().parse::<f64>().ok()).filter(|s| (0.5..=4.0).contains(s)) else { return };
    let _ = w.with_webview(move |pw| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller3;
        use windows_core::Interface;
        // SAFETY: COM calls on the controller tauri hands out, on the thread it runs this closure on
        unsafe {
            if let Ok(c3) = pw.controller().cast::<ICoreWebView2Controller3>() {
                let _ = c3.SetShouldDetectMonitorScaleChanges(false);
                let _ = c3.SetRasterizationScale(scale);
            }
        }
    });
}

#[cfg(not(all(feature = "test-dialogs", windows)))]
#[inline(always)]
pub fn scale_webview<R: tauri::Runtime>(_w: &tauri::WebviewWindow<R>) {}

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

    #[cfg(feature = "test-dialogs")]
    #[test]
    fn message_queue_presses_the_named_button_and_cancel_otherwise() {
        let d = std::env::temp_dir().join(format!("bs-tm-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let q = d.join("m.txt");
        let _ = std::fs::remove_file(d.join("m.txt.log"));
        std::fs::write(&q, "Don't save\nsave\nNope").unwrap();
        std::env::set_var("BSPICE_TEST_MESSAGE_FILE", &q);
        let b = ["Save", "Don't save", "Cancel"];
        assert_eq!(super::answer("Unsaved changes", "a\nb", &b).as_deref(), Some("Don't save"));
        assert_eq!(super::answer("Unsaved changes", "a", &b).as_deref(), Some("Save"));
        assert_eq!(super::answer("Unsaved changes", "a", &b).as_deref(), Some("Cancel"), "a label the box does not have: the last button");
        assert_eq!(super::answer("Unsaved changes", "a", &b).as_deref(), Some("Cancel"), "empty queue: the last button");
        let log = std::fs::read_to_string(d.join("m.txt.log")).unwrap();
        assert!(log.starts_with("Unsaved changes\ta\\nb\tSave|Don't save|Cancel\n"), "{log}");
        std::env::remove_var("BSPICE_TEST_MESSAGE_FILE");
        assert_eq!(super::answer("t", "m", &b), None);
    }

    #[cfg(feature = "test-dialogs")]
    #[test]
    fn a_test_update_key_is_trusted_beside_the_release_key_only_when_it_is_a_key() {
        std::env::set_var("BSPICE_TEST_UPDATE_KEY", "ab".repeat(32));
        assert_eq!(super::update_keys("rel"), format!("rel,{}", "ab".repeat(32)));
        std::env::set_var("BSPICE_TEST_UPDATE_KEY", "not a key");
        assert_eq!(super::update_keys("rel"), "rel");
        std::env::remove_var("BSPICE_TEST_UPDATE_KEY");
        assert_eq!(super::update_keys("rel"), "rel");
    }

    #[cfg(not(feature = "test-dialogs"))]
    #[test]
    fn without_the_feature_no_box_is_answered_and_no_test_key_is_trusted() {
        std::env::set_var("BSPICE_TEST_MESSAGE_FILE", "C:/nowhere/m.txt");
        assert!(super::answer("t", "m", &["Save", "Cancel"]).is_none());
        std::env::remove_var("BSPICE_TEST_MESSAGE_FILE");
        std::env::set_var("BSPICE_TEST_UPDATE_KEY", "ab".repeat(32));
        assert_eq!(super::update_keys("rel"), "rel");
        std::env::remove_var("BSPICE_TEST_UPDATE_KEY");
    }
}
