// The floating-input line of a part label: the engine's W_FLOATING_INPUT diagnostics ("U1 in2 floating.", "U3 J, K
// floating.", "M1 gate is floating.", "U5 inputs floating.") as a short amber line under the part's name and value.
import type { Diag } from '../engine/types';

/** The label line of one W_FLOATING_INPUT diagnostic: "⚠ in2 floating", "⚠ Gate floating". The message starts with the
 *  part's full id (a module's part "A1/U1"), then the pins. */
export function floatText(d: Pick<Diag, 'code' | 'message'>): string | null {
  const sp = d.message.indexOf(' ');
  if (d.code !== 'W_FLOATING_INPUT' || sp < 1) return null;
  const rest = d.message.slice(sp + 1), what = rest.replace(/ (is )?floating\.$/, '');
  if (!what || what === rest) return null;
  return `⚠ ${what === 'gate' ? 'Gate' : what === 'inputs' ? 'Inputs' : what} floating`;
}

/** Part id -> label line, for the W_FLOATING_INPUT diagnostics of the open sheet (ids as the sheet names them). The
 *  same map object comes back while nothing changed, so the label layout is redone only when a line comes or goes. */
let last: Map<string, string> = new Map(), lastKey = '';
export function floatLabels(diags: Diag[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const d of diags) {
    if (d.code !== 'W_FLOATING_INPUT' || d.parts.length !== 1) continue;
    const t = floatText(d);
    if (t) m.set(d.parts[0], t);
  }
  const key = [...m].map(([k, v]) => `${k}=${v}`).sort().join('|');
  if (key !== lastKey) { last = m; lastKey = key; }
  return last;
}
