// BandCore: one corner engine of the live tolerance band (state/band.ts), run by band.worker.ts in its own Web Worker.
// It runs the corner's copy of the circuit (every toleranced part at its low or high end) on the same WASM live engine
// as the nominal view, and repeats exactly what the nominal engine did, at the same simulated instants:
//  - a load / edit / parameter / button / console / timebase command is applied when this engine reaches the engine
//    time the nominal core reported for it (protocol.ts 'at'), never earlier;
//  - otherwise it only advances up to the nominal engine's last published time ('to'), never past it.
// The engine's steps do not depend on how an advance is cut into calls (live.rs Live::advance steps whole steps up to
// the first step end at or after the target), so a corner run here equals an offline run of the same corner circuit
// with the same commands at the same times, bit for bit (ui/tests/tol-band.test.mjs).
import type { BscDoc, Diag, LiveEngine } from '../types';
import { pkey } from '../types';
import type { SamplerSpec } from './protocol';

/** The same timebase rule as core.ts (Live quality Exact): max step = min(circuit dt, timebase / 200). */
const STEPS_PER_TIMEBASE = 200;
/** Longest uninterrupted advance (ms) before the worker reads its messages again. */
const SLICE_MS = 12;
/** Rows are sent at most this often (ms) while catching up. */
const POST_MS = 40;

/** core.ts circuitDt for the WASM engine. */
export function circuitDtWasm(doc: BscDoc): number {
  const dt = doc.sim?.dt, sp = doc.sim?.speed;
  if (dt && dt > 0) return dt;
  return sp && sp > 0 ? Math.min(1e-2, Math.max(1e-12, sp / 600)) : 1e-5;
}

/** A nominal command, as the band repeats it in a corner engine. */
export type BandEv =
  | { k: 'edit'; doc: BscDoc; sampler: SamplerSpec }
  | { k: 'params'; ops: { id: string; key: string; value: unknown }[]; ramp?: [number, number] }
  | { k: 'press'; part: string; key: string; value: unknown }
  | { k: 'text'; part: string; text: string }
  | { k: 'speed'; speed: number };

export type ToBand =
  | { t: 'load'; gen: number; doc: BscDoc; sampler: SamplerSpec; sampleDt: number; speed: number }
  | { t: 'ev'; gen: number; time: number; ev: BandEv }
  | { t: 'to'; gen: number; time: number }
  | { t: 'sampler'; gen: number; sampler: SamplerSpec }
  | { t: 'sampleDt'; dt: number }
  | { t: 'stop' };

export type FromBand =
  | { t: 'ready'; ok: boolean; error?: string }
  | { t: 'loaded'; gen: number; ok: boolean; error: string | null }
  | { t: 'rows'; gen: number; sv: number; stride: number; n: number; rows: Float64Array; time: number; error: string | null };

/** What BandCore needs of the engine (WasmEngine implements it). */
export type BandEngine = LiveEngine & {
  setDt(dt: number): void;
  setSampler(nets: Int32Array, eparts: Uint32Array, bin: number): void;
  setSamplerBin(bin: number): void;
  engineParts(parts: ArrayLike<number>): Uint32Array;
  readoutEntries?(ro: ReadonlyArray<{ part: number; key: string }>): Uint32Array;
  sampledLen(): number;
  takeSamples(out: Float64Array): number;
  sample(nets: Int32Array, eparts: Uint32Array, out: Float64Array, off: number): void;
};

type Item = { t: 'ev'; time: number; ev: BandEv } | { t: 'to'; time: number };

const errText = (ds: Diag[]) => ds.filter(d => d.severity === 'error').map(d => d.message).join(' ') || null;

export class BandCore {
  private engine: BandEngine | null = null;
  private gen = 0;
  private doc: BscDoc | null = null;
  private speed = 0.01;
  private dtSet = NaN;
  private sampleDt = 1e-5;
  private spec: SamplerSpec = { sv: 0, pts: [], parts: [] };
  private nets = new Int32Array(0);
  private eparts: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
  private stride = 1;
  private rows = new Float64Array(0);
  private nRows = 0;
  private queue: Item[] = [];
  private error: string | null = null;
  private lastPost = 0;
  private busy = false;
  private stopped = false;

