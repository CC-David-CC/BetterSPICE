# bs-verify source (`crates/bs-verify/src/`)

`lib.rs` is the entry: suite and sidecar handling, `verify_file`, `verify_circuit`, `auto_spec`, the per-signal comparison and the text summary. The other modules are the comparison numerics, the closed-form and approximate-class checks, the vendor-model check, and the report and HTML builders. `par.rs` runs independent circuits on the thread count of `bs_engine::threads`.

## Files

| File | What it does |
|---|---|
| `approx.rs` | Approximate-class fixtures (power blocks, op-amp macromodel, controller ICs, mixed-signal blocks): the same small circuit in `bs-engine` and in ngspice, with the figures a designer reads off (gain, bandwidth, ripple, delay) and their error. |
| `compare.rs` | Comparison numerics: common grids, linear interpolation and the error metrics. |
| `decks.rs` | Writes out the netlists `bspice verify` feeds ngspice, one deck per analysis, with the suite's options and with each simulator's defaults. |
| `html.rs` | The self-contained HTML verification report: summary first, then per circuit overlay plots and the error trace. |
| `lib.rs` | Suite layout, sidecar reading (`verify_file`, `verify_text`, `verify_circuit`, `auto_spec`), naming against ngspice (`ng_name`), the per-analysis comparison, edge checks and the text table. |
| `measure.rs` | Waveform measurements for the report (min, max, mean, RMS, peak to peak, frequency, duty, rise and fall time, ripple), FFT and Bode margins. |
| `par.rs` | Runs independent jobs side by side with `std::thread::scope`, results in input order. |
| `periodic.rs` | Steady-state comparison of free-running oscillators by period, mean, RMS and levels instead of point by point. |
| `plot.rs` | Inline SVG line charts for the HTML reports, coloured through CSS variables. |
| `report.rs` | The circuit report (`bspice report`): schematic picture, parts, operating point, waveforms, Bode, FFT, diagnostics and the verification status of each device class. |
| `report_html.rs` | The report's page, number formatting and section renderers, which only turn finished data into HTML or SVG. |
| `report_progress.rs` | Progress of the report being built, polled by the desktop app, with Cancel at the next step. |
| `report_run.rs` | The analyses behind a report: which are available, running them from the circuit's own settings and keeping the results the sections need. |
| `report_sec.rs` | The sections of the report, one function each, returning HTML with inline SVG plots. |
| `spectrum.rs` | Spectrum maths for the report: windows, a real FFT, tones, THD, THD+N, SNR, SINAD and SFDR, matching the live FFT tab. |
| `suite.rs` | Suite features beyond the ngspice comparison: closed-form `expect` checks, hand-written reference netlists, noise comparison, element-less nets, thread planning. |
| `vendor.rs` | The vendor-model check: reading the model file, extracting and converting the named `.model` or `.subckt`, and comparing against a direct ngspice run that includes the untouched file. |
