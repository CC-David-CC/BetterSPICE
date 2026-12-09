// Shared pieces of the tour proofs (tools/qa/tutorial.mjs in the browser, tools/qa/tutorial-real.mjs in the real exe):
// the helpers that drive the app with the real mouse and keyboard, the driver of every Try-it and the walk through a tour.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function makeSuite({ ok, shots }) {
  const SHOTS = shots;
  /** helpers around a puppeteer page (a headless Chrome page, or the real exe's WebView2 through CDP) */
  const makeH = (page, ev, h = {}) => {
    Object.assign(h, { page, ev,
    st: () => ev(() => window.__bsTour.state()),
    /** window pixels of a grid point */
    grid: (gx, gy) => ev((gx, gy) => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale]; }, gx, gy),
    doc: () => ev(() => { const d = window.__bsState.C.doc.peek(); return { parts: d.parts.map(p => ({ id: p.id, type: p.type, pins: p.pins, p: p.p })), wires: d.wires, labels: d.labels, probes: d.probes, sheets: (window.__bsState.C.root.peek().sheets ?? []).length }; }),
    click: async (gx, gy, o = {}) => { const [x, y] = await h.grid(gx, gy); await page.mouse.move(x - 30, y - 20); await page.mouse.move(x, y, { steps: 5 }); await sleep(150); await page.mouse.click(x, y, o); },
    drag: async (a, b) => { const [x1, y1] = await h.grid(...a), [x2, y2] = await h.grid(...b); await page.mouse.move(x1, y1, { steps: 3 }); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2 - 3, { steps: 6 }); await page.mouse.move(x2, y2, { steps: 8 }); await sleep(60); await page.mouse.up(); },
    key: async k => { const parts = k.split('+'); for (const p of parts.slice(0, -1)) await page.keyboard.down(p); await page.keyboard.press(parts.at(-1)); for (const p of parts.slice(0, -1).reverse()) await page.keyboard.up(p); },
    clickEl: async sel => { const c = await ev(sel => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!c) throw new Error('no element ' + sel); await page.mouse.move(c[0] - 12, c[1] - 6); await page.mouse.move(c[0], c[1], { steps: 4 }); await page.mouse.click(c[0], c[1]); },
    clickText: async (scope, text) => { const find = (scope, text) => { const e = [...document.querySelectorAll(scope)].find(e => (e.textContent || '').includes(text)); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }; let c = await ev(find, scope, text); /* a virtual list re-renders after the scroll: measure again */ if (c) { await sleep(250); c = await ev(find, scope, text); } if (!c) throw new Error(`no ${scope} with ${text}`); await page.mouse.move(c[0], c[1], { steps: 4 }); await page.mouse.click(c[0], c[1]); },
    waitStep: async (id, ms = 8000) => { const t0 = Date.now(); for (;;) { const s = await h.st(); if (s.step === id) return s; if (Date.now() - t0 > ms) throw new Error(`waiting for step ${id}, at ${s.step}`); await sleep(100); } },
    waitDone: async (ms = 8000) => { const t0 = Date.now(); for (;;) { const s = await h.st(); if (s.tryState === 'done') return true; if (Date.now() - t0 > ms) return false; await sleep(100); } },
    next: async () => { await h.clickEl('.tut-card [data-next]'); await sleep(450); },
    shot: async name => { await sleep(250); await page.screenshot({ path: path.join(SHOTS, (h.prefix || '') + name + '.png') }); },
    });
    return h;
  };
