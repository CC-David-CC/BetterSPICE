// Voltage colour legend of the New live look: a slim bar in the canvas's bottom-right corner from +1 kV (top) to -1 kV
// (bottom), log decades, 0 V grey in the middle (scale: legendScale.ts, colours: looks.ts). The wire, pin or net label
// under the pointer is marked on it with its value. Never takes the pointer (clicks and drags go to the canvas), sits
// beside the sheet overview when that is open, and costs nothing per frame: its DOM changes only when what it shows
// changes. View > Voltage legend hides it (remembered). The Classic look has no legend.
import { signal } from '@preact/signals';
import { liveLook, rememberPref } from '../state/ui';
import { energyView } from './signals';
import { eng } from '../engine/format';
import { voltPacked, zeroFor } from './looks';
import { legendY, legendVolt, LEGEND_TICKS, spreadLabels } from './legendScale';
import type { Editor } from './editor';
import { uiZoom } from '../shell/uiZoom';

/** View > Voltage legend (New look): shown unless the user hid it. */
export const voltLegend = signal(true);
rememberPref('voltLegend', voltLegend, v => typeof v === 'boolean');

const PAD = 9, LABEL_W = 40, LEAD = 9, BAR = 8, LABEL_GAP = 11.5, EDGE = 10;
const W = PAD + LABEL_W + LEAD + BAR + PAD;
const BAR_X = PAD + LABEL_W + LEAD;

const STYLE = `
.bs-editor .bs-vlegend { position: absolute; right: ${EDGE}px; bottom: ${EDGE}px; z-index: 5; width: ${W}px; pointer-events: none; user-select: none;
  background: var(--surface); border: 1px solid var(--rule); border-radius: var(--radius-surface); font-family: var(--font-sans); }
.bs-editor .bs-vlegend canvas { position: absolute; left: 0; top: 0; display: block; }
.bs-editor .bs-vlegend .t { position: absolute; left: ${PAD - 4}px; width: ${LABEL_W + 4}px; text-align: right; font-size: 10px; font-weight: 500; line-height: 12px;
  color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.bs-editor .bs-vlegend .mk { position: absolute; left: ${BAR_X - 3}px; width: ${BAR + 6}px; height: 2px; top: 0; background: var(--text); display: none; }
.bs-editor .bs-vlegend .mv { position: absolute; right: ${W - BAR_X + 4}px; top: 0; padding: 0 4px; font-size: 10px; font-weight: 600; line-height: 14px; color: var(--text);
  background: var(--raised); border: 1px solid var(--rule); border-radius: var(--radius-surface); font-variant-numeric: tabular-nums; white-space: nowrap; display: none; }
`;

export class VoltLegend {
  el: HTMLDivElement;
  bar: HTMLCanvasElement;
  mk: HTMLDivElement;
  mv: HTMLDivElement;
  labels: HTMLSpanElement[];
  /** what the DOM shows now: visibility + place + bar height, and the theme the bar was painted for */
  shownKey = '';
  paintKey = '';
  h = 0;
  markText = '';
  markY = NaN;

  constructor(public ed: Editor) {
    if (!document.getElementById('bs-vlegend-style')) { const st = document.createElement('style'); st.id = 'bs-vlegend-style'; st.textContent = STYLE; document.head.appendChild(st); }
    this.el = document.createElement('div');
    this.el.className = 'bs-vlegend';
    this.el.style.display = 'none';
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', 'Voltage colours: +1 kV at the top, 0 V grey in the middle, -1 kV at the bottom');
    this.bar = document.createElement('canvas');
    this.labels = LEGEND_TICKS.map(t => { const s = document.createElement('span'); s.className = 't'; s.textContent = t.text; return s; });
    this.mk = document.createElement('div'); this.mk.className = 'mk';
    this.mv = document.createElement('div'); this.mv.className = 'mv';
    this.el.append(this.bar, ...this.labels, this.mk, this.mv);
    ed.host.appendChild(this.el);
  }
  destroy() { this.el.remove(); }

  /** What the legend would show now: on, its bar height, and whether the overview / its pill sit below it. */
  layout() {
    const ed = this.ed, mm = ed.minimap;
    const map = !!mm?.shown, pill = !!mm && mm.toggle.style.display !== 'none';
    const show = voltLegend.peek() && liveLook.peek() === 'new' && !energyView.peek() && !ed.exportOpts;
    // room: the bar keeps 200 px when it can, never less than 110 px (a short canvas hides it)
    const below = map || !pill ? 0 : 28;
    // (the legend is CSS px like the rest of the interface; ed.h is screen px, larger under the web app's CSS zoom)
    const h = Math.round(Math.min(200, ed.h / uiZoom() - 2 * EDGE - below - 2 * PAD - 30));
    return { on: show && h >= 110, h, map, pill, below };
  }
  /** Screen px at the right edge a zoom to fit leaves free for the legend (0 when it is hidden). */
  reserve(): number { return this.layout().on ? (W + EDGE) * uiZoom() : 0; }

