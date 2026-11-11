// The ngspice deck's names of nets and parts, and the lookup of a result's series by them (bs-engine export.rs). No
// engine imports: the tests load it in plain node (ui/tests/spice-elems.test.mjs).
import type { BscDoc, BscProbe } from '@/engine/types';
import type { NetMap } from './tranCore';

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

/** Each part's element name in the deck, for the parts with a branch current: as `spiceElem`, but a part whose name an
 *  earlier part has goes under `<id>_2`, `<id>_3` ... (bs-engine export.rs `spice_ids`: `R1` / `r1`, `S1/R1` / `S1_R1`). */
export function spiceElems(parts: readonly { id: string; type: string }[]): Map<string, string> {
  const taken = new Set<string>(), out = new Map<string, string>();
  for (const p of parts) {
    let e = spiceElem(p.id, p.type);
    for (let k = 2; e && taken.has(e); k++) e = spiceElem(`${p.id}_${k}`, p.type);
    if (e) { taken.add(e); out.set(p.id, e); }
  }
  return out;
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
    for (const [id, e] of spiceElems(d?.parts ?? [])) if (!alias.has(up(`I(${id})`))) alias.set(up(`I(${id})`), `I(${e})`);
    return alias;
  };
  // a part the deck renamed: `I(r1)` beside an `I(R1)` is `I(R1_2)`, and the case-insensitive match would be the other part
  let moved: Map<string, string> | null = null;
  const renamed = () => {
    if (moved) return moved;
    moved = new Map();
    const parts = d?.parts ?? [], elems = spiceElems(parts);
    for (const p of parts) { const e = elems.get(p.id); if (e && e !== spiceElem(p.id, p.type)) moved.set(`I(${p.id})`, up(`I(${e})`)); }
    return moved;
  };
  return (name: string) => {
    if (name.endsWith('.')) {
      const u = up(name);
      // the native operating point lists a multi-pin part's pin 0 current as I(part)
      return series.find(s => s.name.startsWith(name)) ?? series.find(s => up(s.name).startsWith(u)) ?? loose.get(up(name.slice(0, -1) + ')'));
    }
    const own = exact.get(name) ?? loose.get(renamed().get(name) ?? '');
    if (own) return own;
    const hit = loose.get(up(name));
    if (hit) return hit;
    const a = aliases().get(up(name));
    return a ? loose.get(a) : undefined;
  };
}

/** The ngspice result names the probes read (`V(N_4_2)`, `I(RLOAD)`): what a long accurate-mode run keeps when it
 *  cannot keep everything (bs_models::accurate::save_for_run). */
export function probeVectors(probes: BscProbe[], d: BscDoc, map: NetMap | null): string[] {
  const sp = map ? spiceNetNames(map.netNames) : [];
  const v = (at?: [number, number]) => { const k = at && map ? map.netOfPoint[at[0] + ',' + at[1]] : undefined; return k ? `V(${sp[k]})` : null; };
  const out: string[] = [];
  const elems = spiceElems(d.parts);
  for (const p of probes) {
    if (p.kind === 'i') {
      // a pin of a multi-pin part by its number from 1: the run taps that pin (bs_models::accurate::pin_taps)
      const part = p.part ? d.parts.find(q => q.id === p.part) : undefined;
      const k = typeof p.pin === 'number' && Number.isInteger(p.pin) && p.pin >= 0 ? p.pin : 0;
      if (part && part.pins.length > 2) { const n = `I(${part.id}.${k + 1})`; if (!out.includes(n)) out.push(n); continue; }
      const e = p.part && elems.get(p.part); if (e) out.push(`I(${e})`); continue;
    }
    for (const n of [v(p.at), p.kind === 'vd' ? v(p.ref) : null]) if (n && !out.includes(n)) out.push(n);
  }
  return out;
}
