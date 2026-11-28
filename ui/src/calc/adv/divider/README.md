# Voltage divider, Advanced view (`ui/src/calc/adv/divider/`)

The Advanced view of the divider calculator (`../../defs/divider.ts`): best standard pairs, worst case over tolerance and temperature, the ADC input with leakage and sampling, ratings and a Monte Carlo run. Tested by `ui/tests/calc-adv-analog.test.mjs`.

## Files

| File | What it does |
|---|---|
| `defaults.ts` | The view's state and defaults. |
| `model.ts` | Best pairs, worst-case corners, tolerance and temperature drift, ADC error, Monte Carlo. |
| `place.ts` | Places V1, R1 over R2 and the load (a resistor or the ADC pin with its leakage). |
| `view.css` | Styles of the view. |
| `view.tsx` | The Advanced view with its tabs. |
