// Port of ui/src/editor/symbols/iclayout.ts (AG4 editor): generic IC box pin layout, deterministic,
// so example pin positions match the editor's symbols exactly. Keep in sync with the editor.
const G = 20;
const IC_LABEL_SIZE = 10;
const IC_TITLE_SIZE = 12;
export function textW(s, size, bold = false) {
  let w = 0;
  for (const ch of s) w += /[A-Z0-9]/.test(ch) ? 0.62 : /[mwMW]/.test(ch) ? 0.8 : /[il1.,:]/.test(ch) ? 0.3 : 0.52;
  return w * size * (bold ? 1.08 : 1);
}
/** spec: {title, pins: [{name, side}], pitch?, minW?} -> {pins: [[x,y]...], box: [x0,y0,x1,y1] in grid units} */
export function icLayout(spec) {
  const pitch = spec.pitch || 2;
  const by = { l: [], r: [], t: [], b: [] };
  spec.pins.forEach((p, i) => by[p.side].push(i));
  const rows = Math.max(by.l.length, by.r.length, 1);
  const cols = Math.max(by.t.length, by.b.length);
  const lw = (side) => Math.max(0, ...by[side].map(i => textW(spec.pins[i].name, IC_LABEL_SIZE)));
  const titleW = textW(spec.title, IC_TITLE_SIZE, true);
  const pad = 6, gap = 10;
  const midRow = rows % 2 === 1;
  const need = midRow ? pad + lw('l') + gap + titleW + gap + lw('r') + pad : Math.max(pad + lw('l') + gap + lw('r') + pad, titleW + 2 * pad);
  const topW = cols ? Math.max(...[...by.t, ...by.b].map(i => textW(spec.pins[i].name, IC_LABEL_SIZE) + 6)) : 0;
  let W = Math.max(spec.minW || 4, Math.ceil(need / (2 * G)) * 2, cols ? (cols - 1) * pitch + 2 : 0, cols ? Math.ceil((topW * cols) / (2 * G)) * 2 : 0);
  if (W % 2) W++;
  const hx = (W / 2) * G;
  let hy = (pitch * (rows - 1) / 2 + 1) * G;
  if (by.t.length) hy += 12;
  if (by.b.length) hy += 12;
  if (!midRow && rows > 1) hy = Math.max(hy, (pitch * (rows - 1) / 2) * G + 22);
  hy = Math.ceil(hy / 2) * 2;
  const pins = new Array(spec.pins.length);
  const place = (list, f) => { const n = list.length; list.forEach((i, k) => f(i, Math.round(pitch * k - (pitch * (n - 1)) / 2))); };
  const xg = W / 2 + 1;
  const yg = Math.ceil(hy / G) + 1;
  place(by.l, (i, o) => { pins[i] = [-xg, o]; });
  place(by.r, (i, o) => { pins[i] = [xg, o]; });
  place(by.t, (i, o) => { pins[i] = [o, -yg]; });
  place(by.b, (i, o) => { pins[i] = [o, yg]; });
  return { pins, box: [-hx / G, -hy / G, hx / G, hy / G] };
}
export const pt = (s) => s.trim().split(/\s+/).map(t => { const [name, side] = t.split(':'); return { name, side }; });
export const nPins = (n, name, side) => Array.from({ length: n }, (_, k) => ({ name: name + k, side }));
