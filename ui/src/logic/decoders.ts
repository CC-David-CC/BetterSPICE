// Protocol decoders for the logic analyser: UART, I2C, SPI, CAN, 1-Wire, PWM and Manchester, read from the edge
// recordings of 1-bit channels, plus timing measurements of one channel and the trigger pattern matcher. Pure functions
// (no DOM, no signals).
//
// A channel is an `Edges` record: the value before its first edge and the times and new values of the edges, in order.
// Decoders return annotations: spans of time with a label, drawn over the waveforms and listed in the decoded table.
import { eng } from '../engine/format';

export interface Edges { t: ArrayLike<number>; v: ArrayLike<number>; base: number }

/** `field`: a labelled part of a frame (a CAN length or CRC, a PWM period, a Manchester bit), drawn in the muted colour */
export type AnnKind = 'data' | 'addr' | 'start' | 'stop' | 'ack' | 'nack' | 'error' | 'cs' | 'field';
export interface Ann {
  t0: number; t1: number;
  /** the row it is drawn on and listed under: 'UART', 'I2C', 'MOSI', 'MISO' */
  track: string;
  kind: AnnKind;
  /** the decoded number (a byte, a word, an address) */
  value?: number;
  /** bits in the word, for the hex width */
  bits?: number;
  /** read (1) or write (0) of an I2C address byte */
  rw?: number;
  /** default label and, for errors, what went wrong */
  text: string;
  err?: string;
  /** put before the formatted value ('ID ', 'DLC ', 'CRC ') */
  prefix?: string;
  /** a shorter label for a narrow box */
  short?: string;
}

/* ------------------------------------------------------------ helpers */
const hi = (v: number) => (Number.isNaN(v) ? NaN : v >= 1 ? 1 : 0);
/** Index of the last edge at or before t (-1 when t precedes them all). */
function lastAtOrBefore(e: Edges, t: number): number {
  let lo = 0, h = e.t.length;
  while (lo < h) { const m = (lo + h) >> 1; if (e.t[m] <= t) lo = m + 1; else h = m; }
  return lo - 1;
}
/** Logic level (0, 1 or NaN) of a channel at time t. */
export function levelAt(e: Edges, t: number): number {
  const i = lastAtOrBefore(e, t);
  return hi(i < 0 ? e.base : Number(e.v[i]));
}
const hex = (v: number, bits: number) => '0x' + v.toString(16).toUpperCase().padStart(Math.max(2, Math.ceil(bits / 4)), '0');

/** The text of a data annotation in a display format ('hex', 'dec', 'bin', 'ascii'). */
export function annText(a: Ann, fmt: 'hex' | 'dec' | 'bin' | 'ascii'): string {
  if (a.kind === 'error') return a.text;
  if (a.value === undefined || (a.kind !== 'data' && a.kind !== 'addr' && a.kind !== 'field')) return a.text;
  const bits = a.bits ?? 8;
  // (a field is a length or a check sum, never a character)
  const f = a.kind === 'field' && fmt === 'ascii' ? 'hex' : fmt;
  const body = (a.prefix ?? '') + (f === 'dec' ? String(a.value) : f === 'bin' ? a.value.toString(2).padStart(bits, '0') : f === 'ascii' ? asciiOf(a.value) : hex(a.value, bits));
  // (an I2C address carries its read / write bit; a CAN identifier has none)
  return a.kind === 'addr' && a.rw !== undefined ? `${body} ${a.rw ? 'R' : 'W'}` : body;
}
/** A printable form of a byte: the character, or a name for the control codes. */
export function asciiOf(v: number): string {
  if (v >= 0x20 && v < 0x7f) return String.fromCharCode(v);
  const names: Record<number, string> = { 0: 'NUL', 7: 'BEL', 8: 'BS', 9: 'TAB', 10: 'LF', 13: 'CR', 27: 'ESC', 127: 'DEL' };
  return names[v] ?? '.';
}

/* ------------------------------------------------------------ UART */
export interface UartCfg {
  /** bits per second, 0 = work it out from the shortest pulse */
  baud: number; bits: number; parity: 'none' | 'even' | 'odd'; stop: 1 | 2; invert: boolean; msbFirst: boolean;
}
export const UART_DEFAULT: UartCfg = { baud: 0, bits: 8, parity: 'none', stop: 1, invert: false, msbFirst: false };
export const BAUDS = [300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000];

/** The baud rate from the shortest interval between edges, snapped to a standard rate within 5 %. 0 when there are no edges. */
export function estimateBaud(e: Edges): number {
  const m = shortestPulse(e);
  if (!(m > 0)) return 0;
  return snapRate(1 / m, BAUDS);
}
/** The shortest time between edges that at least two intervals share (0 with no edges). A lone pulse far shorter than
 *  the rest is a start-up edge or a glitch (a micro-controller pin that settles in the first nanoseconds read as a
 *  1.8 GHz line), not a bit. With no such interval (a few edges) the plain shortest one is used. */
export function shortestPulse(e: Edges): number {
  const ds: number[] = [];
  for (let i = 1; i < e.t.length; i++) { const d = Number(e.t[i]) - Number(e.t[i - 1]); if (d > 0) ds.push(d); }
  if (!ds.length) return 0;
  ds.sort((a, b) => a - b);
  let m = ds[0];
  for (let i = 0; i < ds.length; i++) {
    let n = 0;
    for (let j = i; j < ds.length && ds[j] <= ds[i] * 1.25; j++) n++;
    if (n >= 2) { m = ds[i]; break; }
  }
  return m;
}
/** A measured rate snapped to the nearest standard one within 5 %, else rounded. */
function snapRate(raw: number, std: number[]): number {
  const s = std.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
  return Math.abs(s - raw) / raw < 0.05 ? s : Math.round(raw);
}

