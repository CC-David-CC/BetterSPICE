// The mcu without a program in the MCU language, ported from crates/bs-engine/src/devices/ext/models_b.rs (Gpio) and
// mcu.rs (Mcu): with no program, or a program and no pinmap, the part is the GPIO block, a powered chip whose pins follow
// `gpio` (inputs with Schmitt levels and pulls, push-pull and open-drain outputs, PWM), with brown-out at vbor and a reset
// pin (NRST / RESET, 40 k pull-up); a Rhai program on a `pinmap` ({"PA0": "ain0", "PB1": "out0"}) runs on the ctrl block
// (devices.ts Ctrl) with the mapped pins as its channels and the GPIO block on the rest, the supply, clamps and leaks on
// every pin. McuRun (mcu.ts) hands such a part to McuAlt.
import type { BscPart } from '../../types';
import { Edge, type Ctx } from '../devices';
import { CtrlRs } from './ctrl';
import { Base, isSupply, isGround, base as pinBase } from './mcu-pins';
import { stDrive, driveCurrents } from './ws2812';

type Diag = { code: string; message: string; fix: string; severity?: 'error' | 'warning' };
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** Part::has: the key is there, not null and not an empty text */
const has = (sp: Record<string, any>, k: string) => sp[k] !== undefined && sp[k] !== null && !(typeof sp[k] === 'string' && !sp[k].trim());
/** str::parse::<f64> (a decimal number, inf, infinity or NaN; no hex, no empty text) */
function parseF(s: string | undefined): number | null {
  if (s === undefined || !/^[+-]?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|inf|infinity|nan)$/i.test(s)) return null;
  const l = s.toLowerCase().replace(/^\+/, '');
  if (l === 'inf' || l === 'infinity') return Infinity;
  if (l === '-inf' || l === '-infinity') return -Infinity;
  if (l === 'nan' || l === '-nan') return NaN;
  return Number(s);
}
/** serde_json's map order (a BTreeMap without preserve_order): the keys sorted bytewise */
const sortedKeys = (o: Record<string, unknown>) => Object.keys(o).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
/** serde_json Value::to_string of a value that is not a string (the gpio object's numbers, true, null) */
const jsonText = (v: unknown) => (v === undefined ? 'null' : JSON.stringify(v));
const isReset = (n: string) => ['NRST', 'RESET', 'NRESET', 'RST', 'RST_N'].includes(pinBase(n));

export type Mode = { k: 'in'; pull: number } | { k: 'out'; v: boolean } | { k: 'od'; v: boolean } | { k: 'pwm'; f: number; d: number };
/** f64 in Display form (Rust's `{f}`): no exponent notation, inf / -inf / NaN as its words, -0 as "-0" */
function fdtxt(v: number): string {
  if (Number.isNaN(v)) return 'NaN';
  if (v === Infinity) return 'inf';
  if (v === -Infinity) return '-inf';
  if (Object.is(v, -0)) return '-0';
  const s = String(v), m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const sign = m[1], digits = m[2] + (m[3] ?? ''), at = m[2].length + Number(m[4]);
  if (at <= 0) return `${sign}0.${'0'.repeat(-at)}${digits}`;
  if (at >= digits.length) return sign + digits + '0'.repeat(at - digits.length);
  return `${sign}${digits.slice(0, at)}.${digits.slice(at)}`;
}
/** models_b.rs parse_mode: the mode, or the reason the value is not one (the caller puts it after
 *  `gpio mode "<value>" for <pin>: `, as the Rust parse_mode does) */
