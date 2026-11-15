// JsEngine: TypeScript live engine.
// Dense MNA, backward Euler, Newton with junction limiting, step halving, exact diagnostics.
import { withPowerSources, powerConflicts, formatFlagVoltage } from '../powerSource';
import type { AdvanceReport, BscDoc, Diag, Frame, LiveEngine, Pt } from '../types';
import { pkey, gndDomain } from '../types';
import { buildTopology, describeNet, type Topology } from '../topology';
import { DEVICES, IsoGnd, nv, VSRC_TYPES, ISRC_TYPES, dcGroups, type Ctx, type Dev, PASSIVE_STRUCT_KEYS, PASSIVE_TYPES } from './devices';
import { Lu } from './solver';

// as bs-engine's gmin: 1 nS from every node to ground leaked as much as an isolated ground's 1 GΩ barrier, once per
// node of the domain
const GMIN = 1e-12;
/** The gmin a circuit starts again with when its first step is too near singular for 1 pS (a node held only by off
 *  transistors: the CMOS Schmitt trigger example halted with E_SINGULAR in the JS engine at 1 pS, ran at this). */
const GMIN_SAFE = 1e-9;
const MAX_ITER = 60;
/** Shortest piece of a step that did not converge, relative to the step: a regenerative switch (BJT astable) resolves only
 *  at the junction capacitances' time scale, nanoseconds under a 50 us live step. */
const HALVE_MIN = 1e-7;
/** The operating point at load (D13): backward-Euler steps at t = 0 from the live step up to OP_DT, where a capacitor is
 *  open (C / OP_DT) and an inductor a short (OP_DT / L), until nothing moves any more. */
const OP_DT = 1e6;
const OP_PASSES = 40;
const OP_ITER = 150;
/** Parts that keep their starting state at the operating point (none: a script's controller takes part in the rounds
 *  below, so its init and its first step at t = 0 run there, as ctrl.rs accept does at the DC point). */
const OP_HOLD = new Set<string>();
/** Parts with a discrete state (Dev.event): it stays as it is while the operating point is solved, then every part takes
 *  the state that solution gives and the point is solved again while any changes (engine.rs op_from). */
const DISCRETE = new Set(['ctrl', 'gate', 'comparator', 'timer555', 'pwmgen', 'fuse', 'not', 'and', 'or', 'nand', 'nor', 'xor', 'dff', 'counter4', 'jkff', 'tff', 'dlatch', 'srlatch']);
/** Edge-triggered logic: settles at the operating point without clock edges (logic.rs: no clock events at DC). */
const OP_NO_EDGE = new Set(['dff', 'jkff', 'tff', 'counter4']);
/** engine.rs EVENT_TOL: a step that sees a discrete state change is cut until it is at most this long, so the change
 *  happens within EVENT_TOL of the crossing. */
export const EVENT_TOL = 1e-9;

function diag(code: string, message: string, fix: string, parts: string[] = [], at: Pt[] = [], severity: 'error' | 'warning' = 'error', time: number | null = null): Diag {
  return { severity, code, message, fix, parts, at, time, source: 'js' };
}

export class JsEngine implements LiveEngine {
  readonly name = 'js';
  private doc!: BscDoc;
  private topo!: Topology;
  private devs: Dev[] = [];
  private devOfPart: (Dev | null)[] = [];
  private N = 1;
  private S = 0;
  private Alin = new Float64Array(0);
  private A = new Float64Array(0);
  private z = new Float64Array(0);
  private x = new Float64Array(0);
  private xPrev = new Float64Array(0);
  private lu = new Lu();
  private linDirty = true;
  private factorValid = false;
  private hasPerStep = false;
  private hasNL = false;
  private hasIter = false;
  private t = 0;
  private _dt = 20e-6;
  private ok = false;
  private trap = true;
  private v = new Float64Array(1);
  private pinZero: number[][] = [];
  iters = 0;
  private gmin = GMIN;
  /** the next step (engine.rs h), the step before a breakpoint cut it (save_delta), backward-Euler steps left after a
   *  restart (order 1), and whether the next step keeps its size (the first point after a restart, npts = 0) */
  private hNext = 0;
  private saveDelta = Infinity;
  private beLeft = 0;
  private keepH = false;
  /** Called after every accepted step (a test samples every step of this engine, as the WASM sampler does). */
  onStep: (() => void) | null = null;

