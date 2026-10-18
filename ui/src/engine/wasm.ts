// WasmEngine: adapter over the Rust engine compiled with wasm-bindgen (crates/bs-wasm -> ui/src/engine/wasm/pkg,
// built by scripts/build-wasm.ps1 with --target web). API (AG2, crates/bs-wasm/src/lib.rs):
//   new Engine(json)            throws EngineError { message, diags }
//   advance(simSec, maxSteps)   -> { steps, rejected, t, advanced, budget_hit, wall_ms, diags, stopped }
//   frame()                     -> { t, dt, iters, nodeV, pinI (per part), pinIFlat, pinOffsets, power, state, netOfPoint }
//   netOfPoint()                -> { "x,y": net }   (changes only on edit)
//   partIds()                   -> engine part order (order of pinOffsets)
//   setParam(id, key, number)   throws EngineError;  edit(json) throws EngineError;  diags() -> Diag[]
// Every error becomes a Diag with the exact engine message; nothing is swallowed.
import type { AdvanceReport, BscDoc, Diag, Frame, LiveEngine, Pt } from './types';

// import.meta.glob returns {} when the pkg folder does not exist, so the build never breaks.
const PKG = import.meta.glob('./wasm/pkg/*.js');
const entryKey = () => Object.keys(PKG).find(k => !k.endsWith('_bg.js') && !k.endsWith('.d.js'));

export function wasmAvailable(): boolean { return !!entryKey(); }

function engDiag(message: string, code = 'E_ENGINE', time: number | null = null): Diag {
  return { severity: 'error', code, message, fix: 'See the message; report it if it looks like an engine bug.', parts: [], at: [], time, source: 'wasm' };
}

export function asDiag(x: any): Diag {
  const sev = String(x?.severity || 'error').toLowerCase() === 'warning' ? 'warning' : 'error';
  return {
    severity: sev, code: String(x?.code || 'E_ENGINE'), message: String(x?.message ?? x?.msg ?? JSON.stringify(x)), fix: String(x?.fix || ''),
    parts: Array.isArray(x?.parts) ? x.parts.map(String) : [], at: Array.isArray(x?.at) ? (x.at as Pt[]) : [],
    time: typeof x?.time === 'number' ? x.time : null, source: 'wasm',
  };
}

/** Turn a thrown value (EngineError with .diags, Error, JSON string, Diag object/array) into Diags. */
export function toDiags(e: unknown): Diag[] {
  const anyE = e as any;
  if (anyE && Array.isArray(anyE.diags) && anyE.diags.length) return anyE.diags.map(asDiag);
  let v: any = e;
  if (v instanceof Error) v = v.message;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.startsWith('[') || s.startsWith('{')) { try { v = JSON.parse(s); } catch { return [engDiag(s)]; } } else return [engDiag(s)];
  }
  if (Array.isArray(v)) return v.map(asDiag);
  if (v && typeof v === 'object') {
    if (Array.isArray(v.diags)) return v.diags.map(asDiag);
    if (v.code || v.message) return [asDiag(v)];
  }
  return [engDiag(String(e))];
}

