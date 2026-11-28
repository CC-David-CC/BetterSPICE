# Live engine runtime (`ui/src/engine/live/`)

The live simulation runs off the UI thread. `live.worker.ts` is the Web Worker entry and hosts `LiveCore` from `core.ts`, which owns the engine (WASM with the JS engine as a per-document fallback). `client.ts` is the UI-thread side (`LiveClient`): it starts the worker and runs the same core on the UI thread when a worker cannot start. `protocol.ts` defines the messages between them. `native.ts` stands in for the WASM `Engine` class on the desktop app and reaches the native engine. `band.worker.ts` and `bandCore.ts` run one corner engine of the live tolerance band. `state/sim.ts` is the main caller.

## Files

| File | What it does |
|---|---|
| `band.worker.ts` | Web Worker of one corner engine of the live tolerance band. |
| `bandCore.ts` | `BandCore`: runs one corner copy of the circuit on the WASM live engine. |
| `client.ts` | UI-thread side of the live engine: worker start and fallback to the UI thread. |
| `core.ts` | `LiveCore`: owns the live engine and runs it free of the UI frame loop. |
| `live.worker.ts` | Web Worker entry of the live engine. |
| `native.ts` | Page side of the native live engine of the desktop app, with the same methods as the WASM `Engine`. |
| `protocol.ts` | Messages between the UI thread and the live core. |
| `snaps.ts` | Stores the whole live frame at the scope sample spacing so a paused playhead reads the moment under it. |
