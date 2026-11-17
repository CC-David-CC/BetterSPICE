// The libraries the two pickers rank: /catalog/picker/inductors.json and /catalog/picker/regulators.json (built from
// the model catalog by tools/, one row per part) when they are there, else the approved mockup's samples (data.ts).
// Loaded once, when a picker or the Inductor tab first needs them.
import type { Curve, LibInd, Mat, Reg } from './model';
import { plCurve, MAT } from './model';
import { SAMPLE_INDS, SAMPLE_REGS, SAMPLE_IND_STATS, SAMPLE_REG_STATS } from './data';

export interface Libs { inds: LibInd[]; regs: Reg[]; indStats: [string, string, string][]; regStats: [string, string][]; indFrom: 'catalog' | 'sample'; regFrom: 'catalog' | 'sample' }
const base = () => ((import.meta as any).env?.BASE_URL || '/').replace(/\/?$/, '/');
let cache: Libs | null = null, pending: Promise<Libs> | null = null;
const tag = (s: any): 'm' | 'd' | 'h' | 'a' => (s === 'm' || s === 'model' ? 'm' : s === 'd' || s === 'datasheet' ? 'd' : s === 'h' || s === 'header' ? 'h' : 'a');
const matOf = (core: any, shielded?: boolean): Mat => { const c = String(core ?? '').toLowerCase(); return /ferr/.test(c) ? 'ferrite' : /powder|iron|carbonyl/.test(c) ? 'powder' : c ? 'comp' : shielded === false ? 'ferrite' : 'comp'; };
const num = (x: any) => (typeof x === 'number' && isFinite(x) ? x : null);

