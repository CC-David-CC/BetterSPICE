# bs-wasm, the engine as WebAssembly (`crates/bs-wasm/`)

A `wasm-bindgen` wrapper around `bs-engine` for the live view in the webview and the browser. `scripts/build-wasm.ps1` builds it into `ui/src/engine/wasm/pkg`. The JS side gets an `Engine` class (`advance`, `frame`, `sample`, `setParam`, `edit` and the logic and log readers) and the batch functions `op`, `tran`, `tranArrays`, `tranPick`, `ac`, `noise`, `loopgain`, `pz`, `dcSweep`, `validate`, `exportSpice` and `exportFaust` (with `faustInterface`, the inputs, outputs and controls a Faust program of the circuit can have, and `faustDrive`, the circuit's own sources, the export's model on them and the transient analysis, for the app's Faust tab), plus `fourier` and part helpers such as `quickModel`, `tlineCalc` and `importFile`. The Fourier export and the measurement twin that must call it are described below. Errors are thrown as a JS `Error` named `EngineError` that carries the full `Diag` array. The crate depends on `bs-engine`, `bs-parts` and `bs-import`. The feature `engine` links the real engine (without it the crate is an API-compatible stub that throws `E_ENGINE_MISSING`), `live-steps` turns on the exact step budget, and `script` keeps the Rhai `ctrl` part. [bs-live](../bs-live/) is the native twin that answers the same calls.

## The `fourier` export and the measurement twin

The export is `bs_engine::fourier::four`, the engine's one period-locked Fourier core, on the samples the caller has:

```rust
#[wasm_bindgen]
pub fn fourier(t: &[f64], y: &[f64], f0: f64, harmonics: Option<u32>, grid: Option<u32>,
               periods: Option<u32>, settle: Option<f64>) -> Result<JsValue, JsValue>
```

JS: `fourier(t: Float64Array, y: Float64Array, f0: number, harmonics?: number, grid?: number, periods?: number,
settle?: number)`. Every option may be `undefined` and keeps the ngspice-47 default (9 harmonics, 200 grid points per
period, 1 period, no settling guard). It returns the core JSON
`{f0, grid, periods, from, to, harmonics: [{n, freq, mag, phase_deg, norm_mag, norm_phase_deg}], thd, dc, rms}`, where
`thd` is a fraction (0.01 = 1 %), `dc` is the mean of the window samples and `rms` their total RMS (DC included). A bad
option, a run that does not reach the window or a signal with no component at `f0` throws `EngineError` whose `diags`
carry the core's `message` and `fix`.

The measurement twin, `ui/src/panels/measure/measure.ts`, must call this export for the `thd` and `thdn` kinds with the
signal's samples, `f0`, the definition's `harmonics` and `periods` and its `settle`, not a TypeScript copy of the
spectrum or the grid. It computes the same values as `bs-engine`'s `measure` module:

```ts
const r = fourier(t, y, f0, harmonics, undefined, periods, settle);
const h1 = r.harmonics[0].mag;
const thd  = 100 * r.thd;
const thdn = 100 * Math.sqrt(Math.max(r.rms * r.rms - r.dc * r.dc - h1 * h1 / 2, 0)) / Math.sqrt(h1 * h1 / 2);
```

The THD+N formula uses the same grid samples as the harmonics (`r.dc`/`r.rms`, never a second interpolation of the raw
transient, which reads a pure sine as several percent THD+N when it is sampled coarsely). The twin validates whole
numbers for `harmonics` and `periods` itself before the call: the export's `Option<u32>` truncates a non-integer (9.5
becomes 9) before the core can refuse it. A thrown `EngineError` becomes the measurement's note as
`diags[0].message + ' ' + diags[0].fix`. The two guards are computed in the twin with the same rules as Rust.
`W_FOUR_WINDOW` when `t_end + 1e-12 * span < t[0] + settle + periods / f0` (`apply: {"stop": need}`) and
`W_FOUR_STEP` when the largest gap between consecutive samples in `[from, to]` is over `1/(20*N*f0)` for `thd` or
`1/(max(20*N, 800)*f0)` for `thdn` (`apply: {"maxStep": bound}`), with the same message and fix text as the Rust kinds.
The `measure` tool's `diags` array is the shape to emit. The app's THD tab (`ui/src/panels/scope/spectrum.ts`) must call
the same export with the samples it plots instead of its own TypeScript spectrum maths. The UI note is in
[AGENT_API.md](../../docs/AGENT_API.md#the-ui-part).

## `exportSpice(bsc_json, hier?)`

`exportSpice` writes the ngspice netlist of a `.bsc` document (File > Export SPICE netlist). Called without the second argument it writes the flat deck exactly as before, `.end` included. `hier: true` returns the engine's hierarchical deck (`bs_engine::export_hier::to_spice_hier`, one `.subckt` per distinct sheet content, one `X` line per placement, a global label or power flag used inside a sheet as an extra port) plus the `.end` this entry point has always written. Sheets must be embedded: a browser build has no folder to read a sheet `file` from, and the engine reports the file it could not read. A vendor (`subckt`) part is refused with the engine's diag naming the part and the sheet, because there is no hierarchical vendor deck. The Tauri export `export_accurate_deck(json, path?, hier?)` refuses `hier: true` with the accurate-deck message (the accurate deck is flat and has no hierarchical form). The export dialog must pass the raw document to `exportSpice(json, true)` for a circuit without vendor models.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: `cdylib` and `rlib`, the features `engine`, `live-steps` and `script`, and the pinned `wasm-bindgen` version. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The crate source, `lib.rs`. |
