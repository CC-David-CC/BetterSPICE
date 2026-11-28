//! Display scaling hook of the test builds (cargo feature `test-dialogs`, see testdialog.rs). Its own file because it needs
//! tauri and webview2-com: testdialog.rs uses only std, and tools/qa/inert-hook-proof.py compiles that file on its own to
//! prove the hooks are inert in a release build (with scale_webview in it, the proof stopped at "cannot find crate tauri", T1).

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