export function parseMode(s: string): Mode | string {
  const it = s.trim().toLowerCase().split(/[: ,/@]/).filter(t => t.length > 0);
  const head = it[0];
  if (head === undefined) return 'the mode is empty';
  switch (head) {
    case 'in': case 'input': case 'hiz': case 'analog': case 'ain': return { k: 'in', pull: 0 };
    case 'in_pu': case 'pu': case 'pullup': case 'input_pullup': return { k: 'in', pull: 1 };
    case 'in_pd': case 'pd': case 'pulldown': case 'input_pulldown': return { k: 'in', pull: -1 };
    case 'out0': case 'low': case '0': return { k: 'out', v: false };
    case 'out1': case 'high': case '1': return { k: 'out', v: true };
    case 'out': return { k: 'out', v: it[1] === '1' || it[1] === 'high' };
    case 'od': case 'od0': return { k: 'od', v: false };
    case 'od1': return { k: 'od', v: true };
    case 'pwm': {
      // absent keeps the inspector's defaults (1 kHz, duty 0.5); a token there but unreadable is refused, as Rust does
      let f = 1e3, d = 0.5;
      if (it.length > 1) { const x = parseF(it[1]); if (x === null) return `pwm frequency "${it[1]}" is not a number (Hz)`; f = x; }
      if (it.length > 2) { const x = parseF(it[2]); if (x === null) return `pwm duty "${it[2]}" is not a number (0 to 1)`; d = x; }
      if (!(Number.isFinite(f) && f > 0 && Number.isFinite(d))) return `pwm needs a frequency above 0 Hz and a finite duty (got ${fdtxt(f)} Hz, ${fdtxt(d)})`;
      return { k: 'pwm', f, d: Math.min(Math.max(d, 0), 1) };
    }
    default: return `mode "${s}" is not one of in, in_pu, in_pd, out0, out1, od0, od1, pwm:<Hz>:<duty>`;
  }
}
/** models_b.rs parse_gpio: (pin index, mode) from `gpio`, an object {"PB0": "out1", "PB1": "pwm 1000 0.25"} or a text
 *  "PB0=out1 PB1=pwm:1000:0.25 PA0:in_pu" */
export function parseGpio(p: BscPart, names: string[]): [number, Mode][] | Diag {
  const g = p.p?.gpio;
  const items: [string, string][] = [];
  if (g !== undefined && g !== null && typeof g === 'object' && !Array.isArray(g)) {
    for (const k of sortedKeys(g)) { const m = (g as Record<string, unknown>)[k]; items.push([k, typeof m === 'string' ? m : jsonText(m)]); }
  } else if (g !== undefined) {
    for (const tok of (typeof g === 'string' ? g : '').split(/\s+/).filter(Boolean)) {
      const i = tok.indexOf('='), j = tok.indexOf(':');
      items.push(i >= 0 ? [tok.slice(0, i), tok.slice(i + 1)] : j >= 0 ? [tok.slice(0, j), tok.slice(j + 1)] : [tok, '']);
    }
  }
  const out: [number, Mode][] = [];
  const err = (message: string, fix: string): Diag => ({ code: 'E_PARAM', message, fix });
  for (const [pin, m] of items) {
    const k = names.findIndex(n => n.toLowerCase() === pin.toLowerCase());
    if (k < 0) return err(`${p.id} (mcu) gpio names pin ${pin}, which the part does not have.`, `Use pin names of ${p.id} (e.g. ${names.slice(0, 4).join(', ')}).`);
    if (isSupply(names[k]) || isGround(names[k])) return err(`${p.id} (mcu) gpio sets a mode on the supply pin ${pin}.`, `Give modes to I/O pins of ${p.id} only.`);
    const md = parseMode(m);
    if (typeof md === 'string') return err(`${p.id} (mcu) gpio mode "${m}" for ${pin}: ${md}.`, `Set ${pin} of ${p.id} to a mode like "out1" or "pwm:1000:0.5".`);
    out.push([k, md]);
  }
  return out;
}

interface Io { pin: number; mode: Mode; edge: Edge; lv: boolean }

/** models_b.rs Gpio: the GPIO block of an mcu part; `skip` = the pins someone else drives (the ctrl program). Every pin
 *  but the supplies and grounds gets the Base clamps and leak; the outputs are released while the chip is unpowered
 *  (VDD at or below vbor) or held in reset (the reset pin at or below VDD / 2). */
