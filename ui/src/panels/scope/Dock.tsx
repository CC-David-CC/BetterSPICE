// Bottom dock: Scope / Bode / FFT / Console / Diagnostics / Activity (and Guide, Faust when open).
import { Resizer } from '@/shell/Resizer';
import { ScrollTabs } from '@/shell/ScrollTabs';
import { computed } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { scopeTab, consoleLog, activity } from '@/state/ui';
import { scope, frameSlow } from '@/shell/adapters';
import { badgeDiags } from '@/shell/CanvasSlot';
import { LogicAnalyzer, logicView, logicCursors, logicZoomIn, logicZoomOut, logicFit, logicToggleCursors, logicHasData } from '@/logic';
import { Icon } from '@/shell/icons';
import { eng } from '@/shell/format';
import { readout as readVal } from '@/shell/readDigits';
import { DigitsControl } from '@/shell/DigitsControl';
import { WaveView } from '@/panels/analysis/WaveView';
import { ScrubTrack } from '@/panels/analysis/ScrubTrack';
import { FftPanel } from './FftPanel';
import { analysisResult, analysisResults } from '@/panels/analysis/state';
import { NO_PROBES_HINT } from '@/panels/analysis/probed';
import { dockExtra } from '@/panels/dock-state';
import { faustSession } from '@/state/faust';
import { lazyComponent } from '@/shell/lazy';
import { runCommand, hotkeyParen } from '@/shell/commands';
import { Diagnostics } from '@/panels/diagnostics/Diagnostics';
import { Activity } from '@/panels/activity/Activity';
import { Console } from '@/panels/console/Console';
import { scopeCursors, scopeZoom, scopeReset, scopeLink, scopeLinkedRange, scopePlayhead, scopePaneRange, scopePauseRange } from './scope-state';
import { parseEng } from '@/engine/format';
import { bodePanes, AnalysisView, prettyName } from '@/panels/analysis/AnalysisView';
import { ScopeMenu, removeTrace } from './ScopeMenu';
import { liveMathStore, openMathRow, mathOnly } from '@/panels/analysis/mathState';
import { MathButton, MathPanel } from '@/panels/analysis/MathPanel';
import { liveResults, homePane } from './mathLive';
import { probeOnce, existingProbe, renameProbeInline } from '@/editor/menu';
import { fitRange } from '@/panels/analysis/fit';
import { fitViewOn, setFitView, scopeOptsAll, optsOf, setOpts, heldRanges, clearHeldRanges, traceStats, windowIdx, findTrigger, fftTrace, activeScope } from './scope-options';
import { clearTraces, running, traces, floored, traceSlice } from '@/state/sim';
import { lowerBound } from '@/panels/analysis/decimate';
import { limitedRange, needsAuto } from './scale-limits';
import { scopesShown, addScope, removeScope, moveTrace } from './scopes';
import * as C from '@/state/circuit';
import { popouts, homeOf, popOut, dockBack, sendScope, dockOut } from './popout';
import { TracePicker, type PickItem, type PickRow } from './TracePicker';
import { TraceChip } from './TraceChip';
import { ModulePins } from '@/panels/modules/ModulePins';
import { GuideLazy } from '@/guide/Host';
import { guideMode } from '@/guide/state';
import { ProbeSuggest } from './ProbeSuggest';
import { bandOn, bandStatus, bandTick, bandOf, setBand } from '@/state/band';
import './band.css';
import { viewCss } from '@/shell/uiZoom';

/** The scope header's "+" list: every net (voltage) and every two-pin part (current) of the circuit, searchable. A
 *  click adds it to this scope; an entry the scope already shows (✓) is removed by a click. */
function ScopePicker({ scope, at, doc, onClose }: { scope: number; at: { x: number; y: number }; doc: Document; onClose: () => void }) {
  const toggle = (it: PickItem) => {
    const have = existingProbe(it.probe);
    if (have) { removeTrace(have.label); return; }
    activeScope.value = scope;
    probeOnce(it.probe);
  };
  const row = (it: PickItem): PickRow => {
    const have = existingProbe(it.probe);
    const where = have ? Math.floor(Number(have.scope) || 0) : -1;
    return { on: !!have, label: have?.label ?? it.probe.label, hint: have && where !== scope ? `scope ${where + 1}` : '', title: have ? `Remove ${have.label} from the scope` : `Add ${it.probe.label} to scope ${scope + 1}` };
  };
  return <TracePicker heading={`Scope ${scope + 1}: click to add, click a ticked one to remove`} label={`Add traces to scope ${scope + 1}`} at={at} doc={doc} row={row} onToggle={toggle} onClose={onClose} />;
}

function lastFinite(v: ArrayLike<number>) { for (let i = v.length - 1; i >= 0; i--) if (isFinite(v[i])) return v[i]; return NaN; }

type ScopeData = { x: ArrayLike<number>; series: { name: string; shown?: string; unit: string; values: ArrayLike<number>; color?: string }[]; window: number; tEnd: number };