/** what the card says and where it is, and where the targets are (for the layout proofs) */
const cardInfo = h => h.ev(() => {
  const c = document.querySelector('.tut-card'); if (!c) return null;
  const r = c.getBoundingClientRect();
  const rings = [...document.querySelectorAll('.tut-ring')].map(e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, rings, title: c.querySelector('.tut-t')?.textContent, count: c.querySelector('.tut-count')?.textContent, back: !!([...c.querySelectorAll('button')].find(b => b.textContent === 'Back')), next: c.querySelector('[data-next]')?.textContent ?? null, pill: c.querySelector('.tut-pill')?.textContent ?? null, body: c.querySelector('.tut-b')?.textContent ?? '', visible: getComputedStyle(c).visibility === 'visible' };
});
const overlaps = (c, pad = 2) => c.rings.filter(r => !(c.x + c.w <= r.x - pad || c.x >= r.x + r.w + pad || c.y + c.h <= r.y - pad || c.y >= r.y + r.h + pad));
/* ------------------------------------------------------------------ the drivers: the real mouse and keyboard for every Try-it */
const sheetCenter = h => h.ev(() => { const s = window.__bsState.C.root.peek().sheets?.[0]; return s ? s : null; });
/** step id -> { do(h): performs it with real input, verify(h): the real state it must have produced } */
const DRIVE = {
  // ---- Quick intro
  'q-place': { do: async h => { await h.key('r'); await h.click(26, 8); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'res') },
  'q-wire-in': { do: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); await h.drag([12, 8], r.pins[0]); }, verify: async h => { const d = await h.doc(); return d.wires.some(w => w[0] === 12 && w[1] === 8) || d.wires.length > 2; } },
  'q-wire-out': { do: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); await h.drag(r.pins[1], [34, 8]); }, verify: async h => (await h.doc()).wires.length >= 4 },
  'q-probe': { do: async h => { await h.key('p'); await h.click(18, 8); }, verify: async h => (await h.doc()).probes.length > 0 },
  'q-run': { do: async h => { await h.clickEl('button.run'); }, verify: async h => h.ev(() => window.__bsState.S.running.peek()) },
  'q-change': { do: async h => { await h.click(34, 10); await sleep(300); await h.page.click('.insp-panel input[aria-label="Capacitance"]', { clickCount: 3 }); await h.page.keyboard.type('47n'); await h.page.keyboard.press('Enter'); }, verify: async h => { const c = (await h.doc()).parts.find(p => p.id === 'C1'); return Math.abs(c.p.c - 4.7e-8) < 1e-10; } },
  // ---- Full tour
  'w-canvas': { do: async h => { const [x, y] = await h.grid(26, 8); await h.page.mouse.move(x, y, { steps: 3 }); await h.page.mouse.wheel({ deltaY: -500 }); await sleep(300); }, verify: async h => h.ev(() => window.__bsState.C.view.peek().zoom > 0) },
  'w-palette': { do: async h => { await h.key('Control+k'); }, verify: async h => h.ev(() => !!document.querySelector('.pal')) },
  'd-place': { do: async h => { await h.key('l'); await h.click(26, 16); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'ind') },
  'd-move': { do: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); const cx = (l.pins[0][0] + l.pins[1][0]) / 2, cy = (l.pins[0][1] + l.pins[1][1]) / 2; await h.drag([cx, cy], [cx + 6, cy]); }, verify: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); return l.pins[0][0] !== 24; } },
  'd-rotate': { do: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); await h.click((l.pins[0][0] + l.pins[1][0]) / 2, (l.pins[0][1] + l.pins[1][1]) / 2); await sleep(200); await h.key(' '); }, verify: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); return l.pins[0][0] === l.pins[1][0]; } },
  'd-label': { do: async h => { await h.key('n'); await h.click(31, 8); await sleep(400); await h.page.keyboard.type('OUT'); await h.page.keyboard.press('Enter'); await sleep(200); }, verify: async h => (await h.doc()).labels.length > 0 },
  'd-undo': { do: async h => { await h.key('Control+z'); }, verify: async h => h.ev(() => window.__bsState.C.canRedo.peek()) },
  'p-search': { do: async h => { await h.key('/'); await sleep(150); await h.page.keyboard.type('op amp', { delay: 25 }); await sleep(300); }, verify: async h => h.ev(() => document.querySelector('#lib-search').value === 'op amp') },
  'm-search': { do: async h => { await h.key('/'); await sleep(150); await h.page.keyboard.type('bat54', { delay: 25 }); await sleep(900); }, verify: async h => h.ev(() => /bat54/i.test(document.querySelector('#lib-search').value)) },
  'm-place': { do: async h => { for (let i = 0; i < 100 && await h.ev(() => /loading catalog/i.test(document.querySelector('.results')?.textContent ?? '')); i++) await sleep(200); /* rows move while the catalog shards arrive */ await h.clickText('.results .mrow:has([data-ds-mark])', 'BAT54'); /* the part is on the pointer once its model is read (about a second) */ for (let i = 0; i < 40 && await h.ev(() => window.__bsState.C.tool.peek().kind !== 'place'); i++) await sleep(200); await h.click(27, 16); }, verify: async h => (await h.doc()).parts.some(p => /bat54/i.test(String(p.p?.model ?? p.p?.modelId ?? ''))) },
  'm-assign': { do: async h => { await h.key('Control+m'); await sleep(600); }, verify: async h => h.ev(() => !!document.querySelector('.mdl')) },
  'l-pause': { do: async h => { await h.key('Control+r'); }, verify: async h => h.ev(() => !window.__bsState.S.running.peek()) },
  'l-step': { do: async h => { for (let i = 0; i < 3; i++) { await h.key('.'); await sleep(150); } }, verify: async h => h.ev(() => window.__bsState.S.time.peek() > 0) },
  'l-timebase': { do: async h => { await h.key('2'); await sleep(300); await h.key('3'); await sleep(300); }, verify: async h => h.ev(() => Math.abs(window.__bsState.S.speed.peek() - 0.1) < 0.01) },
  'l-edit': { do: async h => { await h.click(26, 8); await sleep(300); await h.page.click('.insp-panel input[aria-label="Resistance"]', { clickCount: 3 }); await h.page.keyboard.type('2.2k'); await h.page.keyboard.press('Enter'); }, verify: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); return Math.abs(r.p.r - 2200) < 1; } },
  's-probe': { do: async h => { await h.key('p'); await h.click(31, 8); }, verify: async h => (await h.doc()).probes.length > 0 },
  's-add': { do: async h => {
    // a real drag: the chip of the last trace, down onto the strip that shows under the last pane once the drag has started
    await h.ev(async () => {
      const chip = [...document.querySelectorAll('section.scope .sp .tr-chip')].at(-1), dt = new DataTransfer();
      chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 120));
      const s = document.querySelector('section.scope .sp-new'), r = s.getBoundingClientRect(), at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      for (const t of ['dragenter', 'dragover', 'drop']) s.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      chip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    });
  }, verify: async h => h.ev(() => document.querySelectorAll('.sp').length >= 2) },
  's-bode': { do: async h => { await h.key('Alt+3'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'FFT') },
  'a-sim': { do: async h => { await h.key('F5'); }, verify: async h => h.ev(() => window.__bs.analysis().kind === 'tran'), wait: 20000 },
  'a-ac': { do: async h => { await h.key('F7'); for (let i = 0; i < 30 && !(await h.ev(() => !!document.querySelector('.setup'))); i++) await sleep(100); if (await h.ev(() => !!document.querySelector('.setup'))) await h.clickEl('.setup .btn2.pri'); }, verify: async h => h.ev(() => window.__bs.analysis().kind === 'ac'), wait: 25000 },
  'a-back': { do: async h => { await h.key('Control+1'); }, verify: async h => h.ev(() => document.querySelector('.viewsw [aria-selected="true"]')?.textContent === 'Schematic') },
  'u-select': { do: async h => { await h.drag([22, 4], [38, 13]); }, verify: async h => h.ev(() => window.__bsState.C.selection.peek().length >= 2) },
  'u-create': { do: async h => {
    await h.key('Control+g'); await sleep(700);
    // the node between R1 and C1 is inside the box: add it as a pin and make it an output (the Monitor step needs one)
    await h.ev(() => { const s = document.querySelector('select[aria-label="Add a pin for a net inside the selection"]'); const o = s && [...s.options].find(o => o.value); if (s && o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } });
    await sleep(300);
    await h.ev(() => { const rows = [...document.querySelectorAll('.mod-row')]; const last = rows[rows.length - 1]; const d = last?.querySelectorAll('select')[0]; if (d) { d.value = 'out'; d.dispatchEvent(new Event('change', { bubbles: true })); } });
    await sleep(300);
    await h.clickEl('.moddlg .btn2.pri'); await sleep(500);
  }, verify: async h => { const sh = await sheetCenter(h); return !!sh && sh.pins.some(p => p.dir === 'out') && sh.pins.some(p => p.dir === 'in'); } },
  'u-open': { do: async h => { const sh = await sheetCenter(h); const [x, y] = await h.grid(sh.at[0] + sh.size[0] / 2, sh.at[1] + sh.size[1] / 2); await h.page.mouse.move(x - 20, y - 10); await h.page.mouse.move(x, y, { steps: 4 }); await sleep(150); await h.page.mouse.click(x, y, { count: 2 }); await sleep(500); }, verify: async h => h.ev(() => window.__bsState.C.sheetPath.peek().length > 0) },
  'u-pins': { do: async h => { await h.key('Alt+8'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Modules') },
  'u-up': { do: async h => { await h.page.keyboard.press('Backspace'); await sleep(400); }, verify: async h => h.ev(() => window.__bsState.C.sheetPath.peek().length === 0) },
  'g-gates': { do: async h => { await h.key('Alt+g'); await h.click(26, 17); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'gate') },
  'g-logic': { do: async h => { await h.key('Alt+4'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Logic') },
  'g-console': { do: async h => { await h.key('Alt+5'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Console') },
  'e-image': { do: async h => { await h.key('Control+Shift+P'); }, verify: async h => h.ev(() => !!document.querySelector('.expimg')) },
  'x-examples': { do: async h => { await h.key('e'); }, verify: async h => h.ev(() => !!document.querySelector('.ex')) },
  'x-keys': { do: async h => { await h.page.keyboard.press('?'); }, verify: async h => h.ev(() => !!document.querySelector('.keys')) },
};


/** Steps whose target must really be on screen (a card that points at nothing floats in a corner and the other checks still pass).
 *  The ≠ datasheet step reads its mark from the data (tools/model-index/datasheet-mismatch.json), not from a fixed row: the part the
 *  tour searches for must have a record, the row carrying the mark must be on screen with that part number, and the card's ring must sit on it. */
const MISMATCH = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'model-index', 'datasheet-mismatch.json'), 'utf8')).records;
const REQUIRE = {
  'm-mark': async (h, ci) => {
    const rec = MISMATCH.find(r => /^bat54$/i.test(r.mpn));
    if (!rec) return [false, 'datasheet-mismatch.json has no record for the part the tour searches for (bat54)'];
    // (the catalog shards may still be arriving on a busy machine: the marked row appears when they are in)
    for (let i = 0; i < 100 && await h.ev(() => !document.querySelector('.results .mrow:has([data-ds-mark])')); i++) await sleep(200);
    const row = await h.ev(() => { const r = document.querySelector('.results .mrow:has([data-ds-mark])'); if (!r) return null; const b = r.getBoundingClientRect(); return { text: r.querySelector('b')?.textContent ?? '', x: b.x, y: b.y, w: b.width, h: b.height, vis: b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight }; });
    if (!row) return [false, 'no library row carries the mark on screen'];
    if (!row.vis) return [false, 'the marked row is not visible'];
    if (!row.text.toLowerCase().includes(rec.mpn.toLowerCase())) return [false, `the marked row is ${row.text}, the record is ${rec.mpn}`];
    const hit = ci.rings.some(g => g.x < row.x + row.w && g.x + g.w > row.x && g.y < row.y + row.h && g.y + g.h > row.y);
    return [hit, hit ? `the ring sits on the marked ${rec.mpn} row (${rec.modelVendor})` : 'the card has no ring on the marked row'];
  },
};

/** walk one tour with real input; check each step; screenshots for the review */
async function walk(h, kind, chapters) {
  const tag = kind === 'quick' ? 'q' : 'c';
  for (const ch of chapters) {
    const startAt = kind === 'quick' ? 0 : ch;
    await h.ev((k, c) => window.__bsTour.at(k, c, 0), kind, startAt);
    await sleep(700);
    for (let i = 0; i < 40; i++) {
      const s = await h.st();
      if (!s.pos || s.pos.kind !== kind || (kind === 'full' && s.pos.ch !== ch)) break;
      const id = s.step;
      await sleep(350);
      const ci = await cardInfo(h);
      ok(!!ci && ci.visible, `${id}: the card is on screen`);
      if (ci) {
        ok(ci.x >= 0 && ci.y >= 0 && ci.x + ci.w <= ci.vw && ci.y + ci.h <= ci.vh, `${id}: the card is inside the window`);
        ok(overlaps(ci).length === 0, `${id}: the card covers no target`);
        ok(i > 0 || !ci.back, `${id}: no Back on the first step`);
        ok(i === 0 || ci.back, `${id}: Back is there after the first step`);
        ok(/Step \d+ of \d+/.test(ci.count ?? ''), `${id}: says Step N of M (${ci.count})`);
      }
      if (REQUIRE[id] && ci) { const [good, why] = await REQUIRE[id](h, ci); ok(good, `${id}: required target is on screen: ${why}`); }
      const d = DRIVE[id];
      await h.shot(`${tag}${kind === 'quick' ? '' : ch + 1}-${String(i + 1).padStart(2, '0')}-${id}`);
      if (d) {
        ok(ci?.pill === 'Try it', `${id}: marked Try it`);
        ok(ci?.next === null, `${id}: no Next while waiting`);
        await d.do(h);
        const done = await h.waitDone(d.wait ?? 8000);
        ok(done, `${id}: completes from real state`);
        const v = await d.verify(h);
        ok(v, `${id}: the real change is there`);
        if (!v) console.log('  state:', JSON.stringify(await h.doc()), await h.ev(() => document.querySelector('#lib-search')?.value));
        await h.shot(`${tag}${kind === 'quick' ? '' : ch + 1}-${String(i + 1).padStart(2, '0')}-${id}-done`);
        const c2 = await cardInfo(h);
        ok(c2?.pill === 'Done' && !!c2.next, `${id}: shows Done and Next`);
      } else {
        const t = await ev0(h);
        ok(!t, `${id}: a read-only step`);
      }
      await h.next();
    }
  }
}
const ev0 = h => h.ev(() => !!document.querySelector('.tut-st .acts'));
  return { makeH, cardInfo, overlaps, DRIVE, walk, sheetCenter };
}