  /** `make`: a fresh engine (WasmEngine on the module the nominal view uses); `yieldNow`: lets the worker read its
   *  messages (setTimeout 0 in the worker; tests pass one that never yields to run offline). */
  constructor(private post: (m: FromBand, transfer: Transferable[]) => void, private make: () => BandEngine,
    private yieldNow: (() => Promise<void>) | null = () => new Promise(r => setTimeout(r, 0))) {}

  /** Engine time of this corner (NaN before a load). */
  time(): number { const e = this.engine as any; return e ? (typeof e.tNow === 'number' ? e.tNow : e.frame().t) : NaN; }

  handle(m: ToBand) {
    switch (m.t) {
      case 'stop': this.stopped = true; this.queue = []; this.engine?.dispose?.(); this.engine = null; return;
      case 'load': this.load(m); return;
      case 'sampleDt': this.sampleDt = m.dt > 0 ? m.dt : 1e-5; this.engine?.setSamplerBin(2 * this.sampleDt); return;
      case 'sampler': if (m.gen === this.gen) { this.flushRows(); this.setSampler(m.sampler); } return;
      case 'ev': case 'to':
        if (m.gen !== this.gen) return;
        // consecutive targets: only the newest matters
        if (m.t === 'to' && this.queue.length && this.queue[this.queue.length - 1].t === 'to') this.queue[this.queue.length - 1] = { t: 'to', time: m.time };
        else this.queue.push(m.t === 'to' ? { t: 'to', time: m.time } : { t: 'ev', time: m.time, ev: m.ev });
        void this.pump();
        return;
    }
  }

  private load(m: Extract<ToBand, { t: 'load' }>) {
    this.gen = m.gen; this.queue = []; this.error = null; this.stopped = false;
    this.engine?.dispose?.();
    const e = this.make();
    this.engine = e;
    this.doc = m.doc; this.speed = m.speed; this.sampleDt = m.sampleDt > 0 ? m.sampleDt : 1e-5;
    const ds = e.load(m.doc);
    this.error = errText(ds) ?? (e.runnable() ? null : 'The corner circuit does not run.');
    this.setSampler(m.sampler);
    this.applyDt(true);
    this.nRows = 0;
    if (!this.error) this.record();
    this.post({ t: 'loaded', gen: m.gen, ok: !this.error, error: this.error }, []);
    this.flushRows();
  }

  /** core.ts applyDt (Live quality Exact): the same calls, so the same steps. */
  private applyDt(reset: boolean) {
    const e = this.engine;
    if (!e || !this.doc) return;
    const base = circuitDtWasm(this.doc);
    if (reset) this.dtSet = base;
    const want = Math.min(base, this.speed / STEPS_PER_TIMEBASE);
    if (want > 0 && want !== this.dtSet) { e.setDt(want); this.dtSet = want; }
  }

  private setSampler(s: SamplerSpec) {
    const e = this.engine;
    this.spec = s;
    if (!e) return;
    const nop = e.frame().netOfPoint, np = s.pts.length >> 1;
    this.nets = new Int32Array(np);
    for (let k = 0; k < np; k++) { const n = nop.get(pkey(s.pts[2 * k], s.pts[2 * k + 1])); this.nets[k] = n === undefined ? -1 : n; }
    const pe = e.engineParts(Uint32Array.from(s.parts)), re = typeof e.readoutEntries === 'function' ? e.readoutEntries(s.ro ?? []) : new Uint32Array((s.ro ?? []).length).fill(0xFFFFFFFF);
    this.eparts = new Uint32Array(pe.length + re.length); this.eparts.set(pe); this.eparts.set(re, pe.length);
    this.stride = 1 + np + s.parts.length + re.length;
    this.nRows = 0;
    e.setSampler(this.nets, this.eparts, 2 * this.sampleDt);
  }

