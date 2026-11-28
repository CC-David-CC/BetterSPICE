# PCB trace current and width, Advanced view (`ui/src/calc/adv/trace/`)

The Advanced view of the trace calculator (`../../defs/trace.ts`): IPC-2152 current and width with modifiers, resistance, drop and heat. Uses the PCB helpers in `../pcbphys.ts`, `../pcbplace.ts` and `../pcbui.tsx`. Tested by `ui/tests/calc-adv-pcb.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | Current, width, rise and resistance math with the baseline and modifiers. |
| `pic.ts` | The cross-section drawing (`trXs`). |
| `place.ts` | Places a series or line test circuit and gives the numbers the Verify tab compares. |
| `view.tsx` | The Advanced view. |
