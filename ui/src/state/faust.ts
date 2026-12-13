// The Faust panel's state (panels/faust/FaustPanel.tsx): the program the Export Faust dialog handed over with Listen,
// the test signal and levels, the program's sliders, and what plays (proposals/faust-web/PROPOSAL.md, phase 1).
//
// Play: a dk program is exported again at the audio device's rate (it holds matrices per rate and runs the nearest
// one, which would detune the circuit), compiled by the Faust worker, checked offline for one second on the input it
// is about to get (render.ts safetyCheck), and only then connected to the speakers through faust/player.ts.
import { signal } from '@preact/signals';
import type { BscDoc } from '@/engine/types';
import type { FaustOptions } from '@/engine/wasm';
import type { FaustCompiled, FaustControl } from '@/faust/compile';
import type { FaustGraph, Peaks } from '@/faust/player';
import { signalSamples, type SignalSpec } from '@/faust/signals';

/** What the dialog hands over: the circuit, the export options and the program they gave. */
export interface FaustSession {
  doc: BscDoc;
  opts: FaustOptions;
  /** The method of the program the dialog shows (`auto` resolved). */
  method: 'sos' | 'dk' | 'wdf';
  text: string;
  /** The file name the export offers, without `.dsp`: the program compiles under it. */
  base: string;
  /** The names of the program's inputs and outputs, in order. */
  inputNames: string[];
  outputNames: string[];
}

export type FaustPhase = 'idle' | 'loading' | 'compiling' | 'checking' | 'playing' | 'error';

export interface FaustSettings {
  signal: SignalSpec;
  /** Which inputs get the signal. */
  inputsOn: boolean[];
  left: number;
  right: number;
  /** Monitor level, dB of full scale per volt. */
  monitorDb: number;
}

export const faustSession = signal<FaustSession | null>(null);
export const faustPhase = signal<FaustPhase>('idle');
/** The error of the last Play, or a note on what plays. */
export const faustMessage = signal('');
export const faustSettings = signal<FaustSettings>({ signal: { kind: 'sine', freq: 1000, volts: 0.1 }, inputsOn: [true], left: 0, right: 0, monitorDb: -20 });
/** The program's sliders, from the last compile. */
export const faustControls = signal<FaustControl[]>([]);
/** Slider values set in the panel, by label (they carry over a new program with the same sliders). */
export const faustValues = signal<Record<string, number>>({});
export const faustMeter = signal<Peaks | null>(null);
/** The program as it plays: compiled at the device's rate. */
export const faustPlaying = signal<{ compiled: FaustCompiled; sr: number; reexported: boolean } | null>(null);

let audio: AudioContext | null = null;
let graph: FaustGraph | null = null;
let seq = 0;
let raf = 0;
let cache: { text: string; compiled: FaustCompiled } | null = null;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);

/** The level and frequency of the circuit's own first input source (a vsin's `amp` and `freq`), for the defaults. */
function sourceDefaults(s: FaustSession): { volts: number; freq: number } {
  const part = (s.doc.parts ?? []).find((p: { id?: string }) => p.id === s.inputNames[0]) as { p?: Record<string, unknown> } | undefined;
  const p = part?.p ?? {};
  return { volts: Math.max(0.001, num(p.amp, 0.1)), freq: Math.max(1, num(p.freq, 1000)) };
}

/** Takes a program from the Export Faust dialog and shows the Faust tab of the dock. A program that plays stops. */
export async function listenTo(s: FaustSession) {
  await stopFaust();
  const d = sourceDefaults(s);
  const prev = faustSettings.value;
  faustSession.value = s;
  faustSettings.value = {
    signal: { ...prev.signal, volts: d.volts, freq: d.freq },
    inputsOn: s.inputNames.map(() => true),
    left: 0, right: Math.min(1, s.outputNames.length - 1), monitorDb: prev.monitorDb,
  };
  faustControls.value = [];
  faustPhase.value = 'idle';
  faustMessage.value = '';
  const { dockExtra } = await import('@/panels/dock-state');
  dockExtra.value = 'faust';
}

function inputSamples(set: FaustSettings, n: number, sr: number): Float32Array[] {
  const frames = Math.round(sr);
  const one = signalSamples(set.signal.kind, sr, frames, set.signal.freq);
  for (let i = 0; i < one.length; i++) one[i] *= set.signal.volts;
  return Array.from({ length: n }, (_, i) => (set.inputsOn[i] ? one : new Float32Array(frames)));
}

/** Values to apply: the panel's, by label, else the program's defaults. */
function controlValues(cs: FaustControl[]): Record<string, number> {
  const v = faustValues.value, out: Record<string, number> = {};
  for (const c of cs) if (c.kind === 'hslider' || c.kind === 'vslider' || c.kind === 'nentry') out[c.path] = Math.min(c.max, Math.max(c.min, v[c.label] ?? c.init));
  return out;
}