export class Gpio {
  b: Base;
  io: Io[] = [];
  rst: number | null = null;
  idd: number; rout: number; vbor: number;
  run = true; tAcc = 0;
  pwmDuty: [string, number][] = [];
  constructor(p: BscPart, public nets: number[], public names: string[], modes: [number, Mode][], skip: number[]) {
    const sp = p.p ?? {};
    this.b = new Base(nets, names);
    this.rout = Math.max(pnum(sp, 'rout', 25), 1e-3);
    const tr = pnum(sp, 'tr', 10e-9), rp = pnum(sp, 'r_pull', 40e3);
    const vdd = this.b.vdd, gnd = this.b.gnd;
    for (let k = 0; k < names.length; k++) {
      if (isSupply(names[k]) || isGround(names[k]) || skip.includes(k)) continue;
      const mode = modes.find(m => m[0] === k)?.[1] ?? { k: 'in', pull: 0 };
      if (isReset(names[k])) { this.rst = this.io.length; if (vdd !== null) this.b.pull(k, vdd, rp); }
      if (mode.k === 'in' && mode.pull === 1 && vdd !== null) this.b.pull(k, vdd, rp);
      if (mode.k === 'in' && mode.pull === -1 && gnd !== null) this.b.pull(k, gnd, rp);
      if (mode.k === 'pwm') this.pwmDuty.push([`${names[k]}_duty`, mode.d]);
      const init = mode.k === 'out' || mode.k === 'od' ? (mode.v ? 1 : 0) : mode.k === 'pwm' ? (mode.d > 0 ? 1 : 0) : 0;
      this.io.push({ pin: k, mode, edge: new Edge(init, tr), lv: false });
    }
    this.idd = pnum(sp, 'idd', 10e-3);
    this.vbor = pnum(sp, 'vbor', 1.8);
  }
  runNow(c: Ctx) {
    const vdd = this.b.vddV(c);
    const rstOk = this.rst === null || this.b.v(c, this.io[this.rst].pin) > 0.5 * vdd;
    return vdd > this.vbor && rstOk;
  }
  /** the output level wanted at time t */
  static want(io: Io, t: number): number {
    const m = io.mode;
    if (m.k === 'out' || m.k === 'od') return m.v ? 1 : 0;
    if (m.k === 'pwm') { const k = Math.floor(t * m.f + 1e-9); return t * m.f - k < m.d - 1e-9 ? 1 : 0; }
    return 0;
  }
  /** (g, w) of an output's drive at time t */
  drive(io: Io, t: number): [number, number] {
    if (!this.run) return [0, 0];
    const s = io.edge.value(t), m = io.mode.k;
    if (m === 'out' || m === 'pwm') return [1 / this.rout, s];
    if (m === 'od') return [Math.max((1 - s) / this.rout, 0), 0];
    return [0, 0];
  }
  static isOut(io: Io) { return io.mode.k !== 'in'; }
  /** the linear stamps (leaks, pulls) and the output drives at c.t */
  stampA(c: Ctx) {
    this.b.stampLin(c);
    const s = this.b.vdd === null ? 0 : this.nets[this.b.vdd], g = this.b.gnd === null ? 0 : this.nets[this.b.gnd];
    for (const io of this.io) {
      if (!Gpio.isOut(io)) continue;
      const [gg, w] = this.drive(io, c.t);
      if (gg > 0) stDrive(c, this.nets[io.pin], s, g, gg, w);
    }
  }
  limit(c: Ctx) { return this.b.limit(c); }
  stampNL(c: Ctx) { this.b.stampNL(c, this.idd); }
  converged(c: Ctx) { return this.b.converged(c); }
  event(c: Ctx) { return !c.dc && this.runNow(c) !== this.run; }
  accept(c: Ctx): boolean {
    const t = c.t;
    this.tAcc = t;
    let ch = false;
    const run = this.runNow(c);
    if (run !== this.run) { this.run = run; ch = true; }
    const vdd = this.b.vddV(c);
    for (const io of this.io) {
      const v = this.b.v(c, io.pin);
      io.lv = io.lv ? v > 0.4 * vdd : v > 0.6 * vdd;
      if (io.mode.k === 'in') continue;
      const w = Gpio.want(io, t + 1e-12);
      if (w !== io.edge.target) {
        if (c.dc) { const e = new Edge(w, io.edge.tr); io.edge = e; } else io.edge.go(t, w);
        ch = true;
      }
    }
    return ch;
  }
  nextBreakpoint(t: number) {
    let b = Infinity;
    for (const io of this.io) {
      b = Math.min(b, io.edge.nextBreakpoint(t));
      const m = io.mode;
      if (m.k === 'pwm' && m.d > 0 && m.d < 1) {
        const k = Math.floor(t * m.f + 1e-9);
        for (const x of [(k + m.d) / m.f, (k + 1) / m.f, (k + 1 + m.d) / m.f]) if (x > t * (1 + 1e-12) + 1e-15) { b = Math.min(b, x); break; }
      }
    }
    return b;
  }
  maxStep() { let m = Infinity; for (const io of this.io) if (io.mode.k === 'pwm') m = Math.min(m, 0.25 / io.mode.f); return m; }
  /** Device::pin_currents (the caller cleared out) */
  pinCurrents(c: Ctx, out: number[]) {
    this.b.pinCurrents(c, this.idd, out);
    const s = this.b.vdd, g = this.b.gnd;
    for (const io of this.io) {
      if (!Gpio.isOut(io)) continue;
      const [gg, w] = this.drive(io, this.tAcc);
      if (gg > 0) {
        const [i, ih, il] = driveCurrents(c, this.nets[io.pin], s === null ? 0 : this.nets[s], g === null ? 0 : this.nets[g], gg, w);
        out[io.pin] += i;
        if (s !== null) out[s] += ih;
        if (g !== null) out[g] += il;
      }
    }
  }
  readouts(c: Ctx): Record<string, number> {
    const e: Record<string, number> = { idd: this.b.isup(c, this.idd), vdd: this.b.vddV(c), run: this.run ? 1 : 0 };
    for (const [k, d] of this.pwmDuty) e[k] = this.run ? d : 0;
    return e;
  }
  /** Device::digital: an output's driven level (an open drain released reads its pin), an input's Schmitt level */
  digital(out: [string, number, number][]) {
    for (const io of this.io) {
      const v = Gpio.isOut(io) && this.run ? (io.mode.k === 'od' && io.edge.target > 0.5 ? io.lv : io.edge.target > 0.5) : io.lv;
      out.push([this.names[io.pin], 1, v ? 1 : 0]);
    }
  }
  snap(): unknown { return { io: this.io.map(io => [io.edge.clone(), io.lv] as [Edge, boolean]), run: this.run, tAcc: this.tAcc }; }
  unsnap(s: any) { this.io.forEach((io, k) => { io.edge = s.io[k][0].clone(); io.lv = s.io[k][1]; }); this.run = s.run; this.tAcc = s.tAcc; }
}

