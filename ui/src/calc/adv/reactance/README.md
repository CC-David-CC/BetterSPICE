# Reactance, Advanced view (`ui/src/calc/adv/reactance/`)

The Advanced view of the reactance calculator (`../../defs/reactance.ts`): impedance of a real part against frequency (ESR, ESL, mounting inductance, DC bias, winding capacitance) and two capacitors in parallel. Tested by `ui/tests/calc-adv-timing.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Starting state: a 100 nF 0603 X7R 16 V capacitor at 1 MHz and an inductor. |
| `model.ts` | Ideal and real reactance, self-resonance, apparent value and Q. |
| `place.ts` | Places the part with its parasitics driven by a 1 A AC current source. |
| `view.tsx` | The Advanced view. |
