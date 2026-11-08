# BetterSPICE agent API

AI agents are first-class users: they read and edit the same document, drive the same view and run the same simulations as the person at the keyboard, and the person watches every step. Three ways in, one method set:

| Way in | Transport | When |
|---|---|---|
| **MCP** (`bspice mcp`) | stdio, newline-delimited JSON-RPC 2.0 | Claude Code / any MCP client. Forwards to the running app when it is reachable, else edits `.bsc` files headlessly. |
| **Control API** | WebSocket JSON-RPC 2.0 on `ws://127.0.0.1:47800` | Custom agents and scripts talking to the desktop app (or to `bspice serve` + a browser tab). |
| **Files + CLI** | `.bsc` / `.bspart` JSON, `bspice validate/op/tran/ac/dc/render` | Batch work, CI. The app reloads an open file in place when it changes on disk. |

## Setup

### Claude Code

```
cargo build -p bs-cli --release
claude mcp add bspice -- C:\path\to\BetterSPICE\target\release\bspice.exe mcp
```

or in `.mcp.json` / `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "bspice": {
      "command": "C:\\path\\to\\BetterSPICE\\target\\release\\bspice.exe",
      "args": ["mcp"],
      "env": { "BSPICE_AGENT_NAME": "claude" }
    }
  }
}
```

The agent name (shown to the user as `ai:<name>` in the presence bar, activity log and AI badges) is the MCP client's `clientInfo.name`, or `BSPICE_AGENT_NAME`. `BSPICE_PORT` overrides 47800.

### Raw WebSocket

1. Read the token from `%APPDATA%\BetterSPICE\agent-token` (created by the app or `bspice serve` on first run; `~/.config/BetterSPICE/agent-token` elsewhere).
2. Connect to `ws://127.0.0.1:47800/?token=<token>&agent=<name>` (or send `{"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"…","agent":"…"}}` first, or pass `Authorization: Bearer <token>`).
3. Call `hello`, then `subscribe` to receive events.

Only 127.0.0.1 is bound. Browser pages from non-local origins are refused.

### Browser UI (dev mode)

`bspice serve` runs the same server without a window. A UI tab on `http://localhost:5173` connects its agent bridge to `ws://127.0.0.1:47800/ui`, and agents connect as usual. Only that origin (and those in `BSPICE_UI_ORIGIN`, comma separated) may connect as the UI without the token; a tab on another port sets `localStorage.setItem('bspice.agentToken', '<token>')`. Turn the tab's relay off with `localStorage.setItem('bspice.agentRelay', 'off')`.

## Coordinates, ids and ops

- Integer **grid units** (1 unit = 20 px at zoom 1). Pins are listed in the order given in `docs/DEVICES.md`.
- Element ids: part ids (`R1`), wires `w:x1,y1,x2,y2`, labels `l:<name>@x,y`, probes `p:<label>`.
- Every edit is an **op**; a batch (`apply`) is one undo step. Ops are the same ones the editor uses for the user's own clicks (`ui/src/editor/docops.ts`), so user and AI edits are indistinguishable except for the author.

