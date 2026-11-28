# Calculator helpers (`ui/src/calc/lib/`)

Pure helpers shared by the calculator definitions in `../defs/`: complex arithmetic and the ladder response in `num.ts`, the circuit placer in `ladder.ts`, the SVG circuit card in `sketch.ts`, and the selected-part lookup in `fromParts.ts`. None of them touch the DOM, so the calc tests load them directly in Node.

## Files

| File | What it does |
|---|---|
| `fromParts.ts` | `fromParts`: a field's value from the selected parts (`part:r`, `part:r:2`). Null when no selected part has it. |
| `ladder.ts` | `ladderOps`: the ops that place a source, a ladder of series and shunt parts, a load, ground and IN and OUT probes. |
| `num.ts` | Complex numbers, standard E series, ABCD ladder response, Butterworth and Chebyshev prototype values, the -3 dB point. |
| `sketch.ts` | `ladderSketch`: the circuit card of a calculator as a themed SVG. |
