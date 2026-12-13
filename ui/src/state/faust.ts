// The Faust tab's state (panels/faust/FaustPanel.tsx): the program the Export Faust dialog handed over with Listen,
// the test signal and levels, the program's sliders, and what plays (proposals/faust-web/PROPOSAL.md, phases 1-2).
//
// Play exports the circuit as it is now with the dialog's options (a dk program at the audio device's rate: it holds
// matrices per rate and runs the nearest one, which would detune the circuit), compiles it in the Faust worker,
// checks it offline for one second on the input it is about to get (render.ts safetyCheck), and only then connects
// it to the speakers through faust/player.ts.
//
// The schematic stays in the loop while the tab follows the circuit tab Listen came from. A pot or slider resistor
// moved in the circuit moves the program's slider (faust/links.ts), and the tab's sliders write the part, so the live
// simulation follows. Any other change of the circuit, or Listen again with other options, exports and compiles the
// program again, checks it, and swaps the node with a short crossfade; a circuit that no longer exports, or a program
// the check refuses, leaves the last program playing with a note.
import { effect, signal } from '@preact/signals';
import type { BscDoc } from '@/engine/types';
import type { FaustInterface, FaustOptions } from '@/engine/wasm';
import type { FaustCompiled, FaustControl } from '@/faust/compile';
import type { FaustGraph, Peaks } from '@/faust/player';
import { fileSamples, monoMix, signalSamples, type SignalSpec } from '@/faust/signals';
import { circuitKey, LinkSync, makeLinks, type FaustLink } from '@/faust/links';
import { flatten, hasSheets, withAuxLabels } from '@/editor/flatten';
import * as C from '@/state/circuit';

