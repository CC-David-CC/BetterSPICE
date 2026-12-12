# MCP App page (`ui/src/viewer/mcp/`)

The page `bspice mcp` serves at `ui://betterspice/view` for hosts with MCP Apps (Claude): a dark BetterSPICE card with the schematic, the runs' plots and the parts of the circuit an agent opened, imported, edited or simulated, or an import's summary. `npm run build:mcp-app` in `ui/` builds it as one self-contained file into `crates/bs-cli/assets/mcp-app.html` (no engine, no network). The data comes in the tool result's `_meta["betterspice/view"]` (docs/AGENT_API.md, "The schematic and plot in Claude"). Check: `node tools/qa/mcp-app-check.mjs --bspice <bspice.exe>`.

## Files

| File | What it does |
|---|---|
| `McpApp.tsx` | The page: card header, tabs, schematic canvas with wires coloured by the run, plot, parts, import table, and the background run card (Working with its bar and Cancel, Done with the statistics and Run again). |
| `cards.ts` | The card's plot and text: axes, traces, the -3 dB marker, chips, titles, part counts, and the words and figures of a tolerance run's card. |
| `bridge.ts` | JSON-RPC over postMessage with the host: handshake, tool result, size, display mode. |
| `main.tsx` | Entry of the page build. |
| `mcp.css` | The card layout and its fixed dark colours. |
| `lettering.svg` | The BETTERSPICE lettering in the card header. |
| `view.ts` | The view data of a tool result and the plot panes, one per unit. |
