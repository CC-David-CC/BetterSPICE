// LiveCore: owns the live engine (WASM, with the JS engine as per-document fallback) and runs it free of the UI's
// frame loop. In the Web Worker (live.worker.ts) it uses a whole core when the requested speed needs it: each slice
// advances for up to SLICE_MS, samples the scope / logic-analyzer points after every chunk, then yields so commands
// (setParam, edit, press, ...) are handled within a few ms. One frame is posted per UI animation frame (the UI acks
// each one), so the core never floods the UI thread and the frame rate follows the display (60, 120, 144 Hz ...).
import type { BscDoc, Diag, LiveEngine } from '../types';
import { pkey } from '../types';
import { JsEngine } from '../js/JsEngine';
import { WasmEngine, wasmAvailable, loadWasmModule } from '../wasm';
import { PARK_MAX, type CoreInfo, type FrameMsg, type FromCore, type SamplerSpec, type ToCore } from './protocol';
import { SnapRing } from './snaps';

/** Longest uninterrupted advance (ms); commands wait at most this long. */
const SLICE_MS = 8;
/** ms of each second the whole-frame copies for the paused playhead may take: a big circuit gets fewer, never a slower run */
const SNAP_BUDGET_MS = 80;
/** Rows kept between two frames before they are thinned (the UI is not drawing, e.g. hidden). */
const MAX_ROWS = 1 << 15;
/** No ack for this long: the UI is not drawing (hidden window); stop advancing like the old rAF loop did. */
const STALE_MS = 600;
/** Idle poll while keeping up (ms): small enough for smooth sim time, large enough to cost nothing. */
const IDLE_MS = 2;
/** The live max step follows the timebase: at least this many engine steps per simulated second shown in one real
 *  second, so a ns / ps timebase steps in ps / fs instead of overshooting by the circuit's own (µs) dt. */
const STEPS_PER_TIMEBASE = 200;

/** The circuit's own live max step, as each engine picks it when nothing overrides it (live.rs live_dt, JsEngine). */
function circuitDt(doc: BscDoc, engine: string): number {
  const dt = doc.sim?.dt, sp = doc.sim?.speed;
  if (dt && dt > 0) return dt;
  if (engine === 'js') return 20e-6;
  return sp && sp > 0 ? Math.min(1e-2, Math.max(1e-12, sp / 600)) : 1e-5;
}

type Post = (m: FromCore, transfer: Transferable[]) => void;

export class LiveCore {
  private engine: LiveEngine = new JsEngine();
  private preferred: 'js' | 'wasm' = 'js';
  private wasmMod: any = null;
  private doc: BscDoc | null = null;
  private v = 0;
  private pinOff = new Int32Array(1);
  private running = false;
  private speed = 0.01;
  /** max step last given to the engine (NaN: the circuit's own, after load / edit) */
  private dtSet = NaN;
  private capped = false;
  private sampleDt = 1e-5;
  /** Run time between the whole-frame copies of the paused playhead, and between returns from the engine. */
  private snapDt = 1e-5;
  // whole frames for the paused playhead (see snaps.ts); at most SNAP_BUDGET_MS of each second goes to copying them
  private snaps = new SnapRing();
  // the Energy view's own short memory of frames at the step spacing (no thinning, no time budget: it is opt-in)
  private eOn = false;
  private eRing = new SnapRing(true);
  private snapSim = 0;
  private snapMs = 0;
  private snapWin = 0;
  private snapNode = new Float64Array(0);
  private snapPins = new Float64Array(0);
  private acc = 0;
  private lastLoop = 0;
  private halted = true;
  // sampling
  private spec: SamplerSpec = { sv: 0, pts: [], parts: [] };
  private nets = new Int32Array(0);
  private partsIdx = new Int32Array(0);
  private eparts: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
  private stride = 1;
  private rows = new Float64Array(256);
  private nRows = 0;
  // peak detect: when a sample interval spans several engine steps, step finely and keep each channel's min and max
  // inside a bin of two intervals, then emit both (in the order they happened) as two rows. A point sample per
  // interval aliases: a 100 kHz switch node sampled every 8 us shows a slow, wrong waveform.
  private pk = { on: false, t0: 0, n: 0, tmp: new Float64Array(1), lo: new Float64Array(0), hi: new Float64Array(0), tlo: new Float64Array(0), thi: new Float64Array(0) };
  // accumulated since the last frame
  private dig: { t: number[]; ch: number[]; value: number[] } = { t: [], ch: [], value: [] };
  private logs: { t: number; part: string; text: string }[] = [];
  private diags: Diag[] = [];
  private steps = 0;
  private wallMs = 0;
  private simAdv = 0;
  private lag = false;
  private dirty = false;
  // flow control
  private acked = true;
  private lastAck = 0;
  private lastPost = 0;
  private pool: ArrayBuffer[] = [];
  private scheduled: 'none' | 'now' | 'timer' = 'none';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chan: MessageChannel | null = null;
  /** Engines of the documents in other tabs, kept where they stopped (at most PARK_MAX, the oldest go first). */
  private parked = new Map<number, { engine: LiveEngine; at: number; snaps: SnapRing }>();

