// Result of a THD analysis (thd-result): the dB spectrum of the analysed periods with the fundamental and the harmonics
// marked, beside it the THD and THD+N figures and every harmonic in a table. The numbers are the engine's Fourier core's.
// Sweeps (thd-sweeps): THD against the sine source's amplitude and frequency, one run per point.
import { eng } from '@/shell/format';
import { WaveView } from './WaveView';
import { saveCsv } from './AnalysisView';
import type { AnalysisResult, ThdSweepPoint } from './types';
import { setParam, runCurrentAnalysis } from './state';
import { thdSub as sub } from './thdRun';
import { sweepVerdict, thdSweepCsv, thdTableCsv } from './thdSweep';
import './tolerance.css';

type ThdRes = Extract<AnalysisResult, { kind: 'thd' }>;
type Sub = 'Spectrum' | 'Harmonics' | 'Sweeps';

const fdb = (x: number) => (Number.isFinite(x) ? x.toFixed(1).replace('-', '−') : '–');
const pct = (r: number) => (r >= 0.001 ? (r * 100).toFixed(r >= 0.1 ? 1 : 2) : (r * 100).toPrecision(2)) + ' %';
const db = (r: number) => Math.max(20 * Math.log10(r), -200);

export const thdCsv = (r: ThdRes): string => thdTableCsv(r.thd);

export function ThdView({ r }: { r: ThdRes }) {
  const d = r.thd, w = d.spectrum, s = w.series[0];
  const at = (f: number) => { const x = w.t; let k = 0; while (k < x.length - 1 && Number(x[k]) < f) k++; return k; };
  const marks = s ? d.harmonics.map(h => ({ x: h.freq, y: Number(s.values[at(h.freq)]), label: h.n === 1 ? `F  ${eng(h.freq, 'Hz', 4)}` : `H${h.n}  ${fdb(db(h.normMag))} dBc`, kind: 'harm' as const })) : [];
  const top = (d.harmonics.length ? d.harmonics[d.harmonics.length - 1].freq : d.f0) + d.f0;
  let hi = -Infinity; if (s) for (let k = 0; k < s.values.length; k++) hi = Math.max(hi, Number(s.values[k]));
  const show = d.show || 'both';
  const big = (k: string, v: number) => <div><span class="dim">{k}</span><div class="big">{show === 'db' ? `${fdb(db(v))} dB` : pct(v)}</div>{show === 'both' && <div class="dim nums">{fdb(db(v))} dB</div>}</div>;
  const verdict = sub.value === 'Sweeps' ? sweepVerdict(d.sweeps, d.max) : null;
  const st = (k: string, v: string) => <div><span>{k}</span><b>{v}</b></div>;
  return (
    <div class="tol thd" aria-label="THD result">
      {d.problems.length > 0 && <div class="thd-warn" role="status" title={d.problems.map(p => `${p.what}. Fix: ${p.fix}.`).join(' ')}>
        <b>{d.problems.length === 1 ? d.problems[0].what : `${d.problems.length} problems`}</b>
        <span class="thd-warn-t">{d.problems.length === 1 ? `Fix: ${d.problems[0].fix}.` : d.problems.map((p, i) => (i ? p.what.toLowerCase() : p.what)).join(', ')}</span>
        <button class="btn2 sm pri" onClick={() => { for (const p of d.problems) setParam(p.kind, p.key, p.value); void runCurrentAnalysis(); }}>{d.problems.length === 1 ? 'Fix' : 'Fix all'}</button>
      </div>}
      <div class="thd-head">
        <div class="stabs" role="tablist" aria-label="THD views">{(['Spectrum', 'Harmonics', 'Sweeps'] as Sub[]).map(k => <button key={k} role="tab" aria-selected={k === sub.value} class={k === sub.value ? 'on' : ''} onClick={() => { sub.value = k; }}>{k}</button>)}</div>
        <span class="dim">{d.signal} · {eng(d.f0, 'Hz', 4)} · {d.periods} periods after {d.settle} settle{d.band ? ` · THD+N to ${eng(d.band[1], 'Hz', 3)}` : ''}</span>
        {sub.value === 'Sweeps' ? verdict && <span class={'tol-yield' + (verdict.fail ? ' low' : '')} role="status">{verdict.text}</span>
          : d.max !== undefined && <span class={'tol-yield' + (db(d.thd) <= d.max ? '' : ' bad')} role="status">{db(d.thd) <= d.max ? 'Pass' : 'Fail'} · max {fdb(d.max)} dB</span>}
        <button class="btn2 sm" disabled={sub.value === 'Sweeps' && !d.sweeps} onClick={() => (sub.value === 'Sweeps' ? saveCsv('thd-sweeps.csv', thdSweepCsv(d.sweeps)) : saveCsv('thd.csv', thdCsv(r)))}>Export CSV</button>
      </div>
      {sub.value === 'Sweeps' ? <Sweeps r={r} /> : <div class="thd-g">
        <div class="tol-card thd-c">
          {sub.value === 'Harmonics' ? <Lines r={r} /> : <><h3>Spectrum of {d.signal}</h3>
          {s && <div class="fft-plot"><WaveView x={w.t} xUnit="Hz" xLog={false} panes={[{ series: [s], yRange: [Math.max(-160, hi - 130), hi + 8] }]} marks={marks} fullRange={[0, top]} readout={false} /></div>}</>}
        </div>
        <div class="thd-col">
          <div class="tol-card">
            <h3>Result</h3>
            <div class="res2">{big('THD', d.thd)}{big('THD+N', d.thdn)}</div>
            <div class="tol-stats">{st('Fundamental', eng(d.f0, 'Hz', 4))}{st('Level', `${eng(d.harmonics[0]?.mag ?? 0, d.unit ?? 'V', 4)} peak`)}{st('Periods used', String(d.periods))}{st('Largest step', eng(d.step, 's', 3))}</div>
            {d.max !== undefined && <div class="tol-lim"><span>Highest allowed THD <b>{fdb(d.max)} dB</b> ({pct(10 ** (d.max / 20))})</span><span class="res">{db(d.thd) <= d.max ? `Pass, ${(d.max - db(d.thd)).toFixed(1)} dB margin` : `Fail, ${(db(d.thd) - d.max).toFixed(1)} dB over`}</span></div>}
          </div>
          <div class="tol-card">
            <h3>All harmonics</h3>
            <div class="tabw"><table class="tol-tab"><thead><tr><th>Harmonic</th><th>Frequency</th><th>Level</th><th>dBc</th><th>% of fundamental</th></tr></thead>
              <tbody>{d.harmonics.map(h => <tr key={h.n}><td>H{h.n}</td><td>{eng(h.freq, 'Hz', 4)}</td><td>{eng(h.mag, d.unit ?? 'V', 3)}</td><td>{h.n === 1 ? '0.0' : fdb(db(h.normMag))}</td><td>{h.n === 1 ? '100' : h.normMag * 100 < 1e-4 ? '< 0.0001' : pct(h.normMag).replace(' %', '')}</td></tr>)}</tbody></table></div>
          </div>
        </div>
      </div>}
    </div>
  );
}