export function decodeUart(e: Edges, cfg: UartCfg, tEnd: number, track = 'UART'): Ann[] {
  const out: Ann[] = [];
  const baud = cfg.baud > 0 ? cfg.baud : estimateBaud(e);
  if (!(baud > 0) || !e.t.length) return out;
  const T = 1 / baud, nb = Math.max(5, Math.min(9, Math.round(cfg.bits))), par = cfg.parity !== 'none' ? 1 : 0;
  const idle = cfg.invert ? 0 : 1, active = 1 - idle;
  let prev = hi(e.base), resume = -Infinity;
  for (let i = 0; i < e.t.length; i++) {
    const t0 = Number(e.t[i]), lv = hi(Number(e.v[i]));
    const was = prev; prev = lv;
    if (lv !== active || was !== idle || t0 < resume) continue;
    const frame = (1 + nb + par + cfg.stop) * T;
    if (t0 + frame > tEnd + T * 0.5) break; // the frame is still arriving
    // the start bit must still be active at its middle, else it was a glitch
    if (levelAt(e, t0 + 0.5 * T) !== active) { out.push({ t0, t1: t0 + 0.5 * T, track, kind: 'error', text: 'Glitch', err: 'start bit too short' }); resume = t0 + 0.5 * T; continue; }
    let val = 0, ones = 0, unknown = false;
    for (let b = 0; b < nb; b++) {
      const s = levelAt(e, t0 + (1.5 + b) * T);
      if (Number.isNaN(s)) { unknown = true; continue; }
      const bit = cfg.invert ? 1 - s : s;
      ones += bit;
      if (cfg.msbFirst) val = (val << 1) | bit; else val |= bit << b;
    }
    let err = unknown ? 'unknown level in a data bit' : '';
    if (par) {
      const p = levelAt(e, t0 + (1.5 + nb) * T), pbit = cfg.invert ? 1 - p : p;
      const want = cfg.parity === 'even' ? ones & 1 : (ones & 1) ^ 1;
      if (Number.isNaN(pbit)) err ||= 'unknown level in the parity bit';
      else if (pbit !== want) err ||= 'parity error';
    }
    for (let s = 0; s < cfg.stop; s++) {
      if (levelAt(e, t0 + (1.5 + nb + par + s) * T) !== idle) { err ||= 'framing error (stop bit not idle)'; break; }
    }
    const t1 = t0 + frame;
    out.push({ t0, t1, track, kind: err ? 'error' : 'data', value: val, bits: nb, text: err ? `${hex(val, nb)} ${err.startsWith('parity') ? 'parity' : err.startsWith('framing') ? 'framing' : 'bad'}` : hex(val, nb), err: err || undefined });
    resume = t0 + (1 + nb + par + 0.5) * T;
  }
  return out;
}

/* ------------------------------------------------------------ merging edges of several channels */
interface Ev { t: number; ch: number; v: number }
/** Edges of several channels as one list in time order. Edges at the same time are ordered by `rank(ch, v)` (lower first). */
function merge(chs: (Edges | null)[], rank: (ch: number, v: number) => number): Ev[] {
  const ev: Ev[] = [];
  chs.forEach((e, ch) => { if (e) for (let i = 0; i < e.t.length; i++) ev.push({ t: Number(e.t[i]), ch, v: hi(Number(e.v[i])) }); });
  ev.sort((a, b) => a.t - b.t || rank(a.ch, a.v) - rank(b.ch, b.v));
  return ev;
}
const median = (a: number[]) => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };

/* ------------------------------------------------------------ I2C */
/** SDA / SCL: a START is SDA falling while SCL is high, a STOP is SDA rising while SCL is high, a bit is read from SDA at
 *  every rising edge of SCL. Nine clocks per byte (8 bits and the acknowledge). The first byte after a START is the
 *  7-bit address and the read / write bit. 10-bit addressing is not decoded (its first byte reads as an address). */