/** What the dialog hands over, and the program as last exported. */
export interface FaustSession {
  /** The dialog's options (no sample rate: Play sets the device's for dk). */
  opts: FaustOptions;
  /** The method of the program (`auto` resolved). */
  method: 'sos' | 'dk' | 'wdf';
  text: string;
  /** The file name the export offers, without `.dsp`: the program compiles under it. */
  base: string;
  /** The names of the program's inputs and outputs, in order. */
  inputNames: string[];
  outputNames: string[];
  /** The circuit as exported (sheets flattened). */
  doc: BscDoc;
  /** The circuit tab (state/circuit.ts activeDoc) the program follows. */
  tab: number;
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
/** The program's controls, from the last compile (null before the first). */
export const faustControls = signal<FaustControl[] | null>(null);
/** Slider values by label (the part id): the circuit's while the tab follows it, else the tab's own. */
export const faustValues = signal<Record<string, number>>({});
export const faustMeter = signal<Peaks | null>(null);
/** The program as it plays: compiled at the device's rate. */
export const faustPlaying = signal<{ compiled: FaustCompiled; sr: number; reexported: boolean } | null>(null);
/** A changed circuit or new options are being exported, compiled and checked while the last program plays. */
export const faustUpdating = signal(false);
/** The audio file of the `file` signal, mixed to one channel at the device's rate. */
export const faustFile = signal<{ name: string; buffer: AudioBuffer } | null>(null);

let audio: AudioContext | null = null;
let graph: FaustGraph | null = null;
let seq = 0;
let raf = 0;
const cache = new Map<string, FaustCompiled>();
let links: FaustLink[] = [];
let sync: LinkSync | null = null;
/** circuitKey of the circuit the playing program came from. */
let playedKey = '';
let watch: (() => void) | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
let updating: Promise<void> | null = null;
let again = false;
/** faustMessage holds a note of an update that failed (the last program keeps playing). */
let updateNote = false;

/** How long the circuit must stay unchanged before a new program is exported. */
const SETTLE_MS = 400;

/** The circuit the export reads: sheets flattened, like the SPICE netlist export. */
export function faustExportDoc(): { doc: BscDoc; missing: string[] } {
  const r = C.root.peek();
  const fl = hasSheets(r) ? flatten(r) : null;
  return { doc: fl ? fl.doc : withAuxLabels(r), missing: fl?.missing ?? [] };
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);

/** The level and frequency of the circuit's own first input source (a vsin's `amp` and `freq`), for the defaults. */
function sourceDefaults(s: FaustSession): { volts: number; freq: number } {
  const part = (s.doc.parts ?? []).find((p: { id?: string }) => p.id === s.inputNames[0]) as { p?: Record<string, unknown> } | undefined;
  const p = part?.p ?? {};
  return { volts: Math.max(0.001, num(p.amp, 0.1)), freq: Math.max(1, num(p.freq, 1000)) };
}

const following = (s: FaustSession | null) => !!s && C.activeDoc.peek() === s.tab;

/** Takes a program from the Export Faust dialog and shows the Faust tab of the dock. While a program of the same
 *  circuit plays, the new one replaces it in place; otherwise what plays stops. */
export async function listenTo(s: Omit<FaustSession, 'tab'>) {
  const next: FaustSession = { ...s, tab: C.activeDoc.peek() };
  const prev = faustSession.peek();
  if (graph && prev && prev.tab === next.tab) {
    faustSession.value = { ...next, text: prev.text };
    fitSettings(next);
    void refresh(true);
  } else {
    await stopFaust();
    const d = sourceDefaults(next);
    const set = faustSettings.peek();
    faustSession.value = next;
    faustSettings.value = {
      signal: { ...set.signal, volts: d.volts, freq: d.freq, ...(set.signal.kind === 'file' && !faustFile.peek() ? { kind: 'sine' as const } : {}) },
      inputsOn: next.inputNames.map(() => true),
      left: 0, right: Math.min(1, next.outputNames.length - 1), monitorDb: set.monitorDb,
    };
    faustControls.value = null;
    faustValues.value = {};
    faustPhase.value = 'idle';
    faustMessage.value = '';
    updateNote = false;
  }
  startWatch();
  const { dockExtra } = await import('@/panels/dock-state');
  dockExtra.value = 'faust';
}

/** The routing and input switches fitted to a program whose inputs or outputs changed. */
function fitSettings(s: FaustSession) {
  const set = faustSettings.peek(), last = s.outputNames.length - 1;
  faustSettings.value = {
    ...set,
    inputsOn: s.inputNames.map((_, i) => set.inputsOn[i] ?? true),
    left: Math.min(set.left, last), right: Math.min(set.right, last),
  };
}

function inputSamples(set: FaustSettings, n: number, sr: number): Float32Array[] {
  const frames = Math.round(sr), f = faustFile.peek();
  const one = set.signal.kind === 'file' ? fileSamples(f ? f.buffer.getChannelData(0) : new Float32Array(0), frames) : signalSamples(set.signal.kind, sr, frames, set.signal.freq);
  for (let i = 0; i < one.length; i++) one[i] *= set.signal.volts;
  return Array.from({ length: n }, (_, i) => (set.inputsOn[i] ? one : new Float32Array(frames)));
}

interface Exported { text: string; method: FaustSession['method']; iface: FaustInterface; doc: BscDoc }

/** The program of `doc` with the session's options, at `sr` for dk. */
async function exportAt(s: FaustSession, doc: BscDoc, sr: number): Promise<Exported> {
  const W = await import('@/engine/wasm');
  const iface = await W.faustInterface(doc);
  let prog = await W.exportFaustProgram(doc, s.method === 'dk' ? { ...s.opts, sr: [sr] } : s.opts);
  // auto may now resolve to dk: export again at the device's rate
  if (prog.method === 'dk' && s.method !== 'dk') prog = await W.exportFaustProgram(doc, { ...s.opts, sr: [sr] });
  return { text: prog.text, method: prog.method, iface, doc };
}

/** The session after an export: the program, its method and, where the options take the defaults, its ports. */
function sessionAfter(s: FaustSession, ex: Exported): FaustSession {
  const def = (ps: { name: string; default: boolean }[]) => ps.filter(p => p.default).map(p => p.name);
  return {
    ...s, text: ex.text, method: ex.method, doc: ex.doc,
    inputNames: s.opts.source?.length ? s.opts.source : def(ex.iface.inputs),
    outputNames: s.opts.outputs?.length ? s.opts.outputs : def(ex.iface.outputs),
  };
}

async function compileCached(text: string, base: string, onStage?: (st: 'loading' | 'compiling') => void): Promise<FaustCompiled> {
  const hit = cache.get(text);
  if (hit) return hit;
  const F = await import('@/faust/client');
  const c = await F.compileFaust(text, base, { onStage });
  cache.clear(); // one program kept: a compiled module is a few hundred kB
  cache.set(text, c);
  return c;
}

interface Linked { links: FaustLink[]; sync: LinkSync; values: Record<string, number>; key: string }

/** The links of a compiled program, and the values the circuit gives them now (made, not yet in use). */
function linksOf(compiled: FaustCompiled, ex: Exported): Linked {
  const sliders = compiled.summary.controls.filter(c => c.kind === 'hslider' || c.kind === 'vslider' || c.kind === 'nentry');
  const ls = makeLinks(ex.iface.controls, sliders);
  const sy = new LinkSync(ls, (path, v, part) => {
    graph?.setParam(path, v);
    faustValues.value = { ...faustValues.peek(), [part]: v };
  });
  // the circuit's values, noted as sent: they go with the node's start values
  const values: Record<string, number> = { ...faustValues.peek() };
  for (const l of ls) {
    const p = (ex.doc.parts as unknown as { id: string; p?: Record<string, unknown> }[]).find(x => x.id === l.part);
    const v = num(p?.p?.[l.key], NaN);
    if (Number.isFinite(v)) { values[l.part] = v; sy.note(l.part, v); }
  }
  return { links: ls, sync: sy, values, key: circuitKey(ex.doc, ls) };
}

function useLinks(k: Linked) {
  links = k.links; sync = k.sync; playedKey = k.key;
  faustValues.value = k.values;
}

/** Values to apply to a new program: its sliders at `values` by label, else at their defaults. */
function valuesFor(cs: FaustControl[], values: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cs) if (c.kind === 'hslider' || c.kind === 'vslider' || c.kind === 'nentry') out[c.path] = Math.min(c.max, Math.max(c.min, values[c.label] ?? c.init));
  return out;
}

