// User-facing net names, one rule everywhere (hover cards, probe labels, diagnostics, OP table, analysis legends):
// the label / flag name when the net has one, else the net of its first part pin ("net at C1 pin 2"), else N<n>.
// The netlister's internal name for unnamed nets ("N@24,2", "S1/N@3,4") is never shown as such.
import type { BscDoc, BscPart, Pt } from '../engine/types';
import { pkey, gndDomain } from '../engine/types';
import { buildTopology, type Topology } from '../engine/topology';
import { dcGroups } from '../engine/js/devices';
import { resolvePath } from './flatten';
import { CATALOG } from './symbols/catalog';

const topoCache = new WeakMap<BscDoc, Topology>();
const topoOf = (d: BscDoc) => { let t = topoCache.get(d); if (!t) topoCache.set(d, t = buildTopology(d)); return t; };

/** Name of net `n` of a sheet: "VOUT", "GND", "net at C1 pin 2" or "N5" (`prefix` = instance path "S1/" of the sheet). */
export function netName(topo: Topology, n: number | undefined, prefix = ''): string {
  if (n === undefined || n < 0) return 'unconnected point';
  const nm = topo.netNames.get(n);
  if (nm) return nm;
  if (n === 0 && topo.hasGround) return 'GND';
  const m = topo.netMembers[n]?.[0];
  return m ? `net at ${prefix}${m}` : `N${n}`;
}

/** The same name without "net at", for short labels: probe and trace names ("V C1 pin 2"), menu heads. */
export function netShortName(topo: Topology, n: number | undefined, prefix = ''): string {
  return netName(topo, n, prefix).replace(/^net at /, '');
}

/** Name of the net at grid point (x, y) of document `d`. */
export function netNameAt(d: BscDoc, x: number, y: number, prefix = ''): string {
  const t = topoOf(d);
  return netName(t, t.netOf.get(pkey(x, y)), prefix);
}

/**
 * Text with the netlister's names of unnamed nets rewritten to user-facing ones: "Net N@24,2 floats" -> "Net net at C1
 * pin 2 floats" reads badly, so the whole "net N@…" becomes "the net at C1 pin 2"; "V(N@4,2)" -> "V(C1 pin 2)".
 * Names of sheets that cannot be resolved stay as they are. `root` is the whole hierarchy.
 */
export function prettyNetText(text: string, root: BscDoc): string {
  if (!text || !text.includes('N@')) return text;
  const name = (prefix: string, x: number, y: number): string | null => {
    const ids = prefix.split('/').filter(Boolean);
    const d = ids.length ? resolvePath(root, ids.map(id => ({ id, name: id }))) : root;
    if (!d) return null;
    const t = topoOf(d), n = t.netOf.get(pkey(x, y));
    return n === undefined ? null : netName(t, n, prefix);
  };
  return text
    .replace(/\b([Nn])et ((?:[\w.-]+\/)*)N@(-?\d+),(-?\d+)/g, (m, c, p, x, y) => {
      const nm = name(p, +x, +y);
      return !nm ? m : nm.startsWith('net at ') ? `${c === 'N' ? 'The' : 'the'} ${nm}` : `${c}et ${nm}`;
    })
    .replace(/((?:[\w.-]+\/)*)N@(-?\d+),(-?\d+)/g, (m, p, x, y) => name(p, +x, +y)?.replace(/^net at /, '') ?? m);
}

/** Parts whose two sides are galvanically apart: input pins left of the symbol's origin, output pins right of it. */
const SPLIT = new Set(['opto', 'ssr', 'relay', 'relay_latch', 'xfmr_multi']);
/** Pin groups of a part that conduct at DC, for finding a net's ground domain (isolating parts keep their sides apart). */
function conductGroups(p: BscPart): number[][] {
  const info = CATALOG[p.type];
  if (info && SPLIT.has(p.type) && !(p as any).symbol) {
    const local = info.pins(p.variant, p.p);
    if (local.length === p.pins.length) return [local.flatMap((q, i) => (q[0] < 0 ? [i] : [])), local.flatMap((q, i) => (q[0] >= 0 ? [i] : []))];
  }
  // the isolated DC/DC (4 pins) and isolated gate driver (6 pins): input side and output side
  if (p.type === 'reg' && p.pins.length === 4 && !(p as any).symbol) return [[0, 2], [1, 3]];
  if (p.type === 'gatedrv' && p.variant === 'isolated' && p.pins.length === 6 && !(p as any).symbol) return [[0, 1, 2], [3, 4, 5]];
  if (info && p.type === 'isolator') {
    const side2 = info.pinNames(p.variant, p.p).map(n => /2$|^OUT/i.test(n));
    if (side2.length === p.pins.length) return [side2.flatMap((b, i) => (b ? [] : [i])), side2.flatMap((b, i) => (b ? [i] : []))];
  }
  return dcGroups(p).map(g => g.filter(i => i >= 0));
}

/** The isolated ground domain net `n` lives in: its DC-connected group (wires and conducting parts; capacitors,
 *  transformers, optocouplers, relays and isolators keep their sides apart) holds a ground symbol of that domain and not
 *  the main ground. Null for the main ground side, the domain's own net and a net in no domain. */
export function netGroundDomain(d: BscDoc, topo: Topology, n: number): { name: string; at: Pt } | null {
  const up = Array.from({ length: topo.nNets }, (_, i) => i);
  const find = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  d.parts.forEach((p, i) => { for (const g of conductGroups(p)) for (let k = 1; k < g.length; k++) { const a = topo.pinNets[i]?.[g[0]], b = topo.pinNets[i]?.[g[k]]; if (a !== undefined && b !== undefined) up[find(a)] = find(b); } });
  const r = find(n);
  if (topo.hasGround && find(0) === r) return null;
  for (let i = 0; i < d.parts.length; i++) {
    const p = d.parts[i], dom = p.type === 'gnd' && p.pins.length ? gndDomain(p.p) : '', gn = topo.pinNets[i]?.[0];
    if (dom && gn !== undefined && gn !== n && find(gn) === r) return { name: dom, at: [p.pins[0][0], p.pins[0][1]] };
  }
  return null;
}
