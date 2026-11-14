// A wire drawn by hand goes exactly where the user drew it and may join nets they did not name. The ops accept it (the
// user meant it); this says which named nets became one, so the editor can show it. Pure functions: tests load them in node.
import type { BscDoc, Pt } from '../engine/types';
import { pkey, gndDomain } from '../engine/types';
import { buildTopology } from '../engine/topology';
import type { Op } from './docops';

/** The op of a wire the user drew: straight, or the L the mouse chose (`via`), exactly there. No `avoid`: the wire
 *  is not re-routed around other pins and not tied by net labels (agents and automatic re-routes use `avoid`). */
export function drawnWireOp(a: Pt, b: Pt, via?: 'hv' | 'vh' | null): Op {
  return { op: 'wire', a, b, via: via || 'hv' };
}

/** Every name on a net of `d`: label, global, port, power flag and isolated ground names, keyed by net id. */
function namesByNet(d: BscDoc): Map<number, Set<string>> {
  const topo = buildTopology(d), out = new Map<number, Set<string>>();
  const add = (at: Pt, name: string) => {
    const n = topo.netOf.get(pkey(at[0], at[1]));
    if (n === undefined || !name) return;
    let s = out.get(n); if (!s) out.set(n, s = new Set());
    s.add(name);
  };
  for (const l of d.labels) add(l.at, l.name);
  for (const g of d.globals || []) add(g.at, g.name);
  for (const p of d.ports || []) add(p.at, p.name);
  for (const p of d.power || []) add(p.at, p.net);
  for (const p of d.parts) if (p.type === 'gnd' && p.pins.length) add(p.pins[0], gndDomain(p.p) || 'GND');
  return out;
}

/** Groups of names that sit on one net in `after` but were on different nets in `before` ("VIN" and "VOUT" after a wire
 *  joined them). Empty when the edit joined no two names. */
export function joinedNames(before: BscDoc, after: BscDoc): string[][] {
  const was = new Map<string, number>();
  for (const [n, set] of namesByNet(before)) for (const s of set) was.set(s, n);
  const out: string[][] = [];
  for (const set of namesByNet(after).values()) {
    if (set.size < 2) continue;
    const names = [...set].sort();
    const nets = new Set(names.map(s => was.get(s) ?? -1 - names.indexOf(s)));
    if (nets.size > 1) out.push(names);
  }
  return out;
}
