// The transient's maximum step when the setup leaves it on Auto: chosen from the circuit, with the reason in words.
// Pure (no state, no DOM) so ui/tests/auto-step.test.mjs can check the rule.
//
// Why: a fixed default misses one circuit or the other. 1 us (the setup's old default) put 1 point in a period of a
// 1 MHz Colpitts oscillator (it read 4.6 % slow) and 400 000 steps into a 14 Hz astable that 4 000 steps resolve as
// well; stop / 1000 (the command line's default) left a relaxation oscillator sitting still and a Wien bridge 0.7 %
// slow. The step is the smallest of:
//   - a period of a source (sine, square, pulse, function generator, a block's switching frequency) / 50
//   - an RC time constant / 20, an LC period / 50 (parts sharing a net that moves) and the L / R of a series pair
//   - the stop time / 1000 (a smooth plot when nothing in the circuit sets a time scale)
// and it is rounded down to a short number (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 of a decade). Time constants are guesses
// from neighbouring parts, so they never ask for more than 50 000 steps over the stop time; a source's own period is
// what the circuit is driven at and goes down to stop / 10 000 000 (the pre-run notice then says the run is long).
import { eng } from '../../shell/format';

/** A part as the rule sees it: its type, parameters and the net of each pin (0 = ground). */
export interface StepPart { id: string; type: string; p?: Record<string, unknown>; nets: number[] }

export interface AutoStep {
  /** the maximum step (s) */
  value: number;
  /** what set it, as the setup shows it: "20 points per period of V2's 100 kHz source" */
  reason: string;
  /** the part (or parts) that set it, empty for the stop time */
  parts: string[];
  kind: 'source' | 'rc' | 'rl' | 'lc' | 'stop';
  /** the time constants asked for more steps than the limit: the value is the limit */
  limited?: boolean;
}

export const PTS_PER_SOURCE_PERIOD = 50;
export const PTS_PER_TIME_CONSTANT = 20;
export const PTS_PER_LC_PERIOD = 50;
export const PTS_PER_RUN = 1000;
export const MAX_GUESSED_STEPS = 50_000;
export const MAX_SOURCE_STEPS = 10_000_000;

/** Frequencies of the sources and blocks that set one when the part leaves it at its default (docs/DEVICES.md). */
const DEFAULT_FREQ: Record<string, number> = { vsin: 50, isin: 50, vsquare: 1e3, vfunc: 1e3, ifunc: 1e3, pwmgen: 1e5 };
/** Voltage sources whose second pin on a fixed net fixes the first (a cap across a DC supply never moves). */
const DC_SOURCE = new Set(['vdc', 'battery']);

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
  return NaN;
}
const pos = (x: number) => isFinite(x) && x > 0;

const SOURCES = new Set(['vsin', 'isin', 'vpulse', 'vsquare', 'vfunc', 'ifunc']);

/** The time scale a source or block drives the circuit at: its period, or for a narrow pulse (a PWM at a small duty)
 *  twice the short part of the period (at least period / 50). Null when the part sets none. */
export function sourceScale(part: StepPart): { s: number; pulse: boolean } | null {
  const p = part.p ?? {};
  let period: number, short = NaN;
  if (part.type === 'vpulse') {
    const per = num(p.period), w = num(p.width);
    period = pos(per) ? per : 1e-5;
    short = pos(w) ? Math.min(w, period - w) : NaN;
  } else {
    let f = num(p.freq);
    if (!pos(f)) f = num(p.fsw);
    if (!pos(f)) f = DEFAULT_FREQ[part.type] ?? NaN;
    if (!pos(f)) return null;
    period = 1 / f;
    const duty = num(p.duty);
    if ((part.type === 'vsquare' || part.type === 'vfunc' || part.type === 'ifunc') && pos(duty) && duty < 1) short = Math.min(duty, 1 - duty) * period;
  }
  if (pos(short) && short < period / 4) return { s: Math.max(2 * short, period / 50), pulse: true };
  return { s: period, pulse: false };
}

/** Nets that never move: ground and the far side of DC supplies tied to it (repeated through stacked supplies). */
export function fixedNets(parts: StepPart[]): Set<number> {
  const fixed = new Set<number>([0]);
  for (let grew = true; grew;) {
    grew = false;
    for (const q of parts) {
      if (!DC_SOURCE.has(q.type) || q.nets.length < 2) continue;
      const [a, b] = q.nets;
      if (fixed.has(a) && !fixed.has(b)) { fixed.add(b); grew = true; }
      else if (fixed.has(b) && !fixed.has(a)) { fixed.add(a); grew = true; }
    }
  }
  return fixed;
}

/** Round down to 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten. */
export function niceDown(x: number): number {
  if (!pos(x)) return x;
  const e = Math.floor(Math.log10(x)), m = x / Math.pow(10, e);
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  let k = 0;
  while (k + 1 < steps.length && steps[k + 1] <= m * (1 + 1e-9)) k++;
  return Number((steps[k] * Math.pow(10, e)).toPrecision(3));
}

