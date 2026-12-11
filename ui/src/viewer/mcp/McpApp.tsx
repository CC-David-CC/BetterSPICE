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
import { viewFit } from '@/state/circuit';
import { HostBridge, type HostContext, type ToolResult } from './bridge';
import { payloadOf, panesOf, kindLabel, type ViewPayload } from './view';

export const view = signal<ViewPayload | null>(null);
export const status = signal<'waiting' | 'ready' | 'empty' | 'error'>('waiting');
export const errorText = signal('');
const fullscreen = signal(false);
let bridge: HostBridge | null = null;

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
    requestAnimationFrame(() => requestAnimationFrame(() => viewFit()));
  }
  view.value = p.circuit || !view.peek() ? p : { ...p, circuit: view.peek()!.circuit };
  status.value = 'ready';
}

function applyContext(c: HostContext) {
  if (c.theme) themeId.value = c.theme === 'light' ? 'light' : 'dark';
  if (c.displayMode) fullscreen.value = c.displayMode === 'fullscreen';
}

/** Connect to the host (window.parent). A page opened outside a host stays on "Waiting for a result". */
export function connect() {
  bridge = new HostBridge({ onResult: show, onContext: applyContext });
  if (window.parent === window) return;
  bridge.connect().then(applyContext).catch(e => { errorText.value = String(e?.message ?? e); });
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
        <Icon name="pane" />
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
    const ro = new ResizeObserver(() => { const h = Math.ceil(el.getBoundingClientRect().height); if (h !== last) { last = h; bridge?.sizeChanged(Math.ceil(el.getBoundingClientRect().width), h); } });
    ro.observe(el);
    return () => ro.disconnect();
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
