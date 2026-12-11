// Result of a DC sensitivity (.sens) analysis, as on the approved screen: what was measured and the parts ranked by how
// much 1 % of their value moves the output. The numbers come from sensResult.ts.
import { sensRows, unitSym, type SensJson } from './sensResult';
import { siParts } from './tfResult';
import './tolerance.css';
import './tf.css';

export function SensView({ r, circuit }: { r: SensJson; circuit?: string }) {
  const rows = sensRows(r), [n, p] = siParts(r.output_value);
  return (
    <div class="tfv">
      <div class="tol-sum"><span><b>Sensitivity</b> of {r.output}{circuit ? <>, {circuit}</> : null}</span>
        <span>{r.output} is <b>{n} {p}{unitSym(r.output_unit || 'V')}</b></span><span><b>{rows.length}</b> parameters</span></div>
      <div class="tol-card">
        <table class="tol-tab"><thead><tr><th class="l">#</th><th class="l">Part</th><th>Value</th><th>{r.output} changes by</th><th>1 % of the value moves it</th><th>% per %</th><th class="bar">Size</th></tr></thead>
          <tbody>{rows.map(x => <tr key={x.part + '.' + x.param}><td class="l">{x.rank}</td><td class="l">{x.part}{x.param && x.param !== 'r' && x.param !== 'c' && x.param !== 'l' && x.param !== 'v' ? <> · {x.param}</> : null}</td>
            <td>{x.value}</td><td>{x.perUnit}</td><td>{x.perPct}</td><td>{x.pctPerPct}</td>
            <td class="bar"><span><i style={{ width: `${(x.size * 100).toFixed(1)}%` }} /></span></td></tr>)}</tbody></table></div>
    </div>
  );
}
