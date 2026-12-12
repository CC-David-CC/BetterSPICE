# MCP App page (`ui/src/viewer/mcp/`)

The page `bspice mcp` serves at `ui://betterspice/view` for hosts with MCP Apps (Claude): the viewer's canvas and the Analysis plot of the circuit an agent opened, edited or simulated. `npm run build:mcp-app` in `ui/` builds it as one self-contained file into `crates/bs-cli/assets/mcp-app.html` (no engine, no network). The data comes in the tool result's `_meta["betterspice/view"]` (docs/AGENT_API.md, "The schematic and plot in Claude"). Check: `node tools/qa/mcp-app-check.mjs --bspice <bspice.exe>`.

## Files

| File | What it does |
|---|---|
| `McpApp.tsx` | The page: bar, schematic canvas, plot, operating-point values. |
| `bridge.ts` | JSON-RPC over postMessage with the host: handshake, tool result, size, display mode. |
| `main.tsx` | Entry of the page build. |
| `mcp.css` | The page layout. |
| `view.ts` | The view data of a tool result and the plot panes, one per unit. |
