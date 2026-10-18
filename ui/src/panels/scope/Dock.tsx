// Bottom dock: Scope / Bode / FFT / Console / Diagnostics / Activity.
import { Resizer } from '@/shell/Resizer';
import { computed } from '@preact/signals';
import { useMemo, useRef, useState } from 'preact/hooks';
import { scopeTab, consoleLog, activity } from '@/state/ui';
import { scope, diags, frameSlow } from '@/shell/adapters';
import { LogicAnalyzer, logicView } from '@/logic';
import { Icon } from '@/shell/icons';
import { eng } from '@/shell/format';
import { WaveView } from '@/panels/analysis/WaveView';
import { fftMag } from '@/panels/analysis/synthetic';
import { analysisResult } from '@/panels/analysis/state';
import { dockExtra } from '@/panels/dock-state';
import { runCommand } from '@/shell/commands';
import { Diagnostics } from '@/panels/diagnostics/Diagnostics';
import { Activity } from '@/panels/activity/Activity';
import { Console } from '@/panels/console/Console';
import { scopeCursors, scopeZoom, scopeReset } from './scope-state';
import { bodePanes } from '@/panels/analysis/AnalysisView';
import { ScopeMenu } from './ScopeMenu';
import { scopeOpts, heldRanges, traceStats, findTrigger } from './scope-options';

function lastFinite(v: ArrayLike<number>) { for (let i = v.length - 1; i >= 0; i--) if (isFinite(v[i])) return v[i]; return NaN; }

function Legend({ float }: { float?: boolean }) {
  const sc = scope.value;
  return (
    <div class={float ? 'legend-float' : 'legend'} aria-hidden={float ? 'true' : undefined}>
      {sc.series.map(t => (
        <span key={t.name} class="lg"><i style={{ background: t.color }} />{t.name}<b>{eng(lastFinite(t.values), t.unit)}</b></span>
      ))}
      {sc.series.length === 0 && <span class="lg">No probes. Select a part and press Add to scope, or use the probe tool (P).</span>}
    </div>
  );
}

type ScopeData = { x: ArrayLike<number>; series: { name: string; unit: string; values: ArrayLike<number>; color?: string }[]; window: number };

function snapshot(sc: ScopeData): ScopeData {
  return { x: Float64Array.from(sc.x), window: sc.window, series: sc.series.map(t => ({ ...t, values: Float64Array.from(t.values) })) };
}

function rangeOf(series: { values: ArrayLike<number> }[]): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (let k = 0; k < s.values.length; k++) { const v = s.values[k]; if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  if (!isFinite(lo)) return null;
  const pad = Math.max((hi - lo) * 0.08, Math.abs(hi) * 0.02, 1e-9);
  return [lo - pad, hi + pad];
}

function ScopeBody() {
  const sc = scope.value;
  const o = scopeOpts.value;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const held = useRef<ScopeData | null>(null);
  if (o.hold && !held.current) held.current = snapshot(sc);
  if (!o.hold) held.current = null;
  const data: ScopeData = held.current ?? sc;
  const visible = data.series.filter(t => !o.hidden.includes(t.name));

  // trigger: hold the newest matching edge at 25 % of the window so periodic signals stand still
  let xRange: [number, number] | null = null;
  if (o.trigger.on && visible.length) {
    const tr = visible.find(t => t.name === o.trigger.trace) ?? visible[0];
    const st = traceStats(data.x, tr.values);
    const level = o.trigger.level ?? (st.min + st.max) / 2;
    const w = data.window;
    const k = findTrigger(data.x, tr.values, level, o.trigger.edge, w * 0.75);
    if (k >= 0) { const t0 = Number(data.x[k]); xRange = [t0 - w * 0.25, t0 + w * 0.75]; }
  }

  const groups = o.stacked ? visible.map(t => [t]) : [visible];
  const panes = groups.map(g => {
    const key = o.stacked ? (g[0]?.name ?? '') : '*';
    let yRange: [number, number] | undefined;
    if (o.scale !== 'auto') {
      const now = rangeOf(g), prev = heldRanges.get(key);
      const r = o.scale === 'fixed' ? (prev ?? now) : (now && prev ? [Math.min(prev[0], now[0]), Math.max(prev[1], now[1])] as [number, number] : (now ?? prev));
      if (r) { heldRanges.set(key, r); yRange = r; }
    }
    return { series: g.map(t => ({ name: t.name, unit: t.unit, values: t.values as Float64Array, color: t.color })), yRange };
  });

  // the logic analyzer shares the scope's time window
  const onRange = (r: [number, number] | null) => { logicView.value = r ? { span: r[1] - r[0], end: frameSlow.peek() ? (frameSlow.peek()!.t + r[1]) : null } : { span: null, end: null }; };
  return (
    <div class="scope-live">
      <WaveView x={data.x} xUnit="s" live panes={panes} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} onRangeChange={onRange} xRange={xRange} onContextMenu={e => setMenu({ x: e.clientX, y: e.clientY })} />
      {(o.hold || o.trigger.on || o.scale !== 'auto') && (
        <div class="scope-flags">{o.hold && <span>Hold</span>}{o.trigger.on && <span>Trig {o.trigger.edge === 'rise' ? '↑' : '↓'}</span>}{o.scale === 'max' && <span>Max</span>}{o.scale === 'fixed' && <span>Fixed</span>}</div>
      )}
      {o.stats && visible.length > 0 && (
        <table class="scope-stats">
          <thead><tr><th /><th>Max</th><th>Min</th><th>Avg</th><th>RMS</th><th>P-P</th><th>Freq</th><th>Duty</th></tr></thead>
          <tbody>{visible.map(t => { const s = traceStats(data.x, t.values); return (
            <tr key={t.name}><td><i style={{ background: t.color }} />{t.name}</td><td>{eng(s.max, t.unit)}</td><td>{eng(s.min, t.unit)}</td><td>{eng(s.avg, t.unit)}</td><td>{eng(s.rms, t.unit)}</td><td>{eng(s.pp, t.unit)}</td><td>{isFinite(s.freq) ? eng(s.freq, 'Hz') : '–'}</td><td>{isFinite(s.duty) ? (s.duty * 100).toFixed(1) + ' %' : '–'}</td></tr>
          ); })}</tbody>
        </table>
      )}
      {menu && <ScopeMenu at={menu} traces={data.series} x={data.x} onClose={() => setMenu(null)} />}
    </div>
  );
}

