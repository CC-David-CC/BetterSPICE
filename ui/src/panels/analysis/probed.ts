// What an analysis plots: the circuit's probes (doc.probes, placed with the probe tool) plus the traces cross-probed
// from the Analysis view, read out of the engine's full result by name. Every engine names its vectors a little
// differently (bs-engine `V(N@12,4)` / `I(R1)`, ngspice upper-cased and sanitised `V(N_12_4)` / `I(RLOAD)`), so the
// lookup is case-insensitive and also knows the ngspice deck's net and element names (bs-engine export.rs).
import type { BscDoc, BscProbe } from '@/engine/types';
import { probeUnit } from '@/engine/probe';
import { probeSeries, pinRef, findPinSeries, type NetMap } from './tranCore';
import type { BodeSeries, Series } from './types';
import { seriesFinder, spiceElem, spiceElems, spiceNetNames, probeVectors } from './spiceNames';

export { seriesFinder, spiceElem, spiceElems, spiceNetNames, probeVectors };


/** The probes' waveforms out of a full result (`series`, `len` points), under the probe labels with V / A units;
 *  `missing` lists the probes no series resolves (a net the engine did not save, a part with no current vector). */
export function pickProbes(series: Series[], len: number, probes: BscProbe[], d: BscDoc, map: NetMap | null): { out: Series[]; missing: BscProbe[] } {
  const find = seriesFinder(series, d, map);
  const names = series.map(s => s.name);
  const col = (r: string | null): Float64Array | null => {
    if (r === 'gnd') return new Float64Array(len);
    if (r === null) return null;
    // the current into pin k of a multi-pin part: by the names the engine may give it, else its place in the run's list
    const s = pinRef(r) ? findPinSeries(d, r, n => find(n), names) : find(r);
    return s ? (s.values instanceof Float64Array ? s.values : Float64Array.from(s.values)) : null;
  };
  const out: Series[] = [], missing: BscProbe[] = [];
  for (const p of probes) {
    const s = probeSeries(p, d, map);
    const a = col(s.a);
    let v: Float64Array | null = a;
    if (a && p.kind === 'vd') { const b = col(s.b); v = b ? a.map((x, i) => x - b[i]) : null; }
    if (v) out.push({ name: p.label, unit: probeUnit(p, d), values: v }); else missing.push(p);
  }
  return { out, missing };
}

/** An AC node with a small-signal response: supply rails and ground-tied nets sit at the engine floor (about -6000 dB). */
export const acLive = (x: { magDb: ArrayLike<number> }) => { for (let i = 0; i < x.magDb.length; i++) if (x.magDb[i] > -200) return true; return false; };

/** Phase made continuous along the sweep (engines report it in (−180°, 180°]): a step of more than 180° between
 *  neighbours is a wrap, so a loop's phase reads −200° instead of +160° and the margins see it cross −180°. In place. */
export function unwrapDeg(ph: Float64Array): Float64Array {
  let off = 0;
  for (let i = 1; i < ph.length; i++) {
    const raw = ph[i] + off, d = raw - ph[i - 1];
    if (d > 180) off -= 360 * Math.round(d / 360); else if (d < -180) off += 360 * Math.round(-d / 360);
    ph[i] += off;
  }
  return ph;
}

/** Complex a − b of two Bode responses, scaled by the complex admittance y(i) when given (current through a part). */
function phasorDiff(a: { magDb: ArrayLike<number>; phaseDeg: ArrayLike<number> }, b: { magDb: ArrayLike<number>; phaseDeg: ArrayLike<number> }, nf: number, y?: (i: number) => [number, number]): { magDb: Float64Array; phaseDeg: Float64Array } {
  const magDb = new Float64Array(nf), phaseDeg = new Float64Array(nf);
  for (let i = 0; i < nf; i++) {
    const ma = Math.pow(10, a.magDb[i] / 20), mb = Math.pow(10, b.magDb[i] / 20);
    const pa = a.phaseDeg[i] * Math.PI / 180, pb = b.phaseDeg[i] * Math.PI / 180;
    let re = ma * Math.cos(pa) - mb * Math.cos(pb), im = ma * Math.sin(pa) - mb * Math.sin(pb);
    if (y) { const [yr, yi] = y(i); [re, im] = [re * yr - im * yi, re * yi + im * yr]; }
    magDb[i] = 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-300));
    phaseDeg[i] = Math.atan2(im, re) * 180 / Math.PI;
  }
  return { magDb, phaseDeg: unwrapDeg(phaseDeg) };
}

