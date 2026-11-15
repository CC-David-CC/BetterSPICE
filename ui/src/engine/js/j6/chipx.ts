// The chip variants J4's j4/chip.ts leaves to this file: usb_uart (crates/bs-engine/src/devices/ext/chip_uart.rs UsbUart) and
// i2c_dev / spi_dev (chip_reg.rs RegChip), line for line. ic.rs Chip::build sends these variants to their own models; J4's
// chip constructor hands them to CHIP_J6 below.
// - usb_uart (CH340C / CP2102 class): TXD idles high and sends 8N1 frames at baud (push-pull from VCC, 50 ohm, 20 ns
//   edges); RXD (50 kOhm pull-up, 0.3 / 0.4 VCC with hysteresis, located as events) is sampled at the middle of every bit
//   after a start edge, the bytes go to the Console as lines (LF ends a line, CR is dropped, a partial line shows after 50
//   bit times or at 120 characters, other control bytes as \xNN). send (escapes \n \r \t \0 \\ \xNN) goes out on TXD once
//   the bridge is powered (VCC >= 2.5 V) and send_at has passed, again whenever send changes; text typed in the Console goes
//   out with the eol ending (textIn). DTR# / RTS# are outputs, low while dtr / rts = 1. CTS# / DSR# / RI# / DCD# have 50 kOhm
//   pull-ups, flow = 1 holds TXD while CTS# is high. V3 is a 3.3 V regulator output that only sources (20 ohm). W_UART on a
//   framing error and on more than 4096 bytes waiting.
// - i2c_dev: I2C target at addr (0x48, ADDR high adds 1); a write sets the register pointer with its first data byte, the
//   next bytes go to the registers from the pointer on, a read returns them (auto-increment, wraps at size); SDA open drain
//   (50 ohm). spi_dev: CS active low, mode cpol / cpha, the first byte the command (bit 7 read, bits 6..0 the register), MISO
//   push-pull from VDD while CS is low, 0x00 during the command byte. Both: regs (initial values), ro (read-only registers),
//   a live reading value x scale in value_bytes registers from value_reg (big-endian, two's complement), INT open drain low
//   while value >= int_above, inputs at 0.3 / 0.7 VDD located as events, readouts idd, vdd, ptr and reg_XX.
// The pins are models_b.rs Base (j2/mcu-pins.ts): supply current, 1 GOhm leaks, ESD clamps, pull-ups.
import type { BscPart } from '../../types';
import { Dev, Edge, fdStamp, fdIter, smin2, smax2, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, str, has, reached } from '../j1/common';
import { Base } from '../j2/mcu-pins';
import { driveA, driveI } from '../j4/can';

const TABLE: Record<string, string[]> = {
  i2c_dev: ['VDD', 'GND', 'SCL', 'SDA', 'INT', 'ADDR'],
  spi_dev: ['VDD', 'GND', 'SCK', 'MOSI', 'MISO', 'CS', 'INT'],
  usb_uart: ['GND', 'TXD', 'RXD', 'V3', 'UD+', 'UD-', 'NC1', 'NC2', 'CTS', 'DSR', 'RI', 'DCD', 'DTR', 'RTS', 'R232', 'VCC'],
};
/** ic.rs chip_names for these variants: the table, numbers past its end */
const chipNames = (p: BscPart) => p.pins.map((_, k) => TABLE[p.variant!]?.[k] ?? String(k + 1));
/** f64::round: half away from zero */
const rnd = (x: number) => Math.sign(x) * Math.round(Math.abs(x));
const hex2 = (k: number) => '0x' + k.toString(16).padStart(2, '0');
type Wd = { code: string; message: string; fix: string; severity: 'warning'; time: number };

/** common.rs Drive (o, h, l): stamped through J4's can.ts helpers */
class Drv {
  constructor(public o: number, public h: number, public l: number) {}
  stampA(c: Ctx, g: number, w: number) { driveA(c, this.o, this.h, this.l, g, w); }
  currents(c: Ctx, g: number, w: number) { return driveI(c, this.o, this.h, this.l, g, w, 0); }
}

