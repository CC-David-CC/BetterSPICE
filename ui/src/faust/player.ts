// The Web Audio graph that plays a compiled Faust program (proposals/faust-web/PROPOSAL.md, point 3):
//
//   source -> input gain (volts) -> per-input switch -> merger -> Faust node -> node gain -> splitter -> left/right
//        -> meters (V), and -> monitor gain -> clamp ±1 -> out
//
// Sample value 1.0 is 1 V in an exported program, and an op-amp at its rails gives 13 V, so nothing reaches the
// speakers without the monitor gain (full scale per volt, low by default, faded in) and the clamp at ±1 (a
// WaveShaperNode, which also gives 0 for a value that is not a number). The meters read the chosen outputs in volts,
// before the monitor gain, and see values that are not numbers. The graph runs on any BaseAudioContext: the page's
// AudioContext, and an OfflineAudioContext in the tests. The Faust node is faustwasm's AudioWorkletNode
// (FaustMonoDspGenerator.createNode), which loads its processor from a blob: URL: the CSP allows blob: in script-src
// for it (web/_headers, src-tauri/tauri.conf.json). A new program of the same inputs and outputs replaces the node in
// place (swap): the two nodes run side by side for SWAP_SECONDS while their node gains cross, then the old one goes.
// The `circuit` signal is a buffer of one channel per program input (the circuit's own sources, in volts): a splitter
// takes it past the input gain, each channel to its input's switch.
import { FaustMonoDspGenerator } from '@grame/faustwasm/dist/esm/index.js';
import type { FaustCompiled } from './compile';
import { loopFrames, signalSamples, type SignalSpec } from './signals';

/** Fade of the monitor gain when the program starts, stops or the level changes. */
export const FADE_SECONDS = 0.05;
/** Crossfade between the old and the new node of a swap. */
export const SWAP_SECONDS = 0.02;

export interface Peaks { left: number; right: number; nonFinite: boolean }

export const dbToGain = (db: number) => (db <= -120 ? 0 : 10 ** (db / 20));

export class FaustGraph {
  readonly ctx: BaseAudioContext;
  readonly inputs: number;
  readonly outputs: number;
  private current: AudioWorkletNode;
  private nodeGain: GainNode;
  private source: AudioScheduledSourceNode | null = null;
  private file: AudioBuffer | null = null;
  private drive: AudioBuffer | null = null;
  private split: ChannelSplitterNode | null = null;
  private readonly inputGain: GainNode;
  private readonly inMerger: ChannelMergerNode;
  private readonly switches: GainNode[];
  private readonly splitter: ChannelSplitterNode;
  private readonly merger: ChannelMergerNode;
  private readonly meters: [AnalyserNode, AnalyserNode];
  private readonly monitor: GainNode;
  private readonly clamp: WaveShaperNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  private route: [number, number] = [0, 0];
  private spec: SignalSpec | null = null;
  private monitorDb = -20;

  private running = false;

  private constructor(ctx: BaseAudioContext, node: AudioWorkletNode, inputs: number, outputs: number) {
    this.ctx = ctx; this.current = node; this.inputs = inputs; this.outputs = outputs;
    this.inputGain = ctx.createGain();
    this.switches = Array.from({ length: inputs }, () => ctx.createGain());
    this.inMerger = ctx.createChannelMerger(Math.max(1, inputs));
    this.switches.forEach((g, i) => { this.inputGain.connect(g); g.connect(this.inMerger, 0, i); });
    if (inputs > 0) this.inMerger.connect(node);
    this.splitter = ctx.createChannelSplitter(Math.max(1, outputs));
    this.nodeGain = ctx.createGain();
    node.connect(this.nodeGain).connect(this.splitter);
    this.merger = ctx.createChannelMerger(2);
    this.meters = [ctx.createAnalyser(), ctx.createAnalyser()];
    for (const m of this.meters) m.fftSize = 2048;
    this.buf = new Float32Array(2048);
    this.monitor = ctx.createGain();
    this.monitor.gain.value = 0;
    this.clamp = ctx.createWaveShaper();
    this.clamp.curve = new Float32Array([-1, 1]);
    this.clamp.oversample = 'none';
    this.merger.connect(this.monitor).connect(this.clamp).connect(ctx.destination);
    this.setOutputs(0, Math.min(1, outputs - 1));
  }

