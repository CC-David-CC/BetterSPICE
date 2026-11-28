# Connect Claude end-to-end test (`tools/web-claude/`)

`e2e.mjs` tests the Connect Claude feature of the web app against the local Worker. A headless Chrome tab of the web build is the paired tab, and a plain `fetch` client plays Claude: OAuth with a loopback redirect, then MCP over Streamable HTTP. Start the Worker first with `npx wrangler@4 dev --local --config web/wrangler.dev.jsonc --port 8796` (it needs `ui/dist-web` built with `vite build --mode web`), then run `node tools/web-claude/e2e.mjs [--base http://localhost:8796] [--shots <folder>]`. It exits 1 when a check fails and saves screenshots of the dialog and the approval prompt to `--shots`.

## Files

| File | What it does |
|---|---|
| `e2e.mjs` | The end-to-end test: pairing, OAuth, MCP calls and screenshots. |