// ------------------------------------------------------------------ usb_uart
/** Most bytes waiting to be sent (older ones are kept, newer dropped with a warning). */
const QMAX = 4096;
/** chip_uart.rs unescape: \n \r \t \0 \\ \xNN, on the UTF-8 bytes */
export function unescape(s: string): number[] {
  const b = [...new TextEncoder().encode(s)], out: number[] = [];
  let k = 0;
  while (k < b.length) {
    if (b[k] === 0x5c && k + 1 < b.length) {
      const c = b[k + 1];
      const m: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x30: 0, 0x5c: 0x5c };
      if (c in m) { out.push(m[c]); k += 2; continue; }
      if (c === 0x78 && k + 3 < b.length) {
        const h = String.fromCharCode(b[k + 2], b[k + 3]);
        if (/^[0-9a-fA-F]{2}$/.test(h)) { out.push(parseInt(h, 16)); k += 4; continue; }
      }
    }
    out.push(b[k]);
    k += 1;
  }
  return out;
}
const eolBytes = (e: string) => (e === 'cr' ? [13] : e === 'crlf' ? [13, 10] : e === 'none' ? [] : [10]);
/** common.rs fmt: plain below 1e6 (rounded to 1e-9), else exponent form */
const fmtNum = (x: number) => (x === 0 || (Math.abs(x) >= 1e-3 && Math.abs(x) < 1e6) ? String(Math.round(x * 1e9) / 1e9) : x.toExponential().replace('e+', 'e'));

interface UartSt {
  queue: number[]; tx: [number, number, number] | null; txFree: number; rx: [number, number, number] | null;
  line: number[]; lineT: number; sent: string | null; nRx: number; nTx: number; warnedFrame: boolean; warnedQ: boolean;
}
const newSt = (): UartSt => ({ queue: [], tx: null, txFree: 0, rx: null, line: [], lineT: 0, sent: null, nRx: 0, nTx: 0, warnedFrame: false, warnedQ: false });