function ensureAudio(): AudioContext {
  // made in a click, so the browser lets it play
  audio ??= new AudioContext({ latencyHint: 'playback' });
  return audio;
}

export async function playFaust() {
  const s0 = faustSession.value;
  if (!s0 || faustPhase.value === 'playing') return;
  const my = ++seq;
  const live = () => my === seq;
  const ctx = ensureAudio();
  void ctx.resume();
  const sr = ctx.sampleRate;
  try {
    faustMessage.value = '';
    updateNote = false;
    faustPhase.value = 'compiling';
    const ex = await exportAt(s0, following(s0) ? faustExportDoc().doc : s0.doc, sr);
    if (!live()) return;
    const s = sessionAfter(s0, ex);
    faustSession.value = s;
    fitSettings(s);
    const compiled = await compileCached(ex.text, s.base, st => { if (live()) faustPhase.value = st; });
    if (!live()) return;
    const linked = linksOf(compiled, ex);
    useLinks(linked);
    faustControls.value = compiled.summary.controls;
    const controls = valuesFor(compiled.summary.controls, linked.values);
    const set = faustSettings.peek();
    faustPhase.value = 'checking';
    const F = await import('@/faust/client');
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
    g.setSignal(set.signal, faustFile.peek()?.buffer ?? null);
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

/** Exports, compiles and checks the program again while the last one plays, and swaps it in. `force`: even if the
 *  circuit did not change (new options). One at a time: a change during an update runs one more after it. */
function refresh(force = false): Promise<void> {
  if (updating) { again = true; return updating; }
  updating = (async () => {
    try { await update(force); }
    finally { updating = null; faustUpdating.value = false; }
    if (again) { again = false; await refresh(true); }
  })();
  return updating;
}

async function update(force: boolean) {
  const s0 = faustSession.peek(), g0 = graph;
  if (!s0 || !g0 || !following(s0)) return;
  const my = seq;
  const live = () => my === seq && graph === g0;
  const doc = faustExportDoc().doc;
  // back to the circuit that plays (an Undo after a change that failed): its note is over
  if (!force && circuitKey(doc, links) === playedKey) { clearNote(); return; }
  faustUpdating.value = true;
  const keep = 'The last program keeps playing.';
  const fail = (m: string) => { if (live()) { faustMessage.value = `${m} ${keep}`; updateNote = true; } };
  let ex: Exported;
  try { ex = await exportAt(s0, doc, g0.ctx.sampleRate); }
  catch (e) { fail(`The circuit no longer exports: ${(e as Error).message}`); return; }
  if (!live()) return;
  const s = sessionAfter(s0, ex);
  // the same program (a change that does not reach it, or Listen with the same options): nothing to swap
  if (ex.text === s0.text) { playedKey = circuitKey(ex.doc, links); faustSession.value = s; clearNote(); return; }
  let compiled: FaustCompiled;
  try { compiled = await compileCached(ex.text, s.base); }
  catch (e) {
    const fe = e as { message?: string; line?: number | null };
    fail(`${fe.line ? `Faust compile error at line ${fe.line}: ` : ''}${fe.message}`);
    return;
  }
  if (!live()) return;
  const linked = linksOf(compiled, ex);
  const controls = valuesFor(compiled.summary.controls, linked.values);
  const set0 = faustSettings.peek(), sr = g0.ctx.sampleRate;
  const set = { ...set0, inputsOn: s.inputNames.map((_, i) => set0.inputsOn[i] ?? true) };
  const F = await import('@/faust/client');
  const chk = await F.checkFaust(compiled, sr, inputSamples(set, compiled.summary.inputs, sr), controls, s.outputNames);
  if (!live()) return;
  // refused: the last program plays on, and this circuit is not tried again until it changes
  if (!chk.ok) { playedKey = linked.key; fail(chk.reason); return; }
  useLinks(linked);
  faustSession.value = s;
  fitSettings(s);
  const fitted = faustSettings.peek();
  if (g0.fits(compiled)) {
    await g0.swap(compiled, s.base, controls);
    g0.setInputs(fitted.inputsOn);
    g0.setOutputs(fitted.left, fitted.right);
  } else {
    // other inputs or outputs: a new graph, after the old one fades out
    const { FaustGraph } = await import('@/faust/player');
    const g = await FaustGraph.create(g0.ctx, compiled, s.base);
    if (!live()) { g.dispose(); return; }
    graph = g;
    await g0.stop();
    g0.dispose();
    g.setInputs(fitted.inputsOn);
    g.setOutputs(fitted.left, fitted.right);
    g.setMonitor(fitted.monitorDb);
    for (const [p, v] of Object.entries(controls)) g.setParam(p, v);
    g.setSignal(fitted.signal, faustFile.peek()?.buffer ?? null);
    g.start();
  }
  faustControls.value = compiled.summary.controls;
  faustPlaying.value = { compiled, sr, reexported: s.method === 'dk' };
  clearNote();
}

function clearNote() {
  if (updateNote) { faustMessage.value = ''; updateNote = false; }
}

/** Follows the circuit: linked values at once, the rest once it settles. */
function startWatch() {
  if (watch) return;
  watch = effect(() => {
    const r = C.root.value;
    const tab = C.activeDoc.value;
    const s = faustSession.peek();
    if (!s || tab !== s.tab) return;
    sync?.sync(r);
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      const s1 = faustSession.peek();
      if (!following(s1)) return;
      // parts inside sheets reach the links through the flattened circuit
      if (hasSheets(C.root.peek())) sync?.sync(faustExportDoc().doc);
      if (graph) void refresh();
    }, SETTLE_MS);
  });
}

