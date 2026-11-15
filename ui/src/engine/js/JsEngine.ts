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
/** Parts whose accepted step moves time-driven state (a script's clock, a PWM ramp, a fuse's heat, a 555's latch): at the
 *  operating point they keep their starting state, as the Rust engine's DC solve keeps them. */
const OP_HOLD = new Set(['ctrl', 'pwmgen', 'fuse', 'timer555']);
/** Edge-triggered logic: settles at the operating point without clock edges (logic.rs: no clock events at DC). */
const OP_NO_EDGE = new Set(['dff', 'jkff', 'tff', 'counter4']);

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

  load(doc: BscDoc): Diag[] {
    this.t = 0;
    this.gmin = GMIN;
    const diags = this.build(doc, null);
    // the WASM engine starts at the DC operating point unless the circuit starts at rest or gives a capacitor or
    // inductor an initial value (live.rs Live::new, analysis.rs needs_uic): so does this one
    const rest = (doc.sim as any)?.start === 'rest' || doc.parts.some(p => (p.type === 'cap' || p.type === 'ind') && p.p?.ic != null);
    if (this.ok && !rest && !this.operatingPoint()) {
      diags.push(diag('W_OP', 'The JS live engine found no operating point, so this circuit starts with every node at 0 V.',
        'Use the WASM engine or Simulate for the starting values.', [], [], 'warning', 0));
    }
    return diags;
  }

  /** DC operating point at t = 0 (D13; before, every node started at 0 V): a pseudo-transient of backward-Euler steps
   *  from the live step growing tenfold to OP_DT, then at OP_DT until the solution stops moving. Gives false (and leaves
   *  the engine as built) when a step does not converge. */
  private operatingPoint(): boolean {
    const S = this.S;
    if (S === 0) return true;
    const saved = this.devs.map(d => d.save());
    const x0 = this.x.slice();
    let dt = Math.min(this._dt, OP_DT), last = this.x.slice(), ok = true, settled = false;
    for (let pass = 0; pass < OP_PASSES && !settled; pass++) {
      if (this.stepOnce(dt, true)) { ok = false; break; }
      let moved = 0;
      for (let k = 0; k < S; k++) moved = Math.max(moved, Math.abs(this.x[k] - last[k]) / (1e-6 + 1e-6 * Math.abs(this.x[k])));
      last.set(this.x);
      settled = dt >= OP_DT && moved <= 1;
      dt = Math.min(dt * 10, OP_DT);
    }
    this.linDirty = true;
    this.factorValid = false;
    if (!ok) {
      this.x.set(x0);
      this.devs.forEach((d, k) => d.restore(saved[k]));
      for (let i = 1; i < this.N; i++) this.v[i] = this.x[i - 1];
      return false;
    }
    // held parts keep their starting state (their iteration state from the solves stays: it matches the voltages)
    this.devs.forEach((d, k) => { if (OP_HOLD.has(d.part.type)) d.restore(saved[k]); });
    return true;
  }

  edit(doc: BscDoc): Diag[] {
    // keep node voltages by grid point and device state by part id
    const pointV = new Map<string, number>();
    if (this.topo) for (const [k, n] of this.topo.netOf) pointV.set(k, n < this.N ? this.v[n] : 0);
    const state = new Map<string, any>();
    for (const d of this.devs) state.set(d.id + '|' + d.part.type, d.save());
    return this.build(doc, { pointV, state });
  }

  dt() { return this._dt; }
  /** Fixed step of this engine (the linear matrix is rebuilt for the new step on the next advance). */
  setDt(dt: number) { if (dt > 0) this._dt = dt; }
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
  private stepOnce(dt: number, op = false): { dev: Dev | null; singular: number } | null {
    const S = this.S;
    if (S === 0) { if (!op) this.t += dt; return null; }
    const t = op ? this.t : this.t + dt;
    const trap = op ? false : this.trap;
    const c: Ctx = { S, A: this.A, z: this.z, x: this.x, t, dt, trap };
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
    for (; iter < maxIter; iter++) {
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
    }
    this.iters = iter + 1;
    if (!conv) { back(); return { dev: worst, singular: -1 }; }
    for (let k = 0; k < S; k++) if (!isFinite(this.x[k])) { back(); return { dev: worst, singular: -1 }; }
    this.t = t;
    for (const d of this.devs) {
      if (op && OP_HOLD.has(d.part.type)) continue;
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
    const n = Math.floor(simSec / dt + 1e-9);
    const tStart = this.t;
    // NB: stampNL writes z before stampZ in the loop above? No: z is cleared, then stampNL (matrix + z), then stampZ.
    for (let k = 0; k < n; k++) {
      const fail = this.stepOnce(dt);
      if (fail) {
        // the step in shorter pieces, down to dt / 2^12 (or 1e-15 s): a piece that fails is halved, one that works is kept
        // and the next may be twice as long, until the whole step is covered. (Before, two half steps were tried and on a
        // failure of the second the time was put back but the first one's accepted state was kept, so the retries started
        // from a state that did not match the time: the BJT astable and Schmitt trigger halted with E_NEWTON, D14.)
        let ok = true, sub = dt / 2, f2 = fail;
        const tEnd = this.t + dt, hMin = Math.max(1e-15, dt * HALVE_MIN);
        while (tEnd - this.t > 1e-9 * dt) {
          const h = Math.min(sub, tEnd - this.t);
          const r = this.stepOnce(h);
          if (r) { f2 = r; sub = h / 2; if (sub < hMin) { ok = false; break; } continue; }
          sub = Math.min(2 * h, dt);
        }
        // too near singular for 1 pS on the very first step: start again with 1 nS (fresh devices: the failed tries left theirs)
        if (!ok && f2.singular >= 0 && this.gmin < GMIN_SAFE && this.t === 0) { this.load(this.doc); this.gmin = GMIN_SAFE; this.linDirty = true; k--; continue; }
        if (!ok) {
          rep.diags.push(this.failDiag(f2, dt));
          this.ok = false;
          rep.halted = true;
          break;
        }
        this.linDirty = true; // dt changed during halving
      }
      rep.steps++;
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
      if ((k & 15) === 15 && performance.now() - t0 > maxMs) break;
    }
    rep.simTime = this.t - tStart;
    rep.wallMs = performance.now() - t0;
    return rep;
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
