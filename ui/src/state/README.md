# Shared state (Preact signals)

- `circuit.ts`: the editor's state. The open circuit (`.bsc` document), selection, undo stack, edit API used by UI, hotkeys and the AI control API.
- `ui.ts`: the shell's state. Panels, view mode, theme, dialogs, activity log, agent presence.
- `sim.ts`: live engine state: running, speed, time, latest frame, diagnostics.

Every mutation goes through a function that records `{ author: 'user' | 'ai:<name>', summary, partIds }` into the activity log.