  load(doc: BscDoc): Diag[] {
    this.t = 0;
    this.gmin = GMIN;
    const diags = this.build(doc, null);
    // the WASM engine starts at the DC operating point unless the circuit starts at rest or gives a capacitor or
    // inductor an initial value (live.rs Live::new, analysis.rs needs_uic): so does this one
    const rest = (doc.sim as any)?.start === 'rest' || doc.parts.some(p => (p.type === 'cap' || p.type === 'ind') && p.p?.ic != null);
    if (this.ok && !rest && !this.operatingPoint(diags)) {
      diags.push(diag('W_OP', 'The JS live engine found no operating point, so this circuit starts with every node at 0 V.',
        'Use the WASM engine or Simulate for the starting values.', [], [], 'warning', 0));
    }
    this.startTran();
    return diags;
  }

  /** engine.rs start_tran (live, no stop time): the first step is a hundredth of the max step (or less before a
   *  breakpoint), order 1, and keeps its size once. */
  private startTran() {
    const ms = this.maxStepNow();
    const gap = this.nextBp() - this.t;
    this.saveDelta = ms;
    this.hNext = Math.max(Math.min(ms / 10, 0.1 * Math.min(ms, gap)) / 10, 1e-18);
    this.beLeft = 2;
    this.keepH = true;
  }

  /** The live max step: the circuit step and the parts' own limits (engine.rs effective_max). */
  private maxStepNow(): number {
    let m = this._dt;
    for (const d of this.devs) { const x = d.maxStep(); if (x > 0 && x < m) m = x; }
    return m;
  }

  /** The next breakpoint after the present time (engine.rs next_breakpoint): a corner of a source or a part's edge. */
  private nextBp(): number {
    const t = this.t, after = t + 1e-15 + Math.abs(t) * 1e-13;
    let b = Infinity;
    for (const d of this.devs) { const x = d.nextBreakpoint(after); if (x < b && x >= after) b = x; }
    return b;
  }

  /** DC operating point at t = 0 (D13; before, every node started at 0 V): a pseudo-transient of backward-Euler steps
   *  from the live step growing tenfold to OP_DT, then at OP_DT until the solution stops moving, with every discrete state
   *  (comparator, 555, logic, PWM, fuse) held. Then as engine.rs op_from: every part takes the state that solution gives
   *  (no clock edges, no heating), and the point is solved again while a state changes, at most 20 rounds; a set of states
   *  seen before is a cycle (an oscillator has no stable DC point): it stops there with the last states (W_DC_CYCLE).
   *  Gives false (and leaves the engine as built) when a step does not converge. */
  private operatingPoint(diags: Diag[] = []): boolean {
    const S = this.S;
    if (S === 0) return true;
    const saved = this.devs.map(d => d.save());
    const x0 = this.x.slice();
    const fail = () => {
      this.x.set(x0);
      this.devs.forEach((d, k) => d.restore(saved[k]));
      for (let i = 1; i < this.N; i++) this.v[i] = this.x[i - 1];
      this.linDirty = true;
      this.factorValid = false;
      return false;
    };
    if (!this.dcSolve()) return fail();
    const disc = this.devs.filter(d => DISCRETE.has(d.part.type));
    const sig = () => JSON.stringify(disc.map(d => d.save()));
    const seen = [sig()];
    for (let round = 0; round < 20 && disc.length; round++) {
      const c: Ctx = { S, A: this.A, z: this.z, x: this.x, t: this.t, dt: OP_DT, trap: false, dc: true, ms: this._dt };
      const who: string[] = [];
      for (const d of disc) {
        d.changed = false;
        d.dcAccept(c);
        if (d.changed) who.push(d.id);
        d.changed = false;
        if (d.matrixChanged) { d.matrixChanged = false; this.linDirty = true; this.factorValid = false; }
      }
      if (!who.length) break;
      const now = sig();
      if (seen.includes(now)) {
        diags.push(diag('W_DC_CYCLE', `${who.join(', ')} keep switching at the DC operating point: the circuit has no stable DC state (an oscillator). The point uses the last state.`,
          'Use a transient analysis for this circuit, or break the feedback loop for the DC analysis.', who, [], 'warning', 0));
        break;
      }
      seen.push(now);
      if (!this.dcSolve()) return fail();
    }
    this.linDirty = true;
    this.factorValid = false;
    // held parts keep their starting state (their iteration state from the solves stays: it matches the voltages)
    this.devs.forEach((d, k) => { if (OP_HOLD.has(d.part.type)) d.restore(saved[k]); });
    return true;
  }

  /** The DC solve of operatingPoint: the pseudo-transient with the discrete states held. False when a step fails. */
  private dcSolve(): boolean {
    const S = this.S;
    let dt = Math.min(this._dt, OP_DT), last = this.x.slice(), settled = false, cuts = 0, grow = 10;
    for (let pass = 0; pass < OP_PASSES && !settled; pass++) {
      // a pass that does not converge (a switch closing around a saturated op-amp in a later round) is tried again with
      // an eighth of the step, as a transient step is, at most 12 times; the steps grow by 4 from there instead of 10
      if (this.stepOnce(dt, true)) { if (++cuts > 12) return false; dt /= 8; grow = 4; pass--; continue; }
      let moved = 0;
      for (let k = 0; k < S; k++) moved = Math.max(moved, Math.abs(this.x[k] - last[k]) / (1e-6 + 1e-6 * Math.abs(this.x[k])));
      last.set(this.x);
      settled = dt >= OP_DT && moved <= 1;
      dt = Math.min(dt * grow, OP_DT);
    }
    return true;
  }

