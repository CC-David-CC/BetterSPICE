# Getting started

Everything here was run on the build machine (Windows 11) on 2026-10-18. Commands are PowerShell unless they say
otherwise.

## 1. Prerequisites

| Tool | Version used | Needed for |
|---|---|---|
| Node.js | 24 (20+ works) | the UI, tests |
| Rust (stable, MSVC) | 1.98 with the `wasm32-unknown-unknown` target | engine, CLI, desktop app, WASM |
| `wasm-bindgen-cli` | must equal the `wasm-bindgen` version pinned in `crates/bs-wasm/Cargo.toml` | WASM build (`scripts/build-wasm.ps1` installs it with cargo when it is missing) |
| 7-Zip | any, at `C:\Program Files\7-Zip\7z.exe` | `scripts/fetch-ngspice.ps1` |
| Google Chrome | any recent | e2e tests, UI audit, QA scripts (puppeteer-core drives the installed Chrome) |
| VS Code | optional | the workspace with tasks and launch configs |

```powershell
rustup target add wasm32-unknown-unknown
cd ui; npm install
```

## 2. Open the project in VS Code

Open `BetterSPICE.code-workspace` (File → Open Workspace from File…). It has tasks (Terminal → Run Task…):

| Task | What it does |
|---|---|
| **UI: dev server (browser)** | `npm run dev` in `ui/` → http://localhost:5173 |
| **App: run desktop (tauri dev)** | the desktop app with hot reload |
| App: build desktop installer (tauri build) | release installer (`target/release/bundle/nsis/BetterSPICE_0.1.0_x64-setup.exe`) |
| App: build desktop debug exe | debug exe without an installer |
| Rust: build bspice CLI / (debug) | `cargo build -p bs-cli [--release]` |
| Engine: build WASM | `scripts/build-wasm.ps1` |
| ngspice: fetch DLL | `scripts/fetch-ngspice.ps1` |
| Agent: browser relay (bspice serve) | lets an AI agent drive the browser UI |
| Rust: test all | `cargo test --workspace` |
| Examples: validate all | `bspice validate examples` |
| UI: audit (clipped text) | `node tools/ui-audit/audit.mjs` |

Launch configs (Run and Debug): **Desktop app (Tauri, debug native)**, **UI in Chrome**, **bspice CLI: validate examples**.

## 3. Run the UI in a browser

```powershell
cd ui
npm run dev            # http://localhost:5173
```

`npm run dev` first runs `scripts/ensure-wasm.mjs`, which rebuilds the WASM engine when any engine source is newer
than `ui/src/engine/wasm/pkg` (a few minutes the first time). If the WASM build fails, the UI still starts on the
slower JS engine and the status bar shows `Engine Live MNA · JS`.

A production build: `npm run build` (typecheck + `vite build` into `ui/dist`), served with `npx vite preview`.

The browser UI has everything except native file dialogs (files are opened through the browser's picker and saved
as downloads), the user library on disk (it uses IndexedDB instead) and ngspice. **Simulate** (F5) runs our own
engine in the browser.

## 4. Run the desktop app

VS Code task **App: run desktop (tauri dev)**, or:

```powershell
cd ui
$env:TAURI_APP_PATH = "../src-tauri"
npm run tauri dev
```

This starts the Vite dev server and opens the BetterSPICE window. The desktop app adds native open / save dialogs,
recent files, live reload when an open file changes on disk, the user parts library in
`%APPDATA%\BetterSPICE\parts\`, the AI control API on `ws://127.0.0.1:47800`, and **Simulate** through the native
engine and ngspice (vendor models).

Installer: VS Code task **App: build desktop installer (tauri build)**.

