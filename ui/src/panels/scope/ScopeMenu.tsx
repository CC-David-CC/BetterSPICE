// Right-click menu for one live scope pane (scope controls) plus scope management.
import { renameProbe } from '@/state/probeNames';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { fitViewOn, setFitView, optsOf, setOpts, clearHeldRanges, fftTrace, activeScope, SWATCHES, type ScaleMode } from './scope-options';
import { scopeCursors, scopeReset } from './scope-state';
import { addScope, removeScope, moveTrace, scopesShown } from './scopes';
import { popouts, popOut, sendScope, homeOf } from './popout';
import { setWindow, traces, clearTraces, traceSlice } from '@/state/sim';
import * as C from '@/state/circuit';
import { scopeTab } from '@/state/ui';
import { csvField } from '@/shell/files';
import { saveCsv } from '@/panels/analysis/AnalysisView';
import { windowIdx } from './scope-options';
import { ScaleLimits } from './ScaleLimits';
import { bandOn, bandEvery, toggleBand, setBandEvery } from '@/state/band';
import { DigitsControl } from '@/shell/DigitsControl';
import { toCss } from '@/shell/uiZoom';
import { liveMathStore, addMathRow, rowByName, openMathRow, isLiveMath } from '@/panels/analysis/mathState';
import { aliases } from '@/panels/analysis/mathExpr';

export interface MenuTrace { name: string; /** the probe's name to show (engine/probeName.ts) */ shown?: string; unit: string; values: ArrayLike<number> }

/** `x` in scope coordinates (newest sample 0), `tEnd` the run time there; `range` the window the plot shows (null = all);
 *  `only`: the menu of one trace (right-click on its name in the legend) */
interface Props { at: { x: number; y: number }; doc: Document; home: number; scope: number; count: number; traces: MenuTrace[]; x: ArrayLike<number>; tEnd: number; range: [number, number] | null; only?: string; onClose: () => void }

/** Take a trace off the scope: its probe is deleted (one undo step). */
export function removeTrace(name: string) {
  const mr = rowByName(liveMathStore, name);
  if (mr) { liveMathStore.rows.value = liveMathStore.rows.peek().filter(r => r.id !== mr.id); return; }
  const pr = C.doc.peek().probes.find(p => p.label === name);
  if (pr) C.applyOps({ op: 'del', ids: [C.probeId(pr)] } as any, 'user', { summary: `Removed ${name} from the scope` });
}