  edit(doc: BscDoc): Diag[] {
    // keep node voltages by grid point and device state by part id
    const pointV = new Map<string, number>();
    if (this.topo) for (const [k, n] of this.topo.netOf) pointV.set(k, n < this.N ? this.v[n] : 0);
    const state = new Map<string, any>();
    for (const d of this.devs) state.set(d.id + '|' + d.part.type, d.save());
    const r = this.build(doc, { pointV, state });
    this.startTran();
    return r;
  }

  dt() { return this._dt; }
  /** Fixed step of this engine (the linear matrix is rebuilt for the new step on the next advance). */
  setDt(dt: number) { if (dt > 0) { this._dt = dt; this.hNext = Math.min(this.hNext || dt, this.maxStepNow()); } }
  runnable() { return this.ok; }

  private build(doc0: BscDoc, prev: { pointV: Map<string, number>; state: Map<string, any> } | null): Diag[] {
    // a power flag with a voltage is a source to ground (powerSource.ts): this engine builds from the document with them added
    const doc = withPowerSources(doc0);
    this.doc = doc;
    this._dt = doc.sim && doc.sim.dt && doc.sim.dt > 0 ? doc.sim.dt : 20e-6;
    this.trap = (doc.sim as any)?.method !== 'be';
    const topo = this.topo = buildTopology(doc);
    const diags: Diag[] = [];
    const parts = doc.parts;
    for (const c of powerConflicts(doc0)) {
      diags.push(diag('E_PARAM', `The power flags of net ${c.net} give it two voltages: ${formatFlagVoltage(c.a.v)} at (${c.a.at[0]}, ${c.a.at[1]}) and ${formatFlagVoltage(c.b.v)} at (${c.b.at[0]}, ${c.b.at[1]}).`,
        `Give every flag of ${c.net} the same voltage, or rename one of them.`, [], [c.a.at, c.b.at]));
    }

    // devices
    this.devs = [];
    this.devOfPart = [];
    let N = topo.nNets;
    const unsupported = new Map<string, string[]>();
    const isoSeen = new Set<string>();
    // r_iso / c_iso of a domain: from the first of its symbols that sets each, as bs-engine (circuit.rs mark_iso_barriers)
    const isoVal = (dom: string, k: string) => parts.find(q => q.type === 'gnd' && gndDomain(q.p) === dom && q.p?.[k] != null)?.p?.[k];
    parts.forEach((p, i) => {
      // one symbol per isolated ground domain carries the barrier (unless the domain is wired to the main ground)
      const dom = p.type === 'gnd' ? gndDomain(p.p) : '';
      const C = dom && !isoSeen.has(dom) && topo.pinNets[i][0] !== 0 ? (isoSeen.add(dom), IsoGnd) : DEVICES[p.type];
      if (C === IsoGnd) p = { ...p, p: { ...p.p, r_iso: isoVal(dom, 'r_iso'), c_iso: isoVal(dom, 'c_iso') } };
      if (!C) {
        this.devOfPart.push(null);
        if (p.type !== 'gnd') { const l = unsupported.get(p.type) || []; l.push(p.id); unsupported.set(p.type, l); }
        return;
      }
      const d = new C(p, topo.pinNets[i]);
      const errs = d.init();
      for (const e of errs) diags.push(diag('E_PARAM', e, `Set a valid value for ${p.id} in the inspector.`, [p.id], p.pins.slice(0, 1)));
      for (const e of d.loadDiags) diags.push(diag(e.code, e.message, e.fix, [p.id], [], e.severity || 'error'));
      this.devs.push(d);
      this.devOfPart.push(d);
    });
    for (const [type, ids] of unsupported) {
      // the MCU language (pins by name, PWM, ADC, timers, buses) runs only in the Rust engine: it is not ported to this fallback
      if (type === 'mcu') {
        diags.push(diag('E_MODEL', `The code of ${ids.join(', ')} does not run in the JS live engine: the MCU language runs only in the WASM engine. ${ids.length > 1 ? 'They are' : 'It is'} left open here. If the WASM engine refused the program, fix the error shown with its code first.`,
          'Rebuild ui/src/engine/wasm/pkg with scripts/build-wasm.ps1, or run Simulate in the desktop app.', ids, [], 'warning'));
        continue;
      }
      diags.push(diag('E_MODEL', `The JS live engine has no model for type "${type}" (${ids.join(', ')}), so ${ids.length > 1 ? 'they are' : 'it is'} left open.`,
        'Use the WASM engine or Simulate for this part type.', ids, [], 'warning'));
    }
    // internal nodes then branch rows
    for (const d of this.devs) { d.internal = []; for (let k = 0; k < d.nInternal; k++) d.internal.push(N++); }
    this.N = N;
    let br = N - 1;
    for (const d of this.devs) { if (d.nBranch) { d.br = br; br += d.nBranch; } }
    this.S = br;

    this.precheck(diags);

    const S = this.S;
    this.Alin = new Float64Array(S * S);
    this.A = new Float64Array(S * S);
    this.z = new Float64Array(S);
    this.x = new Float64Array(S);
    this.xPrev = new Float64Array(S);
    this.v = new Float64Array(N);
    this.hasPerStep = this.devs.some(d => d.perStep);
    this.hasNL = this.devs.some(d => d.nl);
    this.hasIter = this.devs.some(d => d.iter || d.nl);
    this.linDirty = true;
    this.factorValid = false;
    this.pinZero = parts.map(p => p.pins.map(() => 0));

    if (prev) {
      for (const [k, n] of topo.netOf) { const pv = prev.pointV.get(k); if (pv !== undefined && n > 0) this.x[n - 1] = pv; }
      for (const d of this.devs) { const s = prev.state.get(d.id + '|' + d.part.type); if (s !== undefined) d.restore(s); }
      for (let i = 1; i < N; i++) this.v[i] = this.x[i - 1];
    }
    this.ok = !diags.some(d => d.severity === 'error');
    return diags;
  }

