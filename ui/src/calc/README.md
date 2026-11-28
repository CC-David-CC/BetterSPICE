# Calculators (`ui/src/calc/`)

The calculator window under Tools > Calculators. `types.ts` defines the contract: a calculator is a pure description (`CalcDef`) with fields, how to solve them, formulas, visuals and buttons that edit the circuit. `CalcWindow.tsx` renders any `CalcDef` the same way. The definitions are in `defs/`, shared math in `lib/`, and the Advanced views (loaded on demand) in `adv/`. `state.ts` keeps each calculator's values, `run.ts` and `prep.ts` apply a button to the open circuit as one undo step, and `commands.ts` registers the commands that `shell/coreCommands.ts` loads. The tests are the `ui/tests/calc-*` files, run with `node --test ui/tests/<name>.test.mjs`.

## Files

| File | What it does |
|---|---|
| `CalcWindow.tsx` | The calculator window: list with search, fields with unit menus and solve chips, formulas, results, visuals and circuit buttons. |
| `Picker.tsx` | The calculator picker (Ctrl+Shift+C): search, suggestions from the selected parts, recent calculators and groups. |
| `Visuals.tsx` | Renderers for the visual kinds a calculator can show: Bode plot, x-y plot, SVG drawings and tables. |
| `calc.css` | Styles of the calculator window and picker. |
| `commands.ts` | Registers the picker shortcut, the Tools menu entry and one palette command per calculator (`registerCalcCommands`). |
| `prep.ts` | Works out what a calculator button does to the circuit: ops at a free spot, free names, measurements and analysis setup, what to open afterwards. |
| `run.ts` | Runs a button in the app (one undo step, select what was placed) and reads the open circuit for the calculators (selection, measured values, suggestions). |
| `state.ts` | Session state: which calculator is shown, each calculator's values, choices, solved field and units, and the recent list. |
| `types.ts` | The calculator contract: `CalcDef`, `Field`, `Choice`, `CalcState`, `Output`, `Solved`, `Formula` and `register`. |

## Folders

| Folder | What it holds |
|---|---|
| `adv/` | Advanced views, one folder per calculator, plus the shared kit. |
| `defs/` | The calculator definitions. Each file registers itself. |
| `lib/` | Shared pure helpers: complex math, ladder response, ladder placing, sketches. |
