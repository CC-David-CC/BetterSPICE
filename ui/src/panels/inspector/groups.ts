// Small headings over the Inspector's parameter fields (Levels, Timing, Edges for sources; sensible groups for other
// parts), and the default a changed value goes back to. Pure data and functions (unit tests: inspector-groups).
import { parseEng } from '@/shell/format';

/** Heading of a field by key, for every type (a type's own entry below wins). */
const BY_KEY: Record<string, string> = {
  v1: 'Levels', v2: 'Levels', vlo: 'Levels', vhi: 'Levels', amp: 'Levels', vpp: 'Levels', ipp: 'Levels', offset: 'Levels', levels: 'Levels',
  vramp_lo: 'Levels', vramp_hi: 'Levels',
  freq: 'Timing', period: 'Timing', width: 'Timing', duty: 'Timing', phase: 'Timing', delay: 'Timing', td: 'Timing', fs: 'Timing',
  rise: 'Edges', fall: 'Edges', tr: 'Edges', tf: 'Edges',
  tol: 'Tolerance', tolDist: 'Tolerance',
  theta: 'Timing', rs: 'Output', rp: 'Output', ac_mag: 'Small signal', ac_phase: 'Small signal',
};

/** Per type (and "type:variant"): key -> heading. A key mapped to '' has no heading of its own (it joins the one above). */
const BY_TYPE: Record<string, Record<string, string>> = {
  opamp: { gbw: 'Speed', slew: 'Speed', rail: 'DC', vos: 'DC', ib: 'DC', aol: 'DC' },
  reg: { kind: '', vset: 'Output', vdo: 'Output', eff: 'Output', mult: 'Output', rout: 'Output', ilim: 'Limits' },
  pwmgen: { freq: 'Timing', vramp_lo: 'Ramp', vramp_hi: 'Ramp', vhi: 'Output', rout: 'Output', tr: 'Output' },
  ctrl: { fs: 'Timing', bits: 'Converter', vref: 'Converter', inputs: 'Pins', outputs: 'Pins', vhi: 'Outputs', rout: 'Outputs', tr: 'Outputs' },
  xfmr_wdg: {
    lp: 'Core', al: 'Core', le: 'Core', mur: 'Core', lg: 'Core', fringe: 'Core', ae: 'Core', k: 'Core',
    sat: 'Saturation', bsat: 'Saturation', lsat: 'Saturation', knee: 'Saturation',
    rc: 'Core loss', pv: 'Core loss', pv_f: 'Core loss', pv_b: 'Core loss', temp: 'Copper',
    calc_mode: 'Readouts only', calc_v: 'Readouts only', calc_f: 'Readouts only', calc_d: 'Readouts only', calc_i: 'Readouts only',
  },
};

/** The heading a field goes under, or '' (none of its own). `own`: the def's own group (params.ts), which wins. */
export function groupOfKey(type: string, variant: string | undefined, key: string, own?: string): string {
  if (own) return own;
  const t = BY_TYPE[`${type}:${variant}`] ?? BY_TYPE[type];
  if (t && key in t) return t[key];
  return BY_KEY[key] ?? '';
}

export interface Grouped<T> { group: string; items: T[] }

/** Fields under their headings, or one run without any. Headings are given only where they help: at least four fields,
 *  at least two headings and one heading over two fields or more; else the fields come back as they are (group ''). A
 *  field without a heading of its own joins the heading above it; the fields before the first heading come first with
 *  none. Fields keep their order inside a heading, and the headings come in the order they first appear, so the first
 *  field (the main one, with its slider) stays at the top. Never an empty heading. */
export function groupFields<T>(items: T[], groupOf: (it: T) => string): Grouped<T>[] {
  const named: string[] = [];
  let cur = '';
  for (const it of items) { const g = groupOf(it); if (g) cur = g; named.push(cur); }
  const order: string[] = [];
  for (const g of named) if (!order.includes(g)) order.push(g);
  const runs: Grouped<T>[] = order.map(g => ({ group: g, items: items.filter((_, i) => named[i] === g) }));
  const headed = runs.filter(r => r.group);
  if (items.length < 4 || headed.length < 2 || !headed.some(r => r.items.length >= 2)) return items.length ? [{ group: '', items }] : [];
  return runs.filter(r => r.items.length);
}

const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? parseEng(x.replace(/\s+/g, '')) : NaN);

/** Whether a part's stored value differs from the default. Not set counts as the default; text compares as text,
 *  numbers within a part in a billion. */
export function differs(stored: unknown, dflt: unknown): boolean {
  if (stored === undefined || stored === null) return false;
  if (dflt === undefined || dflt === null) return !(typeof stored === 'string' && stored.trim() === '');
  const a = num(stored), b = num(dflt);
  if (isFinite(a) && isFinite(b)) return !same(a, b);
  if (a === b) return false; // both ∞
  return String(stored).trim().toLowerCase() !== String(dflt).trim().toLowerCase();
}