export function decodeI2c(scl: Edges, sda: Edges, tEnd: number, track = 'I2C'): Ann[] {
  const out: Ann[] = [];
  // at the same instant: SCL falling, then SDA, then SCL rising (data moves while SCL is low and is read at its rising edge)
  const ev = merge([scl, sda], (ch, v) => (ch === 0 ? (v ? 2 : 0) : 1));
  let sclV = hi(scl.base), sdaV = hi(sda.base);
  let inTx = false, first = true;
  /** 0 reading the 8 bits, 1 byte read (waiting for SCL to fall), 2 waiting for the acknowledge clock, 3 acknowledge read */
  let phase = 0, nbit = 0, val = 0, byteT0 = 0, lastFall = 0, ackT = 0, ackBit = 0, byteVal = 0, byteIsAddr = false, lastRise = 0;
  const emitByte = (t1: number) => {
    out.push(byteIsAddr
      ? { t0: byteT0, t1, track, kind: 'addr', value: byteVal >> 1, bits: 7, rw: byteVal & 1, text: `${hex(byteVal >> 1, 7)} ${byteVal & 1 ? 'R' : 'W'}` }
      : { t0: byteT0, t1, track, kind: 'data', value: byteVal, bits: 8, text: hex(byteVal, 8) });
  };
  const emitAck = (t1: number) => out.push({ t0: ackT, t1, track, kind: ackBit === 0 ? 'ack' : 'nack', text: ackBit === 0 ? 'ACK' : 'NACK' });
  /** close whatever is open when the transfer ends or restarts at time t */
  const closeOpen = (t: number, why: string) => {
    // (one clock before a STOP or repeated START is its own set-up: SCL goes high with SDA parked, not a data bit)
    if (phase === 0 && nbit > 1) out.push({ t0: byteT0, t1: t, track, kind: 'error', text: 'Short byte', err: `${why} after ${nbit} of 8 bits` });
    else if (phase === 1) emitByte(t);
    else if (phase === 3) emitAck(t);
    phase = 0; nbit = 0; val = 0;
  };
  for (const x of ev) {
    const t = x.t;
    if (x.ch === 0) { // SCL
      const was = sclV; sclV = x.v;
      if (Number.isNaN(x.v) || x.v === was) continue;
      if (x.v === 0) { // falling
        lastFall = t;
        if (phase === 1) { emitByte(t); phase = 2; }
        else if (phase === 3) { emitAck(t); phase = 0; nbit = 0; val = 0; }
        continue;
      }
      if (!inTx) continue;
      if (Number.isNaN(sdaV)) { out.push({ t0: lastFall, t1: t, track, kind: 'error', text: 'X', err: 'SDA unknown at a clock edge' }); phase = 0; nbit = 0; val = 0; continue; }
      if (phase === 0) { // rising edge: a data bit
        if (nbit === 0) byteT0 = lastFall;
        val = (val << 1) | sdaV; nbit++; lastRise = t;
        if (nbit === 8) { byteVal = val; byteIsAddr = first; first = false; phase = 1; }
      } else if (phase === 2) { ackT = t; ackBit = sdaV; phase = 3; }
    } else { // SDA
      const was = sdaV; sdaV = x.v;
      if (Number.isNaN(x.v) || x.v === was || sclV !== 1) continue;
      if (x.v === 0) { // START, or a repeated START
        const rep = inTx;
        if (inTx) closeOpen(t, 'repeated start');
        inTx = true; first = true; phase = 0; nbit = 0; val = 0; lastFall = t;
        out.push({ t0: t, t1: t, track, kind: 'start', text: rep ? 'Sr' : 'S' });
      } else if (inTx) { // STOP
        closeOpen(t, 'stop');
        out.push({ t0: t, t1: t, track, kind: 'stop', text: 'P' });
        inTx = false;
      }
    }
  }
  // a byte whose closing clock edge is beyond the recording
  // (an acknowledge runs from its own rising edge: it ended before it began when timed from the last data bit)
  if (inTx && (phase === 1 || phase === 3)) {
    const bit = (lastRise - byteT0) / 8, from = phase === 1 ? lastRise : ackT;
    const t1 = Math.max(from, Math.min(tEnd, from + bit));
    if (phase === 1) emitByte(t1); else emitAck(t1);
  }
  return out;
}

/* ------------------------------------------------------------ SPI */
export interface SpiCfg { cpol: 0 | 1; cpha: 0 | 1; bits: number; msbFirst: boolean; csActiveLow: boolean }
export const SPI_DEFAULT: SpiCfg = { cpol: 0, cpha: 0, bits: 8, msbFirst: true, csActiveLow: true };
export interface SpiChannels { clk: Edges; mosi?: Edges | null; miso?: Edges | null; cs?: Edges | null }

export function decodeSpi(ch: SpiChannels, cfg: SpiCfg, tEnd: number): Ann[] {
  const out: Ann[] = [];
  const lines: { name: string; e: Edges }[] = [];
  if (ch.mosi) lines.push({ name: 'MOSI', e: ch.mosi });
  if (ch.miso) lines.push({ name: 'MISO', e: ch.miso });
  if (!lines.length) return out;
  const nb = Math.max(2, Math.min(32, Math.round(cfg.bits)));
  const sampleRising = cfg.cpol === cfg.cpha;
  const csAct = cfg.csActiveLow ? 0 : 1;
  const ev = merge([ch.clk, ch.cs ?? null], (c) => c);
  // clock period from the sampling edges
  const samp: number[] = [];
  { let v = hi(ch.clk.base); for (let i = 0; i < ch.clk.t.length; i++) { const nv = hi(Number(ch.clk.v[i])); if (nv !== v && nv === (sampleRising ? 1 : 0)) samp.push(Number(ch.clk.t[i])); v = nv; } }
  const per = median(samp.slice(1).map((t, i) => t - samp[i]).filter(d => d > 0).sort((a, b) => a - b).slice(0, Math.max(1, samp.length >> 1)));
  const half = per / 2;
  let clk = hi(ch.clk.base), cs = ch.cs ? hi(ch.cs.base) : csAct;
  const st = lines.map(() => ({ n: 0, val: 0, t0: 0, last: -Infinity }));
  const flush = (why: string, t: number) => {
    lines.forEach((l, k) => {
      const s = st[k];
      if (s.n > 0) out.push({ t0: s.t0, t1: Math.min(t, s.last + half), track: l.name, kind: 'error', text: 'Short word', err: `${why} after ${s.n} of ${nb} bits` });
      s.n = 0; s.val = 0;
    });
  };
  for (const x of ev) {
    const t = x.t;
    if (x.ch === 1) { // chip select
      const was = cs; cs = x.v;
      if (x.v === was) continue;
      if (cs === csAct) { st.forEach(s => { s.n = 0; s.val = 0; }); out.push(...lines.map(l => ({ t0: t, t1: t, track: l.name, kind: 'cs' as const, text: 'CS' }))); }
      else flush('CS released', t);
      continue;
    }
    const was = clk; clk = x.v;
    if (x.v === was || Number.isNaN(x.v)) continue;
    if (x.v !== (sampleRising ? 1 : 0)) continue;
    if (ch.cs && cs !== csAct) continue;
    lines.forEach((l, k) => {
      const s = st[k];
      // without a chip select a long pause between clocks starts a new word
      if (!ch.cs && s.n > 0 && per > 0 && t - s.last > 4 * per) { out.push({ t0: s.t0, t1: s.last + half, track: l.name, kind: 'error', text: 'Short word', err: `clock paused after ${s.n} of ${nb} bits` }); s.n = 0; s.val = 0; }
      const b = levelAt(l.e, t);
      if (s.n === 0) s.t0 = Math.max(0, t - half);
      s.last = t;
      if (Number.isNaN(b)) { s.val = s.val * 2; } else s.val = cfg.msbFirst ? s.val * 2 + b : s.val + b * 2 ** s.n;
      s.n++;
      if (s.n === nb) {
        out.push({ t0: s.t0, t1: t + half, track: l.name, kind: 'data', value: s.val, bits: nb, text: hex(s.val, nb) });
        s.n = 0; s.val = 0;
      }
    });
  }
  void tEnd;
  return out.sort((a, b) => a.t0 - b.t0);
}

