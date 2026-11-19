// What a parameter step runs: one copy of the circuit per value of a part (`R1.r = 1k`), per circuit temperature
// (`85 °C`), or per corner of supply and temperature (`V1 10.8 V, -40 °C`). Every run is labelled; the label is what
// follows " · " in the trace names ("V OUT · 85 °C"), so the Measurements panel, the CSV export and the report read the
// runs apart the same way for all three.
import type { BscDoc } from '@/engine';
import type { Params } from './types';
import { parseValue } from '@/editor/inline';

/** A setup the runs cannot be made from: the message says what to fix. */
export class AnalysisError extends Error {}
/** The part-value step's plan (engineRun.ts stepPlan): part, key and values, or throws with what to fix. */
export type ParamPlan = (src: BscDoc, p: Params) => { id: string; key: string; values: number[] };

/** Copy of the circuit with one part parameter set. */
function withParam(src: BscDoc, id: string, key: string, v: number): BscDoc {
  const d: BscDoc = structuredClone(src);
  const q = d.parts.find(x => x.id === id);
  if (q) q.p = { ...(q.p || {}), [key]: v };
  return d;
}

export type StepMode = 'param' | 'temp' | 'corners';
/** Most runs one step makes (a part's values, temperatures, or supply values times temperatures). */
export const RUNS_MAX = 12;
/** The circuit temperature the engines use when the circuit sets none (ngspice's default, the semiconductors' TNOM). */
export const DEFAULT_TEMP = 27;
const T_MIN = -273, T_MAX = 1000;

export interface StepRun {
  /** "R1.r = 1k", "85 °C", "V1 10.8 V, -40 °C" */
  label: string;
  doc: BscDoc;
  /** the circuit temperature of this run (temperature and corner runs) */
  temp?: number;
  /** the supply value of a corner run */
  supply?: number;
}

export const stepMode = (p: Params): StepMode => (p.mode === 'temp' || p.mode === 'corners' ? p.mode : 'param');

/** A number as a label shows it: up to 4 significant digits, no exponent for ordinary temperatures and supplies. */
export function numText(v: number): string {
  return String(+v.toPrecision(4));
}

/** A run's temperature in words: "85 °C", "-40 °C". */
export const tempLabel = (t: number) => `${numText(t)} °C`;

/** A list of values ("-40, 25, 85") or a range ("-40 to 125 step 25"), with why it cannot be used. `what` names the
 *  values in the messages ("temperature", "supply value"). */
export function listOrRange(text: string, what: string, unit = ''): { values: number[]; why: string | null } {
  const t = (text ?? '').trim();
  const rng = /^(\S+)\s+to\s+(\S+)(?:\s+step\s+(\S+))?$/i.exec(t);
  if (rng) {
    const [a, b, s] = [parseValue(rng[1], unit), parseValue(rng[2], unit), rng[3] !== undefined ? parseValue(rng[3], unit) : NaN];
    const bad = [rng[1], rng[2], rng[3]].find((x, i) => x !== undefined && !isFinite([a, b, s][i]));
    if (bad !== undefined) return { values: [], why: `"${bad}" is not a number. Write a list such as -40, 25, 85 or a range such as -40 to 125 step 25.` };
    if (rng[3] === undefined) return { values: [], why: `Give the step of the range, for example ${rng[1]} to ${rng[2]} step 25.` };
    if (!(s > 0)) return { values: [], why: 'The step of a range must be greater than zero.' };
    const n = Math.floor((Math.abs(b - a) + s * 1e-9) / s) + 1;
    if (n > RUNS_MAX) return { values: [], why: `At most ${RUNS_MAX} values at a time: this range has ${n}. Use a larger step.` };
    const dir = b >= a ? 1 : -1;
    const values = Array.from({ length: n }, (_, k) => +(a + dir * k * s).toPrecision(12));
    return { values, why: null };
  }
  const toks = t.split(/[,;\s]+/).filter(Boolean);
  const values = toks.map(x => parseValue(x, unit));
  const bad = toks.find((_, i) => !isFinite(values[i]));
  if (bad !== undefined) return { values, why: `"${bad}" is not a ${what}. Write a list such as -40, 25, 85 or a range such as -40 to 125 step 25.` };
  if (!toks.length) return { values, why: `Give at least one ${what}, for example -40, 25, 85.` };
  if (toks.length > RUNS_MAX) return { values, why: `At most ${RUNS_MAX} values at a time: this list has ${toks.length}.` };
  return { values, why: null };
}