| Op | Fields | Effect |
|---|---|---|
| `add` | `part: {type, id?, variant?, p?, pins? \| at, rot?, mirror?}` | Add a part. With `at`, the editor places the symbol (rotation in quarter turns); with `pins`, exact pin points. Missing `id` gets the next free one (`R4`). |
| `wire` | `a: [x,y], b: [x,y], via?: 'hv' \| 'vh'` | Add a wire; a diagonal request becomes two segments. T-junctions split automatically. |
| `move` | `ids, dx, dy` | Move elements; attached wires follow. |
| `rotate` | `ids, dir?: 1 \| -1` | Rotate 90° about the selection centre. |
| `mirror` | `ids` | Mirror horizontally. |
| `set` | `id, key, value` | Parameter (SI units, plain numbers), or `variant`, `id` (rename), `pins`, `type` (sources only: switch between `vdc`, `vsin`, `vpulse`, `vpwl`, `battery`, `idc`, `isin`; values carried over). `id: "$doc"` sets document keys. |
| `del` | `ids` | Delete elements (probes of deleted parts go too). |
| `label` | `name, at` | Net label: same name = same net. |
| `probe` | `probe: {label, kind: 'v'\|'i'\|'vd', at? \| part?, scope?}` | Scope probe. `scope` = scope pane index (0 = first; default: the pane the user last clicked). Move one later with `{op: 'set', id: 'p:<label>', key: 'scope', value: n}`. |
| `doc` | `key, value` | `name`, `description`, `category`, `sim.<key>`. |
| `create_symbol` | `symbol: {id, name?, body, pins: [{name, number, at, side, role}], graphics?, variants?}, replace?` | Store a custom symbol in the document (`symbols`) and the user library (docs/SYMBOL_FORMAT.md). Validation errors name the pin and field. |
| `create_part` | `bspart: {...}, replace?` | Store a part definition (docs/BSPART.md, optional `symbol` section) in the document (`partDefs`, by MPN) and the user library. |
| `place_part` | `partRef, at, rot?, mirror?, id?, p?` | Place a part from the document, the user library or `parts/library` (MPN or file name); its definition and symbol are embedded in the document. `rot`: quarter turns or 90/180/270. |
| `add` with a custom symbol | `part: {type, symbol: "<symbol id>", symPins: ["1", ["2","6"], ...], symVariant?, at, rot?}` | Plain add drawn with a custom symbol: `symPins[i]` = the symbol pin number(s) of device pin `i` (a list ties several package pins, e.g. two GND pins, to one device pin). |

Every op carries its author: `user` or `ai:<name>`. The server sets it from the connection; agents do not need to send it.

## Methods

Requests are JSON-RPC 2.0. Params are objects. MCP tools have the same names and arguments (plus `get_events`).

