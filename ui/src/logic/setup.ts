// Logic analyser set-up: channel names and colours, buses, protocol decoders, and the decoder runner. The decoders are
// saved in the circuit (`logic.decoders`, see saved.ts): they load with the file, follow undo and redo, and a change to
// them is an edit of the circuit. Channel names, colours and buses belong to the session: they reset when another
// circuit is shown.
import { signal, effect } from '@preact/signals';
import { activeDoc, onChange, root, applyOps } from '../state/circuit';
import { digital, edgesOf, traceFromEdges, type DigitalTrace } from './digital';
import { mergeBus } from './buses';
import {
  decodeUart, decodeI2c, decodeSpi, decodeCan, decodeOneWire, decodePwm, decodeManchester,
  UART_DEFAULT, SPI_DEFAULT, CAN_DEFAULT, ONEWIRE_DEFAULT, PWM_DEFAULT, MANCHESTER_DEFAULT, guessChannels,
  type Ann, type Edges,
} from './decoders';
import { decodersFromDoc, logicWithDecoders, KIND_NAME, type DecoderCfg, type DecoderKind } from './saved';
export type { DecoderCfg, DecoderKind } from './saved';

export interface ChanPref { label?: string; color?: string; hidden?: boolean }
/** Name, colour and visibility per channel (by its recorded name). */
export const chanPrefs = signal<Record<string, ChanPref>>({});
export const setChanPref = (name: string, p: Partial<ChanPref>) => { chanPrefs.value = { ...chanPrefs.peek(), [name]: { ...chanPrefs.peek()[name], ...p } }; };

export interface BusDef { id: string; name: string; /** channel names, least significant bit first */ bits: string[] }
export const busDefs = signal<BusDef[]>([]);

export const decoderCfgs = signal<DecoderCfg[]>([]);
export type LogicFmt = 'hex' | 'dec' | 'bin' | 'ascii';
export const logicFmt = signal<LogicFmt>('hex');
export type LogicPanel = 'none' | 'channels' | 'decoders' | 'measure';
export const logicPanel = signal<LogicPanel>('none');
export const logicTable = signal(false);
export const measureChan = signal('');

let nextId = 1;
const newId = () => 'd' + nextId++;

/** The circuit's `logic` value the decoders were last read from or written to: a root with another value (another
 *  circuit, undo, redo, an agent's `doc` op) loads its decoders. */
let docLogic: unknown = Symbol('none');
function syncFromDoc(force = false) {
  const l = root.peek().logic;
  if (!force && l === docLogic) return;
  docLogic = l;
  decoderCfgs.value = decodersFromDoc(l, newId);
}
/** Set the decoders and write them into the circuit (one undo step per change; quick changes in a row merge). */
function setDecoders(list: DecoderCfg[], summary: string) {
  decoderCfgs.value = list;
  const value = logicWithDecoders(root.peek().logic, list);
  docLogic = value;
  applyOps({ op: 'doc', key: 'logic', value }, 'user', { summary, merge: 'logic-decoders' });
  // (an op the editor rejects leaves the circuit as it was: show what it holds)
  if (root.peek().logic !== value) syncFromDoc(true);
}

export function addDecoder(kind: DecoderKind): DecoderCfg {
  const names = digital.peek().traces.filter(t => t.width === 1).map(t => t.name);
  const d: DecoderCfg = { id: newId(), kind, ch: guessChannels(kind, names), uart: { ...UART_DEFAULT }, spi: { ...SPI_DEFAULT } };
  if (kind === 'can') d.can = { ...CAN_DEFAULT };
  if (kind === 'onewire') d.onewire = { ...ONEWIRE_DEFAULT };
  if (kind === 'pwm') d.pwm = { ...PWM_DEFAULT };
  if (kind === 'manchester') d.manchester = { ...MANCHESTER_DEFAULT };
  setDecoders([...decoderCfgs.peek(), d], `Added a ${KIND_NAME[kind]} decoder to the logic analyzer`);
  return decoderCfgs.peek().find(x => x.id === d.id) ?? d;
}
export const updateDecoder = (id: string, p: Partial<DecoderCfg>) => {
  const list = decoderCfgs.peek(), c = list.find(d => d.id === id);
  if (c) setDecoders(list.map(d => (d.id === id ? { ...d, ...p } : d)), `Changed the ${KIND_NAME[c.kind]} decoder`);
};
export const removeDecoder = (id: string) => {
  const list = decoderCfgs.peek(), c = list.find(d => d.id === id);
  if (c) setDecoders(list.filter(d => d.id !== id), `Removed the ${KIND_NAME[c.kind]} decoder`);
};
export function addBus(name: string, bits: string[]) { busDefs.value = [...busDefs.peek(), { id: 'b' + nextId++, name, bits }]; }
export const removeBus = (id: string) => { busDefs.value = busDefs.peek().filter(b => b.id !== id); };

// another circuit (a tab, open, an example): its channels are not these, and its decoders are its own
const resetSetup = () => { chanPrefs.value = {}; busDefs.value = []; measureChan.value = ''; syncFromDoc(true); };
effect(() => { activeDoc.value; resetSetup(); });
let lastRoot: unknown = null;
onChange(e => { if (e.kind === 'load' && e.root !== lastRoot) { lastRoot = e.root; resetSetup(); } });
// undo, redo and other edits of the circuit's `logic` value
effect(() => { root.value; syncFromDoc(); });