function stopWatch() {
  watch?.();
  watch = null;
  if (debounce) { clearTimeout(debounce); debounce = null; }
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
  faustUpdating.value = false;
  clearNote(); // "the last program keeps playing" is over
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
    if (next.signal.kind !== prev.signal.kind || next.signal.freq !== prev.signal.freq) g.setSignal(next.signal, faustFile.peek()?.buffer ?? null);
    else if (next.signal.volts !== prev.signal.volts) g.setVolts(next.signal.volts);
  }
  if (patch.inputsOn) g.setInputs(next.inputsOn);
  if (patch.left !== undefined || patch.right !== undefined) g.setOutputs(next.left, next.right);
  if (patch.monitorDb !== undefined) g.setMonitor(next.monitorDb);
}

/** The circuit part a slider writes, when the tab follows the circuit and the part is on the open sheet. */
export function faustLinkedPart(label: string): { part: string; key: string } | null {
  const l = links.find(x => x.part === label);
  if (!l || !following(faustSession.peek())) return null;
  return C.doc.peek().parts.some(p => p.id === l.part) ? { part: l.part, key: l.key } : null;
}

/** Sets a slider of the program (the tab writes the part itself, through the inspector's live path). */
export function setFaustControl(c: FaustControl, value: number) {
  faustValues.value = { ...faustValues.peek(), [c.label]: value };
  sync?.note(c.label, value);
  graph?.setParam(c.path, value);
}

/** Reads an audio file for the `file` signal: decoded at the device's rate, its channels mixed to one. */
export async function loadFaustFile(file: File) {
  const ctx = ensureAudio();
  try {
    const dec = await ctx.decodeAudioData(await file.arrayBuffer());
    const mono = monoMix(Array.from({ length: dec.numberOfChannels }, (_, c) => dec.getChannelData(c)));
    const buffer = ctx.createBuffer(1, Math.max(1, mono.length), dec.sampleRate);
    buffer.copyToChannel(mono, 0);
    faustFile.value = { name: file.name, buffer };
    const set = faustSettings.peek();
    // a new file of the same kind: the source starts again with it
    if (set.signal.kind === 'file') graph?.setSignal(set.signal, buffer);
    setFaustSettings({ signal: { ...set.signal, kind: 'file' } });
    if (faustPhase.peek() === 'error') faustMessage.value = '';
  } catch (e) {
    faustMessage.value = `${file.name} could not be read as audio: ${(e as Error).message || 'unknown format'}.`;
  }
}

/** Closes the Faust tab: stops what plays and releases the audio device. */
export async function closeFaust() {
  stopWatch();
  await stopFaust();
  faustSession.value = null;
  links = []; sync = null;
  if (audio) { const a = audio; audio = null; void a.close(); }
}
