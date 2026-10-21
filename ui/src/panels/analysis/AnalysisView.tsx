// Analysis view (mode switch): analysis kind bar, run / setup, waveform viewer with panes, cursors, Bode, FFT, OP table.
import { analysisOut, popOut, dockBack } from '@/panels/scope/popout';
import { useMemo, useState } from 'preact/hooks';
import { openDialog, viewMode } from '@/state/ui';
import { Icon } from '@/shell/icons';
import { eng } from '@/shell/format';
import { downloadText, csvField } from '@/shell/files';
import { WaveView, type Pane } from './WaveView';
import { analysisKind, analysisResult, analysisBusy, analysisError, runStatus, runCurrentAnalysis, cancelAnalysis, hoverTrace, extraProbes, clearExtraTraces } from './state';
import { KIND_LABEL, kindInText } from './fields';
import { analysisProgress } from './engineRun';
import type { AnalysisKind, BodeResult, Waves } from './types';

export function bodePanes(b: BodeResult): Pane[] {
  return [
    { series: b.series.map(s => ({ name: `|${s.name}|`, unit: 'dB', values: s.magDb })), yLabel: 'dB' },
    { series: b.series.map(s => ({ name: `∠${s.name}`, unit: '°', values: s.phaseDeg })), yLabel: '°' },
  ];
}

/** Loop margins of a Bode result: gain crossover (|H| = 0 dB, phase margin) and phase crossover (-180°, gain margin). */
export function bodeMargins(b: BodeResult): { fc?: number; pm?: number; f180?: number; gm?: number; corners?: number[] } | null {
  // the output's response: a series named like OUT, else the last one (the input is usually first and flat)
  const s = b.series.find(x => /out/i.test(x.name)) ?? b.series[b.series.length - 1];
  if (!s || b.f.length < 2) return null;
  const out: { fc?: number; pm?: number; f180?: number; gm?: number; corners?: number[] } = {};
  // -3 dB corners relative to the peak (filters)
  let peak = -Infinity; for (const v of s.magDb) if (v > peak) peak = v;
  const lvl = peak - 3, corners: number[] = [];
  for (let i = 1; i < b.f.length; i++) {
    const a = s.magDb[i - 1] - lvl, c = s.magDb[i] - lvl;
    if (a * c < 0) { const t = a / (a - c); corners.push(b.f[i - 1] * Math.pow(b.f[i] / b.f[i - 1], t)); }
  }
  out.corners = corners.slice(0, 2);
  const lerp = (i: number, a: ArrayLike<number>, v: number) => { const t = (v - a[i - 1]) / ((a[i] - a[i - 1]) || 1); return t; };
  for (let i = 1; i < b.f.length; i++) {
    if (out.fc === undefined && s.magDb[i - 1] >= 0 && s.magDb[i] < 0) {
      const t = lerp(i, s.magDb, 0); out.fc = b.f[i - 1] * Math.pow(b.f[i] / b.f[i - 1], t);
      out.pm = 180 + (s.phaseDeg[i - 1] + (s.phaseDeg[i] - s.phaseDeg[i - 1]) * t);
    }
    if (out.f180 === undefined && s.phaseDeg[i - 1] > -180 && s.phaseDeg[i] <= -180) {
      const t = lerp(i, s.phaseDeg, -180); out.f180 = b.f[i - 1] * Math.pow(b.f[i] / b.f[i - 1], t);
      out.gm = -(s.magDb[i - 1] + (s.magDb[i] - s.magDb[i - 1]) * t);
    }
  }
  return out;
}

function panesByUnit(w: Waves): Pane[] {
  const map = new Map<string, Pane>();
  for (const s of w.series) { const p = map.get(s.unit) ?? { series: [] }; p.series.push(s); map.set(s.unit, p); }
  return [...map.values()];
}

function toCsv(x: ArrayLike<number>, xName: string, cols: { name: string; values: ArrayLike<number> }[]): string {
  const lines = [[xName, ...cols.map(c => c.name)].map(csvField).join(',')];
  const step = Math.max(1, Math.floor(x.length / 200000));
  for (let i = 0; i < x.length; i += step) lines.push([x[i], ...cols.map(c => c.values[i])].join(','));
  return lines.join('\n');
}

