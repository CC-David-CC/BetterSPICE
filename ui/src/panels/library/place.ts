// Placing from the library by click, keyboard (search ↑ / ↓ / Enter) or drag onto the canvas, the Recent list, and
// value-aware search ("10k resistor" -> Resistor 10 kΩ).
import { signal, effect } from '@preact/signals';
import { editor } from '@/shell/adapters';
import { activeTool } from '@/state/ui';
import { eng, parseEng } from '@/shell/format';
import { models, ensureKinds } from './catalog';
import { resolveModelId } from './aliases';
import { placeModel, pickPending } from '@/panels/model/ModelDialog';
import { tool } from '@/state/circuit';
import { defaultVariant } from '@/editor/symbols/catalog';

/** Start placing a generic part (menus, hotkeys, palette). The key of the part already being placed turns it instead
 *  (QL-04); another variant of the same type (Coax after Microstrip, the main ground after an isolated one) switches; a library
 *  model being placed keeps turning under its type's key. */
export function placeOrTurn(type: string, variant?: string) {
  const t = tool.peek();
  if (t.kind === 'place' && t.type === type && (t.label || t.variant === (variant ?? defaultVariant(type)))) { tool.value = { ...t, rot: (t.rot + 1) & 3 }; return; }
  activeTool.value = 'place';
  editor.place(type, variant);
}

/** Something the library can place: a generic part (type, variant, preset values) or a catalog model. */
export type PlaceItem =
  | { k: 'part'; type: string; variant?: string; label: string; params?: Record<string, unknown> }
  | { k: 'model'; id: string; mpn: string; kind: string };

/** dataTransfer type of a library drag (CanvasSlot drops it) */
export const DRAG_MIME = 'application/x-bspice-place';

/** Last placed items, newest first, remembered per viewer. */
const RECENT_KEY = 'bs.libRecent';
// (an entry that is not a place item, from a damaged store, took the whole library down when Recent drew it)
const isItem = (x: any): x is PlaceItem => !!x && ((x.k === 'part' && typeof x.type === 'string' && typeof x.label === 'string') || (x.k === 'model' && typeof x.id === 'string' && typeof x.mpn === 'string' && typeof x.kind === 'string'));
function savedRecent(): PlaceItem[] { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(v) ? v.filter(isItem).slice(0, 8) : []; } catch { return []; } }
export const recentItems = signal<PlaceItem[]>(savedRecent());
effect(() => { const v = JSON.stringify(recentItems.value); try { localStorage.setItem(RECENT_KEY, v); } catch { /* session only */ } });
const same = (a: PlaceItem, b: PlaceItem) => (a.k === 'model' && b.k === 'model' ? a.id === b.id : a.k === 'part' && b.k === 'part' && a.type === b.type && a.variant === b.variant && JSON.stringify(a.params ?? {}) === JSON.stringify(b.params ?? {}));
function remember(it: PlaceItem) { recentItems.value = [it, ...recentItems.peek().filter(x => !same(x, it))].slice(0, 8); }

export const itemLabel = (it: PlaceItem) => (it.k === 'part' ? it.label : it.mpn);

/** Start placing `it` (the next canvas click drops it). Resolves false when a catalog model is no longer listed. */
export async function placeItem(it: PlaceItem): Promise<boolean> {
  if (it.k === 'part') {
    activeTool.value = 'place';
    editor.place(it.type, it.variant, undefined, it.params);
    remember(it);
    return true;
  }
  // the row says "Reading the model…" from the click on: finding the entry can take a while too (aliases, a catalog shard)
  pickPending.value = it.id;
  // a Recent entry saved before the model audit dropped its id as a duplicate finds the keeper (aliases.json)
  const id = await resolveModelId(it.id);
  const find = () => models.peek().find(m => m.id === id);
  let m = find();
  if (!m) { await ensureKinds([it.kind]); m = find(); }
  if (!m) { if (pickPending.peek() === it.id) pickPending.value = null; return false; }
  await placeModel(m);
  if (id !== it.id) recentItems.value = recentItems.peek().filter(x => !same(x, it));
  remember(id === it.id ? it : { ...it, id, mpn: m.mpn, kind: m.kind });
  return true;
}

/** Generic parts a value can name, by words and by unit. */
const VALUE_KINDS: { words: RegExp; unit: RegExp; type: string; key: string; unitText: string; name: string }[] = [
  { words: /^(r|res|resistor|resistance|ohm)$/i, unit: /^(Ω|ohms?|r)$/i, type: 'res', key: 'r', unitText: 'Ω', name: 'Resistor' },
  { words: /^(c|cap|capacitor|capacitance)$/i, unit: /^f$/i, type: 'cap', key: 'c', unitText: 'F', name: 'Capacitor' },
  { words: /^(l|ind|inductor|inductance|coil)$/i, unit: /^h$/i, type: 'ind', key: 'l', unitText: 'H', name: 'Inductor' },
  { words: /^(v|vdc|source|supply|voltage)$/i, unit: /^v$/i, type: 'vdc', key: 'v', unitText: 'V', name: 'DC voltage source' },
  { words: /^(i|idc|current)$/i, unit: /^a$/i, type: 'idc', key: 'i', unitText: 'A', name: 'DC current source' },
];

/** "10k resistor", "100n cap", "5V source", "4.7uH": the generic part with that value, or null. */
export function valueItem(q: string): PlaceItem | null {
  const words = q.trim().split(/\s+/);
  if (!words.length || words.length > 2) return null;
  for (const w of words) {
    // (with the digits of a resistor or capacitor code: "4k7 resistor" took 4 k, "1R5 res" 1 Ω)
    const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:[mM][eE][gG]|[TGMkKmuUnNpPfµμ]\d*|[Rr]\d+)?)(.*)$/.exec(w);
    if (!m) continue;
    const v = parseEng(m[1]);
    if (!isFinite(v)) continue;
    const other = words.find(x => x !== w);
    // with a second word, that word names the part ("10k resistor"); "3.3V regulator", "5V zener" or "1A fuse" look for
    // other parts and must not put a source first (Enter places the first row). Alone, the value's unit does ("4.7uH").
    const kind = VALUE_KINDS.find(k => (other ? k.words.test(other) : !!m[2] && k.unit.test(m[2])));
    if (!kind) continue;
    const label = `${kind.name} · ${eng(v, kind.unitText)}`;
    return { k: 'part', type: kind.type, label, params: { [kind.key]: v } };
  }
  return null;
}
