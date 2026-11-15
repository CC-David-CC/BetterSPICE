// fsm: the state machine block, ported from crates/bs-engine/src/devices/fsm.rs. Pins in0..in(N-1), out0..out(M-1), gnd
// (N = inputs, M = outputs, 2 each by default). Each output is vhi or 0 behind rout (50 ohm) with an edge of tr (10 ns);
// inputs switch at vth (vhi / 2) with hyst (2 % of |vhi|) and load their net with 1 GOhm to gnd. A transition fires when
// the machine has been in `from` (* = any) for at least `after` and `when` holds; the first match in list order wins, at
// most 8 in a row at one instant. clk = 0: at every located input edge and timer instant; clk > 0: at its ticks only.
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import { Thresh, jsonParam } from './dac';
import type { DevCtor } from './index';

/** msig.rs at_instant / reached: t is at the instant within 1e-12 + 1e-9 |inst|, or past it */
export const atInstant = (t: number, inst: number) => isFinite(inst) && Math.abs(t - inst) <= 1e-12 + 1e-9 * Math.abs(inst);
export const reached = (t: number, inst: number) => t >= inst || atInstant(t, inst);

type Op = { k: 'in'; n: number } | { k: 'c'; v: boolean } | { k: 'not' } | { k: 'and' } | { k: 'or' };
/** fsm.rs compile: the `when` expression to postfix (! ~, && &, || |, parentheses, in0.., true / 1, false / 0) */
function compile(expr: string, nIn: number): Op[] {
  type Tok = { t: 'id'; s: string } | { t: '!' | '&' | '|' | '(' | ')' };
  const toks: Tok[] = [];
  const cs = [...expr];
  let i = 0;
  while (i < cs.length) {
    const c = cs[i];
    if (c === ' ' || c === '\t') i++;
    else if (c === '!' || c === '~') { toks.push({ t: '!' }); i++; }
    else if (c === '&') { toks.push({ t: '&' }); i += cs[i + 1] === '&' ? 2 : 1; }
    else if (c === '|') { toks.push({ t: '|' }); i += cs[i + 1] === '|' ? 2 : 1; }
    else if (c === '(' || c === ')') { toks.push({ t: c }); i++; }
    else if (/[A-Za-z0-9_]/.test(c)) { const s = i; while (i < cs.length && /[A-Za-z0-9_]/.test(cs[i])) i++; toks.push({ t: 'id', s: cs.slice(s, i).join('') }); }
    else throw new Error(`unexpected character '${c}' at column ${i + 1}`);
  }
  const out: Op[] = [];
  let k = 0;
  const name = (t: Tok) => t.t === 'id' ? `Id("${t.s}")` : ({ '!': 'Not', '&': 'And', '|': 'Or', '(': 'L', ')': 'R' } as const)[t.t];
  const or = (): void => { and(); while (toks[k]?.t === '|') { k++; and(); out.push({ k: 'or' }); } };
  const and = (): void => { un(); while (toks[k]?.t === '&') { k++; un(); out.push({ k: 'and' }); } };
  const un = (): void => {
    const t = toks[k];
    if (!t) throw new Error('expression ends early');
    if (t.t === '!') { k++; un(); out.push({ k: 'not' }); return; }
    if (t.t === '(') { k++; or(); if (toks[k]?.t !== ')') throw new Error("missing ')'"); k++; return; }
    if (t.t === 'id') {
      k++;
      const s = t.s;
      if (s === 'true' || s === '1') { out.push({ k: 'c', v: true }); return; }
      if (s === 'false' || s === '0') { out.push({ k: 'c', v: false }); return; }
      const m = /^in([0-9]+)$/.exec(s);
      if (m) { const n = Number(m[1]); if (n < nIn) { out.push({ k: 'in', n }); return; } throw new Error(`input in${n} does not exist (the block has ${nIn} inputs)`); }
      throw new Error(`unknown name '${s}' (use in0..in${Math.max(0, nIn - 1)}, true, false)`);
    }
    throw new Error(`unexpected ${name(t)}`);
  };
  or();
  if (k !== toks.length) throw new Error('extra text after the expression');
  return out;
}
function evalOps(ops: Op[], ins: boolean[]): boolean {
  const st: boolean[] = [];
  for (const op of ops) {
    if (op.k === 'in') st.push(ins[op.n]);
    else if (op.k === 'c') st.push(op.v);
    else if (op.k === 'not') st.push(!(st.pop() ?? false));
    else { const b = st.pop() ?? false, a = st.pop() ?? false; st.push(op.k === 'and' ? a && b : a || b); }
  }
  return st.pop() ?? true;
}
const isTrue = (ops: Op[]) => ops.length === 1 && ops[0].k === 'c' && ops[0].v === true;

interface Trans { from: number | null; to: number; after: number; when: Op[] }
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };

