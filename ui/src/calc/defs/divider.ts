// Voltage divider: the best pairs of standard resistors (E12, E24, E96) for an output from an input, with a load if one
// hangs on the output, ranked by the error of the output they really give. Vout = Vin R2' / (R1 + R2'), R2' = R2 || RL.
// Every R2 of the series in the chosen total resistance range is tried with the two standard R1 next to the exact one.
import { register, type CalcDef, type CalcState, type Solved, type Visual, type CalcContext, type CalcAction, type CalcSuggestion } from '../types';
import type { Op } from '../../editor/docops';
import { eng } from '../../shell/format';
import { seriesValues, around, type El } from '../lib/num';
import { ladderOps } from '../lib/ladder';
import { ladderSketch } from '../lib/sketch';

export interface Pair { r1: number; r2: number; vout: number; err: number; i: number; p: number }
const par = (a: number, b: number) => (isFinite(b) ? a * b / (a + b) : a);
export function vout(vin: number, r1: number, r2: number, rl = Infinity) { const q = par(r2, rl); return vin * q / (r1 + q); }

/** Pairs ranked best first: |error|, then how close R1 + R2 is to the total asked for. */
export function bestPairs(vin: number, vo: number, rtot: number, series: string, rl = Infinity, n = 10): Pair[] {
  if (!(vin > 0) || !(vo > 0) || vo >= vin || !(rtot > 0)) return [];
  const out: Pair[] = [], seen = new Set<string>();
  // the half decade either side of the total holds the useful pairs
  for (const r2 of seriesValues(series, rtot / 100, rtot * 3.2)) {
    const q = par(r2, rl), r1x = q * (vin / vo - 1);
    if (!(r1x > 0)) continue;
    for (const r1 of new Set(around(r1x, series))) {
      if (r1 + r2 < rtot / 3.17 || r1 + r2 > rtot * 3.17) continue;
      const k = `${r1}/${r2}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const v = vout(vin, r1, r2, rl), i = vin / (r1 + q);
      out.push({ r1, r2, vout: v, err: v / vo - 1, i, p: vin * i });
    }
  }
  const dist = (p: Pair) => Math.abs(Math.log((p.r1 + p.r2) / rtot));
  out.sort((a, b) => Math.abs(a.err) - Math.abs(b.err) || dist(a) - dist(b));
  return out.slice(0, n);
}

const hasLoad = (s: CalcState) => s.c.load === 'yes';
function solve(s: CalcState): Solved {
  const rl = hasLoad(s) ? s.v.rl : Infinity;
  const pairs = bestPairs(s.v.vin, s.v.vout, s.v.rtot, s.c.e ?? 'E24', rl);
  const best = pairs[0];
  const warnings: string[] = [];
  if (!(s.v.vout < s.v.vin)) warnings.push('A divider only gives an output below its input.');
  if (best && hasLoad(s) && rl < 10 * (best.r1 + best.r2)) warnings.push(`The load of ${eng(rl, 'Ω')} is not much larger than the divider: the output moves with it. A lower total resistance or a buffer keeps it steady.`);
  const ratio = s.v.vout / s.v.vin;
  return {
    v: s.v,
    outputs: best ? [
      { label: 'R1 (top)', value: best.r1, unit: 'Ω', accent: true },
      { label: 'R2 (bottom)', value: best.r2, unit: 'Ω', accent: true },
      { label: 'Output', value: best.vout, unit: 'V', digits: 5 },
      { label: 'Error', value: best.err * 100, unit: '%', text: `${best.err >= 0 ? '+' : ''}${(best.err * 100).toFixed(3)} %` },
      { label: 'Divider current', value: best.i, unit: 'A' },
      { label: 'Divider power', value: best.p, unit: 'W' },
    ] : [{ label: 'Ratio', value: ratio, unit: '', digits: 4 }],
    warnings,
    notes: [`Ratio Vout / Vin = ${ratio.toFixed(4)}.${hasLoad(s) ? ' The load is in parallel with R2.' : ''}`],
    extra: { pairs, best, rl },
  };
}

function els(best: Pair, rl: number): El[] {
  const e: El[] = [{ at: 'series', t: 'R', v: best.r1, id: 'R1' }, { at: 'shunt', t: 'R', v: best.r2, id: 'R2' }];
  return e.concat(isFinite(rl) ? [{ at: 'shunt', t: 'R', v: rl, id: 'RLOAD' }] : []);
}
function visuals(s: CalcState, r: Solved): Visual[] {
  const { pairs, best, rl } = r.extra as { pairs: Pair[]; best?: Pair; rl: number };
  if (!best) return [];
  return [
    { kind: 'schematic', title: 'Circuit', ...ladderSketch(els(best, rl), { source: { kind: 'dc', label: 'V1', value: eng(s.v.vin, 'V') } }) },
    { kind: 'table', title: `Best ${s.c.e ?? 'E24'} pairs`, head: ['R1', 'R2', 'Output', 'Error', 'Current', 'Power'], rows: pairs.map(p => [eng(p.r1, 'Ω'), eng(p.r2, 'Ω'), eng(p.vout, 'V', 5), `${p.err >= 0 ? '+' : ''}${(p.err * 100).toFixed(3)} %`, eng(p.i, 'A'), eng(p.p, 'W')]), highlight: 0 },
  ];
}

function placeOps(s: CalcState, r: Solved, ctx: CalcContext): Op[] {
  const { best, rl } = r.extra as { best?: Pair; rl: number };
  if (!best) return [];
  return ladderOps({ source: { id: 'V1', type: 'vdc', p: { v: s.v.vin } }, els: els(best, rl), noIn: true }, ctx.placeAt);
}
const actions: CalcAction[] = [
  {
    id: 'live', label: 'Place and run live', primary: true, ops: placeOps, when: s => s.v.vout < s.v.vin,
    open: (_s, r) => ({ view: 'schematic', live: true, note: `Placed the divider (${eng(r.extra.best.r1, 'Ω')} over ${eng(r.extra.best.r2, 'Ω')}) with OUT probed. The live view shows ${eng(r.extra.best.vout, 'V', 4)} on OUT.` }),
  },
  {
    id: 'op', label: 'Place and check the operating point', ops: placeOps, when: s => s.v.vout < s.v.vin,
    open: (_s, r) => {
      const v = r.extra.best.vout as number;
      return { view: 'split', analysis: { kind: 'op', args: {} }, measurements: [{ name: 'Divider output', kind: 'value', signal: 'V(OUT)', min: +(v * 0.999).toPrecision(6), max: +(v * 1.001).toPrecision(6) }], note: `Placed the divider and ran the operating point. OUT must read ${eng(v, 'V', 5)}.` };
    },
  },
  {
    id: 'apply', label: (_s, ctx) => { const rs = ctx.selection.filter(p => p.type === 'res'); return `Apply to selected resistors${rs.length >= 2 ? ` (${rs[0].id} top, ${rs[1].id} bottom)` : ''}`; },
    when: (_s, ctx) => ctx.selection.filter(p => p.type === 'res').length >= 2,
    ops: (_s, r, ctx) => { const rs = ctx.selection.filter(p => p.type === 'res'), b = r.extra.best as Pair | undefined; return b ? [{ op: 'set', id: rs[0].id, key: 'r', value: b.r1 }, { op: 'set', id: rs[1].id, key: 'r', value: b.r2 }] : []; },
  },
];

const def: CalcDef = {
  id: 'divider', title: 'Voltage divider', group: 'Circuit',
  icon: '<path d="M15 2v6M15 22v6"/><rect x="12" y="8" width="6" height="5"/><rect x="12" y="17" width="6" height="5"/><path d="M18 15h9"/>',
  blurb: 'The best standard resistor pairs for an output voltage, ranked by the error they really give, with a load on the output if there is one, and the current and power the divider takes.',
  keywords: ['divider', 'voltage divider', 'resistor divider', 'ratio', 'feedback', 'e12', 'e24', 'e96', 'potential divider', 'scaling'],
  choices: [
    { key: 'e', label: 'Series', value: 'E24', options: [{ value: 'E12', label: 'E12' }, { value: 'E24', label: 'E24' }, { value: 'E96', label: 'E96' }] },
    { key: 'load', label: 'Load on the output', value: 'no', options: [{ value: 'no', label: 'None' }, { value: 'yes', label: 'Resistor' }] },
  ],
  fields: [
    { key: 'vin', label: 'Input voltage', unit: 'V', value: 5, min: 0 },
    { key: 'vout', label: 'Output voltage', unit: 'V', value: 3.3, min: 0 },
    { key: 'rtot', label: 'Total resistance, about', unit: 'Ω', units: [['Ω', 1], ['kΩ', 1e3], ['MΩ', 1e6]], value: 10e3, min: 0, note: 'Sets the current: pairs within half a decade of it are listed.' },
    { key: 'rl', label: 'Load', unit: 'Ω', units: [['Ω', 1], ['kΩ', 1e3], ['MΩ', 1e6]], value: 100e3, min: 0, when: hasLoad },
  ],
  solve, visuals, actions,
  formulas: () => ({ title: 'Divider', items: [{ lhs: 'V<sub>out</sub>', num: 'V<sub>in</sub> R<sub>2</sub>′', den: 'R<sub>1</sub> + R<sub>2</sub>′' }, { lhs: 'R<sub>2</sub>′', num: 'R<sub>2</sub> R<sub>L</sub>', den: 'R<sub>2</sub> + R<sub>L</sub>' }, { lhs: 'I', num: 'V<sub>in</sub>', den: 'R<sub>1</sub> + R<sub>2</sub>′' }] }),
  related: ['atten', 'filter', 'tau'],
  source: 'Standard values from IEC 60063. Every pair is worked out again with the load, so the error is what the circuit gives.',
  suggest: (sel): CalcSuggestion | null => {
    const rs = sel.filter(p => p.type === 'res' && +p.p?.r > 0);
    if (rs.length < 2) return null;
    const [a, b] = rs, ratio = +b.p.r / (+a.p.r + +b.p.r);
    return { why: `${a.id} and ${b.id} selected: ratio ${ratio.toFixed(3)}, ${eng(5 * ratio, 'V', 4)} from 5 V`, v: { vin: 5, vout: 5 * ratio, rtot: +a.p.r + +b.p.r }, parts: [a.id, b.id] };
  },
};
register(def);
export default def;