function snapshot(sc: ScopeData): ScopeData {
  return { x: Float64Array.from(sc.x), window: sc.window, tEnd: sc.tEnd, series: sc.series.map(t => ({ ...t, values: Float64Array.from(t.values) })) };
}

function rangeOf(series: { values: ArrayLike<number> }[]): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (let k = 0; k < s.values.length; k++) { const v = s.values[k]; if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  if (!isFinite(lo)) return null;
  const pad = Math.max((hi - lo) * 0.08, Math.abs(hi) * 0.02, 1e-9);
  return [lo - pad, hi + pad];
}

/** All scope panes stacked vertically; each shows the probes whose `scope` is its index. */
/** The scope panes that live in one place: `home` 0 = the dock (main window or whole-dock pop-out), else a pop-out id. */
/** Auto scale that does not jump: the range is rounded out to tick steps, grows at once when the visible traces need
 *  more room, and shrinks only after they have used less than half of it for a second. Hidden traces do not count. */
const autoRanges = new Map<string, { r: [number, number]; small: number }>();
C.onChange(e => { if (e.kind === 'load') autoRanges.clear(); });
function niceStep(span: number) {
  const p = Math.pow(10, Math.floor(Math.log10(span))), m = span / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
/** `instant`: fit at once (a paused scope does not redraw again a second later, so a hidden trace would never shrink it). */
function stableRange(key: string, now: [number, number] | null, instant = false): [number, number] | null {
  if (!now) { autoRanges.delete(key); return null; }
  let [lo, hi] = now;
  if (!(hi > lo)) { const m = Math.abs(hi) * 0.1 || 1; lo -= m; hi += m; }
  const step = niceStep((hi - lo) / 4);
  const want: [number, number] = [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
  const prev = autoRanges.get(key), t = performance.now();
  if (!prev || instant) { autoRanges.set(key, { r: want, small: 0 }); return want; }
  const [a, b] = prev.r;
  if (want[0] < a || want[1] > b) { const r: [number, number] = [Math.min(a, want[0]), Math.max(b, want[1])]; autoRanges.set(key, { r, small: 0 }); return r; }
  const used = (want[1] - want[0]) / (b - a);
  if (used < 0.5) {
    if (!prev.small) prev.small = t;
    else if (t - prev.small > 1000) { autoRanges.set(key, { r: want, small: 0 }); return want; }
  } else prev.small = 0;
  return prev.r;
}
export function clearAutoRanges() { autoRanges.clear(); }

function ScopeStack({ home = 0 }: { home?: number }) {
  const n = scopesShown.value;
  popouts.value; // re-render when windows open / close
  const here = Array.from({ length: n }, (_, i) => i).filter(i => homeOf(i) === home);
  if (!here.length) {
    return home === 0
      ? <div class="empty pad">All scopes are in their own windows. <button class="linkbtn" onClick={() => { for (const p of popouts.peek()) if (p.kind === 'scopes') dockBack(p.id); }}>Bring them back</button> or <button class="linkbtn" onClick={() => { activeScope.value = addScope(); }}>add a scope here</button>.</div>
      : <div class="empty pad">No scopes in this window. <button class="linkbtn" onClick={() => { const k = addScope(); sendScope(k, home); activeScope.value = k; }}>Add a scope</button></div>;
  }
  // a trace chip dragged anywhere in the stack shows the strip under the last pane: a drop there gives the trace a new pane
  // (the transient plot has the same strip)
  const T = 'application/x-bs-trace';
  const [dragging, setDragging] = useState(false), [over, setOver] = useState(false);
  return <div class="scope-stack" onDragStart={e => { if (e.dataTransfer?.types.includes(T)) setDragging(true); }} onDragEnd={() => { setDragging(false); setOver(false); }}>
    {here.map(i => <ScopePane key={i} i={i} n={n} home={home} />)}
    {dragging && (
      <div class={'new-pane-drop sp-new' + (over ? ' over' : '')} aria-label="New pane" style={{ bottom: `${!running.value ? 40 : 6}px` }}
        onDragOver={e => { if (e.dataTransfer?.types.includes(T)) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); const label = e.dataTransfer?.getData(T); setDragging(false); setOver(false); if (label) { const k = addScope(); if (home) sendScope(k, home); moveTrace(label, k); } }}>
        <Icon name="plus" size={14} />{over ? `Drop for pane ${n + 1}` : 'Drop here for a new pane'}
      </div>
    )}
    {!running.value && <MasterScrub />}</div>;
}

/** One scrub bar for every scope pane while the run is paused: type a time or drag through the history. The
 *  playhead shows on every pane with its traces' values; when the panes are zoomed (linked), they centre on it. */
function MasterScrub() {
  const sc = scope.value, n = sc.x.length;
  const [text, setText] = useState<string | null>(null);
  useEffect(() => () => { scopePlayhead.value = null; }, []);
  if (n < 2) return null;
  const x0 = Number(sc.x[0]), x1 = Number(sc.x[n - 1]), ph = scopePlayhead.value;
  const span = x1 - x0, digits = Math.min(12, Math.max(4, Math.ceil(Math.log10(Math.max(Math.abs(x0 + sc.tEnd), Math.abs(sc.tEnd)) / (span / 1000 || 1e-12))) + 1));
  const goTo = (t: number) => {
    if (!isFinite(t)) return;
    const c = Math.max(x0, Math.min(x1, t));
    scopePlayhead.value = c;
    const r = scopeLinkedRange.peek();
    if (scopeLink.peek() && r) {
      const w = r[1] - r[0];
      let a = c - w / 2, b = c + w / 2;
      if (a < x0) { b += x0 - a; a = x0; } if (b > x1) { a -= b - x1; b = x1; }
      scopeLinkedRange.value = [a, b];
    }
  };
  return (
    <div class="wave-scrub scope-scrub">
      <label for="scope-goto">Go to</label>
      <input id="scope-goto" class="ws-t" spellcheck={false} placeholder="time, like 65.5m" title="Type a time and press Enter: the playhead goes there on every scope"
        value={text ?? (ph !== null ? eng(ph + sc.tEnd, 's', digits).replace(/\u2060/g, '') : '')}
        onInput={e => setText((e.target as HTMLInputElement).value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { const v = parseEng((e.target as HTMLInputElement).value.replace(/[\u2060\u2009\s]/g, '')); if (isFinite(v)) goTo(v - sc.tEnd); setText(null); }
          else if (e.key === 'Escape') setText(null);
        }}
        onBlur={() => setText(null)} />
      <span class="ws-end">{eng(x0 + sc.tEnd, 's', 4)}</span>
      <ScrubTrack lo={x0} hi={x1} value={ph} label="Scrub through the scope history" onChange={goTo} win={scopeLink.value ? scopeLinkedRange.value : null}
        span={scopeLink.value && scopeLinkedRange.value ? scopeLinkedRange.value[1] - scopeLinkedRange.value[0] : span} />
      <span class="ws-end">{eng(x1 + sc.tEnd, 's', 4)}</span>
      {ph !== null && <button class="ws-x" title="Remove the playhead" aria-label="Remove the playhead" onClick={() => { scopePlayhead.value = null; }}>×</button>}
    </div>
  );
}

/** the math traces drawn in pane `i` (they are plain scope traces to the rest of the pane) */
function mathSeries(sc: ScopeData, i: number): ScopeData['series'] {
  return liveResults(sc as any).filter(r => r.row.on && r.values && homePane(r, sc as any) === i)
    .map(r => ({ name: r.name, shown: r.label, unit: r.unit ?? '', values: r.values!, color: r.row.colour, scope: i })) as unknown as ScopeData['series'];
}

function ScopePane({ i, n, home }: { i: number; n: number; home: number }) {
  const sc = scope.value;
  scopeOptsAll.value; // re-render on option changes
  const o = optsOf(i);
  const active = activeScope.value === i;
  const [menu, setMenu] = useState<{ x: number; y: number; doc: Document; only?: string } | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number; doc: Document } | null>(null);
  const [dropOver, setDropOver] = useState(false);
  /** the window the plot last reported (its own zoom; null = full range) */
  const [seen, setSeen] = useState<[number, number] | null>(null);
  useEffect(() => setSeen(null), [scopeReset.value]);
  const mine: ScopeData = { x: sc.x, window: sc.window, tEnd: sc.tEnd, series: [...sc.series.filter(t => t.scope === i && !mathOnly.value.includes(t.name)), ...mathSeries(sc, i)] };
  const held = useRef<ScopeData | null>(null);
  if (o.hold && !held.current) held.current = snapshot(mine);
  if (!o.hold) held.current = null;
  const data: ScopeData = held.current ?? mine;
  const visible = data.series.filter(t => !o.hidden.includes(t.name));
  // the live tolerance band of each trace (state/band.ts): the corners' points over what the scope holds
  const bOn = bandOn.value, bst = bandStatus.value;
  bandTick.value; // redraw when corner rows arrive (also while paused)
  const bandT0 = data.x.length ? data.tEnd + Number(data.x[0]) : data.tEnd - data.window;
  const bandFor = (name: string) => { if (!bOn || o.hold) return undefined; const c = bandOf(name, bandT0, data.tEnd); return c ? { off: data.tEnd, corners: c } : undefined; };
  const bands = new Map(visible.map(t => [t.name, bandFor(t.name)]));
  // the auto scale makes room for the band
  const withBand = (g: { name: string; values: ArrayLike<number> }[]) => bOn ? [...g, ...g.flatMap(t => bands.get(t.name)?.corners.map(c => ({ values: c.v })) ?? [])] : g;

  // trigger: hold the newest matching edge at 25 % of the window so periodic signals stand still
  let xRange: [number, number] | null = null;
  if (o.trigger.on && visible.length) {
    const tr = visible.find(t => t.name === o.trigger.trace) ?? visible[0];
    const st = traceStats(data.x, tr.values);
    const level = o.trigger.level ?? (st.min + st.max) / 2;
    const w = data.window;
    // hold the edge at 25 % of the window; while the history is still short, use what is there
    const span = data.x.length > 1 ? Number(data.x[data.x.length - 1]) - Number(data.x[0]) : 0;
    const k = findTrigger(data.x, tr.values, level, o.trigger.edge, Math.min(w * 0.75, span * 0.5));
    if (k >= 0) { const t0 = Number(data.x[k]); xRange = [t0 - w * 0.25, t0 + w * 0.75]; }
  }

  // overlaid traces share an axis per unit: a current probe on a voltage scope gets its own pane below, readable
  const units = [...new Set(visible.map(t => t.unit))];
  // currents over the voltages (right axis) when the scope is set so, else each unit in its own chart
  const overlay = !o.stacked && o.currents === 'overlay' && units.length === 2 && units.includes('V') && units.includes('A');
  const groups = o.stacked ? visible.map(t => [t]) : overlay ? [visible] : units.length > 1 ? units.map(u => visible.filter(t => t.unit === u)) : [visible];
  // linked panes share one time window; the logic analyzer follows the first scope's (or the linked) window
  const linked = scopeLink.value;
  // unlinked panes keep their own window (paused: the screen they showed when paused, until zoomed)
  if (!xRange) { const own = scopePaneRange.value[i]; xRange = linked ? scopeLinkedRange.value : own !== undefined ? own : scopePauseRange.value; }
  // no data yet: the axis shows the first screen, 0 .. window (never negative times)
  if (data.x.length < 2) xRange = [0, data.window];
  // running: exactly the window (or all there is while the run is shorter), not from whichever point the read starts at
  const fullRange: [number, number] | undefined = running.value && !o.hold && data.x.length > 1 ? [Math.max(Number(data.x[0]), -data.window), 0] : undefined;
  // stats and CSV export cover what the plot shows
  const vis = xRange ?? seen;
  const fitView = fitViewOn() && !running.value && vis !== null && data.x.length > 1;
  const rangeFor = (key: string, g: typeof visible) => {
    let yRange: [number, number] | undefined;
    if (o.scale === 'manual') {
      const lim = o.limits[g[0]?.unit ?? ''];
      return limitedRange(needsAuto(lim) ? stableRange(key, rangeOf(withBand(g)), !running.value) : null, lim);
    }
    // paused with the time axis zoomed: the same fit the Analysis plot makes of what is in view (not the whole record)
    if (fitView && o.scale === 'auto' && !o.hold) return g.length ? fitRange(g, data.x, vis) : undefined;
    if (o.scale === 'auto' && !o.hold) yRange = stableRange(key, rangeOf(withBand(g)), !running.value) ?? undefined;
    if (o.scale !== 'auto') {
      const now = rangeOf(g), prev = heldRanges.get(key);
      const r = o.scale === 'fixed' ? (prev ?? now) : (now && prev ? [Math.min(prev[0], now[0]), Math.max(prev[1], now[1])] as [number, number] : (now ?? prev));
      if (r) { heldRanges.set(key, r); yRange = r; }
    }
    return yRange;
  };
  const ser = (g: typeof visible) => g.map(t => ({ name: t.name, unit: t.unit, values: t.values as Float64Array, color: t.color, band: bands.get(t.name) }));
  const panes = groups.map(g => {
    if (overlay) {
      const v = g.filter(t => t.unit === 'V'), a = g.filter(t => t.unit === 'A');
      return { series: ser(v), yRange: rangeFor(`${i}|u:V`, v), series2: ser(a), y2Range: rangeFor(`${i}|u:A`, a) };
    }
    const key = `${i}|${o.stacked ? (g[0]?.name ?? '') : units.length > 1 ? 'u:' + (g[0]?.unit ?? '') : '*'}`;
    return { series: ser(g), yRange: rangeFor(key, g) };
  });

  const onRange = (r: [number, number] | null) => {
    setSeen(r);
    if (scopeLink.peek()) scopeLinkedRange.value = r;
    else scopePaneRange.value = { ...scopePaneRange.peek(), [i]: r };
    // a window at the newest sample while running keeps the logic analyzer following the run (a fixed end drifted out
    // of its recording and left the lanes empty)
    const live = running.peek() && r !== null && r[1] > -(r[1] - r[0]) * 0.02;
    if (i === 0 || scopeLink.peek()) logicView.value = r ? { span: r[1] - r[0], end: live || !frameSlow.peek() ? null : frameSlow.peek()!.t + r[1] } : { span: null, end: null };
  };
  // statistics of the recording's rows in the window (a held pane: its snapshot), not of the plot's min / max pairs
  const statRows = o.stats && !o.hold ? traceSlice(vis, STATS_MAX) : null;
  const statsOf = (t: typeof visible[number]) => {
    const j = statRows ? traces.peek().probes.findIndex(p => p.label === t.name) : -1;
    return statRows && j >= 0 ? traceStats(statRows.x, statRows.v[j]) : traceStats(data.x, t.values, ...windowIdx(data.x, vis));
  };
  // drag a legend chip from one scope onto another to move the trace
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDropOver(false); const label = e.dataTransfer?.getData('application/x-bs-trace'); if (label) moveTrace(label, i); };
  return (
    <div class={'sp' + (active ? ' active' : '') + (dropOver ? ' drop-target' : '')} onMouseDownCapture={() => { if (activeScope.peek() !== i) activeScope.value = i; }}
      onDragOver={e => { if (e.dataTransfer?.types.includes('application/x-bs-trace')) { e.preventDefault(); setDropOver(true); } }} onDragLeave={() => setDropOver(false)} onDrop={onDrop as any}>
      <div class="sp-head">
        <span class="sp-name" title={active ? 'New probes go to this pane' : 'Click to send new probes to this pane'}>{paneGroup(i) ? <>Pane {i + 1} · <b>{paneGroup(i)}</b></> : <>Pane {i + 1}</>}</span>
        <div class="sp-legend">
          {data.series.map(t => (
            <TraceChip key={t.name} math={liveMathStore.rows.value.some(r => `M${r.n}` === t.name) ? { title: `${t.shown ?? t.name}: click to open its row in the Math panel`, tip: `Click to edit ${t.name}`, onClick: () => openMathRow(liveMathStore, t.name) } : undefined} label={t.shown ?? t.name} color={t.color} off={o.hidden.includes(t.name)} value={readVal(floored(lastFinite(t.values), t.unit), t.unit, 3)}
              title={`${t.shown ?? t.name}: click to hide or show, double-click to rename, right-click for options, drag to another pane or below the last for a new one`} removeTitle={`Remove ${t.shown ?? t.name} from the scope`}
              onRename={e => renameProbeInline(((e.target as Node).ownerDocument ?? document).body, e.clientX, e.clientY, t.name)}
              drag={{ type: 'application/x-bs-trace', data: t.name }}
              onMenu={e => setMenu({ x: e.clientX, y: e.clientY, doc: (e.target as Node).ownerDocument ?? document, only: t.name })}
              onToggle={() => setOpts(i, { hidden: o.hidden.includes(t.name) ? o.hidden.filter(h => h !== t.name) : [...o.hidden, t.name] })}
              onRemove={() => removeTrace(t.name)} />
          ))}
        </div>
        {bOn && (
          <span class={'sp-band' + (bst.state === 'on' ? '' : ' sp-band-off')} role="status" title={bst.text + (bst.state === 'on' ? '. The band shows the corners\' lowest and highest values. Click to turn it off.' : '. Click to turn the band off.')}
            onClick={() => setBand(false)}>
            <i />{bst.state === 'on' ? `Band ${bst.corners} of ${bst.total} corners${bst.behind > data.window * 0.05 ? ', catching up' : ''}` : bst.state === 'starting' ? 'Band starting' : `Band off: ${bst.text}`}
          </span>
        )}
        {units.includes('V') && units.includes('A') && !o.stacked && (
          <span class="sp-seg" role="group" aria-label={`Currents in pane ${i + 1}`}>
            <span class="sp-seg-l">Currents:</span>
            <button aria-pressed={!overlay} title="Currents in a row of their own, below the voltages" onClick={() => setOpts(i, { currents: 'own' })}>Own row</button>
            <button aria-pressed={overlay} title="Currents in the voltages' row, with their own scale on the right" onClick={() => setOpts(i, { currents: 'overlay' })}>Right axis</button>
          </span>
        )}
        {/* the readout digits, beside the trace values they set (one setting for every scope and the Analysis) */}
        <DigitsControl />
        <button class="sp-btn" title={`Add or remove traces in pane ${i + 1}: nets and parts`} aria-label={`Add or remove traces in pane ${i + 1}`} aria-haspopup="menu"
          onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPicker(picker ? null : { x: r.left, y: r.bottom + 4, doc: (e.currentTarget as Node).ownerDocument ?? document }); }}><Icon name="plus" size={14} /></button>
        <button class="sp-btn" title={`Add a probe to pane ${i + 1} (probe tool)`} aria-label={`Add a probe to pane ${i + 1}`} onClick={() => { activeScope.value = i; C.setTool('probe'); }}><Icon name="probe" size={14} /></button>
        {home === 0
          ? <button class="sp-btn" title={`Pop pane ${i + 1} out into its own window`} aria-label={`Pop out pane ${i + 1}`} onClick={() => sendScope(i, 'new')}><Icon name="popout" size={14} /></button>
          : <button class="sp-btn" title={`Put pane ${i + 1} back in the main window`} aria-label={`Dock pane ${i + 1}`} onClick={() => sendScope(i, 0)}><Icon name="dockin" size={14} /></button>}
        {n > 1 && <button class="sp-btn" title={`Remove pane ${i + 1}`} aria-label={`Remove pane ${i + 1}`} onClick={() => removeScope(i)}><Icon name="close" size={14} /></button>}
      </div>
      <div class="sp-plot scope-live">
        {/* no probes: say how to add one, with no axes of a plot that has nothing to show */}
        {data.series.length ? <WaveView x={data.x} xOffset={data.tEnd} xUnit="s" live nameOf={n => data.series.find(q => q.name === n)?.shown ?? n} playhead={running.value ? null : scopePlayhead.value} onPlayhead={t => { scopePlayhead.value = t; }} panes={panes} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} onRangeChange={onRange} xRange={xRange} fullRange={fullRange} scrolling={!o.trigger.on} filling={!!fullRange && fullRange[0] > -data.window} onContextMenu={e => setMenu({ x: e.clientX, y: e.clientY, doc: (e.target as Node).ownerDocument ?? document })} />
          : <div class="sp-empty" role="status"><span>{i === 0 && n === 1 ? 'No probes yet.' : 'Empty pane.'} Select a part and press Add to scope in the Inspector, drag a trace name here, or</span>
            <button class="btn2 sm" onClick={() => { activeScope.value = i; C.setTool('probe'); }}><Icon name="probe" size={14} />Probe tool (P)</button>{i === 0 && <ProbeSuggest scope={i} />}</div>}
        {(o.hold || o.trigger.on || o.scale !== 'auto') && (
          <div class="scope-flags">{o.hold && <span>Hold</span>}{o.trigger.on && <span>Trig {o.trigger.edge === 'rise' ? '↑' : '↓'}</span>}{o.scale === 'max' && <span>Max</span>}{o.scale === 'fixed' && <span>Fixed</span>}{o.scale === 'manual' && <span>Manual</span>}</div>
        )}
        {o.stats && visible.length > 0 && (
          <table class="scope-stats">
            <thead><tr><th /><th>Max</th><th>Min</th><th>Avg</th><th>RMS</th><th>P-P</th><th>Freq</th><th>Duty</th></tr></thead>
            <tbody>{visible.map(t => { const s = statsOf(t); return (
              <tr key={t.name}><td><i style={{ background: t.color }} />{t.shown ?? t.name}</td><td>{readVal(s.max, t.unit, 3)}</td><td>{readVal(s.min, t.unit, 3)}</td><td>{readVal(s.avg, t.unit, 3)}</td><td>{readVal(s.rms, t.unit, 3)}</td><td>{readVal(s.pp, t.unit, 3)}</td><td>{isFinite(s.freq) ? eng(s.freq, 'Hz') : '–'}</td><td>{isFinite(s.duty) ? (s.duty * 100).toFixed(1) + ' %' : '–'}</td></tr>
            ); })}</tbody>
          </table>
        )}
      </div>
      {menu && <ScopeMenu at={menu} doc={menu.doc} home={home} scope={i} count={n} traces={data.series} x={data.x} tEnd={data.tEnd} range={vis} only={menu.only} onClose={() => setMenu(null)} />}
      {picker && <ScopePicker scope={i} at={picker} doc={picker.doc} onClose={() => setPicker(null)} />}
    </div>
  );
}

