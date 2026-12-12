// Waveform math: the Math button (Templates menu) and the Math panel, one component for the
// Analysis plot and for the live scope. A row per math trace: name, expression, unit worked out as you type, colour, on/off,
// delete. Autocomplete for signal names and functions; one error line under a wrong expression.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Icon } from '@/shell/icons';
import { toCss } from '@/shell/uiZoom';
import { TEMPLATES, PALETTE, suggestions, fftPaneRange, type MathRow, type RowResult, type Sig, type Suggest } from './mathExpr';
import { WaveView } from './WaveView';
import { DigitsControl } from '@/shell/DigitsControl';
import { eng } from '@/engine/format';
import { WINDOWS } from '@/panels/scope/spectrum';
import { TraceChip } from '@/panels/scope/TraceChip';
import { addMathRow, setMathRow, dropMathRow, openMathRow, mathBadge, mathFocus, mathTyping, winOpen, winPos, templateExpr, fftOpts, type MathStore } from './mathState';
import './math.css';

/** The Templates menu: each entry makes a new row. `trace`: the trace a right-click came from (it replaces V(OUT) in the template). */
export function TemplatesMenu({ at, doc, store, fft, onClose }: { at: { x: number; y: number }; doc: Document; store: MathStore; fft: boolean; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const view = doc.defaultView ?? window;
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    view.addEventListener('mousedown', down, true); view.addEventListener('keydown', key, true);
    return () => { view.removeEventListener('mousedown', down, true); view.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > view.innerWidth - 8) el.style.left = toCss(Math.max(8, view.innerWidth - 8 - r.width), doc) + 'px';
    if (r.bottom > view.innerHeight - 8) el.style.top = toCss(Math.max(8, view.innerHeight - 8 - r.height), doc) + 'px';
  });
  const pick = (id: string) => () => { addMathRow(store, templateExpr(id)); onClose(); };
  return createPortal(
    <div ref={ref} class="drop ctx-menu mathp-menu" role="menu" aria-label="Math templates" style={{ left: toCss(at.x, doc) + 'px', top: toCss(at.y, doc) + 'px' }}>
      <div class="ctx-h">Add math</div>
      {TEMPLATES.map(t => {
        const off = t.id === 'fft' && !fft;
        return <button key={t.id} role="menuitem" disabled={off} title={off ? 'The live scope has its own FFT tab' : t.tip} onClick={pick(t.id)}><span />{t.label}<span class="ctx-hint">{off ? 'FFT tab' : t.unit}</span></button>;
      })}
      <hr />
      <button role="menuitem" title="A row to type your own expression in" onClick={() => { addMathRow(store, ''); onClose(); }}><span />Type an expression…<span /></button>
      <button role="menuitem" onClick={() => { store.open.value = !store.open.value; onClose(); }}><span />{store.open.value ? 'Hide Math panel' : 'Show Math panel'}<span /></button>
    </div>,
    doc.body,
  );
}

/** The Math button of the plot toolbar (the Analysis plot and the live scope carry the same one). */
export function MathButton({ store, fft }: { store: MathStore; cls?: string; fft: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; doc: Document } | null>(null);
  const n = mathBadge(store), open = store.open.value;
  return (
    <>
      <button class={'mathp-btn' + (open ? ' on' : '')} aria-haspopup="menu" aria-expanded={!!at} aria-pressed={open}
        title="Waveform math: new traces from the plot's traces. Click for templates and the Math panel"
        onClick={e => {
          if (at) { setAt(null); return; }
          const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt({ x: b.left, y: b.bottom + 4, doc: (e.currentTarget as Node).ownerDocument ?? document });
        }}>Math{n > 0 && <span class="mathp-count">{n}</span>}<span class="mathp-caret">▾</span></button>
      {at && <TemplatesMenu at={at} doc={at.doc} store={store} fft={fft} onClose={() => setAt(null)} />}
    </>
  );
}

