// Result of a failure estimate (FMEA): the chance per measurement over the mission with what drives it, the FMEA
// table (one row per part and mode, with the faulted measurements and severity), and the cascade chain of a row.
// The data is the engine's report JSON (failure.ts); this view only reads it.
import { useMemo, useState } from 'preact/hooks';
import { eng } from '@/shell/format';
import { saveCsv } from './AnalysisView';
import {
  chainOf, countLine, fmeaCsv, estimate, estimatesByMeasure, filterRows, measureCell, modeText, NO_FILTER, oneIn, partsOf, pctText, sevName, tableFit, wholeText,
  type FailFilter, type FmeaReportJson, type FmeaRowJson,
} from './failure';
import './tolerance.css';
import './failure.css';

export type FailPage = 'result' | 'fmea' | 'cascade';
const PAGES: [FailPage, string][] = [['result', 'Result'], ['fmea', 'FMEA table'], ['cascade', 'Cascades']];
const e3 = (v: number, u: string) => eng(v, u, 3);
const fitText = (v: number | null) => (v == null ? '–' : v.toFixed(2));
/** A measurement's signal as the plot names it: a net is V(net). */
export const signalText = (s: string) => (/^[VI]\(/i.test(s) ? s : `V(${s})`);
/** "4.75 to 5.25 V", "10 to 20 mA": the unit once when both ends share it. */
export function limText(min: number, max: number, unit: string): string {
  const a = e3(min, unit), b = e3(max, unit), ua = a.replace(/^[-−\d.,\s]+/, ''), ub = b.replace(/^[-−\d.,\s]+/, '');
  return ua === ub && ua ? `${a.slice(0, a.length - ua.length).trim()} to ${b}` : `${a} to ${b}`;
}

export function FailView({ rep, circuit, page: page0 = 'result', pick: pick0, signals = {}, editRates, first }: { rep: FmeaReportJson; circuit: string; page?: FailPage; pick?: number; signals?: Record<string, string>; editRates?: () => void; /** the setup's Property: its card comes first */ first?: string }) {
  const [page, setPage] = useState<FailPage>(page0);
  const [f, setF] = useState<FailFilter>(NO_FILTER);
  const firstCascade = rep.rows.findIndex(r => r.cascade.length);
  const [sel, setSel] = useState<number>(pick0 ?? (firstCascade >= 0 ? firstCascade : 0));
  const est = useMemo(() => estimate(rep), [rep]);
  const byM = useMemo(() => { const l = estimatesByMeasure(rep); const i = l.findIndex(m => m.name === first); return i > 0 ? [l[i], ...l.slice(0, i), ...l.slice(i + 1)] : l; }, [rep, first]);
  const rows = useMemo(() => filterRows(rep.rows, f), [rep, f]);
  const names = rep.nominal.map(m => m.name);
  const selRow: FmeaRowJson | undefined = rep.rows[sel];
  return (
    <div class="tol fail" data-testid="fail-view">
      <div class="tol-sum">
        <span><b>{page === 'fmea' ? 'FMEA table' : page === 'cascade' ? 'Cascades' : 'Failure estimate'}</b> of {circuit}</span>
        {est && <span><b>{+est.years.toFixed(1)} years</b>{est.temperature != null ? <> at <b>{est.temperature} °C</b></> : null}</span>}
        {est?.spread && <span>Rates ±<b>×{est.spread}</b></span>}
        <span class="fail-tabs" role="tablist">{PAGES.map(([k, t]) => <button key={k} role="tab" aria-selected={page === k} class={'btn2 sm' + (page === k ? ' on' : '')} onClick={() => setPage(k)}>{t}</button>)}</span>
        <button class="btn2 sm" onClick={() => saveCsv('failure-estimate.csv', fmeaCsv(rep))}>Export CSV</button>
      </div>

      {page === 'result' && <>
        {est ? <div class="tol-grid" style={{ gridTemplateColumns: `repeat(${Math.min(2, byM.length) || 1},minmax(0,1fr))` }}>{byM.map(m => <div class="tol-card" key={m.name}>
          <h3>{m.name} <span class="dim">{signals[m.name] ? signalText(signals[m.name]) + ' ' : ''}{m.min != null && m.max != null ? limText(m.min, m.max, m.unit) : 'no limits'}</span></h3>
          <div class="fail-big"><span class="big">{pctText(m.p)} %</span><span class="estchip" tabIndex={0}>Estimate<span class="star">*</span><span class="fail-tip" role="tooltip">Estimate from generic rates and modes. Edit the rates to match your parts. Not a safety rating.</span></span></div>
          <div class="dim nums fail-sub">{m.lo != null && m.hi != null ? `95 % interval ${pctText(m.lo)} % to ${pctText(m.hi)} % · ` : ''}about 1 in {oneIn(m.p)} over {+est.years.toFixed(1)} years</div>
          <h3 style={{ marginTop: '12px' }}>What drives it</h3>
          {m.top.slice(0, 4).map(t => <div class="hbar fail-bar" key={t.row.part + t.row.mode}>
            <span>{t.row.part} {modeText(t.row)}</span><span class="track"><i style={{ width: `${(t.share * 100).toFixed(0)}%` }} /></span>
            <span class="nums">{(t.share * 100).toFixed(0)} % · {t.fit.toFixed(2)} FIT</span></div>)}
          <div class="tol-leg"><span>{m.top.length} modes fail this property · {m.lambda.toFixed(1)} FIT in all</span></div>
        </div>)}</div> : <p class="tol-note">Set a mission time in the setup to get the chance of failure.</p>}
        <div class="tol-card"><h3>What it rests on</h3>
          <div class="tol-stats" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
            <div><span>Failure data</span><b>{rep.partsWithData} of {rep.partsTotal} parts</b></div>
            <div><span>Faults run</span><b>{rep.faultsRun} of {rep.faultsPlanned}, one part at a time</b></div>
            <div><span>Whole circuit</span><b>{wholeText(est)}</b></div>
            <div><span>Cascades</span><b>{rep.maxDepth ? `On${rep.noRating.length ? ` · ${rep.noRating.length} ${rep.noRating.length === 1 ? 'part has' : 'parts have'} no rating, so it is a lower bound` : ''}` : 'Off'}</b></div>
          </div>
          <p class="tol-note" style={{ marginTop: '8px' }}>{editRates && <><button class="linkbtn" onClick={editRates}>Edit rates</button> · </>}<button class="linkbtn" onClick={() => setPage('fmea')}>FMEA table</button></p>
        </div>
      </>}

      {page === 'fmea' && <>
        <div class="tol-lim" style={{ marginTop: 0 }}>
          <label>Part<select class="input" value={f.part} onChange={e => setF({ ...f, part: (e.target as HTMLSelectElement).value })}><option value="">All parts</option>{partsOf(rep.rows).map(p => <option key={p} value={p}>{p}</option>)}</select></label>
          <label>Severity<select class="input" value={f.severity} onChange={e => setF({ ...f, severity: (e.target as HTMLSelectElement).value })}><option value="">All</option>{[0, 1, 2, 3, 4].map(s => <option key={s} value={String(s)}>{sevName(s)}</option>)}</select></label>
          <label>Sort<select class="input" style={{ width: '150px' }} value={f.sort} onChange={e => setF({ ...f, sort: (e.target as HTMLSelectElement).value as FailFilter['sort'] })}><option value="part">Part order</option><option value="rate">Rate</option><option value="severity">Severity</option></select></label>
          <span class="res" style={{ marginLeft: 'auto' }}>{countLine(rows)}</span>
        </div>
        <div class="tol-grid" style={{ gridTemplateColumns: 'minmax(0,2.2fr) minmax(0,1fr)' }}>
          <div class="tol-card"><table class="tol-tab fail-tab"><thead><tr><th class="l">Part</th><th class="l">Mode</th><th>Share</th><th>FIT</th>{names.map(n => <th key={n}>{n}</th>)}<th class="l">Severity</th><th class="l">Cascade</th></tr></thead>
            <tbody>{rows.map(r => { const k = rep.rows.indexOf(r); return <tr key={k} class={k === sel ? 'on' : ''} onClick={() => setSel(k)}>
              <td class="l">{r.part}</td><td class="l">{modeText(r)}</td><td>{r.share.toFixed(2)}</td><td>{fitText(tableFit(rep, r))}</td>
              {names.map(n => { const c = measureCell(r.measurements.find(m => m.name === n), e3); return <td key={n}><span class={c.pass === false ? 'vf' : c.pass ? 'vp' : ''}>{c.text}</span> {c.pass != null && <span class="dim">{c.pass ? 'pass' : 'fail'}</span>}</td>; })}
              <td class="l"><span class={`sevchip sev${r.severity ?? 'n'}`}>{sevName(r.severity)}</span></td>
              <td class="l">{r.cascade.length ? r.cascade.map(s => `${s.part} ${s.mode === 'open' ? 'opens' : 'shorts'}`).join(', ') : '–'}</td></tr>; })}</tbody></table></div>
          {selRow && <div class="tol-card"><h3>Selected: {selRow.part} {modeText(selRow)} <span class="dim">{fitText(tableFit(rep, selRow))} FIT</span></h3>
            <p class="tol-note" style={{ color: 'var(--text)' }}>{sevName(selRow.severity)}.{selRow.cascade.length ? ` ${selRow.part} ${modeText(selRow)}, then ${selRow.cascade.map(s => `${s.part} ${s.mode === 'open' ? 'opens' : 'shorts'}`).join(', then ')}.` : ''}{selRow.diagnostic ? ` ${selRow.diagnostic}` : ''}</p>
            <p class="tol-note">Nominal: {rep.nominal.map(m => `${m.name} ${m.value != null ? e3(m.value, m.unit) : '–'}`).join(', ')}.</p>
            {selRow.cascade.length > 0 && <button class="linkbtn" onClick={() => setPage('cascade')}>Show the cascade</button>}</div>}
        </div>
      </>}

      {page === 'cascade' && (() => {
        const withCas = rep.rows.map((r, k) => [r, k] as const).filter(([r]) => r.cascade.length);
        if (!withCas.length) return <p class="tol-note">No fault pushed another part past its rating.{rep.maxDepth ? '' : ' Cascades are off.'}</p>;
        const [r] = withCas.find(([, k]) => k === sel) ?? withCas[0];
        const chain = chainOf(r, e3);
        const last = r.measurements.map(m => `${m.name} = ${m.value != null ? e3(m.value, m.unit) : '–'}`).join(', ');
        return <>
          <div class="tol-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div class="tol-card"><h3>{r.part} {modeText(r)} <span class="dim">{fitText(tableFit(rep, r))} FIT</span></h3>
              <div class="cas"><div class="cas-s cas-h"><span /><span>Part</span><span>What happens</span><span>Stress against rating</span></div>
                {chain.map((s, k) => <div class="cas-s" key={k}><span class={'cas-n' + (s.failed ? ' f' : '')}>{k + 1}</span><b>{s.part}</b><span>{s.what}</span><span class="dim nums">{s.stress}</span></div>)}
                <div class="cas-s cas-end"><span /><span><b>Stops at {chain[chain.length - 1].part}. {last}. {sevName(r.severity)}.</b></span></div></div></div>
            <div class="tol-card"><h3>Other cascades</h3>{withCas.map(([q, k]) => <div key={k}><button class="linkbtn" onClick={() => setSel(k)}>{q.part} {modeText(q)}</button> <span class="dim">{q.cascade.length} {q.cascade.length === 1 ? 'part' : 'parts'}</span></div>)}</div>
          </div>
          <p class="tol-note">Each step shows its stress.{rep.noRating.length ? ` Parts with no rating never fail this way: ${rep.noRating.join(', ')} here.` : ''}</p>
        </>;
      })()}
    </div>
  );
}