/** The AC result for the Bode tab: the shown one when it is an AC plot (an AC step too), else the AC tab's last run. */
const bodeResult = () => { const cur = analysisResult.value; return cur?.kind === 'ac' ? cur : analysisResults.value.ac?.result ?? null; };
function BodeBody() {
  const r = bodeResult();
  if (r?.kind !== 'ac') return <div class="empty pad">No AC result yet. <button class="linkbtn" onClick={() => runCommand('analysis.ac')}>{`Set up an AC sweep${hotkeyParen('analysis.ac')}`}</button> to see gain and phase here.</div>;
  // the Bode plot shows the probes, like the Analysis view
  if (!r.bode.series.length) return <div class="empty pad">{NO_PROBES_HINT}{r.missing?.length ? ` (the AC run has no signal for ${r.missing.join(', ')})` : ''}.</div>;
  return <WaveView x={r.bode.f} xUnit="Hz" xLog panes={bodePanes(r.bode)} nameOf={prettyName} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} />;
}

/** Rows the statistics table reads: the shown window's own rows, as long as it holds no more than this. */
const STATS_MAX = 1 << 15;
/** Live spectrum of a scope trace (FftPanel.tsx). */
const FftBody = () => <FftPanel stable={stableRange} />;

// the badges' list (open pins once edits pause), red only when there is an error: a warning alone was a red "1"
const errCount = computed(() => badgeDiags.value.length);
const errOnly = computed(() => badgeDiags.value.some(d => d.severity === 'error'));
/** Whether each plot tab has something to zoom, measure or fit (its tools are disabled otherwise). A boolean per tab,
 *  so the dock header re-renders only when one flips, not with every scope frame. */
