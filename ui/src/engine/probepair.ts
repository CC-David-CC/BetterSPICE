// One probe, a chosen quantity: voltage, current or both. A "both" probe is stored as two ordinary probes (a voltage
// probe and a current probe) that share a `pair` id, so every consumer (the live scope, the analyses, the MCP tools,
// older builds) sees the same two probes it always has, and an old build opens a new file with at least the voltage and
// the current. The first of the two in the list is the primary: it carries the tag on the canvas and the tag choice.
// Fields added to a probe (all optional, ignored by older builds):
//   pair     id shared by the voltage and the current probe of one probe
//   tagShow  on the primary: which of the pair the tag reads, 'v' | 'i' | 'vi' (default both)
//   noScope  on a member: it is measured (analyses use it) but not drawn on the live scope
import type { BscDoc, BscProbe, Pt } from './types';
import { probePin } from './probe';

export type Quantity = 'v' | 'i' | 'vi';
const isI = (p: BscProbe) => p.kind === 'i';
type NetOf = (pt: Pt) => number | undefined;

/** The other member of a probe's pair, if it has one. */
export function companion(probes: readonly BscProbe[], p: BscProbe): BscProbe | undefined {
  const id = p.pair;
  return typeof id === 'string' && id ? probes.find(q => q !== p && q.pair === id && isI(q) !== isI(p)) : undefined;
}
/** What one probe measures: its own quantity, both when it has a companion. */
export function quantityOf(probes: readonly BscProbe[], p: BscProbe): Quantity {
  return companion(probes, p) ? 'vi' : isI(p) ? 'i' : 'v';
}
/** The member that carries the tag: the first of its pair in the list (a probe without a pair is its own primary). */
export function isPrimary(probes: readonly BscProbe[], p: BscProbe): boolean {
  const c = companion(probes, p);
  return !c || probes.indexOf(p) < probes.indexOf(c);
}
/** The probes whose values the tag of primary `p` reads, voltage first. */
export function tagMembers(probes: readonly BscProbe[], p: BscProbe): BscProbe[] {
  const c = companion(probes, p);
  const all = c ? [p, c].sort((a, b) => Number(isI(a)) - Number(isI(b))) : [p];
  const want = p.tagShow === 'v' ? all.filter(q => !isI(q)) : p.tagShow === 'i' ? all.filter(isI) : all;
  return want.length ? want : all;
}
/** The probes the live scope draws (a member marked noScope is measured but not drawn). */
export const onScope = (p: BscProbe) => p.noScope !== true;

export type CurrentOffer = { part: string } | { why: string };
/** The part whose current a probe at grid point `at` can show: a pin of a two-pin part, or a net with exactly two pins
 *  where one is such a part. `netOf` maps a grid point to its net. Else the reason there is no single current path. */
export function currentOffer(d: BscDoc, netOf: NetOf, at: Pt): CurrentOffer {
  const two = (p: BscDoc['parts'][number]) => p.pins.length === 2 && p.type !== 'gnd';
  const hit = d.parts.find(p => two(p) && p.pins.some(q => q[0] === at[0] && q[1] === at[1]));
  if (hit) return { part: hit.id };
  const n = netOf(at);
  if (n === undefined) return { why: 'There is no wire or pin here to measure a current in.' };
  const pins: BscDoc['parts'][number][] = [];
  for (const p of d.parts) if (p.type !== 'gnd') for (const q of p.pins) if (netOf(q) === n) pins.push(p);
  if (pins.length === 2) { const m = pins.find(two); if (m) return { part: m.id }; }
  return { why: pins.length < 2 ? 'Only one part pin is on this net, so no current flows here.' : `${pins.length} part pins meet on this net, so there is no single current path. Probe a part pin to get its current.` };
}

/** The point a probe measures its voltage at, and the part whose current it can measure. */
function endpoints(d: BscDoc, p: BscProbe, netOf: NetOf): { at?: Pt; part?: string; why?: string } {
  if (p.kind === 'vd') return { at: p.at, why: 'A difference probe measures voltage only.' };
  // a part's physical quantity is neither a voltage nor a current: nothing to switch it to
  if (p.kind === 'q') return { why: 'This probe shows a physical quantity of its part.' };
  if (isI(p)) { const part = d.parts.find(q => q.id === p.part); return { at: part?.pins[probePin(p)] ?? part?.pins[0], part: p.part }; } // (the pin the current is read at: its voltage is that pin's)
  if (!p.at) return { why: 'This probe has no point.' };
  const o = currentOffer(d, netOf, p.at);
  return 'part' in o ? { at: p.at, part: o.part } : { at: p.at, why: o.why };
}

