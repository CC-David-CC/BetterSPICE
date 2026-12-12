// The BetterSPICE card inside an MCP host (Claude), as the design mockup and
// mcp-upload-in-claude.html: the lettering, the file and its parts, Open in BetterSPICE; tabs for the schematic (wires
// coloured by the run), the plot (Bode, Transient, DC sweep) with its chips, and the parts. An import shows its summary
// table. Every colour is the page's own: always dark, whatever the host's theme. Nothing is sent anywhere but the host.
import { signal, computed } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import '@/styles/base.css';
import '@/styles/shell.css';
import './mcp.css';
import { EditorCanvas } from '@/shell/editor-slot';
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import { view as sheetView, viewport, viewFit } from '@/state/circuit';
import { voltLegend } from '@/editor/legend';
import { G, valueText } from '@/editor/geometry';
import type { BscDoc, BscPart } from '@/engine/types';
import { HostBridge, type HostContext, type ToolResult } from './bridge';
import { payloadOf, type ViewPayload } from './view';
import { BOX, chips, draw, hz, partCounts, plotTab, plotTitle, si, signalOf, corner, shown, sourceWords } from './cards';
import type { ViewPlot } from './view';
import letteringSvg from './lettering.svg?raw';

export const view = signal<ViewPayload | null>(null);
export const status = signal<'waiting' | 'ready' | 'empty' | 'error'>('waiting');
export const errorText = signal('');
export const errorTitle = signal('The tool failed');
/** Every message the page got from the host, in order (method, or "reply"). */
export const received: string[] = [];
/** The tab on show: sch, parts, values, or plot:<analysis>. */
const tab = signal<string>('sch');
const busy = signal(false);
let bridge: HostBridge | null = null;
let lastInput: Record<string, unknown> | null = null;
/** The host takes no message before ui/notifications/initialized. */
let connected = false;

const circuit = computed(() => (view.value?.circuit as BscDoc | null | undefined) ?? null);
const ok = (p: ViewPlot | null | undefined): p is ViewPlot => !!p && p.x.length > 1 && p.series.length > 0;
const ORDER = ['ac', 'tran', 'dc', 'noise'];
/** This result's plot and the circuit's other runs, one per analysis, in tab order (Bode, Transient, DC sweep). */
const plots = computed(() => {
  const v = view.value, all = new Map<string, ViewPlot>();
  for (const [a, p] of Object.entries(v?.plots ?? {})) if (ok(p)) all.set(a, p);
  if (ok(v?.plot)) all.set(v!.plot!.analysis, v!.plot!);
  return [...all.values()].sort((a, b) => (ORDER.indexOf(a.analysis) + 99) % 99 - (ORDER.indexOf(b.analysis) + 99) % 99);
});

/** Show one tool result. A result with a circuit opens it, one with only a plot keeps the circuit on screen. */
export function show(r: ToolResult) {
  const p = payloadOf(r);
  if (!p) {
    if (r.isError) { errorTitle.value = 'The tool failed'; errorText.value = r.content?.find(c => c.type === 'text')?.text?.slice(0, 300) ?? 'The tool failed.'; status.value = 'error'; }
    else if (status.peek() === 'waiting') status.value = 'empty';
    return;
  }
  const keep = view.peek();
  const next = p.circuit || !keep ? p : { ...p, circuit: keep.circuit, file: p.file ?? keep.file };
  view.value = next;
  tab.value = ok(next.plot) ? 'plot:' + next.plot!.analysis : 'sch';
  if (p.circuit) openCircuit(p.circuit as BscDoc);
  paintNets(next);
  status.value = 'ready';
}

/** Open the circuit on the canvas, notes and all, as the approved card shows it. */
function openCircuit(d: BscDoc) {
  C.openDoc(d, null);
  const fit = () => fitParts(d);
  requestAnimationFrame(() => requestAnimationFrame(fit));
  setTimeout(fit, 300);
}

