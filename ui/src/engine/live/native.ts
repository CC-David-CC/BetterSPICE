// The native live engine of the desktop app (0.5.0 item 4), page side. A stand-in for the WASM package's `Engine`
// class with the same methods, so the live worker's WasmEngine (engine/wasm.ts) and LiveCore drive it exactly as they
// drive WASM: the same timebase, pause, edits, scope rows, probes, MCU, MCU debugger, Logic and quality code. Each
// call goes synchronously (the live worker only) over the `bslive` URI scheme to a bs_live::Session on its own thread
// in the app (src-tauri/src/live_native.rs, crates/bs-live). The math is the same correctly rounded library in both
// engines, so the frames and rows are the same bits as WASM's.
//
// Wire format (crates/bs-live/src/lib.rs): body = document JSON for `new` / `edit`, else a JSON array of arguments with
// every float as the hex string of its bits; reply = u32 LE header length | header JSON | padding to 8 | f64 LE:
// scope rows (smp), logic edges (lg), digital edges (dg triples), the call's own numbers (n). Every reply drains what
// the engine collected, kept here so sampledLen / takeSamples / takeLogic / takeDigital / takeLogs cost no call.
//
// Round trips: a call to the app costs about 5 ms in the real exe however little it carries (measured with
// tools/qa/live-native-exe.mjs), so while the live view runs, the step loop runs in the app (`go`, bs_live
// Session::tick, paced by the timebase from the app's own clock) and the page fetches what built up once per screen
// frame with `pullAsync`, without waiting: the round trip overlaps the stepping. frame() answers from the last reply.
// Calls with the run stopped (paused Step, edits, the MCU debugger) stay synchronous, one per engine call.

const dv = new DataView(new ArrayBuffer(8));
/** A float as the hex string of its bits: exact through serde_json, whose float parser can be one unit off. */
export function f64hex(x: number): string {
  dv.setFloat64(0, x, true);
  return 'x' + dv.getBigUint64(0, true).toString(16);
}
const fx = (x: number) => (Number.isInteger(x) && Math.abs(x) < 2 ** 53 && !Object.is(x, -0) ? x : f64hex(x));

export interface Decoded { head: any; smp: Float64Array; lg: Float64Array; dg: Float64Array; nums: Float64Array }

/** Split a reply buffer (see the format above). */
export function decodeReply(buf: ArrayBuffer): Decoded {
  const u = new DataView(buf);
  const hl = u.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const start = 4 + hl + ((8 - ((4 + hl) % 8)) % 8);
  const all = new Float64Array(buf.slice(start));
  const a = head.smp | 0, b = head.lg | 0, c = 3 * (head.dg | 0);
  return { head, smp: all.subarray(0, a), lg: all.subarray(a, a + b), dg: all.subarray(a + b, a + b + c), nums: all.subarray(a + b + c) };
}

/** A failed call, shaped like the WASM build's EngineError (message + diags) so wasm.ts toDiags reads it the same. */
function engineError(head: any): Error {
  const e = new Error(String(head?.msg ?? 'The native live engine failed.'));
  e.name = 'EngineError';
  (e as any).diags = Array.isArray(head?.diags) ? head.diags : [];
  return e;
}

/** The transport failed (no app, scheme blocked, engine thread gone): LiveCore goes back to WASM. */
export class NativeIoError extends Error {
  constructor(msg: string) { super(msg); this.name = 'NativeIoError'; }
}

/** Synchronous transport: (op, body, session) -> reply buffer and the session id the app answered with. */
export type Transport = (op: string, body: string, sid: number) => { buf: ArrayBuffer; sid: number };
/** The same, without waiting (the run's `pull`); rejects with a NativeIoError. */
export type AsyncTransport = (op: string, body: string, sid: number) => Promise<{ buf: ArrayBuffer; sid: number }>;

