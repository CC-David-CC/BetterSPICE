# Wire gauge, heat and faults, Advanced view (`ui/src/calc/adv/wire/`)

The Advanced view of the wire calculator (`../../defs/wire.ts`): heat balance of one wire, ampacity and fault current. Uses the PCB helpers in `../pcbphys.ts`, `../pcbplace.ts` and `../pcbui.tsx`. Tested by `ui/tests/calc-adv-pcb.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | Heat balance and fault math for one insulated wire. |
| `place.ts` | Places the wire as a series resistance or a fault test and gives the Verify numbers. |
| `view.tsx` | The Advanced view. |
