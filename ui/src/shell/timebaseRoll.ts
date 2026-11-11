// Timebase arithmetic (pure: Timebase.tsx and its test). The slider spans 1 ... 1000 of one unit, and a drag past either
// end rolls on into the next unit (1000 ns, then 1.1 µs ...) or the previous one (1 µs, then 900 ns ...).

/** Timebase (simulated seconds per real second): 1 ps/s ... 10 s/s. */
export const TB_UNITS: [string, number][] = [['ps', 1e-12], ['ns', 1e-9], ['µs', 1e-6], ['ms', 1e-3], ['s', 1]];
export const TB_MIN = 1e-12, TB_MAX = 10;
/** the unit a timebase reads best in (1 ... 999 of it) */
export function tbUnitFor(v: number): number {
  let u = TB_UNITS[0][1];
  for (const [, m] of TB_UNITS) if (v >= m * 0.9995) u = m;
  return u;
}
/** slider position (log10 of the value in the unit, 0 ... 3) -> value in the unit, snapped to 1 / 2 / 5 near each decade */
export function snapMant(lg: number): number {
  const v = Math.pow(10, lg), dec = Math.pow(10, Math.floor(lg + 1e-9));
  for (const m of [1, 2, 5, 10]) if (Math.abs(v - m * dec) / (m * dec) < 0.04) return m * dec;
  return Number(v.toPrecision(2));
}
/** The slider's span in decades for a unit (3, except the last unit, which stops at TB_MAX). */
export const tbSpan = (u: number) => Math.log10(Math.min(1000, TB_MAX / u));
const LG_MIN = Math.log10(TB_MIN), LG_MAX = Math.log10(TB_MAX);

/** A slider drag at `lg` (log10 of the timebase in s/s, unclamped and unsnapped) while the slider shows unit `u`: the unit
 *  stays while the value is within 1 ... 1000 of it (the ends included: 1000 ns is the right end of ns), and rolls into the
 *  next or previous unit past either end. The value is snapped in the unit it lands in. */
export function rollTimebase(lg: number, u: number): { value: number; unit: number } {
  const l = Math.max(LG_MIN, Math.min(LG_MAX, lg)), v = Math.pow(10, l);
  const unit = v >= u * 0.9995 && v <= u * 1000.5 ? u : tbUnitFor(v);
  const value = Math.max(TB_MIN, Math.min(TB_MAX, Number((snapMant(l - Math.log10(unit)) * unit).toPrecision(4))));
  return { value, unit };
}
/** One drag step: `px` pixels moved on a slider `width` pixels wide that shows unit `u` (its span maps to the width). */
export const dragLg = (lg: number, px: number, width: number, u: number) => lg + (px * tbSpan(u)) / Math.max(1, width);
