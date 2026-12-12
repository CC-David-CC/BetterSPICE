// Result of a transfer function (.tf) analysis, as on the approved screen: what was measured, three cards (gain, input
// and output resistance) and the table of every value. The numbers come from tfResult.ts.
import { tfFromJson, type TfJson } from './tfResult';
import type { TfWhy } from './roles';
import './tolerance.css';
import './tf.css';

export function TfView({ r, circuit, why, onExportCsv }: { r: TfJson; circuit?: string; /** what sets each figure (roles.ts) */ why?: TfWhy; onExportCsv?: () => void }) {
  const d = tfFromJson(r, why);
  return (
    <div class="tfv">
      <div class="sens-head"><div class="tol-sum"><span><b>Transfer function</b>{circuit ? <> of {circuit}</> : null}</span>
        <span>Output <b>{d.output}</b> from <b>{d.source}</b></span><span>At the operating point</span></div>
        {onExportCsv && <button class="btn2 sm" onClick={onExportCsv}>Export CSV</button>}</div>
      <div class="hb3">
        {d.cards.map(c => <div class="tol-card" key={c.title}><h3>{c.title}</h3><div class="bigv">{c.value}{c.unit && <small>{c.unit}</small>}</div><div class="dimn">{c.note}</div></div>)}
      </div>
      <div class="tol-card"><h3>All values</h3>
        <table class="tol-tab"><thead><tr><th>Quantity</th><th>Value</th><th class="l">Unit</th>{why && <th class="l">What sets it</th>}</tr></thead>
          <tbody>{d.rows.map(x => <tr key={x.what}><td>{x.what}</td><td>{x.value}</td><td class="l">{x.unit}</td>{why && <td class="l why">{x.why ?? '–'}</td>}</tr>)}</tbody></table></div>
      {d.hand && <div class="dimn tf-hand">{d.hand}</div>}
    </div>
  );
}
