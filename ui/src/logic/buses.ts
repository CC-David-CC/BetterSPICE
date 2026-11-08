// Bus grouping for the logic analyser: several 1-bit channels read as one number. Pure (edges in, edges out).
import type { Edges } from './decoders';

/** The edges of a bus whose bit k is channel `bits[k]` (bit 0 is the least significant). The value is NaN while any bit is
 *  unknown. Edges at the same instant are applied together, so a counter that changes two bits at once passes through no
 *  false intermediate value. */
export function mergeBus(bits: Edges[]): { t: number[]; v: number[]; base: number } {
  const n = bits.length;
  const cur = bits.map(b => (Number.isNaN(b.base) ? NaN : b.base >= 1 ? 1 : 0));
  const val = () => { let s = 0; for (let k = 0; k < n; k++) { if (Number.isNaN(cur[k])) return NaN; s += cur[k] * 2 ** k; } return s; };
  const base = val();
  const idx = new Array<number>(n).fill(0);
  const t: number[] = [], v: number[] = [];
  let last = base;
  for (;;) {
    let next = Infinity;
    for (let k = 0; k < n; k++) if (idx[k] < bits[k].t.length) next = Math.min(next, Number(bits[k].t[idx[k]]));
    if (next === Infinity) break;
    for (let k = 0; k < n; k++) {
      while (idx[k] < bits[k].t.length && Number(bits[k].t[idx[k]]) <= next) { const x = Number(bits[k].v[idx[k]]); cur[k] = Number.isNaN(x) ? NaN : x >= 1 ? 1 : 0; idx[k]++; }
    }
    const nv = val();
    if (!Object.is(nv, last)) { t.push(next); v.push(nv); last = nv; }
  }
  return { t, v, base };
}

/** A bus value as text in a display format. 'ascii' shows the character for 7 and 8 bit buses. */
export function fmtBus(v: number, width: number, f: 'hex' | 'dec' | 'bin' | 'ascii'): string {
  if (!Number.isFinite(v)) return 'X';
  if (width === 1) return String(v);
  if (f === 'dec') return String(v);
  if (f === 'bin') return v.toString(2).padStart(width, '0');
  if (f === 'ascii') return v >= 0x20 && v < 0x7f ? `'${String.fromCharCode(v)}'` : '0x' + v.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
  return '0x' + v.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
}