/** Sweeps: THD against the source's amplitude and against its frequency, the limit as a line, and the frequency runs. */
function Sweeps({ r }: { r: ThdRes }) {
  const d = r.thd, w = d.sweeps;
  if (!w) return <div class="thd-none"><b>No sweeps yet</b><span><button class="btn2 sm pri" onClick={() => void runCurrentAnalysis()}>Run sweeps</button></span></div>;
  const name = `THD of ${d.signal}`;
  const chart = (pts: ThdSweepPoint[], xu: string, title: string) => {
    const ok = pts.filter(p => Number.isFinite(p.thd) && p.thd > 0);
    const y = Float64Array.from(ok.map(p => db(p.thd)));
    let lo = -100; for (const v of y) lo = Math.min(lo, Math.floor(v / 20) * 20);
    const series = [{ name, unit: 'dB', values: y }, ...(d.max !== undefined ? [{ name: 'Limit', unit: 'dB', values: Float64Array.from(ok, () => d.max as number) }] : [])];
    return <div class="tol-card thd-c"><h3>{title}</h3>
      {ok.length > 1 ? <div class="fft-plot"><WaveView x={Float64Array.from(ok.map(p => p.x))} xUnit={xu} xLog panes={[{ series, yRange: [lo, 0] }]} readout={false} /></div> : <p class="dim">No THD from these runs.</p>}</div>;
  };
  const failed = (p: ThdSweepPoint) => d.max !== undefined && Number.isFinite(p.thd) && db(p.thd) > d.max;
  return (
    <div class="thd-sw">
      <div class="thd-g two">
        {chart(w.amp, 'V', `THD against amplitude of ${w.source}`)}
        {chart(w.freq, 'Hz', `THD against frequency of ${w.source}`)}
      </div>
      <div class="tol-card">
        <h3>Frequency runs</h3>
        <div class="tabw"><table class="tol-tab thd-runs"><thead><tr><th>{w.source} frequency</th>{w.freq.map(p => <th key={p.x}>{eng(p.x, 'Hz', 3)}</th>)}</tr></thead>
          <tbody>
            <tr><td>Stop time (auto)</td>{w.freq.map(p => <td key={p.x}>{eng(p.stop, 's', 3)}</td>)}</tr>
            <tr><td>THD</td>{w.freq.map(p => <td key={p.x} title={p.error}>{Number.isFinite(p.thd) ? `${fdb(db(p.thd))} dB` : '–'}</td>)}</tr>
            {d.max !== undefined && <tr><td>Limit</td>{w.freq.map(p => <td key={p.x} class={failed(p) ? 'vf' : 'vp'}>{Number.isFinite(p.thd) ? (failed(p) ? 'Fail' : 'Pass') : '–'}</td>)}</tr>}
          </tbody></table></div>
      </div>
    </div>
  );
}

/** Harmonics: a line per harmonic at its frequency, peak amplitude in the probe's unit */
function Lines({ r }: { r: ThdRes }) {
  const d = r.thd, top = (d.harmonics.length ? d.harmonics[d.harmonics.length - 1].freq : d.f0) + d.f0;
  const x: number[] = [0], y: number[] = [0];
  for (const h of d.harmonics) { x.push(h.freq, h.freq, h.freq); y.push(0, h.mag, 0); }
  x.push(top); y.push(0);
  const marks = d.harmonics.map(h => ({ x: h.freq, y: h.mag, label: `${h.n === 1 ? 'F' : `H${h.n}`}  ${eng(h.mag, d.unit ?? 'V', 3)}`, kind: 'harm' as const }));
  return <><h3>Harmonics of {d.signal}, peak amplitude</h3>
    <div class="fft-plot"><WaveView x={Float64Array.from(x)} xUnit="Hz" xLog={false} panes={[{ series: [{ name: `${d.signal} harmonics`, unit: d.unit ?? 'V', values: Float64Array.from(y) }], yRange: [0, (d.harmonics[0]?.mag ?? 1) * 1.18] }]} marks={marks} fullRange={[0, top]} readout={false} /></div></>;
}
