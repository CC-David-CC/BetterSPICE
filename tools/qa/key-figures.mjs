// Key figures of vendor models in the built UI: the Inspector section for an op-amp, a MOSFET, an LDO and a diode, the model
// dialog's preview and the library row card. Places the models the way the library does, waits for the figures, checks the
// text for NaN / float tails / clipped lines and writes PNGs to target/qa/key-figures-*.png (open them and look).
//   node tools/qa/key-figures.mjs [--url http://127.0.0.1:PORT/] [--dist ui/dist]
import path from 'node:path';
import { launch, sleep, opt, OUT, root, gridToScreen, serveDir } from './lib.mjs';

let url = opt('--url', '');
let server = null;
if (!url) { server = await serveDir(path.resolve(root, opt('--dist', 'ui/dist'))); url = server.url; }
const { browser, page, boot, takeErrors, ev } = await launch({ width: 1600, height: 1000 });
const missing = [];
page.on('response', r => { if (r.status() === 404) missing.push(r.url()); });
await boot('', url);
await ev(async () => { await window.__bsLib.loadCatalog(); await window.__bsLib.ensureAll(); });
const PARTS = [
  { tag: 'opamp', mpn: 'LM358', id: '5c9f608c398f4c9c' },
  { tag: 'mosfet', mpn: 'irf540n', id: '43395fa08563963e' },
  { tag: 'ldo', mpn: 'LM7805', id: 'ccd3a3abf4865a26' },
  { tag: 'diode', mpn: '1N4148', id: 'be0f9d456004e6d3' },
  { tag: 'zener', mpn: '1N4733A', id: '69225b6aaf392b24' },
  { tag: 'adjustable', mpn: 'LM317', id: '766b5bed9d0fe44f' },
  { tag: 'bjt', mpn: '2n3904_NPN', id: '6549c7a90c3a7555' },
  { tag: 'comparator', mpn: 'LM393', id: 'f4b33fc5e20f5975' },
];
const problems = [];
const text = [];
const place = async (t, gx, gy) => {
  const pl = await ev(async t => {
    const m = window.__bsLib.models.peek().find(x => x.id === t.id);
    const p = await window.__bsLib.placementOf(m);
    window.__bsState.C.startPlacing(p.type, p.variant, { model: m.mpn, ...p.params });
    return p;
  }, t);
  const [x, y] = await gridToScreen(page, gx, gy);
  await page.mouse.move(x + 5, y + 5); await sleep(30); await page.mouse.move(x, y); await sleep(50);
  await page.mouse.click(x, y); await sleep(80);
  await page.keyboard.press('Escape');
  return pl;
};
const selectLast = () => ev(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts[d.parts.length - 1]; window.__bs.select([p.id]); return p.id; });
const waitFigures = async () => {
  for (let k = 0; k < 60; k++) {
    const st = await ev(() => { const el = document.querySelector('.insp [data-kf]'); return el ? 'ready' : document.querySelector('.insp [data-kf-state]')?.getAttribute('data-kf-state') ?? 'none'; });
    if (st === 'ready') return true;
    await sleep(150);
  }
  return false;
};
const audit = async (label, sel) => {
  const r = await ev(sel => {
    const out = { clipped: [], text: '' };
    const root = document.querySelector(sel);
    if (!root) { out.missing = true; return out; }
    out.text = root.innerText;
    for (const el of root.querySelectorAll('.kf-l, .kf-n, .kf-c span, .kf-foot')) {
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') out.clipped.push(el.textContent.slice(0, 50));
      const r = el.getBoundingClientRect(), pr = root.getBoundingClientRect();
      if (r.right > pr.right + 1) out.clipped.push('outside: ' + el.textContent.slice(0, 50));
    }
    return out;
  }, sel);
  text.push(`--- ${label}\n${r.text}`);
  if (/NaN|Infinity|undefined|\d{7,}|\d\.\d{5,}/.test(r.text)) problems.push(`${label}: odd text`);
  if (r.clipped.length) problems.push(`${label}: clipped ${JSON.stringify(r.clipped)}`);
};

