// Readout digits (owner, 0.8.0): how many significant digits the plot readouts show, one setting for the Analysis view, the
// Split view, their pop-outs and the live scope. One setting, not one per view: the same signal read in the scope and in the
// Analysis should show the same digits, so two numbers can be compared digit by digit. Display only: results, exports
// (CSV, Copy as table) and stored data keep every digit.
import { signal } from '@preact/signals';
import { rememberPref } from '@/state/ui';
import { eng } from './format';

export const DIGITS_MIN = 3, DIGITS_MAX = 9;
/** 0: Auto (each readout's own default, 4 in tooltips and chips, 3 in tables), else 3 .. 9 significant digits. */
export const readDigits = signal(0);
rememberPref('readDigits', readDigits, v => v === 0 || (Number.isInteger(v) && (v as number) >= DIGITS_MIN && (v as number) <= DIGITS_MAX));

/** A readout value: the digits the user set (trailing zeros kept, so the width holds while the value moves), else `auto`. */
export function readout(v: number, unit = '', auto = 4): string {
  const d = readDigits.value;
  return d ? eng(v, unit, d, true) : eng(v, unit, auto);
}

/** One step of the − / + control: Auto sits between 3 and 4 (− gives 3, + gives 5, the next above Auto's 4). */
export function stepDigits(d: number, dir: 1 | -1): number {
  if (!d) return dir > 0 ? 5 : DIGITS_MIN;
  return Math.max(DIGITS_MIN, Math.min(DIGITS_MAX, d + dir));
}