class UsbUart extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  b!: Base; idd = 1e-3; txd = 0; dtr = 0; rts = 0; rxd = 0; cts = 0; v3 = 0; vcc = 0; gnd = 0;
  drv: Drv[] = []; edge: Edge[] = [];
  baud = 115200; send = ''; sendAt = 1e-3; eol = 'lf'; flow = false; dtrOn = false; rtsOn = false;
  lv = [true, true]; powered = false; t = 0; st: UartSt = newSt();
  logs: string[] = []; diags: Wd[] = []; built = false;
  regN: number[] = []; rl: number[] = []; rw: number[] = [];
  setup() {
    // UsbUart::update: the parameters in place, the state and the edges kept
    if (this.built) { this.read(); return; }
    const p = this.part, names = chipNames(p), n = this.n;
    const idx = (s: string) => { const k = names.findIndex(x => x.toUpperCase() === s.toUpperCase()); return k < 0 ? null : k; };
    const need = (s: string) => idx(s) ?? 0;
    // V3 is the regulator output, not a supply the chip draws from (Base would pick it as VDD)
    const b = this.b = new Base(n, names.map(x => (x === 'V3' ? 'V3OUT' : x)));
    this.vcc = b.vdd ?? 0; this.gnd = b.gnd ?? 0;
    // internal 50 k pull-ups on the inputs
    for (const s of ['RXD', 'CTS', 'DSR', 'RI', 'DCD']) { const k = idx(s); if (k !== null) b.pull(k, this.vcc, 50e3); }
    [this.txd, this.dtr, this.rts, this.rxd, this.cts, this.v3] = ['TXD', 'DTR', 'RTS', 'RXD', 'CTS', 'V3'].map(need);
    this.drv = [this.txd, this.dtr, this.rts].map(k => new Drv(n[k], n[this.vcc], n[this.gnd]));
    this.regN = [n[this.v3], n[this.vcc], n[this.gnd]];
    this.read();
    this.edge = [new Edge(1, 20e-9), new Edge(this.dtrOn ? 0 : 1, 20e-9), new Edge(this.rtsOn ? 0 : 1, 20e-9)];
    this.lv = [true, true]; this.powered = false; this.t = 0; this.st = newSt();
    this.built = true;
  }
  read() {
    const p = this.part;
    this.baud = Math.min(Math.max(num(p, 'baud', 115200), 50), 12e6);
    this.send = str(p, 'send') ?? '';
    this.sendAt = Math.max(num(p, 'send_at', 1e-3), 0);
    this.eol = str(p, 'eol') ?? 'lf';
    this.flow = num(p, 'flow', 0) !== 0;
    this.dtrOn = num(p, 'dtr', 0) !== 0;
    this.rtsOn = num(p, 'rts', 0) !== 0;
    this.idd = num(p, 'idd', 1e-3);
  }
  tb() { return 1 / this.baud; }
  level(c: Ctx, pin: number, was: boolean) {
    const vcc = Math.max(this.b.vddV(c), 0.5), v = this.b.v(c, pin);
    return was ? v >= 0.3 * vcc : v > 0.4 * vcc;
  }
  enqueue(bytes: number[]) {
    for (const x of bytes) {
      if (this.st.queue.length >= QMAX) {
        if (!this.st.warnedQ) {
          this.st.warnedQ = true;
          this.diags.push({ code: 'W_UART', message: `${this.id}: more than ${QMAX} bytes are waiting to be sent. The rest were dropped.`, fix: `Send less text at a time, or raise ${this.id} baud.`, severity: 'warning', time: this.t });
        }
        return;
      }
      this.st.queue.push(x);
    }
  }
  queueSend(t: number) {
    if (this.send === '' || !this.powered || !reached(t, this.sendAt)) return;
    if (this.st.sent === this.send) return;
    this.st.sent = this.send;
    this.enqueue(unescape(this.send));
  }
  flushLine() {
    if (!this.st.line.length) return;
    let s = '';
    for (const x of this.st.line) s += x === 9 || (x >= 0x20 && x < 0x7f) ? String.fromCharCode(x) : `\\x${x.toString(16).toUpperCase().padStart(2, '0')}`;
    this.st.line = [];
    if (this.logs.length < 2000) this.logs.push(s);
  }
  gotByte(x: number, t: number) {
    this.st.nRx += 1; this.st.lineT = t;
    if (x === 10) {
      // an empty line still shows (a terminal prints it)
      if (!this.st.line.length) { if (this.logs.length < 2000) this.logs.push(''); } else this.flushLine();
    } else if (x !== 13) {
      this.st.line.push(x);
      if (this.st.line.length >= 120) this.flushLine();
    }
  }
  lineDue() { return this.st.line.length ? this.st.lineT + 50 * this.tb() : Infinity; }
  /** sample k at the middle of bit k: 0 = start bit, 1..8 data, 9 stop */
  rxDue() { const r = this.st.rx; return r ? r[0] + (0.5 + r[1]) * this.tb() : Infinity; }
  txDue() {
    const x = this.st.tx;
    if (x) return x[0] + x[2] * this.tb();
    return this.st.queue.length && this.powered && !(this.flow && this.lv[1]) ? this.st.txFree : Infinity;
  }
  txStep(t: number) {
    for (let it = 0; it < 24; it++) {
      const x = this.st.tx;
      if (!x) {
        if (!this.st.queue.length || !this.powered || (this.flow && this.lv[1]) || !reached(t, this.st.txFree)) break;
        const b = this.st.queue.shift()!;
        // back to back after the last stop bit, or now when the line was idle
        this.st.tx = [t > this.st.txFree ? t : this.st.txFree, b, 0];
        continue;
      }
      const [t0, b, k] = x, due = t0 + k * this.tb();
      if (!reached(t, due)) break;
      const v = k === 0 ? 0 : k <= 8 ? (b >> (k - 1)) & 1 : 1;
      if (k <= 9) {
        if (v !== this.edge[0].target) this.edge[0].go(t, v);
        this.st.tx = [t0, b, k + 1];
      } else { this.st.tx = null; this.st.txFree = due; this.st.nTx += 1; }
    }
  }
  rxStep(t: number) {
    for (let it = 0; it < 4; it++) {
      const r = this.st.rx;
      if (!r) return;
      if (!reached(t, this.rxDue())) return;
      const [t0, k, sr] = r, lv = this.lv[0];
      if (k === 0 && lv) { this.st.rx = null; return; }
      if (k === 0) this.st.rx = [t0, 1, 0];
      else if (k <= 8) this.st.rx = [t0, k + 1, (sr | ((lv ? 1 : 0) << (k - 1))) & 0xff];
      else {
        this.st.rx = null;
        if (lv) this.gotByte(sr, t);
        else if (!this.st.warnedFrame) {
          this.st.warnedFrame = true;
          this.diags.push({ code: 'W_UART', message: `${this.id}: framing error on RXD (the stop bit is low): the sender's baud rate differs from ${fmtNum(this.baud)} baud, or RXD is not a UART signal.`, fix: `Set ${this.id} baud to the sender's rate. RXD idles high.`, severity: 'warning', time: t });
        }
      }
    }
  }
  stampA(c: Ctx) {
    this.b.stampLin(c);
    for (let k = 0; k < 3; k++) this.drv[k].stampA(c, 1 / 50, this.edge[k].value(c.t));
  }
  stampNL(c: Ctx) {
    this.b.stampNL(c, this.idd);
    // V3: a 3.3 V regulator output that only sources (tied to a 3.3 V VCC it carries nothing)
    [this.rl, this.rw] = fdIter(c, this.regN, this.rl, this.rw); fdStamp(c, this.regN, this.rw, v3Reg);
  }
  limitLoad(c: Ctx, _pred: boolean) { return this.b.limit(c); }
  converged(c: Ctx) { return this.b.converged(c); }
  event(c: Ctx) { return !c.dc && (this.level(c, this.rxd, this.lv[0]) !== this.lv[0] || (this.flow && this.level(c, this.cts, this.lv[1]) !== this.lv[1])); }
  accept(c: Ctx) {
    const t = c.t;
    this.t = t;
    const rx = this.level(c, this.rxd, this.lv[0]), cts = this.level(c, this.cts, this.lv[1]);
    this.powered = this.b.vddV(c) >= 2.5;
    if (c.dc) { this.lv = [rx, cts]; this.pins(c); return; }
    const before = this.edge.map(e => e.target).join();
    if (!this.powered) this.st.rx = null;
    if (rx !== this.lv[0]) {
      this.lv[0] = rx;
      // a falling edge on RXD while idle: a start bit (checked again at half a bit)
      if (!rx && this.st.rx === null && this.powered) this.st.rx = [t, 0, 0];
    }
    this.lv[1] = cts;
    this.rxStep(t);
    if (reached(t, this.lineDue())) this.flushLine();
    this.queueSend(t);
    this.txStep(t);
    ([[1, this.dtrOn], [2, this.rtsOn]] as [number, boolean][]).forEach(([k, on]) => { const v = on ? 0 : 1; if (this.edge[k].target !== v) this.edge[k].go(t, v); });
    if (before !== this.edge.map(e => e.target).join()) this.changed = true;
    this.pins(c);
  }
  nextBreakpoint(t: number) {
    let b = Infinity;
    const take = (v: number) => { if (v > t && v < b && !reached(t, v)) b = v; };
    for (const e of this.edge) take(e.nextBreakpoint(t));
    take(this.rxDue()); take(this.txDue()); take(this.lineDue());
    if (this.send !== '' && this.st.sent !== this.send) take(this.sendAt);
    return b;
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    this.b.pinCurrents(c, this.idd, out);
    [this.txd, this.dtr, this.rts].forEach((pin, k) => {
      const [i, ih, il] = this.drv[k].currents(c, 1 / 50, this.edge[k].value(this.t));
      out[pin] += i; out[this.vcc] += ih; out[this.gnd] += il;
    });
    const i = [0, 0, 0];
    v3Reg(this.regN.map(q => (q > 0 ? c.x[q - 1] : 0)), i);
    out[this.v3] += i[0]; out[this.vcc] += i[1]; out[this.gnd] += i[2];
    this.pinI = out;
    this.ex = { idd: this.b.isup(c, this.idd), vdd: this.b.vddV(c), rx_bytes: this.st.nRx, tx_bytes: this.st.nTx, tx_queued: this.st.queue.length + (this.st.tx ? 1 : 0) };
  }
  ex: Record<string, number> = {};
  extra() { return this.ex; }
  /** Live::send_text: text typed into the Console for this part goes out on TXD with the eol ending */
  textIn(s: string): boolean { this.enqueue([...unescapeNone(s), ...eolBytes(this.eol)]); return true; }
  takeLog() { const l = this.logs.map(text => ({ t: this.t, text })); this.logs = []; return l; }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  /** take_state / give_state: the UART state survives a rebuild (an edit), the levels and edges start again */
  save(): any { return JSON.parse(JSON.stringify({ st: this.st, lv: this.lv, e: this.edge.map(e => e.target) })); }
  restore(s: any) { if (s && s.st) this.st = JSON.parse(JSON.stringify(s.st)); }
  /** the state changes only in accept: a turned-down step has nothing to go back to */
  snap() { return null; }
  unsnap(_s: any) {}
}
/** the UTF-8 bytes of typed text, no escapes (text_in sends s.as_bytes()) */
const unescapeNone = (s: string) => [...new TextEncoder().encode(s)];
/** v3_reg: nodes V3, VCC, GND; sources up to min(VCC, 3.3 V) through 20 ohm, never sinks */
function v3Reg(v: ArrayLike<number>, i: { [k: number]: number }) {
  const v3 = v[0], vcc = v[1], vg = v[2];
  const target = vg + smin2(vcc - vg, 3.3, 0.02);
  const src = smax2(target - v3, 0, 1e-3) / 20;
  i[0] = -src; i[1] = src; i[2] = 0;
}