const MAXCH = 160;
/** mcu.rs parse_pinmap: (pin name, channel kind 'a' / 'o', channel number) */
function parsePinmap(p: BscPart): [string, string, number][] | Diag {
  const m = p.p?.pinmap;
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return [];
  const v: [string, string, number][] = [];
  for (const pin of sortedKeys(m)) {
    const ch = (m as Record<string, unknown>)[pin], s = typeof ch === 'string' ? ch : '';
    const [kind, num] = s.startsWith('ain') ? ['a', s.slice(3)] : s.startsWith('out') ? ['o', s.slice(3)] : ['?', ''];
    // Rust formats the serde Value: a text in quotes
    const chText = jsonText(ch);
    if (!/^\+?[0-9]+$/.test(num)) return { code: 'E_PARAM', message: `${p.id} (mcu) pinmap entry ${pin} = ${chText} is not ainN or outN.`, fix: `Map ${pin} of ${p.id} to a channel like "ain0" or "out1".` };
    const k = Number(num.replace(/^\+/, ''));
    if (k >= MAXCH) return { code: 'E_PARAM', message: `${p.id} (mcu) pinmap entry ${pin} = ${chText}: the channel number must be below ${MAXCH - 1}.`, fix: `Use channel numbers from 0 to ${MAXCH - 2} for ${p.id}.` };
    v.push([pin, kind, k]);
  }
  return v;
}

/** mcu.rs Mcu (a Rhai program on a pinmap: the ctrl block on the mapped pins, the GPIO block on the rest) and the GPIO
 *  block alone (no program, or no pinmap). The pin currents, stamps and states of both, in the order of the Rust part. */
