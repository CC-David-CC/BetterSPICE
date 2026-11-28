# Crystal load capacitors, Advanced view (`ui/src/calc/adv/crystal/`)

The Advanced view of the crystal calculator (`../../defs/crystal.ts`): load capacitors with their uncertainty, the oscillator margin (critical transconductance and negative resistance), drive level and the frequency budget. Tested by `ui/tests/calc-adv-timing.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Starting state and presets: a 16 MHz AT-cut crystal and a 32.768 kHz tuning fork, plus accuracy needs of interfaces. |
| `model.ts` | Load capacitance, pulling, critical transconductance, drive level and frequency budget math. |
| `place.ts` | Places the load check circuit: AC source, C1, C2 with strays, the crystal and a 1 ohm sense resistor. |
| `view.tsx` | The Advanced view. |