function BodeBody() {
  const r = analysisResult.value;
  if (r?.kind !== 'ac') return <div class="empty pad">No AC result yet. <button class="linkbtn" onClick={() => runCommand('analysis.ac')}>Set up an AC sweep (F7)</button> to see gain and phase here.</div>;
  return <WaveView x={r.bode.f} xUnit="Hz" xLog panes={bodePanes(r.bode)} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} />;
}

function FftBody() {
  const sc = scope.value;
  const w = useMemo(() => {
    const pick = scopeOpts.value.fftTrace;
    const s0 = sc.series.find(t => t.name === pick) ?? sc.series[0], n = sc.x.length;
    if (!s0 || n < 64) return null;
    const vals = Array.from(s0.values, v => (isFinite(v) ? v : 0));
    return fftMag(vals, (sc.x[n - 1] - sc.x[0]) / (n - 1), 'hann', 4096);
  }, [sc, scopeOpts.value.fftTrace]);
  if (!w) return <div class="empty pad">No live traces yet. Add a probe to see its spectrum.</div>;
  return <WaveView x={w.t} xUnit="Hz" xLog panes={[{ series: w.series }]} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} />;
}

const errCount = computed(() => diags.value.length);

export function Dock() {
  const extra = dockExtra.value;
  const tab = scopeTab.value;
  const isWave = extra === 'none';
  const tabBtn = (id: 'scope' | 'bode' | 'fft', label: string) => (
    <button class={isWave && tab === id ? 'on' : ''} role="tab" aria-selected={isWave && tab === id} onClick={() => { scopeTab.value = id; dockExtra.value = 'none'; }}>{label}</button>
  );
  const extraBtn = (id: 'logic' | 'console' | 'diagnostics' | 'activity', label: string, badge?: preact.JSX.Element | null) => (
    <button class={extra === id ? 'on' : ''} role="tab" aria-selected={extra === id} onClick={() => { dockExtra.value = id; }}>{label}{badge}</button>
  );
  return (
    <section class="scope" aria-label="Scope and panels">
      <Resizer v="--dock-h" edge="top" min={90} max={() => window.innerHeight - 260} label="the scope dock" />
      <div class="scope-h">
        <div class="stabs" role="tablist">
          {tabBtn('scope', 'Scope 1')}{tabBtn('bode', 'Bode')}{tabBtn('fft', 'FFT')}{extraBtn('logic', 'Logic', null)}
          <span class="sep" />
          {extraBtn('console', 'Console', consoleLog.value.some(c => c.level === 'error') ? <span class="count">{consoleLog.value.filter(c => c.level === 'error').length}</span> : null)}
          {extraBtn('diagnostics', 'Diagnostics', errCount.value ? <span class="count">{errCount.value}</span> : null)}
          {extraBtn('activity', 'Activity', null)}
        </div>
        {isWave && tab === 'scope' && <Legend />}
        {!isWave && <span class="legend" />}
        {isWave && (
          <div class="r">
            <button class="tb" title="Zoom in" aria-label="Zoom in" onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: 1 }; }}><Icon name="zin" /></button>
            <button class="tb" title="Zoom out" aria-label="Zoom out" onClick={() => { scopeZoom.value = { n: scopeZoom.value.n + 1, dir: -1 }; }}><Icon name="zout" /></button>
            <button class={'tb' + (scopeCursors.value ? ' on' : '')} title="Cursors" aria-label="Cursors" aria-pressed={scopeCursors.value} onClick={() => { scopeCursors.value = !scopeCursors.value; }}><Icon name="cursor" /></button>
            <button class="tb" title="Fit" aria-label="Fit" onClick={() => { scopeReset.value++; }}><Icon name="fit" /></button>
          </div>
        )}
        {extra === 'activity' && <span class="r dock-meta">{activity.value.length} entries</span>}
      </div>
      <div class="dock-body">
        {isWave && tab === 'scope' && <Legend float />}
        {extra === 'logic' ? <div class="logic-host"><LogicAnalyzer /></div> : extra === 'diagnostics' ? <Diagnostics /> : extra === 'activity' ? <Activity /> : extra === 'console' ? <Console /> :
          tab === 'bode' ? <BodeBody /> : tab === 'fft' ? <FftBody /> : <ScopeBody />}
      </div>
    </section>
  );
}
