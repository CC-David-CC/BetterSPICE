// mcu running a program in the MCU language, ported from crates/bs-engine/src/devices/ext/mcu_run.rs (McuRun) with
// models_b.rs Base (supply current i tanh(v / 0.3), ESD clamps, 1 GOhm leaks, pulls), common.rs Drive / Led, and the
// display oled_i2c of models_b_display.rs (SSD1306 I2C target) that the examples drive. Pins are electrical: push-pull
// outputs are Norton drives (rout, edge tr) from the VDD and GND pins, open-drain lines only pull low, inputs read the pin
// against 0.3 / 0.7 VDD with hysteresis (a pin between them reads a random bit and warns after 1 ms), the ADC quantizes
// against the actual VDD, the DAC drives code / 2^bits of VDD behind rdac, PWM edges sit on breakpoints (a new duty at
// the next period). UART, I2C, SPI and CAN move their lines bit by bit; each thread (main, every, when) keeps its own
// program counter and parks on wait and bus transfers; the chip is in reset during the DC point and below vbor.
// The program debugger (mcu_debug.rs) and the mcu without a program in the MCU language (the GPIO block, a Rhai pinmap)
// are not in this engine: such a part is left open (E_MODEL).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import { pnjlimL } from '../solver';
import { detectLang, mcuSpecs, boardAlias } from '../../../editor/symbols/mcu-code';
import { EXT_PINS } from '../../../editor/symbols/ext-pins';
import { compile, formatErr, fontBytes, utf8, LangErr, didYouMean, type Program, type Expr, type Item, type PinKind, type BusKind } from './mcu-lang';
import { reached } from './fsm';
import { stDrive, driveCurrents } from './ws2812';
import type { DevCtor } from './index';

const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;
const VIL = 0.3, VIH = 0.7, STEP_BUDGET = 200000, SPIN = 10000;
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** f64::round: half away from zero */
const rround = (v: number) => (v < 0 ? -Math.round(-v) : Math.round(v));
/** v.round() as i64 (saturating, NaN 0) */
function toI64(v: number): bigint {
  if (isNaN(v)) return 0n;
  const r = rround(v);
  if (r >= 9223372036854775807) return 9223372036854775807n;
  if (r <= -9223372036854775808) return -9223372036854775808n;
  return BigInt(r);
}
/** diag.rs eng */
export function eng(v: number, unit: string): string {
  if (!isFinite(v)) return `${isNaN(v) ? 'NaN' : v > 0 ? 'inf' : '-inf'} ${unit}`;
  const a = Math.abs(v);
  if (a === 0) return `0 ${unit}`;
  const ex = (d: number) => v.toExponential(d).replace('e+', 'e');
  if (a < 1e-15) return `${ex(2)} ${unit}`;
  if (a >= 1e15) return `${ex(3)} ${unit}`;
  for (const [m, p] of [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']] as [number, string][]) {
    if (a >= m * 0.9995) return `${(v / m).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} ${p}${unit}`;
  }
  return `${v} ${unit}`;
}
/** mcu_run.rs fmt_num: whole numbers as integers, else 4 significant digits (or a 4-decimal text when shorter), else e */
export function fmtNum(v: number): string {
  if (isFinite(v) && v === rround(v) && Math.abs(v) < 1e15) return String(Number(toI64(v)));
  if (isFinite(v)) {
    const a = Math.abs(v);
    if (a >= 1e-3 && a < 1e6) {
      const s = v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const digits = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4 + Math.floor(-Math.log10(a));
      let s2 = v.toFixed(Math.min(digits, 9));
      if (s2.includes('.')) s2 = s2.replace(/0+$/, '').replace(/\.$/, '');
      return s2.length <= s.length ? s2 : s;
    }
    return v.toExponential(3).replace('e+', 'e');
  }
  return isNaN(v) ? 'NaN' : v > 0 ? 'inf' : '-inf';
}

// ------------------------------------------------------------------ pin classes (models_b.rs)
function base(n: string) { const u = n.toUpperCase(), i = u.lastIndexOf('_'); return i >= 0 && /^[0-9]+$/.test(u.slice(i + 1)) ? u.slice(0, i) : u; }
const isMainSupply = (n: string) => ['VDD', 'VCC', 'DVDD', 'VDDIO', 'VCCIO', 'V3', '3V3', '5V', 'VIN', 'V+'].includes(base(n));
const isSupply = (n: string) => isMainSupply(n) || ['AVCC', 'AVDD', 'VDDA', 'VCCA', 'VBAT'].includes(base(n));
const isGround = (n: string) => { const u = base(n); return ['GND', 'VSS', 'AGND', 'DGND', 'VSSA', 'PGND', 'V-', 'EP', 'PAD'].includes(u) || u.startsWith('GND') || u.startsWith('VSS'); };

/** common.rs Led: a junction a -> k with IS and n (the ESD clamps, a backlight), pnjlim against its last load, its own
 *  convergence test */
class Clamp {
  vte: number; vcrit: number; vd = 0; id = 0; gd = 0;
  constructor(public a: number, public k: number, public is: number, n: number) { this.vte = n * VT; this.vcrit = this.vte * Math.log(this.vte / (Math.SQRT2 * is)); }
  iv(v: number): [number, number] {
    if (v < -5 * this.vte) return [-this.is + 1e-12 * v, 1e-12];
    const x = v / this.vte;
    // num.rs exp_lim: linear above 80
    const e = x > 80 ? Math.exp(80) * (1 + x - 80) : Math.exp(x), de = x > 80 ? Math.exp(80) : e;
    return [this.is * (e - 1) + 1e-12 * v, this.is * de / this.vte + 1e-12];
  }
  limit(c: Ctx): boolean { const [v, l] = pnjlimL(nv(c, this.a) - nv(c, this.k), this.vd, this.vte, this.vcrit); this.vd = v; return l; }
  stamp(c: Ctx) {
    const [i, g] = this.iv(this.vd);
    // cx.gmin (1e-12) across the junction, as LoadCtx gives it
    this.id = i + 1e-12 * this.vd; this.gd = g + 1e-12;
    stG(c, this.a, this.k, this.gd);
    stI(c, this.a, this.k, this.id - this.gd * this.vd);
  }
  converged(c: Ctx) {
    const vd = nv(c, this.a) - nv(c, this.k), ihat = this.id + this.gd * (vd - this.vd);
    return Math.abs(ihat - this.id) <= 1e-3 * Math.max(Math.abs(ihat), Math.abs(this.id)) + 1e-12;
  }
  current(c: Ctx) { return this.iv(nv(c, this.a) - nv(c, this.k))[0]; }
}

/** models_b.rs Base: supply pins draw shares of the supply current (main pins share 1, analog supplies 5 %, VBAT 1e-4),
 *  every other pin has clamps to VDD / GND and 1 GOhm to GND; pull resistors */
class Base {
  sup: [number, number, number][] = [];
  leak: number[] = [];
  pulls: [number, number, number][] = [];
  clamps: [Clamp, Clamp, number, number, number][] = [];
  gnd: number | null; vdd: number | null;
  constructor(public nets: number[], names: string[], noclamp: number[] = []) {
    const gnds = names.map((_, k) => k).filter(k => isGround(names[k]));
    const sups = names.map((_, k) => k).filter(k => isSupply(names[k]) && !gnds.includes(k));
    const mains = sups.filter(k => isMainSupply(names[k]));
    this.vdd = mains[0] ?? sups[0] ?? null;
    this.gnd = gnds[0] ?? null;
    if (this.gnd !== null) {
      const nm = Math.max(1, mains.length);
      for (const s of sups) this.sup.push([s, this.gnd, mains.includes(s) || !mains.length ? 1 / nm : base(names[s]) === 'VBAT' ? 1e-4 : 0.05]);
    }
    for (let k = 0; k < names.length; k++) {
      if (sups.includes(k) || gnds.includes(k)) continue;
      this.leak.push(k);
      if (noclamp.includes(k)) continue;
      if (this.vdd !== null && this.gnd !== null) this.clamps.push([new Clamp(nets[k], nets[this.vdd], 1e-14, 1), new Clamp(nets[this.gnd], nets[k], 1e-14, 1), k, this.vdd, this.gnd]);
    }
  }
  pull(a: number, b: number, r: number) { if (r > 0 && a !== b) this.pulls.push([a, b, r]); }
  gnet() { return this.gnd === null ? 0 : this.nets[this.gnd]; }
  /** the linear part: leaks and pulls */
  stampLin(c: Ctx) {
    const g = this.gnet();
    for (const k of this.leak) stG(c, this.nets[k], g, 1e-9);
    for (const [a, b, r] of this.pulls) stG(c, this.nets[a], this.nets[b], 1 / r);
  }
  limit(c: Ctx): boolean { let l = false; for (const [u, d] of this.clamps) { if (u.limit(c)) l = true; if (d.limit(c)) l = true; } return l; }
  /** the nonlinear part at the iterate: the supply (exp-free tanh) and the clamps at their limited voltages */
  stampNL(c: Ctx, isup: number) {
    for (const [s, g, w] of this.sup) {
      const a = this.nets[s], b = this.nets[g], i0 = isup * w, v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), gg = i0 * (1 - th * th) / 0.3;
      stG(c, a, b, gg + 1e-12);
      stI(c, a, b, i0 * th - gg * v);
    }
    for (const [u, d] of this.clamps) { u.stamp(c); d.stamp(c); }
  }
  converged(c: Ctx) { for (const [u, d] of this.clamps) if (!u.converged(c) || !d.converged(c)) return false; return true; }
  supI(c: Ctx, s: number, g: number, i0: number) { const v = nv(c, this.nets[s]) - nv(c, this.nets[g]); return i0 * Math.tanh(v / 0.3) + 1e-12 * v; }
  /** adds this block's pin currents to out */
  pinCurrents(c: Ctx, isup: number, out: number[]) {
    for (const [s, g, w] of this.sup) { const i = this.supI(c, s, g, isup * w); out[s] += i; out[g] -= i; }
    for (const k of this.leak) { const i = (nv(c, this.nets[k]) - nv(c, this.gnet())) * 1e-9; out[k] += i; if (this.gnd !== null) out[this.gnd] -= i; }
    for (const [a, b, r] of this.pulls) { const i = (nv(c, this.nets[a]) - nv(c, this.nets[b])) / r; out[a] += i; out[b] -= i; }
    for (const [u, d, k, s, g] of this.clamps) { const iu = u.current(c), id = d.current(c); out[k] += iu - id; out[s] -= iu; out[g] += id; }
  }
  isup(c: Ctx, isup: number) { let s = 0; for (const [a, g, w] of this.sup) s += this.supI(c, a, g, isup * w); return s; }
  vddV(c: Ctx) { return this.vdd !== null && this.gnd !== null ? nv(c, this.nets[this.vdd]) - nv(c, this.nets[this.gnd]) : 0; }
  v(c: Ctx, k: number) { return nv(c, this.nets[k]) - (this.gnd === null ? 0 : nv(c, this.nets[this.gnd])); }
}

