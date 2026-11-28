# Live measurements panel (`ui/src/panels/measurements/`)

The Measurements panel: live V, I and P for every part from the simulation frame. A click selects the part and pans to it, and a filter box and sortable columns find a part on a big circuit. `valueOf.ts` writes the value column.

## Files

| File | What it does |
|---|---|
| `Measurements.tsx` | The panel. |
| `valueOf.ts` | The text of the value column ("4.7 µF", "12 V · 50 Hz", the model name). |