  /** Builds the graph of a compiled program on `ctx`. The node starts with the program's initial control values. */
  static async create(ctx: BaseAudioContext, p: FaustCompiled, name: string): Promise<FaustGraph> {
    return new FaustGraph(ctx, await makeNode(ctx, p, name), p.summary.inputs, p.summary.outputs);
  }

  /** The program's node as it plays now (a swap replaces it). */
  get node(): AudioWorkletNode { return this.current; }

  /** Whether `p` can replace the program in place: the same numbers of inputs and outputs. */
  fits(p: FaustCompiled) { return p.summary.inputs === this.inputs && p.summary.outputs === this.outputs; }

  /** Replaces the program by `p` (which `fits`), its sliders at `values` (path to value): the new node starts at
   *  `when`, the two cross over SWAP_SECONDS, then the old node is disconnected. Resolves once the new node runs. */
  async swap(p: FaustCompiled, name: string, values: Record<string, number> = {}, when?: number): Promise<void> {
    if (!this.fits(p)) throw new Error('the new program has other inputs or outputs');
    const node = await makeNode(this.ctx, p, name);
    for (const [path, v] of Object.entries(values)) setParamOf(node, path, v);
    const t = Math.max(when ?? 0, this.ctx.currentTime);
    const old = this.current, oldGain = this.nodeGain, ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(1, t + SWAP_SECONDS);
    oldGain.gain.setValueAtTime(1, t);
    oldGain.gain.linearRampToValueAtTime(0, t + SWAP_SECONDS);
    if (this.inputs > 0) this.inMerger.connect(node);
    node.connect(ng).connect(this.splitter);
    this.current = node; this.nodeGain = ng;
    // the old node goes once the audio clock is past the crossfade (a silent source ends there)
    const tick = this.ctx.createConstantSource();
    tick.offset.value = 0;
    tick.connect(oldGain);
    tick.onended = () => { tick.disconnect(); old.disconnect(); oldGain.disconnect(); (old as unknown as { destroy?: () => void }).destroy?.(); };
    tick.start(t);
    tick.stop(t + SWAP_SECONDS + 0.01);
  }

  /** Which inputs get the signal (the others get silence). */
  setInputs(on: boolean[]) { this.switches.forEach((g, i) => { g.gain.value = on[i] ? 1 : 0; }); }

  /** Which program outputs go to the left and the right channel (and to the two meters). */
  setOutputs(left: number, right: number) {
    const clampIdx = (k: number) => Math.max(0, Math.min(this.outputs - 1, k));
    this.route = [clampIdx(left), clampIdx(right)];
    this.splitter.disconnect();
    this.splitter.connect(this.merger, this.route[0], 0);
    this.splitter.connect(this.merger, this.route[1], 1);
    this.splitter.connect(this.meters[0], this.route[0]);
    this.splitter.connect(this.meters[1], this.route[1]);
  }

  setParam(path: string, value: number) { setParamOf(this.current, path, value); }

  /** The buffer of the `circuit` signal: one channel per program input, in volts. Takes effect at the next setSignal. */
  setDrive(b: AudioBuffer | null) { this.drive = b; }