| Method | Params | Result |
|---|---|---|
| `hello` | `{agent?}` | `{app, version, agent, author, ui, methods, events}`; `ui` tells whether a window is connected. |
| `auth` | `{token, agent?}` | as `hello` |
| `subscribe` | `{events?: string[]}` (default all) | `{subscribed}` |
| `unsubscribe` | | |
| `ping` | | `"pong"` |
| `open_circuit` | `{path}` or `{json}`, `newTab?` | the circuit (as `get_circuit`); like File > Open it replaces only the empty start document, otherwise it opens a new tab (`newTab` forces either) |
| `get_circuit` | | `{path, dirty, doc, selection, view: {zoom, center}}` (headless: `{path, circuit: {counts, parts, wires (with ids), labels, probes, sim}}`) |
| `save_circuit` | `{path?}` | `{saved, path}` |
| `apply` | `{ops: Op[]}` | `{applied, summary, added: ids}`; an invalid op rejects the whole batch with a message naming it |
| `add_part` | the `add` op's `part` fields | as `apply`; with `p.modelId` (a catalog id) the part also gets that model's live-view values from `model-params` (values given in `p` win) |
| `add_wire` | `{a, b, via?}` | as `apply` |
| `set_param` | `{id, key, value}` | as `apply` |
| `delete` | `{ids}` | as `apply` |
| `move` | `{ids, dx, dy}` | as `apply` |
| `select` | `{ids}` | `{selection}` |
| `view_focus` | `{ids}` or `{points}` | `{applied}` (false when the user turned off Follow AI) |
| `view_set` | `{zoom, center: [x,y]}` | `{applied}` |
| `open_panel` | `{name}`: inspector, diagnostics, activity, console, logic, scope, bode, fft (dock tabs leave the Analysis view), examples, palette, wizard, simsetup | `{opened}` |
| `set_mode` | `{mode}`: schematic, analysis, split | `{mode}` |
| `show_trace` | `{probe}` (probe label) | `{shown}` |
| `annotate` | `{at, text}` | `{id}`: a pinned note on the canvas |
| `run_live` | `{speed?}` (sim seconds per wall second) | `{running, speed}` |
| `pause` | | `{running: false, t}` |
| `simulate` | `{analysis: op\|tran\|ac\|dc, stop?, maxStep?, source?, fStart?, fStop?, ptsPerDec?, start?, step?}`; numbers may be SI strings (`"10m"`) | `{analysis, signals, points, measurements, diags}`; data via `get_waveform` |
| `get_measurements` | `{names?}` | `{live: {t, probes}, last: {analysis, measurements: {<signal>: {min, max, mean, rms, pp, final, points}}}, missing?, note?}`; `missing` lists asked-for names the run does not have |
| `get_energy` | `{mode?: average\|instant (average), windowMs? (800, up to 5000), limit? (40)}` | App only. The Energy view's ledger of the live simulation: `{t, mode, running, windowMs, measurable, reason?, input, load, loss, stored, residual, residualRel, balanced, efficiency, gross, energy, check: {storedPower, dEdt, diff, rel}, unread, parts: [{id, type, role, p, heat, loss, stored, energy}], partsTotal, note?}`. `measurable` is false when an average cannot be trusted at this timebase (a switching circuit whose edges the engine's steps miss): `reason` says why, `input`, `load`, `loss`, `stored` and `efficiency` are null and `parts` is empty. Try again at a slower timebase or with `mode: instant`. `heat` is `max(0, p)` for dissipating parts. Watts and joules. `p` is the power the part absorbs (negative: it gives). `role` is source, load, loss, cap, ind, magnetic or module. `efficiency` is null when no load is marked: name the load resistor RL or set its parameter `load` to true. The meter runs for `windowMs` and stops again if the view is off |
| `get_waveform` | `{name, maxPoints? (500), from?, to?}` | tran/dc `{name, unit, x, y}`, ac `{name, f, magDb, phaseDeg}`; `from >= to` or a window outside the run is an error |
| `get_diags` | | `{diags: Diag[]}` (code, message, fix, parts, at, time) |
| `screenshot` | | `{png: <data URL or base64>, width, height, source}` |
| `list_parts` | `{query?}` | `{parts: [{path, mpn, manufacturer, kind, description}]}` (the repo `parts/` tree) |
| `create_symbol` | `{symbol, replace?}` | as `apply` (the `create_symbol` op) |
| `create_part` | `{bspart, replace?}` (op) or legacy `{path, part}` (writes the file) | as `apply` / `{written, diags}` |
| `place_part` | `{partRef, at, rot?, mirror?, id?, p?}` | as `apply` |
| `parts.list` (MCP `parts_list`) | `{query?, kind?: part\|symbol\|all, source?: user\|library}` | `{location, parts: [{id, kind, source, file, name, description, type, variant, symbol, error?}], docParts}`; ids `user:<file>` / `lib:<file>` |
| `parts.get` (MCP `parts_get`) | `{id}` (id, file name or MPN) | the item plus `data` (the .bspart / .bssym) |
| `symbols.list` (MCP `symbols_list`) | `{builtin?}` | `{symbols: [{id, name, source, file?}], builtin?: [{type, variant, name}]}` |
| `list_examples` | `{query?, category?, offset?, limit?}` (`query`: every word must appear in the name, file, category or description) | `[{path, file, name, category, description}]` |
| `open_example` | `{path}` or `{name}` (path, file name or title), `newTab?` | as `get_circuit`; like `open_circuit` it replaces only the empty start document, otherwise it opens a new tab; the example opens as an unsaved copy (no file path), so edits and `save_circuit` never write to the shipped file (`save_circuit {path}` saves a copy) |
| `import_file` | `{path}` or `{name, base64}`; `flat?`, `addSupplies?` (true), `open?` (true), `newTab?` (opens like `open_circuit`) | `{opened, name, report: {matched, unmatched, warnings, ...}, diags, counts}`: KiCad / EasyEDA Pro via bs-import |
| `run_analysis` | as `simulate`, plus `out` (AC output net), `all` (true: every signal of the run) | runs in the Analysis view the user sees (switches to split view when Follow AI is on); `{analysis, shown, elapsedMs, signals, points, measurements, missing?, note?}`: the probed signals (as plotted), every node voltage and current with `all: true`; `get_waveform` reads it |
| `get_report` | `{out?, fftProbe?, maxChars? (12000), html?}` | `{out, bytes, text}`: the self-contained HTML report (`bspice report`), written to `out` (MCP default: next to the circuit or the temp folder), `text` = its readable content |
| `verify_circuit` | | bs-verify result: `{name, devices, analyses: [{kind, pass, signals: [{name, max_abs, tol, pass, detail}]}], pass, skipped?, error?, spec}` (bs-engine vs ngspice; `.verify.json` next to the file, else automatic settings) |
| `get_engine_input` | | `{path, doc}`: the document the engines run (root flattened, tied package pins as labels) |
| `get_events` (MCP only) | | events received since the last call |