// ------------------------------------------------------------------ i2c_dev, spi_dev
/** chip_reg.rs parse_int: "0x1F", "0b101", "31", with a leading minus */
function parseInt0(s: string): number | null {
  let t = s.trim(), neg = false;
  if (t.startsWith('-')) { neg = true; t = t.slice(1); }
  let v: number;
  if (/^0[xX]/.test(t)) { if (!/^[+]?[0-9a-fA-F]+$/.test(t.slice(2))) return null; v = parseInt(t.slice(2), 16); }
  else if (/^0[bB]/.test(t)) { if (!/^[+]?[01]+$/.test(t.slice(2))) return null; v = parseInt(t.slice(2), 2); }
  else { if (!/^[+-]?[0-9]+$/.test(t)) return null; v = parseInt(t, 10); }
  return neg ? -v : v;
}
const tokens = (s: string) => s.split(/[ ,;\n\t]/).filter(t => t !== '');
type ParseErr = { code: 'E_PARAM'; message: string; fix: string };

/** chip_reg.rs RegMap: the register file shared by both variants */
class RegMap {
  regs: number[] = []; ro: boolean[] = []; vreg: number | null = null; vbytes = 2; value = 0; scale = 1; intAbove: number | null = null; shown: [number, string][] = [];
  static parse(p: BscPart, max: number): RegMap | ParseErr {
    const id = p.id, size = Math.min(Math.max(rnd(num(p, 'size', max)), 1), max);
    const bad = (what: string, tok: string, fix: string): ParseErr => ({ code: 'E_PARAM', message: `${id} ${what}: "${tok}" is not valid.`, fix });
    const m = new RegMap();
    m.regs = new Array(size).fill(0);
    const listed: number[] = [];
    for (const t of tokens(str(p, 'regs') ?? '')) {
      const fix = `Write ${id} regs as register=value pairs below ${hex2(size)}, e.g. "0x00=0x12 0x01=0x34".`;
      const eq = t.indexOf('=');
      if (eq < 0) return bad('regs', t, fix);
      const a = parseInt0(t.slice(0, eq)), v = parseInt0(t.slice(eq + 1));
      if (a === null || v === null || a < 0 || a >= size || v < -128 || v > 255) return bad('regs', t, fix);
      m.regs[a] = v & 0xff;
      listed.push(a);
    }
    m.ro = new Array(size).fill(false);
    for (const t of tokens(str(p, 'ro') ?? '')) {
      const fix = `List ${id} read-only registers as numbers or ranges below ${hex2(size)}, e.g. "0x00 0x10-0x13".`;
      const dash = t.indexOf('-');
      const [a, b] = dash > 0 ? [parseInt0(t.slice(0, dash)), parseInt0(t.slice(dash + 1))] : [parseInt0(t), parseInt0(t)];
      if (a === null || b === null || !(a >= 0 && a <= b && b < size)) return bad('ro', t, fix);
      for (let k = a; k <= b; k++) m.ro[k] = true;
    }
    m.vbytes = Math.min(Math.max(rnd(num(p, 'value_bytes', 2)), 1), 2);
    m.vreg = has(p, 'value_reg') ? Math.max(rnd(num(p, 'value_reg', 0)), 0) : null;
    if (m.vreg !== null) {
      if (m.vreg + m.vbytes > size) {
        return { code: 'E_PARAM', message: `${id} value_reg ${hex2(m.vreg)} with ${m.vbytes} byte(s) does not fit in ${size} registers.`, fix: `Set ${id} value_reg below ${hex2(size + 1 - m.vbytes)}.` };
      }
      for (let k = m.vreg; k < m.vreg + m.vbytes; k++) listed.push(k);
    }
    const idx = [...new Set([...Array.from({ length: Math.min(size, 16) }, (_, k) => k), ...listed])].sort((x, y) => x - y);
    m.shown = idx.map(k => [k, `reg_${k.toString(16).padStart(2, '0')}`]);
    m.live(p);
    return m;
  }
  /** the parameters that change in place while running (the dragged reading) */
  live(p: BscPart) {
    this.value = num(p, 'value', 0); this.scale = num(p, 'scale', 1);
    this.intAbove = has(p, 'int_above') ? num(p, 'int_above', 0) : null;
  }
  size() { return this.regs.length; }
  /** byte j (0 = most significant) of the reading */
  valueByte(j: number) {
    const bits = 8 * this.vbytes, raw = rnd(this.value * this.scale);
    const lo = -(2 ** (bits - 1)), hi = 2 ** bits - 1;
    const r = Number.isFinite(raw) ? Math.min(Math.max(raw, lo), hi) : 0;
    return (r >> (8 * (this.vbytes - 1 - j))) & 0xff;
  }
  inValue(k: number) { return this.vreg !== null && k >= this.vreg && k < this.vreg + this.vbytes ? k - this.vreg : null; }
  get(k0: number) { const k = k0 % this.size(), j = this.inValue(k); return j !== null ? this.valueByte(j) : this.regs[k]; }
  set(k0: number, b: number) { const k = k0 % this.size(); if (!this.ro[k] && this.inValue(k) === null) this.regs[k] = b; }
  next(k: number) { return (k + 1) % this.size(); }
  intActive() { return this.intAbove !== null && this.value >= this.intAbove; }
}