/** Small-signal admittance of a two-pin passive at frequency f (resistor, capacitor with its ESR, inductor with its
 *  DCR, as bs-engine exports them), null for any other part. */
function admittance(type: string, p: Record<string, unknown>): ((f: number) => [number, number]) | null {
  const n = (k: string, d: number) => (typeof p[k] === 'number' && isFinite(p[k] as number) ? p[k] as number : d);
  const inv = (re: number, im: number): [number, number] => { const m = re * re + im * im || 1e-300; return [re / m, -im / m]; };
  if (type === 'res') { const r = n('r', 1000); return () => inv(r, 0); }
  if (type === 'cap') { const c = n('c', 1e-6), esr = n('esr', 0); return f => inv(esr, -1 / (2 * Math.PI * f * c)); }
  if (type === 'ind') { const l = n('l', 1e-3), dcr = n('dcr', 0); return f => inv(dcr, 2 * Math.PI * f * l); }
  return null;
}

/** The probes' small-signal responses out of a full AC result: V(at), V(at) − V(ref) as a complex difference, I(part)
 *  (from the engine, else for a resistor / capacitor / inductor from its pin voltages and its admittance). */
export function pickBodeProbes(series: BodeSeries[], f: ArrayLike<number>, probes: BscProbe[], d: BscDoc, map: NetMap | null): { out: BodeSeries[]; missing: BscProbe[] } {
  const nf = f.length;
  const find = seriesFinder(series, d, map);
  const zero = () => ({ magDb: new Float64Array(nf).fill(-Infinity), phaseDeg: new Float64Array(nf) });
  const names = series.map(s => s.name);
  const col = (r: string | null) => (r === 'gnd' ? zero() : r === null ? null : pinRef(r) ? findPinSeries(d, r, n => find(n), names) : find(r) ?? null);
  const out: BodeSeries[] = [], missing: BscProbe[] = [];
  for (const p of probes) {
    const s = probeSeries(p, d, map);
    const a = col(s.a);
    if (!a && p.kind === 'i') {
      // AC results carry node voltages only: a passive's current is (V(pin 0) − V(pin 1)) · Y(f)
      const part = d.parts.find(q => q.id === p.part);
      const y = part && part.pins.length === 2 ? admittance(part.type, part.p ?? {}) : null;
      const vAt = (at: [number, number]) => { const k = map?.netOfPoint[at[0] + ',' + at[1]]; return k === undefined ? null : col(k === 0 ? 'gnd' : `V(${map!.netNames[k]})`); };
      const va = y ? vAt(part!.pins[0]) : null, vb = y ? vAt(part!.pins[1]) : null;
      if (va && vb) { out.push({ name: p.label, ...phasorDiff(va, vb, nf, i => y!(Number(f[i]))) }); continue; }
    }
    if (!a) { missing.push(p); continue; }
    if (p.kind !== 'vd') { out.push({ name: p.label, magDb: a.magDb, phaseDeg: a.phaseDeg }); continue; }
    const b = col(s.b);
    if (!b) { missing.push(p); continue; }
    out.push({ name: p.label, ...phasorDiff(a, b, nf) });
  }
  return { out, missing };
}

/** Subcircuit-internal vectors of an ngspice run (`V(XU9_A.21)`, `V(A.XU9_A.XCLAWN.AG1#BRANCH_1_0)`,
 *  `I(B.XU9_A.XCL_AMP.BGVO+)`, `@R.XU1.R3[I]`): hundreds per vendor op-amp, never what the user probed. */
export const internalVector = (name: string) => /^(?:[VI]\((?:[A-Z]\.)?X[^.()]*\.|@[A-Z]?\.?X[^.\[]*\.)/i.test(name);

/** Analysis-view hint when a run has nothing to plot. */
export const NO_PROBES_HINT = 'No probes: press P and click a net, or Alt+click a net/part in Split view to add a trace';
