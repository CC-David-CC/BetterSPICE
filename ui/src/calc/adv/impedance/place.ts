// Impedance Advanced view: the lines it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import { C0, eng, n3 } from '../pcbphys';
import { lineTestOps } from '../pcbplace';
import type { VRow } from '../pcbui';
import { isDiff, isMs, engineLine, engineLossDb, type ZResult } from './model';

/** the tline part this calculator's geometry becomes. The engine has the single-ended microstrip, stripline and CPW with
 *  ground variants. A buried microstrip has none, and a pair is placed as its odd mode: both are the ideal variant with the
 *  calculator's Z0 and delay. */
export function lineSpec(r: ZResult) {
  const p = r.p, q = engineLine(p), diff = isDiff(p.type);
  const z0 = q.zm, td = Math.sqrt(q.ee) / C0 * p.len;
  const geom: Record<string, string> = { micro: 'microstrip', strip: 'stripline', cpwg: 'cpwg' };
  if (!diff && geom[p.type]) {
    const gp: Record<string, number> = { w: p.w, h: p.h, t: p.t, er: p.er, tand: p.tand, len: p.len, floss: p.f };
    if (p.type === 'cpwg') gp.s = p.s;
    return { variant: geom[p.type], p: gp, z0, td, ideal: false };
  }
  return { variant: 'ideal', p: { z0, td } as Record<string, number>, z0, td, ideal: true };
}
/** step from 50 ohm into the open line: the first plateau at the input is Z0 / (50 + Z0). The line is placed without copper and
 *  dielectric loss, so the plateau is the impedance alone (the AC test shows the loss). */
export function tdrOps(r: ZResult, at: [number, number]): EditOp[] {
  const ls = lineSpec(r);
  return lineTestOps(at, { src: { type: 'vpulse', p: { v1: 0, v2: 1, rise: ls.td / 20, fall: ls.td / 20, width: 20 * ls.td, period: 50 * ls.td } }, rs: 50, rl: 1e6, tl: { variant: ls.variant, p: ls.ideal ? ls.p : { ...ls.p, tand: 0, rho: 1e-10 } } });
}
/** matched source and load, AC at the signal frequency: the loss */
export function lineAcOps(r: ZResult, at: [number, number]): EditOp[] {
  const ls = lineSpec(r);
  return lineTestOps(at, { src: { type: 'vsin', p: { amp: 1, freq: r.p.f } }, rs: ls.z0, rl: ls.z0, tl: { variant: ls.variant, p: ls.p } });
}
/** set the selected tline parts to this geometry */
export function applyOps(r: ZResult, sel: { id: string; type: string }[]): EditOp[] {
  const ls = lineSpec(r);
  return sel.filter(e => e.type === 'tline').flatMap(e => [{ op: 'set', id: e.id, key: 'variant', value: ls.variant } as EditOp, ...Object.entries(ls.p).map(([k, v]) => ({ op: 'set', id: e.id, key: k, value: v }) as EditOp)]);
}
/** what a TDR step shows on the first plateau for a line of impedance z */
export const tdrPlateau = (z: number) => z / (50 + z);

export function zVerify(r: ZResult): VRow[] {
  const p = r.p, q = engineLine(p), dbEng = engineLossDb(p);
  const tpdE = Math.sqrt(q.ee) / C0;
  if (p.type === 'emb') {
    return [
      { check: 'Z0 (TDR step)', calc: `${n3(r.z0.z, 4)} Ω`, sim: `${n3(r.z0.z, 4)} Ω`, st: 'ok', how: 'No buried variant in the engine. Placed as the ideal variant with this Z0' },
      { check: 'Delay over the length', calc: eng(r.tpd * p.len, 's'), sim: eng(r.tpd * p.len, 's'), st: 'ok', how: 'Ideal variant, td from the calculator' },
      { check: `Loss at ${eng(p.f, 'Hz')} (S21)`, calc: `${(r.zf.db * p.len).toFixed(2)} dB`, sim: `${(r.zf.db * p.len).toFixed(2)} dB`, st: 'ok', how: 'Ideal variant with r and g per metre at this frequency. Exact at f only' },
    ];
  }
  return [
    { check: r.d ? 'Zdiff (TDR, odd mode × 2)' : 'Z0 (TDR step)', calc: `${n3(r.z0.z, 4)} Ω`, sim: `${n3(q.z, 4)} Ω`, st: Math.abs(q.z / r.z0.z - 1) < 0.03 ? 'ok' : 'warn', how: `No ${isMs(p.type) ? 'mask or ' : ''}etch in the tline geometry: ${n3(q.z - r.z0.z, 2)} Ω` },
    { check: 'Delay over the length', calc: eng(r.tpd * p.len, 's'), sim: eng(tpdE * p.len, 's'), st: Math.abs(tpdE / r.tpd - 1) < 0.03 ? 'ok' : 'warn', how: `Transient arrival time. The engine uses one εr (${p.er}), the calculator uses εeff at ${eng(p.f, 'Hz')}` },
    { check: `Loss at ${eng(p.f, 'Hz')} (S21)`, calc: `${(r.zf.db * p.len).toFixed(2)} dB`, sim: `${dbEng.toFixed(2)} dB`, st: Math.abs(dbEng / (r.zf.db * p.len) - 1) < 0.1 ? 'ok' : 'warn', how: 'AC of the tline with tand and floss = f. No roughness and no εr(f), so it reads lower' },
  ];
}
