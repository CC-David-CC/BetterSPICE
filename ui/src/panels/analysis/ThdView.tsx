// Result of a THD analysis (thd-result): the whole analysis area under the tab row. One row of sub-tabs (the warning bar,
// when there is one, sits above it), then one view: Spectrum (the dB spectrum of the analysed periods with the
// fundamental and the harmonics marked, beside it the figures, the limit and every harmonic), Harmonics (a line per
// harmonic) or Sweeps (THD against the sine source's amplitude and frequency, one run per point). The THD figures are the
// engine's Fourier core's, the spectrum is the live FFT's maths on the same periods.
import { signal } from '@preact/signals';
import { eng } from '@/shell/format';
import { WaveView } from './WaveView';
import { saveCsv } from './AnalysisView';
import type { AnalysisResult, ThdData, ThdSweepPoint } from './types';
import { analysisParams, setParam, runCurrentAnalysis } from './state';
import { thdSub as sub } from './thdRun';
import { thdSweepCsv, thdTableCsv } from './thdSweep';
import './tolerance.css';
import './thd.css';

type ThdRes = Extract<AnalysisResult, { kind: 'thd' }>;
type Sub = 'Spectrum' | 'Harmonics' | 'Sweeps';

const fdb = (x: number) => (Number.isFinite(x) ? x.toFixed(1).replace('-', '−') : '–');
const pct = (r: number) => (r >= 0.001 ? (r * 100).toFixed(r >= 0.1 ? 1 : 2) : (r * 100).toPrecision(2)) + ' %';
const db = (r: number) => Math.max(20 * Math.log10(r), -200);
const limText = (x: number) => String(+x.toFixed(2)).replace('-', '−');
/** A harmonic the table lists: the fundamental and every one above −120 dBc. */
const found = (h: { n: number; normMag: number }) => h.n === 1 || h.normMag >= 1e-6;
/** The probe as the views name it: V(OUT) for a voltage probe OUT, I(L1) for a current probe. */
export const sigName = (d: Pick<ThdData, 'signal' | 'unit'>) => (/\(/.test(d.signal) ? d.signal : `${d.unit === 'A' ? 'I' : 'V'}(${d.signal})`);

export const thdCsv = (r: ThdRes): string => thdTableCsv(r.thd);

/** The THD limit in dB: the setup's, as edited in the result. */
function limitDb(d: ThdData): number | undefined {
  const t = (analysisParams.value.thd?.max ?? '').replace('−', '-').trim();
  if (!t) return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : d.max;
}

const logF = signal(false), peaks = signal(false), harmMarks = signal(true), figures = signal(true);

export function ThdView({ r }: { r: ThdRes }) {
  const d = r.thd, lim = limitDb(d), warn = d.problems.length > 0;
  const name = sigName(d);
  const ok = lim === undefined || db(d.thd) <= lim;
  const chip = sub.value === 'Sweeps' ? <SweepChip d={d} lim={lim} />
    : warn ? <span class="tol-yield low" role="status">Not reliable</span>
    : lim !== undefined ? <span class={'tol-yield' + (ok ? '' : ' bad')} role="status">{ok ? `Pass · max ${limText(lim)} dB` : 'Fail'}</span> : null;
  return (
    <div class="tol t120" aria-label="THD result">
      {warn && <div class="warnbar" tabindex={0}>
        <div class="warnbox"><b>{d.problems.length === 1 ? '1 problem' : `${d.problems.length} problems`}</b>
          <span>{d.problems.map((p, i) => (i ? p.what.toLowerCase() : p.what)).join(', ')}</span>
          <button class="btn2 sm pri" onClick={() => { for (const p of d.problems) setParam(p.kind, p.key, p.value); void runCurrentAnalysis(); }}>{d.problems.length === 1 ? 'Fix' : 'Fix all'}</button></div>
        <div class="pop">{d.problems.map(p => <div key={p.what}><b>{p.what}.</b> Fix: {p.fix}.</div>)}</div>
      </div>}
      <div class="t120-subs">
        <div class="stabs" role="tablist" aria-label="THD views">{(['Spectrum', 'Harmonics', 'Sweeps'] as Sub[]).map(k => <button key={k} role="tab" aria-selected={k === sub.value} class={k === sub.value ? 'on' : ''} onClick={() => { sub.value = k; }}>{k}</button>)}</div>
        <span class="grow" /><span class="dim">{name} · {eng(d.f0, 'Hz', 4)} · {d.periods} periods after {d.settle} settle</span>{chip}
        <button class="btn2 sm" disabled={sub.value === 'Sweeps' && !d.sweeps} onClick={() => (sub.value === 'Sweeps' ? saveCsv('thd-sweeps.csv', thdSweepCsv(d.sweeps)) : saveCsv('thd.csv', thdCsv(r)))}>Export CSV</button>
      </div>
      {sub.value === 'Sweeps' ? <Sweeps d={d} lim={lim} name={name} />
        : sub.value === 'Harmonics' ? <div class="t120g one"><div class="tol-card t120c"><Lines d={d} name={name} /></div></div>
        : <div class={'t120g' + (figures.value ? '' : ' one')}>
          <div class="tol-card t120c"><Controls title={`Spectrum of ${name}`} legend={`${name} spectrum`} /><Spectrum d={d} name={name} /></div>
          {figures.value && <div class="t120col"><Figures d={d} lim={lim} dim={warn} /><Table d={d} /></div>}
        </div>}
    </div>
  );
}

function Controls({ title, legend }: { title: string; legend: string }) {
  const chip = (t: string, s: typeof logF, tip: string) => <button class={'chip' + (s.value ? ' on' : '')} aria-pressed={s.value} title={tip} onClick={() => { s.value = !s.value; }}>{t}</button>;
  return <div class="fft-bar t120-head" role="toolbar" aria-label="Spectrum settings"><b>{title}</b><span class="fft-sel"><span>Window</span> <b>Blackman-Harris</b></span>
    {chip('Log f', logF, 'Log frequency axis')}{chip('Peaks', peaks, 'Mark the highest peaks')}{chip('Harmonics', harmMarks, 'Mark the harmonics')}{chip('Distortion', figures, 'Show the figures and the table')}
    <span class="grow" /><span class="lg"><i style="background:var(--tr1)" />{legend}</span></div>;
}
const Head = ({ title, legend }: { title: string; legend: string }) => <div class="fft-bar t120-head"><b>{title}</b><span class="grow" /><span class="lg"><i style="background:var(--tr1)" />{legend}</span></div>;

function Spectrum({ d, name }: { d: ThdData; name: string }) {
  const w = d.spectrum, s = w.series[0];
  if (!s) return null;
  const x = w.t, at = (f: number) => { let k = 0; while (k < x.length - 1 && Number(x[k]) < f) k++; return k; };
  let hi = -Infinity; for (let k = 0; k < s.values.length; k++) hi = Math.max(hi, Number(s.values[k]));
  const unit = s.unit, hs = d.harmonics.filter(found);
  const marks = harmMarks.value ? hs.map(h => ({ x: h.freq, y: Number(s.values[at(h.freq)]), label: h.n === 1 ? `F  ${fdb(hi)} ${unit}` : `H${h.n}  ${fdb(db(h.normMag))} dBc`, kind: 'harm' as const })) : [];
  if (peaks.value) {
    // the highest local maxima that are not harmonics
    const pk: number[] = [];
    for (let k = 1; k < s.values.length - 1; k++) if (s.values[k] > s.values[k - 1] && s.values[k] >= s.values[k + 1] && s.values[k] > hi - 100 && !hs.some(h => Math.abs(Number(x[k]) - h.freq) < d.f0 / 4)) pk.push(k);
    pk.sort((a, b) => s.values[b] - s.values[a]);
    for (const k of pk.slice(0, 5)) marks.push({ x: Number(x[k]), y: Number(s.values[k]), label: `${eng(Number(x[k]), 'Hz', 3)}  ${fdb(s.values[k])} ${unit}`, kind: 'harm' as const });
  }
  const top = Math.ceil((Math.max(d.f0, ...hs.map(h => h.freq)) + d.f0) / 1000) * 1000;
  return (
    <div class="fft-plot">
      <WaveView x={x} xUnit="Hz" xLog={logF.value} panes={[{ series: [{ ...s, name: `${name} spectrum` }], yRange: [Math.max(-150, hi - 130), hi + 8] }]} marks={marks} fullRange={[logF.value ? d.f0 / 10 : 0, top]} readout={false} />
    </div>
  );
}

function Figures({ d, lim, dim }: { d: ThdData; lim: number | undefined; dim: boolean }) {
  const show = d.show || 'both', u = d.unit ?? 'V';
  const big = (k: string, v: number) => <div><span class="dim" style="font-size:12px">{k}</span><div class="big">{show === 'db' ? `${fdb(db(v))} dB` : pct(v)}</div>{show === 'both' && <div class="dim nums">{fdb(db(v))} dB</div>}</div>;
  const st = (k: string, v: string) => <div><span>{k}</span><b>{v}</b></div>;
  const peak = d.harmonics[0]?.mag ?? 0;
  const set = (v: string) => setParam('thd', 'max', v.replace('−', '-').trim());
  return (
    <div class="tol-card">
      <h3>{dim ? 'Result, not reliable' : 'Result'}</h3>
      <div class="res2" style={dim ? 'opacity:.55' : ''}>{big('THD', d.thd)}{big('THD+N', d.thdn)}</div>
      <div class="tol-stats">
        {st('Fundamental', eng(d.f0, 'Hz', 4))}{st('Level', `${peak.toFixed(4)} ${u} peak`)}{st('Periods used', String(d.periods))}
        {st('Step', eng(d.step, 's', 3))}{st('SNR', d.snr !== undefined ? `${fdb(d.snr)} dB` : '–')}{st('SFDR', d.sfdr !== undefined ? `${fdb(d.sfdr)} dB` : '–')}
      </div>
      <div class="tol-lim">{dim ? <span class="res">Limit not checked: the result is not reliable</span> : <>
        <label>Highest allowed THD<span style="display:flex;gap:6px"><input class="input" value={lim === undefined ? '' : limText(lim)} placeholder="no limit" style="width:90px" onChange={e => set((e.currentTarget as HTMLInputElement).value)} /><select class="input" style="width:64px"><option>dB</option></select></span></label>
        <label>or in %<input class="input" value={lim === undefined ? '' : (10 ** (lim / 20) * 100).toFixed(2)} style="width:90px" onChange={e => { const p = Number((e.currentTarget as HTMLInputElement).value); if (p > 0) set((20 * Math.log10(p / 100)).toFixed(2)); }} /></label>
        {lim !== undefined && <span class="res">{db(d.thd) <= lim ? `Pass, ${(lim - db(d.thd)).toFixed(1)} dB margin` : 'Fail'}</span>}</>}</div>
    </div>
  );
}

function Table({ d }: { d: ThdData }) {
  const u = d.unit ?? 'V';
  const share = (m: number) => { const p = m * 100; return p >= 0.1 ? p.toFixed(2) : p.toPrecision(2); };
  return (
    <div class="tol-card">
      <h3>All harmonics</h3>
      <div class="tabw"><table class="tol-tab"><thead><tr><th>Harmonic</th><th>Frequency</th><th>Level</th><th>dBc</th><th>% of fundamental</th></tr></thead>
        <tbody>{d.harmonics.filter(found).map(h => <tr key={h.n}><td>H{h.n}</td><td>{eng(h.freq, 'Hz', 4)}</td><td>{eng(h.mag, u, 3)}</td><td>{h.n === 1 ? '0.0' : fdb(db(h.normMag))}</td><td>{h.n === 1 ? '100' : share(h.normMag)}</td></tr>)}</tbody></table></div>
    </div>
  );
}

/** Harmonics: a line per harmonic at its frequency, peak amplitude in the probe's unit, the fundamental tallest */
function Lines({ d, name }: { d: ThdData; name: string }) {
  const hs = d.harmonics.filter(found), u = d.unit ?? 'V';
  const top = Math.ceil((Math.max(d.f0, ...hs.map(h => h.freq)) + d.f0) / 1000) * 1000;
  const x: number[] = [0], y: number[] = [0];
  for (const h of hs) { x.push(h.freq, h.freq, h.freq); y.push(0, h.mag, 0); }
  x.push(top); y.push(0);
  const marks = hs.map(h => ({ x: h.freq, y: h.mag, label: `${h.n === 1 ? 'F' : `H${h.n}`}  ${eng(h.mag, u, 3)}`, kind: 'harm' as const }));
  return <><Head title={`Harmonics of ${name}, amplitude in ${u === 'A' ? 'amperes' : 'volts'} (peak)`} legend={`${name} harmonics`} />
    <div class="fft-plot"><WaveView x={Float64Array.from(x)} xUnit="Hz" xLog={false} panes={[{ series: [{ name: `${name} harmonics`, unit: u, values: Float64Array.from(y) }], yRange: [0, (hs[0]?.mag ?? 1) * 1.18] }]} marks={marks} fullRange={[0, top]} readout={false} /></div></>;
}

const firstFail = (pts: ThdSweepPoint[], lim: number) => pts.find(p => Number.isFinite(p.thd) && db(p.thd) > lim);
function SweepChip({ d, lim }: { d: ThdData; lim: number | undefined }) {
  const w = d.sweeps;
  if (!w || lim === undefined) return null;
  const a = firstFail(w.amp, lim), f = firstFail(w.freq, lim);
  if (!a && !f) return <span class="tol-yield" role="status">Passes every run</span>;
  return <span class="tol-yield low" role="status">Fails from {a ? eng(a.x, 'V', 3) : '–'} and from {f ? eng(f.x, 'Hz', 3) : '–'}</span>;
}

/** Sweeps: THD against the source's amplitude and against its frequency, the limit as a line, and the frequency runs. */
function Sweeps({ d, lim, name }: { d: ThdData; lim: number | undefined; name: string }) {
  const w = d.sweeps;
  if (!w) return <div class="thd-none"><b>No sweeps yet</b><span><button class="btn2 sm pri" onClick={() => void runCurrentAnalysis()}>Run sweeps</button></span></div>;
  const tname = `THD of ${name}`;
  const chart = (pts: ThdSweepPoint[], xu: string, title: string) => {
    const ok = pts.filter(p => Number.isFinite(p.thd) && p.thd > 0);
    const y = Float64Array.from(ok.map(p => db(p.thd)));
    let lo = -100; for (const v of y) lo = Math.min(lo, Math.floor(v / 20) * 20);
    const series = [{ name: tname, unit: 'dB', values: y }, ...(lim !== undefined ? [{ name: 'Limit', unit: 'dB', values: Float64Array.from(ok, () => lim) }] : [])];
    return <div class="tol-card t120c"><Head title={title} legend={lim !== undefined ? `${tname}  ·  Limit` : tname} />
      {ok.length > 1 ? <div class="fft-plot"><WaveView x={Float64Array.from(ok.map(p => p.x))} xUnit={xu} xLog panes={[{ series, yRange: [lo, 0] }]} readout={false} /></div> : <p class="dim">No THD from these runs.</p>}</div>;
  };
  const failed = (p: ThdSweepPoint) => lim !== undefined && Number.isFinite(p.thd) && db(p.thd) > lim;
  return (
    <>
      <div class="t120g two">
        {chart(w.amp, 'V', `THD against amplitude of ${w.source}`)}
        {chart(w.freq, 'Hz', `THD against frequency of ${w.source}`)}
      </div>
      <div class="tol-card"><h3>Frequency runs</h3><table class="tol-tab"><thead><tr><th>{w.source} frequency</th>{w.freq.map(p => <th key={p.x}>{eng(p.x, 'Hz', 3)}</th>)}</tr></thead>
        <tbody>
          <tr><td>Stop time (auto)</td>{w.freq.map(p => <td key={p.x}>{eng(p.stop, 's', 3)}</td>)}</tr>
          <tr><td>THD</td>{w.freq.map(p => <td key={p.x} title={p.error}>{Number.isFinite(p.thd) ? `${fdb(db(p.thd))} dB` : '–'}</td>)}</tr>
          {lim !== undefined && <tr><td>Limit</td>{w.freq.map(p => <td key={p.x} class={failed(p) ? 'vf' : 'vp'}>{Number.isFinite(p.thd) ? (failed(p) ? 'Fail' : 'Pass') : '–'}</td>)}</tr>}
        </tbody></table></div>
    </>
  );
}
