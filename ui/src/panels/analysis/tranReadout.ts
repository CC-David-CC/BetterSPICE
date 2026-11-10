// The readouts (Measurements, the inspector, the values on the schematic) follow the Analysis plot's playhead: with the
// playhead on a finished transient run they show that run at that time, from what the run saved; what it did not save
// reads "–" (see tranFrame.ts). Not while the circuit was edited since the run (its nets and parts are no longer the
// run's), nor when the Analysis view is not on screen with the readouts (a frozen schematic would look live).
import { effect, signal, untracked } from '@preact/signals';
import { viewMode } from '@/state/ui';
import { readoutOverride } from '@/state/sim';
import { doc, root, topology, sheetPath } from '@/state/circuit';
import { analysisDoc, analysisNetMap } from '@/shell/adapters';
import { pathPrefix } from '@/editor/flatten';
import { pkey, type Pt } from '@/engine/types';
import { analysisOut } from '@/panels/scope/popout';
import { analysisResult, extraProbes, lastRun } from './state';
import { anPlayhead } from './view-state';
import { frameAt, type FrameSource } from './tranFrame';
import { seriesFinder } from './probed';
import type { NetMap } from './tranCore';
import type { Waves } from './types';

/** a finished transient result (all that is read from it) */
type Tran = { waves: Waves };

/** What the readouts show now, for the Analysis view's note: the time and how much of the circuit the run saved. */
export const tranReadoutInfo = signal<{ t: number; nets: number; netsSaved: number; parts: number; partsSaved: number } | null>(null);

/** The run's columns for the circuit on screen: the "All signals" set by engine name, else the probes by label. */
export function sourceOf(r: Tran, map: NetMap | null): FrameSource {
  const d = doc.peek(), topo = topology.peek();
  const { doc: ad, offset } = analysisDoc();
  const base = r.waves.all ? seriesFinder(r.waves.all, ad, map) : null;
  const byLabel = new Map(r.waves.series.map(s => [s.name, s.values]));
  const prefix = pathPrefix(sheetPath.peek());
  const off0 = offset([0, 0]);
  const toView = (at: Pt): Pt => [at[0] - off0[0], at[1] - off0[1]];
  // one point of each net, to ask the engine's net map which net that is
  const pointOf: string[] = [];
  for (const [k, n] of topo.netOf) if (pointOf[n] === undefined) pointOf[n] = k;
  const volts: (ArrayLike<number> | null)[] = new Array(topo.nNets).fill(null);
  const amps: (ArrayLike<number> | null)[] = d.parts.map(() => null);
  if (base && map) {
    pointOf.forEach((k, n) => {
      const [x, y] = k.split(',').map(Number), f = offset([x, y]);
      const e = map.netOfPoint[f[0] + ',' + f[1]];
      if (e === undefined || e === 0) return;
      const s = base(`V(${map.netNames[e]})`);
      if (s) volts[n] = s.values;
    });
    d.parts.forEach((p, i) => {
      const s = base(p.pins.length === 2 ? `I(${prefix}${p.id})` : `I(${prefix}${p.id}.`) ?? (prefix ? base(p.pins.length === 2 ? `I(${p.id})` : `I(${p.id}.`) : undefined);
      if (s) amps[i] = s.values;
    });
  }
  // the probes' own series (a run that kept only the probes): a probe at a point of the net, or on the part
  for (const p of [...d.probes, ...extraProbes.peek().filter(q => !d.probes.some(o => o.label === q.label))]) {
    const col = byLabel.get(p.label);
    if (!col) continue;
    if (p.kind === 'i' && p.part) { const i = d.parts.findIndex(q => q.id === p.part); if (i >= 0 && !amps[i]) amps[i] = col; }
    else if (p.kind === 'v' && p.at) {
      const at = d.probes.includes(p) ? p.at : toView(p.at);
      const n = topo.netOf.get(pkey(at[0], at[1]));
      if (n !== undefined && !volts[n]) volts[n] = col;
    }
  }
  // columns of a peak-detect copy are on its own time axis
  const allT = r.waves.allT, fromAll = allT ? new Set<ArrayLike<number>>([...volts, ...amps].filter((c): c is ArrayLike<number> => !!c && !byLabelHas(c))) : null;
  function byLabelHas(c: ArrayLike<number>) { for (const v of byLabel.values()) if (v === c) return true; return false; }
  return { nNets: topo.nNets, hasGround: topo.hasGround, netOf: topo.netOf, pins: d.parts.map(p => p.pins.length), silent: d.parts.map(p => p.type === 'gnd'), voltage: n => volts[n] ?? null, current: i => amps[i] ?? null,
    ...(fromAll ? { xOf: (c: ArrayLike<number>) => (fromAll.has(c) ? allT : undefined) } : {}) };
}

let cache: { r: Tran; d: unknown; topo: unknown; extra: unknown; src: FrameSource } | null = null;
let gen = 0;

function clear() { gen++; if (readoutOverride.peek()) readoutOverride.value = null; if (tranReadoutInfo.peek()) tranReadoutInfo.value = null; }

async function apply(r: Tran, t: number) {
  const d = doc.peek(), topo = topology.peek(), extra = extraProbes.peek();
  let c = cache;
  if (!c || c.r !== r || c.d !== d || c.topo !== topo || c.extra !== extra) {
    const mine = ++gen;
    const map = await analysisNetMap().catch(() => null);
    if (mine !== gen) return;
    c = cache = { r, d, topo, extra, src: sourceOf(r, map) };
  }
  const out = frameAt(c.src, r.waves.t, t);
  readoutOverride.value = out.frame;
  tranReadoutInfo.value = { t, nets: out.nets, netsSaved: out.netsSaved, parts: out.parts, partsSaved: out.partsSaved };
}

/** The parts and wires are what the run used. An edit makes new arrays (deleting a probe too), so equal arrays are not
 *  assumed: a changed pair is compared by content once. */
let sameMemo: { lp: unknown; lw: unknown; rp: unknown; rw: unknown; same: boolean } | null = null;
export function sameCircuit(lr: { parts?: unknown; wires?: unknown }, rt: { parts: unknown; wires: unknown }): boolean {
  if (lr.parts === rt.parts && lr.wires === rt.wires) return true;
  const m = sameMemo;
  if (m && m.lp === lr.parts && m.lw === lr.wires && m.rp === rt.parts && m.rw === rt.wires) return m.same;
  const same = JSON.stringify([lr.parts, lr.wires]) === JSON.stringify([rt.parts, rt.wires]);
  sameMemo = { lp: lr.parts, lw: lr.wires, rp: rt.parts, rw: rt.wires, same };
  return same;
}

effect(() => {
  const r = analysisResult.value, t = anPlayhead.value, mode = viewMode.value, out = analysisOut.value;
  const rt = root.value, lr = lastRun.value;
  doc.value; topology.value; sheetPath.value; extraProbes.value;
  const seen = mode === 'analysis' || mode === 'split' || !!out;
  const edited = !!lr && !sameCircuit(lr, rt);
  if (!r || r.kind !== 'tran' || t === null || !seen || edited || r.waves.t.length < 2) { untracked(clear); return; }
  untracked(() => { void apply(r, t); });
});
