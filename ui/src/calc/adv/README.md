# Advanced calculator views (`ui/src/calc/adv/`)

The Advanced views of the calculators: the deeper tab in the window, loaded only when opened (`load: () => import('../adv/<name>/view')` in each file of `../defs/`). Every calculator has a subfolder with a `model.ts` (pure math), a `place.ts` (the circuit it places and what its Verify tab compares) and a `view.tsx`. The files here are the shared pieces: `kit.tsx` (cards, tabs, number fields, tiles, tables), `plot.ts` (SVG plot), and the helpers of the analog, PCB and timing families. The behaviour is tested by the `ui/tests/calc-adv-*` tests (`node --test ui/tests/<name>.test.mjs`).

## Files

| File | What it does |
|---|---|
| `adv.css` | Styles of the Advanced views (kit pieces, tabs, tiles, tables). |
| `analog-draw.ts` | Draws a placed analog circuit in grid units and splits wires where another wire ends on them. |
| `analog-lib.ts` | Shared math of the analog views: complex numbers, a small nodal solver, the op-amp model with two poles. |
| `analog-ui.css` | Styles shared by the analog views. |
| `analog-ui.tsx` | View pieces shared by the analog views: inline drawing, bar list, check rows, verify table. |
| `kit.tsx` | Building blocks of every Advanced view: shell with section tabs, cards, input groups, number fields, pills, result tiles, check rows, parts list, warnings, tables. |
| `parts.css` | Extra styles for the LED, heatsink and dB views. |
| `pcb.css` | Styles of the PCB views (drawings and verify table). |
| `pcbphys.ts` | Shared physics constants and unit helpers of the PCB views (trace, via, impedance, wire). |
| `pcbplace.ts` | Circuits placed by the PCB views: line test, series parts, copper resistance and the measurements. |
| `pcbui.tsx` | View pieces shared by the PCB views: drawing, verify table, state helpers. |
| `plot.ts` | The x-y plotter of the Advanced views as SVG: lin or log axes, bands, markers, second axis, bars (`plotSvg`). |

## Folders

| Folder | What it holds |
|---|---|
| `atten/` | Attenuator pads (Pi, T, bridged T, minimum-loss L). |
| `buck/` | Buck and boost power stage with inductor and regulator pickers. |
| `crystal/` | Crystal load capacitors and oscillator margin. |
| `db/` | dB, levels and RF budget. |
| `divider/` | Voltage divider: best pairs, worst case, ADC input. |
| `filter/` | Active filters: Sallen-Key and multiple feedback. |
| `impedance/` | PCB trace impedance. |
| `lc/` | LC resonance and Q with real parts. |
| `led/` | LED driver. |
| `opamp/` | Op-amp gain stage with a picker. |
| `reactance/` | Reactance of real parts. |
| `tau/` | Time constant of RC and L over R circuits. |
| `thermal/` | Heatsink and junction temperature. |
| `timer555/` | 555 timer. |
| `timing/` | Helpers shared by the timing and resonance views. |
| `trace/` | PCB trace current and width. |
| `via/` | Via current, heat and signal. |
| `wire/` | Wire gauge, heat and faults. |