View methods (`select`, `view_*`, `open_panel`, `set_mode`, `show_trace`, `annotate`, `run_live`, `pause`) and `place_part` (the symbol geometry lives in the editor) need a window; headless MCP explains that in the error.

When something answers on the control-API port but the MCP server cannot use it (no token file, the token is rejected, the port belongs to another program, or a `bspice serve` relay has no browser tab), it works headless and says why: once on stderr, in app-only tool errors, and as an extra `Note: this ran headless on files, NOT in the BetterSPICE window: <reason>` text item on every headless result, so an agent never believes its edits reach the window the user is watching. With nothing listening (the app is closed) headless mode is silent. A result larger than 200 kB stays valid JSON: lists keep their first whole items plus a note (filter or page with the tool's arguments), other results become `{truncated: true, bytes, note, partial}`. `BSPICE_PORT` that is not a port is reported and the default 47800 is used. Headless MCP implements `create_symbol` / `create_part` (document + user library files), `parts_*`, `symbols_list`, `open_example`, `import_file`, `run_analysis` (= `simulate`). `get_report` and `verify_circuit` are always computed by the MCP server itself (bs-verify + ngspice), on the app's `get_engine_input` document when a window is connected; through the raw control API they need the desktop app.

Parts and symbols an agent creates land in the user library: desktop `%APPDATA%\BetterSPICE\parts\` (`.bspart` / `.bssym` files, also written by headless MCP), browser IndexedDB `betterspice-parts`.

End-to-end check: `node scripts/mcp-e2e.mjs [--port 47800] [--headless]` creates a symbol and a part, places and wires it, runs it, reads measurements, takes a screenshot (saved to `target/mcp-e2e/`), builds the report and verifies. Headless it also calls every tool with no and with wrongly typed arguments (each must answer with a result or an error sentence), checks that invalid JSON and non-UTF-8 input lines do not stop the server, and keeps its user parts library under the output folder instead of `%APPDATA%`. `list_examples`, `list_parts`, `create_part` and (with `json`) `validate` / `simulate` are answered by the server itself when no window is connected.

## Events

Notifications `{"jsonrpc":"2.0","method":"<event>","params":{…}}` after `subscribe`:

| Event | Params |
|---|---|
| `circuit.changed` | `{ops, author, kind: params\|topology\|meta\|load, history}`: every edit, by the user or any agent; undo/redo has `history: true` |
| `selection.changed` | `{ids}` |
| `view.changed` | `{zoom, center}` (debounced 150 ms) |
| `sim.state` | `{running, halted, t, speed, engine}` |
| `sim.diags` | `{diags}` |
| `sim.frame` | `{t, probes: {<label>: value}}`, at most 10 per second per agent |
| `activity` | `{author, summary, partIds, time}` |
| `file.changed` | `{path}`: the open file was written by someone else and reloaded |

## Errors

JSON-RPC errors carry a full sentence naming the element and what to do. Codes: `-32700` not JSON, `-32600` invalid request (no string `method`, or a batch: send one request per message), `-32601` unknown method, `-32602` bad params, `-32001` not authenticated (message gives the token path), `-32002` no window connected (also sent at once to every waiting request when the window reloads or closes, or the relay's browser tab disconnects), `-32003` the window did not answer within 30 s (600 s for `simulate` / `run_analysis`), `-32010` the tool ran and failed (`data.diags` holds the Diags). MCP returns tool failures as results with `isError: true` and the same text.

## The user's side

- While an agent acts, the top bar reads **Following AI: <name> · <action>** with **Take over** (Esc); the agent's cursor moves to whatever it touches.
- With **Follow AI** off, the user's view stays put; edits still appear.
- The activity panel lists every edit and run with author and time; parts last edited by an agent carry an **AI** badge.

## Implementation map

| Piece | File |
|---|---|
| Hub: auth, routing, events, throttling, headless fallbacks | `crates/bs-cli/src/hub.rs` |
| Desktop wiring (Tauri events / commands) | `src-tauri/src/agent_api.rs` |
| Browser relay | `crates/bs-cli/src/relay.rs` (`bspice serve`) |
| In-webview bridge | `ui/src/agent/bridge.ts` (import it once from `ui/src/main.tsx`) |
| MCP server and headless tools | `crates/bs-cli/src/mcp.rs`, `crates/bs-cli/src/doc.rs` |
| File watcher (reload in place) | `src-tauri/src/watcher.rs` |