/** The temperatures of a temperature step or the corners, with why they cannot be used. */
export function tempValues(text: string): { values: number[]; why: string | null } {
  const r = listOrRange(text, 'temperature', '°C');
  if (r.why) return r;
  const out = r.values.find(t => t < T_MIN || t > T_MAX);
  if (out !== undefined) return { values: r.values, why: `${numText(out)} °C is outside ${T_MIN} to ${T_MAX} °C.` };
  return r;
}

const SUPPLY_TYPES = /^(vdc|battery|idc|vsin|vpulse|vsquare|vfunc|isin|ifunc)$/;
/** The value a supply's key is: `v` of a voltage source or battery, `i` of a current source, `dc` of a sine source. */
function supplyKey(type: string): string {
  if (type === 'idc') return 'i';
  if (type === 'vsin' || type === 'isin') return 'dc';
  return 'v';
}

/** A supply key the part does not have would run the same circuit every time (the part-value step refuses it the same way):
 *  say so. The main value of a source may be left out of the file because it has a default. */
function checkSupplyKey(part: { id: string; type: string; p?: Record<string, unknown> }, key: string): void {
  if (key in (part.p ?? {})) return;
  if (key === supplyKey(part.type) && /^(vdc|battery|idc|vsin|isin)$/.test(part.type)) return;
  const numeric = Object.entries(part.p ?? {}).filter(([, v]) => typeof v === 'number').map(([k]) => k);
  throw new AnalysisError(`${part.id} has no value "${key}" to use as the supply${numeric.length ? `; its values: ${numeric.join(', ')}` : ''}. Name a DC source such as the first one, or write part.key.`);
}

/** A corner run's supply: the part and the value key ("V1" or "V1.v"); the circuit's first DC supply when empty. */
export function cornerSupply(src: BscDoc, text: string | undefined): { id: string; key: string; type: string } {
  const t = (text ?? '').trim();
  if (!t) {
    const q = src.parts.find(x => x.type === 'vdc' || x.type === 'battery') ?? src.parts.find(x => SUPPLY_TYPES.test(x.type));
    if (!q) throw new AnalysisError('Corners vary a supply, and this circuit has no source to vary. Add a DC source first.');
    checkSupplyKey(q, supplyKey(q.type));
    return { id: q.id, key: supplyKey(q.type), type: q.type };
  }
  const dot = t.indexOf('.');
  const id = dot > 0 ? t.slice(0, dot) : t;
  const part = src.parts.find(x => x.id === id) ?? src.parts.find(x => x.id.toLowerCase() === id.toLowerCase());
  if (!part) throw new AnalysisError(`There is no part ${id} in this circuit to use as the supply.`);
  const key = dot > 0 ? t.slice(dot + 1) : supplyKey(part.type);
  checkSupplyKey(part, key);
  return { id: part.id, key, type: part.type };
}

/** The supply's own value (the nominal of the corners), NaN when it has none. */
export function supplyNominal(src: BscDoc, text: string | undefined): number {
  try {
    const s = cornerSupply(src, text);
    const v = src.parts.find(x => x.id === s.id)?.p?.[s.key];
    const n = typeof v === 'number' ? v : parseValue(String(v ?? ''));
    if (isFinite(n)) return n;
    return s.key === 'v' && (s.type === 'vdc' || s.type === 'battery') ? 5 : NaN;
  } catch { return NaN; }
}

/** The usual worst-case supply values: 10 % below, nominal, 10 % above. */
export function defaultSupplyValues(src: BscDoc, text: string | undefined): string {
  const v = supplyNominal(src, text);
  return isFinite(v) && v !== 0 ? [0.9 * v, v, 1.1 * v].map(numText).join(', ') : '';
}

