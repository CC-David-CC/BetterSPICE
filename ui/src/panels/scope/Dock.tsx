// Bottom dock: Scope / Bode / FFT / Console / Diagnostics / Activity.
import { computed } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { scopeTab, consoleLog, activity } from '@/state/ui';
import { scope, diags, frameSlow } from '@/shell/adapters';
import { LogicAnalyzer, logicView } from '@/logic';
import { Icon } from '@/shell/icons';
import { eng } from '@/shell/format';
import { WaveView } from '@/panels/analysis/WaveView';
import { fftMag } from '@/panels/analysis/synthetic';
import { analysisResult } from '@/panels/analysis/state';
import { synthesize } from '@/panels/analysis/synthetic';
import { dockExtra } from '@/panels/dock-state';
import { Diagnostics } from '@/panels/diagnostics/Diagnostics';
import { Activity } from '@/panels/activity/Activity';
import { Console } from '@/panels/console/Console';
import { scopeCursors, scopeZoom, scopeReset } from './scope-state';
import { bodePanes } from '@/panels/analysis/AnalysisView';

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

function ScopeBody() {
  const sc = scope.value;
  const panes = useMemo(() => [{ series: sc.series.map(t => ({ name: t.name, unit: t.unit, values: t.values, color: t.color })) }], [sc]);
  // the logic analyzer shares the scope's time window
  const onRange = (r: [number, number] | null) => { logicView.value = r ? { span: r[1] - r[0], end: frameSlow.peek() ? (frameSlow.peek()!.t + r[1]) : null } : { span: null, end: null }; };
  return <WaveView x={sc.x} xUnit="s" live panes={panes} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} onRangeChange={onRange} />;
}

function BodeBody() {
  const r = analysisResult.value;
  const fallback = useMemo(() => synthesize('ac', { fStart: '1', fStop: '1Meg', ppd: '50', out: 'V(out)' }), []);
  const src = r?.kind === 'ac' ? r : fallback;
  if (src.kind !== 'ac') return null;
  const bode = src.bode;
  return <WaveView x={bode.f} xUnit="Hz" xLog panes={bodePanes(bode)} cursors={scopeCursors.value} readout={scopeCursors.value} resetKey={scopeReset.value} zoomCmd={scopeZoom.value} />;
}

function FftBody() {
  const sc = scope.value;
  const w = useMemo(() => {
    const s0 = sc.series[0], n = sc.x.length;
    if (!s0 || n < 64) return null;
    const vals = Array.from(s0.values, v => (isFinite(v) ? v : 0));
    return fftMag(vals, (sc.x[n - 1] - sc.x[0]) / (n - 1), 'hann', 4096);
  }, [sc]);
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
