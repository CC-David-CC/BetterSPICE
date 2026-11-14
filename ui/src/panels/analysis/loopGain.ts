// Loop-gain analysis: setup defaults, the break point a schematic click gives, the run (bs-engine through the WASM pool
// in the browser, the native engine in the desktop app, which runs a circuit with vendor models in ngspice) and the
// engine's result in the view's shape.
import { parseEng } from '@/shell/format';
import { defaults } from './fields';
import type { AnalysisResult, LoopCross, LoopData, Params } from './types';

const EMPTY = { t: new Float64Array(0), series: [] };
const VSRC = /^(vdc|vsin|vpulse|vpwl|vfunc|vsquare)$/;

/** Setup defaults: a 0 V voltage source named like an injection point (VINJ, VLOOP, VBREAK ...) is the break. */
export function loopDefaults(d: { parts?: { id: string; type: string; p?: Record<string, unknown> }[] }): Params {
  const p = { ...defaults('loop') };
  const inj = (d.parts ?? []).find(x => x.type === 'vdc' && /^v_?(inj|loop|break|tian|lg|probe)/i.test(x.id) && !Number(x.p?.v ?? 0));
  if (inj) p.at = inj.id;
  return p;
}

type Wire = [number, number, number, number];
/** The point lies on the wire segment (ends included). */
function onWire(w: Wire, x: number, y: number): boolean {
  const cross = (w[2] - w[0]) * (y - w[1]) - (w[3] - w[1]) * (x - w[0]);
  return cross === 0 && x >= Math.min(w[0], w[2]) && x <= Math.max(w[0], w[2]) && y >= Math.min(w[1], w[3]) && y <= Math.max(w[1], w[3]);
}

/** The break-point text a schematic click gives: a voltage source's id, or `wire:x,y` for the wire through the clicked
 *  grid point (in the run document's coordinates), or why the click gives none. */
export function breakFromClick(doc: { parts: { id: string; type: string }[]; wires?: Wire[] }, part: string | undefined, at: [number, number] | undefined): string | { why: string } {
  if (part) {
    const id = part.split('/').pop()!;
    const p = doc.parts.find(x => x.id === id);
    if (p && VSRC.test(p.type)) return part;
    if (p && !at) return { why: `${id} is not a voltage source: click a wire of the loop, or type a pin such as ${id}.1 in the setup.` };
  }
  if (!at) return { why: 'Click a wire of the loop, or a 0 V voltage source in series with it.' };
  const hits = (doc.wires ?? []).filter(w => onWire(w, at[0], at[1]));
  if (hits.length === 1) return `wire:${at[0]},${at[1]}`;
  if (hits.length > 1) return { why: 'That point is a junction of wires: click the middle of one wire.' };
  return { why: 'There is no wire there: click a wire of the loop, or type a pin such as U1.in- in the setup.' };
}

const f64 = (a: unknown) => Float64Array.from((Array.isArray(a) ? a : []).map(v => (typeof v === 'number' ? v : NaN)));
const numOrNull = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

/** bs_engine::loopgain::LoopGainResult (snake_case JSON) -> LoopData. */
export function loopFromJson(r: any): LoopData {
  return {
    f: f64(r.f), magDb: f64(r.mag_db), phaseDeg: f64(r.phase_deg),
    at: String(r.at ?? ''), source: String(r.source ?? ''), addedSource: !!r.added_source, breakDesc: String(r.break_desc ?? ''),
    enters: String(r.enters ?? ''), returns: String(r.returns ?? ''),
    crossover: numOrNull(r.crossover), phaseMargin: numOrNull(r.phase_margin), gainMargin: numOrNull(r.gain_margin), gainMarginF: numOrNull(r.gain_margin_f),
    lowGainDb: Number(r.low_gain_db),
    crossings: (Array.isArray(r.crossings) ? r.crossings : []).map((c: any): LoopCross => ({ kind: c.kind === 'phase' ? 'phase' : 'gain', f: Number(c.f), magDb: Number(c.mag_db), phaseDeg: Number(c.phase_deg), margin: Number(c.margin) })),
    ...(r.engine ? { engine: String(r.engine) } : {}),
  };
}