/** The bslive base URL for this platform: `http://bslive.localhost/` on Windows (`https:` when the page itself is
 *  https), `bslive://localhost/` on macOS and Linux (Tauri's custom scheme convention). */
export function nativeBase(ua: string, protocol: string): string {
  return /Windows/i.test(ua) ? `${protocol === 'https:' ? 'https' : 'http'}://bslive.localhost/` : 'bslive://localhost/';
}

/** Synchronous XHR (allowed in workers; the live worker is the only caller). */
export function xhrTransport(base: string): Transport {
  return (op, body, sid) => {
    const x = new XMLHttpRequest();
    x.open('POST', base + op + (sid ? `?s=${sid}` : ''), false);
    x.responseType = 'arraybuffer';
    x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
    try { x.send(body); } catch (e) { nativeStats.ioErrors++; throw new NativeIoError(`native live engine unreachable: ${e instanceof Error ? e.message : String(e)}`); }
    if (x.status !== 200 || !(x.response instanceof ArrayBuffer)) { nativeStats.ioErrors++; throw new NativeIoError(`native live engine answered ${x.status}`); }
    return { buf: x.response, sid: Number(x.getResponseHeader('x-bslive-session') || sid) };
  };
}

/** Asynchronous XHR on the same scheme (the same requests as xhrTransport, so the same headers and CORS answers). */
export function xhrAsyncTransport(base: string): AsyncTransport {
  return (op, body, sid) => new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', base + op + (sid ? `?s=${sid}` : ''), true);
    x.responseType = 'arraybuffer';
    x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
    const bad = (why: string) => { nativeStats.ioErrors++; fail(new NativeIoError(why)); };
    x.onload = () => {
      if (x.status !== 200 || !(x.response instanceof ArrayBuffer)) bad(`native live engine answered ${x.status}`);
      else ok({ buf: x.response, sid: Number(x.getResponseHeader('x-bslive-session') || sid) });
    };
    x.onerror = () => bad('native live engine unreachable');
    x.onabort = () => bad('native live engine call aborted');
    try { x.send(body); } catch (e) { bad(`native live engine unreachable: ${e instanceof Error ? e.message : String(e)}`); }
  });
}

/** What the run in the app did since the last pull (bs_live `pull`). */
export interface PullReply {
  steps: number; t: number; sim: number; wallMs: number; lag: boolean; stopped: boolean; on: boolean; diags: unknown[];
  snapSim: number; snaps: { n: number; nv: number; np: number; data: Float64Array; offs: Float64Array }; trows: Float64Array;
}

/** Time spent in calls: wall ms in the transport (round trips) and in the engine's own advance (from its reports);
 *  per operation: calls, wall ms, ms inside the engine (the reply's `us`), kB answered. The QA tools read it from the
 *  live worker (self.__bsNativeStats). */
export const nativeStats = { calls: 0, rttMs: 0, advMs: 0, advRttMs: 0, steps: 0, ioErrors: 0, ops: {} as Record<string, { n: number; ms: number; engMs: number; kb: number }> };
try { (globalThis as any).__bsNativeStats = nativeStats; } catch { /* no global */ }