/* ------------------------------------------------------------ CAN */
export interface CanCfg {
  /** bits per second, 0 = work it out from the shortest pulse */
  rate: number;
  /** where in the bit the level is read, as a fraction of the bit (0.5 to 0.9) */
  samplePoint: number;
}
export const CAN_DEFAULT: CanCfg = { rate: 0, samplePoint: 0.7 };
export const CAN_RATES = [10000, 20000, 50000, 83333, 100000, 125000, 250000, 500000, 800000, 1000000];

/** CRC-15 of CAN (polynomial 0x4599) over bits, SOF to the end of the data. */
export function canCrc(bits: number[]): number {
  let crc = 0;
  for (const b of bits) {
    const nx = b ^ ((crc >> 14) & 1);
    crc = (crc << 1) & 0x7fff;
    if (nx) crc ^= 0x4599;
  }
  return crc;
}

/** One CAN line at logic level (RX or TX of a controller: 0 dominant, 1 recessive). A frame starts with a falling edge
 *  on an idle line (SOF). Bits are read at the sample point and the bit clock re-aligns on every edge, as a controller
 *  does. Stuff bits (the opposite bit after five equal ones, SOF to the CRC) are removed. Standard (11-bit) and extended
 *  (29-bit) identifiers, data and remote frames; the CRC is checked; the ACK slot reads ACK when some node drove it
 *  dominant (so decode RX, the bus, to see it: TX leaves it recessive). */
