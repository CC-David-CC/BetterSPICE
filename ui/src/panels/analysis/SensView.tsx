// Result of a DC sensitivity (.sens) analysis, as on the approved screen: what was measured, the parts ranked by how
// much 1 % of their value moves the output, and beside them the worst case and a short reading. Numbers: sensResult.ts.
import { sensRows, sensSay, unitSym, worstCase, type SensJson, type SensPart } from './sensResult';
import { siParts } from './tfResult';
import './tolerance.css';
import './tf.css';

const SOURCE = /^(vdc|vsin|vpulse|vpwl|vfunc|vsquare|idc|isin|ifunc|battery)$/;
const WHAT: Record<string, string> = { r: 'resistance', c: 'capacitance', l: 'inductance', v: 'voltage', i: 'current', vset: 'set voltage' };

export function SensView({ r, circuit, wtol = 'parts', parts = [], roles, onExportCsv }: { r: SensJson; circuit?: string; wtol?: string; parts?: SensPart[]; /** each part's role in the circuit (roles.ts) */ roles?: Map<string, string>; onExportCsv?: () => void }) {
  const rows = sensRows(r), [n, p] = siParts(r.output_value), ou = unitSym(r.output_unit || 'V');
  const kinds = new Map(r.rows.map(x => [x.part + '.' + x.param, x.kind]));
  const src = r.rows.find(x => SOURCE.test(x.kind));
  const w = worstCase(r, wtol, parts), say = sensSay(r);
  const nParts = new Set(r.rows.map(x => x.part)).size;
  return (
    <div class="tfv sensv">
      <div class="sens-head">
        <div class="tol-sum"><span><b>Sensitivity</b> of {r.output}{circuit ? <>, {circuit}</> : null}</span>
          <span>{r.output} is <b>{n} {p}{ou}</b>{src ? <> with {src.part} at {(([a, b]) => `${a} ${b}${unitSym(src.unit)}`)(siParts(src.value))}</> : null}</span>
          <span><b>{nParts}</b> parts</span><span>Step <b>0.02 %</b></span></div>
        {onExportCsv && <button class="btn2 sm" onClick={onExportCsv}>Export CSV</button>}
      </div>
      <div class="sens-grid">
        <div class="tol-card"><h3>Parts, the most important first</h3>
          <table class="tol-tab"><thead><tr><th class="l">#</th><th class="l">Part</th><th class="l">Where</th><th>Value</th><th>{r.output} changes by</th><th>1 % of the value moves it</th><th>% per %</th><th class="bar">Size</th></tr></thead>
            <tbody>{rows.map(x => { const k = kinds.get(x.part + '.' + x.param) ?? ''; return (
              <tr key={x.part + '.' + x.param}><td class="l">{x.rank}</td><td class="l">{x.part}</td>
                <td class="l">{roles?.get(x.part) ?? (SOURCE.test(k) ? 'source' : WHAT[x.param] ?? x.param)}</td>
                <td>{x.value}</td><td>{x.perUnit}</td><td>{x.perPct}</td><td>{x.pctPerPct}</td>
                <td class="bar"><span><i class={x.rises ? '' : 'falls'} style={{ width: `${(x.size * 100).toFixed(1)}%` }} /></span></td></tr>); })}</tbody></table>
          <div class="dimn">Orange: output rises with the value. Grey: it falls.</div></div>
        <div class="sens-side">
          <div class="tol-card"><h3>Worst case</h3>
            <div class="bigv">{(([a, b]) => <>±{a}<small>{b}{ou}</small></>)(siParts(w.value, 3))}</div>
            <div class="dimn">{w.pct !== null ? `±${w.pct.toFixed(1)} % of ${r.output} ` : ''}{wtol !== 'parts' ? `with every part off by ${wtol} %` : 'with each part at its tolerance'}</div></div>
          {say.length > 0 && <div class="tol-card"><h3>What it says</h3>{say.map(s => { const k = s.indexOf(' matter'); return <p class="sens-say" key={s}>{k > 0 ? <><b>{s.slice(0, k)}</b>{s.slice(k)}</> : s}</p>; })}</div>}
        </div>
      </div>
    </div>
  );
}