/** The `Engine` class of a WASM-package look-alike over a transport (pass it to `new WasmEngine(mod)`). */
export function nativeModule(t: Transport, ta?: AsyncTransport, par = false): { Engine: new (json: string) => any; native: true } {
  class Engine {
    private sid = 0;
    private smp: Float64Array[] = [];
    private smpLen = 0;
    private lg: number[] = [];
    private dg: { t: number[]; ch: number[]; value: number[] } = { t: [], ch: [], value: [] };
    private logs: { t: number; part: string; text: string }[] = [];
    private nop: any = null;
    /** this.f is the engine's current frame (no call since the reply it came from changed the engine) */
    private fresh = false;
    /** the run is on in the app (go .. pull stop): frame() answers with the frame of the last reply, the newest known */
    private running = false;
    private hasFrame = false;
    // the frame object, refilled per call like the WASM one
    private f: any = { t: 0, dt: 0, iters: 0, nodeV: new Float64Array(0), pinI: new Float64Array(0), pinIFlat: new Float64Array(0), pinOffsets: new Uint32Array(1), extra: {} };

    constructor(json: string) {
      // `par`: the engine may load its devices on several threads (live_native.rs spawn; one thread by default)
      const r = this.call(par ? 'new?par=1' : 'new', json);
      // a document the engine refuses: end the session at once (its thread) and throw like WASM
      if (!r.head.ok) { this.free(); throw engineError(r.head); }
    }

    private call(op: string, body: string): Decoded {
      const t0 = performance.now();
      this.fresh = false;
      const { buf, sid } = t(op, body, this.sid);
      return this.take(op, buf, sid, performance.now() - t0);
    }
    /** A reply: its statistics, and the rows, edges and console lines it drained, kept in arrival order. That is the
     *  engine's order: core.ts never makes a call while a pull is on its way (it waits for it first). */
    private take(op: string, buf: ArrayBuffer, sid: number, ms: number): Decoded {
      nativeStats.calls++; nativeStats.rttMs += ms;
      if (sid) this.sid = sid;
      const r = decodeReply(buf);
      const st = nativeStats.ops[op] ??= { n: 0, ms: 0, engMs: 0, kb: 0 };
      st.n++; st.ms += ms; st.engMs += (Number(r.head.us) || 0) / 1000; st.kb += buf.byteLength / 1024;
      if (r.smp.length) { this.smp.push(r.smp.slice()); this.smpLen += r.smp.length; }
      for (let k = 0; k < r.lg.length; k++) this.lg.push(r.lg[k]);
      for (let k = 0; k + 2 < r.dg.length; k += 3) { this.dg.t.push(r.dg[k]); this.dg.ch.push(r.dg[k + 1]); this.dg.value.push(r.dg[k + 2]); }
      if (Array.isArray(r.head.logs)) for (const l of r.head.logs) this.logs.push({ t: Number(l.t), part: String(l.part ?? ''), text: String(l.text ?? '') });
      return r;
    }
    private args(op: string, a: unknown[]): Decoded { return this.call(op, JSON.stringify(a)); }
    private must(op: string, a: unknown[]): Decoded { const r = this.args(op, a); if (!r.head.ok) throw engineError(r.head); return r; }

    advance(simSec: number, maxSteps: number) {
      const t0 = performance.now();
      const r = this.args('advance', [f64hex(simSec), fx(maxSteps)]);
      const h = r.head;
      if (h.ok) { nativeStats.advRttMs += performance.now() - t0; nativeStats.advMs += Number(h.wall_ms) || 0; nativeStats.steps += Number(h.steps) || 0; }
      if (!h.ok) throw engineError(h);
      return { steps: h.steps, rejected: h.rejected, t: h.t, advanced: h.advanced, budget_hit: h.budget_hit, wall_ms: h.wall_ms, stopped: h.stopped, diags: h.diags ?? [] };
    }
    setDt(dt: number) { this.args('setDt', [f64hex(dt)]); }
    /** The frame numbers of a reply (from `at` in its own numbers) into this.f. */
    private keepFrame(r: Decoded, at: number) {
      const h = r.head, f = this.f, n = r.nums;
      const nv = h.nv | 0, np = h.np | 0, nparts = h.nparts | 0;
      if (f.nodeV.length !== nv) f.nodeV = new Float64Array(nv);
      f.nodeV.set(n.subarray(at, at + nv));
      if (f.pinIFlat.length !== np) { f.pinIFlat = new Float64Array(np); f.pinI = f.pinIFlat; }
      f.pinIFlat.set(n.subarray(at + nv, at + nv + np));
      if (f.pinOffsets.length !== nparts + 1) f.pinOffsets = new Uint32Array(nparts + 1);
      for (let k = 0; k <= nparts; k++) f.pinOffsets[k] = n[at + nv + np + k];
      f.t = h.t; f.dt = h.dt; f.iters = h.iters; f.extra = h.extra ?? {};
      this.fresh = true; this.hasFrame = true;
    }
    frame() {
      if (this.fresh || (this.running && this.hasFrame)) return this.f;
      this.keepFrame(this.must('frame', []), 0);
      return this.f;
    }
    /** One slice of the live loop in one call (bs_live `run`): advance in chunks of `chunk` until `acc` is covered or
     *  `maxMs` is used; the rows and edges come with it; `snaps` whole frames (t, nodeV, pins in engine order) for the
     *  playhead, `offs` the engine's pin offsets; with `frame` the frame to show (frame() then costs no call). */
    runSlice(o: { acc: number; chunk: number; maxMs: number; snapSim: number; snapHalf: number; maxSnaps: number; frame: boolean; tRows: boolean }) {
      const t0 = performance.now();
      const r = this.args('run', [f64hex(o.acc), f64hex(o.chunk), f64hex(o.maxMs), f64hex(o.snapSim), f64hex(o.snapHalf), fx(o.maxSnaps), !!o.frame, !!o.tRows]);
      const h = r.head;
      if (!h.ok) throw engineError(h);
      nativeStats.advRttMs += performance.now() - t0; nativeStats.steps += Number(h.steps) || 0;
      const nv = h.nv | 0, np = h.np | 0, nparts = h.nparts | 0, k = h.snaps | 0, rec = 1 + nv + np;
      const data = r.nums.slice(0, k * rec), at = k * rec + (h.trows | 0);
      const trows = r.nums.slice(k * rec, at);
      let offs: Float64Array;
      if (h.frame) { this.keepFrame(r, at); offs = r.nums.slice(at + nv + np, at + nv + np + nparts + 1); }
      else offs = r.nums.slice(at, at + nparts + 1);
      return { steps: Number(h.steps) || 0, t: Number(h.tr), busy: !!h.busy, stopped: !!h.stopped, diags: h.diags ?? [], snapSim: Number(h.snap_sim), snaps: { n: k, nv, np, data, offs }, trows };
    }
    /** Run in the app on its own (bs_live `go`): speed (timebase), chunk (sim seconds per advance while a frame copy
     *  or a time-only row is due), snapHalf (run time between copies), maxSnaps (copies per pull), tRows (a time-only
     *  row per chunk: no probes), snapSim (run time since the last copy). Called while running: new settings only. */
    go(o: { speed: number; chunk: number; snapHalf: number; maxSnaps: number; tRows: boolean; snapSim: number }) {
      this.must('go', [f64hex(o.speed), f64hex(o.chunk), f64hex(o.snapHalf), fx(o.maxSnaps), !!o.tRows, f64hex(o.snapSim)]);
      this.running = true;
    }
    /** What the run did since the last pull, waiting for it; `stop` ends the run. */
    pull(stop: boolean): PullReply {
      const t0 = performance.now();
      const r = this.args('pull', [!!stop, true]);
      if (stop) this.running = false;
      return this.pullReply(r, t0);
    }
    /** The same without waiting (once per screen frame while running). */
    pullAsync(): Promise<PullReply> {
      if (!ta) return Promise.reject(new NativeIoError('no asynchronous transport'));
      const t0 = performance.now();
      return ta('pull', '[false,true]', this.sid).then(({ buf, sid }) => this.pullReply(this.take('pull', buf, sid, performance.now() - t0), t0));
    }
    private pullReply(r: Decoded, t0: number): PullReply {
      const h = r.head;
      if (!h.ok) { this.running = false; throw engineError(h); }
      if (!h.on) this.running = false;
      nativeStats.advRttMs += performance.now() - t0; nativeStats.steps += Number(h.steps) || 0; nativeStats.advMs += Number(h.wall_ms) || 0;
      const nv = h.nv | 0, np = h.np | 0, nparts = h.nparts | 0, k = h.snaps | 0, rec = 1 + nv + np;
      const data = r.nums.slice(0, k * rec), at = k * rec + (h.trows | 0);
      const trows = r.nums.slice(k * rec, at);
      this.keepFrame(r, at);
      const offs = r.nums.slice(at + nv + np, at + nv + np + nparts + 1);
      return { steps: Number(h.steps) || 0, t: Number(h.tr), sim: Number(h.sim) || 0, wallMs: Number(h.wall_ms) || 0, lag: !!h.lag, stopped: !!h.stopped, on: !!h.on, diags: h.diags ?? [], snapSim: Number(h.snap_sim), snaps: { n: k, nv, np, data, offs }, trows };
    }
    sample(nets: ArrayLike<number>, parts: ArrayLike<number>, out: Float64Array) {
      const r = this.must('sample', [Array.from(nets), Array.from(parts)]);
      out.set(r.nums.subarray(0, Math.min(out.length, r.nums.length)));
    }
    setSampler(nets: ArrayLike<number>, parts: ArrayLike<number>, bin: number) {
      // a new sampler drops the rows of the old one (Live::set_sampler): so do the ones kept here
      this.smp = []; this.smpLen = 0;
      this.must('setSampler', [Array.from(nets), Array.from(parts), f64hex(bin)]);
    }
    setSamplerBin(bin: number) { this.must('setSamplerBin', [f64hex(bin)]); }
    setLogic(nets: ArrayLike<number>, thr: ArrayLike<number>) {
      // a new watch starts a new log (Live::set_logic)
      this.lg = [];
      this.must('setLogic', [Array.from(nets), Array.from(thr, x => f64hex(x))]);
    }
    takeLogic(): Float64Array { const out = Float64Array.from(this.lg); this.lg = []; return out; }
    sampledLen(): number { return this.smpLen; }
    takeSamples(out: Float64Array): number {
      let n = 0;
      while (this.smp.length && n < out.length) {
        const c = this.smp[0], k = Math.min(c.length, out.length - n);
        out.set(c.subarray(0, k), n);
        n += k;
        if (k === c.length) this.smp.shift(); else this.smp[0] = c.subarray(k);
      }
      this.smpLen -= n;
      return n;
    }
    digitalChannels() { return this.must('digitalChannels', []).head.v ?? []; }
    takeDigital() {
      const d = this.dg;
      this.dg = { t: [], ch: [], value: [] };
      return { t: Float64Array.from(d.t), ch: Uint32Array.from(d.ch), value: Float64Array.from(d.value) };
    }
    takeLogs() { const l = this.logs; this.logs = []; return l; }
    netOfPoint() { if (this.nop === null) this.nop = this.must('netOfPoint', []).head.v ?? {}; return this.nop; }
    netNames() { return this.must('netNames', []).head.v ?? []; }
    partIds() { return this.must('partIds', []).head.v ?? []; }
    setParam(id: string, key: string, value: number) { this.must('setParam', [id, key, f64hex(value)]); }
    rampParam(id: string, key: string, value: number, firstSpan: number, maxSpan: number) { this.must('rampParam', [id, key, f64hex(value), f64hex(firstSpan), f64hex(maxSpan)]); }
    sendText(id: string, text: string) { this.must('sendText', [id, text]); }
    debug(id: string, cmdJson: string) { return this.must('debug', [id, cmdJson]).head.v; }
    debugHalted(): string { return String(this.must('debugHalted', []).head.v ?? ''); }
    edit(json: string) {
      this.nop = null;
      const r = this.call('edit', json);
      if (!r.head.ok) throw engineError(r.head);
    }
    diags() { return this.must('diags', []).head.v ?? []; }
    free() { if (this.sid) { try { this.args('free', []); } catch { /* the app is gone */ } this.sid = 0; } }
  }
  return { Engine, native: true };
}
