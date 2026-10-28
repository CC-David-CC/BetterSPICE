// What an analysis plots: the circuit's probes (doc.probes, placed with the probe tool) plus the traces cross-probed
// from the Analysis view, read out of the engine's full result by name. Every engine names its vectors a little
// differently (bs-engine `V(N@12,4)` / `I(R1)`, ngspice upper-cased and sanitised `V(N_12_4)` / `I(RLOAD)`), so the
// lookup is case-insensitive and also knows the ngspice deck's net and element names (bs-engine export.rs).
import type { BscDoc, BscProbe } from '@/engine/types';
import { probeSeries, type NetMap } from './tranCore';
import type { BodeSeries, Series } from './types';

const up = (s: string) => s.toUpperCase();
const clean = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

/** The ngspice deck's node names (bs-engine export.rs spice_net_names): sanitised, `n<k>` for an empty / 0 / gnd
 *  name, `_<k>` appended when two nets sanitise to the same name (ngspice is case-insensitive). */
export function spiceNetNames(netNames: string[]): string[] {
  const cleaned = netNames.map(clean);
  const count = new Map<string, number>();
  cleaned.forEach((s, k) => { if (k) count.set(s.toLowerCase(), (count.get(s.toLowerCase()) ?? 0) + 1); });
  return cleaned.map((s, k) => {
    if (!k) return '0';
    let o = s;
    if (!o || o === '0' || o.toLowerCase() === 'gnd') o = `n${k}`;
    if ((count.get(s.toLowerCase()) ?? 0) > 1) o = `${o}_${k}`;
    return o;
  });
}

/** SPICE element letter of a part type in the exported deck (bs-engine export.rs), for its branch current. */
function elemPrefix(type: string): string | null {
  if (type === 'res') return 'R';
  if (type === 'cap') return 'C';
  if (type === 'ind' || type === 'wireseg') return 'L';
  if (/^(vdc|vsin|vpulse|vpwl|vfunc|vsquare|battery)$/.test(type)) return 'V';
  if (/^(idc|isin|ifunc)$/.test(type)) return 'I';
  if (type === 'diode' || type === 'led') return 'D';
  return null;
}
/** The deck's element name of a part (bs-engine export.rs `elem`): upper case, sanitised, prefixed with its letter. */
export function spiceElem(id: string, type: string): string | null {
  const p = elemPrefix(type);
  if (!p) return null;
  const c = clean(up(id));
  return c.startsWith(p) ? c : p + c;
}

/** Series lookup by engine name: exact, then case-insensitive, then the ngspice deck's name of the same net / part.
 *  A name ending in "." matches the first series with that prefix (bs-engine's multi-pin currents "I(U1.1)"). */
export function seriesFinder<T extends { name: string }>(series: T[], d: BscDoc | null, map: NetMap | null): (name: string) => T | undefined {
  const exact = new Map<string, T>(), loose = new Map<string, T>();
  for (const s of series) { if (!exact.has(s.name)) exact.set(s.name, s); const u = up(s.name); if (!loose.has(u)) loose.set(u, s); }
  // bs-engine name -> ngspice name (upper case), built on first need
  let alias: Map<string, string> | null = null;
  const aliases = () => {
    if (alias) return alias;
    alias = new Map();
    if (map) {
      const sp = spiceNetNames(map.netNames);
      map.netNames.forEach((n, k) => { if (k) alias!.set(up(`V(${n})`), up(`V(${sp[k]})`)); });
    }
    for (const p of d?.parts ?? []) { const e = spiceElem(p.id, p.type); if (e) alias!.set(up(`I(${p.id})`), `I(${e})`); }
    return alias;
  };
  return (name: string) => {
    if (name.endsWith('.')) {
      const u = up(name);
      // the native operating point lists a multi-pin part's pin 0 current as I(part)
      return series.find(s => s.name.startsWith(name)) ?? series.find(s => up(s.name).startsWith(u)) ?? loose.get(up(name.slice(0, -1) + ')'));
    }
    const hit = exact.get(name) ?? loose.get(up(name));
    if (hit) return hit;
    const a = aliases().get(up(name));
    return a ? loose.get(a) : undefined;
  };
}

/** The probes' waveforms out of a full result (`series`, `len` points), under the probe labels with V / A units;
 *  `missing` lists the probes no series resolves (a net the engine did not save, a part with no current vector). */
export function pickProbes(series: Series[], len: number, probes: BscProbe[], d: BscDoc, map: NetMap | null): { out: Series[]; missing: BscProbe[] } {
  const find = seriesFinder(series, d, map);
  const col = (r: string | null): Float64Array | null => {
    if (r === 'gnd') return new Float64Array(len);
    if (r === null) return null;
    const s = find(r);
    return s ? (s.values instanceof Float64Array ? s.values : Float64Array.from(s.values)) : null;
  };
  const out: Series[] = [], missing: BscProbe[] = [];
  for (const p of probes) {
    const s = probeSeries(p, d, map);
    const a = col(s.a);
    let v: Float64Array | null = a;
    if (a && p.kind === 'vd') { const b = col(s.b); v = b ? a.map((x, i) => x - b[i]) : null; }
    if (v) out.push({ name: p.label, unit: p.kind === 'i' ? 'A' : 'V', values: v }); else missing.push(p);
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
  const col = (r: string | null) => (r === 'gnd' ? zero() : r === null ? null : find(r) ?? null);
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

/** The ngspice result names the probes read (`V(N_4_2)`, `I(RLOAD)`): what a long accurate-mode run keeps when it
 *  cannot keep everything (bs_models::accurate::save_for_run). */
export function probeVectors(probes: BscProbe[], d: BscDoc, map: NetMap | null): string[] {
  const sp = map ? spiceNetNames(map.netNames) : [];
  const v = (at?: [number, number]) => { const k = at && map ? map.netOfPoint[at[0] + ',' + at[1]] : undefined; return k ? `V(${sp[k]})` : null; };
  const out: string[] = [];
  for (const p of probes) {
    if (p.kind === 'i') { const q = d.parts.find(x => x.id === p.part); const e = q && spiceElem(q.id, q.type); if (e) out.push(`I(${e})`); continue; }
    for (const n of [v(p.at), p.kind === 'vd' ? v(p.ref) : null]) if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Subcircuit-internal vectors of an ngspice run (`V(XU9_A.21)`, `V(A.XU9_A.XCLAWN.AG1#BRANCH_1_0)`,
 *  `I(B.XU9_A.XCL_AMP.BGVO+)`, `@R.XU1.R3[I]`): hundreds per vendor op-amp, never what the user probed. */
export const internalVector = (name: string) => /^(?:[VI]\((?:[A-Z]\.)?X[^.()]*\.|@[A-Z]?\.?X[^.\[]*\.)/i.test(name);

/** Analysis-view hint when a run has nothing to plot. */
export const NO_PROBES_HINT = 'No probes — press P and click a net, or Alt+click a net/part in Split view to add a trace';
