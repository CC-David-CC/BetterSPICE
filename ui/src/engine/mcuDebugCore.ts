// The MCU debugger in the live core (engine/live/core.ts, in the worker): passes commands to the engine (Live::debug),
// keeps which MCUs are armed and which one holds the circuit, and runs Step across a wait as fast as the engine goes.
// With no MCU armed the core's loop pays one size test per advance chunk.
import type { BscDoc, LiveEngine } from './types';
import type { DbgCmd, DbgMsg, DbgState } from './mcuDebugTypes';

/** A Step that has not reached the next statement after this much wall time stops running the circuit fast. */
const STEP_WALL_MS = 4000;

interface DbgApi { debug(part: string, cmd: DbgCmd): DbgState; debugHalted(): string }
function api(e: LiveEngine): DbgApi | null {
  const x = e as unknown as Partial<DbgApi> & { hasDebug?: () => boolean };
  return typeof x.debug === 'function' && typeof x.debugHalted === 'function' && x.hasDebug?.() !== false ? (x as DbgApi) : null;
}

export class McuDebugCore {
  /** MCUs with breakpoints or a pause / step waiting: the core asks the engine after every advance chunk */
  armed = new Set<string>();
  /** the MCU whose program holds the circuit (the core does not advance) */
  halted: string | null = null;
  /** Step across a wait: the MCU, and when it started */
  fast: string | null = null;
  private fastSince = 0;

  private track(part: string, st: DbgState | null) { if (st?.armed) this.armed.add(part); else this.armed.delete(part); }
  private state(a: DbgApi, part: string): DbgState | null { try { return a.debug(part, { op: 'state' }); } catch { return null; } }

  /** After a load or an edit: the breakpoints of every MCU from the document (a rebuilt part starts without them).
   *  Returns a message for an MCU that no longer holds the circuit (its program was rebuilt). */
  apply(e: LiveEngine, doc: BscDoc): DbgMsg[] {
    const was = this.halted;
    this.armed.clear(); this.halted = null; this.fast = null;
    const a = api(e);
    if (!a) return [];
    for (const p of doc.parts) {
      const bps = (p as { breakpoints?: unknown }).breakpoints;
      if (p.type !== 'mcu' || !Array.isArray(bps) || !bps.length) continue;
      try { this.track(p.id, a.debug(p.id, { op: 'bp', lines: bps.filter(n => typeof n === 'number') })); } catch { /* a Rhai program, or the part did not load */ }
    }
    const h = a.debugHalted();
    if (h) { this.halted = h; this.armed.add(h); }
    return was && was !== h ? [{ t: 'debug', part: was, state: this.state(a, was) }] : [];
  }

  /** A command from the Code tab; the first message answers it (id), more follow for another MCU that stopped. */
  command(e: LiveEngine, part: string, cmd: DbgCmd, id: number): DbgMsg[] {
    const a = api(e);
    if (!a) return [{ t: 'debug', id, part, state: null, note: 'error', error: 'This live engine has no debugger. The MCU debugger needs the WASM engine.' }];
    const out: DbgMsg[] = [];
    const go = cmd.op === 'step' || cmd.op === 'cont' || cmd.op === 'pause' || cmd.op === 'off';
    // another MCU holds the circuit: it carries on first (its breakpoints stay)
    if (go && this.halted && this.halted !== part) {
      const other = this.halted;
      try { const so = a.debug(other, { op: 'cont' }); this.track(other, so); out.push({ t: 'debug', part: other, state: so }); } catch { /* gone */ }
      this.halted = null;
    }
    let st: DbgState;
    try { st = a.debug(part, cmd); } catch (err) {
      const msg = (err as { diags?: { message?: string }[] })?.diags?.[0]?.message ?? (err instanceof Error ? err.message : String(err));
      return [...out, { t: 'debug', id, part, state: null, note: 'error', error: msg }];
    }
    this.track(part, st);
    if (cmd.op === 'state') return [{ t: 'debug', id, part, state: st }];
    const before = this.halted;
    this.halted = a.debugHalted() || null;
    if (cmd.op === 'cont' || cmd.op === 'off' || this.halted) this.fast = null;
    if (cmd.op === 'step' && !this.halted) { this.fast = part; this.fastSince = performance.now(); }
    out.push({ t: 'debug', id, part, state: st, halt: !!st.halted && go, stepping: this.fast === part });
    // the rest of the instant stopped another MCU
    if (this.halted && this.halted !== part && this.halted !== before) out.push({ t: 'debug', part: this.halted, state: this.state(a, this.halted), halt: true });
    return out;
  }

  /** Before the core advances (Play, the toolbar step): the halted program carries on. False when the same instant
   *  stopped a program again (the message says where). */
  resume(e: LiveEngine, post: (m: DbgMsg) => void): boolean {
    const a = api(e), h = this.halted;
    if (!a || !h) { this.halted = null; return true; }
    try { this.track(h, a.debug(h, { op: 'cont' })); } catch { /* gone */ }
    this.halted = a.debugHalted() || null;
    if (this.halted) { post({ t: 'debug', part: this.halted, state: this.state(a, this.halted), halt: true }); return false; }
    post({ t: 'debug', part: h, state: this.state(a, h) });
    return true;
  }

  /** After an advance chunk: a program that stopped (the core stops advancing), or a Step that ran out of time. */
  poll(e: LiveEngine): DbgMsg | null {
    const a = api(e);
    if (!a) return null;
    const h = a.debugHalted();
    if (h) {
      this.halted = h; this.fast = null;
      return { t: 'debug', part: h, state: this.state(a, h), halt: true };
    }
    if (this.fast && performance.now() - this.fastSince > STEP_WALL_MS) {
      const p = this.fast;
      this.fast = null;
      return { t: 'debug', part: p, state: this.state(a, p), note: 'none' };
    }
    return null;
  }

  /** The circuit is gone (load of another document, park): nothing is armed. */
  clear() { this.armed.clear(); this.halted = null; this.fast = null; }
}
