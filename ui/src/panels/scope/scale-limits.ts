// Hand-set y limits of a plot, per unit (a scope's volts and amps have separate axes). A side left empty follows the
// auto scale, so a spike can be cut off at the top alone. Pure, no app state.
import { parseEng } from '../../engine/format';

type Range = [number, number];
/** [min, max] by unit; null: that side follows the auto scale. */
export type Limits = Record<string, [number | null, number | null]>;

/** The number in a limit field ("-5", "500m", "2.5 V", "500 mV"): null when empty, NaN when it is not a number. */
export function parseLimit(text: string): number | null {
  const t = text.replace(/[⁠ \s]/g, '').replace(/−/g, '-').replace(/[VvAaWwΩ]$/, '');
  if (!text.trim()) return null;
  const v = parseEng(t);
  return isFinite(v) ? v : NaN;
}

/** The axis range from limits and the auto range. A side set by hand wins; if that leaves the auto side on the wrong side
 *  of it (all of the trace is above a typed maximum), the auto side moves to give the axis a height. */
export function limitedRange(auto: Range | null | undefined, lim: [number | null, number | null] | undefined): Range | undefined {
  if (!lim || (lim[0] === null && lim[1] === null)) return auto ?? undefined;
  const [a, b] = lim;
  if (a !== null && b !== null) return b > a ? [a, b] : auto ?? undefined;
  if (a !== null) { const hi = auto?.[1]; return [a, hi !== undefined && hi > a ? hi : a + (Math.abs(a) || 1)]; }
  const lo = auto?.[0];
  return [lo !== undefined && lo < b! ? lo : b! - (Math.abs(b!) || 1), b!];
}

/** Whether the auto range is needed at all (both sides set: no need to scan the traces). */
export const needsAuto = (lim: [number | null, number | null] | undefined) => !lim || lim[0] === null || lim[1] === null;
