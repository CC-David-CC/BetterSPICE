// Minimal Canvas2D-compatible context that records drawing as SVG, so the schematic exports to vector graphics
// with exactly the same renderer as the screen. Covers the subset the editor uses.

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const f = (v: number) => (Math.round(v * 100) / 100).toString();
// (characters XML cannot hold at all, such as NUL or a form feed pasted into a note, are left out: one made the whole file unreadable)
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class SvgGradient {
  stops: [number, string][] = [];
  constructor(public x0: number, public y0: number, public x1: number, public y1: number) {}
  addColorStop(o: number, c: string) { this.stops.push([o, c]); }
}

interface State {
  m: M; strokeStyle: any; fillStyle: any; lineWidth: number; lineCap: string; lineJoin: string; globalAlpha: number;
  font: string; textAlign: string; textBaseline: string; dash: number[];
}

export class SvgContext {
  out: string[] = [];
  defs: string[] = [];
  private st: State = { m: [1, 0, 0, 1, 0, 0], strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', dash: [] };
  private stack: State[] = [];
  private d = '';
  private gid = 0;
  private meas: CanvasRenderingContext2D;
  constructor(public width: number, public height: number) {
    this.meas = document.createElement('canvas').getContext('2d')!;
  }
  // --- state
  get strokeStyle() { return this.st.strokeStyle; } set strokeStyle(v: any) { this.st.strokeStyle = v; }
  get fillStyle() { return this.st.fillStyle; } set fillStyle(v: any) { this.st.fillStyle = v; }
  get lineWidth() { return this.st.lineWidth; } set lineWidth(v: number) { this.st.lineWidth = v; }
  get lineCap() { return this.st.lineCap; } set lineCap(v: string) { this.st.lineCap = v; }
  get lineJoin() { return this.st.lineJoin; } set lineJoin(v: string) { this.st.lineJoin = v; }
  get globalAlpha() { return this.st.globalAlpha; } set globalAlpha(v: number) { this.st.globalAlpha = v; }
  get font() { return this.st.font; } set font(v: string) { this.st.font = v; }
  get textAlign() { return this.st.textAlign; } set textAlign(v: string) { this.st.textAlign = v; }
  get textBaseline() { return this.st.textBaseline; } set textBaseline(v: string) { this.st.textBaseline = v; }
  save() { this.stack.push({ ...this.st, dash: this.st.dash.slice() }); }
  restore() { const s = this.stack.pop(); if (s) this.st = s; }
  setLineDash(d: number[]) { this.st.dash = d.slice(); }
  getLineDash() { return this.st.dash.slice(); }
  // --- transforms
  setTransform(a: number | DOMMatrix, b?: number, c?: number, d?: number, e?: number, ff?: number) {
    if (typeof a === 'object') { const m = a as DOMMatrix; this.st.m = [m.a, m.b, m.c, m.d, m.e, m.f]; }
    else this.st.m = [a, b!, c!, d!, e!, ff!];
  }
  transform(a: number, b: number, c: number, d: number, e: number, ff: number) { this.st.m = mul(this.st.m, [a, b, c, d, e, ff]); }
  translate(x: number, y: number) { this.transform(1, 0, 0, 1, x, y); }
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(a: number) { const c = Math.cos(a), s = Math.sin(a); this.transform(c, s, -s, c, 0, 0); }
  getTransform() { const m = this.st.m; return new DOMMatrix([m[0], m[1], m[2], m[3], m[4], m[5]]); }
  private tp(x: number, y: number): [number, number] { const m = this.st.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  private scl() { const m = this.st.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }
  // --- paths (stored in device coordinates)
  beginPath() { this.d = ''; }
  moveTo(x: number, y: number) { const [a, b] = this.tp(x, y); this.d += `M${f(a)} ${f(b)}`; }
  lineTo(x: number, y: number) { const [a, b] = this.tp(x, y); this.d += (this.d ? 'L' : 'M') + `${f(a)} ${f(b)}`; }
  closePath() { if (this.d) this.d += 'Z'; }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number) { const [a, b] = this.tp(cx, cy), [c, d] = this.tp(x, y); this.d += `Q${f(a)} ${f(b)} ${f(c)} ${f(d)}`; }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) {
    const [a, b] = this.tp(c1x, c1y), [c, d] = this.tp(c2x, c2y), [e, g] = this.tp(x, y); this.d += `C${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(e)} ${f(g)}`;
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, ccw = false) {
    let sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep = (sweep % (2 * Math.PI)) + 2 * Math.PI;
    if (ccw && sweep > 0) sweep = (sweep % (2 * Math.PI)) - 2 * Math.PI;
    if (Math.abs(a1 - a0) >= 2 * Math.PI - 1e-9) sweep = ccw ? -2 * Math.PI : 2 * Math.PI;
    const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
    for (let k = 0; k <= n; k++) {
      const a = a0 + (sweep * k) / n;
      const [x, y] = this.tp(cx + r * Math.cos(a), cy + r * Math.sin(a));
      this.d += (k === 0 ? (this.d ? 'L' : 'M') : 'L') + `${f(x)} ${f(y)}`;
    }
  }
  rect(x: number, y: number, w: number, h: number) {
    const p = [this.tp(x, y), this.tp(x + w, y), this.tp(x + w, y + h), this.tp(x, y + h)];
    this.d += `M${f(p[0][0])} ${f(p[0][1])}L${f(p[1][0])} ${f(p[1][1])}L${f(p[2][0])} ${f(p[2][1])}L${f(p[3][0])} ${f(p[3][1])}Z`;
  }
  roundRect(x: number, y: number, w: number, h: number) { this.rect(x, y, w, h); }
  // --- paint
  private paint(style: any): string {
    if (style instanceof SvgGradient) {
      const id = 'g' + (++this.gid);
      const [x0, y0] = this.tp(style.x0, style.y0), [x1, y1] = this.tp(style.x1, style.y1);
      this.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}">${style.stops.map(([o, c]) => `<stop offset="${o}" stop-color="${esc(String(c))}"/>`).join('')}</linearGradient>`);
      return `url(#${id})`;
    }
    return esc(String(style));
  }
  private alpha() { return this.st.globalAlpha < 1 ? ` opacity="${f(this.st.globalAlpha)}"` : ''; }
  stroke() {
    if (!this.d) return;
    const w = this.st.lineWidth * this.scl();
    const dash = this.st.dash.length ? ` stroke-dasharray="${this.st.dash.map(v => f(v * this.scl())).join(' ')}"` : '';
    this.out.push(`<path d="${this.d}" fill="none" stroke="${this.paint(this.st.strokeStyle)}" stroke-width="${f(w)}" stroke-linecap="${this.st.lineCap}" stroke-linejoin="${this.st.lineJoin}"${dash}${this.alpha()}/>`);
  }
  fill() { if (this.d) this.out.push(`<path d="${this.d}" fill="${this.paint(this.st.fillStyle)}" stroke="none"${this.alpha()}/>`); }
  fillRect(x: number, y: number, w: number, h: number) { const d = this.d; this.d = ''; this.rect(x, y, w, h); this.fill(); this.d = d; }
  strokeRect(x: number, y: number, w: number, h: number) { const d = this.d; this.d = ''; this.rect(x, y, w, h); this.stroke(); this.d = d; }
  clearRect() { /* nothing: the SVG starts empty */ }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number) { return new SvgGradient(x0, y0, x1, y1); }
  measureText(t: string) { this.meas.font = this.st.font; return this.meas.measureText(t); }
  fillText(t: string, x: number, y: number) {
    const m = this.st.m;
    const anchor = this.st.textAlign === 'center' ? 'middle' : this.st.textAlign === 'right' || this.st.textAlign === 'end' ? 'end' : 'start';
    const base = this.st.textBaseline === 'middle' ? 'central' : this.st.textBaseline === 'top' ? 'hanging' : 'alphabetic';
    const fm = /(\d+(?:\.\d+)?)px\s+(.*)$/.exec(this.st.font);
    const weight = /^(\d{3})/.exec(this.st.font)?.[1] || '400';
    this.out.push(`<text transform="matrix(${m.map(f).join(' ')})" x="${f(x)}" y="${f(y)}" font-family="${esc(fm ? fm[2] : 'sans-serif')}" font-size="${fm ? fm[1] : 10}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${this.paint(this.st.fillStyle)}"${this.alpha()}>${esc(t)}</text>`);
  }
  drawImage() { /* not used by the static layer */ }
  toString(bg?: string) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(this.width)}" height="${f(this.height)}" viewBox="0 0 ${f(this.width)} ${f(this.height)}">`
      + (this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '')
      + (bg ? `<rect width="100%" height="100%" fill="${esc(bg)}"/>` : '')
      + this.out.join('') + '</svg>';
  }
}
