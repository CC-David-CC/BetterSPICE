# Edge-case and fuzz suites (`tools/test/edge/`)

These suites push `bspice`, the MCP server and the UI's document code with hostile or broken input and report one JSON line per check (the runner contract of [tools/test](../README.md)). `edge_suite.py <group>` holds the case groups, such as regression tests of reported bugs, circuit limits, big part ladders, file formats, import structure and the MCP protocol. It runs `bspice` headless under a timeout and a memory limit through `edge_lib.py`. `fuzz_doc.py` and `fuzz_mcp.py` mutate example documents and MCP arguments, seeded by the ISO week number so a week's failures reproduce. `crash_recovery.py` and `crash-recovery.mjs` test crash recovery in the real app. The tier entries in `tiers.d/wp4.json` start these suites. Run one group with `python tools/test/edge/edge_suite.py <group> [--only ID,ID] [--list]`.

## Files

| File | What it does |
|---|---|
| `crash-recovery.mjs` | The script inside the real app for the crash-recovery test: unsaved work after a kill, on both start-up paths (session restore and autosave recovery). |
| `crash_recovery.py` | Starts the real app, makes an unsaved edit and a damaged autosave copy, kills it by process tree, restarts and checks the recovery. Needs the harness exe. |
| `edge_lib.py` | Shared helpers: runs the CLI headless under a timeout and memory limit, `check(...)` lines, and JSON-RPC to `bspice mcp`. |
| `edge_suite.py` | The edge-case groups, each case registered with `@case(group, id)`. |
| `fuzz_doc.py` | Mutated example documents through the CLI (validate, op) and the UI's `normalizeDoc`, with a differential check between the two loaders. |
| `fuzz_mcp.py` | The MCP surface under type-mutated arguments: wrong type, missing field, huge string, NaN, 1e300. The server must stay up and answer in time. |
| `ui_doc.mjs` | Loads the UI's document code (`normalizeDoc`, `applyOp`) through vite for the edge suites, to judge files and to fuzz. |

## Folders

| Folder | What it holds |
|---|---|
| `fixtures/` | Small broken or unusual circuits and libraries the cases open (bad versions, missing libraries, loops, extreme values). |
