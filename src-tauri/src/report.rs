//! `report` command: File -> Generate report. Builds the self-contained HTML report of a circuit
//! (same as `bspice report`) on a worker thread and returns it; with `out` it also writes the file.

/// `report({ json, path?, out?, fftProbe?, schematicSvg?, options? }) -> html`. `schematicSvg`: the editor's
/// exportSvg output (light theme), embedded instead of the CLI render so the report matches the app. `path` is the circuit file (names it in the
/// report and finds its `.verify.json` settings); `out` writes the HTML there as well.
#[tauri::command]
pub async fn report(json: String, path: Option<String>, out: Option<String>, fft_probe: Option<String>, schematic_svg: Option<String>, options: Option<serde_json::Value>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = path.unwrap_or_else(|| "untitled.bsc".into());
        // `options`: {sections, runMissing, theme, ran, reference, fftProbe, fftWindow} from the File > Generate report dialog
        let mut opts = bs_cli::report::ReportOptions::from_json(&options.unwrap_or(serde_json::json!({})))?;
        if opts.fft_probe.is_none() {
            opts.fft_probe = fft_probe;
        }
        opts.schematic_svg = schematic_svg;
        // a saved file resolves its child sheet files next to it. `tracked`: the progress bar and Cancel of the
        // Generate report dialog follow this build (a report that runs its analyses can take minutes)
        let html = bs_verify::report_progress::tracked(|| {
            if std::path::Path::new(&file).is_file() {
                bs_cli::report::generate_path(&json, std::path::Path::new(&file), &opts)
            } else {
                bs_cli::report::generate(&json, &file, &opts)
            }
        })?;
        if let Some(o) = out {
            // `out` comes from an agent call: it writes a report, not any file (BF-02)
            let ok = std::path::Path::new(&o).extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
            if !ok {
                return Err(format!("Cannot write the report to {o}: the file must end in .html or .htm."));
            }
            bs_cli::fsx::write_text(std::path::Path::new(&o), &html).map_err(|e| format!("Cannot write the report: {e}"))?;
        }
        Ok(html)
    })
    .await
    .map_err(|e| format!("The report worker stopped unexpectedly ({e}){}.", crate::desktop::last_panic_note()))?
}

/// `report_progress() -> { busy, stage, step, steps, runsDone, runs, fraction, cancelling }`: the report being built
/// by `report`, for the progress bar of File > Generate report.
#[tauri::command]
pub fn report_progress() -> serde_json::Value {
    let s = bs_verify::report_progress::snapshot();
    serde_json::json!({ "busy": s.busy, "stage": s.stage, "step": s.step, "steps": s.steps, "runsDone": s.runs_done, "runs": s.runs, "fraction": s.fraction, "cancelling": s.cancelling })
}

/// `report_cancel() -> bool`: stop the report being built at its next step or run (`report` then fails with
/// "The report was cancelled."). False when none is being built.
#[tauri::command]
pub fn report_cancel() -> bool {
    bs_verify::report_progress::cancel()
}

/// `verification_status() -> DeviceStatus[]`: per device type, the class ("exact" / "approximate"), the
/// suite result and, for approximate blocks, the measured "approximate ±x %" (`approx_pct`), for the
/// inspector and reports. Reads verification/status.json next to the app or the copy built into it.
#[tauri::command]
pub fn verification_status() -> Result<serde_json::Value, String> {
    let v = bs_cli::report::verification_status();
    serde_json::to_value(v).map_err(|e| format!("Cannot serialise the verification status: {e}."))
}
