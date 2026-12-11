// The Derating tab's result: every rated stress the heaviest first with a bar against the rating (the line at the limit),
// the count, the parts likely to smoke first, then the parts with no rating. Reads the backend's rows (derate.ts).
import { ratedRows, unratedRows, counts, fig, pct, barWidth, smokeList, TRACK, type DerateResult, type DerateRow } from './derate';
import '../analysis/tolerance.css';
import './derate.css';

const STATE_TEXT: Record<string, string> = { PASS: 'Within', DERATE: 'Above limit', SMOKE: 'Beyond rating', NO_RATING: 'No rating', NOT_CHECKED: 'Not checked' };
const cls = (r: DerateRow) => (r.state === 'SMOKE' ? 'der-smoke' : r.state === 'DERATE' ? 'der-near' : 'der-ok');

export function DerateResultView({ result, title, onExportCsv }: { result: DerateResult; title: string; onExportCsv?: () => void }) {
  const rows = ratedRows(result);
  const none = unratedRows(result);
  const c = counts(result);
  const first = smokeList(result);
  const tr = result.analysis.tran;
  const line = (result.limit / TRACK) * 100;
  return (
    <div class="tol der">
      <div class="tol-sum">
        <span><b>Derating</b> of {title}</span>
        <span>Limit <b>{result.limit} %</b> of each rating</span>
        <span>{tr ? <>Transient <b>{fig(tr.stop, 's')}</b>, step <b>{fig(tr.maxStep, 's')}</b></> : <b>Operating point only</b>}</span>
        <span><b>{result.summary.rated}</b> rated stresses on <b>{result.summary.parts}</b> parts</span>
        <span style="flex:1" />
        {onExportCsv && <button class="btn2 sm" onClick={onExportCsv}>Export CSV</button>}
      </div>
      {result.note && <p class="tol-note">{result.note}</p>}
      <div class="grid2 der-grid">
        <div class="tol-card">
          <h3>Every rated stress, the heaviest first</h3>
          <table class="tol-tab der-tab">
            <thead><tr><th class="l">Part</th><th class="l">Rating</th><th>Worst</th><th>Rated</th><th>Of rating</th><th class="bar">Against the rating</th><th class="l">State</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.part + r.key} class={cls(r)}>
                  <td class="l"><b>{r.part}</b></td>
                  <td class="l">{r.what}</td>
                  <td>{fig(r.value, r.unit)}</td>
                  <td>{fig(r.rating, r.unit)}</td>
                  <td>{pct(r.percent)}</td>
                  <td class="bar"><span><i style={{ width: barWidth(r.percent) + '%' }} /><em style={{ left: line + '%' }} /></span></td>
                  <td class="l">{STATE_TEXT[r.state]}</td>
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
              <ul class="list">{first.map(f => <li key={f.part}><b>{f.part}</b> {f.text}</li>)}</ul>
            </div>
          )}
          {none.length > 0 && (
            <div class="tol-card">
              <h3>No rating to check</h3>
              <ul class="list">{none.map(r => <li key={r.part}><b>{r.part}</b> {r.kind}{r.note ? ` · ${r.note}` : ''}</li>)}</ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