/** models_b.rs names_of for an mcu: a program in the MCU language declares VDD, GND and its pins; else the pinout, the
 *  6-pin default or numbers */
function mcuNames(p: BscPart): string[] {
  const sp = p.p ?? {}, n = p.pins.length;
  if (p.variant && p.variant !== 'generic') {
    // a preset chip: its pin table (tables.rs, the same order as the symbol of ext-pins.ts), numbers past its end
    const def = EXT_PINS.mcu as unknown as { spec?: (v?: string, q?: Record<string, any>) => { pins: { name: string }[] } };
    const t = def.spec ? def.spec(p.variant, sp).pins.map(q => q.name) : [];
    return Array.from({ length: n }, (_, k) => t[k] ?? String(k + 1));
  }
  const code = typeof sp.code === 'string' ? sp.code : '';
  if (code.trim() && detectLang(code, sp.lang) === 'mcu') {
    const v = ['VDD', 'GND', ...mcuSpecs(code).map(s => s.name)];
    if (v.length === n) return v;
  }
  if (typeof sp.pinout === 'string') { const v = sp.pinout.split(/\s+/).filter(Boolean).map((t: string) => { const i = t.lastIndexOf(':'); return i >= 0 ? t.slice(0, i) : t; }); if (v.length === n) return v; }
  if (n === 6) return ['VDD', 'GND', 'PA0', 'PA1', 'PB0', 'PB1'];
  return Array.from({ length: n }, (_, k) => String(k + 1));
}

// ------------------------------------------------------------------ runtime state
type Drv = 'none' | 'push' | 'od' | 'dac';
interface Pwm { freq: number; duty: number; pend: number | null; start: number; dead: number }
function pwmLevels(pw: Pwm, t: number): [boolean, boolean] {
  if (pw.duty <= 0) return [false, true];
  if (pw.duty >= 1) return [true, false];
  const per = 1 / pw.freq, off = pw.start + pw.duty * per;
  const main = reached(t, pw.start + pw.dead) && !reached(t, off) && pw.dead < pw.duty * per;
  const comp = reached(t, off + pw.dead) && off + pw.dead < pw.start + per;
  return [main, comp];
}
interface Pin { k: number; name: string; kind: PinKind; drv: Drv; edge: Edge; init: number; lv: boolean; val: number; pwm: Pwm | null; track: boolean; floatChk: boolean; midSince: number; ocSince: number; warned: boolean; dutyKey: string }
type St = { k: 'idle' } | { k: 'ready' } | { k: 'sleep'; u: number } | { k: 'bus' } | { k: 'rx'; b: number; v: number } | { k: 'dead' };
interface Th { pc: number; st: St; slots: number[]; tb: number; passT: number; spin: number; next: number }
type Act = { k: 'set'; line: number; v: boolean } | { k: 'sample'; line: number } | { k: 'ack' } | { k: 'high'; line: number } | { k: 'done' };
type XKind = 'plain' | 'i2cw' | 'i2cr' | 'spi' | 'can';
interface Xfer { th: number; t0: number; acts: [number, Act][]; k: number; samples: boolean[]; ok: boolean; kind: XKind; into: number | null; line: number }
interface Frame { id: number; data: number[] }
type Rx = { k: 'idle' } | { k: 'uart'; t0: number; n: number; sr: number }
  | { k: 'can'; t0: number; n: number; bits: boolean[]; run: number; last: boolean; need: number; tail: number; skip: boolean; ok: boolean } | { k: 'cool'; u: number };
interface BusRt { name: string; kind: BusKind; rate: number; pins: number[]; xf: Xfer | null; queue: Xfer[]; byte: number[]; id: number; ack: number; rxq: Frame[]; rx: Rx; ackDrive: [number, number] | null; idleSince: number; warned: string[] }

const bitsOf = (bytes: number[]) => bytes.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => ((b >> i) & 1) === 1));
function bytesOf(bits: boolean[]): number[] { const out: number[] = []; for (let k = 0; k < bits.length; k += 8) { let a = 0; for (const b of bits.slice(k, k + 8)) a = ((a << 1) | (b ? 1 : 0)) & 0xff; out.push(a); } return out; }
function combine(bytes: number[]): number { let a = 0; for (const b of bytes.slice(0, 6)) a = a * 256 + b; return a; }
export function crc15(bits: boolean[]): number {
  let crc = 0;
  for (const b of bits) { const nxt = b !== (((crc >> 14) & 1) === 1); crc = (crc << 1) & 0x7fff; if (nxt) crc ^= 0x4599; }
  return crc;
}
/** the bits on the wire of a standard data frame (stuffed) and the index of the ACK slot */
export function canBits(id: number, data: number[]): [boolean[], number] {
  const raw: boolean[] = [false];
  for (let i = 10; i >= 0; i--) raw.push(((id >> i) & 1) === 1);
  raw.push(false, false, false);
  for (let i = 3; i >= 0; i--) raw.push(((data.length >> i) & 1) === 1);
  raw.push(...bitsOf(data));
  const crc = crc15(raw);
  for (let i = 14; i >= 0; i--) raw.push(((crc >> i) & 1) === 1);
  const out: boolean[] = [];
  let last: boolean | null = null, run = 0;
  for (const b of raw) {
    out.push(b);
    if (b === last) run++; else { last = b; run = 1; }
    if (run === 5) { out.push(!b); last = !b; run = 1; }
  }
  out.push(true);
  const ack = out.length;
  out.push(true, true);
  for (let k = 0; k < 10; k++) out.push(true);
  return [out, ack];
}

type DiagOut = { code: string; message: string; fix: string; severity?: 'error' | 'warning'; time?: number };

