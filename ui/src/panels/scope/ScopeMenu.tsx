// Right-click menu for the live scope (scope controls).
import { useEffect, useRef } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { scopeOpts, setOpts, clearHeldRanges, type ScaleMode } from './scope-options';
import { scopeCursors, scopeReset } from './scope-state';
import { setWindow, traces } from '@/state/sim';
import * as C from '@/state/circuit';
import { scopeTab } from '@/state/ui';
import { downloadText } from '@/shell/files';

export interface MenuTrace { name: string; unit: string; values: ArrayLike<number> }

export function ScopeMenu({ at, traces: list, x, onClose }: { at: { x: number; y: number }; traces: MenuTrace[]; x: ArrayLike<number>; onClose: () => void }) {
  const o = scopeOpts.value;
  const ref = useRef<HTMLDivElement>(null);

  // close on outside click / Esc; keep the menu inside the window
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('mousedown', down, true); window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) el.style.left = Math.max(8, window.innerWidth - 8 - r.width) + 'px';
    if (r.bottom > window.innerHeight - 8) el.style.top = Math.max(8, window.innerHeight - 8 - r.height) + 'px';
  });

  const act = (f: () => void) => () => { f(); onClose(); };
  const ck = (on: boolean) => <span class="ck">{on ? '✓' : ''}</span>;
  const toggleHidden = (name: string) => setOpts({ hidden: o.hidden.includes(name) ? o.hidden.filter(n => n !== name) : [...o.hidden, name] });
  const removeTrace = (name: string) => {
    const pr = C.doc.peek().probes.find(p => p.label === name);
    if (pr) C.applyOps({ op: 'del', ids: [C.probeId(pr)] } as any, 'user');
  };
  const setScale = (s: ScaleMode) => { clearHeldRanges(); setOpts({ scale: s }); };
  const trigTrace = o.trigger.trace && list.some(t => t.name === o.trigger.trace) ? o.trigger.trace : list[0]?.name ?? '';
  const cycleTrigTrace = () => {
    if (!list.length) return;
    const i = list.findIndex(t => t.name === trigTrace);
    setOpts({ trigger: { ...o.trigger, trace: list[(i + 1) % list.length].name, level: null } });
  };
  const exportCsv = () => {
    const rows = ['t,' + list.map(t => `"${t.name} (${t.unit})"`).join(',')];
    for (let k = 0; k < x.length; k++) rows.push([Number(x[k]).toPrecision(9), ...list.map(t => (isFinite(t.values[k]) ? t.values[k].toPrecision(7) : ''))].join(','));
    downloadText('scope.csv', rows.join('\n'), 'text/csv');
  };
  const win = traces.peek().window;

  // portal to <body>: the dock is a CSS container (containment), which would make position: fixed relative to it
  return createPortal(
    <div ref={ref} class="drop ctx-menu" role="menu" aria-label="Scope options" style={{ left: at.x + 'px', top: at.y + 'px' }}>
      <div class="ctx-h">Traces</div>
      {list.length === 0 && <div class="ctx-note">No probes yet.</div>}
      {list.map(t => (
        <div class="ctx-trace" key={t.name}>
          <button role="menuitemcheckbox" aria-checked={!o.hidden.includes(t.name)} onClick={() => toggleHidden(t.name)}>{ck(!o.hidden.includes(t.name))}<span>{t.name}</span><span /></button>
          <button class="mini" title={`Spectrum of ${t.name}`} onClick={act(() => { setOpts({ fftTrace: t.name }); scopeTab.value = 'fft'; })}>FFT</button>
          <button class="mini" title={`Remove ${t.name} from the scope`} onClick={act(() => removeTrace(t.name))}>Remove</button>
        </div>
      ))}
      <button onClick={act(() => C.setTool('probe'))}><span />Add probe<kbd>P</kbd></button>
      <hr />
      <div class="ctx-h">Scale</div>
      <button onClick={act(() => setScale('auto'))}>{ck(o.scale === 'auto')}Auto fit<span /></button>
      <button onClick={act(() => setScale('max'))}>{ck(o.scale === 'max')}Max hold (grow only)<span /></button>
      <button onClick={act(() => setScale('fixed'))}>{ck(o.scale === 'fixed')}Fix current scale<span /></button>
      <hr />
      <div class="ctx-h">Time</div>
      <button onClick={act(() => setWindow(win / 2))}><span />Faster (window ÷ 2)<span /></button>
      <button onClick={act(() => setWindow(win * 2))}><span />Slower (window × 2)<span /></button>
      <button onClick={act(() => { scopeReset.value++; clearHeldRanges(); })}><span />Reset zoom<span /></button>
      <hr />
      <div class="ctx-h">Trigger</div>
      <button onClick={act(() => setOpts({ trigger: { ...o.trigger, on: false } }))}>{ck(!o.trigger.on)}Off (free running)<span /></button>
      <button onClick={act(() => setOpts({ trigger: { on: true, trace: trigTrace, edge: 'rise', level: null } }))}>{ck(o.trigger.on && o.trigger.edge === 'rise')}Rising edge<span /></button>
      <button onClick={act(() => setOpts({ trigger: { on: true, trace: trigTrace, edge: 'fall', level: null } }))}>{ck(o.trigger.on && o.trigger.edge === 'fall')}Falling edge<span /></button>
      <button onClick={cycleTrigTrace} disabled={list.length < 2}><span />Source: {trigTrace || 'none'}<span class="ctx-hint">{list.length > 1 ? 'click to change' : ''}</span></button>
      <hr />
      <div class="ctx-h">Display</div>
      <button onClick={act(() => setOpts({ stacked: !o.stacked }))}>{ck(o.stacked)}Stack traces<span /></button>
      <button onClick={act(() => setOpts({ stats: !o.stats }))}>{ck(o.stats)}Show stats (max, min, RMS, freq, duty)<span /></button>
      <button onClick={act(() => { scopeCursors.value = !scopeCursors.peek(); })}>{ck(scopeCursors.value)}Cursors<span /></button>
      <button onClick={act(() => setOpts({ hold: !o.hold }))}>{ck(o.hold)}Hold picture<span /></button>
      <hr />
      <button onClick={act(exportCsv)} disabled={!list.length || !x.length}><span />Export CSV<span /></button>
    </div>,
    document.body,
  );
}