/* ------------------------------------------------------------ buses as traces */
const busCache = new Map<string, { sig: string; tr: DigitalTrace }>();
const sigOf = (t: DigitalTrace) => `${t.count}|${t.head}|${t.last}|${t.first}`;
/** Digital channels followed by the user's buses (rebuilt only when a source channel gained an edge). */
export function allTraces(): DigitalTrace[] {
  const base = digital.peek().traces, defs = busDefs.peek();
  if (!defs.length) return base;
  const out = [...base];
  for (const b of defs) {
    const src = b.bits.map(n => base.find(t => t.name === n && t.width === 1));
    if (src.some(s => !s)) continue;
    const srcs = src as DigitalTrace[], sig = srcs.map(sigOf).join(';') + '|' + b.name;
    let c = busCache.get(b.id);
    if (!c || c.sig !== sig) {
      const m = mergeBus(srcs.map(s => edgesOf(s)));
      c = { sig, tr: traceFromEdges(b.name, srcs.length, m, Math.max(...srcs.map(s => s.first))) };
      busCache.set(b.id, c);
    }
    out.push(c.tr);
  }
  return out;
}

/* ------------------------------------------------------------ running the decoders */
export interface Decoded { cfg: DecoderCfg; name: string; tracks: string[]; anns: Ann[]; problem?: string }
export const decoded = signal<Decoded[]>([]);
let cache: { sig: string; at: number; cfgs: DecoderCfg[] | null } = { sig: '', at: 0, cfgs: null };
/** The last call skipped decoding (too soon after the one before): the frames shown may lack the newest edges. */
let behind = false;
/** True while the decoded frames may lag the recording: the panel keeps redrawing until a run has caught up (a Step or
 *  a pause right after new edges otherwise left the newest frames undecoded until something else redrew the panel). */
export const decodersBehind = () => behind;

/** Decode every decoder against the current recording. Cheap when there are none, and at most every 120 ms otherwise. */
export function runDecoders(tEnd: number, force = false): Decoded[] {
  const cfgs = decoderCfgs.peek();
  behind = false;
  if (!cfgs.length) { if (decoded.peek().length) { decoded.value = []; cache = { sig: '', at: 0, cfgs: null }; } return decoded.peek(); }
  const now = performance.now();
  // (the same settings and less than 120 ms since the last run: nothing to do, and no work per frame)
  if (!force && cfgs === cache.cfgs && now - cache.at < 120 && decoded.peek().length === cfgs.length) { behind = true; return decoded.peek(); }
  const traces = allTraces();
  const get = (n: string) => traces.find(t => t.name === n);
  const used = new Set<string>();
  for (const c of cfgs) for (const n of Object.values(c.ch)) if (n) used.add(n);
  const sig = cfgs.map(c => JSON.stringify(c)).join('') + [...used].map(n => { const t = get(n); return t ? sigOf(t) : 'x'; }).join(';') + Math.floor(tEnd * 1e9);
  if (!force && cfgs === cache.cfgs && sig === cache.sig && decoded.peek().length === cfgs.length) { cache.at = now; return decoded.peek(); }
  cache = { sig, at: now, cfgs };
  const edge = (n: string): Edges | null => { const t = n ? get(n) : null; return t ? edgesOf(t) : null; };
  const out: Decoded[] = cfgs.map(c => {
    const label = (n: string) => n || '-';
    if (c.kind === 'uart') {
      const e = edge(c.ch.line), name = `UART ${label(c.ch.line)}`;
      return e ? { cfg: c, name, tracks: [name], anns: decodeUart(e, c.uart, tEnd, name) } : { cfg: c, name, tracks: [name], anns: [], problem: 'Pick the channel the UART is on.' };
    }
    if (c.kind === 'i2c') {
      const scl = edge(c.ch.scl), sda = edge(c.ch.sda), name = `I2C ${label(c.ch.scl)}/${label(c.ch.sda)}`;
      return scl && sda ? { cfg: c, name, tracks: [name], anns: decodeI2c(scl, sda, tEnd, name) } : { cfg: c, name, tracks: [name], anns: [], problem: 'Pick the SCL and SDA channels.' };
    }
    if (c.kind !== 'spi') {
      // one-line decoders: CAN, 1-Wire, PWM, Manchester
      const e = edge(c.ch.line), name = `${KIND_NAME[c.kind]} ${label(c.ch.line)}`;
      const tracks = c.kind === 'manchester' ? [name, name + ' bits'] : [name];
      if (!e) return { cfg: c, name, tracks, anns: [], problem: `Pick the channel the ${KIND_NAME[c.kind]} signal is on.` };
      const anns = c.kind === 'can' ? decodeCan(e, { ...CAN_DEFAULT, ...c.can }, tEnd, name)
        : c.kind === 'onewire' ? decodeOneWire(e, { ...ONEWIRE_DEFAULT, ...c.onewire }, tEnd, name)
        : c.kind === 'pwm' ? decodePwm(e, { ...PWM_DEFAULT, ...c.pwm }, tEnd, name)
        : decodeManchester(e, { ...MANCHESTER_DEFAULT, ...c.manchester }, tEnd, name);
      return { cfg: c, name, tracks, anns };
    }
    const clk = edge(c.ch.clk), mosi = edge(c.ch.mosi), miso = edge(c.ch.miso), cs = edge(c.ch.cs);
    const nm = `SPI ${label(c.ch.clk)}`, tracks = [mosi ? 'MOSI' : '', miso ? 'MISO' : ''].filter(Boolean).map(t => `${nm} ${t}`);
    if (!clk || (!mosi && !miso)) return { cfg: c, name: nm, tracks, anns: [], problem: 'Pick the clock and at least one data channel.' };
    const anns = decodeSpi({ clk, mosi, miso, cs }, c.spi, tEnd).map(a => ({ ...a, track: `${nm} ${a.track}` }));
    return { cfg: c, name: nm, tracks, anns };
  });
  decoded.value = out;
  return out;
}