export function decodeCan(e: Edges, cfg: CanCfg, tEnd: number, track = 'CAN'): Ann[] {
  const out: Ann[] = [];
  let rate = cfg.rate;
  if (!(rate > 0)) { const m = shortestPulse(e); rate = m > 0 ? snapRate(1 / m, CAN_RATES) : 0; }
  if (!(rate > 0) || !e.t.length) return out;
  const T = 1 / rate, sp = Math.min(0.9, Math.max(0.5, cfg.samplePoint || 0.7));
  const n = e.t.length;
  /** start of the bit after the one starting at s: the edge near s + T when there is one (re-synchronisation) */
  const nextStart = (s: number) => {
    const k = lastAtOrBefore(e, s + 0.5 * T) + 1;
    if (k < n) { const te = Number(e.t[k]); if (te < s + 1.5 * T) return te; }
    return s + T;
  };
  let resume = -Infinity;
  for (let i = 0; i < n; i++) {
    const tSof = Number(e.t[i]);
    if (tSof < resume || hi(Number(e.v[i])) !== 0) continue;
    if ((i > 0 ? hi(Number(e.v[i - 1])) : hi(e.base)) !== 1) continue;
    // a frame starts on an idle bus: recessive for 11 bits (ACK delimiter, end of frame and intermission, or an error
    // delimiter and intermission). A falling edge after less is inside a frame the decoder lost.
    if (i > 0 && tSof - Number(e.t[i - 1]) < 10.5 * T && Number(e.t[i - 1]) > 1.5 * T) continue;
    // ---- read the frame bit by bit
    let s = tSof;
    const bits: number[] = [], bt0: number[] = [];
    let run = 0, last = -1, stuffing = true, done = false, bad = '';
    let badT = 0;
    /** next raw bit: its value and start, or null past the recording */
    const raw = (): { b: number; t: number } | null => {
      const ts = s + sp * T;
      if (ts > tEnd) return null;
      const b = levelAt(e, ts), t = s;
      s = nextStart(s);
      return { b, t };
    };
    /** next bit with stuff bits taken out: null at the end of the recording or after an error (bad set) */
    const bit = (): number | null => {
      for (;;) {
        const r = raw();
        if (!r) { done = true; return null; }
        if (Number.isNaN(r.b)) { bad = 'unknown level'; badT = r.t; return null; }
        if (stuffing && run === 5) {
          if (r.b === last) { bad = 'stuff error (six equal bits)'; badT = r.t; return null; }
          run = 1; last = r.b; continue;
        }
        if (stuffing) { if (r.b === last) run++; else { run = 1; last = r.b; } }
        bits.push(r.b); bt0.push(r.t);
        return r.b;
      }
    };
    const read = (k: number): number | null => { let v = 0; for (let j = 0; j < k; j++) { const b = bit(); if (b === null) return null; v = v * 2 + b; } return v; };
    const span = (from: number) => ({ t0: bt0[from], t1: s });
    const anns: Ann[] = [];
    const fail = () => {
      if (bad) anns.push({ t0: badT, t1: badT + T, track, kind: 'error', text: bad.startsWith('stuff') ? 'Stuff error' : 'X', err: bad });
      out.push(...anns);
      // an error frame follows (six dominant, eight recessive bits): look for the next SOF after the line has idled
      resume = badT + 7 * T;
    };
    bit(); // SOF
    if (bad || done) { if (bad) fail(); else out.push(...anns); break; }
    anns.push({ t0: tSof, t1: tSof, track, kind: 'start', text: 'SOF' });
    const id0 = bits.length;
    let id = read(11); if (id === null) { if (done) { out.push(...anns); break; } fail(); continue; }
    const srr = bit(), ide = srr === null ? null : bit();
    if (ide === null) { if (done) { out.push(...anns); break; } fail(); continue; }
    let rtr = srr, ext = false;
    if (ide === 1) {
      const idb = read(18); if (idb === null) { if (done) { out.push(...anns); break; } fail(); continue; }
      id = id * 262144 + idb; ext = true;
      const r = bit(); if (r === null || bit() === null || bit() === null) { if (done) { out.push(...anns); break; } fail(); continue; }
      rtr = r;
    }
    anns.push({ ...span(id0), track, kind: 'addr', value: id, bits: ext ? 29 : 11, prefix: 'ID ', text: `ID ${hex(id, ext ? 29 : 11)}`, short: hex(id, ext ? 29 : 11) });
    const c0 = bits.length;
    if (!ext && bit() === null) { if (done) { out.push(...anns); break; } fail(); continue; } // r0
    const dlc = read(4); if (dlc === null) { if (done) { out.push(...anns); break; } fail(); continue; }
    // (a length: read in decimal whatever the format, so no value to format)
    anns.push({ ...span(c0), track, kind: 'field', text: `${rtr ? 'RTR ' : ''}DLC ${dlc}`, short: String(dlc) });
    let ok = true;
    for (let k = 0; k < (rtr ? 0 : Math.min(8, dlc)); k++) {
      const b0 = bits.length, v = read(8);
      if (v === null) { ok = false; break; }
      anns.push({ ...span(b0), track, kind: 'data', value: v, bits: 8, text: hex(v, 8) });
    }
    if (!ok) { if (done) { out.push(...anns); break; } fail(); continue; }
    const want = canCrc(bits.slice(0));
    const k0 = bits.length, crc = read(15);
    if (crc === null) { if (done) { out.push(...anns); break; } fail(); continue; }
    // a CRC ending in five equal bits is followed by one more stuff bit
    if (run === 5) {
      const r = raw();
      if (!r) { out.push(...anns); break; }
      if (r.b === last) { bad = 'stuff error (six equal bits)'; badT = r.t; fail(); continue; }
    }
    anns.push(crc === want
      ? { ...span(k0), track, kind: 'field', value: crc, bits: 15, prefix: 'CRC ', text: `CRC ${hex(crc, 15)}`, short: 'CRC' }
      : { ...span(k0), track, kind: 'error', value: crc, bits: 15, text: `CRC ${hex(crc, 15)} bad`, err: `CRC error: received ${hex(crc, 15)}, computed ${hex(want, 15)}` });
    // ---- after the CRC: no stuffing; delimiters, the ACK slot and the end of frame are fixed
    stuffing = false;
    const fixed = (): { b: number; t: number } | null => { const r = raw(); if (!r) done = true; return r; };
    const dl = fixed(), ack = dl && fixed(), ad = ack && fixed();
    if (!dl || !ack || !ad) { out.push(...anns); break; }
    if (dl.b !== 1) anns.push({ t0: dl.t, t1: dl.t + T, track, kind: 'error', text: 'Form error', err: 'CRC delimiter not recessive' });
    anns.push({ t0: ack.t, t1: ack.t + T, track, kind: ack.b === 0 ? 'ack' : 'nack', text: ack.b === 0 ? 'ACK' : 'NACK', short: ack.b === 0 ? 'A' : 'N' });
    if (ad.b !== 1) anns.push({ t0: ad.t, t1: ad.t + T, track, kind: 'error', text: 'Form error', err: 'ACK delimiter not recessive' });
    let eofT = s, eofBad = false;
    for (let k = 0; k < 7; k++) { const r = fixed(); if (!r) break; if (r.b !== 1) { eofBad = true; anns.push({ t0: r.t, t1: r.t + T, track, kind: 'error', text: 'Form error', err: `end of frame bit ${k + 1} not recessive` }); break; } eofT = s; }
    if (!eofBad && !done) anns.push({ t0: eofT, t1: eofT, track, kind: 'stop', text: 'EOF' });
    out.push(...anns);
    resume = eofBad ? s + 6 * T : s;
    if (done) break;
  }
  return out;
}

