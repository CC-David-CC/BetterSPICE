# bs-wasm, the engine as WebAssembly (`crates/bs-wasm/`)

A `wasm-bindgen` wrapper around `bs-engine` for the live view in the webview and the browser. `scripts/build-wasm.ps1` builds it into `ui/src/engine/wasm/pkg`. The JS side gets an `Engine` class (`advance`, `frame`, `sample`, `setParam`, `edit` and the logic and log readers) and the batch functions `op`, `tran`, `tranArrays`, `tranPick`, `ac`, `noise`, `loopgain`, `pz`, `dcSweep`, `validate` and `exportSpice`, plus `fourier` and part helpers such as `quickModel`, `tlineCalc` and `importFile`. `fourier(t, y, f0, harmonics?, grid?, periods?, settle?)` is `bs_engine::fourier::four`, the engine's one period-locked Fourier core: it returns the harmonics (`n`, `freq`, `mag`, `phase_deg`, `norm_mag`, `norm_phase_deg`), the window and the THD of the last whole periods, with the ngspice defaults for every option that is left out. So the app's THD tab must call this export with the samples it plots, not the TypeScript copy in `ui/src/panels/scope/spectrum.ts`; the UI part and its note are in [AGENT_API.md](../../docs/AGENT_API.md#the-ui-part). Errors are thrown as a JS `Error` named `EngineError` that carries the full `Diag` array. The crate depends on `bs-engine`, `bs-parts` and `bs-import`. The feature `engine` links the real engine (without it the crate is an API-compatible stub that throws `E_ENGINE_MISSING`), `live-steps` turns on the exact step budget, and `script` keeps the Rhai `ctrl` part. [bs-live](../bs-live/) is the native twin that answers the same calls.

## `exportSpice(bsc_json, hier?)`

`exportSpice` writes the ngspice netlist of a `.bsc` document (File > Export SPICE netlist). Called without the second argument it writes the flat deck exactly as before, `.end` included. `hier: true` returns the engine's hierarchical deck (`bs_engine::export_hier::to_spice_hier`, one `.subckt` per distinct sheet content, one `X` line per placement, a global label or power flag used inside a sheet as an extra port) plus the `.end` this entry point has always written. Sheets must be embedded: a browser build has no folder to read a sheet `file` from, and the engine reports the file it could not read. A vendor (`subckt`) part is refused with the engine's diag naming the part and the sheet, because there is no hierarchical vendor deck. The Tauri export `export_accurate_deck(json, path?, hier?)` refuses `hier: true` with the accurate-deck message (the accurate deck is flat and has no hierarchical form); the export dialog must pass the raw document to `exportSpice(json, true)` for a circuit without vendor models.

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: `cdylib` and `rlib`, the features `engine`, `live-steps` and `script`, and the pinned `wasm-bindgen` version. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The crate source, `lib.rs`. |
