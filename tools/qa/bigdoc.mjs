// QA: editor responsiveness on a big document (default: the big-board replica, ~340 parts / 950 wires / 6 pages
// merged, opened READ-ONLY from disk and never saved), or AG4's RC stress ladder (--stress 2000).
// Every interaction is dispatched inside the page one per animation frame; we time the handler plus the frame it
// causes (the editor's own draw), and report p50 / p95 / max in ms and the frame rate.
//   node tools/qa/bigdoc.mjs [--url …] [--file projects/big-board/replica/big-board-fixed.bsc] [--stress N] [--size 1920x1080] [--out name]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, root } from './lib.mjs';

const file = opt('--file', 'projects/big-board/replica/big-board-fixed.bsc');
const stress = Number(opt('--stress', 0));
const [W, H] = opt('--size', '1920x1080').split('x').map(Number);
const { browser, page, boot, ev, takeErrors } = await launch({ width: W, height: H });
await boot();
const text = stress ? null : fs.readFileSync(path.join(root, file), 'utf8');

const r = await ev(async (text, stress) => {
  const { C, S } = window.__bsState, ed = window.__bsEditor;
  S.pause();
  const raf = () => new Promise(r => requestAnimationFrame(() => r()));
  const frames = async n => { for (let i = 0; i < n; i++) await raf(); };
  const draws = [];
  const od = ed.draw.bind(ed);
  ed.draw = now => { const t = performance.now(); od(now); draws.push(performance.now() - t); };
  const stats = a => { const s = a.slice().sort((x, y) => x - y); const q = p => +(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0).toFixed(1); return { n: s.length, p50: q(0.5), p95: q(0.95), max: +(s[s.length - 1] ?? 0).toFixed(1) }; };
  const out = {};
  // ---- open (parse + normalise + topology + first frame)
  let t0 = performance.now();
  if (stress) { const d = window.__bsState.stressDoc ? window.__bsState.stressDoc(stress) : null; if (d) C.openDoc(d, 'stress.bsc'); }
  else C.openDoc(text, 'MainBoard (read-only QA copy)');
  const tOpen = performance.now() - t0;
  S.pause();
  draws.length = 0;
  await frames(2);
  out.open = { openDocMs: +tOpen.toFixed(1), toFirstFrameMs: +(performance.now() - t0).toFixed(1), firstDrawMs: +(draws[0] ?? 0).toFixed(1) };
  const d = C.doc.peek();
  out.doc = { parts: d.parts.length, wires: d.wires.length, labels: d.labels.length, graphics: (d.graphics || []).length };
  ed.fit(false); await frames(3);
  // ---- full redraw (cached base layer invalidated) at the fitted view
  draws.length = 0;
  for (let i = 0; i < 20; i++) { ed.baseDirty = true; ed.needDraw = true; await raf(); }
  out.fullRedraw = stats(draws);
  const rect = ed.canvas.getBoundingClientRect();
  const mev = (type, x, y, extra = {}) => { const e = new MouseEvent(type, { clientX: rect.left + x, clientY: rect.top + y, bubbles: true, cancelable: true, ...extra }); (type === 'mousedown' || type === 'dblclick' ? ed.canvas : window).dispatchEvent(e); };
  const timed = async (fn, n) => {
    const lat = []; draws.length = 0;
    const t = performance.now();
    for (let i = 0; i < n; i++) { const a = performance.now(); fn(i); await raf(); lat.push(performance.now() - a); }
    const secs = (performance.now() - t) / 1000;
    return { latency: stats(lat), draw: stats(draws), fps: +(draws.length / secs).toFixed(1) };
  };
  // ---- pan (middle-button drag)
  const cx = rect.width / 2, cy = rect.height / 2;
  mev('mousedown', cx, cy, { button: 1, buttons: 4 });
  out.pan = await timed(i => mev('mousemove', cx + Math.sin(i / 6) * 200, cy + Math.cos(i / 9) * 120, { buttons: 4 }), 90);
  mev('mouseup', cx, cy, { button: 1 });
  await frames(12);
  // ---- zoom (wheel)
  out.zoom = await timed(i => ed.canvas.dispatchEvent(new WheelEvent('wheel', { clientX: rect.left + cx, clientY: rect.top + cy, deltaY: i % 30 < 15 ? -100 : 100, deltaMode: 0, bubbles: true, cancelable: true })), 60);
  ed.fit(false); await frames(12);
  // ---- hover (mouse move without buttons: hit testing + tooltip)
  out.hover = await timed(i => mev('mousemove', 40 + (i * 37) % (rect.width - 80), 40 + (i * 53) % (rect.height - 80)), 60);
  // ---- select (click part centres)
  const g2s = (gx, gy) => [ed.ox + gx * 20 * ed.scale, ed.oy + gy * 20 * ed.scale];
  const parts = d.parts.filter(p => p.pins?.length >= 2 && p.type !== 'gnd').slice(0, 400);
  const centre = p => { const xs = p.pins.map(q => q[0]), ys = p.pins.map(q => q[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; };
  const visible = parts.filter(p => { const [x, y] = g2s(...centre(p)); return x > 20 && y > 20 && x < rect.width - 20 && y < rect.height - 20; });
  let hits = 0;
  out.select = await timed(i => { const p = visible[(i * 7) % visible.length]; const [x, y] = g2s(...centre(p)); mev('mousedown', x, y, { button: 0, buttons: 1 }); mev('mouseup', x, y, { button: 0 }); if (C.selection.peek().length) hits++; }, 30);
  out.select.hits = hits;
  // ---- drag a part (preview while dragging, one undo step at the end)
  const before = JSON.stringify(C.root.peek());
  const p = visible[Math.floor(visible.length / 2)];
  const [px, py] = g2s(...centre(p));
  C.select([]); await raf();
  mev('mousedown', px, py, { button: 0, buttons: 1 });
  out.drag = await timed(i => mev('mousemove', px + i * 3, py + i * 2, { buttons: 1 }), 40);
  t0 = performance.now(); mev('mouseup', px + 117, py + 78, { button: 0 }); await raf();
  out.drop = { ms: +(performance.now() - t0).toFixed(1), moved: JSON.stringify(C.root.peek()) !== before };
  // ---- wire routing preview
  C.tool.value = { kind: 'wire' }; await raf();
  mev('mousedown', 60, 60, { button: 0, buttons: 1 }); mev('mouseup', 60, 60, { button: 0 });
  out.wire = await timed(i => mev('mousemove', 60 + i * 9, 60 + i * 5), 50);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  C.tool.value = { kind: 'select' }; await frames(2);
  // ---- edits through applyOps (inspector / AI path): parameter change and a move
  const res = d.parts.find(q => q.type === 'res') ?? d.parts[0];
  out.editParam = await timed(i => C.applyOps({ op: 'set', id: res.id, key: 'r', value: 1000 + i }), 20);
  out.editMove = await timed(i => C.applyOps({ op: 'move', ids: [res.id], dx: i % 2 ? -1 : 1, dy: 0 }), 20);
  out.undo = await timed(() => C.undo(), 41);
  out.undoRestored = JSON.stringify(C.root.peek()) === before;
  // ---- select all + rotate (big selection)
  t0 = performance.now(); C.select(d.parts.map(q => q.id)); await raf(); out.selectAllMs = +(performance.now() - t0).toFixed(1);
  t0 = performance.now(); C.rotateSelection?.(); await raf(); out.rotateAllMs = +(performance.now() - t0).toFixed(1);
  C.undo(); C.select([]); await frames(2);
  out.restoredAfterRotate = JSON.stringify(C.root.peek()) === before;
  // ---- live simulation running: frame rate and draw cost
  S.play(); await frames(20); draws.length = 0;
  const ts = performance.now(); await frames(120);
  out.live = { draw: stats(draws), fps: +(draws.length / ((performance.now() - ts) / 1000)).toFixed(1), engine: S.engineName.peek(), halted: S.halted.peek() };
  S.pause();
  ed.draw = od;
  return out;
}, text, stress);
r.errors = takeErrors();
const name = opt('--out', stress ? `bigdoc-stress${stress}` : 'bigdoc');
writeJson(name, r);
console.log(JSON.stringify(r, null, 1));
await browser.close();
