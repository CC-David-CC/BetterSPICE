// The Auto maximum step of a circuit document (autoStep.ts on its nets), and the transient setup with it filled in.
import { buildTopology } from '@/engine/topology';
import type { BscDoc } from '@/engine/types';
import { parseEng } from '@/shell/format';
import { autoMaxStep, isAutoText, type AutoStep, type StepPart } from './autoStep';
import { engText } from './fields';
import type { Params } from './types';

const cache = new WeakMap<BscDoc, Map<number, AutoStep | null>>();

/** The Auto maximum step of `doc` (a flat circuit, as the analyses run it) for a transient to `stop`. */
export function autoStepOf(doc: BscDoc, stop: number): AutoStep | null {
  let m = cache.get(doc);
  if (!m) cache.set(doc, m = new Map());
  if (m.has(stop)) return m.get(stop)!;
  let r: AutoStep | null = null;
  try {
    const t = buildTopology(doc);
    // without a ground part net 0 is an ordinary net: shift so that no pin reads as ground
    const shift = t.hasGround ? 0 : 1;
    const parts: StepPart[] = doc.parts.map((q, i) => ({ id: q.id, type: q.type, p: q.p as Record<string, unknown> | undefined, nets: (t.pinNets[i] ?? []).map(n => n + shift) }));
    r = autoMaxStep(parts, stop);
  } catch { r = autoMaxStep([], stop); }
  m.set(stop, r);
  return r;
}

/** The transient setup as a run uses it: an Auto maximum step (empty or "auto") becomes the circuit's own value. */
export function resolveTran(tran: Params, doc: BscDoc): Params {
  if (!isAutoText(tran.maxStep)) return tran;
  const a = autoStepOf(doc, parseEng(tran.stop ?? ''));
  return a ? { ...tran, maxStep: engText(a.value) } : tran;
}
