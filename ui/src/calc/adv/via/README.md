# Via current, heat and signal, Advanced view (`ui/src/calc/adv/via/`)

The Advanced view of the via calculator (`../../defs/via.ts`): barrel resistance and current, thermal resistance and signal parasitics. Uses the PCB helpers in `../pcbphys.ts`, `../pcbplace.ts` and `../pcbui.tsx`. Tested by `ui/tests/calc-adv-pcb.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | Barrel area, current, thermal and parasitic math. |
| `pic.ts` | The thermal pad and cross-section drawings (`viPad`, `viXs`). |
| `place.ts` | Places the via as series resistance and inductance, or a stub test, and gives the Verify numbers. |
| `view.tsx` | The Advanced view. |