/** Copy of the circuit at circuit temperature `t` (doc.sim.temp, °C). */
export function withTemp(src: BscDoc, t: number): BscDoc {
  const d: BscDoc = structuredClone(src);
  d.sim = { ...(d.sim ?? {}), temp: t } as BscDoc['sim'];
  return d;
}

/** The setup's problems by field, said before a run (setup-check.ts refusals): the value list, the temperatures, the
 *  supply values, the number of corner runs. */
export function stepRefusals(p: Params, valuesWhy: (text: string) => string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const mode = stepMode(p);
  if (mode === 'param') { const w = valuesWhy(p.values ?? ''); if (w) out.values = w; return out; }
  const t = tempValues(p.temps ?? '');
  if (t.why) out.temps = t.why;
  if (mode === 'corners') {
    const s = listOrRange(p.supplyValues ?? '', 'supply value');
    if ((p.supplyValues ?? '').trim() && s.why) out.supplyValues = s.why;
    else if (!t.why && !s.why && s.values.length * t.values.length > RUNS_MAX)
      out.supplyValues = `At most ${RUNS_MAX} runs: ${s.values.length} supply values times ${t.values.length} temperatures make ${s.values.length * t.values.length}.`;
  }
  return out;
}

/** How many runs the setup makes (0 when it cannot run). */
export function stepCount(p: Params, valuesCount: (text: string) => number): number {
  const mode = stepMode(p);
  if (mode === 'param') return valuesCount(p.values ?? '');
  const t = tempValues(p.temps ?? '');
  if (t.why) return 0;
  if (mode === 'temp') return t.values.length;
  const s = listOrRange(p.supplyValues ?? '', 'supply value');
  return s.why ? 3 * t.values.length : s.values.length * t.values.length;
}

/** Every run of a parameter step, temperature step or corners, in order, labelled. Throws AnalysisError with what to fix. */
export function stepRuns(src: BscDoc, p: Params, paramPlan?: ParamPlan): StepRun[] {
  const mode = stepMode(p);
  if (mode === 'param') {
    if (!paramPlan) throw new AnalysisError('A part-value step needs its plan.');
    const { id, key, values } = paramPlan(src, p);
    return values.map(v => ({ label: `${id}.${key} = ${v}`, doc: withParam(src, id, key, v) }));
  }
  const t = tempValues(p.temps ?? '');
  if (t.why) throw new AnalysisError(t.why);
  if (mode === 'temp') return t.values.map(T => ({ label: tempLabel(T), doc: withTemp(src, T), temp: T }));
  const sup = cornerSupply(src, p.supply);
  const text = (p.supplyValues ?? '').trim() || defaultSupplyValues(src, p.supply);
  if (!text) throw new AnalysisError(`Give the supply values of the corners, for example 10.8, 12, 13.2 (min, nominal, max of ${sup.id}).`);
  const s = listOrRange(text, 'supply value');
  if (s.why) throw new AnalysisError(s.why);
  if (s.values.length * t.values.length > RUNS_MAX) throw new AnalysisError(`At most ${RUNS_MAX} runs: ${s.values.length} supply values times ${t.values.length} temperatures make ${s.values.length * t.values.length}.`);
  const unit = sup.key === 'i' ? 'A' : 'V';
  const runs: StepRun[] = [];
  for (const v of s.values) for (const T of t.values)
    runs.push({ label: `${sup.id} ${numText(v)} ${unit}, ${tempLabel(T)}`, doc: withTemp(withParam(src, sup.id, sup.key, v), T), temp: T, supply: v });
  return runs;
}

/** The setup in words for the run's header: "R1.r = 100, 220", "temperature -40, 25, 85 °C", "corners V1 x -40, 25, 85 °C". */
export function stepWords(p: Params): string {
  const mode = stepMode(p);
  if (mode === 'param') return `${p.param} = ${p.values}`;
  if (mode === 'temp') return `temperature ${p.temps} °C`;
  return `corners ${(p.supply ?? '').trim() || 'supply'} ${(p.supplyValues ?? '').trim() || '±10 %'} × ${p.temps} °C`;
}
