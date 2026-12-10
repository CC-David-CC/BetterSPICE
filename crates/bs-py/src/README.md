# `crates/bs-py/src`

The module's source, one file per concern. `lib.rs` declares the `#[pymodule]` and the exception, and re-exports
nothing else: the classes are the files below.

| File | What it holds |
|---|---|
| `lib.rs` | The `betterspice` module: `__version__`, `BspiceError`, the classes, and the module docstring that states the native-engine scope. |
| `circuit.rs` | `Circuit` (load, from_json, apply, op, tran, ac, dc, measure, diags, export_spice, to_json, save, summary, name, path) and `ApplyResult`. The document is `Arc<serde_json::Value>` behind a mutex, every analysis releases the GIL for the whole run. |
| `result.rs` | `Result` (`RunKind` for op, tran, dc and ac), the name resolution (exact series, then `bs_engine::wavemath`), the read-only numpy cache and `Result.to_json`. |
| `measure.rs` | `Measurements` and `Measurement`, the definition parsing and `bs_engine::measure::eval_all_with_diags` on the run's data. |
| `diag.rs` | `Diag`, the `EngineError` -> `BspiceError` mapping (code, message, fix and every diagnostic) and the diagnostic list. |
| `json.rs` | Python objects to `serde_json::Value` and back, for the document, the ops, the measurement definitions and `Diag.apply`. |
| `numpy.rs` | The one `f64` / `Complex64` copy into a numpy array, flagged not writeable. |
| `build.rs` | Building the engine `Circuit` from the document (sheet files, the app's document checks) and the native-engine vendor-model refusal. This is the module `build`, not the cargo build script at the crate root. |
