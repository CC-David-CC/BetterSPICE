// Schematic image export (reports, File → Export image): the same renderer as the screen, drawn into an
// offscreen canvas (PNG) or the SVG recording context (SVG). Exports the open sheet, whole extent, no grid,
// no selection / hover; live voltage colours unless `live: false`.
import { Editor } from './editor';
import { SvgContext } from './svgctx';

export interface ExportOptions {
  /** px per world px (1 = 20 px per grid unit). PNG default 2, SVG default 1 */
  scale?: number;
  /** margin around the drawing in world px (default 20) */
  margin?: number;
  /** keep live voltage colours (default true); false draws neutral colours */
  live?: boolean;
  /** 'theme' (default), 'transparent' or any CSS colour */
  background?: string;
  /** include diagnostic markers (default false) */
  diagnostics?: boolean;
  /** draw the pinned live values cards (editor/pinCards.ts) with their leader lines (default false) */
  pinCards?: boolean;
  /** colour theme for the export: 'current' (default), 'light' (print) or 'dark' */
  theme?: 'current' | 'light' | 'dark';
}

const live = new Set<Editor>();
export function registerEditor(e: Editor) { live.add(e); return () => live.delete(e); }

/** The mounted editor (the schematic on screen), null when none is mounted. */
export function mountedEditor(): Editor | null { return (live.values().next().value as Editor | undefined) ?? null; }

/** The mounted editor's view as one canvas (GPU + Canvas2D layers), null when no editor is mounted. */
export function viewCanvas(): HTMLCanvasElement | null {
  const first = live.values().next().value as Editor | undefined;
  return first && first.w > 1 ? first.viewCanvas() : null;
}

/** Use a mounted editor, or a hidden temporary one (when no canvas is on screen). */
function withEditor<T>(fn: (e: Editor) => T): T {
  const first = live.values().next().value as Editor | undefined;
  if (first) return fn(first);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:800px;height:600px;';
  document.body.appendChild(host);
  const e = new Editor(host, true); // offscreen: the schematic's view is left as it is
  try { return fn(e); } finally { e.destroy(); host.remove(); }
}

/** SVG markup of the open sheet. */
export function exportSvg(opts: ExportOptions = {}): string {
  return withEditor(e => {
    const o = { scale: 1, ...opts };
    const size = e.renderExport(null, o, true);
    const ctx = new SvgContext(size.w, size.h);
    e.renderExport(ctx, o);
    return ctx.toString();
  });
}

/** Largest PNG the browser can encode reliably: 16384 px a side, 120 Mpx in all (Chrome refuses bigger canvases). */
export const PNG_MAX_SIDE = 16384, PNG_MAX_AREA = 120e6;
/** Scale the last exportPng really used (smaller than asked when the sheet would exceed the PNG limits). */
let lastPngScale = 2;
export const pngScaleUsed = () => lastPngScale;

/** PNG of the open sheet as a Blob. A scale whose image would exceed the PNG limits is reduced to fit (see
 *  lastPngScale): 4× of a big merged sheet used to fail with "PNG encoding failed". */
export function exportPng(scale = 2, opts: ExportOptions = {}): Promise<Blob> {
  const canvas = withEditor(e => {
    let o = { ...opts, scale };
    let size = e.renderExport(null, o, true);
    const k = Math.min(1, PNG_MAX_SIDE / size.w, PNG_MAX_SIDE / size.h, Math.sqrt(PNG_MAX_AREA / Math.max(1, size.w * size.h)));
    if (k < 1) { o = { ...opts, scale: Math.floor(scale * k * 100) / 100 }; size = e.renderExport(null, o, true); }
    lastPngScale = o.scale;
    const c = document.createElement('canvas');
    c.width = size.w; c.height = size.h;
    e.renderExport(c.getContext('2d')!, o);
    return c;
  });
  return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('PNG encoding failed (canvas too large?).'))), 'image/png'));
}

/** PNG of the open sheet as a data URL (handy for HTML reports). */
export async function exportPngDataUrl(scale = 2, opts: ExportOptions = {}): Promise<string> {
  const b = await exportPng(scale, opts);
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}