let n = 0;
for (const t of PARTS) {
  await ev(() => { const { C, S } = window.__bsState; S.pause(); C.newDoc(); });
  await sleep(80);
  await place(t, 30, 14);
  await selectLast();
  await sleep(200);
  const ok = await waitFigures();
  if (!ok) problems.push(`${t.tag}: no Key figures section`);
  await sleep(300);
  // the inspector column
  const box = await ev(() => { const el = document.querySelector('.insp'); const r = el?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: Math.min(r.height, window.innerHeight - r.y) } : null; });
  await ev(() => document.querySelector('.insp [data-sec="figures"]')?.scrollIntoView({ block: 'start' }));
  await sleep(150);
  if (box) await page.screenshot({ path: path.join(OUT, `key-figures-inspector-${t.tag}.png`), clip: { x: Math.max(0, box.x - 4), y: 0, width: box.w + 8, height: 1000 } });
  await audit(`inspector ${t.tag}`, '.insp [data-kf]');
  n++;
}

// model dialog (Assign model) for an op-amp: the picked model's preview
await ev(() => { const { C, S } = window.__bsState; S.pause(); C.newDoc(); });
await place(PARTS[0], 30, 14);
const pid = await selectLast();
await ev(id => window.__bs.model(id, 'library'), pid);
await sleep(600);
await page.waitForSelector('.md-prev', { timeout: 10000 });
await ev(() => { const i = document.querySelector('.md-list input'); return i; });
await page.type('.md-list input', 'LM358');
await sleep(800);
await ev(() => { const b = [...document.querySelectorAll('.md-list .mrow')].find(x => /^LM358\b/.test(x.textContent) && /PSpice/.test(x.textContent)); b?.click(); });
for (let k = 0; k < 40 && !(await ev(() => !!document.querySelector('.md-prev [data-kf] .kf-row'))); k++) await sleep(150);
await sleep(300);
await audit('model dialog LM358', '.md-prev [data-kf]');
await page.screenshot({ path: path.join(OUT, 'key-figures-model-dialog.png') });
await page.keyboard.press('Escape');
await sleep(300);

// library row card
await ev(() => { const i = document.getElementById('lib-search'); i?.focus(); });
await page.type('#lib-search', 'LM358');
await sleep(1200);
const row = await ev(() => { const r = [...document.querySelectorAll('.lib .mrow')].find(x => /^LM358/.test(x.textContent.trim()) && /Subcircuit/.test(x.textContent) && /PSpice|SPICE/.test(x.textContent)); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.x + 40, y: b.y + b.height / 2 }; });
if (!row) problems.push('library: no LM358 row');
else {
  await page.mouse.move(row.x, row.y);
  await sleep(1500);
  const have = await ev(() => !!document.querySelector('[data-kf-card] .kf-row'));
  if (!have) problems.push('library: no card on hover');
  await audit('library card', '[data-kf-card]');
  await page.screenshot({ path: path.join(OUT, 'key-figures-library-card.png') });
  await page.mouse.move(800, 900);
  await sleep(300);
  if (await ev(() => !!document.querySelector('[data-kf-card]'))) problems.push('library: card stays after the pointer left');
}
console.log('inspector sections at the end:', await ev(() => [...document.querySelectorAll('.insp-sec')].map(s => s.dataset.sec)));
const errs = takeErrors();
console.log(text.join('\n'));
console.log(`\n${n} inspector shots in ${OUT}`);
console.log('page errors:', errs.length ? errs : 'none');
console.log('404s:', [...new Set(missing)].map(u => u.replace(/^.*\/catalog\//, 'catalog/')));
console.log('problems:', problems.length ? problems : 'none');
await browser.close();
server?.close();
process.exit(problems.length || errs.length ? 1 : 0);