/** Run the loop-gain analysis. `wasm(call, args)` runs the WASM engine (the analysis pool), `native(kind, args)` the
 *  desktop app's (null in the browser). */
export async function runLoop(p: Params, json: string,
  wasm: (call: 'loopgain', args: unknown[]) => Promise<any>, native: null | ((kind: string, args: Record<string, unknown>) => Promise<any>)): Promise<AnalysisResult> {
  const t0 = performance.now();
  const n = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
  const at = (p.at ?? '').trim();
  if (!at) throw new Error('The loop-gain analysis needs a break point: pick a wire of the loop in the setup (F6), or name a pin such as U1.in- or a 0 V source.');
  const f1 = n(p.fStart, 10), f2 = n(p.fStop, 1e7), ppd = Math.max(1, Math.round(n(p.ppd, 20)));
  const r = native ? await native('loopgain', { at, fStart: f1, fStop: f2, ptsPerDec: ppd }) : await wasm('loopgain', [json, at, f1, f2, ppd]);
  const v = typeof r === 'string' ? JSON.parse(r) : r;
  const ms = performance.now() - t0;
  const warns = (Array.isArray(v?.diags) ? v.diags : []).filter((x: any) => String(x.severity ?? '').toLowerCase() === 'warning').map((x: any) => String(x.message));
  const note = warns.length ? [...new Set(warns)].slice(0, 3).join(' ') : undefined;
  return { kind: 'loop', waves: EMPTY, loop: loopFromJson(v), elapsedMs: ms, ...(v?.engine === 'ngspice' ? { ngspice: true } : {}), ...(note ? { note } : {}) };
}

/** The loop gain as CSV: frequency, |T| in dB, phase in degrees. */
export function loopCsv(d: LoopData): string {
  const rows = ['f (Hz),T (dB),T phase (deg)'];
  for (let i = 0; i < d.f.length; i++) rows.push([d.f[i], d.magDb[i], d.phaseDeg[i]].join(','));
  return rows.join('\n');
}

/** The result in the engine's JSON shape (what an agent reads back from run_analysis / get_result). */
export function loopToJson(d: LoopData): Record<string, unknown> {
  const a = (x: ArrayLike<number>) => Array.from(x);
  return {
    f: a(d.f), mag_db: a(d.magDb), phase_deg: a(d.phaseDeg), at: d.at, source: d.source, added_source: d.addedSource, break_desc: d.breakDesc,
    enters: d.enters, returns: d.returns, crossover: d.crossover, phase_margin: d.phaseMargin, gain_margin: d.gainMargin, gain_margin_f: d.gainMarginF,
    low_gain_db: d.lowGainDb, crossings: d.crossings.map(c => ({ kind: c.kind, f: c.f, mag_db: c.magDb, phase_deg: c.phaseDeg, margin: c.margin })),
  };
}

/** What an agent reads from a loop-gain result: the margins, the crossings and a few points of T. */
export function loopSummary(r: any): Record<string, unknown> | null {
  if (!r || !Array.isArray(r.mag_db) || !Array.isArray(r.crossings)) return null;
  const k = r.f.length;
  const at = [0, Math.floor(k / 2), k - 1].filter((v, i, a) => k && a.indexOf(v) === i).map(i => ({ f: r.f[i], magDb: r.mag_db[i], phaseDeg: r.phase_deg[i] }));
  return {
    at: r.at, breakDesc: r.break_desc, source: r.source, addedSource: r.added_source, enters: r.enters, returns: r.returns,
    crossover: r.crossover, phaseMargin: r.phase_margin, gainMargin: r.gain_margin, gainMarginF: r.gain_margin_f, lowGainDb: r.low_gain_db,
    crossings: r.crossings, points: at, unit: 'crossover and gainMarginF in Hz. PhaseMargin in degrees. GainMargin and lowGainDb in dB',
  };
}