/* ------------------------------------------------------------ 1-Wire */
export interface OneWireCfg { /** overdrive speed (about eight times faster timing) */ overdrive: boolean }
export const ONEWIRE_DEFAULT: OneWireCfg = { overdrive: false };

/** A 1-Wire line (open drain, idles high). Each low pulse is one of: a reset (480 us or longer: 360 us and up read as
 *  one), the presence pulse a device answers with up to 300 us after a reset ends, or a time slot. A slot whose low lasts
 *  under 15 us is a 1, else a 0 (what a master reads 15 us after the slot starts, for a write slot and a read slot
 *  alike). Eight slots make a byte, least significant bit first. Overdrive divides the times by about eight. */
export function decodeOneWire(e: Edges, cfg: OneWireCfg, tEnd: number, track = '1-Wire'): Ann[] {
  const out: Ann[] = [];
  const k = cfg.overdrive ? 1 / 7.5 : 1;
  const RESET = 360e-6 * k, BIT = 15e-6 * k, SLOT = 60e-6 * k, SLOT_MAX = 120e-6 * k, PRES = 300e-6 * k;
  let awaitPres: number | null = null, n = 0, val = 0, byteT0 = 0;
  const shortByte = (t: number, why: string) => { if (n > 0) out.push({ t0: byteT0, t1: t, track, kind: 'error', text: 'Short byte', err: `${why} after ${n} of 8 bits` }); n = 0; val = 0; };
  const noPres = (t: number) => { out.push({ t0: t, t1: t + PRES, track, kind: 'nack', text: 'No presence', short: 'None', err: 'no device answered the reset' }); awaitPres = null; };
  let prev = hi(e.base);
  for (let i = 0; i < e.t.length; i++) {
    const t = Number(e.t[i]), lv = hi(Number(e.v[i])), was = prev; prev = lv;
    if (lv !== 0 || was !== 1) continue;
    // the low pulse from t to the next rising edge
    let j = i + 1;
    while (j < e.t.length && hi(Number(e.v[j])) === 0) j++;
    if (j >= e.t.length) break; // still low at the end of the recording
    if (Number.isNaN(hi(Number(e.v[j])))) { out.push({ t0: t, t1: Number(e.t[j]), track, kind: 'error', text: 'X', err: 'unknown level' }); continue; }
    const r = Number(e.t[j]), w = r - t;
    if (awaitPres !== null && t - awaitPres > PRES) noPres(awaitPres);
    if (w >= RESET) {
      shortByte(t, 'reset');
      out.push({ t0: t, t1: r, track, kind: 'start', text: 'Reset' });
      awaitPres = r;
      continue;
    }
    if (awaitPres !== null) {
      out.push({ t0: t, t1: r, track, kind: 'ack', text: 'Presence', short: 'P' });
      awaitPres = null;
      continue;
    }
    if (w > SLOT_MAX) { shortByte(t, 'a bad pulse'); out.push({ t0: t, t1: r, track, kind: 'error', text: 'Bad pulse', err: `low for ${eng(w, 's', 3)}: too long for a time slot, too short for a reset` }); continue; }
    if (n === 0) byteT0 = t;
    if (w < BIT) val |= 1 << n;
    n++;
    if (n === 8) {
      const t1 = Math.max(r, t + SLOT);
      out.push({ t0: byteT0, t1, track, kind: 'data', value: val, bits: 8, text: hex(val, 8) });
      n = 0; val = 0;
    }
  }
  if (awaitPres !== null && tEnd - awaitPres > PRES) noPres(awaitPres);
  // a reset reads as a start marker over the whole low pulse: draw it as a span
  for (const a of out) if (a.kind === 'start') a.kind = 'field';
  return out;
}

/* ------------------------------------------------------------ PWM */
export interface PwmCfg { /** the pulse is the low part (an active-low output) */ activeLow: boolean }
export const PWM_DEFAULT: PwmCfg = { activeLow: false };
/** Most periods one PWM lane lists (a fast PWM over a long run would otherwise list millions). */
export const PWM_MAX = 100000;

/** Duty and frequency of each period of a pulse train: one annotation from an active edge (rising, or falling when
 *  active low) to the next. Duty is the active time over the period. */
export function decodePwm(e: Edges, cfg: PwmCfg, tEnd: number, track = 'PWM'): Ann[] {
  const out: Ann[] = [];
  const act = cfg.activeLow ? 0 : 1;
  let prev = hi(e.base), start = NaN, off = NaN;
  for (let i = 0; i < e.t.length; i++) {
    const t = Number(e.t[i]), lv = hi(Number(e.v[i])), was = prev; prev = lv;
    if (lv === was) continue;
    if (Number.isNaN(lv)) { if (!Number.isNaN(start)) out.push({ t0: start, t1: t, track, kind: 'error', text: 'X', err: 'unknown level' }); start = NaN; off = NaN; continue; }
    if (lv !== act) { off = t; continue; }
    if (!Number.isNaN(start) && !Number.isNaN(off) && off > start) {
      const per = t - start, duty = (off - start) / per;
      if (out.length >= PWM_MAX) { out.push({ t0: t, t1: t, track, kind: 'error', text: 'More', err: `stopped after ${PWM_MAX} periods: zoom the recording or use Measure` }); return out; }
      out.push({ t0: start, t1: t, track, kind: 'field', text: `${(duty * 100).toFixed(1)} % ${eng(1 / per, 'Hz', 3)}`, short: `${Math.round(duty * 100)} %` });
    }
    start = t; off = NaN;
  }
  void tEnd;
  return out;
}