/** chip_mem.rs I2cT: a bit-level I2C target with a register pointer */
type Ph = 'idle' | 'addr' | 'wr' | 'rd' | 'ign';
type I2cEv = { k: 'start' } | { k: 'stop' } | { k: 'wrote'; b: number; first: boolean } | { k: 'read' };
class I2cT {
  ph: Ph = 'idle'; bit = 0; sh = 0; out = 0xff; mack = false; low = false; first = true; scl = true; sda = true;
  constructor(public addr: number) {}
  step(scl: boolean, sda: boolean, ready: boolean, ev: I2cEv[]) {
    const scl0 = this.scl, sda0 = this.sda;
    this.scl = scl; this.sda = sda;
    if (scl && scl0 && sda !== sda0) {
      this.low = false; this.bit = 0; this.sh = 0;
      if (sda) { this.ph = 'idle'; ev.push({ k: 'stop' }); } else { this.ph = 'addr'; ev.push({ k: 'start' }); }
      return;
    }
    if (scl && !scl0) {
      if ((this.ph === 'addr' || this.ph === 'wr') && this.bit < 8) this.sh = ((this.sh << 1) | (sda ? 1 : 0)) & 0xff;
      else if (this.ph === 'rd' && this.bit === 8) this.mack = !sda;
      if (this.ph !== 'idle' && this.ph !== 'ign') this.bit = Math.min(this.bit + 1, 9);
    } else if (!scl && scl0) {
      if (this.ph === 'addr' && this.bit === 8) {
        if (this.sh >> 1 === this.addr && ready) this.low = true; else this.ph = 'ign';
      } else if (this.ph === 'wr' && this.bit === 8) {
        this.low = true;
        ev.push({ k: 'wrote', b: this.sh, first: this.first });
        this.first = false;
      } else if ((this.ph === 'addr' || this.ph === 'wr') && this.bit === 9) {
        this.low = false;
        if (this.ph === 'addr') { this.first = true; this.ph = (this.sh & 1) === 1 ? 'rd' : 'wr'; }
        this.bit = 0; this.sh = 0;
        if (this.ph === 'rd') ev.push({ k: 'read' });
      } else if (this.ph === 'rd' && this.bit < 8) this.low = ((this.out >> (7 - this.bit)) & 1) === 0;
      else if (this.ph === 'rd' && this.bit === 8) this.low = false;
      else if (this.ph === 'rd') {
        this.bit = 0;
        if (this.mack) ev.push({ k: 'read' }); else { this.low = false; this.ph = 'ign'; }
      }
    }
  }
  /** load the byte to send and drive its first bit */
  load(b: number) { this.out = b; this.low = ((b >> 7) & 1) === 0; }
}