  /** Called with every editor frame drawn: show, hide or move the legend when something it depends on changed. */
  sync() {
    const ed = this.ed, mm = ed.minimap;
    const { on, h, map, pill, below } = this.layout();
    const key = on ? `${map ? 'm' : pill ? 'p' : '-'}|${h}` : 'off';
    if (key !== this.shownKey) {
      this.shownKey = key;
      if (!on) { this.el.style.display = 'none'; this.h = 0; }
      else {
        this.el.style.display = '';
        this.el.style.right = (map ? EDGE + mm!.el.offsetWidth + 8 : EDGE) + 'px';
        this.el.style.bottom = EDGE + below + 'px';
        this.el.style.height = h + 2 * PAD + 'px';
        this.h = h;
        const ys = LEGEND_TICKS.map(t => PAD + legendY(t.v) * h);
        const at = spreadLabels(ys, LABEL_GAP, 3, h + 2 * PAD - 3);
        this.labels.forEach((s, i) => { s.style.top = Math.round(at[i] - 6) + 'px'; });
        this.labelAt = at;
        this.paintKey = '';
        this.markY = NaN; this.markText = '';
      }
    }
    if (on) {
      const light = ed.theme.light, d = (window.devicePixelRatio || 1) * uiZoom();
      const pk = `${light}|${h}|${d}|${ed.theme.muted}|${ed.theme.rule}`;
      if (pk !== this.paintKey) { this.paintKey = pk; this.paint(light, d); }
    }
  }
  labelAt: number[] = [];

  /** the bar (one colour per device pixel row, from looks.ts), its hairline and the leaders to the labels */
  paint(light: boolean, d: number) {
    const h = this.h, H = h + 2 * PAD, c = this.bar;
    c.width = Math.round(W * d); c.height = Math.round(H * d);
    c.style.width = W + 'px'; c.style.height = H + 'px';
    const x = c.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, c.width, c.height);
    const zero = zeroFor(light);
    const bx = Math.round(BAR_X * d), bw = Math.round(BAR * d), by = Math.round(PAD * d), bh = Math.round(h * d);
    const img = x.createImageData(bw, bh);
    for (let r = 0; r < bh; r++) {
      const p = voltPacked(legendVolt((r + 0.5) / bh), light, zero);
      for (let k = 0; k < bw; k++) { const o = (r * bw + k) * 4; img.data[o] = (p >> 16) & 255; img.data[o + 1] = (p >> 8) & 255; img.data[o + 2] = p & 255; img.data[o + 3] = 255; }
    }
    x.putImageData(img, bx, by);
    x.setTransform(d, 0, 0, d, 0, 0);
    const T = this.ed.theme;
    x.strokeStyle = T.rule; x.lineWidth = 1;
    x.strokeRect(BAR_X - 0.5, PAD - 0.5, BAR + 1, h + 1);
    // ticks at the true places, leaders to the labels where they had to move apart
    x.strokeStyle = T.muted; x.lineWidth = 1; x.beginPath();
    LEGEND_TICKS.forEach((t, i) => {
      const ty = Math.round(PAD + legendY(t.v) * h) + 0.5, ly = Math.round(this.labelAt[i]) + 0.5;
      x.moveTo(BAR_X - 1, ty); x.lineTo(BAR_X - 4, ty);
      x.lineTo(BAR_X - LEAD + 1, ly); x.lineTo(BAR_X - LEAD - 1, ly);
    });
    x.stroke();
  }

  /** Mark voltage v (the wire, pin or net label under the pointer; null or NaN: nothing) with its value. */
  mark(v: number | null) {
    if (!this.h || v === null || !isFinite(v)) {
      if (this.markText) { this.markText = ''; this.markY = NaN; this.mk.style.display = 'none'; this.mv.style.display = 'none'; }
      return;
    }
    const y = Math.round(PAD + legendY(v) * this.h), text = eng(v, 'V');
    if (y === this.markY && text === this.markText) return;
    if (!this.markText) { this.mk.style.display = 'block'; this.mv.style.display = 'block'; }
    this.markY = y; this.markText = text;
    this.mk.style.transform = `translateY(${y - 1}px)`;
    this.mv.textContent = text;
    const ty = Math.max(1, Math.min(this.h + 2 * PAD - 17, y - 8));
    this.mv.style.transform = `translateY(${ty}px)`;
  }
}
