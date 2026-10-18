# Shared state (Preact signals)

- `circuit.ts`: owned by the **editor** agent. The open circuit (`.bsc` document), selection, undo stack, edit API used by UI, hotkeys and the AI control API.
- `ui.ts`: owned by the **ui-shell** agent. Panels, view mode, theme, dialogs, activity log, agent presence.
- `sim.ts`: owned by the **editor** agent. Live engine state: running, speed, time, latest frame, diagnostics.

Every mutation goes through a function that records `{ author: 'user' | 'ai:<name>', summary, partIds }` into the activity log.