const t = (s: number) => eng(s, 's').replace(/[⁠]/g, '');
const hz = (f: number) => eng(f, 'Hz').replace(/[⁠]/g, '');

interface Cand { step: number; kind: AutoStep['kind']; parts: string[]; reason: string }

/** The Auto maximum step for a transient to `stop` seconds of these parts, or null for a stop time that is no time. */
export function autoMaxStep(parts: StepPart[], stop: number): AutoStep | null {
  if (!pos(stop) || !isFinite(stop)) return null;
  const cands: Cand[] = [];
  // sources and blocks that set a frequency
  for (const q of parts) {
    const sc = sourceScale(q);
    if (!sc || !pos(sc.s)) continue;
    const what = SOURCES.has(q.type) ? 'source' : 'frequency';
    cands.push({
      step: sc.s / PTS_PER_SOURCE_PERIOD, kind: 'source', parts: [q.id],
      reason: sc.pulse ? `${PTS_PER_SOURCE_PERIOD} points per ${t(sc.s)} of ${q.id}'s narrow pulse` : `${PTS_PER_SOURCE_PERIOD} points per period of ${q.id}'s ${hz(1 / sc.s)} ${what}`,
    });
  }
  // time constants of the passive parts that share a net which moves
  const fixed = fixedNets(parts);
  const onNet = new Map<number, StepPart[]>();
  for (const q of parts) for (const n of new Set(q.nets)) { if (fixed.has(n)) continue; let l = onNet.get(n); if (!l) onNet.set(n, l = []); l.push(q); }
  const neighbours = (q: StepPart, type: string) => {
    const out = new Map<string, StepPart>();
    for (const n of new Set(q.nets)) for (const o of onNet.get(n) ?? []) if (o.type === type && o !== q) out.set(o.id, o);
    return [...out.values()];
  };
  const value = (q: StepPart, key: string, def: number) => { const v = num(q.p?.[key]); return pos(v) ? v : def; };
  for (const c of parts) {
    if (c.type !== 'cap' || c.nets.every(n => fixed.has(n))) continue;
    const C = value(c, 'c', 1e-6);
    for (const r of neighbours(c, 'res')) {
      const tau = value(r, 'r', 1000) * C;
      cands.push({ step: tau / PTS_PER_TIME_CONSTANT, kind: 'rc', parts: [c.id, r.id], reason: `${PTS_PER_TIME_CONSTANT} points per time constant of ${c.id} and ${r.id} (${t(tau)})` });
    }
    for (const l of neighbours(c, 'ind')) {
      const per = 2 * Math.PI * Math.sqrt(value(l, 'l', 1e-3) * C);
      cands.push({ step: per / PTS_PER_LC_PERIOD, kind: 'lc', parts: [l.id, c.id], reason: `${PTS_PER_LC_PERIOD} points per period of ${l.id} with ${c.id} (${hz(1 / per)})` });
    }
  }
  // L / R only for a resistor in series with the inductor (a net with just the two): a resistor that merely shares a
  // node (a bias resistor beside an RF choke) is no time constant of it
  for (const l of parts) {
    if (l.type !== 'ind' || l.nets.every(n => fixed.has(n))) continue;
    const L = value(l, 'l', 1e-3);
    for (const n of new Set(l.nets)) {
      const on = onNet.get(n) ?? [];
      const r = on.length === 2 ? on.find(o => o !== l && o.type === 'res') : undefined;
      if (!r) continue;
      const tau = L / value(r, 'r', 1000);
      cands.push({ step: tau / PTS_PER_TIME_CONSTANT, kind: 'rl', parts: [l.id, r.id], reason: `${PTS_PER_TIME_CONSTANT} points per time constant of ${l.id} and ${r.id} (${t(tau)})` });
    }
  }
  let best: Cand = { step: stop / PTS_PER_RUN, kind: 'stop', parts: [], reason: `${PTS_PER_RUN} points over the stop time: no source or time constant in the circuit is faster` };
  let limited = false;
  for (const c of cands) {
    const floor = c.kind === 'source' ? stop / MAX_SOURCE_STEPS : stop / MAX_GUESSED_STEPS;
    const s = Math.max(c.step, floor);
    // (a tie goes to the part: its reason says more than the stop time)
    if (s < best.step * (1 + 1e-9) && (s < best.step * (1 - 1e-9) || best.kind === 'stop')) { best = { ...c, step: s }; limited = s > c.step; }
  }
  const out: AutoStep = { value: niceDown(best.step), reason: best.reason, parts: best.parts, kind: best.kind };
  if (limited) { out.limited = true; out.reason += `, limited to ${(best.kind === 'source' ? MAX_SOURCE_STEPS : MAX_GUESSED_STEPS).toLocaleString('en-US')} steps over the stop time`; }
  return out;
}

/** The setup text that means Auto: empty or "auto". */
export function isAutoText(text: string | undefined): boolean {
  const s = (text ?? '').trim().toLowerCase();
  return s === '' || s === 'auto';
}
