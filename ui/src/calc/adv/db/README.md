# dB, levels and RF budget, Advanced view (`ui/src/calc/adv/db/`)

The Advanced view of the dB calculator (`../../defs/db.ts`): level conversions and an RF level budget across stages. `model.ts` is a function-by-function port of the reference mockup math and carries `@ts-nocheck`. Tested by `ui/tests/calc-adv-parts.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | The math: level conversions between units and wave shapes, a chain of stages from the input level and bandwidth, and warnings. |
| `place.ts` | Places a level generator or a chain of matched gain blocks and defines what the Verify tab compares. |
| `view.tsx` | The Advanced view. |
