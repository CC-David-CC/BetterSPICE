// What a setup the run would refuse looks like, said before the run starts. The Setup dialog greys Run with it; a run
// started any other way (an analysis key, a command, an agent's run_analysis) stops with the same words. Before this,
// a Stop time left empty or mistyped ("abc") silently ran the engine's fallback of 0.2 s, minutes on a switching circuit.
import { FIELDS } from './fields';
import { parseEng } from '../../shell/format';
import type { AnalysisKind } from './types';
import { isAutoText } from './autoStep';

/** A field left empty on purpose: the transient's maximum step is then Auto (chosen from the circuit). */
const autoOk = (kind: AnalysisKind, key: string, text: string | undefined) => (kind === 'tran' && key === 'maxStep' && isAutoText(text))
  || (kind === 'fail' && key === 'temp' && !(text ?? '').trim())
  || (kind === 'derate' && (key === 'temp' || key === 'start' || key === 'stop') && !(text ?? '').trim())
  || (kind === 'thd' && (key === 'f0' || key === 'bw' || key === 'max') && !(text ?? '').trim());

const SOURCE_MISSING = 'Pick the input source. If there is none, add one first.';

/** Field values that are numbers but that the run refuses, with the reason (field key -> text). */
/** `stepWhy`: why a parameter step's value list is refused (engineRun's stepValues), if the caller can ask. `stepAll`:
 *  every refusal of a step setup by field (stepRuns.ts stepRefusals: the values, temperatures and supply values). */
export function refusals(kind: AnalysisKind, p: Record<string, string>, stepWhy?: (text: string) => string | null | undefined, stepAll?: (p: Record<string, string>) => Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}, v = (k: string) => parseEng(p[k] ?? '');
  if (kind === 'tran') {
    if (v('stop') <= 0) out.stop = 'Must be greater than zero.';
    if (v('maxStep') <= 0) out.maxStep = 'Must be greater than zero, for example 1u, or empty for Auto.';
  } else if (kind === 'fail') {
    if (!(v('failsAt') > 0)) out.failsAt = 'Must be above zero.';
  } else if (kind === 'ac') {
    if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
    if (v('fStop') < v('fStart')) out.fStop = 'Must not be below the start frequency.';
    if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 50.';
    if (!(p.source ?? '').trim()) out.source = SOURCE_MISSING;
  } else if (kind === 'dc') {
    if (!(p.source ?? '').trim()) out.source = SOURCE_MISSING;
    const d = v('stop') - v('start');
    if (v('step') === 0) out.step = 'Cannot be zero.';
    else if (d * v('step') < 0) out.step = `Must be ${d < 0 ? 'negative: the sweep runs downwards' : 'positive: the sweep runs upwards'}.`;
  } else if (kind === 'tol') {
    if (p.mode !== 'worst' && !(v('runs') >= 1 && v('runs') <= 20000)) out.runs = 'A whole number from 1 to 20000.';
    if (!(v('seed') >= 0)) out.seed = 'A whole number of 0 or more.';
  } else if (kind === 'derate') {
    if (!(v('limit') >= 1 && v('limit') <= 1000)) out.limit = 'From 1 to 1000 %.';
    if ((p.stop ?? '').trim() && v('stop') <= 0) out.stop = 'Must be greater than zero.';
    else if ((p.start ?? '').trim() && (p.stop ?? '').trim() && v('start') >= v('stop')) out.stop = 'Must be after the window start.';
  } else if (kind === 'step') {
    if (stepAll) Object.assign(out, stepAll(p));
    else {
      const why = stepWhy?.(p.values ?? '');
      if (why) out.values = why;
    }
  } else if (kind === 'loop') {
    if (!(p.at ?? '').trim()) out.at = 'Mark where the loop is opened: pick a wire, or name a pin (U1.in-) or a 0 V source.';
    if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
    if (!(v('fStop') > v('fStart'))) out.fStop = 'Must be above the start frequency.';
    if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 20.';
  } else if (kind === 'thd') {
    if (p.f0mode === 'given' && !(v('f0') > 0)) out.f0 = 'Must be above zero.';
    if (!(v('harmonics') >= 2 && v('harmonics') <= 50)) out.harmonics = 'A whole number from 2 to 50.';
    if (!(v('settleP') >= 0)) out.settleP = 'A whole number of 0 or more.';
    if (!(v('periods') >= 1)) out.periods = 'A whole number of 1 or more.';
  } else if (kind === 'sens') {
    if (!(p.output ?? '').trim()) out.output = 'Name the output net.';
    if (p.scope === 'pick' && !(p.param ?? '').trim()) out.param = 'Name the parts.';
  } else if (kind === 'noise' || kind === 'pz' || kind === 'tf') {
    if (!(p.out ?? '').trim()) out.out = 'Name the output net, for example OUT.';
    if (!(p.source ?? '').trim()) out.source = SOURCE_MISSING;
    if (kind === 'noise') {
      if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
      if (!(v('fStop') > v('fStart'))) out.fStop = 'Must be above the start frequency.';
      if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 20.';
    }
  }
  return out;
}