  private precheck(diags: Diag[]) {
    const { doc, topo } = this;
    const parts = doc.parts;
    const nonGnd = parts.filter(p => p.type !== 'gnd');
    if (nonGnd.length && !topo.hasGround) {
      diags.push(diag('E_NO_GROUND', 'The circuit has no ground part, so no voltage has a reference.', 'Place a ground (G) on the negative side of the main supply.'));
    }
    // unconnected pins (grouped per part)
    const open = new Map<string, { pins: number[]; at: Pt[] }>();
    for (const o of topo.openPins) {
      const e = open.get(o.part) || { pins: [], at: [] };
      e.pins.push(o.pin + 1); e.at.push(o.at); open.set(o.part, e);
    }
    for (const [id, e] of open) {
      diags.push(diag('E_UNCONNECTED_PIN', `${id} pin${e.pins.length > 1 ? 's' : ''} ${e.pins.join(', ')} touch${e.pins.length > 1 ? '' : 'es'} nothing.`,
        `Draw a wire from ${id} pin ${e.pins[0]} to the circuit, or delete ${id}.`, [id], e.at, 'warning'));
    }
    // voltage source short / loop (sources and inductors)
    const par = new Map<number, number>();
    const f = (a: number): number => { while ((par.get(a) ?? a) !== a) a = par.get(a)!; return a; };
    const loopMembers: string[] = [];
    parts.forEach((p, i) => {
      const isV = VSRC_TYPES.has(p.type), isL = p.type === 'ind' || p.type === 'battery';
      if (!isV && !isL) return;
      const [a, b] = topo.pinNets[i];
      if (a === undefined || b === undefined) return;
      if (a === b && isV) {
        diags.push(diag('E_VSRC_SHORT', `${p.id} has both pins on the same net (${describeNet(topo, a)}), so its voltage is shorted.`,
          `Move one end of ${p.id} or remove the wire that shorts it.`, [p.id], p.pins.slice(0, 2)));
        return;
      }
      const ra = f(a), rb = f(b);
      loopMembers.push(p.id);
      if (ra === rb) {
        const others = loopMembers.filter(x => x !== p.id);
        diags.push(diag('E_VSRC_LOOP', `${p.id} closes a loop made only of voltage sources and inductors (with ${others.slice(0, 4).join(', ') || 'itself'}).`,
          `Add a small series resistance (e.g. 10 mΩ) in the loop, or remove ${p.id}.`, [p.id, ...others.slice(0, 4)], p.pins.slice(0, 2)));
      } else par.set(ra, rb);
    });
    // floating nets: union over DC-conducting pin groups
    const fp = new Map<number, number>();
    const ff = (a: number): number => { while ((fp.get(a) ?? a) !== a) a = fp.get(a)!; return a; };
    const fu = (a: number, b: number) => { const ra = ff(a), rb = ff(b); if (ra !== rb) fp.set(ra, rb); };
    const pinCount = new Array(topo.nNets).fill(0);
    parts.forEach((p, i) => {
      topo.pinNets[i].forEach(n => { if (p.type !== 'gnd') pinCount[n]++; });
      for (const g of dcGroups(p)) {
        const nets = g.map(k => (k < 0 ? 0 : topo.pinNets[i][k])).filter(n => n !== undefined);
        for (let k = 1; k < nets.length; k++) fu(nets[0], nets[k]);
      }
    });
    if (topo.hasGround) {
      const reported = new Set<number>();
      const g0 = ff(0);
      for (let n = 1; n < topo.nNets; n++) {
        if (pinCount[n] < 2) continue; // a lone pin is E_UNCONNECTED_PIN
        const r = ff(n);
        if (r === g0 || reported.has(r)) continue;
        reported.add(r);
        const ids = new Set<string>(), at: Pt[] = [];
        parts.forEach((p, i) => topo.pinNets[i].forEach((pn, j) => { if (pn === n) { ids.add(p.id); at.push(p.pins[j]); } }));
        const first = [...ids][0];
        diags.push(diag('E_FLOATING_NET', `${describeNet(topo, n)} has no DC path to ground.`,
          `Add a resistor from this net to ground${first ? ' or connect ' + first + ' to the circuit' : ''}.`, [...ids], at.slice(0, 6)));
      }
    }
    // current source with an open path
    parts.forEach((p, i) => {
      if (!ISRC_TYPES.has(p.type) || p.type === 'vccs') return;
      const [a, b] = topo.pinNets[i];
      if (a === b) return;
      for (const n of [a, b]) {
        if (n !== undefined && pinCount[n] < 2 && n !== 0) {
          diags.push(diag('E_ISRC_OPEN', `${p.id} has no path for its current: pin ${n === a ? 1 : 2} connects to nothing.`,
            `Connect both pins of ${p.id} to the circuit.`, [p.id], p.pins.slice(0, 2)));
          break;
        }
      }
    });
  }

