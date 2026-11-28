# Heatsink and junction, Advanced view (`ui/src/calc/adv/thermal/`)

The Advanced view of the thermal calculator (`../../defs/thermal.ts`). `model.ts` is a function-by-function port of the reference mockup math and carries `@ts-nocheck`. Tested by `ui/tests/calc-adv-parts.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | The math: junction to ambient through die-attach Foster stages, interface, heatsink or PCB copper, pulses, checks and warnings. |
| `place.ts` | Places the thermal network as an electrical circuit (1 A is 1 W, 1 ohm is 1 degC per W) and defines the Verify numbers. |
| `view.tsx` | The Advanced view. |
