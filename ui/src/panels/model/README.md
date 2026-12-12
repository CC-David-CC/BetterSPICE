# Assign model dialog (`ui/src/panels/model/`)

The Assign model dialog (`ModelDialog.tsx`, `openModelDialog`): Library (compatible models), Quick model (datasheet basics to fitted parameters) and Advanced (raw parameters). `quick.ts` does the quick fit (through `bs-parts` in the WASM package, with a local fallback). `ModelCompare.tsx` overlays two or three candidate models, with the curves from `compareCurves.ts`.

## Files

| File | What it does |
|---|---|
| `ModelCompare.tsx` | Compares candidate models: key curves overlaid and key figures side by side. |
| `ModelSymbol.tsx` | The symbol a model draws (its LTspice .asy or its resistors), in the Assign model preview and the library hover card. Desktop only. |
| `ModelDialog.tsx` | The dialog with its Library, Quick model and Advanced tabs. `libraryDrawing` gives a placed or assigned library part its LTspice symbol or its network resistors. |
| `compareCurves.ts` | Diode I-V, MOSFET Id-Vgs and Rds(on), and BJT hFE curves of each model for the comparison. |
| `quick.ts` | Quick model: datasheet basics per kind to device parameters. |
