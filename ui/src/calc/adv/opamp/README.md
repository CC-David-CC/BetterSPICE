# Op-amp gain stage, Advanced view (`ui/src/calc/adv/opamp/`)

The Advanced view of the op-amp calculator (`../../defs/opamp.ts`): inverting, non-inverting and difference stages checked as a whole circuit (swing, input range, slew, phase margin, DC errors) with a picker that ranks catalog op-amps. Tested by `ui/tests/calc-adv-analog.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data-sample.ts` | Sample rows for the op-amp picker, used until the catalog carries the picker file. |
| `data.ts` | The picker data and ranking: rows from the catalog, ranked against the stage. |
| `defaults.ts` | The view's state and defaults. |
| `model.ts` | Gain stage math: resistor pairs for a target gain, bandwidth, swing, errors, phase margin. |
| `place.ts` | Places a 5-pin op-amp carrying the datasheet keys of the picked part with its resistors. |
| `view.css` | Styles of the view and the picker. |
| `view.tsx` | The Advanced view and its op-amp picker. |