const plotData = computed(() => {
  const sc = scope.value, r = bodeResult();
  return { scope: sc.x.length > 1 && sc.series.length > 0, bode: r?.kind === 'ac' && r.bode.series.length > 0, fft: sc.series.length > 0 && sc.x.length >= 64 };
});

/** Pop-out windows: their content is rendered from here into the other window's document (same state). */
export function Popouts() {
  return <>{popouts.value.map(p => createPortal(
    p.kind === 'dock' ? <Dock popout={p.id} /> : p.kind === 'analysis' ? <AnalysisView popout={p.id} /> : p.kind === 'modules' ? <ModulePins popout={p.id} /> : p.kind === 'guide' ? <GuideLazy place="popout" /> : <PopScopes id={p.id} />, p.root))}</>;
}

function PopScopes({ id }: { id: number }) {
  const count = scopesShown.value;
  const mine = Array.from({ length: count }, (_, i) => i).filter(i => homeOf(i) === id);
  return (
    <section class="scope pop-scopes" aria-label="Scopes window">
      <div class="scope-h">
        <div class="stabs"><button class="on" role="tab" aria-selected>{mine.length > 1 ? `Scopes ${mine.map(s => s + 1).join(', ')}` : mine.length ? `Scope ${mine[0] + 1}` : 'Scopes'}</button></div>
        <span class="legend" />
        <div class="r">
          <button class="tb" title="Zoom in" aria-label="Zoom in" onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: 1 }; }}><Icon name="zin" /></button>
          <button class="tb" title="Zoom out" aria-label="Zoom out" onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: -1 }; }}><Icon name="zout" /></button>
          <button class={'tb' + (scopeCursors.value ? ' on' : '')} title="Cursors" aria-label="Cursors" aria-pressed={scopeCursors.value} onClick={() => { scopeCursors.value = !scopeCursors.value; }}><Icon name="cursor" /></button>
          <button class="tb" title="Fit" aria-label="Fit" onClick={() => { scopeReset.value++; clearAutoRanges(); }}><Icon name="fit" /></button>
          <button class={'tb' + (scopeLink.value ? ' on' : '')} title={scopeLink.value ? 'Time axes linked: zoom and pan move every scope. Click to unlink.' : 'Time axes separate. Click to link them.'} aria-label="Link scope time axes" aria-pressed={scopeLink.value} onClick={() => { scopeLink.value = !scopeLink.value; }}><Icon name="link" /></button>
          <button class="tb wide-tb" title="Clear the history of all scopes and restart the auto scale" aria-label="Clear scope" onClick={() => { clearTraces(); clearAutoRanges(); clearHeldRanges(); }}><Icon name="erase" size={14} />Clear history</button>
          <button class="tb wide-tb" title="Put these scopes back in the main window and close this window" aria-label="Dock back" onClick={() => dockBack(id)}><Icon name="dockin" size={14} />Dock back</button>
        </div>
      </div>
      <div class="dock-body"><ScopeStack home={id} /></div>
    </section>
  );
}

