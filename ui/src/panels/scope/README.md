# Bottom dock and live scope (`ui/src/panels/scope/`)

The bottom dock (`Dock.tsx`): Scope, Bode, FFT, Console, Diagnostics, Activity, Logic and Guide tabs, with pop-out windows (`popout.ts`). The live scope header, chips and menus are `TraceChip.tsx`, `TracePicker.tsx`, `ScopeMenu.tsx` and `ScaleLimits.tsx`. `FftPanel.tsx` shows the live spectrum with the maths in `spectrum.ts`. `ProbeSuggest.tsx` offers key nets of an empty scope, found by `keyNets.ts`. State and options: `scope-state.ts`, `scope-options.ts`, `scopes.ts`, `scale-limits.ts`, `trace-stats.ts`. Tests: `ui/tests/key-nets.test.mjs` and the tests named for the pure files.

## Files

| File | What it does |
|---|---|
| `Dock.tsx` | The bottom dock and the pop-out host (`Dock`, `Popouts`). |
| `FftPanel.tsx` | The FFT tab: window, averaging, units, markers. |
| `ProbeSuggest.tsx` | Suggested probes in the empty scope. |
| `ScaleLimits.tsx` | Min and Max fields of a plot's Scale menu. |
| `ScopeMenu.tsx` | Right-click menu of a live scope pane. |
| `TraceChip.tsx` | A trace's name chip in a legend. |
| `TracePicker.tsx` | The "+" list of nets and parts to add as traces. |
| `band.css` | Styles of the tolerance band label in the scope header. |
| `keyNets.ts` | Picks key nets (outputs, labelled nets, rails, switching nodes, input) from the netlist. |
| `popout.ts` | Detachable scope windows rendered through a portal. |
| `probe-suggest.css` | Styles of the suggested probes. |
| `scale-limits.ts` | Hand-set y limits per unit (`parseLimit`). |
| `scope-options.ts` | Scope display options: visibility, scale, trigger, stacking, stats, hold. |
| `scope-state.ts` | Zoom and cursor commands shared by the header buttons and the viewer. |
| `scopes.ts` | Multiple live scopes: which pane each probe is in. |
| `spectrum.ts` | Spectrum maths: windows, FFT, averaging, units, peaks, THD, SNR, SINAD, SFDR. |
| `trace-chip.css` | Styles of trace chips in the Analysis legend. |
| `trace-stats.ts` | Window indexes and per-trace statistics. |
| `mathLive.ts` | Waveform math in the live scope. |
