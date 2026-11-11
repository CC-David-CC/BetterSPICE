// The Auto maximum step of a circuit document (autoStep.ts on its nets), and the transient setup with it filled in.
import { buildTopology } from '@/engine/topology';
import type { BscDoc } from '@/engine/types';
import { parseEng } from '@/shell/format';
import { autoMaxStep, isAutoText, vendorModels, type AutoStep, type StepPart } from './autoStep';
import { isDesktop } from '@/agent/desktop';
import { engText } from './fields';
import type { Params } from './types';

const cache = new WeakMap<BscDoc, Map<string, AutoStep | null>>();

/** The run goes through ngspice: vendor models in the desktop app (the browser runs their fitted models in WASM). */
export const ngspiceRun = (doc: BscDoc) => isDesktop() && vendorModels(doc.parts as { type: string; p?: Record<string, unknown> }[]);

/** The Auto maximum step of `doc` (a flat circuit, as the analyses run it) for a transient to `stop`. `ngspice`: the
 *  run goes through ngspice (default: a vendor-model circuit in the desktop app), so only the source limits count. */
export function autoStepOf(doc: BscDoc, stop: number, ngspice = ngspiceRun(doc)): AutoStep | null {
  let m = cache.get(doc);
  if (!m) cache.set(doc, m = new Map());
  const key = `${stop}|${ngspice ? 1 : 0}`;
  if (m.has(key)) return m.get(key)!;
  let r: AutoStep | null = null;
  try {
    const t = buildTopology(doc);
    // without a ground part net 0 is an ordinary net: shift so that no pin reads as ground
    const shift = t.hasGround ? 0 : 1;
    const parts: StepPart[] = doc.parts.map((q, i) => ({ id: q.id, type: q.type, p: q.p as Record<string, unknown> | undefined, nets: (t.pinNets[i] ?? []).map(n => n + shift) }));
    r = autoMaxStep(parts, stop, { ngspice });
  } catch { r = autoMaxStep([], stop); }
  m.set(key, r);
  return r;
}

/** The transient setup as a run uses it: an Auto maximum step (empty or "auto") becomes the circuit's own value, and
 *  `maxStepAuto` says so (an ngspice run that fails at it is run again at 0.3.8's step; a typed step never is). */
export function resolveTran(tran: Params, doc: BscDoc): Params {
  if (!isAutoText(tran.maxStep)) return tran;
  const a = autoStepOf(doc, parseEng(tran.stop ?? ''));
  return a ? { ...tran, maxStep: engText(a.value), maxStepAuto: 'yes' } : tran;
}
