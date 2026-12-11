// Right-click menu of the Analysis plot: the live scope's menu (scope/ScopeMenu.tsx) for a finished run. Same look and
// classes; the entries that only mean something for a scrolling live picture (trigger, hold, faster / slower, clear
// history, scope management) are left out.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { SWATCHES } from '@/panels/scope/scope-options';
import type { AnScale } from './view-options';
import { ScaleLimits } from '@/panels/scope/ScaleLimits';
import type { Limits } from '@/panels/scope/scale-limits';
import { toCss } from '@/shell/uiZoom';

export interface MenuTrace { name: string; label: string; unit: string; hidden: boolean; colour: string; fft: boolean; /** why FFT is off for this trace */ fftWhy?: string;
  /** a probe of the circuit: whether its value shows on the schematic (undefined: a trace added to the plot only) */ onSchematic?: boolean;
  /** the pane (0-based) it is in, when the plot has panes to move traces between */ pane?: number;
  /** a math trace (waveform math, M1, M2 ...) */ math?: boolean }

export interface AnalysisMenuProps {
  at: { x: number; y: number }; doc: Document;
  traces: MenuTrace[];
  /** traces taken off the plot with Remove (Restore brings them back) */
  removed: number;
  scale: AnScale; fitY: boolean; limits: Limits; stacked: boolean; split: boolean; overlay: boolean; canOverlay: boolean; stats: boolean; cursors: boolean; zoomed: boolean;
  /** a plot is shown (zoom and export need one) */
  hasData: boolean;
  /** the menu of one trace (right-click on its name in the legend) instead of the plot's */
  only?: string;
  /** the transient plot's panes (n of them; `custom`: arranged by the user, else the automatic layout): adds the pane entries */
  panes?: { n: number; custom: boolean };
  actions: {
    toggleHidden(name: string): void; rename(name: string, to: string): void; setColour(name: string, c: string): void;
    remove(name: string): void; restore(): void; fft(name: string): void;
    setScale(m: AnScale): void; setFitY(on: boolean): void; setLimits(l: Limits): void; setStacked(on: boolean): void; setSplit(on: boolean): void; setOverlay(on: boolean): void; setStats(on: boolean): void; setCursors(on: boolean): void;
    zoom(dir: 1 | -1): void; resetZoom(): void; csv(): void; png(): void;
    toggleOnSchematic(name: string): void;
    /** waveform math: open the Math panel with this trace filled in / on the row of this math trace */
    addMath?(name: string): void; editMath?(name: string): void;
    /** with `panes` */
    addPane?(): void; autoPanes?(): void; removePane?(k: number): void; moveToPane?(name: string, k: number): void;
  };
  onClose: () => void;
}