const KINDS: AnalysisKind[] = ['tran', 'ac', 'dc', 'op', 'step', 'fft'];

export function AnalysisView({ popout }: { popout?: number } = {}) {
  if (!popout && analysisOut.value) {
    return (
      <main class="analysis" aria-label="Analysis">
        <div class="an-empty"><b>The Analysis view is in its own window</b>
          <span><button class="linkbtn" onClick={() => analysisOut.peek()?.win.focus()}>Show it</button> or <button class="linkbtn" onClick={() => { const p = analysisOut.peek(); if (p) dockBack(p.id); }}>bring it back here</button>.</span></div>
      </main>
    );
  }
  return <AnalysisBody popout={popout} />;
}

function AnalysisBody({ popout }: { popout?: number }) {
  const r = analysisResult.value;
  const [cursors, setCursors] = useState(false);
  const [reset, setReset] = useState(0);
  const [split, setSplit] = useState(true);
  const view = useMemo(() => {
    if (!r || r.kind === 'op') return null;
    if (r.kind === 'ac') return { x: r.bode.f, xUnit: 'Hz', xLog: true, panes: bodePanes(r.bode) };
    const panes = split ? panesByUnit(r.waves) : [{ series: r.waves.series }];
    return { x: r.waves.t, xUnit: r.waves.xUnit ?? 's', xLog: !!r.waves.xLog, panes };
  }, [r, split]);

  const exportCsv = () => {
    if (!r || r.kind === 'op') return;
    if (r.kind === 'ac') downloadText('bode.csv', toCsv(r.bode.f, 'f', r.bode.series.flatMap(s => [{ name: s.name + ' dB', values: s.magDb }, { name: s.name + ' deg', values: s.phaseDeg }])), 'text/csv');
    else downloadText(`${r.kind}.csv`, toCsv(r.waves.t, r.waves.xUnit ?? 'x', r.waves.series), 'text/csv');
  };

  const points = r && r.kind !== 'op' ? (r.kind === 'ac' ? r.bode.f.length : r.waves.t.length) : 0;
  return (
    <main class="analysis" aria-label="Analysis">
      <div class="an-bar">
        <div class="stabs" role="tablist" aria-label="Analysis kind">
          {KINDS.map(k => <button key={k} role="tab" aria-selected={analysisKind.value === k} class={analysisKind.value === k ? 'on' : ''} onClick={() => { analysisKind.value = k; }}>{KIND_LABEL[k]}</button>)}
        </div>
        <span class="grow" />
        {analysisProgress.value !== null && <span class="an-meta">Running · {(analysisProgress.value * 100).toFixed(0)} %</span>}
        {r && analysisProgress.value === null && <span class="an-meta">{KIND_LABEL[r.kind]}{r.synthetic ? ' (preview data, engine AC / DC arrive with the native build)' : ''} · {points ? `${points.toLocaleString('en-US')} points · ` : ''}{r.elapsedMs.toFixed(0)} ms</span>}
        <button class="btn2 sm" onClick={() => openDialog('simsetup')}><Icon name="setup" size={16} />Setup <kbd>F6</kbd></button>
        {analysisBusy.value
          ? <button class="btn2 sm" onClick={cancelAnalysis} title="Stop the running simulation">Cancel</button>
          : <button class="btn2 sm pri" onClick={runCurrentAnalysis}><Icon name="simgo" size={16} />{`Run ${kindInText(analysisKind.value)}`}</button>}
      </div>
      {analysisBusy.value && (() => {
        const s = runStatus.value;
        const pct = s?.percent ?? null;
        const secs = s ? s.elapsedMs / 1000 : 0;
        return (
          <div class="an-run" role="status" aria-live="polite">
            <div class={'an-run-bar' + (pct == null ? ' indet' : '')}><i style={{ width: pct == null ? '30%' : `${pct}%` }} /></div>
            <span class="an-run-txt">
              Simulating{s?.ngspice ? ' in ngspice (vendor models)' : ''}
              {pct != null ? ` · ${pct.toFixed(0)} %` : ''} · {secs.toFixed(1)} s
              {secs > 15 ? ' · long run: Cancel stops it' : ''}
            </span>
          </div>
        );
      })()}
      {!analysisBusy.value && analysisError.value && (
        <div class="an-error" role="alert">
          <b>Simulation failed:</b> <span>{analysisError.value}</span>
          <button class="btn2 sm" onClick={() => { analysisError.value = null; }}>Dismiss</button>
        </div>
      )}
      <div class="an-tools">
        {popout
          ? <button class="tb wide-tb" title="Put the Analysis view back in the main window" aria-label="Dock back" onClick={() => dockBack(popout)}><Icon name="dockin" size={14} />Dock back</button>
          : <button class="tb" title="Pop the Analysis view out into its own window" aria-label="Pop out the Analysis view" onClick={() => popOut('analysis')}><Icon name="popout" /></button>}
        <button class={'tb' + (cursors ? ' on' : '')} title="Cursors" aria-label="Cursors" aria-pressed={cursors} onClick={() => setCursors(!cursors)}><Icon name="cursor" /></button>
        <button class={'tb' + (split ? ' on' : '')} title="One pane per unit" aria-label="One pane per unit" aria-pressed={split} onClick={() => setSplit(!split)}><Icon name="pane" /></button>
        <button class="tb" title="Fit" aria-label="Fit" onClick={() => setReset(reset + 1)}><Icon name="fit" /></button>
        <button class="tb" title="Export CSV" aria-label="Export CSV" disabled={!view} onClick={exportCsv}><Icon name="download" /></button>
        {extraProbes.value.length > 0 && <button class="btn2 sm" onClick={() => { clearExtraTraces(); runCurrentAnalysis(); }}>Remove {extraProbes.value.length} probed trace{extraProbes.value.length > 1 ? 's' : ''}</button>}
        <span class="an-hint">{viewMode.value === 'split' ? 'Click a net or part on the schematic to add its trace · ' : ''}Drag to zoom a box · wheel zooms · Ctrl drag pans · double-click resets</span>
      </div>
      {r?.kind === 'ac' && (() => { const m = bodeMargins(r.bode); if (!m) return null; return (
        <div class="an-margins">
          <span>{(r.bode.series.find(x => /out/i.test(x.name)) ?? r.bode.series[r.bode.series.length - 1])?.name}</span>
          {m.corners && m.corners.length > 0 && <span>−3 dB at <b>{m.corners.map(f => eng(f, 'Hz')).join(' and ')}</b></span>}
          <span>Gain crossover <b>{m.fc !== undefined ? eng(m.fc, 'Hz') : 'none'}</b></span>
          {m.pm !== undefined && <span>Phase margin <b class={m.pm < 45 ? 'warnfig' : ''}>{m.pm.toFixed(1)}°</b></span>}
          <span>Phase crossover <b>{m.f180 !== undefined ? eng(m.f180, 'Hz') : 'none'}</b></span>
          {m.gm !== undefined && <span>Gain margin <b class={m.gm < 6 ? 'warnfig' : ''}>{m.gm.toFixed(1)} dB</b></span>}
        </div>); })()}
      <div class="an-body">
        {!r && <div class="an-empty"><b>No results yet</b><span>Press Simulate (F5) for a transient, or pick an analysis above and press Run.</span></div>}
        {r?.kind === 'op' && (
          <div class="op-wrap">
            <table class="meas op"><thead><tr><th>Quantity</th><th>Value</th></tr></thead>
              <tbody>{r.op.rows.map(row => <tr key={row.name}><td class="m-id">{row.name}</td><td class="fig">{eng(row.value, row.unit, 4)}</td></tr>)}</tbody></table>
          </div>
        )}
        {view && <WaveView x={view.x} xUnit={view.xUnit} xLog={view.xLog} panes={view.panes} cursors={cursors} resetKey={reset} legend onSeriesHover={hoverTrace} />}
      </div>
    </main>
  );
}