/** the name a math expression uses for a scope trace: V(OUT) for a voltage probe */
const aliasOf = (t: { name: string; unit: string; values: ArrayLike<number> }) => aliases(t).find(a => /^[VI]\(/.test(a)) ?? t.name;

export function ScopeMenu({ at, doc, home, scope, count, traces: list, x, tEnd, range, only, onClose }: Props) {
  const view = doc.defaultView ?? window;
  const o = optsOf(scope);
  const set = (patch: Parameters<typeof setOpts>[1]) => setOpts(scope, patch);
  const ref = useRef<HTMLDivElement>(null);

  // close on outside click / Esc; keep the menu inside the window
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      // a trace's own menu: Delete removes it (not while renaming it)
      else if (only && e.key === 'Delete' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); removeTrace(only); onClose(); }
    };
    view.addEventListener('mousedown', down, true); view.addEventListener('keydown', key, true);
    return () => { view.removeEventListener('mousedown', down, true); view.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    // (screen px from the rect and the window, written as CSS px: they differ under the web app's CSS zoom)
    const r = el.getBoundingClientRect();
    if (r.right > view.innerWidth - 8) el.style.left = toCss(Math.max(8, view.innerWidth - 8 - r.width), doc) + 'px';
    if (r.bottom > view.innerHeight - 8) el.style.top = toCss(Math.max(8, view.innerHeight - 8 - r.height), doc) + 'px';
  });

  const act = (f: () => void) => () => { f(); onClose(); };
  const ck = (on: boolean) => <span class="ck">{on ? '✓' : ''}</span>;
  const toggleHidden = (name: string) => set({ hidden: o.hidden.includes(name) ? o.hidden.filter(n => n !== name) : [...o.hidden, name] });
  const setScale = (s: ScaleMode) => { clearHeldRanges(scope); set({ scale: s }); };
  const trigTrace = o.trigger.trace && list.some(t => t.name === o.trigger.trace) ? o.trigger.trace : list[0]?.name ?? '';
  const cycleTrigTrace = () => {
    if (!list.length) return;
    const i = list.findIndex(t => t.name === trigTrace);
    set({ trigger: { ...o.trigger, trace: list[(i + 1) % list.length].name, level: null } });
  };
  const exportCsv = () => {
    const rows = ['t,' + list.map(t => csvField(`${t.shown ?? t.name} (${t.unit})`)).join(',')];
    // the visible data, against run time (the scope keeps its newest sample at x = 0)
    // (the recording's own rows, up to a million, not the plot's; a held pane exports its snapshot)
    const all = traces.peek().probes, rec = o.hold ? null : traceSlice(range, 1 << 20);
    const [i0, i1] = rec ? [0, rec.x.length] : windowIdx(x, range);
    const xs = rec ? rec.x : x, end = rec ? rec.tEnd : tEnd;
    const vals = list.map(t => { const j = all.findIndex(p => p.label === t.name); return rec && j >= 0 ? rec.v[j] : t.values; });
    for (let k = i0; k < i1; k++) rows.push([(Number(xs[k]) + end).toPrecision(9), ...vals.map(c => (isFinite(c[k]) ? c[k].toPrecision(7) : ''))].join(','));
    // the Save dialog in the desktop app (a webview download has nowhere to go), a download in the browser
    saveCsv(`scope${scope + 1}.csv`, rows.join('\n'));
  };
  // rename: the probe is replaced under the new name (one undo step), keeping its point, scope and colour
  // rename: the probe gets a name of its own (engine/probeName.ts); its automatic name, point, scope and colour stay, and
  // every view shows the new name at once
  const renameTrace = (name: string, to: string) => {
    const d = C.doc.peek().probes;
    const pr = d.find(p => p.label === name) ?? (name.includes('/') ? d.find(p => p.label === name.slice(name.lastIndexOf('/') + 1)) : undefined);
    if (pr) renameProbe(pr, to);
  };
  const colourOf = (name: string) => (C.doc.peek().probes.find(p => p.label === name) as any)?.color as string | undefined;
  const setColour = (name: string, c: string) => {
    const pr = C.doc.peek().probes.find(p => p.label === name);
    if (pr) C.applyOps({ op: 'set', id: C.probeId(pr), key: 'color', value: c || undefined } as any, 'user', { summary: `Colour of ${name}` });
  };
  const win = traces.peek().window;
  const others = Array.from({ length: count }, (_, i) => i).filter(i => i !== scope);

  // groups open one at a time (a ~30-row menu did not fit small windows); Traces is open at first
  const [open, setOpen] = useState<string>('traces');
  const [renaming, setRenaming] = useState<string | null>(null);
  const group = (id: string, label: string, content: () => preact.ComponentChildren) => (
    <>
      <button class="ctx-group" aria-expanded={open === id} onClick={() => setOpen(open === id ? '' : id)}><span class="ck">{open === id ? '▾' : '▸'}</span>{label}<span /></button>
      {open === id && <div class="ctx-sub">{content()}</div>}
    </>
  );

  const one = only ? list.find(t => t.name === only) : undefined;
  if (one) {
    const t = one, hidden = o.hidden.includes(t.name);
    const mixed = list.some(u => u.unit !== t.unit);
    // a math trace (M1) is drawn from its row: its pane, name and colour are the row's, and the FFT tab shows probes
    const isMath = isLiveMath(t.name);
    return createPortal(
      <div ref={ref} class="drop ctx-menu" role="menu" aria-label={`${t.name} options`} style={{ left: toCss(at.x, doc) + 'px', top: toCss(at.y, doc) + 'px' }}>
        <div class="ctx-h">{t.shown ?? t.name}</div>
        <button role="menuitem" onClick={act(() => removeTrace(t.name))}><span />Remove from scope<kbd>Del</kbd></button>
        <button role="menuitemcheckbox" aria-checked={hidden} onClick={act(() => toggleHidden(t.name))}>{ck(hidden)}Hide (keep recording)<span /></button>
        {(() => { const pr = C.doc.peek().probes.find(p => p.label === t.name); const on = pr?.value === true; return pr && (
          <button role="menuitemcheckbox" aria-checked={on} onClick={act(() => C.applyOps({ op: 'set', id: C.probeId(pr), key: 'value', value: on ? undefined : true } as any, 'user', { summary: `${t.name}: value ${on ? 'hidden' : 'shown'} on the schematic` }))}>{ck(on)}Show value on the schematic<span /></button>
        ); })()}
        {!isMath && (renaming === t.name
          ? <input class="input ctx-rename" aria-label={`New name for ${t.name}`} value={t.shown ?? t.name} ref={el => el?.focus()}
              onKeyDown={e => { if (e.key === 'Enter') { renameTrace(t.name, (e.currentTarget as HTMLInputElement).value); onClose(); } else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} />
          : <button onClick={() => setRenaming(t.name)}><span />Rename…<span /></button>)}
        {!isMath && <div class="ctx-trace"><span class="ctx-note">Colour</span><span class="ctx-swatches" role="group" aria-label={`Colour of ${t.name}`}>
          {SWATCHES.map(c => <button key={c} class={'sw' + ((colourOf(t.name) ?? '') === c ? ' on' : '')} title={c ? 'Colour' : 'Default colour (by order)'} style={{ background: c || 'transparent' }} onClick={() => setColour(t.name, c)}>{c ? '' : '×'}</button>)}
        </span></div>}
        {mixed && <button onClick={act(() => set({ currents: o.currents === 'overlay' ? 'own' : 'overlay' }))}>{ck(o.currents === 'overlay')}Currents on a right axis<span /></button>}
        {!isMath && <>
          <hr />
          {others.map(i => <button key={i} onClick={act(() => moveTrace(t.name, i))}><span />Move to pane {i + 1}<span /></button>)}
          <button onClick={act(() => { const k = addScope(); if (home) sendScope(k, home); moveTrace(t.name, k); })}><span />Move to a new pane<span /></button>
          <button onClick={act(() => { fftTrace.value = t.name; scopeTab.value = 'fft'; })}><span />Spectrum (FFT)<span /></button>
        </>}
        {(() => {
          // waveform math: the live Math panel with this trace filled in (the same panel as the Analysis plot's)
          return <>
            <hr />
            {isMath
              ? <button role="menuitem" title="Open this trace's row in the Math panel" onClick={act(() => openMathRow(liveMathStore, t.name))}><span />Edit math…<span /></button>
              : <button role="menuitem" title="Open the Math panel with this trace filled in" onClick={act(() => addMathRow(liveMathStore, aliasOf(t)))}><span />Add math…<span /></button>}
          </>;
        })()}
      </div>,
      doc.body,
    );
  }

  // portal to <body>: the dock is a CSS container (containment), which would make position: fixed relative to it
  return createPortal(
    <div ref={ref} class="drop ctx-menu" role="menu" aria-label={`Pane ${scope + 1} options`} style={{ left: toCss(at.x, doc) + 'px', top: toCss(at.y, doc) + 'px' }}>
      <div class="ctx-h">Pane {scope + 1}</div>
      {group('traces', `Traces (${list.length})`, () => <>
        {list.length === 0 && <div class="ctx-note">No probes in this pane yet.</div>}
        {list.map(t => (
          <div class="ctx-trace" key={t.name}>
            {renaming === t.name
              ? <input class="input ctx-rename" aria-label={`New name for ${t.name}`} value={t.shown ?? t.name} ref={el => el?.focus()}
                  onKeyDown={e => { if (e.key === 'Enter') { renameTrace(t.name, (e.currentTarget as HTMLInputElement).value); onClose(); } else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} />
              : <button role="menuitemcheckbox" aria-checked={!o.hidden.includes(t.name)} onClick={() => toggleHidden(t.name)}>{ck(!o.hidden.includes(t.name))}<span>{t.shown ?? t.name}</span><span /></button>}
            {!isLiveMath(t.name) && <>
              <button class="mini" title={`Rename ${t.name}`} onClick={() => setRenaming(t.name)}>Rename</button>
              <span class="ctx-swatches" role="group" aria-label={`Colour of ${t.name}`}>
                {SWATCHES.map(c => <button key={c} class={'sw' + ((colourOf(t.name) ?? '') === c ? ' on' : '')} title={c ? 'Colour' : 'Default colour (by order)'} style={{ background: c || 'transparent' }} onClick={() => setColour(t.name, c)}>{c ? '' : '×'}</button>)}
              </span>
              {others.slice(0, 3).map(i => <button key={i} class="mini" title={`Move ${t.name} to pane ${i + 1}`} onClick={act(() => moveTrace(t.name, i))}>→ {i + 1}</button>)}
              <button class="mini" title={`Spectrum of ${t.name}`} onClick={act(() => { fftTrace.value = t.name; scopeTab.value = 'fft'; })}>FFT</button>
            </>}
            <button class="mini" title={`Remove ${t.name}`} onClick={act(() => removeTrace(t.name))}>Remove</button>
          </div>
        ))}
        <button onClick={act(() => { activeScope.value = scope; C.setTool('probe'); })}><span />Add probe to this pane<kbd>P</kbd></button>
      </>)}
      {group('scale', 'Scale', () => <>
        <button onClick={act(() => setScale('auto'))}>{ck(o.scale === 'auto')}Auto fit<span /></button>
        <button onClick={act(() => setFitView(!fitViewOn()))}>{ck(fitViewOn())}Fit Y to the zoomed view when paused<span /></button>
        <button onClick={act(() => setScale('max'))}>{ck(o.scale === 'max')}Max hold (grow only)<span /></button>
        <button onClick={act(() => setScale('fixed'))}>{ck(o.scale === 'fixed')}Fix current scale<span /></button>
        <button onClick={() => setScale('manual')}>{ck(o.scale === 'manual')}Manual min and max<span /></button>
        <ScaleLimits units={[...new Set(list.map(t => t.unit))]} value={o.limits} onChange={limits => set({ scale: 'manual', limits })} />
        <div class="ctx-trace ctx-digits"><span class="ctx-note">Readout digits</span><DigitsControl /></div>
      </>)}
      {group('time', 'Time (all scopes)', () => <>
        <button onClick={act(() => setWindow(win / 2))}><span />Faster (window ÷ 2)<span /></button>
        <button onClick={act(() => setWindow(win * 2))}><span />Slower (window × 2)<span /></button>
        <button onClick={act(() => { scopeReset.value++; clearHeldRanges(); })}><span />Reset zoom<span /></button>
        <button onClick={act(() => { clearTraces(); clearHeldRanges(); })}><span />Clear scope history<span /></button>
      </>)}
      {group('trigger', `Trigger${o.trigger.on ? (o.trigger.edge === 'rise' ? ' ↑' : ' ↓') : ''}`, () => <>
        <button onClick={act(() => set({ trigger: { ...o.trigger, on: false } }))}>{ck(!o.trigger.on)}Off (free running)<span /></button>
        <button onClick={act(() => set({ trigger: { on: true, trace: trigTrace, edge: 'rise', level: null } }))}>{ck(o.trigger.on && o.trigger.edge === 'rise')}Rising edge<span /></button>
        <button onClick={act(() => set({ trigger: { on: true, trace: trigTrace, edge: 'fall', level: null } }))}>{ck(o.trigger.on && o.trigger.edge === 'fall')}Falling edge<span /></button>
        <button onClick={cycleTrigTrace} disabled={list.length < 2}><span />Source: {trigTrace || 'none'}<span class="ctx-hint">{list.length > 1 ? 'click to change' : ''}</span></button>
      </>)}
      {group('display', 'Display', () => <>
        <button onClick={act(() => set({ stacked: !o.stacked }))}>{ck(o.stacked)}Stack traces<span /></button>
        <button onClick={act(() => set({ currents: o.currents === 'overlay' ? 'own' : 'overlay' }))}>{ck(o.currents === 'overlay')}Currents on a right axis<span /></button>
        <button onClick={act(() => set({ stats: !o.stats }))}>{ck(o.stats)}Show stats (max, min, RMS, freq, duty)<span /></button>
        <button onClick={act(() => { scopeCursors.value = !scopeCursors.peek(); })}>{ck(scopeCursors.value)}Cursors<span /></button>
        <button onClick={act(() => set({ hold: !o.hold }))}>{ck(o.hold)}Hold picture<span /></button>
        <button role="menuitemcheckbox" aria-checked={bandOn.value} title="Shade the range each trace can take over the parts' tolerances" onClick={act(toggleBand)}>{ck(bandOn.value)}Tolerance band<span /></button>
        <button role="menuitemcheckbox" aria-checked={bandEvery.value} disabled={!bandOn.value} title="Every tolerance corner, on every free engine. Off: at most 8 engines, else the 2 extreme corners." onClick={act(() => setBandEvery(!bandEvery.peek()))}>{ck(bandEvery.value)}Tolerance band: every corner<span /></button>
      </>)}
      {group('scopes', 'Panes and windows', () => <>
        {list.length > 1 && <button onClick={act(() => { const n = addScope(); if (home) sendScope(n, home); moveTrace(list[list.length - 1].name, n); })}><span />Move {list[list.length - 1].name} to a new pane<span /></button>}
        {count > 1 && <button onClick={act(() => removeScope(scope))}><span />Remove pane {scope + 1}{list.length ? ` (traces move to pane ${scope === 0 ? 1 : scope})` : ''}<span /></button>}
        {home === 0
          ? <button onClick={act(() => sendScope(scope, 'new'))}><span />Pop pane {scope + 1} out into its own window<span /></button>
          : <button onClick={act(() => sendScope(scope, 0))}><span />Put pane {scope + 1} back in the main window<span /></button>}
        {popouts.value.filter(p => p.kind === 'scopes' && p.id !== home).map((p, k) => (
          <button key={p.id} onClick={act(() => sendScope(scope, p.id))}><span />Move pane {scope + 1} to scope window {k + 1}<span /></button>
        ))}
        {home === 0 && scopesShown.value > 1 && <button onClick={act(() => popOut('scopes', Array.from({ length: scopesShown.peek() }, (_, k) => k).filter(k => homeOf(k) === 0)))}><span />Pop all panes out into one window<span /></button>}
        {home === 0 && <button onClick={act(() => popOut('dock'))}><span />Pop out dock<span /></button>}
      </>)}
      <hr />
      <button onClick={act(exportCsv)} disabled={!list.length || !x.length}><span />Export CSV<span /></button>
    </div>,
    doc.body,
  );
}
