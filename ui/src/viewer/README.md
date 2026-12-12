# Viewer build (`ui/src/viewer/`)

The read-only viewer: the live circuit with a scope, play and pause, speed and the Inspector, without the file system, library, agent hub or updates. `main.tsx` is its entry (`npm run build:viewer` in `ui/`). `ViewerApp.tsx` is the page and `load.ts` finds the circuit: the page itself (an exported Interactive HTML file), a share link (`#c=`), the address of a `.bsc` file (`#u=`) or a file the visitor picks or drops. The share links are made by `../share/`. `keys.ts` gives a small set of editor keys, `touch.ts` turns touches into the mouse and wheel events the canvas knows, and the styles are `viewer.css` and `fonts-site.css`.

## Files

| File | What it does |
|---|---|
| `ViewerApp.tsx` | The viewer page: canvas, live scope, play controls, Inspector. |
| `fonts-site.css` | Every bundled font face for the viewer site. |
| `keys.ts` | The viewer's key bindings: draw wires, move, delete, undo. |
| `load.ts` | Gets the circuit from the page, a share link, a URL or a picked file. |
| `main.tsx` | Entry of the viewer build. |
| `mcp/` | The MCP App page: the canvas and the Analysis plot inside Claude (see `mcp/README.md`). |
| `touch.ts` | Maps touches to the mouse and wheel events of the editor canvas (`installTouch`). |
| `viewer.css` | The viewer frame and layout. |