/** The run's net voltages as a live frame: the canvas colours each wire by its net, as the app does. */
function paintNets(p: ViewPayload) {
  const n = p.nets, d = C.doc.peek();
  const set = () => {
    if (!n || !n.at?.length) { S.frame.value = null; S.frameRead.value = null; return; }
    const netOfPoint = new Map<string, number>();
    for (const [x, y, k] of n.at) netOfPoint.set(x + ',' + y, k);
    const f = { t: 0, nodeV: Float64Array.from(n.v), pinI: d.parts.map(() => []), netOfPoint, wireI: new Float64Array(d.wires.length), seq: 1 };
    S.frame.value = f; S.frameSlow.value = f; S.frameRead.value = f;
  };
  set();
  requestAnimationFrame(set);
  setTimeout(set, 320);
}

/** A chat card is small: open on the parts and wires (the notes beside them show), not on the whole sheet. */
function fitParts(d: BscDoc) {
  const vp = viewport.peek();
  const xs: number[] = [], ys: number[] = [];
  for (const p of d.parts ?? []) for (const q of p.pins ?? []) { xs.push(q[0]); ys.push(q[1]); }
  for (const w of d.wires ?? []) { xs.push(w[0], w[2]); ys.push(w[1], w[3]); }
  if (!vp.w || !vp.h || xs.length < 2) { viewFit(); return; }
  // room for the part names and values around the pins
  const x0 = Math.min(...xs) - 3, x1 = Math.max(...xs) + 3, y0 = Math.min(...ys) - 2.5, y1 = Math.max(...ys) + 2.5;
  const zoom = Math.min(2, (vp.w - 12) / Math.max(4, x1 - x0) / G, (vp.h - 12) / Math.max(4, y1 - y0) / G);
  sheetView.value = { zoom, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** The card is always dark. Only the page around its rounded corners takes the host's background, so the corners
 *  blend into the chat (a host can paint a frame of another colour scheme opaque). */
let ctx: HostContext = {};
function applyContext(change: HostContext) {
  const c = (ctx = { ...ctx, ...change });
  const raw = c.styles?.variables?.['--color-background-primary'];
  if (!raw) return;
  const m = /^\s*light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)\s*$/.exec(raw);
  const bg = m ? (c.theme === 'light' ? m[1] : m[2]) : raw;
  if (/^[#\w(),.%\s-]+$/.test(bg)) document.documentElement.style.background = bg;
}

/** Connect to the host (window.parent). A page opened outside a host stays on "Waiting for a result". */
export function connect() {
  bridge = new HostBridge({ onResult: show, onContext: applyContext, onInput: a => { lastInput = a; }, onAny: m => { received.push(m); } });
  if (window.parent === window) return;
  bridge.connect().then(c => { connected = true; applyContext(c); window.dispatchEvent(new Event('resize')); }).catch(e => {
    // a refused or unanswered handshake: no result can come, so say so instead of waiting
    if (status.peek() !== 'waiting') return;
    errorTitle.value = 'No link to the host';
    errorText.value = String(e?.message ?? e);
    status.value = 'error';
  });
}

/** The BETTERSPICE lettering (brand mark, no waveform), inline: the page loads nothing. */
const logoHtml = letteringSvg.replace(/<title>[^<]*<\/title>/, '').replace('<svg ', '<svg class="c-logo-svg" ');
function Logo() { return <span class="c-logo" role="img" aria-label="BetterSPICE" dangerouslySetInnerHTML={{ __html: logoHtml }} />; }

const fileName = () => view.value?.file || circuit.value?.name || 'circuit';

/** One line under the card's header when Open in BetterSPICE did not open it. */
const openNote = signal('');
const opening = signal(false);

/** Open in BetterSPICE: the server starts the desktop app with the card's circuit (an app-only tool). */
function openInApp() {
  if (!bridge || opening.peek()) return;
  const v = view.peek();
  opening.value = true;
  openNote.value = '';
  bridge.callTool('open_in_app', { ...(v?.circuit ? { circuit: v.circuit } : {}), name: fileName() })
    .then(r => { if (r?.isError) openNote.value = r.content?.find(c => c.type === 'text')?.text || 'BetterSPICE app not found'; })
    .catch(() => { openNote.value = 'Host error.'; })
    .finally(() => { opening.value = false; });
}

function OpenButton() {
  return <button class="c-btn c-pri" disabled={opening.value} onClick={openInApp}>Open in BetterSPICE</button>;
}

function OpenNote() {
  return openNote.value ? <div class="c-note">{openNote.value}</div> : null;
}

function runAgain() {
  const t = view.peek()?.tool;
  if (!bridge || !t || !lastInput || busy.peek()) return;
  busy.value = true;
  bridge.callTool(t, lastInput).then(show).catch(e => { errorTitle.value = 'The tool failed'; errorText.value = String(e?.message ?? e); status.value = 'error'; }).finally(() => { busy.value = false; });
}

function Head({ title, again }: { title: string; again?: boolean }) {
  return (
    <div class="c-head">
      <Logo />
      <span class="c-name" title={title}>{title}</span>
      <span class="c-grow" />
      {again && <button class="c-btn" disabled={busy.value} onClick={runAgain}>Run again</button>}
      <OpenButton />
    </div>
  );
}

function Tabs() {
  const v = view.value, list: [string, string][] = [['sch', 'Schematic']];
  for (const p of plots.value) list.push(['plot:' + p.analysis, plotTab(p.analysis)]);
  if (v?.values?.length) list.push(['values', 'Values']);
  if (circuit.value?.parts?.length) list.push(['parts', 'Parts']);
  return (
    <div class="c-tabs" role="tablist">
      {list.map(([k, name]) => <span role="tab" aria-selected={tab.value === k} class={tab.value === k ? 'c-on' : ''} onClick={() => { tab.value = k; }}>{name}</span>)}
    </div>
  );
}

/** The schematic tab: the canvas, and under it the hint or the clicked part's value. */
function Schematic() {
  const sel = C.selection.value;
  const part = sel.length === 1 ? circuit.value?.parts.find(p => p.id === sel[0]) ?? C.doc.value.parts.find(p => p.id === sel[0]) : undefined;
  return (
    <>
      <div class="c-sch" aria-label="Schematic"><EditorCanvas /></div>
      <div class="c-foot">{part ? <span><b>{part.id}</b> {valueText(part as BscPart)}</span> : 'Rendered by BetterSPICE · click a part to see its value · wires show the operating point when a run is loaded'}</div>
    </>
  );
}

function Plot({ p }: { p: ViewPlot }) {
  const d = draw(p), cs = chips(p);
  const ser = shown(p), main = ser[ser.length - 1];
  const ac = p.analysis === 'ac' || main?.unit === 'dB';
  const c = ac && main ? corner(main, p.x) : null;
  const mx = c ? d.sx(c.f) : 0, my = c ? d.sy(c.db) : 0;
  const right = mx > BOX.x1 - 130;
  return (
    <>
      <div class="c-leg">
        {ser.map((s, i) => <span><i style={{ background: d.traces[i].color }} />{signalOf(s.name)}{ac ? ' gain' : ''}</span>)}
      </div>
      <svg viewBox={`0 0 ${BOX.w} ${BOX.h}`} class="c-plot" role="img" aria-label={plotTitle(p, circuit.value?.parts ?? [])}>
        {d.xTicks.map(t => <><line x1={t.at} y1={BOX.y0} x2={t.at} y2={BOX.y1} class="c-gr" /><text x={t.at} y={230} class="c-ax" text-anchor={t.anchor}>{t.label}</text></>)}
        {d.yTicks.map(t => <><line x1={BOX.x0} y1={t.at} x2={BOX.x1} y2={t.at} class="c-gr" /><text x={42} y={t.at + 4} class="c-ax" text-anchor="end">{t.label}</text></>)}
        {[...d.traces].reverse().map(t => <polyline points={t.points} fill="none" stroke={t.color} stroke-width={t.primary ? 2 : 1.5} />)}
        {c && <>
          <line x1={mx} y1={BOX.y0} x2={mx} y2={BOX.y1} class="c-mk" />
          <circle cx={mx} cy={my} r={4} class="c-mkd" />
          <text x={right ? mx - 6 : mx + 6} y={Math.max(BOX.y0 + 10, my - 6)} class="c-mt" text-anchor={right ? 'end' : 'start'}>−3 dB at {hz(c.f)}</text>
        </>}
      </svg>
      {cs.length > 0 && <div class="c-chips">{cs.map(m => <span class={'c-chip' + (m.ok ? ' c-ok' : '')}><span>{m.k}</span> <b>{m.v}</b></span>)}</div>}
    </>
  );
}

function Rows({ rows }: { rows: { k: string; v: string; tone?: string }[] }) {
  return (
    <table class="c-rows"><tbody>
      {rows.map(r => <tr><td>{r.k}</td><td class={r.tone ? 'c-' + r.tone : ''}>{r.v}</td></tr>)}
    </tbody></table>
  );
}

function Parts() {
  const parts = (circuit.value?.parts ?? []).filter(p => p.type !== 'gnd');
  return <div class="c-body"><Rows rows={parts.map(p => ({ k: p.id, v: valueText(p as BscPart) }))} /></div>;
}

function Values() {
  const vals = view.value?.values ?? [];
  return <div class="c-body"><Rows rows={vals.map(v => ({ k: v.name, v: v.value === null ? '–' : si(v.value, v.unit, 4) }))} /></div>;
}

/** The plot of the tab on show, if a plot tab is. */
const shownPlot = () => (tab.value.startsWith('plot:') ? plots.value.find(p => 'plot:' + p.analysis === tab.value) ?? null : null);

/** The card's title: the file and its parts, or the run. */
function title(): string {
  const v = view.value;
  const p = shownPlot();
  if (p) return plotTitle(p, circuit.value?.parts ?? []);
  const parts = circuit.value?.parts ?? [];
  const words = [partCounts(parts), sourceWords(parts as { type?: string; p?: Record<string, unknown> }[])].filter(Boolean).join(', ');
  return words ? `${fileName()} · ${words}` : fileName();
}

/** An import: the summary table, as the upload card. */
function ImportCard() {
  const v = view.value!;
  return (
    <div class="c-card">
      <div class="c-hd"><Logo /><span class="c-name">{v.tool}{v.file ? ` · ${v.file}` : ''}</span><span class="c-grow" /><OpenButton /></div>
      <OpenNote />
      <Rows rows={v.rows ?? []} />
    </div>
  );
}

function Status() {
  const st = status.value;
  return (
    <div class="c-app">
      <div class="c-head"><Logo /><span class="c-grow" /></div>
      {st === 'waiting' && <div class="c-msg" role="status"><b>Waiting for a result</b></div>}
      {st === 'empty' && <div class="c-msg" role="note"><b>No circuit in this result</b></div>}
      {st === 'error' && <div class="c-msg c-err" role="alert"><b>{errorTitle.value}</b> {errorText.value}</div>}
    </div>
  );
}

export function McpApp() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    voltLegend.value = false;
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = -1;
    const send = () => { const r = el.getBoundingClientRect(), h = Math.ceil(r.height); if (connected && h !== last) { last = h; bridge?.sizeChanged(Math.ceil(r.width), h); } };
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener('resize', send);
    return () => { ro.disconnect(); window.removeEventListener('resize', send); };
  }, []);
  const t = tab.value;
  useEffect(() => {
    // the canvas was hidden: measure it again and fit the circuit
    if (t !== 'sch') return;
    const d = circuit.peek();
    requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); requestAnimationFrame(() => { if (d) fitParts(d); }); });
  }, [t]);
  const v = view.value, st = status.value;
  let body;
  if (st !== 'ready' || !v) body = <Status />;
  else if (v.rows?.length) body = <ImportCard />;
  // an uploaded file's operating point: the chat's answer says it, no card (mcp-upload-in-claude)
  else if (v.upload && !v.plot && v.values?.length) body = null;
  else body = (
    <div class="c-app">
      {/* Run again: an AC sweep of this result (quick to repeat), as the mockup's Bode card */}
      <Head title={title()} again={!!lastInput && (v.tool === 'simulate' || v.tool === 'run_analysis') && shownPlot() === v.plot && v.plot?.analysis === 'ac'} />
      <OpenNote />
      <Tabs />
      {/* the canvas stays mounted: switching tabs keeps the view */}
      <div style={{ display: t === 'sch' ? '' : 'none' }}><Schematic /></div>
      {shownPlot() && <Plot p={shownPlot()!} />}
      {t === 'values' && <Values />}
      {t === 'parts' && <Parts />}
    </div>
  );
  return <div ref={root} class="mv">{body}</div>;
}