  private room(n: number) {
    const need = (this.nRows + n) * this.stride;
    if (need > this.rows.length) { const g = new Float64Array(Math.max(need, this.rows.length * 2, 256)); g.set(this.rows.subarray(0, this.nRows * this.stride)); this.rows = g; }
  }
  private record() {
    const e = this.engine; if (!e) return;
    this.room(1);
    e.sample(this.nets, this.eparts, this.rows, this.nRows * this.stride);
    this.nRows++;
  }
  private pull() {
    const e = this.engine; if (!e) return;
    const n = e.sampledLen(); if (!n) return;
    const add = Math.floor(n / this.stride);
    this.room(add);
    const got = e.takeSamples(this.rows.subarray(this.nRows * this.stride, (this.nRows + add) * this.stride));
    this.nRows += Math.floor(got / this.stride);
  }
  private flushRows() {
    this.pull();
    const rows = this.rows.slice(0, this.nRows * this.stride);
    this.post({ t: 'rows', gen: this.gen, sv: this.spec.sv, stride: this.stride, n: this.nRows, rows, time: this.time(), error: this.error }, [rows.buffer]);
    this.nRows = 0;
    this.lastPost = performance.now();
  }

  /** Advance toward `goal` for at most SLICE_MS; true when the engine is there (its time at or past the goal). */
  private advanceTo(goal: number): boolean {
    const e = this.engine!;
    const t0 = performance.now();
    for (;;) {
      const t = this.time();
      // the engine's own stop rule (live.rs advance): within 1e-15 relative of the target counts as there
      if (!(t < goal - 1e-15 * Math.max(Math.abs(goal), 1e-30))) return true;
      const left = SLICE_MS - (performance.now() - t0);
      if (left <= 0.25 && this.yieldNow) return false;
      const rep = e.advance(goal - t, Math.max(1, left));
      if (rep.halted || rep.diags.some(d => d.severity === 'error')) { this.error = errText(rep.diags) ?? 'The corner engine stopped.'; return true; }
      if (!(rep.simTime > 0) && !rep.steps) { this.error = 'The corner engine did not advance.'; return true; }
    }
  }

  private apply(ev: BandEv) {
    const e = this.engine!;
    switch (ev.k) {
      case 'edit': {
        this.doc = ev.doc;
        const ds = e.edit(ev.doc);
        const err = errText(ds);
        if (err) { this.error = err; return; }
        this.flushRows();
        this.setSampler(ev.sampler);
        this.applyDt(true);
        return;
      }
      // a dragged slider ramps in the corners as in the nominal engine (the same spans, from the same engine time)
      case 'params': for (const op of ev.ops) { if (ev.ramp && typeof op.value === 'number' && e.rampParam) e.rampParam(op.id, op.key, op.value, ev.ramp[0], ev.ramp[1]); else e.setParam(op.id, op.key, op.value); } if (!e.runnable()) this.error = 'The corner circuit stopped running after a parameter change.'; return;
      case 'press': e.setParam(ev.part, ev.key, ev.value); return;
      case 'text': e.sendText?.(ev.part, ev.text); return;
      case 'speed': this.speed = ev.speed; this.applyDt(false); return;
    }
  }

  /** Work through the queue: reach each item's time, apply the command, send the rows. */
  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && this.engine && !this.error && !this.stopped) {
        const it = this.queue[0];
        const there = this.advanceTo(it.time);
        if (this.error) break;
        if (!there) {
          if (performance.now() - this.lastPost > POST_MS) this.flushRows();
          await this.yieldNow!();
          continue;
        }
        this.queue.shift();
        if (it.t === 'ev') this.apply(it.ev);
        if (!this.queue.length || performance.now() - this.lastPost > POST_MS) this.flushRows();
      }
      if (this.error) { this.queue = []; this.flushRows(); }
    } finally { this.busy = false; }
  }

  /** Tests: everything queued has been done. */
  idle() { return !this.busy && !this.queue.length; }
}
