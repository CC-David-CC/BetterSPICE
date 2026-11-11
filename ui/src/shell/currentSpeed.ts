// "Fit" for the current-dot speed: make the selected parts' current (or the circuit's largest) move at a readable pace.
import * as S from '@/state/sim';
import * as C from '@/state/circuit';
import { setCurrentSpeed } from '@/editor/signals';
import { liveLook } from '@/state/ui';
import { dotSpeed } from '@/editor/looks';

/** dots move at sqrt(|i|) * 260 * m px/s (editor.advanceDots); aim for ~150 px/s on the focused current */
const TARGET = 150, K = 260;

export function fitCurrentSpeed() {
  const f = S.frameSlow.peek() ?? S.frame.peek();
  if (!f) return;
  const doc = C.doc.peek(), sel = new Set(C.selection.peek());
  const ids = doc.parts.filter(p => sel.has(p.id)).map(p => p.id);
  const pool = ids.length ? ids : doc.parts.map(p => p.id);
  let imax = 0;
  for (const id of pool) { const r = S.partReading(id, f); if (r && isFinite(r.i)) imax = Math.max(imax, Math.abs(r.i)); }
  if (!(imax > 0)) return;
  // View > Live look New has its own speed law (looks.ts dotSpeed)
  setCurrentSpeed(Number((TARGET / (liveLook.peek() === 'new' ? dotSpeed(imax) : K * Math.sqrt(imax))).toPrecision(2)));
}