class Fsm extends Dev {
  spec: ParamSpec = {};
  ni = 2; no = 2;
  names: string[] = [];
  outv: number[] = [];
  trans: Trans[] = [];
  clk = 0; nextTick = 0; vhi = 5; rout = 50;
  state = 0; tEnter = 0;
  th: Thresh[] = [];
  bits: boolean[] = [];
  edges: Edge[] = [];
  setup() {
    const sp = this.part.p ?? {};
    const ni = Math.trunc(Math.max(0, pnum(sp, 'inputs', 2))), no = Math.trunc(Math.max(0, pnum(sp, 'outputs', 2)));
    this.ni = ni; this.no = no;
    const id = this.id;
    const fail = (m: string, fix = `Fix the states / transitions of ${id}.`) => { this.loadDiags = [{ code: 'E_PARAM', message: m, fix }]; };
    if (this.n.length !== ni + no + 1) return fail(`${id} (fsm) has ${this.n.length} pins. With inputs = ${ni} and outputs = ${no} it needs ${ni + no + 1}.`, `Set inputs/outputs of ${id} to match its pins.`);
    const err = (m: string) => fail(`${id} (fsm): ${m}.`);
    let states = jsonParam(sp, 'states');
    if (states === undefined || states === null) states = [];
    if (!Array.isArray(states)) return err('states must be a list of {name, out}');
    const sa: any[] = states.length ? states : [{ name: 's0', out: 0 }];
    this.names = []; this.outv = [];
    for (let k = 0; k < sa.length; k++) {
      const st = sa[k];
      const name = st && typeof st.name === 'string' ? st.name : `s${k}`;
      if (this.names.includes(name)) return err(`state ${name} is defined twice`);
      const o = st?.out;
      let bits = 0;
      if (o === undefined || o === null) bits = 0;
      else if (typeof o === 'number') bits = Math.floor(Math.max(0, o));
      else if (typeof o === 'string') {
        for (let j = 0; j < [...o].length; j++) {
          const c = [...o][j];
          if (c === '1') { if (j < 64) bits += Math.pow(2, j); }
          else if (c !== '0') return err(`state ${name} out "${o}" must be a string of 0 and 1`);
        }
      } else if (Array.isArray(o)) {
        o.forEach((v, j) => { const on = typeof v === 'number' ? v !== 0 : typeof v === 'boolean' ? v : false; if (on && j < 64) bits += Math.pow(2, j); });
      } else return err(`state ${name} out ${JSON.stringify(o)} must be a list, bit string or number`);
      this.names.push(name); this.outv.push(bits);
    }
    const find = (n: string) => { const k = this.names.indexOf(n); return k < 0 ? null : k; };
    let tl = jsonParam(sp, 'transitions');
    if (tl === undefined || tl === null) tl = [];
    if (!Array.isArray(tl)) return err('transitions must be a list');
    this.trans = [];
    for (let k = 0; k < tl.length; k++) {
      const tr = tl[k] ?? {};
      const fromS = typeof tr.from === 'string' ? tr.from : '*';
      let from: number | null = null;
      if (fromS !== '*') { from = find(fromS); if (from === null) return err(`transition ${k + 1} goes from unknown state ${fromS}`); }
      if (typeof tr.to !== 'string') return err(`transition ${k + 1} has no "to"`);
      const to = find(tr.to);
      if (to === null) return err(`transition ${k + 1} goes to unknown state ${tr.to}`);
      const after = Math.max(0, typeof tr.after === 'number' ? tr.after : 0);
      let when: Op[] = [{ k: 'c', v: true }];
      if (typeof tr.when === 'string') { try { when = compile(tr.when, ni); } catch (e) { return err(`transition ${k + 1} when "${tr.when}": ${(e as Error).message}`); } }
      if (after === 0 && isTrue(when) && from === to) continue;
      this.trans.push({ from, to, after, when });
    }
    this.state = 0;
    if (typeof sp.initial === 'string') { const s = find(sp.initial); if (s === null) return err(`initial state ${sp.initial} is not in states`); this.state = s; }
    this.vhi = pnum(sp, 'vhi', 5);
    const vth = pnum(sp, 'vth', 0.5 * this.vhi);
    this.rout = Math.max(1e-6, pnum(sp, 'rout', 50));
    const tr = pnum(sp, 'tr', 1e-8);
    this.th = Array.from({ length: ni }, () => new Thresh(vth, pnum(sp, 'hyst', 0.02 * Math.abs(this.vhi))));
    this.bits = new Array(ni).fill(false);
    this.edges = Array.from({ length: no }, () => new Edge(0, tr));
    this.clk = Math.max(0, pnum(sp, 'clk', 0));
    this.nextTick = 0; this.tEnter = 0;
    this.drive(0, true);
  }
  gnd() { return this.n[this.ni + this.no]; }
  /** fsm.rs digital: the state as a bus of the bits its count needs, and each output */
  digital(out: [string, number, number][]) {
    if (this.loadDiags.length) return;
    const n = Math.max(this.names.length, 2) - 1;
    out.push(['state', Math.max(1, 32 - Math.clz32(n)), this.state]);
    for (let k = 0; k < this.no; k++) out.push([k < 16 ? `out${k}` : 'outN', 1, this.bit(k) ? 1 : 0]);
  }
  bit(k: number) { return Math.floor(this.outv[this.state] / Math.pow(2, k)) % 2 === 1; }
  drive(t: number, dc: boolean) {
    for (let k = 0; k < this.no; k++) {
      const v = this.bit(k) ? this.vhi : 0, e = this.edges[k];
      if (e.target !== v || dc) { if (dc) this.edges[k] = new Edge(v, e.tr); else e.go(t, v); }
    }
  }
  stepMachine(t: number): boolean {
    let changed = false;
    for (let r = 0; r < 8; r++) {
      let fired: number | null = null;
      for (const tr of this.trans) {
        if (tr.from !== null && tr.from !== this.state) continue;
        if (tr.from === null && tr.to === this.state) continue;
        if (!reached(t, this.tEnter + tr.after)) continue;
        if (evalOps(tr.when, this.bits)) { fired = tr.to; break; }
      }
      if (fired === null) break;
      this.state = fired; this.tEnter = t; changed = true;
    }
    return changed;
  }
  stampA(c: Ctx) {
    if (this.loadDiags.length) return;
    const g = this.gnd();
    for (let k = 0; k < this.ni; k++) stG(c, this.n[k], g, 1e-9);
    for (let k = 0; k < this.no; k++) stG(c, this.n[this.ni + k], g, 1 / this.rout);
  }
  stampZ(c: Ctx) {
    if (this.loadDiags.length) return;
    const g = this.gnd();
    for (let k = 0; k < this.no; k++) { const e = this.edges[k].value(c.t); if (e) stI(c, this.n[this.ni + k], g, -e / this.rout); }
  }
  event(c: Ctx) {
    if (this.clk !== 0 || this.loadDiags.length) return false;
    const vg = nv(c, this.gnd());
    for (let k = 0; k < this.ni; k++) if (this.th[k].want(nv(c, this.n[k]) - vg) !== this.th[k].state) return true;
    return false;
  }
  accept(c: Ctx) {
    if (this.loadDiags.length) return;
    const vg = nv(c, this.gnd());
    for (let k = 0; k < this.ni; k++) {
      const v = nv(c, this.n[k]) - vg;
      if (c.dc) this.th[k].init(v); else this.th[k].update(v);
      this.bits[k] = this.th[k].state;
    }
    if (c.dc) {
      const before = this.edges.map(e => e.target);
      this.drive(c.t, true);
      if (this.edges.some((e, k) => e.target !== before[k])) this.changed = true;
    } else {
      let tick = true;
      if (this.clk > 0) {
        tick = reached(c.t, this.nextTick);
        if (tick) this.nextTick = (Math.floor(c.t * this.clk + 1e-6) + 1) / this.clk;
      }
      if (tick && this.stepMachine(c.t)) { this.drive(c.t, false); this.changed = true; }
    }
    // fsm.rs pin_currents at the accepted point
    let ig = 0;
    for (let k = 0; k < this.ni; k++) { const i = (nv(c, this.n[k]) - vg) * 1e-9; this.pinI[k] = i; ig -= i; }
    for (let k = 0; k < this.no; k++) { const i = (nv(c, this.n[this.ni + k]) - vg - this.edges[k].value(c.t)) / this.rout; this.pinI[this.ni + k] = i; ig -= i; }
    this.pinI[this.ni + this.no] = ig;
  }
  nextBreakpoint(t: number) {
    let b = Infinity;
    if (this.clk > 0) {
      for (const x of [this.nextTick, this.nextTick + 1 / this.clk]) if (x > t && x < b) b = x;
    } else {
      for (const tr of this.trans) if ((tr.from === null || tr.from === this.state) && tr.after > 0) { const x = this.tEnter + tr.after; if (x > t && x < b) b = x; }
    }
    for (const e of this.edges) b = Math.min(b, e.nextBreakpoint(t));
    return b;
  }
  extra() { return { state: this.state }; }
  save() { return [this.state, this.tEnter, this.nextTick]; }
  restore(s: any) {
    if (Array.isArray(s) && s.length === 3 && Math.trunc(s[0]) < this.names.length) {
      this.state = Math.trunc(s[0]); this.tEnter = s[1]; this.nextTick = s[2];
      this.drive(0, true);
    }
  }
  snap() { return [this.state, this.tEnter, this.nextTick, this.edges.map(e => e.clone()), this.th.map(t => t.state), this.bits.slice()]; }
  unsnap(s: any) { [this.state, this.tEnter, this.nextTick] = s; this.edges = s[3].map((e: Edge) => e.clone()); s[4].forEach((v: boolean, k: number) => { this.th[k].state = v; }); this.bits = s[5].slice(); }
}

export const DEVICES: Record<string, DevCtor> = { fsm: Fsm };
export const DISCRETE: string[] = ['fsm'];
export function dcGroups(_part: BscPart): number[][] | null { return null; }
