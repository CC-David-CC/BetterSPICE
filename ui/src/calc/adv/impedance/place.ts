// Impedance Advanced view: the lines it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import { C0, eng, n3 } from '../pcbphys';
import { lineTestOps, p6, HALF_DB } from '../pcbplace';
import type { CalcOpen } from '../../types';
import type { VRow } from '../pcbui';
import { isDiff, isMs, engineLine, engineLossDb, type ZResult } from './model';

/** the tline part this calculator's geometry becomes. The engine has the single-ended microstrip, stripline and CPW with
 *  ground variants. A buried microstrip has none, and a pair is placed as its odd mode: both are the ideal variant. The buried line
 *  takes the calculator's Z0, delay and loss, the pair the engine's odd mode, delay and loss. `rLoss` (Ω per metre of the 1 m ideal line)
 *  makes the AC test lose what the structure loses at the signal frequency (the TDR places the line without it). */
export function lineSpec(r: ZResult) {
  const p = r.p, q = engineLine(p), diff = isDiff(p.type);
  const emb = p.type === 'emb';
  const z0 = emb ? r.z0.z : q.zm, td = emb ? r.tpd * p.len : Math.sqrt(q.ee) / C0 * p.len;
  const geom: Record<string, string> = { micro: 'microstrip', strip: 'stripline', cpwg: 'cpwg' };
  if (!diff && geom[p.type]) {
    const gp: Record<string, number> = { w: p.w, h: p.h, t: p.t, er: p.er, tand: p.tand, len: p.len, floss: p.f };
    if (p.type === 'cpwg') gp.s = p.s;
    return { variant: geom[p.type], p: gp, z0, td, ideal: false };
  }
  const lossDb = emb ? r.zf.db * p.len : engineLossDb(p);
  return { variant: 'ideal', p: { z0, td } as Record<string, number>, z0, td, ideal: true, rLoss: 2 * z0 * lossDb / 8.686 };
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
  return lineTestOps(at, { src: { type: 'vsin', p: { amp: 1, freq: r.p.f } }, rs: ls.z0, rl: ls.z0, tl: { variant: ls.variant, p: ls.ideal ? { ...ls.p, len: 1, r: +ls.rLoss!.toPrecision(8) } : ls.p } });
}
/** set the selected tline parts to this geometry */
export function applyOps(r: ZResult, sel: { id: string; type: string }[]): EditOp[] {
  const ls = lineSpec(r);
  return sel.filter(e => e.type === 'tline').flatMap(e => [{ op: 'set', id: e.id, key: 'variant', value: ls.variant } as EditOp, ...Object.entries(ls.p).map(([k, v]) => ({ op: 'set', id: e.id, key: k, value: v }) as EditOp)]);
}
/** what a TDR step shows on the first plateau for a line of impedance z */
export const tdrPlateau = (z: number) => z / (50 + z);

/** the TDR run: the first plateau at the input is Z0 / (50 + Z0) of the placed line (a pair: its odd mode, half of Zdiff), between the calculator's Z0 and
 *  the engine's (the Verify row warns beyond 3 %), 1.5 % around both. The open far end is still 0 before the delay and twice the plateau after it. */
export function tdrOpen(r: ZResult): CalcOpen {
  const p = r.p, ls = lineSpec(r), td = ls.td, zc = r.d ? r.z0.z / 2 : r.z0.z, z = ls.z0, tc = r.tpd * p.len;
  const zlo = Math.min(zc, z) * 0.985, zhi = Math.max(zc, z) * 1.015, tmin = Math.min(tc, td), tmax = Math.max(tc, td);
  return {
    view: 'split',
    analysis: { kind: 'tran', args: { stop: p6(6 * r.tpd * p.len), maxStep: p6(r.tpd * p.len / 100) } },
    measurements: [
      { name: 'Z0 plateau at the input', kind: 'at', signal: 'V(IN)', args: { at: p6(0.6 * td) }, min: p6(tdrPlateau(zlo)), max: p6(tdrPlateau(zhi)) },
      { name: 'Far end before the delay', kind: 'at', signal: 'V(OUT)', args: { at: p6(0.9 * tmin) }, min: -0.02, max: 0.02 },
      { name: 'Far end after the delay', kind: 'at', signal: 'V(OUT)', args: { at: p6(1.4 * tmax) }, min: p6(2 * tdrPlateau(zlo)), max: p6(2 * tdrPlateau(zhi)) },
    ],
    note: `Placed the TDR test and ran the transient. The input plateau must read ${tdrPlateau(zc).toFixed(3)} V for ${zc.toFixed(1)} Ω and the far end must rise after ${eng(tc, 's')}.`,
  };
}
/** the AC run: matched at the line's own Z0, the loss at the signal frequency between the calculator's and the engine's (no roughness, one εr: it reads
 *  lower), 8 % and 0.01 dB around both */
export function lineAcOpen(r: ZResult): CalcOpen {
  const p = r.p, loss = r.zf.db * p.len, le = p.type === 'emb' ? loss : engineLossDb(p), lo = Math.min(loss, le), hi = Math.max(loss, le);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: p6(p.f / 100), fStop: p6(p.f * 4), ppd: 20 } },
    measurements: [{ name: `Line loss at ${eng(p.f, 'Hz')}`, kind: 'gain', signal: 'V(OUT)', args: { at: p6(p.f) }, min: p6(HALF_DB - hi * 1.08 - 0.01), max: p6(HALF_DB - lo * 0.92 + 0.01) }],
    note: `Placed the line and ran the AC analysis. V(OUT) must read ${(HALF_DB - loss).toFixed(3)} dB at ${eng(p.f, 'Hz')}: half the source less the calculator's ${loss.toFixed(3)} dB.`,
  };
}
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