  constructor(private post: Post) {
    this.lastAck = performance.now();
    if (typeof MessageChannel !== 'undefined') {
      this.chan = new MessageChannel();
      this.chan.port1.onmessage = () => { if (this.scheduled === 'now') this.loop(); };
    }
  }

  /* ------------------------------------------------------------ commands */
  /** Every command is answered, also one that throws (a WASM trap, a model bug): the UI would otherwise wait for its
   *  reply forever and drop every later frame. The engine then halts with the error as a diagnostic. */
  async handle(m: ToCore) {
    try { await this.command(m); } catch (e) { this.failed(m, e); }
  }

  private failed(m: ToCore, e: unknown) {
    console.error('live engine:', e);
    const d: Diag = { severity: 'error', code: 'E_ENGINE', message: `The live engine failed: ${e instanceof Error ? e.message : String(e)}`, fix: 'Restart the simulation; report it if it happens again.', parts: [], at: [], time: null, source: 'wasm' };
    this.halted = true;
    if (m.t === 'load' || m.t === 'edit') {
      let info: CoreInfo;
      try { info = this.info(); } catch { info = { v: this.v, engine: this.engine.name as 'js' | 'wasm', runnable: false, dt: 1e-6, pinOff: this.pinOff, netOfPoint: [], nNodes: 0, channels: null }; }
      this.post({ t: 'loaded', id: m.id, info: { ...info, runnable: false }, diags: [d], engineDiags: [], ms: 0 }, []);
    } else if (m.t === 'params') this.post({ t: 'params', id: m.id, bad: d, runnable: false }, []);
    else if (m.t === 'press' || m.t === 'text') this.post({ t: 'press', id: m.id, diag: d }, []);
    else if (m.t === 'prefer') this.post({ t: 'prefer', id: m.id, ok: false, error: d.message }, []);
    else {
      this.diags.push(d);
      const id = m.t === 'step' ? m.id : undefined;
      // a step waits for its frame; with no frame to build, any reply with its id ends the wait
      try { this.postFrame(true, id); } catch { if (id !== undefined) this.post({ t: 'press', id, diag: d }, []); }
    }
  }