  setParam(id: string, key: string, value: unknown): Diag | null {
    const idx = this.doc.parts.findIndex(p => p.id === id);
    if (idx < 0) return diag('E_PARAM', `No part named ${id} in the circuit.`, 'Check the part id.', [], []);
    const part = this.doc.parts[idx];
    const d = this.devOfPart[idx];
    // keep our doc copy in sync (the editor sends a new doc on topology edits only)
    const np = { ...(part.p || {}), [key]: value };
    const newPart = { ...part, p: np };
    if (key === 'variant') { delete np.variant; (newPart as any).variant = value; }
    this.doc = { ...this.doc, parts: this.doc.parts.map((p, i) => (i === idx ? newPart : p)) };
    // an isolated ground's r_iso / c_iso are its domain's, carried by the domain's first symbol: rebuild (state kept)
    if (part.type === 'gnd') return this.edit(this.doc).find(x => x.severity === 'error') ?? null;
    // a datasheet key of a resistor, capacitor or inductor can switch its model or add nodes and branches: rebuild too
    if ((part.type === 'vcvs' || part.type === 'vccs') && ['vmin', 'vmax', 'imin', 'imax'].includes(key)) return this.edit(this.doc).find(x => x.severity === 'error') ?? null;
    if (PASSIVE_TYPES.has(part.type) && PASSIVE_STRUCT_KEYS.has(key)) return this.edit(this.doc).find(x => x.severity === 'error') ?? null;
    // an op-amp's second pole (pm) or input capacitors (cin) add nodes: rebuild (ics.rs Opamp::update refuses them in place)
    if (part.type === 'opamp' && (key === 'pm' || key === 'cin')) return this.edit(this.doc).find(x => x.severity === 'error') ?? null;
    if (!d) return null;
    if ((key === 'freq' || key === 'period') && typeof value === 'number') (d as unknown as { retune?: (k: string, v: number, t: number) => void }).retune?.(key, value, this.t);
    d.part = newPart;
    const errs = d.init();
    this.linDirty = true;
    this.factorValid = false;
    if (errs.length) return diag('E_PARAM', errs[0], `Set a valid value for ${id}.${key}.`, [id], part.pins.slice(0, 1));
    if (d.loadDiags.length) { const e = d.loadDiags[0]; return diag(e.code, e.message, e.fix, [id], [], e.severity || 'error'); }
    return null;
  }

  private ctx(): Ctx { return { S: this.S, A: this.A, z: this.z, x: this.x, t: this.t, dt: this._dt, trap: this.trap }; }

  private buildLinear(c: Ctx, dt: number) {
    const S = this.S, A = this.Alin;
    A.fill(0);
    const cc: Ctx = { ...c, A, dt };
    for (let r = 0; r < this.N - 1; r++) A[r * S + r] += this.gmin;
    for (const d of this.devs) if (!d.perStep) d.stampA(cc);
    this.linDirty = false;
  }