/** chip_reg.rs SpiT: a bit-level SPI target in any mode, bytes in on the sample edge, bits out on the shift edge */
type SpiEv = { k: 'select' } | { k: 'deselect' } | { k: 'byte'; b: number };
class SpiT {
  cs = true; sck: boolean; nbit = 0; sh = 0; obyte = 0; obit = 0; out = false;
  constructor(public cpol: boolean, public cpha: boolean) { this.sck = cpol; }
  step(cs: boolean, sck: boolean, mosi: boolean, ev: SpiEv[]) {
    const cs0 = this.cs, sck0 = this.sck;
    this.cs = cs; this.sck = sck;
    if (cs) { if (!cs0) ev.push({ k: 'deselect' }); return; }
    if (cs0) { this.nbit = 0; this.sh = 0; ev.push({ k: 'select' }); return; }
    if (sck === sck0) return;
    // leading edge = SCK leaves its idle level (CPOL); CPHA 0 samples on it, CPHA 1 on the trailing edge
    const leading = sck !== this.cpol;
    if (leading !== this.cpha) {
      this.sh = ((this.sh << 1) | (mosi ? 1 : 0)) & 0xff;
      this.nbit += 1;
      if (this.nbit === 8) { this.nbit = 0; ev.push({ k: 'byte', b: this.sh }); this.sh = 0; }
    } else this.shiftOut();
  }
  /** the first byte after CS falls: with CPHA 0 its MSB is on MISO at once */
  start(b: number) { this.load(b); if (!this.cpha) this.shiftOut(); }
  load(b: number) { this.obyte = b; this.obit = 0; }
  shiftOut() { if (this.obit < 8) { this.out = ((this.obyte >> (7 - this.obit)) & 1) === 1; this.obit += 1; } }
}