/** Source types a kind of analysis takes, best first (the first of the best type is the sensible one). */
const SOURCE_ORDER: Partial<Record<AnalysisKind, string[]>> = {
  ac: ['vsin', 'vfunc', 'vsquare', 'vdc', 'vpulse', 'isin', 'ifunc', 'idc', 'battery'],
  noise: ['vsin', 'vfunc', 'vsquare', 'vdc', 'vpulse', 'isin', 'ifunc', 'idc', 'battery'],
  tf: ['vdc', 'battery', 'vsin', 'vfunc', 'vsquare', 'vpulse', 'idc', 'isin', 'ifunc'],
  pz: ['vsin', 'vfunc', 'vsquare', 'vdc', 'vpulse', 'isin', 'ifunc', 'idc', 'battery'],
  dc: ['vdc', 'idc', 'vsin', 'vfunc', 'vsquare', 'vpulse'],
};

/** The source an empty (or never-set default) source field should take: the circuit's only suitable source, else the
 *  first sensible one; null when the field holds a real part (the user's choice stays) or the circuit has no source.
 *  Circuits drawn after the setup was made (a new sheet) start with an empty field, and the run then said
 *  "AC source  is not in the circuit." */
export function sourceToFill(kind: AnalysisKind, p: Record<string, string>, parts: { id: string; type: string }[]): string | null {
  const order = SOURCE_ORDER[kind];
  if (!order) return null;
  const cur = (p.source ?? '').trim();
  if (cur && (cur !== 'V1' || parts.some(x => x.id === cur))) return null;
  for (const t of order) { const f = parts.find(x => x.type === t); if (f) return f.id; }
  return null;
}

/** Numeric fields whose text is no number (the field keys). */
export function unreadable(kind: AnalysisKind, p: Record<string, string>): string[] {
  return FIELDS[kind].filter(f => f.unit !== undefined && !f.options && !f.fixed && !autoOk(kind, f.key, p[f.key]) && !isFinite(parseEng(p[f.key] ?? ''))).map(f => f.key);
}

/** The first thing wrong with a setup, as a sentence, or null. */
export function setupProblem(kind: AnalysisKind, p: Record<string, string>, stepWhy?: (text: string) => string | null | undefined, stepAll?: (p: Record<string, string>) => Record<string, string>): string | null {
  const label = (k: string) => FIELDS[kind].find(f => f.key === k)?.label ?? k;
  const bad = unreadable(kind, p);
  if (bad.length) return `${label(bad[0])} is not a number${p[bad[0]] ? ` ("${p[bad[0]]}")` : ' (it is empty)'}. Open Simulate > Setup and correct it.`;
  const r = refusals(kind, p, stepWhy, stepAll);
  const k = Object.keys(r)[0];
  if (k) return `${label(k)}: ${r[k]}`;
  if (kind === 'tran' && parseEng(p.start ?? '') >= parseEng(p.stop ?? '')) return 'Start saving at: must be earlier than the stop time.';
  return null;
}
