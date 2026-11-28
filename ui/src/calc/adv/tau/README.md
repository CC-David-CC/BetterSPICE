# Time constant, Advanced view (`ui/src/calc/adv/tau/`)

The Advanced view of the time constant calculator (`../../defs/tau.ts`): the real step response of an RC (DC-bias capacitance, leakage, source resistance) and of an L over R coil with turn-off clamps. Tested by `ui/tests/calc-adv-timing.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Starting state of the view. |
| `model.ts` | Step response integrated numerically, settling, threshold delay, energy, tolerance band. |
| `place.ts` | Places the RC or RL circuit and defines what its run measures. |
| `view.tsx` | The Advanced view. |