class McuRun extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true; perStep = true;
  prog!: Program;
  b!: Base;
  pins: Pin[] = [];
  buses: BusRt[] = [];
  th: Th[] = [];
  vars: number[] = [];
  vddNom = 3.3; rout = 25; rdac = 100; imax = 25e-3; vbor = 1.8; idd = 10e-3; tick = 1e-3;
  run = false; dcChecked = false; t = 0;
  logs: { t: number; text: string }[] = []; logDrop = false; pend = ''; pendT = 0;
  diags: DiagOut[] = [];
  rng = 0n; failed = false;
  setup() {
    const p = this.part, sp = p.p ?? {};
    const code = typeof sp.code === 'string' ? sp.code : '';
    this.open = false;
    if (!code.trim() || detectLang(code, sp.lang) !== 'mcu') {
      // the GPIO block (no program) and a Rhai program on a pinmap run on models_b Gpio / the ctrl engine: not here
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine runs an mcu only with a program in the MCU language. ${this.id} ${code.trim() ? 'has a Rhai program' : 'has no program'}, so it is left open.`, fix: 'Use the WASM engine or Simulate for this part, or give it a program in the MCU language.', severity: 'warning' }];
      this.open = true;
      return;
    }
    let prog: Program;
    try { prog = compile(code); } catch (e) {
      if (e instanceof LangErr) { this.loadDiags = [{ code: 'E_SCRIPT', message: formatErr(this.id, e), fix: `Fix line ${e.line} of the program of ${this.id}.` }]; return; }
      throw e;
    }
    this.prog = prog;
    const names = mcuNames(p);
    const b = new Base(this.n, names);
    this.b = b;
    if (b.vdd === null || b.gnd === null) { this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (mcu) has no VDD / GND pin for its program.`, fix: `Give ${this.id} supply pins named VDD and GND.` }]; return; }
    const vdd = b.vdd, gnd = b.gnd;
    this.rout = Math.max(1e-3, pnum(sp, 'rout', 25));
    const tr = Math.max(1e-12, pnum(sp, 'tr', 10e-9)), rp = Math.max(1, pnum(sp, 'r_pull', 40e3));
    const variant = p.variant ?? '';
    this.pins = [];
    for (const d of prog.pins) {
      const byName = (n: string) => { let k = names.indexOf(n); if (k < 0) { const a = boardAlias(variant, n); if (a !== undefined) k = names.indexOf(a); } return k >= 0 ? k : null; };
      let found: number | null;
      if (d.phys !== null) { found = byName(d.phys); if (found === null && (variant === '' || variant === 'generic')) found = byName(d.name); }
      else found = byName(d.name);
      if (found === null) {
        const wanted = d.phys ?? d.name;
        this.loadDiags = [{ code: 'E_SCRIPT', message: `${this.id} line ${d.line} col 1: ${wanted} is not a pin of this chip (${names.filter(n => !isSupply(n) && !isGround(n)).slice(0, 6).join(', ')}).${didYouMean(wanted, names)}`, fix: `Use the generic MCU (its pins follow the program) or a pin name of ${this.id}.` }];
        return;
      }
      const k = found;
      if (k === vdd || k === gnd) { this.loadDiags = [{ code: 'E_SCRIPT', message: `${this.id} line ${d.line} col 1: ${d.name} is a supply pin.`, fix: `Declare I/O pins only in ${this.id}.` }]; return; }
      let drv: Drv, init: number, track: boolean, floatChk: boolean, pull: number;
      const kd = d.kind;
      if (kd.k === 'out') [drv, init, track, floatChk, pull] = [kd.od ? 'od' : 'push', kd.high ? 1 : 0, kd.od, false, 0];
      else if (kd.k === 'in') [drv, init, track, floatChk, pull] = ['none', 0, true, kd.pull === 0, kd.pull];
      else if (kd.k === 'analog') [drv, init, track, floatChk, pull] = ['none', 0, false, false, 2];
      else if (kd.k === 'dac') [drv, init, track, floatChk, pull] = ['dac', 0, false, false, 2];
      else if (kd.k === 'pwm' || kd.k === 'comp') [drv, init, track, floatChk, pull] = ['push', 0, false, false, 0];
      else {
        const bk = prog.buses[kd.bus].kind, line = kd.line;
        if ((bk === 'uart' || bk === 'can') && line === 0) [drv, init, track, floatChk, pull] = ['push', 1, false, false, 0];
        else if (bk === 'uart' || bk === 'can') [drv, init, track, floatChk, pull] = ['none', 0, true, true, 0];
        else if (bk === 'i2c') [drv, init, track, floatChk, pull] = ['od', 1, true, false, 0];
        else if (line === 2) [drv, init, track, floatChk, pull] = ['none', 0, false, false, 0];
        else if (line === 3) [drv, init, track, floatChk, pull] = ['push', 1, false, false, 0];
        else [drv, init, track, floatChk, pull] = ['push', 0, false, false, 0];
      }
      if (pull === 1) b.pull(k, vdd, rp); else if (pull === -1) b.pull(k, gnd, rp); else if (pull === 0) b.pull(k, vdd, 1e9);
      const dead = prog.pins.find(q => q.kind.k === 'comp' && prog.pins[q.kind.of].name === d.name);
      const pwm: Pwm | null = kd.k === 'pwm' ? { freq: kd.freq, duty: 0, pend: null, start: 0, dead: dead && dead.kind.k === 'comp' ? dead.kind.dead : 0 } : null;
      this.pins.push({ k, name: d.name, kind: kd, drv, edge: new Edge(init, tr), init, lv: init > 0.5, val: init, pwm, track, floatChk, midSince: NaN, ocSince: NaN, warned: false, dutyKey: pwm ? `${d.name}_duty` : '' });
    }
    this.buses = prog.buses.map(bd => ({ name: bd.name, kind: bd.kind, rate: bd.rate, pins: bd.pins.slice(), xf: null, queue: [], byte: [], id: 0, ack: 0, rxq: [], rx: { k: 'idle' }, ackDrive: null, idleSince: Infinity, warned: [] }));
    this.th = prog.threads.map(() => ({ pc: 0, st: { k: 'idle' }, slots: new Array(prog.nslots).fill(0), tb: 0, passT: 0, spin: 0, next: Infinity }));
    this.vars = new Array(prog.vars.length).fill(0);
    this.vddNom = Math.max(0.1, pnum(sp, 'vdd', 3.3));
    this.rdac = Math.max(1e-3, pnum(sp, 'rdac', 100));
    this.imax = Math.max(1e-6, pnum(sp, 'imax', 25e-3));
    this.vbor = pnum(sp, 'vbor', 1.8);
    this.idd = pnum(sp, 'idd', 10e-3);
    this.tick = Math.max(1e-7, pnum(sp, 'tick', 1e-3));
    // seed: fold of the id's bytes, a.rotate_left(5) ^ b, from 0x9E3779B97F4A7C15, then | 1
    let seed = 0x9E3779B97F4A7C15n;
    for (const by of utf8(this.id)) seed = (BigInt.asUintN(64, (seed << 5n) | (seed >> 59n))) ^ BigInt(by);
    this.rng = seed | 1n;
    this.run = false; this.dcChecked = false; this.t = 0; this.failed = false;
    this.logs = []; this.logDrop = false; this.pend = ''; this.diags = [];
  }
  ok() { return !this.open && !this.loadDiags.length; }
  randBit(): boolean {
    let r = this.rng;
    r ^= BigInt.asUintN(64, r << 13n); r ^= r >> 7n; r ^= BigInt.asUintN(64, r << 17n);
    this.rng = r;
    return (r & 1n) === 1n;
  }
  v(c: Ctx, i: number) { return this.b.v(c, this.pins[i].k); }
  warnOnce(code: string, msg: string, fix: string, t: number) {
    if (this.diags.some(d => d.message === msg)) return;
    this.diags.push({ code, message: msg, fix, severity: 'warning', time: t });
  }
  scriptErr(th: number, pc: number, msg: string, t: number) {
    const line = this.prog.threads[th].lines[pc] ?? 1;
    this.diags.push({ code: 'E_SCRIPT', message: `${this.id} line ${line} col 1: ${msg}`, fix: `Fix line ${line} of the program of ${this.id}.`, severity: 'error', time: t });
    this.failed = true;
  }
  // -------------------------------------------------------------- pins
  drive(i: number, level: number, t: number) { const e = this.pins[i].edge; if (e.target !== level) e.go(t, level); }
  setLine(bus: number, line: number, high: boolean, t: number) { this.drive(this.buses[bus].pins[line], high ? 1 : 0, t); }
  lineHigh(c: Ctx, bus: number, line: number) { return this.v(c, this.buses[bus].pins[line]) > VIH * this.b.vddV(c); }
  readDigital(c: Ctx, i: number) {
    const vdd = this.b.vddV(c), v = this.v(c, i);
    if (v >= VIH * vdd) return 1;
    if (v <= VIL * vdd) return 0;
    return this.randBit() ? 1 : 0;
  }
  adc(c: Ctx, i: number): [number, number] {
    const kd = this.pins[i].kind, bits = kd.k === 'analog' ? kd.bits : 12;
    const vref = Math.max(this.b.vddV(c), 1e-9), levels = Math.max(Math.pow(2, bits) - 1, 1);
    const code = rround(Math.min(Math.max(this.v(c, i), 0), vref) / vref * levels);
    return [code * vref / levels, code];
  }
  writePin(i: number, v0: number, t: number, th: number, pc: number) {
    const v = isFinite(v0) ? v0 : 0, p = this.pins[i], kd = p.kind;
    if (kd.k === 'out') { const hi = v !== 0; p.val = hi ? 1 : 0; this.drive(i, hi ? 1 : 0, t); }
    else if (kd.k === 'pwm') {
      const d = Math.min(Math.max(v, 0), 1);
      if (v > 1 + 1e-9 && v <= 100 && !p.warned) {
        p.warned = true;
        const n = p.name, line = this.prog.threads[th].lines[pc] ?? 1;
        this.warnOnce('E_SCRIPT', `${this.id} line ${line}: ${n} = ${fmtNum(v)} is above 1. A pwm duty goes from 0 to 1 (write ${n} = 0.5 or ${n} = 50%).`, `Scale the duty of ${n} to 0..1.`, t);
      }
      p.val = d;
      if (p.pwm) p.pwm.pend = d;
    } else if (kd.k === 'dac') {
      const levels = Math.max(Math.pow(2, kd.bits) - 1, 1);
      const code = rround(Math.min(Math.max(v / this.vddNom, 0), 1) * levels);
      p.val = code / levels * this.vddNom;
      this.drive(i, code / levels, t);
    }
  }
  pwmTick(t: number) {
    for (let i = 0; i < this.pins.length; i++) {
      const pw = this.pins[i].pwm;
      if (!pw) continue;
      const per = 1 / pw.freq;
      if (reached(t, pw.start + per)) {
        const n = Math.max(1, Math.floor((t - pw.start) / per + 1e-9));
        pw.start += n * per;
        if (pw.pend !== null) { pw.duty = pw.pend; pw.pend = null; }
      }
      this.drive(i, pwmLevels(pw, t)[0] ? 1 : 0, t);
    }
    for (let i = 0; i < this.pins.length; i++) {
      const kd = this.pins[i].kind;
      if (kd.k === 'comp') { const pw = this.pins[kd.of].pwm; if (pw) this.drive(i, pwmLevels(pw, t)[1] ? 1 : 0, t); }
    }
  }
  // -------------------------------------------------------------- start / reset
  start(t: number) {
    for (const p of this.pins) {
      p.edge = new Edge(p.init, p.edge.tr); p.val = p.init; p.midSince = NaN; p.ocSince = NaN;
      if (p.pwm) p.pwm = { freq: p.pwm.freq, duty: 0, pend: null, start: t, dead: p.pwm.dead };
    }
    for (const b of this.buses) { b.xf = null; b.queue = []; b.rxq = []; b.rx = { k: 'idle' }; b.ackDrive = null; }
    this.vars.fill(0);
    this.pend = '';
    this.th.forEach((th, k) => {
      th.pc = 0; th.spin = 0; th.tb = t; th.passT = t; th.slots.fill(0); th.st = { k: 'idle' }; th.next = Infinity;
      const tr = this.prog.threads[k].trig;
      if (tr.k === 'main') th.st = { k: 'ready' }; else if (tr.k === 'every') th.next = t + tr.per;
    });
  }
  // -------------------------------------------------------------- expressions
  eval(e: Expr, c: Ctx, t: number): number {
    switch (e.k) {
      case 'num': return e.v;
      case 'var': return this.vars[e.i];
      case 'time': return t;
      case 'pin': {
        const kd = this.pins[e.i].kind;
        if (kd.k === 'in' || (kd.k === 'out' && kd.od)) return this.readDigital(c, e.i);
        if (kd.k === 'analog') return this.adc(c, e.i)[0];
        return this.pins[e.i].val;
      }
      case 'field': {
        if (e.bus) {
          const k = e.arg ? Math.max(this.eval(e.arg, c, t), 0) : 0;
          // `as usize`: cut toward zero, NaN 0
          const kk = isNaN(k) ? 0 : Math.trunc(k);
          const b = this.buses[e.i];
          if (e.f === 'byte') return b.byte[kk] ?? 0;
          if (e.f === 'id') return b.id;
          if (e.f === 'len') return b.byte.length;
          if (e.f === 'ack') return b.ack;
          return 0;
        }
        return this.adc(c, e.i)[1];
      }
      case 'neg': return -this.eval(e.a, c, t);
      case 'not': return this.eval(e.a, c, t) === 0 ? 1 : 0;
      case 'bin': {
        const av = this.eval(e.a, c, t);
        if (e.op === 'and' && av === 0) return 0;
        if (e.op === 'or' && av !== 0) return 1;
        const bv = this.eval(e.b, c, t);
        switch (e.op) {
          case 'add': return av + bv;
          case 'sub': return av - bv;
          case 'mul': return av * bv;
          case 'div': return bv === 0 ? 0 : av / bv;
          case 'rem': return bv === 0 ? 0 : av % bv;
          case 'lt': return av < bv ? 1 : 0;
          case 'gt': return av > bv ? 1 : 0;
          case 'le': return av <= bv ? 1 : 0;
          case 'ge': return av >= bv ? 1 : 0;
          case 'eq': return Math.abs(av - bv) <= 1e-12 * Math.max(Math.abs(av), Math.abs(bv)) ? 1 : 0;
          case 'ne': return Math.abs(av - bv) > 1e-12 * Math.max(Math.abs(av), Math.abs(bv)) ? 1 : 0;
          case 'and': case 'or': return bv !== 0 ? 1 : 0;
          case 'band': return Number(BigInt.asIntN(64, toI64(av) & toI64(bv)));
          case 'bor': return Number(BigInt.asIntN(64, toI64(av) | toI64(bv)));
          case 'shl': { const s = toI64(bv), n = s < 0n ? 0n : s > 63n ? 63n : s; return Number(BigInt.asIntN(64, toI64(av) << n)); }
          case 'shr': { const s = toI64(bv), n = s < 0n ? 0n : s > 63n ? 63n : s; return Number(toI64(av) >> n); }
        }
        return 0;
      }
      case 'call': {
        const v = [0, 0, 0, 0, 0];
        e.args.slice(0, 5).forEach((a, k) => { v[k] = this.eval(a, c, t); });
        switch (e.f) {
          case 'min': return rmin(v[0], v[1]);
          case 'max': return rmax(v[0], v[1]);
          case 'abs': return Math.abs(v[0]);
          case 'clamp': return rmin(rmax(v[0], v[1]), v[2]);
          case 'round': return rround(v[0]);
          case 'floor': return Math.floor(v[0]);
          case 'map': return v[2] === v[1] ? v[3] : v[3] + (v[0] - v[1]) * (v[4] - v[3]) / (v[2] - v[1]);
        }
      }
    }
    return 0;
  }
  itemBytes(items: Item[], c: Ctx, t: number): number[] {
    const out: number[] = [];
    for (const it of items) {
      if (it.k === 'str') out.push(...utf8(it.s));
      else if (it.k === 'font') fontBytes(it.s, out);
      else { const v = this.eval(it.e, c, t); out.push(Number(BigInt.asUintN(8, toI64(isFinite(v) ? v : 0)))); }
    }
    return out;
  }
  // -------------------------------------------------------------- bus transfers
  queue(b: number, xf: Xfer, t: number) {
    const bus = this.buses[b];
    if (!bus.xf) { xf.t0 = t; bus.xf = xf; } else if (bus.queue.length < 64) bus.queue.push(xf);
  }
  i2cActs(b: number, addr: number, data: number[], nread: number): [number, Act][] {
    const SDA = 0, SCL = 1, q = 0.25 / this.buses[b].rate;
    const a: [number, Act][] = [[0, { k: 'high', line: SDA }], [0, { k: 'high', line: SCL }], [q, { k: 'set', line: SDA, v: false }], [3 * q, { k: 'set', line: SCL, v: false }]];
    let tc = 4 * q;
    const bit = (v: boolean, mid: Act | null) => {
      a.push([tc, { k: 'set', line: SDA, v }], [tc + q, { k: 'set', line: SCL, v: true }], [tc + 2 * q, { k: 'high', line: SCL }]);
      if (mid) a.push([tc + 2 * q, mid]);
      a.push([tc + 3 * q, { k: 'set', line: SCL, v: false }]);
      tc += 4 * q;
    };
    const first = ((addr << 1) | (nread > 0 ? 1 : 0)) & 0xff;
    for (const bb of bitsOf([first])) bit(bb, null);
    bit(true, { k: 'ack' });
    if (nread === 0) {
      const bits = bitsOf(data);
      for (let k = 0; k < bits.length; k += 8) { for (const v of bits.slice(k, k + 8)) bit(v, null); bit(true, { k: 'ack' }); }
    } else {
      for (let k = 0; k < nread; k++) { for (let j = 0; j < 8; j++) bit(true, { k: 'sample', line: SDA }); bit(k + 1 === nread, null); }
    }
    a.push(...McuRun.i2cStop(q, tc));
    return a;
  }
  static i2cStop(q: number, tc: number): [number, Act][] { return [[tc, { k: 'set', line: 0, v: false }], [tc + q, { k: 'set', line: 1, v: true }], [tc + 2 * q, { k: 'set', line: 0, v: true }], [tc + 3 * q, { k: 'done' }]]; }
  spiActs(b: number, data: number[]): [number, Act][] {
    const SCK = 0, MOSI = 1, MISO = 2, CS = 3, h = 0.5 / this.buses[b].rate;
    const a: [number, Act][] = [[0, { k: 'set', line: CS, v: false }]];
    let tc = h;
    for (const v of bitsOf(data)) {
      a.push([tc, { k: 'set', line: SCK, v: false }], [tc, { k: 'set', line: MOSI, v }], [tc + h, { k: 'set', line: SCK, v: true }], [tc + h, { k: 'sample', line: MISO }]);
      tc += 2 * h;
    }
    a.push([tc, { k: 'set', line: SCK, v: false }], [tc + h, { k: 'set', line: CS, v: true }], [tc + h, { k: 'set', line: MOSI, v: false }], [tc + 2 * h, { k: 'done' }]);
    return a;
  }
  uartActs(b: number, data: number[]): [number, Act][] {
    const tb = 1 / this.buses[b].rate, a: [number, Act][] = [];
    data.forEach((byte, n) => {
      const t0 = n * 10 * tb;
      a.push([t0, { k: 'set', line: 0, v: false }]);
      for (let i = 0; i < 8; i++) a.push([t0 + (1 + i) * tb, { k: 'set', line: 0, v: ((byte >> i) & 1) === 1 }]);
      a.push([t0 + 9 * tb, { k: 'set', line: 0, v: true }]);
    });
    a.push([data.length * 10 * tb, { k: 'done' }]);
    return a;
  }
  canActs(b: number, id: number, data: number[]): [number, Act][] {
    const tb = 1 / this.buses[b].rate, [bits, ack] = canBits(id, data), a: [number, Act][] = [];
    bits.forEach((v, k) => { a.push([k * tb, { k: 'set', line: 0, v }]); if (k === ack) a.push([(k + 0.5) * tb, { k: 'sample', line: 1 }]); });
    a.push([bits.length * tb, { k: 'done' }]);
    return a;
  }
  busStep(c: Ctx, t: number) {
    for (let b = 0; b < this.buses.length; b++) {
      for (;;) {
        const bus = this.buses[b];
        if (bus.kind === 'can' && bus.xf && bus.xf.k === 0) {
          const start = this.canStart(b);
          if (!reached(t, start) || bus.rx.k !== 'idle') break;
          bus.xf.t0 = t;
        }
        const xf = bus.xf;
        if (!xf) break;
        const step = xf.acts[xf.k];
        if (!step) { this.finish(b, t); continue; }
        const [at, act] = step;
        if (!reached(t, xf.t0 + at)) break;
        xf.k++;
        if (act.k === 'set') this.setLine(b, act.line, act.v, t);
        else if (act.k === 'sample') { const s = this.lineHigh(c, b, act.line); if (bus.xf) bus.xf.samples.push(s); }
        else if (act.k === 'high') { if (!this.lineHigh(c, b, act.line)) this.lineFail(c, b, act.line, t); }
        else if (act.k === 'ack') {
          if (this.lineHigh(c, b, 0)) {
            const q = 0.25 / bus.rate, x = bus.xf!, now = t - x.t0;
            x.acts.length = x.k;
            x.acts.push([now + q, { k: 'set', line: 1, v: false }], ...McuRun.i2cStop(q, now + 2 * q));
            x.ok = false;
          }
        } else this.finish(b, t);
      }
    }
  }
  lineFail(c: Ctx, b: number, line: number, t: number) {
    const bus = this.buses[b], pi = bus.pins[line], name = this.pins[pi].name, v = this.v(c, pi), vdd = this.b.vddV(c);
    let msg: string, fix: string;
    if (v > VIL * vdd) {
      msg = `${this.id} bus ${bus.name}: ${name} sits at ${eng(v, 'V')} when released (a high needs ${eng(VIH * vdd, 'V')}): the I2C line has no pull-up resistor, so the transfer fails.`;
      fix = `Add a pull-up resistor (2.2 kΩ to 10 kΩ) from ${name} to VDD. I2C lines are open-drain.`;
    } else {
      msg = `${this.id} bus ${bus.name}: ${name} stays low (${eng(v, 'V')}) when released: the line is held low (a target holding it, a short to ground, or a pull-up far too weak for the bus capacitance).`;
      fix = `Check what pulls ${name} low. Use a stronger pull-up (2.2 kΩ to 4.7 kΩ) for a fast bus.`;
    }
    if (!bus.warned.includes(name)) { bus.warned.push(name); this.diags.push({ code: 'W_MCU_BUS', message: msg, fix, severity: 'warning', time: t }); }
    const xf = bus.xf!, now = t - xf.t0;
    xf.acts.length = xf.k;
    xf.acts.push([now, { k: 'set', line: 0, v: true }], [now, { k: 'set', line: 1, v: true }], [now, { k: 'done' }]);
    xf.ok = false;
  }
  finish(b: number, t: number) {
    const bus = this.buses[b], xf = bus.xf;
    if (!xf) return;
    bus.xf = null;
    let result: number | null = null;
    if (xf.kind === 'i2cw') bus.ack = xf.ok ? 1 : 0;
    else if (xf.kind === 'i2cr') { bus.ack = xf.ok ? 1 : 0; bus.byte = xf.ok ? bytesOf(xf.samples) : []; result = xf.ok ? combine(bus.byte) : 0; }
    else if (xf.kind === 'spi') { bus.byte = bytesOf(xf.samples); result = combine(bus.byte); }
    else if (xf.kind === 'can') bus.ack = xf.samples.length && !xf.samples[0] ? 1 : 0;
    if (xf.kind === 'i2cw' && !xf.ok && !bus.warned.includes('nack') && !bus.warned.length) {
      bus.warned.push('nack');
      this.diags.push({ code: 'W_MCU_BUS', message: `${this.id} bus ${bus.name}: no target answered (NACK) on line ${xf.line}. ${bus.name}.ack = 0.`, fix: 'Check the target address (7-bit, e.g. 0x3C for an SSD1306), its supply and its wiring.', severity: 'warning', time: t });
    }
    if (xf.kind === 'can' && bus.ack === 0 && !bus.warned.includes('canack')) {
      bus.warned.push('canack');
      this.diags.push({ code: 'W_MCU_BUS', message: `${this.id} bus ${bus.name}: nobody acknowledged the CAN frame sent on line ${xf.line} (${bus.name}.ack = 0).`, fix: 'Connect a second node (with a when ... gets block) on the same bus, at the same bit rate, with 120 Ω terminations on CANH-CANL.', severity: 'warning', time: t });
    }
    if (xf.into !== null && result !== null) this.vars[xf.into] = result;
    if (xf.th >= 0) { const th = this.th[xf.th]; if (th && th.st.k === 'bus') { th.st = { k: 'ready' }; th.tb = t; th.spin = 0; } }
    const n = bus.queue.shift();
    if (n) { n.t0 = t; bus.xf = n; }
  }
  // -------------------------------------------------------------- receivers
  canStart(b: number) { const bus = this.buses[b]; return Math.max(bus.xf ? bus.xf.t0 : Infinity, bus.idleSince + 11 / bus.rate); }
  rxPin(b: number) { return this.buses[b].pins[1]; }
  rxEdge(b: number, t: number) {
    const bus = this.buses[b];
    if (bus.rx.k !== 'idle') return;
    if (bus.kind === 'uart') bus.rx = { k: 'uart', t0: t, n: 0, sr: 0 };
    else if (bus.kind === 'can' && (!bus.xf || bus.xf.k === 0) && t - bus.idleSince >= 10 / bus.rate) bus.rx = { k: 'can', t0: t, n: 0, bits: [], run: 0, last: true, need: Infinity, tail: 0, skip: false, ok: false };
  }
  rxNext(b: number) {
    const bus = this.buses[b], tb = 1 / bus.rate, r = bus.rx;
    if (r.k === 'uart') return r.t0 + (1.5 + r.n) * tb;
    if (r.k === 'can') return r.t0 + (r.n + 0.5) * tb;
    if (r.k === 'cool') return r.u;
    return Infinity;
  }
  rxStep(t: number) {
    for (let b = 0; b < this.buses.length; b++) {
      const bus = this.buses[b];
      if (bus.ackDrive) {
        const [a, e] = bus.ackDrive;
        if (reached(t, e)) { this.setLine(b, 0, true, t); bus.ackDrive = null; } else if (reached(t, a)) this.setLine(b, 0, false, t);
      }
      for (let rep = 0; rep < 4; rep++) {
        if (!reached(t, this.rxNext(b))) break;
        const lv = this.pins[this.rxPin(b)].lv, tb = 1 / bus.rate;
        let deliver: Frame | null = null, warn: [string, string] | null = null;
        const rx = bus.rx;
        bus.rx = { k: 'idle' };
        if (rx.k === 'uart') {
          if (rx.n < 8) bus.rx = { k: 'uart', t0: rx.t0, n: rx.n + 1, sr: rx.sr | ((lv ? 1 : 0) << rx.n) };
          else if (lv) deliver = { id: 0, data: [rx.sr] };
          else warn = [`${this.id} bus ${bus.name}: framing error (the stop bit is low): the sender's baud rate differs from ${fmtNum(bus.rate)} baud, or RX is not a UART signal.`, `Use the same baud rate on both sides of ${bus.name}. RX idles high.`];
        } else if (rx.k === 'can') {
          let next: Rx | null = null;
          const r = rx;
          if (r.bits.length < r.need) {
            if (r.run === 5) {
              if (lv === r.last) next = { k: 'cool', u: t + 11 * tb };
              else { r.last = lv; r.run = 1; }
            } else {
              if (lv === r.last) r.run++; else { r.last = lv; r.run = 1; }
              r.bits.push(lv);
              if (r.bits.length === 19) { let dlc = 0; for (const v of r.bits.slice(15, 19)) dlc = (dlc << 1) | (v ? 1 : 0); r.need = 19 + 8 * Math.min(dlc, 8) + 15; }
              if (r.bits.length === r.need) {
                let crc = 0; for (const v of r.bits.slice(r.need - 15)) crc = (crc << 1) | (v ? 1 : 0);
                r.ok = crc === crc15(r.bits.slice(0, r.need - 15));
                r.skip = r.run === 5;
              }
            }
          } else if (r.skip) r.skip = false;
          else {
            r.tail++;
            if (r.tail === 1) {
              if (r.ok) {
                let id = 0; for (const v of r.bits.slice(1, 12)) id = (id << 1) | (v ? 1 : 0);
                const dlc = (r.need - 34) / 8;
                deliver = { id, data: bytesOf(r.bits.slice(19, 19 + 8 * dlc)) };
                bus.ackDrive = [t + 0.5 * tb, t + 1.5 * tb];
              }
            } else next = { k: 'cool', u: t + 10 * tb };
          }
          bus.rx = next ?? { ...r, n: r.n + 1 };
        }
        if (deliver && bus.rxq.length < 256) bus.rxq.push(deliver);
        if (warn) this.warnOnce('W_MCU_BUS', warn[0], warn[1], t);
      }
    }
  }
  deliver(t: number) {
    for (let k = 0; k < this.th.length; k++) {
      const th = this.th[k], st = th.st, tr = this.prog.threads[k].trig;
      if (st.k === 'rx') {
        const f = this.buses[st.b].rxq.shift();
        if (f) { this.vars[st.v] = f.data[0] ?? 0; this.buses[st.b].byte = f.data; th.st = { k: 'ready' }; th.tb = t; }
      } else if (st.k === 'idle' && tr.k === 'gets') {
        const f = this.buses[tr.bus].rxq.shift();
        if (f) { this.buses[tr.bus].id = f.id; this.buses[tr.bus].byte = f.data; th.st = { k: 'ready' }; th.pc = 0; th.tb = t; }
      }
    }
  }
  // -------------------------------------------------------------- interpreter
  runThread(k: number, c: Ctx, t: number) {
    const prog = this.prog, code = prog.threads[k].code, th = this.th[k];
    let steps = 0;
    for (;;) {
      steps++;
      if (steps > STEP_BUDGET) { this.scriptErr(k, th.pc, 'the program ran 200 000 steps without letting time pass. Put a wait in the loop', t); th.st = { k: 'dead' }; return; }
      const pc = th.pc, ins = code[pc];
      if (!ins) { th.st = { k: 'idle' }; return; }
      th.pc = pc + 1;
      switch (ins.k) {
        case 'set': this.writePin(ins.pin, this.eval(ins.e, c, t), t, k, pc); break;
        case 'level': this.writePin(ins.pin, ins.op === 0 ? 0 : ins.op === 1 ? 1 : this.pins[ins.pin].val === 0 ? 1 : 0, t, k, pc); break;
        case 'var': this.vars[ins.v] = this.eval(ins.e, c, t); break;
        case 'wait': {
          const d = this.eval(ins.e, c, t);
          if (d > 0 && isFinite(d)) {
            const until = th.tb + d;
            if (until > t) { th.st = { k: 'sleep', u: until }; th.spin = 0; return; }
            th.tb = until;
          }
          break;
        }
        case 'jmp': th.pc = ins.to; break;
        case 'jz': if (this.eval(ins.e, c, t) === 0) th.pc = ins.to; break;
        case 'repInit': { const n = this.eval(ins.e, c, t); th.slots[ins.s] = isFinite(n) ? Math.max(rround(n), 0) : 0; break; }
        case 'repTest': if (th.slots[ins.s] <= 0) th.pc = ins.to; else th.slots[ins.s] -= 1; break;
        case 'back':
          th.pc = ins.to;
          th.spin++;
          if (th.spin > SPIN) { th.spin = 0; const until = th.tb + this.tick; th.st = { k: 'sleep', u: until > t ? until : t + this.tick }; return; }
          break;
        case 'loopBack':
          th.pc = ins.to;
          if (reached(th.passT, th.tb)) {
            let until = th.tb + this.tick;
            if (!(until > t)) until = t + this.tick;
            th.passT = until; th.st = { k: 'sleep', u: until }; th.spin = 0;
            return;
          }
          th.passT = th.tb;
          break;
        case 'print': {
          let s = '';
          for (const it of ins.items) {
            if (s) s += ' ';
            s += it.k === 'expr' ? fmtNum(this.eval(it.e, c, t)) : it.s;
          }
          if (this.pend && t > this.pendT + 1e-12) { const p = this.pend; this.pend = ''; if (this.logs.length < 2000) this.logs.push({ t: this.pendT, text: p }); }
          if (ins.nonl) { this.pend += s; this.pendT = t; break; }
          const line = this.pend ? this.pend + s : s;
          this.pend = '';
          if (this.logs.length < 2000) this.logs.push({ t, text: line });
          else if (!this.logDrop) { this.logDrop = true; this.logs.push({ t, text: 'printing faster than the Console shows. Some lines were dropped' }); }
          break;
        }
        case 'send': {
          const b = ins.bus, line = prog.threads[k].lines[pc], kind = this.buses[b].kind;
          let acts: [number, Act][], xk: XKind;
          if (kind === 'uart') { acts = this.uartActs(b, this.itemBytes(ins.items, c, t)); xk = 'plain'; }
          else if (kind === 'spi') { acts = this.spiActs(b, this.itemBytes(ins.items, c, t)); xk = 'spi'; }
          else if (kind === 'i2c') {
            const a0 = ins.items[0];
            const addr = Number(toI64(a0.k === 'expr' ? this.eval(a0.e, c, t) : 0));
            if (!(addr >= 0 && addr <= 127)) { this.scriptErr(k, pc, `I2C address ${addr} is not 7-bit (0 to 0x7F). Write the 7-bit address, e.g. 0x3C, not 0x78`, t); th.st = { k: 'dead' }; return; }
            acts = this.i2cActs(b, addr, this.itemBytes(ins.items.slice(1), c, t), 0); xk = 'i2cw';
          } else {
            const a0 = ins.items[0];
            const id = Number(toI64(a0.k === 'expr' ? this.eval(a0.e, c, t) : 0));
            const bytes = this.itemBytes(ins.items.slice(1), c, t);
            if (!(id >= 0 && id <= 0x7ff) || bytes.length > 8) { this.scriptErr(k, pc, bytes.length > 8 ? `a CAN frame carries at most 8 data bytes, this one has ${bytes.length}` : `CAN id ${id} is not an 11-bit id (0 to 0x7FF)`, t); th.st = { k: 'dead' }; return; }
            acts = this.canActs(b, id, bytes); xk = 'can';
          }
          this.queue(b, { th: k, t0: t, acts, k: 0, samples: [], ok: true, kind: xk, into: ins.into, line }, t);
          th.st = { k: 'bus' };
          this.busStep(c, t);
          if (th.st.k === 'bus') return;
          break;
        }
        case 'read': {
          const b = ins.bus, line = prog.threads[k].lines[pc], bus = this.buses[b];
          if (bus.kind === 'uart') {
            const f = bus.rxq.shift();
            if (f) { this.vars[ins.v] = f.data[0] ?? 0; bus.byte = f.data; }
            else { th.st = { k: 'rx', b, v: ins.v }; return; }
          } else {
            const cnt = rround(ins.n ? this.eval(ins.n, c, t) : 1);
            if (!(cnt >= 1 && cnt <= 32)) { this.scriptErr(k, pc, `read takes 1 to 32 bytes, not ${fmtNum(cnt)}`, t); th.st = { k: 'dead' }; return; }
            let acts: [number, Act][], xk: XKind;
            if (bus.kind === 'i2c') {
              const a = Number(toI64(ins.addr ? this.eval(ins.addr, c, t) : 0));
              if (!(a >= 0 && a <= 127)) { this.scriptErr(k, pc, `I2C address ${a} is not 7-bit (0 to 0x7F)`, t); th.st = { k: 'dead' }; return; }
              acts = this.i2cActs(b, a, [], cnt); xk = 'i2cr';
            } else { acts = this.spiActs(b, new Array(cnt).fill(0)); xk = 'spi'; }
            this.queue(b, { th: k, t0: t, acts, k: 0, samples: [], ok: true, kind: xk, into: ins.v, line }, t);
            th.st = { k: 'bus' };
            this.busStep(c, t);
            if (th.st.k === 'bus') return;
          }
          break;
        }
        case 'end': th.st = { k: 'idle' }; th.pc = 0; return;
      }
    }
  }
  runReady(c: Ctx, t: number) {
    const n = this.th.length;
    for (let round = 0; round < 64; round++) {
      let any = false;
      // every / when blocks first (like interrupts), then the main program
      for (let j = 0; j < n; j++) {
        const k = j + 1 < n ? j + 1 : 0;
        if (this.th[k].st.k === 'ready' && !this.failed) { any = true; this.runThread(k, c, t); }
      }
      this.busStep(c, t);
      this.deliver(t);
      if (!any) break;
    }
  }
  checks(c: Ctx, t: number) {
    const vdd = this.b.vddV(c);
    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i], v = this.v(c, i);
      if (p.floatChk && !p.warned) {
        const mid = v > VIL * vdd && v < VIH * vdd;
        if (!mid) p.midSince = NaN;
        else if (isNaN(p.midSince)) p.midSince = t;
        else if (t - p.midSince >= 1e-3) {
          p.warned = true;
          const n = p.name;
          const hint = p.kind.k === 'in' ? `write pin ${n} in pullup (or pulldown), or add a 10 kΩ resistor to VDD or GND` : `connect ${n} to the other side's TX (a UART line idles high)`;
          this.diags.push({ code: 'W_MCU_PIN', message: `${this.id} pin ${n} floats: it sits at ${eng(v, 'V')}, between the logic levels ${eng(VIL * vdd, 'V')} and ${eng(VIH * vdd, 'V')}, so it reads random values.`, fix: `Give ${n} a defined level: ${hint}.`, severity: 'warning', time: t });
        }
      }
      if (p.drv !== 'none' && !p.edge.moving(t) && !p.warned) {
        const [g, w] = this.driveGw(i, t);
        if (g > 0) {
          const iin = driveCurrents(c, this.n[p.k], this.n[this.b.vdd!], this.n[this.b.gnd!], g, w)[0];
          const over = Math.abs(iin) > this.imax;
          if (!over) p.ocSince = NaN; else if (isNaN(p.ocSince)) p.ocSince = t;
          if (over && t - p.ocSince >= 10e-6) {
            p.warned = true;
            const n = p.name, high = w > 0.5, short = (high && v < VIL * vdd) || (!high && v > VIH * vdd);
            const m = short
              ? `${this.id} pin ${n} drives ${high ? 'high' : 'low'} but sits at ${eng(v, 'V')} (${eng(Math.abs(iin), 'A')} through the pin): it is shorted to ${high ? 'ground' : 'a supply'} or fights another output.`
              : `${this.id} pin ${n} ${iin < 0 ? 'sources' : 'sinks'} ${eng(Math.abs(iin), 'A')} (an MCU pin is rated about ${eng(this.imax, 'A')}).`;
            this.diags.push({ code: 'W_MCU_PIN', message: m, fix: `Add a series resistor on ${n} (e.g. 330 Ω for an LED) or drive the load through a transistor. Never tie two outputs together.`, severity: 'warning', time: t });
          }
        }
      }
    }
  }
  driveGw(i: number, t: number): [number, number] {
    if (!this.run) return [0, 0];
    const p = this.pins[i], s = p.edge.value(t);
    if (p.drv === 'push') return [1 / this.rout, s];
    if (p.drv === 'od') return [Math.max((1 - s) / this.rout, 0), 0];
    if (p.drv === 'dac') return [1 / this.rdac, s];
    return [0, 0];
  }
  schmitt(c: Ctx, i: number) { const vdd = this.b.vddV(c), v = this.v(c, i); return this.pins[i].lv ? v >= VIL * vdd : v > VIH * vdd; }
  dcCheck(c: Ctx) {
    const vdd = this.b.vddV(c);
    for (const bus of this.buses) {
      if (bus.kind !== 'spi') continue;
      const i = bus.pins[3], v = this.v(c, i);
      if (v > VIL * vdd && v < VIH * vdd) {
        const n = this.pins[i].name;
        this.diags.push({ code: 'W_MCU_BUS', message: `${this.id} bus ${bus.name}: chip select ${n} floats (${eng(v, 'V')}) while the MCU is in reset: the SPI target may be selected at power-up.`, fix: `Add a 10 kΩ pull-up from ${n} to VDD so the target stays deselected until the program runs.`, severity: 'warning', time: 0 });
      }
    }
  }
  // -------------------------------------------------------------- the device
  stampA(c: Ctx) {
    if (!this.ok()) return;
    this.b.stampLin(c);
    if (!this.run) return;
    const vdd = this.n[this.b.vdd!], gnd = this.n[this.b.gnd!];
    for (let i = 0; i < this.pins.length; i++) { const [g, w] = this.driveGw(i, c.t); if (g > 0) stDrive(c, this.n[this.pins[i].k], vdd, gnd, g, w); }
  }
  limitLoad(c: Ctx, _pred: boolean) { return this.ok() ? this.b.limit(c) : false; }
  stampNL(c: Ctx) { if (this.ok()) this.b.stampNL(c, this.idd); }
  converged(c: Ctx) { return this.ok() ? this.b.converged(c) : true; }
  event(c: Ctx) {
    if (c.dc || !this.ok()) return false;
    const up = this.b.vddV(c) > this.vbor;
    if (up !== this.run) return true;
    return this.run && this.pins.some((p, i) => p.track && this.schmitt(c, i) !== p.lv);
  }
  accept(c: Ctx) {
    if (!this.ok()) return;
    this.acceptState(c);
    // mcu_run.rs pin_currents at the accepted point
    const out = this.pinI;
    out.fill(0);
    this.b.pinCurrents(c, this.idd, out);
    const s = this.b.vdd!, g = this.b.gnd!;
    for (let i = 0; i < this.pins.length; i++) {
      const [gg, w] = this.driveGw(i, this.t);
      if (gg > 0) { const [ii, ih, il] = driveCurrents(c, this.n[this.pins[i].k], this.n[s], this.n[g], gg, w); out[this.pins[i].k] += ii; out[s] += ih; out[g] += il; }
    }
    this.lastIdd = this.b.isup(c, this.idd); this.lastVdd = this.b.vddV(c);
  }
  acceptState(c: Ctx) {
    const t = c.t;
    this.t = t;
    if (c.dc) { if (!this.dcChecked) { this.dcChecked = true; this.dcCheck(c); } return; }
    const up = this.b.vddV(c) > this.vbor;
    if (!up) { const was = this.run; this.run = false; if (was) this.changed = true; return; }
    let changed = false;
    if (!this.run) {
      this.run = true;
      changed = true;
      this.start(Math.min(c.tp ?? t, t));
      for (let i = 0; i < this.pins.length; i++) this.pins[i].lv = this.schmitt(c, i);
      for (let b = 0; b < this.buses.length; b++) if (this.buses[b].kind === 'can') this.buses[b].idleSince = this.pins[this.rxPin(b)].lv ? t : Infinity;
    }
    if (this.failed) { if (changed) this.changed = true; return; }
    const prog = this.prog;
    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i];
      if (!p.track) continue;
      const lv = this.schmitt(c, i);
      if (lv === p.lv) continue;
      p.lv = lv;
      if (p.kind.k === 'bus' && p.kind.line === 1) {
        const bk = this.buses[p.kind.bus].kind;
        if (!lv && (bk === 'uart' || bk === 'can')) this.rxEdge(p.kind.bus, t);
        if (bk === 'can') this.buses[p.kind.bus].idleSince = lv ? t : Infinity;
      }
      prog.threads.forEach((td, k) => {
        const tr = td.trig;
        const hit = (tr.k === 'rise' && tr.pin === i && lv) || (tr.k === 'fall' && tr.pin === i && !lv) || (tr.k === 'change' && tr.pin === i);
        if (hit && this.th[k].st.k === 'idle') { this.th[k].st = { k: 'ready' }; this.th[k].pc = 0; this.th[k].tb = t; }
      });
    }
    // a line only a bus peripheral reads (SPI MISO) follows the pin on every accepted step
    for (let i = 0; i < this.pins.length; i++) { const p = this.pins[i]; if (!p.track && p.drv === 'none' && p.kind.k !== 'analog') p.lv = this.schmitt(c, i); }
    const before = this.pins.map(p => p.edge.target);
    this.rxStep(t);
    this.pwmTick(t);
    this.busStep(c, t);
    for (let k = 0; k < this.th.length; k++) {
      const th = this.th[k];
      if (th.st.k === 'sleep' && reached(t, th.st.u)) { th.tb = th.st.u; th.st = { k: 'ready' }; }
      const tr = prog.threads[k].trig;
      if (tr.k === 'every' && reached(t, th.next)) {
        const due = th.next, n = Math.max(Math.floor((t - due) / tr.per + 1e-9), 0) + 1;
        th.next = due + n * tr.per;
        if (th.st.k === 'idle') { th.st = { k: 'ready' }; th.pc = 0; th.tb = due; }
      }
    }
    this.deliver(t);
    this.runReady(c, t);
    this.pwmTick(t);
    this.checks(c, t);
    if (changed || this.pins.some((p, k) => p.edge.target !== before[k])) this.changed = true;
  }
  nextBreakpoint(t: number) {
    if (!this.ok() || !this.run) return Infinity;
    let b = Infinity;
    const take = (v: number) => { if (v > t && v < b && !reached(t, v)) b = v; };
    for (const th of this.th) { if (th.st.k === 'sleep') take(th.st.u); take(th.next); }
    for (const p of this.pins) {
      take(p.edge.nextBreakpoint(t));
      const pw = p.pwm;
      if (pw) {
        const per = 1 / pw.freq;
        if (pw.pend !== null || (pw.duty > 0 && pw.duty < 1)) {
          const k = Math.max(Math.floor((t - pw.start) / per + 1e-9), 0), s = pw.start + k * per;
          take(s + pw.duty * per); take(s + per); take(s + per + pw.duty * per);
          if (pw.dead > 0) { take(s + pw.dead); take(s + pw.duty * per + pw.dead); take(s + per + pw.dead); take(s + per + pw.duty * per + pw.dead); }
        }
      }
    }
    this.buses.forEach((bus, k) => {
      if (bus.xf) { if (bus.kind === 'can' && bus.xf.k === 0) take(this.canStart(k)); else { const a = bus.xf.acts[bus.xf.k]; if (a) take(bus.xf.t0 + a[0]); } }
      take(this.rxNext(k));
      if (bus.ackDrive) { take(bus.ackDrive[0]); take(bus.ackDrive[1]); }
    });
    return b;
  }
  extra() {
    if (!this.ok()) return null;
    const e: Record<string, number> = { idd: this.lastIdd, vdd: this.lastVdd, run: this.run ? 1 : 0 };
    for (const p of this.pins) if (p.pwm) e[p.dutyKey] = this.run ? p.pwm.duty : 0;
    return e;
  }
  /** the readouts idd and vdd at the last accepted point */
  lastIdd = 0; lastVdd = 0;
  dcAccept(c: Ctx) { this.accept(c); }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  takeLog() { const l = this.logs; this.logs = []; return l; }
}
/** f64::min / max: NaN is ignored */
const rmin = (a: number, b: number) => (isNaN(a) ? b : isNaN(b) ? a : Math.min(a, b));
const rmax = (a: number, b: number) => (isNaN(a) ? b : isNaN(b) ? a : Math.max(a, b));

