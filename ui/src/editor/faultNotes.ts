// Failed parts in the live view (state/liveFault.ts) on the schematic: the part hatched in the warning colour, and a
// note beside it with a line to the part, "RL failed open" and a "Put RL back in" button. The note goes where it covers
// no part, label or other note, nearest the part first. Screen size; pan and zoom move it with the schematic.
import { effect } from '@preact/signals';
import { toCss } from '../shell/uiZoom';
import { liveFaults, faultText, setFault } from '../state/liveFault';
import type { Geometry } from './geometry';
import type { BscDoc } from '../engine/types';
import type { CardView } from './pinCards';

type R = [number, number, number, number];
const SVGNS = 'http://www.w3.org/2000/svg';
const GAP = 28;
const area = (a: R, b: R) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** Where a note of size w x h goes beside the part box `p` (all CSS px): left of it a little lower, right, below, above;
 *  the first that covers none of `taken`, else the one that covers least. */
export function notePlace(p: R, w: number, h: number, taken: R[], view: R): [number, number] {
  const my = (p[1] + p[3]) / 2;
  const cands: [number, number][] = [
    [p[0] - GAP - w, my + 16], [p[0] - GAP - w, my - h / 2], [p[2] + GAP, my + 16], [p[2] + GAP, my - h / 2],
    [p[0] - GAP - w, p[3] + GAP / 2], [p[2] + GAP, p[3] + GAP / 2], [(p[0] + p[2]) / 2 - w / 2, p[3] + GAP], [(p[0] + p[2]) / 2 - w / 2, p[1] - GAP - h],
  ];
  let best = cands[0], cost = Infinity;
  for (const [x, y] of cands) {
    const r: R = [x, y, x + w, y + h];
    const c = 5 * (w * h - area(r, view)) + taken.reduce((s, t) => s + area(r, t), 0);
    if (c < cost) { cost = c; best = [x, y]; }
    if (c === 0) break;
  }
  return best;
}

export const FAULT_NOTE_STYLE = `
.bs-editor .bs-fn-layer { position: absolute; inset: 0; z-index: 4; pointer-events: none; overflow: hidden; }
.bs-editor .bs-fn-lead { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.bs-editor .bs-fn-hatch { position: absolute; left: 0; top: 0; border: 2px solid var(--warn); background: repeating-linear-gradient(45deg, var(--warn) 0 2px, transparent 2px 6px); }
.bs-editor .bs-fn { position: absolute; left: 0; top: 0; pointer-events: auto; display: grid; gap: 6px; padding: 8px 10px; background: var(--surface);
  border: 1px solid var(--warn); border-radius: 6px; font: 13px var(--font-sans); color: var(--text); white-space: nowrap; }
.bs-editor .bs-fn b { color: var(--warn); font-weight: 700; }
.bs-editor .bs-fn button { justify-self: start; height: 28px; padding: 0 14px; background: none; border: 1px solid var(--accent); border-radius: 2px;
  color: var(--accent-text, var(--accent)); font: 600 13px var(--font-sans); cursor: pointer; }
.bs-editor .bs-fn button:hover { background: var(--raised); }
.bs-editor .bs-fn button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
`;

export class FaultNotes {
  layer: HTMLDivElement;
  private svg: SVGSVGElement;
  private notes = new Map<string, { note: HTMLDivElement; hatch: HTMLDivElement; text: string }>();
  private last: { doc: BscDoc; geo: Geometry } | null = null;
  private dispose: () => void;

  constructor(private view: CardView) {
    this.layer = document.createElement('div');
    this.layer.className = 'bs-fn-layer';
    this.svg = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
    this.svg.setAttribute('class', 'bs-fn-lead');
    this.svg.setAttribute('aria-hidden', 'true');
    this.layer.appendChild(this.svg);
    view.host.appendChild(this.layer);
    this.dispose = effect(() => { liveFaults.value; if (this.last) this.place(this.last.doc, this.last.geo); else view.markDirty(); });
    this.layer.addEventListener('pointerdown', e => { if ((e.target as Element).closest('.bs-fn')) e.stopPropagation(); });
    this.layer.addEventListener('click', e => {
      const b = (e.target as Element).closest('button[data-id]') as HTMLButtonElement | null;
      if (b?.dataset.id) setFault(b.dataset.id, null);
    });
  }

