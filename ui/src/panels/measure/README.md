# Named measurements (`ui/src/panels/measure/`)

The named measurements of the Analysis view: a table of the circuit's measurements on the shown result (value, limits, PASS or FAIL), an editor and CSV export. `measure.ts` is pure (it twins `crates/bs-engine/src/measure.rs`, which the headless tools and tests use) and `MeasurePanel.tsx` is the panel. Test: `ui/tests/measure.test.mjs`.

## Files

| File | What it does |
|---|---|
| `MeasurePanel.tsx` | The table and editor. |
| `measure.css` | Styles of the table and editor. |
| `measure.ts` | Measurement definitions, evaluation on a result, pass and fail limits. |
