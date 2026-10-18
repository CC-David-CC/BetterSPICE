// WasmEngine: adapter over the Rust engine compiled with wasm-bindgen (crates/bs-wasm -> ui/src/engine/wasm/pkg).
// Expected pkg API (AG2): class Engine { constructor(json), advance(simSeconds, maxSteps), frame(), setParam(id, key, value),
// edit(json), diags() }. Build with `wasm-pack build --target web` so the module exports a default init().
// Every error is converted to a Diag with the exact message; nothing is swallowed.
import type { AdvanceReport, BscDoc, Diag, Frame, LiveEngine, Pt } from './types';
import { pkey } from './types';

// import.meta.glob returns {} when the pkg folder does not exist, so the build never breaks.
const PKG = import.meta.glob('./wasm/pkg/*.js');

export function wasmAvailable(): boolean {
  return Object.keys(PKG).some(k => !k.endsWith('_bg.js') && !k.endsWith('.d.js'));
}

function engDiag(message: string, code = 'E_ENGINE', time: number | null = null): Diag {
  return { severity: 'error', code, message, fix: 'See the message; report it if it looks like an engine bug.', parts: [], at: [], time, source: 'wasm' };
}

function asDiag(x: any): Diag {
  const sev = String(x.severity || 'error').toLowerCase() === 'warning' ? 'warning' : 'error';
  return {
    severity: sev, code: String(x.code || 'E_ENGINE'), message: String(x.message ?? x.msg ?? JSON.stringify(x)), fix: String(x.fix || ''),
    parts: Array.isArray(x.parts) ? x.parts.map(String) : [], at: Array.isArray(x.at) ? (x.at as Pt[]) : [],
    time: typeof x.time === 'number' ? x.time : null, source: 'wasm',
  };
}

