// Canvas tags of diagnostics (QL-09): a short phrase instead of the raw code ("ISO2 tied to GND", not "W_ISO_TIED").
// The hover card and the Diagnostics panel keep the code.
import type { Diag } from '../engine/types';

const TITLE: Record<string, string> = {
  E_NO_GROUND: 'No ground', E_FLOATING_NET: 'Floating net', E_UNCONNECTED_PIN: 'Unconnected pin', E_VSRC_LOOP: 'Source loop',
  E_VSRC_SHORT: 'Shorted source', E_ISRC_OPEN: 'Current source open', E_PARAM: 'Bad value', E_SINGULAR: 'No solution',
  E_NEWTON: 'Did not converge', E_TIMESTEP: 'Step too small', E_MODEL: 'Model problem', E_SCRIPT: 'Script error',
  E_PARSE: 'Unreadable', E_NUMERIC: 'Numeric error',
  W_MODEL_RETIRED: 'Retired model', W_WEB_MODEL: 'Vendor model not in web app', W_WEB_ENCRYPTED: 'Encrypted: desktop only', W_WEB_USERSUB: 'Subcircuit: not run in web app', W_LIVE_GENERIC: 'Approximated in live view', W_LIVE_FAST: 'Averaged in live view', W_LIVE_SETUP: 'Setup only in Simulate',
  W_OVER_POWER: 'Over power rating', W_OVER_VOLTAGE: 'Over voltage rating', W_OVER_CURRENT: 'Over current rating', W_DIODE_ACROSS_SOURCE: 'Diode across source',
  W_CONVERT: 'Model converted for ngspice', W_TRAP_RINGING: 'Solver ringing, not the circuit', W_TRAP_GEAR: 'Solver ringing damped', W_CONVERGENCE_AIDS: 'Rerun with convergence aids',
  W_SAVE_PROBES: 'Only probed signals kept',
};

/** Diagnostics that say how a part or run was handled, not that something is wrong: the canvas shows them as a small
 *  muted tag instead of a warning box (the Diagnostics panel still lists them). */
const NOTES = new Set(['W_CONVERT', 'W_LIVE_GENERIC', 'W_LIVE_SETUP', 'W_TRAP_RINGING', 'W_TRAP_GEAR', 'W_CONVERGENCE_AIDS', 'W_SAVE_PROBES']);
export function isNoteCode(code: string): boolean { return NOTES.has(code); }

/** WCAG contrast ratio of white text on a background given as `#rgb`, `#rrggbb` or `rgb(r, g, b)`; null for anything else. */
export function whiteContrast(css: string): number | null {
  const c = rgbOf(css);
  if (!c) return null;
  const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 1.05 / (0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]) + 0.05);
}
function rgbOf(css: string): [number, number, number] | null {
  const t = css.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(t);
  if (m) return [...m[1]].map(h => parseInt(h + h, 16)) as [number, number, number];
  m = /^#([0-9a-f]{6})$/i.exec(t);
  if (m) return [0, 2, 4].map(i => parseInt(m![1].slice(i, i + 2), 16)) as [number, number, number];
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(t);
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** The fill of a note tag, which carries white 9 px text: the muted colour, darkened until the text reads at 4.5:1 (the
 *  dark theme's #888 gave 3.5:1). A colour that is not hex / rgb, or already dark enough, is returned as it is. */
export function noteTagFill(muted: string): string {
  const c = rgbOf(muted);
  if (!c || (whiteContrast(muted) ?? 21) >= 4.5) return muted;
  let k = 1;
  const at = (f: number) => `#${c.map(v => Math.round(v * f).toString(16).padStart(2, '0')).join('')}`;
  while (k > 0.3 && (whiteContrast(at(k)) ?? 21) < 4.5) k -= 0.02;
  return at(k);
}

export function diagTag(d: Pick<Diag, 'code' | 'message'>): string {
  if (d.code === 'W_ISO_TIED') {
    // "Isolated ground ISO2 is joined to the main ground" / "Isolated grounds ISO1 and ISO2 are joined into one net"
    const m = /^Isolated grounds? (.+?) (?:is|are) joined (to the main ground|into one net)/.exec(d.message);
    if (m) return m[2].startsWith('to') ? `${m[1]} tied to GND` : `${m[1].replace(/ and /g, ' + ')} tied`;
    return 'Isolated ground tied';
  }
  // W_TRAP_RINGING: Simulate ran the circuit again with Gear (the result shown is from that run), or could not
  if (d.code === 'W_TRAP_RINGING' && /ran it again with Gear/.test(d.message)) return 'Solver ringing, rerun with Gear';
  // W_CONVERGENCE_AIDS: the second text says ngspice stopped again with the aids
  if (d.code === 'W_CONVERGENCE_AIDS' && /stopped again/.test(d.message)) return 'Failed with convergence aids';
  return TITLE[d.code] ?? d.code;
}
