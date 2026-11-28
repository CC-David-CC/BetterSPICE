# LED driver, Advanced view (`ui/src/calc/adv/led/`)

The Advanced view of the LED calculator (`../../defs/led.ts`). The LED law is the engine's own model, so the placed circuit and the calculator agree. Tested by `ui/tests/calc-adv-parts.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | The math: LED model kit, resistor and current over supply and part corners, strings, rating checks and warnings. |
| `place.ts` | Places the resistor driver and gives the engine law for the Verify tab (`ledOps`, `cornerOps`, `ledVerify`). |
| `view.tsx` | The Advanced view. |
