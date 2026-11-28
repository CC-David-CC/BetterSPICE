// Duty cycle of the pulse and square sources, in one place: the high time at the 50 % level over the period, as the
// square sources (vsquare, vfunc / ifunc square: funcgen.ts, sourcewave.ts squareShape), the duty measurement and the
// scope's Duty column read it. A pulse source (vpulse) has its width between the edges instead, so its duty is
// (width + (rise + fall) / 2) / period, and a duty typed for it sets the width (the period and edges stay).
// Pure: ui/tests/duty.test.mjs checks it.
import { funcWaveOf } from './funcgen';
import { partNum } from './format';

/** a value as the engines read it ("10u" in a file is 10 µs) */
const num = (v: unknown, d: number) => partNum(v, d);

export interface PulseTiming { period: number; width: number; rise: number; fall: number }

/** The vpulse timing as the engines run it (sourcewave.ts: period at least 1 fs, edges at least 1 ps, width at least 0). */
export function pulseTiming(p: Record<string, unknown> = {}): PulseTiming {
  return { period: Math.max(1e-15, num(p.period, 1e-5)), width: Math.max(0, num(p.width, 5e-6)), rise: Math.max(1e-12, num(p.rise, 1e-9)), fall: Math.max(1e-12, num(p.fall, 1e-9)) };
}

/** Duty (0-1) of a vpulse and the range a typed duty may take: from width 0 to the width that leaves only the edges. */
export function pulseDuty(p: Record<string, unknown> = {}): { duty: number; min: number; max: number } {
  const t = pulseTiming(p), e = (t.rise + t.fall) / 2;
  return { duty: (t.width + e) / t.period, min: Math.min(1, e / t.period), max: Math.max(0, (t.period - e) / t.period) };
}

/** The width that gives `duty` (0-1) with the pulse's period and edges, inside the range of pulseDuty. */
export function pulseWidthFor(p: Record<string, unknown>, duty: number): number {
  const t = pulseTiming(p);
  return Math.min(Math.max(0, duty * t.period - (t.rise + t.fall) / 2), Math.max(0, t.period - t.rise - t.fall));
}

/** "50 %", "12.5 %": a duty (0-1) as the readouts show it, one decimal at most. */
export function dutyText(d: number): string {
  return isFinite(d) ? `${Math.round(d * 1000) / 10} %` : '–';
}

/** The duty of a square or pulse source (0-1), or NaN when the part has none (a sine, a DC source). */
export function sourceDuty(type: string, variant: string | undefined, p: Record<string, unknown> = {}): number {
  if (type === 'vpulse') return pulseDuty(p).duty;
  if (type === 'vsquare') return Math.min(1, Math.max(0, num(p.duty, 0.5)));
  if (type === 'vfunc' || type === 'ifunc') {
    return funcWaveOf(p as Record<string, any>, variant) === 'square' ? Math.min(1, Math.max(0, num(p.duty, 0.5))) : NaN;
  }
  return NaN;
}