/* ------------------------------------------------------------ Manchester */
export interface ManchesterCfg {
  /** bits per second, 0 = work it out from the shortest pulse (half a bit) */
  rate: number;
  /** 'ieee': a rising edge in mid-bit is a 1 (IEEE 802.3); 'thomas': a falling edge is a 1 (G. E. Thomas) */
  convention: 'ieee' | 'thomas';
  /** bits per word, 1 to 32 */
  bits: number;
  msbFirst: boolean;
}
export const MANCHESTER_DEFAULT: ManchesterCfg = { rate: 0, convention: 'ieee', bits: 8, msbFirst: true };

/** A Manchester line: every bit has an edge in its middle, whose direction is the bit, and an edge at the bit boundary
 *  only between equal bits. Edges half a bit apart and a bit apart are the only valid spacing. A bit-long interval marks
 *  both its edges as mid-bit, which fixes which edges are which; a run of only short intervals takes its first edge as
 *  mid-bit. A boundary edge followed by a bit-long interval is a missing mid-bit edge (a code violation, an error), and
 *  three bits or more without an edge end the transmission. Bits go on `track + ' bits'`, words of `bits` on `track`. */
export function decodeManchester(e: Edges, cfg: ManchesterCfg, tEnd: number, track = 'Manchester'): Ann[] {
  const out: Ann[] = [];
  const bitTrack = track + ' bits';
  const T = cfg.rate > 0 ? 1 / cfg.rate : 2 * shortestPulse(e);
  if (!(T > 0)) return out;
  // the edges, without repeats; an unknown level splits the line
  const et: number[] = [], ed: number[] = [];
  let prev = hi(e.base);
  const runs: [number, number][] = [];
  let r0 = 0;
  const cut = () => { if (et.length > r0) runs.push([r0, et.length - 1]); r0 = et.length; };
  for (let i = 0; i < e.t.length; i++) {
    const t = Number(e.t[i]), lv = hi(Number(e.v[i])), was = prev; prev = lv;
    if (lv === was) continue;
    if (Number.isNaN(lv) || Number.isNaN(was)) { cut(); if (Number.isNaN(lv)) out.push({ t0: t, t1: t, track: bitTrack, kind: 'error', text: 'X', err: 'unknown level' }); continue; }
    // an idle gap ends a transmission
    if (et.length > r0 && t - et[et.length - 1] >= 3 * T) cut();
    et.push(t); ed.push(lv);
  }
  cut();
  const isS = (d: number) => d < 0.75 * T, isL = (d: number) => d >= 0.75 * T && d < 1.25 * T;
  const mids: number[] = [];
  const err = (t0: number, t1: number, why: string) => out.push({ t0, t1, track: bitTrack, kind: 'error', text: 'Violation', err: why });
  const decodeRun = (lo: number, hi_: number) => {
    if (hi_ < lo) return;
    let a = lo;
    for (let k = lo; k < hi_; k++) if (isL(et[k + 1] - et[k])) { a = k; break; }
    // back from the anchor
    const back: number[] = [];
    let cur = a;
    while (cur > lo) {
      const p = cur - 1, d = et[cur] - et[p];
      if (isL(d)) { back.push(p); cur = p; continue; }
      if (!isS(d)) { err(et[p], et[cur], 'no edge in mid-bit'); break; }
      if (p - 1 < lo) break; // the run starts on a bit boundary
      const d2 = et[p] - et[p - 1];
      if (!isS(d2)) { err(et[p - 1], et[p], 'no edge in mid-bit'); break; }
      back.push(p - 1); cur = p - 1;
    }
    mids.push(...back.reverse(), a);
    // forward
    cur = a;
    while (cur < hi_) {
      const nx = cur + 1, d = et[nx] - et[cur];
      if (isL(d)) { mids.push(nx); cur = nx; continue; }
      if (!isS(d)) { err(et[cur], et[nx], 'no edge in mid-bit'); decodeRun(nx, hi_); return; }
      if (nx + 1 > hi_) return; // ends on a bit boundary
      const d2 = et[nx + 1] - et[nx];
      if (isS(d2)) { mids.push(nx + 1); cur = nx + 1; continue; }
      err(et[nx], et[nx + 1], 'no edge in mid-bit');
      decodeRun(nx + 1, hi_);
      return;
    }
  };
  for (const [lo, h] of runs) {
    const before = mids.length;
    decodeRun(lo, h);
    const runMids = mids.slice(before).sort((x, y) => et[x] - et[y]);
    const nb = Math.max(1, Math.min(32, Math.round(cfg.bits))), one = cfg.convention === 'ieee' ? 1 : 0;
    let w = 0, wn = 0, w0 = 0;
    for (const m of runMids) {
      const t = et[m], b = ed[m] === one ? 1 : 0;
      if (t - T / 2 < 0) continue; // the bit began before the recording did
      const t1 = Math.min(t + T / 2, Math.max(t, tEnd));
      out.push({ t0: t - T / 2, t1, track: bitTrack, kind: 'field', text: String(b) });
      if (wn === 0) w0 = t - T / 2;
      w = cfg.msbFirst ? w * 2 + b : w + b * 2 ** wn;
      wn++;
      if (wn === nb) { out.push({ t0: w0, t1, track, kind: 'data', value: w, bits: nb, text: hex(w, nb) }); w = 0; wn = 0; }
    }
    if (wn > 0 && nb > 1) {
      const last = runMids[runMids.length - 1];
      out.push({ t0: w0, t1: Math.min(et[last] + T / 2, Math.max(et[last], tEnd)), track, kind: 'field', text: `${hex(w, wn)} (${wn} bits)`, short: `${wn} bits` });
    }
  }
  return out.sort((x, y) => x.t0 - y.t0);
}

