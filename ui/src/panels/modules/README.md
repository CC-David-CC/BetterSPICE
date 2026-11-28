# Modules (`ui/src/panels/modules/`)

Modules are sheet boxes with named pins. Ctrl+G opens `ModuleDialog.tsx` for the name and proposed pins of a selection, and `ModulePins.tsx` is the pin window of a placed module (inputs and outputs, what each pin ties to inside, live voltage). `state.ts` holds the dialog state and actions, all document changes going through `applyOps`. The pure analysis is in `../../editor/modules.ts`. Tests: `ui/tests/modules.test.mjs` and `h1-modules.test.mjs`.

## Files

| File | What it does |
|---|---|
| `ModuleDialog.tsx` | The create dialog: name, proposed pins with direction. |
| `ModulePins.tsx` | The pin window of a placed module. |
| `state.ts` | Dialog state, which module the pin window shows, and its actions. |
