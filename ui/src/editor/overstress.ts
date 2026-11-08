// Standing overstress warnings for the live view: every part whose reading is over a rating it carries, and a diode or LED
// straight across an ideal source. The same codes, wording and thresholds as crates/bs-engine/src/stress.rs (which checks a
// finished operating point or transient); here the figures are the live readings, one frame at a time. A part with no rating
// is never warned about, except for the diode or LED across a source, which needs none.
import type { Diag } from '../engine/types';
import { kindOf, ratingOf, overOf, fmtRating, type Fig, type Unit } from './rating';
import { eng } from '../shell/format';

export const W_OVER_POWER = 'W_OVER_POWER';
export const W_OVER_VOLTAGE = 'W_OVER_VOLTAGE';
export const W_OVER_CURRENT = 'W_OVER_CURRENT';
export const W_DIODE_ACROSS_SOURCE = 'W_DIODE_ACROSS_SOURCE';
export const OVERSTRESS_CODES = [W_OVER_POWER, W_OVER_VOLTAGE, W_OVER_CURRENT, W_DIODE_ACROSS_SOURCE];

/** Forward current (A) that no diode, and no LED, takes straight across an ideal source (stress.rs ACROSS_SOURCE_A). */
export const ACROSS_SOURCE_A = 5;
export const ACROSS_SOURCE_LED_A = 1;

export interface StressPart { id: string; type: string; variant?: unknown; pins: ArrayLike<number>[]; [k: string]: unknown }

const codeOf = (unit: Unit) => (unit === 'W' ? W_OVER_POWER : unit === 'V' ? W_OVER_VOLTAGE : W_OVER_CURRENT);

/** The overstress warnings for the parts at one frame. `reading(id)` gives a part's V, I and P (as the inspector shows them),
 *  `netOf(i, pin)` the net of pin `pin` of part `i` (undefined when unknown). */
export function overstress(parts: StressPart[], reading: (id: string) => Fig | null, netOf: (i: number, pin: number) => number | undefined): Diag[] {
  const out: Diag[] = [];
  const sources = parts.map((p, i) => ({ p, i })).filter(({ p }) => p.type === 'vdc' || p.type === 'battery');
  parts.forEach((p, i) => {
    const across = p.type === 'diode' || p.type === 'led';
    const kind = kindOf(p);
    const rated = !!kind && kind.limits.some(l => ratingOf(p, l.key) !== undefined);
    if (!rated && !across) return;
    const f = reading(p.id);
    if (!f) return;
    const at = p.pins.slice(0, 1).map(q => [q[0], q[1]] as [number, number]);
    const o = rated ? overOf(p, f) : null;
    if (o) {
      const code = codeOf(o.unit), id = p.id;
      let message: string, fix: string;
      if (o.unit === 'W') {
        message = `${id} dissipates ${eng(o.value, 'W')}, over its ${eng(o.rating, 'W')} power rating.`;
        fix = `Use a part rated for more than ${eng(o.value, 'W')} or lower the voltage or current of ${id}.`;
      } else if (o.unit === 'V') {
        const rev = o.limit === null || o.limit.sense === 'neg';
        message = o.limit === null
          ? `${id} is reverse-biased by ${eng(o.value, 'V')}, over the ${eng(o.rating, 'V')} a polarised part takes.`
          : `${id} sees ${eng(o.value, 'V')}${rev ? ' in reverse' : ''}, over its ${eng(o.rating, 'V')} ${o.limit.key === 'vrmax' ? 'reverse voltage rating' : 'voltage rating'}.`;
        fix = o.limit === null ? `Turn ${id} around or use a non-polarised capacitor.` : `Use a part rated above ${eng(o.value, 'V')} or lower the voltage across ${id}.`;
      } else {
        message = `${id} carries ${eng(o.value, 'A')}, over its ${eng(o.rating, 'A')} current rating.`;
        fix = `Use a part rated above ${eng(o.value, 'A')} or add a series resistance to limit the current of ${id}.`;
      }
      out.push({ severity: 'warning', code, message, fix, parts: [id], at, time: null, source: 'overstress' });
    }
    if (across && p.pins.length === 2 && f.i > (p.type === 'led' ? ACROSS_SOURCE_LED_A : ACROSS_SOURCE_A)) {
      const a = netOf(i, 0), b = netOf(i, 1);
      if (a === undefined || b === undefined || a === b) return;
      const s = sources.find(({ p: q, i: k }) => q.pins.length >= 2 && ((netOf(k, 0) === a && netOf(k, 1) === b) || (netOf(k, 0) === b && netOf(k, 1) === a)));
      if (s) out.push({
        severity: 'warning', code: W_DIODE_ACROSS_SOURCE, parts: [p.id, s.p.id], at, time: null, source: 'overstress',
        message: f.i >= 1e6
          ? `${p.id} sits straight across ${s.p.id}: nothing limits its forward current, so the model lets it grow past ${eng(1e6, 'A')}.`
          : `${p.id} sits straight across ${s.p.id}: nothing limits its forward current, which reaches ${eng(f.i, 'A')}.`,
        fix: `Put a resistor in series with ${p.id}, or move it so it does not touch both pins of ${s.p.id}.`,
      });
    }
  });
  return out;
}

/** What a warning is about, in a few words for the canvas tag. */
export const OVERSTRESS_TITLE: Record<string, string> = {
  W_OVER_POWER: 'Over power rating', W_OVER_VOLTAGE: 'Over voltage rating', W_OVER_CURRENT: 'Over current rating', W_DIODE_ACROSS_SOURCE: 'Diode across source',
};
export { fmtRating };
