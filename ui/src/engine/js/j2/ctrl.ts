// The ctrl block as crates/bs-engine/src/devices/ctrl.rs runs it, on the JS Rhai subset (rhai.ts): step(s, t, ain) every
// 1 / fs, init(s) before the first call, and the MCU-style peripherals of DEVICES.md "ctrl peripherals": pwm (edge aligned,
// a running channel takes new values at its next period), timer_pwm (complementary output with dead time, center aligned,
// phase), pwm_off (low until the next period), timer_every, adc_config (own rate or a PWM trigger, on_adc), comp_config
// (on_comp at the located crossing), on_edge (every input a digital input at vref / 2), dout, dac, log / print, the Q15
// helpers. Every PWM edge, timer, trigger and sample instant is a breakpoint; comparator and edge crossings are events.
// Pins: in0..in(N-1), out0..out(M-1), gnd. The mcu with a Rhai program on a pinmap (mcu-gpio.ts McuAlt) runs on it.
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import { Script, ScriptError, NO_FN, toStr, f64ToI64, rustMax, rustMin } from '../rhai';
import { Thresh } from './dac';
import { reached, atInstant } from './fsm';
import { eng } from './mcu-pins';

const MAX_OPS = 100000;
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** ctrl.rs num_of: an f64 or an i64 as f64 (a bool as 0 / 1), NaN for anything else */
const numOf = (d: unknown) => (typeof d === 'number' ? d : typeof d === 'bigint' ? Number(d) : typeof d === 'boolean' ? (d ? 1 : 0) : NaN);
const boolOf = (d: unknown) => (typeof d === 'boolean' ? d : numOf(d) > 0.5);
const isMap = (m: unknown): m is Record<string, unknown> => !!m && typeof m === 'object' && !Array.isArray(m) && !(m as { __range?: boolean }).__range;
const mapNum = (m: any, k: string) => { if (!isMap(m) || !(k in m)) return null; const x = numOf(m[k]); return Number.isFinite(x) ? x : null; };
/** an i64 parameter of a registered function (ctrl.rs `ch: i64`): any other type finds no function, as in Rhai */
const int = (v: unknown) => { if (typeof v !== 'bigint') throw NO_FN; return Number(v); };
const i64 = (v: unknown) => { if (typeof v !== 'bigint') throw NO_FN; return v; };
const f64 = (v: unknown) => { if (typeof v !== 'number') throw NO_FN; return v; };
/** an f64 or i64 parameter of the functions ctrl.rs registers for both (sqrt, exp, ln, sin, cos) */
const fi = (v: unknown) => { if (typeof v === 'number') return v; if (typeof v === 'bigint') return Number(v); throw NO_FN; };
/** Dynamic::to_string of a logged value (Rhai's Display: an f64 with ".0" when whole, arrays and maps with their items' Debug) */
const rhaiStr = toStr;
const Q15_ONE = 32768;
const q15Sat = (x: bigint) => (x < -32768n ? -32768n : x > 32767n ? 32767n : x);
const I64_MIN = -(1n << 63n), I64_MAX = (1n << 63n) - 1n;
/** Rust i64 saturating arithmetic */
const sat64 = (x: bigint) => (x < I64_MIN ? I64_MIN : x > I64_MAX ? I64_MAX : x);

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
  /** the functions ctrl.rs registers (make_rhai, script_math) with their parameter types; a call whose types do not match
   *  goes on to Rhai's own functions (rhai.ts), as Rhai's search does */
  builtins(): Record<string, (...a: any[]) => any> {
    const q = (c: Cmd) => { this.cmds.push(c); };
    const log = (m: unknown) => { if (this.queued < 20) { this.queued++; this.logs.push({ t: this.t, text: rhaiStr(m) }); } };
    const f1 = (f: (x: number) => number) => (x: unknown) => f(f64(x));
    const fi1 = (f: (x: number) => number) => (x: unknown) => f(fi(x));
    const n = (k: number, a: unknown[]) => { if (a.length !== k) throw NO_FN; };
    return {
      pwm: (...a) => { n(3, a); q({ k: 'pwm', ch: int(a[0]), f: numOf(a[1]), d: numOf(a[2]) }); },
      timer_pwm: (...a) => {
        if (a.length === 3) { q({ k: 'timerPwm', ch: int(a[0]), cfg: { freq: numOf(a[1]), duty: numOf(a[2]), center: false, dt: 0 }, comp: null, phase: 0 }); return; }
        n(4, a);
        const c = int(a[0]), o = a[3];
        if (!isMap(o)) throw NO_FN;
        const cfg = { freq: numOf(a[1]), duty: numOf(a[2]), center: 'center_aligned' in o ? boolOf(o.center_aligned) : false, dt: Math.max(mapNum(o, 'deadtime') ?? 0, 0) };
        const comp = typeof o.complementary === 'bigint' ? Number(o.complementary) : null;
        q({ k: 'timerPwm', ch: c, cfg, comp, phase: mapNum(o, 'phase') ?? 0 });
      },
      pwm_off: (...a) => { n(1, a); q({ k: 'pwmOff', ch: int(a[0]) }); },
      timer_every: (...a) => { n(2, a); if (typeof a[1] !== 'string') throw NO_FN; q({ k: 'every', p: numOf(a[0]), name: a[1] }); },
      adc_config: (...a) => { n(2, a); const ch = int(a[0]), o = a[1]; if (!isMap(o)) throw NO_FN; q({ k: 'adc', ch, bits: mapNum(o, 'bits'), fs: mapNum(o, 'fs'), trigger: typeof o.trigger === 'string' ? o.trigger : null }); },
      comp_config: (...a) => { n(2, a); const ch = int(a[0]), o = a[1]; if (!isMap(o)) throw NO_FN; q({ k: 'comp', ch, ain: typeof o.ain === 'bigint' ? Number(o.ain) : ch, th: mapNum(o, 'threshold') ?? 1, hyst: Math.max(mapNum(o, 'hyst') ?? 0, 0) }); },
      dout: (...a) => { n(2, a); q({ k: 'dout', ch: int(a[0]), b: boolOf(a[1]) }); },
      dac: (...a) => { n(2, a); q({ k: 'dac', ch: int(a[0]), v: numOf(a[1]) }); },
      // log(x) of an f64 is the registered log10 (found before the Dynamic one), log(x, b) of two f64 the log to base b;
      // anything else is logged as text
      log: (...a) => {
        if (a.length === 2) return Math.log(f64(a[0])) / Math.log(f64(a[1]));
        n(1, a);
        if (typeof a[0] === 'number') return Math.log10(a[0]);
        log(a[0]); return undefined;
      },
      // print() prints an empty line; debug goes to Rhai's on_debug, which ctrl.rs does not set (no Console line)
      print: (...a) => { if (a.length === 0) { log(''); return; } n(1, a); log(a[0]); },
      debug: (...a) => { if (a.length > 1) throw NO_FN; },
      clamp: (...a) => { n(3, a); const [x, l, h] = [numOf(a[0]), numOf(a[1]), numOf(a[2])]; return x < l ? l : x > h ? h : x; },
      sat: (...a) => { n(3, a); return rustMin(rustMax(numOf(a[0]), numOf(a[1])), numOf(a[2])); },
      // Q15: i64 codes in -32768..32767, saturating (q15 rounds half away from zero, `as i64` saturates, NaN 0)
      q15: (...a) => { n(1, a); const r = numOf(a[0]) * Q15_ONE; return q15Sat(f64ToI64(r < 0 ? -Math.round(-r) : Math.round(r))); },
      q15_to_f: (...a) => { n(1, a); return Number(i64(a[0])) / Q15_ONE; },
      q15_mul: (...a) => { n(2, a); return q15Sat(sat64(i64(a[0]) * i64(a[1])) >> 15n); },
      q15_add: (...a) => { n(2, a); return q15Sat(sat64(i64(a[0]) + i64(a[1]))); },
      q15_sub: (...a) => { n(2, a); return q15Sat(sat64(i64(a[0]) - i64(a[1]))); },
      // min / max of (f64, f64), (i64, f64), (f64, i64): f64::min / max (NaN gives the other); two i64 stay Rhai's (an i64)
      min: (...a) => { n(2, a); if (typeof a[0] === 'bigint' && typeof a[1] === 'bigint') throw NO_FN; return rustMin(fi(a[0]), fi(a[1])); },
      max: (...a) => { n(2, a); if (typeof a[0] === 'bigint' && typeof a[1] === 'bigint') throw NO_FN; return rustMax(fi(a[0]), fi(a[1])); },
      pi: (...a) => { n(0, a); return Math.PI; },
      sqrt: fi1(Math.sqrt), exp: fi1(Math.exp), ln: fi1(Math.log), sin: fi1(Math.sin), cos: fi1(Math.cos),
      tan: f1(Math.tan), sinh: f1(Math.sinh), cosh: f1(Math.cosh), tanh: f1(Math.tanh),
      asin: f1(Math.asin), acos: f1(Math.acos), asinh: f1(Math.asinh), acosh: f1(Math.acosh), atanh: f1(Math.atanh),
      atan: (...a) => (a.length === 1 ? Math.atan(f64(a[0])) : (n(2, a), Math.atan2(f64(a[0]), f64(a[1])))),
      hypot: (...a) => { n(2, a); return Math.hypot(f64(a[0]), f64(a[1])); },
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
    if (this.hasOnAdc && this.ensureInit(t) && this.call('on_adc', [this.state, BigInt(k), v], t)) return this.applyCmds(t, dc);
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
      if (cp.th.update(v) && this.hasOnComp && this.ensureInit(t) && this.call('on_comp', [this.state, BigInt(k), cp.th.state], t)) { if (this.applyCmds(t, dc)) changed = true; }
    }
    // GPIO edges
    for (let k = 0; k < this.edges.length; k++) {
      const v = this.ain(c, k);
      if (dc) { this.edges[k].init(v); continue; }
      if (this.edges[k].update(v) && this.ensureInit(t) && this.call('on_edge', [this.state, BigInt(k), this.edges[k].state], t)) { if (this.applyCmds(t, dc)) changed = true; }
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