/** Accept a thrown value / returned value and turn it into Diags. */
export function toDiags(e: unknown): Diag[] {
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

function parseMaybe(v: any): any { return typeof v === 'string' ? JSON.parse(v) : v; }

let modPromise: Promise<any> | null = null;
export async function loadWasmModule(): Promise<any> {
  if (!modPromise) {
    const key = Object.keys(PKG).find(k => !k.endsWith('_bg.js') && !k.endsWith('.d.js'));
    if (!key) throw new Error('WASM package not found in ui/src/engine/wasm/pkg');
    modPromise = (async () => {
      const m: any = await PKG[key]();
      if (typeof m.default === 'function') await m.default();
      if (typeof m.Engine !== 'function') throw new Error(`WASM package ${key} has no Engine class`);
      return m;
    })();
  }
  return modPromise;
}

export class WasmEngine implements LiveEngine {
  readonly name = 'wasm';
  private eng: any = null;
  private _frame: Frame = { t: 0, nodeV: [], pinI: [], netOfPoint: new Map() };
  private _dt = 1e-6;
  private ok = false;
  private usPerStep = 5;
  private doc: BscDoc | null = null;

  constructor(private mod: any) {}

  load(doc: BscDoc): Diag[] {
    this.doc = doc;
    this._dt = doc.sim?.dt || 1e-6;
    try { this.eng?.free?.(); } catch { /* already freed */ }
    this.eng = null;
    try {
      this.eng = new this.mod.Engine(JSON.stringify(doc));
    } catch (e) {
      this.ok = false;
      return toDiags(e);
    }
    const d = this.readDiags();
    this.ok = !d.some(x => x.severity === 'error');
    this.pull();
    return d;
  }

  private readDiags(): Diag[] {
    if (!this.eng || typeof this.eng.diags !== 'function') return [];
    try { const r = parseMaybe(this.eng.diags()); return Array.isArray(r) ? r.map(asDiag) : toDiags(r); } catch (e) { return toDiags(e); }
  }

  private pull() {
    if (!this.eng) return;
    const f = parseMaybe(this.eng.frame());
    const net = new Map<string, number>();
    const nop = f.net_of_point ?? f.netOfPoint ?? {};
    if (Array.isArray(nop)) for (const e of nop) { if (Array.isArray(e) && e.length >= 3) net.set(pkey(e[0], e[1]), e[2]); else if (e && e.at) net.set(pkey(e.at[0], e.at[1]), e.net); }
    else if (nop instanceof Map) for (const [k, v] of nop) net.set(String(k), Number(v));
    else for (const k of Object.keys(nop)) net.set(k.replace(/[\[\]\s]/g, '').replace(/[;:]/, ','), nop[k]);
    // pin_i may be per part index or keyed by id
    let pinI: number[][] = [];
    const pi = f.pin_i ?? f.pinI ?? [];
    if (Array.isArray(pi)) pinI = pi;
    else if (this.doc) pinI = this.doc.parts.map(p => pi[p.id] || p.pins.map(() => 0));
    this._frame = { t: f.t ?? 0, nodeV: f.node_v ?? f.nodeV ?? [], pinI, netOfPoint: net, extra: f.extra };
    if (typeof f.dt === 'number' && f.dt > 0) this._dt = f.dt;
  }

  advance(simSec: number, maxMs: number): AdvanceReport {
    const rep: AdvanceReport = { steps: 0, simTime: 0, wallMs: 0, diags: [] };
    if (!this.eng || !this.ok) { rep.halted = true; return rep; }
    const t0 = performance.now();
    const t1 = this._frame.t;
    const maxSteps = Math.max(1, Math.floor((maxMs * 1000) / Math.max(0.05, this.usPerStep)));
    try {
      const r = parseMaybe(this.eng.advance(simSec, maxSteps));
      if (r && typeof r === 'object') {
        if (typeof r.steps === 'number') rep.steps = r.steps;
        if (Array.isArray(r.diags)) rep.diags.push(...r.diags.map(asDiag));
        if (r.halted || r.stopped) rep.halted = true;
      } else if (typeof r === 'number') rep.steps = r;
    } catch (e) {
      rep.diags.push(...toDiags(e));
      rep.halted = true;
      this.ok = false;
    }
    try { this.pull(); } catch (e) { rep.diags.push(...toDiags(e)); rep.halted = true; this.ok = false; }
    rep.simTime = this._frame.t - t1;
    if (!rep.steps && rep.simTime > 0) rep.steps = Math.round(rep.simTime / this._dt);
    rep.wallMs = performance.now() - t0;
    if (rep.steps > 0) this.usPerStep = 0.8 * this.usPerStep + 0.2 * (rep.wallMs * 1000 / rep.steps);
    if (rep.diags.some(d => d.severity === 'error')) { rep.halted = true; this.ok = false; }
    return rep;
  }

  frame(): Frame { return this._frame; }

  setParam(id: string, key: string, value: unknown): Diag | null {
    if (!this.eng) return engDiag('Engine not loaded.');
    try {
      const r = this.eng.setParam(id, key, typeof value === 'number' ? value : (value as any));
      if (r) { const d = toDiags(r); if (d.length) return d[0]; }
      if (this.doc) this.doc = { ...this.doc, parts: this.doc.parts.map(p => (p.id === id ? { ...p, p: { ...(p.p || {}), [key]: value } } : p)) };
      return null;
    } catch (e) { return toDiags(e)[0]; }
  }

  edit(doc: BscDoc): Diag[] {
    this.doc = doc;
    if (!this.eng) return this.load(doc);
    try {
      const r = this.eng.edit(JSON.stringify(doc));
      const d = r ? toDiags(r) : this.readDiags();
      this.ok = !d.some(x => x.severity === 'error');
      this.pull();
      return d;
    } catch (e) {
      this.ok = false;
      return toDiags(e);
    }
  }

  dt() { return this._dt; }
  runnable() { return this.ok; }
  dispose() { try { this.eng?.free?.(); } catch { /* ignore */ } this.eng = null; }
}