let modPromise: Promise<any> | null = null;
export async function loadWasmModule(): Promise<any> {
  if (!modPromise) {
    const key = entryKey();
    if (!key) throw new Error('WASM package not found in ui/src/engine/wasm/pkg');
    modPromise = (async () => {
      const m: any = await PKG[key]();
      if (typeof m.default === 'function') await m.default();
      if (typeof m.Engine !== 'function') throw new Error(`WASM package ${key} has no Engine class`);
      return m;
    })();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

export class WasmEngine implements LiveEngine {
  readonly name = 'wasm';
  private eng: any = null;
  private _frame: Frame = { t: 0, nodeV: [], pinI: [], netOfPoint: new Map() };
  private _dt = 1e-6;
  private ok = false;
  private doc: BscDoc | null = null;
  private net = new Map<string, number>();
  /** doc part index -> engine part index (-1 when the engine has no such part) */
  private map: number[] = [];
  private zero: number[][] = [];
  iters = 0;
  private usPerStep = 20;

  constructor(private mod: any) {}

  load(doc: BscDoc): Diag[] {
    this.dispose();
    return this.create(doc);
  }

  private create(doc: BscDoc): Diag[] {
    this.doc = doc;
    this._dt = doc.sim?.dt || 1e-6;
    try {
      this.eng = new this.mod.Engine(JSON.stringify(doc));
    } catch (e) {
      this.eng = null;
      this.ok = false;
      this._frame = { t: 0, nodeV: [], pinI: doc.parts.map(p => p.pins.map(() => 0)), netOfPoint: new Map() };
      return toDiags(e);
    }
    const d = this.readDiags();
    this.ok = !d.some(x => x.severity === 'error');
    this.remap();
    this.pull();
    return d;
  }

  private readDiags(): Diag[] {
    if (!this.eng) return [];
    try { const r = this.eng.diags(); return Array.isArray(r) ? r.map(asDiag) : []; } catch (e) { return toDiags(e); }
  }

  private remap() {
    const d = this.doc!;
    this.net = new Map();
    const nop = this.eng.netOfPoint();
    if (nop instanceof Map) for (const [k, v] of nop) this.net.set(String(k), Number(v));
    else if (nop) for (const k of Object.keys(nop)) this.net.set(k.replace(/\s/g, ''), Number(nop[k]));
    let ids: string[] = [];
    try { ids = Array.from(this.eng.partIds() as any[]).map(String); } catch { ids = d.parts.map(p => p.id); }
    const idx = new Map(ids.map((id, i) => [id, i]));
    this.map = d.parts.map(p => idx.get(p.id) ?? -1);
    this.zero = d.parts.map(p => p.pins.map(() => 0));
  }

  /** frame().extra per part (engine part order or keyed by id) -> keyed by part id */
  private mapExtra(x: any): Record<string, Record<string, number>> | undefined {
    if (!x) return undefined;
    if (Array.isArray(x)) {
      const out: Record<string, Record<string, number>> = {};
      const d = this.doc;
      if (d) d.parts.forEach((p, i) => { const k = this.map[i]; if (k >= 0 && x[k]) out[p.id] = { ...x[k] }; });
      return out;
    }
    return JSON.parse(JSON.stringify(x));
  }

  private pull() {
    if (!this.eng) return;
    const f = this.eng.frame();
    if (!f) return;
    const per: ArrayLike<number>[] | null = Array.isArray(f.pinI) ? f.pinI : null;
    const flat: ArrayLike<number> = per ? (f.pinIFlat || []) : (f.pinI || []);
    const off: ArrayLike<number> = f.pinOffsets || [];
    const pinI = this.map.map((k, i) => {
      if (k < 0) return this.zero[i];
      // the engine refills the same arrays every call: keep copies
      if (per) return per[k] ? Float64Array.from(per[k]) : this.zero[i];
      if (off[k] === undefined) return this.zero[i];
      const a = off[k], b = off[k + 1] ?? a;
      return (flat as any).subarray ? (flat as Float64Array).subarray(a, b) : Array.prototype.slice.call(flat, a, b);
    });
    this._frame = { t: f.t ?? 0, nodeV: f.nodeV ? Float64Array.from(f.nodeV) : [], pinI, netOfPoint: this.net, extra: f.extra ? this.mapExtra(f.extra) : undefined };
    if (typeof f.dt === 'number' && f.dt > 0) this._dt = f.dt;
    if (typeof f.iters === 'number') this.iters = f.iters;
  }

  advance(simSec: number, maxMs: number): AdvanceReport {
    const rep: AdvanceReport = { steps: 0, simTime: 0, wallMs: 0, diags: [] };
    if (!this.eng || !this.ok) { rep.halted = true; return rep; }
    const t0 = performance.now(), t1 = this._frame.t;
    // the engine takes a step budget: derive it from the measured cost per step
    const maxSteps = Math.max(1, Math.floor((maxMs * 1000) / Math.max(0.2, this.usPerStep)));
    try {
      const r = this.eng.advance(simSec, maxSteps);
      if (r && typeof r === 'object') {
        if (typeof r.steps === 'number') rep.steps = r.steps;
        if (Array.isArray(r.diags)) rep.diags.push(...r.diags.map(asDiag));
        if (r.stopped) rep.halted = true;
      }
    } catch (e) {
      rep.diags.push(...toDiags(e));
      rep.halted = true;
    }
    try { this.pull(); } catch (e) { rep.diags.push(...toDiags(e)); rep.halted = true; }
    rep.simTime = this._frame.t - t1;
    rep.wallMs = performance.now() - t0;
    if (rep.steps > 0) this.usPerStep = 0.7 * this.usPerStep + 0.3 * ((rep.wallMs * 1000) / rep.steps);
    if (rep.halted || rep.diags.some(d => d.severity === 'error')) { rep.halted = true; this.ok = false; }
    return rep;
  }

  frame(): Frame { return this._frame; }

  setParam(id: string, key: string, value: unknown): Diag | null {
    if (!this.eng || !this.doc) return engDiag('The WASM engine is not loaded.');
    this.doc = { ...this.doc, parts: this.doc.parts.map(p => (p.id === id ? (key === 'variant' ? { ...p, variant: String(value) } : { ...p, p: { ...(p.p || {}), [key]: value } }) : p)) };
    let num: number | null = null;
    if (typeof value === 'number') num = value;
    else if (typeof value === 'boolean') num = value ? 1 : 0;
    if (num === null || key === 'variant') {
      // non-numeric (model name, colour, kind, code): re-load through edit, state kept where nets survive
      const d = this.edit(this.doc);
      return d.find(x => x.severity === 'error') || null;
    }
    try { this.eng.setParam(id, key, num); return null; } catch (e) { return toDiags(e)[0]; }
  }

  edit(doc: BscDoc): Diag[] {
    if (!this.eng) return this.create(doc);
    this.doc = doc;
    try {
      this.eng.edit(JSON.stringify(doc));
    } catch (e) {
      this.ok = false;
      return toDiags(e);
    }
    const d = this.readDiags();
    this.ok = !d.some(x => x.severity === 'error');
    this.remap();
    this.pull();
    return d;
  }

  digitalChannels(): { name: string; width: number; part: string }[] {
    if (!this.eng || typeof this.eng.digitalChannels !== 'function') return [];
    try { const r = this.eng.digitalChannels(); return Array.isArray(r) ? r.map((c: any) => ({ name: String(c.name), width: Number(c.width) || 1, part: String(c.part ?? '') })) : []; } catch { return []; }
  }
  takeDigital(): { t: ArrayLike<number>; ch: ArrayLike<number>; value: ArrayLike<number> } {
    if (!this.eng || typeof this.eng.takeDigital !== 'function') return { t: [], ch: [], value: [] };
    const r = this.eng.takeDigital();
    return r && r.t ? r : { t: [], ch: [], value: [] };
  }
  /** Console lines (ctrl log() / print) since the last call, drained. [] when the pkg has no takeLogs. */
  takeLogs(): { t: number; part: string; text: string }[] {
    if (!this.eng || typeof this.eng.takeLogs !== 'function') return [];
    const r = this.eng.takeLogs();
    return Array.isArray(r) ? r.map((x: any) => ({ t: Number(x.t), part: String(x.part ?? ''), text: String(x.text ?? '') })) : [];
  }
  /** True when the loaded pkg exports the digital channel API. */
  hasDigital() { return !!this.eng && typeof this.eng.digitalChannels === 'function' && typeof this.eng.takeDigital === 'function'; }
  dt() { return this._dt; }
  runnable() { return this.ok; }
  dispose() { try { this.eng?.free?.(); } catch { /* already freed */ } this.eng = null; }
}
