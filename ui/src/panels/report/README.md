# Report generation (`ui/src/panels/report/`)

File > Generate report: a self-contained HTML report with the schematic picture, part list, operating point, probe waveforms and measurements. `ReportDialog.tsx` chooses the sections, `report.ts` calls the desktop `report` command (the Rust builder in `crates/bs-verify`, also used by `bspice report`) and in a plain browser writes a shorter HTML report itself, `run.ts` tracks the run for `ReportProgress.tsx` (step, bar, time, Cancel), `options.ts` is the pure choice of sections and session facts, and `wave-stats.ts` computes the statistics of one waveform. Tests: `ui/tests/report-options.test.mjs` and `report-stats.test.mjs`.

## Files

| File | What it does |
|---|---|
| `ReportDialog.tsx` | The dialog to choose sections and whether to run missing analyses. |
| `ReportProgress.tsx` | Progress panel with Cancel over the canvas. |
| `options.ts` | Report sections and what the app tells the builder about this session. |
| `report.css` | Width of the report dialog. |
| `report.ts` | Generates the report: the desktop command, or the browser report. |
| `run.ts` | State of the report being made. |
| `wave-stats.ts` | Statistics of one report waveform (`waveStats`). |
