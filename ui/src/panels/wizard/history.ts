// Undo and redo for the Part Wizard: every change to the draft (a field, a pin row, a curve point, a pasted table) can be
// taken back. Typing is grouped: edits less than 700 ms apart are one step. Moving between steps is not a change.
import { signal, effect } from '@preact/signals';
import { wiz, type WizState } from './state';

const past: WizState[] = [], future: WizState[] = [];
/** How many steps can be undone and redone (for the buttons). */
export const history = signal({ undo: 0, redo: 0 });
let last: WizState = wiz.peek();
let group: { base: WizState } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let applying = false;
const LIMIT = 100;

const key = (s: WizState) => JSON.stringify({ ...s, step: 0, focus: null });
const sync = () => { history.value = { undo: past.length + (group ? 1 : 0), redo: future.length }; };
function close() {
  clearTimeout(timer);
  if (group) { past.push(group.base); if (past.length > LIMIT) past.shift(); group = null; }
  sync();
}

effect(() => {
  const next = wiz.value;
  if (applying || next === last) { last = next; return; }
  if (key(next) === key(last)) { last = next; return; }
  if (!group) group = { base: last };
  future.length = 0;
  clearTimeout(timer);
  timer = setTimeout(close, 700);
  last = next;
  sync();
});

function apply(s: WizState) {
  applying = true;
  const cur = wiz.peek();
  wiz.value = { ...s, step: cur.step, focus: null };
  last = wiz.value;
  applying = false;
}
export function undo(): boolean {
  close();
  const prev = past.pop();
  if (!prev) return false;
  future.push(wiz.peek());
  apply(prev);
  sync();
  return true;
}
export function redo(): boolean {
  close();
  const next = future.pop();
  if (!next) return false;
  past.push(wiz.peek());
  apply(next);
  sync();
  return true;
}
/** Forget the history (tests; a part opened from a file keeps it so the open can be undone). */
export function clearHistory() { clearTimeout(timer); past.length = 0; future.length = 0; group = null; last = wiz.peek(); sync(); }
