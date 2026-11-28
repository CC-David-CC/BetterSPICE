# UI suite check families (`tools/qa/ui-suite/`)

The UI suite starts the app once, connects once and runs every check in the same page. `core.mjs` is the framework: `check({ id, tier, prio, family, timeout }, fn)` registers a check, `Ctx.reset()` returns the page to a known state between checks, and `runAll` runs them and prints one JSON line each. `../ui-suite.mjs` imports every `f<number>*.mjs` file of this folder, and `../ui-suite.py` starts the exe. Tier tags are quick, prerelease and weekly. List the checks without starting anything with `node tools/qa/ui-suite.mjs --list`. The tier runner in [tools/test](../../test/README.md) runs the suite. The ids (B3-10 and so on) are the suite's check numbers.

## Files

| File | What it does |
|---|---|
| `core.mjs` | The framework: `check`, `checks`, the `Ctx` class (`reset`, the native dialog queue), the test documents `DIVIDER` and `blankDoc`, and `runAll`. |
| `f03-registry.mjs` | Command registry lint: unique ids and labels, one command per key, menu paths, disabled hints, and `docs/HOTKEYS.md` agreement. |
| `f10-commands.mjs` | Runs every registered command once from a known state and requires no error, no hang and a visible effect. |
| `f11-files.mjs` | Native-dialog commands, file journeys, import and export in the real app, using the test hook for the native dialogs. |
| `f12-hotkeys.mjs` | Every default hotkey fires its command, and browser accelerator keys go through the real Windows key path. |
| `f13-dialogs.mjs` | Each dialog opens, takes focus, traps Tab, closes on Esc, returns focus to the canvas and answers Enter. |
| `f14-textscan.mjs` | Scans the visible text of every view, dialog, dock tab and calculator for the writing rules (no em dash, semicolon, exclamation mark). |
| `f15-layout.mjs` | Layout audit (clipped, overlapping, cut text) on scenes at several window sizes, using `tools/ui-audit/checks.js`. |
| `f16-baselines.mjs` | Screenshot baselines: scenes compared pixel by pixel with stored pictures, with masks for what changes by itself. |
| `f17-drawing.mjs` | Drawing journeys with the real mouse and keyboard: place every part, wires, junctions, labels, probes, undo and redo. |
| `f19-views.mjs` | Scope, Bode, FFT, Logic, dock, look and feel, console, diagnostics and activity views. |
| `f20-analysis.mjs` | Every analysis kind from Setup and from its command, with numbers against closed forms of an RC circuit and a divider. |
| `f21-inspector.mjs` | The Inspector for every part type (typed values, arrow keys, undo) and library search, chips and place. |
| `f22-slider-range.mjs` | An Inspector slider's range and Log setting stay with the part through drags, selection changes, undo, copy, save and reopen. |
| `f23-wizard.mjs` | The Part Wizard for each template builds a `.bspart` that names the part and carries a symbol. |
| `f24-calcs.mjs` | Every calculator opens, shows a result, reacts to input, and its Place button is one undo step. |
| `f25-tours.mjs` | The Quick tour: every step reached by its own button, and leaving the tour restores the user's circuit and settings. |
| `f31-modules.mjs` | Sheets and modules: a module made from a selection leaves the answer unchanged and Up returns to the parent. |
| `f34-access.mjs` | Accessibility: names for icon buttons, labels, focus ring, text contrast on both themes, keyboard-only reach, no keyboard trap. |