/** The name a scope pane carries when every trace on it belongs to one group (a module's "S1 IN" / "S1 OUT"). */
function paneGroup(i: number): string {
  const ps = traces.value.probes.filter(p => Math.max(0, Math.floor(Number(p.scope) || 0)) === i);
  const g = ps.length ? ps[0].group : undefined;
  return typeof g === 'string' && g && ps.every(p => p.group === g) ? g : '';
}

// the Faust tab (File > Export Faust > Listen): loaded when first shown
const FaustPanelLazy = lazyComponent(() => import('@/panels/faust/FaustPanel').then(m => m.FaustPanel));

/** the Math panel of the live scope: a child, so only it re-renders with each scope frame */
function LiveMathPanel() {
  const sc = scope.value;
  return <MathPanel store={liveMathStore} sigs={sc.series as any} results={liveResults(sc as any)} fft={false} />;
}

export function Dock({ popout }: { popout?: number } = {}) {
  if (!popout && dockOut.value) return null;
  const extra = dockExtra.value;
  const tab = scopeTab.value;
  const isWave = extra === 'none';
  const hasData = plotData.value[tab];
  // the tabs in the order of their keys, Alt+1 ... Alt+7
  const key = (id: string) => `Alt+${['scope', 'bode', 'fft', 'logic', 'console', 'diagnostics', 'activity', 'modules'].indexOf(id) + 1}`;
  const tabBtn = (id: 'scope' | 'bode' | 'fft', label: string) => (
    <button class={isWave && tab === id ? 'on' : ''} role="tab" aria-selected={isWave && tab === id} title={key(id)} onClick={() => { scopeTab.value = id; dockExtra.value = 'none'; }}>{label}</button>
  );
  const extraBtn = (id: 'logic' | 'console' | 'diagnostics' | 'activity' | 'modules' | 'guide' | 'faust', label: string, badge?: preact.JSX.Element | null) => (
    <button class={extra === id ? 'on' : ''} role="tab" aria-selected={extra === id} title={key(id)} onClick={() => { dockExtra.value = id; }}>{label}{badge}</button>
  );
  return (
    <section class="scope" aria-label="Scope and panels">
      {!popout && <Resizer v="--dock-h" edge="top" min={90} max={() => viewCss().h - 260} label="the scope dock" />}
      <div class="scope-h">
        <ScrollTabs label="Dock tabs">
          {tabBtn('scope', 'Scope')}{tabBtn('bode', 'Bode')}{tabBtn('fft', 'FFT')}{extraBtn('logic', 'Logic', null)}
          <span class="sep" />
          {extraBtn('console', 'Console', consoleLog.value.some(c => c.level === 'error') ? <span class="count">{consoleLog.value.filter(c => c.level === 'error').length}</span> : null)}
          {extraBtn('diagnostics', 'Diagnostics', errCount.value ? <span class={'count' + (errOnly.value ? '' : ' warn')}>{errCount.value}</span> : null)}
          {extraBtn('activity', 'Activity', null)}
          {extraBtn('modules', 'Modules', null)}
          {(guideMode.value === 'dock' || extra === 'guide') && extraBtn('guide', 'Guide', null)}
          {(faustSession.value || extra === 'faust') && extraBtn('faust', 'Faust', null)}
        </ScrollTabs>
        <span class="legend" />
        {isWave && (
          <div class="r">
            <button class="tb" title="Zoom in" aria-label="Zoom in" disabled={!hasData} onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: 1 }; }}><Icon name="zin" /></button>
            <button class="tb" title="Zoom out" aria-label="Zoom out" disabled={!hasData} onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: -1 }; }}><Icon name="zout" /></button>
            <button class={'tb' + (scopeCursors.value ? ' on' : '')} title="Cursors" aria-label="Cursors" aria-pressed={scopeCursors.value} disabled={!hasData} onClick={() => { scopeCursors.value = !scopeCursors.value; }}><Icon name="cursor" /></button>
            {tab === 'scope' && <button class={'tb wide-tb keep-label' + (fitViewOn() ? ' on' : '')} title="When paused and zoomed: fit the vertical axis to the traces in view. Off: the axis of the whole record." aria-label="Fit Y to view" aria-pressed={fitViewOn()} onClick={() => setFitView(!fitViewOn())}>Fit Y</button>}
            <button class="tb" title="Fit" aria-label="Fit" disabled={!hasData} onClick={() => { scopeReset.value++; clearAutoRanges(); }}><Icon name="fit" /></button>
          <button class={'tb' + (scopeLink.value ? ' on' : '')} title={scopeLink.value ? 'Time axes linked: zoom and pan move every scope. Click to unlink.' : 'Time axes separate. Click to link them.'} aria-label="Link scope time axes" aria-pressed={scopeLink.value} onClick={() => { scopeLink.value = !scopeLink.value; }}><Icon name="link" /></button>
            {tab === 'scope' && <MathButton store={liveMathStore} fft={false} />}
            {tab === 'scope' && <button class="tb wide-tb" title="Clear the history of all scopes and restart the auto scale" aria-label="Clear scope" onClick={() => { clearTraces(); clearAutoRanges(); clearHeldRanges(); }}><Icon name="erase" size={14} />Clear history</button>}
          </div>
        )}
        {extra === 'logic' && (
          <div class="r">
            <button class="tb" title="Zoom in" aria-label="Zoom in" disabled={!logicHasData()} onClick={logicZoomIn}><Icon name="zin" /></button>
            <button class="tb" title="Zoom out" aria-label="Zoom out" disabled={!logicHasData()} onClick={logicZoomOut}><Icon name="zout" /></button>
            <button class={'tb' + (logicCursors.value.a !== null || logicCursors.value.b !== null ? ' on' : '')} title="Cursors: A and B, drag them along the time axis" aria-label="Cursors" aria-pressed={logicCursors.value.a !== null || logicCursors.value.b !== null} disabled={!logicHasData()} onClick={logicToggleCursors}><Icon name="cursor" /></button>
            <button class="tb" title="Fit: the whole recording (paused) or the live window (running)" aria-label="Fit" disabled={!logicHasData()} onClick={logicFit}><Icon name="fit" /></button>
          </div>
        )}
        <div class="r pop-r">
          {popout
            ? <button class="tb wide-tb" title="Put the dock back in the main window and close this window" aria-label="Dock back" onClick={() => dockBack(popout)}><Icon name="dockin" size={14} />Dock back</button>
            : <button class="tb" title="Pop the whole dock out into its own window" aria-label="Pop out the dock" onClick={() => popOut('dock')}><Icon name="popout" /></button>}
        </div>
        {extra === 'activity' && <span class="r dock-meta">{activity.value.length} {activity.value.length === 1 ? 'entry' : 'entries'}</span>}
      </div>
      {isWave && tab === 'scope' && liveMathStore.open.value && <LiveMathPanel />}
      <div class="dock-body">
        {extra === 'faust' ? <FaustPanelLazy /> : extra === 'logic' ? <div class="logic-host"><LogicAnalyzer /></div> : extra === 'diagnostics' ? <Diagnostics /> : extra === 'activity' ? <Activity /> : extra === 'modules' ? <ModulePins /> : extra === 'guide' ? <GuideLazy place="dock" onClose={() => { dockExtra.value = 'none'; }} /> : extra === 'console' ? <Console /> :
          tab === 'bode' ? <BodeBody /> : tab === 'fft' ? <FftBody /> : <ScopeStack />}
      </div>
    </section>
  );
}