/** What a probe can be switched to: voltage, current, and the reason when current is not offered. */
export function offerFor(d: BscDoc, p: BscProbe, netOf: NetOf): { v: boolean; i: boolean; why: string } {
  const e = endpoints(d, p, netOf);
  return { v: !!e.at, i: !!e.part, why: e.part ? '' : e.why ?? 'No single current path here.' };
}

/** Ops that make probe `p` measure quantity `q`. `voltageLabel(at)` names a new voltage probe, `newPair()` makes a pair id.
 *  The reason, instead of ops, when the point has no single current path. */
export function quantityOps(d: BscDoc, p: BscProbe, q: Quantity, netOf: NetOf, voltageLabel: (at: Pt, part?: string) => string, newPair: () => string): { ops: any[] } | { why: string } {
  const probes = d.probes;
  if (q === quantityOf(probes, p)) return { ops: [] };
  const e = endpoints(d, p, netOf);
  const wantV = q !== 'i', wantI = q !== 'v';
  if (wantI && !e.part) return { why: e.why ?? 'No single current path here.' };
  if (wantV && !e.at) return { why: 'No point to measure a voltage at.' };
  const id = (x: BscProbe) => 'p:' + x.label;
  const comp = companion(probes, p);
  const members = comp ? [p, comp] : [p];
  const hasV = members.some(m => !isI(m)), hasI = members.some(isI);
  const pair = wantV && wantI ? (p.pair || newPair()) : '';
  const scope = p.scope;
  const move: Record<string, unknown> = { ...(p.value === true ? { value: true } : {}), ...(Array.isArray(p.tag) ? { tag: p.tag } : {}) };
  const add: BscProbe[] = [];
  if (wantV && !hasV) add.push({ label: voltageLabel(e.at!, e.part), kind: 'v', at: e.at, ...(scope !== undefined ? { scope } : {}) });
  if (wantI && !hasI) add.push({ label: `I ${e.part}`, kind: 'i', part: e.part, ...(scope !== undefined ? { scope } : {}) });
  const drop = members.filter(m => (isI(m) ? !wantI : !wantV));
  const keep = members.filter(m => !drop.includes(m));
  const ops: any[] = [];
  // a probe that has nothing left to carry its tag passes it to the new one
  add.forEach((s, k) => ops.push({ op: 'probe', probe: { ...s, ...(pair ? { pair } : {}), ...(!keep.length && k === 0 ? move : {}) } }));
  for (const k of keep) {
    if (pair && k.pair !== pair) ops.push({ op: 'set', id: id(k), key: 'pair', value: pair });
    if (!pair) for (const key of ['pair', 'noScope', 'tagShow']) if (k[key] !== undefined) ops.push({ op: 'set', id: id(k), key, value: undefined });
  }
  if (drop.includes(p) && keep.length) for (const [k, v] of Object.entries(move)) ops.push({ op: 'set', id: id(keep[0]), key: k, value: v });
  if (drop.length) ops.push({ op: 'del', ids: drop.map(id) });
  return { ops };
}

/** Ops for the scope choice of a probe: which members the live scope draws. */
export function scopeOps(probes: readonly BscProbe[], p: BscProbe, q: Quantity): any[] {
  const c = companion(probes, p), ms = c ? [p, c] : [p];
  return ms.map(m => ({ op: 'set', id: 'p:' + m.label, key: 'noScope', value: (isI(m) ? q === 'v' : q === 'i') ? true : undefined }));
}
export function scopeChoice(probes: readonly BscProbe[], p: BscProbe): Quantity {
  const c = companion(probes, p), ms = c ? [p, c] : [p];
  const shown = ms.filter(onScope);
  const v = shown.some(m => !isI(m)), i = shown.some(isI);
  return v && i ? 'vi' : i ? 'i' : 'v';
}

/** The probe to keep selected after probe `p` was switched to another quantity (`before`, `after`: the probe lists around the
 *  change): `p` itself when it is still there, else the member of its pair that is left, else the probe the change added. Null:
 *  none (the probe was deleted). Voltage to current removes the voltage probe the user had selected; the choice must not
 *  lose the selection with it. */
export function selectionAfter(before: readonly BscProbe[], after: readonly BscProbe[], p: BscProbe): string | null {
  if (after.some(q => q.label === p.label)) return 'p:' + p.label;
  const comp = companion(before, p), had = new Set(before.map(q => q.label));
  const now = after.find(q => (comp && q.label === comp.label) || !had.has(q.label));
  return now ? 'p:' + now.label : null;
}