  destroy() { this.dispose(); this.layer.remove(); this.notes.clear(); }

  /** Place every note of the sheet shown (from the editor's draw, with the doc and geometry it drew). */
  place(doc: BscDoc, geo: Geometry) {
    this.last = { doc, geo };
    const v = this.view, faults = liveFaults.peek(), seen = new Set<string>();
    const css = (x: number, y: number): [number, number] => [toCss(v.ox + x * v.scale), toCss(v.oy + y * v.scale)];
    const box = (r: R): R => { const a = css(r[0], r[1]), b = css(r[2], r[3]); return [a[0], a[1], b[0], b[1]]; };
    const hr = v.canvas.getBoundingClientRect(), view: R = [0, 0, toCss(hr.width), toCss(hr.height)];
    // what a note must not cover: every part body and every part's name and value
    const taken: R[] = [...geo.parts.map(g => box(g.box as R)), ...[...geo.labels.values()].map(l => box([l.x, l.y, l.x + l.w, l.y + l.h]))];
    let lead = '';
    for (const p of doc.parts) {
      const m = faults[p.id], g = geo.byId.get(p.id);
      if (!m || !g) continue;
      seen.add(p.id);
      const text = faultText(p.id, m);
      let n = this.notes.get(p.id);
      if (!n) {
        const hatch = document.createElement('div'); hatch.className = 'bs-fn-hatch';
        const note = document.createElement('div'); note.className = 'bs-fn'; note.dataset.fn = p.id;
        this.layer.append(hatch, note);
        n = { note, hatch, text: '' };
        this.notes.set(p.id, n);
      }
      if (n.text !== text) {
        n.note.innerHTML = '';
        const b = document.createElement('b'); b.textContent = text;
        const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.id = p.id; btn.textContent = `Put ${p.id} back in`;
        n.note.append(b, btn);
        n.text = text;
      }
      const pb = box(g.box as R);
      Object.assign(n.hatch.style, { transform: `translate(${Math.round(pb[0])}px, ${Math.round(pb[1])}px)`, width: Math.round(pb[2] - pb[0]) + 'px', height: Math.round(pb[3] - pb[1]) + 'px' });
      const w = n.note.offsetWidth, h = n.note.offsetHeight;
      const [x, y] = notePlace(pb, w, h, taken.filter(t => t[0] !== pb[0] || t[1] !== pb[1]), view);
      n.note.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      taken.push([x, y, x + w, y + h]);
      // the line: from the note's edge nearest the part to the part's edge
      const ax = x + w < pb[0] ? pb[0] - 4 : x > pb[2] ? pb[2] + 4 : (pb[0] + pb[2]) / 2;
      const ay = y > pb[3] ? pb[3] + 4 : y + h < pb[1] ? pb[1] - 4 : (pb[1] + pb[3]) / 2;
      const nx = Math.max(x, Math.min(ax, x + w)), ny = ax === (pb[0] + pb[2]) / 2 ? Math.max(y, Math.min(ay, y + h)) : y + 18;
      lead += `<polyline points="${nx.toFixed(1)},${ny.toFixed(1)} ${ax.toFixed(1)},${ay.toFixed(1)}" fill="none" stroke="var(--warn)" stroke-width="1.5"/><circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="3" fill="var(--warn)"/>`;
    }
    for (const [id, n] of this.notes) if (!seen.has(id)) { n.note.remove(); n.hatch.remove(); this.notes.delete(id); }
    if (this.svg.innerHTML !== lead) this.svg.innerHTML = lead;
  }
}
