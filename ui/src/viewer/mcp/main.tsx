// Entry of the MCP App page (`npm run build:mcp-app`): the viewer's canvas and the Analysis plot inside an MCP host.
// The engine never starts here: the server ran the circuit and sends the result.
import { render } from 'preact';
import { effect } from '@preact/signals';
import '@/styles/tokens.css';
import '@fonts';
import { theme, themeId } from '@/state/ui';
import * as C from '@/state/circuit';
import { McpApp, connect, show, view, status, received } from './McpApp';

// always BetterSPICE's dark theme, whatever the host or the system prefers
themeId.value = 'dark';
effect(() => { const el = document.documentElement; el.dataset.ground = theme.value; el.dataset.theme = themeId.value; });

document.addEventListener('contextmenu', e => e.preventDefault(), true);

render(<McpApp />, document.getElementById('app')!);
connect();

// For the headless check (tools/qa/mcp-app-check.mjs): feed a result and read what the page shows.
(window as unknown as { __bsMcp: unknown }).__bsMcp = {
  show,
  status: () => ({ state: status.peek(), name: C.doc.peek().name, parts: C.doc.peek().parts.length, plot: view.peek()?.plot?.series.length ?? 0, values: view.peek()?.values?.length ?? 0, nets: view.peek()?.nets?.at?.length ?? 0, ground: document.documentElement.dataset.ground, bg: getComputedStyle(document.querySelector('.c-app, .c-card') ?? document.body).backgroundColor }),
  log: () => [...received],
};
