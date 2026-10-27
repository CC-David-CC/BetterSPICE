// User-facing net names, one rule everywhere (hover cards, probe labels, diagnostics, OP table, analysis legends):
// the label / flag name when the net has one, else the net of its first part pin ("net at C1 pin 2"), else N<n>.
// The netlister's internal name for unnamed nets ("N@24,2", "S1/N@3,4") is never shown as such.
import type { BscDoc } from '../engine/types';
import { pkey } from '../engine/types';
import { buildTopology, type Topology } from '../engine/topology';
import { resolvePath } from './flatten';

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
