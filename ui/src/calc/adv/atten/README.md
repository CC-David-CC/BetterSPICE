# Attenuator pads, Advanced view (`ui/src/calc/adv/atten/`)

The Advanced view of the attenuator calculator (`../../defs/atten.ts`): Pi, T, bridged T and minimum-loss L pads with equal or unequal port impedances. `model.ts` is the math, `place.ts` places the pad with the ladder placer of `../../lib/ladder.ts`, and `view.tsx` is the view. Tested by `ui/tests/calc-adv-analog.test.mjs`.

## Files

| File | What it does |
|---|---|
| `defaults.ts` | The view's state and defaults, kept apart from the model so the calculator list stays light. |
| `model.ts` | Pad values from the two-port Z parameters for Pi, T, bridged T and minimum-loss L. |
| `place.ts` | Places a source behind Z1, the pad and a Z2 load with IN and OUT probed. |
| `view.css` | Styles of the view. |
| `view.tsx` | The Advanced view: pad values, power per resistor, mismatch and parasitic response, verify table. |
