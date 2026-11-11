// Protocol decoders for the logic analyser: UART, I2C and SPI, read from the edge recordings of 1-bit channels, plus
// timing measurements of one channel and the trigger pattern matcher. Pure functions (no DOM, no signals).
//
// A channel is an `Edges` record: the value before its first edge and the times and new values of the edges, in order.
// Decoders return annotations: spans of time with a label, drawn over the waveforms and listed in the decoded table.

export interface Edges { t: ArrayLike<number>; v: ArrayLike<number>; base: number }

export type AnnKind = 'data' | 'addr' | 'start' | 'stop' | 'ack' | 'nack' | 'error' | 'cs';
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
  if (a.value === undefined || (a.kind !== 'data' && a.kind !== 'addr')) return a.text;
  const bits = a.bits ?? 8;
  const body = fmt === 'dec' ? String(a.value) : fmt === 'bin' ? a.value.toString(2).padStart(bits, '0') : fmt === 'ascii' ? asciiOf(a.value) : hex(a.value, bits);
  return a.kind === 'addr' ? `${body} ${a.rw ? 'R' : 'W'}` : body;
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
  const ds: number[] = [];
  for (let i = 1; i < e.t.length; i++) { const d = Number(e.t[i]) - Number(e.t[i - 1]); if (d > 0) ds.push(d); }
  if (!ds.length) return 0;
  ds.sort((a, b) => a - b);
  // A lone pulse far shorter than the rest is a start-up edge or a glitch (a micro-controller pin that settles in the
  // first nanoseconds read as a 1.8 GHz line), not a bit: the shortest interval that at least two intervals share is the
  // bit time. With no such interval (a few edges) the plain shortest one is used.
  let m = ds[0];
  for (let i = 0; i < ds.length; i++) {
    let n = 0;
    for (let j = i; j < ds.length && ds[j] <= ds[i] * 1.25; j++) n++;
    if (n >= 2) { m = ds[i]; break; }
  }
  const raw = 1 / m;
  const std = BAUDS.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
  return Math.abs(std - raw) / raw < 0.05 ? std : Math.round(raw);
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
export function guessChannels(kind: 'uart' | 'i2c' | 'spi', names: string[]): Record<string, string> {
  const find = (re: RegExp, not: string[] = []) => names.find(n => !not.includes(n) && re.test(n.toLowerCase().replace(/^.*\./, ''))) ?? '';
  const rest = (used: string[]) => names.find(n => !used.includes(n)) ?? '';
  if (kind === 'uart') return { line: find(/tx|rx|uart|serial|txd|rxd/) || rest([]) };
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