  /** One step of size dt. Returns null on success or the worst device on Newton failure. `op`: a step of the operating
   *  point (operatingPoint): backward Euler at the present time, which does not move, held parts not accepted. */
  private stepOnce(dt: number, op = false, be = false, locate = false): { dev: Dev | null; singular: number; event?: boolean } | null {
    const S = this.S;
    if (S === 0) { if (!op) this.t += dt; return null; }
    const t = op ? this.t : this.t + dt;
    const trap = op || be ? false : this.trap;
    const c: Ctx = { S, A: this.A, z: this.z, x: this.x, t, dt, trap, dc: op, ms: this._dt, xp: this.xPrev, tp: this.t };
    if (this.linDirty || dt !== (this as any)._linDt || trap !== (this as any)._linTrap) { this.buildLinear(c, dt); (this as any)._linDt = dt; (this as any)._linTrap = trap; this.factorValid = false; }
    this.xPrev.set(this.x);
    // the iteration state of the nonlinear parts (junction voltages): a step that fails starts the next try from where the
    // last accepted step left them, not from the failed iteration's last guess (D14)
    const held = this.hasIter ? this.devs.map(d => (d.iter || d.nl ? d.save() : undefined)) : null;
    const back = () => { this.x.set(this.xPrev); if (held) this.devs.forEach((d, k) => { if (held[k] !== undefined) d.restore(held[k]); }); };
    const buildA = () => {
      this.A.set(this.Alin);
      if (this.hasPerStep) for (const d of this.devs) if (d.perStep) d.stampA(c);
    };
    let baseA: Float64Array | null = null;
    if (!this.hasNL) {
      if (!this.factorValid || this.hasPerStep) {
        buildA();
        if (!this.lu.factor(this.A, S)) return { dev: null, singular: this.lu.failCol };
        this.factorValid = !this.hasPerStep;
      }
    } else {
      buildA();
      baseA = this.A.slice();
    }
    let iter = 0, conv = false, worst: Dev | null = null;
    const maxIter = op ? OP_ITER : MAX_ITER;
    // the two iterates before this solve (engine.rs newton: the damping of a 2-cycle)
    const xg = new Float64Array(S), xold = new Float64Array(S);
    xg.set(this.x);
    for (; iter < maxIter; iter++) {
      xold.set(xg); xg.set(this.x);
      this.z.fill(0);
      if (baseA) {
        this.A.set(baseA);
        for (const d of this.devs) if (d.nl) d.stampNL(c);
        if (!this.lu.factor(this.A, S)) return { dev: null, singular: this.lu.failCol };
      }
      for (const d of this.devs) d.stampZ(c);
      if (baseA) { /* stampNL may add to z before stampZ; both accumulate */ }
      this.lu.solve(this.z, this.x);
      if (!this.hasIter) { conv = true; break; }
      let maxd = 0;
      conv = true;
      for (const d of this.devs) {
        if (!d.iter && !d.nl) continue;
        const ch = d.update(c);
        if (ch > 0) { conv = false; if (ch > maxd) { maxd = ch; worst = d; } }
      }
      if (conv) break;
      // engine.rs newton: a transient solve not converged after 8 iterations that reverses direction is caught in a 2-cycle
      // between two linearisations: take half of the update, which breaks the cycle (the parts take the halved point)
      if (iter >= 8) {
        let rev = 0;
        for (let k = 0; k < S; k++) rev += (this.x[k] - xg[k]) * (xg[k] - xold[k]);
        if (rev < 0) {
          for (let k = 0; k < S; k++) this.x[k] = 0.5 * (this.x[k] + xg[k]);
          for (const d of this.devs) if (d.iter || d.nl) d.update(c);
        }
      }
    }
    this.iters = iter + 1;
    if (!conv) { back(); return { dev: worst, singular: -1 }; }
    for (let k = 0; k < S; k++) if (!isFinite(this.x[k])) { back(); return { dev: worst, singular: -1 }; }
    // engine.rs step: a part whose discrete state this solution changes cuts the step (to EVENT_TOL), so the change
    // happens at the crossing, not up to a whole step after it
    if (locate && dt > EVENT_TOL && this.devs.some(d => d.event(c))) { back(); return { dev: null, singular: -1, event: true }; }
    this.t = t;
    for (const d of this.devs) {
      if (op && (OP_HOLD.has(d.part.type) || DISCRETE.has(d.part.type))) continue;
      if (op && OP_NO_EDGE.has(d.part.type)) {
        // the clock level is taken, no edge acted on: the stored bit and the outputs stay
        const s = d.save(); d.accept(c); d.restore({ ...s, lastClk: (d.save() as { lastClk: boolean }).lastClk });
      } else d.accept(c);
      if (!op) this.heat(d, c);
      if (d.matrixChanged) { d.matrixChanged = false; if (!d.perStep) this.linDirty = true; this.factorValid = false; }
    }
    for (let i = 1; i < this.N; i++) this.v[i] = this.x[i - 1];
    return null;
  }

