// The Derating tab's result: every rated stress the heaviest first with a bar against the rating (the line at the limit),
// the count, the parts likely to smoke first, then the parts with no rating. Reads the backend's rows (derate.ts).
import { unratedRows, shownRows, partCounts, fig, pct, barWidth, smokeList, overBy, whenText, stressName, statusText, TRACK, type DerateResult, type DerateRow, type DerateShow } from './derate';
import { eng } from '../../engine/format';
import '../analysis/tolerance.css';
import './derate.css';

const cls = (r: DerateRow) => (r.state === 'SMOKE' ? 'der-smoke' : r.state === 'DERATE' ? 'der-near' : 'der-ok');

export function DerateResultView({ result, title, show, onExportCsv, onAddToReport }: { result: DerateResult; title: string; show?: DerateShow; onExportCsv?: () => void; onAddToReport?: () => void }) {
  const rows = shownRows(result, show);
  const none = unratedRows(result);
  const c = partCounts(rows);
  const first = smokeList({ ...result, rows });
  const tr = result.analysis.tran;
  const line = (result.limit / TRACK) * 100;
  return (
    <div class="tol der">
      <div class="tol-sum">
        <span><b>Derating</b> of {title}</span>
        <span>{tr ? <>Worst case of <b>{tr.start ? eng(tr.start, 's') : '0'} to {eng(tr.stop, 's')}</b></> : <b>Operating point only</b>}</span>
        {result.temp != null && <span><b>{result.temp} °C</b> around the parts</span>}
        <span>Allowed up to <b>{result.limit} %</b> of rating</span>
        <span style="flex:1" />
        {c.beyond > 0 && <span class="der-chip">{c.beyond} beyond rating</span>}
        {onAddToReport && <button class="btn2 sm" onClick={onAddToReport}>Add to report</button>}
        {onExportCsv && <button class="btn2 sm" onClick={onExportCsv}>Export CSV</button>}
      </div>
      {result.note && <p class="tol-note">{result.note}</p>}
      <div class="grid2 der-grid">
        <div class="tol-card">
          <h3>Every rated stress, the heaviest first</h3>
          <table class="tol-tab der-tab">
            <thead><tr><th class="l">#</th><th class="l">Part</th><th class="l">Stress</th><th>Rating</th><th>Worst in the run</th><th>Over by</th><th class="l">When</th><th>Of rating</th><th class="bar">0 to {TRACK} %</th><th class="l">Status</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.part + r.key} class={cls(r)}>
                  <td class="l dim">{i + 1}</td>
                  <td class="l"><b>{r.part}</b></td>
                  <td class="l">{stressName(r)}</td>
                  <td>{fig(r.rating, r.unit)}</td>
                  <td>{fig(r.value, r.unit)}</td>
                  <td>{overBy(r)}</td>
                  <td class="l">{whenText(result, r)}</td>
                  <td>{pct(r.percent)}</td>
                  <td class="bar"><span><i style={{ width: barWidth(r.percent) + '%' }} /><em style={{ left: line + '%' }} /></span></td>
                  <td class="l der-st">{statusText(r, result.limit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="tol-note">The line on each bar is {result.limit} % of the rating.</p>
        </div>
        <div class="der-side">
          <div class="tol-card cnt">
            <h3>Count</h3>
            <div class="tol-stats der-cnt">
              <div><span>Beyond rating</span><b class="der-smoke">{c.beyond}</b></div>
              <div><span>Above {result.limit} %</span><b class="der-near">{c.near}</b></div>
              <div><span>Within</span><b>{c.ok}</b></div>
            </div>
          </div>
          {first.length > 0 && (
            <div class="tol-card">
              <h3>Likely to smoke first</h3>
              <ul class="der-list">{first.map(f => <li key={f.part}><b>{f.part}</b> {f.text}</li>)}</ul>
            </div>
          )}
          {none.length > 0 && (
            <div class="tol-card">
              <h3>No rating to check</h3>
              <ul class="der-list">{none.map(r => <li key={r.part + r.key}><b>{r.part}</b> {r.kind}{r.note ? ` · ${r.note}` : ''}</li>)}</ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
