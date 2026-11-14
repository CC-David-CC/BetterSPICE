// The circuit card of a calculator: a ladder of series and shunt parts drawn as an SVG in the BetterSPICE colours
// (tokens, so the light theme follows), the way the mockup draws it: IN on the left, OUT on the right, ground below.
import { eng } from '../../shell/format';
import { unitOf, type El } from './num';

const BODY = 'var(--sch-body)', MUTED = 'var(--muted)', TEXT = 'var(--text)';
const st = `stroke="${BODY}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
/** a part symbol centred at x, y: horizontal (h) or vertical, 36 px long */
export function partSym(t: 'R' | 'L' | 'C', x: number, y: number, h: boolean): string {
  if (t === 'R') return h ? `<path ${st} d="M${x - 18} ${y}h4l3-6 6 12 6-12 6 12 6-12 3 6h4"/>` : `<path ${st} d="M${x} ${y - 18}v4l-6 3 12 6-12 6 12 6-12 6 6 3v4"/>`;
  if (t === 'L') return h ? `<path ${st} d="M${x - 18} ${y}h3a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0h3"/>` : `<path ${st} d="M${x} ${y - 18}v3a5 5 0 0 1 0 10a5 5 0 0 1 0 10a5 5 0 0 1 0 10v3"/>`;
  return h ? `<path ${st} d="M${x - 18} ${y}h15M${x - 3} ${y - 10}v20M${x + 3} ${y - 10}v20M${x + 3} ${y}h15"/>` : `<path ${st} d="M${x} ${y - 18}v15M${x - 11} ${y - 3}h22M${x - 11} ${y + 3}h22M${x} ${y + 3}v15"/>`;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export interface SketchOpts {
  /** labels of the two ends */
  inName?: string; outName?: string;
  /** draw a source on the left (sine, dc or step) instead of an IN terminal */
  source?: { kind: 'sine' | 'dc' | 'step'; label: string; value: string };
  /** source resistance and load drawn as RS and RL */
  rs?: number; rl?: number;
}

/** The ladder as an SVG: { svg, w, h } for a 'schematic' visual. */
export function ladderSketch(els: El[], o: SketchOpts = {}): { svg: string; w: number; h: number } {
  const all: (El & { lab: string })[] = [];
  if (o.rs) all.push({ at: 'series', t: 'R', v: o.rs, id: 'RS', lab: 'RS' });
  for (const e of els) all.push({ ...e, lab: e.id ?? e.t });
  if (o.rl) all.push({ at: 'shunt', t: 'R', v: o.rl, id: 'RL', lab: 'RL' });
  const n = all.length, step = n > 6 ? 62 : 76, x0 = o.source ? 70 : 34, x1 = x0 + step * (n + 0.6), yT = 56, yB = 166, yM = (yT + yB) / 2;
  const w = x1 + 30, h = 200;
  const xs = all.map((_, i) => x0 + step * (i + 0.8));
  let s = '';
  // top rail around the series parts, then the shunt legs
  let last = x0;
  all.forEach((e, i) => { if (e.at === 'series') { s += `<path ${st} d="M${last} ${yT}H${xs[i] - 18}"/>` + partSym(e.t, xs[i], yT, true); last = xs[i] + 18; } });
  s += `<path ${st} d="M${last} ${yT}H${x1}"/>`;
  all.forEach((e, i) => { if (e.at === 'shunt') s += `<path ${st} d="M${xs[i]} ${yT}V${yM - 18}"/>` + partSym(e.t, xs[i], yM, false) + `<path ${st} d="M${xs[i]} ${yM + 18}V${yB}"/><circle cx="${xs[i]}" cy="${yT}" r="3.5" fill="${BODY}"/>`; });
  s += `<path ${st} d="M${x0} ${yB}H${x1}"/>`;
  const gx = (x0 + x1) / 2;
  s += `<path ${st} d="M${gx} ${yB}v10M${gx - 10} ${yB + 10}h20M${gx - 6} ${yB + 15}h12M${gx - 2} ${yB + 20}h4"/>`;
  if (o.source) {
    const sx = x0 - 36;
    s += `<path ${st} d="M${sx} ${yT}H${x0}M${sx} ${yT}V${yM - 20}M${sx} ${yM + 20}V${yB}H${x0}"/><circle cx="${sx}" cy="${yM}" r="20" ${st}/>`;
    if (o.source.kind === 'sine') s += `<path ${st} d="M${sx - 11} ${yM}c4-10 7-10 11 0s7 10 11 0"/>`;
    else if (o.source.kind === 'step') s += `<path ${st} d="M${sx - 11} ${yM + 7}h7v-14h15"/>`;
    else s += `<path ${st} d="M${sx - 6} ${yM - 8}h12M${sx} ${yM - 14}v12M${sx - 6} ${yM + 9}h12"/>`;
    s += `<text x="${sx}" y="${yT - 30}" fill="${MUTED}" font-size="11" text-anchor="middle">${esc(o.source.label)}</text><text x="${sx}" y="${yT - 16}" fill="${TEXT}" font-size="12" font-weight="600" text-anchor="middle">${esc(o.source.value)}</text>`;
  } else s += `<circle cx="${x0}" cy="${yT}" r="5" fill="var(--surface)" stroke="${BODY}" stroke-width="2"/><text x="${x0}" y="${yT - 14}" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(o.inName ?? 'IN')}</text>`;
  s += `<circle cx="${x1}" cy="${yT}" r="5" fill="var(--surface)" stroke="${BODY}" stroke-width="2"/><text x="${x1}" y="${yT - 14}" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(o.outName ?? 'OUT')}</text>`;
  all.forEach((e, i) => {
    const val = eng(e.v, unitOf(e.t));
    if (e.at === 'series') s += `<text x="${xs[i]}" y="${yT - 26}" fill="${MUTED}" font-size="11" text-anchor="middle">${esc(e.lab)}</text><text x="${xs[i]}" y="${yT - 13}" fill="${TEXT}" font-size="12" font-weight="600" text-anchor="middle">${esc(val)}</text>`;
    else s += `<text x="${xs[i] + 15}" y="${yM - 3}" fill="${MUTED}" font-size="11">${esc(e.lab)}</text><text x="${xs[i] + 15}" y="${yM + 11}" fill="${TEXT}" font-size="12" font-weight="600">${esc(val)}</text>`;
  });
  return { svg: s, w, h };
}