// ------------------------------------------------------------------ display oled_i2c (models_b_display.rs)
class Oled {
  ram = new Uint8Array(1024); on = false; cp = false; contrast = 0x7f; allOn = false; invert = false; mode = 2;
  col = 0; page = 0; c0 = 0; c1 = 127; p0 = 0; p1 = 7; cmd = 0; need = 0; args = [0, 0, 0, 0, 0, 0]; got = 0; bytes = 0;
  reset() { const ram = this.ram; Object.assign(this, new Oled()); this.ram = ram; }
  static nargs(c: number) { return [0x81, 0x8d, 0x20, 0xa8, 0xd3, 0xda, 0xd5, 0xd9, 0xdb].includes(c) ? 1 : [0x21, 0x22, 0xa3].includes(c) ? 2 : c === 0x29 || c === 0x2a ? 5 : c === 0x26 || c === 0x27 ? 6 : 0; }
  command(b: number) {
    if (this.need > 0) {
      this.args[this.got++] = b;
      this.need--;
      if (this.need === 0) {
        const a = this.args;
        if (this.cmd === 0x81) this.contrast = a[0];
        else if (this.cmd === 0x8d) this.cp = (a[0] & 0x04) !== 0;
        else if (this.cmd === 0x20) this.mode = a[0] & 3;
        else if (this.cmd === 0x21) { this.c0 = a[0] & 0x7f; this.c1 = a[1] & 0x7f; this.col = this.c0; }
        else if (this.cmd === 0x22) { this.p0 = a[0] & 7; this.p1 = a[1] & 7; this.page = this.p0; }
      }
      return;
    }
    const n = Oled.nargs(b);
    if (n > 0) { this.cmd = b; this.need = n; this.got = 0; return; }
    if (b === 0xae) this.on = false;
    else if (b === 0xaf) this.on = true;
    else if (b === 0xa4) this.allOn = false;
    else if (b === 0xa5) this.allOn = true;
    else if (b === 0xa6) this.invert = false;
    else if (b === 0xa7) this.invert = true;
    else if (b <= 0x0f) this.col = (this.col & 0xf0) | b;
    else if (b >= 0x10 && b <= 0x1f) this.col = ((b & 0x07) << 4) | (this.col & 0x0f);
    else if (b >= 0xb0 && b <= 0xb7) this.page = b & 7;
  }
  data(b: number) {
    this.bytes++;
    this.ram[(this.page & 7) * 128 + (this.col & 127)] = b;
    if (this.mode === 0) { if (this.col >= this.c1) { this.col = this.c0; this.page = this.page >= this.p1 ? this.p0 : this.page + 1; } else this.col++; }
    else if (this.mode === 1) { if (this.page >= this.p1) { this.page = this.p0; this.col = this.col >= this.c1 ? this.c0 : this.col + 1; } else this.page++; }
    else this.col = this.col >= 127 ? 0 : this.col + 1;
  }
  lit() {
    if (!(this.on && this.cp)) return 0;
    if (this.allOn) return 1;
    let ones = 0;
    for (const b of this.ram) { let x = b; while (x) { ones += x & 1; x >>= 1; } }
    const f = ones / 8192;
    return this.invert ? 1 - f : f;
  }
  isup() { return this.on && this.cp ? 0.5e-3 + 22e-3 * this.lit() * this.contrast / 255 : 0; }
}
interface I2cT { started: boolean; nbits: number; sr: number; first: boolean; addressed: boolean; ackNext: boolean; inAck: boolean; expectCtrl: boolean; single: boolean; dc: boolean }
const i2cDefault = (): I2cT => ({ started: false, nbits: 0, sr: 0, first: false, addressed: false, ackNext: false, inAck: false, expectCtrl: false, single: false, dc: false });