/** One expression field with its autocomplete list. */
function MathField({ row, store, sigs, focus }: { row: MathRow; store: MathStore; sigs: Sig[]; focus: boolean }) {
  const inp = useRef<HTMLInputElement>(null);
  const [sug, setSug] = useState<{ from: number; list: Suggest[] } | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number; w: number } | null>(null);
  const [hi, setHi] = useState(0);
  // the window the field is in: the Analysis pop-out and a popped-out dock are other windows
  const own = () => inp.current?.ownerDocument ?? document;
  useEffect(() => {
    if (!focus || !inp.current) return;
    inp.current.focus();
    const n = inp.current.value.length; inp.current.setSelectionRange(n, n);
    mathFocus.value = null;
  }, [focus]);
  const update = (v: string, caret: number) => {
    setMathRow(store, row.id, { expr: v });
    const s = suggestions(v, caret, sigs);
    setSug(s.list.length ? s : null); setHi(0);
    if (s.list.length && inp.current) { const b = inp.current.getBoundingClientRect(); setPos({ x: b.left, y: b.bottom + 2, w: b.width }); }
    mathTyping.value = s.list.length ? row.id : null;
  };
  const accept = (s: Suggest) => {
    const el = inp.current!, caret = el.selectionStart ?? el.value.length;
    const from = sug!.from, v = row.expr.slice(0, from) + s.insert + row.expr.slice(caret);
    setMathRow(store, row.id, { expr: v }); setSug(null);
    requestAnimationFrame(() => { el.focus(); const p = from + s.insert.length; el.setSelectionRange(p, p); });
  };
  return (
    <div class="mathp-f">
      <input ref={inp} class="input mathp-in" spellcheck={false} autocomplete="off" aria-label={`Expression of M${row.n}`} placeholder="d/dt(V(OUT))" value={row.expr}
        data-row={row.id}
        onInput={e => { const el = e.currentTarget as HTMLInputElement; update(el.value, el.selectionStart ?? el.value.length); }}
        onBlur={() => setTimeout(() => { if (!own().hasFocus()) return; /* the window lost focus, not the field */ setSug(null); if (mathTyping.peek() === row.id) mathTyping.value = null; }, 120)}
        onKeyDown={e => {
          if (!sug) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((hi + 1) % sug.list.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((hi + sug.list.length - 1) % sug.list.length); }
          else if ((e.key === 'Enter' || e.key === 'Tab') && !sug.list[hi].later) { e.preventDefault(); accept(sug.list[hi]); }
          else if (e.key === 'Escape') { e.stopPropagation(); setSug(null); }
        }} />
      {sug && pos && createPortal(
        <div class="mathp-ac" role="listbox" aria-label="Suggestions" style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${pos.w}px` }}>
          {sug.list.map((s, k) => (
            <button key={s.text} role="option" aria-selected={k === hi} class={(k === hi ? 'hi ' : '') + (s.later ? 'later ' : '') + s.kind} disabled={s.later}
              onMouseDown={e => { e.preventDefault(); if (!s.later) accept(s); }}>
              <span class="mathp-ac-t">{s.text}</span><span class="mathp-ac-d">{s.detail}</span>
            </button>
          ))}
        </div>
      , own().body)}
    </div>
  );
}

/** The Math panel: a strip under the plot toolbar, a row per math trace. */
export function MathPanel({ store, sigs, results, fft }: { store: MathStore; sigs: Sig[]; results: RowResult[]; fft: boolean }) {
  const [tpl, setTpl] = useState<{ x: number; y: number; doc: Document } | null>(null);
  const f = mathFocus.value;
  const rows = store.rows.value;
  return (
    <div class="mathp" role="region" aria-label="Waveform math">
      <div class="mathp-h">
        <b>Math</b>
        <button class="btn2 sm" title="A new row: type an expression" onClick={() => addMathRow(store, '')}><Icon name="plus" size={14} />Add</button>
        <button class="btn2 sm" aria-haspopup="menu" title="Start a row from a template" onClick={e => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setTpl(tpl ? null : { x: b.left, y: b.bottom + 4, doc: (e.currentTarget as Node).ownerDocument ?? document }); }}>Templates<span class="mathp-caret">▾</span></button>
        <span class="mathp-help">Signals like V(OUT) and I(RF), other math traces as M1. Functions are suggested as you type.</span>
        <span class="grow" />
        <button class="tb" title="Close the Math panel. Math traces stay on the plot." aria-label="Close the Math panel" onClick={() => { store.open.value = false; }}><Icon name="close" size={14} /></button>
      </div>
      {rows.length === 0 && <div class="mathp-empty">No math traces yet. Press Add, or pick a template.</div>}
      {rows.map((row, k) => {
        const r = results[k];
        return (
          <div key={row.id} class={'mathp-row' + (r?.error ? ' bad' : '') + (row.on ? '' : ' off')} data-row={row.id}>
            <button class="mathp-sw" style={{ background: row.colour }} title="Colour: click for the next one" aria-label={`Colour of M${row.n}`}
              onClick={() => setMathRow(store, row.id, { colour: PALETTE[(PALETTE.indexOf(row.colour) + 1) % PALETTE.length] })} />
            <span class="mathp-n">M{row.n}</span>
            <span class="mathp-eq">=</span>
            <MathField row={row} store={store} sigs={sigs} focus={!!f && f.id === row.id && f.live === store.live} />
            <span class={'mathp-u' + (store.live && r?.fft ? ' later' : '')} title={r?.error ? 'No unit until the expression works' : r?.fft ? `The spectrum is in ${r.unit}` : `Unit of M${row.n}`}>{r?.error ? '–' : store.live && r?.fft ? 'In the FFT tab' : r?.unit || 'number'}</span>
            <button class="mathp-sw-on" role="switch" aria-checked={row.on} title={row.on ? 'Hide M' + row.n + ' on the plot' : 'Show M' + row.n + ' on the plot'} onClick={() => setMathRow(store, row.id, { on: !row.on })}><i /></button>
            <button class="tb" title={`Delete M${row.n}`} aria-label={`Delete M${row.n}`} onClick={() => dropMathRow(store, row.id)}><Icon name="trash" size={14} /></button>
            {r?.error && mathTyping.value !== row.id && <div class="mathp-err" role="alert">{r.error}</div>}
          </div>
        );
      })}
      {tpl && <TemplatesMenu at={tpl} doc={tpl.doc} store={store} fft={fft} onClose={() => setTpl(null)} />}
    </div>
  );
}

/** The pane of an FFT row: a spectrum of its own under the time plot, with a frequency axis, headed by the row's chip. */
export function MathFftPane({ store, results, pane }: { store: MathStore; results: RowResult[]; pane: number }) {
  const r = results.find(x => x.fft && x.row.on);
  if (!r || !r.fft) return null;
  const { f, y, unit } = r.fft;
  let hi = -Infinity; for (let i = 0; i < y.length; i++) if (isFinite(y[i]) && y[i] > hi) hi = y[i];
  const top = Math.min(f[f.length - 1], 10000);
  const chip = (
    <TraceChip key={r.name} math={{ title: `${r.label}: click to open its row in the Math panel`, tip: `Click to edit ${r.name}`, onClick: () => openMathRow(store, r.name) }} label={r.label} color={r.row.colour}
      title={`${r.label}: click to open its row in the Math panel`} removeTitle={`Delete ${r.name}`} onToggle={() => openMathRow(store, r.name)} onMenu={() => openMathRow(store, r.name)} onRemove={() => dropMathRow(store, r.row.id)} />
  );
  return (
    <div class="mfft" aria-label="FFT of a math trace">
      <WaveView x={f} xUnit="Hz" xLog={false} panes={[{ series: [{ name: r.name, unit, values: y, color: r.row.colour }], yRange: fftPaneRange(hi, unit) }]}
        fullRange={[0, top]} readout={false} nameOf={() => r.label}
        paneHead={() => <>
          <span class="sp-name">Pane {pane}</span><div class="sp-legend">{chip}</div>
          <span class="mfft-note">{Math.round(f[1] - f[0])} Hz per bin</span>
          <span class="mfft-win">
            <button class="input mfft-sel mfft-winb" aria-haspopup="listbox" aria-expanded={winOpen.value} title="Window" onClick={e => { const el = e.currentTarget as HTMLElement, b = el.getBoundingClientRect(); winPos.value = { x: b.right, y: b.top, doc: el.ownerDocument ?? document }; winOpen.value = !winOpen.value; }}>{WINDOWS.find(w => w.id === fftOpts.value.window)?.label}<span class="mathp-caret">▾</span></button>
            {winOpen.value && createPortal(<div class="mfft-winl" role="listbox" aria-label="FFT window" style={{ right: `${(winPos.value.doc.defaultView ?? window).innerWidth - winPos.value.x}px`, bottom: `${(winPos.value.doc.defaultView ?? window).innerHeight - winPos.value.y + 2}px` }}>
              {WINDOWS.map(w => <button key={w.id} role="option" aria-selected={w.id === fftOpts.value.window} class={w.id === fftOpts.value.window ? 'hi' : ''} onClick={() => { fftOpts.value = { ...fftOpts.value, window: w.id }; winOpen.value = false; }}>{w.label}</button>)}
            </div>, winPos.value.doc.body)}
          </span>
          <select class="input mfft-sel" aria-label="FFT unit" title="Unit" value={fftOpts.value.unit} onChange={e => { fftOpts.value = { ...fftOpts.value, unit: (e.currentTarget as HTMLSelectElement).value as 'dBV' | 'Vrms' }; }}>
            <option value="dBV">dBV</option><option value="Vrms">V rms</option></select>
          <DigitsControl />
          <button class="sp-btn" title={`Hide pane ${pane}: switches M${r.row.n} off in the Math panel`} aria-label={`Hide pane ${pane}`} onClick={() => setMathRow(store, r.row.id, { on: false })}><Icon name="close" size={14} /></button>
        </>} />
    </div>
  );
}

/** An XY math row (xy(a, b)): b against a, the points joined in sample order, in a pane of its own under the plot.
 *  Shown when no FFT row is on (both share the strip under the plot). */
export function MathXyPane({ store, results, pane }: { store: MathStore; results: RowResult[]; pane: number }) {
  if (results.some(x => x.fft && x.row.on)) return null;
  const r = results.find(x => x.xy && x.row.on);
  if (!r || !r.xy) return null;
  const { x, y, xUnit, yUnit, xName, yName } = r.xy;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < x.length; i++) { if (!isFinite(x[i]) || !isFinite(y[i])) continue; x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]); }
  if (!isFinite(x0)) return null;
  if (x1 - x0 < 1e-15) { x0 -= 1; x1 += 1; } if (y1 - y0 < 1e-15) { y0 -= 1; y1 += 1; }
  const W = 1000, H = 300, px = (v: number) => ((v - x0) / (x1 - x0)) * W, py = (v: number) => H - ((v - y0) / (y1 - y0)) * H;
  const step = Math.max(1, Math.floor(x.length / 6000));
  let d = '', pen = false;
  for (let i = 0; i < x.length; i += step) { if (!isFinite(x[i]) || !isFinite(y[i])) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${px(x[i]).toFixed(1)},${py(y[i]).toFixed(1)}`; pen = true; }
  const chip = (
    <TraceChip key={r.name} math={{ title: `${r.label}: click to open its row in the Math panel`, tip: `Click to edit ${r.name}`, onClick: () => openMathRow(store, r.name) }} label={r.label} color={r.row.colour}
      title={`${r.label}: click to open its row in the Math panel`} removeTitle={`Delete ${r.name}`} onToggle={() => openMathRow(store, r.name)} onMenu={() => openMathRow(store, r.name)} onRemove={() => dropMathRow(store, r.row.id)} />
  );
  return (
    <div class="mfft mxy" aria-label="XY of a math trace">
      <div class="mxy-head"><span class="sp-name">Pane {pane}</span><div class="sp-legend">{chip}</div><span class="mfft-note">{yName} against {xName}</span></div>
      <div class="mxy-body">
        <div class="mxy-y"><span>{eng(y1, yUnit, 3)}</span><span>{eng(y0, yUnit, 3)}</span></div>
        <svg class="mxy-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${yName} against ${xName}`}>
          <path d={d} fill="none" stroke={r.row.colour} stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
      </div>
      <div class="mxy-x"><span>{eng(x0, xUnit, 3)}</span><span>{xName}</span><span>{eng(x1, xUnit, 3)}</span></div>
    </div>
  );
}
