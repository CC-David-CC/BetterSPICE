# Live suite check groups (`tools/qa/live/tests/`)

Each file here is one group of checks for [suite.mjs](../suite.mjs). A group exports `items(tier)` (the work items) and `run(item)` (the checks of one item). It uses the helpers of `../lib.mjs` such as `check`, `loadWasm`, `viteLoad`, `runRows` and `compareSignal`. Tolerances come from `TOL` and `WINDOW` in `../lib.mjs`. The check ids (LV-EX1, LV-ID1 and so on) name the property under test. Run a group alone with `node tools/qa/live/suite.mjs --tier quick --only accuracy`.

## Files

| File | What it does |
|---|---|
| `accuracy.mjs` | Exact live against a converged Simulate, Balanced worst step, JS fallback against WASM live, start state and the Setup method note. Five LV-JS2 cases get their approved per-case checks (`JS2_CASE`): a converged reference, the start-phase rule for free-running oscillators, and the interleaved converter's per-period figures against its converged reference with the drive-rate assertion beside them. |
| `edits.mjs` | Mid-run edits (parameter, frequency, topology) against a restart reference, and time accumulation on WASM and the JS fallback. |
| `identity.mjs` | Bit-for-bit identity: native live equals WASM live, repeat runs, extended edit schedules, big boards, native Simulate equals WASM Simulate. |
| `page.mjs` | Page-side code against the engine: Fast quality sines, probe values equal engine numbers, scope rows keep each bin's extremes. |
| `vendor.mjs` | Every example with a vendor part: the live view must name each part it leaves open or approximates, never silently. |
