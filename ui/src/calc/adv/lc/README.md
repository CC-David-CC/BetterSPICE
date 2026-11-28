# LC resonance and Q, Advanced view (`ui/src/calc/adv/lc/`)

The Advanced view of the LC calculator (`../../defs/lc.ts`): the real tank with inductor Q and self-resonance, capacitor loss and ESL, board stray, loaded and unloaded Q, and tolerance against bandwidth. Tested by `ui/tests/calc-adv-timing.test.mjs`.

## Files

| File | What it does |
|---|---|
| `data.ts` | Starting state: a series circuit of 10 uH and 100 pF at 5 MHz with datasheet-style part figures. |
| `model.ts` | Resonance, Q, insertion loss and tolerance math with real part parasitics. |
| `place.ts` | Places the AC source, the tank or series LC with the parasitics set on the parts. |
| `view.tsx` | The Advanced view. |
