# Derating tab (`ui/src/panels/derate/`)

Analysis > Derating: every rated part against its rating, with PASS, DERATE or SMOKE. The rows come from the backend (`bspice derate`, `get_derating`, the engine's `stress::derate`). The report's derating section uses the same rows. Tests: `ui/tests/derate-view.test.mjs`.

## Files

| File | What it does |
|---|---|
| `DerateResult.tsx` | The tab's result: stresses heaviest first with a bar against the rating, the count, the parts likely to smoke first, the parts with no rating. |
| `derate.ts` | The backend's rows sorted and counted for the tab and the report. Pure functions. |
| `derate.css` | Styles of the tab. |
