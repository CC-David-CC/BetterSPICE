// Entry of the viewer build (npm run build:viewer): the live circuit without the desktop parts.
import { render } from 'preact';
import '@/styles/tokens.css';
import '@fonts';
import { ViewerApp } from './ViewerApp';
import { loaded } from './load';
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import { fromB64Url, inflateRawAuto } from '@/share/codec';

// The single-file export (Export interactive HTML) carries the engine as deflated text in the page: hand its bytes to the
// loader (src/engine/wasm.ts asks for them when it starts the engine).
const embedded = document.getElementById('bs-wasm');
if (embedded) (globalThis as { __bsWasm?: () => Promise<Uint8Array> }).__bsWasm = () => inflateRawAuto(fromB64Url(embedded.textContent ?? ''));

// No browser context menu on the canvas (the editor has its own); text fields keep the native one.
document.addEventListener('contextmenu', e => {
  const t = e.target as HTMLElement | null;
  if (t && (t.closest('input, textarea, [contenteditable="true"]') && !(t as HTMLInputElement).type?.match(/^(range|checkbox|radio|button)$/))) return;
  e.preventDefault();
}, true);

render(<ViewerApp />, document.getElementById('app')!);

// For the headless checks (tools/qa/viewer-*.mjs): what the page shows, as plain data.
(window as unknown as { __bsViewer: unknown }).__bsViewer = {
  status: () => ({
    state: loaded.value.state, message: (loaded.value as { message?: string }).message ?? null,
    name: C.doc.peek().name, parts: C.doc.peek().parts.length, running: S.running.peek(), time: S.frameSlow.peek()?.t ?? 0,
    engine: S.engineName.peek(), thread: S.engineThread.peek(), halted: S.halted.peek(), probes: C.doc.peek().probes.length,
  }),
  doc: () => C.doc.peek(),
  view: () => ({ ...C.view.peek(), viewport: C.viewport.peek() }),
  /** The website pauses the demo while the page scrolls on a phone, and runs it again when the reader comes back. */
  pause: () => S.pause(),
  play: () => S.play(),
  /** The scope history as numbers: samples and the lowest and highest value of every trace. */
  scope: () => {
    const sl = S.traceSlice(null, 600);
    return { n: sl.x.length, t0: sl.x[0] ?? null, t1: sl.x[sl.x.length - 1] ?? null, tEnd: sl.tEnd, traces: sl.v.map((v, i) => ({ label: S.traces.peek().probes[i]?.label ?? String(i), min: Math.min(...v), max: Math.max(...v), last: v[v.length - 1] })) };
  },
};
