// Dev harness: mounts only the editor canvas (no shell). Open /src/editor/dev.html with `npm run dev`.
// Query: ?warm=0.12 fast-forwards the simulation, ?sel=RL selects a part, ?stress=500 loads a big grid, ?lib=1 shows all symbols.
import { render } from 'preact';
import '../styles/tokens.css';
import '../styles/base.css';
import { EditorCanvas } from './index';
import { LogicAnalyzer } from '../logic';
import * as C from '../state/circuit';
import * as S from '../state/sim';
import { effect } from '@preact/signals';
import { allSymbols, symbolSvg, placePins, CATALOG } from './symbols/index';
import type { BscDoc, BscPart } from '../engine/types';
import { normalizeWires } from './docops';
import { wasmAvailable } from '../engine/wasm';

const qs = new URLSearchParams(location.search);
if (qs.get('bboxaudit')) {
  // draws each symbol body alone and compares its painted pixels with the declared body box
  (window as any).bboxAudit = async () => {
    const m = await import('./symbols/index');
    const out: string[] = [];
    const cv = document.createElement('canvas'); cv.width = 600; cv.height = 600;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const pen = new m.CanvasPen(ctx, { pin: () => '#fff', body: '#fff', label: '#fff', value: '#fff', accent: '#fff', font: 'Barlow, sans-serif', led: () => '255,255,255' });
    for (const sym of m.allSymbols()) {
      const s = m.canonicalState(sym.type, sym.variant);
      s.live = { i: 0.02, pinI: [0.02, -0.02], extra: m.DUTY_TYPES.has(sym.type) ? { out0_duty: 0.5, out1_duty: 0.5, out_duty: 0.5 } : {} };
      const def = m.symbolDef(sym.type);
      const S = 2;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 600, 600);
      ctx.setTransform(S, 0, 0, S, 300, 300);
      ctx.lineCap = 'square'; ctx.lineJoin = 'miter';
      def.draw(pen, s);
      const d = ctx.getImageData(0, 0, 600, 600).data;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let y = 0; y < 600; y++) for (let x = 0; x < 600; x++) if (d[(y * 600 + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const got = [(x0 - 300) / S, (y0 - 300) / S, (x1 + 1 - 300) / S, (y1 + 1 - 300) / S];
      const bb = m.symbolBBox(def, s);
      const over = [bb[0] - got[0], bb[1] - got[1], got[2] - bb[2], got[3] - bb[3]].map(v => Math.round(v * 10) / 10);
      if (over.some(v => v > 0.6)) out.push(`${sym.type}${sym.variant ? '/' + sym.variant : ''}: painted ${got.map(v => v.toFixed(1)).join(',')} declared ${bb.join(',')} overflow L${over[0]} T${over[1]} R${over[2]} B${over[3]}`);
    }
    return out;
  };
}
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
async function warm() {
  if (!qs.get('warm')) return;
  if (wasmAvailable() && qs.get('engine') !== 'js') await S.useEngine('wasm');
  const T = +qs.get('warm')!;
  S.pause();
  const t0 = performance.now();
  while (S.time.peek() < T && performance.now() - t0 < 8000) S.step(500);
  if (qs.get('run')) S.play();
  (window as any).__warm = true;
}
warm();
if (qs.get('sel')) C.select([qs.get('sel')!]);
if (qs.get('symed')) {
  // ?symed=lm5116 opens the symbol editor on parts/library/lm5116.bspart (?symed=1: a new symbol)
  Promise.all([import('../symbol-editor'), import('./userlib')]).then(async ([m, U]) => {
    await U.loadUserLibrary();
    const it = U.userParts.peek().find(p => p.file === qs.get('symed') + '.bspart');
    m.openSymbolEditor(it ? { kind: 'bspart', bspart: it.data, onSave: bs => console.info('symbol saved', bs.symbol) } : { kind: 'bssym' });
  });
}

function App() {
  if (qs.get('logic')) return <div style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateRows: '60% 40%' }}>
    <div style={{ position: 'relative' }}><EditorCanvas /></div>
    <div style={{ position: 'relative', borderTop: '1px solid var(--rule)' }}><LogicAnalyzer /></div>
  </div>;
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