/** one row of inductors.json (format in .claude/agent-reports/calc-081-build-brief.md) as a picker row */
export function indRow(o: any): LibInd | null {
  const L = num(o?.L);
  if (!L || !o.id) return null;
  const mat = matOf(o.core, o.shielded);
  // a rating whose drop is not stated (Murata's header Imax) is taken as a 30 % point and marked as an estimate
  const isats: { drop: number; a: number; src: any }[] = (Array.isArray(o.isat) ? o.isat : []).filter((x: any) => num(x?.a)).map((x: any) => (num(x.drop) ? x : { drop: 30, a: x.a, src: 'a' }));
  const i10 = isats.find(x => x.drop === 10)?.a, i30 = isats.find(x => x.drop === 30)?.a;
  let curve: Curve | null = null, ck: LibInd['ck'] = null;
  const cv = o.curve;
  if (cv && cv.kind === 'tanh' && num(cv.a)) { curve = { k: 'tanh', a: cv.a }; ck = 'model'; }
  else if (cv && Array.isArray(cv.pts) && cv.pts.length > 1) { curve = { k: 'pts', pts: cv.pts.map((p: any) => [+p[0], +p[1]] as [number, number]) }; ck = 'model'; }
  else if (i10 && i30 && i30 > i10) { const n = Math.log((0.3 / 0.7) / (0.1 / 0.9)) / Math.log(i30 / i10); curve = { k: 'pl', ik: i10 * Math.pow(9, 1 / n), n }; ck = 'ds'; }
  else if (isats.length) { const x = isats[0]; curve = plCurve(x.a, x.drop / 100, MAT[mat].n); ck = tag(x.src) === 'a' ? 'assume' : 'ds'; }
  // the rating shown: the 30 % point when there is one, else the first given (Vishay: the model's a at about 20 %)
  const shown = isats.find(x => x.drop === 30) ?? isats[0];
  const isat = cv?.kind === 'tanh' && num(cv.a) && !shown ? { v: +(0.962 * cv.a).toFixed(2), drop: 20, src: 'm' as const } : shown ? { v: shown.a, drop: shown.drop, src: tag(shown.src), ...(i10 && i30 ? { i10 } : {}) } : null;
  const irms = o.irms && num(o.irms.a) ? { v: o.irms.a, src: tag(o.irms.src) } : null;
  // a size the catalog does not hold is NaN (shown as ?, not filtered out)
  const size = [0, 1, 2].map(i => { const x = Array.isArray(o.size) ? num(o.size[i]) : null; return x && x > 0 ? x : NaN; }) as [number, number, number];
  const szSrc = o.sizeSrc === 'datasheet' || o.sizeSrc === 'd' ? 'd' : o.sizeSrc === 'model' || o.sizeSrc === 'm' ? 'm' : o.sizeSrc ? 'h' : 'a';
  const sim = o.sim === 'pspice' ? 'pspice' : o.sim === 'broken' ? 'broken' : 'ngspice';
  return {
    id: String(o.id), vendor: String(o.vendor ?? ''), fam: String(o.fam ?? ''), mpn: String(o.mpn ?? o.model ?? o.id), model: String(o.model ?? ''), lib: String(o.lib ?? ''),
    L, Lm: num(o.Lm) ?? L, tol: num(o.tol) ?? 20, dcr: num(o.dcr?.typ) ?? num(o.dcr?.max) ?? 0, dcrMax: num(o.dcr?.max), rp: num(o.rp) ?? undefined, cp: num(o.cp) ?? undefined, srf: num(o.srf) ?? undefined,
    sz: size, szSrc, szHow: o.sizeSrc === 'code' ? 'case code' : o.sizeSrc === 'description' ? 'description' : undefined, mat, curve, ck, isat, irms,
    sim, satModel: sim === 'pspice' || (cv?.kind === 'tanh') || (Array.isArray(cv?.pts) && o.sim !== 'pspice'), live: String(o.live ?? 'none'),
    liveHow: o.live === 'exact' ? 'the whole vendor network' : o.live === 'approx' ? 'an approximate equivalent' : 'no equivalent',
  };
}
/** one row of regulators.json as a picker row */
export function regRow(o: any): Reg | null {
  if (!o?.id || !o.mpn || !Array.isArray(o.vin)) return null;
  const fs: number[] = Array.isArray(o.fs) ? o.fs.filter((x: any) => num(x) !== null) : [];
  return {
    id: String(o.id), vendor: String(o.vendor ?? 'TI').replace(/^Texas Instruments$/, 'TI'), mpn: String(o.mpn).replace(/_TRANS$/i, ''), model: String(o.model ?? o.mpn), lib: String(o.lib ?? ''), st: o.sim === 'pspice' ? 'pspice' : o.sim === 'converted' ? 'converted' : o.sim === 'broken' ? 'broken' : 'works',
    topos: Array.isArray(o.topos) ? o.topos.map(String) : undefined,
    topo: String(o.topo ?? ''), kind: o.kind === 'ctrl' ? 'ctrl' : 'conv', sync: !!o.sync, vin: [num(o.vin[0]) ?? 0, num(o.vin[1]) ?? 0], vout: Array.isArray(o.vout) ? [num(o.vout[0]) ?? 0, num(o.vout[1]) ?? 1e9] : [0, 1e9],
    iout: num(o.iout), ilim: num(o.ilim), ilimProg: !!o.ilimProg,
    fs: o.fsFixed || (fs.length === 2 && fs[0] === fs[1]) ? [fs[fs.length - 1]] : fs.length ? fs : [0, 1e9],
    ctl: String(o.ctl ?? ''), rds: Array.isArray(o.rds) ? [num(o.rds[0]), num(o.rds[1])] : [null, null], comp: o.comp === 'int' ? 'int' : 'ext', ss: String(o.ss ?? 'n/s'), pkg: String(o.pkg ?? ''),
    vref: num(o.vref), vrefSrc: o.src?.vref ?? 'd', ton: num(o.ton), toff: num(o.toff), pins: Array.isArray(o.pins) ? o.pins.join(' ') : typeof o.pins === 'string' ? o.pins : undefined, pinList: Array.isArray(o.pins) ? o.pins.map(String) : typeof o.pins === 'string' ? o.pins.split(/\s+/) : undefined, src: o.src ?? undefined,
  };
}
async function getJson(name: string): Promise<any | null> {
  try { const r = await fetch(base() + 'catalog/picker/' + name); if (!r.ok) return null; const t = await r.text(); return t.trimStart().startsWith('{') ? JSON.parse(t) : null; } catch { return null; }
}
function count(rows: LibInd[]): [string, string, string][] {
  const by = new Map<string, number>();
  for (const q of rows) by.set(q.vendor, (by.get(q.vendor) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => [v, n.toLocaleString('en-US'), '']);
}
/** the libraries (loaded once) */
export function loadLibs(): Promise<Libs> {
  if (cache) return Promise.resolve(cache);
  pending ??= (async () => {
    const [ij, rj] = await Promise.all([getJson('inductors.json'), getJson('regulators.json')]);
    const inds = (Array.isArray(ij?.rows) ? ij.rows : []).map(indRow).filter(Boolean) as LibInd[];
    const regs = (Array.isArray(rj?.rows) ? rj.rows : []).map(regRow).filter(Boolean) as Reg[];
    cache = {
      inds: inds.length ? inds : SAMPLE_INDS, regs: regs.length ? regs : SAMPLE_REGS,
      indStats: inds.length ? count(inds) : SAMPLE_IND_STATS, regStats: regs.length ? (['buck', 'boost', 'buckboost', 'inv', 'sepic'].map(t => [t, String(regs.filter(q => q.topo === t).length)]) as [string, string][]).filter(x => x[1] !== '0') : SAMPLE_REG_STATS,
      indFrom: inds.length ? 'catalog' : 'sample', regFrom: regs.length ? 'catalog' : 'sample',
    };
    return cache;
  })();
  return pending;
}
/** the libraries if loaded, else null (the view loads them and re-renders) */
export const libsNow = () => cache;
