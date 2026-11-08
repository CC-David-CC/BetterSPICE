// Logic analyser set-up: channel names and colours, buses, protocol decoders, and the decoder runner. State is kept per
// open circuit (it resets when another circuit tab is shown) and is not saved in the file.
import { signal, effect } from '@preact/signals';
import { activeDoc, onChange } from '../state/circuit';
import { digital, edgesOf, traceFromEdges, type DigitalTrace } from './digital';
import { mergeBus } from './buses';
import {
  decodeUart, decodeI2c, decodeSpi, UART_DEFAULT, SPI_DEFAULT, guessChannels,
  type Ann, type Edges, type UartCfg, type SpiCfg,
} from './decoders';

export interface ChanPref { label?: string; color?: string; hidden?: boolean }
/** Name, colour and visibility per channel (by its recorded name). */
export const chanPrefs = signal<Record<string, ChanPref>>({});
export const setChanPref = (name: string, p: Partial<ChanPref>) => { chanPrefs.value = { ...chanPrefs.peek(), [name]: { ...chanPrefs.peek()[name], ...p } }; };

export interface BusDef { id: string; name: string; /** channel names, least significant bit first */ bits: string[] }
export const busDefs = signal<BusDef[]>([]);

export type DecoderKind = 'uart' | 'i2c' | 'spi';
export interface DecoderCfg { id: string; kind: DecoderKind; /** role -> channel name */ ch: Record<string, string>; uart: UartCfg; spi: SpiCfg }
export const decoderCfgs = signal<DecoderCfg[]>([]);
export type LogicFmt = 'hex' | 'dec' | 'bin' | 'ascii';
export const logicFmt = signal<LogicFmt>('hex');
export type LogicPanel = 'none' | 'channels' | 'decoders' | 'measure';
export const logicPanel = signal<LogicPanel>('none');
export const logicTable = signal(false);
export const measureChan = signal('');

let nextId = 1;
export function addDecoder(kind: DecoderKind): DecoderCfg {
  const names = digital.peek().traces.filter(t => t.width === 1).map(t => t.name);
  const d: DecoderCfg = { id: 'd' + nextId++, kind, ch: guessChannels(kind, names), uart: { ...UART_DEFAULT }, spi: { ...SPI_DEFAULT } };
  decoderCfgs.value = [...decoderCfgs.peek(), d];
  return d;
}
export const updateDecoder = (id: string, p: Partial<DecoderCfg>) => { decoderCfgs.value = decoderCfgs.peek().map(d => (d.id === id ? { ...d, ...p } : d)); };
export const removeDecoder = (id: string) => { decoderCfgs.value = decoderCfgs.peek().filter(d => d.id !== id); };
export function addBus(name: string, bits: string[]) { busDefs.value = [...busDefs.peek(), { id: 'b' + nextId++, name, bits }]; }
export const removeBus = (id: string) => { busDefs.value = busDefs.peek().filter(b => b.id !== id); };

// another circuit (a tab, open, an example): its channels are not these
const resetSetup = () => { chanPrefs.value = {}; busDefs.value = []; decoderCfgs.value = []; measureChan.value = ''; };
effect(() => { activeDoc.value; resetSetup(); });
let lastRoot: unknown = null;
onChange(e => { if (e.kind === 'load' && e.root !== lastRoot) { lastRoot = e.root; resetSetup(); } });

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

/** Decode every decoder against the current recording. Cheap when there are none, and at most every 120 ms otherwise. */
export function runDecoders(tEnd: number, force = false): Decoded[] {
  const cfgs = decoderCfgs.peek();
  if (!cfgs.length) { if (decoded.peek().length) { decoded.value = []; cache = { sig: '', at: 0, cfgs: null }; } return decoded.peek(); }
  const now = performance.now();
  // (the same settings and less than 120 ms since the last run: nothing to do, and no work per frame)
  if (!force && cfgs === cache.cfgs && now - cache.at < 120 && decoded.peek().length === cfgs.length) return decoded.peek();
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
    const clk = edge(c.ch.clk), mosi = edge(c.ch.mosi), miso = edge(c.ch.miso), cs = edge(c.ch.cs);
    const nm = `SPI ${label(c.ch.clk)}`, tracks = [mosi ? 'MOSI' : '', miso ? 'MISO' : ''].filter(Boolean).map(t => `${nm} ${t}`);
    if (!clk || (!mosi && !miso)) return { cfg: c, name: nm, tracks, anns: [], problem: 'Pick the clock and at least one data channel.' };
    const anns = decodeSpi({ clk, mosi, miso, cs }, c.spi, tEnd).map(a => ({ ...a, track: `${nm} ${a.track}` }));
    return { cfg: c, name: nm, tracks, anns };
  });
  decoded.value = out;
  return out;
}
