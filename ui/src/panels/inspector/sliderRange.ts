// The range of an Inspector slider (ParamSlider.tsx), stored on the part as part.sliders = { key: { min, max, log } }. It is
// the part's own view setting until the part is deleted (editor/sliderKeep.ts): setting it marks the circuit edited (it is
// saved in the .bsc and copied with the part) but adds no undo step, and Undo / Redo of the value edits keep it.
import { applyOps, doc } from '@/state/circuit';
import { eng } from '@/shell/format';

export interface SliderRange { min: number; max: number; log: boolean }

/** Store range `r` for parameter `k` of part `id` (the other parameters' ranges stay). */
export function saveRange(id: string, k: string, r: SliderRange, unit = '', scale = 1) {
  const part = doc.peek().parts.find(p => p.id === id);
  if (!part) return;
  const all = { ...((part.sliders as Record<string, SliderRange> | undefined) ?? {}), [k]: r };
  applyOps({ op: 'set', id, key: 'sliders', value: all }, 'user', { view: true, summary: `Slider ${id}.${k}: ${eng(r.min * scale, unit)} … ${eng(r.max * scale, unit)}${r.log ? ', log' : ''}` });
}
