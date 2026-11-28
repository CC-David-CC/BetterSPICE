# UI audit tools (`tools/ui-audit/`)

This folder holds audits of the running UI. `audit.mjs` opens every view, menu and dialog at 1920x1080 and 1440x900, injects `checks.js` into the page and reports clipped text, overlapping text and text cut by the viewport. It exits 1 when anything is found. `hotkeys.mjs` reads the command registry and the editor key table (`EDITOR_KEYS`) from the running app, writes `docs/HOTKEYS.md` and fails on a conflicting binding. `perf.mjs` measures the frame rate of the whole shell with a stress circuit. `tools/qa/ui-suite/f15-layout.mjs` reuses `checks.js` inside the real app. Run `node tools/ui-audit/audit.mjs` (it builds and serves `ui/` itself) or pass the URL of a running server.

## Files

| File | What it does |
|---|---|
| `allow.json` | Known false positives of the audit, each with an id, the kind, a pattern for the element and text, and the reason. |
| `audit.mjs` | The audit driver: scenarios, window sizes, screenshots, and the allow list. |
| `checks.js` | Runs inside the page as `window.__uiAudit()` and returns the list of problems. |
| `hotkeys.mjs` | Builds the hotkey map from the running app, writes `docs/HOTKEYS.md` and fails on conflicts (`--check` writes nothing). |
| `perf.mjs` | Frame-rate check with a stress circuit: editor fps, page animation-frame rate and main-thread busy time per frame. |
| `shot.mjs` | Screenshot helper: `node tools/ui-audit/shot.mjs <url> <out.png> [width] [height]`. |
