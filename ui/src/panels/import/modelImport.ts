// "Model found" card data: a maker's SPICE model pile (model file, its LTspice .asy, or their zip) read by the
// desktop backend (Tauri command `import_model`, the same code as `bspice models import`), turned into what the card
// shows. `toCard` is pure so tests can feed it the backend's JSON.
import { signal } from '@preact/signals';
import { isDesktop } from '@/agent/desktop';
import { openDialog, showToast } from '@/state/ui';

import { type Outcome, type Diag, type PileEntry } from './modelCard';
export * from './modelCard';
import { MODEL_ACCEPT, withPinRoles, withDatasheet, assignParams, withModelText } from './modelCard';

/** what the open card shows: the picked files, the backend's answer (or its refusal) and the part it is for */
export interface Pending { files: File[] | null; pile: PileEntry[]; outcome: Outcome | null; refused: Diag[] | null; to: string | null; busy: boolean }
export const pending = signal<Pending | null>(null);

async function invokeModel(files: File[]): Promise<Outcome> {
  const { invoke } = await import('@tauri-apps/api/core');
  const payload = await Promise.all(files.map(async f => ({ name: f.name, bytes: Array.from(new Uint8Array(await f.arrayBuffer())) })));
  return invoke<Outcome>('import_model', { files: payload });
}

const asDiags = (e: unknown): Diag[] => Array.isArray(e) ? e as Diag[] : [{ severity: 'Error', code: 'E_IMPORT_MODEL_NONE', message: e instanceof Error ? e.message : String(e) }];

let reading = 0;
/** Read the files and open the card. `to` is the part id when it comes from Assign model. Only the last pick's answer
 *  is shown: an earlier read that ends later is dropped. `read` is the backend (tests give their own). */
export async function openModelImport(files: File[], to: string | null = null, read?: (files: File[]) => Promise<Outcome>) {
  if (!files.length) return;
  if (!read && !isDesktop()) { showToast('In the browser, use File > Import model files.', 6000, { kind: 'warn' }); return; }
  const pile = files.map(f => ({ name: f.name, size: f.size }));
  const mine = ++reading;
  pending.value = { files, pile, outcome: null, refused: null, to, busy: true };
  openDialog('modelimport');
  try {
    const outcome = await (read ?? invokeModel)(files);
    if (mine !== reading) return;
    pending.value = { ...pending.peek()!, outcome, busy: false };
  } catch (e) {
    if (mine !== reading) return;
    pending.value = { ...pending.peek()!, refused: asDiags(e), busy: false };
  }
}

/** Write the read part to My parts through the app's own user library (the list updates at once). Returns its item id. */
export async function saveModelImport(roles: string[] | null = null, typed: Record<string, string> = {}, builtin = false, text: string | null = null): Promise<{ ok: true; name: string; id: string } | { ok: false; diags: Diag[] }> {
  const o = pending.peek()?.outcome;
  if (!o?.part) return { ok: false, diags: [{ severity: 'Error', code: 'E_IMPORT_MODEL_NONE', message: 'No model is open.' }] };
  try {
    const { saveUserPart } = await import('@/editor/userlib');
    const base = text !== null ? await withModelText(o.part, text) : o.part;
    const part = withDatasheet(roles ? withPinRoles(base, roles) : base, o.summary?.type ?? '', typed);
    // the built-in symbol: the part without the maker's drawing
    if (builtin) delete part.symbol;
    const it = await saveUserPart(part);
    return { ok: true, name: it.name, id: it.id };
  } catch (e) { return { ok: false, diags: asDiags(e) }; }
}

/** Assign the saved part's model to `to` (Assign model > Add model file): the same type only; one undo step. Returns the toast. */
export async function useForPart(itemId: string, to: string): Promise<string> {
  const U = await import('@/editor/userlib');
  const B = await import('@/editor/bspart');
  const C = await import('@/state/circuit');
  const it = U.userParts.peek().find(x => x.id === itemId);
  const part = C.partById(to);
  if (!it || !part) return `Saved in My parts: ${to} is no longer in the circuit`;
  const d = U.itemDraft(it);
  const np = B.draftPart(d);
  if (np.type !== part.type) return `${d.name} added to My parts, not assigned: ${to} is another part type`;
  const symPins = (d.symPins ?? []).map(x => Array.isArray(x) ? x[0] : x);
  // the earlier model's file, text and pin map go: the new name is not looked up in the old file
  C.assignModel(to, String(np.p?.model ?? d.ref), { variant: np.variant, params: assignParams(part.p, np.p ?? {}), ...(d.symbol ? { symbol: { doc: d.symbol, symPins } } : {}) });
  return `${d.name} assigned to ${to}`;
}

/** Show the file picker for model files, then the card. */
export function pickModelFiles(to: string | null = null) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; inp.accept = MODEL_ACCEPT;
  inp.onchange = () => { void openModelImport(Array.from(inp.files ?? []), to); };
  inp.click();
}
