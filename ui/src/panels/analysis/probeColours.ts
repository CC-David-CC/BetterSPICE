// Every probed trace of an analysis result in its probe's colour (engine/probeName.ts): the one on the schematic's tag
// and in the scope, in every analysis. No engine imports: the tests load it in plain node (ui/tests/probe-names.test.mjs).
import type { BscProbe } from '@/engine/types';
import { probeColour, probeOfTrace } from '@/engine/probeName';
import type { AnalysisResult } from './types';

/** withProbeColours with the probe list given (the tests use it without an engine). `force`: the probes' colours as
 *  they are now, over the ones the run was given (the Analysis view: a colour changed after the run shows at once). */
export function probeColoured(r: AnalysisResult, probes: readonly BscProbe[], force = false): AnalysisResult {
  if (r.kind === 'op' || !probes.length) return r;
  const colourOf = (name: string) => { const p = probeOfTrace(name, probes); return p ? probeColour(p, probes.indexOf(p)) : undefined; };
  if (r.kind === 'ac') {
    let changed = false;
    // a stepped AC sweep (parameter, temperature, corners): the k-th trace of a probe is its k-th run, a shade lighter
    const stepped = r.bode.series.some(s => s.name.includes(' · '));
    const count = new Map<string, number>(), seen = new Map<string, number>();
    if (stepped) for (const s of r.bode.series) { const p = probeOfTrace(s.name, probes); if (p) count.set(p.label, (count.get(p.label) ?? 0) + 1); }
    const series = r.bode.series.map(s => {
      const c = s.color && !force ? undefined : colourOf(s.name);
      if (!c) return s;
      changed = true;
      const p = probeOfTrace(s.name, probes), n = p ? count.get(p.label) ?? 1 : 1;
      if (!p || n < 2) return { ...s, color: c };
      const k = seen.get(p.label) ?? 0; seen.set(p.label, k + 1);
      return k ? { ...s, color: c, shade: Math.round((0.6 * k / (n - 1)) * 100) / 100 } : { ...s, color: c };
    });
    return changed ? { ...r, bode: { ...r.bode, series } } : r;
  }
  if (!('waves' in r)) return r;
  // a parameter step: the k-th trace of a probe is its k-th value
  const count = new Map<string, number>(), seen = new Map<string, number>();
  if (r.kind === 'step') for (const s of r.waves.series) { const p = probeOfTrace(s.name, probes); if (p) count.set(p.label, (count.get(p.label) ?? 0) + 1); }
  let changed = false;
  const series = r.waves.series.map(s => {
    if (s.color && !force) return s;
    const p = probeOfTrace(s.name, probes);
    if (!p) return s;
    changed = true;
    const c = probeColour(p, probes.indexOf(p));
    const n = count.get(p.label) ?? 1;
    if (n < 2) return { ...s, color: c };
    const k = seen.get(p.label) ?? 0; seen.set(p.label, k + 1);
    return k ? { ...s, color: c, shade: Math.round((0.6 * k / (n - 1)) * 100) / 100 } : { ...s, color: c };
  });
  return changed ? { ...r, waves: { ...r.waves, series } } : r;
}
