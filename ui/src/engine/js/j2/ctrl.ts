// The ctrl block as crates/bs-engine/src/devices/ctrl.rs runs it, on the JS Rhai subset (rhai.ts): step(s, t, ain) every
// 1 / fs, init(s) before the first call, and the MCU-style peripherals of DEVICES.md "ctrl peripherals": pwm (edge aligned,
// a running channel takes new values at its next period), timer_pwm (complementary output with dead time, center aligned,
// phase), pwm_off (low until the next period), timer_every, adc_config (own rate or a PWM trigger, on_adc), comp_config
// (on_comp at the located crossing), on_edge (every input a digital input at vref / 2), dout, dac, log / print, the Q15
// helpers. Every PWM edge, timer, trigger and sample instant is a breakpoint; comparator and edge crossings are events.
// Pins: in0..in(N-1), out0..out(M-1), gnd. The mcu with a Rhai program on a pinmap (mcu-gpio.ts McuAlt) runs on it.
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import { Script, ScriptError } from '../rhai';
import { Thresh } from './dac';
import { reached, atInstant } from './fsm';
import { eng } from './mcu-pins';

const MAX_OPS = 100000;
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** ctrl.rs num_of: a number (a bool as 0 / 1), NaN for anything else */
const numOf = (d: unknown) => (typeof d === 'number' ? d : typeof d === 'boolean' ? (d ? 1 : 0) : NaN);
const boolOf = (d: unknown) => (typeof d === 'boolean' ? d : numOf(d) > 0.5);
const mapNum = (m: any, k: string) => { if (!m || typeof m !== 'object' || !(k in m)) return null; const x = numOf(m[k]); return Number.isFinite(x) ? x : null; };
/** a Rhai i64 argument: the rhai.ts number must be whole (Rhai finds no function for a float there) */
const int = (name: string, v: unknown) => { if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`function '${name}' not found for a ${typeof v === 'number' ? 'f64' : typeof v} channel`); return v; };
/** Rhai's to_string of a logged value (a whole number prints as an integer: rhai.ts has no separate float type) */
function rhaiStr(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return Number.isInteger(v) || !Number.isFinite(v) ? String(v) : String(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return `[${v.map(x => (typeof x === 'string' ? JSON.stringify(x) : rhaiStr(x))).join(', ')}]`;
  if (typeof v === 'object') return `#{${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${JSON.stringify(k)}: ${typeof x === 'string' ? JSON.stringify(x) : rhaiStr(x)}`).join(', ')}}`;
  return String(v);
}
const Q15_ONE = 32768;
const q15Sat = (x: number) => Math.min(Math.max(x, -32768), 32767);

interface PwmCfg { freq: number; duty: number; center: boolean; dt: number }
const sane = (c: PwmCfg): PwmCfg => ({
  freq: Number.isFinite(c.freq) && c.freq > 0 ? c.freq : 1,
  duty: Number.isFinite(c.duty) ? Math.min(Math.max(c.duty, 0), 1) : 0,
  center: c.center,
  dt: Number.isFinite(c.dt) ? Math.max(c.dt, 0) : 0,
});
/** (rise, fall) of the period starting at `start` (fall = Infinity for 100 %) */
function windowOf(c: PwmCfg, start: number): [number, number] {
  const per = 1 / c.freq;
  if (c.duty <= 0) return [Infinity, Infinity];
  if (c.duty >= 1) return [start, Infinity];
  if (c.center) return [start + 0.5 * (1 - c.duty) * per, start + 0.5 * (1 + c.duty) * per];
  return [start, start + c.duty * per];
}
type OutMode = { k: 'level' } | { k: 'pwm'; cfg: PwmCfg; start: number; high: boolean; killed: boolean; comp: number | null } | { k: 'comp'; master: number };
interface OutCh { edge: Edge; mode: OutMode; pending: PwmCfg | null }
type AdcMode = { k: 'sync' } | { k: 'rate'; fs: number; next: number } | { k: 'trigger'; ch: number; at: number; next: number; fired: number };
interface AdcCh { bits: number; mode: AdcMode }
interface Comp { ain: number; th: Thresh }
interface Timer { period: number; next: number; name: string }
type Cmd = { k: 'pwm'; ch: number; f: number; d: number } | { k: 'timerPwm'; ch: number; cfg: PwmCfg; comp: number | null; phase: number } | { k: 'pwmOff'; ch: number }
  | { k: 'dout'; ch: number; b: boolean } | { k: 'dac'; ch: number; v: number } | { k: 'every'; p: number; name: string }
  | { k: 'adc'; ch: number; bits: number | null; fs: number | null; trigger: string | null } | { k: 'comp'; ch: number; ain: number; th: number; hyst: number };
type DiagOut = { code: string; message: string; fix: string; severity?: 'error' | 'warning'; time?: number };

/** "pwm0_mid" -> [0, 1] */
function parseTrigger(s: string): [number, number] | null {
  if (!s.startsWith('pwm')) return null;
  const r = s.slice(3), i = r.indexOf('_');
  if (i < 0) return null;
  const n = r.slice(0, i), kind = r.slice(i + 1);
  const at = kind === 'start' || kind === 'rise' ? 0 : kind === 'mid' || kind === 'center' ? 1 : kind === 'end' || kind === 'fall' ? 2 : -1;
  if (at < 0 || !/^\+?[0-9]+$/.test(n)) return null;
  return [Number(n), at];
}

export class CtrlRs extends Dev {
  spec: ParamSpec = {};
  ni = 2; no = 2;
  fs = 1e5; bits = 12; vref = 3.3; vhi = 3.3; rout = 50;
  script: Script | null = null;
  state: Record<string, any> = {};
  cmds: Cmd[] = [];
  logs: { t: number; text: string }[] = [];
  queued = 0;
  inited = false; nextSample = 0; failed = false; t = 0;
  hasInit = false; hasOnAdc = false; hasOnComp = false;
  outs: OutCh[] = [];
  ainLast: number[] = [];
  adcs: AdcCh[] = [];
  comps: Comp[] = [];
  edges: Thresh[] = [];
  timers: Timer[] = [];
  diags: DiagOut[] = [];
  setup() {
    const sp = this.part.p ?? {};
    // a value or code edit rebuilds the Rust part with its state carried over (ctrl.rs take_state / give_state: the
    // script state survives, init does not run again)
    const prev = this.script && this.ok() ? this.save() : null;
    this.loadDiags = [];
    this.script = null;
    this.ni = Math.max(Math.trunc(pnum(sp, 'inputs', 2)), 0); this.no = Math.max(Math.trunc(pnum(sp, 'outputs', 2)), 0);
    if (this.n.length < this.ni + this.no + 1) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (ctrl) has ${this.n.length} pins. With ${this.ni} inputs and ${this.no} outputs it needs ${this.ni + this.no + 1}.`, fix: `Set inputs and outputs of ${this.id} to its pins or re-place it.` }];
      return;
    }
    const code = typeof sp.code === 'string' ? sp.code : 'fn step(s, t, ain) { }';
    try { this.script = new Script(code, { builtins: this.builtins(), budget: MAX_OPS }); } catch (e) {
      const se = e as ScriptError;
      this.loadDiags = [{ code: 'E_SCRIPT', message: `${this.id} line ${se.line} col ${se.col}: ${se.message}`, fix: `Fix the code of ${this.id} at that position.` }];
      return;
    }
    const has = (n: string, k: number) => this.script!.fns[n]?.params.length === k;
    if (!has('step', 3)) { this.loadDiags = [{ code: 'E_SCRIPT', message: `${this.id}: the code has no step(s, t, ain) function.`, fix: `Add fn step(s, t, ain) { ... } to ${this.id}.` }]; return; }
    this.hasInit = has('init', 1); this.hasOnAdc = has('on_adc', 3); this.hasOnComp = has('on_comp', 3);
    const tr = Math.max(pnum(sp, 'tr', 1e-8), 1e-12);
    this.outs = Array.from({ length: this.no }, () => ({ edge: new Edge(0, tr), mode: { k: 'level' }, pending: null }));
    this.bits = Math.trunc(Math.min(Math.max(pnum(sp, 'bits', 12), 1), 32));
    this.vref = Math.max(pnum(sp, 'vref', 3.3), 1e-9);
    this.fs = Math.max(pnum(sp, 'fs', 1e5), 1e-3);
    this.vhi = pnum(sp, 'vhi', 3.3);
    this.rout = Math.max(pnum(sp, 'rout', 50), 1e-6);
    this.state = {}; this.cmds = []; this.logs = []; this.inited = false; this.nextSample = 0; this.diags = []; this.failed = false; this.t = 0;
    this.ainLast = new Array(this.ni).fill(0);
    this.adcs = Array.from({ length: this.ni }, () => ({ bits: this.bits, mode: { k: 'sync' } }));
    this.comps = []; this.timers = [];
    this.edges = has('on_edge', 3) ? Array.from({ length: this.ni }, () => new Thresh(0.5 * this.vref, 0.02 * this.vref)) : [];
    if (prev) this.restore(prev);
  }
  ok() { return !this.loadDiags.length; }
  builtins(): Record<string, (...a: any[]) => any> {
    const q = (c: Cmd) => { this.cmds.push(c); };
    const log = (m: unknown) => { if (this.queued < 20) { this.queued++; this.logs.push({ t: this.t, text: rhaiStr(m) }); } };
    const f1 = (f: (x: number) => number) => (x: unknown) => { if (typeof x !== 'number') throw new Error('expected a number'); return f(x); };
    return {
      pwm: (ch, f, d) => q({ k: 'pwm', ch: int('pwm', ch), f: numOf(f), d: numOf(d) }),
      timer_pwm: (ch, f, d, o) => {
        const c = int('timer_pwm', ch);
        if (o === undefined) { q({ k: 'timerPwm', ch: c, cfg: { freq: numOf(f), duty: numOf(d), center: false, dt: 0 }, comp: null, phase: 0 }); return; }
        const cfg = { freq: numOf(f), duty: numOf(d), center: o && 'center_aligned' in o ? boolOf(o.center_aligned) : false, dt: Math.max(mapNum(o, 'deadtime') ?? 0, 0) };
        const comp = o && typeof o.complementary === 'number' && Number.isInteger(o.complementary) ? o.complementary : null;
        q({ k: 'timerPwm', ch: c, cfg, comp, phase: mapNum(o, 'phase') ?? 0 });
      },
      pwm_off: ch => q({ k: 'pwmOff', ch: int('pwm_off', ch) }),
      timer_every: (p, name) => q({ k: 'every', p: numOf(p), name: String(name) }),
      adc_config: (ch, o) => q({ k: 'adc', ch: int('adc_config', ch), bits: mapNum(o, 'bits'), fs: mapNum(o, 'fs'), trigger: o && typeof o.trigger === 'string' ? o.trigger : null }),
      comp_config: (ch, o) => q({ k: 'comp', ch: int('comp_config', ch), ain: o && typeof o.ain === 'number' && Number.isInteger(o.ain) ? o.ain : ch, th: mapNum(o, 'threshold') ?? 1, hyst: Math.max(mapNum(o, 'hyst') ?? 0, 0) }),
      dout: (ch, b) => q({ k: 'dout', ch: int('dout', ch), b: boolOf(b) }),
      dac: (ch, v) => q({ k: 'dac', ch: int('dac', ch), v: numOf(v) }),
      // log(x) of a float is Rhai's log10 (a registered f64 function before the Dynamic one), log(x, b) the log to base b
      log: (m, b) => { if (b !== undefined) return Math.log(numOf(m)) / Math.log(numOf(b)); if (typeof m === 'number' && !Number.isInteger(m)) return Math.log10(m); log(m); return undefined; },
      print: m => log(m),
      clamp: (x, lo, hi) => { const [a, l, h] = [numOf(x), numOf(lo), numOf(hi)]; return a < l ? l : a > h ? h : a; },
      sat: (x, lo, hi) => { const a = numOf(x), l = numOf(lo), h = numOf(hi); const m = isNaN(a) ? l : isNaN(l) ? a : Math.max(a, l); return isNaN(m) ? h : isNaN(h) ? m : Math.min(m, h); },
      q15: x => { const r = numOf(x) * Q15_ONE; return q15Sat(isNaN(r) ? 0 : r < 0 ? -Math.round(-r) : Math.round(r)); },
      q15_to_f: x => int('q15_to_f', x) / Q15_ONE,
      q15_mul: (a, b) => q15Sat(Math.floor(int('q15_mul', a) * int('q15_mul', b) / 32768)),
      q15_add: (a, b) => q15Sat(int('q15_add', a) + int('q15_add', b)),
      q15_sub: (a, b) => q15Sat(int('q15_sub', a) - int('q15_sub', b)),
      min: (a, b) => { const x = numOf(a), y = numOf(b); return isNaN(x) ? y : isNaN(y) ? x : Math.min(x, y); },
      max: (a, b) => { const x = numOf(a), y = numOf(b); return isNaN(x) ? y : isNaN(y) ? x : Math.max(x, y); },
      abs: f1(Math.abs), pi: () => Math.PI, sqrt: f1(Math.sqrt), exp: f1(Math.exp), ln: f1(Math.log),
      sin: f1(Math.sin), cos: f1(Math.cos), tan: f1(Math.tan), sinh: f1(Math.sinh), cosh: f1(Math.cosh), tanh: f1(Math.tanh),
      asin: f1(Math.asin), acos: f1(Math.acos), asinh: f1(Math.asinh), acosh: f1(Math.acosh), atanh: f1(Math.atanh),
      atan: (x, y) => (y === undefined ? Math.atan(numOf(x)) : Math.atan2(numOf(x), numOf(y))),
      hypot: (x, y) => Math.hypot(numOf(x), numOf(y)),
      floor: f1(Math.floor), ceil: f1(Math.ceil), round: f1(v => (v < 0 ? -Math.round(-v) : Math.round(v))),
      to_float: x => Number(x), to_int: x => Math.trunc(Number(x)), range: (a, b) => ({ __range: true, a, b }),
    };
  }
  quantize(v: number, bits: number) {
    const levels = Math.max(Math.pow(2, bits) - 1, 1);
    const code = Math.round(Math.min(Math.max(v, 0), this.vref) / this.vref * levels);
    return code * this.vref / levels;
  }
  runErr(e: unknown, what: string, t: number) {
    this.failed = true;
    const se = e instanceof ScriptError ? e : new ScriptError(String(e), 0, 0);
    const d: DiagOut = /^exceeded/.test(se.message)
      ? { code: 'E_SCRIPT', message: `${this.id}: ${what}() exceeded 100 000 operations at t = ${eng(t, 's')}.`, fix: `Simplify ${what}() in ${this.id} or remove an endless loop.`, severity: 'error', time: t }
      : { code: 'E_SCRIPT', message: `${se.line ? `${this.id} line ${se.line} col ${se.col}` : this.id}: ${se.message}`, fix: `Fix the code of ${this.id} at that position.`, severity: 'error', time: t };
    // a script error stops the run (live.rs advance stops at an error of a part): the engine reports it once
    this.fatal = { code: d.code, message: d.message, fix: d.fix };
  }
  /** a script function; false after a script error */
  call(name: string, args: any[], t: number): boolean {
    if (this.failed || !this.script) return false;
    try { this.script.call(name, args); return true; } catch (e) { this.runErr(e, name, t); return false; }
  }
  ensureInit(t: number) {
    if (!this.inited) { this.inited = true; if (this.hasInit && !this.call('init', [this.state], t)) return false; }
    return !this.failed;
  }
  bad(what: string, ch: number, n: number, t: number) {
    if (this.diags.some(d => d.message.includes(what))) return;
    this.diags.push({ code: 'E_SCRIPT', message: `${this.id}: ${what} ${ch} does not exist. The block has ${n}.`, fix: `Use ${what} 0 to ${Math.max(n - 1, 0)} or raise the count of ${this.id}.`, severity: 'warning', time: t });
  }
  outIdx(ch: number, t: number): number | null {
    if (ch >= 0 && ch < this.outs.length) return ch;
    this.bad('output channel', ch, this.outs.length, t);
    return null;
  }
  setLevel(k: number, v: number, t: number, dc: boolean) {
    const o = this.outs[k];
    if (o.edge.target === v) return false;
    if (dc) o.edge = new Edge(v, o.edge.tr); else o.edge.go(t, v);
    return true;
  }
  /** the commands the script queued, at time t */
  applyCmds(t: number, dc: boolean): boolean {
    const cmds = this.cmds; this.cmds = [];
    let changed = false;
    const vhi = this.vhi;
    for (const c of cmds) {
      if (c.k === 'pwm') { const k = this.outIdx(c.ch, t); if (k === null) continue; if (this.startPwm(k, sane({ freq: c.f, duty: c.d, center: false, dt: 0 }), null, 0, t, dc)) changed = true; }
      else if (c.k === 'timerPwm') {
        const k = this.outIdx(c.ch, t); if (k === null) continue;
        let comp: number | null = null;
        if (c.comp !== null) { const c2 = this.outIdx(c.comp, t); comp = c2 !== null && c2 !== k ? c2 : null; }
        if (this.startPwm(k, sane(c.cfg), comp, c.phase, t, dc)) changed = true;
      } else if (c.k === 'pwmOff') {
        const k = this.outIdx(c.ch, t); if (k === null) continue;
        const m = this.outs[k].mode;
        if (m.k === 'pwm') { const high = m.high; this.outs[k].mode = { ...m, high: false, killed: true }; if (high && this.drive(k, false, t)) changed = true; }
      } else if (c.k === 'dout') { const k = this.outIdx(c.ch, t); if (k === null) continue; this.release(k); if (this.setLevel(k, c.b ? vhi : 0, t, dc)) changed = true; }
      else if (c.k === 'dac') {
        const k = this.outIdx(c.ch, t); if (k === null) continue;
        this.release(k);
        const v = Number.isFinite(c.v) ? Math.min(Math.max(c.v, 0), Math.max(vhi, 0)) : 0;
        if (this.setLevel(k, v, t, dc)) changed = true;
      } else if (c.k === 'every') {
        if (Number.isFinite(c.p) && c.p > 0) {
          const tm = this.timers.find(x => x.name === c.name);
          if (tm) tm.period = c.p; else if (this.timers.length < 16) this.timers.push({ period: c.p, next: t + c.p, name: c.name });
        }
      } else if (c.k === 'adc') {
        if (c.ch < 0 || c.ch >= this.adcs.length) { this.bad('input channel', c.ch, this.adcs.length, t); continue; }
        const a = this.adcs[c.ch];
        if (c.bits !== null) a.bits = Math.trunc(Math.min(Math.max(c.bits, 1), 32));
        if (c.trigger !== null) {
          const tr = parseTrigger(c.trigger);
          if (tr) a.mode = { k: 'trigger', ch: tr[0], at: tr[1], next: Infinity, fired: -Infinity };
          else {
            this.diags.push({ code: 'E_SCRIPT', message: `${this.id}: adc_config trigger "${c.trigger}" is unknown. Use "pwmN_start", "pwmN_mid" or "pwmN_end".`, fix: `Fix the trigger of adc_config in ${this.id}.`, severity: 'warning', time: t });
            a.mode = { k: 'sync' };
          }
        } else if (c.fs !== null && c.fs > 0) a.mode = { k: 'rate', fs: c.fs, next: t + 1 / c.fs };
        else a.mode = { k: 'sync' };
        this.updateTriggers(t);
      } else if (c.k === 'comp') {
        if (c.ain < 0 || c.ain >= this.ni) { this.bad('input channel', c.ain, this.ni, t); continue; }
        const k = Math.max(c.ch, 0), cp: Comp = { ain: c.ain, th: new Thresh(c.th, c.hyst) };
        if (k < this.comps.length) this.comps[k] = cp;
        else if (k < 16) { while (this.comps.length < k) this.comps.push({ ain: 0, th: new Thresh(Infinity, 0) }); this.comps.push(cp); }
      }
    }
    return changed;
  }
  /** stop PWM on channel k (and free its complementary slave) */
  release(k: number) {
    const m = this.outs[k].mode;
    if (m.k === 'pwm' && m.comp !== null) this.outs[m.comp].mode = { k: 'level' };
    this.outs[k].mode = { k: 'level' };
    this.outs[k].pending = null;
  }
  startPwm(k: number, cfg: PwmCfg, comp: number | null, phase: number, t: number, dc: boolean): boolean {
    const m = this.outs[k].mode;
    if (m.k === 'pwm' && m.comp === comp) { this.outs[k].pending = cfg; return false; }
    this.release(k);
    if (comp !== null) { this.release(comp); this.outs[comp].mode = { k: 'comp', master: k }; }
    const start = t + Math.min(Math.max(phase, 0), 1) / cfg.freq;
    this.outs[k].mode = { k: 'pwm', cfg, start, high: false, killed: false, comp };
    if (dc) {
      this.outs[k].edge = new Edge(0, this.outs[k].edge.tr);
      if (comp !== null) this.outs[comp].edge = new Edge(this.vhi, this.outs[comp].edge.tr);
    }
    this.pwmTick(t);
    this.updateTriggers(t);
    return true;
  }
  /** a PWM master (and its complementary output) high or low at t, the rising edges after the dead time */
  drive(k: number, high: boolean, t: number): boolean {
    const m = this.outs[k].mode;
    const dt = m.k === 'pwm' ? m.cfg.dt : 0, comp = m.k === 'pwm' ? m.comp : null;
    const delay = comp !== null ? dt : 0;
    if (high) { this.outs[k].edge.goDelayed(t, delay, this.vhi); if (comp !== null) this.outs[comp].edge.go(t, 0); }
    else { this.outs[k].edge.go(t, 0); if (comp !== null) this.outs[comp].edge.goDelayed(t, delay, this.vhi); }
    return true;
  }
  /** every PWM channel to time t (period starts, edges, kills) */
  pwmTick(t: number): boolean {
    let changed = false, newPeriod = false;
    for (let k = 0; k < this.outs.length; k++) {
      const m = this.outs[k].mode;
      if (m.k !== 'pwm') continue;
      let cfg = m.cfg, start = m.start, killed = m.killed;
      const per = 1 / cfg.freq;
      if (reached(t, start + per)) {
        const n = Math.max(Math.floor((t - start) / per + 1e-9), 1);
        start += n * per;
        const p = this.outs[k].pending;
        if (p) { cfg = p; this.outs[k].pending = null; }
        killed = false;
        newPeriod = true;
      }
      const [rise, fall] = windowOf(cfg, start);
      const want = !killed && reached(t, rise) && !(reached(t, fall) && Number.isFinite(fall));
      this.outs[k].mode = { k: 'pwm', cfg, start, high: want, killed, comp: m.comp };
      const e = this.outs[k].edge;
      if (want !== m.high || (newPeriod && want && !e.moving(t) && e.target === 0)) { if (this.drive(k, want, t)) changed = true; }
    }
    if (newPeriod) this.updateTriggers(t);
    return changed;
  }
  /** the next trigger instant of every PWM-triggered ADC channel (after t) */
  updateTriggers(t: number) {
    for (const a of this.adcs) {
      const m = a.mode;
      if (m.k !== 'trigger') continue;
      const o = this.outs[m.ch]?.mode;
      let next = Infinity;
      if (o && o.k === 'pwm') {
        const per = 1 / o.cfg.freq;
        const pick = (s: number) => {
          const [r, f0] = windowOf(o.cfg, s), f = Number.isFinite(f0) ? f0 : s + per;
          if (m.at === 0) return Math.min(r, s + per);
          if (m.at === 1) return Number.isFinite(r) ? 0.5 * (r + f) : s + 0.5 * per;
          return Math.min(f, s + per);
        };
        const x = pick(o.start);
        next = x > m.fired + 1e-15 && (x > t || atInstant(t, x)) ? x : pick(o.start + per);
      }
      a.mode = { ...m, next };
    }
  }
  ain(c: Ctx, k: number) { return nv(c, this.n[k]) - nv(c, this.gnd()); }
  gnd() { return this.n[this.ni + this.no]; }
  /** convert input k now and call on_adc */
  convert(c: Ctx, k: number, t: number, dc: boolean) {
    const v = this.quantize(this.ain(c, k), this.adcs[k].bits);
    this.ainLast[k] = v;
    if (this.hasOnAdc && this.ensureInit(t) && this.call('on_adc', [this.state, k, v], t)) return this.applyCmds(t, dc);
    return false;
  }
  sample(c: Ctx, t: number, dc: boolean) {
    if (!this.ensureInit(t)) return false;
    const arr: number[] = [];
    for (let k = 0; k < this.ni; k++) {
      if (this.adcs[k].mode.k === 'sync') { const v = this.quantize(this.ain(c, k), this.adcs[k].bits); this.ainLast[k] = v; arr.push(v); }
      else arr.push(this.ainLast[k]);
    }
    if (!this.call('step', [this.state, t, arr], t)) return false;
    return this.applyCmds(t, dc);
  }
  // -------------------------------------------------------------- the device
  stampA(c: Ctx) {
    if (!this.ok()) return;
    const g = this.gnd();
    for (let k = 0; k < this.ni; k++) stG(c, this.n[k], g, 1e-6);
    for (let j = 0; j < this.no; j++) stG(c, this.n[this.ni + j], g, 1 / this.rout);
  }
  stampZ(c: Ctx) {
    if (!this.ok()) return;
    const g = this.gnd();
    for (let j = 0; j < this.no; j++) { const v = this.outs[j].edge.value(c.t); if (v) stI(c, g, this.n[this.ni + j], v / this.rout); }
  }
  event(c: Ctx) {
    if (!this.ok()) return false;
    for (const cp of this.comps) if (cp.th.want(this.ain(c, cp.ain)) !== cp.th.state) return true;
    for (let k = 0; k < this.edges.length; k++) if (this.edges[k].want(this.ain(c, k)) !== this.edges[k].state) return true;
    return false;
  }
  accept(c: Ctx) {
    if (!this.ok()) return;
    const t = c.t, dc = !!c.dc;
    this.t = t;
    let changed = this.pwmTick(t);
    // comparators (cycle-by-cycle limits act within this time point)
    for (let k = 0; k < this.comps.length; k++) {
      const cp = this.comps[k], v = this.ain(c, cp.ain);
      if (dc) { cp.th.init(v); continue; }
      if (cp.th.update(v) && this.hasOnComp && this.ensureInit(t) && this.call('on_comp', [this.state, k, cp.th.state], t)) { if (this.applyCmds(t, dc)) changed = true; }
    }
    // GPIO edges
    for (let k = 0; k < this.edges.length; k++) {
      const v = this.ain(c, k);
      if (dc) { this.edges[k].init(v); continue; }
      if (this.edges[k].update(v) && this.ensureInit(t) && this.call('on_edge', [this.state, k, this.edges[k].state], t)) { if (this.applyCmds(t, dc)) changed = true; }
    }
    // periodic timers
    for (let k = 0; k < this.timers.length; k++) {
      const tm = this.timers[k];
      if (!reached(t, tm.next)) continue;
      const n = Math.max(Math.floor((t - tm.next) / tm.period + 1e-9), 0) + 1;
      tm.next += n * tm.period;
      if (this.ensureInit(t) && this.call(tm.name, [this.state, t], t)) { if (this.applyCmds(t, dc)) changed = true; }
    }
    // ADC channels with their own clock or a PWM trigger
    for (let k = 0; k < this.adcs.length; k++) {
      const m = this.adcs[k].mode;
      if (m.k === 'rate' && reached(t, m.next)) {
        const n = Math.max(Math.floor((t - m.next) * m.fs + 1e-9), 0) + 1;
        this.adcs[k].mode = { k: 'rate', fs: m.fs, next: m.next + n / m.fs };
        if (this.convert(c, k, t, dc)) changed = true;
      } else if (m.k === 'trigger' && reached(t, m.next)) {
        this.adcs[k].mode = { ...m, next: Infinity, fired: m.next };
        if (this.convert(c, k, t, dc)) changed = true;
        this.updateTriggers(t);
      }
    }
    // the main step at fs
    if (reached(t, this.nextSample)) {
      if (this.sample(c, t, dc)) changed = true;
      this.nextSample = (Math.floor(t * this.fs + 1e-6) + 1) / this.fs;
    }
    if (this.pwmTick(t)) changed = true;
    if (changed) this.changed = true;
    this.pinCurrents(c);
  }
  pinCurrents(c: Ctx) {
    const g = nv(c, this.gnd());
    let ig = 0;
    for (let k = 0; k < this.ni; k++) { const i = (nv(c, this.n[k]) - g) * 1e-6; this.pinI[k] = i; ig -= i; }
    for (let k = 0; k < this.no; k++) { const i = (nv(c, this.n[this.ni + k]) - g - this.outs[k].edge.value(this.t)) / this.rout; this.pinI[this.ni + k] = i; ig -= i; }
    this.pinI[this.ni + this.no] = ig;
  }
  nextBreakpoint(t: number) {
    if (!this.ok()) return Infinity;
    let b = this.nextSample > t ? this.nextSample : this.nextSample + 1 / this.fs;
    const take = (x: number) => { if (x > t && x < b) b = x; };
    for (const o of this.outs) {
      take(o.edge.nextBreakpoint(t));
      if (o.mode.k === 'pwm') { const [r, f] = windowOf(o.mode.cfg, o.mode.start); take(r); take(f); take(o.mode.start + 1 / o.mode.cfg.freq); }
    }
    for (const tm of this.timers) take(tm.next);
    for (const a of this.adcs) if (a.mode.k !== 'sync') take(a.mode.next);
    return b;
  }
  /** Device::digital: outK (the level asked for, above vhi / 2) and adcK (the last code of each input) */
  digital(out: [string, number, number][]) {
    for (let k = 0; k < this.outs.length; k++) out.push([k < 16 ? `out${k}` : 'outN', 1, this.outs[k].edge.target > 0.5 * this.vhi ? 1 : 0]);
    const b = Math.min(this.bits, 32), levels = Math.pow(2, b) - 1;
    for (let k = 0; k < this.ainLast.length; k++) out.push([k < 16 ? `adc${k}` : 'adcN', b, Math.round(this.ainLast[k] / this.vref * levels)]);
  }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  takeLog() { const l = this.logs; this.logs = []; this.queued = 0; return l; }
  /** Live::edit keeps the script state, clocks, timers and PWM channels (ctrl.rs take_state / give_state) */
  save() {
    return { state: this.state, inited: this.inited, nextSample: this.nextSample, t: this.t, timers: this.timers.map(x => ({ ...x })), comps: this.comps.map(x => ({ ain: x.ain, th: Object.assign(Object.create(Thresh.prototype), x.th) })),
      outs: this.outs.map(o => ({ edge: o.edge.clone(), mode: o.mode, pending: o.pending })), ainLast: this.ainLast.slice(), adcs: this.adcs.map(a => ({ bits: a.bits, mode: { ...a.mode } })) };
  }
  restore(s: any) {
    if (!s || typeof s !== 'object' || !('inited' in s) || !this.ok()) return;
    this.state = s.state; this.inited = s.inited; this.nextSample = s.nextSample; this.t = s.t; this.timers = s.timers.map((x: Timer) => ({ ...x })); this.comps = s.comps;
    if (s.outs.length === this.outs.length) this.outs.forEach((o, k) => { const e = s.outs[k].edge.clone(); e.tr = o.edge.tr; o.edge = e; o.mode = s.outs[k].mode; o.pending = s.outs[k].pending; });
    if (s.ainLast.length === this.ainLast.length) { this.ainLast = s.ainLast.slice(); this.adcs = s.adcs.map((a: AdcCh) => ({ bits: a.bits, mode: { ...a.mode } })); }
  }
  // a step the engine turns down leaves the state as it was: it changes in accept only
  snap() { return null; }
  unsnap(_s: any) {}
}
