// LiveCore: owns the live engine (WASM, with the JS engine as per-document fallback) and runs it free of the UI's
// frame loop. In the Web Worker (live.worker.ts) it uses a whole core when the requested speed needs it: each slice
// advances for up to SLICE_MS, samples the scope / logic-analyzer points after every chunk, then yields so commands
// (setParam, edit, press, ...) are handled within a few ms. One frame is posted per UI animation frame (the UI acks
// each one), so the core never floods the UI thread and the frame rate follows the display (60, 120, 144 Hz ...).
import type { BscDoc, Diag, LiveEngine } from '../types';
import { pkey } from '../types';
import { JsEngine } from '../js/JsEngine';
import { WasmEngine, wasmAvailable, loadWasmModule, toDiags } from '../wasm';
import { PARK_MAX, TAPPED, type CoreInfo, type FrameMsg, type FromCore, type LiveQuality, type SamplerSpec, type ToCore } from './protocol';
import { SnapRing } from './snaps';
import { McuDebugCore } from '../mcuDebugCore';
import { nativeModule, xhrTransport, xhrAsyncTransport, nativeStats } from './native';
import type { AutoReport } from '../wasm';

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
/** How often the live step is re-tuned to keep the timebase (ms of wall time per measuring window). */
const TUNE_MS = 300;
/** Live quality Fast holds sine sources above FAST_K / timebase at their average: at 1 ms/s those above 1 MHz, at 1 s/s
 *  those above 1 kHz. A sine needs 20 steps a cycle (Wave::max_step), so one that stays costs at most 20 000 steps a
 *  real second. */
const FAST_K = 1000;
/** Native live engine (desktop, 'auto'): circuits with at least this many parts run on it. Below, a step costs a few
 *  us and a call to the app (a synchronous round trip) costs more than the 1.4x it saves; perf-original measured WASM
 *  1.37-1.41x slower per step on 137- and 578-part boards. */
const NATIVE_PARTS = 100;
/** 0.6.0: 'auto' runs circuits of NATIVE_PARTS or more on the native engine. A call to the app costs 2-5 ms in the
 *  real exe (WebView2) however little it carries, so the native session runs the step loop on its own thread and the
 *  page fetches what built up once per screen frame without waiting (go / pull). Measured in the real exe
 *  (tools/qa/live-native-exe.mjs, the same frames bit for bit): a 578-part board covers 1.34-1.36x the simulated time
 *  per second of WASM, a 137-part board keeps its timebase at 37 us/step against 51; small circuits stay on WASM. In
 *  0.5.0 the page called the app per slice and ran 0.37x of WASM. */
const AUTO_NATIVE = true;
/** Native engine: each advance call carries at least this much engine work (ms), so the round trip stays small next
 *  to it. The scope rows are taken by the engine on every step whatever the call size; only the playhead copies come
 *  at that spacing. Never past what the timebase allows (acc). */
const NATIVE_CALL_MS = 2;
/** Native engine, one call per slice (runSlice): at most this many whole-frame copies for the paused playhead come back
 *  with one slice (each is the whole circuit; the page's own SNAP_BUDGET_MS still applies on top). Also per pull of
 *  the native engine's own run. */
const NATIVE_MAX_SNAPS = 4;
/** Paused Step and the refresh after a paused edit: a budget of engine steps per dt asked for (at least STEP_MIN), not
 *  of wall time, so they take the same steps on every engine and machine (a wall budget cut a slow engine short). */
const STEP_SPAN = 20;
const STEP_MIN = 2000;
const stepBudget = (n: number) => Math.max(STEP_MIN, STEP_SPAN * Math.max(1, n));
/** Commands that leave the native engine's own run going (applied between two of its slices, at the engine time it
 *  reached): a numeric parameter, a button, Console text, and the ones that do not touch the engine. Everything else
 *  stops the run first, so it finds the engine where the page knows it. */