export function AnalysisMenu({ at, doc, traces, removed, scale, fitY, limits, stacked, split, overlay, canOverlay, stats, cursors, zoomed, hasData, only, panes, actions: a, onClose }: AnalysisMenuProps) {
  const view = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement>(null);
  // groups open one at a time, as in the scope's menu; Traces is open at first
  const [open, setOpen] = useState<string>('traces');
  const [renaming, setRenaming] = useState<string | null>(null);

  // close on outside click / Esc; keep the menu inside the window
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      // a trace's own menu: Delete takes it off the plot (not while renaming it)
      else if (only && e.key === 'Delete' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); a.remove(only); onClose(); }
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
  const group = (id: string, label: string, content: () => preact.ComponentChildren) => (
    <>
      <button class="ctx-group" aria-expanded={open === id} onClick={() => setOpen(open === id ? '' : id)}><span class="ck">{open === id ? '▾' : '▸'}</span>{label}<span /></button>
      {open === id && <div class="ctx-sub">{content()}</div>}
    </>
  );

  const one = only ? traces.find(t => t.name === only) : undefined;
  if (one) {
    const t = one;
    return createPortal(
      <div ref={ref} class="drop ctx-menu" role="menu" aria-label={`${t.label} options`} style={{ left: toCss(at.x, doc) + 'px', top: toCss(at.y, doc) + 'px' }}>
        <div class="ctx-h">{t.label}</div>
        <button role="menuitem" title="Take it off the plot (the circuit and its probe stay)" onClick={act(() => a.remove(t.name))}><span />Remove from plot<kbd>Del</kbd></button>
        <button role="menuitemcheckbox" aria-checked={t.hidden} onClick={act(() => a.toggleHidden(t.name))}>{ck(t.hidden)}Hide (keep in the run)<span /></button>
        {t.onSchematic !== undefined && <button role="menuitemcheckbox" aria-checked={t.onSchematic} onClick={act(() => a.toggleOnSchematic(t.name))}>{ck(t.onSchematic)}Show value on the schematic<span /></button>}
        {renaming === t.name
          ? <input class="input ctx-rename" aria-label={`New name for ${t.label}`} value={t.label} ref={el => el?.focus()}
              onKeyDown={e => { if (e.key === 'Enter') { a.rename(t.name, (e.currentTarget as HTMLInputElement).value); onClose(); } else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} />
          : <button onClick={() => setRenaming(t.name)}><span />Rename…<span /></button>}
        <div class="ctx-trace"><span class="ctx-note">Colour</span><span class="ctx-swatches" role="group" aria-label={`Colour of ${t.label}`}>
          {SWATCHES.map(c => <button key={c} class={'sw' + (t.colour === c ? ' on' : '')} title={c ? 'Colour' : 'Default colour (by order)'} style={{ background: c || 'transparent' }} onClick={() => a.setColour(t.name, c)}>{c ? '' : '×'}</button>)}
        </span></div>
        {canOverlay && !stacked && <button onClick={act(() => a.setOverlay(!overlay))}>{ck(overlay)}Currents on a right axis<span /></button>}
        <hr />
        {panes && a.moveToPane && <>
          {Array.from({ length: panes.n }, (_, k) => k).filter(k => k !== t.pane).map(k => <button key={k} onClick={act(() => a.moveToPane!(t.name, k))}><span />Move to pane {k + 1}<span /></button>)}
          <button onClick={act(() => a.moveToPane!(t.name, panes.n))}><span />Move to a new pane<span /></button>
        </>}
        <button disabled={!t.fft} title={t.fft ? `Spectrum of ${t.label}: opens the FFT analysis for it` : t.fftWhy ?? 'A spectrum needs a probe of a transient run'} onClick={act(() => a.fft(t.name))}><span />Spectrum (FFT)<span /></button>
        {a.addMath && <>
          <hr />
          {t.math
            ? <button role="menuitem" title="Open this trace's row in the Math panel" onClick={act(() => a.editMath!(t.name))}><span />Edit math…<span /></button>
            : <button role="menuitem" title="Open the Math panel with this trace filled in" onClick={act(() => a.addMath!(t.name))}><span />Add math from this trace<span /></button>}
        </>}
      </div>,
      doc.body,
    );
  }

  return createPortal(
    <div ref={ref} class="drop ctx-menu" role="menu" aria-label="Plot options" style={{ left: toCss(at.x, doc) + 'px', top: toCss(at.y, doc) + 'px' }}>
      <div class="ctx-h">Plot</div>
      {group('traces', `Traces (${traces.length})`, () => <>
        {traces.length === 0 && <div class="ctx-note">{removed ? 'Every trace was removed from the plot.' : 'No traces in this plot.'}</div>}
        {traces.map(t => (
          <div class="ctx-trace" key={t.name}>
            {renaming === t.name
              ? <input class="input ctx-rename" aria-label={`New name for ${t.label}`} value={t.label} ref={el => el?.focus()}
                  onKeyDown={e => { if (e.key === 'Enter') { a.rename(t.name, (e.currentTarget as HTMLInputElement).value); onClose(); } else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} />
              : <button role="menuitemcheckbox" aria-checked={!t.hidden} title={t.hidden ? 'Show this trace' : 'Hide this trace'} onClick={() => a.toggleHidden(t.name)}>{ck(!t.hidden)}<span>{t.label}</span><span /></button>}
            <button class="mini" title={`Rename ${t.label}`} onClick={() => setRenaming(t.name)}>Rename</button>
            <span class="ctx-swatches" role="group" aria-label={`Colour of ${t.label}`}>
              {SWATCHES.map(c => <button key={c} class={'sw' + (t.colour === c ? ' on' : '')} title={c ? 'Colour' : 'Default colour (by order)'} style={{ background: c || 'transparent' }} onClick={() => a.setColour(t.name, c)}>{c ? '' : '×'}</button>)}
            </span>
            <button class="mini" disabled={!t.fft} title={t.fft ? `Spectrum of ${t.label}: opens the FFT analysis for it` : t.fftWhy ?? 'A spectrum needs a probe of a transient run'} onClick={act(() => a.fft(t.name))}>FFT</button>
            <button class="mini" title={`Take ${t.label} off the plot (the circuit and its probe stay)`} onClick={() => a.remove(t.name)}>Remove</button>
          </div>
        ))}
        {removed > 0 && <button onClick={act(a.restore)}><span />Show the {removed} removed trace{removed > 1 ? 's' : ''} again<span /></button>}
      </>)}
      {group('scale', 'Scale', () => <>
        <button onClick={act(() => a.setScale('auto'))}>{ck(scale === 'auto')}Auto fit (the zoomed window)<span /></button>
        <button onClick={act(() => a.setFitY(!fitY))}>{ck(fitY)}Fit Y to the zoomed view<span /></button>
        <button onClick={act(() => a.setScale('max'))}>{ck(scale === 'max')}Max hold (the whole run's range)<span /></button>
        <button onClick={act(() => a.setScale('fixed'))}>{ck(scale === 'fixed')}Fix current scale<span /></button>
        <button onClick={() => a.setScale('manual')}>{ck(scale === 'manual')}Manual min and max<span /></button>
        <ScaleLimits units={[...new Set(traces.map(t => t.unit))]} value={limits} onChange={a.setLimits} />
      </>)}
      {group('display', 'Display', () => <>
        <button onClick={act(() => a.setStacked(!stacked))}>{ck(stacked)}Stack traces (one pane each)<span /></button>
        <button onClick={act(() => a.setSplit(!split))} disabled={stacked}>{ck(split)}One pane per unit<span /></button>
        <button onClick={act(() => a.setOverlay(!overlay))} disabled={!canOverlay || stacked} title={canOverlay ? '' : 'Needs voltage and current traces'}>{ck(overlay && canOverlay)}Currents on a right axis<span /></button>
        <button onClick={act(() => a.setStats(!stats))}>{ck(stats)}Show stats (max, min, RMS, freq, duty)<span /></button>
        <button onClick={act(() => a.setCursors(!cursors))}>{ck(cursors)}Cursors<span /></button>
      </>)}
      {panes && a.autoPanes && group('panes', `Panes${panes.custom ? ` (${panes.n})` : ''}`, () => <>
        <button onClick={act(a.autoPanes!)} disabled={!panes.custom}>{ck(!panes.custom)}Automatic panes (by unit)<span /></button>
        {panes.custom && panes.n > 1 && Array.from({ length: panes.n }, (_, k) => <button key={k} onClick={act(() => a.removePane!(k))}><span />Remove pane {k + 1}<span /></button>)}
        <div class="ctx-note">Drag a trace name onto a pane to move it, or under the last pane for a new one</div>
      </>)}
      {group('zoom', 'Zoom', () => <>
        <button onClick={act(() => a.zoom(1))} disabled={!hasData}><span />Zoom in<span /></button>
        <button onClick={act(() => a.zoom(-1))} disabled={!hasData}><span />Zoom out<span /></button>
        <button onClick={act(a.resetZoom)} disabled={!hasData}><span />Reset zoom{zoomed ? '' : ' (not zoomed)'}<span /></button>
      </>)}
      <hr />
      <button onClick={act(a.csv)} disabled={!hasData}><span />Export CSV{zoomed ? ' (zoomed window)' : ''}<span /></button>
      <button onClick={act(a.png)} disabled={!hasData}><span />Save as PNG<span /></button>
    </div>,
    doc.body,
  );
}
