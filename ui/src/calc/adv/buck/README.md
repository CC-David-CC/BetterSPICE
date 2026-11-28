# Buck and boost power stage, Advanced view (`ui/src/calc/adv/buck/`)

The Advanced view of the buck and boost calculator (`../../defs/buck.ts`): the stage over its input range, the inductor and capacitor checks, losses and heat, and two library pickers that rank real inductors and regulators by running the whole design with each. `lib.ts` loads the picker libraries from the catalog when present and falls back to `data.ts`. Tested by `ui/tests/calc-adv-power.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Built-in inductor and regulator samples used until the catalog picker files are present. |
| `lib.ts` | Loads the inductor and regulator libraries for the pickers, once, with the samples as fallback. |
| `model.ts` | The pure math: the stage over its operating range, peak currents, inductor and capacitor checks, losses, ranking of library parts. |
| `pickers.tsx` | The inductor picker and the regulator picker. |
| `place.ts` | The circuits the view places: the stage at one corner, the three corners, the top library inductors as vendor models. |
| `regplace.ts` | "Place with this model": the vendor regulator as its subcircuit with the power stage drawn around it. |
| `view.css` | Styles of the part chips and picker stats. |
| `view.tsx` | The Advanced view with its section tabs from design to verify in simulation. |