/** display oled_i2c: SSD1306 I2C target at addr (0x3C), pins GND, VCC, SCL, SDA. The Base of the module (supply, clamps,
 *  leaks, the r_pull pull-ups on SCL and SDA), Schmitt inputs at 0.6 / 0.4 of min(VDD, 3.3 V), SDA pulled low by a 50 ohm
 *  open drain (an enable edge of 50 ns) for the ACK; supply idd (0.4 mA) + 0.5 mA + 22 mA x lit x contrast. */
class Display extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true; perStep = true;
  b!: Base;
  scl = 2; sda = 3;
  ins: { pin: number; lv: boolean }[] = [];
  out = { en: new Edge(0, 50e-9), val: false, rout: 50 };
  oled = new Oled();
  i2c = i2cDefault();
  idd = 0.4e-3; isupV = 0; run = true; addr = 0x3c; tAcc = 0;
  setup() {
    const v = this.part.variant ?? 'hd44780';
    if (v !== 'oled_i2c') {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for display variant "${v}" (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.open = true;
      return;
    }
    const names = ['GND', 'VCC', 'SCL', 'SDA'];
    if (this.n.length !== 4) { this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (display oled_i2c) has ${this.n.length} pins, it needs 4 (GND, VCC, SCL, SDA).`, fix: `Re-place ${this.id} from the library.` }]; return; }
    const sp = this.part.p ?? {};
    this.b = new Base(this.n, names);
    this.ins = [{ pin: this.scl, lv: true }, { pin: this.sda, lv: true }];
    const rp = pnum(sp, 'r_pull', 4.7e3);
    this.b.pull(this.scl, this.b.vdd!, rp);
    this.b.pull(this.sda, this.b.vdd!, rp);
    this.idd = pnum(sp, 'idd', 0.4e-3);
    this.addr = Math.trunc(pnum(sp, 'addr', 0x3c)) & 0xff;
    this.run = true;
    this.isupV = this.supply();
  }
  ok() { return !this.open && !this.loadDiags.length; }
  vl(c: Ctx) { return Math.min(this.b.vddV(c), 3.3); }
  runNow(c: Ctx) { return this.vl(c) > 2.0; }
  level(c: Ctx, i: { pin: number; lv: boolean }) { const vl = this.vl(c), v = this.b.v(c, i.pin); return i.lv ? v > 0.4 * vl : v > 0.6 * vl; }
  lv(pin: number) { return this.ins.find(i => i.pin === pin)?.lv ?? false; }
  supply() { return this.run ? this.idd + this.oled.isup() : 0; }
  gw(t: number): [number, number] { return [this.out.en.value(t) / this.out.rout, 0]; }
  outSet(t: number, dc: boolean, en: boolean, val: boolean): boolean {
    const e = en ? 1 : 0, o = this.out;
    if (!(e !== o.en.target || (en && val !== o.val))) return false;
    o.val = val;
    if (dc) o.en = new Edge(e, o.en.tr); else o.en.go(t, e);
    return true;
  }
  stampA(c: Ctx) {
    if (!this.ok()) return;
    this.b.stampLin(c);
    const [g, w] = this.gw(c.t);
    if (g > 0) stDrive(c, this.n[this.sda], this.n[this.b.vdd!], this.n[this.b.gnd!], g, w);
  }
  limitLoad(c: Ctx) { return this.ok() ? this.b.limit(c) : false; }
  stampNL(c: Ctx) { if (this.ok()) this.b.stampNL(c, this.isupV); }
  converged(c: Ctx) { return this.ok() ? this.b.converged(c) : true; }
  event(c: Ctx) { if (c.dc || !this.ok()) return false; return this.runNow(c) !== this.run || (this.run && this.ins.some(i => this.level(c, i) !== i.lv)); }
  i2cEdge(t: number, dc: boolean, sclCh: boolean, sdaCh: boolean): boolean {
    const scl = this.lv(this.scl), sda = this.lv(this.sda);
    let ch = false;
    if (!sclCh && sdaCh && scl) {
      if (!sda) this.i2c = { ...i2cDefault(), started: true, first: true };
      else {
        this.i2c = i2cDefault();
        ch = this.outSet(t, dc, false, false) || ch;
        const isup = this.supply();
        if (Math.abs(isup - this.isupV) > 1e-6) { this.isupV = isup; ch = true; }
      }
      return ch;
    }
    if (!sclCh || !this.i2c.started) return false;
    const s = this.i2c;
    if (scl) {
      if (s.inAck) return false;
      s.sr = ((s.sr << 1) | (sda ? 1 : 0)) & 0xff;
      s.nbits++;
      if (s.nbits === 8) {
        const b = s.sr;
        if (s.first) { s.first = false; s.addressed = b >> 1 === this.addr && (b & 1) === 0; s.expectCtrl = true; s.ackNext = s.addressed; }
        else if (s.addressed) {
          s.ackNext = true;
          if (s.expectCtrl) { s.single = (b & 0x80) !== 0; s.dc = (b & 0x40) !== 0; s.expectCtrl = false; }
          else { const d = s.dc; if (s.single) s.expectCtrl = true; if (d) this.oled.data(b); else this.oled.command(b); }
        }
      }
      return false;
    }
    if (s.inAck) { s.inAck = false; s.nbits = 0; s.sr = 0; return this.outSet(t, dc, false, false); }
    if (s.nbits === 8) { s.inAck = true; const ack = s.ackNext; s.ackNext = false; return this.outSet(t, dc, ack, false); }
    return false;
  }
  accept(c: Ctx) {
    if (!this.ok()) return;
    const t = c.t;
    this.tAcc = t;
    let ch = false;
    const run = this.runNow(c);
    if (run !== this.run) {
      this.run = run;
      if (run) { this.i2c = i2cDefault(); this.oled.reset(); }
      else this.outSet(t, !!c.dc, false, false);
      ch = true;
    }
    const changed = [false, false];
    this.ins.forEach((i, k) => { const l = this.level(c, i); if (l !== i.lv) { changed[k] = true; i.lv = l; } });
    if (this.run && !c.dc) ch = this.i2cEdge(t, false, changed[0], changed[1]) || ch;
    const isup = this.supply();
    if (c.dc) this.isupV = isup;
    if (ch && !c.dc) this.changed = true;
    const out = this.pinI;
    out.fill(0);
    this.b.pinCurrents(c, this.isupV, out);
    const [gg, w] = this.gw(this.tAcc);
    if (gg > 0) { const [i, ih, il] = driveCurrents(c, this.n[this.sda], this.n[this.b.vdd!], this.n[this.b.gnd!], gg, w); out[this.sda] += i; out[this.b.vdd!] += ih; out[this.b.gnd!] += il; }
    this.lastIdd = this.b.isup(c, this.isupV);
  }
  lastIdd = 0;
  nextBreakpoint(t: number) { return this.ok() ? this.out.en.nextBreakpoint(t) : Infinity; }
  extra() { if (!this.ok()) return null; const o = this.oled; return { on: this.run && o.on && o.cp ? 1 : 0, lit: o.lit(), contrast: o.contrast / 255, bytes: o.bytes, idd: this.lastIdd }; }
}

export const DEVICES: Record<string, DevCtor> = { mcu: McuRun, display: Display };
export const DISCRETE: string[] = ['mcu', 'display'];
/** models_b.rs dc_info (ic placeholder_dc): every pin has its 1 GOhm leak to ground */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'mcu' && part.type !== 'display') return null;
  return [[...part.pins.map((_, k) => k), -1]];
}