  private async command(m: ToCore) {
    switch (m.t) {
      case 'prefer': {
        if (m.engine === 'js') { this.preferred = 'js'; this.post({ t: 'prefer', id: m.id, ok: true }, []); return; }
        try {
          if (!wasmAvailable()) throw new Error('WASM package not found in ui/src/engine/wasm/pkg');
          this.wasmMod = await loadWasmModule();
          this.preferred = 'wasm';
          this.post({ t: 'prefer', id: m.id, ok: true }, []);
        } catch (e) {
          this.preferred = 'js';
          this.post({ t: 'prefer', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) }, []);
        }
        return;
      }
      case 'load': {
        const t0 = performance.now();
        this.v = m.v;
        this.snaps.reset(); this.eRing.reset();
        const { diags, engineDiags } = this.load(m.doc, m.sampler);
        this.post({ t: 'loaded', id: m.id, info: this.info(), diags, engineDiags, ms: performance.now() - t0 }, []);
        this.record();
        this.postFrame(true, m.id);
        this.kick();
        return;
      }
      case 'edit': {
        const t0 = performance.now();
        this.v = m.v;
        this.snaps.reset(); this.eRing.reset();
        const r = this.edit(m.doc, m.sampler);
        if (r.reloaded) this.post({ t: 'loaded', id: m.id, info: this.info(), diags: r.diags, engineDiags: r.engineDiags, ms: performance.now() - t0 }, []);
        else this.post({ t: 'edited', id: m.id, info: this.info(), diags: r.diags, stepDiags: r.stepDiags, ms: performance.now() - t0 }, []);
        this.record();
        this.postFrame(true, m.id);
        this.kick();
        return;
      }
      case 'params': {
        let bad: Diag | null = null;
        for (const op of m.ops) { const d = this.engine.setParam(op.id, op.key, op.value); if (d) bad = d; }
        this.halted = !this.engine.runnable();
        this.post({ t: 'params', id: m.id, bad, runnable: this.engine.runnable() }, []);
        if (!this.running) { this.record(); this.postFrame(true, m.id); }
        this.kick();
        return;
      }
      case 'press': {
        const d = this.engine.setParam(m.part, m.key, m.value);
        this.post({ t: 'press', id: m.id, diag: d }, []);
        if (!this.running) { this.record(); this.postFrame(true, m.id); }
        return;
      }
      case 'text': {
        const d = this.engine.sendText ? this.engine.sendText(m.part, m.text) : { severity: 'error' as const, code: 'E_ENGINE', message: `The ${this.engine.name} engine cannot send Console text to ${m.part}.`, fix: 'Use the WASM engine.', parts: [m.part], at: [], time: null, source: this.engine.name };
        this.post({ t: 'press', id: m.id, diag: d }, []);
        if (!this.running) { this.record(); this.postFrame(true, m.id); }
        this.kick();
        return;
      }
      case 'step': {
        if (this.engine.runnable()) {
          const rep = this.engine.advance(m.n * this.engine.dt(), 200);
          this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
          if (rep.diags.length) this.diags.push(...rep.diags);
          if (rep.halted) this.halted = true;
          this.drain();
          this.record();
          this.snapStore(rep.simTime, true);
        }
        this.postFrame(true, m.id);
        return;
      }
      case 'run':
        this.running = m.on;
        this.lastLoop = performance.now();
        if (m.on) this.kick();
        return;
      case 'speed': this.speed = m.speed; this.acc = 0; this.applyDt(false); return;
      case 'sampleDt':
        this.sampleDt = m.dt > 0 ? m.dt : 1e-5;
        this.snapDt = m.snapDt > 0 ? m.snapDt : this.sampleDt;
        if (this.engine instanceof WasmEngine) this.engine.setSamplerBin(2 * this.sampleDt);
        return;
      case 'snapAt': {
        const s = this.snaps.at(m.time);
        this.post({ t: 'snap', v: this.v, req: m.req, time: s ? s.time : m.time, nodeV: s ? s.nodeV : null, pinI: s ? s.pinI : null }, s ? [s.nodeV.buffer, s.pinI.buffer] : []);
        return;
      }
      case 'snapRange': {
        const r = (this.eOn ? this.eRing.range(m.from, m.max) : null) ?? this.snaps.range(m.from, m.max);
        this.post({ t: 'snaps', v: this.v, req: m.req, n: r ? r.n : 0, rec: r ? r.rec : 0, nv: r ? r.nv : 0, data: r ? r.data : null }, r ? [r.data.buffer] : []);
        return;
      }
      case 'energyOn': this.eOn = m.on; this.eRing.reset(); return;
      case 'sampler': this.setSampler(m.sampler); return;
      case 'park': {
        if (!this.doc) return;
        const old = this.parked.get(m.key);
        if (old && old.engine !== this.engine) old.engine.dispose?.();
        this.parked.delete(m.key);
        this.parked.set(m.key, { engine: this.engine, at: performance.now(), snaps: this.snaps });
        this.snaps = new SnapRing();
        for (const [k, p] of this.parked) { if (this.parked.size <= PARK_MAX) break; p.engine.dispose?.(); this.parked.delete(k); }
        this.engine = this.preferred === 'wasm' && this.wasmMod ? this.newWasm() : new JsEngine();
        this.doc = null;
        return;
      }
      case 'drop': { const p = this.parked.get(m.key); if (p && p.engine !== this.engine) p.engine.dispose?.(); this.parked.delete(m.key); return; }
      case 'resume': {
        const t0 = performance.now();
        this.v = m.v;
        const p = this.parked.get(m.key);
        this.parked.delete(m.key);
        let diags: Diag[] = [], engineDiags: Diag[] = [];
        this.snaps = p?.snaps ?? new SnapRing();
        if (p) {
          this.engine.dispose?.();
          this.engine = p.engine;
          this.doc = m.doc;
          this.afterTopology(m.doc, m.sampler);
          // the timebase may have changed meanwhile: give the engine its max step again
          this.dtSet = NaN; this.applyDt(false);
          this.acc = 0;
          this.resetAccum();
        } else ({ diags, engineDiags } = this.load(m.doc, m.sampler));
        this.post({ t: 'loaded', id: m.id, info: this.info(), diags, engineDiags, ms: performance.now() - t0, resumed: !!p }, []);
        this.record();
        this.postFrame(true, m.id);
        this.kick();
        return;
      }
      case 'ack':
        this.acked = true;
        this.lastAck = performance.now();
        for (const b of m.bufs) if (b && b.byteLength && this.pool.length < 8) this.pool.push(b);
        if (this.dirty) this.postFrame(false);
        this.kick();
        return;
    }
  }

  /* ------------------------------------------------------------ engine load / edit (fallback rules as before) */
  private load(doc: BscDoc, sampler: SamplerSpec): { diags: Diag[]; engineDiags: Diag[] } {
    this.doc = doc;
    if (this.preferred === 'wasm' && this.wasmMod && this.engine.name !== 'wasm') { this.engine.dispose?.(); this.engine = this.newWasm(); }
    if (this.preferred === 'js' && this.engine.name !== 'js') { this.engine.dispose?.(); this.engine = new JsEngine(); }
    let ld = this.engine.load(doc);
    let ed: Diag[] = [];
    if (this.engine.name === 'wasm' && ld.some(x => x.severity === 'error')) {
      // the WASM engine cannot run this circuit; if the JS engine can, use it and say why (never silently)
      const js = new JsEngine();
      const jd = js.load(doc);
      if (!jd.some(x => x.severity === 'error')) {
        ed = ld.filter(x => x.severity === 'error').map(x => ({ ...x, severity: 'warning' as const, message: `WASM engine: ${x.message} Using the JS live engine for this circuit.` }));
        this.engine.dispose?.();
        this.engine = js;
        ld = jd;
      }
    }
    this.afterTopology(doc, sampler);
    this.applyDt(true);
    this.acc = 0;
    this.resetAccum();
    return { diags: ld, engineDiags: ed };
  }

  private edit(doc: BscDoc, sampler: SamplerSpec): { reloaded: boolean; diags: Diag[]; engineDiags: Diag[]; stepDiags: Diag[] } {
    // running on the JS fallback because WASM could not run an earlier version (e.g. no ground yet): try WASM again
    if (this.preferred === 'wasm' && this.wasmMod && this.engine.name !== 'wasm') return { reloaded: true, stepDiags: [], ...this.load(doc, sampler) };
    this.doc = doc;
    const ld = this.engine.edit(doc);
    // the edit made the circuit impossible for WASM: reload, which falls back to JS when JS can run it (and says why)
    if (this.engine.name === 'wasm' && ld.some(x => x.severity === 'error')) return { reloaded: true, stepDiags: [], ...this.load(doc, sampler) };
    this.afterTopology(doc, sampler);
    this.applyDt(true);
    let stepDiags: Diag[] = [];
    // while paused, one timestep refreshes pin currents so readouts are not stale
    if (!this.running && this.engine.runnable()) {
      const rr = this.engine.advance(this.engine.dt(), 50);
      stepDiags = rr.diags;
      if (rr.halted) this.halted = true;
    }
    this.drain();
    return { reloaded: false, diags: ld, engineDiags: [], stepDiags };
  }

  /** Max step = min(circuit dt, timebase / STEPS_PER_TIMEBASE). `reset`: a load / edit just restored the circuit's dt. */
  private applyDt(reset: boolean) {
    const e = this.engine;
    if (!this.doc || typeof e.setDt !== 'function') return;
    const base = circuitDt(this.doc, e.name);
    if (reset) this.dtSet = base;
    const want = Math.min(base, this.speed / STEPS_PER_TIMEBASE);
    this.capped = want < base;
    if (want > 0 && want !== this.dtSet) { e.setDt(want); this.dtSet = want; }
  }

  private newWasm(): LiveEngine {
    const w = new WasmEngine(this.wasmMod);
    w.lazy = true;
    return w;
  }

  private afterTopology(doc: BscDoc, sampler: SamplerSpec) {
    const off = new Int32Array(doc.parts.length + 1);
    for (let i = 0; i < doc.parts.length; i++) off[i + 1] = off[i] + doc.parts[i].pins.length;
    this.pinOff = off;
    this.halted = !this.engine.runnable();
    this.setSampler(sampler);
  }

  private info(): CoreInfo {
    const f = this.engine.frame();
    const e = this.engine;
    const hasDig = typeof e.takeDigital === 'function' && (e as any).hasDigital?.() !== false;
    const ch = hasDig && typeof e.digitalChannels === 'function' ? e.digitalChannels() : [];
    return {
      v: this.v, engine: e.name as 'js' | 'wasm', runnable: e.runnable(), dt: e.dt(), pinOff: this.pinOff,
      netOfPoint: [...f.netOfPoint], nNodes: f.nodeV.length, channels: hasDig && ch.length ? ch : null,
    };
  }

  /* ------------------------------------------------------------ sampling */
  private setSampler(s: SamplerSpec) {
    this.spec = s;
    const nop = this.engine.frame().netOfPoint;
    const np = s.pts.length >> 1;
    this.nets = new Int32Array(np);
    for (let k = 0; k < np; k++) { const n = nop.get(pkey(s.pts[2 * k], s.pts[2 * k + 1])); this.nets[k] = n === undefined ? -1 : n; }
    this.partsIdx = Int32Array.from(s.parts);
    this.eparts = this.engine instanceof WasmEngine ? this.engine.engineParts(this.partsIdx) : new Uint32Array(0);
    this.stride = 1 + np + s.parts.length;
    this.nRows = 0;
    this.pkReset();
    if (this.engine instanceof WasmEngine) this.engine.setSampler(this.nets, this.eparts, 2 * this.sampleDt);
    if (this.rows.length < this.stride * 64) this.rows = new Float64Array(this.stride * 64);
  }

  private pkReset() {
    const nc = this.stride - 1, pk = this.pk;
    if (pk.lo.length !== nc) { pk.lo = new Float64Array(nc); pk.hi = new Float64Array(nc); pk.tlo = new Float64Array(nc); pk.thi = new Float64Array(nc); }
    if (pk.tmp.length < this.stride) pk.tmp = new Float64Array(this.stride);
    pk.n = 0; pk.on = false;
  }
  /** Current values into pk.tmp ([t, channels...]). */
  private readNow() {
    const e = this.engine, tmp = this.pk.tmp;
    if (e instanceof WasmEngine) { e.sample(this.nets, this.eparts, tmp, 0); return; }
    const f = e.frame();
    tmp[0] = f.t;
    for (let k = 0; k < this.nets.length; k++) tmp[1 + k] = this.nets[k] >= 0 ? f.nodeV[this.nets[k]] : NaN;
    for (let k = 0; k < this.partsIdx.length; k++) { const pi = f.pinI[this.partsIdx[k]]; tmp[1 + this.nets.length + k] = pi ? pi[0] : NaN; }
  }
  /** Peak detect: fold the current values into the open bin; a full bin (2 sample intervals) becomes two rows. */
  private accumulate() {
    this.readNow();
    const pk = this.pk, tmp = pk.tmp, nc = this.stride - 1, t = tmp[0];
    if (pk.n === 0) {
      pk.t0 = t;
      for (let k = 0; k < nc; k++) { const v = tmp[1 + k]; pk.lo[k] = v; pk.hi[k] = v; pk.tlo[k] = t; pk.thi[k] = t; }
    } else {
      for (let k = 0; k < nc; k++) {
        const v = tmp[1 + k];
        if (v < pk.lo[k] || !(pk.lo[k] === pk.lo[k])) { pk.lo[k] = v; pk.tlo[k] = t; }
        if (v > pk.hi[k] || !(pk.hi[k] === pk.hi[k])) { pk.hi[k] = v; pk.thi[k] = t; }
      }
    }
    pk.n++;
    const bin = 2 * this.sampleDt;
    if (t - pk.t0 < bin) return;
    // two rows at the bin's first and last step: per channel the extreme that came first, then the other one. On a
    // slope those are the bin's ends, so the trace stays a slope (rows at 1/4 and 3/4 drew it as a staircase).
    for (let r = 0; r < 2; r++) {
      const off = this.reserveRow();
      this.rows[off] = r ? t : pk.t0;
      for (let k = 0; k < nc; k++) {
        const loFirst = pk.tlo[k] <= pk.thi[k];
        this.rows[off + 1 + k] = (r === 0) === loFirst ? pk.lo[k] : pk.hi[k];
      }
      this.nRows++;
    }
    this.dirty = true;
    pk.n = 0;
  }
  /** Room for one more row; returns its offset. */
  private reserveRow(): number {
    const st = this.stride;
    if ((this.nRows + 1) * st > this.rows.length) {
      if (this.nRows >= MAX_ROWS) {
        const half = this.nRows >> 1;
        for (let r = 0; r < half; r++) this.rows.copyWithin(r * st, (2 * r + 1) * st, (2 * r + 2) * st);
        this.nRows = half;
      } else {
        const n = new Float64Array(this.rows.length * 2);
        n.set(this.rows.subarray(0, this.nRows * st));
        this.rows = n;
      }
    }
    return this.nRows * st;
  }

  /** The rows the engine took itself since the last call. */
  private pullSamples() {
    const e = this.engine;
    if (!(e instanceof WasmEngine) || !e.canSample()) return;
    const st = this.stride, n = e.sampledLen();
    if (!n) return;
    const add = Math.floor(n / st);
    // a row at a time for the room: thinning when nobody reads works as for every other row
    let need = (this.nRows + add) * st;
    if (need > this.rows.length) {
      if (this.nRows + add > MAX_ROWS && this.nRows >= 2) {
        const half = this.nRows >> 1;
        for (let r = 0; r < half; r++) this.rows.copyWithin(r * st, (2 * r + 1) * st, (2 * r + 2) * st);
        this.nRows = half;
        need = (this.nRows + add) * st;
      }
      if (need > this.rows.length) {
        const g = new Float64Array(Math.max(need, this.rows.length * 2));
        g.set(this.rows.subarray(0, this.nRows * st));
        this.rows = g;
      }
    }
    const got = e.takeSamples(this.rows.subarray(this.nRows * st, this.nRows * st + add * st));
    this.nRows += Math.floor(got / st);
    if (got) this.dirty = true;
  }

  /** One row of samples at the current engine time. */
  private record() {
    this.pullSamples();
    const st = this.stride;
    if ((this.nRows + 1) * st > this.rows.length) {
      if (this.nRows >= MAX_ROWS) {
        // nobody is reading (UI not drawing): keep every other row
        const half = this.nRows >> 1;
        for (let r = 0; r < half; r++) this.rows.copyWithin(r * st, (2 * r + 1) * st, (2 * r + 2) * st);
        this.nRows = half;
      } else {
        const n = new Float64Array(this.rows.length * 2);
        n.set(this.rows.subarray(0, this.nRows * st));
        this.rows = n;
      }
    }
    const off = this.nRows * st;
    const e = this.engine;
    if (e instanceof WasmEngine) e.sample(this.nets, this.eparts, this.rows, off);
    else {
      const f = e.frame();
      this.rows[off] = f.t;
      for (let k = 0; k < this.nets.length; k++) this.rows[off + 1 + k] = this.nets[k] >= 0 ? f.nodeV[this.nets[k]] : NaN;
      for (let k = 0; k < this.partsIdx.length; k++) { const pi = f.pinI[this.partsIdx[k]]; this.rows[off + 1 + this.nets.length + k] = pi ? pi[0] : NaN; }
    }
    this.nRows++;
    this.dirty = true;
  }

  /** Digital edges and console lines since the last call. */
  private drain() {
    const e = this.engine;
    if (typeof e.takeDigital === 'function') {
      try {
        const r = e.takeDigital();
        for (let k = 0; k < r.t.length; k++) { this.dig.t.push(r.t[k]); this.dig.ch.push(r.ch[k]); this.dig.value.push(r.value[k]); }
      } catch { /* engine without digital channels */ }
    }
    if (typeof e.takeLogs === 'function') {
      try { const l = e.takeLogs(); if (l.length) { this.logs.push(...l); if (this.logs.length > 4000) this.logs.splice(0, this.logs.length - 4000); } } catch (err) { console.error('takeLogs failed', err); }
    }
  }

  private resetAccum() {
    this.nRows = 0;
    this.dig = { t: [], ch: [], value: [] };
    this.logs = [];
    this.diags = [];
    this.steps = 0; this.wallMs = 0; this.simAdv = 0; this.lag = false;
  }

  /* ------------------------------------------------------------ frames */
  private buf(n: number): Float64Array {
    const bytes = n * 8;
    const k = this.pool.findIndex(b => b.byteLength === bytes);
    if (k >= 0) return new Float64Array(this.pool.splice(k, 1)[0]);
    return new Float64Array(n);
  }

  /** Store the whole frame for the paused playhead: at the scope's sample spacing, within the time budget. */
  private snapStore(advanced: number, force = false) {
    this.snapSim += advanced;
    if (!this.doc || (!force && this.snapSim < this.snapDt / 2)) return;
    const now = performance.now();
    if (now - this.snapWin > 1000) { this.snapWin = now; this.snapMs = 0; }
    if (!force && !this.eOn && this.snapMs > SNAP_BUDGET_MS) return;
    this.snapSim = 0;
    const e = this.engine, nPins = this.pinOff[this.pinOff.length - 1];
    if (this.snapPins.length !== nPins) this.snapPins = new Float64Array(nPins);
    let time: number;
    if (e instanceof WasmEngine) {
      const r = e.fillFrame(n => { if (this.snapNode.length !== n) this.snapNode = new Float64Array(n); return this.snapNode; }, this.snapPins, this.pinOff);
      time = r.t;
    } else {
      const f = e.frame();
      time = f.t;
      if (this.snapNode.length !== f.nodeV.length) this.snapNode = new Float64Array(f.nodeV.length);
      this.snapNode.set(f.nodeV);
      const parts = this.doc.parts;
      for (let i = 0; i < parts.length; i++) {
        const pi = f.pinI[i], a = this.pinOff[i], b = this.pinOff[i + 1];
        for (let j = 0; j < b - a; j++) this.snapPins[a + j] = pi ? pi[j] ?? 0 : 0;
      }
    }
    if (this.snapMs <= SNAP_BUDGET_MS || force) this.snaps.push(time, this.snapNode, this.snapPins);
    if (this.eOn) this.eRing.push(time, this.snapNode, this.snapPins);
    this.snapMs += performance.now() - now;
  }

  private postFrame(force: boolean, reply?: number) {
    const e = this.engine;
    const nPins = this.pinOff[this.pinOff.length - 1];
    let time: number, dt: number, iters: number, nodeV: Float64Array, pinI: Float64Array;
    let extra: Record<string, Record<string, number>> | null = null;
    if (e instanceof WasmEngine) {
      pinI = this.buf(nPins);
      const r = e.fillFrame(n => this.buf(n), pinI, this.pinOff);
      time = r.t; dt = r.dt; iters = r.iters; nodeV = r.nodeV; extra = r.extra;
    } else {
      const f = e.frame();
      time = f.t; dt = e.dt(); iters = (e as any).iters ?? 0;
      nodeV = this.buf(f.nodeV.length);
      for (let k = 0; k < nodeV.length; k++) nodeV[k] = f.nodeV[k];
      pinI = this.buf(nPins);
      const parts = this.doc ? this.doc.parts : [];
      for (let i = 0; i < parts.length; i++) {
        const pi = f.pinI[i], a = this.pinOff[i], b = this.pinOff[i + 1];
        for (let j = 0; j < b - a; j++) pinI[a + j] = pi ? pi[j] ?? 0 : 0;
      }
      extra = f.extra && Object.keys(f.extra).length ? f.extra : null;
    }
    const rows = this.rows.slice(0, this.nRows * this.stride);
    const msg: FrameMsg = {
      t: 'frame', v: this.v, reply, force, time, dt, iters, nodeV, pinI, extra,
      sv: this.spec.sv, stride: this.stride, nRows: this.nRows, rows,
      dig: this.dig.t.length ? this.dig : null, logs: this.logs, diags: this.diags,
      halted: this.halted || !e.runnable(), steps: this.steps, wallMs: this.wallMs, simAdv: this.simAdv, lag: this.lag,
      maxDt: this.capped ? this.dtSet : 0,
    };
    this.resetAccum();
    this.dirty = false;
    this.acked = false;
    this.lastPost = performance.now();
    this.post(msg, [nodeV.buffer, pinI.buffer, rows.buffer]);
  }

  /* ------------------------------------------------------------ loop */
  private kick() {
    if (!this.running || this.scheduled === 'now') return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.schedule(true);
  }
  private schedule(now: boolean) {
    if (now && this.chan) { this.scheduled = 'now'; this.chan.port2.postMessage(0); return; }
    this.scheduled = 'timer';
    this.timer = setTimeout(() => { this.timer = null; this.loop(); }, now ? 0 : IDLE_MS);
  }

  private loop() {
    try { this.loopOnce(); } catch (e) {
      // halt with the error rather than stopping silently (in the worker it would take the whole engine down)
      console.error('live engine:', e);
      this.halted = true;
      this.diags.push({ severity: 'error', code: 'E_ENGINE', message: `The live engine failed: ${e instanceof Error ? e.message : String(e)}`, fix: 'Restart the simulation; report it if it happens again.', parts: [], at: [], time: null, source: 'wasm' });
      try { this.postFrame(true); } catch { /* nothing left to show */ }
    }
  }

  private loopOnce() {
    this.scheduled = 'none';
    const now = performance.now();
    const dtw = Math.min(0.1, Math.max(0, (now - this.lastLoop) / 1000));
    this.lastLoop = now;
    const stale = !this.acked && now - this.lastAck > STALE_MS;
    let busy = false;
    if (this.running && !this.halted && this.engine.runnable() && !stale) {
      const sp = this.speed;
      this.acc += sp * dtw;
      const e = this.engine, edt = e.dt();
      const t0 = performance.now();
      while (this.acc > 0) {
        const left = SLICE_MS - (performance.now() - t0);
        if (left <= 0.25) { busy = true; break; }
        // the engine takes the rows itself: it only comes back for the playhead's frame copies
        const inEngine = e instanceof WasmEngine && e.canSample() && this.stride > 1;
        // else several engine steps per sample interval: step finely and peak-detect, or one advance per sample
        const fine = !inEngine && this.sampleDt > 2 * edt && this.stride > 1;
        if (fine !== this.pk.on) { this.pk.n = 0; this.pk.on = fine; }
        const want = inEngine ? Math.min(this.acc, Math.max(this.snapDt, edt)) : fine ? Math.min(this.acc, Math.max(edt, this.sampleDt / 4)) : Math.min(this.acc, Math.max(this.sampleDt, edt));
        const rep = e.advance(want, left);
        this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
        this.acc -= rep.simTime;
        if (rep.diags.length) this.diags.push(...rep.diags);
        if (rep.steps || rep.simTime > 0) { if (inEngine) this.pullSamples(); else if (fine) this.accumulate(); else this.record(); this.snapStore(rep.simTime); }
        if (rep.halted) { this.halted = true; break; }
        if (rep.simTime <= 0) break;
      }
      this.drain();
      // more than 0.1 s of wall time behind: drop the backlog (and say so) instead of spiralling
      if (this.acc > sp * 0.1) { this.acc = 0; this.lag = true; }
      this.dirty = true;
    } else if (this.running) this.drain();
    // one frame per UI animation frame (the UI acks each); if acks stop (UI busy), still deliver samples every 250 ms
    if (this.dirty && (this.acked || now - this.lastPost > 250)) this.postFrame(false);
    if (!this.running || this.halted) return;
    if (stale) { this.schedule(false); return; }
    this.schedule(busy);
  }
}
