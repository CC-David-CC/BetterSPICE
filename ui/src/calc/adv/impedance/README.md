# Trace impedance, Advanced view (`ui/src/calc/adv/impedance/`)

The Advanced view of the impedance calculator (`../../defs/impedance.ts`). `model.ts` uses the engine's own formulas (`crates/bs-engine/src/devices/ext/tline_geom.rs`) so the calculator and the placed transmission line agree. Tested by `ui/tests/calc-adv-pcb.test.mjs`.

## Files

| File | What it does |
|---|---|
| `model.ts` | Line geometry to impedance for microstrip, stripline and differential pairs, with dispersion, checks and warnings. |
| `pic.ts` | The cross-section drawing (`zXs`). |
| `place.ts` | Places the transmission line part and defines the numbers its Verify tab compares. |
| `view.tsx` | The Advanced view. |
