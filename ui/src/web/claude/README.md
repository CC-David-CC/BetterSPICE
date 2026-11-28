# Connect Claude (web app) (`ui/src/web/claude/`)

Help > Connect Claude in the hosted web app. `link.ts` is this tab's end of the pairing: it opens a WebSocket to the worker, shows the pairing code, asks the user to allow or deny Claude, then runs each tool call through the in-page agent dispatcher (`ui/src/agent/bridge.ts`). `shape.ts` turns the dispatcher's answer into an MCP tool result and decides which arguments a call may carry. `ClaudeConnect.tsx` is the dialog. `shell/App.tsx` loads it lazily. Test: `ui/tests/web-claude.test.mjs`.

## Files

| File | What it does |
|---|---|
| `ClaudeConnect.tsx` | The dialog: connector address, pairing code and the Allow or Deny question. |
| `claude.css` | Width of the dialog. |
| `link.ts` | The tab's end of the pairing: WebSocket, code, permission and tool calls. |
| `shape.ts` | Pure: maps dispatcher answers to MCP tool results and checks call arguments. |
