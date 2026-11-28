# 555 timer, Advanced view (`ui/src/calc/adv/timer555/`)

The Advanced view of the 555 calculator (`../../defs/timer555.ts`): design from a target with the exact charge and discharge model, tolerance and drift, chip limits and the placed check. Tested by `ui/tests/calc-adv-timing.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Chip presets (NE555, TLC555, LMC555, ICM7555) and the starting state. |
| `model.ts` | Exact timing from the thresholds, charge heads and loads, for astable and monostable. |
| `place.ts` | Places the astable or monostable circuit with the chip keys and tolerance on R and C. |
| `view.tsx` | The Advanced view. |
