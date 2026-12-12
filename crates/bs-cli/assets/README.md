# bs-cli assets (`crates/bs-cli/assets/`)

Files compiled into `bspice`.

| File | What it holds |
|---|---|
| `mcp-app.html` | The MCP App page `bspice mcp` serves at `ui://betterspice/view`: one self-contained file with the schematic and plot view. Built from `ui/src/viewer/mcp/` by `npm run build:mcp-app` in `ui/`. Rebuild it when that page changes. |
