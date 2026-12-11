// The BetterSPICE view inside an MCP host (Claude): the schematic of the circuit an agent opened, edited or simulated,
// and the plot of its last run. Zoom and pan both; hover the plot for values. Nothing is sent anywhere.
import { signal, computed } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import '@/styles/base.css';
import '@/styles/shell.css';
import '@/styles/panels.css';
import './mcp.css';
import { EditorCanvas } from '@/shell/editor-slot';
import { WaveView } from '@/panels/analysis/WaveView';
import { Icon, Wordmark } from '@/shell/icons';
import { eng } from '@/shell/format';
import { themeId } from '@/state/ui';
import * as C from '@/state/circuit';
import { viewFit, view as sheetView, viewport } from '@/state/circuit';
import { G } from '@/editor/geometry';
import { HostBridge, type HostContext, type ToolResult } from './bridge';
import { payloadOf, panesOf, kindLabel, type ViewPayload } from './view';

export const view = signal<ViewPayload | null>(null);
export const status = signal<'waiting' | 'ready' | 'empty' | 'error'>('waiting');
export const errorText = signal('');
const fullscreen = signal(false);
let bridge: HostBridge | null = null;
/** The host takes no message before ui/notifications/initialized. */
let connected = false;

const plotData = computed(() => { const p = view.value?.plot; return p && p.x.length > 1 && p.series.length ? panesOf(p) : null; });

/** Show one tool result. A result with a circuit opens it, one with only a plot keeps the circuit on screen. */
export function show(r: ToolResult) {
  const p = payloadOf(r);
  if (!p) {
    if (r.isError) { errorText.value = r.content?.find(c => c.type === 'text')?.text?.slice(0, 300) ?? 'The tool failed.'; status.value = 'error'; }
    else if (status.peek() === 'waiting') status.value = 'empty';
    return;
  }
  if (p.circuit) {
    C.openDoc(p.circuit, null);
    const d = p.circuit;
    requestAnimationFrame(() => requestAnimationFrame(() => fitParts(d)));
    setTimeout(() => fitParts(d), 400);
  }
  view.value = p.circuit || !view.peek() ? p : { ...p, circuit: view.peek()!.circuit };
  status.value = 'ready';
}

/** A chat panel is small: the view opens on the parts and wires, not on the whole sheet with its notes. Fit shows all. */
function fitParts(d: object) {
  const vp = viewport.peek();
  const doc = d as { parts?: { pins?: number[][] }[]; wires?: number[][] };
  const xs: number[] = [], ys: number[] = [];
  for (const p of doc.parts ?? []) for (const q of p.pins ?? []) { xs.push(q[0]); ys.push(q[1]); }
  for (const w of doc.wires ?? []) { xs.push(w[0], w[2]); ys.push(w[1], w[3]); }
  if (!vp.w || !vp.h || xs.length < 2) { viewFit(); return; }
  const x0 = Math.min(...xs) - 3, x1 = Math.max(...xs) + 3, y0 = Math.min(...ys) - 3, y1 = Math.max(...ys) + 3;
  const zoom = Math.min(1.6, (vp.w - 24) / Math.max(4, x1 - x0) / G, (vp.h - 24) / Math.max(4, y1 - y0) / G);
  sheetView.value = { zoom, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

function applyContext(c: HostContext) {
  if (c.theme) themeId.value = c.theme === 'light' ? 'light' : 'dark';
  if (c.displayMode) fullscreen.value = c.displayMode === 'fullscreen';
}

/** Connect to the host (window.parent). A page opened outside a host stays on "Waiting for a result". */
export function connect() {
  bridge = new HostBridge({ onResult: show, onContext: applyContext });
  if (window.parent === window) return;
  bridge.connect().then(c => { connected = true; applyContext(c); window.dispatchEvent(new Event('resize')); }).catch(e => { errorText.value = String(e?.message ?? e); });
}

function Values() {
  const vals = view.value?.values;
  if (!vals?.length) return null;
  return (
    <div class="mv-values" role="table" aria-label="Values">
      {vals.map(v => <div role="row" key={v.name}><span role="cell">{v.name}</span><b role="cell" class="figure">{v.value === null ? '—' : eng(v.value, v.unit, 4)}</b></div>)}
    </div>
  );
}

function Plot() {
  const d = plotData.value, p = view.value?.plot;
  if (!d || !p) return null;
  return (
    <section class="mv-plot" aria-label="Plot">
      <WaveView x={d.x} xUnit={p.xUnit} xLog={!!p.xLog} panes={d.panes} legend readout viewKey={'mcp:' + p.analysis} />
      {(p.more ?? 0) > 0 && <div class="mv-more">{p.more} more signals not shown</div>}
    </section>
  );
}

function Bar() {
  const v = view.value;
  const name = (v?.circuit as { name?: string } | undefined)?.name || C.doc.value.name || 'Circuit';
  return (
    <header class="mv-bar">
      <Wordmark height={14} />
      <span class="mv-name" title={name}>{name}</span>
      {v?.plot && <span class="mv-kind">{kindLabel(v.plot.analysis)}</span>}
      {!v?.plot && v?.values?.length ? <span class="mv-kind">{kindLabel('op')}</span> : null}
      <span class="grow" />
      <button class="tb" title="Fit" aria-label="Fit" onClick={viewFit}><Icon name="fit" /></button>
      <button class="tb" title={fullscreen.value ? 'Inline' : 'Full screen'} aria-label={fullscreen.value ? 'Inline' : 'Full screen'}
        onClick={() => { void bridge?.requestDisplayMode(fullscreen.value ? 'inline' : 'fullscreen').then(r => { fullscreen.value = (r as { mode?: string })?.mode === 'fullscreen'; }).catch(() => {}); }}>
        <Icon name={fullscreen.value ? 'dockin' : 'popout'} />
      </button>
    </header>
  );
}

export function McpApp() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = 0;
    const send = () => { const r = el.getBoundingClientRect(), h = Math.ceil(r.height); if (connected && h !== last) { last = h; bridge?.sizeChanged(Math.ceil(r.width), h); } };
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener('resize', send);
    return () => { ro.disconnect(); window.removeEventListener('resize', send); };
  }, []);
  const st = status.value;
  const hasPlot = !!plotData.value;
  return (
    <div ref={root} class={'mv' + (hasPlot ? ' has-plot' : '') + (view.value?.values?.length ? ' has-values' : '') + (fullscreen.value ? ' full' : '')}>
      <Bar />
      <main class="mv-sch" aria-label="Schematic">
        <EditorCanvas />
        {st === 'waiting' && <div class="vmsg" role="status"><b>Waiting for a result</b></div>}
        {st === 'empty' && <div class="vmsg" role="note"><b>No circuit in this result</b></div>}
        {st === 'error' && <div class="vmsg err" role="alert"><b>The tool failed</b><p>{errorText.value}</p></div>}
        <Values />
      </main>
      <Plot />
    </div>
  );
}