/* ------------------------------------------------------------ timing of one channel */
export interface Timing {
  rises: number; falls: number;
  /** mean period and frequency (from rising edge to rising edge, else falling to falling) */
  period: number; freq: number; periodMin: number; periodMax: number;
  /** mean widths of the high and low pulses that lie wholly in the window */
  high: number; low: number; highMin: number; highMax: number; lowMin: number; lowMax: number;
  duty: number;
}
export function measureChannel(e: Edges, t0: number, t1: number): Timing | null {
  const rises: number[] = [], falls: number[] = [];
  let v = hi(e.base);
  const seq: { t: number; v: number }[] = [];
  for (let i = 0; i < e.t.length; i++) {
    const nv = hi(Number(e.v[i])), t = Number(e.t[i]);
    if (!Number.isNaN(nv) && !Number.isNaN(v) && nv !== v && t >= t0 && t <= t1) { (nv ? rises : falls).push(t); seq.push({ t, v: nv }); }
    v = nv;
  }
  if (!seq.length) return null;
  const diffs = (a: number[]) => a.slice(1).map((t, i) => t - a[i]);
  const per = diffs(rises.length >= 2 ? rises : falls);
  const highs: number[] = [], lows: number[] = [];
  for (let i = 1; i < seq.length; i++) { const w = seq[i].t - seq[i - 1].t; if (seq[i].v === 0) highs.push(w); else lows.push(w); }
  const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
  const mn = (a: number[]) => (a.length ? Math.min(...a) : NaN), mx = (a: number[]) => (a.length ? Math.max(...a) : NaN);
  const period = mean(per), high = mean(highs), low = mean(lows);
  return {
    rises: rises.length, falls: falls.length,
    period, freq: period > 0 ? 1 / period : NaN, periodMin: mn(per), periodMax: mx(per),
    high, low, highMin: mn(highs), highMax: mx(highs), lowMin: mn(lows), lowMax: mx(lows),
    duty: high > 0 && low > 0 ? high / (high + low) : Number.isNaN(period) ? NaN : NaN,
  };
}

/* ------------------------------------------------------------ trigger patterns */
export interface Pattern { mask: number; value: number }
/** A trigger value: decimal (`5`), hex (`0x1F`) or a binary pattern with don't-cares (`b10x1`, `0b1xx0`). null when it is neither. */
export function parsePattern(text: string): Pattern | null {
  const s = text.trim().toLowerCase().replace(/_/g, '');
  if (!s) return null;
  const bin = /^(?:0b|b)([01x]+)$/.exec(s);
  if (bin) {
    let mask = 0, value = 0;
    for (const c of bin[1]) { mask <<= 1; value <<= 1; if (c !== 'x') { mask |= 1; value |= c === '1' ? 1 : 0; } }
    return { mask: mask >>> 0, value: value >>> 0 };
  }
  if (/^0x[0-9a-f]+$/.test(s)) return { mask: 0xffffffff, value: parseInt(s.slice(2), 16) >>> 0 };
  if (/^\d+$/.test(s)) return { mask: 0xffffffff, value: Number(s) >>> 0 };
  return null;
}
export const patternMatches = (p: Pattern, v: number) => Number.isFinite(v) && ((v >>> 0) & p.mask) === (p.value & p.mask);

/* ------------------------------------------------------------ choosing channels */
/** A first guess at the channels of a decoder from their names: roles to channel names ('' when none fits). */
export function guessChannels(kind: 'uart' | 'i2c' | 'spi' | 'can' | 'onewire' | 'pwm' | 'manchester', names: string[]): Record<string, string> {
  const find = (re: RegExp, not: string[] = []) => names.find(n => !not.includes(n) && re.test(n.toLowerCase().replace(/^.*\./, ''))) ?? '';
  const rest = (used: string[]) => names.find(n => !used.includes(n)) ?? '';
  if (kind === 'uart') return { line: find(/tx|rx|uart|serial|txd|rxd/) || rest([]) };
  if (kind === 'can') return { line: find(/^rx|can/) || find(/tx/) || rest([]) };
  if (kind === 'onewire') return { line: find(/dq|1w|ow|one.?wire|bus/) || rest([]) };
  if (kind === 'pwm') return { line: find(/pwm/) || rest([]) };
  if (kind === 'manchester') return { line: find(/man|manch|enc/) || rest([]) };
  if (kind === 'i2c') {
    const scl = find(/scl|sclk/) || find(/clk|clock/), sda = find(/sda/, [scl]) || find(/data/, [scl]);
    const s1 = scl || rest([]);
    return { scl: s1, sda: sda || rest([s1]) };
  }
  const clk = find(/sck|sclk|clk|clock/) || rest([]);
  const mosi = find(/mosi|copi|sdo|dout/, [clk]) || rest([clk]);
  const miso = find(/miso|cipo|sdi/, [clk, mosi]);
  const cs = find(/^(n?cs|ss|nss|sel|cs_?n|csn)\d*$/, [clk, mosi, miso]);
  return { clk, mosi, miso, cs };
}