  /** The input signal: replaces the source, at `when` (context time). A `file` signal plays `file` in a loop, its full
   *  scale at the level in volts (the last file given, if none); `circuit` plays the drive (setDrive) in a loop. */
  setSignal(spec: SignalSpec, file?: AudioBuffer | null, when = this.ctx.currentTime) {
    const old = this.source, oldSplit = this.split;
    this.split = null;
    this.spec = spec;
    if (file !== undefined) this.file = file;
    this.inputGain.gain.setValueAtTime(spec.volts, when);
    let src: AudioScheduledSourceNode;
    if (spec.kind === 'sine') {
      const o = this.ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = spec.freq;
      src = o;
    } else if (spec.kind === 'file') {
      const s = this.ctx.createBufferSource();
      s.buffer = this.file; s.loop = true;
      src = s;
    } else if (spec.kind === 'circuit') {
      const s = this.ctx.createBufferSource();
      s.buffer = this.drive; s.loop = true;
      src = s;
    } else {
      const sr = this.ctx.sampleRate, n = loopFrames(spec.kind, sr);
      const b = this.ctx.createBuffer(1, n, sr);
      b.copyToChannel(signalSamples(spec.kind, sr, n), 0);
      const s = this.ctx.createBufferSource();
      s.buffer = b; s.loop = true;
      src = s;
    }
    if (spec.kind === 'circuit') {
      const sp = this.ctx.createChannelSplitter(Math.max(1, this.inputs));
      src.connect(sp);
      this.switches.forEach((g, i) => sp.connect(g, i));
      this.split = sp;
    } else src.connect(this.inputGain);
    if (this.running) src.start(when);
    this.source = src;
    if (old) { try { old.stop(when); } catch { /* not started */ } old.onended = () => { old.disconnect(); oldSplit?.disconnect(); }; }
  }

  /** The input level alone, in volts peak. */
  setVolts(volts: number) {
    if (this.spec) this.spec = { ...this.spec, volts };
    this.inputGain.gain.setTargetAtTime(volts, this.ctx.currentTime, 0.01);
  }

  /** The monitor level, in dB of full scale per volt. */
  setMonitor(db: number) {
    this.monitorDb = db;
    if (this.running) this.monitor.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, FADE_SECONDS / 3);
  }

  /** Starts the signal and fades the monitor in. */
  start(when = this.ctx.currentTime) {
    if (this.running) return;
    this.running = true;
    this.source?.start(when);
    const g = this.monitor.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(0, when);
    g.linearRampToValueAtTime(dbToGain(this.monitorDb), when + FADE_SECONDS);
  }

  /** Fades out and stops the signal; resolves once the fade is over. */
  stop(): Promise<void> {
    if (!this.running) return Promise.resolve();
    this.running = false;
    const t = this.ctx.currentTime, g = this.monitor.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + FADE_SECONDS);
    try { this.source?.stop(t + FADE_SECONDS); } catch { /* not started */ }
    return new Promise(res => setTimeout(res, FADE_SECONDS * 1000 + 20));
  }

  /** Cuts the output at once (a value that is not a number reached a meter). */
  mute() {
    this.running = false;
    this.monitor.gain.cancelScheduledValues(0);
    this.monitor.gain.value = 0;
    try { this.source?.stop(); } catch { /* not started */ }
  }

  /** The peak voltage of the left and right outputs over the meters' last 2048 samples. */
  peaks(): Peaks {
    let nonFinite = false;
    const peak = (m: AnalyserNode) => {
      m.getFloatTimeDomainData(this.buf);
      let p = 0;
      for (let i = 0; i < this.buf.length; i++) {
        const v = this.buf[i];
        if (!Number.isFinite(v)) { nonFinite = true; continue; }
        const a = v < 0 ? -v : v;
        if (a > p) p = a;
      }
      return p;
    };
    const left = peak(this.meters[0]), right = this.route[1] === this.route[0] ? left : peak(this.meters[1]);
    return { left, right, nonFinite };
  }

  /** Disconnects everything; the graph cannot be used again. */
  dispose() {
    this.mute();
    for (const n of [this.source, this.split, this.inputGain, ...this.switches, this.inMerger, this.current, this.nodeGain, this.splitter, this.merger, ...this.meters, this.monitor, this.clamp]) n?.disconnect();
    (this.current as unknown as { destroy?: () => void }).destroy?.();
  }
}

async function makeNode(ctx: BaseAudioContext, p: FaustCompiled, name: string): Promise<AudioWorkletNode> {
  const gen = new FaustMonoDspGenerator();
  const node = await gen.createNode(ctx, name, { module: p.module, json: p.json, shaKey: p.shaKey, soundfiles: {} } as never);
  if (!node) throw new Error('faustwasm could not start the program in the audio device.');
  return node as unknown as AudioWorkletNode;
}

const setParamOf = (node: AudioWorkletNode, path: string, value: number) => (node as unknown as { setParamValue(p: string, v: number): void }).setParamValue(path, value);