  /** Junction self-heating of the parts this engine gives a temperature (reg, vref, op-amp): Tj = Ta + P Rth, with the time
   *  constant Rth Cth, moved once per accepted step (one step behind the power, where the Rust engine iterates it inside the
   *  step). The semiconductors have no temperature model here, so they do not heat (docs/DEVICES.md, Junction self-heating). */
  private heat(d: Dev, c: Ctx) {
    const sp = d.part.p ?? {};
    if (d.part.type !== 'reg' && d.part.type !== 'vref' && d.part.type !== 'opamp') return;
    const ja = Number(sp.rth_ja), rth = ja > 0 ? ja : (Number(sp.rth_jc) > 0 ? Number(sp.rth_jc) : 0) + (Number(sp.rth_ca) > 0 ? Number(sp.rth_ca) : 0);
    if (!(rth > 0) || !isFinite(rth)) return;
    const ta = sp.tamb !== undefined && sp.tamb !== '' ? Number(sp.tamb) : sp.temp !== undefined && sp.temp !== '' ? Number(sp.temp) : 25; // these three default to temp 25 C (devices.ts)
    const cth = Number(sp.cth) > 0 ? Number(sp.cth) : 0;
    let pw = 0;
    d.n.forEach((n, k) => { pw += nv(c, n) * (d.pinI[k] ?? 0); });
    const tinf = Math.min(400, ta + Math.max(0, pw) * rth);
    const h = d as Dev & { tj?: number };
    const prev = h.tj ?? ta;
    const tj = cth > 0 ? tinf + (prev - tinf) * Math.exp(-this._dt / (rth * cth)) : tinf;
    h.tj = tj;
    if (Math.abs(tj - (d.p.temp ?? 25)) > 1e-9) { d.p.temp = tj; d.matrixChanged = true; }
  }

  advance(simSec: number, maxMs: number): AdvanceReport {
    const t0 = performance.now();
    const rep: AdvanceReport = { steps: 0, simTime: 0, wallMs: 0, diags: [] };
    if (!this.ok) { rep.halted = true; return rep; }
    const dt = this._dt;
    // whole live steps, as before (the caller carries the remainder); the last step may end past them, as live.rs advance
    // steps while t is short of the target (after an event the steps are shorter and do not land on the live step grid)
    const n = Math.floor(simSec / dt + 1e-9);
    const tStart = this.t, target = tStart + n * dt;
    let k = 0;
    while (target - this.t > 1e-9 * dt) {
      const r = this.step();
      if (r === 'restart') continue;
      if (r) {
        rep.diags.push(this.failDiag(r.f, r.h));
        this.ok = false;
        rep.halted = true;
        break;
      }
      rep.steps++;
      if (this.onStep) this.onStep();
      let fatal = false;
      for (const d of this.devs) if (d.fatal) {
        rep.diags.push(diag(d.fatal.code, d.fatal.message, d.fatal.fix, [d.id], [], 'error', this.t));
        d.fatal = null; fatal = true;
      }
      if (fatal) { this.ok = false; rep.halted = true; break; }
      for (const d of this.devs) if (d.events.length) {
        for (const e of d.events) rep.diags.push(diag('W_EVENT', e, `Replace ${d.id} or reduce the current.`, [d.id], d.part.pins.slice(0, 1), 'warning', this.t));
        d.events.length = 0;
      }
      if ((++k & 15) === 15 && performance.now() - t0 > maxMs) break;
    }
    rep.simTime = this.t - tStart;
    rep.wallMs = performance.now() - t0;
    return rep;
  }

