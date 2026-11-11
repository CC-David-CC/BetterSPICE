// What a setup the run would refuse looks like, said before the run starts. The Setup dialog greys Run with it; a run
// started any other way (an analysis key, a command, an agent's run_analysis) stops with the same words. Before this,
// a Stop time left empty or mistyped ("abc") silently ran the engine's fallback of 0.2 s, minutes on a switching circuit.
import { FIELDS } from './fields';
import { parseEng } from '../../shell/format';
import type { AnalysisKind } from './types';
import { isAutoText } from './autoStep';

/** A field left empty on purpose: the transient's maximum step is then Auto (chosen from the circuit). */
const autoOk = (kind: AnalysisKind, key: string, text: string | undefined) => kind === 'tran' && key === 'maxStep' && isAutoText(text);

/** Field values that are numbers but that the run refuses, with the reason (field key -> text). */
/** `stepWhy`: why a parameter step's value list is refused (engineRun's stepValues), if the caller can ask. */
export function refusals(kind: AnalysisKind, p: Record<string, string>, stepWhy?: (text: string) => string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}, v = (k: string) => parseEng(p[k] ?? '');
  if (kind === 'tran') {
    if (v('stop') <= 0) out.stop = 'Must be greater than zero.';
    if (v('maxStep') <= 0) out.maxStep = 'Must be greater than zero, for example 1u, or empty for Auto.';
  } else if (kind === 'ac') {
    if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
    if (v('fStop') < v('fStart')) out.fStop = 'Must not be below the start frequency.';
    if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 50.';
  } else if (kind === 'dc') {
    const d = v('stop') - v('start');
    if (v('step') === 0) out.step = 'Cannot be zero.';
    else if (d * v('step') < 0) out.step = `Must be ${d < 0 ? 'negative: the sweep runs downwards' : 'positive: the sweep runs upwards'}.`;
  } else if (kind === 'tol') {
    if (p.mode !== 'worst' && !(v('runs') >= 1 && v('runs') <= 20000)) out.runs = 'A whole number from 1 to 20000.';
    if (!(v('seed') >= 0)) out.seed = 'A whole number of 0 or more.';
  } else if (kind === 'step') {
    const why = stepWhy?.(p.values ?? '');
    if (why) out.values = why;
  } else if (kind === 'loop') {
    if (!(p.at ?? '').trim()) out.at = 'Mark where the loop is opened: pick a wire, or name a pin (U1.in-) or a 0 V source.';
    if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
    if (!(v('fStop') > v('fStart'))) out.fStop = 'Must be above the start frequency.';
    if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 20.';
  } else if (kind === 'noise' || kind === 'pz') {
    if (!(p.out ?? '').trim()) out.out = 'Name the output net, for example OUT.';
    if (kind === 'noise') {
      if (v('fStart') <= 0) out.fStart = 'Must be above zero: the sweep is logarithmic.';
      if (!(v('fStop') > v('fStart'))) out.fStop = 'Must be above the start frequency.';
      if (!(v('ppd') >= 1)) out.ppd = 'A whole number of 1 or more, such as 20.';
    }
  }
  return out;
}

/** Numeric fields whose text is no number (the field keys). */
export function unreadable(kind: AnalysisKind, p: Record<string, string>): string[] {
  return FIELDS[kind].filter(f => f.unit !== undefined && !f.options && !autoOk(kind, f.key, p[f.key]) && !isFinite(parseEng(p[f.key] ?? ''))).map(f => f.key);
}

/** The first thing wrong with a setup, as a sentence, or null. */
export function setupProblem(kind: AnalysisKind, p: Record<string, string>, stepWhy?: (text: string) => string | null | undefined): string | null {
  const label = (k: string) => FIELDS[kind].find(f => f.key === k)?.label ?? k;
  const bad = unreadable(kind, p);
  if (bad.length) return `${label(bad[0])} is not a number${p[bad[0]] ? ` ("${p[bad[0]]}")` : ' (it is empty)'}. Open Simulate > Setup and correct it.`;
  const r = refusals(kind, p, stepWhy);
  const k = Object.keys(r)[0];
  if (k) return `${label(k)}: ${r[k]}`;
  if (kind === 'tran' && parseEng(p.start ?? '') >= parseEng(p.stop ?? '')) return 'Start saving at: must be earlier than the stop time.';
  return null;
}
