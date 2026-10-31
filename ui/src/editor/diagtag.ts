// Canvas tags of diagnostics (QL-09): a short phrase instead of the raw code ("ISO2 tied to GND", not "W_ISO_TIED").
// The hover card and the Diagnostics panel keep the code.
import type { Diag } from '../engine/types';

const TITLE: Record<string, string> = {
  E_NO_GROUND: 'No ground', E_FLOATING_NET: 'Floating net', E_UNCONNECTED_PIN: 'Unconnected pin', E_VSRC_LOOP: 'Source loop',
  E_VSRC_SHORT: 'Shorted source', E_ISRC_OPEN: 'Current source open', E_PARAM: 'Bad value', E_SINGULAR: 'No solution',
  E_NEWTON: 'Did not converge', E_TIMESTEP: 'Step too small', E_MODEL: 'Model problem', E_SCRIPT: 'Script error',
  E_PARSE: 'Unreadable', E_NUMERIC: 'Numeric error',
  W_MODEL_RETIRED: 'Retired model', W_LIVE_GENERIC: 'Generic in live view',
  W_CONVERT: 'Converted model', W_TRAP_RINGING: 'Re-run with Gear', W_CONVERGENCE_AIDS: 'Convergence aids', W_SAVE_PROBES: 'Probes only',
};

/** Diagnostics that say how a part or run was handled, not that something is wrong: the canvas shows them as a small
 *  muted tag instead of a warning box (the Diagnostics panel still lists them). */
const NOTES = new Set(['W_CONVERT', 'W_LIVE_GENERIC', 'W_TRAP_RINGING', 'W_CONVERGENCE_AIDS', 'W_SAVE_PROBES']);
export function isNoteCode(code: string): boolean { return NOTES.has(code); }

export function diagTag(d: Pick<Diag, 'code' | 'message'>): string {
  if (d.code === 'W_ISO_TIED') {
    // "Isolated ground ISO2 is joined to the main ground" / "Isolated grounds ISO1 and ISO2 are joined into one net"
    const m = /^Isolated grounds? (.+?) (?:is|are) joined (to the main ground|into one net)/.exec(d.message);
    if (m) return m[2].startsWith('to') ? `${m[1]} tied to GND` : `${m[1].replace(/ and /g, ' + ')} tied`;
    return 'Isolated ground tied';
  }
  return TITLE[d.code] ?? d.code;
}
