# Symbol editor (`ui/src/symbol-editor/`)

The editor for part symbols (format in [SYMBOL_FORMAT.md](../../../docs/SYMBOL_FORMAT.md)). `openSymbolEditor` (exported from `index.ts`) opens `SymbolEditor.tsx` as a modal: a grid canvas with pin and graphics tools, an IC box generator, auto placement from a pin list, an orientation preview and a live audit. It saves into a `.bspart` symbol section or a `.bssym` file through `editor/userlib.ts`. `model.ts` has the pure helpers (pin lists to pins, IC box, body fit, hit testing) so the UI, the tests and agents build symbols the same way. Opened from the Part Wizard and from `editor/partSymbolEdit.ts`.

## Files

| File | What it does |
|---|---|
| `SymbolEditor.tsx` | The modal editor: canvas, pin tool, graphics tools, IC box, preview, audit and save. |
| `index.ts` | Public API: opens the symbol editor. |
| `model.ts` | Pure helpers: `parsePinList`, `icBox`, `fitBody` and hit testing. |
| `style.ts` | Styles of the editor from the design tokens (`SYMED_STYLE`). |