const AUTO_KEEP: ReadonlySet<ToCore['t']> = new Set(['press', 'text', 'ack', 'snapAt', 'snapRange', 'energyOn', 'drop']);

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
  /** the circuit's own live max step (circuitDt), and the window over which the step is tuned to keep the timebase */
  private dtBase = NaN;
  private quality: LiveQuality = 'exact';
  /** sources held at their average for Fast (ids, real frequency), the key of that set and the frequency limit */
  private simplified: { id: string; freq: number }[] = [];
  private simpKey = '';
  private simplifyAbove = 0;
  private tuneWall = 0;
  private tuneSim = 0;
  private tuneBusy = 0;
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
  /** current probes: doc part index | pin << 24 (SamplerSpec.parts) */
  private partsIdx = new Uint32Array(0);
  /** quantity probes: part id and readout key (SamplerSpec.ro), columns after the currents */
  private ro: { id: string; key: string }[] = [];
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
  /** the engine thresholds the logic-analyzer nets on every step (SamplerSpec.logic): frames carry their edges */
  private logicOn = false;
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
  /** the MCU debugger: armed MCUs, the one holding the circuit, a Step running to the next statement */
  private mdbg = new McuDebugCore();
  /** the native live engine (desktop): its base URL (null: none), the switch, the module, and a failed transport */
  private nativeBase: string | null = null;
  private nativeMode: 'auto' | 'on' | 'off' = 'auto';
  private nativeMod: any = null;
  private nativeBroken = false;
  /** native: a whole slice per call (runSlice); off only to compare with the call-per-step path (bs.liveNativeSlice) */
  private nativeSliceOn = true;
  /** native: the engine runs the loop on its own thread (go / pull); off only to compare (bs.liveNativeLoop) */
  private nativeAutoOn = true;
  /** the native engine's own run is on, its settings, the pull on its way (commands wait for it) */
  private autoRun = false;
  private autoKey = '';
  private autoP: Promise<void> | null = null;
  private autoHold = 0;
  private autoLast = 0;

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
    // the engine time this command takes effect at (the tolerance band repeats it there); reads only, changes nothing
    // the native engine's pull on its way comes first: no other call to the app overtakes it (the replies keep the
    // engine's order), and a command that stops the run finds what the run did up to there
    if (this.autoP && m.t !== 'ack' && m.t !== 'snapAt' && m.t !== 'snapRange') {
      this.autoHold++;
      try { while (this.autoP) await this.autoP; } finally { this.autoHold--; }
    }
    if (this.autoRun && !this.autoKeeps(m)) this.autoHalt();
    if (TAPPED.has(m.t)) { const e = this.engine as any; this.post({ t: 'at', kind: m.t, time: typeof e.tNow === 'number' ? e.tNow : e.frame().t }, []); }
    try { await this.command(m); } catch (e) { this.failed(m, e); }
  }

  /** A command the native engine's own run carries on through (AUTO_KEEP; numeric parameters in Exact and Balanced). */
  private autoKeeps(m: ToCore): boolean {
    if (m.t === 'press') return typeof m.value === 'number' || typeof m.value === 'boolean';
    if (AUTO_KEEP.has(m.t)) return true;
    // a parameter that is not a number reloads the part (an edit), and Fast may swap the held sources (an edit too)
    return m.t === 'params' && this.quality !== 'fast' && m.ops.every(o => (typeof o.value === 'number' || typeof o.value === 'boolean') && o.key !== 'variant');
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
      case 'native': {
        this.nativeBase = m.base; this.nativeMode = m.mode; this.nativeSliceOn = m.slice !== false; this.nativeAutoOn = m.loop !== false;
        this.nativeMod = m.base && typeof XMLHttpRequest !== 'undefined' ? nativeModule(xhrTransport(m.base), xhrAsyncTransport(m.base), m.par === true) : null;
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
        for (const op of m.ops) {
          this.patchDoc(op.id, op.key, op.value);
          // a source held at its average keeps amplitude 0 in the engine until it is slow enough again (refreshSimplified)
          if (this.simplified.some(x => x.id === op.id) && (op.key === 'amp' || op.key === 'phase' || op.key === 'freq')) continue;
          // a slider dragged while running turns the value like a pot (rampParam); typed values, a paused run and the
          // JS engine set it at once
          const d = m.ramp && this.running && typeof op.value === 'number' && this.engine.rampParam
            ? this.engine.rampParam(op.id, op.key, op.value, m.ramp[0], m.ramp[1])
            : this.engine.setParam(op.id, op.key, op.value);
          if (d) bad = d;
        }
        this.refreshSimplified();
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
        if (this.mdbg.halted) this.mdbg.resume(this.engine, x => this.post(x, []));
        if (this.engine.runnable() && !this.mdbg.halted) {
          const e = this.engine;
          const rep = e instanceof WasmEngine ? e.advanceSteps(m.n * e.dt(), stepBudget(m.n)) : e.advance(m.n * e.dt(), 200);
          this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
          if (rep.diags.length) this.diags.push(...rep.diags);
          if (rep.halted) this.halted = true;
          // the steps reached a breakpoint: say so (the toolbar step stops there like the live run)
          if (this.mdbg.armed.size) { const dm = this.mdbg.poll(this.engine); if (dm) this.post(dm, []); }
          this.drain();
          this.record();
          this.snapStore(rep.simTime, true);
        }
        this.postFrame(true, m.id);
        return;
      }
      case 'debug': {
        const msgs = this.mdbg.command(this.engine, m.part, m.cmd, m.id);
        // a program stopped (this MCU, or another one in the same instant): the live view holds there
        if (this.mdbg.halted) this.running = false;
        for (const x of msgs) this.post(x, []);
        if (m.cmd.op !== 'state') { this.drain(); this.record(); this.postFrame(true); this.kick(); }
        return;
      }
      case 'run':
        this.running = m.on;
        this.lastLoop = performance.now();
        if (m.on) this.kick();
        // the native engine's run stopped (handle): show where it stopped (no loop comes to post it)
        else if (this.dirty && this.acked) this.postFrame(false);
        return;
      case 'speed':
        this.speed = m.speed; this.acc = 0;
        if (m.quality) this.quality = m.quality;
        this.applyDt(false);
        this.refreshSimplified();
        return;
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
        this.engine = this.preferred === 'wasm' && this.wasmMod ? this.newWasm(false) : new JsEngine();
        this.doc = null;
        this.mdbg.clear();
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
    const ldoc = this.liveDoc(doc);
    const nat = this.useNative(doc);
    if (this.preferred === 'wasm' && this.wasmMod && (this.engine.name !== 'wasm' || this.isNative(this.engine) !== nat)) { this.engine.dispose?.(); this.engine = this.newWasm(nat); }
    if (this.preferred === 'js' && this.engine.name !== 'js') { this.engine.dispose?.(); this.engine = new JsEngine(); }
    const io0 = nativeStats.ioErrors;
    let ld = this.engine.load(ldoc);
    if (this.isNative(this.engine) && nativeStats.ioErrors !== io0) {
      // the app did not answer (an older app, the scheme blocked): WASM from now on
      console.error('native live engine unavailable; using the WASM engine:', ld.map(d => d.message).join(' '));
      this.nativeBroken = true;
      this.engine.dispose?.();
      this.engine = this.newWasm(false);
      ld = this.engine.load(ldoc);
    }
    let ed: Diag[] = [];
    if (this.engine.name === 'wasm' && ld.some(x => x.severity === 'error')) {
      // the WASM engine cannot run this circuit; if the JS engine can, use it and say why (never silently)
      // a JS engine that throws on the circuit is no fallback: WASM's own message stays (beta hunt HN12 / HM1: a bare buzzer,
      // speaker or csa threw TypeError in the JS load and halted the live view, where WASM said "no ground")
      const js = new JsEngine();
      let jd: Diag[] | null = null;
      try { jd = js.load(ldoc); } catch (e) { console.error('JS live engine could not load the circuit:', e); }
      if (jd && !jd.some(x => x.severity === 'error')) {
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
    if (this.preferred === 'wasm' && this.wasmMod && (this.engine.name !== 'wasm' || (this.isNative(this.engine) && this.nativeBroken))) return { reloaded: true, stepDiags: [], ...this.load(doc, sampler) };
    this.doc = doc;
    const ld = this.engine.edit(this.liveDoc(doc));
    // the edit made the circuit impossible for WASM: reload, which falls back to JS when JS can run it (and says why)
    if (this.engine.name === 'wasm' && ld.some(x => x.severity === 'error')) return { reloaded: true, stepDiags: [], ...this.load(doc, sampler) };
    this.afterTopology(doc, sampler);
    this.applyDt(true);
    let stepDiags: Diag[] = [];
    // while paused, one timestep refreshes pin currents so readouts are not stale
    if (!this.running && this.engine.runnable() && !this.mdbg.halted) {
      const e = this.engine;
      const rr = e instanceof WasmEngine ? e.advanceSteps(e.dt(), stepBudget(1)) : e.advance(e.dt(), 50);
      stepDiags = rr.diags;
      if (rr.halted) this.halted = true;
    }
    this.drain();
    return { reloaded: false, diags: ld, engineDiags: [], stepDiags };
  }

  /** Max step = min(circuit dt, timebase / STEPS_PER_TIMEBASE). `reset`: a load / edit just restored the circuit's dt.
   *  tuneDt may then raise it while the engine cannot keep up with the timebase. */
  private applyDt(reset: boolean) {
    const e = this.engine;
    if (!this.doc || typeof e.setDt !== 'function') return;
    const base = circuitDt(this.doc, e.name);
    this.dtBase = base;
    if (reset) this.dtSet = base;
    const want = Math.min(base, this.speed / STEPS_PER_TIMEBASE);
    this.capped = want !== base;
    if (want > 0 && want !== this.dtSet) { e.setDt(want); this.dtSet = want; }
    this.tuneWall = 0; this.tuneSim = 0; this.tuneBusy = 0;
  }

  /** The circuit the live engine runs: the document itself, except in Live quality Fast, where each sine source faster
   *  than FAST_K / timebase is held at its average (amplitude 0, offset kept). Its step limit (20 steps a cycle) would
   *  otherwise hold every step short. Records which sources, for the warnings. */
  private liveDoc(doc: BscDoc): BscDoc {
    const { list, above } = this.fastList(doc);
    this.simplified = list; this.simpKey = list.map(x => x.id).join(',');
    this.simplifyAbove = list.length ? above : 0;
    if (!list.length) return doc;
    const ids = new Set(list.map(x => x.id));
    return { ...doc, parts: doc.parts.map(p => ids.has(p.id) ? { ...p, p: { ...(p.p ?? {}), amp: 0, freq: 0, phase: 0 } } : p) };
  }

  private fastList(doc: BscDoc): { list: { id: string; freq: number }[]; above: number } {
    if (this.quality !== 'fast' || !(this.speed > 0)) return { list: [], above: 0 };
    const above = FAST_K / this.speed;
    const list: { id: string; freq: number }[] = [];
    for (const p of doc.parts) {
      if (p.type !== 'vsin' && p.type !== 'isin') continue;
      const pp = (p.p ?? {}) as Record<string, unknown>;
      const f = typeof pp.freq === 'number' ? pp.freq : 50, a = typeof pp.amp === 'number' ? pp.amp : (p.type === 'vsin' ? 5 : 1e-3);
      if (f > above && a !== 0) list.push({ id: p.id, freq: f });
    }
    return { list, above };
  }

  /** Quality or timebase changed: when the set of held sources changes, give the engine the new circuit (an edit keeps
   *  the state, as a part edit does). */
  private refreshSimplified() {
    if (!this.doc) return;
    const key = this.fastList(this.doc).list.map(x => x.id).join(',');
    if (key === this.simpKey) return;
    this.edit(this.doc, this.spec);
    this.dirty = true;
  }

  /** Keep the document copy current for parameter edits that go straight to the engine (no new document follows). */
  private patchDoc(id: string, key: string, value: unknown) {
    const d = this.doc;
    if (!d || !d.parts.some(p => p.id === id)) return;
    this.doc = { ...d, parts: d.parts.map(p => p.id === id ? { ...p, p: { ...(p.p ?? {}), [key]: value } } : p) };
  }

  /** Keep the timebase: when the engine covers less simulated time per real second than asked at the circuit's own
   *  step (a 2 ns step at 1 ms/s needs 500,000 steps a second), raise the live max step, at most to
   *  timebase / STEPS_PER_TIMEBASE; when it keeps up with time to spare, bring the step back toward the circuit's.
   *  Measured over TUNE_MS windows of wall time. Simulate (F5) never sees this: it is the live view's step only. */
  private tuneDt(wallMs: number, simAdv: number, busyMs: number) {
    const e = this.engine;
    if (this.quality === 'exact' || !this.doc || typeof e.setDt !== 'function' || !(this.dtSet > 0) || !(this.dtBase > 0)) return;
    this.tuneWall += wallMs; this.tuneSim += simAdv; this.tuneBusy += busyMs;
    if (this.tuneWall < TUNE_MS) return;
    const sp = this.speed;
    const cover = this.tuneSim / (sp * this.tuneWall / 1000), cpu = this.tuneBusy / this.tuneWall;
    this.tuneWall = 0; this.tuneSim = 0; this.tuneBusy = 0;
    const lo = Math.min(this.dtBase, sp / STEPS_PER_TIMEBASE), hi = Math.max(lo, sp / STEPS_PER_TIMEBASE);
    let next = this.dtSet;
    if (cover < 0.9 && this.dtSet < hi) next = Math.min(hi, this.dtSet * Math.min(8, Math.max(1.5, 1.2 / Math.max(cover, 1e-3))));
    else if (cover >= 0.98 && cpu < 0.35 && this.dtSet > lo) next = Math.max(lo, this.dtSet / 1.5);
    if (next !== this.dtSet && next > 0) { e.setDt(next); this.dtSet = next; this.capped = next !== this.dtBase; }
  }

  private newWasm(native = false): LiveEngine {
    const w = new WasmEngine(native && this.nativeMod ? this.nativeMod : this.wasmMod);
    w.lazy = true;
    if (native && this.nativeMod) (w as any).isNative = true;
    return w;
  }

  private isNative(e: LiveEngine): boolean { return !!(e as any).isNative; }

  /** Run this circuit on the native engine: desktop app, the transport works, and the switch says so ('auto': heavy
   *  circuits only, NATIVE_PARTS). Same calls, same frames (bs_live), so the choice changes speed only. */
  private useNative(doc: BscDoc): boolean {
    if (!this.nativeMod || this.nativeBroken || this.nativeMode === 'off') return false;
    return this.nativeMode === 'on' || (AUTO_NATIVE && doc.parts.length >= NATIVE_PARTS);
  }

  private afterTopology(doc: BscDoc, sampler: SamplerSpec) {
    const off = new Int32Array(doc.parts.length + 1);
    for (let i = 0; i < doc.parts.length; i++) off[i + 1] = off[i] + doc.parts[i].pins.length;
    this.pinOff = off;
    this.halted = !this.engine.runnable();
    this.setSampler(sampler);
    for (const x of this.mdbg.apply(this.engine, doc)) this.post(x, []);
  }

  private info(): CoreInfo {
    const f = this.engine.frame();
    const e = this.engine;
    const hasDig = typeof e.takeDigital === 'function' && (e as any).hasDigital?.() !== false;
    const ch = hasDig && typeof e.digitalChannels === 'function' ? e.digitalChannels() : [];
    return {
      v: this.v, engine: e.name as 'js' | 'wasm', native: this.isNative(e), runnable: e.runnable(), dt: e.dt(), pinOff: this.pinOff,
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
    this.partsIdx = Uint32Array.from(s.parts);
    // quantity probes read a part's readout after the currents (an engine entry with READOUT_ENTRY; the JS engine reads
    // its frame's extra by key)
    this.ro = (s.ro ?? []).map(r => ({ id: this.doc?.parts[r.part]?.id ?? '', key: r.key }));
    if (this.engine instanceof WasmEngine) {
      const pe = this.engine.engineParts(this.partsIdx), re = this.engine.readoutEntries(s.ro ?? []);
      this.eparts = new Uint32Array(pe.length + re.length); this.eparts.set(pe); this.eparts.set(re, pe.length);
    } else this.eparts = new Uint32Array(0);
    this.stride = 1 + np + s.parts.length + this.ro.length;
    this.nRows = 0;
    this.pkReset();
    if (this.engine instanceof WasmEngine) this.engine.setSampler(this.nets, this.eparts, 2 * this.sampleDt);
    // nets on the logic analyzer: every step in the engine, so no edge between two rows is lost
    const lg = s.logic ?? [], e = this.engine;
    this.logicOn = e instanceof WasmEngine && e.canLogic() && lg.length > 0;
    if (e instanceof WasmEngine && e.canLogic()) e.setLogic(Int32Array.from(lg, x => (x.pt >= 0 && x.pt < np ? this.nets[x.pt] : -1)), Float64Array.from(lg, x => x.thr));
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
    for (let k = 0; k < this.partsIdx.length; k++) { const q = this.partsIdx[k], pi = f.pinI[q & 0xFFFFFF]; tmp[1 + this.nets.length + k] = pi ? pi[q >>> 24] ?? NaN : NaN; }
    this.roInto(f, tmp, 1 + this.nets.length + this.partsIdx.length);
  }
  /** The quantity probes' readouts of frame `f` into `out` from `off` (the JS engine's path). */
  private roInto(f: { extra?: Record<string, Record<string, number>> }, out: Float64Array, off: number) {
    for (let k = 0; k < this.ro.length; k++) { const r = this.ro[k], v = f.extra?.[r.id]?.[r.key]; out[off + k] = typeof v === 'number' ? v : NaN; }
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
    this.roomForRow();
    const off = this.nRows * this.stride;
    const e = this.engine;
    if (e instanceof WasmEngine) e.sample(this.nets, this.eparts, this.rows, off);
    else {
      const f = e.frame();
      this.rows[off] = f.t;
      for (let k = 0; k < this.nets.length; k++) this.rows[off + 1 + k] = this.nets[k] >= 0 ? f.nodeV[this.nets[k]] : NaN;
      for (let k = 0; k < this.partsIdx.length; k++) { const q = this.partsIdx[k], pi = f.pinI[q & 0xFFFFFF]; this.rows[off + 1 + this.nets.length + k] = pi ? pi[q >>> 24] ?? NaN : NaN; }
      this.roInto(f, this.rows, off + 1 + this.nets.length + this.partsIdx.length);
    }
    this.nRows++;
    this.dirty = true;
  }

  /** Room in rows for one more row (thinning when nobody reads, as for every other row). */
  private roomForRow() {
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
  }

  /** The native engine: one slice of the loop below in one call to the app (runSlice), the same advance calls in the
   *  same chunks as the WASM path, so the same steps, rows and frames; it saves the round trips (one per advance, one
   *  per playhead copy, one per frame shown). The rows come from the engine's sampler (probes) or, with none, as one
   *  time-only row per chunk like record(); the playhead copies within the page's budget. */
  private nativeSlice(e: WasmEngine, edt: number): { covered: number; busy: boolean } {
    const now = performance.now();
    if (now - this.snapWin > 1000) { this.snapWin = now; this.snapMs = 0; }
    const snapsOk = !!this.doc && (this.eOn || this.snapMs <= SNAP_BUDGET_MS);
    const tRows = this.stride <= 1;
    const chunk = tRows ? Math.max(this.sampleDt, edt) : Math.max(this.snapDt, edt);
    // the frame to show always comes with the slice: the UI's ack posts the next frame outside this loop, and a frame
    // call of its own is a whole round trip (about 5 ms in the real exe, against 0.03 ms of engine work)
    const rep = e.runSlice({ acc: this.acc, chunk, maxMs: SLICE_MS, snapSim: this.snapSim, snapHalf: this.snapDt / 2, maxSnaps: snapsOk ? NATIVE_MAX_SNAPS : 0, frame: true, tRows });
    this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
    this.acc -= rep.simTime;
    if (rep.diags.length) this.diags.push(...rep.diags);
    if (rep.steps || rep.simTime > 0) {
      this.pullSamples();
      for (let k = 0; k < rep.trows.length; k++) { this.roomForRow(); this.rows[this.nRows * this.stride] = rep.trows[k]; this.nRows++; this.dirty = true; }
      this.snapSim = rep.snapSim;
      const s = rep.snaps, rec = 1 + s.nv + s.np, nPins = this.pinOff[this.pinOff.length - 1];
      if (s.n) {
        const t1 = performance.now();
        if (this.snapPins.length !== nPins) this.snapPins = new Float64Array(nPins);
        if (this.snapNode.length !== s.nv) this.snapNode = new Float64Array(s.nv);
        for (let k = 0; k < s.n; k++) {
          const at = k * rec;
          this.snapNode.set(s.data.subarray(at + 1, at + 1 + s.nv));
          e.mapPins(s.data, s.offs, this.snapPins, this.pinOff, at + 1 + s.nv);
          if (this.snapMs <= SNAP_BUDGET_MS) this.snaps.push(s.data[at], this.snapNode, this.snapPins);
          if (this.eOn) this.eRing.push(s.data[at], this.snapNode, this.snapPins);
        }
        this.snapMs += performance.now() - t1;
      }
    }
    if (rep.halted) {
      this.halted = true;
      if (nativeStats.ioErrors) this.nativeBroken = true;
    }
    return { covered: rep.simTime, busy: rep.busy };
  }

  /* ------------------------------------------------------------ the native engine's own run */
  /** The native engine runs the loop itself: desktop, the switch on, and nothing that needs the page between two
   *  chunks (an armed MCU debugger polls after each, a Step across a wait runs as fast as it goes). */
  private autoFits(fast: boolean): boolean {
    const e = this.engine;
    return this.nativeAutoOn && !fast && !this.mdbg.armed.size && !this.mdbg.halted && this.isNative(e) && e instanceof WasmEngine && e.canAuto() && (this.stride <= 1 || e.canSample());
  }

  /** The run's settings, as the page's own loop would chunk it (loopOnce, the engine taking the rows). */
  private autoCfg() {
    const tRows = this.stride <= 1, now = performance.now();
    if (now - this.snapWin > 1000) { this.snapWin = now; this.snapMs = 0; }
    const snapsOk = !!this.doc && (this.eOn || this.snapMs <= SNAP_BUDGET_MS);
    return { speed: this.speed, chunk: tRows ? this.sampleDt : this.snapDt, snapHalf: this.snapDt / 2, maxSnaps: snapsOk ? NATIVE_MAX_SNAPS : 0, tRows, snapSim: this.snapSim };
  }

  /** Start the run or change its settings, and fetch what it did when the last fetch has been shown. */
  private autoStep(now: number, stale: boolean) {
    const e = this.engine as WasmEngine;
    const cfg = this.autoCfg();
    const key = `${cfg.speed}|${cfg.chunk}|${cfg.snapHalf}|${cfg.maxSnaps}|${cfg.tRows}`;
    if (!this.autoRun || key !== this.autoKey) {
      try { e.autoGo(cfg); } catch (err) {
        // the app did not take it: halt with the error (the next load or edit runs on WASM when the app is gone)
        console.error('native live engine:', err);
        this.autoRun = false; this.halted = true; this.dirty = true;
        this.diags.push(...toDiags(err));
        if (nativeStats.ioErrors) this.nativeBroken = true;
        return;
      }
      if (!this.autoRun) this.autoLast = now;
      this.autoRun = true; this.autoKey = key;
    }
    // one fetch at a time, none while a command waits for it, none while the UI is not drawing (the run then stops
    // by itself after STALE_MS) and none before the last one was posted
    if (this.autoP || this.autoHold || stale || this.dirty) return;
    this.autoP = e.autoPullAsync().then(rep => {
      this.autoP = null;
      try { this.autoTake(e, rep); } catch (err) { console.error('native live engine:', err); this.halted = true; this.autoRun = false; }
      this.loop();
    });
  }

  /** Stop the run and take what it did up to there (the engine then stands where the page knows it). */
  private autoHalt() {
    const e = this.engine;
    this.autoRun = false;
    if (!(e instanceof WasmEngine) || !this.isNative(e)) return;
    this.autoTake(e, e.autoPull(true));
  }

  /** What the run did: the same bookkeeping as the page's own loop (steps, rows, playhead copies, timebase tuning). */
  private autoTake(e: WasmEngine, rep: AutoReport) {
    if (e !== this.engine) return;
    const now = performance.now();
    const wall = Math.max(0, now - this.autoLast);
    this.autoLast = now;
    this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
    if (rep.diags.length) this.diags.push(...rep.diags);
    if (rep.lag) this.lag = true;
    if (rep.steps || rep.simTime > 0) {
      this.pullSamples();
      for (let k = 0; k < rep.trows.length; k++) { this.roomForRow(); this.rows[this.nRows * this.stride] = rep.trows[k]; this.nRows++; }
      this.snapSim = rep.snapSim;
      const s = rep.snaps, rec = 1 + s.nv + s.np, nPins = this.pinOff[this.pinOff.length - 1];
      if (s.n) {
        const t1 = performance.now();
        if (now - this.snapWin > 1000) { this.snapWin = now; this.snapMs = 0; }
        if (this.snapPins.length !== nPins) this.snapPins = new Float64Array(nPins);
        if (this.snapNode.length !== s.nv) this.snapNode = new Float64Array(s.nv);
        for (let k = 0; k < s.n; k++) {
          const at = k * rec;
          this.snapNode.set(s.data.subarray(at + 1, at + 1 + s.nv));
          e.mapPins(s.data, s.offs, this.snapPins, this.pinOff, at + 1 + s.nv);
          if (this.snapMs <= SNAP_BUDGET_MS) this.snaps.push(s.data[at], this.snapNode, this.snapPins);
          if (this.eOn) this.eRing.push(s.data[at], this.snapNode, this.snapPins);
        }
        this.snapMs += performance.now() - t1;
      }
    }
    this.drain();
    this.dirty = true;
    if (rep.halted) {
      this.halted = true;
      this.autoRun = false;
      if (nativeStats.ioErrors) this.nativeBroken = true;
    } else if (!rep.on) this.autoRun = false;
    else this.tuneDt(wall, rep.simTime, rep.wallMs);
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
    const ldig = this.logicOn && e instanceof WasmEngine ? e.takeLogic() : null;
    const msg: FrameMsg = {
      t: 'frame', v: this.v, reply, force, time, dt, iters, nodeV, pinI, extra,
      sv: this.spec.sv, stride: this.stride, nRows: this.nRows, rows,
      dig: this.dig.t.length ? this.dig : null, ldig, logs: this.logs, diags: this.diags,
      halted: this.halted || !e.runnable(), steps: this.steps, wallMs: this.wallMs, simAdv: this.simAdv, lag: this.lag,
      maxDt: this.capped ? this.dtSet : 0, baseDt: this.dtBase > 0 ? this.dtBase : 0,
      simplified: this.simplified, simplifyAbove: this.simplifyAbove,
    };
    this.resetAccum();
    this.dirty = false;
    this.acked = false;
    this.lastPost = performance.now();
    this.post(msg, [nodeV.buffer, pinI.buffer, rows.buffer]);
  }

  /* ------------------------------------------------------------ loop */
  private kick() {
    if ((!this.running && this.mdbg.fast === null) || this.scheduled === 'now') return;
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
    // Step across a wait runs the circuit as fast as it goes to the next statement, whatever the timebase
    const fast = this.mdbg.fast !== null;
    // Play while a program holds the circuit: it carries on first (unless the same instant stops one again)
    if (this.running && this.mdbg.halted && !this.mdbg.resume(this.engine, x => this.post(x, []))) this.running = false;
    // the native engine runs the loop on its own thread: the page only fetches what it did, once per screen frame;
    // while a fetch is on its way nothing else calls the app (the replies keep the engine's order)
    if (this.autoP) {
      if (this.dirty && (this.acked || now - this.lastPost > 250)) this.postFrame(false);
      this.schedule(false);
      return;
    }
    const go = (this.running || fast) && !this.halted && this.engine.runnable();
    if (go && this.autoFits(fast)) {
      this.autoStep(now, stale);
      if (this.dirty && (this.acked || now - this.lastPost > 250)) this.postFrame(false);
      if (!this.halted) this.schedule(false);
      return;
    }
    if (this.autoRun) this.autoHalt();
    if ((this.running || fast) && !this.halted && this.engine.runnable() && (!stale || fast)) {
      const sp = this.speed;
      if (fast) this.acc = Infinity; else this.acc += sp * dtw;
      const e = this.engine, edt = e.dt();
      const t0 = performance.now();
      let covered = 0;
      // the native engine: the whole slice in one call (never while a debugger may stop a program, or a Step runs)
      if (this.nativeSliceOn && !fast && !this.mdbg.armed.size && this.isNative(e) && e instanceof WasmEngine && e.canRunSlice() && (this.stride <= 1 || e.canSample())) {
        const r = this.nativeSlice(e, edt);
        covered = r.covered; busy = r.busy;
      } else while (this.acc > 0) {
        const left = SLICE_MS - (performance.now() - t0);
        if (left <= 0.25) { busy = true; break; }
        // the engine takes the rows itself: it only comes back for the playhead's frame copies
        const inEngine = e instanceof WasmEngine && e.canSample() && this.stride > 1;
        // else several engine steps per sample interval: step finely and peak-detect, or one advance per sample
        const fine = !inEngine && this.sampleDt > 2 * edt && this.stride > 1;
        if (fine !== this.pk.on) { this.pk.n = 0; this.pk.on = fine; }
        let want = inEngine ? Math.min(this.acc, Math.max(this.snapDt, edt)) : fine ? Math.min(this.acc, Math.max(edt, this.sampleDt / 4)) : Math.min(this.acc, Math.max(this.sampleDt, edt));
        // native: bigger calls (the engine still takes every row), but never while a debugger may stop the program
        if (inEngine && this.isNative(e) && !this.mdbg.armed.size) {
          const usps = nativeStats.steps > 50 ? (nativeStats.advMs * 1000) / nativeStats.steps : 50;
          want = Math.min(this.acc, Math.max(want, edt * Math.max(1, Math.floor((NATIVE_CALL_MS * 1000) / Math.max(1, usps)))));
        }
        const rep = e.advance(want, left);
        this.steps += rep.steps; this.wallMs += rep.wallMs; this.simAdv += rep.simTime;
        this.acc -= rep.simTime; covered += rep.simTime;
        if (rep.diags.length) this.diags.push(...rep.diags);
        if (rep.steps || rep.simTime > 0) { if (inEngine) this.pullSamples(); else if (fine) this.accumulate(); else this.record(); this.snapStore(rep.simTime); }
        if (rep.halted) {
          this.halted = true;
          // the app stopped answering: the next load or edit runs on WASM
          if (this.isNative(e) && nativeStats.ioErrors) this.nativeBroken = true;
          break;
        }
        // a program stopped at a breakpoint or a step: the live view holds at that instant
        if (this.mdbg.armed.size) { const dm = this.mdbg.poll(e); if (dm) { this.post(dm, []); if (dm.halt) this.running = false; break; } }
        if (rep.simTime <= 0) break;
      }
      this.drain();
      // more than 0.1 s of wall time behind: drop the backlog (and say so) instead of spiralling
      if (fast) this.acc = 0;
      else if (this.acc > sp * 0.1) { this.acc = 0; this.lag = true; }
      if (!fast) this.tuneDt(dtw * 1000, covered, performance.now() - t0);
      this.dirty = true;
    } else if (this.running) this.drain();
    // one frame per UI animation frame (the UI acks each); if acks stop (UI busy), still deliver samples every 250 ms
    if (this.dirty && (this.acked || now - this.lastPost > 250)) this.postFrame(false);
    if ((!this.running && this.mdbg.fast === null) || this.halted) return;
    if (stale && this.mdbg.fast === null) { this.schedule(false); return; }
    this.schedule(busy);
  }
}