const srcOf = (p: BscPart) => ['regs', 'ro', 'size', 'value_reg', 'value_bytes'].map(k => (p.p?.[k] === undefined ? '' : JSON.stringify(p.p[k]))).join('\u0000');

class RegChip extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true; spi = false; b!: Base; ins = [0, 0, 0]; lv = [true, true, true]; out = 0; drv!: Drv; intDrv!: Drv; intPin = 0;
  edge = new Edge(0, 20e-9); driving = false; intEdge = new Edge(0, 20e-9);
  idd = 1e-3; t = 0; addr = 72; i2c = new I2cT(72); spit = new SpiT(false, false); first = true; rd = false; ptr = 0; map!: RegMap; src = '';
  built = false;
  setup() {
    const p = this.part;
    // RegChip::update: in place while the register-map text is the same, else built again (no state carried)
    if (this.built && this.ok && srcOf(p) === this.src) { this.liveUpdate(); return; }
    this.loadDiags = [];
    this.spi = p.variant === 'spi_dev';
    const names = chipNames(p), n = this.n;
    const idx = (s: string) => { const k = names.indexOf(s); return k < 0 ? 0 : k; };
    const m = RegMap.parse(p, this.spi ? 128 : 256);
    if (!(m instanceof RegMap)) { this.loadDiags = [m]; this.ok = false; this.open = true; this.built = true; return; }
    this.ok = true; this.open = false;
    this.map = m;
    const b = this.b = new Base(n, names), vdd = b.vdd ?? 0, gnd = b.gnd ?? 0;
    this.ins = this.spi ? [idx('CS'), idx('SCK'), idx('MOSI')] : [idx('SCL'), idx('SDA'), idx('ADDR')];
    this.out = this.spi ? idx('MISO') : idx('SDA');
    this.drv = new Drv(n[this.out], n[vdd], n[gnd]);
    this.intPin = idx('INT');
    this.intDrv = new Drv(n[this.intPin], n[vdd], n[gnd]);
    this.lv = [true, true, true]; this.edge = new Edge(0, 20e-9); this.driving = false;
    this.idd = num(p, 'idd', 1e-3); this.t = 0;
    this.addr = Math.min(Math.max(rnd(num(p, 'addr', 72)), 0), 127);
    this.i2c = new I2cT(this.addr);
    this.spit = new SpiT(num(p, 'cpol', 0) >= 0.5, num(p, 'cpha', 0) >= 0.5);
    this.first = true; this.rd = false; this.ptr = 0;
    this.src = srcOf(p);
    this.intEdge = new Edge(this.map.intActive() ? 1 : 0, 20e-9);
    this.built = true;
  }
  liveUpdate() {
    const p = this.part;
    this.map.live(p);
    this.idd = num(p, 'idd', 1e-3);
    this.addr = Math.min(Math.max(rnd(num(p, 'addr', 72)), 0), 127);
    const cpol = num(p, 'cpol', 0) >= 0.5, cpha = num(p, 'cpha', 0) >= 0.5;
    if (cpol !== this.spit.cpol || cpha !== this.spit.cpha) { this.spit = new SpiT(cpol, cpha); this.spit.cs = this.lv[0]; this.spit.sck = this.lv[1]; }
    const w = this.map.intActive() ? 1 : 0;
    if (w !== this.intEdge.target) this.intEdge.go(this.t, w);
  }
  level(c: Ctx, k: number, was: boolean) {
    const vdd = Math.max(this.b.vddV(c), 0.5), v = this.b.v(c, this.ins[k]);
    return was ? v >= 0.3 * vdd : v > 0.7 * vdd;
  }
  i2cAddr() { return (this.addr + (this.lv[2] ? 1 : 0)) & 0x7f; }
  /** the output drive (g, w) at t: MISO push-pull while selected, SDA and INT open drain */
  gw(t: number): [number, number] {
    const e = this.edge.value(t);
    return this.spi ? [this.driving ? 1 / 50 : 0, e] : [e / 50, 0];
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    this.b.stampLin(c);
    const [g, w] = this.gw(c.t);
    if (g > 0) this.drv.stampA(c, g, w);
    const ie = this.intEdge.value(c.t);
    if (ie > 0) this.intDrv.stampA(c, ie / 50, 0);
  }
  stampNL(c: Ctx) { if (this.ok) this.b.stampNL(c, this.idd); }
  limitLoad(c: Ctx, _pred: boolean) { return this.ok ? this.b.limit(c) : false; }
  converged(c: Ctx) { return !this.ok || this.b.converged(c); }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    for (let k = 0; k < 3; k++) if (this.level(c, k, this.lv[k]) !== this.lv[k]) return true;
    return false;
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    this.t = t;
    const nw = [0, 1, 2].map(k => this.level(c, k, this.lv[k]));
    if (c.dc) {
      this.lv = nw;
      if (!this.spi) { this.i2c.scl = nw[0]; this.i2c.sda = nw[1]; this.i2c.addr = this.i2cAddr(); }
      else {
        // selected at the operating point: drive the command-phase byte (0x00)
        this.spit.step(nw[0], nw[1], nw[2], []);
        this.driving = !nw[0];
      }
      this.pins(c);
      return;
    }
    const before = [this.edge.target, this.driving].join();
    this.lv = nw;
    let w: number;
    if (!this.spi) {
      this.i2c.addr = this.i2cAddr();
      const ev: I2cEv[] = [];
      this.i2c.step(nw[0], nw[1], this.b.vddV(c) >= 1, ev);
      for (const e of ev) {
        if (e.k === 'wrote') { if (e.first) this.ptr = e.b % this.map.size(); else { this.map.set(this.ptr, e.b); this.ptr = this.map.next(this.ptr); } }
        else if (e.k === 'read') { const v = this.map.get(this.ptr); this.ptr = this.map.next(this.ptr); this.i2c.load(v); }
      }
      w = this.i2c.low ? 1 : 0;
    } else {
      const ev: SpiEv[] = [];
      this.spit.step(nw[0], nw[1], nw[2], ev);
      for (const e of ev) {
        if (e.k === 'select') { this.first = true; this.driving = true; this.spit.start(0); }
        else if (e.k === 'deselect') this.driving = false;
        else {
          if (this.first) { this.first = false; this.rd = (e.b & 0x80) !== 0; this.ptr = (e.b & 0x7f) % this.map.size(); }
          else if (!this.rd) { this.map.set(this.ptr, e.b); this.ptr = this.map.next(this.ptr); }
          if (this.rd) { const v = this.map.get(this.ptr); this.ptr = this.map.next(this.ptr); this.spit.load(v); } else this.spit.load(0);
        }
      }
      w = this.spit.out ? 1 : 0;
    }
    if (w !== this.edge.target) this.edge.go(t, w);
    if (before !== [this.edge.target, this.driving].join()) this.changed = true;
    this.pins(c);
  }
  nextBreakpoint(t: number) { return this.ok ? Math.min(this.edge.nextBreakpoint(t), this.intEdge.nextBreakpoint(t)) : Infinity; }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), b = this.b;
    b.pinCurrents(c, this.idd, out);
    const put = (d: Drv, pin: number, g: number, w: number) => {
      if (g <= 0) return;
      const [i, ih, il] = d.currents(c, g, w);
      out[pin] += i;
      if (b.vdd !== null) out[b.vdd] += ih;
      if (b.gnd !== null) out[b.gnd] += il;
    };
    const [g, w] = this.gw(this.t);
    put(this.drv, this.out, g, w);
    put(this.intDrv, this.intPin, this.intEdge.value(this.t) / 50, 0);
    this.pinI = out;
    const ex: Record<string, number> = { idd: b.isup(c, this.idd), vdd: b.vddV(c), ptr: this.ptr };
    for (const [k, name] of this.map.shown) ex[name] = this.map.get(k);
    this.ex = ex;
  }
  ex: Record<string, number> | null = null;
  extra() { return this.ok ? this.ex : null; }
  /** the discrete state for the DC rounds' cycle check (RegChip has no state over an edit: restore keeps nothing) */
  save(): any { return this.ok ? [this.lv, this.edge.target, this.driving, this.ptr, this.intEdge.target] : null; }
  restore(_s: any) {}
}

/** the chip variants ported here, for the chip constructor of j4/chip.ts (ic.rs Chip::build sends them to their files) */
export const CHIP_J6: Record<string, DevCtor> = { usb_uart: UsbUart, i2c_dev: RegChip, spi_dev: RegChip };
/** a chip constructor that builds these variants here and every other one with `base` (J4's Chip) */
export function routeChip(base: DevCtor): DevCtor {
  return function (part: BscPart, n: number[]) { const C = part.variant !== undefined ? CHIP_J6[part.variant] : undefined; return C ? new C(part, n) : new base(part, n); } as unknown as DevCtor;
}

export const DEVICES: Record<string, DevCtor> = {};
export const DISCRETE: string[] = [];
export function dcGroups(_part: BscPart): number[][] | null { return null; }