export class McuAlt {
  gpio!: Gpio;
  ctrl: CtrlRs | null = null;
  /** ctrl pin k -> MCU pin index */
  map: number[] = [];
  diags: Diag[] = [];
  constructor(public p: BscPart, public nets: number[], names: string[]) {
    const modes = parseGpio(p, names);
    if (!Array.isArray(modes)) { this.diags.push(modes); return; }
    const pm = parsePinmap(p);
    if (!Array.isArray(pm)) { this.diags.push(pm); return; }
    if (!pm.length || !has(p.p ?? {}, 'code')) { this.gpio = new Gpio(p, nets, names, modes, []); return; }
    const gnd = names.findIndex(n => { const u = n.toUpperCase(); return u.startsWith('GND') || u.startsWith('VSS'); });
    if (gnd < 0) { this.diags.push({ code: 'E_PARAM', message: `${p.id} (mcu) has no GND / VSS pin for its program.`, fix: `Give ${p.id} a pinout with a GND pin.` }); return; }
    const ains: [number, number][] = [], outs: [number, number][] = [];
    for (const [pin, kind, k] of pm) {
      const i = names.indexOf(pin);
      if (i < 0) { this.diags.push({ code: 'E_PARAM', message: `${p.id} (mcu) pinmap names pin ${pin}, which the part does not have.`, fix: `Use pin names of ${p.id} (e.g. ${names.slice(0, 4).join(', ')}).` }); return; }
      (kind === 'a' ? ains : outs).push([k, i]);
    }
    const cmp = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];
    ains.sort(cmp); outs.sort(cmp);
    const ni = ains.length ? ains[ains.length - 1][0] + 1 : 0, no = outs.length ? outs[outs.length - 1][0] + 1 : 0;
    // channels without a pin sit on the ground pin
    const map = new Array(ni + no + 1).fill(gnd);
    for (const [k, i] of ains) map[k] = i;
    for (const [k, i] of outs) map[ni + k] = i;
    const sp = p.p ?? {}, vdd = pnum(sp, 'vdd', 3.3);
    const q: BscPart = { ...p, type: 'ctrl', variant: undefined, pins: map.map(k => p.pins[k]), p: { ...sp, inputs: ni, outputs: no, ...(has(sp, 'vref') ? {} : { vref: vdd }), ...(has(sp, 'vhi') ? {} : { vhi: vdd }), ...(has(sp, 'rout') ? {} : { rout: 25 }) } };
    const ctrl = new CtrlRs(q, map.map(k => nets[k]));
    ctrl.init();
    if (ctrl.loadDiags.length) { this.diags.push(...ctrl.loadDiags); return; }
    // supply current, ESD clamps and leaks on every pin (mapped ones too, as on a real MCU); the unmapped pins follow
    // their gpio modes
    const mapped = [...ains, ...outs].map(x => x[1]);
    this.gpio = new Gpio(p, nets, names, modes, mapped);
    if (map.length > MAXCH) { this.diags.push({ code: 'E_PARAM', message: `${p.id} (mcu) maps more than ${MAXCH - 1} channels.`, fix: `Map fewer pins of ${p.id}.` }); return; }
    this.ctrl = ctrl; this.map = map;
  }
  stampA(c: Ctx) { this.ctrl?.stampA(c); this.gpio.stampA(c); }
  stampZ(c: Ctx) { this.ctrl?.stampZ(c); }
  limit(c: Ctx) { return this.gpio.limit(c); }
  stampNL(c: Ctx) { this.gpio.stampNL(c); }
  converged(c: Ctx) { return (this.ctrl ? this.ctrl.converged(c) : true) && this.gpio.converged(c); }
  event(c: Ctx) { return (this.ctrl ? this.ctrl.event(c) : false) || this.gpio.event(c); }
  /** accept: the ctrl block, then the GPIO block; true when a discrete state changed. The pin currents into out. */
  accept(c: Ctx, out: number[]): boolean {
    let ch = false;
    if (this.ctrl) {
      this.ctrl.changed = false;
      if (c.dc) this.ctrl.dcAccept(c); else this.ctrl.accept(c);
      ch = this.ctrl.changed; this.ctrl.changed = false;
      if (this.ctrl.matrixChanged) ch = true;
    }
    ch = this.gpio.accept(c) || ch;
    out.fill(0);
    this.gpio.pinCurrents(c, out);
    if (this.ctrl) this.map.forEach((pin, k) => { out[pin] += this.ctrl!.pinI[k]; });
    return ch;
  }
  nextBreakpoint(t: number) { return Math.min(this.ctrl ? this.ctrl.nextBreakpoint(t) : Infinity, this.gpio.nextBreakpoint(t)); }
  maxStep() { return Math.min(this.ctrl ? this.ctrl.maxStep() : Infinity, this.gpio.maxStep()); }
  /** mcu.rs readouts: the ctrl block's with a program, else the GPIO block's (idd, vdd, run, the pwm duties) */
  extra(c: Ctx | null): Record<string, number> | null { return this.ctrl ? this.ctrl.extra() : c ? this.gpio.readouts(c) : null; }
  fatal() { return this.ctrl?.fatal ?? null; }
  save() { return this.ctrl ? this.ctrl.save() : null; }
  restore(s: any) { if (this.ctrl) this.ctrl.restore(s); }
  snap() { return [this.ctrl ? this.ctrl.snap() : null, this.gpio.snap()]; }
  unsnap(s: any) { if (this.ctrl) this.ctrl.unsnap(s[0]); this.gpio.unsnap(s[1]); }
}
