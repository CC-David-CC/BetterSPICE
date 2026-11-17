// Where the viewer gets its circuit: the page itself (an exported Interactive HTML file), a share link (#c=), the address
// of a .bsc file (#u=), or a file the person picks or drops. Every failure ends as a message on the page, never a crash.
import { signal } from '@preact/signals';
import { decodeDoc, checkDoc, parseFragment, ShareError } from '@/share/codec';
import { openDoc } from '@/shell/adapters';
import { viewFit, view, viewport } from '@/state/circuit';
import { G } from '@/editor/geometry';
import * as S from '@/state/sim';
import type { BscDoc } from '@/engine/types';
import { vendorParts } from '@/share/vendor';

export type Loaded =
  | { state: 'empty' }
  | { state: 'loading'; what: string }
  | { state: 'ready'; name: string; via: 'embedded' | 'link' | 'url' | 'file' }
  | { state: 'error'; message: string };

export const loaded = signal<Loaded>({ state: 'empty' });
/** The circuit as it arrived (edits in the window are not saved; "Revert edits" opens this again). */
export let original: BscDoc | null = null;
/** Vendor-model parts that have no live equivalent inside the circuit. */
export const vendorNote = signal<{ names: string[]; equiv: number } | null>(null);

const MAX_URL_BYTES = 8 * 1024 * 1024;

function open(doc: unknown, via: 'embedded' | 'link' | 'url' | 'file', name?: string) {
  const d = checkDoc(doc) as BscDoc;
  original = JSON.parse(JSON.stringify(d)) as BscDoc;
  if (!openDoc(d, name ?? (via === 'file' ? undefined : `${d.name || 'circuit'}.bsc`))) {
    throw new ShareError('The circuit could not be opened. The Diagnostics tab says why.');
  }
  vendorNote.value = vendorParts(d);
  S.play();
  loaded.value = { state: 'ready', name: d.name || 'circuit', via };
  // the ready layout brings in the scope pane and shrinks the canvas after openDoc has fitted the circuit to the
  // larger one: fit again once that layout has settled, so the whole sheet shows on opening
  requestAnimationFrame(() => requestAnimationFrame(() => viewFit()));
  setTimeout(viewFit, 400);
  // again once the scope and the bar have settled: a later layout change refits the whole sheet
  setTimeout(() => fitParts(d), 480);
  setTimeout(() => fitParts(d), 1400);
}

/** A small window (a phone, a frame in a web page): the whole sheet with its text notes leaves the circuit tiny, so the
 *  view goes to the parts and wires alone. Fit (F) still shows the whole sheet. */
function fitParts(d: BscDoc) {
  const vp = viewport.peek();
  if (!vp.w || !vp.h || (vp.w >= 700 && vp.h >= 420)) return;
  const xs: number[] = [], ys: number[] = [];
  for (const p of d.parts) for (const q of p.pins ?? []) { xs.push(q[0]); ys.push(q[1]); }
  for (const w of d.wires) { xs.push(w[0], w[2]); ys.push(w[1], w[3]); }
  if (xs.length < 2) return;
  const x0 = Math.min(...xs) - 2, x1 = Math.max(...xs) + 2, y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 2;
  const zoom = Math.min(1.3, (vp.w - 24) / Math.max(4, x1 - x0) / G, (vp.h - 24) / Math.max(4, y1 - y0) / G);
  view.value = { zoom, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

const BLANK = { bsc: 1, name: '', sim: {}, parts: [], wires: [], labels: [], probes: [] };
/** No circuit: an empty sheet (the editor would otherwise keep showing the demo circuit it starts with). */
function blank() {
  original = null;
  vendorNote.value = null;
  openDoc(JSON.parse(JSON.stringify(BLANK)), 'untitled.bsc');
}

function fail(e: unknown) {
  blank();
  loaded.value = { state: 'error', message: e instanceof ShareError ? e.message : `The circuit could not be opened: ${e instanceof Error ? e.message : String(e)}` };
}

let seq = 0;
/** Open whatever the page address or the page itself asks for. Safe to call again when the address changes. */
export async function loadFromPage(): Promise<void> {
  const mine = ++seq;
  if (loaded.value.state === 'empty') blank();
  try {
    const emb = document.getElementById('bs-circuit');
    const frag = parseFragment(location.hash);
    if (emb && !frag) {
      loaded.value = { state: 'loading', what: 'the circuit' };
      const doc = await decodeDoc(emb.textContent ?? '');
      if (mine === seq) open(doc, 'embedded');
      return;
    }
    if (!frag) {
      if (/^#.+/.test(location.hash)) throw new ShareError('This address has no circuit in it. A share link looks like ...#c=... and is made with File > Share link in BetterSPICE.');
      blank();
      loaded.value = { state: 'empty' };
      return;
    }
    if (frag.kind === 'c') {
      loaded.value = { state: 'loading', what: 'the shared circuit' };
      const doc = await decodeDoc(frag.payload);
      if (mine === seq) open(doc, 'link');
      return;
    }
    loaded.value = { state: 'loading', what: frag.url };
    let u: URL;
    try { u = new URL(frag.url, location.href); } catch { throw new ShareError('The address after #u= is not a web address.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ShareError('The address after #u= must start with https:// or http://.');
    let r: Response;
    try { r = await fetch(u.href); } catch { throw new ShareError(`The file ${u.host} could not be fetched. The host may be down or may not allow other sites to read the file (CORS).`); }
    if (!r.ok) throw new ShareError(`The file could not be fetched: ${u.host} answered ${r.status}.`);
    const text = await r.text();
    if (text.length > MAX_URL_BYTES) throw new ShareError('The file is larger than 8 MB: too big for the viewer. Open it in BetterSPICE.');
    let doc: unknown;
    try { doc = JSON.parse(text); } catch { throw new ShareError('The file is not a BetterSPICE circuit (it is not valid JSON).'); }
    if (mine === seq) open(doc, 'url', u.pathname.split('/').pop() || undefined);
  } catch (e) {
    if (mine === seq) fail(e);
  }
}

/** A file from the file picker or a drop. */
export async function loadFile(f: File): Promise<void> {
  const mine = ++seq;
  try {
    if (f.size > MAX_URL_BYTES) throw new ShareError('The file is larger than 8 MB: too big for the viewer.');
    loaded.value = { state: 'loading', what: f.name };
    let doc: unknown;
    try { doc = JSON.parse(await f.text()); } catch { throw new ShareError(`${f.name} is not a BetterSPICE circuit (it is not valid JSON). The viewer opens .bsc files.`); }
    if (mine === seq) { open(doc, 'file', f.name); history.replaceState(null, '', location.pathname + location.search); }
  } catch (e) { if (mine === seq) fail(e); }
}

export function revert() {
  if (!original) return;
  const d = JSON.parse(JSON.stringify(original)) as BscDoc;
  openDoc(d, `${d.name || 'circuit'}.bsc`);
  S.play();
}