  /** One accepted step, as engine.rs step: land exactly on the next breakpoint (or split the gap before it in two), cut a
   *  step that sees a discrete state change to EVENT_TOL, and halve one that does not converge (backward Euler) down to
   *  HALVE_MIN of the live step. After a state change the integration restarts: two backward-Euler steps from
   *  max(h, EVENT_TOL) (at most a tenth of the way to the next breakpoint), the first of them keeping its size; after a
   *  breakpoint one backward-Euler step of at most a tenth of min(step before it, gap to the next); else the step doubles
   *  up to the max step (this engine has no truncation check, the max step is its accuracy). */
  private step(): { f: { dev: Dev | null; singular: number }; h: number } | 'restart' | null {
    const ms = this.maxStepNow();
    let h = Math.min(this.hNext > 0 ? this.hNext : ms, ms);
    const bp = this.nextBp();
    let hitBp = false;
    if (isFinite(bp) && this.t + h >= bp - 1e-15 * (1 + Math.abs(bp))) { this.saveDelta = h; h = bp - this.t; hitBp = true; }
    else if (isFinite(bp) && this.t + 2 * h > bp) h = 0.5 * (bp - this.t);
    const hMin = Math.max(1e-15, this._dt * HALVE_MIN);
    let be = this.beLeft > 0, last: { dev: Dev | null; singular: number } | null = null;
    for (;;) {
      const r = this.stepOnce(h, false, be, true);
      if (!r) break;
      if (r.event) { h = Math.max(h * 0.3, EVENT_TOL * 0.5); hitBp = false; continue; }
      last = r;
      h /= 2; hitBp = false; be = true;
      if (h < hMin) {
        // too near singular for 1 pS on the very first step: start again with 1 nS (fresh devices: the failed tries left theirs)
        if (r.singular >= 0 && this.gmin < GMIN_SAFE && this.t === 0) { this.load(this.doc); this.gmin = GMIN_SAFE; this.linDirty = true; return 'restart'; }
        return { f: last, h: this._dt };
      }
    }
    if (hitBp) this.t = bp;
    let changed = false;
    for (const d of this.devs) if (d.changed) { d.changed = false; changed = true; }
    let hn = this.keepH ? h : 2 * h;
    this.keepH = false;
    if (this.beLeft > 0) this.beLeft--;
    if (hitBp) {
      const nb = this.nextBp(), gap = isFinite(nb) ? nb - this.t : Infinity;
      hn = Math.min(hn, 0.1 * Math.min(this.saveDelta, gap));
      this.beLeft = Math.max(this.beLeft, 1);
    }
    if (changed) {
      const nb = this.nextBp();
      hn = Math.min(hn, Math.max(h, EVENT_TOL));
      hn = Math.max(Math.min(hn, 0.1 * (nb - this.t)), Math.min(EVENT_TOL, nb - this.t));
      this.beLeft = 2;
      this.keepH = true;
    }
    this.hNext = Math.max(Math.min(hn, ms), 1e-18);
    return null;
  }

  private failDiag(f: { dev: Dev | null; singular: number }, dt: number): Diag {
    const tt = this.t;
    if (f.singular >= 0) {
      const c = f.singular;
      if (c < this.topo.nNets - 1) {
        const net = c + 1;
        const ids = new Set<string>(), at: Pt[] = [];
        this.doc.parts.forEach((p, i) => this.topo.pinNets[i].forEach((pn, j) => { if (pn === net) { ids.add(p.id); at.push(p.pins[j]); } }));
        return diag('E_SINGULAR', `The matrix is singular at ${describeNet(this.topo, net)}: its voltage is not defined.`,
          'Give this net a DC path to ground, or remove the loop of ideal sources around it.', [...ids], at, 'error', tt);
      }
      const d = this.devs.find(d => d.br >= 0 && c >= d.br && c < d.br + d.nBranch) || null;
      return diag('E_SINGULAR', `The matrix is singular at the branch of ${d ? d.id : 'a source'}: its current is not defined.`,
        `Check ${d ? d.id : 'the source'} for a loop of voltage sources or inductors.`, d ? [d.id] : [], d ? d.part.pins.slice(0, 2) : [], 'error', tt);
    }
    const d = f.dev;
    const c = this.ctx();
    const fmt = (s: number) => (s >= 1e-3 ? (s * 1e3).toPrecision(3) + ' ms' : s >= 1e-6 ? (s * 1e6).toPrecision(3) + ' µs' : (s * 1e9).toPrecision(3) + ' ns');
    return diag('E_NEWTON', `Newton did not converge at t = ${fmt(tt)} (step ${fmt(dt)}, halved to ${fmt(Math.max(1e-15, dt * HALVE_MIN))}): ${d ? d.id + ' changed most (' + d.nlDesc(c) + ')' : 'no device settled'}.`,
      d ? `Add series resistance to ${d.id}, check its parameters, or reduce the timestep.` : 'Reduce the timestep.', d ? [d.id] : [], d ? d.part.pins.slice() : [], 'error', tt);
  }

  frame(): Frame {
    const pinI = this.devOfPart.map((d, i) => (d ? d.pinI : this.pinZero[i]));
    const extra: Record<string, Record<string, number>> = {};
    for (const d of this.devs) { const e = d.extra(), tj = (d as { tj?: number }).tj; if (e || tj !== undefined) extra[d.id] = { ...(e ?? {}), ...(tj !== undefined ? { tj } : {}) }; }
    return { t: this.t, nodeV: this.v, pinI, netOfPoint: this.topo ? this.topo.netOf : new Map(), extra };
  }
}

export { pkey };