## 5. ngspice (accurate runs, verification)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/fetch-ngspice.ps1
```

This downloads the official ngspice-47 DLL package from SourceForge into `vendor/ngspice/bin/` (gitignored). It is
found automatically from the repo, or set `BSPICE_NGSPICE` to the DLL or its folder. The status bar shows
"Accurate ngspice 47 ready" when it is available.

## 6. The `bspice` command line

```powershell
cargo build -p bs-cli --release          # target\release\bspice.exe
$b = "target\release\bspice.exe"
```

| Command | Example |
|---|---|
| Check circuits (diagnostics as JSON lines, exit 1 on errors) | `& $b validate examples` |
| Operating point (JSON) | `& $b op examples\basics\led-current-limit.bsc` |
| Transient | `& $b tran examples\basics\led-current-limit.bsc --stop 1m --max-step 10u --out waves.csv` |
| AC sweep | `& $b ac examples\filters\active-high-pass.bsc --fstart 10 --fstop 1meg --out ac.csv` |
| DC sweep | `& $b dc <file.bsc> --source V1 --start 0 --stop 5 --step 0.05` |
| Schematic picture | `& $b render <file.bsc> --png out.png` |
| HTML report | `& $b report <file.bsc> --html report.html` |
| ngspice netlist | `& $b export-spice <file.bsc> -o out.cir` |
| Engine vs ngspice | `& $b verify verification\circuits --html verification\report.html` |
| Import KiCad / EasyEDA Pro | `& $b import "C:\path\board.kicad_sch" --out board.bsc --report report.json` |
| Parts | `& $b parts list`, `& $b parts show 1N4148`, `& $b parts new --template ldo -o my.bspart` |
| MCP server | `& $b mcp` |
| Browser relay for agents | `& $b serve [--port 47800]` |

Numbers take SI suffixes (`10m`, `1u`, `4.7k`, `1meg`). Exit codes: 0 OK, 1 diagnostics with errors, 2 usage error.

## 7. Connect Claude Code (MCP)

```powershell
cargo build -p bs-cli --release
claude mcp add bspice -- .\target\release\bspice.exe mcp
```

or add it to `.mcp.json`:

```json
{
  "mcpServers": {
    "bspice": {
      "command": ".\\target\\release\\bspice.exe",
      "args": ["mcp"],
      "env": { "BSPICE_AGENT_NAME": "claude" }
    }
  }
}
```

- With the **desktop app** running, the MCP server forwards every call to the app, so you watch the agent work
  ("Following AI: claude", its cursor, the Activity panel). Press **Esc** or **Take over** to stop it.
- With the **browser UI**: run `bspice serve` (task **Agent: browser relay**) and keep a UI tab open; the tab
  connects to `ws://127.0.0.1:47800/ui` by itself.
- With nothing running, the MCP server edits `.bsc` files headlessly (view tools such as `place_part` then answer
  with an error that explains it).

Tools: `open_circuit`, `get_circuit`, `apply`, `add_part`, `add_wire`, `set_param`, `delete`, `move`, `select`,
`view_focus`, `run_live`, `simulate`, `run_analysis`, `get_measurements`, `get_waveform`, `get_diags`,
`screenshot`, `create_symbol`, `create_part`, `place_part`, `parts_list`, `list_examples`, `open_example`,
`import_file`, `get_report`, `verify_circuit` and more. Reference: [AGENT_API.md](AGENT_API.md).

Check the whole chain: `node scripts/mcp-e2e.mjs` (desktop app running) or `node tools/qa/ai-bridge.mjs`
(starts `bspice serve` and a headless browser tab itself; needs `ui` built and served, see section 8).

## 8. Tests

| What | Command | Result on 2026-10-18 |
|---|---|---|
| Rust unit + integration tests | `cargo test --workspace --no-fail-fast` | 386 pass, 3 fail (see QA report) |
| UI typecheck | `cd ui; npm run typecheck` | pass |
| Browser end-to-end | `node tools/e2e/run.mjs` (builds and serves the UI itself) | 31/31 |
| Clipped / overlapping text | `node tools/ui-audit/audit.mjs` | pass |
| Hotkey conflicts | `node tools/ui-audit/hotkeys.mjs <url> --check` | 0 conflicts |
| Examples | `bspice validate examples` | 150/150 clean |
| Engine vs ngspice | `bspice verify verification/circuits` | 27/27 circuits |
| QA sweeps (menus, parts, examples, features, AI) | `tools/qa/*.mjs` | the script's output |

The QA scripts need a served build:

```powershell
cd ui; npx vite build; npx vite preview --port 4390
# in another terminal, from the repo root:
node tools/qa/menus.mjs
node tools/qa/parts.mjs
node tools/qa/examples.mjs --n 30
node tools/qa/features.mjs --kicad C:\path\board.kicad_sch --easyeda C:\path\project.eprj
node tools/qa/ai-bridge.mjs
```

Results go to `target/qa/`.