export async function playFaust() {
  const s = faustSession.value;
  if (!s || faustPhase.value === 'playing') return;
  const my = ++seq;
  const live = () => my === seq;
  // the context is made in the click, so the browser lets it play
  audio ??= new AudioContext({ latencyHint: 'playback' });
  const ctx = audio;
  void ctx.resume();
  const sr = ctx.sampleRate;
  try {
    faustMessage.value = '';
    let text = s.text;
    if (s.method === 'dk') {
      faustPhase.value = 'compiling';
      const W = await import('@/engine/wasm');
      text = (await W.exportFaustProgram(s.doc, { ...s.opts, sr: [sr] })).text;
      if (!live()) return;
    }
    const F = await import('@/faust/client');
    let compiled = cache?.text === text ? cache.compiled : null;
    if (!compiled) {
      faustPhase.value = 'compiling';
      compiled = await F.compileFaust(text, s.base, { onStage: st => { if (live()) faustPhase.value = st; } });
      cache = { text, compiled };
    }
    if (!live()) return;
    const cs = compiled.summary.controls;
    faustControls.value = cs;
    const controls = controlValues(cs);
    const set = faustSettings.value;
    faustPhase.value = 'checking';
    const chk = await F.checkFaust(compiled, sr, inputSamples(set, compiled.summary.inputs, sr), controls, s.outputNames);
    if (!live()) return;
    if (!chk.ok) { faustPhase.value = 'error'; faustMessage.value = chk.reason; return; }
    const { FaustGraph } = await import('@/faust/player');
    const g = await FaustGraph.create(ctx, compiled, s.base);
    if (!live()) { g.dispose(); return; }
    g.setInputs(set.inputsOn);
    g.setOutputs(set.left, set.right);
    g.setMonitor(set.monitorDb);
    for (const [p, v] of Object.entries(controls)) g.setParam(p, v);
    g.setSignal(set.signal);
    g.start();
    graph = g;
    faustPlaying.value = { compiled, sr, reexported: s.method === 'dk' };
    faustPhase.value = 'playing';
    meterLoop();
  } catch (e) {
    if (!live()) return;
    const fe = e as { message?: string; line?: number | null; cancelled?: boolean };
    if (fe.cancelled) { faustPhase.value = 'idle'; return; }
    faustPhase.value = 'error';
    faustMessage.value = fe.line ? `Faust compile error at line ${fe.line}: ${fe.message}` : String(fe.message ?? e);
  }
}

function meterLoop() {
  cancelAnimationFrame(raf);
  let last = 0;
  const tick = (t: number) => {
    if (!graph) return;
    if (t - last > 80) {
      last = t;
      const p = graph.peaks();
      faustMeter.value = p;
      if (p.nonFinite) {
        graph.mute();
        faustPhase.value = 'error';
        faustMessage.value = 'The program gave a value that is not a number while it played, so its output is muted. Lower the input level and press Play again.';
        void stopFaust(false);
        return;
      }
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

/** Stops what plays (with a short fade) or what is being prepared. `idle`: back to the idle state (not after an
 *  error, whose message stays). */
export async function stopFaust(idle = true) {
  const my = ++seq;
  cancelAnimationFrame(raf);
  const g = graph;
  graph = null;
  faustPlaying.value = null;
  faustMeter.value = null;
  if (idle && faustPhase.value !== 'error') faustPhase.value = 'idle';
  if (g) { await g.stop(); g.dispose(); }
  // the device sleeps until the next Play (unless one started meanwhile)
  if (audio && my === seq) void audio.suspend();
}

/** Changes settings; what plays follows at once. A higher input level is not checked again offline: the meters
 *  mute a program that then gives a value that is not a number. */
export function setFaustSettings(patch: Partial<FaustSettings>) {
  const prev = faustSettings.value;
  const next = { ...prev, ...patch };
  faustSettings.value = next;
  const g = graph;
  if (!g) return;
  if (patch.signal) {
    if (next.signal.kind !== prev.signal.kind || next.signal.freq !== prev.signal.freq) g.setSignal(next.signal);
    else if (next.signal.volts !== prev.signal.volts) g.setVolts(next.signal.volts);
  }
  if (patch.inputsOn) g.setInputs(next.inputsOn);
  if (patch.left !== undefined || patch.right !== undefined) g.setOutputs(next.left, next.right);
  if (patch.monitorDb !== undefined) g.setMonitor(next.monitorDb);
}

/** Sets a slider of the program. */
export function setFaustControl(c: FaustControl, value: number) {
  faustValues.value = { ...faustValues.value, [c.label]: value };
  graph?.setParam(c.path, value);
}

/** Closes the Faust tab: stops what plays and releases the audio device. */
export async function closeFaust() {
  await stopFaust();
  faustSession.value = null;
  if (audio) { const a = audio; audio = null; void a.close(); }
}
