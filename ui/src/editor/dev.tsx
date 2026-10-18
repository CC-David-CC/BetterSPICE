// Dev harness: mounts only the editor canvas (no shell). Open /src/editor/dev.html with `npm run dev`.
// Query: ?warm=0.12 fast-forwards the simulation, ?sel=RL selects a part, ?stress=500 loads a big grid, ?lib=1 shows all symbols.
import { render } from 'preact';
import '../styles/tokens.css';
import { EditorCanvas } from './index';
import * as C from '../state/circuit';
import * as S from '../state/sim';
import { effect } from '@preact/signals';
import { allSymbols, symbolSvg, placePins, CATALOG } from './symbols/index';
import type { BscDoc, BscPart } from '../engine/types';
import { normalizeWires } from './docops';

const qs = new URLSearchParams(location.search);
if (qs.get('symdoc')) {
  import('./symbols/symdoc').then(m => { const pre = document.createElement('pre'); pre.id = 'symdoc'; pre.textContent = m.symbolsMarkdown(); pre.style.cssText = 'position:absolute;inset:0;z-index:20;background:#fff;color:#000;overflow:auto;margin:0;padding:8px;font:12px monospace'; document.body.appendChild(pre); });
}
(window as any).C = C; (window as any).S = S; (window as any).CAT = { placePins, CATALOG };

if (qs.get('lib')) {
  // symbol sheet: every type + variant placed on a grid (canvas) and the SVG tiles below
  const parts: BscPart[] = [];
  let x = 4, y = 4;
  for (const s of allSymbols()) {
    const at: [number, number] = [x, y];
    const info = CATALOG[s.type];
    parts.push({ id: (info?.prefix || 'X') + (parts.length + 1), type: s.type, variant: s.variant, pins: placePins(s.type, s.variant, at), p: { ...(info?.params || {}) } });
    x += 12; if (x > 100) { x = 4; y += 14; }
  }
  C.openDoc({ bsc: 1, name: 'symbols', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts, wires: [], labels: [], probes: [] } as BscDoc);
  S.pause();
}
if (qs.get('stress')) {
  // RC ladders: n parts, rows of cells (R in series along the top rail, C to the bottom rail)
  const n = +qs.get('stress')!;
  const parts: BscPart[] = [];
  const wires: [number, number, number, number][] = [];
  const perRow = 16, pitch = 6;
  const rows = Math.ceil(n / 2 / perRow);
  parts.push({ id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 10, freq: 50 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] });
  wires.push([0, 0, 2, 0], [0, 4, 1, 4]);
  let k = 0;
  for (let r = 0; r < rows; r++) {
    const y = r * 9;
    if (r) wires.push([2, y - 9, 2, y], [1, y - 5, 1, y + 4]);
    wires.push([2, y, 4, y], [1, y + 4, 4, y + 4]);
    for (let c = 0; c < perRow && k < n; c++) {
      const x = 4 + c * pitch;
      parts.push({ id: 'R' + (++k), type: 'res', pins: [[x, y], [x + 4, y]], p: { r: 100 + k } });
      parts.push({ id: 'C' + (++k), type: 'cap', pins: [[x + 4, y], [x + 4, y + 4]], p: { c: 1e-6 } });
      wires.push([x + 4, y, x + pitch, y], [x, y + 4, x + pitch, y + 4]);
    }
  }
  const d = { bsc: 1, name: 'stress', sim: { dt: 50e-6, speed: 0.01, vRange: 10 }, parts, wires, labels: [], probes: [] } as BscDoc;
  d.wires = normalizeWires(d);
  C.openDoc(d);
}
if (qs.get('warm')) {
  const T = +qs.get('warm')!;
  S.pause();
  const t0 = performance.now();
  while (S.time.peek() < T && performance.now() - t0 < 8000) S.step(500);
  if (qs.get('run')) S.play();
}
if (qs.get('sel')) C.select([qs.get('sel')!]);

function App() {
  return <div style={{ position: 'absolute', inset: 0 }}>
    <EditorCanvas />
  </div>;
}
render(<App />, document.getElementById('app')!);
if (qs.get('lib')) {
  const div = document.createElement('div');
  div.style.cssText = 'position:absolute;right:0;top:0;width:360px;bottom:0;overflow:auto;background:#1A1A1A;color:#D0D0D0;display:flex;flex-wrap:wrap;gap:6px;padding:6px;z-index:10';
  div.innerHTML = allSymbols().map(s => `<div style="width:80px;font:10px Barlow;text-align:center"><div style="height:40px">${symbolSvg(s.type, s.variant, { width: 76, height: 40 })}</div>${s.type}${s.variant ? ' ' + s.variant : ''}</div>`).join('');
  document.body.appendChild(div);
}
const stats = document.getElementById('stats')!;
effect(() => {
  stats.textContent = `${S.engineName.value} · t ${S.time.value.toFixed(4)} s · ${S.usPerStep.value.toFixed(1)} µs/step · ${S.stepsPerFrame.value} steps/frame · ${S.fps.value} fps · diags ${S.diags.value.length}`;
});
